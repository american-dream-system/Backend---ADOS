const express = require("express");
const router = express.Router();
const { googleRatingPerIp } = require("../../middlewares/rateLimits");
const { getGoogleRating, getGoogleReviews } = require("./services");

// Public: the Home page reads the venue's Google rating
router.get("/", googleRatingPerIp, getGoogleRating);
// Public: the Reviews page reads the same venue's Google reviews and links
router.get("/reviews", googleRatingPerIp, getGoogleReviews);

module.exports = router;
