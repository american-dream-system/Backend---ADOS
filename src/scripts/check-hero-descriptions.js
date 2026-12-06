// Server-rule check for hero descriptions. No database, no network:  node src/scripts/check-hero-descriptions.js
const assert = require("assert");
const Model = require("../modules/heroDescriptions/model");
const { cleanDescription, HERO_KEYS, MAX_LEN } = require("../modules/heroDescriptions/rules");

let failed = 0;
const test = async (name, fn) => {
    try { await fn(); console.log("ok   ", name); } catch (e) { failed += 1; console.log("FAIL ", name, "-", e.message); }
};
const fakeRes = () => {
    const r = { code: 200, body: null };
    r.status = (c) => { r.code = c; return r; };
    r.json = (b) => { r.body = b; return r; };
    return r;
};

(async () => {
    // an in-memory stand-in for the single document
    let stored = null;
    const makeDoc = () => ({
        key: "hero-descriptions", items: {},
        markModified() {},
        async save() { stored = JSON.parse(JSON.stringify({ items: this.items })); },
    });
    Model.findOne = (q) => {
        const doc = stored ? Object.assign(makeDoc(), { items: JSON.parse(JSON.stringify(stored.items)) }) : null;
        const p = Promise.resolve(doc);
        p.lean = async () => (stored ? { items: stored.items } : null);
        return p;
    };
    Model.create = async () => makeDoc();
    const { getHeroDescriptions, setHeroDescription } = require("../modules/heroDescriptions/services");
    const put = async (heroKey, body) => { const res = fakeRes(); await setHeroDescription({ params: { heroKey }, body }, res, (e) => { throw e; }); return res; };
    const get = async () => { const res = fakeRes(); await getHeroDescriptions({}, res, (e) => { throw e; }); return res; };

    await test("defaults: no description exists, the public read is an empty object", async () => {
        const r = await get();
        assert.strictEqual(r.code, 200);
        assert.deepStrictEqual(r.body.data, {});
    });
    await test("a description is trimmed, whitespace collapsed, and saved per language", async () => {
        const r = await put("home", { en: "  Play,   eat\n and celebrate  ", ar: "  العب وكل واحتفل " });
        assert.strictEqual(r.code, 200);
        assert.deepStrictEqual(r.body.data, { home: { en: "Play, eat and celebrate", ar: "العب وكل واحتفل" } });
    });
    await test("one language alone is valid; the other stays empty", async () => {
        const r = await put("trips", { en: "School trips" });
        assert.deepStrictEqual(r.body.data.trips, { en: "School trips", ar: "" });
    });
    await test("HTML is refused, nothing is saved", async () => {
        const r = await put("about", { en: "<b>Hi</b>" });
        assert.strictEqual(r.code, 400);
        const g = await get();
        assert.strictEqual(g.body.data.about, undefined);
    });
    await test("longer than the limit is refused, exactly the limit is accepted", async () => {
        assert.strictEqual((await put("about", { en: "a".repeat(MAX_LEN + 1) })).code, 400);
        assert.strictEqual((await put("about", { en: "a".repeat(MAX_LEN) })).code, 200);
    });
    await test("non-text values and unknown heroes are refused", async () => {
        assert.strictEqual((await put("home", { en: 5 })).code, 400);
        assert.strictEqual((await put("not-a-hero", { en: "x" })).code, 400);
        assert.ok(cleanDescription({}).en === "" && cleanDescription(null).ar === "");
    });
    await test("clearing both languages removes the description; other heroes keep theirs", async () => {
        const r = await put("home", { en: "", ar: "   " });
        assert.strictEqual(r.code, 200);
        assert.strictEqual(r.body.data.home, undefined);
        assert.ok(r.body.data.trips);
    });
    await test("every hero key is a plain slug", () => {
        assert.ok(HERO_KEYS.every((k) => /^[a-z][a-z-]*$/.test(k)));
    });
    await test("route: public GET, admin-only PUT", () => {
        const router = require("../modules/heroDescriptions/routes");
        const layers = router.stack.filter((l) => l.route);
        const get = layers.find((l) => l.route.methods.get);
        const putL = layers.find((l) => l.route.methods.put);
        assert.strictEqual(get.route.stack.length, 1);
        assert.ok(putL.route.stack.length >= 2, "PUT needs the admin guard in front");
    });

    console.log(failed ? `\n${failed} failed` : "\nall passed");
    process.exit(failed ? 1 : 0);
})();
