"use client";

import { useState, useEffect, useRef } from "react";
import { useSearchContext } from "../../context/SearchContext.js";
import { useStayContext } from "../../context/StayContext.js";
import { useCartContext } from "../../context/CartContext.js";
import { useConfig, resolveHotelFlag } from "../../config/configContext.js";
import { formatDisplayDate } from "../../utils/date.js";
import { computeStayTotals } from "../../utils/ratePricing.js";
import { addonStayCharge } from "../../utils/addonPricing.js";
import { addonsForStay } from "../../utils/datedAddons.js";
import { resolvePaymentOptions } from "../../utils/paymentOptions.js";
import { CouponComponent } from "./CouponComponent.js";
import { DateRangeModal } from "../SearchBar/DateRangeModal.js";
import { GuestsModal } from "../SearchBar/GuestsModal.js";
import "./CartOverview.css";

const modifyLinkStyle = {
  fontSize: "0.75rem",
  color: "var(--be-color-primary, #846836)",
  fontWeight: 600,
  cursor: "pointer",
  textDecoration: "underline",
  textUnderlineOffset: "2px",
};

const WEEKDAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function formatCurrency(value) {
  return `₹${Math.round(value || 0).toLocaleString("en-IN")}`;
}

/** "Wed, 15 Jul" — used only for the per-night price/GST breakdown rows. */
function formatNightLabel(date) {
  if (!date) return "";
  return `${WEEKDAYS_SHORT[date.getDay()]}, ${date.getDate()} ${MONTHS_SHORT[date.getMonth()]}`;
}

function ChevronIcon({ open }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      style={{
        transform: open ? "rotate(180deg)" : "none",
        transition: "transform 0.2s ease",
      }}
    >
      <polyline points="6 9 12 15 18 9" />
    </svg>
  );
}

/**
 * Persistent cart sidebar shown alongside the guest-details/add-ons step.
 * Visual spec ported 1:1 from bawa-hotels-next; pricing/summary logic is
 * real (unlike Amritara's CartOverview.js, which was never rendered
 * anywhere and never applied the promo discount to its total) — every
 * figure here comes from utils/ratePricing.js's computeStayTotals, the same
 * function DetailStep.jsx's real payment submission uses, so what's shown
 * here and what actually gets charged can never drift apart.
 */
export function CartOverview({ onModifyRooms, onModifyProperty }) {
  const {
    selectedPropertyId,
    selectedPropertyName,
    selectedStartDate,
    selectedEndDate,
    searchRooms,
    isDayUse,
  } = useSearchContext();
  const { selectedRoom, cancellationPolicyState, isRatesRefreshing } = useStayContext();
  const config = useConfig();
  const { payNow: payNowEnabled, payLater: payLaterEnabled } = resolvePaymentOptions(config, {
    propertyId: selectedPropertyId,
    propertyName: selectedPropertyName,
  });
  const {
    addonAmountTotal,
    addonTaxTotal,
    selectedAddOns,
    promoCodeContext,
    promoCodeError,
    setPromoCodeError,
    addonList,
    addonsDrawerRequest,
    setAddonsDrawerRequest,
  } = useCartContext();
  // config.lockCartEdits: no Modify links and no promo code changes in the cart.
  const canEditCart =
    resolveHotelFlag(config?.lockCartEdits, {
      propertyId: selectedPropertyId,
      propertyName: selectedPropertyName,
      startDate: selectedStartDate,
      endDate: selectedEndDate,
      rooms: searchRooms,
    }) !== true;
  // Phone add-ons drawer (config.mobileAddOnsDrawer): an "Add-ons … Modify" row reopens it.
  const showAddonsRow =
    resolveHotelFlag(config?.enableAddOns, {
      propertyId: selectedPropertyId,
      propertyName: selectedPropertyName,
      startDate: selectedStartDate,
      endDate: selectedEndDate,
    }) === true &&
    !!config.mobileAddOnsDrawer &&
    addonsForStay(addonList, {
      datedActive:
        resolveHotelFlag(config?.mandatoryDatedAddon, {
          propertyId: selectedPropertyId,
          propertyName: selectedPropertyName,
          startDate: selectedStartDate,
          endDate: selectedEndDate,
        }) === true,
      startDate: selectedStartDate,
      endDate: selectedEndDate,
    }).length > 0;
  const addonsCount = (selectedAddOns || []).reduce((sum, addon) => sum + (addon.quantity || 0), 0);

  const [isBaseCostOpen, setIsBaseCostOpen] = useState(false);
  const [isGstOpen, setIsGstOpen] = useState(false);
  const [isAddonsOpen, setIsAddonsOpen] = useState(false);
  const [isPolicyExpanded, setIsPolicyExpanded] = useState(false);
  const [showDateModal, setShowDateModal] = useState(false);
  const [showGuestsModal, setShowGuestsModal] = useState(false);
  const [showPromoInput, setShowPromoInput] = useState(false);
  // Mirrors real Amritara's StayStep.js cartDisplayMobile (default
  // collapsed) — the itemized breakdown below the header starts collapsed
  // on mobile so the guest details form isn't pushed far down the page by
  // it; CSS (see .cart-body-scroll's mobile rule in CartOverview.css)
  // scopes the collapse to mobile widths only, so this state has no effect
  // at desktop widths where the body always shows regardless of it. Always
  // starts collapsed, even when rooms are already selected on mount (e.g.
  // returning from payment gateway failure) — only a room being selected
  // *after* the guest is already looking at this screen should auto-expand
  // it (see the effect below), not whatever was already selected on load.
  const [isMobileExpanded, setIsMobileExpanded] = useState(false);

  // Auto-expand cart on mobile the moment rooms first become selected while
  // the guest is on this screen, so they can immediately see their selected
  // rooms and totals without tapping to expand. Tracked via a ref (not
  // `isMobileExpanded` as a dependency) so this only fires on a genuine
  // no-rooms -> has-rooms transition — otherwise, with rooms already
  // selected, this would re-run and re-force the panel open every time the
  // guest collapses it themselves. Seeded with the room state already
  // present at mount so a pre-existing selection isn't treated as a fresh
  // transition and doesn't override the collapsed default above.
  const hadRoomsRef = useRef((selectedRoom && selectedRoom.length > 0) || false);
  useEffect(() => {
    const hasRooms = selectedRoom && selectedRoom.length > 0;
    if (hasRooms && !hadRoomsRef.current) {
      setIsMobileExpanded(true);
    }
    hadRoomsRef.current = hasRooms;
  }, [selectedRoom]);

  const totalAdults = (searchRooms || []).reduce(
    (sum, r) => sum + (r.adults || 0),
    0,
  );
  const totalChildren = (searchRooms || []).reduce(
    (sum, r) => sum + (r.children || 0),
    0,
  );
  const guestsSummary = `${totalAdults} Adult${totalAdults === 1 ? "" : "s"}${
    totalChildren > 0
      ? `, ${totalChildren} Child${totalChildren === 1 ? "" : "ren"}`
      : ""
  }`;

  const {
    nights,
    rooms,
    roomBaseCost,
    roomSurcharges,
    gstTotal,
    extraChildChargeTotal,
    extraAdultChargeTotal,
    taxesAndFeesTotal,
    taxByName,
    addonAmount,
    grandTotal,
    perNightBreakdown,
    totalSavings,
  } = computeStayTotals({
    selectedRoom,
    selectedStartDate,
    selectedEndDate,
    selectedAddOns,
    addonAmountTotal,
    addonTaxTotal,
  });

  const addonCount = (selectedAddOns || []).length;
  const totalPayable = grandTotal;

  // Extra-child surcharge is shown folded into Base Stay Cost, room-wise,
  // not as its own Taxes & Fees line — these two are display-only
  // re-buckets of the same figures; grandTotal/taxesAndFeesTotal (what
  // DetailStep.jsx actually charges) are untouched.
  const baseStayCostDisplay = roomBaseCost + extraChildChargeTotal;
  const taxesAndFeesDisplay = taxesAndFeesTotal - extraChildChargeTotal;

  return (
    <div className="cart-sidebar">
      <div
        className="cart-sidebar-header cart-sidebar-header-toggle"
        onClick={() => setIsMobileExpanded((v) => !v)}
        role="button"
        tabIndex={0}
      >
        <h4 className="cart-sidebar-title">
          <svg
            className="cart-sidebar-title-icon"
            viewBox="0 0 24 24"
            width="16"
            height="16"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
            <line x1="16" y1="2" x2="16" y2="6" />
            <line x1="8" y1="2" x2="8" y2="6" />
            <line x1="3" y1="10" x2="21" y2="10" />
          </svg>
          Booking Cart Summary
          {/* Mirrors real Amritara's StayStep.js cart header (~1483/1488),
              which appends " - You Saved INR X" straight onto the "Booking
              Details" title instead of a separate summary row. */}
          {totalSavings > 0 ? (
            <span className="cart-sidebar-savings">
              {" "}
              - You Saved {formatCurrency(totalSavings)}
            </span>
          ) : null}
        </h4>
        {/* Mobile-only (see CartOverview.css) — desktop never shows this
            toggle since the body below is never collapsed there. */}
        <span className="cart-sidebar-mobile-chevron">
          <ChevronIcon open={isMobileExpanded} />
        </span>
      </div>

      <div
        className={`cart-body-scroll${isMobileExpanded ? " be-mobile-expanded" : ""}`}
      >
        {/* Mobile-only compact preview of the essentials (dates, guests,
            total) — same content that's still readable/actionable while
            the itemized breakdown below stays collapsed, matching real
            Amritara's collapsed "Booking Details" card (dates+Modify,
            guests+Modify, Total, nothing else) before it's tapped open. */}
        <div className="cart-mobile-collapsed-summary">
          <div className="cart-mobile-collapsed-row">
            <span>{selectedPropertyName || "—"}</span>
            {canEditCart && (
              <span style={modifyLinkStyle} onClick={onModifyProperty}>
                Modify
              </span>
            )}
          </div>
          <div className="cart-mobile-collapsed-row">
            <span>
              {/* Same isDayUse branch as the "Stay & Guests" section below
                  (its own Check-in/Check-out row) — a day-use booking's
                  checkout is the SAME calendar day as check-in, not
                  selectedEndDate (which the search still carries as the
                  next day internally). Showing selectedEndDate here
                  unconditionally, like a normal overnight stay, is what
                  made this compact preview disagree with the detailed
                  section right below it once expanded. */}
              {isDayUse
                ? formatDisplayDate(selectedStartDate)
                : `${formatDisplayDate(selectedStartDate)} - ${formatDisplayDate(selectedEndDate)}`}
            </span>
            {canEditCart && (
              <span style={modifyLinkStyle} onClick={() => setShowDateModal(true)}>
                Modify
              </span>
            )}
          </div>
          <div className="cart-mobile-collapsed-row">
            <span>{guestsSummary}, {searchRooms?.length || 0} Room{(searchRooms?.length || 0) === 1 ? "" : "s"}</span>
            {canEditCart && (
              <span style={modifyLinkStyle} onClick={() => setShowGuestsModal(true)}>
                Modify
              </span>
            )}
          </div>
          {showAddonsRow ? (
            <div className="cart-mobile-collapsed-row cart-mobile-collapsed-row--addons">
              <span>{addonsCount > 0 ? `Add-ons: ${addonsCount} selected` : "No add-ons selected"}</span>
              <span
                style={modifyLinkStyle}
                role="button"
                tabIndex={0}
                onClick={() => setAddonsDrawerRequest((addonsDrawerRequest || 0) + 1)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    setAddonsDrawerRequest((addonsDrawerRequest || 0) + 1);
                  }
                }}
              >
                {addonsCount > 0 ? "Modify" : "Add"}
              </span>
            </div>
          ) : null}
        </div>

        {/* Selected Property */}
        <div className="cart-section">
          <div className="cart-section-header">
            <h5 className="cart-section-title">Selected Property</h5>
            {canEditCart && (
              <span style={modifyLinkStyle} onClick={onModifyProperty}>
                Modify
              </span>
            )}
          </div>
          <p className="cart-line">{selectedPropertyName || "—"}</p>
        </div>

        {/* Stay & Guests */}
        <div className="cart-section">
          <h5 className="cart-section-title">Stay &amp; Guests</h5>

          <div className="cart-stay-summary">
            <div className="cart-stay-date">
              <span className="cart-stay-date-value">
                {formatDisplayDate(selectedStartDate) || "—"}
              </span>
              <span className="cart-stay-date-label">Check-in</span>
            </div>
            <div className="cart-stay-middle">
              {!isDayUse && (
                <span className="cart-stay-nights">
                  {nights} Night{nights === 1 ? "" : "s"}
                </span>
              )}
              <span className="cart-stay-line" aria-hidden="true" />
              <span className="cart-stay-guests">{guestsSummary}</span>
            </div>
            <div className="cart-stay-date cart-stay-date-right">
              <span className="cart-stay-date-value">
                {formatDisplayDate(
                  isDayUse ? selectedStartDate : selectedEndDate,
                ) || "—"}
              </span>
              <span className="cart-stay-date-label">Check-out</span>
            </div>
          </div>

          {canEditCart && (
          <div className="cart-stay-links">
            <span
              style={modifyLinkStyle}
              onClick={() => setShowDateModal(true)}
            >
              Modify Dates
            </span>
            <span className="cart-stay-links-divider">|</span>
            <span
              style={modifyLinkStyle}
              onClick={() => setShowGuestsModal(true)}
            >
              Modify Guests
            </span>
            {!promoCodeContext && (
              <>
                <span className="cart-stay-links-divider">|</span>
                <span
                  style={modifyLinkStyle}
                  onClick={() => {
                    setPromoCodeError("");
                    setShowPromoInput((v) => !v);
                  }}
                >
                  {showPromoInput ? "Cancel Promo" : "Add Promocode"}
                </span>
              </>
            )}
          </div>
          )}

          {canEditCart && (showPromoInput || promoCodeContext) && (
            <CouponComponent
              isOpen={showPromoInput}
              onClose={() => setShowPromoInput(false)}
            />
          )}
          {/* config.rejectCartPromoNotValidForRooms: a cart promo that didn't cover the cart's packages. */}
          {promoCodeError && !promoCodeContext ? (
            <div style={{ fontSize: "0.7rem", color: "#c0392b", marginTop: "6px" }}>{promoCodeError}</div>
          ) : null}
        </div>

        {/* Accommodation & Rate — one line per room slot. Mirrors Filterbar.js's
            cart-sidebar summary: an empty slot renders a clickable "Room N :
            Select Room" placeholder, a filled slot renders its name/package/
            price plus "Modify" — both target that exact slot via
            onModifyRooms(index), which sets StayContext's
            activeRoomSlotIndex before navigating back to step 1. */}
        <div className="cart-section">
          <h5 className="cart-section-title">Accommodation &amp; Rate</h5>
          {(selectedRoom || []).length > 0 ? (
            (selectedRoom || []).map((room, index) =>
              room?.roomId ? (
                <div
                  // Keyed by the room SLOT's own identity (room.id, same as
                  // the placeholder branch below), not by which room+rate
                  // was picked for it — two different slots picking the
                  // identical room+rate (e.g. two "Deluxe Room, Best
                  // Available Rate" bookings) previously collided on the
                  // same key since roomId+rateId was all it was keyed on.
                  key={room?.id ?? index}
                >
                  {/* This used to also render a "Maximum N guests/adults/
                      children are allowed" warning right here whenever a
                      room ended up over its own capacity (ported from real
                      Amritara's CartOverview.js ~598-622) — moved to
                      GuestsPicker.jsx instead (shown inline under the actual
                      +/- counter, with the button disabled once at the
                      limit) so the guest sees it at the moment they'd go
                      over, not as an after-the-fact notice back on this
                      summary page. DetailStep.jsx's proceedToPay still
                      enforces the same three limits at submit time
                      regardless, so an over-capacity room still can't
                      silently reach payment even if this slipped through. */}
                  <div className="cart-room-row">
                    <div>
                      <p className="cart-room-name">
                        Room {index + 1}: {room.roomName}
                      </p>
                      <p className="cart-room-package">{room.roomPackage}</p>
                    </div>
                    <div className="cart-room-right">
                      <p className="cart-room-price">
                        {formatCurrency(
                          room?.packageRate ?? room?.roomRateWithTax,
                        )}
                      </p>
                      {canEditCart && (
                        <span
                          style={modifyLinkStyle}
                          onClick={() => onModifyRooms?.(index)}
                        >
                          Modify
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <div
                  className="cart-room-row cart-room-row-placeholder"
                  key={room?.id ?? index}
                >
                  <span
                    className="cart-room-select-link"
                    onClick={() => onModifyRooms?.(index)}
                  >
                    Room {index + 1} : Select Room
                  </span>
                </div>
              ),
            )
          ) : (
            <p className="cart-line cart-line-muted">No rooms selected.</p>
          )}
        </div>

        {/* Cancellation Policy — omitted entirely when there's nothing to show */}
        {cancellationPolicyState ? (
          <div className="cart-section">
            <h5 className="cart-section-title">Cancellation Policy</h5>
            <p className="cart-line cart-line-muted">
              {isPolicyExpanded || cancellationPolicyState.length <= 60
                ? cancellationPolicyState
                : `${cancellationPolicyState.slice(0, 60)}…`}{" "}
              {cancellationPolicyState.length > 60 && (
                <span
                  style={modifyLinkStyle}
                  onClick={() => setIsPolicyExpanded((v) => !v)}
                >
                  {isPolicyExpanded ? "Show Less" : "Read More"}
                </span>
              )}
            </p>
          </div>
        ) : null}

        {/* Pricing breakdown — two expandable groups (Base Stay Cost / GST),
            each decomposed per-night. Real Amritara's own StayStep.js cart
            widget (~1657-1685) breaks "Price" down the same way — per room,
            per actual calendar date — because nightly OBP rates genuinely
            differ (weekday/weekend pricing etc); computeStayTotals's
            perNightBreakdown now sums each room's own per-date rate data
            (getRoomNightlyBreakdown) rather than repeating one flat
            rate-times-nights figure, so what's shown here matches what
            real Amritara actually charges for a stay with varying nightly
            rates. */}
        <div className="cart-section">
          <div
            className="cart-accordion-row"
            onClick={() => setIsBaseCostOpen((v) => !v)}
          >
            <span className="cart-accordion-label">
              Base Stay Cost{!isDayUse && ` (${nights} night${nights === 1 ? "" : "s"})`}{" "}
              <ChevronIcon open={isBaseCostOpen} />
            </span>
            <span className="cart-accordion-value">
              {formatCurrency(baseStayCostDisplay)}
            </span>
          </div>

          {isBaseCostOpen && (
            <div className="cart-accordion-body">
              {perNightBreakdown.map((night, i) => {
                const nightTotal = night.rooms.reduce(
                  (sum, r) => sum + r.amount,
                  0,
                );
                return (
                  <div className="cart-night-block" key={i}>
                    <div className="cart-night-header">
                      <span>
                        {isDayUse
                          ? formatNightLabel(night.date)
                          : `Night ${i + 1}: ${formatNightLabel(night.date)}`}
                      </span>
                      <span>{formatCurrency(nightTotal)}</span>
                    </div>
                    {night.rooms.map((r, ri) => (
                      <div className="cart-night-line" key={ri}>
                        <span>
                          Room {ri + 1}: {r.roomName}
                        </span>
                        <span>{formatCurrency(r.amount)}</span>
                      </div>
                    ))}
                  </div>
                );
              })}
              {/* Extra-child surcharge, room-wise — shown here (base stay
                  cost) rather than under Taxes & Fees, since it's part of
                  what's charged for occupying the room, not a tax. */}
              {extraChildChargeTotal > 0 ? (
                <div className="cart-night-block">
                  <div className="cart-night-header">
                    <span>Extra Child Rate</span>
                    <span>{formatCurrency(extraChildChargeTotal)}</span>
                  </div>
                  {(roomSurcharges || []).map((s, i) =>
                    s.extraChildRoomCharge > 0 ? (
                      <div className="cart-night-line" key={s.roomId ?? i}>
                        <span>
                          Room {i + 1}: {rooms?.[i]?.roomName}
                        </span>
                        <span>{formatCurrency(s.extraChildRoomCharge)}</span>
                      </div>
                    ) : null,
                  )}
                </div>
              ) : null}
            </div>
          )}

          {/* Stay Add-ons: their own group, like Base Stay Cost and Taxes &
              Fees. Amounts are before tax; each add-on's tax is under Taxes &
              Fees. */}
          {addonCount > 0 ? (
            <>
              <div
                className="cart-accordion-row"
                onClick={() => setIsAddonsOpen((v) => !v)}
              >
                <span className="cart-accordion-label">
                  Stay Add-ons ({addonCount}) <ChevronIcon open={isAddonsOpen} />
                </span>
                <span className="cart-accordion-value">
                  {formatCurrency(addonAmount)}
                </span>
              </div>

              {isAddonsOpen && (
                <div className="cart-accordion-body">
                  <div className="cart-night-block">
                    {selectedAddOns.map((addon) => {
                      const roomIndex = addon?.roomIndex ?? 0;
                      const searchRoom = searchRooms?.[roomIndex] || {};
                      const { amount } = addonStayCharge(addon, {
                        adults: searchRoom.adults ?? 1,
                        children: searchRoom.children ?? 0,
                        nights: nights || 1,
                      });
                      // Early check-in shows its time, not its STAAH unit count ("at 10 AM", not "× 3").
                      const quantity = addon?.earlyCheckinTime
                        ? ` at ${addon.earlyCheckinTime}`
                        : Number(addon?.quantity) > 1
                          ? ` × ${addon.quantity}`
                          : "";
                      const room = (searchRooms?.length || 0) > 1 ? ` (Room ${roomIndex + 1})` : "";
                      return (
                        <div className="cart-night-line" key={`${roomIndex}-${addon?.AddonId}`}>
                          <span>
                            {addon?.AddonName}
                            {quantity}
                            {room}
                          </span>
                          <span>{formatCurrency(amount)}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          ) : null}

          <div
            className="cart-accordion-row"
            onClick={() => setIsGstOpen((v) => !v)}
          >
            <span className="cart-accordion-label">
              Taxes &amp; Fees <ChevronIcon open={isGstOpen} />
            </span>
            <span className="cart-accordion-value">
              {formatCurrency(taxesAndFeesDisplay)}
            </span>
          </div>

          {isGstOpen && (
            <div className="cart-accordion-body">
              {/* Itemized by real STAAH tax Name (ratePricing.js's
                  taxByName — see getRoomNightlyBreakdown's doc comment) —
                  usually just "GST", but shows any other real named tax
                  component STAAH returns instead of collapsing everything
                  into a single hardcoded "GST" line. Falls back to the
                  plain gstTotal figure only if taxByName is empty despite
                  gstTotal being non-zero (shouldn't happen, but never hide
                  a real charge over a display-only gap). */}
              {Object.keys(taxByName || {}).length > 0 ? (
                Object.entries(taxByName)
                  .filter(([, amount]) => amount > 0)
                  .map(([name, amount]) => (
                    <div className="cart-night-line" key={name}>
                      <span>{name}</span>
                      <span>{formatCurrency(amount)}</span>
                    </div>
                  ))
              ) : gstTotal > 0 ? (
                <div className="cart-night-line">
                  <span>GST</span>
                  <span>{formatCurrency(gstTotal)}</span>
                </div>
              ) : null}
              {/* Extra-adult surcharge (computeRoomSurcharge) — extra-child
                  surcharge is shown under Base Stay Cost instead (room-wise),
                  not here; see that section above. */}
              {extraAdultChargeTotal > 0 ? (
                <div className="cart-night-line">
                  <span>Extra Adult Rate</span>
                  <span>{formatCurrency(extraAdultChargeTotal)}</span>
                </div>
              ) : null}
              {/* Per-room, per-night tax breakdown — this package's own
                  enhancement beyond real Amritara (which only ever shows
                  one flat tax total for the whole stay, see StayStep.js's
                  taxList rendering) — matches the per-night Base Stay Cost
                  breakdown just above, useful when nightly OBP rates (and
                  therefore nightly tax) genuinely differ. Was commented out
                  because every r.tax here used to always be 0 — fixed now
                  that getRoomNightlyBreakdown actually returns real
                  per-night tax instead of silently dropping it. */}
              {perNightBreakdown.map((night, i) => {
                const nightTax =
                  night.rooms.reduce((sum, r) => sum + r.tax, 0) +
                  night.addonTax;
                if (nightTax <= 0) return null;
                return (
                  <div className="cart-night-block" key={i}>
                    <div className="cart-night-header">
                      <span>
                        {isDayUse
                          ? `${formatNightLabel(night.date)} GST`
                          : `Night ${i + 1}: ${formatNightLabel(night.date)} GST`}
                      </span>
                      <span>{formatCurrency(nightTax)}</span>
                    </div>
                    {night.rooms.map((r, ri) =>
                      r.tax > 0 ? (
                        <div className="cart-night-line" key={ri}>
                          <span>
                            Room {ri + 1}: {r.roomName}
                          </span>
                          <span>{formatCurrency(r.tax)}</span>
                        </div>
                      ) : null,
                    )}
                    {night.addonTax > 0 ? (
                      <div className="cart-night-line">
                        <span>Stay Add-ons GST</span>
                        <span>{formatCurrency(night.addonTax)}</span>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}

          {/* No discount amount is shown here on purpose — there isn't one
              to show. Whatever a valid promo code actually discounts is
              applied server-side, baked directly into the room rates
              StayStep re-fetches once promoCodeContext changes; there's no
              separate client-known figure to display next to it (a
              hardcoded em-dash used to sit here claiming a discount with
              no real value behind it — misleading, since applying a promo
              code changed nothing else the guest could see). */}
          {promoCodeContext ? (
            <div className="cart-price-row cart-price-row-discount">
              <span>Promo code applied</span>
              <span className="cart-line-muted">reflected in rate above</span>
            </div>
          ) : null}
        </div>
      </div>

      <div className="cart-sidebar-footer">
        <div className="cart-total-row">
          <span>Total Stay Cost</span>
          <span className="cart-total-amount">
            {formatCurrency(totalPayable)}
          </span>
        </div>
        {/* Submits the guest-details form (Wizard.jsx's step 2) from outside
            it via the HTML form attribute — there's no separate card-entry
            step to navigate to first, matching real Amritara's "Confirm &
            Pay" flow (see DetailStep.jsx). Both buttons share the same
            form/handler; DetailStep.jsx's handleSubmit tells them apart via
            e.submitter (the actual button clicked), keyed off name/value —
            same reservation-creation call either way, only the
            form_of_payment sent to the payment redirect differs. */}
        {/* config.enablePayNow / enablePayLater (utils/paymentOptions.js): either button alone takes
            the primary button's style; with both, Pay Now is primary and Pay Later follows an "OR". */}
        {payNowEnabled ? (
          <>
            <button
              type="submit"
              form="be-guest-details-form"
              name="formOfPayment"
              value="pay_now"
              className="cart-pay-btn"
              disabled={isRatesRefreshing}
              // Room/rate data is mid-refresh (a property/date change just
              // triggered a refetch, or the guest hit Search) — submitting
              // against it here would book whatever was selected under the
              // OLD rates, not what's about to load in.
              title={isRatesRefreshing ? "Updating rates…" : undefined}
            >
              Pay &amp; Confirm Booking <span aria-hidden="true">&rarr;</span>
            </button>
            {payLaterEnabled ? (
              <div className="cart-pay-divider" role="separator">
                <span>OR</span>
              </div>
            ) : null}
          </>
        ) : null}
        {payLaterEnabled ? (
          <button
            type="submit"
            form="be-guest-details-form"
            name="formOfPayment"
            value="pay_later"
            className={payNowEnabled ? "cart-pay-later-btn" : "cart-pay-btn"}
            disabled={isRatesRefreshing}
            title={isRatesRefreshing ? "Updating rates…" : undefined}
          >
            Book Now &amp; Pay Later
          </button>
        ) : null}
      </div>

      {/* Both modals read/write SearchContext directly (no local copy of
          the dates/guests), so a change made here is reflected everywhere
          else in the app immediately — the search bar, StayStep's search,
          etc. */}
      <DateRangeModal
        isOpen={showDateModal}
        onClose={() => setShowDateModal(false)}
      />
      <GuestsModal
        isOpen={showGuestsModal}
        onClose={() => setShowGuestsModal(false)}
      />
    </div>
  );
}
