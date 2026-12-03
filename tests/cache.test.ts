import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { TranslationCache, makeCacheKey } from "../src/cache.ts";

describe("TranslationCache", () => {
  it("stores and retrieves translations and deduplicates concurrent factories", async () => {
    const cache = new TranslationCache(":memory:");
    const key = makeCacheKey("https://example.com/1.srt", "Turkish");
    let calls = 0;
    const factory = async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 20));
      return "1\n00:00:01,000 --> 00:00:02,000\nMerhaba\n";
    };
    const [a, b] = await Promise.all([
      cache.getOrCreate(key, factory),
      cache.getOrCreate(key, factory),
    ]);
    assert.equal(calls, 1);
    assert.equal(a, b);
    assert.equal(cache.get(key), a);
    cache.close();
  });
});
