export interface UpstreamSubtitle {
  id: string;
  url: string;
  lang: string;
  SubFileName?: string;
  MovieHash?: string;
}

export interface SubtitleExtra {
  videoHash?: string;
  videoSize?: string;
  filename?: string;
}

export interface RankedSubtitle {
  id: string;
  url: string;
  lang: string;
  label: string;
  score: number;
}

export function parseExtraString(extra?: string): SubtitleExtra {
  if (!extra) return {};
  const params = new URLSearchParams(extra);
  return {
    videoHash: params.get("videoHash") || undefined,
    videoSize: params.get("videoSize") || undefined,
    filename: params.get("filename") || undefined,
  };
}

function tokenizeRelease(name?: string): Set<string> {
  if (!name) return new Set();
  const tokens = name
    .toUpperCase()
    .replace(/\.[A-Z0-9]{2,4}$/, "")
    .split(/[^A-Z0-9]+/)
    .filter((t) => t.length >= 3);
  return new Set(tokens);
}

function isEnglish(lang: string): boolean {
  const l = lang.toLowerCase();
  return l === "eng" || l === "en" || l === "english";
}

export function scoreAndRankSubtitles(
  items: UpstreamSubtitle[],
  extra: SubtitleExtra,
  limit = 5
): RankedSubtitle[] {
  const valid = items.filter((item) => item && typeof item.url === "string" && item.url.startsWith("http"));
  const englishItems = valid.filter((item) => isEnglish(item.lang));
  const pool = englishItems.length > 0 ? englishItems : valid;

  const targetTokens = tokenizeRelease(extra.filename);

  const scored: RankedSubtitle[] = pool.map((item, idx) => {
    let score = Math.max(0, 50 - idx);
    let reason = `Aday #${idx + 1}`;

    if (extra.videoHash && item.MovieHash && item.MovieHash.toLowerCase() === extra.videoHash.toLowerCase()) {
      score += 1000;
      reason = "Hash Eşleşti";
    } else if (targetTokens.size > 0) {
      const candidateTokens = tokenizeRelease(item.SubFileName || item.url);
      let matches = 0;
      for (const tok of targetTokens) {
        if (candidateTokens.has(tok)) matches += 1;
      }
      if (matches >= 2) {
        score += matches * 100;
        reason = "Release Eşleşti";
      }
    }

    return {
      id: item.id || `sub-${idx}`,
      url: item.url,
      lang: item.lang,
      label: `AI • ${reason}`,
      score,
    };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, Math.max(1, limit));
}

export async function fetchUpstreamSubtitles(
  upstreamUrl: string,
  type: string,
  id: string,
  extraRaw?: string,
  fetchImpl: typeof fetch = fetch
): Promise<UpstreamSubtitle[]> {
  const base = upstreamUrl.replace(/\/+$/, "");
  const path = extraRaw
    ? `${base}/subtitles/${encodeURIComponent(type)}/${encodeURIComponent(id)}/${encodeURIComponent(extraRaw)}.json`
    : `${base}/subtitles/${encodeURIComponent(type)}/${encodeURIComponent(id)}.json`;

  try {
    const res = await fetchImpl(path, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { subtitles?: UpstreamSubtitle[] };
    return Array.isArray(data?.subtitles) ? data.subtitles : [];
  } catch {
    return [];
  }
}
