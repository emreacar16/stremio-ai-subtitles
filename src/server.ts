import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { resolve } from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import { resolveConfig, type AppEnvConfig } from "./config.ts";
import { makeCacheKey, type TranslationCache } from "./cache.ts";
import { CATALOG_DEFINITIONS, fetchTurkishCatalog } from "./catalog.ts";
import { fetchAndTranslateMeta, stripAitrPrefix } from "./meta.ts";
import { parseSrt } from "./srt.ts";
import { fetchAllUpstreamSubtitles, parseExtraString, scoreAndRankSubtitles, toIso639_2 } from "./subtitles.ts";
import { translateSrt } from "./translator.ts";

const MAX_SRT_BYTES = 2 * 1024 * 1024;

function isPrivateIp(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === "::1" || lower === "::" || lower.startsWith("fe80:") || lower.startsWith("fc") || lower.startsWith("fd")) {
    return true;
  }
  const v4 = lower.startsWith("::ffff:") ? lower.slice(7) : lower;
  const parts = v4.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

async function validatePublicHttpUrl(raw: string, checkDns: boolean): Promise<URL | null> {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
    return null;
  }
  if (isIP(host) !== 0) {
    return isPrivateIp(host) ? null : parsed;
  }
  if (checkDns) {
    try {
      const addrs = await lookup(host, { all: true });
      if (addrs.length === 0 || addrs.some((a) => isPrivateIp(a.address))) {
        return null;
      }
    } catch {
      return null;
    }
  }
  return parsed;
}

export interface ServerDeps {
  envConfig: AppEnvConfig;
  cache: TranslationCache;
  fetchImpl?: typeof fetch;
  translateWaitMs?: number;
}

const PLACEHOLDER_SRT =
  "1\n00:00:00,000 --> 00:00:35,000\n⏳ AI Çeviri hazırlanıyor (~15-30 sn)...\nHazır olunca altyazıyı 1 kez kapatıp açın.\n";

const MANIFEST_BASE = {
  id: "community.deepseek.subtitles",
  version: "1.1.0",
  name: "DeepSeek & Gemini AI (TR)",
  description: "Türkçe Kataloglar, AI Film/Dizi Özeti (Neden İzlenir?) ve AI Altyazı Çevirisi.",
  resources: ["subtitles", "catalog", "meta"],
  types: ["movie", "series"],
  idPrefixes: ["tt", "aitr:"],
  catalogs: CATALOG_DEFINITIONS,
  behaviorHints: {
    configurable: true,
    configurationRequired: false,
  },
};

function renderConfigureHtml(): string {
  return `<!doctype html>
<html lang="tr">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>DeepSeek AI Subtitles — Stremio</title>
  <style>
    body{font-family:system-ui,-apple-system,sans-serif;background:#0f172a;color:#e2e8f0;display:flex;justify-content:center;padding:40px 16px;margin:0}
    .card{max-width:460px;width:100%;background:#1e293b;border:1px solid #334155;border-radius:12px;padding:24px}
    h1{margin:0 0 8px;font-size:20px}
    p{margin:0 0 20px;color:#94a3b8;font-size:14px}
    label{display:block;margin-bottom:14px;font-size:13px;color:#cbd5e1}
    input,select{width:100%;box-sizing:border-box;margin-top:6px;padding:10px 12px;border-radius:8px;border:1px solid #475569;background:#0f172a;color:#f8fafc;font-size:14px}
    button,a.btn{display:inline-block;width:100%;text-align:center;box-sizing:border-box;padding:11px 14px;border-radius:8px;border:0;background:#3b82f6;color:#fff;font-weight:600;font-size:14px;cursor:pointer;text-decoration:none;margin-top:8px}
    a.btn.secondary{background:#334155}
    .out{margin-top:16px;word-break:break-all;font-size:12px;color:#94a3b8}
  </style>
</head>
<body>
  <div class="card">
    <h1>DeepSeek AI Subtitles</h1>
    <p>Boş bırakılan alanlar sunucudaki <code>.env</code> varsayılanlarını kullanır (öncelik: Gemini, yedek: DeepSeek).</p>
    <label>Birincil AI Sağlayıcı
      <select id="provider">
        <option value="gemini" selected>Gemini (Önerilen)</option>
        <option value="deepseek">DeepSeek</option>
      </select>
    </label>
    <label>Gemini API Key (opsiyonel)
      <input id="geminiKey" type="password" placeholder="AIza..." />
    </label>
    <label>DeepSeek API Key (opsiyonel)
      <input id="key" type="password" placeholder="sk-..." />
    </label>
    <label>Hedef Dil
      <input id="lang" type="text" value="Turkish" placeholder="Turkish" />
    </label>
    <button id="gen" type="button">Stremio Kurulum Linki Üret</button>
    <div id="links" style="display:none">
      <a id="stremioLink" class="btn" href="#">Stremio'da Aç & Kur</a>
      <a id="manifestLink" class="btn secondary" href="#" target="_blank">Manifest JSON</a>
      <div id="urlText" class="out"></div>
    </div>
  </div>
  <script>
    function toBase64Url(str){
      const bytes = new TextEncoder().encode(str);
      let bin = "";
      bytes.forEach(b => bin += String.fromCharCode(b));
      return btoa(bin).replace(/\\+/g,"-").replace(/\\//g,"_").replace(/=+$/,"");
    }
    document.getElementById("gen").addEventListener("click", () => {
      const cfg = {};
      const provider = document.getElementById("provider").value;
      const geminiKey = document.getElementById("geminiKey").value.trim();
      const key = document.getElementById("key").value.trim();
      const lang = document.getElementById("lang").value.trim();
      if (provider && provider !== "gemini") cfg.aiProvider = provider;
      if (geminiKey) cfg.geminiApiKey = geminiKey;
      if (key) cfg.deepseekApiKey = key;
      if (lang) cfg.targetLang = lang;
      const host = location.host;
      const proto = location.protocol;
      const hasCfg = Object.keys(cfg).length > 0;
      const path = hasCfg ? "/" + toBase64Url(JSON.stringify(cfg)) + "/manifest.json" : "/manifest.json";
      const httpUrl = proto + "//" + host + path;
      const stremioUrl = "stremio://" + host + path;
      document.getElementById("stremioLink").href = stremioUrl;
      document.getElementById("manifestLink").href = httpUrl;
      document.getElementById("urlText").textContent = httpUrl;
      document.getElementById("links").style.display = "block";
    });
  </script>
</body>
</html>`;
}

export function createApp(deps: ServerDeps): express.Express {
  const app = express();
  app.set("trust proxy", true);
  const fetchImpl = deps.fetchImpl ?? fetch;
  const checkDns = !deps.fetchImpl;
  const translateWaitMs = deps.translateWaitMs ?? 3500;

  const startOrGetTranslation = (
    sourceUrl: string,
    targetLang: string,
    resolved: ReturnType<typeof resolveConfig>
  ): Promise<string> => {
    const cacheKey = makeCacheKey(sourceUrl, targetLang);
    return deps.cache.getOrCreate(cacheKey, async () => {
      const subRes = await fetchImpl(sourceUrl, {
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      });
      if (!subRes.ok) {
        throw new Error(`Failed to fetch source SRT: ${subRes.status}`);
      }
      const contentLen = Number(subRes.headers.get("content-length") ?? "0");
      if (Number.isFinite(contentLen) && contentLen > MAX_SRT_BYTES) {
        throw new Error("Source SRT exceeds maximum allowed size");
      }
      const rawSrt = await subRes.text();
      if (Buffer.byteLength(rawSrt, "utf8") > MAX_SRT_BYTES) {
        throw new Error("Source SRT exceeds maximum allowed size");
      }
      if (parseSrt(rawSrt).length === 0) {
        throw new Error("Upstream response is not a valid SRT file");
      }
      return translateSrt({
        rawSrt,
        targetLang,
        aiProvider: resolved.aiProvider,
        geminiApiKey: resolved.geminiApiKey,
        geminiModel: resolved.geminiModel,
        deepseekApiKey: resolved.deepseekApiKey,
        fetchImpl,
      });
    });
  };

  app.use((_req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
    res.setHeader("X-Content-Type-Options", "nosniff");
    next();
  });

  app.get("/", (_req, res) => {
    res.redirect("/configure");
  });

  app.get("/configure", (_req, res) => {
    res.type("html").send(renderConfigureHtml());
  });

  app.get("/logo.png", (_req, res) => {
    res.sendFile(resolve(import.meta.dirname, "../logo.png"));
  });

  app.get("/:config/configure", (_req, res) => {
    res.type("html").send(renderConfigureHtml());
  });

  const handleManifest = (req: Request, res: Response) => {
    const configToken = typeof req.params.config === "string" ? req.params.config : undefined;
    const cfg = resolveConfig(deps.envConfig, configToken);
    const host = req.get("host");
    const origin = host ? `${req.protocol}://${host}` : `http://127.0.0.1:${deps.envConfig.port}`;
    res.json({
      ...MANIFEST_BASE,
      name: `DeepSeek AI Subtitles (${cfg.targetLang})`,
      logo: `${origin}/logo.png`,
    });
  };

  app.get("/manifest.json", handleManifest);
  app.get("/:config/manifest.json", handleManifest);

  const handleCatalog = async (req: Request, res: Response) => {
    const type = String(req.params.type ?? "");
    const id = String(req.params.id ?? "").replace(/\.json$/, "");
    const extraRaw = typeof req.params.extra === "string" ? req.params.extra.replace(/\.json$/, "") : undefined;
    const metas = await fetchTurkishCatalog(type, id, fetchImpl, extraRaw);
    res.json({ metas });
  };

  app.get("/catalog/:type/:id/:extra.json", handleCatalog);
  app.get("/catalog/:type/:id.json", handleCatalog);
  app.get("/:config/catalog/:type/:id/:extra.json", handleCatalog);
  app.get("/:config/catalog/:type/:id.json", handleCatalog);

  const handleMeta = async (req: Request, res: Response) => {
    const configToken = typeof req.params.config === "string" ? req.params.config : undefined;
    const cfg = resolveConfig(deps.envConfig, configToken);
    const type = String(req.params.type ?? "");
    const id = String(req.params.id ?? "").replace(/\.json$/, "");
    try {
      const meta = await fetchAndTranslateMeta({
        type,
        id,
        targetLang: cfg.targetLang,
        aiProvider: cfg.aiProvider,
        geminiApiKey: cfg.geminiApiKey,
        geminiModel: cfg.geminiModel,
        deepseekApiKey: cfg.deepseekApiKey,
        cache: deps.cache,
        fetchImpl,
      });
      if (!meta) {
        res.status(404).json({ meta: null });
        return;
      }
      res.json({ meta });
    } catch {
      res.status(502).json({ meta: null });
    }
  };

  app.get("/meta/:type/:id.json", handleMeta);
  app.get("/:config/meta/:type/:id.json", handleMeta);

  const handleSubtitles = async (req: Request, res: Response) => {
    const configToken = typeof req.params.config === "string" ? req.params.config : undefined;
    const type = String(req.params.type ?? "");
    const id = stripAitrPrefix(String(req.params.id ?? "").replace(/\.json$/, ""));
    const extraRaw = typeof req.params.extra === "string" ? req.params.extra.replace(/\.json$/, "") : undefined;

    const cfg = resolveConfig(deps.envConfig, configToken);
    const extra = parseExtraString(extraRaw);
    const upstream = await fetchAllUpstreamSubtitles(
      deps.envConfig.upstreamUrl,
      type,
      id,
      extraRaw,
      cfg.wyzieApiKey,
      fetchImpl
    );
    const ranked = scoreAndRankSubtitles(upstream, extra, 5);

    const host = req.get("host");
    const origin = host ? `${req.protocol}://${host}` : `http://127.0.0.1:${deps.envConfig.port}`;
    const isoLang = toIso639_2(cfg.targetLang);
    if (cfg.geminiApiKey || cfg.deepseekApiKey) {
      for (const item of ranked.slice(0, 2)) {
        validatePublicHttpUrl(item.url, checkDns)
          .then((valid) => {
            if (valid) {
              return startOrGetTranslation(valid.toString(), cfg.targetLang, cfg);
            }
          })
          .catch(() => {});
      }
    }
    const subtitles = ranked.map((item, idx) => {
      const qs = new URLSearchParams({
        url: item.url,
        lang: cfg.targetLang,
      });
      if (configToken) qs.set("cfg", configToken);
      return {
        id: `deepseek-${idx}-${item.id}`,
        lang: isoLang,
        url: `${origin}/translate?${qs.toString()}`,
        SubFileName: item.releaseName || item.label,
        ...(item.releaseName ? { movieReleaseName: item.releaseName } : {}),
      };
    });

    res.json({ subtitles });
  };

  app.get("/subtitles/:type/:id/:extra.json", handleSubtitles);
  app.get("/subtitles/:type/:id.json", handleSubtitles);
  app.get("/:config/subtitles/:type/:id/:extra.json", handleSubtitles);
  app.get("/:config/subtitles/:type/:id.json", handleSubtitles);

  app.get("/translate", async (req: Request, res: Response) => {
    const sourceUrlRaw = typeof req.query.url === "string" ? req.query.url.trim() : "";
    const validatedUrl = await validatePublicHttpUrl(sourceUrlRaw, checkDns);
    if (!validatedUrl) {
      res.status(400).json({ error: "Valid public http/https url query parameter is required" });
      return;
    }
    const sourceUrl = validatedUrl.toString();

    const cfgToken = typeof req.query.cfg === "string" ? req.query.cfg : undefined;
    const resolved = resolveConfig(deps.envConfig, cfgToken);
    const targetLang =
      typeof req.query.lang === "string" && req.query.lang.trim()
        ? req.query.lang.trim().slice(0, 40)
        : resolved.targetLang;

    if (!resolved.geminiApiKey && !resolved.deepseekApiKey) {
      res.status(500).json({ error: "No AI API key configured (GEMINI_API_KEY or DEEPSEEK_API_KEY)" });
      return;
    }

    try {
      const cacheKey = makeCacheKey(sourceUrl, targetLang);
      const cached = deps.cache.get(cacheKey);
      if (cached !== undefined) {
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.setHeader("Cache-Control", "public, max-age=86400");
        res.status(200).send(cached);
        return;
      }

      const job = startOrGetTranslation(sourceUrl, targetLang, resolved);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const outcome = await Promise.race([
        job.then((srt) => ({ kind: "ready" as const, srt })),
        new Promise<{ kind: "pending" }>((resolvePromise) => {
          timer = setTimeout(() => resolvePromise({ kind: "pending" }), translateWaitMs);
        }),
      ]);
      if (timer) clearTimeout(timer);

      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      if (outcome.kind === "ready") {
        res.setHeader("Cache-Control", "public, max-age=86400");
        res.status(200).send(outcome.srt);
      } else {
        job.catch(() => {});
        res.setHeader("Cache-Control", "no-store");
        res.status(200).send(PLACEHOLDER_SRT);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "Translation failed";
      res.status(502).json({ error: message });
    }
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof URIError) {
      res.status(400).json({ error: "Malformed URL parameter" });
      return;
    }
    res.status(500).json({ error: "Internal server error" });
  });

  return app;
}
