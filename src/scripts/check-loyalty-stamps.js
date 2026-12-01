// Server-rule check for the visit stamps and the admin-defined rewards. No database, no network:  node src/scripts/check-loyalty-stamps.js
const assert = require("assert");
process.env.JWT_SECRET = process.env.JWT_SECRET || "check";
const buyingModel = require("../modules/buying/model");
const VisitStamp = require("../modules/loyalty/visitStampModel");
const { RewardTier, EarnedReward } = require("../modules/loyalty/rewardModel");
const stamps = require("../modules/loyalty/visitStamps");
const rewards = require("../modules/loyalty/rewards");
const router = require("../modules/loyalty/routes");

let failed = 0;
const test = async (name, fn) => {
    try { await fn(); console.log("ok   ", name); } catch (e) { failed += 1; console.log("FAIL ", name, "-", e.message); }
};
const chain = (rows) => ({ select: () => ({ lean: async () => rows }), sort: () => ({ lean: async () => rows }), lean: async () => rows });

// in-memory stand-ins that behave like the database: the unique (guest, day) key rejects a second stamp with E11000
let scanRows = [];
let passRows = [];
const resetDb = () => { scanRows = []; passRows = []; };
VisitStamp.find = (q) => chain(scanRows.filter((r) => String(r.guest) === String(q.guest)));
VisitStamp.create = async (doc) => {
    await new Promise((r) => setTimeout(r, Math.random() * 5)); // scans overlap in time
    if (scanRows.some((r) => String(r.guest) === String(doc.guest) && r.day === doc.day)) { const e = new Error("dup"); e.code = 11000; throw e; }
    scanRows.push({ guest: doc.guest, day: doc.day });
};
buyingModel.find = () => chain(passRows);

const G = { _id: "g1", phone: "01000000000" };
const at = (iso) => new Date(iso);

(async () => {
    await test("5 scans on the same day: one stamp, the other four say already counted", async () => {
        resetDb();
        const out = [];
        for (let i = 0; i < 5; i += 1) out.push(await stamps.recordScanStamp(G, { now: at("2026-12-01T10:00:00Z") }));
        assert.deepStrictEqual(out.map((o) => o.status), ["added", "already", "already", "already", "already"]);
        assert.ok(out.every((o) => o.count === 1));
        assert.strictEqual(scanRows.length, 1);
    });
    await test("a scan on the next day earns a second stamp", async () => {
        const next = await stamps.recordScanStamp(G, { now: at("2026-12-02T10:00:00Z") });
        assert.strictEqual(next.status, "added");
        assert.strictEqual(next.count, 2);
        assert.strictEqual(scanRows.length, 2);
    });
    await test("5 scans at the same moment (concurrent): still exactly one stamp", async () => {
        resetDb();
        const out = await Promise.all(Array.from({ length: 5 }, () => stamps.recordScanStamp(G, { now: at("2026-12-01T10:00:00Z") })));
        assert.strictEqual(out.filter((o) => o.status === "added").length, 1);
        assert.strictEqual(out.filter((o) => o.status === "already").length, 4);
        assert.ok(out.every((o) => o.count === 1), "every answer reports the one stamp");
        assert.strictEqual(scanRows.length, 1);
    });
    await test("the day is the Egypt calendar day, not UTC", async () => {
        resetDb();
        // 22:30 UTC on Dec 1 is 00:30 on Dec 2 in Cairo; 21:30 UTC on Dec 1 is still Dec 1 in Cairo
        const late = await stamps.recordScanStamp(G, { now: at("2026-12-01T22:30:00Z") });
        assert.strictEqual(late.day, "2026-12-02");
        const early = await stamps.recordScanStamp(G, { now: at("2026-12-01T21:30:00Z") });
        assert.strictEqual(early.day, "2026-12-01");
        assert.strictEqual(early.status, "added", "a different Egypt day earns its own stamp");
        const again = await stamps.recordScanStamp(G, { now: at("2026-12-01T23:30:00Z") }); // Dec 2 in Cairo again
        assert.strictEqual(again.status, "already");
    });
    await test("a pass redeemed today already counts today: the scan adds nothing", async () => {
        resetDb();
        passRows = [{ usedAt: at("2026-12-01T09:00:00Z"), createdAt: at("2026-12-01T08:00:00Z") }];
        const r = await stamps.recordScanStamp(G, { now: at("2026-12-01T12:00:00Z") });
        assert.strictEqual(r.status, "already");
        assert.strictEqual(r.count, 1);
        assert.strictEqual(scanRows.length, 0, "no stamp record written");
    });
    await test("a scan stamp today, then a pass redeemed today: still one stamp that day", async () => {
        resetDb();
        await stamps.recordScanStamp(G, { now: at("2026-12-01T10:00:00Z") });
        passRows = [{ usedAt: at("2026-12-01T15:00:00Z") }, { usedAt: at("2026-12-01T16:00:00Z") }]; // two passes redeemed the same day
        const days = await stamps.stampDays(G);
        assert.deepStrictEqual(days, ["2026-12-01"]);
    });
    await test("passes on different days and scans on others add up, never double", async () => {
        resetDb();
        passRows = [{ usedAt: at("2026-11-28T10:00:00Z") }, { usedAt: at("2026-11-29T10:00:00Z") }];
        await stamps.recordScanStamp(G, { now: at("2026-11-29T12:00:00Z") }); // same day as a pass: nothing
        await stamps.recordScanStamp(G, { now: at("2026-11-30T12:00:00Z") });
        assert.deepStrictEqual(await stamps.stampDays(G), ["2026-11-28", "2026-11-29", "2026-11-30"]);
    });
    await test("the pass query keeps the existing rules: redeemed, not refunded, not cancelled", async () => {
        let q;
        buyingModel.find = (query) => { q = query; return chain([]); };
        await stamps.passDays(G);
        assert.strictEqual(q.used, true);
        assert.deepStrictEqual(q.paymentStatus, { $ne: "refunded" });
        assert.deepStrictEqual(q.status, { $nin: ["cancelled", "refunded"] });
        buyingModel.find = () => chain(passRows);
    });

    // ---------------- rewards ----------------
    const GOOD = { visitsRequired: 5, nameAr: "مشروب مجاني", nameEn: "Free drink", type: "free_item", value: 40, expiryDays: 30 };
    await test("reward validation: required names, positive numbers, type, limits", () => {
        assert.ok(rewards.readTier(GOOD, 5).value);
        const bad = (patch, goal = 5) => assert.ok(rewards.readTier({ ...GOOD, ...patch }, goal).error, JSON.stringify(patch));
        bad({ nameAr: "" }); bad({ nameEn: "   " }); bad({ visitsRequired: 0 }); bad({ visitsRequired: -1 }); bad({ visitsRequired: 1.5 });
        bad({ visitsRequired: 6 }, 5); bad({ value: 0 }); bad({ value: -3 }); bad({ value: "abc" }); bad({ type: "gold" });
        bad({ type: "discount_percent", value: 150 }); bad({ type: "bonus_points", value: 2.5 }); bad({ expiryDays: 0 }); bad({ expiryDays: 2.5 });
        bad({ image: "javascript:alert(1)" }); bad({ isActive: "yes" }); bad({ nameEn: "x".repeat(81) });
        assert.strictEqual(rewards.readTier({ ...GOOD, expiryDays: null }, 5).value.expiryDays, null);
        assert.strictEqual(rewards.readTier({ ...GOOD, image: "/media/a.png" }, 5).value.image, "/media/a.png");
    });
    await test("every reward write and the redeem are admin-only; the public list is not", () => {
        const route = (method, path) => router.stack.find((l) => l.route && l.route.path === path && l.route.methods[method]);
        const guarded = (l) => l.route.stack.length >= 2;
        for (const [m, p] of [["get", "/rewards/admin"], ["post", "/rewards"], ["put", "/rewards/reorder"], ["put", "/rewards/:id"], ["delete", "/rewards/:id"], ["post", "/rewards/earned/:id/redeem"]]) {
            const l = route(m, p);
            assert.ok(l, `${m} ${p} exists`);
            assert.ok(guarded(l), `${m} ${p} has a guard before the handler`);
        }
        assert.strictEqual(route("get", "/rewards").route.stack.length, 1);
        const order = router.stack.filter((l) => l.route && l.route.methods.put).map((l) => l.route.path);
        assert.ok(order.indexOf("/rewards/reorder") < order.indexOf("/rewards/:id"), "reorder is declared before :id");
    });
    await test("a reward is earned once, with its terms frozen; editing the tier later changes nothing earned", async () => {
        const tier = { _id: "t1", visitsRequired: 3, nameAr: "أ", nameEn: "Gift", descriptionAr: "", descriptionEn: "", type: "bonus_points", value: 100, image: "", expiryDays: 10, isActive: true };
        const earned = [];
        RewardTier.find = (q) => ({ lean: async () => [tier].filter((t) => t.isActive && t.visitsRequired <= q.visitsRequired.$lte) });
        EarnedReward.updateOne = async (filter, update) => {
            if (!earned.some((e) => e.guest === filter.guest && e.tier === filter.tier)) earned.push({ guest: filter.guest, tier: filter.tier, _id: `e${earned.length}`, ...update.$setOnInsert });
        };
        EarnedReward.find = () => ({ sort: () => ({ lean: async () => earned }) });
        assert.strictEqual((await stamps.syncEarnedRewards("g1", 2)).length, 0, "not reached yet");
        const first = await stamps.syncEarnedRewards("g1", 3);
        assert.strictEqual(first.length, 1);
        assert.strictEqual(first[0].status, "ready");
        assert.strictEqual(first[0].nameEn, "Gift");
        assert.ok(first[0].expiresAt, "expiry set from the days");
        tier.nameEn = "Changed"; tier.value = 999; // the admin edits the tier afterwards
        const second = await stamps.syncEarnedRewards("g1", 4);
        assert.strictEqual(second.length, 1, "earned once only");
        assert.strictEqual(second[0].nameEn, "Gift");
        assert.strictEqual(second[0].value, 100);
        tier.isActive = false;
        assert.strictEqual((await stamps.syncEarnedRewards("g1", 9)).length, 1, "disabling a tier keeps what was earned");
        assert.strictEqual((await stamps.syncEarnedRewards(null, 9)).length, 0, "no registered guest, nothing earned");
    });
    await test("reward status: ready, expired, redeemed", () => {
        const now = at("2026-12-01T00:00:00Z");
        assert.strictEqual(stamps.rewardStatus({ expiresAt: null }, now), "ready");
        assert.strictEqual(stamps.rewardStatus({ expiresAt: at("2026-11-30T00:00:00Z") }, now), "expired");
        assert.strictEqual(stamps.rewardStatus({ redeemedAt: now, expiresAt: null }, now), "redeemed");
    });

    console.log(failed ? `\n${failed} failed` : "\nall passed");
    process.exit(failed ? 1 : 0);
})();
