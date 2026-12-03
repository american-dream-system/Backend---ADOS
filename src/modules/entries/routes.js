const express = require("express");
const router = express.Router();
const { protectGuest, adminOnly } = require("../../middlewares/authMiddleware");
const { qrScanPerAdmin, qrScanPerIp, qrMinePerAccount } = require("../../middlewares/rateLimits");
const { getMyEntry, scanEntry } = require("./services");

// Staff scan (declared first so "scan" is never read as a booking kind)
router.post("/scan", qrScanPerIp, adminOnly, qrScanPerAdmin, scanEntry);
// The booking's owner (or staff): the QR token and short code
router.get("/:kind/:id", protectGuest, qrMinePerAccount, getMyEntry);

module.exports = router;
