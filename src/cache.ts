import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

export function makeCacheKey(sourceUrl: string, targetLang: string): string {
  return createHash("sha256").update(`${sourceUrl}:${targetLang}`).digest("hex");
}

export class TranslationCache {
  private readonly db: DatabaseSync;
  private readonly inFlight = new Map<string, Promise<string>>();

  constructor(dbPath: string) {
    this.db = new DatabaseSync(dbPath);
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS translations (key TEXT PRIMARY KEY, srt TEXT NOT NULL, created_at INTEGER NOT NULL)"
    );
  }

  get(key: string): string | undefined {
    const stmt = this.db.prepare("SELECT srt FROM translations WHERE key = ?");
    const row = stmt.get(key) as { srt: string } | undefined;
    return row?.srt;
  }

  set(key: string, srt: string): void {
    const stmt = this.db.prepare(
      "INSERT OR REPLACE INTO translations (key, srt, created_at) VALUES (?, ?, ?)"
    );
    stmt.run(key, srt, Date.now());
  }

  async getOrCreate(key: string, factory: () => Promise<string>): Promise<string> {
    const cached = this.get(key);
    if (cached !== undefined) return cached;

    const existing = this.inFlight.get(key);
    if (existing) return existing;

    const promise = (async () => {
      try {
        const result = await factory();
        this.set(key, result);
        return result;
      } finally {
        this.inFlight.delete(key);
      }
    })();

    this.inFlight.set(key, promise);
    return promise;
  }

  close(): void {
    this.db.close();
  }
}
