import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const envFile = join(ROOT, ".env");
if (existsSync(envFile) && !process.env.BONSAI_SKIP_ENV) process.loadEnvFile(envFile);

const env = (k: string, d = "") => (process.env[k] ?? "").trim() || d;
const list = (v: string) => v.split(",").map((s) => s.trim()).filter(Boolean);

// Vercel keeps nothing on disk between requests, and tells the app its own addresses.
const vercel = [env("VERCEL_PROJECT_PRODUCTION_URL"), env("VERCEL_BRANCH_URL"), env("VERCEL_URL")].filter(Boolean).map((h) => `https://${h}`);
const here = "http://localhost:5173,http://127.0.0.1:5173,http://localhost:4870,http://127.0.0.1:4870";

export const config = {
  onVercel: !!process.env.VERCEL,
  database: { url: env("TURSO_DATABASE_URL"), token: env("TURSO_AUTH_TOKEN") },
  port: Number(env("PORT", "4870")),
  // Only this computer can connect unless you change it.
  host: env("HOST", "127.0.0.1"),
  origins: [...new Set([...list(env("APP_ORIGINS", process.env.VERCEL ? "" : here)), ...vercel])],
  // Outside the project folder on purpose: a live database inside a synced
  // folder such as OneDrive can get corrupted.
  dataDir: env("BONSAI_DATA_DIR", join(homedir(), ".bonsai")),
  allowSignups: env("ALLOW_SIGNUPS", "true") !== "false",
  gemini: {
    key: env("GEMINI_API_KEY"),
    // Tried in order. When one hits its free limit, the next takes over.
    models: list(env("GEMINI_MODELS", "gemini-3.8-flash,gemini-3.6-flash,gemini-3.5-flash-lite,gemini-3.1-flash-lite")),
    lightModels: list(env("GEMINI_LIGHT_MODELS", "gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.6-flash,gemini-3.8-flash")),
    voiceModels: list(env("GEMINI_VOICE_MODELS", "gemini-3.8-flash-tts,gemini-3.8-flash-lite-tts,gemini-3.1-flash-tts-preview,gemini-2.5-flash-preview-tts")),
    base: "https://generativelanguage.googleapis.com/v1beta",
  },
  groq: { key: env("GROQ_API_KEY"), models: list(env("GROQ_MODELS", "openai/gpt-oss-120b,openai/gpt-oss-20b")) },
  ollama: { url: env("OLLAMA_URL"), model: env("OLLAMA_MODEL", "qwen3:8b") },
};

export const secureCookies = config.origins.some((o) => o.startsWith("https://"));
if (config.onVercel && !config.database.url) throw new Error("Connect a Turso database to this Vercel project first.");
if (!config.database.url) mkdirSync(config.dataDir, { recursive: true });
