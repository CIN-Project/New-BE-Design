// Deliberately no fontFamily/fontSerif/fontSans keys here — the package
// picks no font on its own by default; it renders with its built-in fonts
// (Cormorant Garamond / Inter) unless a consumer sets one of these three
// (see ConfigProvider.jsx for how they map onto --be-font-serif/--be-font-sans).
export const defaultConfig = {
  otpLength: 6,
  // Members (loyalty login) API format. "v1" (default): /GenerateToken, /GetOtp, /VerifyOtp, … with
  // PascalCase bodies. "v2": MemberLoyaltyApis — /generate-token, /get-otp, /verify-otp, /sign-up
  // with camelCase bodies and { success, code, message, data } replies.
  membersApiFormat: "v1",
  // Adults pre-filled for the first search room and every room the guest adds (1–maxAdultsPerRoom).
  defaultAdults: 1,
  // Most adults / children the search's guest picker allows in one room. A room already chosen keeps
  // its own STAAH limits.
  maxAdultsPerRoom: 4,
  maxChildrenPerRoom: 3,
  // Most rooms in one search ("Add More Rooms" disappears there). null = no limit.
  maxRooms: null,
  // When true, the search starts on tonight → tomorrow instead of empty dates.
  prefillDefaultDates: false,
  // When true (with prefillDefaultDates), a stay the guest hasn't chosen moves to the hotel's first
  // night with a rate when tonight is sold out. Dates picked by the guest or set by a link stay. Also a
  // function ({ propertyId, propertyName }) => boolean.
  selectFirstAvailableDate: false,
  // When true, each booking step (room selection → guest details → …) gets its own browser history
  // entry, so the browser's Back button returns to the previous step instead of leaving the page.
  syncWizardStepToUrl: false,
  // When true, the hotel's STAAH add-ons are offered under the guest details form, per room, and
  // sent with the booking. Also a function ({ propertyId, propertyName }) => boolean, as enablePayNow
  // — e.g. a site where only one of its hotels uses add-ons.
  enableAddOns: false,
  // When true (with enableAddOns), on phones (≤768px) the add-ons open as a drawer sliding in from
  // the right when the guest details step loads, with Skip / Continue, instead of the carousel under
  // the form; the cart's summary gets an "Add-ons … Modify" row that opens the drawer again.
  mobileAddOnsDrawer: false,
  // When true (with enableAddOns), the add-ons carousel/drawer UI never renders, but add-ons still
  // load and still price/tax/send as normal — for hotels that select an add-on's quantity
  // programmatically (see enableEarlyCheckin) instead of letting the guest pick add-ons themselves.
  // Also a function ({ propertyId, propertyName }) => boolean, as enablePayNow.
  hideAddOnsUI: false,
  // When true (requires enableAddOns), the guest details step offers an early check-in time-slot
  // picker (fetched per hotel from GetEarlyCheckingByStaahId). Picking a slot doesn't price/tax
  // anything itself — it selects the hotel's own STAAH add-on whose name contains "early check"
  // (case-insensitive) with quantity = hours earlier than the standard check-in time, so the
  // existing add-on pricing/tax/payload/voucher machinery does the rest unchanged. If the hotel's
  // API returns no slots, or none of its add-ons match "early check", the picker doesn't render and
  // nothing changes. Also a function ({ propertyId, propertyName }) => boolean, as enablePayNow.
  enableEarlyCheckin: false,
  // When true (requires enableAddOns), every room automatically gets one of the hotel's own STAAH
  // add-ons forced on and locked — the guest can't remove or requantify it. Which add-on: whichever
  // one's name ends in "<N> Adult" / "<N> Adults", N being that room's own effective headcount (actual
  // adults, plus any child older than mandatoryHeadcountChildAdultAge). A room whose headcount doesn't
  // match any add-on's name is left alone. Built for a hotel's mandatory New Year's Eve gala dinner
  // (one add-on per possible room headcount), but the matching/locking mechanic itself is generic — a
  // function ({ propertyId, propertyName, startDate, endDate }) => boolean decides which hotel, and
  // which date range, this applies to (unlike the other per-hotel flags above, also given the current
  // search's dates, since this one is date-scoped by nature). Also a plain boolean, as enablePayNow.
  mandatoryHeadcountAddon: false,
  // When true (requires enableAddOns), every add-on whose name ends in "on <day> <month>" (e.g.
  // "Mandatory Gala Dinner on 31 Dec") is forced on and locked for every room whose stay covers that
  // night (check-in on or before it, check-out after it), and hidden for stays that don't. Priced by
  // the add-on's own STAAH settings (per guest: adults × adult rate + children × child rate) and
  // charged once. Built for Kondody's mandatory Christmas Eve / New Year's Eve gala dinners. Also a
  // function ({ propertyId, propertyName, startDate, endDate }) => boolean, as mandatoryHeadcountAddon.
  mandatoryDatedAddon: false,
  // See mandatoryHeadcountAddon — a child strictly older than this (in whole years) counts as a full
  // adult toward the headcount an add-on's name is matched against.
  mandatoryHeadcountChildAdultAge: 8,
  // When false, the "Pay & Confirm Booking" / "Confirm & Pay" buttons are hidden and Pay Later is the
  // only (primary-styled) way to book. Also a function ({ propertyId, propertyName }) => boolean to
  // decide per hotel (see utils/paymentOptions.js).
  enablePayNow: true,
  // When false, member rates ("Member …" rate plans) are hidden: no member rate row, no "Unlock
  // Member Rate" button, and room "from" prices use the standard rates only.
  enableMemberRates: true,
  // Member rates from a hidden promo code, for hotels without "Member …" rate plans in STAAH: the
  // hotel's prices are also fetched with this code, and each discounted plan shows as its member rate
  // (member row, "Unlock Member Rate", member login). The code isn't shown in the search bar or cart;
  // it's sent with the booking when a member rate is booked. A string for every hotel, or a function
  // ({ propertyId, propertyName }) => code ("" for none). Skipped while the guest has their own promo
  // code applied. See utils/promoMemberRates.js.
  memberPromoCode: "",
  // When true, the Standard Rate row shows "Save ₹…" (its struck-through price minus its price), and
  // the Member Rate row's "Save ₹…" (and the cart's "You Saved") is also counted off the struck-through
  // price instead of off the standard price. False keeps the Standard Rate row without it.
  showStandardRateSavings: false,
  // When true, a member rate's "% OFF" (rate card Member Rate row, and the room's "Rates starting from"
  // when that's a member rate) adds the standard rate's offer % and the member discount %: a 10% offer
  // + 5% member shows "15% OFF", no offer shows "5% OFF". Its struck-through price and "Save ₹…" stay
  // the real amounts. False works it out from the struck-through price, like the Standard Rate row
  // (10% offer + 5% member = "14% OFF").
  memberPercentOffStandard: false,
  // When true, the room selection step marks the best available option: the single cheapest
  // bookable rate plan (standard rate, total for the searched stay and guests) across every room
  // shown. That rate card gets a highlighted border and a bestAvailableLabel ribbon, and its room
  // card gets the same label beside the room name. Sold-out rooms are skipped. Off by default.
  highlightBestAvailable: false,
  // Text of the best-available ribbon/badge (see highlightBestAvailable).
  bestAvailableLabel: "Best Available",
  // ({ propertyId, checkIn, checkOut, rooms, roomId, rateId }) => label: marks a rate plan (and its
  // room) with the site's own label, e.g. the package of a rate-match link. "" for none. null = off.
  highlightRatePlan: null,
  // Rooms with this many or fewer left (live STAAH inventory) show "Only N rooms left". 0 = off.
  lowInventoryThreshold: 0,
  // When true, a promo code STAAH refuses shows STAAH's own message instead of "No rooms available for
  // the selected dates."
  showInvalidPromoMessage: false,
  // Shown when the hotel has rooms for the dates but none fits the guests: text, or a function
  // ({ adults, children }) => text. "" keeps "No rooms available for the selected dates."
  noRoomsForGuestsMessage: "",
  // When true, the cart has no Modify links and no promo code field. Also a function
  // ({ propertyId, propertyName, startDate, endDate, rooms }) => boolean.
  lockCartEdits: false,
  // Links for the member login's "I agree to the Terms & Conditions and Privacy Policy" text (the
  // agreement is required before an OTP is sent and before a new member's profile is saved). Empty
  // shows the text without links.
  termsUrl: "",
  privacyUrl: "",
  // Member login modal heading (e.g. "Pride Hotels Loyalty"). Empty keeps "Loyalty Club".
  loyaltyTitle: "",
  // Benefit lines shown in the member login modal, e.g. ["Instant member discount on this booking"].
  // null keeps the built-in two (member discount; early check-in & welcome amenities).
  loyaltyBenefits: null,
  // Ways a guest can log in to the member modal: ["mobile", "email"] (default, tabs shown), or just
  // ["email"] / ["mobile"] (no tabs). The first one is selected by default.
  loyaltyLoginMethods: ["mobile", "email"],
  // When false, the "Book Now & Pay Later" / "Pay Later" buttons are hidden and Pay Now is the only
  // way to book. Also a function, as enablePayNow. If both come out false, Pay Later stays on.
  enablePayLater: true,
  // When true, Pay Later goes through STAAH's hosted page like Amritara's pay-at-hotel flow:
  // th-payment-request2 (Channel Collect, full deposit) → th-payment-redirect2 (card guarantee) →
  // back with a tokenKey → verify-token → payment/confirm (ipn_flag "0"). When false (default), the
  // current flow: Hotel Collect, no gateway, straight to the confirmation step.
  payLaterViaGateway: false,
  // Text of the guest details step's Pay Later button on phones (e.g. "Book Now & Pay Later", as the
  // desktop cart's button reads). Empty keeps "Pay Later".
  mobilePayLaterLabel: "",
  // When false, the search bar's Overnight / Day Use switch is hidden and every search is overnight.
  enableDayUse: true,
  // Hour of the day (0–23, guest's local time) from which a Day Use search for TODAY shows every
  // room as Sold Out (no View Rates, nothing to select). E.g. 12 = no same-day Day Use after noon.
  // null (default) = off.
  dayUseSameDayCutoffHour: null,
  // When false, the cart's promo "Apply" skips the VerifyPromoCode call and applies the code straight
  // to the rate search, the same as the search bar's promo field.
  verifyCartPromoCode: true,
  // When true, a promo code applied from the cart that doesn't cover a package already in the cart
  // (the package comes back missing or priced 0 under the code) is not applied: the cart keeps its
  // prices and says "Promo code … is not valid for …". False keeps the old behaviour (the cart
  // reprices anyway, which can show ₹0).
  rejectCartPromoNotValidForRooms: false,
  // Text for the search bar's submit button (e.g. "Find Hotels"). Empty keeps the round magnifier
  // icon; the compact recap bar always keeps the icon.
  searchButtonLabel: "",
  // When true, the full search bar is a slimmer rounded rectangle (not a pill): narrower, less
  // padding, smaller labels/values/icons, and a rounded-rectangle text button. Compact bar unchanged.
  slimSearchBar: false,
  // When true, the full search bar's Location / dates / Travelers dropdowns open on the side with
  // room: below the bar when they fit there, otherwise above it only if there is more room above
  // than below. False keeps the old rule (flip up whenever short of room below, even with no room
  // above).
  dropdownsFitToScreen: false,
  // Height covered at the top of the screen (e.g. a fixed site header), in px, not counted as room
  // above the bar by dropdownsFitToScreen. A number, or a function returning one (measured on open).
  dropdownTopOffset: 0,
  properties: [],

  // Booking confirmation voucher (ConfirmStep). Dono opt-in hain; unset rahe to purana behaviour.
  // "Done & Return Home" / "Return Home" is URL par jayega. Unset = "/".
  voucherHomeUrl: undefined,
  // true = voucher popup ka backdrop white + blur (peeche ka page hide), false = purana dark backdrop.
  voucherWhiteBlurBackdrop: false,

  // Booking-funnel analytics: a function (name, data) => void called at each funnel step (search,
  // view_property, view_room_rates, select_rate, begin_payment, booking_complete), so the site can
  // push its own GTM/GA4/Meta events. null (default) = no calls. See utils/analytics.js.
  onAnalyticsEvent: null,

  // (inventoryResponse, { propertyId, fromDate, toDate, promoCode }) => inventoryResponse: adjusts
  // the live STAAH rates (/api/cin-api/inventory) before the engine prices anything from them, e.g.
  // a rate-match price. Return the response (changed or not). A throwing function is logged and
  // the live rates are used. Default null (rates used as they come).
  transformInventory: null,

  // (payload, params) => payload: changes each CMS tracking event (BookingWidged) before it is sent, or
  // sends the site's own copy. params is what the engine was given: selectedRoom, and for "rate
  // fetched" / "Select Package And Cart Open" also offer { roomId, roomName, rateId, rateName, minRate,
  // tax, taxByName, total }. null (default) = sent as is.
  transformTrackingPayload: null,

  // ({ propertyId, propertyName, startDate, endDate, selectedRoom, promoCode, grandTotal, totals }) => object:
  // extra fields for the CMS booking record (BookingDetailsJson). The STAAH reservation never gets
  // them. null (default) = none.
  bookingDetailsExtras: null,

  // Proxy mode: a same-origin path on the host app (e.g. "/api/be-proxy") that every STAAH, CMS
  // and members API call goes through. The host app's server route adds the secrets (STAAH
  // signature secret, rate API key, dbKey, members login, partner key) and the upstream URLs, so
  // none of them need to be (or should be) in this config, which ships to the browser. "" (default)
  // = direct calls using the keys/URLs in this config, as before. See README "Proxy mode".
  proxyUrl: "",

  debug: false,
};
