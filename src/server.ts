import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Hono } from "hono";
import { z } from "zod";
import { checkOllamaHealth } from "./ai/client.js";
import { triageJob } from "./ai/triage.js";
import { runAllCollectors } from "./collectors/index.js";
import { buildManualJob } from "./collectors/manual.js";
import {
  config,
  loadMasterProfile,
  loadTargetsConfig,
  PROJECT_ROOT,
  saveMasterProfile,
  saveTargetsConfig,
} from "./config.js";
import { JobDatabase } from "./db.js";
import { adaptResumeForJob } from "./resume/adapter.js";
import { AIProvider, SeniorityLevel, SeniorityLevelSchema } from "./types.js";

function parseJsonArraySafe(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export function createApp(db: JobDatabase): Hono {
  const app = new Hono();

  // Proteção básica contra CSRF/cross-origin em rotas mutáveis da API
  app.use("/api/*", async (c, next) => {
    const method = c.req.method.toUpperCase();
    if (["POST", "PUT", "PATCH", "DELETE"].includes(method)) {
      const contentType = c.req.header("content-type") || "";
      if (!contentType.toLowerCase().includes("application/json")) {
        return c.json(
          { ok: false, error: "Content-Type: application/json é obrigatório." },
          415
        );
      }

      const origin = c.req.header("origin");
      const host = c.req.header("host");
      if (origin && host) {
        try {
          const originHost = new URL(origin).host;
          if (originHost !== host) {
            return c.json(
              { ok: false, error: "Origem cross-origin não permitida." },
              403
            );
          }
        } catch {
          return c.json({ ok: false, error: "Header Origin inválido." }, 403);
        }
      }
    }
    await next();
  });

  // --- API: Liveness (Docker HEALTHCHECK sem chamada externa) & Health ---
  app.get("/api/live", (c) => {
    return c.json({ ok: true });
  });

  app.get("/api/health", async (c) => {
    const ollama = await checkOllamaHealth();
    return c.json({
      ok: true,
      ollama,
      models: {
        triage: config.ollamaTriageModel,
        adapt_ollama: config.ollamaAdaptModel,
        adapt_gemini: config.geminiModel,
      },
      gemini_configured: Boolean(config.geminiApiKey),
      serpapi_configured: Boolean(config.serpapiKey),
      stats: db.getStats(),
    });
  });

  // --- API: Coleta de Vagas ---
  app.post("/api/collect", async (c) => {
    try {
      const body = (await c.req.json().catch(() => ({}))) as {
        include_google_jobs?: boolean;
      };
      const targets = loadTargetsConfig();
      const summary = await runAllCollectors(db, targets, {
        includeGoogleJobs: body.include_google_jobs !== false,
      });
      return c.json({ ok: true, summary, stats: db.getStats() });
    } catch (err) {
      return c.json(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        500
      );
    }
  });

  // --- API: Limpar fila antiga (pending + triaged), preservando matched/passed ---
  app.post("/api/jobs/clear-queue", (c) => {
    const removed = db.clearQueue();
    return c.json({ ok: true, removed, stats: db.getStats() });
  });

  const triageState: {
    running: boolean;
    stop_requested: boolean;
    provider: AIProvider;
    total: number;
    processed: number;
    errors: number;
    started_at: string | null;
    finished_at: string | null;
    last_error: string | null;
  } = {
    running: false,
    stop_requested: false,
    provider: "ollama",
    total: 0,
    processed: 0,
    errors: 0,
    started_at: null,
    finished_at: null,
    last_error: null,
  };

  async function runTriageBatch(limit: number, provider: AIProvider) {
    const profile = loadMasterProfile();
    const pending = db.getPendingForTriage(limit);

    triageState.running = true;
    triageState.stop_requested = false;
    triageState.provider = provider;
    triageState.total = pending.length;
    triageState.processed = 0;
    triageState.errors = 0;
    triageState.started_at = new Date().toISOString();
    triageState.finished_at = null;
    triageState.last_error = null;

    const concurrency = provider === "gemini" ? 5 : 1;

    try {
      for (let i = 0; i < pending.length; i += concurrency) {
        if (triageState.stop_requested) break;
        const chunk = pending.slice(i, i + concurrency);
        await Promise.all(
          chunk.map(async (job) => {
            if (triageState.stop_requested) return;
            try {
              const triaged = await triageJob(job, profile, provider);
              db.saveTriageResult(job.id, triaged);
            } catch (err) {
              triageState.errors += 1;
              triageState.last_error = err instanceof Error ? err.message : String(err);
            } finally {
              triageState.processed += 1;
            }
          })
        );
      }
    } finally {
      triageState.running = false;
      triageState.finished_at = new Date().toISOString();
    }
  }

  // --- API: Triagem em lote (síncrona ou background) ---
  app.get("/api/triage/status", (c) => {
    return c.json({ ok: true, state: triageState, stats: db.getStats() });
  });

  app.post("/api/triage/stop", (c) => {
    if (triageState.running) {
      triageState.stop_requested = true;
    }
    return c.json({ ok: true, state: triageState, stats: db.getStats() });
  });

  app.post("/api/triage/start", async (c) => {
    if (triageState.running) {
      return c.json({ ok: false, error: "Já existe uma triagem em andamento." }, 409);
    }
    const rawBody = await c.req.json().catch(() => ({}));
    const parsedBody = z
      .object({
        limit: z.coerce.number().int().min(1).max(500).default(25),
        provider: z.enum(["ollama", "gemini"]).default("ollama"),
      })
      .safeParse(rawBody);

    if (!parsedBody.success) {
      return c.json({ ok: false, error: "Parâmetros inválidos para triagem." }, 400);
    }

    if (parsedBody.data.provider === "gemini" && !config.geminiApiKey) {
      return c.json({ ok: false, error: "GEMINI_API_KEY não configurada no .env." }, 400);
    }

    try {
      // Valida perfil antes de disparar em background
      loadMasterProfile();
    } catch (err) {
      return c.json(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        500
      );
    }

    void runTriageBatch(parsedBody.data.limit, parsedBody.data.provider);
    return c.json({ ok: true, started: true, state: triageState, stats: db.getStats() }, 202);
  });

  app.post("/api/triage", async (c) => {
    const rawBody = await c.req.json().catch(() => ({}));
    const parsedBody = z
      .object({
        limit: z.coerce.number().int().min(1).max(500).default(10),
        provider: z.enum(["ollama", "gemini"]).default("ollama"),
      })
      .safeParse(rawBody);

    if (!parsedBody.success) {
      return c.json({ ok: false, error: "Parâmetro 'limit' inválido (esperado 1..500)." }, 400);
    }

    try {
      const profile = loadMasterProfile();
      const pending = db.getPendingForTriage(parsedBody.data.limit);

      const results: Array<{ job_id: number; title: string; score?: number; error?: string }> = [];
      for (const job of pending) {
        try {
          const triaged = await triageJob(job, profile, parsedBody.data.provider);
          db.saveTriageResult(job.id, triaged);
          results.push({ job_id: job.id, title: job.title, score: triaged.score });
        } catch (err) {
          results.push({
            job_id: job.id,
            title: job.title,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }

      return c.json({
        ok: true,
        processed: results.length,
        results,
        stats: db.getStats(),
      });
    } catch (err) {
      return c.json(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        500
      );
    }
  });

  // --- API: Próxima vaga na fila Tinder ---
  app.get("/api/jobs/next", (c) => {
    const rawSeniority = (c.req.query("seniority") || "all").trim();
    let filterSeniorities: SeniorityLevel[] | undefined;

    if (rawSeniority && rawSeniority !== "all") {
      if (rawSeniority === "matching") {
        const profile = loadMasterProfile();
        if (profile.about_me.target_seniorities.length > 0) {
          filterSeniorities = profile.about_me.target_seniorities;
        }
      } else {
        const parts = rawSeniority
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        const parsed = z.array(SeniorityLevelSchema).min(1).safeParse(parts);
        if (!parsed.success) {
          return c.json({ ok: false, error: "Filtro de senioridade inválido." }, 400);
        }
        filterSeniorities = parsed.data;
      }
    }

    const job = db.getNextCard(filterSeniorities);
    if (!job) {
      return c.json({ ok: true, job: null, stats: db.getStats() });
    }
    return c.json({
      ok: true,
      job: {
        ...job,
        triage_matched_skills: parseJsonArraySafe(job.triage_matched_skills),
        triage_gaps: parseJsonArraySafe(job.triage_gaps),
      },
      stats: db.getStats(),
    });
  });

  // --- API: Adicionar vaga manual (URL ou texto) ---
  app.post("/api/jobs/manual", async (c) => {
    try {
      const payload = await c.req.json();
      const parsed = z
        .object({
          url: z.string().optional(),
          title: z.string().optional(),
          company: z.string().optional(),
          location: z.string().optional(),
          description: z.string().optional(),
          run_triage: z.boolean().optional().default(true),
        })
        .parse(payload);

      const normalized = await buildManualJob(parsed);
      const { inserted, id } = db.upsertJob(normalized);

      let triageError: string | undefined;
      if (parsed.run_triage) {
        const job = db.getJobById(id);
        // Só tria se for nova ou ainda pendente (nunca rebaixa vaga matched/applied/passed)
        if (job && (inserted || job.status === "pending")) {
          try {
            const profile = loadMasterProfile();
            const triaged = await triageJob(job, profile);
            db.saveTriageResult(id, triaged);
          } catch (err) {
            triageError = err instanceof Error ? err.message : String(err);
          }
        }
      }

      return c.json({
        ok: true,
        inserted,
        job_id: id,
        triage_error: triageError,
        stats: db.getStats(),
      });
    } catch (err) {
      return c.json(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        400
      );
    }
  });

  // --- API: Passar vaga (←) ---
  app.post("/api/jobs/:id/pass", async (c) => {
    const jobId = Number(c.req.param("id"));
    if (!Number.isInteger(jobId)) {
      return c.json({ ok: false, error: "ID inválido" }, 400);
    }
    const job = db.getJobById(jobId);
    if (!job) return c.json({ ok: false, error: "Vaga não encontrada" }, 404);

    const body = (await c.req.json().catch(() => ({}))) as { reason?: string };
    db.passJob(jobId, typeof body.reason === "string" ? body.reason.trim() : "");
    return c.json({ ok: true, stats: db.getStats() });
  });

  // --- API: Dar Match (→) + Adaptar Currículo ---
  app.post("/api/jobs/:id/match", async (c) => {
    const jobId = Number(c.req.param("id"));
    if (!Number.isInteger(jobId)) {
      return c.json({ ok: false, error: "ID inválido" }, 400);
    }
    const job = db.getJobById(jobId);
    if (!job) return c.json({ ok: false, error: "Vaga não encontrada" }, 404);

    const rawBody = await c.req.json().catch(() => ({}));
    const parsedBody = z
      .object({
        language: z.enum(["pt", "en"]).optional(),
        provider: z.enum(["ollama", "gemini"]).optional().default("ollama"),
      })
      .safeParse(rawBody);

    if (!parsedBody.success) {
      return c.json(
        { ok: false, error: "Parâmetros inválidos (language: pt|en, provider: ollama|gemini)." },
        400
      );
    }

    try {
      const language = parsedBody.data.language || job.triage_language || "en";
      const profile = loadMasterProfile();

      const snapshot = JSON.stringify({
        company: job.company,
        title: job.title,
        location: job.location,
        url: job.url,
        description: job.description,
        captured_at: new Date().toISOString(),
      });

      const adapted = await adaptResumeForJob({
        job,
        profile,
        language,
        provider: parsedBody.data.provider,
      });

      const resumeId = db.matchAndSaveResume({
        jobId,
        provider: adapted.provider,
        model: adapted.model,
        language: adapted.language,
        resume: adapted.resume,
        jobSnapshot: snapshot,
      });

      return c.json({
        ok: true,
        resume_id: resumeId,
        preview_url: `/?resume_id=${resumeId}`,
        audit: adapted.audit,
        provider: adapted.provider,
        model: adapted.model,
        language: adapted.language,
        stats: db.getStats(),
      });
    } catch (err) {
      return c.json(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        500
      );
    }
  });

  // --- API: Matches & Resumes ---
  app.get("/api/matches", (c) => {
    return c.json({ ok: true, matches: db.listMatches() });
  });

  app.get("/api/resumes/:id", (c) => {
    const resumeId = Number(c.req.param("id"));
    if (!Number.isInteger(resumeId)) {
      return c.json({ ok: false, error: "ID inválido" }, 400);
    }
    const row = db.getResumeById(resumeId);
    if (!row) return c.json({ ok: false, error: "Currículo não encontrado" }, 404);

    let parsedResume: unknown;
    try {
      parsedResume = JSON.parse(row.resume_json);
    } catch {
      return c.json({ ok: false, error: "JSON do currículo corrompido no banco." }, 500);
    }

    return c.json({
      ok: true,
      id: row.id,
      job_id: row.job_id,
      company: row.company,
      job_title: row.job_title,
      job_url: row.job_url,
      provider: row.provider,
      model: row.model,
      language: row.language,
      created_at: row.created_at,
      resume: parsedResume,
    });
  });

  // --- API: Perfil Master & Sobre Mim ---
  app.get("/api/profile", (c) => {
    try {
      return c.json({ ok: true, profile: loadMasterProfile() });
    } catch (err) {
      return c.json(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        500
      );
    }
  });

  app.put("/api/profile", async (c) => {
    try {
      const payload = await c.req.json();
      const saved = saveMasterProfile(payload);
      return c.json({ ok: true, profile: saved });
    } catch (err) {
      return c.json(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        400
      );
    }
  });

  // --- API: Targets (Empresas ATS e filtros) ---
  app.get("/api/targets", (c) => {
    try {
      return c.json({ ok: true, targets: loadTargetsConfig() });
    } catch (err) {
      return c.json(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        500
      );
    }
  });

  app.put("/api/targets", async (c) => {
    try {
      const payload = await c.req.json();
      const saved = saveTargetsConfig(payload);
      return c.json({ ok: true, targets: saved });
    } catch (err) {
      return c.json(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        400
      );
    }
  });

  // --- UI: Radar Tinder ---
  app.get("/radar", (c) => {
    const htmlPath = path.join(PROJECT_ROOT, "src", "web", "radar.html");
    const html = fs.readFileSync(htmlPath, "utf-8");
    return c.html(html);
  });

  // --- UI: Frontend v1 ancorado em PROJECT_ROOT ---
  const relativeRoot = path.relative(process.cwd(), PROJECT_ROOT) || ".";
  app.use("/assets/*", serveStatic({ root: relativeRoot }));
  app.get("/help.html", (c) =>
    c.html(fs.readFileSync(path.join(PROJECT_ROOT, "help.html"), "utf-8"))
  );
  app.get("/", (c) =>
    c.html(fs.readFileSync(path.join(PROJECT_ROOT, "index.html"), "utf-8"))
  );
  app.get("/index.html", (c) =>
    c.html(fs.readFileSync(path.join(PROJECT_ROOT, "index.html"), "utf-8"))
  );

  return app;
}

const entryArg = process.argv[1];
const isDirectRun =
  typeof entryArg === "string" &&
  path.resolve(entryArg) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  const db = new JobDatabase(config.dbPath);
  const app = createApp(db);
  const server = serve(
    {
      fetch: app.fetch,
      port: config.port,
      hostname: config.host,
    },
    (info) => {
      console.log(`Otimiza.Ai v2 rodando em http://${config.host}:${info.port}`);
      console.log(`  → Radar Tinder:    http://${config.host}:${info.port}/radar`);
      console.log(`  → Gerador PDF v1:  http://${config.host}:${info.port}/`);
      console.log(`  → Ollama Server:   ${config.ollamaBaseUrl}`);
    }
  );

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Recebido ${signal}, encerrando servidor e fechando SQLite WAL...`);
    server.close(() => {
      db.close();
      process.exit(0);
    });
    setTimeout(() => {
      db.close();
      process.exit(0);
    }, 5000).unref();
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}
