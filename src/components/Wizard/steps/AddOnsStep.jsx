"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useConfig, resolveHotelFlag } from "../../../config/configContext.js";
import { useCartContext } from "../../../context/CartContext.js";
import { useSearchContext } from "../../../context/SearchContext.js";
import { useStayContext } from "../../../context/StayContext.js";
import { getAddOns } from "../../../api/rates.js";
import { postBookingWidged } from "../../../api/tracking.js";
import {
  addonDisplayPrice,
  addonMaxQuantity,
  addonPriceUnit,
  addonStayCharge,
} from "../../../utils/addonPricing.js";
import { addonsForStay, datedAddonNight, stayNights } from "../../../utils/datedAddons.js";
import "./AddOnsStep.css";

function formatCurrency(value) {
  return `₹${Math.round(value || 0).toLocaleString("en-IN")}`;
}

const DESC_LINES = 3;

// "Mandatory Gala Dinner 2 Adult" -> headcount 2. Whichever add-on's name ends in "<N> Adult(s)" is
// part of the mandatoryHeadcountAddon group (shared by the lock effect and the render below, so a
// room's non-matching add-ons in that same group can be disabled rather than left pickable).
const HEADCOUNT_ADDON_NAME_RE = /(\d+)\s*Adults?\s*$/i;

// The first `length` characters, cut at a whole word, without dangling punctuation.
function previewOf(text, length) {
  const cut = text.slice(0, length);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > 0 ? cut.slice(0, lastSpace) : cut).replace(/[\s,.;:–-]+$/, "");
}

/**
 * An add-on's description: 3 lines ending in an inline "… Read more" when it's longer, expanding
 * in place ("Read less" collapses it). The cut is measured at the card's real width (a hidden copy
 * of the paragraph), so "Read more" sits right after the "…" on the last line.
 */
function AddonDescription({ text }) {
  const boxRef = useRef(null);
  const measureRef = useRef(null);
  const [expanded, setExpanded] = useState(false);
  // Characters shown while collapsed; null = the whole text fits.
  const [cut, setCut] = useState(null);

  useLayoutEffect(() => {
    const box = boxRef.current;
    const measure = measureRef.current;
    if (!box || !measure) return;
    const fit = () => {
      const style = getComputedStyle(measure);
      const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.35;
      const maxHeight = lineHeight * DESC_LINES + 1;
      measure.textContent = text;
      if (measure.offsetHeight <= maxHeight) {
        setCut(null);
        return;
      }
      // Longest preview that still fits with the "… Read more" after it.
      let lo = 0;
      let hi = text.length;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        measure.textContent = `${previewOf(text, mid)}… READ MORE`;
        if (measure.offsetHeight <= maxHeight) lo = mid;
        else hi = mid - 1;
      }
      setCut(lo);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(box);
    return () => observer.disconnect();
  }, [text]);

  const toggle = (
    <button
      type="button"
      className="addon-card-read-more"
      onClick={() => setExpanded((open) => !open)}
      aria-expanded={expanded}
    >
      {expanded ? "Read less" : "Read more"}
    </button>
  );

  return (
    <div ref={boxRef} className="addon-card-desc-wrap">
      <div className="addon-card-desc">
        {cut === null ? (
          text
        ) : expanded ? (
          <>
            {text} {toggle}
          </>
        ) : (
          <>
            {previewOf(text, cut)}… {toggle}
          </>
        )}
      </div>
      {/* Hidden copy at the same width, used only to measure where to cut. */}
      <div ref={measureRef} className="addon-card-desc addon-card-desc-measure" aria-hidden="true" />
    </div>
  );
}

function calculateNumberOfDays(startDate, endDate) {
  if (!startDate || !endDate) return 1;
  const start = new Date(startDate);
  const end = new Date(endDate);
  const diffTime = Math.abs(end - start);
  return Math.ceil(diffTime / (1000 * 60 * 60 * 24)) || 1;
}

/**
 * Add-ons carousel, shown under the guest details form when config.enableAddOns is true.
 * Visual/scroller spec ported from bawa-hotels-next (plain overflow-x scroller with scroll-snap, no
 * carousel library); selection and pricing as on Amritara_New_NextJs's AddOnsStep.js: add-ons are
 * chosen per room (Room 1 / Room 2 tabs) with a quantity, and priced with that room's own guests
 * (utils/addonPricing.js, shared with DetailStep's booking payload).
 *
 * selectedAddOns holds one entry per room and add-on: { ...addon, roomIndex, quantity }.
 * addonAmountTotal / addonTaxTotal hold the pre-tax amount and the tax separately, like a room's
 * base and tax, since the cart total adds the two.
 */
export function AddOnsStep() {
  const config = useConfig();
  const {
    selectedAddOns,
    setSelectedAddOns,
    addonList,
    setAddonList,
    addonPropertyId,
    setAddonPropertyId,
    setAddonAmountTotal,
    setAddonTaxTotal,
    addonsDrawerRequest,
  } = useCartContext();
  const { selectedPropertyId, selectedPropertyName, selectedStartDate, selectedEndDate, searchRooms } =
    useSearchContext();
  const { selectedRoom } = useStayContext();
  // config.hideAddOnsUI: add-ons still load/price/tax/send as normal (below), only the visible
  // carousel/drawer is suppressed — e.g. a hotel that selects an add-on's quantity programmatically
  // (enableEarlyCheckin) instead of letting the guest pick add-ons themselves.
  const hideAddOnsUI =
    resolveHotelFlag(config?.hideAddOnsUI, {
      propertyId: selectedPropertyId,
      propertyName: selectedPropertyName,
    }) === true;
  // config.mandatoryHeadcountAddon: for a hotel/date-range where this is true, every room gets one of
  // the hotel's own STAAH add-ons forced on and locked (can't be removed or requantified) — whichever
  // add-on's name ends in "<N> Adult(s)", N being that room's own effective adult headcount. Built for
  // Bawa Udaipur's New Year's Eve mandatory gala dinner (3 add-ons, one per headcount of 1/2/3), but
  // the matching/locking mechanic here is generic — only the "is this hotel/date-range affected" rule
  // (set in config) is property-specific.
  const mandatoryHeadcountAddonActive =
    resolveHotelFlag(config?.mandatoryHeadcountAddon, {
      propertyId: selectedPropertyId,
      propertyName: selectedPropertyName,
      startDate: selectedStartDate,
      endDate: selectedEndDate,
    }) === true;
  // A child older than this (in whole years) counts as a full adult toward the headcount an add-on's
  // name is matched against — set directly by the hotel's own policy (Bawa Udaipur: "age > 8").
  const mandatoryHeadcountChildAdultAge = Number(config?.mandatoryHeadcountChildAdultAge ?? 8);
  // config.mandatoryDatedAddon: add-ons named "... on <day> <month>" (e.g. Kondody's "Mandatory Gala
  // Dinner on 31 Dec") are forced on and locked for every room whose stay covers that night, and
  // hidden for stays that don't (utils/datedAddons.js). Priced per the add-on's own STAAH settings
  // (per guest: adults × adult rate + children × child rate), charged once.
  const mandatoryDatedAddonActive =
    resolveHotelFlag(config?.mandatoryDatedAddon, {
      propertyId: selectedPropertyId,
      propertyName: selectedPropertyName,
      startDate: selectedStartDate,
      endDate: selectedEndDate,
    }) === true;

  const [isLoading, setIsLoading] = useState(false);
  const [activeRoom, setActiveRoom] = useState(0);
  const carouselRef = useRef(null);

  // Phone drawer (config.mobileAddOnsDrawer): the add-ons slide in from the right once each time the
  // step loads with add-ons; Skip / Continue / ✕ / backdrop / Esc close it, and on phones nothing is
  // shown under the form after that. The cart's "Add-ons … Modify" row opens it again.
  const isPhone = useMediaQuery(DRAWER_QUERY, !!config?.mobileAddOnsDrawer);
  const drawerMode = !!config?.mobileAddOnsDrawer && isPhone;
  const [drawer, setDrawer] = useState("closed"); // "closed" | "open" | "closing"
  const autoOpened = useRef(false);
  const seenRequest = useRef(addonsDrawerRequest);
  // The add-ons shown for this stay (dated ones outside it are hidden, see mandatoryDatedAddon).
  const visibleAddons = addonsForStay(addonList, {
    datedActive: mandatoryDatedAddonActive,
    startDate: selectedStartDate,
    endDate: selectedEndDate,
  });
  const hasAddons = !isLoading && visibleAddons.length > 0;

  useEffect(() => {
    if (drawerMode && hasAddons && !autoOpened.current) {
      autoOpened.current = true;
      setDrawer("open");
    }
  }, [drawerMode, hasAddons]);

  useEffect(() => {
    if (addonsDrawerRequest === seenRequest.current) return;
    seenRequest.current = addonsDrawerRequest;
    if (drawerMode && hasAddons) setDrawer("open");
  }, [addonsDrawerRequest, drawerMode, hasAddons]);

  // Left phone width while it was open (rotated / resized): back to the inline carousel.
  useEffect(() => {
    if (!drawerMode) setDrawer("closed");
  }, [drawerMode]);

  const closeDrawer = () => {
    setDrawer((current) => (current === "open" ? "closing" : current));
  };

  useEffect(() => {
    if (drawer !== "closing") return;
    const timer = setTimeout(() => setDrawer("closed"), DRAWER_CLOSE_MS);
    return () => clearTimeout(timer);
  }, [drawer]);

  useEffect(() => {
    if (drawer === "closed") return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event) => {
      if (event.key === "Escape") closeDrawer();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [drawer === "closed"]);

  const numberOfDays = calculateNumberOfDays(selectedStartDate, selectedEndDate);
  const rooms = searchRooms?.length ? searchRooms : [{ adults: 1, children: 0 }];
  const roomIndex = Math.min(activeRoom, rooms.length - 1);
  const chosen = selectedAddOns || [];

  // Load the hotel's add-ons. The list is kept in the cart with the hotel it belongs to, so it is
  // fetched once per hotel, and a guest who goes back and picks another hotel doesn't see (or keep)
  // the previous hotel's add-ons.
  useEffect(() => {
    if (!selectedPropertyId || addonPropertyId === selectedPropertyId) return;
    if (addonPropertyId != null) {
      setAddonList([]);
      setSelectedAddOns([]);
    }
    setAddonPropertyId(selectedPropertyId);

    let cancelled = false;
    let settled = false;
    setIsLoading(true);
    // Ported from Filterbar.js's fetchAddOns (~2103-2173) — beacon fired
    // once the add-ons fetch settles, success or failure (real Amritara
    // fires this once, in its finally block, not on entry too).
    getAddOns(config, selectedPropertyId)
      .then((data) => {
        if (cancelled) return;
        // In the order the hotel set in STAAH (Priority 1 first).
        const extras = [...(data?.[0]?.ExtrasData || [])].sort(
          (a, b) => (a?.Priority ?? Infinity) - (b?.Priority ?? Infinity),
        );
        setAddonList(extras);
        postBookingWidged(config, {
          ctaName: "Fetch AddOns",
          propertyId: selectedPropertyId,
          propertyName: selectedPropertyName || "",
          apiName: "add-ons",
          apiUrl: `${config?.staahBaseUrl || ""}/api/cin-api/add-ons`,
          apiStatus: extras.length > 0 ? "Success" : "Data not found",
          apiMessage: extras.length > 0 ? "Success" : "Data not found",
        });
      })
      .catch((err) => {
        // Try again next time the step shows.
        setAddonPropertyId(null);
        postBookingWidged(config, {
          ctaName: "Fetch AddOns",
          propertyId: selectedPropertyId,
          propertyName: selectedPropertyName || "",
          apiName: "add-ons",
          apiUrl: `${config?.staahBaseUrl || ""}/api/cin-api/add-ons`,
          apiStatus: err?.message || "Error",
          apiErrorCode: "1166",
          apiMessage: err?.message || "Error",
        });
      })
      .finally(() => {
        settled = true;
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
      // Left the step before the list arrived: fetch it again next time.
      if (!settled) setAddonPropertyId(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPropertyId]);

  // Mandatory add-ons, forced onto rooms and locked (see isLocked/setQuantity below) so the guest
  // can't remove or requantify them:
  // - config.mandatoryHeadcountAddon (Bawa Udaipur's New Year's Eve gala dinner): the add-on whose
  //   name matches the room's effective headcount. A room whose headcount matches no add-on's name is
  //   left alone rather than guessing.
  // - config.mandatoryDatedAddon (Kondody's 24 Dec / 31 Dec gala dinners): every "... on <day>
  //   <month>" add-on whose night the stay covers, on every room.
  // Runs after add-ons have loaded; with neither option on, it only strips stale locked entries.
  useEffect(() => {
    const anyActive = mandatoryHeadcountAddonActive || mandatoryDatedAddonActive;
    if (anyActive && (!addonList || addonList.length === 0)) return;

    const mandatory = [];

    if (mandatoryHeadcountAddonActive) {
      const addonByHeadcount = new Map();
      for (const addon of addonList) {
        const match = HEADCOUNT_ADDON_NAME_RE.exec(addon?.AddonName || "");
        if (match) addonByHeadcount.set(Number(match[1]), addon);
      }
      rooms.forEach((room, index) => {
        const extraAdultChildren = (room.childAges || []).filter(
          (age) => age !== "" && Number(age) > mandatoryHeadcountChildAdultAge,
        ).length;
        const headcount = (room.adults || 0) + extraAdultChildren;
        const addon = addonByHeadcount.get(headcount);
        if (addon) mandatory.push({ ...addon, roomIndex: index, quantity: 1, locked: true });
      });
    }

    if (mandatoryDatedAddonActive) {
      const nights = stayNights(selectedStartDate, selectedEndDate);
      const dated = addonList.filter((addon) => {
        const night = datedAddonNight(addon);
        return night !== null && nights.has(night);
      });
      rooms.forEach((_, index) => {
        for (const addon of dated) {
          if (!mandatory.some((m) => m.roomIndex === index && m.AddonId === addon.AddonId)) {
            mandatory.push({ ...addon, roomIndex: index, quantity: 1, locked: true });
          }
        }
      });
    }

    // A guest-picked entry for an add-on that is now mandatory on the same room gives way to it.
    const nonLocked = chosen.filter(
      (a) => !a.locked && !mandatory.some((m) => m.roomIndex === (a.roomIndex ?? 0) && m.AddonId === a.AddonId),
    );
    const existingLocked = chosen.filter((a) => a.locked);
    const unchanged =
      mandatory.length === existingLocked.length &&
      mandatory.every((m) =>
        existingLocked.some(
          (e) => (e.roomIndex ?? 0) === m.roomIndex && e.AddonId === m.AddonId && e.quantity === m.quantity,
        ),
      ) &&
      nonLocked.length + existingLocked.length === chosen.length;
    if (unchanged) return;
    setSelectedAddOns([...nonLocked, ...mandatory]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mandatoryHeadcountAddonActive, mandatoryDatedAddonActive, addonList, searchRooms, selectedStartDate, selectedEndDate]);

  // Recompute the cart's add-on totals whenever the selection (or the
  // guest/night counts it depends on) changes. Add-ons for a room the guest
  // has since removed from the search are dropped.
  useEffect(() => {
    const kept = chosen.filter((addon) => (addon.roomIndex ?? 0) < rooms.length);
    if (kept.length !== chosen.length) {
      setSelectedAddOns(kept);
      return;
    }
    // A foldIntoRoomRate add-on (DetailStep.jsx's early check-in) is charged through its own room's
    // check-in-night rate instead of as a separate add-on line (GST-slab correctness, see
    // utils/ratePricing.js's getRoomNightlyBreakdown) — left out here so computeStayTotals doesn't
    // count it twice (once here, once in the room rate).
    const totals = kept
      .filter((addon) => !addon.foldIntoRoomRate)
      .reduce(
        (acc, addon) => {
          const room = rooms[addon.roomIndex ?? 0] || {};
          const { amount, tax } = addonStayCharge(addon, {
            adults: room.adults ?? 1,
            children: room.children ?? 0,
            nights: numberOfDays,
          });
          return { amount: acc.amount + amount, tax: acc.tax + tax };
        },
        { amount: 0, tax: 0 },
      );
    setAddonAmountTotal(totals.amount);
    setAddonTaxTotal(totals.tax);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedAddOns, searchRooms, numberOfDays]);

  const entryFor = (addon) =>
    chosen.find((a) => (a.roomIndex ?? 0) === roomIndex && a.AddonId === addon.AddonId);

  const quantityOf = (addon) => entryFor(addon)?.quantity || 0;
  // Mandatory add-ons (config.mandatoryHeadcountAddon) are added/kept by their own effect above, not
  // by the guest — the card shows them as included, with no way to remove or requantify.
  const isLocked = (addon) => entryFor(addon)?.locked === true;
  // The other add-ons in that same "<N> Adult(s)" group (e.g. this room is 1 adult, so "Gala Dinner 2
  // Adult"/"3 Adult" are disabled, not just left pickable) — only the headcount-matched one locks in.
  const isHeadcountMismatch = (addon) =>
    mandatoryHeadcountAddonActive && !isLocked(addon) && HEADCOUNT_ADDON_NAME_RE.test(addon?.AddonName || "");

  const setQuantity = (addon, quantity) => {
    if (isLocked(addon)) return;
    const others = chosen.filter((a) => !((a.roomIndex ?? 0) === roomIndex && a.AddonId === addon.AddonId));
    const next = Math.max(0, Math.min(addonMaxQuantity(addon), quantity));
    setSelectedAddOns(next > 0 ? [...others, { ...addon, roomIndex, quantity: next }] : others);
  };

  const scrollByCard = (direction) => {
    const el = carouselRef.current;
    if (!el) return;
    const card = el.querySelector(".addon-card");
    const cardWidth = card ? card.clientWidth : 260;
    el.scrollBy({ left: direction * (cardWidth + 14), behavior: "smooth" });
  };

  if (hideAddOnsUI) return null;

  if (!isLoading && visibleAddons.length === 0) {
    return null;
  }

  if (drawerMode && drawer === "closed") return null;

  const selectedCount = chosen.reduce((sum, a) => sum + (a.quantity || 0), 0);

  const section = (
    <div
      className={`be-addons-step${drawerMode ? " be-addons-drawer" : ""}${drawer === "closing" ? " be-addons-drawer--closing" : ""}`}
      {...(drawerMode ? { role: "dialog", "aria-modal": "true", "aria-label": "Enhance your stay with add-ons" } : {})}
    >
      <div className="addons-step-header">
        <h3 className="addons-step-title">Enhance Your Stay (Add-ons)</h3>
        {drawerMode ? (
          <button type="button" className="be-addons-drawer-close" onClick={closeDrawer} aria-label="Close add-ons">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        ) : !isLoading && visibleAddons.length > 1 ? (
          <div className="addons-header-actions">
            <button
              type="button"
              className="carousel-arrow-btn"
              onClick={() => scrollByCard(-1)}
              aria-label="Scroll add-ons left"
            >
              &#8249;
            </button>
            <button
              type="button"
              className="carousel-arrow-btn"
              onClick={() => scrollByCard(1)}
              aria-label="Scroll add-ons right"
            >
              &#8250;
            </button>
          </div>
        ) : null}
      </div>

      {rooms.length > 1 ? (
        <div className="addons-room-tabs" role="tablist" aria-label="Choose add-ons for">
          {rooms.map((_, index) => {
            const count = chosen
              .filter((a) => (a.roomIndex ?? 0) === index)
              .reduce((sum, a) => sum + (a.quantity || 0), 0);
            return (
              <button
                key={index}
                type="button"
                role="tab"
                aria-selected={index === roomIndex}
                className={`addons-room-tab ${index === roomIndex ? "active" : ""}`}
                title={selectedRoom?.[index]?.roomName || undefined}
                onClick={() => setActiveRoom(index)}
              >
                Room {index + 1}
                {count > 0 ? <span className="addons-room-tab-count">{count}</span> : null}
              </button>
            );
          })}
        </div>
      ) : null}

      {isLoading ? (
        <p className="addons-loading-text">Loading add-ons…</p>
      ) : (
        <div className="addons-carousel-container">
          <div className="addons-carousel" ref={carouselRef}>
            {visibleAddons.map((addon) => {
              const quantity = quantityOf(addon);
              const maxQuantity = addonMaxQuantity(addon);
              const locked = isLocked(addon);
              // A mandatory dated add-on (mandatoryDatedAddon) is one dinner, charged once — not per night.
              const unit = addonPriceUnit(locked && datedAddonNight(addon) ? { ...addon, Type: "" } : addon);
              const headcountMismatch = isHeadcountMismatch(addon);
              // STAAH sends the text as AddonDescription.
              const description = addon.AddonDescription || addon.Description;

              return (
                <div key={addon.AddonId} className={`addon-card ${quantity > 0 ? "selected" : ""}`}>
                  <div className="addon-image-wrap">
                    <img
                      className="addon-image"
                      src={addon.Image || "/no_image.jpg"}
                      alt={addon.ImageLabel || addon.AddonName || "Add-on"}
                    />
                    <div className="addon-card-checkbox-overlay">
                      <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="3">
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                    </div>
                  </div>
                  <div className="addon-content">
                    <div className="addon-card-name">{addon.AddonName}</div>
                    {description ? <AddonDescription text={description} /> : null}
                    <div className="addon-card-footer">
                      <span className="addon-card-price">
                        +{formatCurrency(addonDisplayPrice(addon))}
                        {unit ? <span className="addon-card-price-unit"> / {unit}</span> : null}
                      </span>
                      {locked ? (
                        <span
                          className="addon-select-indicator addon-select-indicator--locked"
                          aria-label={`${addon.AddonName || "Add-on"} included automatically`}
                        >
                          ✓ Included
                        </span>
                      ) : headcountMismatch ? (
                        <span
                          className="addon-select-indicator addon-select-indicator--disabled"
                          aria-label={`${addon.AddonName || "Add-on"} is not available for this room`}
                        >
                          Not Applicable
                        </span>
                      ) : quantity === 0 ? (
                        <button type="button" className="addon-select-indicator" onClick={() => setQuantity(addon, 1)}>
                          + Add
                        </button>
                      ) : maxQuantity === 1 ? (
                        <button
                          type="button"
                          className="addon-select-indicator"
                          onClick={() => setQuantity(addon, 0)}
                          aria-label={`Remove ${addon.AddonName || "add-on"}`}
                        >
                          ✓ Added
                        </button>
                      ) : (
                        <div className="addon-qty">
                          <button
                            type="button"
                            onClick={() => setQuantity(addon, quantity - 1)}
                            aria-label={`One less ${addon.AddonName || "add-on"}`}
                          >
                            −
                          </button>
                          <span>{quantity}</span>
                          <button
                            type="button"
                            onClick={() => setQuantity(addon, quantity + 1)}
                            disabled={quantity >= maxQuantity}
                            aria-label={`One more ${addon.AddonName || "add-on"}`}
                          >
                            +
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {drawerMode ? (
        <div className="be-addons-drawer-footer">
          <button type="button" className="be-addons-drawer-skip" onClick={closeDrawer}>
            Skip
          </button>
          <button type="button" className="be-addons-drawer-continue" onClick={closeDrawer}>
            {selectedCount > 0 ? `Continue (${selectedCount} selected)` : "Continue"}
          </button>
        </div>
      ) : null}
    </div>
  );

  if (!drawerMode) return section;

  return (
    <>
      <div
        className={`be-addons-drawer-backdrop${drawer === "closing" ? " be-addons-drawer-backdrop--closing" : ""}`}
        onClick={closeDrawer}
        aria-hidden="true"
      />
      {section}
    </>
  );
}

const DRAWER_QUERY = "(max-width: 768px)";
const DRAWER_CLOSE_MS = 280;

// Whether the media query matches (false on the server and until mounted). `enabled` false skips
// listening altogether.
function useMediaQuery(query, enabled) {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    if (!enabled || typeof window === "undefined" || !window.matchMedia) return;
    const list = window.matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener("change", update);
    return () => list.removeEventListener("change", update);
  }, [query, enabled]);
  return matches;
}
