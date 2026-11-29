// Children of a guest: a date of birth (YYYY-MM-DD) replaces the typed age. The age is always computed from it.
// A child with no date of birth is an old record: its stored `age` text is kept and shown as the fallback.
const { egyptDateOf } = require("./egyptDate");

const MAX_CHILD_AGE = 15;
const MAX_PHOTO_CHARS = 150000; // a small resized JPEG data URL
const PHOTO_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

const MSG = {
    list: "بيانات الأطفال غير صالحة / The children data is not valid",
    name: "اسم الطفل مطلوب / The child's name is required",
    gender: "نوع الطفل يجب أن يكون ذكر أو أنثى / The child's gender must be male or female",
    dob: "تاريخ ميلاد الطفل مطلوب وبصيغة صحيحة / A valid date of birth is required for the child",
    future: "تاريخ الميلاد لا يمكن أن يكون في المستقبل / The date of birth cannot be in the future",
    tooOld: "ليس طفلاً: العمر غير مسموح (الحد الأقصى 15 سنة) / Not a child: age not allowed (maximum 15 years)",
    photo: "صورة الطفل غير صالحة أو كبيرة جداً / The child's photo is not valid or too large",
    max: "عدد الأطفال أكبر من المسموح / Too many children"
};

// Whole years between a "YYYY-MM-DD" birth date and today (Egypt time); null when unreadable
const ageFromDob = (dob, today = egyptDateOf()) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dob || ""));
    if (!m) return null;
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const t = today.split("-").map(Number);
    let age = t[0] - y;
    if (t[1] < mo || (t[1] === mo && t[2] < d)) age -= 1;
    return age;
};

// "" when fine, else the message
const dobError = (dob) => {
    const text = String(dob || "").trim();
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    if (!m) return MSG.dob;
    const dt = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    if (dt.getUTCFullYear() !== +m[1] || dt.getUTCMonth() !== +m[2] - 1 || dt.getUTCDate() !== +m[3]) return MSG.dob;
    if (text > egyptDateOf()) return MSG.future;
    if (ageFromDob(text) > MAX_CHILD_AGE) return MSG.tooOld;
    return "";
};

// Validates a children list from a request. `existing` (the stored children) lets a child that is sent
// back without a date of birth keep its old age text. Returns { error } or { children }.
const sanitizeChildren = (list, existing = []) => {
    if (list === undefined || list === null) return { children: [] };
    if (!Array.isArray(list)) return { error: MSG.list };
    if (list.length > 10) return { error: MSG.max };
    const old = new Map((existing || []).map((c) => [String(c._id), c]));
    const out = [];
    for (const c of list) {
        if (!c || typeof c !== "object") return { error: MSG.list };
        const name = typeof c.name === "string" ? c.name.trim() : "";
        if (!name || name.length > 80) return { error: MSG.name };
        if (!["male", "female"].includes(c.gender)) return { error: MSG.gender };
        const prev = c._id ? old.get(String(c._id)) : null;
        const item = { name, gender: c.gender };
        if (prev) item._id = prev._id;
        const dob = typeof c.dob === "string" ? c.dob.trim() : "";
        if (dob) {
            const err = dobError(dob);
            if (err) return { error: err };
            item.dob = dob;
        } else if (prev && prev.age && !prev.dob) {
            item.age = prev.age; // old record, kept as it was
        } else {
            return { error: MSG.dob };
        }
        if (c.photo === undefined) {
            if (prev && prev.photo) item.photo = prev.photo;
        } else if (c.photo) {
            if (typeof c.photo !== "string" || c.photo.length > MAX_PHOTO_CHARS || !PHOTO_RE.test(c.photo)) return { error: MSG.photo };
            item.photo = c.photo;
        } // "" or null removes the photo
        out.push(item);
    }
    return { children: out };
};

// Adds the computed age to each child of a plain guest object
const withChildAges = (obj) => {
    if (obj && Array.isArray(obj.children)) {
        obj.children = obj.children.map((c) => {
            const years = c.dob ? ageFromDob(c.dob) : null;
            return years === null ? c : { ...c, ageYears: years };
        });
    }
    return obj;
};

module.exports = { MAX_CHILD_AGE, ageFromDob, dobError, sanitizeChildren, withChildAges };
