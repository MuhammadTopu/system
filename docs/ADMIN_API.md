# Maintenance Genie: Admin Dashboard API (41 admin endpoints + 3 forgot-password endpoints)

Base URL: `{BACKEND_URL}/api/admin` (the backend runs on port 8787).
Every endpoint needs `Authorization: Bearer <admin access token>` unless it says **public**.
Bodies and responses are JSON, except the two PDF downloads and the image upload.

| Section | Endpoints |
|---|---|
| [1. Auth](#1-auth) | `POST /login`, `POST /refresh-token` |
| [2. Home stats](#2-home-stats) | `GET /get-total-users`, `GET /get-active-subscriptions-last-month`, `GET /get-monthly-revenue`, `GET /thismonths`, `GET /get-chart-data` |
| [3. Admin profile](#3-admin-profile) | `GET /get-me`, `POST /change-password`, `PUT /update-image`, `PUT /update-admin-details` |
| [4. Users](#4-users) | `GET /user-management/get-all-users`, `GET /user-management/get-pdf`, `PUT /user-management/suspend-user/:id`, `PUT /user-management/active-user/:id` |
| [5. Settings and admins](#5-settings-and-admins) | `PUT /settings/update-general-settings`, `GET /settings/get-general-settings`, `GET /settings/get-all-admins`, `DELETE /settings/delete-admin/:id`, `POST /settings/invite-admin` |
| [6. Subscriptions](#6-subscriptions) | `GET /subscriptions/get-all-subscriptions`, `GET /subscriptions/get-subscription-pdf` |
| [7. Feedback mails](#7-feedback-mails) | `GET /feedback/get-all-mails`, `POST /feedback/change-mail-status/:id` |
| [8. Plans](#8-plans) | `POST /plans/create-service`, `GET /plans/get-all-services` (public), `PATCH /plans/google-play-price` |
| [9. Notifications](#9-notifications) | `POST /notifications/send`, `POST /notifications/run-task-reminders` |
| [10. App reports](#10-app-reports) | `GET /reports`, `GET /reports/:id`, `PATCH /reports/:id` |
| [11. One-time codes](#11-one-time-codes-admin-crud) | `GET /one-time-codes`, `POST /one-time-codes`, `GET /one-time-codes/:id`, `PATCH /one-time-codes/:id`, `DELETE /one-time-codes/:id` |
| [12. Payment transactions](#12-payment-transactions-read-only) | `GET /payment-transactions`, `GET /payment-transactions/:id` |
| [13. AI settings](#13-ai-settings-openai-keys-and-model) | `GET /ai-settings`, `PUT /ai-settings` |
| [14. Forgot password](#14-forgot-password-one-time-code) | `POST /api/users/forget_pass`, `POST /api/users/checkForgetPassOtp`, `POST /api/users/resetPass` (these are under `/api/users`) |
| [15. Known problems](#15-things-to-check-before-you-rely-on-them) | read before you build |

---

## 0. Auth rules and errors

**Tokens.** `POST /login` returns an access `token` and a `refreshToken`. Send the access token on every call:

```
Authorization: Bearer <token>
```

The access token lasts 100 days and the refresh token 180 days (both set by environment variables, so they can change). When any call returns `401`, call `POST /refresh-token`, store the new pair, and retry once. If the refresh also fails, send the admin to the login page.

**Error format.** Every error is JSON with a `message` field. Most also carry `success: false`.

| Status | When | Example `message` |
|---|---|---|
| 400 | missing or invalid input | `"email is required!"` |
| 401 | no, bad or expired token | `"No token provided"`, `"Token format is invalid"`, `"Invalid or expired token"` |
| 403 | the token belongs to a normal user, not an admin | `"Access denied. Insufficient permission."` |
| 404 | not found, **or an empty list** (see below) | `"No subscriptions found"` |
| 500 | server error | `"500 Something broken!"` (with an `error` field) |

> **Empty lists return 404.** These endpoints answer `404` instead of `200` with an empty array when there is nothing to show: `get-all-subscriptions`, `get-all-mails`, `get-all-admins`, `get-all-services`, and both PDF downloads. Treat a 404 on these as "empty", not as a failure. `get-all-users` and `GET /reports` return an empty array with 200.

---

## 1. Auth

### `POST /login`  (no token)

Body:

```json
{ "email": "admin@example.com", "password": "secret123" }
```

200:

```json
{
  "success": true,
  "message": "Login successful",
  "user": { "id": "...", "name": "...", "email": "...", "type": "ADMIN", "role": "...", "createdAt": "...", "updatedAt": "..." },
  "token": "<access token>",
  "refreshToken": "<refresh token>"
}
```

Errors: `400` `"<field> is required!"`, `404` `"SORRY YOU ARE NOT REGISTERED AS ADMIN"`, `401` `"Invalid password"`.

### `POST /refresh-token`  (no token)

Body: `{ "refreshToken": "<refresh token>" }`

200:

```json
{
  "success": true,
  "message": "Token refreshed",
  "token": "<new access token>",
  "refreshToken": "<new refresh token>",
  "user": { "id": "...", "name": "...", "email": "...", "type": "ADMIN", "role": "..." }
}
```

Errors: `400` `"refreshToken is required!"`, `401` `"Invalid or expired refresh token"`. Save **both** new tokens, the old refresh token is replaced.

---

## 2. Home stats

All five are `GET`, no params. All wrap the numbers in `data`.

| Endpoint | Response | Meaning |
|---|---|---|
| `/get-total-users` | `{ success, message, data: { totalUsers } }` | number of normal (non-admin) users |
| `/get-active-subscriptions-last-month` | `{ success, message, data: { activeSubscriptionsCount } }` | see the warning in section 15 |
| `/get-monthly-revenue` | `{ success, message, data: { _sum: { price } } }` | revenue of the **previous** calendar month |
| `/thismonths` | `{ success, message, data: { _sum: { price } } }` | revenue of the **current** calendar month |
| `/get-chart-data` | `{ success, message, data: { series } }` | chart data, below |

Revenue is the sum of purchase and renewal events from RevenueCat. If there is none, `_sum.price` is `0`.

**`/get-chart-data`** returns one value per month from January up to the current month of this year:

```json
{
  "success": true,
  "message": "Subscription statistics retrieved successfully",
  "data": {
    "series": [
      { "name": "normal",  "data": [0, 0, 0] },
      { "name": "premium", "data": [2, 5, 9] }
    ]
  }
}
```

Index `0` is January, index `1` is February, and so on. The array length equals the current month number, so on 10 December it has 12 values. Build the x-axis labels on the frontend.

---

## 3. Admin profile

### `GET /get-me`

```json
{
  "success": true,
  "message": "User retrieved successfully",
  "data": { "id": "...", "name": "...", "email": "...", "avatar": "file-name.jpg", "created_at": "...", "type": "ADMIN", "role": "..." }
}
```

`avatar` is a file name, or `null`. The image URL is `{BACKEND_URL}/uploads/{avatar}`.

### `POST /change-password`

Body: `{ "oldPassword": "...", "newPassword": "..." }`

200: `{ "success": true, "message": "Password changed successfully" }`
Errors: `400` both fields required, `400` `"New password cannot be the same as old password"`, `401` `"Old password is incorrect"`.

### `PUT /update-image`  (multipart/form-data)

One file field named **`profilePicture`**. Max 5 MB, JPG, PNG or GIF.

200:

```json
{ "success": true, "message": "Image updated successfully",
  "data": { "id": "...", "name": "...", "email": "...", "avatar": "new-file.jpg", "imageUrl": "..." } }
```

Do not use `imageUrl` (see section 15). Build the URL from `avatar` instead. Errors: `400` `"No image uploaded"`, `404` `"Admin not found"`.

### `PUT /update-admin-details`

Body (send at least one): `{ "name": "...", "email": "..." }`

200: `{ "success": true, "message": "User details updated successfully", "data": { ...user } }`
Errors: `400` `"No valid fields provided for update"`, `404` `"User not found"`.

---

## 4. Users

### `GET /user-management/get-all-users`

Normal users only (no admins), newest first. All params are optional.

| Param | Values |
|---|---|
| `page` | default 1 |
| `limit` | default 10, max 100 |
| `search` | part of the name or email, any case |
| `status` | `active`, `inactive`, `expired` or `suspended` |
| `role` | `normal` (free) or `premium` |
| `deleted` | `true` (only users who deleted their account) or `false` (hide them). Leave it out to get both |

Invalid values are ignored, not rejected.

```json
{
  "success": true,
  "users": [
    {
      "id": "cmabc123xyz",
      "name": "Jane Doe",
      "email": "jane@example.com",
      "status": "active",
      "role": "premium",
      "avatar": "photo.jpg",
      "phone_number": "+15551234567",
      "country": "US",
      "city": "Austin",
      "login_method": "google.com",
      "is_subscribed": true,
      "subscription_status": "active",
      "subscribed_at": "2026-10-01T09:30:00.000Z",
      "subscription_valid_until": "2027-10-01T09:30:00.000Z",
      "items_count": 4,
      "tasks_count": 12,
      "created_at": "2026-09-20T09:30:00.000Z",
      "updated_at": "2026-12-04T03:51:22.057Z",
      "deleted_at": null,
      "deletion_reason": null
    }
  ],
  "pagination": { "total": 120, "page": 1, "limit": 10, "totalPages": 12,
                  "hasNextPage": true, "hasPreviousPage": false, "nextPage": 2, "prevPage": null }
}
```

| Field | Notes |
|---|---|
| `status` | account state: `active`, `inactive`, `expired` or `suspended` |
| `role` | `normal` (free) or `premium` |
| `login_method` | `email` for email + password, or `google.com` / `apple.com` for social sign-in |
| `is_subscribed` | `true` while the user has a paid, current subscription |
| `subscription_status` | `active`, `expired`, or `null` if the user never subscribed |
| `subscribed_at` | when they first subscribed, or `null` |
| `subscription_valid_until` | end of the paid period (year 2099 means lifetime), or `null` |
| `items_count` / `tasks_count` | how many items and tasks the user has |
| `avatar` | a file name or `null`. The URL is `{BACKEND_URL}/uploads/{avatar}` |
| `phone_number`, `country`, `city`, `name` | can be `null` |
| `deleted_at` / `deletion_reason` | set when the user deleted their own account |

The password and other secrets are never returned. An empty result is `200` with `users: []`.

### `GET /user-management/get-pdf`

Returns a PDF file (`user_list.pdf`) of all users. Request it as a blob (axios `responseType: "blob"`, fetch `res.blob()`). `404` `{ "message": "No users found" }` when there are none.

### `PUT /user-management/suspend-user/:id`
### `PUT /user-management/active-user/:id`

No body. `:id` is the user id. A suspended user is blocked on their next request with `403` and `code: "ACCOUNT_SUSPENDED"`.

200: `{ "success": true, "message": "User suspended successfully" }` (or `"User activated successfully"`).
Error: `404` `{ "message": "User not found" }`.

---

## 5. Settings and admins

### `GET /settings/get-general-settings`

```json
{ "success": true, "message": "Settings retrieved successfully",
  "data": { "id": "...", "created_at": "...", "updated_at": "...", "description": "...", "contact_email": "...", "contact_phone": "...", "timezone": "..." } }
```

If the settings row is missing, the response is still `200` and `data` is `{ "message": "Settings not found" }`, so check for `data.id` before showing the form.

### `PUT /settings/update-general-settings`

Body: `{ "description": "...", "contact_email": "...", "contact_phone": "...", "time_zone": "..." }`

200: `{ "success": true, "message": "Settings updated successfully", "data": { ...settings } }`.
Check the field name warning in section 15 before relying on `time_zone`.

### `GET /settings/get-all-admins`

```json
{ "success": true, "message": "Admins retrieved successfully",
  "data": [ { "id": "...", "name": "...", "email": "...", "avatar": null, "created_at": "..." } ] }
```

### `DELETE /settings/delete-admin/:id`

200: `{ "success": true, "message": "Admin deleted successfully" }`
Errors: `400` `"You cannot delete yourself"`, `404` `"Admin not found"`.

### `POST /settings/invite-admin`

Body: `{ "email": "new.admin@example.com" }`

Creates an admin account with a random password and emails it to that address. The password is **not** in the response.

200: `{ "success": true, "message": "Invitation sent successfully" }`
Errors: `400` `"Valid email is required"`, `400` `"Admin with this email already exists"`.

---

## 6. Subscriptions

### `GET /subscriptions/get-all-subscriptions`

All query params are optional. There is no paging, the full list comes back.

| Param | Values | Default |
|---|---|---|
| `sortBy` | `created_at`, `status`, `plan` | `created_at` |
| `order` | `asc`, `desc` | `desc` |
| `statusFilter` | `Active`, `Cancelled`, `BillingIssue`, `Paused`, `Ended` | none |
| `planFilter` | `Monthly`, `Yearly`, `Lifetime` | none |

An invalid value is ignored (the default is used), it does not return an error.

```json
{
  "success": true,
  "message": "Subscriptions retrieved successfully",
  "subscriptions": [
    {
      "username": "Jane Doe",
      "user_id": "...",
      "user_email": "jane@example.com",
      "plan": "Monthly",
      "payment_method": "PLAY_STORE",
      "payment_transaction_id": "GPA.3323-...",
      "status": "Active",
      "expires_at": "2027-01-01T00:00:00.000Z",
      "will_renew": true,
      "created_at": "..."
    }
  ],
  "filters": { "status": "Active", "plan": null },
  "sort": { "by": "created_at", "order": "desc" }
}
```

Meaning of `status`: `Active` is paid and current. `Cancelled` means auto-renew is off but access continues until `expires_at`. `BillingIssue` means the payment failed and the store is retrying. `Paused` and `Ended` have no access. `payment_method` is `PLAY_STORE`, `APP_STORE` or `MANUAL` (granted by an admin), or `null`. `username` is `"N/A"` when the user has no name.

### `GET /subscriptions/get-subscription-pdf`

Returns a PDF (`subscriptions_report.pdf`). Request as a blob. `404` `{ "message": "No subscriptions found" }` when empty.

---

## 7. Feedback mails

Messages users send from the app ("contact us").

### `GET /feedback/get-all-mails`

Newest first.

```json
{ "success": true, "message": "Mails retrieved successfully",
  "data": [ { "id": "...", "created_at": "...", "updated_at": "...", "user_id": "...", "user_email": "...", "user_name": "...", "subject": "...", "message": "...", "status": "Pending" } ] }
```

`status` is `Pending` or `Solved`. Each mail also carries an internal `token` field, ignore it.

### `POST /feedback/change-mail-status/:id`

No body. It **toggles**: `Pending` becomes `Solved` and `Solved` becomes `Pending`.

200: `{ "success": true, "message": "Mail status updated to Solved successfully", "data": { ...mail } }`
Error: `404` `{ "success": false, "message": "Mail not found" }`.

---

## 8. Plans

### `POST /plans/create-service`

Creates a plan record (name, price and features shown in the app).

Body, all of these are required except `rc_product_id`:

```json
{
  "name": "Premium Monthly",
  "description": "All AI features",
  "price": 4.99,
  "features": ["Maintenance questions", "Tasks", "Forum suggestions"],
  "plan": "Monthly",
  "rc_product_id": "maintenance_genie_premium:mg-monthly"
}
```

`plan` is `Monthly`, `Yearly` or `Lifetime`. `features` can be an array or a JSON string. `rc_product_id` (the RevenueCat product id) must be unique.

201: `{ "success": true, "message": "Service created successfully", "data": { "id": "...", "created_at": "...", "name": "...", "description": "...", "price": 4.99, "features": [...], "plan": "Monthly", "rc_product_id": "..." } }`
Errors: `400` `"All fields are required"`, `400` `"Invalid features format"`.

### `GET /plans/get-all-services`  (**public**, no token needed)

```json
{ "success": true, "message": "Services retrieved successfully", "data": [ { ...service } ] }
```

`404` when there are no plans.

### `PATCH /plans/google-play-price`

Changes the Google Play price for **new** subscribers. Existing subscribers keep their old price, and iOS prices are set in App Store Connect.

Body:

```json
{
  "priceUpdates": [
    { "basePlanId": "mg-monthly", "price": { "currencyCode": "USD", "units": "4", "nanos": 990000000 } },
    { "basePlanId": "mg-annual",  "price": { "currencyCode": "USD", "units": "39", "nanos": 990000000 } }
  ]
}
```

- `basePlanId` is `mg-monthly` or `mg-annual`, once each.
- `currencyCode` is a 3-letter code.
- `units` is a whole number **sent as a string**.
- `nanos` is optional (0 to 999999999). `4` + `990000000` means 4.99.
- The price must be above 0.

200: `{ "success": true, "message": "Google Play prices updated successfully", "data": { ... } }`
Errors come back as `{ "success": false, "message": "..." }` with the status Google or the validation gave (400 for bad input, 500 if the Google credentials are not set up).

---

## 9. Notifications

### `POST /notifications/send`

Sends a push notification and saves it in each user's notification list. Only active, non-deleted users are included.

Body:

```json
{ "title": "Maintenance tip", "body": "Check your tire pressure.", "audience": "all" }
```

| Field | Rules |
|---|---|
| `title` | required, 1 to 100 characters |
| `body` | required, 1 to 500 characters |
| `audience` | `all` (default), `premium`, `free` or `user` |
| `user_id` | **required when** `audience` is `user`, **not allowed** otherwise |

200:

```json
{ "success": true, "message": "Notification sent", "audience": "all", "matched": 120, "pushed": 95, "failed": 2, "noToken": 23 }
```

`matched` is the number of users found, `pushed` the pushes delivered, `failed` the pushes that errored, `noToken` the users without a push token (they still get the in-app entry). Errors: `400` with the validation message, `404` `"No matching users found"`.

### `POST /notifications/run-task-reminders`

No body. Runs the task reminder job now (the server also runs it every minute on its own).

200: `{ "success": true, "message": "Task reminders processed", "users": 3, "tasks": 7 }`

---

## 10. App reports

Bug reports and feature requests that users send from the app.

### `GET /reports`

| Param | Values |
|---|---|
| `status` | `open`, `in_review`, `resolved`, `rejected` |
| `type` | `bug`, `crash`, `performance`, `ui_issue`, `ai_suggestions`, `notifications`, `payment`, `account`, `feature_request`, `other` |
| `search` | matches subject, description or the user's email |
| `page` | default 1 |
| `limit` | default 20, max 100 |

```json
{
  "success": true,
  "message": "Reports retrieved successfully",
  "reports": [ { ...report } ],
  "openCount": 4,
  "page": 1, "limit": 20, "total": 37, "totalPages": 2
}
```

`openCount` counts all open reports and ignores the filters, so it works for a badge.

**Report object:**

| Field | Type | Notes |
|---|---|---|
| `id` | string | |
| `type` | string | one of the types above |
| `type_label` | string | readable name of the type |
| `subject` | string | |
| `description` | string | |
| `screenshots` | string[] | full image URLs (up to 3) |
| `platform` | `android`, `ios` or null | |
| `app_version`, `device_model`, `os_version` | string or null | |
| `status` | string | `open`, `in_review`, `resolved`, `rejected` |
| `admin_response` | string or null | the admin's reply |
| `responded_at` | ISO date or null | |
| `created_at`, `updated_at` | ISO date | |
| `user` | object or null | `{ id, name, email, account_deleted }` |

### `GET /reports/:id`

200: `{ "success": true, "message": "Report retrieved successfully", "report": { ...report } }`. `404` `{ "message": "Report not found" }`.

### `PATCH /reports/:id`

Body (send at least one): `{ "status": "resolved", "admin_response": "Fixed in 1.2.0, thanks!" }`

`admin_response` is 1 to 2000 characters. The user gets a notification when there is an `admin_response`, or when the status becomes `resolved` or `rejected`. A user who deleted their account gets none.

200: `{ "success": true, "message": "Report updated", "report": { ...report } }`
Errors: `400` with the validation message, `404` `"Report not found"`.

---

## 11. One-time codes (admin CRUD)

The pending one-time codes behind **sign-up** and **forgot password**: one row per email, a 6-digit code, and an expiry. Admins can list, add, edit and delete them. Base: `/api/admin/one-time-codes`, admin token required on every call.

> **Codes are secrets.** The list shows the actual codes. Anyone who can open it can finish a sign-up or a password reset for that email, so keep this screen admin-only and never log the responses.

A code is removed by the app itself once it is used, so rows only exist while a code is pending or has expired and not yet been cleaned up. Expired rows stay until someone deletes them.

**Code object:**

| Field | Type | Notes |
|---|---|---|
| `id` | string | use it in the `:id` calls |
| `email` | string | one code per email, matched **exactly** as the user types it |
| `otp` | string | the 6-digit code |
| `created_at` | ISO date | |
| `expires_at` | ISO date | |
| `is_verified` | boolean | the app does not use it today, it stays `false` |
| `status` | `pending` or `expired` | worked out from `expires_at` |

### `GET /one-time-codes`

| Param | Values |
|---|---|
| `status` | `pending` or `expired` (anything else is ignored) |
| `search` | part of an email, any case |
| `page` | default 1 |
| `limit` | default 20, max 100 |

Newest first.

```json
{
  "success": true,
  "message": "One-time codes retrieved successfully",
  "codes": [ { ...code } ],
  "counts": { "all": 12, "pending": 9, "expired": 3 },
  "page": 1, "limit": 20, "total": 12, "totalPages": 1
}
```

`counts` ignores the filters and the page, so use it for tab badges. An empty list is `200` with `codes: []` (not 404).

### `GET /one-time-codes/:id`

200: `{ "success": true, "message": "One-time code retrieved successfully", "code": { ...code } }`
`404` `{ "success": false, "message": "One-time code not found" }`.

### `POST /one-time-codes`

Body:

```json
{ "email": "jane@example.com", "otp": "123456", "expires_in_minutes": 30 }
```

| Field | Rules |
|---|---|
| `email` | required, a valid email |
| `otp` | optional, 6 digits (4 also accepted). Left out: the server generates a random 6-digit code |
| `expires_in_minutes` | optional, a whole number from 1 to 1440, default 15 |

201: `{ "success": true, "message": "One-time code created successfully", "code": { ...code } }`

This only saves the code. **It does not email it.** Give the code to the user yourself.

Errors: `400` with the validation message (`"\"email\" must be a valid email"`, `"OTP must be 6 digits"`), `409` `"A code already exists for this email. Update or delete it first."`, `409` `"This code is already used by another email. Choose a different code."` (every code must be unique across all emails).

### `PATCH /one-time-codes/:id`

Body, send at least one: `{ "otp": "654321", "expires_at": "2026-12-12T10:00:00.000Z", "is_verified": true }`

- `otp`: 6 digits, must not be used by another row.
- `expires_at`: an ISO date. Use a past date to expire the code now, a later date to extend it.
- `is_verified`: `true` or `false`.
- The email cannot be changed. Delete the row and create a new one instead.

200: `{ "success": true, "message": "One-time code updated successfully", "code": { ...code } }`
Errors: `400` `"Send at least one of: otp, expires_at, is_verified"` (or a field message), `404` not found, `409` `"This code is already used by another email. Choose a different code."`.

### `DELETE /one-time-codes/:id`

Removes the code. A user who still holds it can no longer use it, and can ask for a new one.

200: `{ "success": true, "message": "One-time code deleted successfully" }`
`404` `{ "success": false, "message": "One-time code not found" }`.

---

## 12. Payment transactions (read-only)

One row per money movement reported by RevenueCat: a purchase, a renewal, a failed renewal payment or a refund. The webhook writes these rows, so the dashboard only **lists and views** them. There is no create, edit or delete. Base: `/api/admin/payment-transactions`, admin token required.

**Transaction object:**

| Field | Type | Notes |
|---|---|---|
| `id` | string | |
| `created_at` / `purchased_at` | ISO date | when we saved it / when the store says it was bought |
| `type` | `order`, `renewal`, `refund` | |
| `status` | `completed`, `failed`, `refunded` | |
| `raw_status` | string or null | the RevenueCat event type, e.g. `INITIAL_PURCHASE` |
| `amount` / `currency` | number / string | price in USD |
| `paid_amount` / `paid_currency` | number / string | what the user actually paid, in their own currency |
| `provider` | string | `revenuecat` |
| `store` | string or null | `PLAY_STORE`, `APP_STORE`, ... |
| `environment` | string or null | `PRODUCTION` or `SANDBOX` |
| `product_id` | string or null | |
| `order_id` | string or null | the RevenueCat event id |
| `reference_number` | string or null | original transaction id of the subscription |
| `transaction_id` | string or null | store transaction id of this payment |
| `user` | `{ id, name, email }` or null | |
| `subscription` | `{ id, plan, status, end_date }` or null | |

Amounts are plain numbers (or `null` when RevenueCat sent no price).

### `GET /payment-transactions`

| Param | Values |
|---|---|
| `status` | `completed`, `failed` or `refunded` |
| `type` | `order`, `renewal` or `refund` |
| `store` | e.g. `PLAY_STORE` |
| `user_id` | only this user's payments |
| `from` / `to` | ISO dates, on `created_at`. An invalid date is ignored |
| `search` | part of the user's email or name, or of `order_id`, `transaction_id`, `reference_number` |
| `page` | default 1 |
| `limit` | default 20, max 100 |

Unknown values for `status` and `type` are ignored, not rejected. Newest first.

```json
{
  "success": true,
  "message": "Payment transactions retrieved successfully",
  "transactions": [ { ...transaction } ],
  "summary": { "completed": 40, "failed": 3, "refunded": 2, "revenue": 399.6, "refunded_amount": 19.98 },
  "page": 1, "limit": 20, "total": 45, "totalPages": 3
}
```

`summary` follows the filters but not the page. `revenue` is the sum of `amount` (USD) for `completed` rows and `refunded_amount` the same for `refunded` rows. An empty list is `200` with `transactions: []`.

### `GET /payment-transactions/:id`

200: `{ "success": true, "message": "Payment transaction retrieved successfully", "transaction": { ...transaction } }`
`404` `{ "success": false, "message": "Payment transaction not found" }`.

---

## 13. AI settings (OpenAI keys and model)

The OpenAI settings the backend uses for every AI feature (item data, questions, tasks, receipts, shop suggestions). Base: `/api/admin/ai-settings`, admin token required.

**How a value is chosen:** for each setting, a value saved here wins. If nothing is saved here, the backend uses the matching environment variable on the server. Clearing a saved value puts that setting back on the env value.

| Field | Env variable it falls back to |
|---|---|
| `api_key` | `CHAT_GPT_API_KEY` |
| `fallback_api_key` | `CHAT_GPT_FALL_BACK_API_KEY` (tried only when the main key's request fails) |
| `model_name` | `CHAT_GPT_MODEL_NAME` |
| `endpoint` | `CHAT_GPT_ENDPOINT` |

> **The keys are encrypted in the database and never sent back.** Responses only show the last 4 characters (`••••a1b2`). The dashboard can never show or copy a full key, so a key field should always be an empty "enter a new key" input, not a pre-filled one.

Changes apply within a few seconds, with no restart.

### `GET /ai-settings`

```json
{
  "success": true,
  "message": "AI settings retrieved successfully",
  "settings": {
    "api_key":          { "configured": true, "source": "database", "preview": "••••a1b2", "database_value_unreadable": false },
    "fallback_api_key": { "configured": true, "source": "env",      "preview": "••••c3d4", "database_value_unreadable": false },
    "model_name": { "value": "gpt-4o", "source": "database" },
    "endpoint":   { "value": "https://api.openai.com/v1/chat/completions", "source": "env" },
    "encryption_key_source": "JWT_SECRET",
    "updated_at": "2026-12-16T10:00:00.000Z",
    "updated_by": "cmabc123xyz"
  }
}
```

| Field | Notes |
|---|---|
| `source` | `database` (saved here), `env` (server environment) or `none` (not set anywhere) |
| `configured` | `true` when there is a key from either source |
| `preview` | last 4 characters of the key in use, or `null` |
| `database_value_unreadable` | `true` when a key was saved but can no longer be decrypted (the server secret changed). The env key is being used. Save the key again |
| `model_name.value` | `null` when nothing is set. The backend then uses its built-in default for each feature |
| `encryption_key_source` | which server secret encrypts the keys (see below) |

### `PUT /ai-settings`

Send at least one field. A field you leave out stays as it is. `""` or `null` clears the saved value so the env value is used again.

```json
{
  "api_key": "sk-...",
  "fallback_api_key": "sk-...",
  "model_name": "gpt-4o",
  "endpoint": "https://api.openai.com/v1/chat/completions"
}
```

| Field | Rules |
|---|---|
| `api_key`, `fallback_api_key` | 20 to 300 characters, no spaces |
| `model_name` | up to 100 characters: letters, numbers and `. _ : / -` |
| `endpoint` | an `https://` URL, up to 500 characters |

200: the same `settings` object as `GET`, with the new state. Errors: `400` with the message, for example `"API key looks too short"`, `"Endpoint must be an https:// URL"` or `"Send at least one of: api_key, fallback_api_key, model_name, endpoint"`. A rejected request never echoes the key back.

Things to know:
- The endpoint receives the API key, so only enter an address you trust.
- The receipt scanner and the forum suggestions keep their own fixed model (`gpt-4o`). The `model_name` setting applies to the other AI features, exactly where the env model applied before.
- **Server secret:** keys are encrypted with `AI_SETTINGS_ENCRYPTION_KEY` from the server environment. Until that is set, `JWT_SECRET` is used (`encryption_key_source` shows which). Set a dedicated `AI_SETTINGS_ENCRYPTION_KEY` once and keep it, because changing the secret makes saved keys unreadable (the env keys are then used again).

---

## 14. Forgot password (one-time code)

An admin who forgot their password gets a 6-digit one-time code by email, proves it, and sets a new password. There are three steps.

> **These endpoints are under `/api/users`, not `/api/admin`.** The same flow serves app users and admins, and it works for admin accounts because it looks the account up by email. Admin accounts have no sign-up code, new admins are invited from [section 5](#5-settings-and-admins) with an emailed password.

Base: `{BACKEND_URL}/api/users`. No admin token is needed.

### Step 1: `POST /forget_pass`  (send the code)

Body: `{ "email": "admin@example.com" }`

200: `{ "message": "OTP sent successfully to your email. Please verify it to continue." }`

- The code is 6 digits and is valid for **15 minutes**.
- Only one code can be pending per email. Asking again while the code is still valid returns `400` and does **not** send a new one:
  `{ "message": "An OTP has already been sent to this email. Please check your inbox or wait for expiration.", "shouldResendOtp": false }`. Show "check your inbox" and disable the resend button for 15 minutes.
- Asking after the code expired sends a fresh one: `200` `{ "message": "OTP expired. A new OTP has been sent to your email." }`.
- Errors: `400` `"\"email\" must be a valid email"`, `404` `{ "message": "User not found" }` (also for deleted accounts), `429` (below).

### Step 2: `POST /checkForgetPassOtp`  (check the code)

Body: `{ "email": "admin@example.com", "otp": "482913" }`

200:

```json
{ "success": true, "message": "OTP matched successfully. You can now reset your password.", "token": "<reset token>" }
```

Keep the `token` in memory only, it is the key to step 3. The code is deleted once it matches, so it works only once.

Errors, all `400` unless noted:

| `message` | Meaning |
|---|---|
| `"OTP must be 6 digits"` | the field is not 4 or 6 digits (the format check) |
| `"Invalid OTP"` | wrong code |
| `"OTP expired. Please request a new OTP."` (with `shouldResendOtp: true`) | 15 minutes passed, go back to step 1 |
| `"Invalid or expired OTP"` | no code is pending for this email |
| `429` | too many tries (below) |

### Step 3: `POST /resetPass`  (set the new password)

Send the reset token from step 2 in the header, **not** the admin access token:

```
Authorization: Bearer <reset token>
```

Body: `{ "new_password": "atLeast8chars" }`  (the field is `new_password`, with an underscore)

200:

```json
{ "success": true, "message": "Password reset successfully", "user": { "id": "...", "email": "...", "name": "..." } }
```

Errors: `400` `"Password must be at least 8 characters long"`, `400` `"Authorization token is required"`, `401` `"Invalid or expired token"`, `404` `"User not found"`. After a success, send the admin to the login page (`POST /api/admin/login`). The reset token stays valid for 10 days, so do not keep it after the reset.

### Rate limit (429)

Steps 1 and 2 each allow **5 requests per email per 15 minutes**. Over the limit, the server answers `429` with a `Retry-After` header (in seconds) and:

```json
{ "message": "Too many attempts. Please try again in 12 minute(s)." }
```

The counters are kept in the server's memory, so a server restart resets them.

---

## 15. Things to check before you rely on them

These come from reading the backend code. I did not run these against a live server, so confirm each one in your browser tools.

1. **`get-active-subscriptions-last-month` looks like it always returns 0.** It counts premium users whose id equals the logged-in admin's id, and an admin is never a normal user. Do not build a card on it until the backend is fixed.
2. **`get-chart-data` only counts users who are subscribed right now**, grouped by sign-up month. The `normal` series is therefore almost always 0, and users whose subscription ended are not in either series.
3. **`update-general-settings` may fail with `time_zone`.** The database column is named `timezone`, and the endpoint writes `time_zone`. `get-general-settings` returns `timezone`. If the update returns 500, this is why.
4. **`update-image` returns a wrong `imageUrl`** (it points at `localhost:8080`). Use `{BACKEND_URL}/uploads/{avatar}`.
5. **Settings are a single row.** The backend updates one fixed settings record, so there is no id to send.
