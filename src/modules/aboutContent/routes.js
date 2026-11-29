const express = require("express");
const router = express.Router();
const { adminOnly } = require("../../middlewares/authMiddleware");
const { uploadSingleImage, imageProcessing } = require("../../middlewares/uploadImages");
const { getAboutContent, setImage, setHours, getGallery } = require("./services");

// Names the stored file after the page and slot (the upload middleware reads page/section from the body)
const nameFile = (req, res, next) => {
    req.body = req.body || {};
    req.body.page = "about-content";
    req.body.section = req.params.slot || "image";
    next();
};

// Public
router.get("/", getAboutContent);
router.get("/gallery", getGallery);

// Admin only
router.put("/images/:slot", adminOnly, uploadSingleImage("image"), nameFile, imageProcessing, setImage);
router.delete("/images/:slot", adminOnly, setImage);
router.put("/hours", adminOnly, setHours);

module.exports = router;
