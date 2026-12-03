import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { loadEnvConfig, encodeUserConfig, decodeUserConfig, resolveConfig } from "../src/config.ts";

describe("config", () => {
  it("loads defaults from env with gemini as default provider", () => {
    const cfg = loadEnvConfig({ DEEPSEEK_API_KEY: "sk-test", GEMINI_API_KEY: "gm-test" });
    assert.equal(cfg.port, 7000);
    assert.equal(cfg.targetLang, "Turkish");
    assert.equal(cfg.aiProvider, "gemini");
    assert.equal(cfg.geminiApiKey, "gm-test");
    assert.equal(cfg.deepseekApiKey, "sk-test");
  });

  it("roundtrips base64url user config and overrides env", () => {
    const envCfg = loadEnvConfig({ DEEPSEEK_API_KEY: "sk-env", GEMINI_API_KEY: "gm-env", TARGET_LANG: "Turkish" });
    const token = encodeUserConfig({ aiProvider: "deepseek", deepseekApiKey: "sk-user", targetLang: "German" });
    assert.deepEqual(decodeUserConfig(token), { aiProvider: "deepseek", deepseekApiKey: "sk-user", targetLang: "German" });
    const resolved = resolveConfig(envCfg, token);
    assert.equal(resolved.aiProvider, "deepseek");
    assert.equal(resolved.deepseekApiKey, "sk-user");
    assert.equal(resolved.targetLang, "German");
  });

  it("returns empty object on invalid base64url config", () => {
    assert.deepEqual(decodeUserConfig("not-valid-!!!"), {});
  });
});
