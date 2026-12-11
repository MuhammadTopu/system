import express from "express";
import { verifyUser } from "../../../common/middlewares/verifyUsers.js";
import { listTransactions, getTransaction } from "./payment-transactions.controller.js";

const router = express.Router();

// base: /api/admin/payment-transactions (admin only, read-only:
// these rows are written by the RevenueCat webhook)
router.get("/", verifyUser("ADMIN"), listTransactions);
router.get("/:id", verifyUser("ADMIN"), getTransaction);

export default router;
