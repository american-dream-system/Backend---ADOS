// Where a Birthday party is held. A package booking is Indoor or Rooftop; a per-person booking is always Outdoor.
// The machine key goes in `venueId`; the readable names (both languages) go in `venue` / `venueAr`, so the admin sees real names.
const BIRTHDAY_VENUES = {
    indoor: { en: "Indoor", ar: "قاعة مكيفة" },
    rooftop: { en: "Rooftop", ar: "الروف" },
    outdoor: { en: "Outdoor", ar: "المنطقة الخارجية" },
};

// Returns { venueId, venue, venueAr } or null when a package booking names neither Indoor nor Rooftop
const resolveBirthdayVenue = (rawVenue, isPackage) => {
    const key = isPackage ? String(rawVenue || "").trim().toLowerCase() : "outdoor";
    if (isPackage && key !== "indoor" && key !== "rooftop") return null;
    const v = BIRTHDAY_VENUES[key];
    return { venueId: key, venue: v.en, venueAr: v.ar };
};

module.exports = { BIRTHDAY_VENUES, resolveBirthdayVenue };
