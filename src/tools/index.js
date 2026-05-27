const goalTarget = require("./goalTarget");
const goalDefinitions = require("./goalDefinitions");

const TOOL_MODULES = [goalTarget, goalDefinitions];

async function initializeTooling() {
  for (const toolModule of TOOL_MODULES) {
    await toolModule.initializeTooling();
  }
}

async function closeTooling() {
  for (const toolModule of TOOL_MODULES) {
    await toolModule.closeTooling();
  }
}

function getToolStatus() {
  const statuses = TOOL_MODULES.map((toolModule) => toolModule.getToolStatus());

  return {
    ready: statuses.every((status) => status.ready !== false),
    toolCount: statuses.reduce((sum, status) => sum + (status.toolCount || 0), 0),
    toolNames: statuses.flatMap((status) => status.toolNames || []),
    backingTool: statuses.find((status) => status.backingTool)?.backingTool || null,
    goalsServiceBaseUrl:
      statuses.find((status) => status.goalsServiceBaseUrl)?.goalsServiceBaseUrl || null,
  };
}

function listModelTools() {
  return TOOL_MODULES.flatMap((toolModule) => toolModule.listModelTools());
}

async function executeModelToolCall(toolCall) {
  for (const toolModule of TOOL_MODULES) {
    const availableTools = toolModule.listModelTools();
    if (availableTools.some((tool) => tool.name === toolCall.name)) {
      return toolModule.executeModelToolCall(toolCall);
    }
  }

  throw new Error(`Tool "${toolCall.name}" is not available`);
}

module.exports = {
  initializeTooling,
  closeTooling,
  getToolStatus,
  listModelTools,
  executeModelToolCall,
};
