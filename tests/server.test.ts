import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.ts";
import { loadEnvConfig } from "../src/config.ts";
import { TranslationCache } from "../src/cache.ts";

describe("server", () => {
  it("serves manifest, subtitle candidates, configure page, and translates SRT with CORS", async () => {
    const cache = new TranslationCache(":memory:");
    const mockFetch: typeof fetch = async (url) => {
      const u = String(url);
      if (u.includes("opensubtitles-v3.strem.io")) {
        return new Response(
          JSON.stringify({
            subtitles: [{ id: "1", url: "https://subs.test/a.srt", lang: "eng", MovieHash: "h1" }],
          }),
          { status: 200 }
        );
      }
      if (u === "https://subs.test/a.srt") {
        return new Response("1\n00:00:01,000 --> 00:00:02,000\nHi\n", { status: 200 });
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ items: [{ id: 1, t: "Selam" }] }) } }],
        }),
        { status: 200 }
      );
    };

    const app = createApp({
      envConfig: loadEnvConfig({ DEEPSEEK_API_KEY: "sk-test" }),
      cache,
      fetchImpl: mockFetch,
    });
    const server = app.listen(0);
    const port = (server.address() as { port: number }).port;
    try {
      const man = await fetch(`http://127.0.0.1:${port}/manifest.json`);
      assert.equal(man.status, 200);
      assert.equal(man.headers.get("access-control-allow-origin"), "*");

      const cfgPage = await fetch(`http://127.0.0.1:${port}/configure`);
      assert.equal(cfgPage.status, 200);
      assert.match(await cfgPage.text(), /DeepSeek/);

      const subs = await fetch(`http://127.0.0.1:${port}/subtitles/movie/tt1234567/videoHash=h1.json`);
      const subsJson = (await subs.json()) as { subtitles: Array<{ url: string }> };
      assert.equal(subsJson.subtitles.length, 1);

      const srtRes = await fetch(subsJson.subtitles[0].url);
      assert.equal(srtRes.status, 200);
      assert.match(await srtRes.text(), /Selam/);

      const badUrl = await fetch(`http://127.0.0.1:${port}/translate?url=file:///etc/passwd`);
      assert.equal(badUrl.status, 400);
    } finally {
      server.close();
      cache.close();
    }
  });
});
