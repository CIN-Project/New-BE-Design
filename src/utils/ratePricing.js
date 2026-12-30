
// Room photos come from the rates API's ImageWithLabels ({ Label, Priority, Image, GalleryImage }),
// in Priority order, using Image (the medium size). Rooms without labelled images fall back to Images.
export function getRoomImages(room) {
  const labelled = Array.isArray(room?.ImageWithLabels) ? room.ImageWithLabels : [];
  const urls = labelled
    .filter((item) => item && (item.Image || item.GalleryImage))
    .slice()
    .sort((a, b) => (Number(a.Priority) || 0) - (Number(b.Priority) || 0))
    .map((item) => item.Image || item.GalleryImage);
  if (urls.length > 0) return urls;
  return Array.isArray(room?.Images) ? room.Images : [];
}

export function normalizeRateName(rateName = "") {
  return rateName.trim().replace(/\s+/g, " ").toLowerCase();
}

export function getMemberRateName(standardRateName = "") {
  return normalizeRateName(`Member ${standardRateName}`);
}

export function getRateObpEntry(obp, rateId) {
  const obpEntries = Array.isArray(obp) ? obp : Object.values(obp || {});

  return (
    obpEntries.find((entry) => String(entry?.rateId) === String(rateId)) ||
    obpEntries[0] ||
    null
  );
}

export function getGuestRateFromObp(obp, adults = 1) {
  const adultKey = String(adults || 1);
  const directRate = obp?.[adultKey];

  if (directRate?.RateBeforeTax != null) {
    return directRate;
  }

  const obpEntries = Array.isArray(obp) ? obp : Object.values(obp || {});
  const matchingRate = obpEntries
    .map((entry) => entry?.[adultKey])
    .find((guestRate) => guestRate?.RateBeforeTax != null);

  if (matchingRate) {
    return matchingRate;
  }

  return obpEntries
    .flatMap((entry) =>
      Object.entries(entry || {})
        .filter(([key, value]) => !isNaN(Number(key)) && value?.RateBeforeTax != null)
        .sort(([a], [b]) => Number(a) - Number(b))
        .map(([, value]) => value)
    )
    .at(-1);
}

function lastObpValue(rates, field) {
  if (!rates) return 0;

  if (Array.isArray(rates)) {
    const last = rates[rates.length - 1];
    return last?.[field] ?? 0;
  }

  const keys = Object.keys(rates).sort((a, b) => Number(a) - Number(b));
  const lastKey = keys[keys.length - 1];
  return rates[lastKey]?.[field] ?? 0;
}

export function findMemberRatePlan(property, room, standardRate) {
  const memberRate =
    property?.RateData?.find(
      (candidateRate) =>
        normalizeRateName(candidateRate?.RateName) ===
        getMemberRateName(standardRate?.MappingDisplayName)
    ) || null;

  const memberMapping = memberRate
    ? property?.Mapping?.find(
        (map) => map?.RoomId === room?.RoomId && map?.RateId === memberRate?.RateId
      ) || null
    : null;

  const memberRatePlan =
    room?.RatePlans?.find((element) => element?.RateId === memberMapping?.RateId) || null;

  return { memberRate, memberMapping, memberRatePlan };
}

/**
 * Ported from Amritara's Filterbar.js (~5736-5820, commit "extra child
 * price added in package rate", 2026-10-27) — a package's LISTED price
 * (shown while still browsing rate cards, before a room is actually
 * selected) should already include the extra-child surcharge whenever this
 * guest count needs one, so the guest sees the true total up front instead
 * of a price that silently grows once they get to checkout. Gated the same
 * way Amritara's own condition is: (adults+children) over the rate's
 * ApplicableGuest limit, AND at least one child — not just "has children"
 * (a child within the normal guest limit doesn't trigger a surcharge).
 *
 * `extraChildCartValue`/`extraChildSavings` are also returned on their own
 * (not just folded into totalCartValue/totalSavings) so a consumer can
 * render them as their own "Child Price" line, matching Amritara's new
 * display — without this, they'd be indistinguishable from the base rate
 * once summed.
 *
 * Note: deliberately does NOT port Amritara's own `increasedPricePerRoom`
 * accumulator from the same commit — that re-adds the RUNNING total of
 * totalExtraChildCartValue/totalExtraChildSavings on every date iteration
 * (not a per-date increment), which inflates multi-night stays
 * quadratically. This package doesn't need that separate accumulator at
 * all: the "original price before discount" shown next to a package is
 * already just totalCartValue + totalSavings (see RateCard.jsx's own
 * strikethrough), which comes out correct here without it.
 *
 * `childAges`/`infantAge` gate which children actually count toward the
 * surcharge — Amritara's own source (and this function, before this fix)
 * used the raw `children` count with no age check at all, so even an
 * infant at/under the property's InfantAge triggered "Child Price". That
 * disagreed both with the real STAAH-hosted booking widget (swiftbook.io),
 * which visibly prices a young child differently from an older one for the
 * same room, and with this package's own computeRoomSurcharge (the actual
 * cart charge), which already applies this exact "chargeable children"
 * rule. Falls back to the raw `children` count when childAges isn't
 * populated, same fallback computeRoomSurcharge uses.
 */
export function computeRatePlanTotals(ratePlan, mapping, adults, children = 0, childAges = null, infantAge = 0) {
  let totalCartValue = 0;
  let cartValueWithTax = 0;
  let totalSavings = 0;
  let extraChildCartValue = 0;
  let extraChildSavings = 0;

  if (!ratePlan?.Rates) {
    return { totalCartValue, cartValueWithTax, totalSavings, extraChildCartValue, extraChildSavings };
  }

  const chargeableChildren = Array.isArray(childAges)
    ? childAges.filter((age) => age !== "" && Number(age) > Number(infantAge)).length
    : children;

  const adultKey = String(adults || 1);
  const needsExtraChild =
    Number(adults || 0) + Number(chargeableChildren || 0) > Number(mapping?.ApplicableGuest || 0) &&
    Number(chargeableChildren || 0) > 0;

  Object.values(ratePlan.Rates).forEach((dateData) => {
    const obp = getRateObpEntry(dateData?.OBP, mapping?.RateId);
    const guestRate = getGuestRateFromObp(obp, adultKey);

    if (guestRate) {
      totalCartValue += parseFloat(guestRate?.RateBeforeTax || "0");
      totalSavings += parseFloat(guestRate?.Savings || "0");
      cartValueWithTax += parseFloat(obp?.TotalRate || "0");
      if (needsExtraChild) {
        extraChildCartValue += parseFloat(dateData?.ExtraChildRate?.RateBeforeTax || "0");
        extraChildSavings += parseFloat(dateData?.ExtraChildRate?.Savings || "0");
      }
    }
  });

  return {
    totalCartValue: totalCartValue + extraChildCartValue,
    cartValueWithTax,
    totalSavings: totalSavings + extraChildSavings,
    extraChildCartValue,
    extraChildSavings,
  };
}


export function buildRoomSelection(room, mapping, rate, adults, options = {}) {
  const { isMemberRate = false, savings } = options;

  const ratePlan = room?.RatePlans?.find((el) => el?.RateId === mapping?.RateId);
  const firstDateKey = Object.keys(ratePlan?.Rates || {})[0];
  const firstDateEntry = ratePlan?.Rates?.[firstDateKey];
  const rates = firstDateEntry?.OBP;

  const selectedGuestRate = getGuestRateFromObp(rates, adults);
  const baseGuestRate = getGuestRateFromObp(rates, 1);

  const primary = selectedGuestRate?.RateAfterTax ?? undefined;
  const fallback = lastObpValue(rates, "RateAfterTax");

  const primaryBe = selectedGuestRate?.RateBeforeTax ?? undefined;
  const fallbackBe = lastObpValue(rates, "RateBeforeTax");

  return {
    isMemberRate,
    roomId: room?.RoomId,
    roomName: room?.RoomName,
    roomRate: room?.RackRate,
    roomImage: getRoomImages(room)[0],
    maxGuest: room?.MaxGuest,
    maxAdult: room?.MaxAdult,
    maxChildren: room?.MaxChildren,
    roomPackage: rate?.RateName,
    rateId: rate?.RateId,
    applicableGuest: mapping?.ApplicableGuest,
    applicableAdult: mapping?.ApplicableAdult,
    applicableChild: mapping?.ApplicableChild || 0,
    roomRateWithTax: Math.round(primary ?? fallback),
    packageRate: parseFloat(primaryBe ?? fallbackBe),
    roomAdultExtraCharge:
      Math.round(selectedGuestRate?.RateAfterTax || 0) -
      Math.round(baseGuestRate?.RateAfterTax || 0),
    // Trevon's StayStep.js ~489-491 sources this from RateAfterTax (a
    // single flat, first-night, tax-INCLUSIVE rate) specifically because
    // it's used to build the payload's per-date `amountaftertax` figure
    // (DetailStep.jsx's roomWiseTotal below) — RateBeforeTax would
    // understate the amount actually billed for an extra child.
    childRate: parseFloat(firstDateEntry?.ExtraChildRate?.RateAfterTax) || 0,
    minInventory: room?.MinInventory,
    packageRateList: ratePlan?.Rates ?? null,
    savings,
  };
}

export function computeRoomSurcharge(selectedRoomEntry) {
  const empty = {
    extraChildren: 0,
    extraAdultCharge: 0,
    extraChildRoomCharge: 0,
    extraChildSaving: 0,
  };
  if (!selectedRoomEntry) return empty;

  const {
    adults = 0,
    children = 0,
    childAges,
    infantAge = 0,
    applicableAdult = 0,
    applicableChild = 0,
    applicableGuest = 0,
    maxAdult = 0,
    packageRateList,
  } = selectedRoomEntry;

  // Ported from Trevon's chargeable-children rule (Filterbar.js ~507-511,
  // repeated in StayStep.js/DetailStep.js) — a child whose age is AT OR
  // UNDER the property's InfantAge rides free and shouldn't count toward
  // extra-child pricing at all, only a child older than that does. Falls
  // back to the raw `children` count (every child chargeable) when
  // childAges isn't populated — e.g. a room selected before this feature
  // existed, or a consumer that never wires the age picker in — so
  // existing behavior is unchanged unless real age data is actually there.
  const chargeableChildren = Array.isArray(childAges)
    ? childAges.filter((age) => age !== "" && Number(age) > Number(infantAge))
        .length
    : children;

  // Ported exactly from Trevon's StayStep.js ~356-396 — the adults-shortfall
  // adjustment runs on the RAW children count (infants included: an infant
  // can still fill a missing-adult slot), and only AFTER that does the
  // chargeable/free split get applied (adjustedChargeableChildren). Running
  // the adjustment on chargeableChildren directly (the previous version
  // here) silently under-counts extraChildren whenever an infant and an
  // older child are both present and an adult slot needs filling — the
  // infant should be "spent" filling that slot first, not the chargeable
  // child.
  let adjustedAdults = adults;
  let adjustedChildren = children;
  if (adults < applicableAdult && children > 0) {
    const neededAdults = applicableAdult - adults;
    const childrenToAdults = Math.min(neededAdults, children);
    adjustedAdults += childrenToAdults;
    adjustedChildren -= childrenToAdults;
  }
  const adjustedChargeableChildren = Math.min(adjustedChildren, chargeableChildren);

  const extraChildren =
    adjustedChargeableChildren > applicableChild
      ? Math.min(
          adjustedChargeableChildren - applicableChild,
          Math.max(0, adjustedAdults + adjustedChargeableChildren - applicableGuest)
        )
      : 0;

  const dateEntries = packageRateList ? Object.values(packageRateList) : [];

  let extraChildRoomCharge = 0;
  let extraChildSaving = 0;

  if (extraChildren >= 1 && dateEntries.length > 0) {
    const totalExtraChildRate = dateEntries.reduce(
      (sum, d) => sum + parseFloat(d?.ExtraChildRate?.RateBeforeTax || 0),
      0,
    );
    const totalExtraChildSaving = dateEntries.reduce(
      (sum, d) => sum + parseFloat(d?.ExtraChildRate?.Savings || 0),
      0,
    );
    extraChildRoomCharge = Math.round(totalExtraChildRate) * extraChildren;
    extraChildSaving = Math.round(totalExtraChildSaving) * extraChildren;
  }
  // Tax itself is NOT computed here (any more) — getRoomNightlyBreakdown is
  // the single source of truth for per-room tax now, since it needs the
  // exact same extraChildren-gated branch (real STAAH Tax array vs the
  // extra-child GST-slab formula, ported from Amritara's StayStep.js
  // taxesFromRates/extraChildTaxes split, ~275-609) to compute `amount`
  // and `tax` together per night anyway — having it duplicated here too
  // risked the two copies silently drifting apart (they did: this one
  // never picked up Amritara's non-GST ExtraChildRate.Tax passthrough).

  let extraAdultCharge = 0;
  if (adults > maxAdult && dateEntries.length > 0) {
    const extraAdultRate = dateEntries[0]?.ExtraAdultRate;
    if (parseFloat(extraAdultRate?.RateAfterTax) > 1.0) {
      extraAdultCharge = parseFloat(extraAdultRate?.RateBeforeTax || 0);
    }
  }

  return { extraChildren, extraAdultCharge, extraChildRoomCharge, extraChildSaving };
}

export function validateGuestLimits(room, selection) {
  const adults = selection?.adults || 0;
  const children = selection?.children || 0;

  if (adults + children > room?.MaxGuest) {
    return {
      ok: false,
      message: `A maximum of ${room?.MaxGuest} guests are allowed in ${room?.RoomName}`,
    };
  }

  if (adults > room?.MaxAdult) {
    return {
      ok: false,
      message: `A maximum of ${room?.MaxAdult} adults are allowed in ${room?.RoomName}`,
    };
  }

  if (children > room?.MaxChildren) {
    return {
      ok: false,
      message: `A maximum of ${room?.MaxChildren} children are allowed in ${room?.RoomName}`,
    };
  }

  return { ok: true };
}

export function validateRoomInventorySelection(selectedRooms, editingRoomEntryId, room) {
  const roomId = room?.RoomId;
  const minInventory = Number(room?.MinInventory ?? 0);

  const selectedSameRoomCount = (selectedRooms || []).filter((entry) => {
    if (entry?.id === editingRoomEntryId) return false;
    return entry?.roomId === roomId;
  }).length;

  const nextSelectedCount = selectedSameRoomCount + 1;

  if (minInventory <= 0) {
    return { ok: false, message: "This room is not available for selected date." };
  }

  if (nextSelectedCount > minInventory) {
    return {
      ok: false,
      message: `Only ${minInventory} room(s) allowed for ${room?.RoomName}`,
    };
  }

  return { ok: true };
}

export function mergeRoomContentWithRates(contentProperty, inventoryRooms, selectedRoom) {
  if (!contentProperty || !Array.isArray(inventoryRooms) || inventoryRooms.length === 0) {
    return { property: null, uniqueRatePlans: [] };
  }

  const dayRateMapping = contentProperty?.Mapping;

  const dayRate = inventoryRooms.map((room) => {
    const updatedRatePlans = (room?.RatePlans || []).map((plan) => {
      const updatedRates = {};

      for (const [dateKey, rateValue] of Object.entries(plan.Rates || {})) {
        const updatedOBP = [];

        for (const sel of selectedRoom || []) {
          if (sel.roomId === room.RoomId) continue;

          const mapping = dayRateMapping?.find((m) => m?.RateId === plan?.RateId);
          const adults = sel.adults || 0;
          const children = sel.children || 0;
          const applicableAdult = mapping?.ApplicableAdult || 0;
          const applicableChild = mapping?.ApplicableChild || 0;
          const applicableGuest = mapping?.ApplicableGuest || 0;
          const maxAdult = mapping?.MaxAdult || 0;

          // Same chargeable-children rule as computeRoomSurcharge/
          // DetailStep.jsx (ported from Trevon's Filterbar.js ~507-511) —
          // a child at or under the property's InfantAge is free and
          // shouldn't count toward this day-rate extraChildren override
          // either. Falls back to the raw `children` count when
          // sel.childAges isn't populated, same fallback as the other two
          // copies of this calculation.
          const chargeableChildren = Array.isArray(sel.childAges)
            ? sel.childAges.filter(
                (age) => age !== "" && Number(age) > Number(sel.infantAge || 0),
              ).length
            : children;

          // Same Trevon-ported order as computeRoomSurcharge: adjust using
          // raw children first, clamp to chargeableChildren after.
          let adjustedAdults = adults;
          let adjustedChildren = children;

          if (adults < applicableAdult && children > 0) {
            const neededAdults = applicableAdult - adults;
            const childrenToAdults = Math.min(neededAdults, children);
            adjustedAdults += childrenToAdults;
            adjustedChildren -= childrenToAdults;
          }
          const adjustedChargeableChildren = Math.min(adjustedChildren, chargeableChildren);

          const extraChildren =
            adjustedChargeableChildren > applicableChild
              ? Math.min(
                  adjustedChargeableChildren - applicableChild,
                  Math.max(0, adjustedAdults + adjustedChargeableChildren - applicableGuest)
                )
              : 0;

          let guestRate = {};
          const obpKeys = Object.keys(rateValue.OBP || {});
          const obpLength = obpKeys.length;

          if (adults < obpLength) {
            guestRate = rateValue.OBP?.[adults.toString()] || {};
          } else {
            guestRate = rateValue.OBP?.[obpKeys[obpLength - 1]] || {};
          }

          const baseRate = parseFloat(guestRate?.RateBeforeTax || 0);
          const perChildRate = parseFloat(rateValue?.ExtraChildRate?.RateBeforeTax || 0);

          const guestTaxTotal = Array.isArray(guestRate?.Tax)
            ? guestRate.Tax.reduce((s, t) => s + parseFloat(t?.Amount || 0), 0)
            : 0;
          let extraChildTaxTotal = 0;
          if (extraChildren >= 1) {
            const price =
              parseFloat(rateValue?.ExtraChildRate?.RateBeforeTax * parseInt(extraChildren, 10)) +
              parseFloat(baseRate);
            extraChildTaxTotal = price >= 7500 ? Math.round(price * 0.18) : Math.round(price * 0.05);
          }

          const totalRate =
            baseRate +
            perChildRate * extraChildren +
            (extraChildTaxTotal === 0 ? guestTaxTotal : 0) +
            extraChildTaxTotal;

          updatedOBP.push({
            ...rateValue.OBP,
            rateId: sel.rateId,
            TotalRate: Math.round(totalRate).toString(),
          });
        }

        updatedRates[dateKey] = {
          ...rateValue,
          OBP: updatedOBP,
          ExtraAdultRate: rateValue?.ExtraAdultRate || {},
          ExtraChildRate: rateValue?.ExtraChildRate || {},
        };
      }

      return { ...plan, Rates: updatedRates };
    });

    const firstPlanRates = room?.RatePlans?.[0]?.Rates || {};
    const firstDateKey = Object.keys(firstPlanRates)[0];

    const roomLevelTotal = (selectedRoom || [])
      .filter((s) => s.roomId === room.RoomId)
      .reduce((sum, s) => {
        const updatedFirstDateKey = Object.keys(updatedRatePlans[0]?.Rates || {})[0];
        return (
          sum +
          parseFloat(updatedRatePlans[0]?.Rates?.[updatedFirstDateKey]?.OBP?.[s.rateId]?.TotalRate || 0)
        );
      }, 0);

    return {
      RoomId: room?.RoomId,
      MinInventory: room?.MinInventory ?? 0,
      RestrictionTitle: room?.RestrictionTitle ?? "",
      RateBeforeTax: firstPlanRates?.[firstDateKey]?.OBP?.["1"]?.RateBeforeTax || "0",
      RateAfterTax: firstPlanRates?.[firstDateKey]?.OBP?.["1"]?.RateAfterTax || "0",
      RatePlans: updatedRatePlans,
      TotalRate: Math.round(roomLevelTotal).toString(),
    };
  });

  const uniqueRatePlans = [];
  const seen = new Set();
  dayRate.forEach((d) => {
    d?.RatePlans?.forEach((rp) => {
      if (rp?.RateId && !seen.has(rp.RateId)) {
        seen.add(rp.RateId);
        uniqueRatePlans.push(rp);
      }
    });
  });

  if (!contentProperty?.RoomData || dayRate.length === 0) {
    return { property: null, uniqueRatePlans };
  }

  const mergedRoomData = contentProperty.RoomData.map((room) => {
    const matched = dayRate.find((r) => r.RoomId == room?.RoomId);
    return {
      ...room,
      RackRate: matched?.RateBeforeTax ? parseFloat(matched.RateBeforeTax) : room?.RackRate,
      MinInventory: matched?.MinInventory ?? 0,
      RestrictionTitle: matched?.RestrictionTitle ?? "",
      RatePlans: matched?.RatePlans || [],
      TotalRate: matched?.TotalRate ?? 0,
    };
  });

  const mergedRateData = (contentProperty.RateData || []).map((rate) => {
    const matched = dayRateMapping?.find((r) => r.RateId == rate?.RateId);
    return {
      ...rate,
      MappingDisplayName: matched?.MappingDisplayName || matched?.MappingName,
    };
  });

  return {
    property: { ...contentProperty, RoomData: mergedRoomData, RateData: mergedRateData },
    uniqueRatePlans,
  };
}

function nightsBetween(startDate, endDate) {
  if (!startDate || !endDate) return 1;
  const diff = Math.abs(new Date(endDate) - new Date(startDate));
  return Math.ceil(diff / (1000 * 60 * 60 * 24)) || 1;
}

/**
 * Per-night base rate + tax for one selected room. `extraChildren` must be
 * passed in (from computeRoomSurcharge's own, correctly-cased calculation —
 * see its own doc comment) rather than re-derived here: an earlier version
 * of this function re-derived it independently using WRONG field casing
 * (`selectedRoomEntry.ApplicableAdult` etc. — buildRoomSelection actually
 * sets lowercase `applicableAdult`/`applicableChild`/`applicableGuest`/
 * `maxAdult`), so it silently always read 0 for every applicable-guest
 * limit and could disagree with computeRoomSurcharge's own (correct)
 * extraChildren for the exact same room — e.g. the "Extra Child Rate" line
 * (sourced from computeRoomSurcharge) could show/hide independently of
 * whether the GST here used the extra-child tax formula. Taking it as a
 * parameter makes both agree by construction, and removes the duplicated
 * (and buggy) copy of the same calculation.
 *
 * Tax branch matches Amritara's real StayStep.js rule exactly
 * (taxesFromRates vs extraChildTaxes, ~275-609): with NO extra children,
 * the real per-night STAAH `Tax` array (guestRate.Tax) is used verbatim,
 * summed by name — NOT a guessed slab rate. Only when extraChildren >= 1
 * does STAAH's real Tax get replaced by the 5%/18% slab-rate formula
 * (computed off that night's own base+extra-child rate), same as
 * Amritara's own extraChildTaxes block — and even then, any of
 * ExtraChildRate.Tax's own NON-gst entries are preserved alongside it
 * rather than dropped, also matching Amritara's filter
 * (`!tax.Name.toLowerCase().includes("gst")`).
 *
 * `earlyCheckinAmount` (DetailStep.jsx's foldIntoRoomRate add-on entries, via computeStayTotals below)
 * is a one-time, check-in-night-only charge the hotel's own STAAH config wants added straight into
 * that single night's room rate rather than billed as its own add-on line — confirmed against a real
 * example from the hotel: a ₹7,200 room rate plus a ₹500 early check-in charge is a ₹7,700 "total
 * fare", which crosses the ₹7,500 GST-slab boundary and must be taxed at 18% on the full ₹7,700 (not
 * 5% on the ₹7,200 room portion plus 18% on the ₹500 add-on separately). So it's folded into the
 * EARLIEST night only, using the exact same slab formula extraChildren already uses just below.
 */
export function getRoomNightlyBreakdown(selectedRoomEntry, fallbackNights = 1, extraChildren = 0, earlyCheckinAmount = 0) {
  const dateEntries = Object.entries(selectedRoomEntry?.packageRateList || {});

  if (dateEntries.length === 0) {
    const plainAmount = parseFloat(selectedRoomEntry?.packageRate) || 0;
    const afterTaxBase = Number(selectedRoomEntry?.roomRateWithTax) || 0;
    const plainTax = Math.max(0, afterTaxBase - plainAmount);
    const night0Amount = plainAmount + (earlyCheckinAmount || 0);
    const night0Tax =
      earlyCheckinAmount > 0
        ? night0Amount >= 7500
          ? Math.round(night0Amount * 0.18)
          : Math.round(night0Amount * 0.05)
        : plainTax;
    const nights = Array.from({ length: fallbackNights }, (_, i) => {
      const nightAmount = i === 0 ? night0Amount : plainAmount;
      const nightTax = i === 0 ? night0Tax : plainTax;
      return {
        dateKey: null,
        date: null,
        amount: nightAmount,
        tax: nightTax,
        totalTaxes: nightTax,
        taxLines: nightTax > 0 ? [{ name: "GST", amount: nightTax }] : [],
      };
    });
    const baseTotal = nights.reduce((sum, n) => sum + n.amount, 0);
    const taxTotal = nights.reduce((sum, n) => sum + n.tax, 0);
    return {
      baseTotal,
      taxTotal,
      taxByName: taxTotal > 0 ? { GST: taxTotal } : {},
      nights,
    };
  }

  let baseTotal = 0;
  let taxTotal = 0;
  const taxByName = {};
  const addTaxLines = (lines) => {
    for (const line of lines) {
      if (!line?.name || !(line.amount > 0)) continue;
      taxByName[line.name] = (taxByName[line.name] || 0) + line.amount;
    }
  };

  const sortedEntries = dateEntries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

  const nights = sortedEntries
    .map(([dateKey, dateData], index) => {
      const guestRate = getGuestRateFromObp(dateData?.OBP, selectedRoomEntry?.adults);
      const baseAmount = parseFloat(guestRate?.RateBeforeTax || "0");
      const earlyCheckinForNight = index === 0 ? earlyCheckinAmount || 0 : 0;
      const amount = baseAmount + earlyCheckinForNight;

      let taxLines;
      if (extraChildren >= 1 || earlyCheckinForNight > 0) {
        const amountChild = parseFloat(dateData?.ExtraChildRate?.RateBeforeTax) || 0;
        const price = baseAmount + amountChild * extraChildren + earlyCheckinForNight;
        const gstAmount = price >= 7500 ? Math.round(price * 0.18) : Math.round(price * 0.05);
        const nonGstExtraChildLines = extraChildren >= 1 && Array.isArray(dateData?.ExtraChildRate?.Tax)
          ? dateData.ExtraChildRate.Tax
              .filter((t) => !String(t?.Name || "").toLowerCase().includes("gst"))
              .map((t) => ({ name: t.Name, amount: parseFloat(t.Amount) || 0 }))
          : [];
        taxLines = [{ name: "GST", amount: gstAmount }, ...nonGstExtraChildLines];
      } else {
        taxLines = Array.isArray(guestRate?.Tax)
          ? guestRate.Tax.map((t) => ({ name: t.Name, amount: parseFloat(t.Amount) || 0 }))
          : [];
      }

      const tax = taxLines.reduce((sum, t) => sum + t.amount, 0);
      baseTotal += amount;
      taxTotal += tax;
      addTaxLines(taxLines);
      const parsedDate = new Date(dateKey);
      return {
        dateKey,
        date: isNaN(parsedDate.getTime()) ? null : parsedDate,
        amount,
        tax,
        totalTaxes: tax,
        taxLines,
      };
    });

  return { baseTotal, taxTotal, taxByName, nights };
}

/**
 * A selected room's "You Saved" amount at its CURRENT prices, the same way the rate card works it out
 * when the room is picked: a standard rate's own Savings over the stay; a member rate's saving is the
 * paired standard rate's stay total minus the member rate's (or, with `memberSavingsOffStrike`, the
 * member rate's own Savings off its struck-through price). `property` must be merged
 * (mergeRoomContentWithRates). Returns null when the rate (or a member rate's standard pair) isn't in
 * `property`, so callers can keep the old value.
 */
export function computeSelectionSavings(
  property,
  { roomId, rateId, isMemberRate, adults, children = 0, childAges = null, infantAge = 0, memberSavingsOffStrike = false },
) {
  const room = (property?.RoomData || []).find((r) => r.RoomId === roomId);
  const rate = (property?.RateData || []).find((r) => r.RateId === rateId);
  if (!room || !rate) return null;
  const mappingFor = (id) => (property.Mapping || []).find((m) => m.RoomId === roomId && m.RateId === id);
  const planFor = (id) => (room.RatePlans || []).find((rp) => rp?.RateId === id);
  const totalsFor = (id) => {
    const plan = planFor(id);
    const mapping = mappingFor(id);
    return plan && mapping
      ? computeRatePlanTotals(plan, mapping, adults, children, childAges, infantAge)
      : null;
  };

  if (!isMemberRate || memberSavingsOffStrike) {
    const totals = totalsFor(rateId);
    return totals ? Math.max(0, Math.round(totals.totalSavings)) : null;
  }

  const standardRate = (property.RateData || []).find(
    (r) =>
      !normalizeRateName(r?.RateName).startsWith("member ") &&
      findMemberRatePlan(property, room, r).memberRate?.RateId === rateId,
  );
  const standardTotals = standardRate ? totalsFor(standardRate.RateId) : null;
  const memberTotals = totalsFor(rateId);
  if (!standardTotals || !memberTotals) return null;
  return Math.max(0, Math.round(standardTotals.totalCartValue - memberTotals.totalCartValue));
}

export function computeStayTotals({
  selectedRoom,
  selectedStartDate,
  selectedEndDate,
  selectedAddOns,
  addonAmountTotal,
  addonTaxTotal,
}) {
  const nights = nightsBetween(selectedStartDate, selectedEndDate);
  const rooms = (selectedRoom || []).filter((r) => r?.roomId);

  // A foldIntoRoomRate add-on (DetailStep.jsx's early check-in) is charged through its own room's
  // rate rather than as a separate add-on line (see getRoomNightlyBreakdown's doc comment for why —
  // GST-slab correctness) — addonAmountTotal/addonTaxTotal above have already excluded it
  // (AddOnsStep.jsx), so this is its only route into the total.
  const earlyCheckinByRoomIndex = (selectedAddOns || []).reduce((acc, addon) => {
    if (!addon?.foldIntoRoomRate) return acc;
    const roomIndex = addon?.roomIndex ?? 0;
    acc[roomIndex] = (acc[roomIndex] || 0) + (Number(addon?.foldAmount) || 0);
    return acc;
  }, {});

  // computeRoomSurcharge runs first per room so its (correctly-cased)
  // extraChildren can be handed to getRoomNightlyBreakdown — see that
  // function's own doc comment for why these must share one value instead
  // of each re-deriving it independently.
  const roomSurchargesByRoom = rooms.map((r) => computeRoomSurcharge(r));
  const roomBreakdowns = rooms.map((r, i) => ({
    room: r,
    ...getRoomNightlyBreakdown(r, nights, roomSurchargesByRoom[i].extraChildren, earlyCheckinByRoomIndex[i]),
  }));

  const totalSavings = rooms.reduce((sum, r) => sum + (parseFloat(r?.savings) || 0), 0);

  let roomTaxTotal = 0;
  let extraChargeTotal = 0;
  let extraChildChargeTotal = 0;
  let extraAdultChargeTotal = 0;
  const taxByName = {};
  const roomSurcharges = roomBreakdowns.map(({ room: r, taxTotal: roomTax, taxByName: roomTaxByName }, i) => {
    const surcharge = roomSurchargesByRoom[i];

    roomTaxTotal += roomTax;
    extraChargeTotal += surcharge.extraChildRoomCharge + surcharge.extraAdultCharge;
    // Ported from Trevon's StayStep.js ~1872-1887, which renders "Extra
    // Child Rate" and "Extra Adult Rate" as two separate cart lines, not
    // one combined figure — kept split here so CartOverview.jsx can do the
    // same instead of mislabeling extra-adult money as child money.
    extraChildChargeTotal += surcharge.extraChildRoomCharge;
    extraAdultChargeTotal += surcharge.extraAdultCharge;
    for (const [name, amount] of Object.entries(roomTaxByName || {})) {
      taxByName[name] = (taxByName[name] || 0) + amount;
    }

    return { roomId: r.roomId, ...surcharge };
  });

  if (addonTaxTotal > 0) {
    // Addon GST isn't itemized by name anywhere upstream (StayContext only
    // ever tracks one flat addonTaxTotal) — folded into the same "GST" key
    // the room-level real tax lines use, rather than inventing a separate
    // "Add-on GST" name with no real source.
    taxByName.GST = (taxByName.GST || 0) + addonTaxTotal;
  }

  const roomBaseCost = roomBreakdowns.reduce((sum, rb) => sum + rb.baseTotal, 0);
  const addonAmount = addonAmountTotal || 0;
  const gstTotal = roomTaxTotal + (addonTaxTotal || 0);
  const taxesAndFeesTotal = gstTotal + extraChargeTotal;
  const grandTotal = roomBaseCost + gstTotal + extraChargeTotal + addonAmount;
  const gstPercent = roomBaseCost > 0 ? Math.round((roomTaxTotal / roomBaseCost) * 100) : 0;
  // Display only: early check-in money lives inside each room's check-in-night rate (so its GST
  // follows the room's slab), but the cart shows it under "Stay Add-ons" — not inside the room price —
  // so Room charges + Add-ons + Taxes still add up to grandTotal. grandTotal/gstTotal are unchanged.
  const earlyCheckinTotal = Object.values(earlyCheckinByRoomIndex).reduce((sum, v) => sum + (v || 0), 0);
  const roomBaseCostDisplay = roomBaseCost - earlyCheckinTotal;
  const addonAmountDisplay = addonAmount + earlyCheckinTotal;

  const allDateKeys = Array.from(
    new Set(roomBreakdowns.flatMap((rb) => rb.nights.map((n) => n.dateKey).filter(Boolean))),
  ).sort();

  const nightRows =
    allDateKeys.length > 0
      ? allDateKeys
      : Array.from({ length: nights }, (_, i) => i); // fallback-only stays: no real date keys at all

  const perNightBreakdown = nightRows.map((dateKeyOrIndex, i) => {
    const isFallback = allDateKeys.length === 0;
    const date = isFallback
      ? (() => {
          const d = selectedStartDate ? new Date(selectedStartDate) : null;
          if (d) d.setDate(d.getDate() + i);
          return d;
        })()
      : (roomBreakdowns
          .flatMap((rb) => rb.nights)
          .find((n) => n.dateKey === dateKeyOrIndex)?.date ?? null);

    return {
      date,
      rooms: roomBreakdowns.map((rb, roomIndex) => {
        const nightEntry = isFallback ? rb.nights[i] : rb.nights.find((n) => n.dateKey === dateKeyOrIndex);
        const earlyCheckinShownAsAddon =
          nightEntry && nightEntry === rb.nights[0] ? earlyCheckinByRoomIndex[roomIndex] || 0 : 0;
        return {
          roomId: rb.room.roomId,
          roomName: rb.room.roomName,
          amount: (nightEntry?.amount ?? 0) - earlyCheckinShownAsAddon,
          tax: nightEntry?.tax ?? 0,
          taxLines: nightEntry?.taxLines ?? [],
        };
      }),
      addonAmount: i === 0 ? addonAmountDisplay : 0,
      addonTax: i === 0 ? addonTaxTotal || 0 : 0,
    };
  });

  return {
    nights,
    rooms,
    roomBaseCost: roomBaseCostDisplay,
    roomTaxTotal,
    roomSurcharges,
    extraChargeTotal,
    extraChildChargeTotal,
    extraAdultChargeTotal,
    totalSavings,
    addonAmount: addonAmountDisplay,
    addonTax: addonTaxTotal || 0,
    gstTotal,
    // Real tax lines by STAAH's own Name (or the extra-child GST-slab
    // formula's name, "GST"), summed across every room/night — e.g.
    // { GST: 4200, "Service Charge": 300 }. Lets the UI/payload show the
    // actual tax component names instead of a single hardcoded "GST".
    taxByName,
    taxesAndFeesTotal,
    grandTotal,
    gstPercent,
    perNightBreakdown,
  };
}
