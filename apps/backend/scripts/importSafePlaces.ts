import dotenv from "dotenv";
dotenv.config();

import { db } from "../src/config/database";

type SafePlaceType = "police" | "hospital" | "clinic" | "pharmacy" | "shop_24h";

interface SafePlaceSeed {
  osmId: string;
  type: SafePlaceType;
  name: string;
  phone?: string | null;
  openingHours?: string | null;
  lat: number;
  lng: number;
}

// Dehradun bounding box: south, west, north, east
const DEHRADUN_BBOX = "30.20,77.88,30.48,78.18";
const OVERPASS_URL = "https://overpass-api.de/api/interpreter";

const OFFLINE_CORE_SAFE_PLACES: SafePlaceSeed[] = [
  {
    osmId: "seed-police-hq",
    type: "police",
    name: "Uttarakhand Police Headquarters",
    phone: "112",
    openingHours: "24/7",
    lat: 30.3249,
    lng: 78.0537,
  },
  {
    osmId: "seed-police-kotwali",
    type: "police",
    name: "Kotwali Nagar Police Station",
    phone: "112",
    openingHours: "24/7",
    lat: 30.3227,
    lng: 78.0402,
  },
  {
    osmId: "seed-police-dalanwala",
    type: "police",
    name: "Dalanwala Police Station",
    phone: "112",
    openingHours: "24/7",
    lat: 30.3175,
    lng: 78.0558,
  },
  {
    osmId: "seed-police-patel-nagar",
    type: "police",
    name: "Patel Nagar Police Station",
    phone: "112",
    openingHours: "24/7",
    lat: 30.3046,
    lng: 78.0175,
  },
  {
    osmId: "seed-police-vasant-vihar",
    type: "police",
    name: "Vasant Vihar Police Station",
    phone: "112",
    openingHours: "24/7",
    lat: 30.3256,
    lng: 78.0068,
  },
  {
    osmId: "seed-police-prem-nagar",
    type: "police",
    name: "Prem Nagar Police Station",
    phone: "112",
    openingHours: "24/7",
    lat: 30.3333,
    lng: 77.9631,
  },
  {
    osmId: "seed-police-clement-town",
    type: "police",
    name: "Clement Town Police Station",
    phone: "112",
    openingHours: "24/7",
    lat: 30.2689,
    lng: 78.0074,
  },
  {
    osmId: "seed-police-rajpur",
    type: "police",
    name: "Rajpur Police Station",
    phone: "112",
    openingHours: "24/7",
    lat: 30.3865,
    lng: 78.0938,
  },
  {
    osmId: "seed-police-raipur",
    type: "police",
    name: "Raipur Police Station",
    phone: "112",
    openingHours: "24/7",
    lat: 30.3121,
    lng: 78.0846,
  },
  {
    osmId: "seed-police-sahaspur",
    type: "police",
    name: "Sahaspur Police Station",
    phone: "112",
    openingHours: "24/7",
    lat: 30.3853,
    lng: 77.8132,
  },
  {
    osmId: "seed-police-women-thana",
    type: "police",
    name: "Mahila Police Thana (Women Police Station)",
    phone: "1090",
    openingHours: "24/7",
    lat: 30.3252,
    lng: 78.0462,
  },
  {
    osmId: "seed-hospital-doon",
    type: "hospital",
    name: "Doon Medical College Hospital (GDMC)",
    phone: "108",
    openingHours: "24/7",
    lat: 30.3193,
    lng: 78.0441,
  },
  {
    osmId: "seed-hospital-max",
    type: "hospital",
    name: "Max Super Speciality Hospital",
    phone: "0135-7193000",
    openingHours: "24/7",
    lat: 30.3712,
    lng: 78.0756,
  },
  {
    osmId: "seed-hospital-kailash",
    type: "hospital",
    name: "Kailash Hospital Dehradun",
    phone: "0135-2663000",
    openingHours: "24/7",
    lat: 30.2951,
    lng: 78.0672,
  },
  {
    osmId: "seed-hospital-smih",
    type: "hospital",
    name: "Shri Mahant Indiresh Hospital",
    phone: "0135-2522100",
    openingHours: "24/7",
    lat: 30.3059,
    lng: 78.0205,
  },
  {
    osmId: "seed-hospital-cmi",
    type: "hospital",
    name: "Combined Medical Institute (CMI) Hospital",
    phone: "0135-2720238",
    openingHours: "24/7",
    lat: 30.3106,
    lng: 78.0504,
  },
  {
    osmId: "seed-hospital-synergy",
    type: "hospital",
    name: "Synergy Institute of Medical Sciences",
    phone: "0135-2761000",
    openingHours: "24/7",
    lat: 30.3335,
    lng: 78.0091,
  },
  {
    osmId: "seed-hospital-coronation",
    type: "hospital",
    name: "Coronation District Hospital",
    phone: "108",
    openingHours: "24/7",
    lat: 30.3233,
    lng: 78.0574,
  },
  {
    osmId: "seed-hospital-graphic-era",
    type: "hospital",
    name: "Graphic Era Institute of Medical Sciences",
    phone: "0135-2691000",
    openingHours: "24/7",
    lat: 30.3418,
    lng: 77.8825,
  },
  {
    osmId: "seed-clinic-dbuu",
    type: "clinic",
    name: "DBUU Campus Health Center",
    phone: null,
    openingHours: "08:00-20:00",
    lat: 30.3903,
    lng: 77.9414,
  },
];

function classifyElement(tags: Record<string, string | undefined>): SafePlaceType | null {
  if (tags.amenity === "police") return "police";
  if (tags.amenity === "hospital") return "hospital";
  if (tags.amenity === "clinic") return "clinic";
  if (tags.amenity === "pharmacy") return "pharmacy";
  if (tags.shop && tags.opening_hours === "24/7") return "shop_24h";
  return null;
}

async function fetchFromOverpass(): Promise<SafePlaceSeed[]> {
  const query = `
[out:json][timeout:30];
(
  node["amenity"="police"](${DEHRADUN_BBOX});
  node["amenity"="hospital"](${DEHRADUN_BBOX});
  node["amenity"="clinic"](${DEHRADUN_BBOX});
  node["amenity"="pharmacy"](${DEHRADUN_BBOX});
  node["shop"]["opening_hours"="24/7"](${DEHRADUN_BBOX});
  way["amenity"="police"](${DEHRADUN_BBOX});
  way["amenity"="hospital"](${DEHRADUN_BBOX});
);
out center tags;
`.trim();

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 35000);
  try {
    const res = await fetch(OVERPASS_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": "SAFORA-Safety-Seeder/2.0",
      },
      body: `data=${encodeURIComponent(query)}`,
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Overpass HTTP ${res.status}`);
    }
    const json = (await res.json()) as { elements?: Array<any> };
    const elements = Array.isArray(json.elements) ? json.elements : [];
    const results: SafePlaceSeed[] = [];

    for (const el of elements) {
      const tags = el.tags || {};
      const type = classifyElement(tags);
      if (!type) continue;
      const lat = el.lat ?? el.center?.lat;
      const lng = el.lon ?? el.center?.lon;
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const name = (tags.name || tags["name:en"] || "").trim();
      if (!name) continue;
      results.push({
        osmId: `${el.type || "node"}/${el.id}`,
        type,
        name,
        phone: tags.phone || tags["contact:phone"] || null,
        openingHours: tags.opening_hours || null,
        lat: Number(lat),
        lng: Number(lng),
      });
    }
    return results;
  } finally {
    clearTimeout(timeout);
  }
}

async function upsertPlaces(places: SafePlaceSeed[]): Promise<number> {
  let count = 0;
  for (const p of places) {
    await db.query(
      `INSERT INTO safe_places (osm_id, type, name, phone, opening_hours, location, updated_at)
       VALUES ($1, $2, $3, $4, $5, ST_SetSRID(ST_MakePoint($7, $6), 4326)::geography, CURRENT_TIMESTAMP)
       ON CONFLICT (osm_id) DO UPDATE SET
         type = EXCLUDED.type,
         name = EXCLUDED.name,
         phone = COALESCE(EXCLUDED.phone, safe_places.phone),
         opening_hours = COALESCE(EXCLUDED.opening_hours, safe_places.opening_hours),
         location = EXCLUDED.location,
         updated_at = CURRENT_TIMESTAMP;`,
      [p.osmId, p.type, p.name, p.phone ?? null, p.openingHours ?? null, p.lat, p.lng],
    );
    count++;
  }
  return count;
}

async function main(): Promise<void> {
  const seedOffline = process.argv.includes("--seed-offline");
  let places: SafePlaceSeed[] = [];

  if (seedOffline) {
    console.log("[importSafePlaces] Using verified offline Dehradun seed dataset...");
    places = OFFLINE_CORE_SAFE_PLACES;
  } else {
    try {
      console.log(`[importSafePlaces] Fetching safe places from Overpass API (${DEHRADUN_BBOX})...`);
      places = await fetchFromOverpass();
      console.log(`[importSafePlaces] Fetched ${places.length} places from OpenStreetMap.`);
      if (places.length === 0) {
        console.warn("[importSafePlaces] Empty Overpass result; falling back to offline core stations.");
        places = OFFLINE_CORE_SAFE_PLACES;
      }
    } catch (err) {
      console.warn(
        "[importSafePlaces] Overpass fetch failed; falling back to offline core stations:",
        err instanceof Error ? err.message : String(err),
      );
      places = OFFLINE_CORE_SAFE_PLACES;
    }
  }

  const inserted = await upsertPlaces(places);
  console.log(`[importSafePlaces] Successfully upserted ${inserted} safe_places rows.`);
}

main()
  .catch((err) => {
    console.error("[importSafePlaces] Fatal error:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.end().catch(() => {});
  });
