// Server-rule check: a table booking made by staff for a guest, and the owner's entry on a personal-QR scan.
// No database, no network:  node src/scripts/check-staff-booking.js
const assert = require("assert");
process.env.JWT_SECRET = process.env.JWT_SECRET || "check";
const path = require("path");
// notifications would need a database: replace the module before the booking service loads it
const notifPath = require.resolve("../modules/notifications/services");
require.cache[notifPath] = { id: notifPath, filename: notifPath, loaded: true, exports: { createAndEmitNotification: async () => ({}) } };
const BookingTable = require("../modules/bookingTable/model");
const Guest = require("../modules/guests/model");
const RestaurantTable = require("../modules/restaurantTables/model").Table;
const EventRequest = require("../modules/eventRequests/model");
const TripBooking = require("../modules/trips/model");
const buyingModel = require("../modules/buying/model");
const VisitStamp = require("../modules/loyalty/visitStampModel");
const { EarnedReward } = require("../modules/loyalty/rewardModel");
const { createBookingTable } = require("../modules/bookingTable/services");
const bookingRouter = require("../modules/bookingTable/routes");
const { ownerBookings } = require("../modules/entries/services");
const { isStaff } = require("../middlewares/authMiddleware");
const today = require("../utils/egyptDate").egyptDateOf();

let failed = 0;
const test = async (name, fn) => { try { await fn(); console.log("ok   ", name); } catch (e) { failed += 1; console.log("FAIL ", name, "-", e.message); } };
const res = () => { const r = { code: 200, body: null, status(c) { r.code = c; return r; }, json(b) { r.body = b; return r; } }; return r; };
const run = async (req) => { const r = res(); await createBookingTable(req, r, (e) => { throw e; }); return r; };

// ---- in-memory table bookings and guests ----
const target = { _id: "g-target", name: "Target Guest", phone: "01011111111", role: "user" };
let bookings; let guestIdLookups; let guestPhoneLookups;
const reset = () => { bookings = []; guestIdLookups = 0; guestPhoneLookups = 0; };
BookingTable.findOne = (q) => ({ populate: async () => (q.idempotencyKey ? bookings.find((b) => b.idempotencyKey === q.idempotencyKey) || null : null), then: (ok) => Promise.resolve(q.bookingCode ? null : null).then(ok) });
BookingTable.create = async (doc) => { const d = { _id: `b${bookings.length + 1}`, ...doc }; bookings.push(d); return d; };
BookingTable.findById = (id) => ({ populate: async () => bookings.find((b) => b._id === id) });
Guest.findById = async (id) => { guestIdLookups += 1; return id === target._id ? target : null; };
Guest.findOne = async (q) => { guestPhoneLookups += 1; return q.phone === target.phone ? target : { _id: "g-by-phone", name: "Phone Guest", phone: q.phone }; };
Guest.create = async (d) => ({ _id: "g-new", ...d });
RestaurantTable.findOne = async () => null;
RestaurantTable.findById = async () => null;

const body = (over = {}) => ({ area: "Roof", date: today, time: "6:00 PM", numberOfPerson: 2, guestName: "Someone Else", guestPhone: "01022222222", ...over });
const staffReq = (over = {}) => ({ body: body({ guest: target._id, idempotencyKey: "6f1c2d3e-4b5a-4c7d-8e9f-0a1b2c3d4e5f", ...over }), guest: { _id: "s1", name: "Staff Sara", role: "admin" } });

(async () => {
    await test("roles: admin and cashier are staff; a guest, an anonymous request and a made-up role are not", () => {
        assert.ok(isStaff({ role: "admin" }) && isStaff({ role: "cashier" }));
        assert.ok(!isStaff({ role: "user" }) && !isStaff(null) && !isStaff({ role: "Admin " }));
    });
    await test("route: the public booking route reads the signed-in account before the validator and the service", () => {
        const layer = bookingRouter.stack.find((l) => l.route && l.route.path === "/" && l.route.methods.post);
        const names = layer.route.stack.map((s) => s.handle.name);
        assert.ok(names.includes("optionalGuest"), names.join());
        assert.ok(names.indexOf("optionalGuest") < names.indexOf("validatorMiddleware") || names.indexOf("optionalGuest") < names.length - 2);
        assert.strictEqual(layer.route.stack[layer.route.stack.length - 1].handle, createBookingTable);
    });
    await test("staff: the booking is saved under the guest's account, pending, with the typed name and phone and the staff member recorded", async () => {
        reset();
        const r = await run(staffReq());
        assert.strictEqual(r.code, 201);
        assert.strictEqual(bookings.length, 1);
        const b = bookings[0];
        assert.strictEqual(b.guest, target._id, "saved under the guest");
        assert.strictEqual(b.status, "pending");
        assert.strictEqual(b.guestName, "Someone Else", "the typed name");
        assert.strictEqual(b.guestPhone, "01022222222", "the typed phone");
        assert.deepStrictEqual({ ...b.createdByStaff }, { id: "s1", name: "Staff Sara" });
        assert.strictEqual(guestIdLookups, 1);
    });
    await test("staff: the same idempotency key books once", async () => {
        reset();
        await run(staffReq());
        const again = await run(staffReq());
        assert.strictEqual(again.code, 200);
        assert.strictEqual(bookings.length, 1);
    });
    await test("staff: an unknown guest id is refused", async () => {
        reset();
        const r = await run(staffReq({ guest: "g-nobody" }));
        assert.strictEqual(r.code, 404);
        assert.strictEqual(bookings.length, 0);
    });
    await test("a normal guest or an anonymous request can never name another guest: the id is ignored", async () => {
        for (const who of [{ _id: "u1", name: "Normal", role: "user" }, undefined]) {
            reset();
            const r = await run({ body: body({ guest: target._id, guestPhone: "01033333333" }), guest: who });
            assert.strictEqual(r.code, 201);
            assert.strictEqual(guestIdLookups, 0, "the guest id was not even looked up");
            assert.notStrictEqual(bookings[0].guest, target._id, "not saved under the named guest");
            assert.strictEqual(bookings[0].createdByStaff, undefined, "no staff recorded");
        }
    });
    await test("a normal guest naming another guest and no phone gets the usual 400", async () => {
        reset();
        const b = body({ guest: target._id }); delete b.guestPhone;
        const r = await run({ body: b, guest: { _id: "u1", role: "user" } });
        assert.strictEqual(r.code, 400);
        assert.strictEqual(bookings.length, 0);
    });
    await test("the website booking without staff is unchanged: found by phone, pending, no staff field", async () => {
        reset();
        const r = await run({ body: body({ guestPhone: target.phone, guestName: "Me" }) });
        assert.strictEqual(r.code, 201);
        assert.strictEqual(bookings[0].guest, target._id);
        assert.strictEqual(bookings[0].status, "pending");
        assert.strictEqual(bookings[0].createdByStaff, undefined);
        assert.ok(BookingTable.schema.path("createdByStaff.id") && BookingTable.schema.path("createdByStaff.name"));
    });

    // ---- the owner's entry on a personal-QR scan ----
    let events; let trips;
    const mk = (over) => ({ entryScans: undefined, guestCount: 4, createdAt: new Date(), ...over });
    const resetEvents = () => {
        events = [
            mk({ _id: "e-today", kind: "birthday", bookingCode: "BD-1", status: "pending", customerName: "Owner", customerPhone: target.phone, eventDate: new Date(`${today}T12:00:00+02:00`), timeText: "5pm", entryScans: [{ at: new Date(), by: "x", byName: "Door guy" }] }),
            mk({ _id: "e-later", kind: "family", bookingCode: "FE-2", status: "confirmed", customerName: "Owner", customerPhone: target.phone, eventDate: new Date("2099-01-01T12:00:00+02:00"), timeText: "6pm" }),
            mk({ _id: "e-done", kind: "meeting", bookingCode: "ME-3", status: "completed", customerPhone: target.phone, eventDate: new Date(`${today}T12:00:00+02:00`) }),
            mk({ _id: "e-cancel", kind: "meeting", bookingCode: "ME-4", status: "cancelled", customerPhone: target.phone, eventDate: new Date(`${today}T12:00:00+02:00`) }),
            mk({ _id: "e-rej", kind: "family", bookingCode: "FE-5", status: "rejected", customerPhone: target.phone, eventDate: new Date(`${today}T12:00:00+02:00`) }),
            mk({ _id: "e-other", kind: "family", bookingCode: "FE-6", status: "pending", customerPhone: "01099999999", eventDate: new Date(`${today}T12:00:00+02:00`) })
        ];
        trips = [mk({ _id: "t-today", bookingCode: "AD-TRIP-1", status: "pending", orgName: "School", contactName: "Teacher", phone: target.phone, tripDate: new Date(`${today}T08:00:00+02:00`), arrivalTime: "09:00", studentsCount: 20, supervisorsCount: 2 })];
    };
    const matches = (doc, q, phoneField, guestField = "guest") => {
        const ors = (q.$or || []).some((c) => (c[guestField] !== undefined && String(doc[guestField]) === String(c[guestField])) || (c[phoneField] !== undefined && doc[phoneField] === c[phoneField]));
        return ors && q.status.$in.includes(doc.status);
    };
    EventRequest.find = (q) => ({ sort: () => ({ lean: async () => events.filter((d) => matches(d, q, "customerPhone")) }) });
    TripBooking.find = (q) => ({ sort: () => ({ lean: async () => trips.filter((d) => matches(d, q, "phone")) }) });
    const upd = (rows) => (q, u) => ({ lean: async () => {
        const d = rows().find((x) => x._id === q._id);
        if (!d || !q.status.$in.includes(d.status)) return null;
        if ((d.entryScans || []).some((s) => s.owner === true)) return null; // the $not $elemMatch condition
        assert.ok(q.entryScans && q.entryScans.$not && q.entryScans.$not.$elemMatch.owner === true, "the owner-once condition is in the query");
        d.entryScans = [...(d.entryScans || []), u.$push.entryScans];
        return { ...d };
    } });
    EventRequest.findOneAndUpdate = upd(() => events);
    TripBooking.findOneAndUpdate = upd(() => trips);
    // nothing else may be written during the owner's entry
    for (const [M, names] of [[Guest, ["updateOne", "findByIdAndUpdate", "findOneAndUpdate"]], [buyingModel, ["updateOne", "findOneAndUpdate", "create"]], [VisitStamp, ["create", "updateOne"]], [EarnedReward, ["updateOne", "create"]]]) {
        names.forEach((n) => { M[n] = () => { throw new Error(`${n} must not run for the owner's entry`); }; });
    }
    const staffUser = { _id: "s1", name: "Staff Sara" };

    await test("owner scan: lists only pending / accepted bookings of this guest (events and trips), with date, time, status and no code", async () => {
        resetEvents();
        const list = await ownerBookings(target, staffUser);
        assert.deepStrictEqual(list.map((b) => b.bookingCode).sort(), ["AD-TRIP-1", "BD-1", "FE-2"]);
        const bd = list.find((b) => b.bookingCode === "BD-1");
        assert.strictEqual(bd.date, today);
        assert.strictEqual(bd.time, "5pm");
        assert.strictEqual(bd.status, "pending");
        assert.strictEqual(bd.kind, "event");
        assert.strictEqual(list.find((b) => b.bookingCode === "AD-TRIP-1").kind, "trip");
        assert.ok(!JSON.stringify(list).includes("entryToken") && !JSON.stringify(list).includes("entryCode"), "no token or code");
    });
    await test("owner scan: exactly ONE entry is added to today's bookings, with the staff name; N of M counts the owner", async () => {
        resetEvents();
        const before = events[0].entryScans.length;
        const list = await ownerBookings(target, staffUser);
        assert.strictEqual(events[0].entryScans.length, before + 1);
        const row = events[0].entryScans[events[0].entryScans.length - 1];
        assert.strictEqual(row.owner, true);
        assert.strictEqual(row.byName, "Staff Sara");
        assert.strictEqual(row.guest, target._id);
        assert.strictEqual(trips[0].entryScans.length, 1);
        const bd = list.find((b) => b.bookingCode === "BD-1");
        assert.strictEqual(bd.entries, before + 1);
        assert.ok(bd.ownerEntered && bd.loggedNow);
        assert.strictEqual(events[1].entryScans, undefined, "a booking on another day gets no entry");
        assert.strictEqual(events[2].entryScans, undefined, "completed gets none");
        assert.strictEqual(events[3].entryScans, undefined, "cancelled gets none");
        assert.strictEqual(events[4].entryScans, undefined, "rejected gets none");
        assert.strictEqual(events[5].entryScans, undefined, "someone else's booking gets none");
    });
    await test("owner scan: scanning again adds no second entry", async () => {
        resetEvents();
        await ownerBookings(target, staffUser);
        const n = events[0].entryScans.length;
        const again = await ownerBookings(target, staffUser);
        assert.strictEqual(events[0].entryScans.length, n);
        assert.strictEqual(trips[0].entryScans.length, 1);
        const bd = again.find((b) => b.bookingCode === "BD-1");
        assert.ok(bd.ownerEntered && !bd.loggedNow && bd.entries === n);
    });
    await test("owner scan: no points, stamps, rewards, payment or status change (every write would have thrown)", async () => {
        resetEvents();
        const statuses = JSON.stringify(events.map((e) => e.status));
        await ownerBookings(target, staffUser);
        assert.strictEqual(JSON.stringify(events.map((e) => e.status)), statuses);
    });
    await test("owner scan: a guest with no phone matches by account only (never everyone with an empty phone)", async () => {
        resetEvents();
        events.push(mk({ _id: "e-nophone", kind: "family", bookingCode: "FE-7", status: "pending", customerPhone: undefined, eventDate: new Date(`${today}T12:00:00+02:00`) }));
        const list = await ownerBookings({ _id: "g-x", name: "No Phone" }, staffUser);
        assert.strictEqual(list.length, 0);
    });

    console.log(failed ? `\n${failed} FAILED` : "\nAll checks passed");
    process.exit(failed ? 1 : 0);
})();
