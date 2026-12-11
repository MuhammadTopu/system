import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

const STATUSES = ["completed", "failed", "refunded"];
const TYPES = ["order", "renewal", "refund"];

const positiveInt = (value, fallback) => {
  const n = Number.parseInt(value, 10);
  return Number.isInteger(n) && n > 0 ? n : fallback;
};

// Prisma returns Decimal objects; the dashboard wants plain numbers.
const num = (value) => (value === null || value === undefined ? null : Number(value));

const parseDate = (value) => {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
};

const INCLUDE = {
  user: { select: { id: true, name: true, email: true } },
  subscription: { select: { id: true, plan: true, status: true, end_date: true } },
};

const toTransaction = (row) => ({
  id: row.id,
  created_at: row.created_at,
  purchased_at: row.purchased_at,
  type: row.type,
  status: row.status,
  raw_status: row.raw_status,
  amount: num(row.amount),
  currency: row.currency,
  paid_amount: num(row.paid_amount),
  paid_currency: row.paid_currency,
  provider: row.provider,
  store: row.store,
  environment: row.environment,
  product_id: row.product_id,
  order_id: row.order_id,
  reference_number: row.reference_number,
  transaction_id: row.transaction_id,
  user: row.user
    ? { id: row.user.id, name: row.user.name, email: row.user.email }
    : null,
  subscription: row.subscription
    ? {
        id: row.subscription.id,
        plan: row.subscription.plan,
        status: row.subscription.status,
        end_date: row.subscription.end_date,
      }
    : null,
});

// GET /  ?status &type &store &user_id &search &from &to &page &limit
export const listTransactions = async (query = {}) => {
  const page = positiveInt(query.page, 1);
  const limit = Math.min(positiveInt(query.limit, DEFAULT_LIMIT), MAX_LIMIT);
  const search = String(query.search || "").trim();
  const from = parseDate(query.from);
  const to = parseDate(query.to);

  const where = {
    ...(STATUSES.includes(query.status) ? { status: query.status } : {}),
    ...(TYPES.includes(query.type) ? { type: query.type } : {}),
    ...(query.store ? { store: String(query.store) } : {}),
    ...(query.user_id ? { user_id: String(query.user_id) } : {}),
    ...(from || to
      ? { created_at: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
      : {}),
    ...(search
      ? {
          OR: [
            { user: { email: { contains: search, mode: "insensitive" } } },
            { user: { name: { contains: search, mode: "insensitive" } } },
            { order_id: { contains: search, mode: "insensitive" } },
            { transaction_id: { contains: search, mode: "insensitive" } },
            { reference_number: { contains: search, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const [rows, total, byStatus] = await Promise.all([
    prisma.paymentTransaction.findMany({
      where,
      include: INCLUDE,
      orderBy: { created_at: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.paymentTransaction.count({ where }),
    prisma.paymentTransaction.groupBy({
      by: ["status"],
      where,
      _count: { _all: true },
      _sum: { amount: true },
    }),
  ]);

  const summary = { completed: 0, failed: 0, refunded: 0, revenue: 0, refunded_amount: 0 };
  for (const g of byStatus) {
    if (g.status in summary) summary[g.status] = g._count._all;
    if (g.status === "completed") summary.revenue = num(g._sum.amount) ?? 0;
    if (g.status === "refunded") summary.refunded_amount = num(g._sum.amount) ?? 0;
  }

  return {
    statusCode: 200,
    data: {
      success: true,
      message: "Payment transactions retrieved successfully",
      transactions: rows.map(toTransaction),
      // follows the filters (not the page): totals in USD
      summary,
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  };
};

// GET /:id
export const getTransaction = async (id) => {
  const row = await prisma.paymentTransaction.findUnique({ where: { id }, include: INCLUDE });
  if (!row) {
    return {
      statusCode: 404,
      data: { success: false, message: "Payment transaction not found" },
    };
  }

  return {
    statusCode: 200,
    data: {
      success: true,
      message: "Payment transaction retrieved successfully",
      transaction: toTransaction(row),
    },
  };
};
