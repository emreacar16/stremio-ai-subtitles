import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseSrt, serializeSrt, chunkCues } from "../src/srt.ts";

describe("srt", () => {
  it("parses UTF-8 BOM and CRLF cues preserving multi-line text", () => {
    const raw =
      "\uFEFF1\r\n00:00:01,000 --> 00:00:03,000\r\nHello\r\n<i>world</i>\r\n\r\n2\r\n00:00:04,000 --> 00:00:05,500\r\nSecond\r\n";
    const cues = parseSrt(raw);
    assert.equal(cues.length, 2);
    assert.equal(cues[0].index, 1);
    assert.equal(cues[0].timecode, "00:00:01,000 --> 00:00:03,000");
    assert.equal(cues[0].text, "Hello\n<i>world</i>");
    assert.equal(
      serializeSrt(cues),
      "1\n00:00:01,000 --> 00:00:03,000\nHello\n<i>world</i>\n\n2\n00:00:04,000 --> 00:00:05,500\nSecond\n"
    );
  });

  it("chunks cues into fixed batch sizes", () => {
    const cues = Array.from({ length: 5 }, (_, i) => ({
      index: i + 1,
      timecode: "00:00:01,000 --> 00:00:02,000",
      text: `Line ${i}`,
    }));
    const chunks = chunkCues(cues, 2);
    assert.deepEqual(
      chunks.map((c) => c.length),
      [2, 2, 1]
    );
  });

  it("splits cues on whitespace-only separator lines and ignores HTML comments", () => {
    const raw =
      "1\r\n00:00:01,000 --> 00:00:02,000\r\nFirst <!-- comment -->\r\n   \t \r\n2\r\n00:00:03,000 --> 00:00:04,000\r\nSecond\r\n";
    const cues = parseSrt(raw);
    assert.equal(cues.length, 2);
    assert.equal(cues[0].text, "First <!-- comment -->");
    assert.equal(cues[1].text, "Second");
  });
});
