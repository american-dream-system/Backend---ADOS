const crypto = require("crypto");
const { egyptDateOf } = require("../../utils/egyptDate");
const buyingModel = require("../buying/model");
const VisitStamp = require("./visitStampModel");
const { RewardTier, EarnedReward } = require("./rewardModel");

/**
 * Visit stamps. A guest has at most ONE stamp per Egypt calendar day, whichever way it was earned:
 *   - a pass redeemed at the gate (Buying.used, not refunded or cancelled; the day is the day it was redeemed), or
 *   - a staff scan of the guest's personal QR (a VisitStamp record, unique per guest per day).
 * The count is the number of distinct days across both. Existing stamps are never changed.
 */
const passDays = async (guest) => {
    const or = [];
    if (guest._id) or.push({ guest: guest._id });
    if (guest.phone) or.push({ guestPhone: guest.phone });
    if (!or.length) return [];
    const list = await buyingModel.find({
        $or: or, used: true, paymentStatus: { $ne: "refunded" }, status: { $nin: ["cancelled", "refunded"] }
    }).select("usedAt createdAt").lean();
    return list.map((p) => egyptDateOf(new Date(p.usedAt || p.createdAt)));
};

const stampDays = async (guest) => {
    const [pass, scans] = await Promise.all([
        passDays(guest),
        guest._id ? VisitStamp.find({ guest: guest._id }).select("day").lean() : []
    ]);
    return [...new Set([...pass, ...scans.map((s) => s.day)])].sort();
};

// The scan earns today's stamp unless one already counts today (from a pass or an earlier scan). Never an error.
const recordScanStamp = async (guest, { now = new Date(), by = "" } = {}) => {
    const day = egyptDateOf(now);
    const days = await stampDays(guest);
    if (days.includes(day)) return { status: "already", day, count: days.length };
    try {
        await VisitStamp.create({ guest: guest._id, day, createdBy: String(by || "").slice(0, 80) });
    } catch (e) {
        if (e && e.code === 11000) { // a concurrent scan won the unique (guest, day) key
            const again = await stampDays(guest);
            return { status: "already", day, count: again.length };
        }
        throw e;
    }
    return { status: "added", day, count: days.length + 1 };
};

const rewardStatus = (r, now = new Date()) => (r.redeemedAt ? "redeemed" : (r.expiresAt && new Date(r.expiresAt) <= now ? "expired" : "ready"));

const earnedView = (r, now = new Date()) => ({
    _id: r._id, code: r.code, tier: r.tier, status: rewardStatus(r, now),
    visitsRequired: r.visitsRequired, nameAr: r.nameAr, nameEn: r.nameEn, descriptionAr: r.descriptionAr, descriptionEn: r.descriptionEn,
    type: r.type, value: r.value, image: r.image, earnedAt: r.earnedAt, expiresAt: r.expiresAt, redeemedAt: r.redeemedAt
});

const newRewardCode = () => `RW-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;

// Earn every active tier the stamp count has reached (once each, atomically) and return the guest's rewards.
const syncEarnedRewards = async (guestId, count, now = new Date()) => {
    if (!guestId) return [];
    const tiers = await RewardTier.find({ isActive: true, visitsRequired: { $lte: count } }).lean();
    for (const t of tiers) {
        try {
            await EarnedReward.updateOne({ guest: guestId, tier: t._id }, {
                $setOnInsert: {
                    code: newRewardCode(), visitsRequired: t.visitsRequired, nameAr: t.nameAr, nameEn: t.nameEn,
                    descriptionAr: t.descriptionAr, descriptionEn: t.descriptionEn, type: t.type, value: t.value, image: t.image,
                    earnedAt: now, expiresAt: t.expiryDays ? new Date(now.getTime() + t.expiryDays * 86400000) : null
                }
            }, { upsert: true });
        } catch (e) {
            if (!(e && e.code === 11000)) throw e; // already earned by a concurrent request
        }
    }
    const list = await EarnedReward.find({ guest: guestId }).sort({ earnedAt: -1 }).lean();
    return list.map((r) => earnedView(r, now));
};

module.exports = { passDays, stampDays, recordScanStamp, syncEarnedRewards, earnedView, rewardStatus };
