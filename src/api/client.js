import axios from "axios";
import { requireConfig } from "../config/configContext.js";
import { signedHeaders } from "../utils/signature.js";

/**
 * Proxy mode (config.proxyUrl, e.g. "/api/be-proxy"): every STAAH / CMS / members call goes to the
 * host app's own same-origin server route instead of the upstream host, and that route adds the
 * secrets (STAAH signature, x-api-key, dbKey, members login, partner key) server-side. The browser
 * then never holds a secret or an upstream URL. Unset (default) keeps the direct calls, unchanged.
 * See README "Proxy mode" for the routes the host app must serve.
 */
export function proxyBase(config) {
  const url = config?.proxyUrl;
  return url ? String(url).replace(/\/+$/, "") : "";
}

export function createRateSearchClient(config) {
  if (proxyBase(config)) {
    return axios.create({
      headers: { "Content-Type": "application/json" },
      timeout: 15000,
    });
  }
  const apiKey = requireConfig(config, "apiKeyGetRate", "room/rate search");
  return axios.create({
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
    },
    timeout: 15000,
  });
}

/**
 * Faithfully mirrors a real (if narrow) quirk of Amritara's STAAH signing:
 * the signature is NOT computed over the request body — it's computed over
 * a single identifying value (the property id, or the respTokenKey for
 * verify-token), confirmed at every real call site (Filterbar.js ~1562-1566
 * respTokenKey, ~1657-1661 propertyId, ~2022-2026 selectedPropertyId;
 * Flatpicker.js ~162 propertyId). `signaturePayload` must be that raw value
 * (e.g. `String(propertyId)`) — callers in rates.js supply it explicitly per
 * endpoint rather than this function guessing it from the body.
 *
 * Proxy mode: POSTs `{ method, body, signaturePayload }` to `${proxyUrl}/staah${path}`; the
 * server route signs `signaturePayload` with the secret, fills in `keyData`, and forwards `body`.
 */
export async function staahSignedRequest(
  config,
  path,
  body,
  { method = "POST", signaturePayload } = {},
) {
  const proxy = proxyBase(config);
  let res;
  if (proxy) {
    res = await fetch(`${proxy}/staah${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        method,
        body: method === "GET" ? undefined : body ?? {},
        signaturePayload,
      }),
    });
  } else {
    const staahBaseUrl = requireConfig(config, "staahBaseUrl", "STAAH API calls");
    const secret = requireConfig(
      config,
      "staahSignatureSecret",
      "STAAH API calls",
    );
    const headers = await signedHeaders(signaturePayload, secret);

    res = await fetch(`${staahBaseUrl}${path}`, {
      method,
      headers,
      body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
    });
  }

  if (!res.ok) {
    const err = new Error(`STAAH request failed: ${path} (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

// Which proxy route serves each CMS base: cmsRoomRatesBaseUrl → /rates, cmsBaseUrl → /cms.
function cmsProxyBase(config, key) {
  const proxy = proxyBase(config);
  if (!proxy) return "";
  return `${proxy}/${key === "cmsRoomRatesBaseUrl" ? "rates" : "cms"}`;
}

/** Base URL for a CMS call: the proxy route in proxy mode, else config[key] (required). */
export function cmsBaseFor(config, key, feature = "CMS request") {
  return cmsProxyBase(config, key) || requireConfig(config, key, feature);
}

/** Same as cmsBaseFor, but "" (not a throw) when the CMS base isn't configured. */
export function optionalCmsBaseFor(config, key) {
  return cmsProxyBase(config, key) || config?.[key] || "";
}

export async function cmsGet(config, key, path) {
  const base = cmsBaseFor(config, key, `CMS request ${path}`);
  const res = await fetch(`${base}${path}`);
  if (!res.ok) {
    const err = new Error(`CMS request failed: ${path} (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

export async function cmsPost(config, key, path, body) {
  const base = cmsBaseFor(config, key, `CMS request ${path}`);
  const res = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  if (!res.ok) {
    const err = new Error(`CMS request failed: ${path} (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

/**
 * The `keyData` ("dbKey=…") sent with STAAH calls. In proxy mode it's "" and the server route fills
 * in the real value, so the browser never sees it. `required` throws when tokenDbKey is missing
 * (direct mode only), matching the call sites that always required it.
 */
export function dbKeyData(config, { required = false, feature = "STAAH API calls" } = {}) {
  if (proxyBase(config)) return "";
  if (required) return `dbKey=${requireConfig(config, "tokenDbKey", feature)}`;
  return config?.tokenDbKey ? `dbKey=${config.tokenDbKey}` : "";
}
