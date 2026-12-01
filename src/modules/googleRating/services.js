// Public Google rating and reviews of the venue (Places API New).
// /api/google-rating answers rating and userRatingCount only (the Home card); /api/google-rating/reviews adds Google's reviews and links.
// The key stays on the server (GOOGLE_PLACES_API_KEY) and is never logged or returned. Results live in memory
// for about an hour and are never written to the database (Google's terms restrict storing Places content).
// A missing key or any Google failure answers `data: null` with 200, so the website simply shows no rating.
const VENUE = { latitude: 30.6107478, longitude: 32.2849815 };
const OK_TTL = 60 * 60 * 1000;
const FAIL_TTL = 5 * 60 * 1000;
const TIMEOUT_MS = 5000;

let placeId = process.env.GOOGLE_PLACE_ID || "";
let cache = null; // { data, until }
let reviewsCache = null; // { data, until }

const call = async (url, options, fieldMask) => {
    const res = await fetch(url, {
        ...options,
        headers: {
            "Content-Type": "application/json",
            "X-Goog-Api-Key": process.env.GOOGLE_PLACES_API_KEY,
            "X-Goog-FieldMask": fieldMask,
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Google Places answered ${res.status}`);
    return res.json();
};

const resolvePlaceId = async () => {
    if (placeId) return placeId;
    const body = {
        textQuery: "American Dream Ismailia",
        maxResultCount: 1,
        locationBias: { circle: { center: VENUE, radius: 500 } },
    };
    const json = await call("https://places.googleapis.com/v1/places:searchText", { method: "POST", body: JSON.stringify(body) }, "places.id");
    placeId = (json.places && json.places[0] && json.places[0].id) || "";
    return placeId;
};

const fetchRating = async () => {
    const id = await resolvePlaceId();
    if (!id) return null;
    const json = await call(`https://places.googleapis.com/v1/places/${encodeURIComponent(id)}`, { method: "GET" }, "rating,userRatingCount");
    if (typeof json.rating !== "number" || typeof json.userRatingCount !== "number") return null;
    return { rating: json.rating, count: json.userRatingCount };
};

const getRating = async () => {
    if (!process.env.GOOGLE_PLACES_API_KEY) return null;
    if (cache && cache.until > Date.now()) return cache.data;
    let data = null;
    try {
        data = await fetchRating();
    } catch (e) {
        console.warn("[google-rating]", e.message); // status only: the key is in a header, never in the message
    }
    cache = { data, until: Date.now() + (data ? OK_TTL : FAIL_TTL) };
    return data;
};

// ---- Reviews (the Reviews page). Only what Google returns: nothing is invented, nothing is stored.
const REVIEW_FIELDS = "rating,userRatingCount,googleMapsUri,googleMapsLinks,reviews";
const REVIEW_FIELDS_BASIC = "rating,userRatingCount,googleMapsUri,reviews"; // fallback when Google does not know googleMapsLinks
const MAX_REVIEWS = 5;

const text = (v) => (typeof v === "string" ? v : "");

// One review as Google returns it. The text is the ORIGINAL text in its original language, unmodified.
const mapReview = (r) => {
    const original = r && r.originalText && typeof r.originalText.text === "string" ? r.originalText : null;
    const shown = original || (r && r.text) || {};
    const a = (r && r.authorAttribution) || {};
    return {
        author: text(a.displayName),
        photoUri: text(a.photoUri),
        profileUri: text(a.uri),
        rating: typeof (r && r.rating) === "number" ? r.rating : null,
        publishTime: text(r && r.publishTime),
        text: text(shown.text),
        languageCode: text(shown.languageCode),
    };
};

const fetchReviews = async () => {
    const id = await resolvePlaceId();
    if (!id) return null;
    const url = `https://places.googleapis.com/v1/places/${encodeURIComponent(id)}`;
    let json;
    try {
        json = await call(url, { method: "GET" }, REVIEW_FIELDS);
    } catch (e) {
        json = await call(url, { method: "GET" }, REVIEW_FIELDS_BASIC);
    }
    if (typeof json.rating !== "number" || typeof json.userRatingCount !== "number") return null;
    const links = json.googleMapsLinks || {};
    const placeUri = text(links.placeUri) || text(json.googleMapsUri) || `https://www.google.com/maps/place/?q=place_id:${encodeURIComponent(id)}`;
    return {
        rating: json.rating,
        count: json.userRatingCount,
        placeUri,
        reviewsUri: text(links.reviewsUri) || placeUri,
        reviews: (Array.isArray(json.reviews) ? json.reviews : []).slice(0, MAX_REVIEWS).map(mapReview),
    };
};

const getReviews = async () => {
    if (!process.env.GOOGLE_PLACES_API_KEY) return null;
    if (reviewsCache && reviewsCache.until > Date.now()) return reviewsCache.data;
    let data = null;
    try {
        data = await fetchReviews();
    } catch (e) {
        console.warn("[google-reviews]", e.message);
    }
    reviewsCache = { data, until: Date.now() + (data ? OK_TTL : FAIL_TTL) };
    return data;
};

exports.getGoogleReviews = async (req, res) => {
    const data = await getReviews();
    res.set("Cache-Control", "public, max-age=300");
    res.status(200).json({ success: true, data });
};

exports.getGoogleRating = async (req, res) => {
    const data = await getRating();
    res.set("Cache-Control", "public, max-age=300");
    res.status(200).json({ success: true, data });
};
