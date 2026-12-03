const { entryFields, hideEntry } = require("../../utils/entryCodes");
const { idempotencyIndex } = require("../../utils/idempotency");
const mongoose = require("mongoose");

// The one list of organization types a trip booking accepts (English values, and their Arabic names)
const ORG_TYPES = ["School", "Nursery", "Daycare", "Youth Club", "Other", "مدرسة", "حضانة", "مركز رعاية", "نادي شباب", "أخرى"];

const tripBookingSchema = new mongoose.Schema({
    idempotencyKey: { type: String, trim: true },
    bookingCode: {
        type: String,
        unique: true,
        required: true,
        trim: true,
        uppercase: true
    },
    guest: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Guest"
    },
    // Organization / School Details
    orgName: {
        type: String,
        required: [true, "اسم المنظمة أو المدرسة مطلوب"],
        trim: true
    },
    orgType: {
        type: String,
        enum: ORG_TYPES,
        default: "School"
    },
    contactName: {
        type: String,
        required: [true, "اسم منسق الرحلة مطلوب"],
        trim: true
    },
    phone: {
        type: String,
        required: [true, "رقم الهاتف / الواتساب مطلوب"],
        trim: true
    },

    // Selected Offer / Package
    // The id of the offer in the database; older bookings keep their old ids and the saved name and price
    offerId: {
        type: String,
        required: true
    },
    offerTitle: {
        type: String
    },
    // Snapshot taken at booking time (both languages)
    offerTitleAr: { type: String },
    offerTitleEn: { type: String },
    pricePerStudent: {
        type: Number,
        required: true,
        min: 0
    },

    // Group Numbers & Age Groups
    studentsCount: {
        type: Number,
        required: [true, "عدد الطلاب مطلوب"],
        min: [1, "عدد الطلاب مطلوب"]
    },
    supervisorsCount: {
        type: Number,
        default: 1,
        min: 1
    },
    isSupervisorsManual: {
        type: Boolean,
        default: false
    },
    ageGroups: {
        type: [String],
        default: ["6-9", "10-12"]
    },

    // Schedule & Timing
    tripDate: {
        type: Date,
        required: [true, "تاريخ الرحلة مطلوب"]
    },
    shift: {
        type: String,
        enum: ["morning", "evening"],
        default: "morning"
    },
    arrivalTime: {
        type: String,
        default: "09:30 AM"
    },

    // Financial Calculation
    totalPrice: {
        type: Number,
        required: true
    },
    currency: {
        type: String,
        default: "EGP"
    },

    // Quotation Image & Extra Info
    quotationScreenshot: {
        type: String,
        default: ""
    },
    notes: {
        type: String,
        default: ""
    },

    // Booking Status
    status: {
        type: String,
        enum: ["quote_generated", "inquiry", "pending", "confirmed", "completed", "cancelled"],
        default: "quote_generated"
    },

    // Payment status: set to "pending" when the website creates the booking, then by staff. Older bookings have none.
    paymentStatus: {
        type: String,
        enum: ["pending", "pending_verification", "paid", "failed", "refunded"]
    },

    // Entry QR of the booking (one for the whole group): see utils/entryCodes.js
    ...entryFields()
}, { timestamps: true });
hideEntry(tripBookingSchema);

// Indexing for search & queries
tripBookingSchema.index({ tripDate: 1, shift: 1 });
tripBookingSchema.index({ phone: 1 });
tripBookingSchema.index({ idempotencyKey: 1 }, idempotencyIndex);

const TripBooking = mongoose.model("TripBooking", tripBookingSchema);
TripBooking.ORG_TYPES = ORG_TYPES;
module.exports = TripBooking;
