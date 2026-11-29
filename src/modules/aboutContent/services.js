const AboutContent = require("./model");
const Media = require("../media/model");
const RestaurantHome = require("../restaurantHome/model");
const EventsHome = require("../eventsHome/model");
const TripsHome = require("../tripsHome/model");
const { normalizeImagePath, toPublicUrl } = require("../../utils/mediaPath");
const { mediaUrl, removeMediaFile } = require("../../utils/mediaFiles");

const SLOTS = ["home", "contact"];
const CARDS = ["winter", "summer", "breakfastWinter", "breakfastSummer"];
const CARD_FIELDS = ["titleEn", "titleAr", "fromTime", "toTime", "fromDay", "toDay"];
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const getDoc = async () => {
    let doc = await AboutContent.findOne({ key: "about-content" });
    if (!doc) {
        try {
            doc = await AboutContent.create({ key: "about-content" });
        } catch (e) {
            doc = await AboutContent.findOne({ key: "about-content" }); // lost a creation race
            if (!doc) throw e;
        }
    }
    return doc;
};

const serializeCard = (c) => {
    const out = {};
    CARD_FIELDS.forEach((f) => {
        out[f] = (c && c[f]) || "";
    });
    return out;
};

const serialize = (doc) => {
    const hours = {};
    CARDS.forEach((id) => {
        hours[id] = serializeCard(doc.hours && doc.hours[id]);
    });
    return {
        images: { home: mediaUrl(doc.images && doc.images.home), contact: mediaUrl(doc.images && doc.images.contact) },
        hours,
    };
};

// @route GET /api/about-content   (public)
const getAboutContent = async (req, res, next) => {
    try {
        res.status(200).json({ success: true, data: serialize(await getDoc()) });
    } catch (error) {
        next(error);
    }
};

// @route PUT|DELETE /api/about-content/images/:slot   (admin; DELETE = back to the built-in image)
const setImage = async (req, res, next) => {
    const uploaded = req.body && req.body.image;
    try {
        const slot = req.params.slot;
        if (!SLOTS.includes(slot)) {
            removeMediaFile(uploaded);
            return res.status(400).json({ success: false, message: "Invalid image slot" });
        }
        const clear = req.method === "DELETE";
        if (!clear && !uploaded) {
            return res.status(400).json({ success: false, message: "Image file is required (field: image)" });
        }
        const doc = await getDoc();
        const old = doc.images[slot];
        doc.images[slot] = clear ? "" : normalizeImagePath(uploaded);
        await doc.save();
        if (old && old !== doc.images[slot]) removeMediaFile(old);
        res.status(200).json({ success: true, data: serialize(doc) });
    } catch (error) {
        removeMediaFile(uploaded);
        next(error);
    }
};

// @route PUT /api/about-content/hours   (admin) body: { winter, summer, breakfastWinter, breakfastSummer } (each any of the card fields)
const setHours = async (req, res, next) => {
    try {
        const body = req.body || {};
        const doc = await getDoc();
        const merged = {};
        for (const id of CARDS) {
            const c = body[id];
            if (c === undefined) continue;
            if (!c || typeof c !== "object") return res.status(400).json({ success: false, message: `${id} must be an object` });
            const next_ = {};
            for (const f of CARD_FIELDS) {
                if (c[f] === undefined) continue;
                if (c[f] !== null && typeof c[f] !== "string") return res.status(400).json({ success: false, message: `${id}.${f} must be text` });
                const v = String(c[f] || "").trim();
                if ((f === "fromTime" || f === "toTime") && v && !TIME_RE.test(v)) {
                    return res.status(400).json({ success: false, message: `${id}.${f} must be a time like 09:30` });
                }
                if ((f === "fromDay" || f === "toDay") && v && !DAYS.includes(v)) {
                    return res.status(400).json({ success: false, message: `${id}.${f} must be a day of the week` });
                }
                if (/^title/.test(f) && v.length > 80) {
                    return res.status(400).json({ success: false, message: `${id}.${f} can be up to 80 characters` });
                }
                next_[f] = v;
            }
            merged[id] = { ...serializeCard(doc.hours && doc.hours[id]), ...next_ };
        }
        Object.keys(merged).forEach((id) => {
            doc.hours[id] = merged[id];
        });
        await doc.save();
        res.status(200).json({ success: true, data: serialize(doc) });
    } catch (error) {
        next(error);
    }
};

// ---- Photo Gallery: one read-only aggregate of every gallery on the site (nothing is copied or stored here)

const MEDIA_LABELS = {
    "kids-area": ["Kids Area", "منطقة الأطفال"],
    "fun-park": ["Fun Park", "فن بارك"],
    challenge: ["Challenge Zone", "منطقة التحدي"],
    adventure: ["Adventure Zone", "منطقة المغامرات"],
};

const prettify = (key) => key.replace(/[-_]+/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());

// @route GET /api/about-content/gallery   (public) -> { categories: [{ id, labelEn, labelAr, photos: [{ id, image }] }] }
const getGallery = async (req, res, next) => {
    try {
        const [restaurant, events, trips, mediaDocs] = await Promise.all([
            RestaurantHome.findOne({ key: "restaurant-home" }).select("gallery").lean(),
            EventsHome.findOne({ key: "events-home" }).select("gallery").lean(),
            TripsHome.findOne({ key: "trips-home" }).select("gallery").lean(),
            Media.find({ section: /^explore$/i, isActive: { $ne: false } }).select("page items images").lean(),
        ]);

        const categories = [];
        const push = (id, labelEn, labelAr, photos) => {
            const list = photos.filter((p) => p.image);
            if (list.length) categories.push({ id, labelEn, labelAr, photos: list });
        };
        const fromHome = (doc) => ((doc && doc.gallery) || []).map((g) => ({ id: String(g._id), image: mediaUrl(g.image) }));

        // Zone pages (and any other page that has an Explore section), merged per page
        const byPage = new Map();
        mediaDocs.forEach((d) => {
            const key = String(d.page || "").trim().toLowerCase().replace(/[_\s]+/g, "-");
            if (!key) return;
            const own = (d.items || []).length ? d.items.map((it) => it.image) : d.images || [];
            const list = byPage.get(key) || [];
            own.forEach((img, i) => {
                if (typeof img === "string" && img.trim()) list.push({ id: `${d._id}-${i}`, image: toPublicUrl(img) });
            });
            byPage.set(key, list);
        });
        Object.keys(MEDIA_LABELS).forEach((key) => {
            if (byPage.has(key)) push(key, MEDIA_LABELS[key][0], MEDIA_LABELS[key][1], byPage.get(key));
        });
        push("restaurant", "Restaurant & Cafe", "المطعم والكافيه", fromHome(restaurant));
        push("events", "Events", "الفعاليات", fromHome(events));
        push("trips", "Trips", "الرحلات", fromHome(trips));
        byPage.forEach((photos, key) => {
            if (!MEDIA_LABELS[key]) push(key, prettify(key), prettify(key), photos);
        });

        res.status(200).json({ success: true, data: { categories } });
    } catch (error) {
        next(error);
    }
};

module.exports = { getAboutContent, setImage, setHours, getGallery };
