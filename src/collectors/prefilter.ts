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

const BR_OR_GLOBAL_REGEX =
  /(brazil|brasil|latam|latin america|south america|americas|worldwide|anywhere|global|são paulo|sao paulo|belo horizonte|rio de janeiro|curitiba|florianópolis|porto alegre)/i;

const FOREIGN_ONLY_LOCATION_REGEX =
  /^(usa|u\.s\.a\.?|us|united states|u\.s\.|uk|united kingdom|canada|germany|france|eu|europe|emea|apac|australia|india)(\s*\(.*\))?$/i;

const FOREIGN_ONLY_PHRASES_REGEX =
  /(us[\s-]only|usa[\s-]only|united states only|u\.s\. only|remote[\s:-]+us\b|remote[\s:-]+usa\b|north america only|canada only|uk only|eu only|europe only|emea only|apac only|must reside in the (us|united states|uk|canada|eu)|work authorization in the united states|authorized to work in the (us|united states)|no visa sponsorship)/i;

export function isForeignOnlyRestriction(job: NormalizedJob): boolean {
  const loc = job.location.trim();
  const titleAndLoc = `${job.title} ${loc}`;
  const snippet = `${titleAndLoc} ${job.description.slice(0, 1800)}`;

  // Se menciona explicitamente Brasil, LATAM ou Global/Anywhere, não bloqueia
  if (BR_OR_GLOBAL_REGEX.test(titleAndLoc)) {
    return false;
  }

  if (FOREIGN_ONLY_LOCATION_REGEX.test(loc)) {
    return true;
  }

  if (FOREIGN_ONLY_PHRASES_REGEX.test(snippet) && !BR_OR_GLOBAL_REGEX.test(snippet)) {
    return true;
  }

  return false;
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
    const isBr =
      BR_OR_GLOBAL_REGEX.test(`${job.location} ${job.title}`) ||
      job.source.startsWith("github:") ||
      job.source.startsWith("google_jobs:br");
    const isRemote = job.remote_policy === "remote";

    if (!isRemote && !isBr) {
      return false;
    }

    if (prefilter.block_foreign_only_remote && !isBr && isForeignOnlyRestriction(job)) {
      return false;
    }
  }

  if (prefilter.include_keywords.length > 0) {
    const matchedAny = prefilter.include_keywords.some((kw) => matchesKeyword(haystack, kw));
    if (!matchedAny) return false;
  }

  return true;
}
