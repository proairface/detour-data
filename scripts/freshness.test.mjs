import { test } from "node:test";
import assert from "node:assert/strict";
import { STEP, verdict, WATCHED } from "./freshness.mjs";

const w = { workflow: "x.yml", files: "x", maxDays: 16 };
const now = Date.parse("2026-12-20T12:00:00Z");
const run = (date, conclusion, stepConclusion) => ({ created_at: `${date}T05:00:00Z`, conclusion, status: "completed", steps: [{ name: "Tests", conclusion: "success" }, { name: STEP, conclusion: stepConclusion }] });

test("a good run within the limit is fresh, whatever failed after it", () => {
  const v = verdict(w, [run("2026-12-14", "success", "failure"), run("2026-12-07", "success", "success")], now);
  assert.equal(v.ok, true);
  assert.equal(v.days, 13);
  assert.match(v.line, /last good run 2026-12-07, 13 days ago; last run 2026-12-14/);
});

test("two failed weeks in a row trip the limit", () => {
  const v = verdict(w, [run("2026-12-14", "success", "skipped"), run("2026-12-03", "success", "success")], now);
  assert.equal(v.ok, false);
  assert.match(v.line, /17 days ago, more than 16/);
});

test("no good run at all, or no runs, is stale", () => {
  assert.equal(verdict(w, [run("2026-12-14", "failure", "skipped")], now).ok, false);
  const none = verdict(w, [], now);
  assert.equal(none.ok, false);
  assert.match(none.line, /no runs/);
});

test("every watched workflow file exists and has the step this looks for", async () => {
  const { readFileSync } = await import("node:fs");
  for (const { workflow } of WATCHED) {
    const yml = readFileSync(new URL(`../.github/workflows/${workflow}`, import.meta.url), "utf8");
    assert.ok(yml.includes(`name: ${STEP}`), workflow);
    assert.ok(yml.includes("continue-on-error: ${{ github.event_name == 'schedule' }}"), workflow);
  }
});
