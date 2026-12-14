import { config } from "../config.js";
import { JobDatabase } from "../db.js";
import { NormalizedJob, TargetsConfig } from "../types.js";
import { collectAtsBoard } from "./atsBoards.js";
import { collectGithubRepo } from "./githubBr.js";
import { collectGoogleJobsQuery } from "./googleJobs.js";
import { passesPrefilter } from "./prefilter.js";
import { collectHimalayas, collectJobicy, collectRemotive } from "./remoteApis.js";

export interface CollectionSourceReport {
  source: string;
  fetched: number;
  kept: number;
  inserted: number;
  error?: string;
}

export interface CollectionSummary {
  total_fetched: number;
  total_kept: number;
  total_inserted: number;
  google_jobs_queries_used: number;
  sources: CollectionSourceReport[];
}

export async function runAllCollectors(
  db: JobDatabase,
  targets: TargetsConfig,
  options: { includeGoogleJobs?: boolean } = {}
): Promise<CollectionSummary> {
  const tasks: Array<{ name: string; run: () => Promise<NormalizedJob[]> }> = [];

  for (const board of targets.ats_boards) {
    if (!board.enabled) continue;
    tasks.push({
      name: `${board.provider}:${board.token}`,
      run: () => collectAtsBoard(board),
    });
  }

  if (targets.remote_apis.remotive?.enabled) {
    const cfg = targets.remote_apis.remotive;
    tasks.push({ name: "remotive", run: () => collectRemotive(cfg) });
  }

  if (targets.remote_apis.himalayas?.enabled) {
    const cfg = targets.remote_apis.himalayas;
    tasks.push({ name: "himalayas", run: () => collectHimalayas(cfg) });
  }

  if (targets.remote_apis.jobicy?.enabled) {
    const cfg = targets.remote_apis.jobicy;
    tasks.push({ name: "jobicy", run: () => collectJobicy(cfg) });
  }

  for (const repo of targets.github_br) {
    if (!repo.enabled) continue;
    tasks.push({
      name: `github:${repo.owner}/${repo.repo}`,
      run: () => collectGithubRepo(repo),
    });
  }

  let googleQueriesUsed = 0;
  const shouldRunGoogle =
    options.includeGoogleJobs !== false &&
    targets.google_jobs.enabled &&
    Boolean(config.serpapiKey);

  if (shouldRunGoogle) {
    for (const q of targets.google_jobs.queries) {
      if (!q.enabled) continue;
      googleQueriesUsed += 1;
      tasks.push({
        name: `google_jobs:${q.gl}:${q.q.slice(0, 28)}`,
        run: () => collectGoogleJobsQuery(q),
      });
    }
  }

  const settled = await Promise.allSettled(
    tasks.map(async (t) => ({ name: t.name, jobs: await t.run() }))
  );

  const summary: CollectionSummary = {
    total_fetched: 0,
    total_kept: 0,
    total_inserted: 0,
    google_jobs_queries_used: googleQueriesUsed,
    sources: [],
  };

  settled.forEach((result, idx) => {
    const taskName = tasks[idx]?.name || "unknown";
    if (result.status === "rejected") {
      summary.sources.push({
        source: taskName,
        fetched: 0,
        kept: 0,
        inserted: 0,
        error: result.reason instanceof Error ? result.reason.message : String(result.reason),
      });
      return;
    }

    const fetchedJobs = result.value.jobs.filter((j) => j.url && j.title);
    const keptJobs = fetchedJobs.filter((j) => passesPrefilter(j, targets.prefilter));
    let inserted = 0;

    for (const job of keptJobs) {
      const res = db.upsertJob(job);
      if (res.inserted) inserted += 1;
    }

    summary.total_fetched += fetchedJobs.length;
    summary.total_kept += keptJobs.length;
    summary.total_inserted += inserted;
    summary.sources.push({
      source: taskName,
      fetched: fetchedJobs.length,
      kept: keptJobs.length,
      inserted,
    });
  });

  return summary;
}
