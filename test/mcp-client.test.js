const test = require("node:test");
const assert = require("node:assert/strict");

const mcpClient = require("../src/mcp/client");

function withEnv(vars, fn) {
  const previous = {};
  for (const [key, value] of Object.entries(vars)) {
    previous[key] = process.env[key];
    process.env[key] = value;
  }

  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = value;
        }
      }
    });
}

test("parseCommandArgs handles shell strings and JSON arrays", () => {
  assert.deepEqual(mcpClient.__test__.splitCommandLine("uv run --with mcp-clickhouse"), [
    "uv",
    "run",
    "--with",
    "mcp-clickhouse",
  ]);
  assert.deepEqual(
    mcpClient.__test__.parseCommandArgs('["uv","run","mcp-clickhouse"]', ["fallback"]),
    ["uv", "run", "mcp-clickhouse"]
  );
});

test("isUnsafeSql blocks multi-statement and mutating SQL", () => {
  assert.equal(mcpClient.__test__.isUnsafeSql("select 1"), false);
  assert.equal(mcpClient.__test__.isUnsafeSql("select 1; select 2"), true);
  assert.equal(mcpClient.__test__.isUnsafeSql("drop table demo"), true);
  assert.equal(mcpClient.__test__.isUnsafeSql("select 'drop table demo'"), false);
});

test("tool filtering prefers read-only ClickHouse tools", () => {
  assert.equal(
    mcpClient.__test__.isAllowedClickHouseTool({
      name: "run_select_query",
      description: "Execute a read-only SELECT statement",
      annotations: { readOnlyHint: true },
    }),
    true
  );

  assert.equal(
    mcpClient.__test__.isAllowedClickHouseTool({
      name: "drop_table",
      description: "Delete a table",
      annotations: { destructiveHint: true },
    }),
    false
  );

  assert.equal(
    mcpClient.__test__.isAllowedClickHouseTool({
      name: "dropTable",
      description: "Remove a table",
      annotations: {},
    }),
    false
  );
});

test("OpenAI tool translation preserves schema", () => {
  const openAiTool = mcpClient.__test__.toOpenAiTool({
    name: "run_select_query",
    description: "Read data with SQL",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
      },
      required: ["query"],
    },
    annotations: { readOnlyHint: true },
  });

  assert.equal(openAiTool.type, "function");
  assert.equal(openAiTool.name, "run_select_query");
  assert.deepEqual(openAiTool.parameters.properties.query, { type: "string" });
  assert.deepEqual(openAiTool.parameters.required, ["query"]);
});

test("tool result normalization summarizes content and structured output", () => {
  const normalized = mcpClient.__test__.normalizeToolCallResult(
    "run_select_query",
    {
      content: [
        { type: "text", text: "row 1" },
        { type: "text", text: "row 2" },
      ],
      structuredContent: { rows: [{ id: 1 }] },
      isError: false,
    },
    100
  );

  assert.equal(normalized.ok, true);
  assert.match(normalized.summary, /row 1/);
  assert.match(normalized.structuredContent, /"rows"/);
});

test("readConfig requires ClickHouse and MCP startup settings", async () => {
  await withEnv(
    {
      CLICKHOUSE_MCP_COMMAND: "uv",
      CLICKHOUSE_MCP_ARGS: "run --with mcp-clickhouse --python 3.10 mcp-clickhouse",
      CLICKHOUSE_HOST: "localhost",
      CLICKHOUSE_PORT: "8123",
      CLICKHOUSE_USER: "default",
      CLICKHOUSE_PASSWORD: "",
      CLICKHOUSE_SECURE: "false",
      CLICKHOUSE_VERIFY: "false",
    },
    () => {
      const config = mcpClient.__test__.readConfig();
      assert.equal(config.command, "uv");
      assert.equal(config.serverEnv.CLICKHOUSE_HOST, "localhost");
      assert.equal(config.serverEnv.CLICKHOUSE_SECURE, "false");
      assert.equal(config.args[0], "run");
    }
  );
});
