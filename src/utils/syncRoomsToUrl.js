/**
 * Writes the guest's CURRENT room slots (adults / children / childAges per
 * room) into the page URL's `rooms` query param via history.replaceState.
 *
 * Why: the host page's URL hydration (be-booking/page.js ->
 * HydrateFromQueryParams) rebuilds SearchContext.searchRooms from `?rooms=`
 * on every full page load. That param is only written once, when the guest
 * first lands on /be-booking, so any room added/edited inside the wizard
 * (Add Room, Modify Guests) never reaches it. After a payment-gateway round
 * trip (full reload), hydration therefore resets searchRooms to the stale
 * URL value (e.g. 1 room), and useSyncSelectedRoomsWithSearch then drops
 * every extra selectedRoom entry to match - the "3 rooms became 1" bug.
 * Call this right before leaving for the gateway so the URL the browser
 * returns to already describes all the rooms.
 */
export function syncRoomsToUrl(searchRooms) {
  if (typeof window === "undefined") return;
  if (!Array.isArray(searchRooms) || searchRooms.length === 0) return;
  try {
    const url = new URL(window.location.href);
    const rooms = searchRooms.map((r) => ({
      id: r.id,
      adults: r.adults,
      children: r.children,
      childAges: Array.isArray(r.childAges) ? r.childAges : [],
    }));
    url.searchParams.set("rooms", JSON.stringify(rooms));
    window.history.replaceState({}, "", url);
  } catch {
    // URL/history unavailable - non-fatal, snapshot restore still applies.
  }
}