const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");

const dbPath = process.env.SQLITE_DB_PATH || "./data/bot.sqlite";
const absoluteDbPath = path.resolve(dbPath);
fs.mkdirSync(path.dirname(absoluteDbPath), { recursive: true });

const db = new Database(absoluteDbPath);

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

function getConversation(channelId, threadTs) {
  return db
    .prepare(
      `SELECT * FROM conversations WHERE channel_id = ? AND thread_ts = ? LIMIT 1`
    )
    .get(channelId, threadTs);
}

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

function appendMessage(conversationId, slackUserId, role, text, ts) {
  db.prepare(
    `INSERT INTO messages (conversation_id, slack_user_id, role, text, ts)
     VALUES (?, ?, ?, ?, ?)`
  ).run(conversationId, slackUserId, role, text, ts);
}

function listMessages(conversationId) {
  return db
    .prepare(
      `SELECT role, text FROM messages WHERE conversation_id = ? ORDER BY id ASC`
    )
    .all(conversationId);
}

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
