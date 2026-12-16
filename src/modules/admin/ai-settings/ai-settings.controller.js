import { admin_update_ai_settings } from "../../validations/joi.validations.js";
import * as aiSettings from "./ai-settings.service.js";

const send = (res, result) => res.status(result.statusCode).json(result.data);

// GET /api/admin/ai-settings
export const getSettings = async (req, res, next) => {
  try {
    return send(res, await aiSettings.getSettings());
  } catch (error) {
    next(error);
  }
};

// PUT /api/admin/ai-settings
export const updateSettings = async (req, res, next) => {
  try {
    const { value, error } = admin_update_ai_settings.validate(req.body);
    if (error) {
      // the message never contains the key that was sent
      return res.status(400).json({ success: false, message: error.details[0].message });
    }
    return send(res, await aiSettings.updateSettings(value, req.user?.userId));
  } catch (error) {
    next(error);
  }
};
