/**
 * Booking-funnel analytics hook (config.onAnalyticsEvent).
 *
 * The engine itself never talks to Google Tag Manager / GA / Meta: it only
 * reports what happened, and the site decides what to send where (e.g.
 * Amritara maps these onto the same dataLayer events its old engine pushed).
 * Unset (default) = nothing is called.
 *
 * Events, each called as onAnalyticsEvent(name, data):
 *  - "search"           valid search submitted from the search bar
 *  - "view_property"    a hotel's rooms/rates loaded (minRate, rackRate)
 *  - "view_room_rates"  "View Rates" opened on a room (roomId, roomName, minRate)
 *  - "select_rate"      a room + rate plan chosen (roomId, roomName, rateId,
 *                       rateName, rateDisplayName, price, priceWithTax, isMemberRate)
 *  - "begin_payment"    Pay Now / Pay Later clicked with a valid form
 *                       (paymentMethod "pay_now" | "pay_later", reservationId)
 *  - "booking_complete" final booking result on the confirmation step
 *                       (status "success" | "failed", reservationId, amount)
 *
 * Every event also carries the common search fields when known: propertyId,
 * propertyName, checkIn, checkOut (YYYY-MM-DD), adults, children, rooms,
 * promoCode, currency ("INR").
 *
 * A throwing handler is logged and swallowed: analytics must never break a
 * booking.
 */
export function emitAnalyticsEvent(config, name, data = {}) {
  const handler = config?.onAnalyticsEvent;
  if (typeof handler !== "function") return;
  try {
    handler(name, { currency: "INR", ...data });
  } catch (err) {
    console.error(`[booking-engine-new] onAnalyticsEvent("${name}") threw (ignored):`, err);
  }
}

/** Guest totals from a list of room slots ({ adults, children }). */
export function guestTotals(rooms) {
  const list = Array.isArray(rooms) ? rooms : [];
  return {
    adults: list.reduce((sum, r) => sum + (Number(r?.adults) || 0), 0),
    children: list.reduce((sum, r) => sum + (Number(r?.children) || 0), 0),
    rooms: list.length,
  };
}

/**
 * Lowest single-occupancy pre-tax rate across a room's rate plans, on the
 * first stay date — the same figure the old Amritara engine sent as an
 * item's price (Rates[firstDate].OBP["1"].RateBeforeTax). 0 when unknown.
 */
export function roomMinRate(room) {
  let min = Infinity;
  for (const plan of room?.RatePlans || []) {
    const firstKey = Object.keys(plan?.Rates || {})[0];
    const rate = parseFloat(plan?.Rates?.[firstKey]?.OBP?.["1"]?.RateBeforeTax);
    if (Number.isFinite(rate) && rate > 0 && rate < min) min = rate;
  }
  return Number.isFinite(min) ? Math.round(min) : 0;
}
