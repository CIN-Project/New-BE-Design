"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useConfig } from "../../../config/configContext.js";
import { verifyToken } from "../../../api/rates.js";
import {
  confirmPayment,
  decryptHashFunction,
  generateReservationId,
  postPaymentRequest,
  redirectToPayment,
} from "../../../api/payment.js";
import { postBookingWidged } from "../../../api/tracking.js";
import { emitAnalyticsEvent, guestTotals } from "../../../utils/analytics.js";
import { getCachedPublicIp } from "../../../utils/clientInfo.js";
import "./ConfirmStep.css";

const PAYMENT_RESPONSE_KEY = "be_paymentResponse";
const BOOKING_DATA_KEY = "be_bookingData";

/**
 * Reads the STAAH round-trip result and renders the receipt.
 *
 * Real flow (ported from Amritara_New_NextJs's ConfirmStep/WizardForm):
 *  1. DetailStep.GuestDetailsForm stores a snapshot of what's being paid for into
 *     sessionStorage["be_bookingData"] right before POSTing the browser to
 *     STAAH's hosted payment page (paymentApi.redirectToPayment).
 *  2. STAAH redirects the browser back to this app with `?tokenKey=...`.
 *  3. On mount, if `tokenKey` is present in the URL we call verifyToken()
 *     (HMAC-signed POST to STAAH's verify-token endpoint) and stash the raw
 *     result into sessionStorage["be_paymentResponse"] so a refresh of this
 *     step doesn't need the token again.
 *  4. Whatever gateway response we resolved (freshly verified or from
 *     storage) is then confirmed — POST {staahBaseUrl}/api/payment/confirm
 *     (confirmPayment, api/payment.js) — which is the call that actually
 *     finalizes the reservation and returns the authoritative receipt data.
 *  5. We render success / error / pending based on THAT confirmation, not
 *     the raw gateway echo from step 2/3 alone.
 *
 * Expected be_paymentResponse shape (verified against the real app):
 *   { result: [ { form_of_payment: "pay_now" | "pay_later", responseJson: {
 *       status: "success" | "error" | "paylater" | ...,
 *       reservation_id, amount, currency, partner_id, hash_key,
 *       pg_transaction_id, ipn_flag, error_msg
 *   } } ] }
 * For pay_later, responseJson.hash_key is decrypted (config.partnerKey)
 * into card_name/card_type/card_exp and merged onto responseJson — see the
 * pay_later branch below.
 *
 * Expected be_bookingData shape (agreed with DetailStep.GuestDetailsForm —
 * matches real ConfirmStep.js's own BookingDetails field access exactly):
 *   {
 *     formData: { title, firstName, lastName, email, phone, ... },
 *     totalPrice,
 *     selectedRoom: [{ roomName, roomImage, roomPackage, adults, children }],
 *     selectedAddonList: [{ AddonName, ... }],
 *     selectedStartDate, selectedEndDate, promoCode,
 *     property: { PropertyName, Address: { AddressLine, City, State,
 *       Country, PostalCode, Email, Phone } },
 *     cancellationPolicyState,
 *   }
 *
 * IMPORTANT: the raw payment-gateway echo above (responseJson) is NOT the
 * authoritative signal that a booking is actually confirmed — it's just
 * what the gateway itself reported back. Real Amritara's ConfirmStep.js
 * (handleConfirm, ~251-329) always makes a SEPARATE call —
 * POST {staahBaseUrl}/api/payment/confirm — to actually finalize the
 * reservation against STAAH/the PMS; only THAT call's `errorMessage`
 * result decides whether the receipt shows success or failure, and its
 * `result[0].bookingDetailsJson` is the authoritative version of the data
 * above (echoed back from what DetailStep.jsx submitted, keyed the same
 * way). This package previously treated the raw gateway echo as the
 * success signal and never made the confirm call at all — confirmPayment
 * below is that missing call.
 */
export function ConfirmStep({ homeUrl: homeUrlProp, onRetry, onBackToCart }) {
  const config = useConfig();

  // Pehle prop, phir portal ki config.voucherHomeUrl, warna "/" (pehle jaisa)
  const homeUrl = homeUrlProp ?? config?.voucherHomeUrl ?? "/";

  const [loading, setLoading] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [responseJson, setResponseJson] = useState(null);
  const [bookingData, setBookingData] = useState(null);
  const [hadStoredData, setHadStoredData] = useState(false);
  // The FULL verify-token/paymentResponse result[0] entry — not just its
  // .responseJson — kept around for handleRetryClick below. Real
  // Amritara's own retry (ConfirmStep.js's handleRetry, ~389-450) rebuilds
  // the STAAH reservation payload from THIS same object's
  // .reservationJson/.bookingDetailsJson (both echoed back by STAAH's own
  // verify-token response, not something the app reconstructs itself) —
  // this package previously only ever read .responseJson off it and
  // discarded the rest, so retry had to fall back to the guest's
  // PRE-payment sessionStorage snapshot instead of this authoritative,
  // gateway-confirmed version.
  const [completeResponseObject, setCompleteResponseObject] = useState(null);
  // null while unresolved; "success" only once the confirm call itself
  // reports success — never derived from the raw gateway echo alone.
  const [reservationStatus, setReservationStatus] = useState(null);
  const [confirmedBookingData, setConfirmedBookingData] = useState(null);
  const [formOfPayment, setFormOfPayment] = useState("")
  const [retrying, setRetrying] = useState(false);
  // createPortal needs a real document to exist first — false during SSR
  // and the very first client render, true from the next tick onward
  // (matches SearchBar.jsx's own Toaster portal, same reasoning).
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // config.onAnalyticsEvent: report the final result once per reservation
  // (reservationStatus is set from two places: the confirm call's result and
  // its catch). No guest personal details are sent — only booking facts.
  const analyticsSentRef = useRef(null);
  useEffect(() => {
    if (reservationStatus !== "success" && reservationStatus !== "failed") return;
    const reservationId = responseJson?.reservation_id || "";
    const key = `${reservationId}:${reservationStatus}`;
    if (analyticsSentRef.current === key) return;
    analyticsSentRef.current = key;
    const rooms = bookingData?.selectedRoom || [];
    emitAnalyticsEvent(config, "booking_complete", {
      status: reservationStatus,
      reservationId,
      amount: parseFloat(responseJson?.amount) || 0,
      currency: responseJson?.currency || "INR",
      paymentMethod: formOfPayment || "",
      propertyId: bookingData?.selectedPropertyId || bookingData?.propertyId || "",
      propertyName: bookingData?.property?.PropertyName || "",
      checkIn: String(bookingData?.selectedStartDate || "").slice(0, 10),
      checkOut: String(bookingData?.selectedEndDate || "").slice(0, 10),
      ...guestTotals(rooms),
      roomNames: rooms.map((r) => r?.roomName).filter(Boolean),
      rateNames: rooms.map((r) => r?.roomPackage).filter(Boolean),
    });
  }, [reservationStatus, responseJson, bookingData, formOfPayment, config]);

  // Ported from real Amritara_New_NextJs: pressing Back from the STAAH
  // payment page lands on a small full-screen "Payment Unsuccessful"-style
  // popup on mobile, but on desktop the same status/retry content shows
  // inline as part of the booking page instead of a screen-covering modal
  // (there, this falls out of a two-column layout + a 768px CSS breakpoint
  // — see CombinedWizardStyle.css's max-width:768px column-reverse rule;
  // this package's wizard has no such two-column layout to reuse, so the
  // same 768px threshold is applied directly here instead). 768 is also
  // this package's own established tablet/phone breakpoint elsewhere.
  // const [isMobileViewport, setIsMobileViewport] = useState(true);
  // useEffect(() => {
  //   if (typeof window === "undefined" || !window.matchMedia) return;
  //   const mql = window.matchMedia("(max-width: 768px)");
  //   setIsMobileViewport(mql.matches);
  //   const onChange = (e) => setIsMobileViewport(e.matches);
  //   mql.addEventListener("change", onChange);
  //   return () => mql.removeEventListener("change", onChange);
  // }, []);

  useEffect(() => {
    let cancelled = false;

    async function resolvePaymentResult() {
      console.log(
        "[PAYMENT-FLOW] ConfirmStep.jsx: mounted, resolving payment result",
        { fullUrl: window.location.href },
      );

      let rawResponse = null;

      try {
        rawResponse = window.sessionStorage.getItem(PAYMENT_RESPONSE_KEY);
      } catch {
        rawResponse = null;
      }

      // Hoisted above the verify-token/payment-response beacons below (was
      // previously only parsed later, right before setBookingData) so every
      // postBookingWidged call on this page — not just the confirm/retry
      // ones — can carry the same booking-context fields. Safe to read this
      // early: it's a pure sessionStorage parse (DetailStep.jsx wrote it
      // BEFORE ever redirecting to STAAH) that doesn't depend on anything
      // resolved further down this function.
      const parsedBookingData = parseBookingData(
        safeSessionStorageGet(BOOKING_DATA_KEY),
      );

      // Common postBookingWidged fields for every CTA fired from this step
      // — sourced from the be_bookingData snapshot DetailStep.jsx saves
      // right before redirecting to STAAH's hosted payment page, since this
      // step is a fresh mount after that round-trip with no live
      // SearchContext/StayContext state of its own. Mirrors real
      // ConfirmStep.js/DetailStep.js's postBookingWidged, which rebuilds
      // these same fields fresh on every call. `extra` can still override
      // any of these per call site (e.g. propertyId from the gateway's own
      // echoed parsedResponseJson where that's more authoritative).
      const trackCta = (ctaName, extra = {}) => {
        const rooms = parsedBookingData?.selectedRoom || [];
        const totalAdults = rooms.reduce((sum, r) => sum + (r?.adults || 0), 0);
        const totalChildren = rooms.reduce((sum, r) => sum + (r?.children || 0), 0);
        postBookingWidged(config, {
          ctaName,
          propertyId: parsedBookingData?.selectedPropertyId,
          cityId: parsedBookingData?.selectedCityId,
          checkIn: (parsedBookingData?.selectedStartDate || "").slice(0, 10),
          checkOut: (parsedBookingData?.selectedEndDate || "").slice(0, 10),
          adults: totalAdults,
          children: totalChildren,
          roomCount: rooms.length,
          roomsName: rooms.map((r) => r?.roomName).filter(Boolean).join(", "),
          packageName: rooms.map((r) => r?.roomPackage).filter(Boolean).join(", "),
          customerGuid: parsedBookingData?.formData?.customerGuid,
          utmSource: parsedBookingData?.utmSource,
          ...extra,
        });
      };
      console.log(
        "[PAYMENT-FLOW] ConfirmStep.jsx: existing sessionStorage payment response",
        { hadRawResponse: Boolean(rawResponse), rawResponse },
      );

      const tokenKey = new URLSearchParams(window.location.search).get(
        "tokenKey",
      );
      console.log("[PAYMENT-FLOW] ConfirmStep.jsx: tokenKey from URL", {
        tokenKey,
      });

      // For pay_later, SKIP verify-token entirely — use stored response from th-payment-request2
      // Pay Later never goes through the gateway, so a tokenKey always means a pay-now return: a
      // pay_later response still in sessionStorage from an earlier booking in this tab must not
      // make it skip verify-token.
      const isPayLater = !tokenKey && rawResponse && JSON.parse(rawResponse)?.result?.[0]?.form_of_payment === "pay_later";

      if (tokenKey && !isPayLater) {
        // Only call verify-token for pay_now flow
        try {
          console.log(
            "[PAYMENT-FLOW] ConfirmStep.jsx: calling verifyToken (/api/verify-token)...",
          );
          const result = await verifyToken(config, tokenKey);
          console.log("[PAYMENT-FLOW] ConfirmStep.jsx: verifyToken SUCCEEDED", {
            result,
          });
          // Ported from Filterbar.js's verifyGuidToken (~1640-1694) — real
          // sends the numeric HTTP status as both ApiStatus/ApiErrorCode on
          // success ("200" here since this call only reaches this point
          // once verifyToken has already resolved, i.e. the request was ok).
          trackCta("Verify GuidToken", {
            apiName: "verify-token",
            apiUrl: `${config?.staahBaseUrl || ""}/api/verify-token`,
            apiStatus: "200",
            apiErrorCode: "200",
            apiMessage: "Success",
          });
          rawResponse = JSON.stringify(result);
          try {
            window.sessionStorage.setItem(PAYMENT_RESPONSE_KEY, rawResponse);
          } catch {
            // sessionStorage unavailable (private mode, SSR edge cases) - non-fatal.
          }
        } catch (err) {
          console.error(
            "[PAYMENT-FLOW] ConfirmStep.jsx: verifyToken FAILED — will fall back to any stored response, or show pending/failure state",
            err,
          );
          trackCta("Verify GuidToken", {
            apiName: "verify-token",
            apiUrl: `${config?.staahBaseUrl || ""}/api/verify-token`,
            apiStatus: err?.message || "Error",
            apiErrorCode: "1166",
            apiMessage: err?.message || "Verify GuidToken failed",
          });
        }
      } else if (isPayLater) {
        console.log("[PAYMENT-FLOW] ConfirmStep.jsx: pay_later detected — SKIPPING verify-token, using stored payment response");
      }

      if (cancelled) return;

      const parsedResponseJsonResp = parsePaymentResponse(rawResponse);
      console.log("parsedResponseJsonResp", parsedResponseJsonResp);
      const resultEntry = parsedResponseJsonResp?.[0] || null;
      const parsedResponseJson = resultEntry?.responseJson || null;
      // A failed payment comes back from STAAH with masked placeholders ("XXXXX") for these fields;
      // /api/payment/confirm needs real values, so send fixed ones for an error.
      if (parsedResponseJson?.status === "error") {
        parsedResponseJson.currency = "INR";
        parsedResponseJson.amount = "0.0";
        parsedResponseJson.pg_transaction_id = "00";
      }
      setFormOfPayment(resultEntry?.form_of_payment);
      setCompleteResponseObject(resultEntry);

      // Ported from ConfirmStep.js (~150-158) — fires off the raw gateway
      // echo as soon as it's parsed, BEFORE the separate confirmPayment
      // call below (see that call's own "Reservation post" beacon) — this
      // one tracks what the gateway itself reported, not whether STAAH
      // actually finalized the booking.
      if (parsedResponseJson) {
        trackCta("Payment response", {
          propertyId: parsedResponseJson?.property_id,
          apiMessage: parsedResponseJson?.status === "error" ? "Payment failed" : undefined,
          apiErrorCode: parsedResponseJson?.status === "error" ? "1173" : undefined,
        });
      }

      // Pay-later bookings never go through the real gateway, so STAAH
      // doesn't return real card details — instead it echoes them back
      // encrypted on responseJson.hash_key. Pay-now bookings already have
      // real paymentcarddetail from the gateway itself, so this only ever
      // runs for pay_later. Ported from Amritara's ConfirmStep.js
      // (~196-219): decrypt via config.partnerKey and merge the result
      // both onto responseJson (card_name/card_type/card_exp — what this
      // package's own state/receipt/CMS-persist below all read) and, when
      // present, onto the nested reservationJson.reservations.reservation[0]
      // .paymentcarddetail (kept defensive/optional since this package's
      // verify-token response hasn't been confirmed to carry that nested
      // shape the way Amritara's does).
      // Decrypted Pay Later card (card_name/card_type/card_exp), also written onto whichever
      // reservationJson BookingResponse ends up sending (see resolvedReservationJson below).
      let payLaterCard = null;
      // A Pay Later return is recognised from any of: the verify-token entry, its responseJson, or
      // the booking DetailStep saved before the redirect (verify-token doesn't always echo
      // form_of_payment). The decrypt itself only needs hash_key + partnerKey, not partner_id.
      const isPayLaterReturn =
        resultEntry?.form_of_payment === "pay_later" ||
        parsedResponseJson?.form_of_payment === "pay_later" ||
        parsedBookingData?.formOfPayment === "pay_later";
      if (isPayLaterReturn && resultEntry && !resultEntry.form_of_payment) {
        resultEntry.form_of_payment = "pay_later";
      }
      if (isPayLaterReturn && parsedResponseJson?.hash_key) {
        if (config?.partnerKey) {
          console.log(
            "[PAYMENT-FLOW] ConfirmStep.jsx: attempting pay_later card detail decrypt",
            { partner_id: parsedResponseJson.partner_id },
          );
          try {
            const decryptedData = decryptHashFunction(
              parsedResponseJson.partner_id,
              config.partnerKey,
              parsedResponseJson.hash_key,
            );
            console.log(
              "[PAYMENT-FLOW] ConfirmStep.jsx: pay_later card details decrypted",
              { decryptedData },
            );
            if (decryptedData) {
              payLaterCard = decryptedData;
              parsedResponseJson.card_name = decryptedData?.card_name;
              parsedResponseJson.card_type = decryptedData?.card_type;
              parsedResponseJson.card_exp = decryptedData?.card_exp;

              // The card goes into the reservation's own paymentcarddetail: the reservation DetailStep
              // built for th-payment-request2 (saved in be_bookingData before the redirect) is updated
              // and saved back, and it stands in for verify-token's reservationJson when that's empty.
              const savedReservation =
                parsedBookingData?.reservationPayload?.reservations?.reservation?.[0];
              if (savedReservation) {
                savedReservation.paymentcarddetail = {
                  ...(savedReservation.paymentcarddetail || {}),
                  CardHolderName: decryptedData?.card_name || "",
                  CardType: decryptedData?.card_type || "",
                  ExpireDate: decryptedData?.card_exp || "",
                };
                try {
                  window.sessionStorage.setItem(
                    BOOKING_DATA_KEY,
                    JSON.stringify(parsedBookingData),
                  );
                } catch {
                  // sessionStorage unavailable — the in-memory copy below still carries the card.
                }
              }
              if (
                resultEntry &&
                !resultEntry?.reservationJson?.reservations?.reservation?.[0] &&
                parsedBookingData?.reservationPayload?.reservations?.reservation?.[0]
              ) {
                resultEntry.reservationJson = JSON.parse(
                  JSON.stringify(parsedBookingData.reservationPayload),
                );
              }
              const reservation =
                resultEntry?.reservationJson?.reservations?.reservation?.[0];
              if (reservation) {
                reservation.paymentcarddetail =
                  reservation.paymentcarddetail || {};
                reservation.paymentcarddetail.CardHolderName =
                  decryptedData?.card_name;
                reservation.paymentcarddetail.CardType =
                  decryptedData?.card_type;
                reservation.paymentcarddetail.ExpireDate =
                  decryptedData?.card_exp;
              }
            }
          } catch (err) {
            // Non-fatal by design (booking already succeeded — this only
            // fills in the receipt's card display) — console.warn, not
            // .error, so Next's dev overlay doesn't treat an already-
            // handled failure as a crash. A throw here almost always means
            // config.partnerKey doesn't match the key STAAH actually
            // encrypted hash_key with, not a bug in decrypt() itself.
            console.warn(
              "[booking-engine-new] pay_later card detail decrypt FAILED (non-fatal — receipt just won't show card details). This usually means config.partnerKey doesn't match the key STAAH used to encrypt hash_key.",
              err,
            );
          }
        } else {
          console.warn(
            "[booking-engine-new] pay_later card details not decrypted — config.partnerKey is not set. Pass it via <BookingEngineProvider config={{ partnerKey: \"...\" }}>.",
          );
        }
      }

      console.log("parsedBookingData", parsedBookingData);
      console.log(
        "[PAYMENT-FLOW] ConfirmStep.jsx: parsed gateway response + booking data",
        { parsedResponseJson, hasBookingData: Boolean(parsedBookingData) },
      );

      // config.payLaterViaGateway: a Pay Later booking back from STAAH's hosted page is confirmed with
      // ipn_flag "0" (no IPN for pay at hotel), as Amritara's ConfirmStep does before payment/confirm.
      // Same clean-up as Amritara's ConfirmStep.js (~159-175) before payment/confirm: partner_id as a
      // string, ipn_flag "0", and a failed payment sent as INR 0.0.
      if (
        config?.payLaterViaGateway === true &&
        resultEntry?.form_of_payment === "pay_later" &&
        parsedResponseJson
      ) {
        parsedResponseJson.partner_id = String(parsedResponseJson.partner_id);
        parsedResponseJson.ipn_flag = "0";
        if (parsedResponseJson.status === "error") {
          parsedResponseJson.currency = "INR";
          parsedResponseJson.amount = "0.0";
        }
      }

      setResponseJson(parsedResponseJson);
      setBookingData(parsedBookingData);
      setHadStoredData(Boolean(rawResponse));
      setLoading(false);

      // Mirrors real ConfirmStep.js: confirm is attempted for ANY resolved
      // gateway response, not gated on its raw status already looking like
      // "success" — the gateway's own status flag isn't authoritative here,
      // this call is.
      if (!parsedResponseJson) {
        console.log(
          "[PAYMENT-FLOW] ConfirmStep.jsx: NO gateway response resolved (no tokenKey AND no stored session data) — showing pending/failure state, confirmPayment never called",
        );
        return;
      }

      setConfirming(true);
      try {
        const keyData = config?.tokenDbKey ? `dbKey=${config.tokenDbKey}` : "";
        console.log(
          "[PAYMENT-FLOW] ConfirmStep.jsx: calling confirmPayment (/api/payment/confirm)...",
          { rawStatus: parsedResponseJson?.status },
        );
        // /api/payment/confirm expects ipn_flag as a string, but STAAH's verify-token response
        // (normal Pay Now flow) carries it as a number (ipn_flag: 0). Send whatever arrived as a
        // string; confirmPayment signs this same object, so the signature still matches.
        const confirmResponseObject =
          parsedResponseJson.ipn_flag != null
            ? { ...parsedResponseJson, ipn_flag: String(parsedResponseJson.ipn_flag) }
            : parsedResponseJson;
        const confirmResp = await confirmPayment(config, {
          responseObject: confirmResponseObject,
          keyData,
        });
        console.log("[PAYMENT-FLOW] ConfirmStep.jsx: confirmPayment result", {
          confirmResp,
        });
        if (cancelled) return;

        const confirmedSuccess =
          confirmResp?.errorMessage === "success";
        console.log(
          "[PAYMENT-FLOW] ConfirmStep.jsx: FINAL reservationStatus decided",
          { confirmedSuccess, errorMessage: confirmResp?.errorMessage },
        );
        setReservationStatus(confirmedSuccess ? "success" : "failed");

        const details = parseBookingData(
          confirmResp?.result?.[0]?.bookingDetailsJson,
        );
        setConfirmedBookingData(details);

        // Ported from ConfirmStep.js's handleConfirm (~251-329) — real's
        // exact apiName ("confirm") and apiUrl for this specific call. Real
        // only branches ctaName/ApiStatus/ApiErrorCode/ApiMessage on the
        // raw fetch's res.ok (HTTP-level) — it always reports "Success"
        // here regardless of the business-level errorMessage, since that's
        // checked separately for reservationStatus/UI, not for this beacon.
        // This call site only runs once confirmPayment has already
        // resolved without throwing, i.e. the real equivalent of res.ok, so
        // ctaName stays "" and the fields stay "200"/"Success" the same way
        // real's res.ok branch does — regardless of confirmedSuccess.
        trackCta("", {
          propertyId: parsedResponseJson?.property_id,
          apiName: "confirm",
          apiUrl: `${config?.staahBaseUrl || ""}/api/payment/confirm`,
          apiStatus: "200",
          apiErrorCode: "200",
          apiMessage: "Success",
        });

        if (confirmedSuccess) {
          // Nothing previously cleared these — a stale be_bookingData from
          // an already-completed booking would otherwise linger into a
          // guest's NEXT, unrelated visit and get misread by Wizard.jsx's
          // own "no tokenKey but be_bookingData present" fallback (added
          // alongside this retry flow) as an in-flight payment, forcing
          // that fresh session straight to this same confirm step.
          // try {
          //   sessionStorage.removeItem(BOOKING_DATA_KEY);
          //   sessionStorage.removeItem(PAYMENT_RESPONSE_KEY);
          // } catch {}
          // Optional/secondary: persist the confirmed booking server-side.
          // Fire-and-forget — the receipt is already sourced from the
          // verified confirm response, so a failure here shouldn't block it.
          //
          // reservationJson has THREE fallback tiers, tried in order —
          // client reported BookingResponse still failing "in some cases"
          // even with the single sessionStorage fallback this used to have,
          // so a second, server-sourced tier was added between it and the
          // first choice:
          //  1. completeResponseObject.reservationJson — the full room/
          //     customer/pricing object STAAH's verify-token response (or
          //     the stored pay_later th-payment-request2 response) echoes
          //     back. Confirmed EMPTY for pay_later specifically (STAAH
          //     doesn't echo it for that form_of_payment).
          //  2. confirmResp's own reservationJson, alongside the
          //     bookingDetailsJson already read into `details` above from
          //     the exact same nested path — this call (POST
          //     /api/payment/confirm) runs for every successful booking
          //     regardless of pay_now/pay_later and regardless of whether
          //     sessionStorage survived the STAAH redirect round-trip, so
          //     it's the most reliable source when tier 1 is empty.
          //  3. parsedBookingData.reservationPayload — DetailStep.jsx saves
          //     the full submitted reservation object into be_bookingData
          //     BEFORE ever redirecting to payment (same fallback
          //     handleRetryClick already relies on, ~531), but this is lost
          //     if sessionStorage didn't survive the round-trip (private
          //     browsing, a webview losing tab state, etc.) — the one
          //     remaining gap neither tier above can cover.
          const hasOwnKeys = (obj) =>
            obj && typeof obj === "object" && Object.keys(obj).length > 0;
          const confirmReservationJson =
            confirmResp?.result?.[0]?.confirmData?.result?.[0]
              ?.reservationJson;
          let resolvedReservationJson = hasOwnKeys(
            completeResponseObject?.reservationJson,
          )
            ? completeResponseObject.reservationJson
            : hasOwnKeys(confirmReservationJson)
              ? confirmReservationJson
              : parsedBookingData?.reservationPayload;

          // Pay Later: the card the guest entered on STAAH's page (decrypted from hash_key above)
          // goes into paymentcarddetail whichever of the three sources was used — before, only the
          // first (empty for Pay Later) got it, so BookingResponse went out with blank card fields.
          // CardNumber/cvv/PaymentRefenceId are kept as they are.
          const cardReservation =
            resolvedReservationJson?.reservations?.reservation?.[0];
          if (payLaterCard && cardReservation) {
            resolvedReservationJson = JSON.parse(JSON.stringify(resolvedReservationJson));
            const target = resolvedReservationJson.reservations.reservation[0];
            target.paymentcarddetail = {
              ...(target.paymentcarddetail || {}),
              CardHolderName: payLaterCard.card_name || "",
              CardType: payLaterCard.card_type || "",
              ExpireDate: payLaterCard.card_exp || "",
            };
          }

          if (!hasOwnKeys(resolvedReservationJson)) {
            console.warn(
              "[booking-engine-new] BookingResponse: reservationJson could not be resolved from any of the 3 known sources (verify-token echo, confirm-call echo, or the pre-payment sessionStorage snapshot) — sending {} to BookingResponse. This booking's receipt still rendered fine; only the CMS-side BookingResponse record for it may be incomplete.",
              { reservationNo: parsedResponseJson?.reservation_id },
            );
          }

          postBookingResponse(config, {
            reservationNo: parsedResponseJson?.reservation_id,
            reservationJson: resolvedReservationJson,
            bookingDetailsJson: details || parsedBookingData,
          });
        }

      } catch (err) {
        console.error(
          "[PAYMENT-FLOW] ConfirmStep.jsx: confirmPayment call THREW — treating as failed",
          err,
        );
        if (!cancelled) setReservationStatus("failed");
        // Real's handleConfirm has two distinct failure shapes this single
        // catch folds together (confirmPayment/staahSignedRequest throws on
        // a non-ok HTTP status instead of real's own explicit `if(!res.ok)`
        // branch): an HTTP-level failure (err.status set) matches real's
        // ctaName "Reservation post" with the actual status as
        // ApiStatus/ApiErrorCode; anything else (signature/network/parse
        // exception) matches real's catch(err), which leaves ctaName ""
        // (never reassigned there) and uses err.message/"1166".
        trackCta(err?.status != null ? "Reservation post" : "", {
          propertyId: parsedResponseJson?.property_id,
          apiName: "confirm",
          apiUrl: `${config?.staahBaseUrl || ""}/api/payment/confirm`,
          apiStatus: err?.status ?? err?.message,
          apiErrorCode: err?.status ?? "1166",
          apiMessage: err?.status != null ? "Payment failed" : err?.message,
        });
      } finally {
        if (!cancelled) setConfirming(false);
      }
    }

    resolvePaymentResult();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // "Try Again" on the failure card — ported from real ConfirmStep.js's
  // handleRetry: mint a FRESH reservation_id (don't reuse the failed one —
  // STAAH's own th-payment-request/redirect pairing treats each id as a
  // one-shot payment session), rebuild the reservation JSON with it, POST
  // th-payment-request again, then redirect to a brand-new STAAH hosted
  // page — genuinely retrying the SAME payment, not sending the guest home
  // (DetailStep.jsx's sessionStorage snapshot carries reservationPayload/
  // finalRequestData2 specifically so this doesn't need to reconstruct
  // per-room nightly rates/taxes from the flattened summary alone).
  const handleRetryClick = async () => {
    const reservationJsonSrc = completeResponseObject?.reservationJson;
    const bookingDetailsSrc = completeResponseObject?.bookingDetailsJson;

    // Same common-fields shape as resolvePaymentResult's own trackCta above,
    // sourced from the `bookingData` component state instead of that
    // effect's local `parsedBookingData` — by the time a guest can even
    // click Retry, resolvePaymentResult has already run to completion and
    // called setBookingData with the same underlying be_bookingData
    // snapshot.
    const trackRetryCta = (ctaName, extra = {}) => {
      const rooms = bookingData?.selectedRoom || [];
      const totalAdults = rooms.reduce((sum, r) => sum + (r?.adults || 0), 0);
      const totalChildren = rooms.reduce((sum, r) => sum + (r?.children || 0), 0);
      postBookingWidged(config, {
        ctaName,
        propertyId: bookingData?.selectedPropertyId,
        cityId: bookingData?.selectedCityId,
        checkIn: (bookingData?.selectedStartDate || "").slice(0, 10),
        checkOut: (bookingData?.selectedEndDate || "").slice(0, 10),
        adults: totalAdults,
        children: totalChildren,
        roomCount: rooms.length,
        roomsName: rooms.map((r) => r?.roomName).filter(Boolean).join(", "),
        packageName: rooms.map((r) => r?.roomPackage).filter(Boolean).join(", "),
        customerGuid: bookingData?.formData?.customerGuid,
        utmSource: bookingData?.utmSource,
        ...extra,
      });
    };

    // Primary path — matches real Amritara's handleRetry exactly: rebuild
    // the reservation from the verify-token response's OWN
    // .reservationJson/.bookingDetailsJson (echoed back by STAAH itself,
    // authoritative) instead of whatever the guest's browser happened to
    // have cached from before the first redirect.
    if (reservationJsonSrc && bookingDetailsSrc) {
      // `reservationJsonSrc.PropertyId` is what real Amritara reads, but
      // this app's own verify-token response hasn't been confirmed to
      // always carry that nested field — `responseJson.property_id` (the
      // raw gateway echo, referenced by Amritara's own postBookingWidged
      // calls) is a second, independent source of the same value, and the
      // pre-payment sessionStorage snapshot a third. Sending
      // generateReservationId a request with none of these resolved
      // (selectedPropertyId silently missing from the payload) is exactly
      // what produced a 400 Bad Request here before this fix.
      const propertyId =
        reservationJsonSrc?.PropertyId ??
        responseJson?.property_id ??
        bookingData?.selectedPropertyId;
      if (!propertyId) {
        console.error(
          "[PAYMENT-FLOW] ConfirmStep.jsx: retry FAILED — no propertyId resolvable from reservationJson.PropertyId, responseJson.property_id, or bookingData.selectedPropertyId",
        );
        setRetrying(false);
        return;
      }
      setRetrying(true);
      try {
        const newReservationResp = await generateReservationId(
          config,
          propertyId,
        );
        const newReservationId = newReservationResp?.reservation_id;
        // Ported from ConfirmStep.js's own generateReservationIdFromAPI
        // (~331-386, used specifically by this retry flow) — same ctaName
        // as DetailStep.jsx's first-attempt beacon, since it's the same
        // real endpoint either way.
        trackRetryCta("Fetch reservation ID", {
          propertyId,
          apiName: "reservation-id",
          apiUrl: `${config?.staahBaseUrl || ""}/api/reservation-id`,
          apiStatus: newReservationId ? "Success" : "Error",
          apiErrorCode: newReservationId ? undefined : "1166",
          apiMessage: newReservationId ? "Success" : "Could not generate a new reservation ID.",
          customField1: newReservationId || "",
        });
        if (!newReservationId) {
          throw new Error("Could not generate a new reservation ID.");
        }

        // The new id goes into every reservation entry and replaces any other copy of the old id,
        // whatever shape verify-token echoed the reservation in (it's been seen without the
        // reservations.reservation[0] nesting, and the old id then stayed inside ReservationJSON).
        const oldReservationId =
          responseJson?.reservation_id || bookingData?.reservationId || "";
        const updatedReservationJson = withRetryReservationId(
          reservationJsonSrc,
          newReservationId,
          oldReservationId,
        );

        const propertyName = bookingDetailsSrc?.property?.PropertyName || "";
        const propertyTel = bookingDetailsSrc?.property?.Address?.Phone || "";
        const custName = `${bookingDetailsSrc?.formData?.firstName || ""} ${bookingDetailsSrc?.formData?.lastName || ""}`.trim();
        const custEmail = bookingDetailsSrc?.formData?.email || "";
        const custPhone = bookingDetailsSrc?.formData?.phone || "";
        const amount = bookingDetailsSrc?.totalPrice;
        const keyData =
          bookingData?.keyData ||
          (config?.tokenDbKey ? `dbKey=${config.tokenDbKey}` : "");
        // Same source the tracker (tracking.js's postBookingWidged) uses
        // for its own `ip` field — cached after the first call, so this is
        // free if it already resolved earlier in the session.
        const clientIp = await getCachedPublicIp();

        const finalRequestData2 = {
          property_id: propertyId,
          property_name: propertyName,
          property_tel: propertyTel,
          cust_name: custName,
          cust_email: custEmail,
          cust_phone: custPhone,
          cust_address: "N/A",
          cust_city: "N/A",
          cust_state: "N/A",
          cust_country: "N/A",
          cust_postalcode: "N/A",
          reservation_id: newReservationId,
          amount,
          currency: "INR",
          BookingDetailsJson: JSON.stringify(bookingDetailsSrc),
          ReservationJson: JSON.stringify(updatedReservationJson),
          // This retry path previously omitted SessionId/Ip entirely
          // (unlike DetailStep.jsx's first-attempt finalRequestData2,
          // which always sends both). SessionId reuses the ORIGINAL
          // booking's session id (bookingDetailsSrc.sessionId, nested in
          // the BookingDetailsJson DetailStep.jsx built) rather than
          // minting a new one — this is a retry of the same booking
          // attempt, not a new session.
          SessionId: bookingDetailsSrc?.sessionId || "",
          Ip: clientIp,
        };

        const paymentResp = await postPaymentRequest(config, {
          finalRequestData2,
          reservationPayload: updatedReservationJson,
          keyData,
          formOfPayment,
        });

        // Ported from ConfirmStep.js's own retry submit handler
        // (~395-519) — this retry's th-payment-request beacon has its own
        // distinct ctaName ("Th payment request") from DetailStep.jsx's
        // first-attempt one ("Post payment request"), matching real
        // Amritara's two separate functions/ctaNames for the same
        // underlying endpoint.
        trackRetryCta("Th payment request", {
          propertyId,
          apiName: "th-payment-request",
          apiUrl: `${config?.staahBaseUrl || ""}${formOfPayment === "pay_later" ? "/api/th-payment-request2" : "/api/th-payment-request"}`,
          apiStatus: paymentResp?.errorMessage || "Error",
          apiErrorCode: paymentResp?.errorMessage === "success" ? "200" : "1166",
          apiMessage: paymentResp?.errorMessage || "Payment request failed.",
          customField1: newReservationId,
        });
        if (paymentResp?.errorMessage !== "success") {
          throw new Error(
            paymentResp?.errorMessage ||
            "Payment request failed. Please try again.",
          );
        }

        persistRetryBooking({
          reservationId: newReservationId,
          reservationPayload: updatedReservationJson,
          finalRequestData2,
        });

        const paramvalues = JSON.stringify({
          property_id: propertyId,
          property_name: propertyName,
          property_tel: propertyTel,
          cust_name: custName,
          cust_email: custEmail,
          cust_phone: custPhone,
          cust_address: "N/A",
          cust_city: "N/A",
          cust_state: "N/A",
          cust_country: "N/A",
          cust_postalcode: "N/A",
          reservation_id: newReservationId,
          amount,
          keyData,
          form_of_payment: formOfPayment,
        });

        redirectToPayment(config, paramvalues, keyData);
      } catch (err) {
        console.error("[PAYMENT-FLOW] ConfirmStep.jsx: retry FAILED", err);
        setRetrying(false);
      }
      return;
    }

    // Fallback — no gateway-echoed reservation/booking data available (e.g.
    // a genuinely "pending" state that never resolved a real gateway
    // response at all), so retry off the guest's pre-payment sessionStorage
    // snapshot instead, same as before this fix.
    if (!bookingData?.reservationPayload || !bookingData?.finalRequestData2) {
      console.warn(
        "[booking-engine-new] Retry attempted with no stored reservation payload (stale/old be_bookingData) — sending guest home instead.",
      );
      window.location.href = homeUrl;
      return;
    }
    setRetrying(true);
    try {
      const fallbackPropertyId =
        bookingData.selectedPropertyId ?? responseJson?.property_id;
      const newReservationResp = await generateReservationId(
        config,
        fallbackPropertyId,
      );
      // A retry needs its own reservation id (reusing the failed attempt's one booked the retry under
      // the same number as the failed attempt), so it stops here if none could be generated.
      const newReservationId = newReservationResp?.reservation_id;
      if (!newReservationId) {
        throw new Error("Could not generate a new reservation ID.");
      }

      const updatedPayload = withRetryReservationId(
        bookingData.reservationPayload,
        newReservationId,
        bookingData.reservationId || responseJson?.reservation_id || "",
      );
      const updatedFinalRequestData2 = {
        ...bookingData.finalRequestData2,
        reservation_id: newReservationId,
        ReservationJson: JSON.stringify(updatedPayload),
      };

      const paymentResp = await postPaymentRequest(config, {
        finalRequestData2: updatedFinalRequestData2,
        reservationPayload: updatedPayload,
        keyData: bookingData.keyData,
        formOfPayment: bookingData.formOfPayment,
      });

      if (paymentResp?.errorMessage !== "success") {
        throw new Error(
          paymentResp?.errorMessage ||
          "Payment request failed. Please try again.",
        );
      }

      persistRetryBooking({
        reservationId: newReservationId,
        reservationPayload: updatedPayload,
        finalRequestData2: updatedFinalRequestData2,
      });

      const paramvalues = JSON.stringify({
        property_id: bookingData.selectedPropertyId,
        property_name: bookingData.property?.PropertyName || "",
        property_tel: bookingData.property?.Address?.Phone || "",
        cust_name: `${bookingData.formData?.firstName || ""} ${bookingData.formData?.lastName || ""}`.trim(),
        cust_email: bookingData.formData?.email || "",
        cust_phone: bookingData.formData?.phone || "",
        cust_address: "N/A",
        cust_city: "N/A",
        cust_state: "N/A",
        cust_country: "N/A",
        cust_postalcode: "N/A",
        reservation_id: newReservationId,
        amount: bookingData.totalPrice,
        keyData: bookingData.keyData,
        form_of_payment: bookingData.formOfPayment,
      });

      redirectToPayment(config, paramvalues, bookingData.keyData);
    } catch (err) {
      console.error("[PAYMENT-FLOW] ConfirmStep.jsx: retry FAILED", err);
      setRetrying(false);
    }
  };

  let content;
  if (loading || confirming) {
    content = (
      <div className="be-success-card">
        <div className="be-success-icon-badge be-success-icon-badge--pending">
          <SpinnerIcon />
        </div>
        <h1 className="be-success-title">Confirming Your Booking</h1>
        <p className="be-success-desc">
          {confirming
            ? "Payment received — finalizing your reservation…"
            : "Please wait while we verify your payment with the bank."}
        </p>
      </div>
    );
  } else {
    const isSuccess = reservationStatus === "success";
    // The confirm call's own bookingDetailsJson (the authoritative, backend-
    // enriched version) wins when present; the pre-payment snapshot is only
    // a fallback for when confirm hasn't run or didn't echo it back.
    const effectiveBookingData = confirmedBookingData || bookingData;

    console.log("[PAYMENT-FLOW] ConfirmStep.jsx: rendering final result", {
      isSuccess,
      reservationStatus,
      hadStoredData,
      hasResponseJson: Boolean(responseJson),
      hasBookingData: Boolean(effectiveBookingData),
    });

    content = isSuccess ? (
      <SuccessReceipt
        formOfPayment={formOfPayment}
        responseJson={responseJson}
        bookingData={effectiveBookingData}
        homeUrl={homeUrl}
        siteName={config?.siteName}
      />
    ) : (
      <FailureState
        responseJson={responseJson}
        hadStoredData={hadStoredData}
        homeUrl={homeUrl}
        onRetry={onRetry || handleRetryClick}
        onBackToCart={onBackToCart}
        siteName={config?.siteName}
        bookingData={effectiveBookingData}
      />
    );
  }

  if (!mounted) return null;

  // Mobile: full-screen popup over whatever page/step is behind it (a
  // dimmed, blurred backdrop with the voucher centered on top) rather than
  // rendering inline as this step's own page content — matches a reference
  // design. Portaled to document.body for the same reason every other
  // full-screen overlay in this package is (BookingFlow's mobile search
  // sheet, DropdownModal's dropdowns): so it isn't constrained by this
  // step's own position:relative/overflow ancestors in the wizard layout.
  // if (isMobileViewport) {
  //   return createPortal(
  //     <div className="be-voucher-overlay">{content}</div>,
  //     document.body,
  //   );
  // }

  // Desktop: no popup — the same status/retry card renders inline as part
  // of the normal booking page (see the effect above for why).
  return createPortal(
    // <div className="be-voucher-overlay">{content}</div>,
    <div
      className={
        config?.voucherWhiteBlurBackdrop
          ? "be-voucher-overlay be-voucher-overlay--white"
          : "be-voucher-overlay"
      }
    >
      {content}
    </div>,
    document.body,
  );
}

function SuccessReceipt({ responseJson, bookingData, homeUrl, siteName, formOfPayment }) {
  const reservationId = responseJson?.reservation_id || "N/A";
  const amount = responseJson?.amount ?? bookingData?.totalPrice;
  const currency = responseJson?.currency || "INR";
  // STAAH's own "paylater" status (see this file's top doc comment on the
  // expected be_paymentResponse shape) IS specifically the pay-at-hotel/
  // guaranteed-reservation flow, as distinct from a prepaid gateway charge
  // — there's no separate payment-method field in the gateway response to
  // read this off directly.
  const isPayAtHotel = formOfPayment === "pay_later";
  const transactionRef = responseJson?.pg_transaction_id;

  const formData = bookingData?.formData;
  const rooms = bookingData?.selectedRoom || [];
  // "Breakfast × 2 (Room 1)": quantity above 1, and the room on multi-room stays.
  const addonsText = formatList(bookingData?.selectedAddonList, (addon) => {
    if (typeof addon === "string") return addon;
    const name = addon?.AddonName || addon?.name || "";
    if (!name) return "";
    const quantity = Number(addon?.Quantity) > 1 ? ` × ${addon.Quantity}` : "";
    const room = rooms.length > 1 && addon?.RoomNo ? ` (Room ${addon.RoomNo})` : "";
    return `${name}${quantity}${room}`;
  });
  const guestName = [formData?.title, formData?.firstName, formData?.lastName]
    .filter(Boolean)
    .join(" ");
  const guestEmail = formData?.email || "";
  const guestPhone = formData?.phone || "";
  // bookingData.promoCode is cart.promoCodeContext, the base64-encoded value
  // the rest of the booking flow sends to the API (see SearchBar.jsx/
  // CouponComponent.jsx) — decoding it back here is what actually shows the
  // human-readable code the guest typed instead of raw base64 on the
  // receipt. Matches real Amritara's own atob(promoCodeContext) decode at
  // DetailStep.js ~1101/1104.
  let appliedPromoCode = "";
  if (bookingData?.promoCode) {
    try {
      appliedPromoCode = atob(bookingData.promoCode);
    } catch {
      appliedPromoCode = bookingData.promoCode;
    }
  }
  const nights = calcNights(
    bookingData?.selectedStartDate,
    bookingData?.selectedEndDate,
  );

  // The "be-printing-voucher" class (see ConfirmStep.css's own comment on
  // its @media print rules) is what actually confines the print output to
  // just this card instead of the whole page — added right before printing,
  // removed once the print dialog closes (`afterprint`) so it never lingers
  // and affects some later, unrelated print action on this same page.
  const handlePrint = () => {
    document.body.classList.add("be-printing-voucher");
    const cleanup = () => {
      document.body.classList.remove("be-printing-voucher");
      window.removeEventListener("afterprint", cleanup);
    };
    window.addEventListener("afterprint", cleanup);
    window.print();
  };

  return (
    <div className="be-voucher-card">
      <div className="be-voucher-header">
        <h1 className="be-voucher-brand">
          {siteName || bookingData?.property?.PropertyName || "Hotel Booking"}
        </h1>
        <p className="be-voucher-subtitle">Booking Confirmation Voucher</p>
      </div>

      <div className="be-voucher-status-banner">
        <div>
          <span className="be-voucher-label labeltext">Booking Status</span>
          <p className="be-voucher-status-value">Reservation Secured</p>
        </div>
        <div className="be-voucher-status-right">
          <span className="be-voucher-label labeltext">Confirmation ID</span>
          <p className="be-voucher-confirmation-id">{reservationId}</p>
        </div>
      </div>

      <div className="be-voucher-divider" />

      <div className="be-voucher-grid-2">
        <div className="be-voucher-field">
          <span className="be-voucher-label">Property</span>
          <p className="be-voucher-value">
            {bookingData?.property?.PropertyName || "—"}
          </p>
        </div>
        <div className="be-voucher-field">
          <span className="be-voucher-label">Primary Guest</span>
          <p className="be-voucher-value">{guestName || "—"}</p>
        </div>
      </div>

      <div className="be-voucher-field">
        <span className="be-voucher-label">Reserved Accommodation</span>
        {rooms.length > 0 ? (
          rooms.map((room, i) => (
            <div key={i}>
              <p className="be-voucher-value be-voucher-value--strong">
                Room {i + 1}: {room?.roomName || "—"}
                {room?.roomPackage ? ` (${room.roomPackage})` : ""}
              </p>
              <p className="be-voucher-sub labeltext">
                Room {i + 1}: {room?.adults || 0} Adults, {room?.children || 0}{" "}
                Children
              </p>
            </div>
          ))
        ) : (
          <p className="be-voucher-value">—</p>
        )}
      </div>

      <div className="be-voucher-dates-box">
        <div>
          <span className="be-voucher-label">Arrival Check-In</span>
          <p className="be-voucher-value">
            {formatIsoDateOnly(bookingData?.selectedStartDate)}
          </p>
          <p className="be-voucher-sub labeltext">From 14:00 (2:00 PM)</p>
        </div>
        <div>
          <span className="be-voucher-label">Departure Check-Out</span>
          <p className="be-voucher-value">
            {formatIsoDateOnly(bookingData?.selectedEndDate)}
          </p>
          <p className="be-voucher-sub labeltext">Prior to 12:00 (12:00 Noon)</p>
        </div>
      </div>

      <div className="be-voucher-grid-2">
        <div className="be-voucher-field">
          <span className="be-voucher-label">Stay Duration</span>
          <p className="be-voucher-value">
            {nights} Night{nights === 1 ? "" : "s"}
          </p>
        </div>
        <div className="be-voucher-field">
          <span className="be-voucher-label">Curated Add-ons</span>
          <p className="be-voucher-value">{addonsText || "None"}</p>
        </div>
        <div className="be-voucher-field">
          <span className="be-voucher-label">Contact Coordinates</span>
          <p className="be-voucher-value">{guestPhone || "—"}</p>
          {guestEmail && <p className="be-voucher-value">{guestEmail}</p>}
        </div>
        <div className="be-voucher-field">
          <span className="be-voucher-label">Applied Code</span>
          <p className="be-voucher-value">{appliedPromoCode || "None"}</p>
        </div>
      </div>

      <div className="be-voucher-divider" />

      <div className="be-voucher-payment-row">
        <div className="be-voucher-field">
          <span className="be-voucher-label labeltext">Payment Method</span>
          <p className="be-voucher-value">
            {isPayAtHotel ? "Guaranteed at Hotel" : "Paid Online"}
          </p>
        </div>
        <div className="be-voucher-field be-voucher-field--right">
          <span className="be-voucher-label">Total Amount (GST Inc.)</span>
          <p className="be-voucher-total-amount">
            {formatCurrency(amount, currency)}
          </p>
        </div>
      </div>

      {/* {transactionRef && (
        <div className="be-voucher-barcode">
          <Barcode seed={transactionRef} />
          <p className="be-voucher-barcode-ref">
            Transaction Ref: {transactionRef}
          </p>
        </div>
      )} */}

      <div className="be-voucher-actions">
        <button onClick={handlePrint} className="be-voucher-btn-print">
          <PrintIcon /> Print Voucher
        </button>
        <a href={homeUrl} className="be-voucher-btn-done">
          Done &amp; Return Home
        </a>
      </div>
    </div>
  );
}

/** Purely decorative — not a real scannable barcode, just a visual echo of
 * one on the voucher. Bar widths are derived from `seed` (the transaction
 * ref) via a small deterministic hash so it looks stable/consistent for a
 * given booking rather than reshuffling on every re-render. */
function Barcode({ seed }) {
  const bars = [];
  let hash = 0;
  const str = String(seed);
  for (let i = 0; i < str.length; i++) {
    hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  }
  for (let i = 0; i < 48; i++) {
    hash = (hash * 1103515245 + 12345) >>> 0;
    bars.push((hash % 3) + 1);
  }
  return (
    <div className="be-voucher-barcode-bars" aria-hidden="true">
      {bars.map((w, i) => (
        <span key={i} style={{ width: `${w}px` }} />
      ))}
    </div>
  );
}

function PrintIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    >
      <polyline points="6 9 6 2 18 2 18 9" />
      <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
      <rect x="6" y="14" width="12" height="8" />
    </svg>
  );
}

function calcNights(start, end) {
  if (!start || !end) return 0;
  const s = new Date(start);
  const e = new Date(end);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return 0;
  const diff = Math.round((e.getTime() - s.getTime()) / 86400000);
  return diff > 0 ? diff : 0;
}

function formatIsoDateOnly(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toISOString().split("T")[0];
}

/** Same .be-voucher-card shell as SuccessReceipt (a red status banner
 * instead of green, and a short status message instead of the full
 * reservation grid, since there's no confirmed booking to itemize) — a
 * failed/pending payment reads as a status update on the same voucher,
 * not a completely different page. */
function FailureState({
  responseJson,
  hadStoredData,
  homeUrl,
  onRetry,
  onBackToCart,
  siteName,
  bookingData,
}) {
  // Real conditional render, not a CSS show/hide pair — a plain matchMedia
  // check here means "Return Home" never sits in the DOM at all on mobile
  // (matches every other mobile-only piece of UI from this session's
  // 1024px breakpoint), instead of relying on a `display:none` override
  // that's had to be re-fought twice already elsewhere in this file/this
  // session whenever some other rule for the same class happened to sit
  // later in the same stylesheet. Starts `false` (SSR/first paint) so
  // nothing renders wrong before the real width is known; the effect
  // corrects it immediately on mount.
  const [isMobile, setIsMobile] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const mql = window.matchMedia("(max-width: 1024px)");
    setIsMobile(mql.matches);
    const onChange = (e) => setIsMobile(e.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);

  const hasErrorMessage = Boolean(responseJson?.error_msg);
  const isPending = !hasErrorMessage && !hadStoredData;

  const statusLabel = isPending ? "Booking Pending" : "Payment Unsuccessful";
  const title = isPending
    ? "Booking Pending"
    : "We Couldn't Confirm Your Booking";

  const description = hasErrorMessage
    ? `${responseJson.error_msg} If the amount was deducted, please check your email or contact us and we'll sort it out.`
    : isPending
      ? "We haven't received a confirmation for this booking yet. Please check your email for a confirmation, or contact us if you don't hear back soon."
      : "We couldn't confirm your booking. Please try again or contact support.";

  return (
    <div className="be-voucher-card">
      <div className="be-voucher-header">
        <h1 className="be-voucher-brand">
          {siteName || bookingData?.property?.PropertyName || "Hotel Booking"}
        </h1>
        <p className="be-voucher-subtitle">Reservation Status</p>
      </div>

      <div className="be-voucher-status-banner be-voucher-status-banner--error">
        <div>
          <span className="be-voucher-label">Booking Status</span>
          <p className="be-voucher-status-value be-voucher-status-value--error">
            {statusLabel}
          </p>
        </div>
        {responseJson?.reservation_id && (
          <div className="be-voucher-status-right">
            <span className="be-voucher-label">Reference ID</span>
            <p className="be-voucher-confirmation-id">
              {responseJson.reservation_id}
            </p>
          </div>
        )}
      </div>

      <div className="be-voucher-divider" />

      <h2 className="be-voucher-failure-title">{title}</h2>
      <p className="be-voucher-failure-desc">{description}</p>

      <div className="be-voucher-actions">
        <button
          type="button"
          onClick={
            onRetry ||
            (() => {
              window.location.href = homeUrl;
            })
          }
          className="be-voucher-btn-print"
        >
          Try Again
        </button>
        {/* Desktop keeps this exact "Return Home" link, unchanged. Mobile
            shows "Back to Cart" instead — not merely hidden via CSS, not
            rendered at all — which returns the guest to step 2 with their
            room selection and guest-details form restored/still editable
            rather than sending them all the way back to the homepage
            after a failed/declined payment. */}
        {isMobile ? (
          <button
            type="button"
            onClick={
              onBackToCart ||
              (() => {
                window.location.href = homeUrl;
              })
            }
            className="be-voucher-btn-done"
          >
            Back to Cart
          </button>
        ) : (
          <a href={homeUrl} className="be-voucher-btn-done">
            Return Home
          </a>
        )}
      </div>
    </div>
  );
}

function stripHtml(value) {
  if (!value) return "";
  return String(value).replace(/<[^>]*>?/gm, "");
}

function SpinnerIcon() {
  return (
    <svg
      width="40"
      height="40"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      className="be-spinner-icon"
    >
      <circle cx="12" cy="12" r="9" strokeOpacity="0.25" />
      <path d="M21 12a9 9 0 0 0-9-9" />
    </svg>
  );
}

// Retry ("Try Again") gives the booking a new reservation_id. Returns a copy of the reservation JSON
// with that id in every reservation entry (reservations.reservation[*]) plus any other field holding the
// old id (a differently shaped STAAH echo), and with today's reservation_datetime. Accepts the JSON as
// an object or a string. Without this, a reservation shaped differently than expected kept the old id
// nested inside it.
function withRetryReservationId(reservationJson, newReservationId, oldReservationId) {
  let json = reservationJson;
  if (typeof json === "string") {
    try {
      json = JSON.parse(json);
    } catch {
      json = {};
    }
  }
  json = json && typeof json === "object" ? JSON.parse(JSON.stringify(json)) : {};
  const today = new Date().toISOString().split("T")[0];

  let updatedEntry = false;
  const list = json?.reservations?.reservation;
  if (Array.isArray(list)) {
    list.forEach((entry) => {
      if (entry && typeof entry === "object") {
        entry.reservation_id = newReservationId;
        entry.reservation_datetime = today;
        updatedEntry = true;
      }
    });
  }

  if (oldReservationId) {
    const oldId = String(oldReservationId);
    const replaceOldId = (node) => {
      Object.keys(node).forEach((key) => {
        const value = node[key];
        if (value && typeof value === "object") replaceOldId(value);
        else if (/reservation/i.test(key) && String(value) === oldId) node[key] = newReservationId;
      });
    };
    replaceOldId(json);
  }

  if (!updatedEntry) {
    console.warn(
      "[booking-engine-new] retry: reservationJson missing the expected reservations.reservation[0] shape — setting reservation_id at the top level too. Actual reservationJson:",
      json,
    );
    json.reservation_id = newReservationId;
    json.reservation_datetime = today;
  }
  return json;
}

// Saves a retry's new reservation id into the booking DetailStep stored before the first payment
// (be_bookingData), and drops the first attempt's stored payment response. ConfirmStep reads both when
// the guest returns from the retried payment: BookingResponse falls back to be_bookingData's
// reservationPayload (always, for Pay Later, whose verify-token doesn't echo the reservation), and a
// failed verify-token falls back to be_paymentResponse. Left as they were, both still carried the OLD
// reservation id, so the CMS recorded the new reservation number with the old id in ReservationJSON.
function persistRetryBooking({ reservationId, reservationPayload, finalRequestData2 }) {
  try {
    const stored = parseBookingData(window.sessionStorage.getItem(BOOKING_DATA_KEY));
    if (stored) {
      window.sessionStorage.setItem(
        BOOKING_DATA_KEY,
        JSON.stringify({
          ...stored,
          reservationId,
          reservationPayload,
          finalRequestData2,
          savedAt: Date.now(),
        }),
      );
    }
    window.sessionStorage.removeItem(PAYMENT_RESPONSE_KEY);
    window.sessionStorage.removeItem("payLaterMode");
  } catch {
    // sessionStorage unavailable — the retry itself still goes ahead.
  }
}

function safeSessionStorageGet(key) {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function parsePaymentResponse(raw) {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed?.result;
  } catch (err) {
    console.error("[booking-engine-new] Malformed be_paymentResponse:", err);
    return null;
  }
}

function parseBookingData(raw) {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (err) {
    console.error("[booking-engine-new] Malformed be_bookingData:", err);
    return null;
  }
}

function formatList(list, getLabel) {
  if (!Array.isArray(list) || list.length === 0) return "";
  return list.map(getLabel).filter(Boolean).join(", ");
}

function formatCurrency(amount, currency) {
  const numeric = Number(amount);
  if (Number.isNaN(numeric)) return "—";
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: currency || "INR",
    }).format(numeric);
  } catch {
    return `${currency || ""} ${numeric}`.trim();
  }
}

/**
 * Persists the confirmed booking to the CMS as a durable record independent
 * of STAAH — matches real ConfirmStep.js's fetchBookingResponse (~204-238),
 * which fires only once reservationStatus is genuinely "success" from the
 * confirm call above (not from the raw gateway echo). Fire-and-forget: a
 * failure here shouldn't block the already-rendered receipt.
 */
function postBookingResponse(
  config,
  { reservationNo, reservationJson, bookingDetailsJson },
) {
  const base = config?.cmsBaseUrl;
  if (!base) return;

  fetch(`${base}/api/booking/BookingResponse`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      reservationNo,
      reservationJson: JSON.stringify(reservationJson || {}),
      bookingDetailsJson: JSON.stringify(bookingDetailsJson || {}),
    }),
  }).catch((err) => {
    console.error(
      "[booking-engine-new] BookingResponse persist failed (non-fatal):",
      err,
    );
  });
}
