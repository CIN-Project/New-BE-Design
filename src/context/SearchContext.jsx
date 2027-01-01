"use client";

import { useEffect } from "react";
import { createDomainContext } from "./createDomainContext.js";
import { useConfig } from "../config/configContext.js";
import { captureAttributionFromWindow } from "../utils/attribution.js";
import { guestLimits } from "../utils/guestLimits.js";

const initialState = {
  selectedPropertyId: null,
  selectedCityId: null,
  selectedPropertyName: null,
  selectedPropertyPhone: null,
  selectedPropertyEmail: null,
  selectedPropertyAddress: null,
  selectedPropertyCity: null,
  selectedPropertyState: null,
  selectedPropertyPostalCode: null,
  propertyId: null,
  selectedStartDate: null,
  selectedEndDate: null,
  property: null,
  isDateChanged: false,
  keyData: null,
  searchResults: [],
  // `childAges` is position-matched to `children` (one entry per child, an
  // empty-string placeholder until an age is actually picked) — ported
  // from Trevon's cin_booking_engine/RoomManager.js + cin_context/
  // BookingEngineContext.js (same per-child age dropdown pattern), since
  // this package never carried per-child ages before, only a raw count.
  searchRooms: [{ id: 1, adults: 1, children: 0, childAges: [] }],
  // Day Use booking — ported from Filterbar.js's day-use toggle. Kept as a
  // single flag (not Filterbar.js's two-tier "live filter state" vs
  // "committed context state" split) since this package doesn't have that
  // same "results must stay stable mid-search" concern — SearchBar.jsx's
  // fields are the only thing reading isDayUse before a search runs, and
  // StayStep/DetailStep read it fresh each render regardless of when it
  // last changed.
  isDayUse: false,
  dayUseArrivalTime: "",
  // Set only when a "Book Now" for one specific room (a hotel detail page's
  // Accommodation section, not any of the site's other generic "Book Now"
  // entry points) hands off to /be-booking — StayStep tries to match it
  // against its real STAAH room list on load and auto-expand + scroll to
  // that room, best-effort (this page's own room-name text has no
  // guaranteed 1:1 relationship to STAAH's own room naming). Cleared by
  // StayStep once it's acted on it (matched or not), so it never re-applies
  // itself against a later, unrelated room list.
  preselectRoomName: null,
  // Set only by a Google Hotel Ads deep-link resolution (see
  // utils/ghaDeepLink.js's resolveGhaDeepLink, called by the host's own URL
  // hydration) — carried through untouched to DetailStep.jsx's final
  // reservation payload as `utm_source`, matching real Amritara's
  // DetailStep.js (~903: `utm_source: ghaUtmSource ? ghaUtmSource : ""`),
  // so STAAH can attribute the booking's commission back to Google Hotel
  // Ads. Left null for every other booking (this app's own Book Now
  // entry points never set it), which DetailStep.jsx sends as "".
  utmSource: null,
  // Also set only by a resolved GHA deep-link, alongside utmSource above —
  // kept as its own explicit flag (not just "utmSource is truthy") so a
  // future non-GHA use of utmSource doesn't silently start locking the
  // destination picker too. SearchBar.jsx reads this to restrict
  // DestinationField to the single resolved property and disable picking a
  // different one — matches real Amritara's own GHA flow: FormContext.js's
  // getPropertyList (~105-134) builds a synthetic ONE-property
  // properties/cityDropDown for FilterBar instead of the full list, so the
  // destination search there is likewise narrowed to just that hotel.
  isGhaLocked: false,
  // Bumped only by commitSearch() — StayStep.jsx's room-content/rate fetch
  // depends on THIS, not on selectedPropertyId/selectedStartDate/
  // selectedEndDate directly, specifically so that live-editing the wizard's
  // own compact recap SearchBar (picking a different location/dates there)
  // no longer silently refetches and swaps out the room list the guest is
  // already looking at. Those context fields still update immediately as
  // each field is picked (CartOverview, DetailStep, the field displays
  // themselves, etc. all need that live value) — this only decouples WHEN
  // the room list itself refreshes: automatically the first time valid
  // criteria appear (initial URL hydration or a completed homepage search,
  // both funneled through here via StayStep's own bootstrap effect — see
  // its hasSearchedRef comment), and after that, only again on an explicit
  // Search click (SearchBar.jsx's handleSubmit calls commitSearch()).
  searchTrigger: 0,
  // { start, end } (ms) of the stay the engine filled in itself (config.prefillDefaultDates, then
  // config.selectFirstAvailableDate), null once the guest or a link has chosen dates. Only such an
  // automatic stay may be moved off a sold-out day.
  autoStayDates: null,
};

const { Provider, useDomainContext } = createDomainContext(
  "SearchContext",
  initialState,
);

// config.defaultAdults, clamped to the guest picker's own range (1–4, or config.maxAdultsPerRoom).
function defaultAdultsFrom(config) {
  const n = Math.round(Number(config?.defaultAdults));
  return Number.isFinite(n) ? Math.min(guestLimits(config).adults, Math.max(1, n)) : 1;
}

// Tonight → tomorrow at local midnight (the same shape the date picker sets).
function defaultStayDates() {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(start.getDate() + 1);
  return {
    selectedStartDate: start,
    selectedEndDate: end,
    autoStayDates: { start: start.getTime(), end: end.getTime() },
  };
}

export function SearchProvider({ children }) {
  const config = useConfig();
  useEffect(() => {
    captureAttributionFromWindow();
  }, []);
  return (
    <Provider
      initialState={{
        keyData: config.tokenDbKey ? `dbKey=${config.tokenDbKey}` : null,
        searchRooms: [{ id: 1, adults: defaultAdultsFrom(config), children: 0, childAges: [] }],
        ...(config.prefillDefaultDates ? defaultStayDates() : {}),
      }}
    >
      {children}
    </Provider>
  );
}

export function useSearchContext() {
  const ctx = useDomainContext();
  const config = useConfig();

  const setSelectedDates = (startDate, endDate) => {
    if (startDate > endDate) {
      return;
    }
    ctx.setSelectedStartDate(startDate);
    ctx.setSelectedEndDate(endDate);
    ctx.setAutoStayDates(null);
  };

  // config.selectFirstAvailableDate: moves the automatic stay, keeping it marked as automatic.
  const applyAutoStayDates = (startDate, endDate) => {
    ctx.setSelectedStartDate(startDate);
    ctx.setSelectedEndDate(endDate);
    ctx.setAutoStayDates({ start: startDate.getTime(), end: endDate.getTime() });
  };

  const addSearchRoom = () => {
    ctx.setSearchRooms((rooms) =>
      rooms.length >= guestLimits(config).rooms
        ? rooms
        : [
            ...rooms,
            { id: Date.now(), adults: defaultAdultsFrom(config), children: 0, childAges: [] },
          ],
    );
  };

  const removeSearchRoom = (id) => {
    ctx.setSearchRooms((rooms) =>
      rooms.length === 1 ? rooms : rooms.filter((r) => r.id !== id),
    );
  };

  // `maxOverride` lets a caller that actually knows this specific room's
  // real MaxAdult/MaxChildren (GuestsPicker.jsx, only once a real room has
  // been picked for this slot — see its own roomLimits doc comment) use
  // that instead of the generic 4/3 ceiling below, which otherwise applies
  // regardless of what the room actually allows. Without this, a room whose
  // real max is HIGHER than the generic ceiling (e.g. maxAdult: 6) would
  // silently refuse to go past 4 even while GuestsPicker's own + button
  // still showed as enabled (its disabled state is driven by the same real
  // limit, not this generic one) — clicking it would look like it did
  // nothing.
  const updateSearchRoomGuests = (id, field, operation, maxOverride) => {
    ctx.setSearchRooms((rooms) =>
      rooms.map((r) => {
        if (r.id !== id) return r;
        const current = r[field];
        const max = maxOverride ?? guestLimits(config)[field];
        const next =
          operation === "inc"
            ? Math.min(max, current + 1)
            : field === "adults"
              ? Math.max(1, current - 1)
              : Math.max(0, current - 1);
        if (field !== "children") return { ...r, [field]: next };
        // Keep childAges position-matched to the new count — ported from
        // Trevon's updateRoom (cin_context/BookingEngineContext.js): adding
        // a child appends an empty "not yet picked" slot, removing one
        // drops the LAST slot (not necessarily the one the guest meant, but
        // matches Trevon's own behavior exactly).
        const childAges = [...(r.childAges || [])];
        while (childAges.length < next) childAges.push("");
        while (childAges.length > next) childAges.pop();
        return { ...r, children: next, childAges };
      }),
    );
  };

  // Ported from Trevon's updateChildAge (cin_context/BookingEngineContext.js
  // ~46-79) — sets one child's age within a room's childAges array.
  const updateChildAge = (id, childIndex, age) => {
    ctx.setSearchRooms((rooms) =>
      rooms.map((r) => {
        if (r.id !== id) return r;
        const childAges = [...(r.childAges || [])];
        childAges[childIndex] = age;
        return { ...r, childAges };
      }),
    );
  };

  // See searchTrigger's own doc comment on initialState above — the one
  // explicit "the guest actually wants this search to run now" signal.
  const commitSearch = () => {
    ctx.setSearchTrigger((prev) => prev + 1);
  };

  // Matches real Amritara's RoomManager.js (~162) exactly — always
  // "Adult"/"Room" singular regardless of count, and children always shown
  // (never hidden at 0) rather than folded into a combined "Guests" figure.
  const getSearchGuestsSummary = () => {
    const totalAdults = ctx.searchRooms.reduce((acc, r) => acc + r.adults, 0);
    const totalChildren = ctx.searchRooms.reduce((acc, r) => acc + (r.children || 0), 0);
    const totalRooms = ctx.searchRooms.length;
    return `${totalAdults} Adult, ${totalChildren} Children - ${totalRooms} Room`;
  };

  // Ported from Trevon's Filterbar.js (~1911-1918) — blocks a search while
  // any child's age dropdown is still on its "Select Age" placeholder
  // ("" is the not-yet-picked sentinel, same as Trevon's).
  const hasMissingChildAges = () =>
    ctx.searchRooms.some((r) => (r.childAges || []).some((age) => age === ""));

  return {
    ...ctx,
    setSelectedDates,
    applyAutoStayDates,
    addSearchRoom,
    removeSearchRoom,
    updateSearchRoomGuests,
    updateChildAge,
    hasMissingChildAges,
    getSearchGuestsSummary,
    commitSearch,
  };
}
