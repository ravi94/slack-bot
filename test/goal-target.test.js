const test = require("node:test");
const assert = require("node:assert/strict");

const goalTarget = require("../src/tools/goalTarget");

test("buildGoalTargetQuery creates the expected ClickHouse SQL", () => {
  const query = goalTarget.__test__.buildGoalTargetQuery({
    goalDefinitionCode: "aiaindonesia_ABMMorningHuddleActivity_gjncgvccn5",
    userId: "01952319",
    recurringFrequency: "DAILY",
    startDate: "2024-05-27",
  });

  assert.equal(
    query,
    "SELECT target FROM vymo_spm.goal_instances FINAL WHERE user_id = '01952319' AND goal_definition_code = 'aiaindonesia_ABMMorningHuddleActivity_gjncgvccn5' AND recurring_frequency = 'DAILY' AND start_date = '2024-05-27'"
  );
});

test("buildBackingToolArguments maps SQL into a query-like MCP schema", () => {
  assert.deepEqual(
    goalTarget.__test__.buildBackingToolArguments(
      { inputSchema: { properties: { query: { type: "string" } } } },
      "select 1"
    ),
    { query: "select 1" }
  );

  assert.deepEqual(
    goalTarget.__test__.buildBackingToolArguments(
      { inputSchema: { properties: { sql: { type: "string" } } } },
      "select 1"
    ),
    { sql: "select 1" }
  );
});

test("isQueryCapableMcpTool detects likely ClickHouse query tools", () => {
  assert.equal(
    goalTarget.__test__.isQueryCapableMcpTool({
      name: "run_select_query",
      description: "Execute a read-only SELECT statement",
      inputSchema: { properties: { query: { type: "string" } } },
    }),
    true
  );

  assert.equal(
    goalTarget.__test__.isQueryCapableMcpTool({
      name: "describe_table",
      description: "List database metadata",
      inputSchema: { properties: { table: { type: "string" } } },
    }),
    false
  );
});

test("extractRowsFromResult understands JSON payloads from MCP", () => {
  const rows = goalTarget.__test__.extractRowsFromResult({
    structuredContent: JSON.stringify({
      data: [{ target: 42 }],
    }),
  });

  assert.deepEqual(rows, [{ target: 42 }]);
  assert.equal(goalTarget.__test__.firstTargetValue(rows), 42);
});

test("extractRowsFromResult understands structured rows payloads", () => {
  const rows = goalTarget.__test__.extractRowsFromResult({
    structuredContent: JSON.stringify({
      rows: [{ target: 84 }],
    }),
  });

  assert.deepEqual(rows, [{ target: 84 }]);
  assert.equal(goalTarget.__test__.firstTargetValue(rows), 84);
});

test("firstTargetValue is case-insensitive for target column names", () => {
  const rows = goalTarget.__test__.extractRowsFromResult({
    structuredContent: JSON.stringify({
      rows: [{ TARGET: 99 }],
    }),
  });

  assert.deepEqual(rows, [{ TARGET: 99 }]);
  assert.equal(goalTarget.__test__.firstTargetValue(rows), 99);
});

test("firstTargetValue reads the first column from positional row arrays", () => {
  const rows = [["2002.00"]];

  assert.equal(goalTarget.__test__.firstTargetValue(rows), "2002.00");
});

test("validateArguments enforces frequency and date shape", () => {
  const validated = goalTarget.__test__.validateArguments({
    goal_definition_code: "goal_1",
    user_id: "user_1",
    recurring_frequency: "daily",
    start_date: "2024-05-27",
  });

  assert.equal(validated.recurringFrequency, "DAILY");
  assert.equal(validated.startDate, "2024-05-27");

  assert.throws(
    () =>
      goalTarget.__test__.validateArguments({
        goal_definition_code: "goal_1",
        user_id: "user_1",
        recurring_frequency: "INVALID",
        start_date: "2024-05-27",
      }),
    /recurring_frequency/
  );
});
