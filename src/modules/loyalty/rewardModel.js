const mongoose = require("mongoose");

// A reward the admin defines for the stamp card. Several tiers can exist: a tier is earned when the guest's stamp count reaches
// its `visitsRequired`. Customers read the active ones; earned rewards keep a frozen copy of the terms (earnedRewardModel).
const REWARD_TYPES = ["free_item", "discount_percent", "bonus_points"];

const rewardTierSchema = new mongoose.Schema({
    visitsRequired: { type: Number, required: true, min: 1, max: 50 },
    nameAr: { type: String, required: true, trim: true, maxlength: 80 },
    nameEn: { type: String, required: true, trim: true, maxlength: 80 },
    descriptionAr: { type: String, default: "", trim: true, maxlength: 300 },
    descriptionEn: { type: String, default: "", trim: true, maxlength: 300 },
    type: { type: String, enum: REWARD_TYPES, required: true },
    // free_item: its worth in EGP; discount_percent: 1 to 100; bonus_points: points credited when redeemed
    value: { type: Number, required: true, min: 0.01 },
    image: { type: String, default: "", maxlength: 300 },
    expiryDays: { type: Number, default: null, min: 1, max: 3650 }, // days after it is earned; null: never expires
    isActive: { type: Boolean, default: true },
    order: { type: Number, default: 0 }
}, { timestamps: true });

const earnedRewardSchema = new mongoose.Schema({
    guest: { type: mongoose.Schema.Types.ObjectId, ref: "Guest", required: true },
    tier: { type: mongoose.Schema.Types.ObjectId, required: true }, // the tier it came from (the tier may be edited or deleted later)
    code: { type: String, required: true },
    // frozen terms: later edits to the tier never change a reward already earned
    visitsRequired: Number,
    nameAr: String, nameEn: String, descriptionAr: String, descriptionEn: String,
    type: { type: String, enum: REWARD_TYPES },
    value: Number,
    image: String,
    earnedAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, default: null },
    redeemedAt: { type: Date, default: null },
    redeemedBy: { type: String, default: "" }
}, { timestamps: true });

// one earn per guest per tier, atomically
earnedRewardSchema.index({ guest: 1, tier: 1 }, { unique: true });
earnedRewardSchema.index({ code: 1 }, { unique: true });

const RewardTier = mongoose.models.RewardTier || mongoose.model("RewardTier", rewardTierSchema);
const EarnedReward = mongoose.models.EarnedReward || mongoose.model("EarnedReward", earnedRewardSchema);

module.exports = { RewardTier, EarnedReward, REWARD_TYPES };
