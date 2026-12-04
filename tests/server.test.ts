import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.ts";
import { loadEnvConfig } from "../src/config.ts";
import { TranslationCache } from "../src/cache.ts";

describe("server", () => {
  it("serves manifest, subtitle candidates, configure page, and translates SRT with CORS", async () => {
    const cache = new TranslationCache(":memory:");
    const mockFetch: typeof fetch = async (url, init) => {
      const u = String(url);
      if (u.includes("opensubtitles-v3.strem.io")) {
        return new Response(
          JSON.stringify({
            subtitles: [{ id: "1", url: "https://subs.test/a.srt", lang: "eng", m: "h", movieReleaseName: "Matrix.1999.1080p.BluRay" }],
          }),
          { status: 200 }
        );
      }
      if (u.includes("v3-cinemeta.strem.io/catalog/")) {
        return new Response(
          JSON.stringify({
            metas: [{ id: "tt0133093", type: "movie", name: "The Matrix", genres: ["Action"] }],
          }),
          { status: 200 }
        );
      }
      if (u.includes("v3-cinemeta.strem.io/meta/")) {
        return new Response(
          JSON.stringify({
            meta: { id: "tt0133093", type: "movie", name: "The Matrix", description: "Hacker.", genres: ["Action"], imdbRating: "8.7" },
          }),
          { status: 200 }
        );
      }
      if (u === "https://subs.test/a.srt") {
        return new Response("1\n00:00:01,000 --> 00:00:02,000\nHi\n", { status: 200 });
      }
      if (String(init?.body ?? "").includes("whyWatch")) {
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ description: "Korsan.", whyWatch: "Harika." }) } }],
          }),
          { status: 200 }
        );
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
      const subsJson = (await subs.json()) as { subtitles: Array<{ url: string; lang: string; movieReleaseName?: string }> };
      assert.equal(subsJson.subtitles.length, 1);
      assert.equal(subsJson.subtitles[0].lang, "tur");
      assert.equal(subsJson.subtitles[0].movieReleaseName, "Matrix.1999.1080p.BluRay");

      const srtRes = await fetch(subsJson.subtitles[0].url);
      assert.equal(srtRes.status, 200);
      assert.match(await srtRes.text(), /Selam/);

      const badUrl = await fetch(`http://127.0.0.1:${port}/translate?url=file:///etc/passwd`);
      assert.equal(badUrl.status, 400);

      const badHttp = await fetch(`http://127.0.0.1:${port}/translate?url=http://`);
      assert.equal(badHttp.status, 400);

      const ssrfLocal = await fetch(`http://127.0.0.1:${port}/translate?url=${encodeURIComponent("http://127.0.0.1:8080/secret")}`);
      assert.equal(ssrfLocal.status, 400);

      const badPercent = await fetch(`http://127.0.0.1:${port}/subtitles/movie/tt123/%ZZ.json`);
      assert.equal(badPercent.status, 400);
      assert.match(badPercent.headers.get("content-type") ?? "", /application\/json/);

      const noExtra = await fetch(`http://127.0.0.1:${port}/subtitles/movie/tt1234567.json`);
      assert.equal(noExtra.status, 200);

      const cfgRoute = await fetch(`http://127.0.0.1:${port}/e30/configure`);
      assert.equal(cfgRoute.status, 200);

      const catRes = await fetch(`http://127.0.0.1:${port}/catalog/movie/tr-trending-movies.json`);
      assert.equal(catRes.status, 200);
      const catJson = (await catRes.json()) as { metas: Array<{ id: string; genres: string[] }> };
      assert.equal(catJson.metas[0].id, "aitr:tt0133093");
      assert.deepEqual(catJson.metas[0].genres, ["Aksiyon"]);

      const metaRes = await fetch(`http://127.0.0.1:${port}/meta/movie/aitr:tt0133093.json`);
      assert.equal(metaRes.status, 200);
      const metaJson = (await metaRes.json()) as { meta: { id: string; description: string } };
      assert.equal(metaJson.meta.id, "aitr:tt0133093");
      assert.match(metaJson.meta.description, /Neden İzlenir\?/);

      const aitrSubs = await fetch(`http://127.0.0.1:${port}/subtitles/movie/aitr:tt0133093.json`);
      assert.equal(aitrSubs.status, 200);
      const aitrSubsJson = (await aitrSubs.json()) as { subtitles: unknown[] };
      assert.equal(aitrSubsJson.subtitles.length, 1);
    } finally {
      server.close();
      cache.close();
    }
  });

  it("returns 500 when DEEPSEEK_API_KEY is missing and does not cache failed translations", async () => {
    const cache = new TranslationCache(":memory:");
    const mockFetch: typeof fetch = async (url) => {
      if (String(url) === "https://subs.test/fail.srt") {
        return new Response("1\n00:00:01,000 --> 00:00:02,000\nHi\n", { status: 200 });
      }
      return new Response("Unauthorized", { status: 401 });
    };
    const appNoKey = createApp({ envConfig: loadEnvConfig({}), cache, fetchImpl: mockFetch });
    const srv1 = appNoKey.listen(0);
    const p1 = (srv1.address() as { port: number }).port;
    try {
      const res = await fetch(`http://127.0.0.1:${p1}/translate?url=${encodeURIComponent("https://subs.test/fail.srt")}`);
      assert.equal(res.status, 500);
    } finally {
      srv1.close();
    }

    const appWithKey = createApp({ envConfig: loadEnvConfig({ DEEPSEEK_API_KEY: "sk-bad" }), cache, fetchImpl: mockFetch });
    const srv2 = appWithKey.listen(0);
    const p2 = (srv2.address() as { port: number }).port;
    try {
      const res = await fetch(`http://127.0.0.1:${p2}/translate?url=${encodeURIComponent("https://subs.test/fail.srt")}`);
      assert.equal(res.status, 502);
      assert.equal(cache.get("anything"), undefined);
    } finally {
      srv2.close();
      cache.close();
    }
  });

  it("returns placeholder SRT immediately when translation exceeds wait budget, then serves cached translation", async () => {
    const cache = new TranslationCache(":memory:");
    const mockFetch: typeof fetch = async (url) => {
      if (String(url) === "https://subs.test/slow.srt") {
        return new Response("1\n00:00:01,000 --> 00:00:02,000\nHello\n", { status: 200 });
      }
      await new Promise((r) => setTimeout(r, 120));
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify({ items: [{ id: 1, t: "Merhaba" }] }) } }] }),
        { status: 200 }
      );
    };

    const app = createApp({
      envConfig: loadEnvConfig({ DEEPSEEK_API_KEY: "sk-test" }),
      cache,
      fetchImpl: mockFetch,
      translateWaitMs: 30,
    });
    const srv = app.listen(0);
    const port = (srv.address() as { port: number }).port;
    try {
      const target = `http://127.0.0.1:${port}/translate?url=${encodeURIComponent("https://subs.test/slow.srt")}`;
      const r1 = await fetch(target);
      assert.equal(r1.status, 200);
      assert.equal(r1.headers.get("cache-control"), "no-store");
      assert.match(await r1.text(), /hazırlanıyor/);

      await new Promise((r) => setTimeout(r, 180));
      const r2 = await fetch(target);
      assert.equal(r2.status, 200);
      assert.match(r2.headers.get("cache-control") ?? "", /max-age=/);
      assert.match(await r2.text(), /Merhaba/);
    } finally {
      srv.close();
      cache.close();
    }
  });
});
