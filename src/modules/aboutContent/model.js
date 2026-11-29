const mongoose = require("mongoose");

// Single-document store for the public About pages: the two hero images and the structured opening-hours cards.
// Empty value = "not set by the admin": the public page keeps what it shows today.
const cardSchema = {
    titleEn: { type: String, default: "" },
    titleAr: { type: String, default: "" },
    fromTime: { type: String, default: "" }, // "HH:mm" (24 h)
    toTime: { type: String, default: "" },
    fromDay: { type: String, default: "" }, // sun | mon | tue | wed | thu | fri | sat
    toDay: { type: String, default: "" },
};

const aboutContentSchema = new mongoose.Schema(
    {
        key: { type: String, default: "about-content", unique: true },
        images: {
            home: { type: String, default: "" },
            contact: { type: String, default: "" },
        },
        hours: {
            winter: cardSchema,
            summer: cardSchema,
            breakfastWinter: cardSchema,
            breakfastSummer: cardSchema,
        },
    },
    { timestamps: true }
);

module.exports = mongoose.model("AboutContent", aboutContentSchema);
