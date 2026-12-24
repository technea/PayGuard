import { createPrivateKey, randomUUID, sign as cryptoSign } from "node:crypto";
import net from "node:net";

const HOST = "api.developer.coinbase.com";
const BASE_URL = "https://api.developer.coinbase.com";
const ADDRESS = /^0x[a-fA-F0-9]{40}$/;
const COUNTRY = /^[A-Z]{2}$/;
const CURRENCY = /^[A-Z0-9]{3,12}$/;
const METHOD = /^[A-Z0-9_]{2,40}$/;
const MAX_BYTES = 256 * 1024;
const MAX_FIAT = 5000;

const b64url = value => Buffer.from(value).toString("base64url");
const cleanError = value => String(value || "Coinbase Onramp request failed.")
  .replace(/[\r\n\t]+/g, " ")
  .replace(/(api[-_ ]?key|authorization|bearer)\s*[:=]?\s*[^\s,;]+/gi, "$1=[REDACTED]")
  .slice(0, 240);

function diagnosticError(stage, code, details = {}) {
  const error = new TypeError(code);
  error.name = "CoinbaseJwtDiagnosticError";
  error.code = code;
  error.stage = stage;
  error.keyFormat = details.keyFormat || "unknown";
  if (Number.isInteger(details.decodedLength)) error.decodedLength = details.decodedLength;
  return error;
}

// Coinbase CDP secret formats: Ed25519 (Base64 32-byte seed or 64-byte seed+public key,
// or PKCS8 PEM) and P-256 EC PEM. Base64 whitespace is ignored like Coinbase's maintained client.
function loadSigningKey(secret) {
  if (/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(secret)) {
    let key;
    try {
      key = createPrivateKey(secret);
    } catch {
      throw diagnosticError("pem_import", "CDP_PEM_IMPORT_FAILED", { keyFormat: "PEM" });
    }
    if (key.asymmetricKeyType === "ed25519") return { algorithm: "EdDSA", key, keyFormat: "PEM" };
    if (key.asymmetricKeyType === "ec" && key.asymmetricKeyDetails?.namedCurve === "prime256v1") {
      return { algorithm: "ES256", key, keyFormat: "PEM" };
    }
    throw diagnosticError("key_type", "CDP_UNSUPPORTED_PEM_KEY_TYPE", { keyFormat: "PEM" });
  }

  const compact = String(secret).replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(compact)) {
    throw diagnosticError("base64_validation", "CDP_BASE64_FORMAT_INVALID", { keyFormat: "BASE64" });
  }

  const standard = compact.replace(/-/g, "+").replace(/_/g, "/");
  const unpadded = standard.replace(/=+$/, "");
  if (unpadded.length % 4 === 1) {
    throw diagnosticError("base64_validation", "CDP_BASE64_FORMAT_INVALID", { keyFormat: "BASE64" });
  }

  const raw = Buffer.from(unpadded, "base64");
  const canonical = raw.toString("base64").replace(/=+$/, "");
  const expectedPadding = raw.toString("base64").length - canonical.length;
  const suppliedPadding = standard.length - unpadded.length;
  if (canonical !== unpadded || (suppliedPadding !== 0 && suppliedPadding !== expectedPadding)) {
    throw diagnosticError("base64_validation", "CDP_BASE64_FORMAT_INVALID", { keyFormat: "BASE64" });
  }

  if (raw.length !== 32 && raw.length !== 64) {
    throw diagnosticError("key_length", "CDP_ED25519_KEY_LENGTH_INVALID", {
      keyFormat: "BASE64",
      decodedLength: raw.length
    });
  }

  const pkcs8Prefix = Buffer.from("302e020100300506032b657004220420", "hex");
  let key;
  try {
    key = createPrivateKey({
      key: Buffer.concat([pkcs8Prefix, raw.subarray(0, 32)]),
      format: "der",
      type: "pkcs8"
    });
  } catch {
    throw diagnosticError("raw_key_import", "CDP_ED25519_KEY_IMPORT_FAILED", {
      keyFormat: "BASE64",
      decodedLength: raw.length
    });
  }
  return { algorithm: "EdDSA", key, keyFormat: "BASE64", decodedLength: raw.length };
}

export function generateCoinbaseJwt({ apiKeyId, apiKeySecret, requestMethod, requestPath, expiresIn = 120, now = () => Date.now() }) {
  if (!apiKeyId || !apiKeySecret || !requestMethod || !requestPath) {
    throw diagnosticError("input_validation", "CDP_JWT_INPUT_MISSING");
  }
  const secret = String(apiKeySecret).replace(/\\n/g, "\n").trim();
  const { algorithm, key, keyFormat, decodedLength } = loadSigningKey(secret);
  const issuedAt = Math.floor(now() / 1000);
  const header = { alg: algorithm, typ: "JWT", kid: apiKeyId, nonce: randomUUID().replace(/-/g, "") };
  const payload = {
    sub: apiKeyId,
    iss: "cdp",
    aud: ["cdp_service"],
    nbf: issuedAt,
    exp: issuedAt + Math.min(Math.max(Number(expiresIn) || 120, 30), 120),
    uri: String(requestMethod).toUpperCase() + " " + HOST + requestPath
  };
  const unsigned = b64url(JSON.stringify(header)) + "." + b64url(JSON.stringify(payload));
  let signature;
  try {
    signature = algorithm === "EdDSA"
      ? cryptoSign(null, Buffer.from(unsigned), key)
      : cryptoSign("sha256", Buffer.from(unsigned), { key, dsaEncoding: "ieee-p1363" });
  } catch {
    throw diagnosticError("jwt_signing", "CDP_JWT_SIGN_FAILED", { keyFormat, decodedLength });
  }
  return unsigned + "." + signature.toString("base64url");
}

function money(value) {
  return value && typeof value.value === "string" && typeof value.currency === "string"
    ? { value: value.value, currency: value.currency } : null;
}

function countriesFrom(payload) {
  return (Array.isArray(payload?.countries) ? payload.countries : [])
    .filter(item => COUNTRY.test(String(item?.id || "").toUpperCase()))
    .map(item => ({
      id: String(item.id).toUpperCase(),
      paymentMethods: (Array.isArray(item.payment_methods) ? item.payment_methods : [])
        .map(m => String(m?.id || "").toUpperCase()).filter(x => METHOD.test(x)),
      subdivisions: (Array.isArray(item.subdivisions) ? item.subdivisions : [])
        .filter(x => typeof x === "string" && x.length <= 8)
    })).sort((a,b) => a.id.localeCompare(b.id));
}

function optionsFrom(payload) {
  const currencies = (Array.isArray(payload?.payment_currencies) ? payload.payment_currencies : [])
    .filter(x => CURRENCY.test(String(x?.id || "").toUpperCase()))
    .map(x => ({
      id: String(x.id).toUpperCase(),
      limits: (Array.isArray(x.limits) ? x.limits : []).map(l => ({
        id: String(l?.id || "UNSPECIFIED").toUpperCase(),
        min: typeof l?.min === "string" ? l.min : null,
        max: typeof l?.max === "string" ? l.max : null
      }))
    }));
  const baseUsdcAvailable = (Array.isArray(payload?.purchase_currencies) ? payload.purchase_currencies : []).some(asset =>
    String(asset?.symbol || asset?.id || "").toUpperCase() === "USDC" &&
    (Array.isArray(asset?.networks) ? asset.networks : []).some(n =>
      String(n?.name || "").toLowerCase() === "base" ||
      String(n?.display_name || "").toLowerCase() === "base" ||
      Number(n?.chain_id) === 8453
    )
  );
  return { paymentCurrencies: currencies, baseUsdcAvailable };
}

function response(statusCode, body) { return { statusCode, body }; }

export function createCoinbaseOnrampService({
  env = process.env, fetchImpl = globalThis.fetch, now = () => Date.now(),
  jwtGenerator = generateCoinbaseJwt, timeoutMs = 10000
} = {}) {
  async function request(method, path, body) {
    // Accept both PayGuard's canonical names and Coinbase CDP JSON field names.
    // Canonical variables take precedence when both are configured.
    const keyId = String(env?.CDP_API_KEY_ID || env?.id || "").trim();
    const keySecret = String(env?.CDP_API_KEY_SECRET || env?.privateKey || "").trim();
    if (!keyId || !keySecret) return { ok:false, statusCode:503, error:"Coinbase Onramp is not configured. Add CDP_API_KEY_ID and CDP_API_KEY_SECRET as server-only environment variables." };
    let jwt;
    try {
      jwt = await jwtGenerator({ apiKeyId:keyId, apiKeySecret:keySecret, requestMethod:method, requestPath:path, now });
    } catch (error) {
      const stage = ["input_validation", "pem_import", "key_type", "base64_validation", "key_length", "raw_key_import", "jwt_signing"].includes(error?.stage)
        ? error.stage : "jwt_generator";
      const errorCode = typeof error?.code === "string" && /^CDP_[A-Z0-9_]{1,72}$/.test(error.code)
        ? error.code : "CDP_JWT_INIT_FAILED";
      const keyFormat = ["PEM", "BASE64"].includes(error?.keyFormat) ? error.keyFormat : "unknown";
      const rawSecret = String(env?.CDP_API_KEY_SECRET || env?.privateKey || "");
      console.error("[PayGuard CDP] JWT initialization failed", JSON.stringify({
        event: "coinbase_cdp_jwt_init_failed",
        stage,
        errorCode,
        errorName: typeof error?.name === "string" && /^[A-Za-z0-9_]{1,60}$/.test(error.name) ? error.name : "Error",
        keyFormat,
        keyIdPresent: Boolean(keyId),
        secretPresent: Boolean(keySecret),
        secretLength: rawSecret.length,
        secretWhitespacePresent: /\s/.test(rawSecret),
        decodedLength: Number.isInteger(error?.decodedLength) ? error.decodedLength : null
      }));
      return { ok:false, statusCode:503, error:"Coinbase CDP authentication could not be initialized. Check the server Secret API Key." };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(BASE_URL + path, {
        method,
        headers: { authorization:"Bearer "+jwt, accept:"application/json", ...(body ? {"content-type":"application/json"} : {}) },
        ...(body ? { body:JSON.stringify(body) } : {}),
        cache:"no-store", redirect:"error", signal:controller.signal
      });
      const length = Number(res.headers?.get?.("content-length") || 0);
      if (length > MAX_BYTES) return { ok:false, statusCode:502, error:"Coinbase Onramp response exceeded the size limit." };
      const raw = await res.text();
      if (raw.length > MAX_BYTES) return { ok:false, statusCode:502, error:"Coinbase Onramp response exceeded the size limit." };
      let data;
      try { data = JSON.parse(raw); } catch { return { ok:false, statusCode:502, error:"Coinbase Onramp returned invalid JSON." }; }
      if (!res.ok) {
        const rawCode = data?.code ?? data?.errorCode ?? data?.error?.code;
        const providerErrorCode = (typeof rawCode === "string" || typeof rawCode === "number") &&
          /^[A-Za-z0-9_.:-]{1,100}$/.test(String(rawCode)) ? String(rawCode) : null;
        const rawRequestId = res.headers?.get?.("x-request-id") || res.headers?.get?.("cb-request-id");
        const providerRequestId = typeof rawRequestId === "string" && /^[A-Za-z0-9_.:-]{1,128}$/.test(rawRequestId)
          ? rawRequestId : null;
        console.error("[PayGuard CDP] provider rejected request", JSON.stringify({
          event: "coinbase_cdp_provider_rejected",
          stage: [401, 403].includes(res.status) ? "provider_authentication" : "provider_response",
          providerStatus: res.status,
          providerErrorCode,
          providerRequestId
        }));
        return {
          ok:false, statusCode:[400,422].includes(res.status)?422:[401,403].includes(res.status)?502:503,
          providerStatus:res.status, error:cleanError(data?.message || data?.error)
        };
      }
      return { ok:true, statusCode:200, data };
    } catch (error) {
      console.error("[PayGuard CDP] provider request failed", JSON.stringify({
        event: "coinbase_cdp_request_failed",
        stage: error?.name === "AbortError" ? "provider_timeout" : "provider_network",
        errorName: typeof error?.name === "string" && /^[A-Za-z0-9_]{1,60}$/.test(error.name) ? error.name : "Error"
      }));
      return { ok:false, statusCode:503, error:error?.name === "AbortError" ? "Coinbase Onramp request timed out." : "Coinbase Onramp could not be reached." };
    } finally { clearTimeout(timer); }
  }

  async function loadConfig() {
    const r = await request("GET", "/onramp/v1/buy/config");
    return r.ok
      ? response(200, { status:"AVAILABLE", countries:countriesFrom(r.data), checkedAt:new Date(now()).toISOString() })
      : response(r.statusCode, { status:"UNAVAILABLE", error:r.error });
  }

  async function loadOptions({ country, subdivision } = {}) {
    const code = String(country || "").trim().toUpperCase();
    if (!COUNTRY.test(code)) return response(400, { status:"INVALID_INPUT", error:"A two-letter country code is required." });
    const query = new URLSearchParams({ country:code, networks:"base" });
    if (typeof subdivision === "string" && subdivision.trim()) query.set("subdivision", subdivision.trim());
    const r = await request("GET", "/onramp/v1/buy/options?"+query.toString());
    return r.ok
      ? response(200, { status:"AVAILABLE", country:code, ...optionsFrom(r.data), checkedAt:new Date(now()).toISOString() })
      : response(r.statusCode, { status:"UNAVAILABLE", error:r.error });
  }

  async function createQuote(input = {}, { clientIp } = {}) {
    const country = String(input.country || "").trim().toUpperCase();
    const paymentAmount = String(input.paymentAmount ?? "").trim();
    const paymentCurrency = String(input.paymentCurrency || "").trim().toUpperCase();
    const paymentMethod = String(input.paymentMethod || "").trim().toUpperCase();
    const destinationAddress = String(input.destinationAddress || "").trim();
    const subdivision = String(input.subdivision || "").trim().toUpperCase();
    const amount = /^(?:0|[1-9]\d{0,4})(?:\.\d{1,2})?$/.test(paymentAmount) ? Number(paymentAmount) : NaN;
    if (!COUNTRY.test(country) || !Number.isFinite(amount) || amount <= 0 || amount > MAX_FIAT ||
        !CURRENCY.test(paymentCurrency) || !METHOD.test(paymentMethod) || !ADDRESS.test(destinationAddress) ||
        (input.chainId !== undefined && Number(input.chainId) !== 8453)) {
      return response(400, { status:"INVALID_INPUT", error:"Provide valid country, fiat amount/currency, payment method and connected Base Mainnet wallet (8453)." });
    }
    if (typeof clientIp !== "string" || net.isIP(clientIp) === 0) return response(400, { status:"INVALID_CLIENT_IP", error:"Trusted client IP is required for an Onramp quote." });

    const [configResult, optionsResult] = await Promise.all([request("GET","/onramp/v1/buy/config"),loadOptions({country,subdivision})]);
    if (!configResult.ok) return response(configResult.statusCode,{status:"UNAVAILABLE",error:configResult.error});
    if (optionsResult.statusCode !== 200 || optionsResult.body?.status !== "AVAILABLE") return response(optionsResult.statusCode,optionsResult.body);
    const countryInfo = countriesFrom(configResult.data).find(x=>x.id===country);
    if (!countryInfo) return response(422,{status:"COUNTRY_UNSUPPORTED",error:"Coinbase Onramp does not list this country as supported."});
    if (!countryInfo.paymentMethods.includes(paymentMethod)) return response(422,{status:"PAYMENT_METHOD_UNAVAILABLE",error:"Selected payment method is not available for this country."});
    if (countryInfo.subdivisions.length && (!subdivision || !countryInfo.subdivisions.includes(subdivision))) return response(422,{status:"SUBDIVISION_REQUIRED",error:"Select a valid provider subdivision."});
    if (!optionsResult.body.baseUsdcAvailable) return response(422,{status:"BASE_USDC_UNAVAILABLE",error:"Coinbase does not currently offer USDC on Base for this country."});
    const fiat = optionsResult.body.paymentCurrencies.find(x=>x.id===paymentCurrency);
    if (!fiat) return response(422,{status:"FIAT_CURRENCY_UNAVAILABLE",error:"Selected fiat currency is unavailable."});
    const limit = fiat.limits.find(x=>x.id===paymentMethod) || fiat.limits.find(x=>x.id==="UNSPECIFIED");
    if (!limit) return response(422,{status:"PAYMENT_METHOD_CURRENCY_UNAVAILABLE",error:"No provider limits were returned for this payment method/currency."});
    if ((limit.min !== null && Number.isFinite(Number(limit.min)) && amount < Number(limit.min)) ||
        (limit.max !== null && Number.isFinite(Number(limit.max)) && amount > Number(limit.max))) {
      return response(422,{status:"AMOUNT_OUT_OF_RANGE",error:"Fiat amount is outside Coinbase's current limits.",limits:limit});
    }
    const payload = { country,paymentAmount,paymentCurrency,paymentMethod,purchaseCurrency:"USDC",purchaseNetwork:"base",destinationAddress,clientIp,...(subdivision?{subdivision}:{}) };
    const r = await request("POST","/onramp/v1/buy/quote",payload);
    if (!r.ok) return response(r.statusCode,{status:"UNAVAILABLE",error:r.error,providerStatus:r.providerStatus||null});
    let checkout;
    try { const u = new URL(r.data?.onramp_url); checkout = u.protocol==="https:" && u.hostname==="pay.coinbase.com" ? u.toString() : null; } catch {}
    if (!checkout || typeof r.data?.quote_id !== "string" || !r.data.quote_id) return response(502,{status:"INVALID_PROVIDER_RESPONSE",error:"Coinbase returned an invalid hosted checkout URL or quote ID."});
    return response(200,{
      status:"QUOTE_READY",quoteId:r.data.quote_id,checkoutUrl:checkout,
      purchase:money(r.data.purchase_amount),paymentTotal:money(r.data.payment_total),
      paymentSubtotal:money(r.data.payment_subtotal),coinbaseFee:money(r.data.coinbase_fee),
      networkFee:money(r.data.network_fee),destinationAddress,network:"base",asset:"USDC",
      issuedAt:new Date(now()).toISOString(),expiresAt:null
    });
  }

  return Object.freeze({loadConfig,loadOptions,createQuote});
}

export async function handleCoinbaseOnrampRequest({method,pathname,searchParams,input,clientIp,service}={}) {
  const api=service||createCoinbaseOnrampService();
  if(method==="GET"&&pathname==="/api/coinbase-onramp/config") return api.loadConfig();
  if(method==="GET"&&pathname==="/api/coinbase-onramp/options") return api.loadOptions({country:searchParams?.get?.("country"),subdivision:searchParams?.get?.("subdivision")});
  if(method==="POST"&&pathname==="/api/coinbase-onramp/quote") return api.createQuote(input,{clientIp});
  return response(404,{error:"Coinbase Onramp route not found."});
}
