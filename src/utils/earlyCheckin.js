// Normalizes GetEarlyCheckingByStaahId's response into a flat list of
// { time, hours, amount } slots the UI can render directly, plus the
// hotel's hourly rate (when the response doesn't already give a flat price
// per slot). Confirmed live shape (staahId 691):
//   { errorCode: "0", errorMessage: "Success",
//     data: [{ id, staahId, price: "800", chekinTime: "08 AM.", enable: "E" }, …] }
// errorCode "0"/0 is success, not an error — anything else (e.g. "-1001" for
// "No record found.") means no slots. Also tolerant of camelCase/PascalCase
// variants, a bare array, or a {data:[...]} wrapper. Anything that doesn't
// yield at least one priced, enabled slot normalizes to an empty list — the
// caller then treats the feature as off for that hotel, per the "no data ->
// current flow, unaffected" requirement.

function parseHour(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const str = String(value || "").trim();

  const ampm = str.match(/(\d{1,2})(?::(\d{2}))?\s*\.?\s*(AM|PM)\.?/i);
  if (ampm) {
    let hour = parseInt(ampm[1], 10) % 12;
    if (/PM/i.test(ampm[3])) hour += 12;
    return hour;
  }

  const iso = str.match(/(\d{1,2}):(\d{2})/);
  if (iso) return parseInt(iso[1], 10);

  return 14; // 14:00 is this engine's own standard check-in time.
}

function isEnabled(item) {
  const flag = item.enable ?? item.Enable ?? item.enabled ?? item.Enabled ?? item.isEnabled;
  if (flag == null) return true;
  if (typeof flag === "boolean") return flag;
  return !/^(d|disabled?|false|0|n)$/i.test(String(flag).trim());
}

function normalizeSlot(item, hourlyRate, standardCheckinHour) {
  if (typeof item === "string" || typeof item === "number") {
    const hour = parseHour(item);
    const hours = Math.max(standardCheckinHour - hour, 0);
    return { time: String(item), hours, amount: hours * hourlyRate };
  }
  if (!item || typeof item !== "object") return null;
  if (!isEnabled(item)) return null;

  const time =
    item.time ??
    item.Time ??
    item.chekinTime ??
    item.ChekinTime ??
    item.checkinTime ??
    item.CheckinTime ??
    item.slot ??
    item.Slot ??
    item.label ??
    item.Label;
  if (!time) return null;

  const hoursRaw = item.hours ?? item.Hours ?? item.hoursEarly ?? item.HoursEarly;
  const hours =
    hoursRaw != null ? Number(hoursRaw) : Math.max(standardCheckinHour - parseHour(time), 0);

  const amountRaw = item.amount ?? item.Amount ?? item.charge ?? item.Charge ?? item.price ?? item.Price;
  const amount = amountRaw != null ? Number(amountRaw) : hours * hourlyRate;

  return { time: String(time), hours, amount: Number.isFinite(amount) ? amount : 0 };
}

export function normalizeEarlyCheckinOptions(raw) {
  if (!raw || typeof raw !== "object") return { hourlyRate: 0, options: [] };

  const code = raw.errorCode ?? raw.ErrorCode;
  if (code != null && String(code) !== "0") return { hourlyRate: 0, options: [] };

  const body = raw.data ?? raw.Data ?? raw.result ?? raw.Result ?? raw;
  const list = Array.isArray(body)
    ? body
    : (body?.slots ??
      body?.Slots ??
      body?.timeSlots ??
      body?.TimeSlots ??
      body?.options ??
      body?.Options ??
      []);

  const hourlyRate =
    Number(
      body?.hourlyRate ??
        body?.HourlyRate ??
        body?.ratePerHour ??
        body?.RatePerHour ??
        body?.earlyCheckinRate ??
        body?.EarlyCheckinRate ??
        body?.rate ??
        body?.Rate ??
        0,
    ) || 0;

  const standardCheckinHour = parseHour(
    body?.standardCheckinTime ?? body?.StandardCheckinTime ?? body?.checkinTime ?? body?.CheckinTime ?? "14:00",
  );

  const options = (Array.isArray(list) ? list : [])
    .map((item) => normalizeSlot(item, hourlyRate, standardCheckinHour))
    .filter((opt) => opt && opt.time && opt.amount >= 0);

  return { hourlyRate, options };
}
