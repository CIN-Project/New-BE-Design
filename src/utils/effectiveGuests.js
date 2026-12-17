// /**
//  * Child -> adult rule for pricing / STAAH payload.
//  *
//  * The property's own InfantAge (STAAH PropertyData.InfantAge, stored in
//  * StayContext as `propertyInfantAge`) is the cut-off: a child whose picked age
//  * is ABOVE it is billed and sent to STAAH as an adult.
//  *
//  * The UI is NOT changed by this — SearchContext.searchRooms keeps showing
//  * that guest as a child (child count + age dropdown). Only the copy returned
//  * here (adults + over-age children, children - over-age, childAges without
//  * the over-age ones) is used wherever rates / selectedRoom / payload are
//  * built.
//  */

// function isOverAge(age, limit) {
//   if (age === "" || age == null) return false;
//   const a = Number(age);
//   const l = Number(limit);
//   // limit 0 / missing = property's InfantAge not known yet -> don't convert.
//   return Number.isFinite(a) && Number.isFinite(l) && l > 0 && a > l;
// }

// /** One searchRooms entry -> same entry with over-age children counted as adults. */
// export function getEffectiveRoom(room, childAgeLimit) {
//   if (!room) return room;
//   const ages = Array.isArray(room.childAges) ? room.childAges : [];
//   const overAgeCount = ages.filter((a) => isOverAge(a, childAgeLimit)).length;
//   if (overAgeCount === 0) return room;
//   return {
//     ...room,
//     adults: (room.adults || 0) + overAgeCount,
//     children: Math.max(0, (room.children || 0) - overAgeCount),
//     childAges: ages.filter((a) => !isOverAge(a, childAgeLimit)),
//   };
// }

// /** Whole searchRooms array. */
// export function getEffectiveRooms(rooms, childAgeLimit) {
//   return (rooms || []).map((r) => getEffectiveRoom(r, childAgeLimit));
// }
// /** True when this child's age is within the property's InfantAge (free child). */
// export function isFreeInfantAge(age, infantAge) {
//   if (age === "" || age == null) return false;
//   const l = Number(infantAge);
//   return Number.isFinite(l) && l > 0 && Number(age) <= l;
// }

// /**
//  * Children that COUNT toward the room's MaxGuest: a child at or under the
//  * property's InfantAge (STAAH PropertyData.InfantAge) is free and does not
//  * take a guest slot. `selection` = { children, childAges, infantAge }.
//  * Falls back to the raw children count when childAges isn't populated.
//  */
// export function getOccupancyChildren(selection) {
//   const children = selection?.children || 0;
//   const ages = selection?.childAges;
//   if (!Array.isArray(ages)) return children;
//   const free = ages.filter((a) => isFreeInfantAge(a, selection?.infantAge)).length;
//   return Math.max(0, children - free);
// }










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
/** True when this child's age is within the property's InfantAge (free child). */
export function isFreeInfantAge(age, infantAge) {
  if (age === "" || age == null) return false;
  const l = Number(infantAge);
  return Number.isFinite(l) && l > 0 && Number(age) <= l;
}

/**
 * Children that COUNT toward the room's MaxGuest: a child at or under the
 * property's InfantAge (STAAH PropertyData.InfantAge) is free and does not
 * take a guest slot. `selection` = { children, childAges, infantAge }.
 * Falls back to the raw children count when childAges isn't populated.
 */
export function getOccupancyChildren(selection) {
  const children = selection?.children || 0;
  const ages = selection?.childAges;
  if (!Array.isArray(ages)) return children;
  const free = ages.filter((a) => isFreeInfantAge(a, selection?.infantAge)).length;
  return Math.max(0, children - free);
}

/**
 * True when a room can NOT take this selection's (non-free) children.
 *
 * A child may fill an adult slot the party hasn't used (same "adults
 * shortfall" rule the surcharge calc uses: a child covers a missing adult).
 * So `1 adult + 1 child` fits a room with MaxAdult 2 / MaxChildren 0 / MaxGuest 2.
 * Free infants (age <= InfantAge) never count (getOccupancyChildren).
 * MaxGuest and MaxAdult are still checked separately by the callers.
 */
export function exceedsChildLimit(selection, maxChildren, maxAdult) {
  const occupancyChildren = getOccupancyChildren(selection);
  const adults = selection?.adults || 0;
  const maxAdultNum = Number(maxAdult);
  const spareAdultSlots = Number.isFinite(maxAdultNum)
    ? Math.max(0, maxAdultNum - adults)
    : 0;
  return occupancyChildren > maxChildren + spareAdultSlots;
}