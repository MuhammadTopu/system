import Joi from "joi";
import { HOME_SYSTEM_SLUGS } from "../add_items/helpers/home.systems.js";

// Optional text fields: forms often send "" for an untouched input.
const optionalText = () => Joi.string().allow("").optional();

export const vehicleItemSchema = Joi.object({
    name: Joi.string().optional(),
    brand: Joi.string().min(3).required(),
    model: Joi.string().min(1).required(),
    purchase_date: Joi.date().required(),
    total_mileage: Joi.number().optional(),
    year_of_the_model: Joi.string().min(1).required(),
    category: Joi.string().valid("Vehicle").required(),
    engine: Joi.string().optional(),
    transmission: Joi.string().optional(),
    drivetrain: Joi.string().optional(),
    current_mileage: Joi.number().optional(),
    average_mileage_per_year: Joi.number().optional(),
    user_notes: Joi.string().optional(),
});

export const homeItemSchema = Joi.object({
    category: Joi.string().valid("Home").required(),
    name: Joi.string().trim().min(1).required(), // property name
    property_type: Joi.string().trim().min(1).required(),
    year_of_the_model: optionalText(), // year built
    zip_code: Joi.string().allow("").max(10).optional(),
    own_or_rent: Joi.string().valid("Own", "Rent", "").optional(),
    systems: Joi.array()
        .items(
            Joi.string()
                .trim()
                .lowercase()
                .valid(...HOME_SYSTEM_SLUGS)
                .messages({ "any.only": 'Invalid system "{#value}"' }),
        )
        .single()
        .default([]),
    user_notes: optionalText(),
});

export const otherItemSchema = Joi.object({
    category: Joi.string().valid("Custom").required(), // "Other" is mapped to Custom
    name: Joi.string().trim().min(1).required(),
    group: optionalText(),
    sub_category: optionalText(),
    description: optionalText(),
    due_date: Joi.date().allow("").optional(),
    repeat: optionalText(),
    reminder: optionalText(),
    user_notes: optionalText(),
});

const itemSchemas = {
    Vehicle: vehicleItemSchema,
    Home: homeItemSchema,
    Custom: otherItemSchema,
};

// Multipart forms send list fields as a JSON string or a comma separated string.
const parseList = (v) => {
    if (typeof v !== "string") return v;
    const t = v.trim();
    if (t.startsWith("[")) {
        try {
            return JSON.parse(t);
        } catch {
            /* fall through to comma split */
        }
    }
    return t === "" ? [] : t.split(",").map((s) => s.trim()).filter(Boolean);
};

// Picks the schema for the item's category and validates against it.
// Returns { error: string | null, value }. "Other" is accepted and stored as "Custom".
export const validateItemBody = (body = {}) => {
    const category = body.category === "Other" ? "Custom" : body.category;
    const schema = itemSchemas[category];
    if (!schema) {
        const message = "Invalid category. Must be one of: Home, Vehicle, Other";
        return { error: message, errors: [message], value: null };
    }

    const input = { ...body, category };
    if (category === "Home" && input.systems !== undefined) {
        input.systems = parseList(input.systems);
    }

    // Report every problem at once, not just the first one.
    const { error, value } = schema.validate(input, { abortEarly: false });
    if (!error) {
        // the same system ticked twice is stored once
        if (Array.isArray(value.systems)) value.systems = [...new Set(value.systems)];
        return { error: null, errors: [], value };
    }

    // Fields of another category are not listed back to the client: one sentence
    // says it, and the details stay in the server log.
    const label = category === "Custom" ? "Other" : category;
    const unknown = error.details.filter((d) => d.type === "object.unknown");
    let errors;
    if (unknown.length) {
        // wrong-category fields are the real mistake: report only that
        console.warn(
            `Rejected ${label} item, fields not allowed: ${unknown.map((d) => d.context.key).join(", ")}`,
        );
        errors = [`${label} category cannot have these fields`];
    } else {
        errors = error.details.map((d) => d.message);
    }

    return { error: errors.join(". "), errors, value };
};

export const register_step_1_email = Joi.object({
    email: Joi.string().email().required(),
});

export const verify_otp = Joi.object({
    email: Joi.string().email().required(),
    // 6 digits; 4 is still accepted so a code sent just before this change keeps working
    otp: Joi.string().pattern(/^([0-9]{4}|[0-9]{6})$/).required().messages({
        "string.pattern.base": "OTP must be 6 digits",
    }),
});

export const register_step_3 = Joi.object({
    name: Joi.string().min(4).required(),
    password: Joi.string().min(8).required(),
});

export const login = Joi.object({
    email: Joi.string().email().required(),
    password: Joi.string().min(8).required(),
    fcm_token: Joi.string().optional(),
});

export const social_login = Joi.object({
    token: Joi.string().required(),
    fcm_token: Joi.string().optional(),
    name: Joi.string().allow("").optional(),
});

export const admin_send_notification = Joi.object({
    title: Joi.string().trim().min(1).max(100).required(),
    body: Joi.string().trim().min(1).max(500).required(),
    audience: Joi.string().valid("all", "premium", "free", "user").default("all"),
    user_id: Joi.string().trim().when("audience", {
        is: "user",
        then: Joi.required(),
        otherwise: Joi.forbidden(),
    }),
});

// Admin CRUD on the one-time codes (the "temp" table).
const otpCode = () =>
    Joi.string().pattern(/^([0-9]{4}|[0-9]{6})$/).messages({
        "string.pattern.base": "OTP must be 6 digits",
    });

// Admin: OpenAI settings. "" or null clears a saved value (the env value is used again).
const aiKey = () =>
  Joi.string().trim().pattern(/^\S+$/).min(20).max(300).allow("", null).messages({
    "string.pattern.base": "API key must not contain spaces",
    "string.min": "API key looks too short",
  });
export const admin_update_ai_settings = Joi.object({
  api_key: aiKey(),
  fallback_api_key: aiKey(),
  model_name: Joi.string().trim().max(100).pattern(/^[A-Za-z0-9._:\/-]+$/).allow("", null).messages({
    "string.pattern.base": "Model name can only use letters, numbers and . _ : / -",
  }),
  endpoint: Joi.string().trim().max(500).uri({ scheme: ["https"] }).allow("", null).messages({
    "string.uriCustomScheme": "Endpoint must be an https:// URL",
    "string.uri": "Endpoint must be an https:// URL",
  }),
})
  .min(1)
  .messages({ "object.min": "Send at least one of: api_key, fallback_api_key, model_name, endpoint" });

export const admin_create_otp = Joi.object({
    email: Joi.string().trim().email().required(),
    otp: otpCode().optional(), // left out: the server makes a random 6-digit code
    expires_in_minutes: Joi.number().integer().min(1).max(1440).default(15),
});

export const admin_update_otp = Joi.object({
    otp: otpCode().optional(),
    expires_at: Joi.date().iso().optional(),
    is_verified: Joi.boolean().optional(),
}).min(1).messages({ "object.min": "Send at least one of: otp, expires_at, is_verified" });

export const delete_account = Joi.object({
    password: Joi.string().allow("", null).optional(),
    reason: Joi.string().trim().max(500).allow("", null).optional(),
});

export const REPORT_CATEGORIES = [
    "bug",
    "crash",
    "performance",
    "ui_issue",
    "ai_suggestions",
    "notifications",
    "payment",
    "account",
    "feature_request",
    "other",
];
export const REPORT_STATUSES = ["open", "in_review", "resolved", "rejected"];

export const create_app_report = Joi.object({
    type: Joi.string().valid(...REPORT_CATEGORIES).required(),
    subject: Joi.string().trim().min(3).max(120).required(),
    description: Joi.string().trim().min(5).max(2000).required(),
    platform: Joi.string().trim().lowercase().valid("android", "ios").optional(),
    app_version: Joi.string().trim().max(30).optional(),
    device_model: Joi.string().trim().max(80).optional(),
    os_version: Joi.string().trim().max(30).optional(),
});

export const admin_update_report = Joi.object({
    status: Joi.string().valid(...REPORT_STATUSES).optional(),
    admin_response: Joi.string().trim().min(1).max(2000).optional(),
}).or("status", "admin_response");

export const refresh_token = Joi.object({
    refreshToken: Joi.string().required(),
});

export const forgot_password_otp_send = Joi.object({
    email: Joi.string().email().required(),
});
export const reset_password = Joi.object({
    new_password: Joi.string().min(8).required(),
});
export const update_user_details = Joi.object({
    name: Joi.string().min(4).optional(),
    email: Joi.string().email().optional(),
    contact_number: Joi.string().min(10).max(15).optional(),
    address: Joi.string().min(10).optional(),
    city: Joi.string().min(2).optional(),
    state: Joi.string().min(2).optional(),
    zip_code: Joi.string().min(4).max(10).optional(),
    country: Joi.string().min(2).optional(),
});

export const change_password = Joi.object({
    currentPassword: Joi.string().min(8).required(),
    newPassword: Joi.string().min(8).required(),
});

export const verify_forgot_password_otp = Joi.object({
    email: Joi.string().email().required(),
    otp: Joi.string().pattern(/^([0-9]{4}|[0-9]{6})$/).required().messages({
        "string.pattern.base": "OTP must be 6 digits",
    }),
});