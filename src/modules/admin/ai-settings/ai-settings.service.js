import { PrismaClient } from "@prisma/client";
import {
  encryptSecret,
  encryptionKeySource,
  maskSecret,
  clearAiConfigCache,
  getAiConfig,
} from "../../../common/helper/ai.config.js";

const prisma = new PrismaClient();
const ROW_ID = "default";

// What the dashboard sees. A full key is never returned, only the last 4 characters.
const buildView = async () => {
  const ai = await getAiConfig();
  const row = ai.row;

  const keyView = (field, value) => ({
    configured: Boolean(value),
    source: ai.sources[field], // "database" | "env" | "none"
    preview: maskSecret(value),
    // a key was saved but cannot be decrypted any more, so the env key is used
    database_value_unreadable: ai.unreadable[field],
  });

  return {
    api_key: keyView("api_key", ai.apiKey),
    fallback_api_key: keyView("fallback_api_key", ai.fallbackApiKey),
    model_name: { value: ai.model, source: ai.sources.model_name },
    endpoint: { value: ai.endpoint, source: ai.sources.endpoint },
    encryption_key_source: encryptionKeySource(),
    updated_at: row?.updated_at ?? null,
    updated_by: row?.updated_by ?? null,
  };
};

// GET /
export const getSettings = async () => {
  clearAiConfigCache(); // always show the latest saved state
  return {
    statusCode: 200,
    data: {
      success: true,
      message: "AI settings retrieved successfully",
      settings: await buildView(),
    },
  };
};

// PUT /  { api_key?, fallback_api_key?, model_name?, endpoint? }
// A field that is left out stays as it is. "" or null clears the saved value,
// so that field goes back to the environment variable.
export const updateSettings = async (body, adminId) => {
  const data = { updated_by: adminId ?? null };

  const clearOrValue = (value, transform = (v) => v) =>
    value === null || value === "" ? null : transform(value);

  if (body.api_key !== undefined) data.api_key_encrypted = clearOrValue(body.api_key, encryptSecret);
  if (body.fallback_api_key !== undefined) {
    data.fallback_api_key_encrypted = clearOrValue(body.fallback_api_key, encryptSecret);
  }
  if (body.model_name !== undefined) data.model_name = clearOrValue(body.model_name);
  if (body.endpoint !== undefined) data.endpoint = clearOrValue(body.endpoint);

  await prisma.aiSettings.upsert({
    where: { id: ROW_ID },
    create: { id: ROW_ID, ...data },
    update: data,
  });

  clearAiConfigCache();

  return {
    statusCode: 200,
    data: {
      success: true,
      message: "AI settings updated successfully",
      settings: await buildView(),
    },
  };
};
