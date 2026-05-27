const test = require("node:test");
const assert = require("node:assert/strict");

const goalDefinitions = require("../src/tools/goalDefinitions");

test("buildGoalDefinitionsUrl creates the expected goals-service URL", () => {
  const url = goalDefinitions.__test__.buildGoalDefinitionsUrl("njm");

  assert.equal(
    url,
    "http://localhost:4568/goals/v1/clients/njm/goaldefinitions/all"
  );
});

test("normalizeGoalDefinitionsPayload returns goal definitions from data", () => {
  const rows = goalDefinitions.__test__.normalizeGoalDefinitionsPayload({
    data: [{ code: "gwp" }, { code: "nbp" }],
  });

  assert.deepEqual(rows, [{ code: "gwp" }, { code: "nbp" }]);
});

test("validateArguments enforces a non-empty clientId", () => {
  const validated = goalDefinitions.__test__.validateArguments({
    clientId: " njm ",
  });

  assert.equal(validated.clientId, "njm");

  assert.throws(
    () => goalDefinitions.__test__.validateArguments({ clientId: "" }),
    /clientId/
  );
});
