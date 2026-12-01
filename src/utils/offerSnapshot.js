// What a ticket card needs from the offer a purchase came from: its picture, age line and inclusions.
// Read at response time from the populated ticket / package (never stored), so existing responses are unchanged.
const list = (v) => (Array.isArray(v) ? v.map((x) => String(x)).filter(Boolean) : []);

const offerSnapshot = (doc) => {
    if (!doc || typeof doc !== "object") return null;
    const price = Number(doc.price);
    return {
        image: String(doc.image || doc.thumb || doc.photo || ""),
        age: String(doc.age || ""),
        ageAr: String(doc.ageAr || ""),
        features: list(doc.features).length ? list(doc.features) : list(doc.featuresEn),
        featuresAr: list(doc.featuresAr),
        price: Number.isFinite(price) ? price : null,
    };
};

module.exports = { offerSnapshot };
