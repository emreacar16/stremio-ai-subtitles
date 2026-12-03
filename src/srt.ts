export interface SrtCue {
  index: number;
  timecode: string;
  text: string;
}

export function parseSrt(raw: string): SrtCue[] {
  const normalized = raw
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .trim();

  if (!normalized) return [];

  const blocks = normalized.split(/\n[ \t]*\n+/);
  const cues: SrtCue[] = [];
  const timecodeRe = /^\d{2}:\d{2}:\d{2}[,.]\d{3}\s+-->\s+\d{2}:\d{2}:\d{2}[,.]\d{3}/;

  for (const block of blocks) {
    const lines = block.split("\n");
    const tcIdx = lines.findIndex((line) => timecodeRe.test(line.trim()));
    if (tcIdx === -1) continue;

    const indexCandidate = tcIdx > 0 ? Number.parseInt(lines[tcIdx - 1].trim(), 10) : Number.NaN;
    const index = Number.isFinite(indexCandidate) ? indexCandidate : cues.length + 1;
    const timecode = lines[tcIdx].trim();
    const text = lines.slice(tcIdx + 1).join("\n");

    cues.push({ index, timecode, text });
  }

  return cues;
}

export function serializeSrt(cues: SrtCue[]): string {
  if (cues.length === 0) return "";
  return (
    cues.map((cue) => `${cue.index}\n${cue.timecode}\n${cue.text}`).join("\n\n") + "\n"
  );
}

export function chunkCues(cues: SrtCue[], batchSize = 80): SrtCue[][] {
  const size = Math.max(1, Math.floor(batchSize));
  const chunks: SrtCue[][] = [];
  for (let i = 0; i < cues.length; i += size) {
    chunks.push(cues.slice(i, i + size));
  }
  return chunks;
}
