import crypto from "node:crypto";
import dns from "node:dns/promises";
import net from "node:net";
import { NormalizedJob } from "../types.js";
import { inferRemotePolicy, stripHtml } from "./htmlStrip.js";

export interface ManualJobInput {
  url?: string;
  title?: string;
  company?: string;
  location?: string;
  description?: string;
}

const MAX_MANUAL_BODY_BYTES = 2 * 1024 * 1024; // 2 MB

export function isPrivateOrReservedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split(".").map(Number);
    const [a = 0, b = 0] = parts;
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT / Tailscale
    return false;
  }

  if (net.isIPv6(ip)) {
    const normalized = ip.toLowerCase();
    if (normalized === "::1" || normalized === "::") return true;
    if (normalized.startsWith("fc") || normalized.startsWith("fd")) return true; // ULA fc00::/7
    if (normalized.startsWith("fe80:")) return true; // link-local
    if (normalized.startsWith("::ffff:")) {
      return isPrivateOrReservedIp(normalized.slice(7));
    }
    return false;
  }

  return true;
}

async function assertPublicHttpUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("URL inválida. Informe uma URL http(s) válida ou cole o texto da vaga.");
  }

  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new Error("Apenas URLs http:// ou https:// são suportadas.");
  }

  const host = parsed.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new Error("URLs internas ou locais não são permitidas na coleta manual.");
  }

  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error("Endereços IP privados/locais não são permitidos na coleta manual.");
    }
    return parsed;
  }

  const records = await dns.lookup(host, { all: true });
  if (!records.length || records.some((r) => isPrivateOrReservedIp(r.address))) {
    throw new Error("O host informado resolve para um IP privado/reservado e foi bloqueado.");
  }

  return parsed;
}

async function readLimitedText(res: Response, maxBytes: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";

  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          chunks.push(value.subarray(0, Math.max(0, value.byteLength - (total - maxBytes))));
          await reader.cancel();
          break;
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(Math.min(total, maxBytes));
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(combined);
}

export async function buildManualJob(input: ManualJobInput): Promise<NormalizedJob> {
  let title = (input.title || "").trim();
  let company = (input.company || "").trim();
  let description = (input.description || "").trim();
  const location = (input.location || "").trim();
  const url = (input.url || "").trim();

  if (url && !description) {
    const parsed = await assertPublicHttpUrl(url);

    const res = await fetch(parsed.toString(), {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; Otimiza.Ai/2.0)" },
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      throw new Error(
        `Não foi possível baixar a URL (HTTP ${res.status}). Cole o texto da vaga manualmente.`
      );
    }
    const html = await readLimitedText(res, MAX_MANUAL_BODY_BYTES);
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (!title && titleMatch?.[1]) {
      title = stripHtml(titleMatch[1]).slice(0, 140);
    }
    description = stripHtml(html).slice(0, 12000);
    if (!company) {
      company = parsed.hostname.replace(/^www\./, "");
    }
  }

  if (!description) {
    throw new Error("Informe o texto da vaga (description) ou uma URL acessível.");
  }

  if (!title) {
    const firstLine = description.split("\n").find((l) => l.trim().length > 3);
    title = (firstLine || "Vaga Manual").trim().slice(0, 120);
  }
  if (!company) {
    company = "Empresa (Manual)";
  }

  const syntheticId = crypto
    .createHash("sha256")
    .update(`${url}|${company}|${title}|${description.slice(0, 300)}`)
    .digest("hex")
    .slice(0, 16);

  return {
    external_id: syntheticId,
    source: "manual",
    company,
    title,
    location: location || "Não informado",
    remote_policy: inferRemotePolicy(location, title, description),
    url: url || `manual://${syntheticId}`,
    description,
    published_at: new Date().toISOString(),
  };
}
