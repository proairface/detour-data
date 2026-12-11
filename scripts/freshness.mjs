// Checks that every weekly data file was refreshed recently, for .github/workflows/freshness.yml.
//
// A weekly workflow that fails on its schedule no longer fails its run (so GitHub sends no mail for
// one bad week, and last week's file stays in place). This check is what notices when that keeps
// happening: for each workflow it finds the newest run on main whose "Commit when changed" step
// succeeded, which is the last time the file was rebuilt (a rebuild with nothing new commits
// nothing, so the file's own commit date says less). It fails when that run is older than the
// workflow's limit, and GitHub mails that failure.
//
// Usage (in the workflow, with GH_TOKEN and GITHUB_REPOSITORY set): node scripts/freshness.mjs

/** Workflow file, the files it writes, and how many days may pass since its last good run. */
export const WATCHED = [
  // Weekly: one failed week is 14 days at the next run; a second failure in a row trips this.
  { workflow: "rest-parkings.yml", files: "rest-parkings, parking-garages, fuel-stations, emission-zones, speed-cameras", maxDays: 16 },
  { workflow: "level-crossings.yml", files: "level-crossings", maxDays: 16 },
  { workflow: "fuel-prices.yml", files: "fuel-prices", maxDays: 16 },
];

export const STEP = "Commit when changed";
const DAY = 24 * 3600 * 1000;

/**
 * The verdict for one workflow: `runs` are its runs on main, newest first, each with the `steps` of
 * its jobs. A run counts when one of its jobs ran STEP to success.
 */
export function verdict(watch, runs, now) {
  const good = runs.find((r) => r.steps.some((s) => s.name === STEP && s.conclusion === "success"));
  const latest = runs[0];
  const lastTry = latest ? `last run ${latest.created_at.slice(0, 10)} (${latest.conclusion ?? latest.status})` : "no runs";
  if (!good) return { ok: false, line: `${watch.workflow} (${watch.files}): no good run among the last ${runs.length}; ${lastTry}` };
  const days = Math.floor((now - Date.parse(good.created_at)) / DAY);
  const ok = days <= watch.maxDays;
  return { ok, days, line: `${watch.workflow} (${watch.files}): last good run ${good.created_at.slice(0, 10)}, ${days} days ago${ok ? "" : `, more than ${watch.maxDays}`}; ${lastTry}` };
}

async function api(path) {
  const res = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/${path}`, {
    headers: { Authorization: `Bearer ${process.env.GH_TOKEN}`, Accept: "application/vnd.github+json", "User-Agent": "detour-data-freshness" },
  });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.json();
}

async function runsWithSteps(workflow) {
  const { workflow_runs: runs } = await api(`actions/workflows/${workflow}/runs?branch=main&status=completed&per_page=10`);
  const out = [];
  for (const r of runs) {
    const { jobs } = await api(`actions/runs/${r.id}/jobs`);
    out.push({ created_at: r.created_at, conclusion: r.conclusion, status: r.status, steps: jobs.flatMap((j) => j.steps ?? []) });
    // The newest good run is all that is needed.
    if (out.at(-1).steps.some((s) => s.name === STEP && s.conclusion === "success")) break;
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let failed = false;
  for (const w of WATCHED) {
    const v = verdict(w, await runsWithSteps(w.workflow), Date.now());
    console.log(`${v.ok ? "fresh" : "STALE"}: ${v.line}`);
    if (!v.ok) { failed = true; console.log(`::error::${v.line}`); }
  }
  process.exit(failed ? 1 : 0);
}
