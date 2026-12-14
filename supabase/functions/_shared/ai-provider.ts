// Shared 3-Tier Automatic Failover AI Provider Chain:
// Tier 1: Groq (qwen/qwen3.8-27b -> openai/gpt-oss-120b)
// Tier 2: OpenRouter Free (openrouter/free -> nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free)
// Tier 3: Google Gemini (gemini-2.5-flash)
// Supports both structured JSON mode (lead classification) and natural text mode (live chat replies).

export type ProviderName = "groq" | "openrouter" | "gemini";

export interface ConversationMessage {
  role: "user" | "assistant";
  content: string;
}

export interface AICompletionOptions {
  systemPrompt: string;
  messages: ConversationMessage[];
  mode: "json" | "text";
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  geminiResponseSchema?: Record<string, unknown>;
  exhaustedProviders?: Set<string>;
}

export interface AICompletionResult {
  text: string;
  provider: ProviderName;
  model: string;
}

export const GROQ_MODELS = ["qwen/qwen3.8-27b", "openai/gpt-oss-120b"] as const;
export const OPENROUTER_MODELS = [
  "openrouter/free",
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
] as const;
export const GEMINI_MODEL = "gemini-2.5-flash";

export function hasAnyAIProviderKey(): boolean {
  return Boolean(
    Deno.env.get("GROQ_API_KEY") ||
      Deno.env.get("OPENROUTER_API_KEY") ||
      Deno.env.get("GEMINI_API_KEY"),
  );
}

export function stripThinkingTags(rawText: string): string {
  return rawText
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .trim();
}

export function parseAIJsonObject<T = Record<string, unknown>>(rawText: string): T {
  const cleaned = stripThinkingTags(rawText)
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  let jsonStr = cleaned;
  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    jsonStr = cleaned.slice(firstBrace, lastBrace + 1);
  }
  return JSON.parse(jsonStr) as T;
}

function isExhaustingStatus(status: number): boolean {
  return status === 429 || status === 402 || status === 401 || status === 403;
}

function buildFetchInit(headers: Record<string, string>, body: unknown, timeoutMs: number): RequestInit {
  const init: RequestInit = {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  };
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    init.signal = AbortSignal.timeout(timeoutMs);
  }
  return init;
}

async function callGroq(
  apiKey: string,
  opts: AICompletionOptions,
  exhausted: Set<string>,
): Promise<AICompletionResult> {
  let lastErr = "no Groq models available";
  const timeoutMs = opts.timeoutMs ?? 12000;

  for (const model of GROQ_MODELS) {
    const modelKey = `groq:${model}`;
    if (exhausted.has(modelKey)) continue;

    const payload: Record<string, unknown> = {
      model,
      temperature: opts.temperature ?? (opts.mode === "json" ? 0.1 : 0.4),
      messages: [
        { role: "system", content: opts.systemPrompt },
        ...opts.messages,
      ],
    };
    if (opts.mode === "json") {
      payload.response_format = { type: "json_object" };
    }
    if (opts.maxTokens) {
      payload.max_tokens = opts.maxTokens;
    }

    const resp = await fetch(
      "https://api.groq.com/openai/v1/chat/completions",
      buildFetchInit(
        {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        payload,
        timeoutMs,
      ),
    );

    if (resp.status === 401 || resp.status === 402 || resp.status === 403) {
      exhausted.add("groq");
      throw new Error(`Groq auth/quota ${resp.status}`);
    }
    if (resp.status === 429 || resp.status === 404) {
      exhausted.add(modelKey);
      lastErr = `Groq ${model} HTTP ${resp.status}`;
      continue;
    }
    if (!resp.ok) {
      const txt = await resp.text().catch(() => "");
      lastErr = `Groq ${model} ${resp.status}: ${txt.slice(0, 160)}`;
      continue;
    }

    const j: any = await resp.json();
    const rawText: string | undefined = j?.choices?.[0]?.message?.content;
    const cleaned = rawText ? stripThinkingTags(rawText) : "";
    if (!cleaned) {
      lastErr = `empty Groq ${model} response`;
      continue;
    }
    return { text: cleaned, provider: "groq", model };
  }

  if (GROQ_MODELS.every((m) => exhausted.has(`groq:${m}`))) {
    exhausted.add("groq");
  }
  throw new Error(lastErr);
}

async function callOpenRouter(
  apiKey: string,
  opts: AICompletionOptions,
  exhausted: Set<string>,
): Promise<AICompletionResult> {
  let lastErr = "no OpenRouter models available";
  const timeoutMs = opts.timeoutMs ?? 12000;

  for (const model of OPENROUTER_MODELS) {
    const modelKey = `openrouter:${model}`;
    if (exhausted.has(modelKey)) continue;

    const payload: Record<string, unknown> = {
      model,
      temperature: opts.temperature ?? (opts.mode === "json" ? 0.1 : 0.4),
      messages: [
        { role: "system", content: opts.systemPrompt },
        ...opts.messages,
      ],
    };
    if (opts.maxTokens) {
      payload.max_tokens = opts.maxTokens;
    }

    const resp = await fetch(
      "https://openrouter.ai/api/v1/chat/completions",
      buildFetchInit(
        {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
          "HTTP-Referer": "https://chat-tressa-buddy.vercel.app",
          "X-Title": "TRESSA MsgFlow",
        },
        payload,
        timeoutMs,
      ),
    );

    if (resp.status === 401 || resp.status === 402 || resp.status === 403) {
      exhausted.add("openrouter");
      throw new Error(`OpenRouter auth/quota ${resp.status}`);
    }
    if (resp.status === 429 || resp.status === 404) {
      exhausted.add(modelKey);
      lastErr = `OpenRouter ${model} HTTP ${resp.status}`;
      continue;
    }
    if (!resp.ok) {
      const txt = await resp.text().catch(() => "");
      lastErr = `OpenRouter ${model} ${resp.status}: ${txt.slice(0, 160)}`;
      continue;
    }

    const j: any = await resp.json();
    const rawText: string | undefined = j?.choices?.[0]?.message?.content;
    const cleaned = rawText ? stripThinkingTags(rawText) : "";
    if (!cleaned) {
      lastErr = `empty OpenRouter ${model} response`;
      continue;
    }
    return { text: cleaned, provider: "openrouter", model };
  }

  if (OPENROUTER_MODELS.every((m) => exhausted.has(`openrouter:${m}`))) {
    exhausted.add("openrouter");
  }
  throw new Error(lastErr);
}

async function callGemini(
  apiKey: string,
  opts: AICompletionOptions,
  exhausted: Set<string>,
): Promise<AICompletionResult> {
  const timeoutMs = opts.timeoutMs ?? 12000;
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

  const contents = opts.messages.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content }],
  }));

  const generationConfig: Record<string, unknown> = {
    temperature: opts.temperature ?? (opts.mode === "json" ? 0.1 : 0.4),
  };
  if (opts.maxTokens) {
    generationConfig.maxOutputTokens = opts.maxTokens;
  }
  if (opts.mode === "json") {
    generationConfig.responseMimeType = "application/json";
    if (opts.geminiResponseSchema) {
      generationConfig.responseSchema = opts.geminiResponseSchema;
    }
  }

  const resp = await fetch(
    endpoint,
    buildFetchInit(
      {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      {
        systemInstruction: {
          parts: [{ text: opts.systemPrompt }],
        },
        contents,
        generationConfig,
      },
      timeoutMs,
    ),
  );

  if (isExhaustingStatus(resp.status)) {
    exhausted.add("gemini");
    throw new Error(`Gemini auth/quota/rate_limit ${resp.status}`);
  }
  if (!resp.ok) {
    const txt = await resp.text().catch(() => "");
    throw new Error(`Gemini API ${resp.status}: ${txt.slice(0, 160)}`);
  }

  const j: any = await resp.json();
  const rawText: string | undefined = j?.candidates?.[0]?.content?.parts?.[0]?.text;
  const cleaned = rawText ? stripThinkingTags(rawText) : "";
  if (!cleaned) throw new Error("empty Gemini response");

  return { text: cleaned, provider: "gemini", model: GEMINI_MODEL };
}

export async function generateAICompletion(opts: AICompletionOptions): Promise<AICompletionResult> {
  const exhausted = opts.exhaustedProviders ?? new Set<string>();

  const providers: Array<{
    name: ProviderName;
    key: string | undefined;
    fn: (
      apiKey: string,
      options: AICompletionOptions,
      exhaustedSet: Set<string>,
    ) => Promise<AICompletionResult>;
  }> = [
    { name: "groq", key: Deno.env.get("GROQ_API_KEY"), fn: callGroq },
    { name: "openrouter", key: Deno.env.get("OPENROUTER_API_KEY"), fn: callOpenRouter },
    { name: "gemini", key: Deno.env.get("GEMINI_API_KEY"), fn: callGemini },
  ];

  const failures: string[] = [];

  for (const p of providers) {
    if (!p.key || exhausted.has(p.name)) continue;
    try {
      return await p.fn(p.key, opts, exhausted);
    } catch (e) {
      failures.push(`${p.name}: ${(e as Error).message}`);
    }
  }

  throw new Error(
    failures.length
      ? `All AI providers failed (${failures.join(" | ")})`
      : "No available AI providers (all configured providers exhausted or unconfigured)",
  );
}
