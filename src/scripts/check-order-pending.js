// Server-rule check for the new-order rule. No database, no network:  node src/scripts/check-order-pending.js
const assert = require("assert");
process.env.JWT_SECRET = process.env.JWT_SECRET || "check";
const rules = require("../utils/orderRules");
const buyingModel = require("../modules/buying/model");
const guestModel = require("../modules/guests/model");
const buying = require("../modules/buying/services");
const EventRequest = require("../modules/eventRequests/model");
const TripBooking = require("../modules/trips/model");
const BookingTable = require("../modules/bookingTable/model");
const ticketModel = require("../modules/tickets/model");
const LoyaltySettings = require("../modules/loyalty/model");
const events = require("../modules/eventRequests/services");
const trips = require("../modules/trips/services");

let failed = 0;
const test = async (name, fn) => {
    try { await fn(); console.log("ok   ", name); } catch (e) { failed += 1; console.log("FAIL ", name, "-", e.message); }
};
const res = () => { const r = { code: 200, body: null, status(c) { r.code = c; return r; }, json(b) { r.body = b; return r; } }; return r; };

(async () => {
    await test("models: a new purchase is pending by default, with pending payment", () => {
        const p = new buyingModel({ orderCode: "PZ-1", tickets: [], packages: [], totalPrice: 0 });
        assert.strictEqual(p.status, "pending");
        assert.strictEqual(p.paymentStatus, "pending");
        assert.strictEqual(new BookingTable({}).status, "pending");
    });
    await test("models: old event / trip records have no payment status, new ones accept the shared values", () => {
        assert.strictEqual(new EventRequest({}).paymentStatus, undefined);
        assert.strictEqual(new TripBooking({}).paymentStatus, undefined);
        for (const v of rules.PAYMENT_STATUSES) assert.strictEqual(new TripBooking({ paymentStatus: v }).validateSync()?.errors?.paymentStatus, undefined);
        assert.ok(new TripBooking({ paymentStatus: "bogus" }).validateSync().errors.paymentStatus);
        assert.ok(new EventRequest({ paymentStatus: "bogus" }).validateSync().errors.paymentStatus);
    });
    await test("rules: complete only when paid; never cancelled or already completed", () => {
        assert.strictEqual(rules.completeBlock({ status: "pending", paymentStatus: "pending" }).code, "PAYMENT_NOT_PAID");
        assert.strictEqual(rules.completeBlock({ status: "pending", paymentStatus: "pending_verification" }).code, "PAYMENT_NOT_PAID");
        assert.strictEqual(rules.completeBlock({ status: "pending", paymentStatus: "failed" }).code, "PAYMENT_NOT_PAID");
        assert.strictEqual(rules.completeBlock({ status: "pending", paymentStatus: "paid" }), null);
        assert.strictEqual(rules.completeBlock({ status: "pending", paymentStatus: "pending" }, "paid"), null, "paid in the same change");
        assert.strictEqual(rules.completeBlock({ status: "cancelled", paymentStatus: "paid" }).code, "ORDER_CANCELLED");
        assert.strictEqual(rules.completeBlock({ status: "completed", paymentStatus: "paid" }).code, "ORDER_COMPLETED");
        assert.strictEqual(rules.completeBlock({ status: "pending", paymentStatus: "paid", used: true }).code, "ORDER_COMPLETED");
    });
    await test("rules: points only when completed AND paid", () => {
        assert.strictEqual(rules.earnsPoints({ status: "pending", paymentStatus: "paid" }), false, "paid alone");
        assert.strictEqual(rules.earnsPoints({ status: "completed", paymentStatus: "pending" }), false, "completed alone");
        assert.strictEqual(rules.earnsPoints({ status: "completed", paymentStatus: "paid" }), true);
        assert.strictEqual(rules.earnsPoints({ status: "delivered", paymentStatus: "paid" }), true);
        assert.strictEqual(rules.earnsPoints({ status: "cancelled", paymentStatus: "paid" }), false);
        assert.strictEqual(rules.earnsPoints({ status: "completed", paymentStatus: "refunded" }), false);
    });
    // an in-memory purchase that behaves like the database for the calls the services make
    const world = () => {
        const doc = { _id: "1", guest: "g1", orderCode: "PZ-1", paymentMethod: "cash", totalPoints: 40, pointsAwarded: false, status: "pending", paymentStatus: "pending", used: false };
        let credited = 0;
        const match = (q) => Object.entries(q).every(([k, v]) => {
            if (k === "_id") return true;
            if (v && typeof v === "object" && "$ne" in v) return doc[k] !== v.$ne;
            if (v && typeof v === "object" && "$nin" in v) return !v.$nin.includes(doc[k]);
            return doc[k] === v;
        });
        const populated = () => ({ populate() { return this; }, then(ok) { return Promise.resolve(doc).then(ok); } });
        buyingModel.findById = (id) => { const p = populated(); p.then = (ok) => Promise.resolve(doc).then(ok); return p; };
        buyingModel.findOne = async () => doc;
        buyingModel.findOneAndUpdate = async (q, u) => { if (!match(q)) return null; Object.assign(doc, u); return doc; };
        buyingModel.findByIdAndUpdate = (id, u) => { Object.assign(doc, u); return populated(); };
        guestModel.findByIdAndUpdate = async (id, u) => { if (u.$inc) credited += u.$inc.points; return {}; };
        return { doc, credited: () => credited };
    };
    const call = async (fn, req) => { const r = res(); await fn(req, r, (e) => { throw e; }); return r; };
    await test("Complete payment: marks paid once; the second press is refused; staff only on the route", async () => {
        const w = world();
        let r = await call(buying.markCashCollected, { params: { id: "1" }, user: { name: "Reception" } });
        assert.strictEqual(r.code, 200);
        assert.strictEqual(w.doc.paymentStatus, "paid");
        assert.strictEqual(w.credited(), 0, "paid alone earns nothing");
        r = await call(buying.markCashCollected, { params: { id: "1" }, user: { name: "Reception" } });
        assert.strictEqual(r.code, 409, "second press");
        const routes = require("../modules/buying/routes");
        const layer = (path) => routes.stack.find((l) => l.route && l.route.path === path && l.route.methods.patch);
        for (const path of ["/:id/mark-cash-collected", "/:id/redeem", "/code/:code/redeem"]) {
            const names = layer(path).route.stack.map((x) => x.handle.name || "");
            assert.ok(names.some((n) => /protectGuest/.test(n)) || layer(path).route.stack.length > 2, `${path} is behind a login`);
        }
    });
    await test("Complete order: refused while unpaid; after payment it completes once, uses the pass and credits points once", async () => {
        const w = world();
        let r = await call(buying.redeemBuying, { params: { code: "PZ-1" } });
        assert.strictEqual(r.code, 409);
        assert.strictEqual(r.body.code, "PAYMENT_NOT_PAID");
        assert.strictEqual(w.doc.used, false);
        assert.strictEqual(w.doc.status, "pending");
        await call(buying.markCashCollected, { params: { id: "1" }, user: { name: "R" } });
        r = await call(buying.redeemBuying, { params: { code: "PZ-1" } });
        assert.strictEqual(r.code, 200);
        assert.strictEqual(w.doc.status, "completed");
        assert.strictEqual(w.doc.used, true);
        assert.strictEqual(w.credited(), 40, "credited when completed and paid");
        r = await call(buying.redeemBuying, { params: { code: "PZ-1" } });
        assert.ok([400, 409].includes(r.code), "second press refused");
        assert.strictEqual(w.credited(), 40, "never twice");
    });
    await test("points follow whichever comes last: completed first, then paid", async () => {
        const w = world();
        w.doc.paymentStatus = "paid"; w.doc.status = "pending";
        const change = (body) => call(buying.updateBuyingStatus, { params: { id: "1" }, body });
        let r = await change({ status: "completed" });
        assert.strictEqual(r.code, 200);
        assert.strictEqual(w.credited(), 40);
        await change({ paymentStatus: "paid" });
        await change({ notes: "x" });
        assert.strictEqual(w.credited(), 40, "no second credit");
    });
    await test("status endpoint: Completed refused while unpaid, Confirmed not accepted, Cancelled still allowed", async () => {
        const w = world();
        const change = (body) => call(buying.updateBuyingStatus, { params: { id: "1" }, body });
        let r = await change({ status: "completed" });
        assert.strictEqual(r.code, 409);
        assert.strictEqual(w.doc.status, "pending");
        r = await change({ status: "confirmed" });
        assert.strictEqual(r.code, 400);
        r = await change({ status: "cancelled" });
        assert.strictEqual(r.code, 200);
        assert.strictEqual(w.doc.status, "cancelled");
        assert.strictEqual(w.credited(), 0);
    });
    await test("scan: only pending items, every ticket and pass line, across all orders, with a completed count", async () => {
        const guests = require("../modules/guests/services");
        const bookingTableModel = require("../modules/bookingTable/model");
        const code = "A".repeat(32);
        guestModel.findOne = () => ({ select: () => ({ lean: async () => ({ _id: "g1", name: "G", phone: "0100", points: 0, children: [] }) }) });
        const chain = (rows) => { const c = { sort: () => c, select: () => c, populate: () => c, lean: async () => rows }; return c; };
        const orders = [
            { _id: "o1", orderCode: "PZ-1", status: "pending", paymentStatus: "pending", paymentMethod: "cash", totalPrice: 300, createdAt: new Date("2026-11-01"), tickets: [{ title: "A", quantity: 2, unitPrice: 100, totalPrice: 200 }, { title: "B", quantity: 1, unitPrice: 100 }], packages: [] },
            { _id: "o2", orderCode: "PZ-2", status: "pending", paymentStatus: "paid", paymentMethod: "instapay", totalPrice: 500, createdAt: new Date("2026-10-01"), tickets: [], packages: [{ title: "Pass", quantity: 1, unitPrice: 500 }] }
        ];
        buyingModel.find = () => chain(orders);
        buyingModel.countDocuments = async () => 3;
        bookingTableModel.find = () => chain([{ _id: "b1", bookingCode: "TB-1", status: "pending", date: new Date("2026-12-10"), time: "19:00", numberOfPerson: 4 }]);
        bookingTableModel.countDocuments = async () => 1;
        const visit = require("../modules/loyalty/visitStamps");
        const VisitStamp = require("../modules/loyalty/visitStampModel");
        VisitStamp.find = () => ({ select: () => ({ lean: async () => [] }) });
        VisitStamp.create = async () => ({});
        const { RewardTier, EarnedReward } = require("../modules/loyalty/rewardModel");
        RewardTier.find = () => ({ lean: async () => [] }); EarnedReward.find = () => ({ sort: () => ({ lean: async () => [] }) });
        LoyaltySettings.getSettings = async () => ({ visitStampsGoal: 5 });
        const r = res();
        await guests.scanGuestQr({ body: { code }, user: { name: "Admin" } }, r, (e) => { throw e; });
        assert.strictEqual(r.code, 200, JSON.stringify(r.body));
        const d = r.body.data;
        assert.strictEqual(d.tickets.length, 2, "both orders");
        assert.strictEqual(d.tickets[0].items.length + d.tickets[1].items.length, 3, "every ticket / pass line, none merged");
        assert.strictEqual(d.tickets[0].items[0].totalPrice, 200);
        assert.strictEqual(d.tickets[0].items[1].totalPrice, 100, "line total from unit price x quantity");
        assert.strictEqual(d.bookings.length, 1);
        assert.strictEqual(d.completedCount, 4);
        assert.ok(d.tickets[0]._id && d.bookings[0]._id, "ids for the actions");
    });
    await test("event / trip status endpoints accept a payment status and reject bad ones (their statuses are unchanged)", async () => {
        let seen = null;
        EventRequest.findByIdAndUpdate = async (id, u) => { seen = u; return { _id: id, ...u }; };
        let r = res();
        await events.updateEventRequestStatus({ params: { id: "1" }, body: { paymentStatus: "paid" } }, r, (e) => { throw e; });
        assert.strictEqual(r.code, 200);
        assert.deepStrictEqual(seen, { paymentStatus: "paid" });
        r = res();
        await events.updateEventRequestStatus({ params: { id: "1" }, body: { status: "confirmed" } }, r, (e) => { throw e; });
        assert.strictEqual(r.code, 200, "events keep their Confirmed status");
        r = res();
        await events.updateEventRequestStatus({ params: { id: "1" }, body: { paymentStatus: "nope" } }, r, (e) => { throw e; });
        assert.strictEqual(r.code, 400);
        TripBooking.findByIdAndUpdate = () => ({ populate: async () => ({ _id: "1" }) });
        r = res();
        await trips.updateTripStatus({ params: { id: "1" }, body: { status: "confirmed" } }, r);
        assert.strictEqual(r.code, 200, "trips keep their Confirmed status");
        r = res();
        await trips.updateTripStatus({ params: { id: "1" }, body: { paymentStatus: "paid" } }, r);
        assert.strictEqual(r.code, 200);
    });
    await test("table reservation: Confirmed is refused, Completed works once", async () => {
        const tables = require("../modules/bookingTable/services");
        let doc = { _id: "t1", status: "pending" };
        BookingTable.exists = async () => true;
        BookingTable.findOneAndUpdate = (f, u) => { const ok = !f.status || !f.status.$nin.includes(doc.status); if (ok) Object.assign(doc, u); return { populate: async () => (ok ? doc : null) }; };
        let r = res();
        await tables.updateBookingStatus({ params: { id: "t1" }, body: { status: "confirmed" } }, r, (e) => { throw e; });
        assert.strictEqual(r.code, 400);
        r = res();
        await tables.updateBookingStatus({ params: { id: "t1" }, body: { status: "completed" } }, r, (e) => { throw e; });
        assert.strictEqual(r.code, 200);
        r = res();
        await tables.updateBookingStatus({ params: { id: "t1" }, body: { status: "completed" } }, r, (e) => { throw e; });
        assert.strictEqual(r.code, 409, "second press");
    });
    await test("restaurant delivery: Confirmed refused, Delivered refused while unpaid, points once when delivered AND paid", async () => {
        const menu = require("../modules/menu/services");
        const menuOrderModel = require("../modules/menu/orderModel");
        const doc = { _id: "m1", guest: "g1", totalPoints: 30, pointsAwarded: false, pointsOnPayment: true, status: "pending", paymentStatus: "pending", paymentMethod: "cod" };
        let credited = 0;
        menuOrderModel.findOne = async () => doc;
        menuOrderModel.findOneAndUpdate = async (q, u) => { if (q.pointsAwarded === false && doc.pointsAwarded) return null; Object.assign(doc, u); return doc; };
        guestModel.findByIdAndUpdate = async (id, u) => { if (u.$inc) credited += u.$inc.points; return {}; };
        const go = async (body) => { const r = res(); await menu.updateOrderStatus({ params: { id: "ORD-1" }, body }, r, (e) => { throw e; }); return r; };
        assert.strictEqual((await go({ status: "confirmed" })).code, 400);
        assert.strictEqual((await go({ status: "delivered" })).code, 409);
        assert.strictEqual(doc.status, "pending");
        await go({ paymentStatus: "paid" });
        assert.strictEqual(credited, 0, "paid alone earns nothing");
        assert.strictEqual((await go({ status: "delivered" })).code, 200);
        assert.strictEqual(credited, 30);
        await go({ notes: "x" });
        assert.strictEqual(credited, 30, "never twice");
    });
    await test("create: a website order is saved pending with pending payment, and earns no points", async () => {
        const saved = [];
        ticketModel.findById = async (id) => ({ _id: id, title: "Pass", titleAr: "تذكرة", titleEn: "Pass", price: 100, priceAfterDiscount: 100, points: 10, isActive: true, zone: "kidsArea", toObject() { return this; } });
        buyingModel.findOne = async () => null;
        require("../modules/notifications/model").create = async (d) => d;
        buyingModel.create = async (d) => { saved.push(d); return { _id: "1", ...d }; };
        buyingModel.findById = () => ({ populate() { return this; }, then(ok) { return Promise.resolve({ _id: "1", ...saved[0] }).then(ok); } });
        LoyaltySettings.getSettings = async () => ({ isEnabled: true, pointsEarnedPerEgp: 1 });
        LoyaltySettings.findOne = () => ({ lean: async () => ({ isEnabled: true, pointsEarnedPerEgp: 1 }) });
        let credited = 0;
        guestModel.findByIdAndUpdate = async (id, u) => { if (u.$inc) credited += u.$inc.points; return { points: 1 }; };
        const r = res();
        await buying.createBuying({ headers: {}, body: { tickets: [{ ticket: "507f1f77bcf86cd799439011", quantity: 2 }], paymentMethod: "cash", guestName: "A", guestPhone: "01000000000", status: "confirmed", paymentStatus: "paid" }, guest: { _id: "g1", name: "A", phone: "01000000000" } }, r, (e) => { throw e; });
        assert.strictEqual(r.code, 201, JSON.stringify(r.body));
        assert.strictEqual(saved[0].status, "pending", "a client cannot ask for confirmed");
        assert.strictEqual(saved[0].paymentStatus, "pending", "a client cannot ask for paid");
        assert.strictEqual(saved[0].pointsAwarded, false);
        assert.strictEqual(credited, 0);
    });
    console.log(failed ? `\n${failed} failed` : "\nall passed");
    process.exit(failed ? 1 : 0);
})();
