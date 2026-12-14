import { NormalizedJob, TargetsConfig } from "../types.js";
import { stripHtml } from "./htmlStrip.js";

export async function collectRemotive(
  cfg: NonNullable<TargetsConfig["remote_apis"]["remotive"]>
): Promise<NormalizedJob[]> {
  const params = new URLSearchParams();
  if (cfg.search) params.set("search", cfg.search);
  if (cfg.category) params.set("category", cfg.category);
  if (cfg.limit) params.set("limit", String(cfg.limit));

  const url = `https://remotive.com/api/remote-jobs?${params.toString()}`;
  const res = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "Otimiza.Ai/2.0" },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Remotive HTTP ${res.status}`);

  const data = (await res.json()) as {
    jobs?: Array<{
      id: number | string;
      url?: string;
      title?: string;
      company_name?: string;
      candidate_required_location?: string;
      publication_date?: string;
      description?: string;
    }>;
  };

  return (data.jobs || []).slice(0, cfg.limit).map((j) => ({
    external_id: String(j.id),
    source: "remotive",
    company: j.company_name || "Remotive Company",
    title: j.title || "Sem título",
    location: j.candidate_required_location || "Remote",
    remote_policy: "remote",
    url: j.url || "",
    description: stripHtml(j.description || ""),
    published_at: j.publication_date || null,
  }));
}

export async function collectHimalayas(
  cfg: NonNullable<TargetsConfig["remote_apis"]["himalayas"]>
): Promise<NormalizedJob[]> {
  const url = `https://himalayas.app/jobs/api?limit=${encodeURIComponent(String(cfg.limit))}`;
  const res = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "Otimiza.Ai/2.0" },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Himalayas HTTP ${res.status}`);

  const data = (await res.json()) as {
    jobs?: Array<{
      guid?: string;
      title?: string;
      companyName?: string;
      locationRestrictions?: string[];
      applicationLink?: string;
      excerpt?: string;
      description?: string;
      pubDate?: number | string;
    }>;
  };

  return (data.jobs || []).slice(0, cfg.limit).map((j, idx) => {
    const loc =
      Array.isArray(j.locationRestrictions) && j.locationRestrictions.length > 0
        ? j.locationRestrictions.join(", ")
        : "Remote (Worldwide)";
    const pub =
      typeof j.pubDate === "number"
        ? new Date(j.pubDate * (j.pubDate < 1e12 ? 1000 : 1)).toISOString()
        : j.pubDate || null;

    return {
      external_id: j.guid || `himalayas-${idx}-${Date.now()}`,
      source: "himalayas",
      company: j.companyName || "Himalayas Company",
      title: j.title || "Sem título",
      location: loc,
      remote_policy: "remote",
      url: j.applicationLink || j.guid || "",
      description: stripHtml(j.description || j.excerpt || ""),
      published_at: pub,
    };
  });
}

export async function collectJobicy(
  cfg: NonNullable<TargetsConfig["remote_apis"]["jobicy"]>
): Promise<NormalizedJob[]> {
  const params = new URLSearchParams();
  params.set("count", String(cfg.count));
  if (cfg.tag) params.set("tag", cfg.tag);

  const url = `https://jobicy.com/api/jobs?${params.toString()}`;
  const res = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "Otimiza.Ai/2.0" },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Jobicy HTTP ${res.status}`);

  const data = (await res.json()) as {
    jobs?: Array<{
      id: number | string;
      url?: string;
      jobTitle?: string;
      companyName?: string;
      jobGeo?: string;
      jobExcerpt?: string;
      jobDescription?: string;
      pubDate?: string;
    }>;
  };

  return (data.jobs || []).slice(0, cfg.count).map((j) => ({
    external_id: String(j.id),
    source: "jobicy",
    company: j.companyName || "Jobicy Company",
    title: j.jobTitle || "Sem título",
    location: j.jobGeo || "Remote",
    remote_policy: "remote",
    url: j.url || "",
    description: stripHtml(j.jobDescription || j.jobExcerpt || ""),
    published_at: j.pubDate || null,
  }));
}
