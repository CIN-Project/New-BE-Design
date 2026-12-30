// STAAH add-ons (POST /api/cin-api/add-ons → [0].ExtrasData), priced as on Amritara. Shared by
// AddOnsStep (selection + cart totals) and DetailStep (booking payload), so both agree.
//
//   Type:       "R" = charged every night; anything else ("O", "S") = charged once for the stay
//               (Pride's STAAH add-ons all come as "S", which Amritara's code doesn't price)
//   Applicable: "G" = per guest (AdultRate / ChildRate × the room's adults / children),
//               "D" / "Q" = per unit (Rate)
//
// A chosen add-on is the STAAH add-on plus `roomIndex` (which search room it's for) and `quantity`.
//
// foldIntoRoomRate: true (DetailStep.jsx's early-check-in entries) means this add-on's real ₹ amount
// (`foldAmount`) is charged through its own room's night-0 rate instead — STAAH's own GST-slab rule
// (5% under ₹7,500, 18% at/over it, computed on the combined room+add-on pre-tax amount, same formula
// utils/ratePricing.js already uses for an extra child) means this add-on can't be taxed on its own
// flat rate without risking the wrong slab. roomNightAddons below still sends an Addons-array line for
// it (STAAH's own config calls it a quantity-based add-on and wants the requested hour count,
// `earlyCheckinHours`, to show up there) but with zero amount/tax, since that money and its tax already
// live in the room line.

/** The `.INR` entry of a Rate / AdultRate / ChildRate array. */
function inrRate(rateArray) {
  return (rateArray || []).find((r) => r?.INR)?.INR || null;
}

/** Most a guest can pick of one add-on for one room: per-night add-ons once, one-time ones up to 20. */
export function addonMaxQuantity(addon) {
  return addon?.Type === "R" ? 1 : 20;
}

/** Price shown on an add-on's card: after tax, per guest / unit, per night for "R". */
export function addonDisplayPrice(addon) {
  const rate = inrRate(addon?.Rate) || inrRate(addon?.AdultRate) || inrRate(addon?.ChildRate);
  return Number(rate?.amountAfterTax) || 0;
}

/** "guest / night", "night", "guest" or "" — what the display price is per. */
export function addonPriceUnit(addon) {
  return [addon?.Applicable === "G" ? "guest" : "", addon?.Type === "R" ? "night" : ""]
    .filter(Boolean)
    .join(" / ");
}

/**
 * One charge of a chosen add-on for its room (one night for "R", the stay for "O"), as
 * [section, rate, units] lines: Adult + Children for per-guest add-ons, otherwise Base.
 */
export function addonLines(addon, adults, children) {
  const quantity = Number(addon?.quantity) || 1;
  // An early-check-in entry (DetailStep.jsx) is a flat per-room charge the guest explicitly picked a
  // quantity for, never a per-guest one — skip the usual adults/children multiplication even if the
  // hotel's own STAAH add-on happens to be configured Applicable "G" (per guest).
  if (addon?.Applicable === "G" && !addon?.oneTimeCharge) {
    return [
      ["Adult", inrRate(addon?.AdultRate) || inrRate(addon?.Rate), adults * quantity],
      ["Children", inrRate(addon?.ChildRate), children * quantity],
    ].filter(([, rate, units]) => rate && units > 0);
  }
  const rate = inrRate(addon?.Rate) || inrRate(addon?.AdultRate);
  return rate ? [["Base", rate, quantity]] : [];
}

/**
 * Pre-tax amount and tax of a chosen add-on for the whole stay. Kept apart because the cart adds
 * addonAmountTotal and addonTaxTotal together (as it does a room's base and tax).
 */
export function addonStayCharge(addon, { adults, children, nights }) {
  // A locked mandatoryHeadcountAddon entry (see AddOnsStep.jsx) or an early-check-in entry (see
  // DetailStep.jsx) is a single event for the whole stay — Bawa Udaipur's New Year's Eve gala dinner,
  // or the guest arriving early on check-in day — charged once regardless of how many nights were
  // booked, even if the hotel's own STAAH add-on happens to be configured Type "R" (per-night). A
  // 2-night stay with a Type "R" early-check-in add-on was otherwise charged (and sent to STAAH) twice.
  const isOneTime = addon?.locked || addon?.oneTimeCharge;
  const times = isOneTime ? 1 : addon?.Type === "R" ? nights : 1;
  return addonLines(addon, adults, children).reduce(
    (acc, [, rate, units]) => {
      const afterTax = Number(rate.amountAfterTax) || 0;
      const tax = Number(rate.tax) || 0;
      return {
        amount: acc.amount + (afterTax - tax) * units * times,
        tax: acc.tax + tax * units * times,
      };
    },
    { amount: 0, tax: 0 },
  );
}

function rateSection(rate, units) {
  return {
    Quantity: String(units),
    AmountAfterTax: ((Number(rate.amountAfterTax) || 0) * units).toFixed(2),
    Tax: ((Number(rate.tax) || 0) * units).toFixed(2),
    Taxes: Array.isArray(rate.taxes)
      ? rate.taxes.map((tx) => ({
          Amount: ((Number(tx?.Amount) || 0) * units).toFixed(2),
          TaxId: tx?.ID || "0",
          taxName: tx?.Name || "",
        }))
      : [],
    PricePerUnit: rate.amount,
  };
}

/**
 * STAAH `Addons` for one room on one night of the payload (matches Amritara's DetailStep): the
 * room's per-night add-ons on every night, its one-time add-ons on the check-in night only.
 */
export function roomNightAddons(selectedAddOns, { roomIndex, nightIndex, adults, children }) {
  return (selectedAddOns || [])
    .filter(
      (addon) =>
        (addon?.roomIndex ?? 0) === roomIndex &&
        ((addon?.Type === "R" && !addon?.locked && !addon?.oneTimeCharge) || nightIndex === 0),
    )
    .map((addon) => {
      if (addon?.foldIntoRoomRate) {
        const quantity = String(Number(addon?.earlyCheckinHours ?? addon?.quantity) || 1);
        return {
          AddonId: addon?.AddonId ?? "",
          AddonName: addon?.AddonName ?? "",
          AddonType: addon?.Type ?? "",
          PriceType: addon?.Applicable ?? "",
          AmountAfterTax: "0.00",
          Base: {
            Quantity: quantity,
            AmountAfterTax: "0.00",
            Tax: "0.00",
            Taxes: [],
            PricePerUnit: "0",
          },
        };
      }
      const sections = {};
      let amount = 0;
      for (const [name, rate, units] of addonLines(addon, adults, children)) {
        sections[name] = rateSection(rate, units);
        amount += Number(sections[name].AmountAfterTax);
      }
      return {
        AddonId: addon?.AddonId ?? "",
        AddonName: addon?.AddonName ?? "",
        AddonType: addon?.Type ?? "",
        PriceType: addon?.Applicable ?? "",
        AmountAfterTax: amount.toFixed(2),
        ...sections,
      };
    });
}

/** One chosen add-on for the whole stay (booking details JSON / confirmation voucher). */
export function addonSummary(addon, { adults, children, nights }) {
  const { amount, tax } = addonStayCharge(addon, { adults, children, nights });
  return {
    AddonId: addon?.AddonId ?? "",
    AddonName: addon?.AddonName ?? "",
    AddonType: addon?.Type ?? "",
    PriceType: addon?.Applicable ?? "",
    Quantity: String(Number(addon?.quantity) || 1),
    RoomNo: (addon?.roomIndex ?? 0) + 1,
    AmountAfterTax: (amount + tax).toFixed(2),
    // Early check-in only (DetailStep.jsx): the chosen arrival time, for the voucher's label.
    ...(addon?.earlyCheckinTime ? { CheckinTime: addon.earlyCheckinTime } : {}),
  };
}
