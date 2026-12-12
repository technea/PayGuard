const API = "https://api.coinbase.com/v1/tokenized-stocks";
const TIMEOUT_MS = 10000;

/** Fetch every live Coinbase tokenized-stock page; never silently truncate at 100. */
export async function listBaseTokenizedStocks({ fetchImpl = fetch, signal } = {}) {
  const tokens = [];
  let pageToken = "";
  const seen = new Set();
  do {
    const url = new URL(API);
    url.searchParams.set("page_size", "500");
    if (pageToken) url.searchParams.set("page_token", pageToken);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
    const abort = () => controller.abort();
    signal?.addEventListener("abort", abort, { once: true });
    try {
      const response = await fetchImpl(url, { headers: { accept: "application/json" }, signal: controller.signal, redirect: "error" });
      if (!response.ok) throw new Error("Coinbase tokenized-stock directory unavailable (" + response.status + ")");
      const data = await response.json();
      if (!Array.isArray(data?.tokens)) throw new Error("Coinbase returned an invalid tokenized-stock directory.");
      tokens.push(...data.tokens.filter(token =>
        token && typeof token.contract_address === "string" &&
        /^0x[a-fA-F0-9]{40}$/.test(token.contract_address) &&
        typeof token.symbol === "string" && typeof token.name === "string"
      ));
      pageToken = typeof data.next_page_token === "string" ? data.next_page_token : "";
      if (pageToken && seen.has(pageToken)) throw new Error("Coinbase directory pagination cursor repeated.");
      if (pageToken) seen.add(pageToken);
      if (tokens.length > 2000) throw new Error("Coinbase directory exceeded the safety limit.");
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abort);
    }
  } while (pageToken);
  const unique = new Map(tokens.map(token => [token.contract_address.toLowerCase(), token]));
  return { status: "AVAILABLE", chain_id: 8453, count: unique.size, source: "Coinbase Tokenized Stocks API", checked_at: new Date().toISOString(), tokens: [...unique.values()] };
}
