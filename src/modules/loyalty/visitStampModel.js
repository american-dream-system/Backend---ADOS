const mongoose = require("mongoose");

// One loyalty visit stamp earned by a staff scan of the guest's personal QR. At most ONE per guest per Egypt calendar day:
// the unique index on (guest, day) makes that atomic, however many scans arrive at the same moment.
// (Stamps from redeemed passes stay in the purchases; see visitStamps.js, which counts both as one stamp per day.)
const visitStampSchema = new mongoose.Schema({
    guest: { type: mongoose.Schema.Types.ObjectId, ref: "Guest", required: true },
    day: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ }, // Africa/Cairo calendar day
    source: { type: String, enum: ["scan"], default: "scan" },
    createdBy: { type: String, default: "" }
}, { timestamps: true });

visitStampSchema.index({ guest: 1, day: 1 }, { unique: true });

module.exports = mongoose.models.VisitStamp || mongoose.model("VisitStamp", visitStampSchema);
