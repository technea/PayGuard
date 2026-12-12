const API = "https://basestocks.finance/api/v1/stocks";
const TIMEOUT_MS = 15000;

/** Fetch the public BaseStocks market snapshot; values remain provider-reported. */
export async function listBaseStocksMarket({ fetchImpl = fetch, signal } = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  try {
    const response = await fetchImpl(API, {
      headers: { accept: "application/json", "user-agent": "PayGuard-StockShield/1.0" },
      signal: controller.signal,
      redirect: "error",
    });
    if (!response.ok) throw new Error(`BaseStocks market directory unavailable (${response.status})`);
    const data = await response.json();
    const stocks = data?.data?.stocks;
    if (!Array.isArray(stocks)) throw new Error("BaseStocks returned an invalid market directory.");
    return {
      source: "BStocks public Base market API",
      checked_at: typeof data?.meta?.generatedAt === "number" ? new Date(data.meta.generatedAt).toISOString() : new Date().toISOString(),
      stocks: stocks.filter((stock) =>
        stock && typeof stock.address === "string" && /^0x[a-fA-F0-9]{40}$/.test(stock.address) &&
        (stock.dexPriceUsd === null || typeof stock.dexPriceUsd === "number") &&
        (stock.liquidityUsd === null || typeof stock.liquidityUsd === "number")
      ),
    };
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", abort);
  }
}
