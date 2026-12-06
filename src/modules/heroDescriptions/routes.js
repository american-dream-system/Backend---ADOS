const express = require("express");
const router = express.Router();
const { adminOnly } = require("../../middlewares/authMiddleware");
const { getHeroDescriptions, setHeroDescription } = require("./services");

// Public: the website reads every hero description at once (cached; every write flushes the public cache)
router.get("/", getHeroDescriptions);

// Admin only: one hero at a time, saved from the same card as its image
router.put("/:heroKey", adminOnly, setHeroDescription);

module.exports = router;
