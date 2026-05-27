require("dotenv").config();

const { App } = require("@slack/bolt");
const {
  initDb,
  getConversation,
  createConversation,
  appendMessage,
  listMessages,
  endConversation,
} = require("./db");
const {
  stripBotMention,
  isEndConversationText,
  toModelMessages,
} = require("./conversation");
const { generateReply } = require("./ai");
const {
  initializeTooling,
  closeTooling,
  getToolStatus,
} = require("./tools/goalTarget");

const socketMode = String(process.env.SLACK_SOCKET_MODE || "true") === "true";

if (!process.env.SLACK_BOT_TOKEN) {
  throw new Error("Missing SLACK_BOT_TOKEN");
}
if (!process.env.OPENAI_API_KEY) {
  throw new Error("Missing OPENAI_API_KEY");
}
if (socketMode && !process.env.SLACK_APP_TOKEN) {
  throw new Error("Missing SLACK_APP_TOKEN for Socket Mode");
}
if (!socketMode && !process.env.SLACK_SIGNING_SECRET) {
  throw new Error("Missing SLACK_SIGNING_SECRET for Events API mode");
}

const app = new App({
  token: process.env.SLACK_BOT_TOKEN,
  signingSecret: process.env.SLACK_SIGNING_SECRET,
  appToken: process.env.SLACK_APP_TOKEN,
  socketMode,
});

initDb();

/**
 * Handles one Slack message turn within a thread-scoped conversation.
 * @param {Object} params - Conversation turn context.
 * @param {Object} params.event - Slack event payload.
 * @param {Function} params.say - Slack responder function.
 * @param {string} params.threadTs - Slack thread timestamp.
 * @param {Object} params.logger - Slack logger instance.
 * @returns {Promise<void>} Resolves after processing and responding.
 */
async function handleConversationTurn({ event, say, threadTs, logger }) {
  const channelId = event.channel;
  const userId = event.user;

  // Step 1: Resolve or initialize the persisted conversation for this thread.
  let conversation = getConversation(channelId, threadTs);
  if (!conversation) {
    conversation = createConversation(channelId, threadTs, userId);
  }

  if (conversation.status === "ended") {
    await say({
      thread_ts: threadTs,
      text: "This conversation has ended. Start a new one by tagging me in a fresh message.",
    });
    return;
  }

  const userText = stripBotMention(event.text || "");

  if (!userText) {
    await say({ thread_ts: threadTs, text: "Please ask a question after tagging me." });
    return;
  }

  if (isEndConversationText(userText)) {
    endConversation(conversation.id);
    await say({
      thread_ts: threadTs,
      text: "Conversation ended. Tag me in a new message whenever you want to start again.",
    });
    return;
  }

  appendMessage(conversation.id, userId, "user", userText, event.ts);

  // Step 2: Rebuild full thread history and send it to the model.
  const historyRows = listMessages(conversation.id);
  const modelHistory = toModelMessages(historyRows);

  const assistantReply = await generateReply(modelHistory);
  const assistantText =
    typeof assistantReply === "string" ? assistantReply : assistantReply.text;

  if (logger && assistantReply && typeof assistantReply === "object") {
    logger.info("assistant reply generated", assistantReply.metadata || {});
  }

  appendMessage(conversation.id, null, "assistant", assistantText, null);

  await say({ thread_ts: threadTs, text: assistantText });
}

/**
 * Handles direct app mention events and routes them into conversation flow.
 * @param {Object} args - Slack Bolt listener arguments.
 * @param {Object} args.event - Mention event payload.
 * @param {Function} args.say - Slack responder function.
 * @param {Object} args.logger - Slack logger instance.
 * @returns {Promise<void>} Resolves after handling the event.
 */
app.event("app_mention", async ({ event, say, logger }) => {
  try {
    if (event.bot_id || event.subtype) return;
    const threadTs = event.thread_ts || event.ts;
    await handleConversationTurn({ event, say, threadTs, logger });
  } catch (error) {
    logger.error("app_mention handler failed", {
      message: error?.message,
      code: error?.code,
      stack: error?.stack,
    });
    await say({
      thread_ts: event.thread_ts || event.ts,
      text: "I hit an error while processing that. Please try again.",
    });
  }
});

/**
 * Handles thread replies only when they belong to an active conversation.
 * @param {Object} args - Slack Bolt listener arguments.
 * @param {Object} args.message - Message event payload.
 * @param {Function} args.say - Slack responder function.
 * @param {Object} args.logger - Slack logger instance.
 * @returns {Promise<void>} Resolves after handling the thread reply.
 */
app.message(async ({ message, say, logger }) => {
  try {
    const event = message;

    if (!event || event.subtype || event.bot_id) return;
    if (!event.thread_ts) return;

    const conversation = getConversation(event.channel, event.thread_ts);
    if (!conversation) return;

    await handleConversationTurn({ event, say, threadTs: event.thread_ts, logger });
  } catch (error) {
    logger.error("thread message handler failed", {
      message: error?.message,
      code: error?.code,
      stack: error?.stack,
    });
    await say({
      thread_ts: message.thread_ts,
      text: "I hit an error while processing this thread reply.",
    });
  }
});

async function shutdown(signal) {
  // Step 1: Close shared tool resources before the process exits.
  try {
    await closeTooling();
  } catch (error) {
    console.warn("Failed to close goal-target tooling cleanly", {
      signal,
      message: error?.message,
    });
  }
}

process.once("SIGINT", async () => {
  // Step 2: Ensure cleanup runs on Ctrl+C.
  await shutdown("SIGINT");
  process.exit(0);
});

process.once("SIGTERM", async () => {
  // Step 3: Ensure cleanup runs on termination signals from the runtime.
  await shutdown("SIGTERM");
  process.exit(0);
});

/**
 * Starts the Slack app server.
 * @returns {Promise<void>} Resolves when the app has started successfully.
 */
async function main() {
  const port = Number(process.env.PORT || 3000);

  // Step 1: Start the local MCP server and resolve the backing query tool up front.
  await initializeTooling();

  // Step 2: Bring up the Slack app only after tool discovery succeeds.
  await app.start(port);
  const toolStatus = getToolStatus();
  console.log(
    `Slack bot is running on port ${port} (socketMode=${socketMode}, tools=${toolStatus.toolCount}, backingTool=${toolStatus.backingTool || "unresolved"})`
  );
}

main().catch(async (error) => {
  // Step 3: Surface startup failures clearly and shut down any partial tool state.
  console.error("Failed to start Slack bot", {
    message: error?.message,
    stack: error?.stack,
  });
  await shutdown("startup-failure");
  process.exit(1);
});
