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

async function translateBatchOnce(
  batch: SrtCue[],
  targetLang: string,
  apiKey: string,
  fetchImpl: typeof fetch
): Promise<Map<number, string>> {
  const payload = {
    model: "deepseek-chat",
    temperature: 0.2,
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content:
          `You are a professional subtitle translator. Translate every subtitle item's "t" field into natural, idiomatic ${targetLang}. ` +
          `Preserve HTML tags (like <i>, <b>) and line breaks (\\n). ` +
          `Return ONLY valid JSON matching {"items": [{"id": number, "t": string}]} with the exact same "id" values.`,
      },
      {
        role: "user",
        content: JSON.stringify({
          items: batch.map((c) => ({ id: c.index, t: c.text })),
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

  const parsed = JSON.parse(content) as { items?: DeepSeekItem[] };
  if (!Array.isArray(parsed?.items)) {
    throw new Error("DeepSeek JSON missing items array");
  }

  const map = new Map<number, string>();
  for (const item of parsed.items) {
    if (typeof item?.id === "number" && typeof item?.t === "string") {
      map.set(item.id, item.t);
    }
  }
  return map;
}

async function translateBatchWithRetry(
  batch: SrtCue[],
  targetLang: string,
  apiKey: string,
  fetchImpl: typeof fetch
): Promise<Map<number, string>> {
  try {
    return await translateBatchOnce(batch, targetLang, apiKey, fetchImpl);
  } catch {
    try {
      return await translateBatchOnce(batch, targetLang, apiKey, fetchImpl);
    } catch {
      return new Map();
    }
  }
}

export async function translateSrtWithDeepSeek(opts: TranslateOptions): Promise<string> {
  const cues = parseSrt(opts.rawSrt);
  if (cues.length === 0) return opts.rawSrt;

  const batchSize = opts.batchSize ?? 80;
  const concurrency = Math.max(1, opts.concurrency ?? 6);
  const fetchImpl = opts.fetchImpl ?? fetch;

  const batches = chunkCues(cues, batchSize);
  const results = new Array<Map<number, string>>(batches.length);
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

  const translatedById = new Map<number, string>();
  for (const batchMap of results) {
    for (const [id, text] of batchMap.entries()) {
      translatedById.set(id, text);
    }
  }

  const merged: SrtCue[] = cues.map((cue) => ({
    index: cue.index,
    timecode: cue.timecode,
    text: translatedById.get(cue.index) ?? cue.text,
  }));

  return serializeSrt(merged);
}
