import crypto from "node:crypto";
import { config } from "../config.js";
import { NormalizedJob, TargetsConfig } from "../types.js";
import { inferRemotePolicy } from "./htmlStrip.js";

type GoogleJobsQuery = TargetsConfig["google_jobs"]["queries"][number];

export async function collectGoogleJobsQuery(query: GoogleJobsQuery): Promise<NormalizedJob[]> {
  if (!config.serpapiKey) {
    throw new Error("SERPAPI_KEY não configurada no .env.");
  }

  const params = new URLSearchParams({
    engine: "google_jobs",
    q: query.q,
    gl: query.gl || "br",
    hl: query.hl || "pt",
    api_key: config.serpapiKey,
  });
  if (query.location) {
    params.set("location", query.location);
  }

  const url = `https://serpapi.com/search.json?${params.toString()}`;
  const res = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "Otimiza.Ai/2.0" },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`SerpApi HTTP ${res.status}: ${errText.slice(0, 200)}`);
  }

  const data = (await res.json()) as {
    error?: string;
    jobs_results?: Array<{
      job_id?: string;
      title?: string;
      job_title?: string;
      company_name?: string;
      location?: string;
      via?: string;
      description?: string;
      share_link?: string;
      detected_extensions?: {
        work_from_home?: boolean;
        posted_at?: string;
      };
      apply_options?: Array<{ title?: string; link?: string }>;
    }>;
  };

  if (data.error) {
    throw new Error(`SerpApi erro: ${data.error}`);
  }

  return (data.jobs_results || []).map((j, idx) => {
    const title = (j.title || j.job_title || "Sem título").trim();
    const company = (j.company_name || "Empresa").trim();
    const location = (j.location || (query.gl === "br" ? "Brasil" : "Remote")).trim();
    const description = (j.description || "").trim();
    const applyLink = j.apply_options?.find((a) => a.link)?.link || j.share_link || "";
    const syntheticId =
      j.job_id ||
      crypto
        .createHash("sha256")
        .update(`${company}|${title}|${location}`)
        .digest("hex")
        .slice(0, 16);

    const isRemote =
      Boolean(j.detected_extensions?.work_from_home) ||
      /(remote|remoto|home office|trabalho remoto)/i.test(`${title} ${location}`);

    return {
      external_id: syntheticId,
      source: `google_jobs:${query.gl || "br"}`,
      company,
      title,
      location: j.via ? `${location} (${j.via})` : location,
      remote_policy: isRemote ? "remote" : inferRemotePolicy(location, title, description),
      url: applyLink || `https://www.google.com/search?q=${encodeURIComponent(`${title} ${company}`)}`,
      description,
      published_at: null,
    };
  });
}
