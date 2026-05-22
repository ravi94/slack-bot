# True MCP-Based ClickHouse Integration Plan

## Goal

Enable the Slack bot to use a real MCP client flow so that, when a user asks for ClickHouse data in Slack, the model can discover and call ClickHouse MCP tools, execute safe read-only queries, and return a concise Slack-friendly answer.

## Current State

- `src/ai.js` performs a single `chat.completions.create(...)` request and expects one final text response.
- `src/index.js` passes stored thread history to `generateReply(...)` and posts the returned string back to Slack.
- There is no MCP client runtime, no external tool execution loop, no ClickHouse integration, and no query/result guardrails.

## Target Architecture

### 1. Replace the one-shot LLM call with a tool-capable agent loop

- Refactor `src/ai.js` into an orchestration layer that can:
  - send conversation history plus available MCP tools to the model
  - detect model-issued tool calls
  - execute those tool calls through the MCP client
  - feed tool results back into the model
  - continue until the model returns a final natural-language answer
- Prefer the OpenAI Responses API or equivalent tool-capable API rather than continuing with a plain one-shot chat completion call.
- Keep the external contract narrow: Slack handlers should still call one function and receive a final answer string plus optional metadata for logging.

### 2. Add an MCP client layer for ClickHouse tools

- Create a new module, for example `src/mcp/client.js`, responsible for:
  - starting or connecting to the configured ClickHouse MCP server
  - negotiating the MCP session
  - listing available tools exposed by that server
  - invoking a named MCP tool with arguments
  - normalizing tool definitions into the format required by the OpenAI tool interface
- Support configuration through environment variables for:
  - MCP transport mode
  - server command and args, or remote MCP endpoint details
  - startup timeout and request timeout
- Treat the MCP client as a singleton process/session owned by the app lifecycle, not per Slack message.

### 3. Register MCP tools with the model

- At startup or first use, fetch tool metadata from the ClickHouse MCP server and convert it into model-callable tool definitions.
- Filter the exposed tools so only the intended ClickHouse query/read tools are visible to the model.
- Inject a system instruction that clearly tells the model:
  - when it should use ClickHouse tools
  - that it must not fabricate data
  - that it should summarize result sets instead of dumping raw output
  - that it must ask for clarification if a data request is ambiguous

### 4. Execute tool calls and iterate until final answer

- Add a loop in `src/ai.js` roughly shaped as:
  1. send messages plus tools to the model
  2. if the model requests tool calls, execute them via the MCP client
  3. append tool results back into the model input
  4. repeat until the model returns final text
- Enforce loop limits:
  - max tool-call rounds per user message
  - max total tool calls
  - per-call timeout
- Surface failures cleanly:
  - MCP server unavailable
  - tool schema mismatch
  - ClickHouse query timeout
  - unauthorized or blocked query attempt
- Return Slack-safe error messages to users and detailed logs to the server console.

### 5. Add guardrails for SQL safety and Slack-safe output

- Introduce a validation layer before any ClickHouse query tool is executed, either in the bot or by requiring an MCP tool that already enforces policy.
- Minimum guardrails:
  - read-only access only
  - reject DDL/DML keywords such as `INSERT`, `UPDATE`, `DELETE`, `DROP`, `ALTER`, `TRUNCATE`
  - restrict multi-statement queries
  - require result row limits
  - apply query timeout and payload size limits
- Add response formatting rules:
  - summarize large result sets
  - cap rows/columns included in Slack
  - prefer bullet summaries and short tables
  - instruct the model to say when results were truncated
- Decide whether schema discovery is model-visible by exposing a schema/introspection MCP tool; if enabled, keep it read-only and bounded.

## Suggested File/Module Changes

- `src/ai.js`
  - convert from one-shot reply generation to multi-step tool orchestration
- `src/index.js`
  - keep Slack flow mostly intact, but allow richer error handling and optional progress messaging for slow MCP queries
- New `src/mcp/client.js`
  - MCP lifecycle, tool discovery, tool invocation
- New `src/mcp/toolRegistry.js`
  - map MCP tool metadata into model tool definitions and apply allowlisting
- New `src/guardrails.js`
  - SQL safety checks, loop caps, result-size caps
- New `src/formatter.js`
  - Slack-safe formatting and truncation behavior
- `.env.example`
  - add MCP transport and ClickHouse server configuration variables
- `README.md`
  - document MCP setup, ClickHouse connection requirements, and operational constraints

## Implementation Steps

1. Introduce MCP configuration and lifecycle
   - define required environment variables
   - add MCP client bootstrap and shutdown behavior
   - verify the bot can connect to the ClickHouse MCP server and list tools

2. Build tool registration and filtering
   - transform MCP tool schemas into OpenAI tool definitions
   - allowlist only the ClickHouse tools intended for the bot
   - add startup logging for discovered and enabled tools

3. Refactor `src/ai.js` into an agent loop
   - swap the current single-response call for a loop that supports tool calls
   - preserve the existing thread-history input shape
   - return only the final assistant text to Slack callers

4. Add query guardrails
   - validate tool inputs before execution
   - enforce read-only behavior, single-statement rules, size limits, and timeouts
   - standardize user-visible error messages for blocked or failed queries

5. Add result formatting for Slack
   - normalize structured tool output
   - summarize large results into concise text
   - include truncation notices where relevant

6. Integrate and harden Slack flow
   - ensure long-running tool calls do not crash the event handler
   - keep error handling deterministic for both mention and thread reply events
   - add observability logs around tool discovery, tool invocation, and loop termination

7. Update docs and examples
   - document required env vars and startup requirements
   - document example user prompts and known limitations
   - document operational expectations for the external MCP server

## Environment Variables To Add

- `OPENAI_MODEL`
  - keep existing model config, but ensure the selected model supports tool calling
- `MCP_TRANSPORT`
  - for example `stdio` or `http`
- `MCP_SERVER_COMMAND`
  - command to launch the ClickHouse MCP server in `stdio` mode
- `MCP_SERVER_ARGS`
  - serialized args for the MCP server process
- `MCP_SERVER_URL`
  - remote endpoint if using network transport
- `MCP_STARTUP_TIMEOUT_MS`
- `MCP_TOOL_TIMEOUT_MS`
- `CLICKHOUSE_MAX_ROWS`
- `CLICKHOUSE_MAX_BYTES`
- `CLICKHOUSE_QUERY_TIMEOUT_MS`

## Model Behavior Rules

- The model should use ClickHouse MCP tools only when the user is asking for data retrieval, aggregation, or schema understanding.
- The model should not claim it queried ClickHouse unless a tool call succeeded.
- The model should avoid returning raw oversized datasets and instead summarize key findings.
- The model should ask for clarification when the request does not specify the dataset, table, or time range well enough to run a safe query.

## Testing Plan

### Unit tests

- tool metadata conversion from MCP schema to OpenAI tool schema
- guardrail rejection for unsafe SQL patterns
- formatter behavior for small, large, empty, and truncated result sets
- agent loop behavior for:
  - no tool call
  - single tool call
  - multiple sequential tool calls
  - tool failure
  - loop limit reached

### Integration tests

- startup with a reachable ClickHouse MCP server
- startup failure with unavailable MCP server
- successful read-only query round-trip from Slack event -> model tool call -> MCP -> final answer
- blocked unsafe query attempt
- large result set summarized instead of dumped

### Manual validation

- ask a normal non-data Slack question and confirm the bot replies without using MCP tools
- ask for a simple ClickHouse count query and confirm the model uses the MCP tool
- ask for a broad dataset and confirm truncation/summarization behavior
- ask for a write/destructive query and confirm the bot refuses

## Open Decisions I Recommend

- Use read-only ClickHouse credentials only, even if additional validation exists in the bot.
- Prefer a single dedicated MCP-exposed query tool plus optional schema-inspection tool, rather than exposing a broad arbitrary tool surface.
- Prefer `stdio` transport first if the MCP server runs alongside the bot; prefer remote transport only if the MCP server is centrally hosted.
- Prefer strict result caps and concise summaries because Slack is not a data-table UI.

## Definition of Done

- The bot can connect to a ClickHouse MCP server at runtime.
- The model sees the allowed MCP tools and can call them.
- Tool calls are executed and looped back into the model until a final answer is produced.
- Unsafe or oversized queries are blocked or constrained.
- Slack users receive concise, correct answers based on actual ClickHouse results.
