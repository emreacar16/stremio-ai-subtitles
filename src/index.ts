import "dotenv/config";
import { loadEnvConfig } from "./config.ts";
import { TranslationCache } from "./cache.ts";
import { createApp } from "./server.ts";

const envConfig = loadEnvConfig();
const cache = new TranslationCache(envConfig.dbPath);
const app = createApp({ envConfig, cache });

app.listen(envConfig.port, () => {
  console.log(`DeepSeek Stremio AI Subtitles listening on http://127.0.0.1:${envConfig.port}`);
  console.log(`Manifest:  http://127.0.0.1:${envConfig.port}/manifest.json`);
  console.log(`Configure: http://127.0.0.1:${envConfig.port}/configure`);
});
