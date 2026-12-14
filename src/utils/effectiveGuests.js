/**
 * Child -> adult rule for pricing / STAAH payload.
 *
 * The property's own InfantAge (STAAH PropertyData.InfantAge, stored in
 * StayContext as `propertyInfantAge`) is the cut-off: a child whose picked age
 * is ABOVE it is billed and sent to STAAH as an adult.
 *
 * The UI is NOT changed by this — SearchContext.searchRooms keeps showing
 * that guest as a child (child count + age dropdown). Only the copy returned
 * here (adults + over-age children, children - over-age, childAges without
 * the over-age ones) is used wherever rates / selectedRoom / payload are
 * built.
 */

function isOverAge(age, limit) {
  if (age === "" || age == null) return false;
  const a = Number(age);
  const l = Number(limit);
  // limit 0 / missing = property's InfantAge not known yet -> don't convert.
  return Number.isFinite(a) && Number.isFinite(l) && l > 0 && a > l;
}

/** One searchRooms entry -> same entry with over-age children counted as adults. */
export function getEffectiveRoom(room, childAgeLimit) {
  if (!room) return room;
  const ages = Array.isArray(room.childAges) ? room.childAges : [];
  const overAgeCount = ages.filter((a) => isOverAge(a, childAgeLimit)).length;
  if (overAgeCount === 0) return room;
  return {
    ...room,
    adults: (room.adults || 0) + overAgeCount,
    children: Math.max(0, (room.children || 0) - overAgeCount),
    childAges: ages.filter((a) => !isOverAge(a, childAgeLimit)),
  };
}

/** Whole searchRooms array. */
export function getEffectiveRooms(rooms, childAgeLimit) {
  return (rooms || []).map((r) => getEffectiveRoom(r, childAgeLimit));
}