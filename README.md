# booking-engine-new

A standalone, themeable hotel booking engine for Next.js apps — search bar, multi-step booking wizard, cart, coupons, and a loyalty-member OTP unlock flow. Ships with a luxury gold/charcoal/ivory visual design by default (fonts, colors, and animations matched value-for-value against a reference design), but every color, font, and radius is overridable from the consuming app. All booking logic (rate search, room/rate selection, payment, member auth) is real and wired to your own hotel-booking API credentials — nothing here is mock data.

## Install

```json
{
  "dependencies": {
    "booking-engine-new": "github:CIN-Project/booking-engine-new"
  }
}
```

`npm install` triggers the package's `prepare` script automatically, which builds it from source — there is no manual build step for consumers.

**Peer dependencies**: `next` `>=15.5.0 <17`, `react` `^19.0.0`, `react-dom` `^19.0.0`.

## Quick start

```jsx
// app/layout.js (or wherever you mount your app shell)
import {
  BookingEngineThemeProvider,
  BookingEngineProvider,
  BookingEngineRoot,
} from "booking-engine-new";
import "booking-engine-new/styles.css";

const bookingConfig = {
  staahBaseUrl: process.env.NEXT_PUBLIC_STAAH_BASE_URL,
  staahSignatureSecret: process.env.STAAH_SIGNATURE_SECRET, // server-only, see Security note below
  apiKeyGetRate: process.env.NEXT_PUBLIC_API_KEY_GETRATE,
  cmsBaseUrl: process.env.NEXT_PUBLIC_CMS_BASE_URL,
  cmsRoomRatesBaseUrl: process.env.NEXT_PUBLIC_CMS_ROOM_RATES_BASE_URL,
  tokenDbKey: process.env.NEXT_PUBLIC_TOKEN_DB_KEY,
  membersApiUrl: process.env.NEXT_PUBLIC_MEMBERS_API,
  membersApiUserId: process.env.MEMBERS_API_USER_ID, // server-only
  membersApiPassword: process.env.MEMBERS_API_PASSWORD, // server-only
  properties: [
    { id: "12345", name: "Property Name", city: "Mumbai" },
    // ...your properties, grouped by `city` in the search-bar destination dropdown
  ],
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        <BookingEngineThemeProvider>
          <BookingEngineProvider config={bookingConfig}>
            <BookingEngineRoot>{children}</BookingEngineRoot>
          </BookingEngineProvider>
        </BookingEngineThemeProvider>
      </body>
    </html>
  );
}
```

```jsx
// A page with the search bar
import { SearchBar } from "booking-engine-new";

export default function HomePage() {
  return <SearchBar onSearch={(criteria) => { /* route to your booking page, e.g. router.push(`/booking?...`) */ }} />;
}
```

```jsx
// Your booking page
import { Wizard } from "booking-engine-new";

export default function BookingPage() {
  return <Wizard onComplete={() => { /* optional hook, fires just before the STAAH payment redirect navigates away */ }} />;
}
```

`<BookingEngineThemeProvider>`, `<BookingEngineProvider>`, and `<BookingEngineRoot>` (which composes the Search/Stay/Cart/Auth domain contexts) should each be mounted **once**, near the root of your app — not per-page or per-widget.

## Theming

Every color, font, radius, spacing value, and transition speed is a CSS custom property, prefixed `--be-` so it never collides with your app's own CSS variables. Pass a `theme` prop to override any of them; anything you don't pass falls back to the built-in default palette, so the package renders correctly with **zero** theme configuration.

```jsx
<BookingEngineThemeProvider
  theme={{
    colors: {
      primary: "#846836",       // --be-color-primary — the brand gold used by buttons, prices, links, active states everywhere
      primaryHover: "#bfa15f",  // --be-color-primary-hover — :hover state for the above
      primaryLight: "#c7a36a",  // --be-color-primary-light — lighter accent (calendar selected-day, secondary borders)
      onPrimary: "#FFFFFF",     // --be-color-on-primary (text on primary buttons)
      surface: "#F8F5EF",       // --be-color-surface
      surfaceAlt: "#E8E6E2",    // --be-color-surface-alt
      text: "#1D1D1D",          // --be-color-text
      textMuted: "rgba(29,29,29,0.65)", // --be-color-text-muted
      accent: "#30453A",        // --be-color-accent
      border: "#E8E6E2",        // --be-color-border
      success: "#2E7D32",       // --be-color-success
      error: "#C62828",         // --be-color-error
    },
    fonts: {
      serif: "var(--font-serif), Georgia, serif", // --be-font-serif — headings/rate titles
      sans: "var(--font-sans), system-ui, sans-serif", // --be-font-sans — everything else
    },
    radius: { sm: "2px", md: "4px", pill: "999px" },
    spacing: { xs: "4px", sm: "8px", md: "16px", lg: "32px", xl: "64px" },
    transition: "all 0.8s cubic-bezier(0.16, 1, 0.3, 1)",       // --be-transition-smooth
    transitionFast: "all 0.3s ease",                             // --be-transition-fast
    transitionSlow: "all 1.8s cubic-bezier(0.16, 1, 0.3, 1)",    // --be-transition-slow
  }}
>
```

**Fonts**: pass already-resolved font values — a CSS variable reference from your own `next/font/google` setup (as in the example above), or a literal font-family string. The package never calls `next/font` itself, since that API only works when invoked directly in a consuming app's own file tree.

Fonts can also be set via `config` instead of `theme` — see `fontFamily`/`fontSerif`/`fontSans` in the Configuration table below. Both paths write to the same `--be-font-serif`/`--be-font-sans` variables; `config`'s values win if both are set (it's rendered further down the tree). Neither is required — with nothing set, the package renders with its own built-in fonts (Cormorant Garamond / Inter).

**Scoping**: `ThemeProvider` renders a wrapper `<div data-be-root>` carrying the CSS variables as inline styles, so you can also wrap just part of a page to re-theme only that section.

## Configuration (`BookingEngineProvider config={...}`)

| Config key | Required for | Notes |
|---|---|---|
| `staahBaseUrl` | Rate search, room selection, payment, token verification | STAAH booking-engine API base URL |
| `staahSignatureSecret` | All signed STAAH calls (HMAC-SHA256) | **Server-only secret** — see Security note |
| `apiKeyGetRate` | Room/rate search | Sent as `x-api-key` header |
| `cmsBaseUrl` | Property/gallery lookups, promo verification, booking status | |
| `cmsRoomRatesBaseUrl` | Room/rate search | Often `${cmsBaseUrl}/StaahData` — a separate path prefix in the STAAH integration, not necessarily a different host |
| `tokenDbKey` | Token verification, reservation ID generation | Internal per-property DB key |
| `membersApiUrl` | Loyalty/member login, OTP, profile | |
| `membersApiUserId` / `membersApiPassword` | Loyalty/member login | **Server-only secret** — see Security note. These are the Members API's own service-account credentials, not a guest's login |
| `properties` | Search bar destination list | `[{ staahPropertyId, propertyId, propertyName, cityName, cityId, propertySlug?, staahBookingId?, phone? }]` — grouped by `cityName` in the dropdown. `staahPropertyId` (not `propertyId`) is what's actually sent to every rate/room/calendar API call — see the Security-adjacent note in `propertiesApi.mapCityWithPropertyResponse`'s doc comment. A simpler `{ id, name, city }` shape is also accepted as a fallback for hand-written mocks. |
| `otpLength` | Loyalty OTP unlock | Default `6` |
| `defaultAdults` | Search bar guests | Adults pre-filled for the first room and every room the guest adds, clamped to 1–4. Default `1` |
| `syncWizardStepToUrl` | Booking steps | `true` gives each step its own browser history entry (`?step=N`), so the browser's Back button returns to the previous step instead of leaving the page. Default `false` |
| `prefillDefaultDates` | Search bar dates | `true` starts the search on tonight → tomorrow instead of empty dates. Default `false` |
| `enableAddOns` | Guest details step, payment | `true` shows the hotel's STAAH add-ons (`/api/cin-api/add-ons`) under the guest details form: chosen per room with a quantity (per-night add-ons once, one-time ones up to 20), added to the cart total, and sent with the booking per room and night (as Amritara). Hotels without add-ons show nothing. Default `false` |
| `enablePayNow` | Cart sidebar, guest details step (mobile) | `false` hides the "Pay & Confirm Booking" / "Confirm & Pay" buttons and the "OR" divider; Pay Later is then the only button, styled as the primary one, and every submit books as Pay Later. Also accepts a function `({ propertyId, propertyName }) => boolean` to decide per hotel (`propertyId` is the selected hotel's `staahPropertyId`). Default `true` |
| `enablePayLater` | Cart sidebar, guest details step (mobile) | `false` hides the "Book Now & Pay Later" / "Pay Later" buttons and the "OR" divider; Pay Now is then the only button and every submit books as Pay Now. Same boolean-or-function form as `enablePayNow`. If both come out `false` for a hotel, Pay Later stays on so the guest can still book. Default `true` |
| `mobilePayLaterLabel` | Guest details step (mobile) | Text of the phone-width Pay Later button, e.g. `"Book Now & Pay Later"` to match the desktop cart's button. Default `""` (keeps "Pay Later") |
| `enableDayUse` | Search bar (full and compact) | `false` hides the Overnight / Day Use switch; every search is overnight, and an `isDayUse` set elsewhere (e.g. from a URL) is reset. Default `true` |
| `verifyCartPromoCode` | Cart sidebar promo code | `false` makes "Apply" skip the `VerifyPromoCode` call: the typed code is applied straight to the rate search, the same as the search bar's promo field (rates re-fetch with it; an unknown code just gives no discount). Default `true` |
| `rejectCartPromoNotValidForRooms` | Cart sidebar promo code | `true`: a promo applied from the cart that doesn't cover a package already in the cart (that package is missing, or priced 0, under the code) is not applied. The promo is removed again, the cart keeps its prices, and it shows "Promo code "X" is not valid for the selected package (…)". Promo codes typed into the search bar are not checked. Default `false` (the cart reprices anyway, which can show ₹0) |
| `searchButtonLabel` | Search bar | Text for the submit button (e.g. `"Find Hotels"`): a rounded text button instead of the round magnifier icon, also used as the mobile search sheet's button label. The compact recap bar keeps the icon. Default `""` (icon) |
| `dropdownsFitToScreen` | Search bar | `true` opens the full search bar's Location, date and Travelers dropdowns on the side with room: below the bar when they fit, otherwise above only when there is more room above than below. Default `false` (they flip up whenever short of room below, even with no room above) |
| `dropdownTopOffset` | Search bar | Height (px) covered at the top of the screen, e.g. a fixed site header, that `dropdownsFitToScreen` doesn't count as room above the bar. A number or a function returning one, read each time a dropdown opens. Default `0` |
| `slimSearchBar` | Search bar | `true` makes the full search bar a rounded rectangle (16px corners) instead of a pill, with a rounded-rectangle text button; on desktop (≥1201px) it is also slimmer: max `min(1100px, 86vw)` wide, less padding, smaller labels/values/icons, and Travelers always shows its full summary. The compact recap bar and the mobile search sheet are unchanged. Default `false` |
| `defaultMemberPromoCode` | Payment | Optional fallback promo code applied when a guest books a member rate with no promo entered — property-specific business data, no default |
| `sessionTimeoutMs` | Member login session | Default `30 * 60 * 1000` (30 minutes) |
| `fontFamily` | Visual only | Sets both `--be-font-serif` and `--be-font-sans` to this one value — for a consumer with a single brand font. No default (package fonts render untouched). |
| `fontSerif` / `fontSans` | Visual only | Override either role individually; wins over `fontFamily` for that slot. No default. |
| `fontOverrides` | Visual only | `{ [className]: fontFamily }` — targets one specific element by the class name this package already renders on it (e.g. `{ "be-room-row-desc": "Georgia, serif" }`), instead of the whole package like `fontFamily`/`fontSerif`/`fontSans` above. No default (nothing renders unless set). |
| `primaryColor` / `primaryHoverColor` / `primaryLightColor` | Visual only | Set `--be-color-primary` / `-hover` / `-light` — every button background, price, link, and active-state color in the package reads from these three. No default (package's built-in gold palette renders untouched). |
| `onAnalyticsEvent` | Analytics | `(name, data) => void`, called at each booking-funnel step so the site can push its own GTM / GA4 / Meta events: `search`, `view_property`, `view_room_rates`, `select_rate`, `begin_payment`, `booking_complete` (`data.status` `"success"`/`"failed"`). Every event carries propertyId, propertyName, checkIn, checkOut, adults, children, rooms, promoCode (the guest's own code only) and currency; no guest personal details are ever passed. A throwing handler is logged and ignored. Full field list in `src/utils/analytics.js`. Default `null` (no calls) |
| `transformInventory` | Rate search | `(inventoryResponse, { propertyId, fromDate, toDate, promoCode }) => inventoryResponse`, called on every live STAAH inventory response (search, repricing, promo member rates) before anything is priced from it, so the site can adjust rates, e.g. apply a rate-match price to one room and rate plan. Room cards, cart totals, repricing and the payment amount all follow the returned rates. A throwing function is logged and the live rates are used. Default `null` |
| `maxAdultsPerRoom` / `maxChildrenPerRoom` | Search bar guests | Most adults / children the guest picker allows in one room before a room is chosen (a chosen room keeps its own STAAH limits). Defaults `4` and `3` |
| `maxRooms` | Search bar guests | Most rooms in one search; "Add More Rooms" disappears there. Default `null` (no limit) |
| `selectFirstAvailableDate` | Search bar dates | `true` (with `prefillDefaultDates`) moves a stay the guest hasn't chosen to the hotel's first night with a rate when tonight is sold out. Dates picked by the guest or set by a link are never moved. Also a function `({ propertyId, propertyName }) => boolean`. Default `false` |
| `highlightRatePlan` | Room selection | `({ propertyId, checkIn, checkOut, rooms, roomId, rateId }) => label` marks a rate plan and its room with the site's own label (e.g. the package of a rate-match link), styled like `highlightBestAvailable`. Default `null` |
| `lowInventoryThreshold` | Room selection | Rooms with this many or fewer left (live STAAH inventory) show "Only N rooms left". Default `0` (off) |
| `showInvalidPromoMessage` | Room selection | `true` shows STAAH's own message when it refuses a promo code (and tracks "Invalid Promocode") instead of "No rooms available for the selected dates." Default `false` |
| `noRoomsForGuestsMessage` | Room selection | Text, or `({ adults, children }) => text`, shown when the hotel has rooms for the dates but none fits the guests. Default `""` |
| `lockCartEdits` | Cart sidebar | `true` removes the cart's Modify links and promo code field. Also a function `({ propertyId, propertyName, startDate, endDate, rooms }) => boolean`. Default `false` |
| `transformTrackingPayload` | CMS tracking | `(payload, params) => payload`, called before each `BookingWidged` event is sent. `params.selectedRoom` is the current selection; "rate fetched" and "Select Package And Cart Open" also carry `params.offer` `{ roomId, roomName, rateId, rateName, minRate, tax, taxByName, total }`. Default `null` |
| `bookingDetailsExtras` | Payment | `({ propertyId, propertyName, startDate, endDate, selectedRoom, promoCode, grandTotal, totals }) => object` (`totals` is the cart's price breakdown), merged into the CMS booking record (`BookingDetailsJson`), never into the STAAH reservation. Default `null` |
| `proxyUrl` | All API calls | Same-origin path of the host app's proxy route, e.g. `"/api/be-proxy"`. When set, every STAAH, CMS and members call goes through it, and `staahBaseUrl`, `staahSignatureSecret`, `apiKeyGetRate`, `cmsBaseUrl`, `cmsRoomRatesBaseUrl`, `tokenDbKey`, `partnerKey`, `membersApiUrl`, `membersApiUserId` and `membersApiPassword` are not used and should not be passed. See Proxy mode. Default `""` (direct calls) |
| `debug` | All API calls | Default `false` |

Every field is optional at the provider level — a missing value only throws when a specific feature that actually needs it is used (e.g. rendering `<SearchBar>` without `apiKeyGetRate` set is fine until a search is submitted), with a clear error naming exactly which config key is missing and why.

### Security note

`staahSignatureSecret`, `membersApiUserId`, and `membersApiPassword` are real secrets — Amritara's original codebase had these hardcoded directly in client-side source, which this package fixes by making them configuration instead. That fix only holds if **you** don't repeat the mistake: these three values should come from server-only environment variables (no `NEXT_PUBLIC_` prefix) proxied to the client through your own backend or a Next.js Route Handler, not committed to source or exposed via a public env var. The other config keys (base URLs, API keys meant for client use, property list) are fine as `NEXT_PUBLIC_*` values.

Everything in `config` ships to the browser. To keep every key and upstream URL off the client, use proxy mode.

### Proxy mode

Set `proxyUrl` (e.g. `"/api/be-proxy"`) and leave out all the keys and URLs listed against it in the table above. The engine then calls these same-origin routes, and the host app's route adds what's secret on the server:

| Engine request | The host app's route must |
|---|---|
| `POST {proxyUrl}/staah{path}`, body `{ method, body, signaturePayload }` | Allow only the STAAH paths the engine uses. Sign `signaturePayload` (HMAC-SHA256 of `JSON.stringify(signaturePayload) + timestamp`, as `utils/signature.js`) into `x-timestamp` / `x-signature`, set `body.keyData` to `dbKey=…` when `body` has a `keyData` field, and send `body` to the STAAH base URL + `path` (`/api/cin-api/rate-et-dayuse` goes to the shared day-use host instead). Return STAAH's status and JSON. |
| `GET {proxyUrl}/rates{path}?{query}` | Forward to the CMS room-rates base URL with the `x-api-key` header. |
| `GET` / `POST {proxyUrl}/cms{path}` | Forward to the CMS base URL (allowed paths only). |
| `POST {proxyUrl}/members/{name}` | Forward to the members API, passing on `Authorization`. For `GenerateToken` / `generate-token`, set the service-account `UserId`/`Password` (`userId`/`password` for v2) in the body. Return the upstream response headers too (v1 reads the token from them). |
| `POST {proxyUrl}/payment-redirect` (a browser form post: `paramvalues`, `keydata`) | Set `keyData` inside `paramvalues` and `keydata` to `dbKey=…`, then send the browser on to STAAH's `/api/th-payment-redirect2` with the same two fields (e.g. an auto-submitting form). |
| `POST {proxyUrl}/decrypt-card`, body `{ hash_key }` | Decrypt it with the partner key (AES-128-CBC, key = MD5(partnerKey), IV `000102…0f`, as `utils/paymentHash.js`) and return `{ result: { card_name, card_type, card_exp, … } }`. |

bawahotels-nextjs-new's `src/app/api/be-proxy/[...path]/route.js` is a complete implementation.

### Organic SEO vs Direct attribution (`cin_ch`)

Bookings with no campaign signal (no GHA, `gclid`, `fbclid` or `utm_source`) used to be logged as one `organic` bucket. The engine now splits them using the guest's landing channel, kept in the first-party `cin_ch` cookie (30 days, first touch):

- **Hotel website:** add the CIN attribution snippet (Zero-Risk Attribution Kit, Step 1) to every page's `<head>`. It sets `cin_ch` and adds `?cin_ch=` to Book Now links.
- **Engine:** reads `?cin_ch=` from the URL or the `cin_ch` cookie. When the engine itself is on the landing page it also detects the channel with the same rules (except `referral`, which only the website snippet can tell).
- **Where it is saved:** only as the last fallback of `resolveBookingChannel()`, into the CMS logs: `BookingChannel` / `Utm_source` of the CTA log (`tbl_CtaLog`) and `bookingChannel` / `utm_source` in `BookingDetailsJson` (`tbl_BookingResponse`). GHA, Paid, Meta and UTM attribution always win.
- **Not changed:** the STAAH reservation payload (its `utm_source` stays `""` or `"GoogleListing"`), rates and payment.

Values: `organic_seo`, `direct`, `ai_search`, `paid_search`, `meta_ads`, `referral`, `email`, `gha`, `gha_free`. With no `cin_ch` at all the channel stays `organic`, as before. `getLandingChannel()` and `captureLandingChannel()` are exported for host apps.

## Components

| Component | Purpose |
|---|---|
| `<BookingFlow entryMode="reveal"\|"direct" ctaLabel="Book Now" onSearch={} onComplete={} />` | Drop-in composition of a CTA button + `SearchBar` + `Wizard` for the two entry flows client requirements typically ask for — see below |
| `<SearchBar onSearch={(criteria) => {}} variant="full"\|"compact" onBack={} />` | The capsule search widget — destination, dates, guests, promo code. `variant="compact"` renders the same fields as a slim recap bar with an optional back arrow (used atop the wizard) |
| `<Wizard onComplete={() => {}} syncStepToUrl={true} />` | The full 4-step booking flow (room/rate → guest details + add-ons → payment → confirmation) |
| `<StayStep onRoomsSelected={() => {}} />` | Room/rate selection alone, if you want to compose your own wizard shell |
| `<AddOnsStep />` | Add-on carousel alone |
| `<DetailStep.GuestDetailsForm onContinue={() => {}} />` / `<DetailStep.PaymentForm onBack={} onComplete={} />` | Guest form and payment form, individually |
| `<ConfirmStep homeUrl="/" onRetry={() => {}} />` | Confirmation/receipt, or a failure/pending state if there's no successful payment response to show |
| `<CartOverview onModifyRooms={() => {}} />` | The persistent cart sidebar |
| `<CouponComponent />` | Promo code input, real `VerifyPromoCode` API-backed (rendered inside `CartOverview` already — only needed standalone if you're composing your own layout) |
| `<LoyaltyUnlockModal isOpen onClose={} onUnlocked={(user) => {}} onDeclineStandardRate={() => {}} />` | The member-rate OTP unlock modal (already wired into `StayStep`) |
| `<RangeCalendar rangeStart rangeEnd onChangeRange />` | The dual-month date-range picker used by the search bar, exposed standalone |
| `<Button variant="primary"\|"outline"\|"ghost" size="sm"\|"md">` | Shared themed button |

### Two entry flows with `BookingFlow`

Different client sites want different first impressions. `BookingFlow` composes the pieces above into both, switched by a single prop:

```jsx
// Client A: a "Book Now" button reveals the full capsule search bar; submitting it opens the wizard.
<BookingFlow entryMode="reveal" />

// Client B: a "Book Now" button (e.g. sitting on a hero banner) opens the wizard directly —
// no full-bar reveal step — with the compact recap SearchBar shown at the top instead.
<BookingFlow entryMode="direct" />
```

Both stages after the CTA use the same `SearchBar` component (`variant="full"` then `variant="compact"`) and the same `Wizard` — selecting a destination/dates writes straight into `SearchContext`, so `StayStep` starts fetching rooms as soon as both are picked, without needing the form to be submitted again. If you want full manual control instead (custom hero layout, your own CTA styling), compose `SearchBar`/`Wizard` yourself rather than using `BookingFlow`.

### Calendar day-rates are self-fetching

`SearchBar`'s date-range calendar fetches real per-day prices and sold-out markers automatically once a property is selected (via the same STAAH-signed `/api/cin-api/rate-et` endpoint Amritara's own date picker uses) — no wiring required. Pass `getDayRate`/`isDateSoldOut`/`holidays` explicitly to override this (e.g. if you have your own rate-caching layer).

### Real city-grouped destinations

`propertiesApi.getCityWithProperty(config)` (no `cityId`) fetches every city with its properties in one call, matching how Amritara's own root layout builds its site-wide dropdown. Pair it with `propertiesApi.mapCityWithPropertyResponse(data)` to get the flat `{ staahPropertyId, propertyId, propertyName, propertySlug, staahBookingId, cityName, cityId }[]` shape `config.properties` expects, grouped correctly in the destination dropdown:

```jsx
const data = await propertiesApi.getCityWithProperty(config);
const properties = propertiesApi.mapCityWithPropertyResponse(data);
```

## Known scope exclusions

- **STAAH's separate email/password Login/SignUp system** is not ported — only the loyalty-member OTP flow (`AuthContext`/`LoyaltyUnlockModal`) is, since that's the flow that pairs with the member-rate unlock UX. If you need the separate account-login system, it isn't part of this package.
- **A WMR-style embedded widget** (an alternate booking-widget embed mechanism referenced but commented out in the source this was ported from) isn't included — it wasn't live in the reference app either.

## Local development

No monorepo tooling is used — develop against a sibling throwaway Next.js app:

```
some-parent-dir/
  booking-engine-new/       (this repo)
  your-testbed-app/         (a plain `npx create-next-app`)
```

```bash
cd booking-engine-new && npm link
cd ../your-testbed-app && npm link booking-engine-new
```

Run `npm run dev` (in `booking-engine-new`) for a `tsup --watch` build, or `npm run build` for a one-off build; the testbed's dev server picks up the linked package. If you hit duplicate-React errors from `npm link`'s peer-dependency resolution, fall back to a `"booking-engine-new": "file:../booking-engine-new"` dependency instead (requires re-running `npm install` after each change rather than picking up watch mode automatically).

Before publishing a change, verify the actual consumption path works too: push to a branch, point a real consumer's `package.json` at `"github:CIN-Project/booking-engine-new#your-branch"`, and confirm a clean `npm install` builds automatically via `prepare` with no manual step.

## Scripts

- `npm run build` — one-off `tsup` build to `dist/`
- `npm run dev` — `tsup --watch`
- `npm run prepare` — runs `build`; this is what npm invokes automatically on install as a git dependency
