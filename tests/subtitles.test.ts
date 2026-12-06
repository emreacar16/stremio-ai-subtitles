import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  parseExtraString,
  scoreAndRankSubtitles,
  fetchUpstreamSubtitles,
  fetchWyzieSubtitles,
  toIso639_2,
} from "../src/subtitles.ts";

describe("subtitles", () => {
  it("parses Stremio extra string preserving + in filenames", () => {
    const extra = parseExtraString(
      "videoHash=abc123&videoSize=1024&filename=Severance.S02E01.1080p+WEB-ETHEL.mkv"
    );
    assert.equal(extra.videoHash, "abc123");
    assert.equal(extra.videoSize, "1024");
    assert.equal(extra.filename, "Severance.S02E01.1080p+WEB-ETHEL.mkv");
  });

  it("ranks hash match above release match above popularity and prefers English", () => {
    const items = [
      { id: "1", url: "https://s/pop.srt", lang: "eng", movieReleaseName: "Movie.2024.BluRay.x264" },
      { id: "2", url: "https://s/rel.srt", lang: "eng", subtitleFileName: "Severance.S02E01.1080p.WEB-ETHEL.srt" },
      { id: "3", url: "https://s/hash.srt", lang: "eng", m: "h", movieReleaseName: "Severance.S02E01.1080p.WEB-ETHEL" },
      { id: "4", url: "https://s/spa.srt", lang: "spa", SubFileName: "Severance.S02E01.WEB-ETHEL.srt" },
    ];
    const ranked = scoreAndRankSubtitles(
      items,
      { videoHash: "abc123", filename: "Severance.S02E01.1080p.WEB-ETHEL.mkv" },
      5
    );
    assert.equal(ranked[0].url, "https://s/hash.srt");
    assert.match(ranked[0].label, /Hash Eşleşti/);
    assert.match(ranked[0].releaseName ?? "", /Severance\.S02E01\.1080p\.WEB-ETHEL/);
    assert.equal(ranked[1].url, "https://s/rel.srt");
    assert.match(ranked[1].label, /Release Eşleşti/);
    assert.ok(ranked.every((r) => r.lang === "eng"));
  });

  it("prioritizes exact release group and source type over title-only matches and penalizes source mismatch", () => {
    const items = [
      { id: "1", url: "https://s/wrong.srt", lang: "eng", movieReleaseName: "The.Matrix.1999.1080p.WEB-DL.YIFY", g: "500" },
      { id: "2", url: "https://s/right.srt", lang: "eng", movieReleaseName: "The.Matrix.1999.1080p.BluRay.x264-SPARKS", g: "10" },
    ];
    const ranked = scoreAndRankSubtitles(
      items,
      { filename: "The.Matrix.1999.1080p.BluRay.x264-SPARKS.mkv" },
      5
    );
    assert.equal(ranked[0].url, "https://s/right.srt");
    assert.match(ranked[0].label, /Release Eşleşti/);
  });

  it("fetches upstream subtitles and returns empty array on non-ok response", async () => {
    const okFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ subtitles: [{ id: "1", url: "https://s/1.srt", lang: "eng" }] }), { status: 200 });
    const res = await fetchUpstreamSubtitles("https://opensubtitles-v3.strem.io", "movie", "tt1234567", undefined, okFetch);
    assert.equal(res.length, 1);

    const failFetch: typeof fetch = async () => new Response("err", { status: 502 });
    const empty = await fetchUpstreamSubtitles("https://opensubtitles-v3.strem.io", "movie", "tt1234567", undefined, failFetch);
    assert.deepEqual(empty, []);
  });

  it("maps target language names to ISO 639-2 codes for Stremio", () => {
    assert.equal(toIso639_2("Turkish"), "tur");
    assert.equal(toIso639_2("German"), "deu");
    assert.equal(toIso639_2("English"), "eng");
    assert.equal(toIso639_2("tur"), "tur");
  });

  it("fetches fallback subtitles from Wyzie Subs when API key is provided", async () => {
    const mockFetch: typeof fetch = async (url) => {
      const u = String(url);
      assert.match(u, /sub\.wyzie\.ru\/search\?id=tt6151526&season=2&episode=8&.*key=wk-test/);
      return new Response(
        JSON.stringify([
          { id: "w1", url: "https://sub.wyzie.ru/file/1.srt", language: "en", release: "The.Rainmaker.S02E08.1080p.WEB" },
        ]),
        { status: 200 }
      );
    };
    const res = await fetchWyzieSubtitles("series", "tt6151526:2:8", "wk-test", mockFetch);
    assert.equal(res.length, 1);
    assert.equal(res[0].lang, "eng");
    assert.equal(res[0].movieReleaseName, "The.Rainmaker.S02E08.1080p.WEB");
  });
});
