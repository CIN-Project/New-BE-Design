import { getInventory } from "../api/rates.js";
import { encodeBase64 } from "./base64.js";
import { normalizeRateName } from "./ratePricing.js";

/**
 * Member rates from a hidden promo code (config.memberPromoCode).
 *
 * For hotels that have no "Member …" rate plans in STAAH but give members a promo code instead
 * (e.g. Ramee Udaipur, promo "member"), the hotel's live prices are fetched a second time with that
 * code, and each discounted rate plan is added as a "Member <rate>" plan next to its standard one.
 * The engine's normal member flow then takes over: member rate row, "Unlock Member Rate" → member
 * login, member prices unlocked after login. The code is never put in the cart, so the search strip
 * and the cart don't show it; it's only sent with the booking when a member rate is booked.
 *
 * The added plans get a virtual RateId (`<real RateId>-promo-member`), so they don't clash with the
 * standard plan; realRateId() turns it back into STAAH's id for the booking.
 */

const PROMO_MEMBER_SUFFIX = "-promo-member";

/** config.memberPromoCode for this hotel: a string, or a function ({ propertyId, propertyName }) => string. "" when none. */
export function resolveMemberPromoCode(config, hotel) {
  const setting = config?.memberPromoCode;
  const code = typeof setting === "function" ? setting(hotel || {}) : setting;
  return typeof code === "string" ? code.trim() : "";
}

/** STAAH's own RateId for a rate id that may be a promo member plan's virtual one. */
export function realRateId(rateId) {
  return typeof rateId === "string" && rateId.endsWith(PROMO_MEMBER_SUFFIX)
    ? rateId.slice(0, -PROMO_MEMBER_SUFFIX.length)
    : rateId;
}

/**
 * The hotel's inventory (live prices) under its member promo code, or null when the hotel has no
 * member promo code, the guest applied a promo code of their own, member rates are off, or the call
 * fails (the room list then simply has no member rates).
 */
export async function fetchPromoMemberInventory(config, { propertyId, propertyName, fromDate, toDate, promoCodeContext }) {
  if (config?.enableMemberRates === false || promoCodeContext) return null;
  const code = resolveMemberPromoCode(config, { propertyId, propertyName });
  if (!code) return null;
  try {
    const data = await getInventory(config, {
      propertyId,
      fromDate,
      toDate,
      guId: crypto.randomUUID(),
      promoCodeContext: encodeBase64(code),
    });
    return Array.isArray(data?.Product) ? data.Product[0]?.Rooms || [] : [];
  } catch (err) {
    console.warn("booking-engine-new: member promo rates unavailable", err);
    return null;
  }
}

/**
 * Adds the promo member plans to the content (RateData + Mapping) and to the standard inventory
 * rooms. Returns the inputs unchanged when there's nothing to add.
 */
export function addPromoMemberRates(contentProperty, inventoryRooms, memberRooms) {
  if (!contentProperty || !Array.isArray(memberRooms) || memberRooms.length === 0) {
    return { contentProperty, inventoryRooms };
  }

  const memberPlansByRoom = new Map(
    memberRooms.map((room) => [String(room?.RoomId), room?.RatePlans || []]),
  );
  const pricedRateIds = new Set(
    memberRooms.flatMap((room) => (room?.RatePlans || []).map((plan) => String(plan?.RateId))),
  );
  const mapping = contentProperty.Mapping || [];
  const standardRates = (contentProperty.RateData || []).filter(
    (rate) =>
      !normalizeRateName(rate?.RateName).startsWith("member ") &&
      pricedRateIds.has(String(rate?.RateId)),
  );
  if (standardRates.length === 0) return { contentProperty, inventoryRooms };

  const standardRateIds = new Set(standardRates.map((rate) => String(rate.RateId)));
  const virtualId = (rateId) => `${rateId}${PROMO_MEMBER_SUFFIX}`;
  // findMemberRatePlan pairs a standard plan with "Member <its display name>", where the display
  // name is its first Mapping's (see mergeRoomContentWithRates).
  const displayName = (rate) => {
    const first = mapping.find((m) => String(m?.RateId) === String(rate.RateId));
    return first?.MappingDisplayName || first?.MappingName || rate.RateName || "";
  };

  const memberRateData = standardRates.map((rate) => ({
    ...rate,
    RateId: virtualId(rate.RateId),
    RateName: `Member ${displayName(rate)}`,
  }));
  const memberMapping = mapping
    .filter((m) => standardRateIds.has(String(m?.RateId)))
    .map((m) => ({
      ...m,
      MappingId: `${m.MappingId ?? ""}${PROMO_MEMBER_SUFFIX}`,
      RateId: virtualId(m.RateId),
      MappingDisplayName: `Member ${m.MappingDisplayName || m.MappingName || ""}`.trim(),
    }));

  const mergedInventoryRooms = (inventoryRooms || []).map((room) => {
    const memberPlans = (memberPlansByRoom.get(String(room?.RoomId)) || [])
      .filter((plan) => standardRateIds.has(String(plan?.RateId)))
      .map((plan) => ({ ...plan, RateId: virtualId(plan.RateId) }));
    return memberPlans.length
      ? { ...room, RatePlans: [...(room?.RatePlans || []), ...memberPlans] }
      : room;
  });

  return {
    contentProperty: {
      ...contentProperty,
      RateData: [...(contentProperty.RateData || []), ...memberRateData],
      Mapping: [...mapping, ...memberMapping],
    },
    inventoryRooms: mergedInventoryRooms,
  };
}
