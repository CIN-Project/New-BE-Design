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
  return "organic";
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
    bookingChannel: "organic",
  };
}
