const mongoose = require("mongoose");
const crypto = require("crypto");
const { egyptDateOf } = require("../../utils/egyptDate");
const guestModel = require("./model");
const { withChildAges } = require("../../utils/childRules");
const buyingModel = require("../buying/model");
const tripModel = require("../trips/model");
const eventModel = require("../events/model");
const bookingTableModel = require("../bookingTable/model");
const { ownerBookings } = require("../entries/services");
const eventRequestModel = require("../eventRequests/model");
const menuOrderModel = require("../menu/orderModel");

// ==========================================
// GUEST MANAGEMENT CRUD SERVICES
// ==========================================

// @desc create guest
// @route POST /api/guests
// @access Private
const { titlePair } = require("../../utils/bilingualSnapshot");
const { offerSnapshot } = require("../../utils/offerSnapshot");
const { normalizePhone } = require("../../utils/accountRules");
const LoyaltySettings = require("../loyalty/model");
const { stampDays, recordScanStamp, syncEarnedRewards } = require("../loyalty/visitStamps");

// Only these fields can be written through the admin create/edit routes. Role, points, blocking and tokens never can.
const pick = (body) => {
    const out = {};
    for (const k of ["name", "phone", "age", "gender", "isVip", "children"]) {
        if (body && body[k] !== undefined) out[k] = body[k];
    }
    if (typeof out.name === "string") out.name = out.name.trim();
    if (out.phone !== undefined) out.phone = normalizePhone(out.phone);
    if (out.age !== undefined) out.age = String(out.age).trim();
    return out;
};

const createGuest = async (req, res, next) => {
    try {
        const guest = await guestModel.create(pick(req.body));
        if (!guest) {
            return res.status(400).json({ success: false, message: "فشل إنشاء الضيف" });
        }
        res.status(201).json({ success: true, message: "تم إنشاء الضيف بنجاح", data: guest });
    } catch (error) {
        next(error);
    }
};

// @desc get all guests
// @route GET /api/guests
// @access Private
const getAllGuests = async (req, res, next) => {
    try {
        const guests = await guestModel.find();
        res.status(200).json({ success: true, count: guests.length, data: guests });
    } catch (error) {
        next(error);
    }
};

// @desc get guest by id
// @route GET /api/guests/:id
// @access Private
const getGuestById = async (req, res, next) => {
    try {
        const { id } = req.params;
        const guest = await guestModel.findById(id);
        if (!guest) {
            return res.status(404).json({ success: false, message: "الضيف غير موجود" });
        }
        res.status(200).json({ success: true, data: guest });
    } catch (error) {
        next(error);
    }
};

// @desc update guest
// @route PUT /api/guests/:id
// @access Private
const updateGuest = async (req, res, next) => {
    try {
        const { id } = req.params;
        const guest = await guestModel.findByIdAndUpdate(id, { $set: pick(req.body) }, { new: true, runValidators: true });
        if (!guest) {
            return res.status(404).json({ success: false, message: "الضيف غير موجود للتعديل" });
        }
        res.status(200).json({ success: true, message: "تم تحديث بيانات الضيف بنجاح", data: guest });
    } catch (error) {
        next(error);
    }
};

// @desc delete guest
// @route DELETE /api/guests/:id
// @access Private
const deleteGuest = async (req, res, next) => {
    try {
        const { id } = req.params;
        const guest = await guestModel.findByIdAndDelete(id);
        if (!guest) {
            return res.status(404).json({ success: false, message: "الضيف غير موجود للحذف" });
        }
        res.status(200).json({ success: true, message: "تم حذف الضيف بنجاح" });
    } catch (error) {
        next(error);
    }
};

// @desc Block a guest: required reason, all sessions end now
// @route PATCH /api/guests/:id/block   body: { reason }
// @access Admin only
const blockGuest = async (req, res, next) => {
    try {
        const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
        if (reason.length < 3 || reason.length > 300) {
            return res.status(400).json({ success: false, message: "سبب الإيقاف مطلوب (3 إلى 300 حرف) / A reason is required (3 to 300 characters)" });
        }
        if (String(req.params.id) === String(req.guest._id)) {
            return res.status(400).json({ success: false, message: "لا يمكنك إيقاف حسابك / You cannot block your own account" });
        }
        const target = await guestModel.findById(req.params.id).select("role");
        if (!target) return res.status(404).json({ success: false, message: "الضيف غير موجود" });
        if (target.role === "admin") {
            return res.status(400).json({ success: false, message: "لا يمكن إيقاف حساب مدير / An admin account cannot be blocked" });
        }
        const guest = await guestModel.findByIdAndUpdate(
            target._id,
            { $set: { isBlocked: true, blockReason: reason, blockedAt: new Date(), blockedBy: req.guest._id }, $unset: { refreshToken: 1 } },
            { new: true }
        );
        res.status(200).json({ success: true, message: "تم إيقاف الضيف / Guest blocked", data: guest });
    } catch (error) {
        next(error);
    }
};

// @desc Reactivate a blocked guest
// @route PATCH /api/guests/:id/unblock
// @access Admin only
const unblockGuest = async (req, res, next) => {
    try {
        const guest = await guestModel.findByIdAndUpdate(
            req.params.id,
            { $set: { isBlocked: false }, $unset: { blockReason: 1, blockedAt: 1, blockedBy: 1 } },
            { new: true }
        );
        if (!guest) return res.status(404).json({ success: false, message: "الضيف غير موجود" });
        res.status(200).json({ success: true, message: "تم تفعيل الضيف / Guest reactivated", data: guest });
    } catch (error) {
        next(error);
    }
};

// ==========================================
// GUEST FULL DOSSIER & TRANSACTIONS HISTORY
// ==========================================

// Matches a stored phone in any Egyptian format (01012345678, +201012345678, 201012345678, 1012345678, with spaces or dashes)
// by the last 10 digits, so older bookings saved with a different format still belong to the guest.
const phoneMatcher = (value) => {
    const raw = String(value === undefined || value === null ? "" : value).trim();
    const digits = raw.replace(/\D/g, "");
    if (!/^(?:20)?0?1[0125]\d{8}$/.test(digits)) return raw;
    const sep = "[^0-9]*";
    const tail = digits.slice(-10).split("").join(sep);
    return { $regex: new RegExp("^" + sep + "(?:20)?" + sep + "0?" + sep + tail + sep + "$") };
};

// @desc Get complete guest dossier with all bookings, purchases, orders & financial ledger
// @route GET /api/guests/:id/full-history
// @route GET /api/guests/:id/history
// @route GET /api/guests/full-history?phone=...
// @access Private / Admin
const getGuestFullHistory = async (req, res, next) => {
    try {
        const rawTarget = req.params.id || req.query.id || req.query.guestId || req.query.phone || req.query.search || "";
        const target = typeof rawTarget === "string" ? rawTarget.trim() : String(rawTarget);

        if (!target) {
            return res.status(400).json({
                success: false,
                message: "يرجى تحديد معرف الضيف (ID) أو رقم هاتفه"
            });
        }

        const isMongoId = mongoose.Types.ObjectId.isValid(target) && target.length === 24;
        let guest = null;

        if (isMongoId) {
            guest = await guestModel.findById(target).lean();
        }

        if (!guest) {
            guest = await guestModel.findOne({
                $or: [
                    { phone: phoneMatcher(target) },
                    { email: target.toLowerCase() }
                ]
            }).lean();
        }

        if (guest) withChildAges(guest);

        // Determine identifiers for querying relations
        const guestId = guest ? guest._id : (isMongoId ? new mongoose.Types.ObjectId(target) : null);
        const guestPhone = guest ? guest.phone : (target.match(/^[0-9+]+$/) ? target : null);

        // Build search conditions for each module
        const buyingFilter = [];
        const tripFilter = [];
        const eventFilter = [];
        const tableFilter = [];
        const orderFilter = [];
        const requestFilter = [];

        if (guestId) {
            buyingFilter.push({ guest: guestId });
            tripFilter.push({ guest: guestId });
            eventFilter.push({ guest: guestId });
            tableFilter.push({ guest: guestId });
            orderFilter.push({ guest: guestId }, { user: guestId });
            requestFilter.push({ guest: guestId });
        }

        if (guestPhone) {
            const pm = phoneMatcher(guestPhone);
            buyingFilter.push({ guestPhone: pm });
            tripFilter.push({ phone: pm });
            eventFilter.push({ contactPhone: pm });
            tableFilter.push({ guestPhone: pm });
            orderFilter.push({ customerPhone: pm });
            requestFilter.push({ customerPhone: pm });
        }

        // If no valid identifier exists to search collections
        if (buyingFilter.length === 0 && tripFilter.length === 0 && eventFilter.length === 0 && tableFilter.length === 0 && orderFilter.length === 0) {
            return res.status(404).json({
                success: false,
                message: "المعرف غير صالح ولم يتم العثور على أي ضيف مطابق"
            });
        }

        // Fetch all 5 modules in parallel
        const [purchases, trips, events, tables, menuOrders, eventRequests] = await Promise.all([
            buyingModel.find({ $or: buyingFilter })
                .populate("tickets.ticket")
                .populate("packages.package")
                .sort({ createdAt: -1 })
                .lean(),
            tripModel.find({ $or: tripFilter })
                .select("-entryToken -entryCode -entryScans")
                .sort({ createdAt: -1 })
                .lean(),
            eventModel.find({ $or: eventFilter })
                .sort({ createdAt: -1 })
                .lean(),
            bookingTableModel.find({ $or: tableFilter })
                .sort({ createdAt: -1 })
                .lean(),
            menuOrderModel.find({ $or: orderFilter })
                .sort({ createdAt: -1 })
                .lean(),
            // Booking requests from the Birthday, Family and Meetings pages (never payable: shown here with code and status)
            requestFilter.length ? eventRequestModel.find({ $or: requestFilter }).select("-entryToken -entryCode -entryScans").sort({ createdAt: -1 }).lean() : []
        ]);

        // Check if guest or any transaction exists
        if (!guest && purchases.length === 0 && trips.length === 0 && events.length === 0 && tables.length === 0 && menuOrders.length === 0 && eventRequests.length === 0) {
            return res.status(404).json({
                success: false,
                message: "لم يتم العثور على أي بيانات أو معاملات مسجلة لهذا الضيف أو رقم الهاتف"
            });
        }

        // Detect guest name if unregistered customer with orders
        const detectedName = guest?.name ||
            purchases[0]?.guestName ||
            events[0]?.contactName ||
            trips[0]?.contactName ||
            menuOrders[0]?.customerName ||
            tables[0]?.guestName ||
            "ضيف غير مسجل";

        const guestProfile = guest ? {
            _id: guest._id,
            name: guest.name,
            phone: guest.phone,
            email: guest.email || null,
            age: guest.age || null,
            gender: guest.gender || null,
            role: guest.role || "guest",
            points: Number(guest.points) || 0,
            children: guest.children || [],
            isRegistered: true,
            createdAt: guest.createdAt,
            updatedAt: guest.updatedAt
        } : {
            _id: null,
            name: detectedName,
            phone: guestPhone,
            email: null,
            age: "غير محدد",
            gender: "غير محدد",
            role: "guest",
            points: 0,
            children: [],
            isRegistered: false,
            createdAt: purchases[0]?.createdAt || trips[0]?.createdAt || events[0]?.createdAt || menuOrders[0]?.createdAt || new Date()
        };

        // Financial calculations
        const totalPurchasesAmount = purchases.reduce((sum, p) => sum + (Number(p.totalPrice) || 0), 0);
        const totalTripsAmount = trips.reduce((sum, t) => sum + (Number(t.totalPrice) || 0), 0);
        const totalEventsAmount = events.reduce((sum, e) => sum + (Number(e.totalPrice) || 0), 0);
        const totalRestaurantAmount = menuOrders.reduce((sum, m) => sum + (Number(m.totalAmount) || 0), 0);
        const totalSpent = Number((totalPurchasesAmount + totalTripsAmount + totalEventsAmount + totalRestaurantAmount).toFixed(2));

        // Build normalized chronological ledger / timeline
        const timeline = [];

        // Name of an ordered item in one language: the snapshot saved with the order first, then the live
        // ticket / package, then the stored title (older orders)
        const itemName = (it, docKey, isAr, fallback) => {
            const snap = isAr ? it.titleAr : it.titleEn;
            if (snap) return snap;
            const live = it[docKey] && typeof it[docKey] === 'object' ? titlePair(it[docKey]) : null;
            const liveName = live && (isAr ? live.ar : live.en);
            return liveName || it.title || fallback;
        };

        // 1. Passes & Packages purchases
        purchases.forEach(p => {
            const ticketNames = (p.tickets || []).map(t => `${t.title || t.ticket?.title || 'تذكرة'} (x${t.quantity || 1})`).join('، ');
            const packageNames = (p.packages || []).map(pkg => `${pkg.title || pkg.package?.title || 'باقة'} (x${pkg.quantity || 1})`).join('، ');
            const itemsSummary = [ticketNames, packageNames].filter(Boolean).join(' + ') || 'شراء تذاكر / باقات';

            const summaryIn = (isAr) => {
                const fmt = (list, key, fb) => (list || []).map(i => `${itemName(i, key, isAr, fb)} (x${i.quantity || 1})`).join(isAr ? '، ' : ', ');
                return [fmt(p.tickets, 'ticket', isAr ? 'تذكرة' : 'Ticket'), fmt(p.packages, 'package', isAr ? 'باقة' : 'Package')].filter(Boolean).join(' + ') || (isAr ? 'شراء تذاكر / باقات' : 'Tickets / packages purchase');
            };
            timeline.push({
                id: p._id,
                category: "passes",
                categoryAr: "شراء باقات وتذاكر PlayZone",
                categoryEn: "PlayZone Passes & Packages",
                code: p.orderCode,
                date: p.createdAt,
                amount: Number(p.totalPrice) || 0,
                currency: "EGP",
                status: p.status || "confirmed",
                paymentMethod: p.paymentMethod || "cash",
                paymentStatus: p.paymentStatus || "pending",
                title: itemsSummary,
                titleAr: summaryIn(true),
                titleEn: summaryIn(false),
                description: `طلب تذاكر وباقات برقم ${p.orderCode} بمبلغ ${p.totalPrice} ج.م`,
                descriptionEn: `Tickets & packages order ${p.orderCode} for ${p.totalPrice} EGP`,
                raw: p
            });
        });

        // 2. School / Organization Trips
        trips.forEach(t => {
            timeline.push({
                id: t._id,
                category: "trips",
                categoryAr: "حجز رحلة مدرسية / مجموعة",
                categoryEn: "School & Group Trip Booking",
                code: t.bookingCode,
                date: t.createdAt,
                tripDate: t.tripDate,
                amount: Number(t.totalPrice) || 0,
                currency: t.currency || "EGP",
                status: t.status || "quote_generated",
                paymentMethod: "N/A",
                paymentStatus: t.status === "confirmed" ? "paid" : "pending",
                title: `${t.orgName || 'مدرسة/جهة'} — ${t.offerTitle || 'رحلة مدرسية'}`,
                titleAr: `${t.orgName || 'مدرسة/جهة'} — ${t.offerTitleAr || t.offerTitle || 'رحلة مدرسية'}`,
                titleEn: `${t.orgName || 'School / group'} — ${t.offerTitleEn || t.offerTitle || 'School trip'}`,
                description: `${t.studentsCount || 0} طالب + ${t.supervisorsCount || 0} مشرفين | تاريخ الرحلة: ${t.tripDate ? new Date(t.tripDate).toLocaleDateString('ar-EG') : 'غير محدد'}`,
                descriptionEn: `${t.studentsCount || 0} students + ${t.supervisorsCount || 0} supervisors | Trip date: ${t.tripDate ? new Date(t.tripDate).toLocaleDateString('en-US') : 'not set'}`,
                raw: t
            });
        });

        // 3. Events & Birthday Hall Bookings
        events.forEach(e => {
            const celebrantText = e.birthdayDetails?.celebrantName ? ` (عيد ميلاد: ${e.birthdayDetails.celebrantName})` : '';
            timeline.push({
                id: e._id,
                category: "events",
                categoryAr: "حجز قاعة / حفل عيد ميلاد",
                categoryEn: "Events & Celebration Hall Booking",
                code: e.bookingCode,
                date: e.createdAt,
                eventDate: e.eventDate,
                amount: Number(e.totalPrice) || 0,
                currency: "EGP",
                status: e.status || "inquiry",
                paymentMethod: e.depositProof ? "receipt_uploaded" : "N/A",
                paymentStatus: e.paymentStatus || "unpaid",
                title: `${e.spaceTitle || e.space || 'قاعة احتفالات'}${celebrantText}`,
                titleAr: `${e.spaceTitleAr || e.spaceTitle || e.space || 'قاعة احتفالات'}${celebrantText}`,
                titleEn: `${e.spaceTitleEn || e.spaceTitle || e.space || 'Celebration hall'}${e.birthdayDetails?.celebrantName ? ` (birthday: ${e.birthdayDetails.celebrantName})` : ''}`,
                description: `${e.totalGuests || 0} فرد | الفترة: ${e.session || 'مسائية'} (${e.sessionTime || ''})`,
                descriptionEn: `${e.totalGuests || 0} guests | Session: ${e.session || 'evening'} (${e.sessionTime || ''})`,
                raw: e
            });
        });

        // 3b. Event booking requests (Birthday / Family / Meetings): code and status as the server holds them
        const REQUEST_KINDS = {
            birthday: ["طلب حفل عيد ميلاد", "Birthday party request"],
            family: ["طلب مناسبة عائلية", "Family event request"],
            meeting: ["طلب اجتماع / فعالية", "Meeting / event request"],
        };
        const REQUEST_STATUS = {
            pending: ["قيد الانتظار", "Pending"],
            confirmed: ["مؤكد", "Confirmed"],
            completed: ["مكتمل", "Completed"],
            cancelled: ["ملغي", "Cancelled"],
            rejected: ["مرفوض", "Rejected"],
        };
        eventRequests.forEach(r => {
            const kind = REQUEST_KINDS[r.kind] || REQUEST_KINDS.birthday;
            const st = REQUEST_STATUS[r.status] || REQUEST_STATUS.pending;
            const day = r.eventDate ? new Date(r.eventDate).toISOString().slice(0, 10) : "";
            timeline.push({
                id: r._id,
                category: "events",
                categoryAr: kind[0],
                categoryEn: kind[1],
                code: r.bookingCode,
                date: r.createdAt,
                eventDate: r.eventDate,
                amount: r.priceMode === "on_request" ? 0 : Number(r.totalPrice) || 0,
                isRequest: true,
                priceOnRequest: r.priceMode === "on_request",
                currency: "EGP",
                status: r.status,
                paymentMethod: "N/A",
                paymentStatus: "N/A",
                title: `${kind[0]} ${r.bookingCode} - ${st[0]}`,
                titleAr: `${kind[0]} ${r.bookingCode} - ${st[0]}`,
                titleEn: `${kind[1]} ${r.bookingCode} - ${st[1]}`,
                description: `${day}${r.guestCount ? ` | ${r.guestCount} فرد` : ""}${r.status === "rejected" && r.rejectionReason ? ` | ${r.rejectionReason}` : ""}`,
                descriptionEn: `${day}${r.guestCount ? ` | ${r.guestCount} guests` : ""}${r.status === "rejected" && r.rejectionReason ? ` | ${r.rejectionReason}` : ""}`,
                raw: r
            });
        });

        // 4. Restaurant Table Bookings
        tables.forEach(tbl => {
            timeline.push({
                id: tbl._id,
                category: "tables",
                categoryAr: "حجز طاولة مطعم",
                categoryEn: "Restaurant Table Reservation",
                code: tbl.bookingCode || `TB-${tbl._id.toString().slice(-6).toUpperCase()}`,
                date: tbl.createdAt,
                reservationDate: tbl.date,
                amount: 0,
                currency: "EGP",
                status: tbl.status || "pending",
                paymentMethod: "on_arrival",
                paymentStatus: "N/A",
                title: `طاولة في منطقة: ${tbl.area || 'المطعم'}`,
                titleAr: `طاولة في منطقة: ${tbl.area || 'المطعم'}`,
                titleEn: `Table in area: ${tbl.area || 'Restaurant'}`,
                description: `عدد الأفراد: ${tbl.numberOfPerson || 1} فرد | الساعة: ${tbl.time || 'غير محدد'}`,
                descriptionEn: `Guests: ${tbl.numberOfPerson || 1} | Time: ${tbl.time || 'not set'}`,
                raw: tbl
            });
        });

        // 5. Restaurant Orders & Food Delivery
        menuOrders.forEach(m => {
            const itemsSummary = (m.items || []).map(i => `${i.nameAr || i.nameEn || 'وجبة'} (x${i.quantity || 1})`).join('، ') || 'طلب وجبات مطعم';
            const itemsSummaryEn = (m.items || []).map(i => `${i.nameEn || i.nameAr || 'Meal'} (x${i.quantity || 1})`).join(', ') || 'Restaurant order';
            timeline.push({
                id: m._id,
                category: "restaurant",
                categoryAr: "طلب وجبات مطعم ودليفري",
                categoryEn: "Restaurant Food & Delivery Order",
                code: m.orderCode,
                date: m.createdAt,
                amount: Number(m.totalAmount) || 0,
                currency: "EGP",
                status: m.status || "pending",
                paymentMethod: m.paymentMethod || "cod",
                paymentStatus: m.paymentStatus || "pending",
                title: `${m.orderType === 'delivery' ? 'توصيل للمنزل' : 'وجبات مطعم'}: ${itemsSummary.slice(0, 50)}${itemsSummary.length > 50 ? '...' : ''}`,
                titleAr: `${m.orderType === 'delivery' ? 'توصيل للمنزل' : 'وجبات مطعم'}: ${itemsSummary.slice(0, 50)}${itemsSummary.length > 50 ? '...' : ''}`,
                titleEn: `${m.orderType === 'delivery' ? 'Home delivery' : 'Restaurant meals'}: ${itemsSummaryEn.slice(0, 50)}${itemsSummaryEn.length > 50 ? '...' : ''}`,
                description: `العنوان: ${m.deliveryAddress || 'داخل المطعم'} | الإجمالي: ${m.totalAmount} ج.م`,
                descriptionEn: `Address: ${m.deliveryAddress || 'In the restaurant'} | Total: ${m.totalAmount} EGP`,
                raw: m
            });
        });

        // Sort timeline chronologically (latest first)
        timeline.sort((a, b) => new Date(b.date) - new Date(a.date));

        // Consolidated Summary
        const summary = {
            totalSpent,
            totalTransactionsCount: timeline.length,
            purchases: {
                count: purchases.length,
                totalAmount: Number(totalPurchasesAmount.toFixed(2))
            },
            trips: {
                count: trips.length,
                totalAmount: Number(totalTripsAmount.toFixed(2))
            },
            events: {
                count: events.length + eventRequests.length,
                totalAmount: Number(totalEventsAmount.toFixed(2))
            },
            tableReservations: {
                count: tables.length
            },
            restaurantOrders: {
                count: menuOrders.length,
                totalAmount: Number(totalRestaurantAmount.toFixed(2))
            },
            pointsBalance: guestProfile.points,
            firstActivityDate: timeline.length > 0 ? timeline[timeline.length - 1].date : null,
            lastActivityDate: timeline.length > 0 ? timeline[0].date : null
        };

        // Loyalty card: ONE stamp per Egypt calendar day, from redeemed passes and staff scans together; and the rewards earned
        let visitStamps = null;
        try {
            const days = await stampDays({ _id: guestId, phone: guestPhone });
            const settings = await LoyaltySettings.getSettings();
            const earned = await syncEarnedRewards(guest ? guest._id : null, days.length);
            visitStamps = { count: days.length, days, goal: settings.visitStampsGoal || 5, earned };
        } catch (stampErr) {
            visitStamps = null; // the card falls back to the history; the rest of the dossier is unaffected
        }

        res.status(200).json({
            success: true,
            message: "تم جلب ملف الضيف الشامل وسجل المعاملات بنجاح",
            data: {
                guest: guestProfile,
                summary,
                visitStamps,
                timeline,
                purchases,
                trips,
                events,
                eventRequests,
                tableReservations: tables,
                restaurantOrders: menuOrders
            }
        });
    } catch (error) {
        next(error);
    }
};

// @desc Get all guests with aggregated metrics & spending summaries (for Admin)
// @route GET /api/guests/summary
// @access Private / Admin
const getAllGuestsSummary = async (req, res, next) => {
    try {
        const guests = await guestModel.find().lean();
        const guestIds = guests.map(g => g._id);
        const guestPhones = guests.map(g => g.phone).filter(Boolean);

        const [purchasesAgg, tripsAgg, eventsAgg, ordersAgg] = await Promise.all([
            buyingModel.aggregate([
                { $match: { $or: [{ guest: { $in: guestIds } }, { guestPhone: { $in: guestPhones } }] } },
                { $group: { _id: "$guestPhone", total: { $sum: "$totalPrice" }, count: { $sum: 1 }, guestId: { $first: "$guest" } } }
            ]),
            tripModel.aggregate([
                { $match: { $or: [{ guest: { $in: guestIds } }, { phone: { $in: guestPhones } }] } },
                { $group: { _id: "$phone", total: { $sum: "$totalPrice" }, count: { $sum: 1 }, guestId: { $first: "$guest" } } }
            ]),
            eventModel.aggregate([
                { $match: { $or: [{ guest: { $in: guestIds } }, { contactPhone: { $in: guestPhones } }] } },
                { $group: { _id: "$contactPhone", total: { $sum: "$totalPrice" }, count: { $sum: 1 }, guestId: { $first: "$guest" } } }
            ]),
            menuOrderModel.aggregate([
                { $match: { $or: [{ guest: { $in: guestIds } }, { customerPhone: { $in: guestPhones } }] } },
                { $group: { _id: "$customerPhone", total: { $sum: "$totalAmount" }, count: { $sum: 1 }, guestId: { $first: "$guest" } } }
            ])
        ]);

        const statsMap = {};
        const addStats = (arr) => {
            arr.forEach(item => {
                const key = item._id || (item.guestId ? String(item.guestId) : null);
                if (!key) return;
                if (!statsMap[key]) {
                    statsMap[key] = { totalSpent: 0, totalCount: 0 };
                }
                statsMap[key].totalSpent += item.total || 0;
                statsMap[key].totalCount += item.count || 0;
            });
        };

        addStats(purchasesAgg);
        addStats(tripsAgg);
        addStats(eventsAgg);
        addStats(ordersAgg);

        const enrichedGuests = guests.map(g => {
            const phoneStats = statsMap[g.phone] || { totalSpent: 0, totalCount: 0 };
            const idStats = statsMap[String(g._id)] || { totalSpent: 0, totalCount: 0 };
            const totalSpent = Number((phoneStats.totalSpent + idStats.totalSpent).toFixed(2));
            const totalCount = phoneStats.totalCount + idStats.totalCount;

            return {
                ...g,
                totalSpent,
                totalTransactionsCount: totalCount
            };
        });

        // VIP guests first, then by totalSpent descending
        enrichedGuests.sort((a, b) => (Number(!!b.isVip) - Number(!!a.isVip)) || (b.totalSpent - a.totalSpent));

        res.status(200).json({
            success: true,
            count: enrichedGuests.length,
            data: enrichedGuests
        });
    } catch (error) {
        next(error);
    }
};

// ==========================================
// GUEST QR (personal code shown on the profile, scanned by staff)
// ==========================================

const QR_SHAPE = /^[A-Za-z0-9_-]{32}$/;
const newQrCode = () => crypto.randomBytes(24).toString("base64url"); // 32 characters, 192 random bits

// The short personal code: 8 characters from an alphabet without look-alikes (no 0 O 1 I L), shown as ABCD-EFGH.
// Staff may type it with any case, spaces or dashes; the stored value is the plain 8 characters.
const SHORT_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const SHORT_SHAPE = /^[A-HJKM-NP-Z2-9]{8}$/;
const newShortCode = () => {
    let out = "";
    while (out.length < 8) {
        const b = crypto.randomBytes(1)[0];
        if (b < 248) out += SHORT_ALPHABET[b % SHORT_ALPHABET.length]; // 248 = 8 x 31: no modulo bias
    }
    return out;
};
// What a staff member typed (or a scan read) -> the stored short code, or "" when it is not one
const normalizeShortCode = (raw) => {
    const plain = String(raw || "").replace(/[\s-]/g, "").toUpperCase();
    return SHORT_SHAPE.test(plain) ? plain : "";
};

// @desc The signed-in guest's own QR code, created on first use (existing guests get theirs here too)
// @route GET /api/guests/me/qr
// @access Private (the token decides whose code it is; nothing in the request names a guest)
const getMyQr = async (req, res, next) => {
    try {
        const me = await guestModel.findById(req.guest._id).select("qrCode shortCode name").lean();
        if (!me) return res.status(404).json({ success: false, message: "Account not found" });
        let code = me.qrCode;
        for (let attempt = 0; !code && attempt < 5; attempt += 1) {
            try {
                // only fills a missing code, so two parallel requests end with the same stored value
                await guestModel.updateOne({ _id: me._id, qrCode: { $exists: false } }, { $set: { qrCode: newQrCode() } });
                const again = await guestModel.findById(me._id).select("qrCode").lean();
                code = again && again.qrCode;
            } catch (err) {
                if (!(err && err.code === 11000)) throw err; // a (practically impossible) duplicate: draw again
            }
        }
        if (!code) return res.status(500).json({ success: false, message: "Could not create the code" });
        // The short code is created the first time it is needed (existing guests get theirs here), never replaced afterwards
        let shortCode = me.shortCode;
        for (let attempt = 0; !shortCode && attempt < 8; attempt += 1) {
            try {
                await guestModel.updateOne({ _id: me._id, shortCode: { $exists: false } }, { $set: { shortCode: newShortCode() } });
                const again = await guestModel.findById(me._id).select("shortCode").lean();
                shortCode = again && again.shortCode;
            } catch (err) {
                if (!(err && err.code === 11000)) throw err; // that short code belongs to someone else: draw another
            }
        }
        if (!shortCode) return res.status(500).json({ success: false, message: "Could not create the code" });
        res.status(200).json({ success: true, data: { code, shortCode, name: me.name } });
    } catch (error) {
        next(error);
    }
};

// @desc Staff scan: who owns this code, that guest's bookings and tickets for today, and today's visit stamp (the only thing it writes)
// @route POST /api/guests/scan   body: { code }
// @access Admin only, rate limited. An unknown or malformed code gets the same not-found answer, so the endpoint
//         never reveals whether a guest exists.
const scanGuestQr = async (req, res, next) => {
    try {
        const typed = typeof req.body?.code === "string" ? req.body.code.trim() : "";
        const notFound = () => res.status(404).json({ success: false, message: "Code not found / الكود غير موجود" });
        // The long personal code (what the QR holds, case-sensitive) or the short readable one (any case, spaces or dashes)
        const longCode = typed.replace(/\s/g, "");
        const short = QR_SHAPE.test(longCode) ? "" : normalizeShortCode(typed);
        if (!QR_SHAPE.test(longCode) && !short) return notFound();
        const guest = await guestModel.findOne(short ? { shortCode: short } : { qrCode: longCode }).select("name phone email points isVip isBlocked children").lean();
        if (!guest) return notFound();

        // "today" in Egypt time
        const today = egyptDateOf();
        const start = new Date(`${today}T00:00:00+02:00`);
        const end = new Date(start.getTime() + 24 * 60 * 60 * 1000 + 60 * 60 * 1000); // slack for summer time, trimmed below
        const sameDay = (d) => d && egyptDateOf(new Date(d)) === today;

        // Everything of this guest that is still pending, across ALL their orders (any date): Play Zone orders (every ticket
        // and pass line) and table reservations. Completed ones are only counted; cancelled ones are not shown.
        const owner = { $or: [{ guest: guest._id }, { guestPhone: guest.phone }] };
        const [purchases, tables, completedPurchases, completedTables] = await Promise.all([
            buyingModel.find({ ...owner, status: "pending" })
                .sort({ createdAt: -1 })
                .select("orderCode status paymentMethod paymentStatus used totalPrice tickets packages createdAt")
                .populate({ path: "tickets.ticket", select: "image thumb age ageAr features featuresAr price" })
                .populate({ path: "packages.package", select: "image age ageAr features featuresAr featuresEn price" })
                .lean(),
            bookingTableModel.find({ $or: [{ guest: guest._id }, { guestPhone: guest.phone }], status: "pending" })
                .sort({ date: 1, time: 1 })
                .select("bookingCode status date time area tableNameEn tableNameAr numberOfPerson adults children highChair guestName")
                .lean(),
            buyingModel.countDocuments({ ...owner, status: "completed" }),
            bookingTableModel.countDocuments({ $or: [{ guest: guest._id }, { guestPhone: guest.phone }], status: "completed" })
        ]);

        const lineOf = (kind, l, ref) => {
            const qty = Number(l.quantity) || 1;
            const unit = Number(l.unitPrice) || 0;
            return {
                kind,
                title: l.title || l.name, titleAr: l.titleAr || "", titleEn: l.titleEn || "",
                quantity: qty, unitPrice: unit, totalPrice: Number(l.totalPrice) || unit * qty,
                offer: offerSnapshot(ref)
            };
        };
        const tickets = purchases.map((p) => ({
            _id: p._id,
            orderCode: p.orderCode,
            status: p.status,
            paymentMethod: p.paymentMethod,
            paymentStatus: p.paymentStatus,
            used: !!p.used,
            total: p.totalPrice,
            date: egyptDateOf(new Date(p.createdAt)),
            items: [
                ...(p.tickets || []).map((t) => lineOf("ticket", t, t.ticket)),
                ...(p.packages || []).map((k) => lineOf("package", k, k.package))
            ]
        }));
        const bookings = tables.map((b) => ({
            _id: b._id,
            bookingCode: b.bookingCode,
            status: b.status,
            date: egyptDateOf(new Date(b.date)),
            isToday: sameDay(b.date),
            time: b.time,
            area: b.area,
            tableEn: b.tableNameEn || "",
            tableAr: b.tableNameAr || "",
            people: b.numberOfPerson,
            adults: b.adults,
            children: b.children,
            highChair: !!b.highChair,
            guestName: b.guestName || ""
        }));

        // The guest's open event and trip bookings; one entry for the owner is logged on a booking whose day is today
        let eventBookings = [];
        try {
            eventBookings = await ownerBookings(guest, req.user || req.guest || {});
        } catch (e) { console.error("[scanGuestQr] event bookings:", e.message); }

        // The scan earns today's visit stamp (one per guest per Egypt day, atomic); a repeat scan the same day counts nothing
        const stamp = await recordScanStamp(guest, { by: (req.user && req.user.name) || (req.guest && req.guest.name) || "Admin" });
        let goal = 5;
        let rewards = [];
        try { goal = (await LoyaltySettings.getSettings()).visitStampsGoal || 5; } catch (e) { /* default */ }
        try { rewards = await syncEarnedRewards(guest._id, stamp.count); } catch (e) { /* rewards are shown on the next scan */ }

        res.status(200).json({
            success: true,
            data: {
                stamp: { ...stamp, goal },
                rewards,
                guest: {
                    _id: guest._id,
                    name: guest.name, phone: guest.phone, email: guest.email || "", points: guest.points || 0,
                    isVip: !!guest.isVip, isBlocked: !!guest.isBlocked,
                    children: (guest.children || []).map((c) => ({ name: c.name, age: c.age, dob: c.dob || "" }))
                },
                today,
                tickets,
                bookings,
                eventBookings,
                completedCount: completedPurchases + completedTables
            }
        });
    } catch (error) {
        next(error);
    }
};

// ==========================================
// FAVORITES (kind + id only, the guest's own list, token only)
// ==========================================

const FAV_KINDS = ["dish", "ticket", "package", "zone", "featured"];
const FAV_MAX = 200;
const FAV_ID = /^[A-Za-z0-9_-]{1,64}$/;

// @route GET /api/guests/me/favorites
const getMyFavorites = async (req, res, next) => {
    try {
        const me = await guestModel.findById(req.guest._id).select("favorites").lean();
        res.status(200).json({ success: true, data: { favorites: (me && me.favorites) || [] } });
    } catch (error) {
        next(error);
    }
};

// @route PUT /api/guests/me/favorites   body: { kind, itemId, favorite: true | false }
// Idempotent: adding what is there, or removing what is not, changes nothing and succeeds. The list belongs to the
// signed-in guest (the token); no guest id is read from the request.
const setMyFavorite = async (req, res, next) => {
    try {
        const { kind, itemId, favorite } = req.body || {};
        if (!FAV_KINDS.includes(kind) || typeof itemId !== "string" || !FAV_ID.test(itemId) || typeof favorite !== "boolean") {
            return res.status(400).json({ success: false, message: "Invalid favorite" });
        }
        const _id = req.guest._id;
        if (favorite) {
            await guestModel.updateOne(
                { _id, favorites: { $not: { $elemMatch: { kind, itemId } } }, [`favorites.${FAV_MAX - 1}`]: { $exists: false } },
                { $push: { favorites: { kind, itemId } } }
            );
        } else {
            await guestModel.updateOne({ _id }, { $pull: { favorites: { kind, itemId } } });
        }
        const me = await guestModel.findById(_id).select("favorites").lean();
        const list = (me && me.favorites) || [];
        const has = list.some((f) => f.kind === kind && f.itemId === itemId);
        if (favorite && !has) return res.status(400).json({ success: false, message: `You can save up to ${FAV_MAX} favorites` });
        res.status(200).json({ success: true, data: { favorites: list } });
    } catch (error) {
        next(error);
    }
};

module.exports = {
    getMyFavorites,
    setMyFavorite,
    getMyQr,
    scanGuestQr,
    newShortCode,
    normalizeShortCode,
    createGuest,
    getAllGuests,
    getGuestById,
    updateGuest,
    deleteGuest,
    getGuestFullHistory,
    getAllGuestsSummary,
    blockGuest,
    unblockGuest
};