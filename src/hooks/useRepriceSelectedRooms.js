"use client";

import { useEffect, useRef } from "react";
import { useConfig } from "../config/configContext.js";
import { useSearchContext } from "../context/SearchContext.js";
import { useStayContext } from "../context/StayContext.js";
import { useCartContext } from "../context/CartContext.js";
import { getRoomsRates, getInventory } from "../api/rates.js";
import {
  mergeRoomContentWithRates,
  buildRoomSelection,
  computeSelectionSavings,
} from "../utils/ratePricing.js";
import { formatIsoDate } from "../utils/date.js";
import { decodeBase64 } from "../utils/base64.js";
import { addPromoMemberRates, fetchPromoMemberInventory } from "../utils/promoMemberRates.js";

/**
 * Re-prices every already-selected room slot whenever the guest changes
 * dates, guest counts, or the promo code from OUTSIDE step 1 — the cart
 * sidebar's own "Modify Dates"/"Modify Guests"/promo controls
 * (DateRangeModal, GuestsModal, CouponComponent) only ever write to
 * SearchContext/CartContext directly; nothing re-fetched or recomputed the
 * ALREADY-selected rooms' frozen prices, so the cart kept showing whatever
 * was priced at the moment of the original room selection regardless of
 * what the guest changed afterward. Mirrors StayStep.jsx's own
 * fetch -> merge -> buildRoomSelection pipeline, scoped down to just the
 * rooms already in `selectedRoom` (no full room list, no loading UI) — this
 * runs from any step, not just step 1, since that's where these controls
 * live (the cart sidebar renders on every step past room selection).
 *
 * Same-room, same-rate re-price only, by design (a guest's explicit choice
 * over the alternative of bouncing them back to room selection on every
 * date/guest edit): if a previously-selected room/rate no longer exists in
 * the new dates' response — sold out, or genuinely unavailable for the new
 * guest count — that slot's price is left exactly as it was rather than
 * cleared or zeroed, so the cart never shows a broken/blank price. A
 * consumer wanting stricter behavior (force back to step 1 on any change)
 * would need its own logic instead of this hook.
 *
 * Mount once, near the root of whichever step renders the cart sidebar
 * (Wizard.jsx already does this) — safe to have active on every step, since
 * it no-ops whenever nothing has actually changed or nothing is selected
 * yet.
 */
export function useRepriceSelectedRooms() {
  const config = useConfig();
  const { selectedPropertyId, selectedPropertyName, selectedStartDate, selectedEndDate, searchRooms } =
    useSearchContext();
  const { selectedRoom, setSelectedRoom, setIsRatesRefreshing, propertyInfantAge } =
    useStayContext();
  const {
    promoCodeContext,
    setPromoCodeContext,
    setPromoCodeCustomerContext,
    cartPromoPending,
    setCartPromoPending,
    setPromoCodeError,
  } = useCartContext();

  const checkInParam = selectedStartDate ? formatIsoDate(selectedStartDate) : "";
  const checkOutParam = selectedEndDate ? formatIsoDate(selectedEndDate) : "";
  // Includes adults/children/childAges (not just id) — a guest-count OR
  // child-age edit on an existing slot has to trigger a reprice too, the
  // same reasoning as StayStep.jsx's own searchRooms->selectedRoom sync key.
  // Without childAges here, picking a child's age from the cart sidebar's
  // "Modify Guests" on step 2 never re-ran this hook at all (adults/children
  // hadn't changed), so the Extra Child Rate never updated for that age pick.
  const searchRoomsKey = (searchRooms || [])
    .map(
      (r) =>
        `${r.id}:${r.adults}:${r.children}:${(r.childAges || []).join("-")}`,
    )
    .join(",");
  const repriceKey = `${selectedPropertyId || ""}|${checkInParam}|${checkOutParam}|${searchRoomsKey}|${promoCodeContext || ""}|${propertyInfantAge}`;

  const lastKeyRef = useRef(null);
  const isFirstRunRef = useRef(true);

  useEffect(() => {
    if (isFirstRunRef.current) {
      // Captures the key this hook mounted with (the dates/guests/promo the
      // rooms were ORIGINALLY priced for at selection time) without
      // re-fetching anything — only actual CHANGES after this point should
      // trigger a reprice.
      isFirstRunRef.current = false;
      lastKeyRef.current = repriceKey;
      return;
    }
    if (repriceKey === lastKeyRef.current) return;
    lastKeyRef.current = repriceKey;

    // config.rejectCartPromoNotValidForRooms: this reprice is for a promo just applied from the cart.
    // cartPromoPending stays true until the check below is done, so the cart shows "Checking promo
    // code…" instead of "Promo: … Remove" for a code that may still be rejected.
    const checkCartPromo =
      config?.rejectCartPromoNotValidForRooms === true && cartPromoPending && !!promoCodeContext;

    const hasAnySelection = (selectedRoom || []).some((r) => r?.roomId);
    if (!hasAnySelection || !selectedPropertyId || !checkInParam || !checkOutParam) {
      if (cartPromoPending) setCartPromoPending(false);
      return;
    }
    if (cartPromoPending && !checkCartPromo) setCartPromoPending(false);

    let cancelled = false;

    // Same flag StayStep.jsx's own fetch sets — CartOverview.jsx disables
    // Pay & Confirm/Pay Later while it's true, so a guest can't submit a
    // booking against a room/rate slot that's mid-reprice here (this hook
    // is exactly the path "Modify Dates"/"Modify Guests" from the cart
    // sidebar on step 2 goes through — StayStep isn't even mounted there,
    // so its own fetch effect never runs for this edit path at all).
    setIsRatesRefreshing(true);

    (async () => {
      try {
        // Reads adults/children from searchRooms (by slot id), not from
        // selectedRoom's own copy of those fields — selectedRoom's copy is
        // kept in sync by useSyncSelectedRoomsWithSearch.js's own effect,
        // but effects run in call order within a render and this hook has
        // no guarantee it runs after that one commits first. Going straight
        // to searchRooms (already in scope via useSearchContext above)
        // sidesteps that ordering question entirely instead of depending on
        // it.
        const searchRoomsById = new Map((searchRooms || []).map((sr) => [sr.id, sr]));
        const freshGuests = (slot) => searchRoomsById.get(slot.id) || slot;

        // Built from searchRooms directly (not selectedRoom) — this hook's
        // own network round-trip can take long enough that a room gets
        // added/removed via "Modify Guests" while it's in flight, and
        // searchRooms (not this effect's closed-over selectedRoom) is the
        // up-to-date source of which slots currently exist.
        const guestSlotsOnly = (searchRooms || []).map((sr) => ({
          id: sr.id,
          adults: sr.adults,
          children: sr.children,
          childAges: sr.childAges,
          infantAge: propertyInfantAge,
          roomId: "",
        }));

        const [contentData, inventoryData, promoMemberRooms] = await Promise.all([
          getRoomsRates(config, {
            propertyId: selectedPropertyId,
            checkInDate: checkInParam,
            checkOutDate: checkOutParam,
            promoCode: promoCodeContext,
          }),
          getInventory(config, {
            propertyId: selectedPropertyId,
            fromDate: checkInParam,
            toDate: checkOutParam,
            // Matches Amritara's own Filterbar.js (~1537: `crypto.randomUUID()`
            // right before its inventory POST).
            guId: crypto.randomUUID(),
            promoCodeContext,
          }),
          // Same promo member plans as StayStep (config.memberPromoCode), so a member rate in the
          // cart (virtual RateId) is repriced too.
          fetchPromoMemberInventory(config, {
            propertyId: selectedPropertyId,
            propertyName: selectedPropertyName,
            fromDate: checkInParam,
            toDate: checkOutParam,
            promoCodeContext,
          }),
        ]);
        if (cancelled) return;

        const { contentProperty, inventoryRooms } = addPromoMemberRates(
          Array.isArray(contentData?.PropertyList) ? contentData.PropertyList[0] : null,
          Array.isArray(inventoryData?.Product) ? inventoryData.Product[0]?.Rooms || [] : [],
          promoMemberRooms,
        );

        const { property: merged } = mergeRoomContentWithRates(
          contentProperty,
          inventoryRooms,
          guestSlotsOnly,
        );
        if (cancelled || !merged) return;

        // A cart promo that doesn't cover every package already in the cart (the package is missing
        // under the code, or comes back priced 0) is not applied: the promo is taken off again, the
        // cart keeps its current prices, and the cart says why.
        if (checkCartPromo) {
          const uncovered = (selectedRoom || []).filter((slot) => {
            if (!slot?.roomId) return false;
            const room = (merged.RoomData || []).find((r) => r.RoomId === slot.roomId);
            const rate = (merged.RateData || []).find((r) => r.RateId === slot.rateId);
            const mapping = (merged.Mapping || []).find(
              (m) => m.RoomId === slot.roomId && m.RateId === slot.rateId,
            );
            if (!room || !rate || !mapping) return true;
            const repriced = buildRoomSelection(room, mapping, rate, freshGuests(slot).adults ?? 1);
            return !(Number(repriced.roomRateWithTax) > 0);
          });
          if (uncovered.length > 0) {
            let code = "";
            try {
              code = decodeBase64(promoCodeContext);
            } catch {
              // keep the generic wording
            }
            const packages = [...new Set(uncovered.map((s) => s.roomPackage).filter(Boolean))].join(", ");
            setPromoCodeError(
              `Promo code${code ? ` "${code}"` : ""} is not valid for the selected package${packages ? ` (${packages})` : ""}.`,
            );
            // Back to the prices the cart had before this promo (they are still in selectedRoom).
            lastKeyRef.current = repriceKey.replace(`|${promoCodeContext}|`, "||");
            setPromoCodeContext(null);
            setPromoCodeCustomerContext(null);
            return;
          }
          setPromoCodeError("");
        }

        // Drop any slot that's no longer part of the current search-room
        // set before repricing, and use React's functional setState form
        // (not the `selectedRoom` closed over when this async effect
        // started) — the fetch above is a real network round-trip, easily
        // slow enough for useSyncSelectedRoomsWithSearch.js's own (synchronous)
        // effect to add or remove a slot in the meantime (guest added/
        // removed a room via "Modify Guests" then hit Search). Reading the
        // outer `selectedRoom` closure here would either resurrect a
        // just-removed room (stale array still had it) or, just as easily,
        // silently drop a just-added one (stale array didn't have it yet) —
        // the functional form guarantees this always builds off whatever
        // selectedRoom truly is at the moment this commits, not a snapshot
        // from before the fetch began.
        const currentSearchRoomIds = new Set((searchRooms || []).map((sr) => sr.id));
        setSelectedRoom((prevSelectedRoom) =>
          (prevSelectedRoom || [])
            .filter((slot) => currentSearchRoomIds.has(slot?.id))
            .map((slot) => {
              if (!slot?.roomId) return slot;
              const room = (merged.RoomData || []).find((r) => r.RoomId === slot.roomId);
              const rate = (merged.RateData || []).find((r) => r.RateId === slot.rateId);
              const mapping = (merged.Mapping || []).find(
                (m) => m.RoomId === slot.roomId && m.RateId === slot.rateId,
              );
              if (!room || !rate || !mapping) return slot;

              const fresh = freshGuests(slot);
              // "You Saved" at the new prices (dates/guests changed), not the amount from when the
              // room was picked; kept as before only if it can't be worked out.
              const freshSavings = computeSelectionSavings(merged, {
                roomId: slot.roomId,
                rateId: slot.rateId,
                isMemberRate: slot.isMemberRate,
                adults: fresh.adults ?? 1,
                children: fresh.children ?? 0,
                childAges: fresh.childAges,
                infantAge: propertyInfantAge,
                // Same basis as the rate card's member "Save ₹…" (see StayStep's memberSavings).
                memberSavingsOffStrike: config?.showStandardRateSavings === true,
              });
              const repriced = buildRoomSelection(room, mapping, rate, fresh.adults ?? 1, {
                isMemberRate: slot.isMemberRate,
                savings: freshSavings ?? slot.savings,
              });
              // Also carries the fresh adults/children/childAges/infantAge
              // onto the slot itself (buildRoomSelection's own return doesn't
              // include them) — belt and suspenders alongside
              // useSyncSelectedRoomsWithSearch.js's separate effect, so this
              // hook's own output is self-consistent even in the render
              // before that other effect commits.
              return {
                ...slot,
                adults: fresh.adults,
                children: fresh.children,
                childAges: fresh.childAges,
                infantAge: propertyInfantAge,
                ...repriced,
              };
            }),
        );
      } catch (err) {
        console.warn(
          "booking-engine-new: failed to reprice selected rooms for new dates/guests",
          err,
        );
      } finally {
        // Guarded on `cancelled` the same way `setSelectedRoom` above is —
        // if a newer edit already superseded this run, that newer run's
        // own `setIsRatesRefreshing(true)` (and eventual `false`) owns the
        // flag now; this stale run finishing shouldn't clear it out from
        // under it.
        if (!cancelled) {
          setIsRatesRefreshing(false);
          // Cart promo check done (accepted, rejected, or the rate fetch failed).
          if (checkCartPromo) setCartPromoPending(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repriceKey]);
}
