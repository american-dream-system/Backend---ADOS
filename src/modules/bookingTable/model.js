const { idempotencyIndex } = require("../../utils/idempotency");
const mongoose = require("mongoose");

const bookingTableSchema = new mongoose.Schema({
    idempotencyKey: { type: String, trim: true },
    bookingCode: {
        type: String,
        unique: true
    },
    guest: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Guest",
        required: true
    },
    guestName: {
        type: String
    },
    // The staff member who made the booking for the guest (set only when a staff account booked it)
    createdByStaff: {
        id: { type: String },
        name: { type: String, maxlength: 80 }
    },
    guestPhone: {
        type: String
    },
    // Area name sent by the client. Tables are managed in the admin (RestaurantTable), so this is no longer a fixed
    // list: tables created before keep their original value (areaValue), new tables use their English name.
    area: {
        type: String,
        trim: true,
        required: true
    },
    // The managed table that was booked, with the names it had at booking time (kept even if the table is
    // renamed or deleted later)
    tableId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "RestaurantTable",
        default: null
    },
    tableNameEn: {
        type: String,
        default: ""
    },
    tableNameAr: {
        type: String,
        default: ""
    },
    date: {
        type: Date,
        required: true
    },
    time: {
        type: String,
        required: true
    },
    numberOfPerson: {
        type: Number,
        required: true
    },
    // numberOfPerson stays the total. adults / children are the split the guest chose; bookings made before the
    // split (or by the chatbot) have neither and show only the total.
    adults: {
        type: Number,
        min: 0,
        default: null
    },
    children: {
        type: Number,
        min: 0,
        default: null
    },
    highChair: {
        type: Boolean,
        default: false
    },
    notes: {
        type: String,
        default: ""
    },
    status: {
        type: String,
        enum: ["pending", "confirmed", "cancelled", "completed", "rejected"],
        default: "pending"
    },
    // Optional reason the admin gives when rejecting a booking (e.g. "Fully booked")
    rejectionReason: {
        type: String,
        trim: true,
        maxlength: 300,
        default: ""
    }
}, { timestamps: true });

bookingTableSchema.index({ idempotencyKey: 1 }, idempotencyIndex);

const BookingTable = mongoose.model("BookingTable", bookingTableSchema);
module.exports = BookingTable;