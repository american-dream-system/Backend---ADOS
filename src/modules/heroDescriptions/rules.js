// Validation for hero descriptions: pure functions (no database), shared by the service and the checks.
const HERO_KEYS = [
    "home", "playzone", "kids-area", "fun-park", "challenge", "adventure", "packages", "about", "contact",
    "restaurant", "table-booking", "delivery", "events", "birthday", "trips",
];
const MAX_LEN = 160;

// -> { value } or { error }. Trimmed, whitespace collapsed to single spaces, plain text only (no < or >), at most MAX_LEN characters.
const cleanText = (raw, label) => {
    if (raw === undefined || raw === null) return { value: "" };
    if (typeof raw !== "string") return { error: `${label} must be text` };
    const value = raw.replace(/\s+/g, " ").trim();
    if (/[<>]/.test(value)) return { error: `${label} must be plain text (no HTML)` };
    if (Array.from(value).length > MAX_LEN) return { error: `${label} can be up to ${MAX_LEN} characters` };
    return { value };
};

// body { en, ar } -> { en, ar } cleaned, or { error }. An omitted language is kept empty.
const cleanDescription = (body) => {
    const src = body && typeof body === "object" ? body : {};
    const en = cleanText(src.en, "English description");
    if (en.error) return { error: en.error };
    const ar = cleanText(src.ar, "Arabic description");
    if (ar.error) return { error: ar.error };
    return { en: en.value, ar: ar.value };
};

module.exports = { HERO_KEYS, MAX_LEN, cleanText, cleanDescription };
