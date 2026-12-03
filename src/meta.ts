import type { AiProvider } from "./config.ts";
import { makeCacheKey, type TranslationCache } from "./cache.ts";
import { translateGenres } from "./catalog.ts";

export interface CinemetaMeta {
  id: string;
  type: string;
  name: string;
  description?: string;
  genres?: string[];
  imdbRating?: string;
  [key: string]: unknown;
}

export interface FetchMetaOptions {
  type: string;
  id: string;
  targetLang: string;
  aiProvider: AiProvider;
  geminiApiKey?: string;
  geminiModel?: string;
  deepseekApiKey?: string;
  cache: TranslationCache;
  fetchImpl?: typeof fetch;
}

export function stripAitrPrefix(id: string): string {
  return id.startsWith("aitr:") ? id.slice(5) : id;
}

interface AiMetaResult {
  description: string;
  whyWatch: string;
}

function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith("```")) {
    return trimmed.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  }
  return trimmed;
}

async function callAiForMeta(
  name: string,
  description: string,
  targetLang: string,
  aiProvider: AiProvider,
  geminiApiKey: string | undefined,
  geminiModel: string | undefined,
  deepseekApiKey: string | undefined,
  fetchImpl: typeof fetch
): Promise<AiMetaResult | null> {
  const geminiTarget = geminiApiKey
    ? {
        endpoint: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
        model: geminiModel || "gemini-2.5-flash",
        apiKey: geminiApiKey,
      }
    : null;
  const deepseekTarget = deepseekApiKey
    ? {
        endpoint: "https://api.deepseek.com/v1/chat/completions",
        model: "deepseek-chat",
        apiKey: deepseekApiKey,
      }
    : null;

  const targets =
    aiProvider === "deepseek"
      ? [deepseekTarget, geminiTarget].filter((t): t is NonNullable<typeof t> => t !== null)
      : [geminiTarget, deepseekTarget].filter((t): t is NonNullable<typeof t> => t !== null);

  for (const target of targets) {
    try {
      const res = await fetchImpl(target.endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${target.apiKey}`,
        },
        body: JSON.stringify({
          model: target.model,
          temperature: 0.3,
          max_tokens: 1024,
          response_format: { type: "json_object" },
          messages: [
            {
              role: "system",
              content:
                `You are a film/TV editor writing in natural, engaging ${targetLang}. ` +
                `Translate the plot description accurately and concisely, and write a spoiler-free 2-sentence "whyWatch" pitch. ` +
                `Return ONLY valid JSON: {"description": string, "whyWatch": string}.`,
            },
            {
              role: "user",
              content: JSON.stringify({ title: name, description }),
            },
          ],
        }),
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) continue;
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = data?.choices?.[0]?.message?.content;
      if (!content) continue;
      const parsed = JSON.parse(stripJsonFences(content)) as Partial<AiMetaResult>;
      if (typeof parsed.description === "string" && parsed.description.trim()) {
        return {
          description: parsed.description.trim(),
          whyWatch: typeof parsed.whyWatch === "string" ? parsed.whyWatch.trim() : "",
        };
      }
    } catch {
      continue;
    }
  }
  return null;
}

export async function fetchAndTranslateMeta(opts: FetchMetaOptions): Promise<CinemetaMeta | null> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const rawId = stripAitrPrefix(opts.id);
  const imdbId = rawId.split(":")[0];
  if (!imdbId) return null;

  const cacheKey = makeCacheKey(`meta:${opts.type}:${imdbId}`, opts.targetLang);

  const jsonStr = await opts.cache.getOrCreate(cacheKey, async () => {
    const res = await fetchImpl(
      `https://v3-cinemeta.strem.io/meta/${encodeURIComponent(opts.type)}/${encodeURIComponent(imdbId)}.json`,
      { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(8000) }
    );
    if (!res.ok) {
      throw new Error(`Cinemeta meta error: ${res.status}`);
    }
    const data = (await res.json()) as { meta?: CinemetaMeta };
    if (!data?.meta) {
      throw new Error("Cinemeta returned empty meta");
    }

    const baseMeta = data.meta;
    const translatedGenres = translateGenres(baseMeta.genres);
    let finalDescription = baseMeta.description ?? "";

    if (baseMeta.description) {
      const ai = await callAiForMeta(
        baseMeta.name,
        baseMeta.description,
        opts.targetLang,
        opts.aiProvider,
        opts.geminiApiKey,
        opts.geminiModel,
        opts.deepseekApiKey,
        fetchImpl
      );
      if (ai) {
        const parts = [ai.description];
        if (ai.whyWatch) {
          parts.push(`🎬 Neden İzlenir?\n${ai.whyWatch}`);
        }
        if (baseMeta.imdbRating) {
          parts.push(`⭐ IMDb: ${baseMeta.imdbRating}`);
        }
        finalDescription = parts.join("\n\n");
      }
    }

    const enriched: CinemetaMeta = {
      ...baseMeta,
      id: opts.id,
      genres: translatedGenres,
      description: finalDescription,
    };
    return JSON.stringify(enriched);
  });

  return JSON.parse(jsonStr) as CinemetaMeta;
}
