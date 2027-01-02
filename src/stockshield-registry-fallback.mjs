import { liquidityDisplayLabel } from "./stockshield-liquidity-policy.mjs";
function issuerNameFromDescription(description) {
  if (typeof description !== "string") return null;
  const match = description.match(/\bissued by\s+(.+?)(?=\s+in the\b|[.\n]|$)/i);
  return match?.[1]?.trim() || null;
}

function reportedZeroSupply(stock) {
  return stock.supply !== null && stock.supply !== undefined && stock.supply !== "" && Number(stock.supply) === 0;
}

export function buildStockShieldRegistryFallback(directory, backendStatus, marketDirectory = null) {
  const tokens = Array.isArray(directory?.tokens) ? directory.tokens : [];
  const providerStocks = Array.isArray(marketDirectory?.stocks) ? marketDirectory.stocks : [];
  const marketByAddress = new Map(
    providerStocks
      .filter((stock) => stock && typeof stock.address === "string" && /^0x[a-fA-F0-9]{40}$/.test(stock.address))
      .map((stock) => [stock.address.toLowerCase(), stock])
  );
  // Coinbase positive supply determines directory membership.
  // The market feed enriches exact-address matches but never decides which stocks are visible.
  const eligibleTokens = tokens.filter((token) => {
    const supply = Number(token?.total_supply);
    return token && typeof token.contract_address === "string" &&
      /^0x[a-fA-F0-9]{40}$/.test(token.contract_address) &&
      typeof token.symbol === "string" && typeof token.name === "string" &&
      (token.total_supply === null || token.total_supply === undefined ||
        (Number.isFinite(supply) && supply >= 0));
  });
  const matchedMarketCount = eligibleTokens.filter((token) =>
    marketByAddress.has(token.contract_address.toLowerCase())
  ).length;
  const stocks = eligibleTokens.map((token) => {
    const nav = Number(token.nav_price);
    const hasNav = Number.isFinite(nav) && nav > 0;
    const market = marketByAddress.get(token.contract_address.toLowerCase()) || null;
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
      total_supply: token.total_supply,
      supply_status: Number(token.total_supply) > 0 ? "POSITIVE_SUPPLY" : Number(token.total_supply) === 0 ? "ZERO_SUPPLY" : "SUPPLY_UNVERIFIED",
      buy_eligibility_status: Number(token.total_supply) > 0 ? "SECURITY_AND_EXECUTABLE_QUOTE_CHECKS_REQUIRED" : Number(token.total_supply) === 0 ? "NO_POSITIVE_SUPPLY" : "SUPPLY_UNVERIFIED",
      asset_standard: "B20",
      asset_standard_status: "COINBASE_OFFICIAL_REGISTRY_CONFIRMED",
      issuer_reference: "COINBASE_DIRECTORY_MATCH",
      issuer_reference_freshness: "FRESH",
      issuer_name: issuerNameFromDescription(token.description),
      issuer_reference_name: "Coinbase Tokenized Stocks reference directory",
      reference_data_source: "COINBASE_TOKENIZED_STOCKS_API",
      coinbase_api_exact_match: true,
      coinbase_listing_status: "VERIFIED",
      contract_verification_status: "VERIFIED",
      contract_verification_scope: "EXACT_COINBASE_OFFICIAL_BASE_CONTRACT_ADDRESS_MATCH",
      reference_price_usd: hasNav ? nav : null,
      reference_price_updated_at: typeof token.nav_price_updated_at === "string" ? token.nav_price_updated_at : null,
      reference_price_status: hasNav ? "REFERENCE_AVAILABLE" : "NOT_REPORTED",
      reference_price_source: hasNav ? "Coinbase Tokenized Stocks API (Chainlink-based NAV)" : null,
      market_directory_source: market ? "BStocks public market API" : null,
      market_directory_provider_claim_only: market ? true : null,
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
          status: hasPositiveLiquidity ? "LIQUIDITY_REPORTED" : liquidity === 0 ? "ZERO_LIQUIDITY_REPORTED" : "UNKNOWN",
          reported_total_liquidity_usd: liquidity,
          eligible_total_liquidity_usd: null,
          pool_count: Array.isArray(market?.pools) ? market.pools.length : null,
          currency: "USD",
          source: liquidity !== null ? "BStocks public market API" : "UNKNOWN",
          source_tier: liquidity !== null ? 5 : null,
          verification_status: hasPositiveLiquidity ? "BSTOCKS_FALLBACK_UNVERIFIED" : "UNKNOWN",
          observation_timestamp: marketDirectory?.checked_at || null,
          provider_claim_only: market && liquidity !== null ? true : null,
          risk_label: liquidityDisplayLabel(liquidity),
          risk_label_scope: "PROVIDER_REPORTED_LIQUIDITY",
          risk_label_reason: liquidity === null ? "Liquidity unavailable; MEDIUM denotes uncertainty." : liquidity < 100000 ? "Low Liquidity: provider-reported depth is below $100,000." : "Provider-reported depth is at least $100,000; not independently on-chain verified.",
        },
        evidence: market ? ["EXACT_ADDRESS_MATCH_BSTOCKS_MARKET_DATA"] : ["COINBASE_POSITIVE_SUPPLY_DIRECTORY_MATCH"],
        provider: market ? "BStocks public market API" : null,
        provider_claim_only: market ? true : null,
        advisory_only: true,
      },
    };
  });
  const coinbaseAddresses = new Set(eligibleTokens.map(token => token.contract_address.toLowerCase()));
  const thirdPartyStocks = providerStocks
    .filter(stock => stock && (stock.status === "REFERENCE_AVAILABLE" || marketDirectory?.source === "BStocks public Base market API") && typeof stock.address === "string" &&
      /^0x[a-fA-F0-9]{40}$/.test(stock.address) &&
      !coinbaseAddresses.has(stock.address.toLowerCase()) &&
      typeof (stock.symbol || stock.ticker) === "string" &&
      typeof (stock.name || stock.symbol || stock.ticker) === "string")
    .map(stock => {
      const symbol = stock.symbol || stock.ticker;
      const name = stock.name || symbol;
      const price = stock.dexPriceUsd !== null && stock.dexPriceUsd !== undefined &&
        Number.isFinite(Number(stock.dexPriceUsd)) && Number(stock.dexPriceUsd) > 0 ? Number(stock.dexPriceUsd) : null;
      const liquidity = stock.liquidityUsd !== null && stock.liquidityUsd !== undefined &&
        Number.isFinite(Number(stock.liquidityUsd)) && Number(stock.liquidityUsd) >= 0 ? Number(stock.liquidityUsd) : null;
      return {
        symbol, name, underlying_ticker: stock.ticker || symbol,
        contract_address: stock.address, decimals: Number.isInteger(stock.decimals) ? stock.decimals : null,
        total_supply: stock.supply ?? null, supply_status: reportedZeroSupply(stock) ? "ZERO_SUPPLY" : "SUPPLY_UNVERIFIED",
        buy_eligibility_status: reportedZeroSupply(stock) ? "NO_POSITIVE_SUPPLY" : "B20_AND_EXECUTABLE_QUOTE_CHECKS_REQUIRED",
        asset_standard: "B20", asset_standard_status: "ONCHAIN_B20_CHECK_REQUIRED",
        issuer_reference: "THIRD_PARTY_REFERENCE_ONLY",
        issuer_reference_freshness: "FRESH",
        issuer_reference_name: "BStocks public Base market API",
        reference_data_source: "BSTOCKS_PUBLIC_API",
        coinbase_api_exact_match: false,
        coinbase_listing_status: "NOT_IN_COINBASE_POSITIVE_SUPPLY_DIRECTORY",
        contract_verification_status: "UNVERIFIED",
        contract_verification_scope: "EXACT_BASE_B20_ONCHAIN_METHODS_AND_POSITIVE_SUPPLY_REQUIRED",
        third_party_source: "BStocks public Base market API",
        market_directory_source: "BStocks public market API",
        market_directory_provider_claim_only: true,
        market: {
          status: price !== null ? "LIVE_PRICE_AVAILABLE" : liquidity !== null && liquidity > 0 ? "LIQUIDITY_AVAILABLE" : "UNVERIFIED",
          token_address: stock.address, chain_id: 8453,
          price_usd: price, observed_price_usd: price,
          price_source: price !== null ? "BStocks public market API" : null,
          volume_24h_usd: stock.volume24hUsd ?? null,
          price_change_24h_pct: stock.dexChange24hPct ?? null,
          liquidity: {
            status: liquidity !== null && liquidity > 0 ? "LIQUIDITY_REPORTED" : liquidity === 0 ? "ZERO_LIQUIDITY_REPORTED" : "UNVERIFIED",
            reported_total_liquidity_usd: liquidity,
            eligible_total_liquidity_usd: null,
            risk_reference_liquidity_usd: liquidity,
            pool_count: Array.isArray(stock.pools) ? stock.pools.length : null,
            source: "BStocks public market API",
            verification_status: liquidity !== null ? "PROVIDER_REPORTED" : "UNVERIFIED",
            observation_timestamp: marketDirectory?.checked_at || null,
            provider_claim_only: true,
            risk_label: liquidityDisplayLabel(liquidity),
            risk_label_scope: "PROVIDER_REPORTED_LIQUIDITY",
            risk_label_reason: liquidity === null ? "Liquidity unavailable; MEDIUM denotes uncertainty." : liquidity < 100000 ? "Low Liquidity: provider-reported depth is below $100,000." : "Provider-reported depth is at least $100,000; not independently on-chain verified.",
            evidence: ["BSTOCKS_THIRD_PARTY_MARKET_REFERENCE"]
          }
        }
      };
    });
  stocks.push(...thirdPartyStocks);
  const livePriceCount = stocks.filter((stock) => stock.market.price_usd !== null).length;
  const liquidityCount = stocks.filter((stock) => stock.market.liquidity.reported_total_liquidity_usd !== null).length;
  const hasMarketData = livePriceCount > 0 || liquidityCount > 0;
  return {
    status: hasMarketData ? "PARTIAL" : "UNVERIFIED",
    source: hasMarketData ? "Coinbase Tokenized Stocks API + Base market enrichment" : "Coinbase Tokenized Stocks API",
    chain_id: 8453,
    count: stocks.length,
    directory_total: tokens.length,
    market_directory_status: marketDirectory && Array.isArray(marketDirectory.stocks) ? "AVAILABLE" : "UNAVAILABLE",
    market_directory_source: "Independent Base market-data enrichment by exact contract address",
    market_directory_provider_count: providerStocks.length,
    market_directory_matched_count: matchedMarketCount,
    third_party_only_count: thirdPartyStocks.length,
    third_party_source: "BStocks public Base market API",
    stocks,
    market_data_status: hasMarketData ? "PARTIAL" : "UNVERIFIED",
    market_data_summary: {
      total: stocks.length,
      live_price_available: livePriceCount,
      liquidity_available: liquidityCount,
      unverified: stocks.length - Math.max(livePriceCount, liquidityCount),
    },
    checked_at: marketDirectory?.checked_at || directory?.checked_at || new Date().toISOString(),
    evidence: ["COINBASE_POSITIVE_SUPPLY_DIRECTORY_READ", ...(matchedMarketCount ? ["BASE_MARKET_ENRICHMENT_READ"] : []),
      ...(thirdPartyStocks.length ? ["BSTOCKS_THIRD_PARTY_ONLY_STOCKS_INCLUDED"] : []), "STOCKSHIELD_BACKEND_UNAVAILABLE"],
    backend_status: backendStatus,
    warning: "Coinbase exact-address matches are issuer-verified. Additional BStocks-only addresses are shown as third-party references, not Coinbase-verified securities; their B20 identity must be checked on-chain. Provider prices and liquidity are reported values, not guaranteed executable depth. Missing prices and liquidity remain unavailable and are never estimated.",
    advisory_only: true,
  };
}

/** Merge only address-distinct BStocks records into the live backend directory. */
export function mergeThirdPartyStockDirectory(upstream, marketDirectory) {
  const body = upstream && typeof upstream === "object" ? upstream : {};
  const currentStocks = Array.isArray(body.stocks) ? body.stocks : [];
  if (!Array.isArray(marketDirectory?.stocks) || !marketDirectory.stocks.length) return body;
  const existing = new Set(currentStocks
    .map(stock => typeof stock?.contract_address === "string" ? stock.contract_address.toLowerCase() : null)
    .filter(Boolean));
  const fallback = buildStockShieldRegistryFallback({ tokens: [] }, 503, marketDirectory);
  const extras = fallback.stocks.filter(stock => !existing.has(stock.contract_address.toLowerCase()));
  if (!extras.length) {
    return {
      ...body,
      market_directory_status: "AVAILABLE",
      market_directory_source: "BStocks public Base market API",
      market_directory_provider_count: marketDirectory.stocks.length,
      third_party_only_count: 0,
    };
  }
  const stocks = [...currentStocks, ...extras];
  const livePriceCount = stocks.filter(stock => typeof stock?.market?.price_usd === "number").length;
  const liquidityCount = stocks.filter(stock => typeof stock?.market?.liquidity?.reported_total_liquidity_usd === "number").length;
  return {
    ...body,
    status: body.status || "PARTIAL",
    source: (body.source || "StockShield backend") + " + BStocks third-party directory",
    count: stocks.length,
    stocks,
    market_directory_status: "AVAILABLE",
    market_directory_source: "BStocks public Base market API; exact-address records only",
    market_directory_provider_count: marketDirectory.stocks.length,
    third_party_only_count: extras.length,
    third_party_source: "BStocks public Base market API",
    market_data_summary: {
      ...(body.market_data_summary && typeof body.market_data_summary === "object" ? body.market_data_summary : {}),
      total: stocks.length,
      live_price_available: livePriceCount,
      liquidity_available: liquidityCount,
      third_party_only: extras.length,
    },
    evidence: [...new Set([...(Array.isArray(body.evidence) ? body.evidence : []), "BSTOCKS_THIRD_PARTY_ONLY_STOCKS_INCLUDED"])],
    warning: [body.warning, "BStocks-only addresses are third-party references, not Coinbase issuer-verified securities; the buy gate requires exact Base B20 on-chain identity and explicit risk acknowledgement."].filter(Boolean).join(" "),
  };
}
