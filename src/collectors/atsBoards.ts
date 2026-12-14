import { NormalizedJob, TargetsConfig } from "../types.js";
import { inferRemotePolicy, stripHtml } from "./htmlStrip.js";

type AtsTarget = TargetsConfig["ats_boards"][number];

async function fetchJson<T>(url: string, timeoutMs = 15000): Promise<T> {
  const res = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "Otimiza.Ai/2.0" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ao acessar ${url}`);
  }
  return (await res.json()) as T;
}

async function collectGreenhouse(target: AtsTarget): Promise<NormalizedJob[]> {
  const url = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(target.token)}/jobs?content=true`;
  const data = await fetchJson<{
    jobs?: Array<{
      id: number | string;
      title?: string;
      absolute_url?: string;
      location?: { name?: string };
      content?: string;
      updated_at?: string;
    }>;
  }>(url);

  return (data.jobs || []).map((j) => {
    const location = j.location?.name || "";
    const description = stripHtml(j.content || "");
    return {
      external_id: String(j.id),
      source: `greenhouse:${target.token}`,
      company: target.company,
      title: j.title || "Sem título",
      location,
      remote_policy: inferRemotePolicy(location, j.title || "", description),
      url: j.absolute_url || `https://boards.greenhouse.io/${target.token}/jobs/${j.id}`,
      description,
      published_at: j.updated_at || null,
    };
  });
}

async function collectLever(target: AtsTarget): Promise<NormalizedJob[]> {
  const url = `https://api.lever.co/v0/postings/${encodeURIComponent(target.token)}?mode=json`;
  const data = await fetchJson<
    Array<{
      id: string;
      text?: string;
      hostedUrl?: string;
      categories?: { location?: string; commitment?: string };
      workplaceType?: string;
      descriptionPlain?: string;
      description?: string;
      lists?: Array<{ text?: string; content?: string }>;
      createdAt?: number;
    }>
  >(url);

  return (Array.isArray(data) ? data : []).map((j) => {
    const location = j.categories?.location || "";
    const extraLists = (j.lists || [])
      .map((l) => `${l.text || ""}\n${stripHtml(l.content || "")}`)
      .join("\n\n");
    const description = `${j.descriptionPlain || stripHtml(j.description || "")}\n\n${extraLists}`.trim();
    const wp = (j.workplaceType || "").toLowerCase();
    const remotePolicy =
      wp === "remote"
        ? "remote"
        : wp === "hybrid"
          ? "hybrid"
          : wp === "onsite"
            ? "onsite"
            : inferRemotePolicy(location, j.text || "", description);

    return {
      external_id: j.id,
      source: `lever:${target.token}`,
      company: target.company,
      title: j.text || "Sem título",
      location,
      remote_policy: remotePolicy,
      url: j.hostedUrl || `https://jobs.lever.co/${target.token}/${j.id}`,
      description,
      published_at: j.createdAt ? new Date(j.createdAt).toISOString() : null,
    };
  });
}

async function collectAshby(target: AtsTarget): Promise<NormalizedJob[]> {
  const url = `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(target.token)}?includeCompensation=true`;
  const data = await fetchJson<{
    jobs?: Array<{
      id: string;
      title?: string;
      location?: string;
      isRemote?: boolean;
      jobUrl?: string;
      descriptionPlain?: string;
      descriptionHtml?: string;
      publishedAt?: string;
    }>;
  }>(url);

  return (data.jobs || []).map((j) => {
    const location = j.location || "";
    const description = j.descriptionPlain || stripHtml(j.descriptionHtml || "");
    return {
      external_id: j.id,
      source: `ashby:${target.token}`,
      company: target.company,
      title: j.title || "Sem título",
      location,
      remote_policy: j.isRemote ? "remote" : inferRemotePolicy(location, j.title || "", description),
      url: j.jobUrl || `https://jobs.ashbyhq.com/${target.token}/${j.id}`,
      description,
      published_at: j.publishedAt || null,
    };
  });
}

export async function collectAtsBoard(target: AtsTarget): Promise<NormalizedJob[]> {
  if (target.provider === "greenhouse") return collectGreenhouse(target);
  if (target.provider === "lever") return collectLever(target);
  return collectAshby(target);
}
