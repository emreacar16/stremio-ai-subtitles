import type { AiProvider } from "./config.ts";
import { chunkCues, parseSrt, serializeSrt, type SrtCue } from "./srt.ts";

export interface TranslateOptions {
  rawSrt: string;
  targetLang: string;
  apiKey: string;
  batchSize?: number;
  concurrency?: number;
  fetchImpl?: typeof fetch;
}

export interface MultiProviderTranslateOptions {
  rawSrt: string;
  targetLang: string;
  aiProvider: AiProvider;
  geminiApiKey?: string;
  geminiModel?: string;
  deepseekApiKey?: string;
  batchSize?: number;
  concurrency?: number;
  fetchImpl?: typeof fetch;
}

interface ProviderTarget {
  name: AiProvider;
  endpoint: string;
  model: string;
  apiKey: string;
  defaultBatchSize: number;
  defaultConcurrency: number;
}

interface LlmItem {
  id: number;
  t: string;
}

interface IndexedCue {
  pos: number;
  cue: SrtCue;
}

class NonRetryableError extends Error {}

function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith("```")) {
    return trimmed.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  }
  return trimmed;
}

async function translateBatchOnce(
  batch: IndexedCue[],
  targetLang: string,
  target: ProviderTarget,
  fetchImpl: typeof fetch
): Promise<Map<number, string>> {
  const payload = {
    model: target.model,
    temperature: 0.2,
    max_tokens: 8192,
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content:
          `You are a professional subtitle translator. Translate every subtitle item's "t" field into natural, idiomatic ${targetLang}. ` +
          `Preserve HTML tags (like <i>, <b>) and line breaks (\\n). ` +
          `Return ONLY valid JSON matching {"items": [{"id": number, "t": string}]} with every exact "id" value.`,
      },
      {
        role: "user",
        content: JSON.stringify({
          items: batch.map((b) => ({ id: b.pos, t: b.cue.text })),
        }),
      },
    ],
  };

  const res = await fetchImpl(target.endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${target.apiKey}`,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(30000),
  });

  if (res.status === 401 || res.status === 402 || res.status === 403 || res.status === 429) {
    throw new NonRetryableError(`${target.name} API error: ${res.status}`);
  }
  if (!res.ok) {
    throw new Error(`${target.name} API error: ${res.status}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data?.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error(`${target.name} returned empty content`);
  }

  const parsed = JSON.parse(stripJsonFences(content)) as { items?: LlmItem[] };
  if (!Array.isArray(parsed?.items)) {
    throw new Error(`${target.name} JSON missing items array`);
  }

  const map = new Map<number, string>();
  for (const item of parsed.items) {
    if (typeof item?.id === "number" && typeof item?.t === "string" && item.t.trim() !== "") {
      map.set(item.id, item.t.replace(/\n{2,}/g, "\n"));
    }
  }

  for (const b of batch) {
    if (!map.has(b.pos)) {
      throw new Error(`${target.name} JSON missing cue id ${b.pos}`);
    }
  }

  return map;
}

async function translateBatchWithRetry(
  batch: IndexedCue[],
  targetLang: string,
  target: ProviderTarget,
  fetchImpl: typeof fetch
): Promise<{ map: Map<number, string>; succeeded: boolean }> {
  try {
    return { map: await translateBatchOnce(batch, targetLang, target, fetchImpl), succeeded: true };
  } catch (err) {
    if (err instanceof NonRetryableError) throw err;
    try {
      return { map: await translateBatchOnce(batch, targetLang, target, fetchImpl), succeeded: true };
    } catch (retryErr) {
      if (retryErr instanceof NonRetryableError) throw retryErr;
      return { map: new Map(), succeeded: false };
    }
  }
}

async function runWithTarget(
  cues: SrtCue[],
  targetLang: string,
  target: ProviderTarget,
  batchSizeOverride: number | undefined,
  concurrencyOverride: number | undefined,
  fetchImpl: typeof fetch
): Promise<string> {
  const batchSize = batchSizeOverride ?? target.defaultBatchSize;
  const concurrency = Math.max(1, concurrencyOverride ?? target.defaultConcurrency);

  const cueChunks = chunkCues(cues, batchSize);
  let globalPos = 1;
  const batches: IndexedCue[][] = cueChunks.map((chunk) =>
    chunk.map((cue) => ({ pos: globalPos++, cue }))
  );

  const results = new Array<{ map: Map<number, string>; succeeded: boolean }>(batches.length);
  let cursor = 0;

  async function worker() {
    while (true) {
      const idx = cursor;
      cursor += 1;
      if (idx >= batches.length) break;
      results[idx] = await translateBatchWithRetry(batches[idx], targetLang, target, fetchImpl);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, batches.length) }, () => worker());
  await Promise.all(workers);

  const translatedByPos = new Map<number, string>();
  let anySucceeded = false;
  for (const res of results) {
    if (res.succeeded) anySucceeded = true;
    for (const [pos, text] of res.map.entries()) {
      translatedByPos.set(pos, text);
    }
  }

  if (!anySucceeded && translatedByPos.size === 0) {
    throw new Error(`Translation failed for all batches (${target.name})`);
  }

  const merged: SrtCue[] = cues.map((cue, idx) => ({
    index: cue.index,
    timecode: cue.timecode,
    text: translatedByPos.get(idx + 1) ?? cue.text,
  }));

  return serializeSrt(merged);
}

export async function translateSrt(opts: MultiProviderTranslateOptions): Promise<string> {
  const cues = parseSrt(opts.rawSrt);
  if (cues.length === 0) return opts.rawSrt;

  const fetchImpl = opts.fetchImpl ?? fetch;

  const geminiTarget: ProviderTarget | null = opts.geminiApiKey
    ? {
        name: "gemini",
        endpoint: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
        model: opts.geminiModel || "gemini-2.5-flash",
        apiKey: opts.geminiApiKey,
        defaultBatchSize: 120,
        defaultConcurrency: 3,
      }
    : null;

  const deepseekTarget: ProviderTarget | null = opts.deepseekApiKey
    ? {
        name: "deepseek",
        endpoint: "https://api.deepseek.com/v1/chat/completions",
        model: "deepseek-chat",
        apiKey: opts.deepseekApiKey,
        defaultBatchSize: 80,
        defaultConcurrency: 6,
      }
    : null;

  const ordered =
    opts.aiProvider === "deepseek"
      ? [deepseekTarget, geminiTarget].filter((t): t is ProviderTarget => t !== null)
      : [geminiTarget, deepseekTarget].filter((t): t is ProviderTarget => t !== null);

  if (ordered.length === 0) {
    throw new Error("No AI API key configured");
  }

  let lastErr: unknown;
  for (const target of ordered) {
    try {
      return await runWithTarget(
        cues,
        opts.targetLang,
        target,
        opts.batchSize,
        opts.concurrency,
        fetchImpl
      );
    } catch (err) {
      lastErr = err;
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error("Translation failed");
}

export async function translateSrtWithDeepSeek(opts: TranslateOptions): Promise<string> {
  return translateSrt({
    rawSrt: opts.rawSrt,
    targetLang: opts.targetLang,
    aiProvider: "deepseek",
    deepseekApiKey: opts.apiKey,
    batchSize: opts.batchSize,
    concurrency: opts.concurrency,
    fetchImpl: opts.fetchImpl,
  });
}
