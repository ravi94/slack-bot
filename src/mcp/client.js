async function listModelTools() {
  return [];
}

async function executeModelToolCall({ name }) {
  throw new Error(`MCP tool "${name}" is not available`);
}

module.exports = {
  listModelTools,
  executeModelToolCall,
};
