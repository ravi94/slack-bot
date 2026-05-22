# AI Slack Bot Requirements

## Objective
Build an AI-powered Slack bot that supports natural conversation in channels and keeps replies context-aware within a single Slack thread.

The bot must also support true MCP-based integration with a ClickHouse MCP server so it can fetch data from ClickHouse when a user asks for it in Slack.

## Functional Requirements
1. The bot can be added to a Slack channel.
2. A conversation starts when a user tags (`@bot`) the bot and asks a question in a channel message.
3. Bot responds in the same thread as the tagged message.
4. Any user reply in that thread must be treated as part of the same conversation context.
5. Bot should use AI-generated responses for each conversation turn.
6. Conversation should end when user sends `end` or `bye` in the active thread.
7. After conversation is ended, further replies in that ended thread should not continue prior context; bot should instruct user to start a new conversation.
8. A fresh top-level tagged message should always start a new conversation.
9. When a user asks for data that requires ClickHouse access, the bot should be able to use MCP-exposed ClickHouse tools to answer.
10. The bot should connect to a real MCP server that exposes ClickHouse capabilities.
11. The bot should discover and register the allowed MCP tools with the model at runtime.
12. The model should be able to decide when to call ClickHouse MCP tools and when to answer without them.
13. The bot should execute MCP tool calls and continue the model interaction until a final user-facing answer is produced.
14. The bot should return Slack-safe summaries instead of dumping large raw query results.
15. The bot should refuse unsafe, destructive, or out-of-policy ClickHouse queries.

## Conversation Lifecycle Rules
1. New conversation key: `channel_id + root_thread_ts`.
2. Context is isolated per thread.
3. Conversation states:
   - `active`
   - `ended`
4. Only `active` conversations can accept additional context turns.

## Non-Functional Requirements
1. Persist conversation and message history in SQLite.
2. Ignore bot-generated events to avoid loops.
3. Keep setup simple for local development.
4. Configure secrets and runtime parameters via environment variables.
5. Use an MCP client flow rather than direct in-process ClickHouse access.
6. Support a long-lived MCP client/session instead of reconnecting for every Slack message where practical.
7. Apply strict read-only guardrails for ClickHouse access.
8. Apply timeouts, row limits, and output-size limits to ClickHouse-backed responses.
9. Keep Slack responses concise and readable even when backend query results are large.
10. Log MCP connection failures, tool call failures, and blocked query attempts for debugging.

## MCP and ClickHouse Requirements
1. Replace the current one-shot LLM call with a tool-capable request loop.
2. Add an MCP client layer that can start or connect to a ClickHouse MCP server process.
3. Register the MCP-exposed tools with the model so it can decide when to call them.
4. Execute tool calls, feed results back to the model, and continue until the model returns a final Slack-safe answer.
5. Add guardrails so the bot does not run unsafe SQL or dump huge result sets into Slack.

## ClickHouse Safety Rules
1. ClickHouse access must be read-only.
2. The bot must reject destructive or mutating SQL operations such as `INSERT`, `UPDATE`, `DELETE`, `DROP`, `ALTER`, and `TRUNCATE`.
3. The bot must reject multi-statement SQL execution.
4. The bot must enforce bounded query execution through timeouts and result limits.
5. The bot must tell the user when a result has been truncated or summarized.
6. The bot must not claim data came from ClickHouse unless the MCP tool call actually succeeded.

## Acceptance Criteria
1. Bot responds when tagged in a channel.
2. Thread replies produce context-aware answers.
3. `end`/`bye` ends current thread conversation.
4. New top-level mention starts a fresh conversation.
5. Conversation state and history survive process restart.
6. For a ClickHouse data request, the model can invoke an MCP-exposed ClickHouse tool and return a correct answer.
7. For a normal non-data request, the bot can answer without invoking ClickHouse MCP tools.
8. Unsafe or destructive ClickHouse requests are refused.
9. Large ClickHouse result sets are summarized into Slack-safe output.
10. If the MCP server is unavailable or a tool call fails, the bot returns a controlled error message instead of crashing.
