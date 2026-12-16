import axios from "axios";
import { getAiConfig } from "./ai.config.js";

// Parses a JSON answer from the model, tolerating a ```json fence around it.
export const parseJsonResponse = (raw) => {
  let text = String(raw || "").trim();
  if (text.startsWith("```")) {
    text = text
      .replace(/^```(?:json)?/, "")
      .replace(/```$/, "")
      .trim();
  }
  return JSON.parse(text);
};

// Same signature as axios.post. Tries the primary OpenAI key first and, if that
// request fails, retries once with the fallback key.
//
// The keys, the model and the endpoint come from the admin dashboard settings
// when saved there, otherwise from the CHAT_GPT_* environment variables.
// Pass { keepModel: true } in the config to keep the model written in the body
// (the receipt scanner needs its vision model).
export const openAiPost = async (url, body, config = {}) => {
  const { keepModel, ...axiosConfig } = config;
  const ai = await getAiConfig();

  const keys = [...new Set([ai.apiKey, ai.fallbackApiKey].filter(Boolean))];
  if (keys.length === 0) throw new Error("No OpenAI API key configured");

  const targetUrl = ai.endpoint || url;
  const requestBody = !keepModel && ai.model && body ? { ...body, model: ai.model } : body;

  let lastError;
  for (const [i, key] of keys.entries()) {
    try {
      return await axios.post(targetUrl, requestBody, {
        ...axiosConfig,
        headers: { ...axiosConfig.headers, Authorization: `Bearer ${key}` },
      });
    } catch (err) {
      lastError = err;
      console.error(
        `OpenAI request failed with ${i === 0 ? "primary" : "fallback"} key:`,
        err.response?.data || err.message,
      );
    }
  }
  throw lastError;
};
