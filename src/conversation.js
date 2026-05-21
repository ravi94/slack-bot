const END_WORDS = new Set(["end", "bye"]);

function stripBotMention(text = "") {
  return text.replace(/<@[A-Z0-9]+>/g, "").trim();
}

function isEndConversationText(text = "") {
  const normalized = stripBotMention(text).toLowerCase().trim();
  return END_WORDS.has(normalized);
}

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
