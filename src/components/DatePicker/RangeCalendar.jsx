"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { getMonthDays, MONTH_NAMES, getISTNow } from "../../utils/date.js";
import "./RangeCalendar.css";

// Smallest gap (px) kept between the dropdown calendar and the screen's edges.
const VIEWPORT_GAP = 16;

function DayCell({
  day,
  rangeStart,
  rangeEnd,
  hoveredDate,
  onHover,
  onSelect,
  getDayRate,
  isDateSoldOut,
  isDateDisabled,
  isDateRateLoading,
  isDayUse,
}) {
  if (!day) return <span className="be-cal-day be-cal-day--empty" />;

  // IST "today", not the browser's local midnight — see getISTNow's doc
  // comment. A guest browsing from outside IST could otherwise see a date
  // as bookable (or not) one day off from what the backend actually allows.
  const now = getISTNow();
  now.setHours(0, 0, 0, 0);
  const isDisabled = isDateDisabled ? isDateDisabled(day) : day < now;
  const isSoldOut = !isDisabled && isDateSoldOut ? isDateSoldOut(day) : false;
  const rateText = isSoldOut ? "Sold" : getDayRate ? getDayRate(day) : null;
  // While rate-et is still loading the chunk covering this date, show a
  // skeleton in place of the price pill instead of a blank cell.
  const isRateLoading = !isDisabled && !isSoldOut && !rateText && isDateRateLoading ? isDateRateLoading(day) : false;

  const time = day.getTime();
  const startTime = rangeStart ? rangeStart.getTime() : 0;
  const endTime = rangeEnd ? rangeEnd.getTime() : 0;

  // Matches real Amritara's Flatpicker.js: its own "block a 0/N/A-priced
  // date" check only ever runs for `selectedDates.length === 1` — i.e.
  // picking check-in. Once a check-in is already set and this is the
  // checkout pick (rangeStart set, rangeEnd not yet, and this date is on
  // or after it — the same condition handleDayClick below uses to treat a
  // click as "picking checkout" rather than "restarting from a new check-
  // in"), a sold-out date is left clickable there too, same as Amritara:
  // checkout morning doesn't itself book a room-night, so a date with no
  // inventory left is still a valid day to leave on.
  const isPickingCheckout = !isDayUse && !!rangeStart && !rangeEnd && time >= startTime;
  const soldOutBlocksClick = isSoldOut && !isPickingCheckout;

  // Computed regardless of isDisabled/isSoldOut — a date the guest already
  // picked as check-in/out must always read as clearly selected, even if
  // it would otherwise be disabled/sold-out for a *new* pick (e.g. it's
  // today and a cutoff-time rule kicks in, or a sold-out flag arrives after
  // the pick was already made). Previously this only ran when neither was
  // true, so an already-selected date could silently lose its selected
  // background/white text to the disabled/sold-out styling instead —
  // exactly the "faded, hard to see it's selected" bug this fixes.
  // Day Use: handleDayClick sets rangeEnd to the very next day internally
  // (the API/rate lookup still needs a 1-night range under the hood), but
  // there's only ever ONE date a guest is actually picking here — without
  // this branch, the general range logic below reads that internal
  // rangeEnd as a real second endpoint and paints both days as a start/end
  // pair (two half-pills), looking like a 2-night stay was selected
  // instead of a single date.
  let variant = "";
  if (isDayUse) {
    if (startTime && time === startTime) variant = "selected-single";
  } else if (startTime && time === startTime) {
    variant = endTime ? "selected-start" : "selected-single";
  } else if (endTime && time === endTime) {
    variant = "selected-end";
  } else if (startTime && endTime && time > startTime && time < endTime) {
    variant = "selected-range";
  } else if (startTime && !endTime && hoveredDate && time > startTime && time < hoveredDate.getTime()) {
    variant = "selected-range";
  }

  const isSelected = variant === "selected-start" || variant === "selected-end" || variant === "selected-single";

  const classes = ["be-cal-day"];
  if (isSelected) classes.push(`be-cal-day--${variant}`);
  else if (isDisabled) classes.push("be-cal-day--disabled");
  else if (isSoldOut) {
    classes.push("be-cal-day--sold-out");
    // Still reads as sold-out (dashed border, "Sold" pill) but the cursor
    // shouldn't say not-allowed on a date that's actually pickable here.
    if (isPickingCheckout) classes.push("be-cal-day--sold-out-checkout-ok");
  } else if (variant) classes.push(`be-cal-day--${variant}`);

  const handleClick = () => {
    if (isDisabled || soldOutBlocksClick) return;
    onSelect(day);
  };

  return (
    <span
      className={classes.join(" ")}
      onClick={handleClick}
      onMouseEnter={() => !isDisabled && !soldOutBlocksClick && onHover(day)}
    >
      <span className="be-cal-day-num">{day.getDate()}</span>
      {rateText && <span className="be-cal-day-rate">{rateText}</span>}
      {isRateLoading && <span className="be-cal-day-rate-skeleton" />}
    </span>
  );
}

/**
 * Dual-month range calendar. Visual/UX faithful to bawa-hotels-next's
 * hand-built calendar (not a flatpickr/react-datepicker skin).
 */
export function RangeCalendar({
  rangeStart,
  rangeEnd,
  onChangeRange,
  openUpwards = false,
  getDayRate,
  isDateSoldOut,
  isDateDisabled,
  isDateRateLoading,
  holidays = [],
  modalRef,
  onMonthChange,
  // "embedded" drops the absolute-positioned dropdown chrome (position,
  // shadow, border, background) so this can sit directly inside another
  // container — e.g. CartOverview's "Modify Dates" modal (SearchBar.jsx
  // instead anchors it as a dropdown below the date field trigger).
  embedded = false,
  // Day Use booking: a single click picks the stay date and immediately
  // commits (start, start+1) as the range — mirrors Flatpicker.js switching
  // flatpickr's own `mode` between "range" and "single" for this same
  // feature. The +1-day end date is purely an internal convention so the
  // existing rate/room search (which is date-*range*-shaped end to end)
  // keeps working unchanged; nothing about it is guest-facing here — the
  // date fields above this calendar collapse to a single "Date" display in
  // day-use mode (see DateRangeField.jsx).
  isDayUse = false,
}) {
  const today = getISTNow();
  const [calStartMonth, setCalStartMonth] = useState(today.getMonth());
  const [calStartYear, setCalStartYear] = useState(today.getFullYear());
  const [hoveredDate, setHoveredDate] = useState(null);

  // Reports the currently-visible left-hand month (including the initial
  // mount) so a consumer can lazily extend a fetched date range as the user
  // navigates forward — mirrors Flatpicker.js's onMonthChange (~425-488),
  // which fetches per-day rates in fixed 6-month chunks rather than one
  // large range.
  useEffect(() => {
    onMonthChange?.(calStartMonth, calStartYear);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [calStartMonth, calStartYear]);

  const calendarRef = useRef(null);
  const setCalendarNode = useCallback(
    (node) => {
      calendarRef.current = node;
      if (typeof modalRef === "function") modalRef(node);
      else if (modalRef) modalRef.current = node;
    },
    [modalRef]
  );

  // The dropdown is placed relative to the date fields (RangeCalendar.css),
  // and where those sit differs per site and screen width — so shift it back
  // whenever it would run past the left or right edge of the screen.
  useLayoutEffect(() => {
    if (embedded) return;
    const keepOnScreen = () => {
      const node = calendarRef.current;
      if (!node) return;
      node.style.marginLeft = "";
      const { left, right, width } = node.getBoundingClientRect();
      const screenWidth = document.documentElement.clientWidth;
      if (width > screenWidth - VIEWPORT_GAP * 2) return;
      let shift = 0;
      if (left < VIEWPORT_GAP) shift = VIEWPORT_GAP - left;
      else if (right > screenWidth - VIEWPORT_GAP) shift = screenWidth - VIEWPORT_GAP - right;
      if (shift) node.style.marginLeft = `${shift}px`;
    };
    keepOnScreen();
    window.addEventListener("resize", keepOnScreen);
    return () => window.removeEventListener("resize", keepOnScreen);
  }, [embedded]);

  // Month and year are set together, outside any state updater: updaters run
  // twice under React StrictMode, so changing the year from inside the
  // month's updater skipped a whole year at every December/January crossing.
  const shiftMonths = (e, delta) => {
    e.stopPropagation();
    const target = new Date(calStartYear, calStartMonth + delta, 1);
    setCalStartMonth(target.getMonth());
    setCalStartYear(target.getFullYear());
  };
  const prevMonths = (e) => shiftMonths(e, -1);
  const nextMonths = (e) => shiftMonths(e, 1);

  const handleDayClick = (date) => {
    if (isDayUse) {
      const nextDay = new Date(date);
      nextDay.setDate(nextDay.getDate() + 1);
      onChangeRange(date, nextDay);
      return;
    }
    if (!rangeStart || (rangeStart && rangeEnd)) {
      onChangeRange(date, null);
    } else if (rangeStart && !rangeEnd) {
      if (date < rangeStart) {
        onChangeRange(date, null);
      } else if (date.getTime() === rangeStart.getTime()) {
        // Clicking the same day again as checkout would produce a
        // 0-night stay (check-in === check-out) — treat it as "I want to
        // stay starting here" and advance checkout to the next day
        // instead of accepting an invalid same-day range.
        const nextDay = new Date(rangeStart);
        nextDay.setDate(nextDay.getDate() + 1);
        onChangeRange(rangeStart, nextDay);
      } else {
        onChangeRange(rangeStart, date);
      }
    }
  };

  const secondMonth = (calStartMonth + 1) % 12;
  const secondYear = calStartYear + (calStartMonth === 11 ? 1 : 0);

  return (
    <div
      ref={setCalendarNode}
      className={embedded ? "be-calendar-embedded" : `be-calendar-modal be-modal-anim ${openUpwards ? "be-modal--open-up" : ""}`}
    >
      <div className="be-cal-header-nav">
        <button type="button" className="be-cal-nav-btn" aria-label="Previous Month" onClick={prevMonths}>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </button>
        <div className="be-cal-months-titles">
          <span className="be-cal-month-title">
            {MONTH_NAMES[calStartMonth]} {calStartYear}
          </span>
          <span className="be-cal-month-title">
            {MONTH_NAMES[secondMonth]} {secondYear}
          </span>
        </div>
        <button type="button" className="be-cal-nav-btn" aria-label="Next Month" onClick={nextMonths}>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2">
            <polyline points="9 18 15 12 9 6" />
          </svg>
        </button>
      </div>

      <div className="be-cal-grids">
        {[
          { year: calStartYear, month: calStartMonth },
          { year: secondYear, month: secondMonth },
        ].map(({ year, month }, idx) => (
          <div className="be-cal-month-grid" key={idx}>
            <div className="be-cal-weekdays">
              {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((w) => (
                <span key={w}>{w}</span>
              ))}
            </div>
            <div className="be-cal-days">
              {getMonthDays(year, month).map((day, i) => (
                <DayCell
                  key={day ? day.getTime() : `empty-${idx}-${i}`}
                  day={day}
                  rangeStart={rangeStart}
                  rangeEnd={rangeEnd}
                  hoveredDate={hoveredDate}
                  onHover={setHoveredDate}
                  onSelect={handleDayClick}
                  getDayRate={getDayRate}
                  isDateSoldOut={isDateSoldOut}
                  isDateDisabled={isDateDisabled}
                  isDateRateLoading={isDateRateLoading}
                  isDayUse={isDayUse}
                />
              ))}
            </div>
          </div>
        ))}
      </div>

      {holidays.length > 0 && (
        <div className="be-cal-holidays">
          {holidays.map((h, i) => (
            <div className="be-cal-holiday-item" key={i}>
              <span className="be-cal-holiday-bullet" />
              {h}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
