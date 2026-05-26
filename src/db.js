const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");

const dbPath = process.env.SQLITE_DB_PATH || "./data/bot.sqlite";
const absoluteDbPath = path.resolve(dbPath);
fs.mkdirSync(path.dirname(absoluteDbPath), { recursive: true });

const db = new Database(absoluteDbPath);

/**
 * Initializes SQLite schema for conversations and messages.
 * @returns {void}
 */
function initDb() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS conversations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel_id TEXT NOT NULL,
      thread_ts TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      created_by TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      ended_at TEXT
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_conversation_channel_thread
      ON conversations (channel_id, thread_ts);

    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER NOT NULL,
      slack_user_id TEXT,
      role TEXT NOT NULL,
      text TEXT NOT NULL,
      ts TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (conversation_id) REFERENCES conversations(id)
    );

    CREATE INDEX IF NOT EXISTS idx_messages_conversation
      ON messages (conversation_id, id);
  `);
}

/**
 * Looks up an existing conversation by channel and thread.
 * @param {string} channelId - Slack channel identifier.
 * @param {string} threadTs - Slack thread timestamp.
 * @returns {Object|undefined} Matching conversation row, if found.
 */
function getConversation(channelId, threadTs) {
  return db
    .prepare(
      `SELECT * FROM conversations WHERE channel_id = ? AND thread_ts = ? LIMIT 1`
    )
    .get(channelId, threadTs);
}

/**
 * Creates a new conversation row and returns the inserted record.
 * @param {string} channelId - Slack channel identifier.
 * @param {string} threadTs - Slack thread timestamp.
 * @param {string} createdBy - Slack user ID that started the conversation.
 * @returns {Object} Newly created conversation row.
 */
function createConversation(channelId, threadTs, createdBy) {
  const result = db
    .prepare(
      `INSERT INTO conversations (channel_id, thread_ts, created_by) VALUES (?, ?, ?)`
    )
    .run(channelId, threadTs, createdBy);
  return db
    .prepare(`SELECT * FROM conversations WHERE id = ?`)
    .get(result.lastInsertRowid);
}

/**
 * Appends a message row to a conversation.
 * @param {number} conversationId - Conversation primary key.
 * @param {string|null} slackUserId - Slack user ID for the message sender.
 * @param {string} role - Message role (`user` or `assistant`).
 * @param {string} text - Message text content.
 * @param {string|null} ts - Original Slack message timestamp.
 * @returns {void}
 */
function appendMessage(conversationId, slackUserId, role, text, ts) {
  db.prepare(
    `INSERT INTO messages (conversation_id, slack_user_id, role, text, ts)
     VALUES (?, ?, ?, ?, ?)`
  ).run(conversationId, slackUserId, role, text, ts);
}

/**
 * Lists messages for a conversation in chronological insertion order.
 * @param {number} conversationId - Conversation primary key.
 * @returns {Array<{role: string, text: string}>} Ordered conversation messages.
 */
function listMessages(conversationId) {
  return db
    .prepare(
      `SELECT role, text FROM messages WHERE conversation_id = ? ORDER BY id ASC`
    )
    .all(conversationId);
}

/**
 * Marks a conversation as ended.
 * @param {number} conversationId - Conversation primary key.
 * @returns {void}
 */
function endConversation(conversationId) {
  db.prepare(
    `UPDATE conversations SET status = 'ended', ended_at = CURRENT_TIMESTAMP WHERE id = ?`
  ).run(conversationId);
}

module.exports = {
  initDb,
  getConversation,
  createConversation,
  appendMessage,
  listMessages,
  endConversation,
};
