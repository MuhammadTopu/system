import express from "express";
import { verifyUser } from "../../../common/middlewares/verifyUsers.js";
import {
  listCodes,
  getCode,
  createCode,
  updateCode,
  deleteCode,
} from "./one-time-codes.controller.js";

const router = express.Router();

// base: /api/admin/one-time-codes (admin only)
router.get("/", verifyUser("ADMIN"), listCodes);
router.post("/", verifyUser("ADMIN"), createCode);
router.get("/:id", verifyUser("ADMIN"), getCode);
router.patch("/:id", verifyUser("ADMIN"), updateCode);
router.delete("/:id", verifyUser("ADMIN"), deleteCode);

export default router;
