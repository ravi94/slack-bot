const {
  initializeMcpClient,
  executeModelToolCall: executeMcpToolCall,
  getRawTools,
} = require("../mcp/client");

const GOAL_TARGET_TOOL = {
  type: "function",
  name: "check_goal_target_assignment",
  description:
    "Check whether a goal target is uploaded for a user by querying ClickHouse through the MCP server.",
  parameters: {
    type: "object",
    properties: {
      goal_definition_code: {
        type: "string",
        description: "Goal definition code to look up.",
      },
      user_id: {
        type: "string",
        description: "User id to look up.",
      },
      recurring_frequency: {
        type: "string",
        description: "Recurring frequency for the goal instance.",
        enum: ["DAILY", "WEEKLY", "MONTHLY", "QUARTERLY", "YEARLY", "CUSTOM"],
      },
      start_date: {
        type: "string",
        description: "Goal instance start date in YYYY-MM-DD format.",
      },
    },
    required: [
      "goal_definition_code",
      "user_id",
      "recurring_frequency",
      "start_date",
    ],
    additionalProperties: false,
  },
};

async function initializeTooling() {
  await initializeMcpClient();
  resolveBackingMcpTool();
}

async function closeTooling() {}

function getToolStatus() {
  const backingTool = safelyResolveBackingTool();

  return {
    ready: true,
    toolCount: 1,
    toolNames: [GOAL_TARGET_TOOL.name],
    backingTool: backingTool?.name || null,
  };
}

function listModelTools() {
  return [GOAL_TARGET_TOOL];
}

async function executeModelToolCall({ name, arguments: inputArguments }) {
  if (name !== GOAL_TARGET_TOOL.name) {
    throw new Error(`Tool "${name}" is not available`);
  }

  const validated = validateArguments(inputArguments);
  const query = buildGoalTargetQuery(validated);
  const backingTool = resolveBackingMcpTool();
  const backingArguments = buildBackingToolArguments(backingTool, query);
  const result = await executeMcpToolCall({
    name: backingTool.name,
    arguments: backingArguments,
  });

  return summarizeGoalTargetResult(result, query);
}

function validateArguments(input) {
  if (!input || typeof input !== "object") {
    throw new Error('Tool "check_goal_target_assignment" requires arguments');
  }

  return {
    goalDefinitionCode: normalizeRequiredString(
      input.goal_definition_code,
      "goal_definition_code"
    ),
    userId: normalizeRequiredString(input.user_id, "user_id"),
    recurringFrequency: normalizeRecurringFrequency(input.recurring_frequency),
    startDate: normalizeStartDate(input.start_date),
  };
}

function normalizeRequiredString(value, fieldName) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`Tool argument "${fieldName}" must be a non-empty string`);
  }

  return value.trim();
}

function normalizeRecurringFrequency(value) {
  const normalized = normalizeRequiredString(value, "recurring_frequency").toUpperCase();
  const allowed = new Set([
    "DAILY",
    "WEEKLY",
    "MONTHLY",
    "QUARTERLY",
    "YEARLY",
    "CUSTOM",
  ]);

  if (!allowed.has(normalized)) {
    throw new Error(
      'Tool argument "recurring_frequency" must be one of DAILY, WEEKLY, MONTHLY, QUARTERLY, YEARLY, CUSTOM'
    );
  }

  return normalized;
}

function normalizeStartDate(value) {
  const normalized = normalizeRequiredString(value, "start_date");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    throw new Error('Tool argument "start_date" must be in YYYY-MM-DD format');
  }

  return normalized;
}

function escapeSqlString(value) {
  return String(value).replace(/\\/g, "\\\\").replace(/'/g, "''");
}

function buildGoalTargetQuery({ goalDefinitionCode, userId, recurringFrequency, startDate }) {
  return [
    "SELECT target",
    "FROM vymo_spm.goal_instances FINAL",
    `WHERE user_id = '${escapeSqlString(userId)}'`,
    `AND goal_definition_code = '${escapeSqlString(goalDefinitionCode)}'`,
    `AND recurring_frequency = '${escapeSqlString(recurringFrequency)}'`,
    `AND start_date = '${escapeSqlString(startDate)}'`,
  ].join(" ");
}

function resolveBackingMcpTool() {
  const tools = getRawTools();
  const candidates = tools.filter(isQueryCapableMcpTool);
  const preferred =
    candidates.find((tool) => hasQueryParameter(tool, "query")) ||
    candidates.find((tool) => hasQueryParameter(tool, "sql")) ||
    candidates.find((tool) => hasQueryParameter(tool, "statement")) ||
    candidates[0];

  if (!preferred) {
    throw new Error(
      'No MCP query tool is available for "check_goal_target_assignment"'
    );
  }

  return preferred;
}

function safelyResolveBackingTool() {
  try {
    return resolveBackingMcpTool();
  } catch {
    return null;
  }
}

function isQueryCapableMcpTool(tool) {
  if (!tool || typeof tool.name !== "string") {
    return false;
  }

  const schemaProperties = Object.keys(tool.inputSchema?.properties || {}).map((key) =>
    key.toLowerCase()
  );
  const metadata = `${tool.name} ${tool.description || ""}`.toLowerCase();

  return (
    schemaProperties.includes("query") ||
    schemaProperties.includes("sql") ||
    schemaProperties.includes("statement") ||
    /\b(query|select|sql)\b/.test(metadata)
  );
}

function hasQueryParameter(tool, name) {
  return Boolean(tool?.inputSchema?.properties?.[name]);
}

function buildBackingToolArguments(tool, query) {
  const properties = tool.inputSchema?.properties || {};

  if (properties.query) {
    return { query };
  }
  if (properties.sql) {
    return { sql: query };
  }
  if (properties.statement) {
    return { statement: query };
  }

  return { query };
}

function summarizeGoalTargetResult(result, query) {
  if (result?.isError) {
    throw new Error(result.summary || "ClickHouse MCP query failed");
  }

  const parsed = extractRowsFromResult(result);
  const targetValue = firstTargetValue(parsed);

  if (targetValue === undefined || targetValue === null || targetValue === "") {
    return {
      tool: GOAL_TARGET_TOOL.name,
      ok: true,
      found: false,
      target: null,
      message: "target is not uploaded for the user for this goal",
      query,
    };
  }

  return {
    tool: GOAL_TARGET_TOOL.name,
    ok: true,
    found: true,
    target: targetValue,
    message: `goal has the target value ${targetValue}`,
    query,
  };
}

function extractRowsFromResult(result) {
  const structuredRows = normalizeRowsFromPayload(safelyParseJson(result?.structuredContent));
  if (structuredRows.length > 0) {
    return structuredRows;
  }

  const contentRows = normalizeRowsFromPayload(safelyParseJson(result?.content));
  if (contentRows.length > 0) {
    return contentRows;
  }

  return normalizeRowsFromPayload(parseJsonLines(result?.content));
}

function firstTargetValue(rows) {
  if (!Array.isArray(rows)) {
    return undefined;
  }

  const arrayRow = rows.find((item) => Array.isArray(item) && item.length > 0);
  if (arrayRow) {
    return arrayRow[0];
  }

  const row = rows.find(
    (item) =>
      item &&
      typeof item === "object" &&
      Object.keys(item).some((key) => key.toLowerCase() === "target")
  );

  if (!row) {
    return undefined;
  }

  const targetKey = Object.keys(row).find((key) => key.toLowerCase() === "target");
  return targetKey ? row[targetKey] : undefined;
}

function normalizeRowsFromPayload(payload) {
  if (!payload) {
    return [];
  }

  if (Array.isArray(payload)) {
    return payload;
  }

  if (typeof payload !== "object") {
    return [];
  }

  const candidateKeys = ["data", "rows", "result", "results"];
  for (const key of candidateKeys) {
    if (Array.isArray(payload[key])) {
      return payload[key];
    }
  }

  for (const value of Object.values(payload)) {
    if (Array.isArray(value) && value.every((item) => item && typeof item === "object")) {
      return value;
    }
  }

  if (Object.keys(payload).some((key) => key.toLowerCase() === "target")) {
    return [payload];
  }

  return [];
}

function safelyParseJson(value) {
  if (typeof value !== "string" || value.trim() === "") {
    return null;
  }

  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function parseJsonLines(value) {
  if (typeof value !== "string" || value.trim() === "") {
    return [];
  }

  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => safelyParseJson(line))
    .filter(Boolean);
}

module.exports = {
  initializeTooling,
  closeTooling,
  getToolStatus,
  listModelTools,
  executeModelToolCall,
  __test__: {
    buildGoalTargetQuery,
    buildBackingToolArguments,
    extractRowsFromResult,
    firstTargetValue,
    hasQueryParameter,
    isQueryCapableMcpTool,
    normalizeRowsFromPayload,
    normalizeRecurringFrequency,
    normalizeStartDate,
    resolveBackingMcpTool,
    validateArguments,
  },
};
