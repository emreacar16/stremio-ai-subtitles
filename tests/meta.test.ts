import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { TranslationCache } from "../src/cache.ts";
import { fetchAndTranslateMeta, stripAitrPrefix } from "../src/meta.ts";

describe("meta", () => {
  it("strips aitr: prefix cleanly", () => {
    assert.equal(stripAitrPrefix("aitr:tt6151526:2:3"), "tt6151526:2:3");
    assert.equal(stripAitrPrefix("tt6151526"), "tt6151526");
  });

  it("translates meta description, adds spoiler-free whyWatch, translates genres, and caches result", async () => {
    const cache = new TranslationCache(":memory:");
    let aiCalls = 0;

    const mockFetch: typeof fetch = async (url) => {
      const u = String(url);
      if (u.includes("v3-cinemeta.strem.io/meta/movie/tt0133093.json")) {
        return new Response(
          JSON.stringify({
            meta: {
              id: "tt0133093",
              type: "movie",
              name: "The Matrix",
              description: "A computer hacker learns about the true nature of reality.",
              genres: ["Action", "Sci-Fi"],
              imdbRating: "8.7",
            },
          }),
          { status: 200 }
        );
      }
      aiCalls += 1;
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  description: "Bir bilgisayar korsanı gerçekliğin doğasını keşfeder.",
                  whyWatch: "Zihin açıcı kurgusu ve ikonik aksiyon sahneleriyle türünün zirvesi.",
                }),
              },
            },
          ],
        }),
        { status: 200 }
      );
    };

    const meta1 = await fetchAndTranslateMeta({
      type: "movie",
      id: "aitr:tt0133093",
      targetLang: "Turkish",
      aiProvider: "gemini",
      geminiApiKey: "gm-test",
      cache,
      fetchImpl: mockFetch,
    });

    assert.ok(meta1);
    assert.equal(meta1.id, "aitr:tt0133093");
    assert.deepEqual(meta1.genres, ["Aksiyon", "Bilim Kurgu"]);
    assert.match(meta1.description ?? "", /Bir bilgisayar korsanı/);
    assert.match(meta1.description ?? "", /Neden İzlenir\?/);
    assert.match(meta1.description ?? "", /IMDb: 8\.7/);

    // Second call should hit cache without calling AI again
    await fetchAndTranslateMeta({
      type: "movie",
      id: "aitr:tt0133093",
      targetLang: "Turkish",
      aiProvider: "gemini",
      geminiApiKey: "gm-test",
      cache,
      fetchImpl: mockFetch,
    });
    assert.equal(aiCalls, 1);
    cache.close();
  });
});
