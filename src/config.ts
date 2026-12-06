export type AiProvider = "gemini" | "deepseek";

export interface AppEnvConfig {
  port: number;
  aiProvider: AiProvider;
  geminiApiKey: string;
  geminiModel: string;
  deepseekApiKey: string;
  targetLang: string;
  dbPath: string;
  upstreamUrl: string;
  openSubtitlesApiKey?: string;
  wyzieApiKey?: string;
}

export interface UserConfig {
  aiProvider?: AiProvider;
  geminiApiKey?: string;
  deepseekApiKey?: string;
  targetLang?: string;
  openSubtitlesApiKey?: string;
  wyzieApiKey?: string;
}

export interface ResolvedConfig {
  aiProvider: AiProvider;
  geminiApiKey: string;
  geminiModel: string;
  deepseekApiKey: string;
  targetLang: string;
  openSubtitlesApiKey?: string;
  wyzieApiKey?: string;
}

function parseProvider(raw?: string): AiProvider | undefined {
  const v = raw?.trim().toLowerCase();
  if (v === "gemini" || v === "deepseek") return v;
  return undefined;
}

export function loadEnvConfig(env: NodeJS.ProcessEnv = process.env): AppEnvConfig {
  const portRaw = Number(env.PORT ?? "7000");
  return {
    port: Number.isFinite(portRaw) && portRaw > 0 ? portRaw : 7000,
    aiProvider: parseProvider(env.AI_PROVIDER) ?? "gemini",
    geminiApiKey: (env.GEMINI_API_KEY ?? env.GOOGLE_API_KEY ?? "").trim(),
    geminiModel: (env.GEMINI_MODEL ?? "gemini-2.5-flash").trim() || "gemini-2.5-flash",
    deepseekApiKey: (env.DEEPSEEK_API_KEY ?? "").trim(),
    targetLang: (env.TARGET_LANG ?? "Turkish").trim() || "Turkish",
    dbPath: (env.DB_PATH ?? "./cache.sqlite").trim() || "./cache.sqlite",
    upstreamUrl: (env.UPSTREAM_URL ?? "https://opensubtitles-v3.strem.io").replace(/\/+$/, ""),
    openSubtitlesApiKey: env.OPENSUBTITLES_API_KEY?.trim() || undefined,
    wyzieApiKey: env.WYZIE_API_KEY?.trim() || undefined,
  };
}

export function encodeUserConfig(cfg: UserConfig): string {
  const clean: UserConfig = {};
  if (cfg.aiProvider === "gemini" || cfg.aiProvider === "deepseek") clean.aiProvider = cfg.aiProvider;
  if (cfg.geminiApiKey?.trim()) clean.geminiApiKey = cfg.geminiApiKey.trim();
  if (cfg.deepseekApiKey?.trim()) clean.deepseekApiKey = cfg.deepseekApiKey.trim();
  if (cfg.targetLang?.trim()) clean.targetLang = cfg.targetLang.trim();
  if (cfg.openSubtitlesApiKey?.trim()) clean.openSubtitlesApiKey = cfg.openSubtitlesApiKey.trim();
  if (cfg.wyzieApiKey?.trim()) clean.wyzieApiKey = cfg.wyzieApiKey.trim();
  return Buffer.from(JSON.stringify(clean), "utf8").toString("base64url");
}

export function decodeUserConfig(encoded?: string): UserConfig {
  if (!encoded) return {};
  try {
    const json = Buffer.from(encoded, "base64url").toString("utf8");
    const parsed = JSON.parse(json);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: UserConfig = {};
    const provider = typeof parsed.aiProvider === "string" ? parseProvider(parsed.aiProvider) : undefined;
    if (provider) out.aiProvider = provider;
    if (typeof parsed.geminiApiKey === "string" && parsed.geminiApiKey.trim()) {
      out.geminiApiKey = parsed.geminiApiKey.trim();
    }
    if (typeof parsed.deepseekApiKey === "string" && parsed.deepseekApiKey.trim()) {
      out.deepseekApiKey = parsed.deepseekApiKey.trim();
    }
    if (typeof parsed.targetLang === "string" && parsed.targetLang.trim()) {
      out.targetLang = parsed.targetLang.trim();
    }
    if (typeof parsed.openSubtitlesApiKey === "string" && parsed.openSubtitlesApiKey.trim()) {
      out.openSubtitlesApiKey = parsed.openSubtitlesApiKey.trim();
    }
    if (typeof parsed.wyzieApiKey === "string" && parsed.wyzieApiKey.trim()) {
      out.wyzieApiKey = parsed.wyzieApiKey.trim();
    }
    return out;
  } catch {
    return {};
  }
}

export function resolveConfig(envCfg: AppEnvConfig, encoded?: string): ResolvedConfig {
  const userCfg = decodeUserConfig(encoded);
  return {
    aiProvider: userCfg.aiProvider ?? envCfg.aiProvider,
    geminiApiKey: userCfg.geminiApiKey ?? envCfg.geminiApiKey,
    geminiModel: envCfg.geminiModel,
    deepseekApiKey: userCfg.deepseekApiKey ?? envCfg.deepseekApiKey,
    targetLang: userCfg.targetLang ?? envCfg.targetLang,
    openSubtitlesApiKey: userCfg.openSubtitlesApiKey ?? envCfg.openSubtitlesApiKey,
    wyzieApiKey: userCfg.wyzieApiKey ?? envCfg.wyzieApiKey,
  };
}
