import { createContext, useContext } from "react";

export const ConfigContext = createContext(null);

export function useConfig() {
  const config = useContext(ConfigContext);
  if (!config) {
    throw new Error(
      "useConfig() was called outside of a <BookingEngineProvider>. Wrap your app with <BookingEngineProvider config={{...}}> from 'booking-engine-new/config'.",
    );
  }
  return config;
}

// Many config flags (enablePayNow, enableAddOns, hideAddOnsUI, enableEarlyCheckin, ...) are either a
// plain boolean for every hotel, or a function of the search's current property/dates to decide per
// hotel. This resolves either shape to its raw value — callers still do their own `=== true` /
// `!== false` comparison, since different flags default differently when unset.
export function resolveHotelFlag(flag, args) {
  return typeof flag === "function" ? flag(args || {}) : flag;
}

export function requireConfig(config, key, feature) {
  if (config[key] === undefined || config[key] === null || config[key] === "") {
    throw new Error(
      `BookingEngineProvider config.${key} is required for ${feature}. Pass it via <BookingEngineProvider config={{ ${key}: "..." }}>.`,
    );
  }
  return config[key];
}
