// Dated add-ons (config.mandatoryDatedAddon): a STAAH add-on whose name ends in "on <day> <month>",
// e.g. "Mandatory Gala Dinner on 31 Dec", belongs to that one night of the year (the night that
// starts on that date). Shared by AddOnsStep (which forces/locks them) and CartOverview.

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

// "... on 31 Dec" / "... on 24th December" / "... on 1 Jan."
const DATED_ADDON_NAME_RE = /\bon\s+(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3,9})\.?\s*$/i;

const nightKey = (month, day) => `${month}-${day}`;

// The night an add-on's name points at, as a "<month 0-11>-<day>" key; null when it isn't dated.
export function datedAddonNight(addon) {
  const match = DATED_ADDON_NAME_RE.exec(addon?.AddonName || "");
  if (!match) return null;
  const month = MONTHS.indexOf(match[2].slice(0, 3).toLowerCase());
  const day = Number(match[1]);
  if (month < 0 || day < 1 || day > 31) return null;
  return nightKey(month, day);
}

// Keys of every night the stay covers: check-in night up to, not including, the check-out date
// (check-in 30 Dec, check-out 31 Dec covers only the night of the 30th).
export function stayNights(startDate, endDate) {
  const nights = new Set();
  if (!startDate || !endDate) return nights;
  const start = new Date(startDate);
  const end = new Date(endDate);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return nights;
  const night = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  const last = new Date(end.getFullYear(), end.getMonth(), end.getDate());
  // Capped at a year: past that every night of the year is already covered.
  for (let i = 0; night < last && i < 366; i += 1) {
    nights.add(nightKey(night.getMonth(), night.getDate()));
    night.setDate(night.getDate() + 1);
  }
  return nights;
}

// The add-ons the guest sees for this stay. With mandatoryDatedAddon on, a dated add-on is shown only
// when the stay covers its night (it is then forced on); otherwise it is hidden. Off: all of them.
export function addonsForStay(addonList, { datedActive, startDate, endDate }) {
  const list = addonList || [];
  if (!datedActive) return list;
  const nights = stayNights(startDate, endDate);
  return list.filter((addon) => {
    const night = datedAddonNight(addon);
    return night === null || nights.has(night);
  });
}
