// Idempotency for booking creation: the browser sends one random key per booking attempt (`idempotencyKey`).
// A repeat of the same key (double tap, retry, a form shown again) returns the booking already created instead of a new one.
const normalizeKey = (value) => {
    const key = String(value === undefined || value === null ? "" : value).trim();
    return /^[A-Za-z0-9_-]{16,80}$/.test(key) ? key : "";
};

// A unique-index clash on idempotencyKey (two identical requests racing each other)
const isIdempotencyClash = (error) =>
    Boolean(error) && error.code === 11000 && /idempotencyKey/.test(`${JSON.stringify(error.keyPattern || {})}${error.message || ""}`);

// Same key must be unique, but bookings made without a key (old clients, admin) are not affected
const idempotencyIndex = { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } };

module.exports = { normalizeKey, isIdempotencyClash, idempotencyIndex };
