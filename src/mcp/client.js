const path = require("node:path");

const DEFAULT_SERVER_COMMAND = "uv";
const DEFAULT_SERVER_ARGS = [
  "run",
  "--with",
  "mcp-clickhouse",
  "--python",
  "3.10",
  "mcp-clickhouse",
];
const DEFAULT_TOOL_TIMEOUT_MS = 60_000;
const DEFAULT_STARTUP_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_TEXT_CHARS = 4_000;

let sdkPromise = null;
let clientState = null;
let initPromise = null;

/**
 * Reads a required environment variable and trims the value.
 * @param {string} name - Environment variable name.
 * @param {string} [label=name] - Human-readable label for error messages.
 * @returns {string} Required environment variable value.
 * @throws {Error} Throws when the variable is missing or blank.
 */
function getRequiredEnvValue(name, label = name) {
  const value = process.env[name];
  if (value === undefined || value === null || String(value).trim() === "") {
    throw new Error(`Missing ${label}`);
  }

  return String(value).trim();
}

/**
 * Reads an optional environment variable and trims the value.
 * @param {string} name - Environment variable name.
 * @param {string} [defaultValue=""] - Fallback when the variable is missing.
 * @returns {string} Optional environment variable value.
 */
function getOptionalEnvValue(name, defaultValue = "") {
  const value = process.env[name];
  if (value === undefined || value === null || String(value).trim() === "") {
    return defaultValue;
  }

  return String(value).trim();
}

/**
 * Parses a boolean environment variable with a default fallback.
 * @param {string} name - Environment variable name.
 * @param {boolean} [defaultValue=false] - Default value when unset.
 * @returns {boolean} Parsed boolean value.
 */
function parseBooleanEnv(name, defaultValue = false) {
  const value = process.env[name];
  if (value === undefined || value === null || String(value).trim() === "") {
    return defaultValue;
  }

  return String(value).trim().toLowerCase() === "true";
}

/**
 * Parses a positive integer environment variable.
 * @param {string} name - Environment variable name.
 * @param {number} defaultValue - Fallback when the variable is unset.
 * @returns {number} Parsed integer value.
 * @throws {Error} Throws when the value is not a positive number.
 */
function parseIntegerEnv(name, defaultValue) {
  const value = process.env[name];
  if (value === undefined || value === null || String(value).trim() === "") {
    return defaultValue;
  }

  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`Environment variable ${name} must be a positive number`);
  }

  return Math.floor(parsed);
}

/**
 * Parses the ClickHouse MCP command arguments from either JSON or shell syntax.
 * @param {string|undefined|null} rawValue - Raw environment value.
 * @param {Array<string>} fallback - Default argv when the env var is unset.
 * @returns {Array<string>} Parsed command arguments.
 */
function parseCommandArgs(rawValue, fallback) {
  if (rawValue === undefined || rawValue === null || String(rawValue).trim() === "") {
    return [...fallback];
  }

  const trimmed = String(rawValue).trim();
  if (trimmed.startsWith("[")) {
    const parsed = JSON.parse(trimmed);
    if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== "string")) {
      throw new Error("CLICKHOUSE_MCP_ARGS must be a JSON array of strings or a shell-style string");
    }

    return parsed.map((item) => item.trim()).filter(Boolean);
  }

  return splitCommandLine(trimmed);
}

/**
 * Splits a shell-style command line into argv segments.
 * @param {string} commandLine - Raw command line string.
 * @returns {Array<string>} Parsed command arguments.
 * @throws {Error} Throws when a quoted string is unterminated.
 */
function splitCommandLine(commandLine) {
  const args = [];
  let current = "";
  let quote = null;
  let escaping = false;

  for (const char of commandLine) {
    if (escaping) {
      current += char;
      escaping = false;
      continue;
    }

    if (char === "\\") {
      escaping = true;
      continue;
    }

    if (quote) {
      if (char === quote) {
        quote = null;
      } else {
        current += char;
      }
      continue;
    }

    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }

    if (/\s/.test(char)) {
      if (current) {
        args.push(current);
        current = "";
      }
      continue;
    }

    current += char;
  }

  if (quote) {
    throw new Error("Unterminated quoted string in CLICKHOUSE_MCP_ARGS");
  }

  if (escaping) {
    current += "\\";
  }

  if (current) {
    args.push(current);
  }

  return args;
}

/**
 * Builds the complete configuration used to launch the local MCP server.
 * @returns {Object} MCP configuration object.
 */
function readConfig() {
  const command = getOptionalEnvValue("CLICKHOUSE_MCP_COMMAND", DEFAULT_SERVER_COMMAND);
  if (!command) {
    throw new Error("Missing CLICKHOUSE_MCP_COMMAND");
  }

  const args = parseCommandArgs(process.env.CLICKHOUSE_MCP_ARGS, DEFAULT_SERVER_ARGS);
  const startupTimeoutMs = parseIntegerEnv(
    "CLICKHOUSE_MCP_STARTUP_TIMEOUT_MS",
    DEFAULT_STARTUP_TIMEOUT_MS
  );
  const toolTimeoutMs = parseIntegerEnv(
    "CLICKHOUSE_TOOL_TIMEOUT_MS",
    DEFAULT_TOOL_TIMEOUT_MS
  );
  const maxTextChars = parseIntegerEnv(
    "CLICKHOUSE_MCP_MAX_TEXT_CHARS",
    DEFAULT_MAX_TEXT_CHARS
  );

  const host = getRequiredEnvValue("CLICKHOUSE_HOST");
  const port = getRequiredEnvValue("CLICKHOUSE_PORT");
  const user = getRequiredEnvValue("CLICKHOUSE_USER");
  const password = getOptionalEnvValue("CLICKHOUSE_PASSWORD", "");
  const secure = parseBooleanEnv("CLICKHOUSE_SECURE", false);
  const verify = parseBooleanEnv("CLICKHOUSE_VERIFY", secure);
  const database = getOptionalEnvValue("CLICKHOUSE_DATABASE", "");
  const connectTimeout = getOptionalEnvValue("CLICKHOUSE_CONNECT_TIMEOUT", "30");
  const sendReceiveTimeout = getOptionalEnvValue("CLICKHOUSE_SEND_RECEIVE_TIMEOUT", "30");
  const clickhouseMcpTransport = getOptionalEnvValue(
    "CLICKHOUSE_MCP_SERVER_TRANSPORT",
    "stdio"
  );
  const cwd = getOptionalEnvValue("CLICKHOUSE_MCP_CWD", process.cwd());
  const uvCacheDir = getOptionalEnvValue(
    "UV_CACHE_DIR",
    path.resolve(cwd, ".cache", "uv")
  );
  const uvPythonInstallDir = getOptionalEnvValue(
    "UV_PYTHON_INSTALL_DIR",
    path.resolve(cwd, ".local", "share", "uv", "python")
  );

  return {
    command,
    args,
    startupTimeoutMs,
    toolTimeoutMs,
    maxTextChars,
    cwd,
    serverEnv: {
      CLICKHOUSE_HOST: host,
      CLICKHOUSE_PORT: port,
      CLICKHOUSE_USER: user,
      CLICKHOUSE_PASSWORD: password,
      CLICKHOUSE_SECURE: secure ? "true" : "false",
      CLICKHOUSE_VERIFY: verify ? "true" : "false",
      CLICKHOUSE_CONNECT_TIMEOUT: connectTimeout,
      CLICKHOUSE_SEND_RECEIVE_TIMEOUT: sendReceiveTimeout,
      CLICKHOUSE_DATABASE: database,
      CLICKHOUSE_MCP_SERVER_TRANSPORT: clickhouseMcpTransport,
      UV_CACHE_DIR: uvCacheDir,
      UV_PYTHON_INSTALL_DIR: uvPythonInstallDir,
    },
  };
}

/**
 * Loads the MCP SDK lazily so startup only pays the import cost once.
 * @returns {Promise<Object>} Imported MCP SDK module.
 */
async function loadSdk() {
  if (!sdkPromise) {
    sdkPromise = import("@modelcontextprotocol/client");
  }

  return sdkPromise;
}

/**
 * Starts the ClickHouse MCP client and caches the discovered tool catalog.
 * @returns {Promise<Object>} Initialized MCP client state.
 */
async function initializeMcpClient() {
  if (clientState?.ready) {
    return clientState;
  }

  if (initPromise) {
    return initPromise;
  }

  initPromise = (async () => {
    const config = readConfig();
    const { Client, StdioClientTransport, getDefaultEnvironment } = await loadSdk();

    // Step 1: Spawn the official ClickHouse MCP server as a local stdio process.
    const transport = new StdioClientTransport({
      command: config.command,
      args: config.args,
      cwd: config.cwd,
      env: {
        ...getDefaultEnvironment(),
        ...config.serverEnv,
      },
      stderr: "inherit",
    });

    // Step 2: Connect the MCP client and discover the server's available tools.
    const client = new Client({
      name: "slack-ai-thread-bot",
      version: "1.0.0",
    });

    client.onerror = (error) => {
      console.error("ClickHouse MCP transport error", {
        message: error?.message,
      });
    };

    client.onclose = () => {
      if (clientState?.ready) {
        console.warn("ClickHouse MCP connection closed");
      }
      clientState = null;
    };

    try {
      await client.connect(transport);

      // Step 3: Collect tools across all pages, then keep only the safe read-only set.
      const discoveredTools = await listAllTools(client, config.startupTimeoutMs);
      const allowedTools = discoveredTools.filter(isAllowedClickHouseTool);

      if (allowedTools.length === 0) {
        throw new Error(
          "No read-only ClickHouse tools were discovered from the MCP server"
        );
      }

      const toolsByName = new Map();
      const openAiTools = allowedTools.map((tool) => {
        toolsByName.set(tool.name, tool);
        return toOpenAiTool(tool);
      });

      clientState = {
        client,
        transport,
        openAiTools,
        toolsByName,
        rawTools: allowedTools,
        config,
        ready: true,
      };

      return clientState;
    } catch (error) {
      await safeClose(client, transport);
      const message = error?.message || "Unknown MCP startup error";
      throw new Error(`Failed to start ClickHouse MCP server: ${message}`);
    } finally {
      initPromise = null;
    }
  })();

  return initPromise;
}

/**
 * Enumerates all tools exposed by the remote MCP server.
 * @param {Object} client - Connected MCP client instance.
 * @param {number} timeoutMs - Timeout to apply to each list call.
 * @returns {Promise<Array<Object>>} Complete tool list.
 */
async function listAllTools(client, timeoutMs) {
  const tools = [];
  let cursor;

  do {
    const result = await client.listTools(
      cursor ? { cursor } : undefined,
      { timeout: timeoutMs }
    );
    tools.push(...(result.tools || []));
    cursor = result.nextCursor;
  } while (cursor);

  return tools;
}

/**
 * Converts one MCP tool descriptor into an OpenAI function tool definition.
 * @param {Object} tool - MCP tool descriptor.
 * @returns {{type: string, name: string, description: string, parameters: Object}} OpenAI-compatible tool definition.
 */
function toOpenAiTool(tool) {
  return {
    type: "function",
    name: tool.name,
    description: buildToolDescription(tool),
    parameters: normalizeJsonSchema(tool.inputSchema),
  };
}

/**
 * Builds a short, descriptive label for a tool so model-visible metadata stays useful.
 * @param {Object} tool - MCP tool descriptor.
 * @returns {string} Human-readable tool description.
 */
function buildToolDescription(tool) {
  const parts = [];

  if (tool.annotations?.readOnlyHint) {
    parts.push("read-only");
  }
  if (tool.annotations?.destructiveHint) {
    parts.push("destructive");
  }
  if (tool.execution?.taskSupport) {
    parts.push(`task-support:${tool.execution.taskSupport}`);
  }

  const description = tool.description || "ClickHouse MCP tool";
  if (parts.length === 0) {
    return description;
  }

  return `[${parts.join(", ")}] ${description}`;
}

/**
 * Normalizes an arbitrary JSON Schema into the object shape expected by OpenAI tools.
 * @param {Object} schema - Source schema from MCP.
 * @returns {Object} Normalized object schema.
 */
function normalizeJsonSchema(schema) {
  if (!schema || typeof schema !== "object") {
    return {
      type: "object",
      properties: {},
      additionalProperties: true,
    };
  }

  const normalized = JSON.parse(JSON.stringify(schema));
  if (normalized.type !== "object") {
    return {
      type: "object",
      properties: {},
      additionalProperties: true,
    };
  }

  if (!normalized.properties) {
    normalized.properties = {};
  }

  return normalized;
}

/**
 * Applies a conservative allowlist to decide whether a ClickHouse tool can be exposed.
 * @param {Object} tool - MCP tool descriptor.
 * @returns {boolean} True when the tool appears to be read-only.
 */
function isAllowedClickHouseTool(tool) {
  if (!tool || typeof tool.name !== "string") {
    return false;
  }

  const name = tool.name.toLowerCase();
  const description = String(tool.description || "").toLowerCase();
  const annotations = tool.annotations || {};

  if (annotations.destructiveHint) {
    return false;
  }

  if (isExplicitlyDangerousTool(name, description)) {
    return false;
  }

  if (annotations.readOnlyHint) {
    return true;
  }

  return isLikelyReadOnlyTool(name, description);
}

/**
 * Detects dangerous or write-capable tool names and descriptions.
 * @param {string} name - Tool name.
 * @param {string} description - Tool description.
 * @returns {boolean} True when the tool appears destructive or mutating.
 */
function isExplicitlyDangerousTool(name, description) {
  const combined = normalizeToolText(`${name} ${description}`);
  return /(^|\s)(insert|update|delete|drop|alter|truncate|create|attach|detach|optimize|replace|rename|grant|revoke|kill|system)(\s|$)/i.test(
    combined
  );
}

/**
 * Heuristically detects tools that are likely to be read-only.
 * @param {string} name - Tool name.
 * @param {string} description - Tool description.
 * @returns {boolean} True when the tool appears safe to expose.
 */
function isLikelyReadOnlyTool(name, description) {
  const safeName = /(^|\s)(select|query|list|show|describe|explain|schema|table|database|column|metadata|inspect|search|read)(\s|$)/i.test(
    normalizeToolText(name)
  );
  const safeDescription = /(^|\s)(select|query|list|show|describe|explain|schema|read-only|read only)(\s|$)/i.test(
    normalizeToolText(description)
  );

  return safeName || safeDescription;
}

/**
 * Normalizes tool metadata into lower-case space-separated text for matching.
 * @param {string} value - Raw tool name or description.
 * @returns {string} Normalized text.
 */
function normalizeToolText(value) {
  return String(value || "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_\-./]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Checks whether a SQL string is unsafe for ClickHouse execution.
 * @param {string} sql - SQL text to inspect.
 * @returns {boolean} True when the query should be blocked.
 */
function isUnsafeSql(sql) {
  if (typeof sql !== "string" || !sql.trim()) {
    return false;
  }

  const normalized = stripCommentsAndLiterals(sql)
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

  if (!normalized) {
    return false;
  }

  const statements = normalized
    .split(";")
    .map((statement) => statement.trim())
    .filter(Boolean);

  if (statements.length > 1) {
    return true;
  }

  return /(^|\s)(insert|update|delete|drop|alter|truncate|create|attach|detach|optimize|replace|rename|grant|revoke|kill|system)\b/i.test(
    normalized
  );
}

/**
 * Removes comments and quoted strings before SQL safety inspection.
 * @param {string} sql - Raw SQL text.
 * @returns {string} Sanitized SQL text.
 */
function stripCommentsAndLiterals(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\n\r]*/g, " ")
    .replace(/#.*$/gm, " ")
    .replace(/'([^'\\]|\\.)*'/g, "''")
    .replace(/"([^"\\]|\\.)*"/g, '""')
    .replace(/`([^`\\]|\\.)*`/g, "``");
}

/**
 * Validates tool arguments and blocks SQL payloads that violate the safety rules.
 * @param {string} toolName - Tool being executed.
 * @param {Object} input - Tool arguments object.
 * @returns {void}
 * @throws {Error} Throws when a nested SQL field looks unsafe.
 */
function validateToolArguments(toolName, input) {
  if (!input || typeof input !== "object") {
    return;
  }

  const sqlFields = [];
  collectSqlLikeFields(input, [], sqlFields);

  for (const { path, value } of sqlFields) {
    if (typeof value === "string" && isUnsafeSql(value)) {
      throw new Error(
        `Blocked unsafe ClickHouse SQL in tool "${toolName}" at "${path}"`
      );
    }
  }
}

/**
 * Walks an arbitrary value and records all string fields that might contain SQL.
 * @param {*} value - Value to traverse.
 * @param {Array<string>} pathParts - Current object path.
 * @param {Array<Object>} results - Accumulator for discovered string fields.
 * @returns {void}
 */
function collectSqlLikeFields(value, pathParts, results) {
  if (typeof value === "string") {
    results.push({
      path: pathParts.join(".") || "(root)",
      value,
    });
    return;
  }

  if (Array.isArray(value)) {
    value.forEach((item, index) => collectSqlLikeFields(item, [...pathParts, String(index)], results));
    return;
  }

  if (!value || typeof value !== "object") {
    return;
  }

  for (const [key, childValue] of Object.entries(value)) {
    collectSqlLikeFields(childValue, [...pathParts, key], results);
  }
}

/**
 * Executes one model-requested tool through the live MCP client.
 * @param {Object} params - Tool execution parameters.
 * @param {string} params.name - Tool name.
 * @param {Object} params.arguments - Tool arguments object.
 * @returns {Promise<Object>} Normalized tool execution result.
 */
async function executeModelToolCall({ name, arguments: inputArguments }) {
  const state = await initializeMcpClient();
  const tool = state.toolsByName.get(name);

  if (!tool) {
    throw new Error(`MCP tool "${name}" is not available`);
  }

  validateToolArguments(name, inputArguments);

  const result = await state.client.callTool(
    {
      name,
      arguments: inputArguments || {},
    },
    {
      timeout: state.config.toolTimeoutMs,
    }
  );

  return normalizeToolCallResult(name, result, state.config.maxTextChars);
}

/**
 * Normalizes raw MCP tool output for safe reuse in the LLM loop.
 * @param {string} toolName - Tool name.
 * @param {Object} result - Raw MCP tool result.
 * @param {number} maxTextChars - Maximum text length to retain.
 * @returns {Object} Sanitized tool execution payload.
 */
function normalizeToolCallResult(toolName, result, maxTextChars) {
  const contentText = summarizeToolContent(result.content, maxTextChars);
  const structuredContent = summarizeStructuredContent(
    result.structuredContent,
    maxTextChars
  );

  return {
    tool: toolName,
    ok: !result.isError,
    isError: Boolean(result.isError),
    summary: contentText || structuredContent || "No content returned from tool.",
    content: contentText || null,
    structuredContent: structuredContent || null,
    truncated:
      (typeof contentText === "string" && contentText.endsWith("...[truncated]")) ||
      (typeof structuredContent === "string" && structuredContent.endsWith("...[truncated]")),
  };
}

/**
 * Converts tool content blocks into a compact Slack-safe text summary.
 * @param {*} content - Tool content payload.
 * @param {number} maxTextChars - Maximum text length to retain.
 * @returns {string} Text summary of the content.
 */
function summarizeToolContent(content, maxTextChars) {
  if (typeof content === "string") {
    return truncateString(content, maxTextChars);
  }

  if (!Array.isArray(content) || content.length === 0) {
    return "";
  }

  const parts = content.map((item) => {
    if (!item || typeof item !== "object") {
      return truncateString(String(item), maxTextChars);
    }

    if (item.type === "text") {
      return truncateString(String(item.text || ""), maxTextChars);
    }

    if (item.type === "image") {
      return `[image content omitted${item.mimeType ? `: ${item.mimeType}` : ""}]`;
    }

    if (item.type === "resource") {
      return `[resource omitted${item.resource?.uri ? `: ${item.resource.uri}` : ""}]`;
    }

    return truncateString(JSON.stringify(item), maxTextChars);
  });

  return truncateString(parts.filter(Boolean).join("\n"), maxTextChars);
}

/**
 * Serializes structured tool output into a bounded JSON string.
 * @param {*} structuredContent - Structured MCP output.
 * @param {number} maxTextChars - Maximum text length to retain.
 * @returns {string} Truncated JSON string or an empty string.
 */
function summarizeStructuredContent(structuredContent, maxTextChars) {
  if (!structuredContent) {
    return "";
  }

  const json = JSON.stringify(structuredContent);
  return truncateString(json, maxTextChars);
}

/**
 * Truncates a string to a maximum number of characters.
 * @param {string} text - Text to truncate.
 * @param {number} maxChars - Maximum length to preserve.
 * @returns {string} Original or truncated text.
 */
function truncateString(text, maxChars) {
  if (typeof text !== "string") {
    return "";
  }

  if (text.length <= maxChars) {
    return text;
  }

  return `${text.slice(0, maxChars).trimEnd()}...[truncated]`;
}

/**
 * Closes the MCP client and its transport while swallowing shutdown noise.
 * @param {Object|null} client - Connected MCP client instance.
 * @param {Object|null} transport - Underlying transport instance.
 * @returns {Promise<void>} Resolves after the shutdown attempt completes.
 */
async function safeClose(client, transport) {
  try {
    if (client) {
      await client.close();
      return;
    }
  } catch (error) {
    console.warn("Error while closing ClickHouse MCP client", {
      message: error?.message,
    });
  }

  try {
    if (transport) {
      await transport.close();
    }
  } catch (error) {
    console.warn("Error while closing ClickHouse MCP transport", {
      message: error?.message,
    });
  }
}

/**
 * Closes the cached MCP client state and clears the singleton.
 * @returns {Promise<void>} Resolves after shutdown.
 */
async function closeMcpClient() {
  const state = clientState;
  clientState = null;

  if (!state) {
    return;
  }

  await safeClose(state.client, state.transport);
}

/**
 * Returns the current MCP startup status for logging and diagnostics.
 * @returns {{ready: boolean, toolCount: number, command: string}} MCP status snapshot.
 */
function getMcpStatus() {
  return {
    ready: Boolean(clientState?.ready),
    toolCount: clientState?.openAiTools?.length || 0,
    command: process.env.CLICKHOUSE_MCP_COMMAND || DEFAULT_SERVER_COMMAND,
  };
}

/**
 * Returns the OpenAI-compatible tool definitions currently exposed to the model.
 * @returns {Array<Object>} Allowed tool definitions.
 */
function getAllowedTools() {
  return clientState?.openAiTools || [];
}

/**
 * Returns the raw MCP tools discovered from the ClickHouse server.
 * @returns {Array<Object>} Raw tool descriptors.
 */
function getRawTools() {
  return clientState?.rawTools || [];
}

module.exports = {
  initializeMcpClient,
  listModelTools,
  executeModelToolCall,
  closeMcpClient,
  getMcpStatus,
  getRawTools,
  __test__: {
    parseCommandArgs,
    splitCommandLine,
    isUnsafeSql,
    isAllowedClickHouseTool,
    toOpenAiTool,
    normalizeJsonSchema,
    summarizeToolContent,
    summarizeStructuredContent,
    normalizeToolCallResult,
    truncateString,
    readConfig,
    stripCommentsAndLiterals,
    validateToolArguments,
  },
};

/**
 * Loads the cached MCP client and returns the current OpenAI tool list.
 * @returns {Promise<Array<Object>>} Available tool definitions for the model.
 */
async function listModelTools() {
  const state = await initializeMcpClient();
  return state.openAiTools;
}
