// Same-day Day Use cut-off (config.dayUseSameDayCutoffHour), judged in India Standard Time.
//
// The hotels are in India, so "today" and "past 12 noon" mean the hotel's day and hour, not the guest's.
// Using the browser's clock let guests abroad (London, US…) or with a wrong device time book today's
// Day Use in the evening IST: at 5:27 PM IST it is still 06:57 in New York. IST has no daylight saving,
// so a fixed +5:30 offset from UTC is exact and needs no time zone database.

const IST_OFFSET_MINUTES = 5 * 60 + 30;

// The current date (YYYY-MM-DD) and hour (0–23) in IST.
export function istNow(now = new Date()) {
  const ist = new Date(now.getTime() + IST_OFFSET_MINUTES * 60 * 1000);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const d = String(ist.getUTCDate()).padStart(2, "0");
  return { date: `${y}-${m}-${d}`, hour: ist.getUTCHours() };
}

// The calendar date the guest picked, YYYY-MM-DD. The engine keeps picked dates as local midnight
// (or a "YYYY-MM-DD" string), so the local Y/M/D is the date shown in the calendar.
function pickedDate(startDate) {
  if (!startDate) return null;
  if (typeof startDate === "string" && /^\d{4}-\d{2}-\d{2}/.test(startDate)) return startDate.slice(0, 10);
  const d = startDate instanceof Date ? startDate : new Date(startDate);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// True when a Day Use stay can no longer be booked: Day Use mode, check-in is today in IST, and the
// IST hour has reached the cut-off. No cut-off configured (null): never.
export function isDayUseCutoffPassed({ cutoffHour, isDayUse, startDate, now = new Date() }) {
  if (!isDayUse || cutoffHour == null || cutoffHour === "") return false;
  const hour = Number(cutoffHour);
  if (!Number.isFinite(hour)) return false;
  const checkIn = pickedDate(startDate);
  if (!checkIn) return false;
  const ist = istNow(now);
  // A check-in date before today (IST) is past too; a later date is always allowed.
  if (checkIn < ist.date) return true;
  return checkIn === ist.date && ist.hour >= hour;
}

// "Same-day Day Use bookings close at 12:00 PM IST. Please choose a later date."
export function dayUseCutoffMessage(cutoffHour) {
  const h = Number(cutoffHour);
  const label = Number.isFinite(h)
    ? `${((h + 11) % 12) + 1}:00 ${h < 12 ? "AM" : "PM"} IST`
    : "the cut-off time (IST)";
  return `Same-day Day Use bookings close at ${label}. Please choose a later date.`;
}
