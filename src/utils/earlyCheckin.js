// Normalizes GetEarlyCheckingByStaahId's response into a flat list of
// { time, hours, amount } slots the UI can render directly, plus the
// hotel's hourly rate. Tolerant of a few reasonable response shapes
// (camelCase/PascalCase keys, a bare array, or a {data:[...]} wrapper)
// since the real response shape wasn't available to test against here.
// Anything that doesn't yield at least one priced slot normalizes to an
// empty list — the caller then treats the feature as off for that hotel,
// per the "no data -> current flow, unaffected" requirement.

function parseHour(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const match = String(value || "").match(/(\d{1,2}):(\d{2})/);
  return match ? parseInt(match[1], 10) : 14; // 14:00 is this engine's own standard check-in time.
}

function normalizeSlot(item, hourlyRate, standardCheckinHour) {
  if (typeof item === "string" || typeof item === "number") {
    const hour = parseHour(item);
    const hours = Math.max(standardCheckinHour - hour, 0);
    return { time: String(item), hours, amount: hours * hourlyRate };
  }
  if (!item || typeof item !== "object") return null;

  const time = item.time ?? item.Time ?? item.slot ?? item.Slot ?? item.label ?? item.Label;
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
  if (raw.errorCode || raw.ErrorCode) return { hourlyRate: 0, options: [] };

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
