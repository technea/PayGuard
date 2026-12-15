function issuerNameFromDescription(description) {
  if (typeof description !== "string") return null;
  const match = description.match(/\bissued by\s+(.+?)(?=\s+in the\b|[.\n]|$)/i);
  return match?.[1]?.trim() || null;
}

export function buildStockShieldRegistryFallback(directory, backendStatus, marketDirectory = null) {
  const tokens = Array.isArray(directory?.tokens) ? directory.tokens : [];
  const providerStocks = Array.isArray(marketDirectory?.stocks) ? marketDirectory.stocks : [];
  const marketByAddress = new Map(
    providerStocks
      .filter((stock) => stock && typeof stock.address === "string" && /^0x[a-fA-F0-9]{40}$/.test(stock.address))
      .map((stock) => [stock.address.toLowerCase(), stock])
  );
  // The fallback must mirror the backend active-market universe: only exact
  // Coinbase contract-address matches from the market directory are included.
  const matchedTokens = tokens.filter((token) =>
    token && typeof token.contract_address === "string" &&
    /^0x[a-fA-F0-9]{40}$/.test(token.contract_address) &&
    marketByAddress.has(token.contract_address.toLowerCase())
  );
  const stocks = matchedTokens.map((token) => {
    const nav = Number(token.nav_price);
    const hasNav = Number.isFinite(nav) && nav > 0;
    const market = marketByAddress.get(token.contract_address.toLowerCase());
    const hasReportedNumber = (value) => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
    const price = hasReportedNumber(market?.dexPriceUsd) ? Number(market.dexPriceUsd) : null;
    const liquidity = hasReportedNumber(market?.liquidityUsd) ? Number(market.liquidityUsd) : null;
    const change24h = hasReportedNumber(market?.dexChange24hPct) ? Number(market.dexChange24hPct) : null;
    const volume24h = hasReportedNumber(market?.volume24hUsd) ? Number(market.volume24hUsd) : null;
    const hasPrice = price !== null && price > 0;
    const hasPositiveLiquidity = liquidity !== null && liquidity > 0;
    const marketStatus = hasPrice ? "LIVE_PRICE_AVAILABLE"
      : hasPositiveLiquidity ? "LIQUIDITY_AVAILABLE"
      : liquidity === 0 ? "ZERO_LIQUIDITY_REPORTED"
      : "UNVERIFIED";
    return {
      symbol: token.symbol,
      name: token.name,
      underlying_ticker: token.underlying_ticker || token.underlying_symbol || null,
      contract_address: token.contract_address,
      decimals: token.decimals ?? null,
      issuer_reference: "COINBASE_DIRECTORY_MATCH",
      issuer_reference_freshness: "FRESH",
      issuer_name: issuerNameFromDescription(token.description),
      issuer_reference_name: "Coinbase Tokenized Stocks reference directory",
      reference_data_source: "COINBASE_TOKENIZED_STOCKS_API",
      coinbase_api_exact_match: true,
      reference_price_usd: hasNav ? nav : null,
      reference_price_updated_at: typeof token.nav_price_updated_at === "string" ? token.nav_price_updated_at : null,
      reference_price_status: hasNav ? "REFERENCE_AVAILABLE" : "NOT_REPORTED",
      reference_price_source: hasNav ? "Coinbase Tokenized Stocks API (Chainlink-based NAV)" : null,
      market_directory_source: "BStocks public market API",
      market_directory_provider_claim_only: true,
      market: {
        status: marketStatus,
        token_address: token.contract_address,
        chain_id: 8453,
        price_usd: hasPrice ? price : null,
        observed_price_usd: hasPrice ? price : null,
        price_change_24h_pct: change24h,
        volume_24h_usd: volume24h,
        price_source: hasPrice ? "BStocks public market API" : null,
        liquidity: {
          status: hasPositiveLiquidity ? "LIQUIDITY_REPORTED" : liquidity === 0 ? "ZERO_LIQUIDITY_REPORTED" : "UNVERIFIED",
          reported_total_liquidity_usd: liquidity,
          eligible_total_liquidity_usd: null,
          pool_count: Array.isArray(market?.pools) ? market.pools.length : null,
          source: liquidity !== null ? "BStocks public market API" : null,
          observation_timestamp: marketDirectory?.checked_at || null,
          provider_claim_only: true,
        },
        evidence: ["EXACT_ADDRESS_MATCH_BSTOCKS_MARKET_DATA"],
        provider: "BStocks public market API",
        provider_claim_only: true,
        advisory_only: true,
      },
    };
  });
  const livePriceCount = stocks.filter((stock) => stock.market.price_usd !== null).length;
  const liquidityCount = stocks.filter((stock) => stock.market.liquidity.reported_total_liquidity_usd !== null).length;
  const hasMarketData = livePriceCount > 0 || liquidityCount > 0;
  return {
    status: hasMarketData ? "PARTIAL" : "UNVERIFIED",
    source: hasMarketData ? "Coinbase Tokenized Stocks API + BStocks public market API" : "Coinbase Tokenized Stocks API + active-market fallback",
    chain_id: 8453,
    count: stocks.length,
    directory_total: tokens.length,
    market_directory_status: marketDirectory && Array.isArray(marketDirectory.stocks) ? "AVAILABLE" : "UNAVAILABLE",
    market_directory_source: "BStocks public market API (independent provider; exact Coinbase contract-address join)",
    market_directory_provider_count: providerStocks.length,
    market_directory_matched_count: stocks.length,
    stocks,
    market_data_status: hasMarketData ? "PARTIAL" : "UNVERIFIED",
    market_data_summary: {
      total: stocks.length,
      live_price_available: livePriceCount,
      liquidity_available: liquidityCount,
      unverified: stocks.length - Math.max(livePriceCount, liquidityCount),
    },
    checked_at: marketDirectory?.checked_at || directory?.checked_at || new Date().toISOString(),
    evidence: ["COINBASE_DIRECTORY_REFERENCE_READ", ...(stocks.length ? ["BSTOCKS_MARKET_REFERENCE_READ"] : []), "STOCKSHIELD_BACKEND_UNAVAILABLE"],
    backend_status: backendStatus,
    warning: hasMarketData
      ? "The StockShield market backend is unavailable. Exact-address BStocks observations are shown where returned; missing values remain unavailable. BStocks is an independent provider, not the official Base Markets or Coinbase API."
      : "The StockShield market backend or active-market provider is unavailable. No unverified registry-only assets are added to the active market directory.",
    advisory_only: true,
  };
}
