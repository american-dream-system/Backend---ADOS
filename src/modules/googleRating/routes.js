const express = require("express");
const router = express.Router();
const { googleRatingPerIp } = require("../../middlewares/rateLimits");
const { getGoogleRating } = require("./services");

// Public: the Home page reads the venue's Google rating
router.get("/", googleRatingPerIp, getGoogleRating);

module.exports = router;
