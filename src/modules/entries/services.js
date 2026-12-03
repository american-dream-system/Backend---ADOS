const EventRequest = require("../eventRequests/model");
const TripBooking = require("../trips/model");
const { TOKEN_SHAPE, normalizeEntryCode, freshEntry } = require("../../utils/entryCodes");
const { egyptDateOf } = require("../../utils/egyptDate");

/**
 * Entry QR of event and trip bookings.
 *   GET  /api/entries/:kind/:id   the booking's owner (or staff): its QR token and short code (made on first use for older bookings)
 *   POST /api/entries/scan        staff only: who booked, may they enter, how many came; records the entry
 * A scan only appends to the booking's entry log. It never touches points, stamps, rewards, payments or the status.
 */
const KINDS = { event: EventRequest, trip: TripBooking };
const BLOCKED = { cancelled: "cancelled", rejected: "rejected" }; // completed is blocked too, with its own message

const phoneKey = (v) => String(v || "").replace(/[^\d+]/g, "").replace(/^\+?20(?=1[0125]\d{8}$)/, "0");

const isOwnerOrStaff = (doc, kind, guest) => {
    if (!guest) return false;
    if (guest.role === "admin" || guest.role === "cashier") return true;
    if (doc.guest && String(doc.guest._id || doc.guest) === String(guest._id)) return true;
    const phone = kind === "event" ? doc.customerPhone : doc.phone;
    return !!phone && !!guest.phone && phoneKey(phone) === phoneKey(guest.phone);
};

// The booking's token and code, created now when an older booking has none (never replaced afterwards)
const ensureEntry = async (Model, id) => {
    let doc = await Model.findById(id).select("entryToken entryCode guest customerPhone phone");
    if (!doc) return null;
    for (let i = 0; i < 5 && (!doc.entryToken || !doc.entryCode); i += 1) {
        try {
            const entry = await freshEntry(EventRequest, TripBooking);
            await Model.updateOne({ _id: id, entryToken: { $exists: false } }, { $set: { entryToken: entry.entryToken, entryCode: entry.entryCode } });
        } catch (e) { if (!(e && e.code === 11000)) throw e; }
        doc = await Model.findById(id).select("entryToken entryCode guest customerPhone phone");
    }
    return doc;
};

// @route GET /api/entries/:kind/:id
const getMyEntry = async (req, res, next) => {
    try {
        const Model = KINDS[req.params.kind];
        if (!Model || !/^[0-9a-fA-F]{24}$/.test(String(req.params.id || ""))) return res.status(404).json({ success: false, message: "Not found" });
        const probe = await Model.findById(req.params.id).select("guest customerPhone phone");
        // the same answer for a missing booking and for somebody else's
        if (!probe || !isOwnerOrStaff(probe, req.params.kind, req.guest)) return res.status(404).json({ success: false, message: "Not found" });
        const doc = await ensureEntry(Model, probe._id);
        if (!doc || !doc.entryToken) return res.status(500).json({ success: false, message: "Could not create the code" });
        res.status(200).json({ success: true, data: { kind: req.params.kind, id: String(doc._id), token: doc.entryToken, code: doc.entryCode } });
    } catch (error) {
        next(error);
    }
};

const dayOf = (v) => { try { return v ? egyptDateOf(new Date(v)) : ""; } catch { return ""; } };

const summaryOf = (kind, d) => (kind === "event"
    ? {
        kind, eventKind: d.kind, id: String(d._id), bookingCode: d.bookingCode,
        name: d.customerName, phone: d.customerPhone,
        titleAr: (d.snapshot && d.snapshot.packageNameAr) || d.venueAr || "", titleEn: (d.snapshot && d.snapshot.packageNameEn) || d.venue || "",
        date: dayOf(d.eventDate), time: d.timeText || "", createdAt: d.createdAt,
        partySize: Number(d.guestCount) || 0, status: d.status, reason: d.rejectionReason || ""
    }
    : {
        kind, eventKind: "trip", id: String(d._id), bookingCode: d.bookingCode,
        name: [d.orgName, d.contactName].filter(Boolean).join(" - "), phone: d.phone,
        titleAr: d.offerTitleAr || d.offerTitle || "", titleEn: d.offerTitleEn || d.offerTitle || "",
        date: dayOf(d.tripDate), time: d.arrivalTime || "", createdAt: d.createdAt,
        partySize: (Number(d.studentsCount) || 0) + (Number(d.supervisorsCount) || 0), status: d.status, reason: ""
    });

// @route POST /api/entries/scan   body: { code }   (staff only, rate limited, code in the body)
const scanEntry = async (req, res, next) => {
    try {
        const typed = typeof req.body?.code === "string" ? req.body.code.trim() : "";
        const notFound = () => res.status(404).json({ success: false, message: "No booking found / لا يوجد حجز بهذا الكود" });
        const token = typed.replace(/\s/g, "");
        const isToken = TOKEN_SHAPE.test(token);
        const short = isToken ? "" : normalizeEntryCode(typed);
        if (!isToken && !short) return notFound();
        const query = isToken ? { entryToken: token } : { entryCode: short };

        let kind = "event";
        let doc = await EventRequest.findOne(query).lean();
        if (!doc) { kind = "trip"; doc = await TripBooking.findOne(query).lean(); }
        if (!doc) return notFound();
        const Model = KINDS[kind];
        const by = req.user || req.guest || {};

        let verdict = { allowed: true, blocked: "" };
        if (BLOCKED[doc.status]) verdict = { allowed: false, blocked: doc.status };
        else if (doc.status === "completed") verdict = { allowed: false, blocked: "completed" };

        // An allowed scan is appended to the log (append-only); a booking closed meanwhile is refused instead
        let scans = doc.entryScans || [];
        if (verdict.allowed) {
            const updated = await Model.findOneAndUpdate(
                { _id: doc._id, status: { $nin: ["cancelled", "rejected", "completed"] } },
                { $push: { entryScans: { at: new Date(), by: String(by._id || ""), byName: String(by.name || "").slice(0, 80) } } },
                { new: true }
            ).lean();
            if (updated) { doc = updated; scans = updated.entryScans || []; }
            else {
                doc = await Model.findById(doc._id).lean();
                verdict = { allowed: false, blocked: doc.status === "completed" ? "completed" : doc.status };
                scans = doc.entryScans || [];
            }
        }

        const summary = summaryOf(kind, doc);
        const today = egyptDateOf();
        res.status(200).json({
            success: true,
            data: {
                ...summary,
                allowed: verdict.allowed,
                blocked: verdict.blocked,
                entries: scans.length,
                overParty: summary.partySize > 0 && scans.length > summary.partySize,
                dateWarning: !!summary.date && summary.date !== today,
                today,
                recent: scans.slice(-10).reverse().map((s) => ({ at: s.at, byName: s.byName }))
            }
        });
    } catch (error) {
        next(error);
    }
};

module.exports = { getMyEntry, scanEntry, ensureEntry, isOwnerOrStaff, summaryOf };
