import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  MasterProfile,
  MasterProfileSchema,
  TargetsConfig,
  TargetsConfigSchema,
} from "./types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(__dirname, "..");

function resolveFromRoot(rawPath: string): string {
  return path.isAbsolute(rawPath) ? rawPath : path.resolve(PROJECT_ROOT, rawPath);
}

function resolveExamplePath(filename: string): string {
  const imageExample = resolveFromRoot(`./examples/${filename}`);
  if (fs.existsSync(imageExample)) return imageExample;
  return resolveFromRoot(`./data/${filename}`);
}

export const config = {
  port: Number(process.env.PORT || 3000),
  host: process.env.HOST || "127.0.0.1",
  dbPath: resolveFromRoot(process.env.DB_PATH || "./data/otimiza.db"),
  masterProfilePath: resolveFromRoot(
    process.env.MASTER_PROFILE_PATH || "./data/master_profile.json"
  ),
  masterProfileExamplePath: resolveExamplePath("master_profile.example.json"),
  targetsPath: resolveFromRoot(process.env.TARGETS_PATH || "./data/targets.json"),
  targetsExamplePath: resolveExamplePath("targets.example.json"),
  ollamaBaseUrl: (process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434").replace(/\/+$/, ""),
  ollamaTriageModel: process.env.OLLAMA_TRIAGE_MODEL || "qwen2.5:7b",
  ollamaAdaptModel: process.env.OLLAMA_ADAPT_MODEL || "deepseek-r1:14b",
  ollamaNumCtx: Number(process.env.OLLAMA_NUM_CTX || 12288),
  ollamaTimeoutMs: Number(process.env.OLLAMA_TIMEOUT_MS || 180000),
  geminiApiKey: (process.env.GEMINI_API_KEY || "").trim(),
  geminiModel: process.env.GEMINI_MODEL || "gemini-2.5-flash",
  geminiTimeoutMs: Number(process.env.GEMINI_TIMEOUT_MS || 90000),
  githubToken: (process.env.GITHUB_TOKEN || "").trim(),
  serpapiKey: (process.env.SERPAPI_KEY || "").trim(),
};

function ensureFileFromExample(targetPath: string, examplePath: string): void {
  if (fs.existsSync(targetPath)) return;
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  if (fs.existsSync(examplePath)) {
    fs.copyFileSync(examplePath, targetPath);
  }
}

export function loadMasterProfile(): MasterProfile {
  ensureFileFromExample(config.masterProfilePath, config.masterProfileExamplePath);
  const raw = fs.readFileSync(config.masterProfilePath, "utf-8");
  return MasterProfileSchema.parse(JSON.parse(raw));
}

export function saveMasterProfile(profile: unknown): MasterProfile {
  const validated = MasterProfileSchema.parse(profile);
  fs.mkdirSync(path.dirname(config.masterProfilePath), { recursive: true });
  fs.writeFileSync(
    config.masterProfilePath,
    JSON.stringify(validated, null, 2) + "\n",
    "utf-8"
  );
  return validated;
}

export function loadTargetsConfig(): TargetsConfig {
  ensureFileFromExample(config.targetsPath, config.targetsExamplePath);
  const raw = fs.readFileSync(config.targetsPath, "utf-8");
  return TargetsConfigSchema.parse(JSON.parse(raw));
}

export function saveTargetsConfig(targets: unknown): TargetsConfig {
  const validated = TargetsConfigSchema.parse(targets);
  fs.mkdirSync(path.dirname(config.targetsPath), { recursive: true });
  fs.writeFileSync(
    config.targetsPath,
    JSON.stringify(validated, null, 2) + "\n",
    "utf-8"
  );
  return validated;
}
