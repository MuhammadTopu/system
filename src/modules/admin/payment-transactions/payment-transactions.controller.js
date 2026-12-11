import * as payments from "./payment-transactions.service.js";

const send = (res, result) => res.status(result.statusCode).json(result.data);

// GET /api/admin/payment-transactions
export const listTransactions = async (req, res, next) => {
  try {
    return send(res, await payments.listTransactions(req.query));
  } catch (error) {
    next(error);
  }
};

// GET /api/admin/payment-transactions/:id
export const getTransaction = async (req, res, next) => {
  try {
    return send(res, await payments.getTransaction(req.params.id));
  } catch (error) {
    next(error);
  }
};
