const crypto = require("crypto");

/**
 * Entry codes of an event / trip booking (one QR per booking, shown to every person of the group).
 *   token  32 random characters (192 bits): what the QR holds. Never the booking number.
 *   code   8 readable characters (no look-alikes), typed or read out when the camera fails: ABCD-EFGH.
 * Staff may type the short code with any case, spaces or dashes.
 */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{32}$/;
const SHORT_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const SHORT_SHAPE = /^[A-HJKM-NP-Z2-9]{8}$/;

const newEntryToken = () => crypto.randomBytes(24).toString("base64url");
const newEntryCode = () => {
    let out = "";
    while (out.length < 8) {
        const b = crypto.randomBytes(1)[0];
        if (b < 248) out += SHORT_ALPHABET[b % SHORT_ALPHABET.length];
    }
    return out;
};
const normalizeEntryCode = (raw) => {
    const plain = String(raw || "").replace(/[\s-]/g, "").toUpperCase();
    return SHORT_SHAPE.test(plain) ? plain : "";
};

// A fresh { entryToken, entryCode } pair whose short code no booking of the given models uses yet (the unique index is the final guard)
const freshEntry = async (...models) => {
    for (let i = 0; i < 8; i += 1) {
        const entryCode = newEntryCode();
        let taken = false;
        for (const m of models) { if (await m.exists({ entryCode })) { taken = true; break; } }
        if (!taken) return { entryToken: newEntryToken(), entryCode };
    }
    throw new Error("Could not create an entry code");
};

// Fields that must never leave through a normal JSON answer
const hideEntry = (schema) => {
    const prev = schema.options.toJSON || {};
    schema.set("toJSON", {
        ...prev,
        transform: (doc, ret, opts) => {
            if (typeof prev.transform === "function") ret = prev.transform(doc, ret, opts) || ret;
            delete ret.entryToken;
            delete ret.entryCode;
            delete ret.entryScans;
            return ret;
        },
    });
};

const entryFields = () => ({
    entryToken: { type: String, unique: true, sparse: true },
    entryCode: { type: String, unique: true, sparse: true },
    // Append-only log of allowed scans at the gate: when, which staff member. `owner` marks the entry made when the booking owner's own
    // personal QR was scanned (once per booking)
    entryScans: { type: [{ _id: false, at: { type: Date, default: Date.now }, by: { type: String, default: "" }, byName: { type: String, default: "" }, owner: { type: Boolean, default: undefined }, guest: { type: String, default: undefined } }], default: undefined },
});

module.exports = { TOKEN_SHAPE, SHORT_SHAPE, newEntryToken, newEntryCode, normalizeEntryCode, freshEntry, hideEntry, entryFields };
