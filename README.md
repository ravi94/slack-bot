# Slack AI Thread Bot

Slack bot built with Node.js, Slack Bolt, OpenAI, SQLite, and a locally hosted ClickHouse MCP server. It starts a conversation when the bot is mentioned in a channel, keeps the full context inside that Slack thread, and lets users explicitly end the conversation with `end` or `bye`.

## What It Does
- Starts a new AI conversation from a top-level `@bot` mention.
- Replies in the same Slack thread as the original message.
- Keeps all replies in that thread as one conversation context.
- Persists conversations and messages in SQLite so context survives restarts.
- Ignores bot-generated events to avoid reply loops.
- Blocks further continuation after a thread has been ended.
- Starts the official ClickHouse MCP server locally over `stdio` and uses it behind one purpose-built goal-target tool exposed to the model.
- Exposes a goals-service tool that fetches all goal definitions for a client by `clientId`.

## How Conversation Flow Works
1. A user mentions the bot in a channel message.
2. The app uses that top-level message timestamp as the conversation key.
3. Every reply posted in that same thread is treated as another turn in the same conversation.
4. The full stored thread history is sent to OpenAI for each new response.
5. If a user posts `end` or `bye` in that thread, the conversation status changes to `ended`.
6. Any later reply in that same ended thread gets a prompt to start again in a fresh top-level message.

Conversation isolation is based on:
- `channel_id`
- `thread_ts`

## Tech Stack
- Node.js
- `@slack/bolt`
- OpenAI Node SDK
- `better-sqlite3`
- `@modelcontextprotocol/client`
- `dotenv`

## Project Structure
- `requirement.md` - product and behavior requirements
- `src/index.js` - app bootstrap, Slack event handlers, thread routing
- `src/ai.js` - OpenAI request/response handling
- `src/db.js` - SQLite initialization and persistence helpers
- `src/conversation.js` - mention stripping, end detection, model message formatting
- `.env.example` - environment variable template

## Prerequisites
- Node.js 20 or later
- A Slack workspace where you can create and install apps
- An OpenAI API key
- A running ClickHouse instance the MCP server can connect to
- `uv` installed locally, or another command configured through `CLICKHOUSE_MCP_COMMAND`

## Slack App Setup
1. Create a Slack app at [api.slack.com/apps](https://api.slack.com/apps).
2. Enable **Socket Mode**.
3. Create an app-level token with scope `connections:write`.
4. Under **OAuth & Permissions**, add these bot token scopes:
   - `app_mentions:read`
   - `channels:history`
   - `chat:write`
   - `groups:history` if you want private-channel support
5. Under **Event Subscriptions**, subscribe to:
   - `app_mention`
   - `message.channels`
   - `message.groups` if private-channel support is needed
6. Install the app into the workspace.
7. Invite the bot into a channel with `/invite @your-bot-name`.

## Environment Variables
Copy the template first:

```bash
cp .env.example .env
```

Then set the values:

| Variable | Required | Description |
| --- | --- | --- |
| `SLACK_BOT_TOKEN` | Yes | Slack bot OAuth token |
| `SLACK_APP_TOKEN` | Yes for Socket Mode | Slack app-level token used by Socket Mode |
| `SLACK_SIGNING_SECRET` | Yes for Events API mode | Slack signing secret for HTTP event verification |
| `OPENAI_API_KEY` | Yes | OpenAI API key |
| `OPENAI_MODEL` | No | OpenAI model name, defaults to `gpt-4.1-mini` |
| `GOALS_SERVICE_BASE_URL` | No | Base URL for the goals service, defaults to `http://localhost:4568` |
| `SQLITE_DB_PATH` | No | SQLite file path, defaults to `./data/bot.sqlite` |
| `SLACK_SOCKET_MODE` | No | `true` or `false`, defaults to `true` |
| `PORT` | No | App port, defaults to `3000` |
| `CLICKHOUSE_MCP_COMMAND` | Yes | Command used to launch the local ClickHouse MCP server, defaults to `uv` |
| `CLICKHOUSE_MCP_ARGS` | No | Arguments passed to the MCP server command |
| `CLICKHOUSE_HOST` | Yes | Hostname of the ClickHouse instance the MCP server should connect to |
| `CLICKHOUSE_PORT` | Yes | ClickHouse port, for example `8123` or `8443` |
| `CLICKHOUSE_USER` | Yes | ClickHouse username |
| `CLICKHOUSE_PASSWORD` | No | ClickHouse password; may be empty for passwordless instances |
| `CLICKHOUSE_SECURE` | Yes | `true` for HTTPS/TLS connections, `false` for plain HTTP |
| `CLICKHOUSE_VERIFY` | No | `true` or `false`, defaults to the same value as `CLICKHOUSE_SECURE` |
| `CLICKHOUSE_DATABASE` | No | Default ClickHouse database |
| `CLICKHOUSE_CONNECT_TIMEOUT` | No | ClickHouse connect timeout in seconds |
| `CLICKHOUSE_SEND_RECEIVE_TIMEOUT` | No | ClickHouse query timeout in seconds |
| `CLICKHOUSE_MCP_STARTUP_TIMEOUT_MS` | No | How long to wait for the MCP server to boot and expose tools |
| `CLICKHOUSE_TOOL_TIMEOUT_MS` | No | Timeout for individual MCP tool calls |
| `CLICKHOUSE_MCP_MAX_TEXT_CHARS` | No | Maximum size of tool output text forwarded back into the model |
| `UV_CACHE_DIR` | No | Writable cache directory for `uv`, defaults to `./.cache/uv` |
| `UV_PYTHON_INSTALL_DIR` | No | Writable directory for uv-managed Python runtimes, defaults to `./.local/share/uv/python` |

## Install
```bash
npm install
```

## Run
For local development:

```bash
npm run dev
```

Production start:

```bash
npm start
```

Expected startup log:

```text
Slack bot is running on port 3000 (socketMode=true, clickhouseMcpTools=...)
```

## Usage
Start a conversation with a top-level mention:

```text
@mybot What is our sprint goal?
```

Continue inside the same thread:

```text
Can you summarize that in three points?
```

End the conversation:

```text
end
```

or:

```text
bye
```

Start a new conversation by posting a new top-level message and mentioning the bot again.

## Implementation Notes
- The app stores conversations in a `conversations` table and message history in a `messages` table.
- Message history is ordered by insert order and converted into OpenAI chat messages.
- The OpenAI request uses a system prompt that tells the assistant to stay clear, concise, and friendly.
- Empty mentions such as `@bot` without a question receive a prompt asking the user to provide one.
- The model sees two dedicated tools: `check_goal_target_assignment` and `get_goal_definitions`.
- `check_goal_target_assignment` builds a fixed `SELECT target FROM vymo_spm.goal_instances FINAL ...` query and routes it through the shared ClickHouse MCP client session.
- `get_goal_definitions` calls `${GOALS_SERVICE_BASE_URL}/goals/v1/clients/<clientId>/goaldefinitions/all` and returns the full goal-definition payload for that client.

## Database Behavior
The app automatically creates the SQLite directory if it does not exist.

Conversation statuses:
- `active`
- `ended`

Persistence includes:
- conversation owner
- channel id
- root thread timestamp
- message role
- message text
- Slack message timestamp

## Troubleshooting
- Bot does not respond:
  - Verify the app is installed in the workspace.
  - Verify the bot has been invited to the target channel.
  - Recheck subscribed Slack events and OAuth scopes.
- Thread replies are ignored:
  - Confirm the thread started from a handled bot mention.
  - Confirm `message.channels` or `message.groups` is enabled as needed.
- Socket Mode startup fails:
  - Check `SLACK_APP_TOKEN`.
  - Confirm `SLACK_SOCKET_MODE=true`.
- Events API mode fails:
  - Check `SLACK_SIGNING_SECRET`.
  - Confirm `SLACK_SOCKET_MODE=false`.
- OpenAI requests fail:
  - Verify `OPENAI_API_KEY`.
  - Verify the configured `OPENAI_MODEL` is available to your account.
- SQLite errors occur:
  - Ensure `SQLITE_DB_PATH` points to a writable location.

## Events API Mode
Socket Mode is the default and simplest option for local development.

If you want to run with Slack Events API instead:
- set `SLACK_SOCKET_MODE=false`
- provide `SLACK_SIGNING_SECRET`
- expose a public HTTP endpoint Slack can reach

## ClickHouse MCP Setup
This project starts the official ClickHouse MCP server locally as a subprocess using `stdio`. The bot does not run ClickHouse itself; instead, the MCP server connects to the ClickHouse instance you provide through environment variables.

Typical local setup:

1. Set the ClickHouse connection variables in `.env`.
2. Ensure `uv` is available, or change `CLICKHOUSE_MCP_COMMAND` and `CLICKHOUSE_MCP_ARGS` to match your local setup.
3. Start the bot with `npm run dev`.

If the MCP server cannot start, the bot fails fast with a startup error rather than silently running without ClickHouse support.

## Current Scripts
Defined in `package.json`:
- `npm run dev`
- `npm start`
