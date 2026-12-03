// Optional one-off: gives every guest that has none a short personal code now (they also get one the first time they open their
// profile). Safe to re-run: it only fills a missing code, never replaces one.   node src/scripts/backfill-short-codes.js
require("dotenv").config();
const mongoose = require("mongoose");
const Guest = require("../modules/guests/model");
const { newShortCode } = require("../modules/guests/services");

(async () => {
    await mongoose.connect(process.env.MONGO_URI || process.env.MONGODB_URI || process.env.DB_URI);
    const ids = await Guest.find({ shortCode: { $exists: false } }).select("_id").lean();
    let done = 0;
    for (const { _id } of ids) {
        for (let attempt = 0; attempt < 8; attempt += 1) {
            try {
                const r = await Guest.updateOne({ _id, shortCode: { $exists: false } }, { $set: { shortCode: newShortCode() } });
                if (r.modifiedCount >= 0) { done += 1; break; }
            } catch (e) { if (!(e && e.code === 11000)) throw e; }
        }
    }
    console.log(`short codes added: ${done} of ${ids.length}`);
    await mongoose.disconnect();
})().catch((e) => { console.error(e.message); process.exit(1); });
