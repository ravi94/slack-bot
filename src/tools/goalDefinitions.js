const GOALS_SERVICE_BASE_URL = (
  process.env.GOALS_SERVICE_BASE_URL || "http://localhost:4568"
).replace(/\/+$/, "");

const GOAL_DEFINITIONS_TOOL = {
  type: "function",
  name: "get_goal_definitions",
  description:
    "Fetch all goal definitions for a client from the goals service.",
  parameters: {
    type: "object",
    properties: {
      clientId: {
        type: "string",
        description: "Client id to fetch goal definitions for.",
      },
    },
    required: ["clientId"],
    additionalProperties: false,
  },
};

async function initializeTooling() {}

async function closeTooling() {}

function getToolStatus() {
  return {
    ready: true,
    toolCount: 1,
    toolNames: [GOAL_DEFINITIONS_TOOL.name],
    goalsServiceBaseUrl: GOALS_SERVICE_BASE_URL,
  };
}

function listModelTools() {
  return [GOAL_DEFINITIONS_TOOL];
}

async function executeModelToolCall({ name, arguments: inputArguments }) {
  if (name !== GOAL_DEFINITIONS_TOOL.name) {
    throw new Error(`Tool "${name}" is not available`);
  }

  const { clientId } = validateArguments(inputArguments);
  const url = buildGoalDefinitionsUrl(clientId);
  const response = await fetch(url, {
    method: "GET",
    headers: {
      "Content-Type": "application/json",
    },
  });

  if (!response.ok) {
    const responseText = await safelyReadResponseText(response);
    throw new Error(
      `Goals service request failed with status ${response.status}${responseText ? `: ${responseText}` : ""}`
    );
  }

  const payload = await response.json();
  const goalDefinitions = normalizeGoalDefinitionsPayload(payload);

  return {
    tool: GOAL_DEFINITIONS_TOOL.name,
    ok: true,
    clientId,
    count: goalDefinitions.length,
    goalDefinitions,
    url,
  };
}

function validateArguments(input) {
  if (!input || typeof input !== "object") {
    throw new Error('Tool "get_goal_definitions" requires arguments');
  }

  return {
    clientId: normalizeRequiredString(input.clientId, "clientId"),
  };
}

function normalizeRequiredString(value, fieldName) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`Tool argument "${fieldName}" must be a non-empty string`);
  }

  return value.trim();
}

function buildGoalDefinitionsUrl(clientId) {
  const encodedClientId = encodeURIComponent(clientId);
  return `${GOALS_SERVICE_BASE_URL}/goals/v1/clients/${encodedClientId}/goaldefinitions/all`;
}

function normalizeGoalDefinitionsPayload(payload) {
  if (!payload || typeof payload !== "object") {
    return [];
  }

  if (Array.isArray(payload.data)) {
    return payload.data;
  }

  if (Array.isArray(payload.goalDefinitions)) {
    return payload.goalDefinitions;
  }

  return [];
}

async function safelyReadResponseText(response) {
  try {
    const text = await response.text();
    return typeof text === "string" ? text.trim() : "";
  } catch {
    return "";
  }
}

module.exports = {
  initializeTooling,
  closeTooling,
  getToolStatus,
  listModelTools,
  executeModelToolCall,
  __test__: {
    buildGoalDefinitionsUrl,
    normalizeGoalDefinitionsPayload,
    validateArguments,
  },
};
