import { chunkCues, parseSrt, serializeSrt, type SrtCue } from "./srt.ts";

export interface TranslateOptions {
  rawSrt: string;
  targetLang: string;
  apiKey: string;
  batchSize?: number;
  concurrency?: number;
  fetchImpl?: typeof fetch;
}

interface DeepSeekItem {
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
  apiKey: string,
  fetchImpl: typeof fetch
): Promise<Map<number, string>> {
  const payload = {
    model: "deepseek-chat",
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

  const res = await fetchImpl("https://api.deepseek.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(30000),
  });

  if (res.status === 401 || res.status === 402 || res.status === 403) {
    throw new NonRetryableError(`DeepSeek API auth/billing error: ${res.status}`);
  }
  if (!res.ok) {
    throw new Error(`DeepSeek API error: ${res.status}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data?.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error("DeepSeek returned empty content");
  }

  const parsed = JSON.parse(stripJsonFences(content)) as { items?: DeepSeekItem[] };
  if (!Array.isArray(parsed?.items)) {
    throw new Error("DeepSeek JSON missing items array");
  }

  const map = new Map<number, string>();
  for (const item of parsed.items) {
    if (typeof item?.id === "number" && typeof item?.t === "string" && item.t.trim() !== "") {
      map.set(item.id, item.t.replace(/\n{2,}/g, "\n"));
    }
  }

  for (const b of batch) {
    if (!map.has(b.pos)) {
      throw new Error(`DeepSeek JSON missing cue id ${b.pos}`);
    }
  }

  return map;
}

async function translateBatchWithRetry(
  batch: IndexedCue[],
  targetLang: string,
  apiKey: string,
  fetchImpl: typeof fetch
): Promise<{ map: Map<number, string>; succeeded: boolean }> {
  try {
    return { map: await translateBatchOnce(batch, targetLang, apiKey, fetchImpl), succeeded: true };
  } catch (err) {
    if (err instanceof NonRetryableError) throw err;
    try {
      return { map: await translateBatchOnce(batch, targetLang, apiKey, fetchImpl), succeeded: true };
    } catch (retryErr) {
      if (retryErr instanceof NonRetryableError) throw retryErr;
      return { map: new Map(), succeeded: false };
    }
  }
}

export async function translateSrtWithDeepSeek(opts: TranslateOptions): Promise<string> {
  const cues = parseSrt(opts.rawSrt);
  if (cues.length === 0) return opts.rawSrt;

  const batchSize = opts.batchSize ?? 80;
  const concurrency = Math.max(1, opts.concurrency ?? 6);
  const fetchImpl = opts.fetchImpl ?? fetch;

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
      results[idx] = await translateBatchWithRetry(
        batches[idx],
        opts.targetLang,
        opts.apiKey,
        fetchImpl
      );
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
    throw new Error("Translation failed for all batches");
  }

  const merged: SrtCue[] = cues.map((cue, idx) => ({
    index: cue.index,
    timecode: cue.timecode,
    text: translatedByPos.get(idx + 1) ?? cue.text,
  }));

  return serializeSrt(merged);
}
