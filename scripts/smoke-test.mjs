import assert from "node:assert/strict";

const baseUrl = process.env.APP_URL || "http://localhost:3000";

async function getJson(path, init) {
  const response = await fetch(`${baseUrl}${path}`, init);
  const raw = await response.text();
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    throw new Error(`${path} returned ${response.status} and non-JSON content: ${raw.slice(0, 200)}`);
  }
  assert.equal(response.ok, true, `${path} failed: ${JSON.stringify(body)}`);
  return body;
}

const health = await getJson("/api/health");
assert.equal(health.ok, true);
assert.ok(health.deals > 0, "Deals board should contain records");
assert.ok(health.workOrders > 0, "Work Orders board should contain records");

const questions = [
  ["How is our pipeline looking for Renewables?", "pipeline", true],
  ["What is our revenue and receivables position?", "revenue", true],
  ["Show operational status by sector", "operations", true],
  ["Give me an aggregate leadership update", "leadership", true],
  ["Tell me a joke", null, false],
];

for (const [question, intent, expectsMetrics] of questions) {
  const result = await getJson("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question }),
  });
  assert.equal(result.plan.intent, intent, `Unexpected intent for: ${question}`);
  assert.equal(result.metrics.length > 0, expectsMetrics, `Unexpected metric state for: ${question}`);
  assert.ok(result.answer, `Missing answer for: ${question}`);
}

console.log(`Smoke test passed against ${baseUrl}: ${health.deals} Deals, ${health.workOrders} Work Orders, ${questions.length} conversational scenarios.`);
