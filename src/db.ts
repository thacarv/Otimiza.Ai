import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  AIProvider,
  JobStatus,
  NormalizedJob,
  ResumeLanguage,
  ResumeV1Output,
  SeniorityLevel,
  TriageResult,
} from "./types.js";

export interface JobRow {
  id: number;
  url_hash: string;
  external_id: string;
  source: string;
  company: string;
  title: string;
  location: string;
  remote_policy: string;
  url: string;
  description: string;
  published_at: string | null;
  status: JobStatus;
  triage_score: number | null;
  triage_language: ResumeLanguage | null;
  triage_seniority: SeniorityLevel | null;
  triage_summary_pt: string | null;
  triage_matched_skills: string | null;
  triage_gaps: string | null;
  triage_reasoning_pt: string | null;
  created_at: string;
  updated_at: string;
}

export interface ResumeRow {
  id: number;
  job_id: number;
  provider: AIProvider;
  model: string;
  language: ResumeLanguage;
  resume_json: string;
  job_snapshot: string;
  created_at: string;
}

export function normalizeUrlForHash(url: string): string {
  try {
    const parsed = new URL(url.trim());
    parsed.hash = "";
    const trackingParams = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "ref"];
    for (const p of trackingParams) parsed.searchParams.delete(p);
    return parsed.toString().replace(/\/+$/, "").toLowerCase();
  } catch {
    return url.trim().toLowerCase();
  }
}

export function hashJobUrl(url: string, fallbackKey = ""): string {
  const base = url ? normalizeUrlForHash(url) : fallbackKey;
  return crypto.createHash("sha256").update(base).digest("hex");
}

export class JobDatabase {
  private db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ":memory:") {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS jobs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        url_hash TEXT NOT NULL UNIQUE,
        external_id TEXT NOT NULL,
        source TEXT NOT NULL,
        company TEXT NOT NULL,
        title TEXT NOT NULL,
        location TEXT NOT NULL DEFAULT '',
        remote_policy TEXT NOT NULL DEFAULT 'unknown',
        url TEXT NOT NULL,
        description TEXT NOT NULL,
        published_at TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        triage_score INTEGER,
        triage_language TEXT,
        triage_seniority TEXT,
        triage_summary_pt TEXT,
        triage_matched_skills TEXT,
        triage_gaps TEXT,
        triage_reasoning_pt TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS decisions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
        action TEXT NOT NULL,
        reason TEXT,
        job_snapshot TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS resumes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        language TEXT NOT NULL,
        resume_json TEXT NOT NULL,
        job_snapshot TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_jobs_status_score ON jobs(status, triage_score DESC);
      CREATE INDEX IF NOT EXISTS idx_resumes_job_id ON resumes(job_id);
    `);

    const cols = this.db.prepare("PRAGMA table_info(jobs)").all() as unknown as Array<{
      name: string;
    }>;
    if (!cols.some((c) => c.name === "triage_seniority")) {
      this.db.exec("ALTER TABLE jobs ADD COLUMN triage_seniority TEXT;");
    }
  }

  private runInTransaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  upsertJob(job: NormalizedJob): { inserted: boolean; id: number } {
    const urlHash = hashJobUrl(job.url, `${job.source}:${job.external_id}`);
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO jobs (
        url_hash, external_id, source, company, title, location,
        remote_policy, url, description, published_at, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')
    `);

    const info = stmt.run(
      urlHash,
      job.external_id,
      job.source,
      job.company,
      job.title,
      job.location,
      job.remote_policy,
      job.url,
      job.description,
      job.published_at
    );

    if (Number(info.changes) > 0) {
      return { inserted: true, id: Number(info.lastInsertRowid) };
    }

    const existing = this.db
      .prepare("SELECT id FROM jobs WHERE url_hash = ?")
      .get(urlHash) as { id: number };
    return { inserted: false, id: existing.id };
  }

  getPendingForTriage(limit = 20): JobRow[] {
    return this.db
      .prepare(
        "SELECT * FROM jobs WHERE status = 'pending' ORDER BY created_at DESC LIMIT ?"
      )
      .all(limit) as unknown as JobRow[];
  }

  saveTriageResult(jobId: number, result: TriageResult): void {
    this.db
      .prepare(`
        UPDATE jobs
        SET status = 'triaged',
            triage_score = ?,
            triage_language = ?,
            triage_seniority = ?,
            triage_summary_pt = ?,
            triage_matched_skills = ?,
            triage_gaps = ?,
            triage_reasoning_pt = ?,
            updated_at = datetime('now')
        WHERE id = ?
      `)
      .run(
        Math.round(result.score),
        result.language,
        result.seniority,
        result.summary_pt,
        JSON.stringify(result.matched_skills),
        JSON.stringify(result.gaps),
        result.reasoning_pt || "",
        jobId
      );
  }

  getNextCard(seniorities?: SeniorityLevel[]): JobRow | null {
    if (seniorities && seniorities.length > 0) {
      const placeholders = seniorities.map(() => "?").join(", ");
      const row = this.db
        .prepare(`
          SELECT * FROM jobs
          WHERE status = 'triaged'
            AND COALESCE(triage_seniority, 'unspecified') IN (${placeholders})
          ORDER BY
            COALESCE(triage_score, -1) DESC,
            created_at DESC
          LIMIT 1
        `)
        .get(...seniorities) as unknown as JobRow | undefined;
      return row ?? null;
    }

    const row = this.db
      .prepare(`
        SELECT * FROM jobs
        WHERE status IN ('triaged', 'pending')
        ORDER BY
          CASE WHEN status = 'triaged' THEN 0 ELSE 1 END ASC,
          COALESCE(triage_score, -1) DESC,
          created_at DESC
        LIMIT 1
      `)
      .get() as unknown as JobRow | undefined;
    return row ?? null;
  }

  getJobById(jobId: number): JobRow | null {
    const row = this.db
      .prepare("SELECT * FROM jobs WHERE id = ?")
      .get(jobId) as unknown as JobRow | undefined;
    return row ?? null;
  }

  passJob(jobId: number, reason = ""): void {
    this.runInTransaction(() => {
      this.db
        .prepare("UPDATE jobs SET status = 'passed', updated_at = datetime('now') WHERE id = ?")
        .run(jobId);
      this.db
        .prepare("INSERT INTO decisions (job_id, action, reason) VALUES (?, 'pass', ?)")
        .run(jobId, reason);
    });
  }

  matchAndSaveResume(params: {
    jobId: number;
    provider: AIProvider;
    model: string;
    language: ResumeLanguage;
    resume: ResumeV1Output;
    jobSnapshot: string;
  }): number {
    return this.runInTransaction(() => {
      this.db
        .prepare("UPDATE jobs SET status = 'matched', updated_at = datetime('now') WHERE id = ?")
        .run(params.jobId);
      this.db
        .prepare("INSERT INTO decisions (job_id, action, job_snapshot) VALUES (?, 'match', ?)")
        .run(params.jobId, params.jobSnapshot);
      const info = this.db
        .prepare(`
          INSERT INTO resumes (job_id, provider, model, language, resume_json, job_snapshot)
          VALUES (?, ?, ?, ?, ?, ?)
        `)
        .run(
          params.jobId,
          params.provider,
          params.model,
          params.language,
          JSON.stringify(params.resume),
          params.jobSnapshot
        );
      return Number(info.lastInsertRowid);
    });
  }

  getResumeById(resumeId: number): (ResumeRow & { company: string; job_title: string; job_url: string }) | null {
    const row = this.db
      .prepare(`
        SELECT r.*, j.company, j.title AS job_title, j.url AS job_url
        FROM resumes r
        JOIN jobs j ON j.id = r.job_id
        WHERE r.id = ?
      `)
      .get(resumeId) as unknown as
      | (ResumeRow & { company: string; job_title: string; job_url: string })
      | undefined;
    return row ?? null;
  }

  listMatches(limit = 50): Array<{
    job_id: number;
    company: string;
    title: string;
    location: string;
    url: string;
    source: string;
    triage_score: number | null;
    status: string;
    latest_resume_id: number | null;
    latest_resume_lang: string | null;
    latest_resume_provider: string | null;
    matched_at: string;
  }> {
    return this.db
      .prepare(`
        SELECT
          j.id AS job_id,
          j.company,
          j.title,
          j.location,
          j.url,
          j.source,
          j.triage_score,
          j.status,
          (SELECT r.id FROM resumes r WHERE r.job_id = j.id ORDER BY r.id DESC LIMIT 1) AS latest_resume_id,
          (SELECT r.language FROM resumes r WHERE r.job_id = j.id ORDER BY r.id DESC LIMIT 1) AS latest_resume_lang,
          (SELECT r.provider FROM resumes r WHERE r.job_id = j.id ORDER BY r.id DESC LIMIT 1) AS latest_resume_provider,
          j.updated_at AS matched_at
        FROM jobs j
        WHERE j.status IN ('matched', 'applied')
        ORDER BY j.updated_at DESC
        LIMIT ?
      `)
      .all(limit) as unknown as Array<{
      job_id: number;
      company: string;
      title: string;
      location: string;
      url: string;
      source: string;
      triage_score: number | null;
      status: string;
      latest_resume_id: number | null;
      latest_resume_lang: string | null;
      latest_resume_provider: string | null;
      matched_at: string;
    }>;
  }

  clearQueue(): number {
    const info = this.db
      .prepare("DELETE FROM jobs WHERE status IN ('pending', 'triaged')")
      .run();
    return Number(info.changes);
  }

  getStats(): {
    pending: number;
    triaged: number;
    passed: number;
    matched: number;
    applied: number;
    total: number;
  } {
    const rows = this.db
      .prepare("SELECT status, COUNT(*) as count FROM jobs GROUP BY status")
      .all() as unknown as Array<{ status: string; count: number }>;

    const stats = {
      pending: 0,
      triaged: 0,
      passed: 0,
      matched: 0,
      applied: 0,
      total: 0,
    };
    for (const r of rows) {
      if (r.status === "pending") stats.pending = r.count;
      else if (r.status === "triaged") stats.triaged = r.count;
      else if (r.status === "passed") stats.passed = r.count;
      else if (r.status === "matched") stats.matched = r.count;
      else if (r.status === "applied") stats.applied = r.count;
      stats.total += r.count;
    }
    return stats;
  }

  close(): void {
    this.db.close();
  }
}
