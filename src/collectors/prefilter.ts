import { NormalizedJob, TargetsConfig } from "../types.js";

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchesKeyword(haystack: string, keyword: string): boolean {
  const term = keyword.trim();
  if (!term) return false;
  const regex = new RegExp(`(?<![a-z0-9])${escapeRegex(term)}(?![a-z0-9])`, "i");
  return regex.test(haystack);
}

export function passesPrefilter(
  job: NormalizedJob,
  prefilter: TargetsConfig["prefilter"]
): boolean {
  const haystack = `${job.title} ${job.company} ${job.location} ${job.description.slice(0, 2500)}`;

  for (const excluded of prefilter.exclude_keywords) {
    if (matchesKeyword(haystack, excluded)) {
      return false;
    }
  }

  if (prefilter.require_remote_or_br) {
    const isRemote = job.remote_policy === "remote";
    const isBr = /(brazil|brasil|são paulo|sao paulo|belo horizonte|latam|south america)/i.test(
      `${job.location} ${job.source}`
    );
    if (!isRemote && !isBr) {
      return false;
    }
  }

  if (prefilter.include_keywords.length > 0) {
    const matchedAny = prefilter.include_keywords.some((kw) => matchesKeyword(haystack, kw));
    if (!matchedAny) return false;
  }

  return true;
}
