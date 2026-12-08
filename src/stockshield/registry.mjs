/**
 * StockShield official Base tokenized-stock identity registry.
 *
 * This is a versioned snapshot of Base's public verified-assets directory.
 * Contract address is the identity key; ticker/name are never sufficient.
 * Read-only metadata only: this module does not make RPC calls or label unknown
 * contracts as malicious.
 */

export const STOCKSHIELD_REGISTRY_SOURCE = "https://www.base.org/assets";
export const STOCKSHIELD_REGISTRY_RETRIEVED_AT = "2026-12-06T00:00:00Z";
export const STOCKSHIELD_CHAIN_ID = "8453";

const OFFICIAL_STOCKS = [
  { symbol: "NVDAc", underlyingSymbol: "NVDA", name: "NVIDIA", contractAddress: "0xb20000000000000000000078ee7ce2fE4908108C" },
  { symbol: "METAc", underlyingSymbol: "META", name: "Meta", contractAddress: "0xb2000000000000000000008bC8786B856E61707C" },
  { symbol: "AAPLc", underlyingSymbol: "AAPL", name: "Apple", contractAddress: "0xb200000000000000000000C2e324d24d7eEcd1fb" },
  { symbol: "GOOGLc", underlyingSymbol: "GOOGL", name: "Alphabet", contractAddress: "0xb2000000000000000000002D0BA3164cc74f58B7" },
  { symbol: "AMZNc", underlyingSymbol: "AMZN", name: "Amazon", contractAddress: "0xb200000000000000000000d9192b6B456483C2E8" },
  { symbol: "MSFTc", underlyingSymbol: "MSFT", name: "Microsoft", contractAddress: "0xB200000000000000000000Ab99cFa739E253872B" },
  { symbol: "MSTRc", underlyingSymbol: "MSTR", name: "Strategy", contractAddress: "0xb2000000000000000000004884b426556b92883d" },
  { symbol: "SNDKc", underlyingSymbol: "SNDK", name: "SanDisk", contractAddress: "0xb200000000000000000000397293Cb8cda9a10c5" },
  { symbol: "SPCXc", underlyingSymbol: "SPCX", name: "SpaceX", contractAddress: "0xb2000000000000000000007b9fcbd005511aCBd5" },
  { symbol: "TSLAc", underlyingSymbol: "TSLA", name: "Tesla", contractAddress: "0xb2000000000000000000001e800a7f5189430cD0" }
];

const byAddress = new Map(OFFICIAL_STOCKS.map(stock => [stock.contractAddress.toLowerCase(), stock]));
const bySymbol = new Map(OFFICIAL_STOCKS.map(stock => [stock.symbol.toLowerCase(), stock]));

function validAddress(value) {
  return typeof value === "string" && /^0x[0-9a-fA-F]{40}$/.test(value);
}

function normalizeObserved(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function listOfficialBaseStocks() {
  return OFFICIAL_STOCKS.map(stock => ({ ...stock, chainId: STOCKSHIELD_CHAIN_ID }));
}

export function getOfficialBaseStockByAddress(contractAddress) {
  if (!validAddress(contractAddress)) return null;
  const stock = byAddress.get(contractAddress.toLowerCase());
  return stock ? { ...stock, chainId: STOCKSHIELD_CHAIN_ID } : null;
}

export function getOfficialBaseStockBySymbol(symbol) {
  if (typeof symbol !== "string" || !symbol.trim()) return null;
  const stock = bySymbol.get(symbol.trim().toLowerCase());
  return stock ? { ...stock, chainId: STOCKSHIELD_CHAIN_ID } : null;
}

/**
 * Evaluate identity using an on-chain observed symbol/name supplied by the
 * caller. An unlisted address is never upgraded to VERIFIED by metadata.
 */
export function assessStockAuthenticity({ chainId = STOCKSHIELD_CHAIN_ID, contractAddress, observedSymbol, observedName } = {}) {
  const checks = [];
  if (String(chainId) !== STOCKSHIELD_CHAIN_ID) {
    return {
      status: "UNVERIFIED",
      reasonCodes: ["UNSUPPORTED_CHAIN"],
      message: "Stock authenticity is only checked against the official Base Mainnet registry.",
      officialStock: null,
      checks: [{ id: "chain", status: "fail", detail: "Expected Base Mainnet chain ID 8453." }]
    };
  }

  if (!validAddress(contractAddress)) {
    return {
      status: "UNVERIFIED",
      reasonCodes: ["INVALID_CONTRACT_ADDRESS"],
      message: "A valid EVM contract address is required.",
      officialStock: null,
      checks: [{ id: "contract_address", status: "fail", detail: "Contract address is missing or malformed." }]
    };
  }

  const officialStock = byAddress.get(contractAddress.toLowerCase()) || null;
  const symbol = normalizeObserved(observedSymbol);
  const name = normalizeObserved(observedName);
  const symbolMatch = officialStock ? (!symbol || symbol === officialStock.symbol.toLowerCase()) : bySymbol.get(symbol);
  const reasonCodes = [];

  checks.push({
    id: "official_contract_address",
    status: officialStock ? "pass" : "fail",
    detail: officialStock
      ? "Contract address exactly matches the official Base verified-assets registry."
      : "Contract address is not present in the official Base verified-assets registry."
  });

  if (!officialStock) {
    const tickerMatch = bySymbol.get(symbol);
    if (tickerMatch) {
      reasonCodes.push("OFFICIAL_TICKER_ADDRESS_MISMATCH");
      checks.push({
        id: "ticker_impersonation",
        status: "fail",
        detail: "Observed ticker matches an official stock, but the contract address does not."
      });
      return {
        status: "SUSPICIOUS",
        reasonCodes,
        message: "Possible tokenized-stock impersonation: the ticker matches an official stock but the contract address does not.",
        officialStock: null,
        claimedOfficialStock: { ...tickerMatch, chainId: STOCKSHIELD_CHAIN_ID },
        checks
      };
    }

    return {
      status: "UNVERIFIED",
      reasonCodes: ["CONTRACT_NOT_IN_OFFICIAL_REGISTRY"],
      message: "This contract is not listed in the official Base verified-assets registry. This alone does not prove it is malicious.",
      officialStock: null,
      checks
    };
  }

  if (symbol && symbol !== officialStock.symbol.toLowerCase()) {
    reasonCodes.push("OFFICIAL_CONTRACT_SYMBOL_MISMATCH");
    checks.push({ id: "observed_symbol", status: "fail", detail: "Observed symbol differs from the official registry entry." });
    return {
      status: "SUSPICIOUS",
      reasonCodes,
      message: "The official contract address was found, but its observed symbol differs from the registry snapshot.",
      officialStock: { ...officialStock, chainId: STOCKSHIELD_CHAIN_ID },
      checks
    };
  }

  checks.push({
    id: "observed_symbol",
    status: symbol ? "pass" : "unknown",
    detail: symbol ? "Observed symbol matches the official registry." : "Observed symbol was not supplied; on-chain metadata validation remains pending."
  });

  if (name && name !== officialStock.name.toLowerCase()) {
    reasonCodes.push("OFFICIAL_CONTRACT_NAME_MISMATCH");
    checks.push({ id: "observed_name", status: "fail", detail: "Observed name differs from the official registry entry." });
    return {
      status: "SUSPICIOUS",
      reasonCodes,
      message: "The official contract address was found, but its observed name differs from the registry snapshot.",
      officialStock: { ...officialStock, chainId: STOCKSHIELD_CHAIN_ID },
      checks
    };
  }

  checks.push({
    id: "observed_name",
    status: name ? "pass" : "unknown",
    detail: name ? "Observed name matches the official registry." : "Observed name was not supplied; on-chain metadata validation remains pending."
  });

  return {
    status: "VERIFIED",
    reasonCodes: [],
    message: "Contract address matches the official Base verified-assets registry.",
    officialStock: { ...officialStock, chainId: STOCKSHIELD_CHAIN_ID },
    checks
  };
}
