const HeroDescriptions = require("./model");
const { HERO_KEYS, cleanDescription } = require("./rules");

const DOC_KEY = "hero-descriptions";

const getDoc = async () => {
    let doc = await HeroDescriptions.findOne({ key: DOC_KEY });
    if (!doc) {
        try {
            doc = await HeroDescriptions.create({ key: DOC_KEY });
        } catch (e) {
            doc = await HeroDescriptions.findOne({ key: DOC_KEY }); // lost a creation race
            if (!doc) throw e;
        }
    }
    return doc;
};

// Only heroes that have text appear; a hero without a description is simply absent
const serialize = (doc) => {
    const out = {};
    const items = (doc && doc.items) || {};
    for (const k of HERO_KEYS) {
        const it = items[k];
        if (it && (it.en || it.ar)) out[k] = { en: it.en || "", ar: it.ar || "" };
    }
    return out;
};

// @route GET /api/hero-descriptions   (public)
const getHeroDescriptions = async (req, res, next) => {
    try {
        res.status(200).json({ success: true, data: serialize(await HeroDescriptions.findOne({ key: DOC_KEY }).lean()) });
    } catch (error) {
        next(error);
    }
};

// @route PUT /api/hero-descriptions/:heroKey   (admin) body { en, ar }; both empty removes the description
const setHeroDescription = async (req, res, next) => {
    try {
        const heroKey = String(req.params.heroKey || "");
        if (!HERO_KEYS.includes(heroKey)) {
            return res.status(400).json({ success: false, message: `Unknown hero "${heroKey}"` });
        }
        const cleaned = cleanDescription(req.body);
        if (cleaned.error) return res.status(400).json({ success: false, message: cleaned.error });
        const doc = await getDoc();
        const items = { ...(doc.items || {}) };
        if (cleaned.en || cleaned.ar) items[heroKey] = { en: cleaned.en, ar: cleaned.ar };
        else delete items[heroKey];
        doc.items = items;
        doc.markModified("items");
        await doc.save();
        res.status(200).json({ success: true, data: serialize(doc) });
    } catch (error) {
        next(error);
    }
};

module.exports = { getHeroDescriptions, setHeroDescription, serialize };
