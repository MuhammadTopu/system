import dotenv from "dotenv";
import validator from "validator";
import { PrismaClient } from "@prisma/client";
import path from "path";
import { fileURLToPath } from "url";
import pkg from "jsonwebtoken";
import { buildTablePdf, formatDate, badge, COLORS } from "../../../common/helper/pdf.helper.js";

const prisma = new PrismaClient();
const { sign, verify } = pkg;
dotenv.config();
const { isEmail } = validator;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

import AdminRepository from "../../../common/repository/admin.repository.js";

export class UserManagementService {
  constructor(adminRepository) {
    this.adminRepository = new AdminRepository();
  }
  // get all users with pagination, sorting, and filtering
  // ?page &limit &search (name/email) &status &role (normal|premium) &deleted (true|false)
  async getAllUsers(query = {}) {
    // query strings arrive as text, so turn them into numbers first
    const toInt = (v, fallback) => {
      const n = Number.parseInt(v, 10);
      return Number.isInteger(n) && n > 0 ? n : fallback;
    };
    const page = toInt(query.page, 1);
    const limit = Math.min(toInt(query.limit, 10), 100);
    const skip = (page - 1) * limit;
    const search = String(query.search || "").trim();

    const where = {
      type: "USER",
      ...(["active", "inactive", "expired", "suspended"].includes(query.status)
        ? { status: query.status }
        : {}),
      ...(["normal", "premium"].includes(query.role) ? { role: query.role } : {}),
      ...(query.deleted === "true" ? { deleted_at: { not: null } } : {}),
      ...(query.deleted === "false" ? { deleted_at: null } : {}),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: "insensitive" } },
              { email: { contains: search, mode: "insensitive" } },
            ],
          }
        : {}),
    };

    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where,
        skip,
        take: limit,
        orderBy: { created_at: "desc" },
        // select (not include) so the password hash and 2FA secret never leave the DB
        select: {
          id: true,
          name: true,
          email: true,
          status: true,
          role: true,
          avatar: true,
          phone_number: true,
          country: true,
          city: true,
          provider: true,
          is_subscribed: true,
          subscription_status: true,
          subscribed_at: true,
          subscription_valid_until: true,
          created_at: true,
          updated_at: true,
          deleted_at: true,
          deletion_reason: true,
          _count: { select: { Item: true, Tasks: true } },
        },
      }),

      prisma.user.count({ where }),
    ]);

    const formattedUsers = users.map((user) => ({
      id: user.id,
      name: user.name,
      email: user.email,
      status: user.status,
      role: user.role,
      avatar: user.avatar,
      phone_number: user.phone_number,
      country: user.country,
      city: user.city,
      // "email" for email + password, otherwise "google.com" or "apple.com"
      login_method: user.provider || "email",
      is_subscribed: Boolean(user.is_subscribed),
      subscription_status: user.subscription_status,
      subscribed_at: user.subscribed_at,
      subscription_valid_until: user.subscription_valid_until,
      items_count: user._count.Item,
      tasks_count: user._count.Tasks,
      created_at: user.created_at,
      updated_at: user.updated_at,
      deleted_at: user.deleted_at,
      deletion_reason: user.deletion_reason,
    }));

    const totalPages = Math.ceil(total / limit);

    return {
      users: formattedUsers,
      pagination: {
        total,
        page,
        limit,
        totalPages,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1,
        nextPage: page < totalPages ? page + 1 : null,
        prevPage: page > 1 ? page - 1 : null,
      },
    };
  }
  async printListPdf() {
    const users = await this.adminRepository.getUsersForPdf();

    if (!users.length) {
      return {
        statusCode: 404,
        data: {
          message: "No users found",
        },
      };
    }

    const pdfBuffer = await buildTablePdf({
      title: "User List",
      headerColor: "#4299e1",
      subtitle: "All registered users in the system",
      columns: [
        { header: "ID", width: 150 },
        { header: "Name", width: "*" },
        { header: "Email", width: "*" },
        { header: "Status", width: 70 },
        { header: "Subscribed", width: 70 },
        { header: "Joined", width: 80 },
      ],
      rows: users.map((user) => [
        user.id,
        user.name || "N/A",
        user.email,
        badge(user.status, user.status === "active"),
        {
          text: user.is_subscribed ? "Yes" : "No",
          bold: true,
          color: user.is_subscribed ? COLORS.green : "#e53e3e",
        },
        formatDate(user.created_at),
      ]),
      footerLines: [`Total: ${users.length} users`],
    });

    return {
      statusCode: 200,
      pdfBuffer,
      fileName: "user_list.pdf",
    };
  }
  async suspendUser(userId) {
    if (!userId) {
      return {
        statusCode: 400,
        data: {
          message: "User ID is required",
        },
      };
    }

    const user = await this.adminRepository.findUserById(userId);

    if (!user) {
      return {
        statusCode: 404,
        data: {
          message: "User not found",
        },
      };
    }

    await this.adminRepository.suspendUser(userId);

    return {
      statusCode: 200,
      data: {
        success: true,
        message: "User suspended successfully",
      },
    };
  }
  async activateUser(userId) {
    if (!userId) {
      return {
        statusCode: 400,
        data: {
          message: "User ID is required",
        },
      };
    }

    const user = await this.adminRepository.findUserById(userId);

    if (!user) {
      return {
        statusCode: 404,
        data: {
          message: "User not found",
        },
      };
    }

    await this.adminRepository.updateUserStatus(userId, "active");

    return {
      statusCode: 200,
      data: {
        success: true,
        message: "User activated successfully",
      },
    };
  }
}
