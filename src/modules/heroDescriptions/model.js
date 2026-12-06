const mongoose = require("mongoose");

// The short text shown under each page hero, written in the admin (English + Arabic). One document for the whole site:
// items = { <hero key>: { en, ar } }. A hero with no entry has no description, and the site shows nothing for it.
const heroDescriptionsSchema = new mongoose.Schema(
    {
        key: { type: String, default: "hero-descriptions", unique: true },
        items: { type: mongoose.Schema.Types.Mixed, default: {} },
    },
    { timestamps: true, minimize: false }
);

module.exports = mongoose.model("HeroDescriptions", heroDescriptionsSchema);
