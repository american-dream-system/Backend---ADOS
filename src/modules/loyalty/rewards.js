const mongoose = require("mongoose");
const LoyaltySettings = require("./model");
const guestModel = require("../guests/model");
const { RewardTier, EarnedReward, REWARD_TYPES } = require("./rewardModel");
const { earnedView, rewardStatus } = require("./visitStamps");

// ==========================================
// Admin-defined stamp card rewards (tiers). The admin sets them in the loyalty settings; customers read the active ones.
// ==========================================

const bad = (res, message) => res.status(400).json({ success: false, message });
const text = (v) => (typeof v === "string" ? v.trim() : "");
const publicTier = (t) => ({
    _id: t._id, visitsRequired: t.visitsRequired, nameAr: t.nameAr, nameEn: t.nameEn, descriptionAr: t.descriptionAr, descriptionEn: t.descriptionEn,
    type: t.type, value: t.value, image: t.image, expiryDays: t.expiryDays, isActive: t.isActive, order: t.order
});

// Reads and checks a reward body. Returns { error } or { value }.
const readTier = (body, goal) => {
    const b = body && typeof body === "object" ? body : {};
    const out = {};
    const n = Number(b.visitsRequired);
    if (!Number.isInteger(n) || n < 1 || n > 50) return { error: "Visits required must be a whole number from 1 to 50 / عدد الزيارات يجب أن يكون رقماً صحيحاً من 1 إلى 50" };
    if (n > goal) return { error: `Visits required cannot be more than the card's ${goal} visits / عدد الزيارات لا يمكن أن يتجاوز عدد خانات الكارت (${goal})` };
    out.visitsRequired = n;
    for (const k of ["nameAr", "nameEn"]) {
        const v = text(b[k]);
        if (!v || v.length > 80) return { error: "The reward name is required in Arabic and English (up to 80 characters) / اسم المكافأة مطلوب بالعربية والإنجليزية (حتى 80 حرفاً)" };
        out[k] = v;
    }
    for (const k of ["descriptionAr", "descriptionEn"]) {
        const v = text(b[k]);
        if (v.length > 300) return { error: "The description is too long (300 characters at most) / الوصف طويل (300 حرف كحد أقصى)" };
        out[k] = v;
    }
    if (!REWARD_TYPES.includes(b.type)) return { error: "Unknown reward type / نوع المكافأة غير معروف" };
    out.type = b.type;
    const value = Number(b.value);
    if (!Number.isFinite(value) || value <= 0) return { error: "The reward value must be a positive number / قيمة المكافأة يجب أن تكون رقماً موجباً" };
    if (out.type === "discount_percent" && value > 100) return { error: "A discount cannot be more than 100% / الخصم لا يمكن أن يتجاوز 100%" };
    if (out.type === "bonus_points" && !Number.isInteger(value)) return { error: "Bonus points must be a whole number / نقاط المكافأة يجب أن تكون رقماً صحيحاً" };
    out.value = value;
    const image = text(b.image);
    if (image && (image.length > 300 || !/^(\/|https?:\/\/)/.test(image))) return { error: "The image must be an uploaded picture or a link / الصورة يجب أن تكون صورة مرفوعة أو رابطاً" };
    out.image = image;
    if (b.expiryDays === null || b.expiryDays === undefined || b.expiryDays === "") out.expiryDays = null;
    else {
        const d = Number(b.expiryDays);
        if (!Number.isInteger(d) || d < 1 || d > 3650) return { error: "Expiry must be a whole number of days from 1 to 3650, or empty for none / مدة الصلاحية بالأيام من 1 إلى 3650 أو فارغة بلا انتهاء" };
        out.expiryDays = d;
    }
    if (b.isActive !== undefined && typeof b.isActive !== "boolean") return { error: "isActive must be true or false" };
    out.isActive = b.isActive === undefined ? true : b.isActive;
    return { value: out };
};

const currentGoal = async () => {
    const s = await LoyaltySettings.getSettings();
    return s.visitStampsGoal || 5;
};

// @route GET /api/loyalty/rewards   (public: what the card and the Rewards screen show)
const listRewards = async (req, res, next) => {
    try {
        const [goal, tiers] = await Promise.all([currentGoal(), RewardTier.find({ isActive: true }).sort({ order: 1, visitsRequired: 1 }).lean()]);
        res.status(200).json({ success: true, data: { goal, tiers: tiers.map(publicTier) } });
    } catch (e) { next(e); }
};

// @route GET /api/loyalty/rewards/admin   (admin: every tier, also the disabled ones)
const listRewardsAdmin = async (req, res, next) => {
    try {
        const [goal, tiers] = await Promise.all([currentGoal(), RewardTier.find().sort({ order: 1, visitsRequired: 1 }).lean()]);
        res.status(200).json({ success: true, data: { goal, tiers: tiers.map(publicTier) } });
    } catch (e) { next(e); }
};

// @route POST /api/loyalty/rewards
const createReward = async (req, res, next) => {
    try {
        const parsed = readTier(req.body, await currentGoal());
        if (parsed.error) return bad(res, parsed.error);
        const last = await RewardTier.findOne().sort({ order: -1 }).select("order").lean();
        const tier = await RewardTier.create({ ...parsed.value, order: last ? last.order + 1 : 0 });
        res.status(201).json({ success: true, data: publicTier(tier.toObject()) });
    } catch (e) { next(e); }
};

// @route PUT /api/loyalty/rewards/:id   (the whole reward is sent and checked again)
const updateReward = async (req, res, next) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) return bad(res, "Invalid reward id");
        const tier = await RewardTier.findById(req.params.id);
        if (!tier) return res.status(404).json({ success: false, message: "Reward not found / المكافأة غير موجودة" });
        const parsed = readTier({ ...publicTier(tier.toObject()), ...req.body }, await currentGoal());
        if (parsed.error) return bad(res, parsed.error);
        Object.assign(tier, parsed.value);
        await tier.save(); // already earned rewards keep their own copy of the terms
        res.status(200).json({ success: true, data: publicTier(tier.toObject()) });
    } catch (e) { next(e); }
};

// @route DELETE /api/loyalty/rewards/:id
const deleteReward = async (req, res, next) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) return bad(res, "Invalid reward id");
        const gone = await RewardTier.findByIdAndDelete(req.params.id);
        if (!gone) return res.status(404).json({ success: false, message: "Reward not found / المكافأة غير موجودة" });
        res.status(200).json({ success: true });
    } catch (e) { next(e); }
};

// @route PUT /api/loyalty/rewards/reorder   body: { ids: [every tier id in the new order] }
const reorderRewards = async (req, res, next) => {
    try {
        const ids = Array.isArray(req.body && req.body.ids) ? req.body.ids.map(String) : null;
        if (!ids || ids.some((id) => !mongoose.isValidObjectId(id)) || new Set(ids).size !== ids.length) return bad(res, "Send every reward id once, in the new order");
        const count = await RewardTier.countDocuments({ _id: { $in: ids } });
        if (count !== ids.length) return bad(res, "Unknown reward id in the list");
        await RewardTier.bulkWrite(ids.map((id, i) => ({ updateOne: { filter: { _id: id }, update: { $set: { order: i } } } })));
        res.status(200).json({ success: true });
    } catch (e) { next(e); }
};

// @route POST /api/loyalty/rewards/earned/:id/redeem   (admin / cashier hands the reward over)
// Atomic: only an unredeemed, unexpired reward is marked, so two cashiers cannot redeem it twice.
const redeemEarnedReward = async (req, res, next) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) return bad(res, "Invalid reward id");
        const now = new Date();
        const done = await EarnedReward.findOneAndUpdate(
            { _id: req.params.id, redeemedAt: null, $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] },
            { $set: { redeemedAt: now, redeemedBy: String((req.user && req.user.name) || (req.guest && req.guest.name) || "Admin").slice(0, 80) } },
            { new: true }
        ).lean();
        if (!done) {
            const r = await EarnedReward.findById(req.params.id).lean();
            if (!r) return res.status(404).json({ success: false, message: "Reward not found / المكافأة غير موجودة" });
            const s = rewardStatus(r, now);
            return res.status(409).json({ success: false, status: s, message: s === "expired" ? "This reward has expired / انتهت صلاحية هذه المكافأة" : "This reward was already redeemed / تم استلام هذه المكافأة من قبل" });
        }
        if (done.type === "bonus_points") await guestModel.updateOne({ _id: done.guest }, { $inc: { points: Math.round(done.value) } });
        res.status(200).json({ success: true, data: earnedView(done, now) });
    } catch (e) { next(e); }
};

module.exports = { listRewards, listRewardsAdmin, createReward, updateReward, deleteReward, reorderRewards, redeemEarnedReward, readTier };
