import {
  admin_create_otp,
  admin_update_otp,
} from "../../validations/joi.validations.js";
import * as codes from "./one-time-codes.service.js";

const send = (res, result) => res.status(result.statusCode).json(result.data);

// GET /api/admin/one-time-codes
export const listCodes = async (req, res, next) => {
  try {
    return send(res, await codes.listCodes(req.query));
  } catch (error) {
    next(error);
  }
};

// GET /api/admin/one-time-codes/:id
export const getCode = async (req, res, next) => {
  try {
    return send(res, await codes.getCode(req.params.id));
  } catch (error) {
    next(error);
  }
};

// POST /api/admin/one-time-codes
export const createCode = async (req, res, next) => {
  try {
    const { value, error } = admin_create_otp.validate(req.body);
    if (error) {
      return res.status(400).json({ success: false, message: error.details[0].message });
    }
    return send(res, await codes.createCode(value));
  } catch (error) {
    next(error);
  }
};

// PATCH /api/admin/one-time-codes/:id
export const updateCode = async (req, res, next) => {
  try {
    const { value, error } = admin_update_otp.validate(req.body);
    if (error) {
      return res.status(400).json({ success: false, message: error.details[0].message });
    }
    return send(res, await codes.updateCode(req.params.id, value));
  } catch (error) {
    next(error);
  }
};

// DELETE /api/admin/one-time-codes/:id
export const deleteCode = async (req, res, next) => {
  try {
    return send(res, await codes.deleteCode(req.params.id));
  } catch (error) {
    next(error);
  }
};
