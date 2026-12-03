export interface AppEnvConfig {
  port: number;
  deepseekApiKey: string;
  targetLang: string;
  dbPath: string;
  upstreamUrl: string;
  openSubtitlesApiKey?: string;
}

export interface UserConfig {
  deepseekApiKey?: string;
  targetLang?: string;
  openSubtitlesApiKey?: string;
}

export interface ResolvedConfig {
  deepseekApiKey: string;
  targetLang: string;
  openSubtitlesApiKey?: string;
}

export function loadEnvConfig(env: NodeJS.ProcessEnv = process.env): AppEnvConfig {
  const portRaw = Number(env.PORT ?? "7000");
  return {
    port: Number.isFinite(portRaw) && portRaw > 0 ? portRaw : 7000,
    deepseekApiKey: (env.DEEPSEEK_API_KEY ?? "").trim(),
    targetLang: (env.TARGET_LANG ?? "Turkish").trim() || "Turkish",
    dbPath: (env.DB_PATH ?? "./cache.sqlite").trim() || "./cache.sqlite",
    upstreamUrl: (env.UPSTREAM_URL ?? "https://opensubtitles-v3.strem.io").replace(/\/+$/, ""),
    openSubtitlesApiKey: env.OPENSUBTITLES_API_KEY?.trim() || undefined,
  };
}

export function encodeUserConfig(cfg: UserConfig): string {
  const clean: UserConfig = {};
  if (cfg.deepseekApiKey?.trim()) clean.deepseekApiKey = cfg.deepseekApiKey.trim();
  if (cfg.targetLang?.trim()) clean.targetLang = cfg.targetLang.trim();
  if (cfg.openSubtitlesApiKey?.trim()) clean.openSubtitlesApiKey = cfg.openSubtitlesApiKey.trim();
  return Buffer.from(JSON.stringify(clean), "utf8").toString("base64url");
}

export function decodeUserConfig(encoded?: string): UserConfig {
  if (!encoded) return {};
  try {
    const json = Buffer.from(encoded, "base64url").toString("utf8");
    const parsed = JSON.parse(json);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: UserConfig = {};
    if (typeof parsed.deepseekApiKey === "string" && parsed.deepseekApiKey.trim()) {
      out.deepseekApiKey = parsed.deepseekApiKey.trim();
    }
    if (typeof parsed.targetLang === "string" && parsed.targetLang.trim()) {
      out.targetLang = parsed.targetLang.trim();
    }
    if (typeof parsed.openSubtitlesApiKey === "string" && parsed.openSubtitlesApiKey.trim()) {
      out.openSubtitlesApiKey = parsed.openSubtitlesApiKey.trim();
    }
    return out;
  } catch {
    return {};
  }
}

export function resolveConfig(envCfg: AppEnvConfig, encoded?: string): ResolvedConfig {
  const userCfg = decodeUserConfig(encoded);
  return {
    deepseekApiKey: userCfg.deepseekApiKey ?? envCfg.deepseekApiKey,
    targetLang: userCfg.targetLang ?? envCfg.targetLang,
    openSubtitlesApiKey: userCfg.openSubtitlesApiKey ?? envCfg.openSubtitlesApiKey,
  };
}
