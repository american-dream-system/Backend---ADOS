// Public Google rating of the venue (Places API New: rating and userRatingCount only).
// The key stays on the server (GOOGLE_PLACES_API_KEY) and is never logged or returned. Results live in memory
// for about an hour and are never written to the database (Google's terms restrict storing Places content).
// A missing key or any Google failure answers `data: null` with 200, so the website simply shows no rating.
const VENUE = { latitude: 30.6107478, longitude: 32.2849815 };
const OK_TTL = 60 * 60 * 1000;
const FAIL_TTL = 5 * 60 * 1000;
const TIMEOUT_MS = 5000;

let placeId = process.env.GOOGLE_PLACE_ID || "";
let cache = null; // { data, until }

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

exports.getGoogleRating = async (req, res) => {
    const data = await getRating();
    res.set("Cache-Control", "public, max-age=300");
    res.status(200).json({ success: true, data });
};
