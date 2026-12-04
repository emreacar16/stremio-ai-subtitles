import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { translateSrt, translateSrtWithDeepSeek } from "../src/translator.ts";

describe("translator", () => {
  it("translates batches in parallel without touching timecodes and throws on persistent malformed batch so partial SRT is never cached", async () => {
    const rawSrt = "1\n00:00:01,000 --> 00:00:02,000\nHello\n\n2\n00:00:03,000 --> 00:00:04,000\nWorld\n";
    let calls = 0;
    const mockFetch: typeof fetch = async (_url, init) => {
      calls += 1;
      const body = JSON.parse(String(init?.body));
      const userMsg = JSON.parse(body.messages[1].content);
      const id = userMsg.items[0].id;
      if (id === 2) {
        return new Response(JSON.stringify({ choices: [{ message: { content: "{bad json" } }] }), {
          status: 200,
        });
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ items: [{ id: 1, t: "Merhaba" }] }) } }],
        }),
        { status: 200 }
      );
    };

    await assert.rejects(
      () =>
        translateSrtWithDeepSeek({
          rawSrt,
          targetLang: "Turkish",
          apiKey: "sk-test",
          batchSize: 1,
          concurrency: 2,
          fetchImpl: mockFetch,
        }),
      /Incomplete translation/
    );
    assert.equal(calls, 3); // batch 1 (1 call) + batch 2 (1 call + 1 retry)
  });

  it("retries when a cue ID is missing, handles duplicate source indexes, and throws on 401 or total failure", async () => {
    const dupSrt = "1\n00:00:01,000 --> 00:00:02,000\nOne\n\n1\n00:00:03,000 --> 00:00:04,000\nTwo\n";
    let attempts = 0;
    const partialThenFullFetch: typeof fetch = async (_url, init) => {
      attempts += 1;
      const body = JSON.parse(String(init?.body));
      const items = JSON.parse(body.messages[1].content).items as Array<{ id: number }>;
      if (attempts === 1) {
        return new Response(
          JSON.stringify({ choices: [{ message: { content: JSON.stringify({ items: [{ id: items[0].id, t: "Bir" }] }) } }] }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ items: items.map((it, i) => ({ id: it.id, t: i === 0 ? "Bir" : "İki" })) }) } }],
        }),
        { status: 200 }
      );
    };

    const out = await translateSrtWithDeepSeek({
      rawSrt: dupSrt,
      targetLang: "Turkish",
      apiKey: "sk-test",
      batchSize: 10,
      fetchImpl: partialThenFullFetch,
    });
    assert.equal(attempts, 2);
    assert.match(out, /00:00:01,000 --> 00:00:02,000\nBir/);
    assert.match(out, /00:00:03,000 --> 00:00:04,000\nİki/);

    let authCalls = 0;
    const authFailFetch: typeof fetch = async () => {
      authCalls += 1;
      return new Response("Unauthorized", { status: 401 });
    };
    await assert.rejects(
      () =>
        translateSrtWithDeepSeek({
          rawSrt: dupSrt,
          targetLang: "Turkish",
          apiKey: "sk-bad",
          fetchImpl: authFailFetch,
        }),
      /401|Translation failed/
    );
    assert.equal(authCalls, 1);
  });

  it("uses Gemini as primary provider and falls back to DeepSeek on Gemini failure", async () => {
    const srt = "1\n00:00:01,000 --> 00:00:02,000\nHello\n";
    const calledUrls: string[] = [];
    const mockFetch: typeof fetch = async (url) => {
      const u = String(url);
      calledUrls.push(u);
      if (u.includes("generativelanguage.googleapis.com")) {
        return new Response("Rate limit", { status: 429 });
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify({ items: [{ id: 1, t: "Merhaba" }] }) } }] }),
        { status: 200 }
      );
    };

    const out = await translateSrt({
      rawSrt: srt,
      targetLang: "Turkish",
      aiProvider: "gemini",
      geminiApiKey: "gm-key",
      deepseekApiKey: "sk-key",
      fetchImpl: mockFetch,
    });
    assert.match(out, /Merhaba/);
    assert.ok(calledUrls.some((u) => u.includes("generativelanguage.googleapis.com")));
    assert.ok(calledUrls.some((u) => u.includes("api.deepseek.com")));
  });

  it("passes previous cues as read-only context for subsequent batches", async () => {
    const srt =
      "1\n00:00:01,000 --> 00:00:02,000\nAre you ready?\n\n2\n00:00:03,000 --> 00:00:04,000\nLet's go.\n";
    const payloads: Array<{ context?: string[]; items: Array<{ id: number; t: string }> }> = [];
    const mockFetch: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      const userMsg = JSON.parse(body.messages[1].content);
      payloads.push(userMsg);
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  items: userMsg.items.map((it: { id: number }) => ({ id: it.id, t: "Tamam" })),
                }),
              },
            },
          ],
        }),
        { status: 200 }
      );
    };

    await translateSrt({
      rawSrt: srt,
      targetLang: "Turkish",
      aiProvider: "gemini",
      geminiApiKey: "gm-key",
      batchSize: 1,
      concurrency: 1,
      fetchImpl: mockFetch,
    });

    assert.equal(payloads.length, 2);
    assert.equal(payloads[0].context, undefined);
    assert.deepEqual(payloads[1].context, ["Are you ready?"]);
  });
});
