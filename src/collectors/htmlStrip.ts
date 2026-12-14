function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : " ";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : " ";
    });
}

export function stripHtml(input: string): string {
  if (!input) return "";
  // Decodifica entidades antes de remover tags (ex.: Greenhouse retorna HTML escapado &lt;div&gt;...)
  const decoded = decodeHtmlEntities(input);
  const stripped = decoded
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6])[^>]*>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<[^>]+>/g, " ");

  return decodeHtmlEntities(stripped)
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function inferRemotePolicy(
  location: string,
  title = "",
  description = ""
): "remote" | "hybrid" | "onsite" | "unknown" {
  const haystack = `${location} ${title}`.toLowerCase();
  if (/(remote|remoto|anywhere|worldwide|home office)/i.test(haystack)) {
    return "remote";
  }
  if (/(hybrid|híbrido|hibrido)/i.test(haystack)) {
    return "hybrid";
  }
  if (/(on-site|onsite|presencial)/i.test(haystack)) {
    return "onsite";
  }
  if (/(fully remote|100% remote|trabalho remoto)/i.test(description.slice(0, 800))) {
    return "remote";
  }
  return "unknown";
}
