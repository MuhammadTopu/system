import dotenv from "dotenv";
import validator from "validator";
import { PrismaClient } from "@prisma/client";
import path from "path";
import { fileURLToPath } from "url";
import pkg from "jsonwebtoken";
import { buildTablePdf, formatDate, COLORS } from "../../../common/helper/pdf.helper.js";

const prisma = new PrismaClient();
const { sign, verify } = pkg;
dotenv.config();
const { isEmail } = validator;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

import AdminRepository from "../../../common/repository/admin.repository.js";

export class SubscriptionService {
  constructor(adminRepository) {
    this.adminRepository = new AdminRepository();
  }

  async getAllSubscriptions(query) {
    const {
      sortBy = "created_at",
      order = "desc",
      statusFilter,
      planFilter,
    } = query;

    const validSortByFields = ["created_at", "status", "plan"];

    const validOrder = ["asc", "desc"];

    const validStatusFilters = [
      "Active",
      "Cancelled",
      "BillingIssue",
      "Paused",
      "Ended",
    ];

    const validPlanFilters = ["Monthly", "Yearly", "Lifetime"];

    const sortByField = validSortByFields.includes(sortBy)
      ? sortBy
      : "created_at";

    const orderBy = validOrder.includes(order) ? order : "desc";

    const status = validStatusFilters.includes(statusFilter)
      ? statusFilter
      : undefined;

    const plan = validPlanFilters.includes(planFilter) ? planFilter : undefined;

    const whereClause = {
      ...(status && { status }),
      ...(plan && { plan }),
    };

    const subscriptions = await this.adminRepository.getAllSubscriptions({
      whereClause,
      sortByField,
      orderBy,
    });

    if (!subscriptions.length) {
      return {
        statusCode: 404,
        data: {
          message: "No subscriptions found",
        },
      };
    }

    const formattedSubscriptions = subscriptions.map((sub) => ({
      username: sub.user.name || "N/A",
      user_id: sub.user.id,
      user_email: sub.user.email,
      plan: sub.plan,
      payment_method: sub.store || null,
      payment_transaction_id: sub.rc_original_transaction_id || null,
      status: sub.status,
      expires_at: sub.end_date,
      will_renew: sub.will_renew,
      created_at: sub.created_at,
    }));

    return {
      statusCode: 200,
      data: {
        success: true,
        message: "Subscriptions retrieved successfully",
        subscriptions: formattedSubscriptions,
        filters: {
          status,
          plan,
        },
        sort: {
          by: sortByField,
          order: orderBy,
        },
      },
    };
  }
  async getSubscriptionPdf() {
    const subscriptions = await this.adminRepository.getSubscriptionsForPdf();

    if (!subscriptions.length) {
      return {
        statusCode: 404,
        data: {
          message: "No subscriptions found",
        },
      };
    }

    const count = (status) => subscriptions.filter((s) => s.status === status).length;

    const pdfBuffer = await buildTablePdf({
      title: "Subscription Report",
      headerColor: "#3498db",
      centerTitle: true,
      columns: [
        { header: "User", width: "*" },
        { header: "Plan", width: 90 },
        { header: "Amount", width: 70 },
        { header: "Start Date", width: 80 },
        { header: "End Date", width: 80 },
        { header: "Status", width: 70 },
        { header: "Last Payment", width: 85 },
      ],
      rows: subscriptions.map((sub) => {
        const price = sub.price ?? sub.service?.price ?? 0;
        return [
          {
            text: [
              { text: `${sub.user?.name || "N/A"}\n` },
              { text: sub.user?.email || "N/A", color: COLORS.link },
            ],
          },
          sub.service?.name || sub.plan || "N/A",
          { text: "$" + Number(price).toFixed(2), color: COLORS.amount, bold: true },
          formatDate(sub.start_date),
          formatDate(sub.end_date),
          { text: sub.status, bold: true, color: sub.status === "Active" ? "#27ae60" : sub.status === "Ended" ? "#e74c3c" : "#2d3748" },
          formatDate(sub.SubscriptionEvent?.[0]?.event_timestamp || sub.created_at),
        ];
      }),
      footerLines: [
        `Total Subscriptions: ${subscriptions.length}`,
        `Active Subscriptions: ${count("Active")}`,
        `Ended Subscriptions: ${count("Ended")}`,
      ],
    });

    return {
      statusCode: 200,
      pdfBuffer,
      fileName: "subscriptions_report.pdf",
    };
  }
}
