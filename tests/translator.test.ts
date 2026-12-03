import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { translateSrtWithDeepSeek } from "../src/translator.ts";

describe("translator", () => {
  it("translates batches in parallel without touching timecodes and falls back on malformed batch", async () => {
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

    const out = await translateSrtWithDeepSeek({
      rawSrt,
      targetLang: "Turkish",
      apiKey: "sk-test",
      batchSize: 1,
      concurrency: 2,
      fetchImpl: mockFetch,
    });
    assert.equal(calls, 3); // batch 1 (1 call) + batch 2 (1 call + 1 retry)
    assert.match(out, /00:00:01,000 --> 00:00:02,000\nMerhaba/);
    assert.match(out, /00:00:03,000 --> 00:00:04,000\nWorld/);
  });
});
