/**
 * Guest picker limits before a room is chosen: config.maxAdultsPerRoom / maxChildrenPerRoom /
 * maxRooms, falling back to 4 adults, 3 children and no room limit.
 * @returns {{ adults: number, children: number, rooms: number }}
 */
export function guestLimits(config) {
  const limit = (value, min, fallback) => {
    if (value === null || value === undefined || value === "") return fallback;
    const n = Math.floor(Number(value));
    return Number.isFinite(n) && n >= min ? n : fallback;
  };
  return {
    adults: limit(config?.maxAdultsPerRoom, 1, 4),
    children: limit(config?.maxChildrenPerRoom, 0, 3),
    rooms: limit(config?.maxRooms, 1, Infinity),
  };
}
