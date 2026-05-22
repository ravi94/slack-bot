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

async function handleConversationTurn({ event, say, threadTs, logger }) {
  const channelId = event.channel;
  const userId = event.user;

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

(async () => {
  const port = Number(process.env.PORT || 3000);
  await app.start(port);
  console.log(`Slack bot is running on port ${port} (socketMode=${socketMode})`);
})();
