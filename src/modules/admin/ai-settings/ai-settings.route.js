import express from "express";
import { verifyUser } from "../../../common/middlewares/verifyUsers.js";
import { getSettings, updateSettings } from "./ai-settings.controller.js";

const router = express.Router();

// base: /api/admin/ai-settings (admin only)
router.get("/", verifyUser("ADMIN"), getSettings);
router.put("/", verifyUser("ADMIN"), updateSettings);

export default router;
