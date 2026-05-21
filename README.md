# Slack AI Thread Bot

A Node.js Slack bot that:
- Starts a conversation when mentioned in a channel
- Keeps replies in the same thread as one continuous chat context
- Ends a thread conversation when user says `end` or `bye`
- Treats a fresh top-level mention as a new conversation

## Prerequisites
- Node.js 18+
- A Slack workspace where you can create/install apps
- OpenAI API key

## Project Structure
- `requirement.md` - product requirements
- `src/index.js` - Slack event handling and app bootstrap
- `src/db.js` - SQLite schema and data access
- `src/conversation.js` - conversation parsing and context helpers
- `src/ai.js` - OpenAI response generation
- `.env.example` - required environment variables

## Slack App Setup
1. Create an app at [api.slack.com/apps](https://api.slack.com/apps).
2. Enable **Socket Mode** and create an app-level token with scope `connections:write`.
3. Under **OAuth & Permissions**, add bot token scopes:
   - `app_mentions:read`
   - `channels:history`
   - `chat:write`
   - `groups:history` (if private channels are needed)
4. Under **Event Subscriptions**:
   - Enable events
   - Subscribe to bot events:
     - `app_mention`
     - `message.channels`
     - `message.groups` (if private channels are needed)
5. Install the app to workspace.
6. Invite the bot to a channel: `/invite @your-bot-name`

## Environment Setup
1. Copy env template:
```bash
cp .env.example .env
```
2. Fill values in `.env`:
- `SLACK_BOT_TOKEN`
- `SLACK_APP_TOKEN`
- `SLACK_SIGNING_SECRET` (required only for Events API mode)
- `OPENAI_API_KEY`
- `OPENAI_MODEL` (example: `gpt-4.1-mini`)
- `SQLITE_DB_PATH` (example: `./data/bot.sqlite`)
- `SLACK_SOCKET_MODE=true`
- `PORT=3000`

## Install and Run
```bash
npm install
npm run dev
```

On successful startup, you should see:
`Slack bot is running on port 3000 (socketMode=true)`

## Usage
1. In a channel, post a top-level message and mention the bot:
   - `@mybot What is our sprint goal?`
2. Continue by replying in the same thread.
3. End the conversation in that thread with:
   - `end`
   - `bye`
4. Start a new conversation by creating a new top-level message with bot mention.

## Behavior Notes
- Thread context is persisted in SQLite and survives restarts.
- Messages from bots are ignored to prevent looped responses.
- Non-thread channel chatter is ignored unless it is an `app_mention` event.

## Troubleshooting
- Bot does not respond to mentions:
  - Verify bot is invited to the channel.
  - Verify `app_mention` event is subscribed.
  - Reinstall app after permission changes.
- Thread replies are ignored:
  - Ensure `message.channels` event is enabled.
  - Confirm the thread started from a bot mention handled by this app.
- OpenAI errors:
  - Confirm `OPENAI_API_KEY` is valid.
  - Check model name in `OPENAI_MODEL`.
- SQLite errors:
  - Ensure `SQLITE_DB_PATH` points to a writable location.

## Optional: Events API Mode
Set `SLACK_SOCKET_MODE=false` and provide:
- `SLACK_SIGNING_SECRET`
- Public request URL for Slack events

Socket Mode is recommended for local development.
