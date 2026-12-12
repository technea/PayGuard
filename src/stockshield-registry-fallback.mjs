export function buildStockShieldRegistryFallback(directory, backendStatus, marketDirectory = null) {
  const marketByAddress = new Map((marketDirectory?.stocks || []).map((stock) => [stock.address.toLowerCase(), stock]));
  const stocks = (Array.isArray(directory?.tokens) ? directory.tokens : []).map((token) => {
    const nav = Number(token.nav_price);
    const hasNav = Number.isFinite(nav) && nav > 0;
    const market = marketByAddress.get(token.contract_address.toLowerCase());
    const hasReportedNumber = (value) => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
    const price = hasReportedNumber(market?.dexPriceUsd) ? Number(market.dexPriceUsd) : null;
    const liquidity = hasReportedNumber(market?.liquidityUsd) ? Number(market.liquidityUsd) : null;
    const change24h = hasReportedNumber(market?.dexChange24hPct) ? Number(market.dexChange24hPct) : null;
    const volume24h = hasReportedNumber(market?.volume24hUsd) ? Number(market.volume24hUsd) : null;
    const hasPrice = price !== null && price > 0;
    const hasLiquidity = liquidity !== null && liquidity >= 0;
    return {
      symbol: token.symbol,
      name: token.name,
      underlying_ticker: token.underlying_ticker || token.underlying_symbol || null,
      contract_address: token.contract_address,
      decimals: token.decimals ?? null,
      issuer_reference: "COINBASE_DIRECTORY_MATCH",
      issuer_reference_freshness: "FRESH",
      issuer_reference_name: "Coinbase Tokenized Stocks reference directory",
      reference_data_source: "COINBASE_TOKENIZED_STOCKS_API",
      coinbase_api_exact_match: true,
      reference_price_usd: hasNav ? nav : null,
      reference_price_updated_at: typeof token.nav_price_updated_at === "string" ? token.nav_price_updated_at : null,
      reference_price_status: hasNav ? "REFERENCE_AVAILABLE" : "NOT_REPORTED",
      reference_price_source: hasNav ? "Coinbase Tokenized Stocks API (Chainlink-based NAV)" : null,
      market: {
        status: hasPrice ? "LIVE_PRICE_AVAILABLE" : "UNVERIFIED",
        token_address: token.contract_address,
        chain_id: 8453,
        price_usd: hasPrice ? price : null,
        observed_price_usd: hasPrice ? price : null,
        price_change_24h_pct: change24h,
        volume_24h_usd: volume24h,
        price_source: hasPrice ? "BStocks public Base market API" : null,
        liquidity: {
          reported_total_liquidity_usd: hasLiquidity ? liquidity : null,
          pool_count: null,
          source: hasLiquidity ? "BStocks public Base market API" : null,
          observation_timestamp: marketDirectory?.checked_at || null,
        },
        evidence: market ? ["EXACT_ADDRESS_MATCH_BSTOCKS_MARKET_DATA"] : ["STOCKSHIELD_BACKEND_UNAVAILABLE_MARKET_OBSERVATION_WITHHELD"],
        advisory_only: true,
      },
    };
  });
  const livePriceCount = stocks.filter((stock) => stock.market.price_usd !== null).length;
  const liquidityCount = stocks.filter((stock) => stock.market.liquidity.reported_total_liquidity_usd !== null).length;
  const hasMarketData = livePriceCount > 0 || liquidityCount > 0;
  return {
    status: hasMarketData ? "PARTIAL" : "UNVERIFIED",
    source: hasMarketData ? "Coinbase Tokenized Stocks API + BStocks public Base market API" : "Coinbase Tokenized Stocks API (registry fallback)",
    chain_id: 8453,
    count: stocks.length,
    stocks,
    market_data_status: hasMarketData ? "PARTIAL" : "UNVERIFIED",
    market_data_summary: { total: stocks.length, live_price_available: livePriceCount, liquidity_available: liquidityCount, unverified: stocks.length - livePriceCount },
    checked_at: marketDirectory?.checked_at || directory?.checked_at || new Date().toISOString(),
    evidence: ["COINBASE_DIRECTORY_REFERENCE_READ", ...(hasMarketData ? ["BSTOCKS_MARKET_REFERENCE_READ"] : []), "STOCKSHIELD_BACKEND_UNAVAILABLE"],
    backend_status: backendStatus,
    warning: hasMarketData
      ? "The StockShield market backend is unavailable. Exact-address BStocks observations are shown where returned; missing values remain unavailable."
      : "The StockShield market backend is unavailable. Registry assets are shown, but price and liquidity observations are withheld rather than estimated.",
    advisory_only: true,
  };
}
