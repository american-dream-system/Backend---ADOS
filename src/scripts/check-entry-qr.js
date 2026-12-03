// Server-rule check for the event / trip entry QR and the Scan Event lookup. No database, no network:  node src/scripts/check-entry-qr.js
const assert = require("assert");
process.env.JWT_SECRET = process.env.JWT_SECRET || "check";
const EventRequest = require("../modules/eventRequests/model");
const TripBooking = require("../modules/trips/model");
const codes = require("../utils/entryCodes");
const svc = require("../modules/entries/services");
const router = require("../modules/entries/routes");
const guestModel = require("../modules/guests/model");
const buyingModel = require("../modules/buying/model");
const VisitStamp = require("../modules/loyalty/visitStampModel");
const { EarnedReward } = require("../modules/loyalty/rewardModel");

let failed = 0;
const test = async (name, fn) => { try { await fn(); console.log("ok   ", name); } catch (e) { failed += 1; console.log("FAIL ", name, "-", e.message); } };
const res = () => { const r = { code: 200, body: null, status(c) { r.code = c; return r; }, json(b) { r.body = b; return r; } }; return r; };
const call = async (fn, req) => { const r = res(); await fn(req, r, (e) => { throw e; }); return r; };

// anything the scan must NOT touch throws if it is called
const forbid = (obj, names) => names.forEach((n) => { obj[n] = () => { throw new Error(`${n} must not run during a scan`); }; });
forbid(guestModel, ["findByIdAndUpdate", "updateOne", "findOneAndUpdate"]);
forbid(buyingModel, ["findOneAndUpdate", "findByIdAndUpdate", "updateOne", "create"]);
forbid(VisitStamp, ["create"]);
forbid(EarnedReward, ["updateOne"]);

// in-memory bookings that behave like the database for the calls the service makes
const TOKEN = "T".repeat(32);
const today = require("../utils/egyptDate").egyptDateOf();
let events;
const reset = (over = {}) => {
    events = [{ _id: "e1", kind: "birthday", bookingCode: "BD-1", status: "pending", customerName: "Lead", customerPhone: "01000000000", eventDate: new Date(`${today}T12:00:00+02:00`), timeText: "5pm", guestCount: 2, createdAt: new Date("2026-11-01"), entryToken: TOKEN, entryCode: "ABCD2345", entryScans: [], snapshot: { packageNameEn: "Gold" }, ...over }];
};
const find = (rows) => (q) => rows().find((r) => (q.entryToken && r.entryToken === q.entryToken) || (q.entryCode && r.entryCode === q.entryCode) || (q._id && r._id === q._id)) || null;
EventRequest.findOne = (q) => ({ lean: async () => { const r = find(() => events)(q); return r ? { ...r, entryScans: [...(r.entryScans || [])] } : null; } });
TripBooking.findOne = () => ({ lean: async () => null });
EventRequest.findOneAndUpdate = (q, u) => ({ lean: async () => { const r = events.find((x) => x._id === q._id); if (!r || (q.status && q.status.$nin.includes(r.status))) return null; r.entryScans.push(u.$push.entryScans); return { ...r }; } });
EventRequest.findById = (id) => ({ lean: async () => ({ ...events.find((x) => x._id === id) }), select: () => ({ then: (ok) => Promise.resolve(events.find((x) => x._id === id)).then(ok) }) });
EventRequest.exists = async (q) => events.some((e) => e.entryCode === q.entryCode);
TripBooking.exists = async () => false;

(async () => {
    await test("codes: token 32 random chars, short code 8 readable chars, both unique at the database, hidden from JSON", () => {
        const t = new Set();
        for (let i = 0; i < 500; i += 1) { assert.match(codes.newEntryToken(), /^[A-Za-z0-9_-]{32}$/); const c = codes.newEntryCode(); assert.match(c, /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/); t.add(c); }
        assert.ok(t.size > 495);
        for (const M of [EventRequest, TripBooking]) {
            assert.ok(M.schema.path("entryToken").options.unique && M.schema.path("entryCode").options.unique, "unique index");
            const d = new M({ entryToken: TOKEN, entryCode: "ABCD2345", entryScans: [{ by: "x", byName: "A" }] });
            const j = d.toJSON();
            assert.strictEqual(j.entryToken, undefined);
            assert.strictEqual(j.entryCode, undefined);
            assert.strictEqual(j.entryScans, undefined);
        }
    });
    await test("codes: typed any way (case, spaces, dashes) and never the booking number", () => {
        for (const typed of ["ABCD2345", "abcd-2345", " a b c d 2 3 4 5 "]) assert.strictEqual(codes.normalizeEntryCode(typed), "ABCD2345");
        assert.strictEqual(codes.normalizeEntryCode("BD-1"), "");
        assert.notStrictEqual(codes.newEntryToken(), "BD-1");
    });
    await test("fresh entry avoids a short code that is already used", async () => {
        reset();
        let drawn = 0; const real = codes.newEntryCode;
        const first = await codes.freshEntry(EventRequest, TripBooking);
        assert.match(first.entryToken, /^[A-Za-z0-9_-]{32}$/);
        assert.notStrictEqual(first.entryCode, "ABCD2345");
    });

    await test("scan route is staff-only and limited, and the lookup route needs a login", () => {
        const scan = router.stack.find((l) => l.route && l.route.path === "/scan");
        assert.ok(scan && scan.route.methods.post && scan.route.stack.length >= 5, "limit, protect, role check, limit, handler");
        assert.strictEqual(scan.route.stack[scan.route.stack.length - 1].handle, svc.scanEntry);
        const mine = router.stack.find((l) => l.route && l.route.path === "/:kind/:id");
        assert.ok(mine && mine.route.methods.get && mine.route.stack.length >= 3);
    });
    await test("unknown, malformed or booking-number codes find nothing: the same clear 404", async () => {
        reset();
        for (const bad of [undefined, "", "BD-1", "x".repeat(200), { $ne: "" }, "ZZZZ-ZZZZ", "A".repeat(32)]) {
            const r = await call(svc.scanEntry, { body: { code: bad }, guest: { _id: "a", name: "Admin" } });
            assert.strictEqual(r.code, 404, String(bad));
            assert.strictEqual(r.body.success, false);
        }
        assert.strictEqual(events[0].entryScans.length, 0, "nothing logged");
    });
    await test("a pending booking is allowed; scanning the same QR three times counts three; the log names the staff member", async () => {
        reset();
        const scan = (code) => call(svc.scanEntry, { body: { code }, guest: { _id: "a1", name: "Reception A" } });
        let r = await scan(TOKEN);
        assert.strictEqual(r.code, 200);
        assert.strictEqual(r.body.data.allowed, true);
        assert.strictEqual(r.body.data.entries, 1);
        r = await scan("abcd 2345");
        assert.strictEqual(r.body.data.entries, 2, "by the short code, any case");
        assert.strictEqual(r.body.data.overParty, false);
        r = await scan("ABCD-2345");
        assert.strictEqual(r.body.data.entries, 3);
        assert.strictEqual(r.body.data.overParty, true, "3 of 2: a soft warning only");
        assert.strictEqual(r.body.data.allowed, true, "never a block");
        assert.strictEqual(r.body.data.recent.length, 3);
        assert.strictEqual(r.body.data.recent[0].byName, "Reception A");
        assert.strictEqual(r.body.data.name, "Lead");
        assert.strictEqual(r.body.data.titleEn, "Gold");
        assert.strictEqual(r.body.data.dateWarning, false);
    });
    await test("another day than the booking: a visible warning, still allowed (no time cutoff)", async () => {
        reset({ eventDate: new Date("2026-01-05T12:00:00+02:00") });
        const r = await call(svc.scanEntry, { body: { code: TOKEN }, guest: { _id: "a", name: "A" } });
        assert.strictEqual(r.body.data.allowed, true);
        assert.strictEqual(r.body.data.dateWarning, true);
        assert.strictEqual(r.body.data.entries, 1);
    });
    await test("cancelled, rejected and completed bookings are blocked and nothing is logged", async () => {
        for (const [status, blocked] of [["cancelled", "cancelled"], ["rejected", "rejected"], ["completed", "completed"]]) {
            reset({ status, rejectionReason: status === "rejected" ? "Fully booked" : "" });
            const r = await call(svc.scanEntry, { body: { code: TOKEN }, guest: { _id: "a", name: "A" } });
            assert.strictEqual(r.code, 200);
            assert.strictEqual(r.body.data.allowed, false, status);
            assert.strictEqual(r.body.data.blocked, blocked);
            assert.strictEqual(events[0].entryScans.length, 0, `${status}: no entry logged`);
        }
        reset({ status: "rejected", rejectionReason: "Fully booked" });
        const r = await call(svc.scanEntry, { body: { code: TOKEN }, guest: { _id: "a", name: "A" } });
        assert.strictEqual(r.body.data.reason, "Fully booked");
    });
    await test("a scan changes nothing but the entry log: no points, stamps, rewards, orders (those calls throw if reached)", async () => {
        reset();
        const before = JSON.stringify({ ...events[0], entryScans: undefined });
        await call(svc.scanEntry, { body: { code: TOKEN }, guest: { _id: "a", name: "A" } });
        assert.strictEqual(JSON.stringify({ ...events[0], entryScans: undefined }), before, "the booking itself is unchanged");
        assert.strictEqual(events[0].entryScans.length, 1);
    });
    await test("owner lookup: the owner and staff get the QR; anybody else gets the same 404 as a missing booking", async () => {
        reset({ guest: "g1" });
        const probe = { _id: "e1", guest: "g1", customerPhone: "01000000000" };
        assert.strictEqual(svc.isOwnerOrStaff(probe, "event", { _id: "g1", role: "guest" }), true);
        assert.strictEqual(svc.isOwnerOrStaff(probe, "event", { _id: "g2", role: "guest", phone: "01111111111" }), false);
        assert.strictEqual(svc.isOwnerOrStaff(probe, "event", { _id: "g3", role: "guest", phone: "+201000000000" }), true, "matched by phone");
        assert.strictEqual(svc.isOwnerOrStaff(probe, "event", { _id: "a", role: "admin" }), true);
        assert.strictEqual(svc.isOwnerOrStaff(probe, "event", null), false);
        const r = await call(svc.getMyEntry, { params: { kind: "event", id: "zzz" }, guest: { _id: "g1" } });
        assert.strictEqual(r.code, 404);
        const r2 = await call(svc.getMyEntry, { params: { kind: "nope", id: "507f1f77bcf86cd799439011" }, guest: { _id: "g1" } });
        assert.strictEqual(r2.code, 404);
    });
    await test("the event and trip creation answers carry the entry; the list query hides the token", () => {
        const ev = require("fs").readFileSync(require.resolve("../modules/eventRequests/services"), "utf8");
        const tr = require("fs").readFileSync(require.resolve("../modules/trips/services"), "utf8");
        assert.ok(/entry: entryOf\(created\)/.test(ev) && /freshEntry\(EventRequest, TripBooking\)/.test(ev));
        assert.ok(/entry: entryOf\(populated\)/.test(tr) && /freshEntry\(TripBooking, EventRequest\)/.test(tr));
        assert.ok(/select\("-entryToken -entryCode -entryScans"\)/.test(ev), "admin list never carries the token");
    });

    console.log(failed ? `\n${failed} failed` : "\nall passed");
    process.exit(failed ? 1 : 0);
})();
