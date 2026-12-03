import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CATALOG_DEFINITIONS, fetchTurkishCatalog, translateGenres } from "../src/catalog.ts";

describe("catalog", () => {
  it("defines 4 Turkish catalogs for trending and top rated movies/series", () => {
    assert.equal(CATALOG_DEFINITIONS.length, 4);
    assert.deepEqual(
      CATALOG_DEFINITIONS.map((c) => c.id),
      ["tr-trending-movies", "tr-trending-series", "tr-top-movies", "tr-top-series"]
    );
  });

  it("translates known English genres to Turkish", () => {
    assert.deepEqual(translateGenres(["Action", "Sci-Fi", "UnknownGenre"]), [
      "Aksiyon",
      "Bilim Kurgu",
      "UnknownGenre",
    ]);
  });

  it("fetches Cinemeta catalog, prefixes item IDs with aitr:, and translates genres", async () => {
    const mockFetch: typeof fetch = async (url) => {
      assert.match(String(url), /v3-cinemeta\.strem\.io\/catalog\/series\/top\.json/);
      return new Response(
        JSON.stringify({
          metas: [
            {
              id: "tt6151526",
              type: "series",
              name: "The Rainmaker",
              poster: "https://img/1.jpg",
              genres: ["Drama", "Thriller"],
              imdbRating: "7.8",
            },
          ],
        }),
        { status: 200 }
      );
    };

    const metas = await fetchTurkishCatalog("series", "tr-trending-series", mockFetch);
    assert.equal(metas.length, 1);
    assert.equal(metas[0].id, "aitr:tt6151526");
    assert.deepEqual(metas[0].genres, ["Dram", "Gerilim"]);
  });
});
