import express from "express";
import adminRoutes from "../admin-home-auth/admin.route.js";
import userManagementRoutes from "../user-management/user-management.route.js";
import settingsRoutes from "../settings/settings.route.js";
import subscriptionsRoutes from "../subsciption/subcription.route.js";
import feedbackRoutes from "../feedback-support/feedback.route.js";
import plansRoutes from "../plans/plans.route.js";
import notificationRoutes from "../notifications/notification.route.js";
import reportRoutes from "../reports/report.route.js";
import oneTimeCodeRoutes from "../one-time-codes/one-time-codes.route.js";
import paymentTransactionRoutes from "../payment-transactions/payment-transactions.route.js";
import aiSettingsRoutes from "../ai-settings/ai-settings.route.js";

const router = express.Router();

// base: /api/admin
router.use("/", adminRoutes);
router.use("/user-management", userManagementRoutes);
router.use("/settings", settingsRoutes);
router.use("/subscriptions", subscriptionsRoutes);
router.use("/feedback", feedbackRoutes);
router.use("/plans", plansRoutes);
router.use("/notifications", notificationRoutes);
router.use("/reports", reportRoutes);
router.use("/one-time-codes", oneTimeCodeRoutes);
router.use("/payment-transactions", paymentTransactionRoutes);
router.use("/ai-settings", aiSettingsRoutes);

export default router;