import { PrismaClient } from "@prisma/client";
import { generateOTP } from "../../../utils/mailService.js";

const prisma = new PrismaClient();

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const GENERATE_TRIES = 5;

const positiveInt = (value, fallback) => {
  const n = Number.parseInt(value, 10);
  return Number.isInteger(n) && n > 0 ? n : fallback;
};

// How a code is sent to the dashboard. `status` is worked out from expires_at.
const toCode = (row) => ({
  id: row.id,
  email: row.email,
  otp: row.otp,
  created_at: row.created_at,
  expires_at: row.expires_at,
  is_verified: row.is_verified === 1,
  status: new Date(row.expires_at) > new Date() ? "pending" : "expired",
});

const notFound = {
  statusCode: 404,
  data: { success: false, message: "One-time code not found" },
};

const conflict = (message) => ({
  statusCode: 409,
  data: { success: false, message },
});

const isUniqueError = (error) => error?.code === "P2002";

// GET /  ?status=pending|expired &search=email &page &limit
export const listCodes = async (query = {}) => {
  const page = positiveInt(query.page, 1);
  const limit = Math.min(positiveInt(query.limit, DEFAULT_LIMIT), MAX_LIMIT);
  const search = String(query.search || "").trim();
  const now = new Date();

  const where = {
    ...(search ? { email: { contains: search, mode: "insensitive" } } : {}),
    ...(query.status === "pending" ? { expires_at: { gt: now } } : {}),
    ...(query.status === "expired" ? { expires_at: { lte: now } } : {}),
  };

  const [rows, total, pending, expired] = await Promise.all([
    prisma.temp.findMany({
      where,
      orderBy: { created_at: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.temp.count({ where }),
    prisma.temp.count({ where: { expires_at: { gt: now } } }),
    prisma.temp.count({ where: { expires_at: { lte: now } } }),
  ]);

  return {
    statusCode: 200,
    data: {
      success: true,
      message: "One-time codes retrieved successfully",
      codes: rows.map(toCode),
      // for the tab badges: they ignore the search, status filter and page
      counts: { all: pending + expired, pending, expired },
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  };
};

// GET /:id
export const getCode = async (id) => {
  const row = await prisma.temp.findUnique({ where: { id } });
  if (!row) return notFound;

  return {
    statusCode: 200,
    data: {
      success: true,
      message: "One-time code retrieved successfully",
      code: toCode(row),
    },
  };
};

// POST /  { email, otp?, expires_in_minutes? }
// One code per email: an email that already has one gets a 409.
export const createCode = async ({ email, otp, expires_in_minutes }) => {
  const emailTaken = conflict(
    "A code already exists for this email. Update or delete it first.",
  );

  if (await prisma.temp.findUnique({ where: { email } })) return emailTaken;

  const expires_at = new Date(Date.now() + expires_in_minutes * 60 * 1000);

  for (let attempt = 0; attempt < GENERATE_TRIES; attempt++) {
    try {
      const row = await prisma.temp.create({
        data: { email, otp: otp ?? generateOTP(), expires_at },
      });
      return {
        statusCode: 201,
        data: {
          success: true,
          message: "One-time code created successfully",
          code: toCode(row),
        },
      };
    } catch (error) {
      if (!isUniqueError(error)) throw error;

      // another request took this email, or the code is used by someone else
      if (await prisma.temp.findUnique({ where: { email } })) return emailTaken;
      if (otp) {
        return conflict(
          "This code is already used by another email. Choose a different code.",
        );
      }
      // a random code collided: try another one
    }
  }

  return {
    statusCode: 500,
    data: { success: false, message: "Could not generate a unique code, try again" },
  };
};

// PATCH /:id  { otp?, expires_at?, is_verified? }
export const updateCode = async (id, { otp, expires_at, is_verified }) => {
  const existing = await prisma.temp.findUnique({ where: { id } });
  if (!existing) return notFound;

  const data = {
    ...(otp !== undefined ? { otp } : {}),
    ...(expires_at !== undefined ? { expires_at } : {}),
    ...(is_verified !== undefined ? { is_verified: is_verified ? 1 : 0 } : {}),
  };

  try {
    const row = await prisma.temp.update({ where: { id }, data });
    return {
      statusCode: 200,
      data: {
        success: true,
        message: "One-time code updated successfully",
        code: toCode(row),
      },
    };
  } catch (error) {
    if (isUniqueError(error)) {
      return conflict("This code is already used by another email. Choose a different code.");
    }
    throw error;
  }
};

// DELETE /:id
export const deleteCode = async (id) => {
  const existing = await prisma.temp.findUnique({ where: { id } });
  if (!existing) return notFound;

  await prisma.temp.delete({ where: { id } });

  return {
    statusCode: 200,
    data: { success: true, message: "One-time code deleted successfully" },
  };
};
