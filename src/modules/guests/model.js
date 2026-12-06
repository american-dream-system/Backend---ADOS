const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const { Schema } = mongoose;
const { withChildAges } = require("../../utils/childRules");

const guestSchema = new Schema({
    name: {
        type: String,
        required: true,
        trim: true
    },
    email: {
        type: String,
        trim: true,
        lowercase: true,
        unique: true,
        sparse: true
    },
    password: {
        type: String,
        minlength: 6
    },
    phone: {
        type: String,
        required: true,
        unique: true,
        trim: true
    },
    // The adult's own age is no longer asked for. Old guests keep the value they have; new ones have none.
    age: {
        type: String
    },
    gender: {
        type: String,
        enum: ["male", "female"],
        required: true
    },
    role: {
        type: String,
        enum: ["guest", "user", "admin"],
        default: "guest"
    },
    points: {
        type: Number,
        default: 0
    },
    isVip: {
        type: Boolean,
        default: false
    },
    refreshToken: {
        type: String
    },
    // Blocked by an admin: cannot log in, every session ends (see authMiddleware). The reason is for staff only.
    isBlocked: {
        type: Boolean,
        default: false,
        index: true
    },
    blockReason: {
        type: String,
        trim: true,
        maxlength: 300
    },
    blockedAt: {
        type: Date
    },
    blockedBy: {
        type: Schema.Types.ObjectId,
        ref: "Guest"
    },
    // Favorites: only the kind and the id of the item (never a name, image or price: the app resolves those from
    // current data). At most 200 per guest. Changed only through /api/guests/me/favorites.
    favorites: {
        type: [{
            _id: false,
            kind: { type: String, enum: ["dish", "ticket", "package", "zone", "featured"], required: true },
            itemId: { type: String, required: true, maxlength: 64 }
        }],
        default: undefined
    },
    // The guest's personal QR: a random, unguessable code made on the server the first time it is needed. It carries
    // no personal data and is never returned by any other endpoint (see toJSON).
    qrCode: {
        type: String,
        unique: true,
        sparse: true
    },
    // A short, readable personal code (8 characters, no look-alikes) for typing or reading aloud when the camera fails.
    // Made once on the server when the guest first shows their code, never changed, unique. Same rules as qrCode.
    shortCode: {
        type: String,
        unique: true,
        sparse: true
    },
    passwordChangedAt: {
        type: Date
    },
    passwordResetCode: {
        type: String
    },
    passwordResetExpires: {
        type: Date
    },
    passwordResetVerified: {
        type: Boolean,
        default: false
    },
    children: [
        {
            name: {
                type: String,
                required: true
            },
            // Old records carry only `age`; new ones carry `dob` (YYYY-MM-DD) and the age is computed from it
            age: {
                type: String
            },
            dob: {
                type: String
            },
            // Small resized image as a data URL (validated in utils/childRules)
            photo: {
                type: String
            },
            gender: {
                type: String,
                enum: ["male", "female"],
                required: true
            },
        }
    ],
}, { timestamps: true });

// Hash password before saving
guestSchema.pre("save", async function(next) {
    if (!this.isModified("password") || !this.password) {
        return typeof next === "function" ? next() : undefined;
    }
    this.password = await bcrypt.hash(this.password, 12);
    if (typeof next === "function") next();
});

// Compare password method
guestSchema.methods.comparePassword = async function(candidatePassword) {
    if (!this.password) return false;
    return await bcrypt.compare(candidatePassword, this.password);
};

// Omit sensitive data when serialized to JSON
guestSchema.methods.toJSON = function() {
    const obj = this.toObject();
    delete obj.password;
    delete obj.passwordResetCode;
    delete obj.refreshToken;
    delete obj.qrCode;
    delete obj.shortCode;
    delete obj.favorites;
    return withChildAges(obj);
};

module.exports = mongoose.model("Guest", guestSchema);