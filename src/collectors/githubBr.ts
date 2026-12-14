import { config } from "../config.js";
import { NormalizedJob, TargetsConfig } from "../types.js";
import { inferRemotePolicy } from "./htmlStrip.js";

type GithubRepoTarget = TargetsConfig["github_br"][number];

function extractCompanyFromIssueTitle(title: string): string {
  const bracketMatch = title.match(/@\s*([^|\-–\]]+)/);
  if (bracketMatch?.[1]) return bracketMatch[1].trim();
  const naMatch = title.match(/\b(?:na|no|em)\s+([A-Z][\w\s.&-]{1,35})/i);
  if (naMatch?.[1]) return naMatch[1].trim();
  return "Comunidade GitHub BR";
}

export async function collectGithubRepo(target: GithubRepoTarget): Promise<NormalizedJob[]> {
  const url = `https://api.github.com/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/issues?state=open&per_page=${target.limit}`;
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "Otimiza.Ai/2.0",
  };
  if (config.githubToken) {
    headers.Authorization = `Bearer ${config.githubToken}`;
  }

  const res = await fetch(url, {
    headers,
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`GitHub ${target.owner}/${target.repo} HTTP ${res.status}`);

  const issues = (await res.json()) as Array<{
    id: number;
    number: number;
    title?: string;
    body?: string;
    html_url?: string;
    created_at?: string;
    pull_request?: unknown;
    labels?: Array<{ name?: string }>;
  }>;

  return issues
    .filter((i) => !i.pull_request)
    .map((issue) => {
      const title = issue.title || `Vaga #${issue.number}`;
      const body = issue.body || "";
      const labels = (issue.labels || []).map((l) => l.name || "").join(", ");
      const location = labels || "Brasil";
      return {
        external_id: String(issue.id),
        source: `github:${target.owner}/${target.repo}`,
        company: extractCompanyFromIssueTitle(title),
        title,
        location,
        remote_policy: inferRemotePolicy(location, title, body),
        url: issue.html_url || "",
        description: body,
        published_at: issue.created_at || null,
      };
    });
}
