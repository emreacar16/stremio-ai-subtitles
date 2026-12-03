export interface CatalogDefinition {
  type: "movie" | "series";
  id: string;
  name: string;
}

export interface CatalogMetaPreview {
  id: string;
  type: string;
  name: string;
  poster?: string;
  genres?: string[];
  imdbRating?: string;
  releaseInfo?: string;
  description?: string;
}

export const CATALOG_DEFINITIONS: CatalogDefinition[] = [
  { type: "movie", id: "tr-trending-movies", name: "Trend Filmler (TR)" },
  { type: "series", id: "tr-trending-series", name: "Trend Diziler (TR)" },
  { type: "movie", id: "tr-top-movies", name: "En Yüksek Puanlı Filmler (TR)" },
  { type: "series", id: "tr-top-series", name: "En Yüksek Puanlı Diziler (TR)" },
];

const GENRE_MAP: Record<string, string> = {
  Action: "Aksiyon",
  Adventure: "Macera",
  Animation: "Animasyon",
  Biography: "Biyografi",
  Comedy: "Komedi",
  Crime: "Suç",
  Documentary: "Belgesel",
  Drama: "Dram",
  Family: "Aile",
  Fantasy: "Fantastik",
  "Film-Noir": "Kara Film",
  History: "Tarih",
  Horror: "Korku",
  Music: "Müzik",
  Musical: "Müzikal",
  Mystery: "Gizem",
  Romance: "Romantik",
  "Sci-Fi": "Bilim Kurgu",
  Sport: "Spor",
  Thriller: "Gerilim",
  War: "Savaş",
  Western: "Vahşi Batı",
};

export function translateGenres(genres?: string[]): string[] {
  if (!Array.isArray(genres)) return [];
  return genres.map((g) => GENRE_MAP[g] ?? g);
}

const CATALOG_TO_CINEMETA: Record<string, { type: "movie" | "series"; path: "top" | "imdbRating" }> = {
  "tr-trending-movies": { type: "movie", path: "top" },
  "tr-trending-series": { type: "series", path: "top" },
  "tr-top-movies": { type: "movie", path: "imdbRating" },
  "tr-top-series": { type: "series", path: "imdbRating" },
};

export async function fetchTurkishCatalog(
  type: string,
  catalogId: string,
  fetchImpl: typeof fetch = fetch,
  extraRaw?: string
): Promise<CatalogMetaPreview[]> {
  const mapping = CATALOG_TO_CINEMETA[catalogId];
  if (!mapping || mapping.type !== type) return [];

  const suffix = extraRaw ? `/${extraRaw}` : "";
  const url = `https://v3-cinemeta.strem.io/catalog/${mapping.type}/${mapping.path}${suffix}.json`;

  try {
    const res = await fetchImpl(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { metas?: CatalogMetaPreview[] };
    if (!Array.isArray(data?.metas)) return [];

    return data.metas.map((m) => ({
      ...m,
      id: m.id.startsWith("aitr:") ? m.id : `aitr:${m.id}`,
      genres: translateGenres(m.genres),
    }));
  } catch {
    return [];
  }
}
