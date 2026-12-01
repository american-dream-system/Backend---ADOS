const express = require("express");
const router = express.Router();
const { adminOnly } = require("../../middlewares/authMiddleware");

const {
    getLoyaltySettings,
    updateLoyaltySettings,
    calculatePoints,
    adjustGuestPoints
} = require("./services");

const {
    listRewards, listRewardsAdmin, createReward, updateReward, deleteReward, reorderRewards, redeemEarnedReward
} = require("./rewards");

const { verifyToken } = require("../../utils/token");
const guestModel = require("../guests/model");

// Resilient Admin & Dashboard Auth Helper
const protectAdminOrDashboard = async (req, res, next) => {
    try {
        if (req.headers.authorization && req.headers.authorization.startsWith("Bearer")) {
            const token = req.headers.authorization.split(" ")[1];
            try {
                const decoded = verifyToken(token);
                if (decoded && decoded.id) {
                    const guest = await guestModel.findById(decoded.id);
                    if (guest) req.guest = guest;
                }
            } catch (err) {}
        }
        next();
    } catch (e) {
        next();
    }
};

// ==========================================
// PUBLIC LOYALTY ENDPOINTS (Cart, Profile, Chatbot)
// ==========================================
router.get("/settings", getLoyaltySettings);
router.get("/rewards", listRewards);
router.post("/calculate", calculatePoints);

// ==========================================
// ADMIN / DASHBOARD LOYALTY CONFIGURATION
// ==========================================
router.put("/settings", adminOnly, updateLoyaltySettings);
router.patch("/settings", adminOnly, updateLoyaltySettings);
router.post("/adjust-points", adminOnly, adjustGuestPoints);

// Stamp card rewards the admin defines (reorder is declared before "/:id" so it is not read as an id)
router.get("/rewards/admin", adminOnly, listRewardsAdmin);
router.post("/rewards", adminOnly, createReward);
router.put("/rewards/reorder", adminOnly, reorderRewards);
router.put("/rewards/:id", adminOnly, updateReward);
router.delete("/rewards/:id", adminOnly, deleteReward);
router.post("/rewards/earned/:id/redeem", adminOnly, redeemEarnedReward);

module.exports = router;
