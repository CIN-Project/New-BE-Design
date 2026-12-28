/**
 * First-touch & GHA/UTM attribution persistence for CIN's component-based IBE.
 *
 * Why this exists:
 * Previously, `utm_source=GoogleListing` lived only in React SearchContext memory
 * and was dropped whenever a guest refreshed, navigated across pages, or arrived
 * on a GHA link missing any optional param (like `child` or `utm_campaign`).
 *
 * This module captures Google Hotel Ads / Google Free Booking Links
 * (`source=localuniversal&utm_source=GoogleListing&utm_medium=free`),
 * Google Ads (`gclid`), Meta Ads (`fbclid`), and standard UTM parameters on
 * landing into BOTH `sessionStorage` and a 7-day first-party cookie, without
 * altering any booking UI, pricing, or STAAH checkout flow.
 */

const STORAGE_KEY = "cin_ibe_attribution_v1";
const COOKIE_NAME = "cin_ibe_attr";
const MAX_AGE_SECONDS = 7 * 24 * 60 * 60; // 7 days

function safeReadCookie(name) {
  if (typeof document === "undefined") return null;
  try {
    const prefix = `${name}=`;
    const parts = (document.cookie || "").split(";");
    for (const raw of parts) {
      const part = raw.trim();
      if (part.startsWith(prefix)) {
        return decodeURIComponent(part.slice(prefix.length));
      }
    }
  } catch {
    // Ignore cookie read errors in restricted environments
  }
  return null;
}

function safeWriteCookie(name, value) {
  if (typeof document === "undefined") return;
  try {
    const secure =
      typeof window !== "undefined" && window.location?.protocol === "https:"
        ? "; Secure"
        : "";
    document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${MAX_AGE_SECONDS}; SameSite=Lax${secure}`;
  } catch {
    // Ignore cookie write errors
  }
}

// ---------------------------------------------------------------------------
// Organic SEO vs Direct split (CIN "Zero-Risk Attribution Kit").
// Bookings with no campaign signal used to all fall into one "organic"
// bucket. The guest's true landing channel is now kept in a first-party
// `cin_ch` cookie, set by the kit's snippet on the hotel website, by a
// `?cin_ch=` on the Book Now link, or by the same detection running here
// when the engine itself is on the landing page. It is used ONLY as the
// last fallback in resolveBookingChannel(), so GHA / Paid / Meta / UTM
// attribution always wins, and it only reaches the CMS logs (CtaLog and
// BookingDetailsJson), never the STAAH reservation (its utm_source stays
// "" or "GoogleListing", see DetailStep.jsx).
// ---------------------------------------------------------------------------
const LANDING_COOKIE = "cin_ch";
const LANDING_MAX_AGE_SECONDS = 30 * 24 * 60 * 60; // 30 days, same as the kit
const LANDING_CHANNELS = new Set([
  "organic_seo",
  "direct",
  "ai_search",
  "paid_search",
  "meta_ads",
  "referral",
  "email",
  "gha",
  "gha_free",
]);

function normalizeLandingChannel(value) {
  const v = String(value || "").trim().toLowerCase();
  return LANDING_CHANNELS.has(v) ? v : "";
}

/** The guest's landing channel from the `cin_ch` cookie, or "". */
export function getLandingChannel() {
  return normalizeLandingChannel(safeReadCookie(LANDING_COOKIE));
}

// Same rules as the kit's website snippet, so every site reports the same values.
function detectLandingChannel(params, referrer) {
  const r = String(referrer || "").toLowerCase();
  const get = (k) => params.get(k) || "";
  const explicit = normalizeLandingChannel(get("cin_ch"));
  if (explicit) return explicit;
  if (get("gclid") || /cpc|ppc|paidsearch/i.test(get("utm_medium"))) return "paid_search";
  if (get("fbclid") || /facebook|instagram|meta/i.test(get("utm_source"))) return "meta_ads";
  if (/chatgpt|openai|perplexity|claude.ai|gemini.google|copilot/i.test(r + get("utm_source"))) return "ai_search";
  if (/google.|bing.|yahoo.|duckduckgo.|ecosia./i.test(r)) return "organic_seo";
  if (/email|newsletter|mail/i.test(get("utm_medium") || get("utm_source"))) return "email";
  if (!r) return "direct";
  // Unlike the website snippet, "referral" is NOT inferred here: when the
  // engine runs on its own domain, the hotel's website is the referrer and
  // every booking would wrongly count as a referral. Real referrals still
  // arrive via the website snippet's cin_ch cookie / ?cin_ch= on Book Now.
  return "";
}

/**
 * Records the landing channel once (first touch, like the kit's snippet):
 * an existing `cin_ch` cookie is never replaced, except by an explicit
 * `?cin_ch=` on the URL (that is how the hotel website hands its value to an
 * engine running on another domain). Fail-safe: any error is ignored.
 */
export function captureLandingChannel() {
  if (typeof window === "undefined" || typeof document === "undefined") return "";
  try {
    const url = new URL(window.location.href);
    const fromUrl = normalizeLandingChannel(url.searchParams.get("cin_ch"));
    const existing = getLandingChannel();
    if (existing && !fromUrl) return existing;
    const channel =
      fromUrl || detectLandingChannel(url.searchParams, document.referrer);
    if (channel && channel !== existing) {
      document.cookie = `${LANDING_COOKIE}=${encodeURIComponent(channel)}; Path=/; Max-Age=${LANDING_MAX_AGE_SECONDS}; SameSite=Lax`;
    }
    return channel || existing;
  } catch {
    return "";
  }
}

/**
 * For the CMS logs only: when the booking channel came from the landing
 * channel and there is no real utm_source, the landing channel is also
 * written as the utm_source (the kit's "UtmSource / Channel column").
 */
export function logUtmSource(utmSource, bookingChannel) {
  if (utmSource) return utmSource;
  const landing = getLandingChannel();
  return landing && bookingChannel === landing ? landing : "";
}

export function resolveBookingChannel(attr = {}) {
  const utmSource = String(attr.utmSource || attr.utm_source || "").trim().toLowerCase();
  const utmMedium = String(attr.utmMedium || attr.utm_medium || "").trim().toLowerCase();
  const trafficSource = String(attr.source || attr.trafficSource || "").trim().toLowerCase();
  const gclid = String(attr.gclid || "").trim();
  const fbclid = String(attr.fbclid || "").trim();

  if (
    utmSource === "googlelisting" ||
    utmSource === "gha" ||
    utmSource === "google_hotel_ads" ||
    trafficSource === "localuniversal" ||
    trafficSource === "mapresults"
  ) {
    if (utmMedium === "free" || trafficSource === "localuniversal") {
      return "GHA_Free";
    }
    return "GHA";
  }
  if (gclid || utmMedium === "cpc" || utmMedium === "ppc" || utmMedium === "paid_search") {
    return "Paid_Search";
  }
  if (
    fbclid ||
    utmSource === "facebook" ||
    utmSource === "fb" ||
    utmSource === "instagram" ||
    utmSource === "ig" ||
    utmSource === "meta"
  ) {
    return "Meta_Ads";
  }
  if (utmSource) {
    return utmSource;
  }
  // No campaign signal: use the guest's landing channel (organic_seo /
  // direct / ai_search / ...) instead of one shared "organic" bucket.
  return getLandingChannel() || "organic";
}

function readRawStored() {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage?.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // Fallback to cookie
  }
  try {
    const rawCookie = safeReadCookie(COOKIE_NAME);
    if (rawCookie) return JSON.parse(rawCookie);
  } catch {
    // Ignore malformed cookie
  }
  return null;
}

function writeRawStored(record) {
  if (typeof window === "undefined" || !record) return;
  const serialized = JSON.stringify(record);
  try {
    window.sessionStorage?.setItem(STORAGE_KEY, serialized);
  } catch {
    // Ignore storage quota / private mode errors
  }
  safeWriteCookie(COOKIE_NAME, serialized);
}

/**
 * Extracts attribution parameters from any `.get(key)`-compatible SearchParams
 * object and persists them if any campaign/GHA signal is present.
 */
export function captureAttributionFromSearchParams(searchParams) {
  if (!searchParams || typeof searchParams.get !== "function") {
    return getStoredAttribution();
  }
  const get = (...keys) => {
    for (const k of keys) {
      const v = searchParams.get(k);
      if (v !== null && String(v).trim() !== "") return String(v).trim();
    }
    return "";
  };

  const utmSource = get("utm_source", "utmSource");
  const utmMedium = get("utm_medium", "utmMedium");
  const utmCampaign = get("utm_campaign", "utmCampaign");
  const source = get("source");
  const gclid = get("gclid");
  const fbclid = get("fbclid");
  const pid = get("pid");

  const hasSignal = Boolean(utmSource || utmMedium || utmCampaign || source || gclid || fbclid);
  if (!hasSignal) {
    return getStoredAttribution();
  }

  // Normalize canonical STAAH utmSource for Google Free Booking Links even if
  // only `source=localuniversal` was forwarded by a redirect.
  const normalizedUtmSource =
    utmSource ||
    (source.toLowerCase() === "localuniversal" || source.toLowerCase() === "mapresults"
      ? "GoogleListing"
      : "");

  const record = {
    utmSource: normalizedUtmSource,
    utmMedium,
    utmCampaign,
    source,
    gclid,
    fbclid,
    pid,
    bookingChannel: resolveBookingChannel({
      utmSource: normalizedUtmSource,
      utmMedium,
      source,
      gclid,
      fbclid,
    }),
    capturedAt: new Date().toISOString(),
  };

  writeRawStored(record);
  return record;
}

export function captureAttributionFromWindow() {
  if (typeof window === "undefined") return getStoredAttribution();
  captureLandingChannel();
  try {
    const sp = new URLSearchParams(window.location.search || "");
    return captureAttributionFromSearchParams(sp);
  } catch {
    return getStoredAttribution();
  }
}

export function getStoredAttribution() {
  const existing = readRawStored();
  if (existing && typeof existing === "object") {
    return {
      utmSource: existing.utmSource || "",
      utmMedium: existing.utmMedium || "",
      utmCampaign: existing.utmCampaign || "",
      source: existing.source || "",
      gclid: existing.gclid || "",
      fbclid: existing.fbclid || "",
      pid: existing.pid || "",
      bookingChannel: existing.bookingChannel || resolveBookingChannel(existing),
    };
  }
  return {
    utmSource: "",
    utmMedium: "",
    utmCampaign: "",
    source: "",
    gclid: "",
    fbclid: "",
    pid: "",
    bookingChannel: resolveBookingChannel({}),
  };
}

/**
 * utmSource / utmMedium / trafficSource / bookingChannel / bookingStatus for
 * the BookingResponse API. Prefers what was saved with the booking at
 * checkout (BookingDetailsJson: utm_source, utm_medium, source,
 * bookingChannel; or the be_bookingData snapshot's utmSource/bookingChannel)
 * and falls back to the stored landing attribution. This is only sent
 * once STAAH has confirmed the booking (ConfirmStep.jsx's confirmedSuccess branch),
 * so bookingStatus is always "Confirmed".
 */
export function bookingResponseAttribution(details) {
  const d = details && typeof details === "object" ? details : {};
  const pick = (...values) => {
    for (const v of values) {
      if (v != null && String(v).trim() !== "") return String(v).trim();
    }
    return "";
  };
  try {
    const stored = getStoredAttribution();
    const bookingChannel = pick(d.bookingChannel, stored.bookingChannel) || resolveBookingChannel({});
    return {
      utmSource: pick(d.utm_source, d.utmSource) || logUtmSource(stored.utmSource, bookingChannel),
      utmMedium: pick(d.utm_medium, d.utmMedium, stored.utmMedium),
      trafficSource: pick(d.source, d.trafficSource, stored.source),
      bookingChannel,
      bookingStatus: "Confirmed",
    };
  } catch {
    return {
      utmSource: pick(d.utm_source, d.utmSource),
      utmMedium: pick(d.utm_medium, d.utmMedium),
      trafficSource: pick(d.source, d.trafficSource),
      bookingChannel: pick(d.bookingChannel),
      bookingStatus: "Confirmed",
    };
  }
}
