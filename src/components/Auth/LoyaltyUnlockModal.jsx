"use client";

import { useState } from "react";
import { useConfig } from "../../config/configContext.js";
import { useBookingEngineAuth } from "../../context/AuthContext.js";
import "./LoyaltyUnlockModal.css";

/**
 * "Loyalty Club" unlock modal, with the same login flow as Amritara's BookingSignIn:
 *   1. Mobile / Email tab → validated identity + Terms & Privacy agreement → Send OTP.
 *   2. Enter the OTP → VerifyOtp.
 *        existing member → unlocked (member rates);
 *        new member      → 3. Complete Profile (first/last name, mobile, email, state, city,
 *                             agreement) → sign-up → unlocked.
 * OTP length is config.otpLength (default 6). config.termsUrl / config.privacyUrl link the
 * agreement text when set.
 */

const MOBILE_PATTERN = /^[6-9][0-9]{9}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const NAME_PATTERN = /^[A-Za-z][A-Za-z .'-]*$/;
const EMAIL_MAX = 100;
const NAME_MAX = 50;

const INDIAN_STATES = [
  "Andaman and Nicobar Islands",
  "Andhra Pradesh",
  "Arunachal Pradesh",
  "Assam",
  "Bihar",
  "Chandigarh",
  "Chhattisgarh",
  "Dadra and Nagar Haveli and Daman and Diu",
  "Delhi",
  "Goa",
  "Gujarat",
  "Haryana",
  "Himachal Pradesh",
  "Jammu and Kashmir",
  "Jharkhand",
  "Karnataka",
  "Kerala",
  "Ladakh",
  "Lakshadweep",
  "Madhya Pradesh",
  "Maharashtra",
  "Manipur",
  "Meghalaya",
  "Mizoram",
  "Nagaland",
  "Odisha",
  "Puducherry",
  "Punjab",
  "Rajasthan",
  "Sikkim",
  "Tamil Nadu",
  "Telangana",
  "Tripura",
  "Uttar Pradesh",
  "Uttarakhand",
  "West Bengal",
];

const EMPTY_PROFILE = {
  FirstName: "",
  LastName: "",
  MobileNo: "",
  EmailId: "",
  StateCode: "",
  City: "",
};

export function LoyaltyUnlockModal({ isOpen, onClose, onUnlocked, onDeclineStandardRate }) {
  const config = useConfig();
  const { requestOtp, loginWithOtp, saveProfileAndRefresh, logout } = useBookingEngineAuth();
  const otpLength = config.otpLength ?? 6;
  // config.loyaltyLoginMethods: which identities the guest can log in with ("mobile", "email").
  // With only one, the Mobile / Email tabs are hidden and that one is used.
  const methods = (Array.isArray(config.loyaltyLoginMethods) ? config.loyaltyLoginMethods : ["mobile", "email"]).filter(
    (m) => m === "mobile" || m === "email",
  );
  const loginMethods = methods.length ? methods : ["mobile", "email"];
  const defaultMethod = loginMethods[0];

  // step: "identity" → "otp" → "profile" (new members only)
  const [step, setStep] = useState("identity");
  const [otpMethod, setOtpMethod] = useState(defaultMethod);
  const [identity, setIdentity] = useState("");
  const [agree, setAgree] = useState(false);
  const [otpValue, setOtpValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [profile, setProfile] = useState(EMPTY_PROFILE);
  const [profileErrors, setProfileErrors] = useState({});
  const [profileAgree, setProfileAgree] = useState(false);

  if (!isOpen) return null;

  const reset = () => {
    setStep("identity");
    setOtpMethod(defaultMethod);
    setIdentity("");
    setAgree(false);
    setOtpValue("");
    setBusy(false);
    setError("");
    setProfile(EMPTY_PROFILE);
    setProfileErrors({});
    setProfileAgree(false);
  };

  const handleClose = () => {
    // A new guest who leaves before completing the profile has no membership: don't keep them
    // signed in, or member rates would apply without one.
    if (step === "profile") logout();
    reset();
    onClose?.();
  };

  // Switching Mobile / Email starts the identity step afresh (no stale value, OTP or error).
  const switchMethod = (method) => {
    if (method === otpMethod) return;
    setOtpMethod(method);
    setIdentity("");
    setOtpValue("");
    setError("");
  };

  const identityError = () => {
    const value = identity.trim();
    if (otpMethod === "mobile") {
      if (!value) return "Please enter your mobile number.";
      if (!MOBILE_PATTERN.test(value)) return "Please enter a valid 10-digit mobile number.";
    } else {
      if (!value) return "Please enter your email address.";
      if (value.length > EMAIL_MAX) return `Email address cannot exceed ${EMAIL_MAX} characters.`;
      if (!EMAIL_PATTERN.test(value)) return "Please enter a valid email address.";
    }
    if (!agree) return "Please accept the Terms & Conditions and Privacy Policy to continue.";
    return "";
  };

  const handleSendOtp = async (e) => {
    e?.preventDefault();
    const invalid = identityError();
    setError(invalid);
    if (invalid) return;
    setBusy(true);
    try {
      const value = identity.trim();
      const result = await requestOtp(otpMethod === "mobile" ? value : "", otpMethod === "email" ? value : "");
      if (result.ok) {
        setOtpValue("");
        setStep("otp");
      } else {
        setError(result.message || "Failed to send OTP. Please try again.");
      }
    } catch (err) {
      setError(err?.message || "Failed to send OTP. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    if (otpValue.length !== otpLength) {
      setError(`OTP must be ${otpLength} digits.`);
      return;
    }
    setError("");
    setBusy(true);
    try {
      const value = identity.trim();
      const mobile = otpMethod === "mobile" ? value : "";
      const email = otpMethod === "email" ? value : "";
      const { user, isNewUser } = await loginWithOtp(mobile, otpValue, email);
      if (isNewUser) {
        // Not a member yet: complete the profile to create the membership (Amritara's flow).
        setProfile({
          ...EMPTY_PROFILE,
          FirstName: user?.FirstName || "",
          LastName: user?.LastName || "",
          MobileNo: mobile || user?.MobileNo || "",
          EmailId: email || user?.EmailId || "",
        });
        setProfileErrors({});
        setProfileAgree(false);
        setStep("profile");
        return;
      }
      onUnlocked?.(user);
      reset();
    } catch (err) {
      setError(err?.message || "Invalid OTP. Please enter a valid OTP.");
    } finally {
      setBusy(false);
    }
  };

  const updateProfile = (field, value) => {
    setProfile((p) => ({ ...p, [field]: value }));
    setProfileErrors((errs) => (errs[field] ? { ...errs, [field]: "" } : errs));
  };

  const validateProfile = () => {
    const errs = {};
    const first = profile.FirstName.trim();
    const last = profile.LastName.trim();
    if (!first) errs.FirstName = "Please enter your first name.";
    else if (!NAME_PATTERN.test(first)) errs.FirstName = "Please enter a valid first name.";
    if (!last) errs.LastName = "Please enter your last name.";
    else if (!NAME_PATTERN.test(last)) errs.LastName = "Please enter a valid last name.";
    if (!MOBILE_PATTERN.test(profile.MobileNo.trim())) errs.MobileNo = "Please enter a valid 10-digit mobile number.";
    const email = profile.EmailId.trim();
    if (!email) errs.EmailId = "Please enter your email address.";
    else if (email.length > EMAIL_MAX) errs.EmailId = `Email address cannot exceed ${EMAIL_MAX} characters.`;
    else if (!EMAIL_PATTERN.test(email)) errs.EmailId = "Please enter a valid email address.";
    if (!profile.StateCode) errs.StateCode = "Please select your state.";
    if (!profile.City.trim()) errs.City = "Please enter your city.";
    return errs;
  };

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    const errs = validateProfile();
    setProfileErrors(errs);
    if (Object.keys(errs).length) {
      setError("");
      return;
    }
    if (!profileAgree) {
      setError("Please accept the Terms & Conditions and Privacy Policy to complete your profile.");
      return;
    }
    setError("");
    setBusy(true);
    try {
      const user = await saveProfileAndRefresh({
        FirstName: profile.FirstName.trim(),
        LastName: profile.LastName.trim(),
        MobilePrifix: "+91",
        MobileNo: profile.MobileNo.trim(),
        EmailId: profile.EmailId.trim(),
        Country: "India",
        StateCode: profile.StateCode,
        City: profile.City.trim(),
      });
      onUnlocked?.(user);
      reset();
    } catch (err) {
      setError(err?.message || "Failed to save your profile. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const agreementText = (
    <>
      I agree to the{" "}
      {config.termsUrl ? (
        <a href={config.termsUrl} target="_blank" rel="noopener noreferrer" className="be-loyalty-link">
          Terms &amp; Conditions
        </a>
      ) : (
        "Terms & Conditions"
      )}{" "}
      and{" "}
      {config.privacyUrl ? (
        <a href={config.privacyUrl} target="_blank" rel="noopener noreferrer" className="be-loyalty-link">
          Privacy Policy
        </a>
      ) : (
        "Privacy Policy"
      )}
      .
    </>
  );

  const fieldError = (field) =>
    profileErrors[field] ? <span className="be-loyalty-field-error">{profileErrors[field]}</span> : null;

  return (
    <div className="be-loyalty-overlay">
      <div className={`be-loyalty-modal${step === "profile" ? " be-loyalty-modal--wide" : ""}`}>
        <div className="be-loyalty-close" onClick={handleClose}>
          &times;
        </div>

        <div className="be-loyalty-header">
          <div className="be-loyalty-sparkle">✦</div>
          <h3>{step === "profile" ? "Complete Your Profile" : config.loyaltyTitle || "Loyalty Club"}</h3>
          <p className="be-loyalty-subtitle">
            {step === "profile"
              ? "You're new to our loyalty programme. Complete your profile to join and unlock member rates."
              : "Verify your details to instantly unlock member rates"}
          </p>
        </div>

        {step === "identity" && loginMethods.length > 1 && (
          <div className="be-loyalty-tabs">
            <button
              type="button"
              onClick={() => switchMethod("mobile")}
              className={`be-loyalty-tab ${otpMethod === "mobile" ? "be-loyalty-tab--active" : ""}`}
            >
              Mobile
            </button>
            <button
              type="button"
              onClick={() => switchMethod("email")}
              className={`be-loyalty-tab ${otpMethod === "email" ? "be-loyalty-tab--active" : ""}`}
            >
              Email
            </button>
          </div>
        )}

        {step !== "profile" && (
          <div className="be-loyalty-benefits">
            {Array.isArray(config.loyaltyBenefits) ? (
              config.loyaltyBenefits.map((benefit) => (
                <div key={benefit} className="be-loyalty-benefit-item">
                  <span className="be-loyalty-benefit-icon">✓</span>
                  <span>{benefit}</span>
                </div>
              ))
            ) : (
              <>
                <div className="be-loyalty-benefit-item">
                  <span className="be-loyalty-benefit-icon">✓</span>
                  <span>
                    Instant <strong>member discount</strong> on this booking
                  </span>
                </div>
                <div className="be-loyalty-benefit-item">
                  <span className="be-loyalty-benefit-icon">✓</span>
                  <span>Early check-in &amp; welcome amenities</span>
                </div>
              </>
            )}
          </div>
        )}

        {error && <p className="be-loyalty-error">{error}</p>}

        {step === "identity" && (
          <form className="be-loyalty-form" onSubmit={handleSendOtp} noValidate>
            <div className="be-loyalty-form-group">
              <label htmlFor="be-loyalty-identity">{otpMethod === "email" ? "Email Address" : "Mobile Number"}</label>
              {otpMethod === "mobile" ? (
                <div className="be-loyalty-phone">
                  <span className="be-loyalty-phone-prefix">+91</span>
                  <input
                    id="be-loyalty-identity"
                    type="tel"
                    inputMode="numeric"
                    autoComplete="tel-national"
                    value={identity}
                    onChange={(e) => {
                      setIdentity(e.target.value.replace(/\D/g, "").slice(0, 10));
                      if (error) setError("");
                    }}
                    maxLength={10}
                    placeholder="Enter 10-digit mobile number"
                    className="be-loyalty-input"
                  />
                </div>
              ) : (
                <input
                  id="be-loyalty-identity"
                  type="email"
                  autoComplete="email"
                  value={identity}
                  onChange={(e) => {
                    setIdentity(e.target.value.replace(/\s/g, "").slice(0, EMAIL_MAX));
                    if (error) setError("");
                  }}
                  maxLength={EMAIL_MAX}
                  placeholder="you@example.com"
                  className="be-loyalty-input"
                />
              )}
            </div>
            <label className="be-loyalty-checkbox">
              <input
                type="checkbox"
                checked={agree}
                onChange={(e) => {
                  setAgree(e.target.checked);
                  if (error) setError("");
                }}
              />
              <span>{agreementText}</span>
            </label>
            <button type="submit" className="be-loyalty-submit-btn" disabled={busy}>
              {busy ? "Sending..." : "Send Verification OTP"}
            </button>
          </form>
        )}

        {step === "otp" && (
          <form className="be-loyalty-form" onSubmit={handleVerifyOtp} noValidate>
            <p className="be-loyalty-otp-sent-info">
              We sent a {otpLength}-digit verification code to{" "}
              <strong>{otpMethod === "mobile" ? `+91 ${identity}` : identity}</strong>
            </p>
            <div className="be-loyalty-form-group" style={{ alignItems: "center" }}>
              <label htmlFor="be-loyalty-otp">Enter {otpLength}-Digit OTP</label>
              <input
                id="be-loyalty-otp"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={otpLength}
                value={otpValue}
                onChange={(e) => {
                  setOtpValue(e.target.value.replace(/\D/g, "").slice(0, otpLength));
                  if (error) setError("");
                }}
                placeholder={"•".repeat(otpLength)}
                className="be-loyalty-input be-loyalty-otp-input"
              />
            </div>
            <button type="submit" className="be-loyalty-submit-btn" disabled={busy || otpValue.length !== otpLength}>
              {busy ? "Verifying..." : "Verify & Unlock Rate"}
            </button>
            <div className="be-loyalty-otp-actions">
              <button
                type="button"
                onClick={() => {
                  setStep("identity");
                  setOtpValue("");
                  setError("");
                }}
                className="be-loyalty-cancel-link"
                disabled={busy}
              >
                ← Edit Details
              </button>
              <button type="button" onClick={handleSendOtp} className="be-loyalty-cancel-link" disabled={busy}>
                Resend OTP
              </button>
            </div>
          </form>
        )}

        {step === "profile" && (
          <form className="be-loyalty-form" onSubmit={handleSaveProfile} noValidate>
            <div className="be-loyalty-grid">
              <div className="be-loyalty-form-group">
                <label htmlFor="be-loyalty-first">First Name *</label>
                <input
                  id="be-loyalty-first"
                  autoComplete="given-name"
                  value={profile.FirstName}
                  maxLength={NAME_MAX}
                  onChange={(e) => updateProfile("FirstName", e.target.value)}
                  placeholder="First name"
                  className="be-loyalty-input"
                />
                {fieldError("FirstName")}
              </div>
              <div className="be-loyalty-form-group">
                <label htmlFor="be-loyalty-last">Last Name *</label>
                <input
                  id="be-loyalty-last"
                  autoComplete="family-name"
                  value={profile.LastName}
                  maxLength={NAME_MAX}
                  onChange={(e) => updateProfile("LastName", e.target.value)}
                  placeholder="Last name"
                  className="be-loyalty-input"
                />
                {fieldError("LastName")}
              </div>
              <div className="be-loyalty-form-group">
                <label htmlFor="be-loyalty-mobile">Mobile Number *</label>
                <div className="be-loyalty-phone">
                  <span className="be-loyalty-phone-prefix">+91</span>
                  <input
                    id="be-loyalty-mobile"
                    type="tel"
                    inputMode="numeric"
                    value={profile.MobileNo}
                    maxLength={10}
                    readOnly={otpMethod === "mobile"}
                    onChange={(e) => updateProfile("MobileNo", e.target.value.replace(/\D/g, "").slice(0, 10))}
                    placeholder="10-digit mobile number"
                    className="be-loyalty-input"
                  />
                </div>
                {fieldError("MobileNo")}
              </div>
              <div className="be-loyalty-form-group">
                <label htmlFor="be-loyalty-email">Email Address *</label>
                <input
                  id="be-loyalty-email"
                  type="email"
                  value={profile.EmailId}
                  maxLength={EMAIL_MAX}
                  readOnly={otpMethod === "email"}
                  onChange={(e) => updateProfile("EmailId", e.target.value.replace(/\s/g, ""))}
                  placeholder="you@example.com"
                  className="be-loyalty-input"
                />
                {fieldError("EmailId")}
              </div>
              <div className="be-loyalty-form-group">
                <label htmlFor="be-loyalty-state">State *</label>
                <select
                  id="be-loyalty-state"
                  value={profile.StateCode}
                  onChange={(e) => updateProfile("StateCode", e.target.value)}
                  className="be-loyalty-input"
                >
                  <option value="">Select state</option>
                  {INDIAN_STATES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
                {fieldError("StateCode")}
              </div>
              <div className="be-loyalty-form-group">
                <label htmlFor="be-loyalty-city">City *</label>
                <input
                  id="be-loyalty-city"
                  autoComplete="address-level2"
                  value={profile.City}
                  maxLength={NAME_MAX}
                  onChange={(e) => updateProfile("City", e.target.value)}
                  placeholder="City"
                  className="be-loyalty-input"
                />
                {fieldError("City")}
              </div>
            </div>
            <label className="be-loyalty-checkbox">
              <input
                type="checkbox"
                checked={profileAgree}
                onChange={(e) => {
                  setProfileAgree(e.target.checked);
                  if (error) setError("");
                }}
              />
              <span>{agreementText}</span>
            </label>
            <button type="submit" className="be-loyalty-submit-btn" disabled={busy}>
              {busy ? "Saving..." : "Join & Unlock Rate"}
            </button>
          </form>
        )}

        {!busy && (
          <div className="be-loyalty-footer">
            <button
              type="button"
              onClick={() => {
                onDeclineStandardRate?.();
                handleClose();
              }}
              className="be-loyalty-cancel-link"
            >
              No thanks, book Standard Rate
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
