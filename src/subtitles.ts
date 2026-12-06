const LANG_TO_ISO639_2: Record<string, string> = {
  turkish: "tur",
  "türkçe": "tur",
  tr: "tur",
  tur: "tur",
  english: "eng",
  en: "eng",
  eng: "eng",
  german: "deu",
  deutsch: "deu",
  de: "deu",
  deu: "deu",
  french: "fra",
  fr: "fra",
  fra: "fra",
  spanish: "spa",
  es: "spa",
  spa: "spa",
  italian: "ita",
  it: "ita",
  ita: "ita",
  portuguese: "por",
  pt: "por",
  por: "por",
  russian: "rus",
  ru: "rus",
  rus: "rus",
  arabic: "ara",
  ar: "ara",
  ara: "ara",
};

export function toIso639_2(lang: string): string {
  const key = lang.trim().toLowerCase();
  return LANG_TO_ISO639_2[key] ?? lang.trim();
}

export interface UpstreamSubtitle {
  id: string;
  url: string;
  lang: string;
  SubFileName?: string;
  MovieHash?: string;
  subtitleFileName?: string;
  movieReleaseName?: string;
  m?: string;
  g?: string | number;
  fpsMilli?: number;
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
  releaseName?: string;
  fps?: string;
  score: number;
}

export function parseExtraString(extra?: string): SubtitleExtra {
  if (!extra) return {};
  const map = new Map<string, string>();
  for (const part of extra.split("&")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1);
    if (key && val) map.set(key, val);
  }
  return {
    videoHash: map.get("videoHash") || undefined,
    videoSize: map.get("videoSize") || undefined,
    filename: map.get("filename") || undefined,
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

function extractSourceType(tokens: Set<string>): string | undefined {
  if (tokens.has("BLURAY") || tokens.has("BDRIP") || tokens.has("BRRIP") || tokens.has("REMUX")) return "BLURAY";
  if (tokens.has("WEBDL") || tokens.has("WEBRIP") || tokens.has("WEB")) return "WEB";
  if (tokens.has("HDTV")) return "HDTV";
  if (tokens.has("DVDRIP")) return "DVDRIP";
  return undefined;
}

function extractReleaseGroup(name?: string): string | undefined {
  if (!name) return undefined;
  const cleaned = name.replace(/\.[a-z0-9]{2,4}$/i, "").replace(/\[[^\]]+\]$/, "").trim();
  const dashIdx = cleaned.lastIndexOf("-");
  if (dashIdx === -1) return undefined;
  const grp = cleaned.slice(dashIdx + 1).trim().toUpperCase();
  return /^[A-Z0-9]{2,15}$/.test(grp) ? grp : undefined;
}

const SYNC_TOKENS = new Set([
  "AMZN", "NF", "DSNP", "ATVP", "HMAX", "PMTP",
  "2160P", "1080P", "720P", "X264", "X265", "H264", "H265", "HEVC",
]);

function isEnglish(lang: string): boolean {
  const l = lang.toLowerCase();
  return l === "eng" || l === "en" || l === "english";
}

function isHttpUrl(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  try {
    const u = new URL(raw);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

export function scoreAndRankSubtitles(
  items: UpstreamSubtitle[],
  extra: SubtitleExtra,
  limit = 5
): RankedSubtitle[] {
  const valid = items.filter((item) => item && isHttpUrl(item.url));
  const englishItems = valid.filter((item) => isEnglish(item.lang));
  const pool = englishItems.length > 0 ? englishItems : valid;

  const targetTokens = tokenizeRelease(extra.filename);
  const targetSource = extractSourceType(targetTokens);
  const targetGroup = extractReleaseGroup(extra.filename);

  const scored: RankedSubtitle[] = pool.map((item, idx) => {
    const grade = Number(item.g) || 0;
    let score = Math.min(49, grade * 0.1) + Math.max(0, 20 - idx * 0.2);
    let reason = `Aday #${idx + 1}`;

    const releaseName =
      item.movieReleaseName?.trim() ||
      item.subtitleFileName?.trim() ||
      item.SubFileName?.trim() ||
      undefined;

    const isHashMatch =
      item.m === "h" ||
      Boolean(
        extra.videoHash &&
          item.MovieHash &&
          item.MovieHash.toLowerCase() === extra.videoHash.toLowerCase()
      );

    if (isHashMatch) {
      score += 2000;
      reason = "Hash Eşleşti";
    } else if (targetTokens.size > 0) {
      const candidateText = [
        item.movieReleaseName,
        item.subtitleFileName,
        item.SubFileName,
        item.url,
      ]
        .filter(Boolean)
        .join(" ");
      const candidateTokens = tokenizeRelease(candidateText);
      const candidateSource = extractSourceType(candidateTokens);
      const candidateGroup =
        extractReleaseGroup(item.movieReleaseName) ||
        extractReleaseGroup(item.subtitleFileName) ||
        extractReleaseGroup(item.SubFileName);

      let releaseBonus = 0;
      if (targetGroup && candidateGroup && targetGroup === candidateGroup) {
        releaseBonus += 500;
      }
      if (targetSource && candidateSource) {
        releaseBonus += targetSource === candidateSource ? 250 : -200;
      }
      for (const tok of targetTokens) {
        if (SYNC_TOKENS.has(tok) && candidateTokens.has(tok)) {
          releaseBonus += 60;
        }
      }

      score += releaseBonus;
      if (releaseBonus >= 200) {
        reason = "Release Eşleşti";
      }
    }

    const fps =
      typeof item.fpsMilli === "number" && item.fpsMilli > 0
        ? `${(item.fpsMilli / 1000).toFixed(2).replace(/\.00$/, "")}fps`
        : undefined;

    return {
      id: item.id || `sub-${idx}`,
      url: item.url,
      lang: item.lang,
      label: `AI • ${reason}`,
      releaseName,
      fps,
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

interface WyzieItem {
  id?: string | number;
  url?: string;
  language?: string;
  release?: string;
  display?: string;
}

export async function fetchWyzieSubtitles(
  type: string,
  id: string,
  apiKey?: string,
  fetchImpl: typeof fetch = fetch
): Promise<UpstreamSubtitle[]> {
  if (!apiKey) return [];
  const [imdbId, season, episode] = id.split(":");
  if (!imdbId) return [];

  const qs = new URLSearchParams({ id: imdbId });
  if (type === "series" && season && episode) {
    qs.set("season", season);
    qs.set("episode", episode);
  }
  qs.set("language", "en");
  qs.set("format", "srt");
  qs.set("key", apiKey);

  try {
    const res = await fetchImpl(`https://sub.wyzie.ru/search?${qs.toString()}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as WyzieItem[];
    if (!Array.isArray(data)) return [];
    return data
      .filter((item) => typeof item?.url === "string" && item.url.startsWith("http"))
      .map((item, idx) => ({
        id: `wyzie-${item.id ?? idx}`,
        url: item.url as string,
        lang: "eng",
        movieReleaseName: item.release || item.display,
      }));
  } catch {
    return [];
  }
}

export async function fetchAllUpstreamSubtitles(
  upstreamUrl: string,
  type: string,
  id: string,
  extraRaw: string | undefined,
  wyzieApiKey: string | undefined,
  fetchImpl: typeof fetch = fetch
): Promise<UpstreamSubtitle[]> {
  const [osList, wyzieList] = await Promise.all([
    fetchUpstreamSubtitles(upstreamUrl, type, id, extraRaw, fetchImpl),
    fetchWyzieSubtitles(type, id, wyzieApiKey, fetchImpl),
  ]);
  const seen = new Set<string>();
  const merged: UpstreamSubtitle[] = [];
  for (const item of [...osList, ...wyzieList]) {
    if (!item?.url || seen.has(item.url)) continue;
    seen.add(item.url);
    merged.push(item);
  }
  return merged;
}
