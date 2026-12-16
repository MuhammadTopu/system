import crypto from "crypto";
import { PrismaClient } from "@prisma/client";

// OpenAI settings: a value saved from the admin dashboard wins, otherwise the
// environment variable is used. Keys are stored AES-256-GCM encrypted.

const prisma = new PrismaClient();

const ROW_ID = "default";
const CACHE_MS = 30 * 1000;
const ENCRYPTION_PREFIX = "v1";

// ---------- encryption ----------

// AI_SETTINGS_ENCRYPTION_KEY is the proper master key. Until it is set we derive
// one from JWT_SECRET so the feature works out of the box. If that secret ever
// changes, saved keys can no longer be read and the env keys are used again.
export const encryptionKeySource = () =>
  process.env.AI_SETTINGS_ENCRYPTION_KEY ? "AI_SETTINGS_ENCRYPTION_KEY" : "JWT_SECRET";

const masterKey = () => {
  const secret = process.env.AI_SETTINGS_ENCRYPTION_KEY || process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("Set AI_SETTINGS_ENCRYPTION_KEY (or JWT_SECRET) to store API keys");
  }
  return crypto.createHash("sha256").update(`ai-settings:${secret}`).digest();
};

export const encryptSecret = (plain) => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", masterKey(), iv);
  const data = Buffer.concat([cipher.update(String(plain), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [ENCRYPTION_PREFIX, iv, tag, data].map((p) => (Buffer.isBuffer(p) ? p.toString("base64url") : p)).join(".");
};

// Returns null when the value is missing or cannot be decrypted.
export const decryptSecret = (stored) => {
  if (!stored) return null;
  try {
    const [version, iv, tag, data] = String(stored).split(".");
    if (version !== ENCRYPTION_PREFIX) return null;
    const decipher = crypto.createDecipheriv("aes-256-gcm", masterKey(), Buffer.from(iv, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
};

// Last 4 characters only, for the dashboard.
export const maskSecret = (plain) => (plain ? `••••${String(plain).slice(-4)}` : null);

// ---------- resolved config ----------

let cache = null;

export const clearAiConfigCache = () => {
  cache = null;
};

const readRow = async () => {
  try {
    return await prisma.aiSettings.findUnique({ where: { id: ROW_ID } });
  } catch (error) {
    // table missing (migration not run yet) or DB hiccup: fall back to env
    console.error("AI settings could not be read, using environment values:", error.message);
    return null;
  }
};

/**
 * The values the AI calls should use right now.
 * Each field is the saved (dashboard) value if there is one, else the env value.
 * `sources` says which one won: "database" | "env" | "none".
 */
export const getAiConfig = async () => {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.value;

  const row = await readRow();
  const dbApiKey = decryptSecret(row?.api_key_encrypted);
  const dbFallbackKey = decryptSecret(row?.fallback_api_key_encrypted);

  const pick = (dbValue, envValue) =>
    dbValue ? [dbValue, "database"] : envValue ? [envValue, "env"] : [null, "none"];

  const [apiKey, apiKeySource] = pick(dbApiKey, process.env.CHAT_GPT_API_KEY);
  const [fallbackApiKey, fallbackApiKeySource] = pick(dbFallbackKey, process.env.CHAT_GPT_FALL_BACK_API_KEY);
  const [model, modelSource] = pick(row?.model_name, process.env.CHAT_GPT_MODEL_NAME);
  const [endpoint, endpointSource] = pick(row?.endpoint, process.env.CHAT_GPT_ENDPOINT);

  const value = {
    apiKey,
    fallbackApiKey,
    model,
    endpoint,
    sources: {
      api_key: apiKeySource,
      fallback_api_key: fallbackApiKeySource,
      model_name: modelSource,
      endpoint: endpointSource,
    },
    // a saved key that exists but cannot be decrypted (the secret changed)
    unreadable: {
      api_key: Boolean(row?.api_key_encrypted) && !dbApiKey,
      fallback_api_key: Boolean(row?.fallback_api_key_encrypted) && !dbFallbackKey,
    },
    row,
  };

  cache = { at: Date.now(), value };
  return value;
};
