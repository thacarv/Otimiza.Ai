import { config } from "../config.js";
import { AIProvider } from "../types.js";

export interface ChatJsonRequest {
  provider: AIProvider;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  numCtx?: number;
}

/**
 * Remove blocos <think>...</think> (ex.: DeepSeek-R1) e cercas markdown ```json ... ```
 * antes de extrair o primeiro objeto JSON válido.
 */
export function extractJsonFromLlmText(rawText: string): unknown {
  let withoutThink = rawText.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const lastClosingThink = withoutThink.toLowerCase().lastIndexOf("</think>");
  if (lastClosingThink !== -1) {
    withoutThink = withoutThink.slice(lastClosingThink + "</think>".length).trim();
  }
  const fencedMatch = withoutThink.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fencedMatch?.[1] ?? withoutThink).trim();

  try {
    return JSON.parse(candidate);
  } catch {
    const firstBrace = candidate.indexOf("{");
    const lastBrace = candidate.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
    }
    throw new Error(
      `Falha ao interpretar JSON retornado pelo modelo. Trecho: ${candidate.slice(0, 240)}`
    );
  }
}

async function callOllamaJson(req: ChatJsonRequest): Promise<unknown> {
  const isReasoningModel = /deepseek-r1|\br1\b/i.test(req.model);

  const body: Record<string, unknown> = {
    model: req.model,
    stream: false,
    messages: [
      { role: "system", content: req.systemPrompt },
      { role: "user", content: req.userPrompt },
    ],
    options: {
      temperature: req.temperature ?? 0.2,
      num_ctx: req.numCtx ?? config.ollamaNumCtx,
    },
  };

  // Em modelos padrão (ex.: qwen2.5:7b), format:"json" garante JSON estrito.
  // Em modelos R1, evitamos forçar grammar JSON para não conflitar com <think>.
  if (!isReasoningModel) {
    body.format = "json";
  }

  const res = await fetch(`${config.ollamaBaseUrl}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(config.ollamaTimeoutMs),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Ollama HTTP ${res.status}: ${errText.slice(0, 300)}`);
  }

  const data = (await res.json()) as {
    message?: { content?: string; thinking?: string };
  };
  const content = data.message?.content ?? "";
  if (!content.trim()) {
    throw new Error("Ollama retornou resposta vazia em message.content.");
  }
  return extractJsonFromLlmText(content);
}

async function callGeminiJson(req: ChatJsonRequest): Promise<unknown> {
  if (!config.geminiApiKey) {
    throw new Error("GEMINI_API_KEY não configurada no .env.");
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(req.model)}:generateContent`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": config.geminiApiKey,
    },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: req.systemPrompt }],
      },
      contents: [
        {
          role: "user",
          parts: [{ text: req.userPrompt }],
        },
      ],
      generationConfig: {
        temperature: req.temperature ?? 0.25,
        responseMimeType: "application/json",
      },
    }),
    signal: AbortSignal.timeout(config.geminiTimeoutMs),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Gemini HTTP ${res.status}: ${errText.slice(0, 300)}`);
  }

  const data = (await res.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
    }>;
  };
  const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
  if (!text.trim()) {
    throw new Error("Gemini retornou resposta vazia.");
  }
  return extractJsonFromLlmText(text);
}

export async function generateJson(req: ChatJsonRequest): Promise<unknown> {
  if (req.provider === "gemini") {
    return callGeminiJson(req);
  }
  return callOllamaJson(req);
}

export async function checkOllamaHealth(): Promise<{
  ok: boolean;
  url: string;
  models: string[];
  error?: string;
}> {
  try {
    const res = await fetch(`${config.ollamaBaseUrl}/api/tags`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      return {
        ok: false,
        url: config.ollamaBaseUrl,
        models: [],
        error: `HTTP ${res.status}`,
      };
    }
    const data = (await res.json()) as { models?: Array<{ name?: string }> };
    return {
      ok: true,
      url: config.ollamaBaseUrl,
      models: (data.models || []).map((m) => m.name || "").filter(Boolean),
    };
  } catch (err) {
    return {
      ok: false,
      url: config.ollamaBaseUrl,
      models: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
