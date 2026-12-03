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
    await test("rules: pending / cancelled cannot be redeemed, confirmed can", () => {
        assert.strictEqual(rules.redeemBlock({ status: "pending" }).code, "ORDER_PENDING");
        assert.strictEqual(rules.redeemBlock({ status: "cancelled" }).code, "ORDER_CANCELLED");
        assert.strictEqual(rules.redeemBlock({ status: "confirmed", paymentStatus: "pending" }), null);
        assert.strictEqual(rules.redeemBlock({ status: "confirmed", paymentStatus: "paid" }), null);
    });
    await test("rules: points only when confirmed or paid, never when dead", () => {
        assert.strictEqual(rules.earnsPoints({ status: "pending", paymentStatus: "pending" }), false);
        assert.strictEqual(rules.earnsPoints({ status: "pending", paymentStatus: "pending_verification" }), false);
        assert.strictEqual(rules.earnsPoints({ status: "confirmed", paymentStatus: "pending" }), true);
        assert.strictEqual(rules.earnsPoints({ status: "pending", paymentStatus: "paid" }), true);
        assert.strictEqual(rules.earnsPoints({ status: "cancelled", paymentStatus: "paid" }), false);
        assert.strictEqual(rules.earnsPoints({ status: "confirmed", paymentStatus: "failed" }), false);
        assert.strictEqual(rules.earnsPoints({ status: "confirmed", paymentStatus: "refunded" }), false);
    });
    await test("redeem: a pending order answers 409 and is not marked used", async () => {
        const doc = { _id: "1", orderCode: "PZ-1", status: "pending", paymentStatus: "pending", used: false, saved: false, async save() { this.saved = true; } };
        buyingModel.findById = async () => doc;
        buyingModel.findOne = async () => doc;
        const r = res();
        await buying.redeemBuying({ params: { code: "PZ-1" } }, r, (e) => { throw e; });
        assert.strictEqual(r.code, 409);
        assert.strictEqual(r.body.code, "ORDER_PENDING");
        assert.strictEqual(doc.used, false);
        assert.strictEqual(doc.saved, false);
    });
    await test("status change: points are credited once, when confirmed, and not again", async () => {
        let credited = 0;
        const doc = { _id: "1", guest: "g1", paymentMethod: "cash", totalPoints: 40, pointsAwarded: false, status: "pending", paymentStatus: "pending" };
        const apply = (u) => Object.assign(doc, u);
        const populated = () => ({ populate() { return this; }, then(ok) { return Promise.resolve(doc).then(ok); } });
        buyingModel.findByIdAndUpdate = (id, u) => { if (u && u.status !== undefined || u && u.paymentStatus !== undefined) apply(u); return populated(); };
        buyingModel.findById = async () => doc;
        buyingModel.findOneAndUpdate = async (q, u) => { if (q.pointsAwarded && q.pointsAwarded.$ne === true && doc.pointsAwarded) return null; if (q.paymentMethod === "points") return null; apply(u); return doc; };
        guestModel.findByIdAndUpdate = async (id, u) => { if (u.$inc) credited += u.$inc.points; return {}; };
        const change = async (body) => { const r = res(); await buying.updateBuyingStatus({ params: { id: "1" }, body }, r, (e) => { throw e; }); return r; };
        await change({ notes: "just a note" });
        assert.strictEqual(credited, 0, "a pending order earns nothing");
        await change({ status: "confirmed" });
        assert.strictEqual(credited, 40, "confirmed earns once");
        await change({ paymentStatus: "paid" });
        await change({ status: "confirmed" });
        assert.strictEqual(credited, 40, "no second credit");
    });
    await test("event / trip status endpoints accept a payment status and reject bad ones", async () => {
        let seen = null;
        EventRequest.findByIdAndUpdate = async (id, u) => { seen = u; return { _id: id, ...u }; };
        let r = res();
        await events.updateEventRequestStatus({ params: { id: "1" }, body: { paymentStatus: "paid" } }, r, (e) => { throw e; });
        assert.strictEqual(r.code, 200);
        assert.deepStrictEqual(seen, { paymentStatus: "paid" });
        r = res();
        await events.updateEventRequestStatus({ params: { id: "1" }, body: { paymentStatus: "nope" } }, r, (e) => { throw e; });
        assert.strictEqual(r.code, 400);
        r = res();
        await events.updateEventRequestStatus({ params: { id: "1" }, body: {} }, r, (e) => { throw e; });
        assert.strictEqual(r.code, 400);
        TripBooking.findByIdAndUpdate = () => ({ populate: async () => ({ _id: "1" }) });
        r = res();
        await trips.updateTripStatus({ params: { id: "1" }, body: { paymentStatus: "nope" } }, r);
        assert.strictEqual(r.code, 400);
        r = res();
        await trips.updateTripStatus({ params: { id: "1" }, body: { paymentStatus: "paid" } }, r);
        assert.strictEqual(r.code, 200);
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
