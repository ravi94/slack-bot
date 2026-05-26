const END_WORDS = new Set(["end", "bye"]);

/**
 * Removes Slack bot mention tokens from text.
 * @param {string} [text=""] - Raw Slack message text.
 * @returns {string} Cleaned text without mention tokens.
 */
function stripBotMention(text = "") {
  return text.replace(/<@[A-Z0-9]+>/g, "").trim();
}

/**
 * Determines whether user text requests ending the conversation.
 * @param {string} [text=""] - Raw Slack message text.
 * @returns {boolean} True when the normalized text is an end keyword.
 */
function isEndConversationText(text = "") {
  const normalized = stripBotMention(text).toLowerCase().trim();
  return END_WORDS.has(normalized);
}

/**
 * Converts database message rows into model-ready message objects.
 * @param {Array<{role: string, text: string}>} rows - Conversation message rows.
 * @returns {Array<{role: string, content: string}>} Model input messages.
 */
function toModelMessages(rows) {
  return rows.map((row) => ({
    role: row.role,
    content: row.text,
  }));
}

module.exports = {
  stripBotMention,
  isEndConversationText,
  toModelMessages,
};
