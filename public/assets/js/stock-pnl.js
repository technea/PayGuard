(() => {
  "use strict";

  const $ = id => document.getElementById(id);
  const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
  const HASH_RE = /^0x[a-fA-F0-9]{64}$/;
  const BASE_CHAIN_ID = "0x2105";
  const BASE_USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
  const ZEROEX_ALLOWANCE_HOLDER = "0x0000000000001ff3684f28c67538d4d072c22734";
  const $walletStatus = $("walletStatus");
  const $walletBadge = $("wallet-badge");
  const $connect = $("connectWalletBtn");
  const $refresh = $("refreshWalletDashboardBtn");
  const $stock = $("swapStock");
  const $amount = $("swapAmount");
  const $quote = $("getSwapQuoteBtn");
  const $quoteStatus = $("swapQuoteStatus");
  const $quoteResult = $("swapQuoteResult");
  const $buy = $("executeBuyBtn");
  const $buyBadge = $("buy-badge");
  const $buyExplorer = $("buyExplorerLink");
  const $sellAmount = $("sellStockAmount");
  const $sellQuote = $("getSellQuoteBtn");
  const $sell = $("executeSellBtn");
  const $sellBadge = $("sell-badge");
  const $sellStatus = $("sellQuoteStatus");
  const $sellResult = $("sellQuoteResult");
  const $sellExplorer = $("sellExplorerLink");
  const $dashboardStatus = $("walletDashboardStatus");
  const $portfolioBadge = $("portfolio-badge");
  const $portfolioTotals = $("portfolioTotals");
  const $holdings = $("portfolioHoldings");
  const $activityStatus = $("walletActivityStatus");
  const $activity = $("walletActivity");
  const $moreActivity = $("loadMoreActivityBtn");
  const $moreHoldings = $("loadMoreHoldingsBtn");
  const $pnlSummary = $("walletPnlSummary");
  const $pnlRows = $("walletPnlRows");
  const $pnlBadge = $("pnl-badge");
  const $onrampCountry = $("onrampCountry");
  const $onrampAmount = $("onrampAmount");
  const $onrampCurrency = $("onrampCurrency");
  const $onrampMethod = $("onrampMethod");
  const $onrampSubdivisionField = $("onrampSubdivisionField");
  const $onrampSubdivision = $("onrampSubdivision");
  const $onrampLoadOptions = $("loadOnrampOptionsBtn");
  const $onrampCreateQuote = $("createOnrampQuoteBtn");
  const $onrampOpenCheckout = $("openOnrampCheckoutBtn");
  const $onrampBadge = $("onramp-badge");
  const $onrampStatus = $("onrampStatus");
  const $onrampResult = $("onrampResult");

  let onrampConfig = null;
  let onrampOptions = null;
  let onrampQuote = null;
  let onrampLoading = false;
  let walletProvider = null;
  let connectedWalletAddress = null;
  let walletEventsBound = new WeakSet();
  let stockBuyFeatureFlags = {
    buyQuoteEnabled: false,
    buyExecutionEnabled: false,
    sellExecutionEnabled: false,
    zeroExX402Enabled: false,
    walletDashboardEnabled: false,
    productionReady: false
  };
  let tokenizedStockDirectory = [];
  let walletPortfolioTokens = [];
  let walletActivityItems = [];
  let walletActivityCursor = null;
  let walletPortfolioPageKey = null;
  let walletActivityComplete = false;
  let walletPortfolioComplete = false;
  let walletLivePrices = new Map();
  let latestBuyContext = null;
  let latestSellContext = null;
  let buyInProgress = false;
  let sellInProgress = false;
  let pendingMcpTradeIntentId = null;
  let mcpTradeIntentWalletHash = null;
  const $mcpTradeIntentPanel = $("mcpTradeIntentPanel");
  const $loadMcpTradeIntent = $("loadMcpTradeIntentBtn");

  let helperModulePromise;
  function getWalletHelpers() {
    if (!helperModulePromise) helperModulePromise = import("/assets/js/stock-buy-wallet.mjs");
    return helperModulePromise;
  }

  function setNotice(node, message, tone) {
    if (!node) return;
    node.textContent = message || "";
    node.classList.remove("ok", "warn", "error");
    if (tone) node.classList.add(tone);
  }

  function captureMcpTradeIntentFromUrl() {
    const url = new URL(window.location.href);
    const id = url.searchParams.get("intent_id");
    if (id === null) return;

    // Scrub the bearer capability before making any subsequent network request.
    window.history.replaceState(null, "", url.pathname + url.hash);
    $mcpTradeIntentPanel.classList.remove("hidden");
    if (!/^[A-Za-z0-9_-]{43}$/.test(id)) {
      $("mcpTradeIntentBadge").textContent = "INVALID LINK";
      $("mcpTradeIntentBadge").className = "status risk";
      $("mcpTradeIntentStatus").textContent = "This trade review link is not valid. Request a new link from the MCP tool.";
      $loadMcpTradeIntent.disabled = true;
      return;
    }
    pendingMcpTradeIntentId = id;
    $("mcpTradeIntentStatus").textContent = "A one-time trade review link is ready. It is consumed only after you click Load trade details.";
  }

  async function loadMcpTradeIntent() {
    if (!pendingMcpTradeIntentId) return;
    $loadMcpTradeIntent.disabled = true;
    $("mcpTradeIntentBadge").textContent = "LOADING";
    $("mcpTradeIntentBadge").className = "status warn";
    $("mcpTradeIntentStatus").textContent = "Loading the official stock directory before claiming…";
    const id = pendingMcpTradeIntentId;
    try {
      if (!tokenizedStockDirectory.length) {
        await loadTokenizedStockDirectory();
        if (!tokenizedStockDirectory.length) throw new Error("The official Base tokenized-stock directory is unavailable. This link has not been claimed.");
      }
      $("mcpTradeIntentStatus").textContent = "Claiming the one-time context…";
      const response = await fetch("/api/stockshield/trade-intent/claim", {
        method: "POST",
        headers: { "Content-Type": "application/json", accept: "application/json" },
        body: JSON.stringify({ intent_id: id }),
        cache: "no-store",
        credentials: "same-origin",
        referrerPolicy: "no-referrer"
      });
      pendingMcpTradeIntentId = null;
      const payload = await response.json();
      if (!response.ok || !payload?.intent) {
        throw new Error(payload?.error || "This trade review link is invalid, expired or already used.");
      }

      const intent = payload.intent;
      if (intent.chainId !== 8453 || !["BUY", "SELL"].includes(intent.direction) ||
          !ADDRESS_RE.test(String(intent.stockAddress || "")) ||
          typeof intent.amount !== "string" || !/^\d+(\.\d+)?$/.test(intent.amount) ||
          !/^[a-f0-9]{64}$/.test(String(intent.walletAddressHash || ""))) {
        throw new Error("The stored trade context failed validation. No wallet action is available.");
      }

      const stock = tokenizedStockDirectory.find(item =>
        item.contract_address.toLowerCase() === intent.stockAddress.toLowerCase());
      if (!stock) throw new Error("This stock is no longer in the current official Base tokenized-stock directory.");

      const summary = stock.symbol + " · " + intent.amount +
        (intent.direction === "BUY" ? " USDC buy" : " " + stock.symbol + " sell");
      if (intent.reviewOnly === true) {
        $("mcpTradeIntentBadge").textContent = "REFERENCE ONLY";
        $("mcpTradeIntentBadge").className = "status warn";
        $("mcpTradeIntentStatus").textContent = summary + ". Original MCP decision: " +
          String(intent.initialDecision || "REVIEW_REQUIRED") +
          ". This result was blocked or not execution-ready, so this link is explanation-only. No trade fields were prefilled and no signing action was enabled.";
        return;
      }

      mcpTradeIntentWalletHash = intent.walletAddressHash;
      $stock.value = stock.contract_address;
      if (intent.direction === "BUY") $amount.value = intent.amount;
      else $sellAmount.value = intent.amount;
      $stock.dispatchEvent(new Event("change", { bubbles: true }));
      updateControlAvailability();
      $("mcpTradeIntentBadge").textContent = "DETAILS LOADED";
      $("mcpTradeIntentBadge").className = "status ok";
      $("mcpTradeIntentStatus").textContent = summary + " loaded for review. Connect your Base wallet yourself, then click the matching Check quote & risk button. PayGuard will fetch fresh security evidence and a fresh quote. Nothing has been signed or submitted.";
    } catch (error) {
      pendingMcpTradeIntentId = null;
      $("mcpTradeIntentBadge").textContent = "UNAVAILABLE";
      $("mcpTradeIntentBadge").className = "status risk";
      $("mcpTradeIntentStatus").textContent = error?.message || "The one-time trade review context could not be loaded.";
    }
  }

  async function assertMcpTradeIntentWalletMatches(walletAddress = connectedWalletAddress) {
    if (!mcpTradeIntentWalletHash) return;
    if (!walletAddress || !ADDRESS_RE.test(String(walletAddress))) {
      throw new Error("Connect the same Base wallet that initiated this MCP trade request before continuing.");
    }
    if (!window.crypto?.subtle) throw new Error("Secure wallet matching is unavailable in this browser. The trade remains blocked.");
    const encoded = new TextEncoder().encode(String(walletAddress).toLowerCase());
    const digest = await window.crypto.subtle.digest("SHA-256", encoded);
    const fingerprint = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    if (fingerprint !== mcpTradeIntentWalletHash) {
      throw new Error("This MCP trade review link is bound to a different wallet. Connect the wallet that initiated the request.");
    }
  }

  function shortAddress(value) {
    return typeof value === "string" && ADDRESS_RE.test(value)
      ? value.slice(0, 6) + "…" + value.slice(-4) : "—";
  }

  function formatUnits(value, decimals) {
    if (typeof value !== "string" || !/^\d+$/.test(value)) return "Unavailable";
    const precision = Number.isInteger(Number(decimals)) && Number(decimals) >= 0 && Number(decimals) <= 36
      ? Number(decimals) : 0;
    if (precision === 0) return value;
    const base = 10n ** BigInt(precision);
    const amount = BigInt(value);
    const whole = amount / base;
    const fraction = (amount % base).toString().padStart(precision, "0").replace(/0+$/, "");
    return fraction ? whole.toString() + "." + fraction : whole.toString();
  }

  function parseUnits(value, decimals) {
    const raw = String(value || "").trim();
    if (!/^\d+(\.\d+)?$/.test(raw)) throw new Error("Enter a valid positive USDC amount.");
    const parts = raw.split(".");
    const fraction = parts[1] || "";
    if (fraction.length > decimals) throw new Error("Amount supports at most " + decimals + " decimal places.");
    const base = 10n ** BigInt(decimals);
    const whole = BigInt(parts[0]);
    const fractional = BigInt((fraction + "0".repeat(decimals)).slice(0, decimals) || "0");
    const amount = whole * base + fractional;
    if (amount <= 0n) throw new Error("Amount must be greater than zero.");
    return amount.toString();
  }

  function money(value) {
    return "$" + Number(value).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function getWalletProvider() {
    if (walletProvider && typeof walletProvider.request === "function") return walletProvider;
    if (window.ethereum && typeof window.ethereum.request === "function") walletProvider = window.ethereum;
    return walletProvider;
  }

  function walletTransactionStorageKey(address) {
    return "payguard.stockshield.transactions.v1:" + String(address || "").toLowerCase();
  }

  function loadLocalWalletTransactions(address) {
    try {
      const parsed = JSON.parse(localStorage.getItem(walletTransactionStorageKey(address)) || "[]");
      return Array.isArray(parsed) ? parsed.filter(item => item && HASH_RE.test(String(item.hash || "")) && item.walletAddress?.toLowerCase() === address.toLowerCase()) : [];
    } catch { return []; }
  }

  function saveWalletTransaction(record) {
    try {
      const key = walletTransactionStorageKey(record.walletAddress);
      const parsed = JSON.parse(localStorage.getItem(key) || "[]");
      const rows = Array.isArray(parsed) ? parsed.filter(item => item.hash !== record.hash) : [];
      localStorage.setItem(key, JSON.stringify([record, ...rows].slice(0, 100)));
    } catch { /* Local records are a convenience; Base remains authoritative. */ }
  }

  function updateWalletTransaction(address, hash, status, metadata = {}) {
    try {
      const key = walletTransactionStorageKey(address);
      const rows = JSON.parse(localStorage.getItem(key) || "[]");
      if (!Array.isArray(rows)) return;
      localStorage.setItem(key, JSON.stringify(rows.map(item => item.hash === hash ? { ...item, ...metadata, status } : item)));
    } catch { }
  }

  async function loadFeatureFlags() {
    try {
      const response = await fetch("/api/stockshield/feature-flags", { cache: "no-store" });
      if (!response.ok) throw new Error("Feature flags unavailable.");
      const flags = await response.json();
      stockBuyFeatureFlags = {
        buyQuoteEnabled: flags.buyQuoteEnabled === true,
        buyExecutionEnabled: flags.buyExecutionEnabled === true,
        sellExecutionEnabled: flags.sellExecutionEnabled === true,
        walletDashboardEnabled: flags.walletDashboardEnabled === true,
        productionReady: false
      };
    } catch {
      stockBuyFeatureFlags = {
        buyQuoteEnabled: false,
        buyExecutionEnabled: false,
        sellExecutionEnabled: false,
        walletDashboardEnabled: false,
        productionReady: false
      };
    }
    updateControlAvailability();
    return stockBuyFeatureFlags;
  }

  function replaceSelectOptions(select, items, placeholder, valueOf, labelOf) {
    if (!select) return;
    const previous = select.value;
    select.replaceChildren();
    const first = document.createElement("option");
    first.value = "";
    first.textContent = placeholder;
    select.append(first);
    for (const item of items) {
      const option = document.createElement("option");
      option.value = valueOf(item);
      option.textContent = labelOf(item);
      select.append(option);
    }
    if (items.some(item => valueOf(item) === previous)) select.value = previous;
    else if (items.length === 1) select.value = valueOf(items[0]);
  }

  async function loadCoinbaseOnrampConfig() {
    onrampConfig = null;
    onrampOptions = null;
    onrampQuote = null;
    $onrampBadge.textContent = "CHECKING AVAILABILITY";
    $onrampBadge.className = "status warn";
    setNotice($onrampStatus, "Checking Coinbase Onramp configuration and eligible countries…", "warn");
    try {
      const response = await fetch("/api/coinbase-onramp/config", { cache: "no-store" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.status !== "AVAILABLE" || !Array.isArray(result.countries)) {
        throw new Error(result.error || "Coinbase Onramp is not configured or country availability could not be checked.");
      }
      onrampConfig = result;
      replaceSelectOptions($onrampCountry, result.countries, "Select your country", item => item.id, item => item.id);
      $onrampCountry.disabled = false;
      $onrampBadge.textContent = "COUNTRY CONFIG LOADED";
      $onrampBadge.className = "status ok";
      setNotice($onrampStatus, "Coinbase country and payment methods loaded. Select your country, then check Base USDC options.", "ok");
      if ($onrampCountry.value) await loadCoinbaseOnrampOptions();
    } catch (error) {
      $onrampCountry.disabled = true;
      $onrampBadge.textContent = "NOT CONFIGURED";
      $onrampBadge.className = "status warn";
      setNotice($onrampStatus, error?.message || "Coinbase Onramp availability is unavailable.", "warn");
    }
    updateControlAvailability();
  }

  async function loadCoinbaseOnrampOptions() {
    if (onrampLoading) return;
    const country = String($onrampCountry.value || "").trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(country)) {
      setNotice($onrampStatus, "Select a country first.", "warn");
      return;
    }
    const configCountry = onrampConfig?.countries?.find(item => item.id === country);
    const subdivisions = Array.isArray(configCountry?.subdivisions) ? configCountry.subdivisions : [];
    replaceSelectOptions($onrampSubdivision, subdivisions, "Select subdivision", item => item, item => item);
    $onrampSubdivisionField.classList.toggle("hidden", subdivisions.length === 0);
    const subdivision = String($onrampSubdivision.value || "").trim();
    if (subdivisions.length && (!subdivision || !subdivisions.includes(subdivision))) {
      onrampOptions = null;
      $onrampBadge.textContent = "SUBDIVISION REQUIRED";
      $onrampBadge.className = "status warn";
      setNotice($onrampStatus, "Select the required state or subdivision before checking payment options.", "warn");
      updateControlAvailability();
      return;
    }
    onrampLoading = true;
    onrampQuote = null;
    onrampOptions = null;
    $onrampOpenCheckout.classList.add("hidden");
    $onrampBadge.textContent = "CHECKING PAYMENT OPTIONS";
    $onrampBadge.className = "status warn";
    setNotice($onrampStatus, "Checking fiat payment methods and USDC availability on Base…", "warn");
    updateControlAvailability();
    try {
      const query = new URLSearchParams({ country, networks: "base" });
      if (subdivision) query.set("subdivision", subdivision);
      const response = await fetch("/api/coinbase-onramp/options?" + query.toString(), { cache: "no-store" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.status !== "AVAILABLE") throw new Error(result.error || "Coinbase payment options are unavailable for this country.");
      onrampOptions = result;
      const currencies = Array.isArray(result.paymentCurrencies) ? result.paymentCurrencies : [];
      const methods = Array.isArray(configCountry?.paymentMethods) ? configCountry.paymentMethods : [];
      replaceSelectOptions($onrampCurrency, currencies, "Select fiat currency", item => item.id, item => item.id);
      replaceSelectOptions($onrampMethod, methods, "Select payment method", item => item, item => item.replaceAll("_", " "));
      $onrampCurrency.disabled = currencies.length === 0;
      $onrampMethod.disabled = methods.length === 0;
      const available = result.baseUsdcAvailable === true;
      $onrampBadge.textContent = available ? "BASE USDC AVAILABLE" : "BASE USDC UNAVAILABLE";
      $onrampBadge.className = available ? "status ok" : "status warn";
      setNotice($onrampStatus, available
        ? "Coinbase returned Base USDC as a supported purchase asset. Review the current fiat limits and fees before opening checkout."
        : "Coinbase did not return USDC on Base for this country. No quote can be created.", available ? "ok" : "warn");
    } catch (error) {
      $onrampBadge.textContent = "OPTIONS UNAVAILABLE";
      $onrampBadge.className = "status warn";
      setNotice($onrampStatus, error?.message || "Coinbase payment options could not be loaded.", "warn");
      replaceSelectOptions($onrampCurrency, [], "Options unavailable", item => item, item => item);
      replaceSelectOptions($onrampMethod, [], "Options unavailable", item => item, item => item);
    } finally {
      onrampLoading = false;
      updateControlAvailability();
    }
  }

  async function createCoinbaseOnrampQuote() {
    if (onrampLoading) return;
    onrampLoading = true;
    onrampQuote = null;
    $onrampOpenCheckout.classList.add("hidden");
    $onrampResult.textContent = "";
    $onrampBadge.textContent = "CREATING FUNDING QUOTE";
    $onrampBadge.className = "status warn";
    setNotice($onrampStatus, "Verifying your connected Base wallet and requesting a fiat-to-USDC quote…", "warn");
    updateControlAvailability();
    try {
      const walletAddress = await verifyWalletContext(getWalletProvider());
      if (!onrampOptions?.baseUsdcAvailable) throw new Error("USDC on Base is not available for this country.");
      const input = {
        country: $onrampCountry.value,
        paymentAmount: String($onrampAmount.value || "").trim(),
        paymentCurrency: $onrampCurrency.value,
        paymentMethod: $onrampMethod.value,
        destinationAddress: walletAddress,
        chainId: 8453,
        ...(String($onrampSubdivision.value || "").trim() ? { subdivision: $onrampSubdivision.value.trim() } : {})
      };
      const response = await fetch("/api/coinbase-onramp/quote", {
        method: "POST", headers: { "content-type": "application/json", accept: "application/json" },
        cache: "no-store", body: JSON.stringify(input)
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.status !== "QUOTE_READY") throw new Error(result.error || "Coinbase did not return a funding quote.");
      const checkout = new URL(result.checkoutUrl);
      if (checkout.protocol !== "https:" || checkout.hostname !== "pay.coinbase.com") throw new Error("The Coinbase checkout URL did not pass origin validation.");
      if (String(result.destinationAddress || "").toLowerCase() !== String(walletAddress).toLowerCase() ||
          String(result.network || "").toLowerCase() !== "base" || String(result.asset || "").toUpperCase() !== "USDC") {
        throw new Error("The Coinbase quote destination does not match the connected Base USDC wallet. Request a new quote.");
      }
      onrampQuote = result;
      const label = item => item && item.value && item.currency ? item.value + " " + item.currency : "Not reported";
      $onrampResult.textContent = [
        "Destination: " + shortAddress(walletAddress) + " · Base Mainnet (8453)",
        "You pay: " + label(result.paymentTotal),
        "USDC to receive: " + label(result.purchase),
        "Coinbase fee: " + label(result.coinbaseFee),
        "Network fee: " + label(result.networkFee),
        "Quote ID: " + (result.quoteId || "Not reported")
      ].join("\n");
      $onrampOpenCheckout.classList.remove("hidden");
      $onrampBadge.textContent = "QUOTE READY";
      $onrampBadge.className = "status ok";
      setNotice($onrampStatus, "Quote prepared. Nothing has been purchased or paid yet. Continue to Coinbase only when you are ready to review and authorize payment.", "ok");
    } catch (error) {
      $onrampBadge.textContent = "QUOTE BLOCKED";
      $onrampBadge.className = "status warn";
      setNotice($onrampStatus, error?.message || "Coinbase USDC funding quote could not be created.", "warn");
    } finally {
      onrampLoading = false;
      updateControlAvailability();
    }
  }

  function openCoinbaseOnrampCheckout() {
    if (!onrampQuote?.checkoutUrl) return;
    const checkout = new URL(onrampQuote.checkoutUrl);
    if (checkout.protocol !== "https:" || checkout.hostname !== "pay.coinbase.com") {
      setNotice($onrampStatus, "Only the verified Coinbase hosted checkout can be opened.", "error");
      return;
    }
    window.open(checkout.toString(), "_blank", "noopener,noreferrer");
    setNotice($onrampStatus, "Coinbase checkout opened. Complete payment only after reviewing the final amount and destination wallet.", "ok");
  }

  function updateControlAvailability() {
    const connected = Boolean(connectedWalletAddress);
    $quote.disabled = !connected || !$stock.value || !stockBuyFeatureFlags.buyQuoteEnabled || buyInProgress;
    $sellQuote.disabled = !connected || !$stock.value || !stockBuyFeatureFlags.buyQuoteEnabled || sellInProgress;
    $buy.disabled = buyInProgress || !latestBuyContext || !stockBuyFeatureFlags.buyExecutionEnabled;
    $sell.disabled = sellInProgress || !latestSellContext || !stockBuyFeatureFlags.sellExecutionEnabled;
    $refresh.disabled = !connected || !stockBuyFeatureFlags.walletDashboardEnabled;
    $("sell-stock-symbol").textContent = selectedStock()?.symbol || "selected stock";
    if (!stockBuyFeatureFlags.sellExecutionEnabled) {
      $sellBadge.textContent = "EXECUTION DISABLED";
      $sellBadge.className = "status warn";
    }
    $connect.textContent = connected ? "Wallet connected" : "Connect wallet";
    $walletBadge.textContent = connected ? "CONNECTED · BASE" : "DISCONNECTED";
    $walletBadge.className = "status " + (connected ? "ok" : "warn");
    $("metric-wallet").textContent = connected ? shortAddress(connectedWalletAddress) : "Not connected";
    $("metric-portfolio").textContent = connected ? "READY TO SCAN" : "NOT CHECKED";
    if (!stockBuyFeatureFlags.buyQuoteEnabled) {
      setNotice($quoteStatus, "Quote preparation is currently disabled by the server feature flag.", "warn");
    } else if (!stockBuyFeatureFlags.buyExecutionEnabled) {
      // Production intentionally keeps execution off until a real-wallet acceptance run is approved.
      $buyBadge.textContent = "EXECUTION DISABLED";
    }
  }

  async function loadTokenizedStockDirectory() {
    $stock.disabled = true;
    $stock.replaceChildren();
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "Loading supported Base tokenized stocks…";
    $stock.append(placeholder);
    try {
      const response = await fetch("/api/stockshield/tokenized-stocks", { headers: { accept: "application/json" }, cache: "no-store" });
      const data = await response.json();
      if (!response.ok || !Array.isArray(data.tokens)) throw new Error(data.error || "Official Base tokenized-stock list unavailable.");
      tokenizedStockDirectory = data.tokens.filter(stock =>
        ADDRESS_RE.test(String(stock.contract_address || "")) &&
        typeof stock.symbol === "string" &&
        Number.isInteger(Number(stock.decimals)) && Number(stock.decimals) >= 0 && Number(stock.decimals) <= 36
      );
      $stock.replaceChildren();
      const empty = document.createElement("option");
      empty.value = "";
      empty.textContent = "Select a Base tokenized stock";
      $stock.append(empty);
      for (const stock of tokenizedStockDirectory) {
        const option = document.createElement("option");
        option.value = stock.contract_address;
        option.textContent = stock.symbol + " · " + (stock.name || stock.symbol);
        $stock.append(option);
      }
      $stock.disabled = false;
      setNotice($quoteStatus, tokenizedStockDirectory.length + " official Base tokenized-stock entries loaded. Choose one to request a live quote and risk check.", "ok");
    } catch (error) {
      setNotice($quoteStatus, "Stock list unavailable: " + (error.message || "unknown error"), "error");
    } finally {
      updateControlAvailability();
    }
  }

  async function waitForWalletReceipt(hash, expectedFrom, expectedTo, timeoutMs = 30000) {
    const started = Date.now();
    let latest = { status: "PENDING", verified: false, reason: "Waiting for independent Base receipt verification." };
    while (Date.now() - started < timeoutMs) {
      try {
        const query = new URLSearchParams({ hash, from: expectedFrom, to: expectedTo });
        const response = await fetch("/api/base/transaction-receipt?" + query.toString(), { cache: "no-store" });
        latest = await response.json();
        if (["CONFIRMED", "FAILED", "MISMATCH", "ERROR"].includes(latest.status)) return latest;
      } catch (error) {
        latest = { status: "UNKNOWN", verified: false, reason: error?.message || "Base receipt endpoint unavailable." };
      }
      await new Promise(resolve => setTimeout(resolve, 2500));
    }
    return latest;
  }

  async function verifyWalletContext(provider) {
    const accounts = await provider.request({ method: "eth_accounts" });
    const chainId = await provider.request({ method: "eth_chainId" });
    if (String(chainId).toLowerCase() !== BASE_CHAIN_ID) throw new Error("Wallet changed network. Switch to Base Mainnet (8453) and request a new quote.");
    if (!Array.isArray(accounts) || !accounts[0] || accounts[0].toLowerCase() !== connectedWalletAddress?.toLowerCase()) {
      throw new Error("Connected wallet changed. Reconnect and request a fresh quote.");
    }
    return accounts[0];
  }

  async function reconcilePendingBuyReceipts(walletAddress) {
    const pending = loadLocalWalletTransactions(walletAddress)
      .filter(record => record.kind === "BUY" && record.status === "PENDING" &&
        record.chainId === 8453 && ADDRESS_RE.test(String(record.stockAddress || "")))
      .slice(0, 3);
    if (!pending.length) return 0;
    const helpers = await getWalletHelpers();
    let changed = 0;
    for (const record of pending) {
      try {
        const query = new URLSearchParams({ hash: record.hash, from: walletAddress, to: ZEROEX_ALLOWANCE_HOLDER });
        const response = await fetch("/api/base/transaction-receipt?" + query.toString(), { cache: "no-store" });
        if (!response.ok) continue;
        const receipt = await response.json();
        if (receipt.status === "CONFIRMED" && receipt.verified === true) {
          const fill = helpers.extractVerifiedBuyFill(record, receipt);
          if (fill.status === "VERIFIED") {
            const { status, ...metadata } = fill;
            updateWalletTransaction(walletAddress, record.hash, "CONFIRMED", metadata);
          } else {
            updateWalletTransaction(walletAddress, record.hash, "CONFIRMED", {
              receiptVerified: false,
              costBasisStatus: "UNAVAILABLE",
              costBasisReason: fill.reason
            });
          }
          changed += 1;
        } else if (receipt.status === "FAILED" && receipt.verified === true) {
          updateWalletTransaction(walletAddress, record.hash, "FAILED");
          changed += 1;
        }
      } catch { }
    }
    return changed;
  }

  async function reconcilePendingSellReceipts(walletAddress) {
    const pending = loadLocalWalletTransactions(walletAddress)
      .filter(record => record.kind === "SELL" && record.status === "PENDING" &&
        record.chainId === 8453 && ADDRESS_RE.test(String(record.stockAddress || "")))
      .slice(0, 3);
    if (!pending.length) return 0;
    const helpers = await import("/assets/js/stockshield-sell-wallet.mjs");
    let changed = 0;
    for (const record of pending) {
      try {
        const query = new URLSearchParams({ hash: record.hash, from: walletAddress, to: ZEROEX_ALLOWANCE_HOLDER });
        const response = await fetch("/api/base/transaction-receipt?" + query.toString(), { cache: "no-store" });
        if (!response.ok) continue;
        const receipt = await response.json();
        if (receipt.status === "CONFIRMED" && receipt.verified === true) {
          const fill = helpers.extractVerifiedSellFill(record, receipt);
          if (fill.status === "VERIFIED") {
            const { status, ...metadata } = fill;
            updateWalletTransaction(walletAddress, record.hash, "CONFIRMED", metadata);
          } else {
            updateWalletTransaction(walletAddress, record.hash, "CONFIRMED", {
              receiptVerified: false,
              realizedPnlStatus: "UNAVAILABLE",
              realizedPnlReason: fill.reason
            });
          }
          changed += 1;
        } else if (receipt.status === "FAILED" && receipt.verified === true) {
          updateWalletTransaction(walletAddress, record.hash, "FAILED");
          changed += 1;
        }
      } catch { }
    }
    return changed;
    $onrampLoadOptions.disabled = !onrampConfig || !$onrampCountry.value || onrampLoading;
    $onrampCreateQuote.disabled = !connected || !onrampOptions?.baseUsdcAvailable ||
      !$onrampCountry.value || !$onrampCurrency.value || !$onrampMethod.value ||
      !String($onrampAmount.value || "").trim() ||
      (!$onrampSubdivisionField.classList.contains("hidden") && !$onrampSubdivision.value) || onrampLoading;
    $onrampOpenCheckout.disabled = !onrampQuote || onrampLoading;

  }

  function appendCell(row, value, heading = false) {
    const cell = document.createElement(heading ? "th" : "td");
    cell.textContent = value === null || value === undefined || value === "" ? "—" : String(value);
    row.append(cell);
    return cell;
  }

  function renderWalletActivity() {
    $activity.replaceChildren();
    const merged = new Map(walletActivityItems.map(item => [item.hash, { ...item }]));
    for (const record of loadLocalWalletTransactions(connectedWalletAddress)) {
      const existing = merged.get(record.hash);
      if (existing) {
        existing.payGuardKind = record.kind;
        existing.payGuardSymbol = record.symbol;
        existing.payGuardAmount = record.kind === "SELL" ? record.stockAmountAtomic : record.usdcAmount;
        existing.payGuardDecimals = record.stockDecimals;
        if (existing.status === "UNKNOWN") existing.status = record.status;
      } else {
        merged.set(record.hash, {
          hash: record.hash,
          timestamp: record.timestamp,
          method: record.kind === "BUY" ? "PayGuard stock purchase" : record.kind === "SELL" ? "PayGuard stock sale" : "Token approval",
          status: record.status || "PENDING",
          from: record.walletAddress,
          to: null,
          transfers: [],
          payGuardKind: record.kind,
          payGuardSymbol: record.symbol,
          payGuardAmount: record.kind === "SELL" ? record.stockAmountAtomic : record.usdcAmount,
          payGuardDecimals: record.stockDecimals,
          localOnly: true
        });
      }
    }
    const rows = [...merged.values()].sort((a, b) => String(b.timestamp || "").localeCompare(String(a.timestamp || ""))).slice(0, 150);
    if (!rows.length) {
      $activity.textContent = "No indexed transactions or PayGuard purchases were found for this wallet.";
      return;
    }
    const wrap = document.createElement("div");
    wrap.className = "table-wrap";
    const table = document.createElement("table");
    const head = document.createElement("thead");
    const header = document.createElement("tr");
    ["Time", "Activity", "From / To", "Token movements", "Status", "Explorer"].forEach(label => appendCell(header, label, true));
    head.append(header);
    const body = document.createElement("tbody");
    for (const item of rows) {
      const tr = document.createElement("tr");
      const date = item.timestamp && Number.isFinite(Date.parse(item.timestamp)) ? new Date(item.timestamp).toLocaleString() : "—";
      const activityName = item.payGuardKind === "BUY" ? "PayGuard buy · " + (item.payGuardSymbol || "Stock") :
        item.payGuardKind === "SELL" ? "PayGuard sell · " + (item.payGuardSymbol || "Stock") :
        item.payGuardKind === "APPROVAL" ? "Token approval" : (item.method || "Wallet transaction");
      const movements = (item.transfers || []).slice(0, 3).map(transfer =>
        (transfer.amount || "—") + " " + (transfer.symbol || "Token")
      ).join(", ") || (item.payGuardKind === "SELL" && item.payGuardAmount
        ? formatUnits(item.payGuardAmount, Number(item.payGuardDecimals || 18)) + " " + (item.payGuardSymbol || "Stock") + " sold"
        : item.payGuardAmount ? item.payGuardAmount + " USDC" : "—");
      appendCell(tr, date);
      appendCell(tr, activityName);
      appendCell(tr, shortAddress(item.from) + " → " + shortAddress(item.to));
      appendCell(tr, movements);
      appendCell(tr, item.status || "UNKNOWN");
      const linkCell = appendCell(tr, "");
      const link = document.createElement("a");
      link.href = "https://basescan.org/tx/" + encodeURIComponent(item.hash);
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = String(item.hash || "").slice(0, 10) + "…";
      linkCell.append(link);
      body.append(tr);
    }
    table.append(head, body);
    wrap.append(table);
    $activity.append(wrap);
  }

  async function renderWalletPnl() {
    $pnlRows.replaceChildren();
    if (!connectedWalletAddress) {
      $pnlSummary.textContent = "Connect your Base wallet to calculate verified stock P&L.";
      $pnlBadge.textContent = "PENDING WALLET";
      $pnlBadge.className = "status warn";
      $("metric-pnl").textContent = "NOT CHECKED";
      return;
    }
    try {
      const helpers = await getWalletHelpers();
      const result = helpers.calculateReconciledStockPnl({
        walletAddress: connectedWalletAddress,
        localRecords: loadLocalWalletTransactions(connectedWalletAddress),
        holdings: walletPortfolioTokens,
        activityItems: walletActivityItems,
        activityComplete: walletActivityComplete,
        portfolioComplete: walletPortfolioComplete,
        prices: walletLivePrices
      });
      if (result.status === "EMPTY") {
        $pnlSummary.textContent = result.reason || "No verified PayGuard buy fills are available.";
        $pnlBadge.textContent = "NO VERIFIED FILLS";
        $pnlBadge.className = "status warn";
        $("metric-pnl").textContent = "NO VERIFIED FILLS";
        return;
      }
      const realizedAvailable = result.reconciledRealizedPnlUsd !== null &&
        result.reconciledRealizedPnlUsd !== undefined;
      const realizedText = realizedAvailable
        ? " · Realized P&L " + (result.reconciledRealizedPnlUsd >= 0 ? "+" : "−") +
          money(Math.abs(result.reconciledRealizedPnlUsd))
        : "";
      if (result.completePositionCount > 0) {
        const pnl = result.reconciledUnrealizedPnlUsd;
        const signed = (pnl >= 0 ? "+" : "−") + money(Math.abs(pnl));
        $pnlSummary.textContent =
          (result.status === "COMPLETE" ? "Fully reconciled" : "Partial · complete positions only") +
          " · Invested " + money(result.reconciledCostBasisUsd) +
          " · Current value " + money(result.reconciledCurrentValueUsd) +
          " · Unrealized P&L " + signed + realizedText +
          (result.incompletePositionCount ? " · " + result.incompletePositionCount + " position(s) withheld" : "") +
          (result.verifiedSellCount ? " · " + result.verifiedSellCount + " verified sale(s) · FIFO basis" : "");
        $pnlBadge.textContent = result.status;
        $pnlBadge.className = "status " + (result.status === "COMPLETE" ? "ok" : "warn");
        $("metric-pnl").textContent = result.status;
      } else if (realizedAvailable) {
        $pnlSummary.textContent = "Verified sale receipts and wallet balances reconcile" + realizedText +
          ". Unrealized P&L is unavailable until remaining positions have complete live prices.";
        $pnlBadge.textContent = result.status || "PRICE UNAVAILABLE";
        $pnlBadge.className = "status warn";
        $("metric-pnl").textContent = "REALIZED ONLY";
      } else {
        $pnlSummary.textContent = "No position currently meets complete receipt, wallet-activity and balance reconciliation requirements. Realized and unrealized P&L are withheld.";
        $pnlBadge.textContent = result.status || "PARTIAL";
        $pnlBadge.className = "status warn";
        $("metric-pnl").textContent = "WITHHELD";
      }
      for (const position of result.positions || []) {
        const row = document.createElement("div");
        row.className = "position-row";
        const left = document.createElement("div");
        const name = document.createElement("strong");
        name.textContent = position.symbol + " · " + shortAddress(position.address);
        const detail = document.createElement("small");
        detail.textContent = position.status === "COMPLETE"
          ? "Qty " + formatUnits(position.quantityAtomic, position.stockDecimals) +
            " · Invested " + money(position.costBasisUsd) + " · Current value " + money(position.currentValueUsd) +
            (position.sellCount ? " · Realized " + money(position.realizedPnlUsd) : "")
          : position.reason || (position.realizedPnlUsd !== null && position.realizedPnlUsd !== undefined
            ? "Realized P&L " + money(position.realizedPnlUsd) + " · Live price unavailable."
            : "Cost basis unavailable.");
        left.append(name, detail);
        const value = document.createElement("strong");
        value.className = "position-value";
        value.textContent = position.unrealizedPnlUsd !== null && position.unrealizedPnlUsd !== undefined
          ? (position.unrealizedPnlUsd >= 0 ? "+" : "−") + money(Math.abs(position.unrealizedPnlUsd))
          : position.realizedPnlUsd !== null && position.realizedPnlUsd !== undefined
            ? "Realized " + (position.realizedPnlUsd >= 0 ? "+" : "−") + money(Math.abs(position.realizedPnlUsd))
            : String(position.status || "UNAVAILABLE").replaceAll("_", " ");
        row.append(left, value);
        $pnlRows.append(row);
      }
    } catch (error) {
      $pnlSummary.textContent = error?.message || "Verified buy P&L is currently unavailable.";
      $pnlBadge.textContent = "UNAVAILABLE";
      $pnlBadge.className = "status warn";
      $("metric-pnl").textContent = "UNAVAILABLE";
    }
  }

  async function renderPortfolioHoldings(portfolio) {
    $holdings.replaceChildren();
    const tokens = Array.isArray(portfolio?.tokens) ? portfolio.tokens : walletPortfolioTokens;
    const holdings = tokens.filter(token => {
      try { return BigInt(token.balanceRaw || "0") > 0n; }
      catch { return Number(token.balanceFormatted || 0) > 0; }
    });
    if (!holdings.length) {
      $holdings.textContent = "No positive token balances were returned by the wallet scanner.";
      $portfolioTotals.textContent = "No token holdings found in the indexed scan.";
      walletLivePrices = new Map();
      await renderWalletPnl();
      return;
    }
    const stockByAddress = new Map(tokenizedStockDirectory.map(stock => [stock.contract_address.toLowerCase(), stock]));
    const stockHoldings = holdings.filter(token => stockByAddress.has(String(token.contractAddress || token.address || "").toLowerCase()));
    const prices = await Promise.all(stockHoldings.slice(0, 12).map(async token => {
      const address = String(token.contractAddress || token.address || "").toLowerCase();
      try {
        const response = await fetch("/api/stockshield/market?address=" + encodeURIComponent(address), { cache: "no-store" });
        const data = await response.json();
        const market = data.market || data;
        const price = Number(market.price_usd ?? market.priceUsd ?? market.last_price_usd ?? 0);
        return [address, Number.isFinite(price) && price > 0 ? price : null];
      } catch { return [address, null]; }
    }));
    walletLivePrices = new Map(prices);
    const list = document.createElement("div");
    list.className = "rows";
    for (const token of holdings.slice(0, 300)) {
      const address = String(token.contractAddress || token.address || "").toLowerCase();
      const stock = stockByAddress.get(address);
      const symbol = token.symbol || stock?.symbol || token.name || "Token";
      const decimals = Number(token.decimals || stock?.decimals || 18);
      const balance = token.balanceFormatted || (token.balanceRaw ? formatUnits(String(token.balanceRaw), decimals) : "—");
      const row = document.createElement("div");
      row.className = "position-row";
      const left = document.createElement("div");
      const name = document.createElement("strong");
      name.textContent = symbol;
      const meta = document.createElement("small");
      meta.textContent = shortAddress(address) + (stock ? " · Base tokenized-stock directory" : " · Wallet token");
      left.append(name, meta);
      const right = document.createElement("div");
      right.className = "position-value";
      const currentPrice = walletLivePrices.get(address);
      const quantity = Number(balance);
      right.textContent = stock && currentPrice && Number.isFinite(quantity) ? money(quantity * currentPrice) : balance;
      row.append(left, right);
      list.append(row);
    }
    $holdings.append(list);
    const priced = [...walletLivePrices.values()].filter(value => typeof value === "number" && value > 0).length;
    $portfolioTotals.textContent = "Indexed holdings: " + holdings.length +
      " · Stock prices available: " + priced + " · Displayed market values are estimates, not account balances.";
    await renderWalletPnl();
  }

  async function refreshWalletDashboard() {
    await loadFeatureFlags();
    if (!stockBuyFeatureFlags.walletDashboardEnabled) {
      setNotice($dashboardStatus, "Read-only wallet portfolio and activity are disabled by the server feature flag. No wallet data was requested.", "warn");
      $activityStatus.textContent = "Portfolio/activity API feature flag is OFF.";
      $holdings.textContent = "Wallet holdings were not requested.";
      $activity.textContent = "Wallet activity was not requested.";
      $portfolioBadge.textContent = "DISABLED";
      $portfolioBadge.className = "status warn";
      $moreActivity.hidden = true;
      $moreHoldings.hidden = true;
      await renderWalletPnl();
      return;
    }
    if (!connectedWalletAddress) return;
    $refresh.disabled = true;
    $moreActivity.disabled = true;
    $moreHoldings.disabled = true;
    $dashboardStatus.textContent = "Loading read-only Base wallet balances and transaction activity…";
    walletActivityCursor = null;
    walletActivityItems = [];
    walletActivityComplete = false;
    walletPortfolioPageKey = null;
    walletPortfolioTokens = [];
    walletPortfolioComplete = false;
    walletLivePrices = new Map();
    try {
      const address = connectedWalletAddress;
      const buyReceiptUpdates = await reconcilePendingBuyReceipts(address).catch(() => 0);
      const sellReceiptUpdates = await reconcilePendingSellReceipts(address).catch(() => 0);
      const receiptUpdates = buyReceiptUpdates + sellReceiptUpdates;
      const portfolioResponse = await fetch("/api/wallet/portfolio?address=" + encodeURIComponent(address) + "&pages=3", { cache: "no-store" });
      const portfolio = await portfolioResponse.json();
      if (!portfolioResponse.ok && portfolio.status === "ERROR") throw new Error(portfolio.error || "Wallet portfolio scan unavailable.");
      const activityResponse = await fetch("/api/wallet/activity?address=" + encodeURIComponent(address) + "&pages=1", { cache: "no-store" });
      const activity = await activityResponse.json();
      walletPortfolioTokens = Array.isArray(portfolio.tokens) ? portfolio.tokens : [];
      walletPortfolioPageKey = portfolio.hasMorePages && portfolio.nextPageKey ? portfolio.nextPageKey : null;
      walletActivityItems = Array.isArray(activity.items) ? activity.items : [];
      walletActivityCursor = activity.nextCursors || null;
      walletPortfolioComplete = portfolio.scanCompletionStatus === "COMPLETE" && !walletPortfolioPageKey;
      walletActivityComplete = activity.scanCompletionStatus === "COMPLETE" &&
        !(walletActivityCursor?.transactions || walletActivityCursor?.transfers);
      await renderPortfolioHoldings({ ...portfolio, tokens: walletPortfolioTokens });
      renderWalletActivity();
      const portfolioLabel = portfolio.scanCompletionStatus || portfolio.status || "UNKNOWN";
      const activityLabel = activity.scanCompletionStatus || activity.status || "UNKNOWN";
      const warnings = [...(portfolio.warnings || []), portfolio.warning, portfolio.paginationWarning, ...(activity.warnings || []), activity.error].filter(Boolean);
      $dashboardStatus.textContent = "Wallet " + shortAddress(address) + " · Holdings " + portfolioLabel +
        " · Activity " + activityLabel + (warnings.length ? " · " + warnings.slice(0, 2).join(" · ") : "");
      $portfolioBadge.textContent = portfolioLabel === "COMPLETE" && activityLabel === "COMPLETE" ? "COMPLETE" : "PARTIAL";
      $portfolioBadge.className = "status " + ($portfolioBadge.textContent === "COMPLETE" ? "ok" : "warn");
      $("metric-portfolio").textContent = $portfolioBadge.textContent;
      $activityStatus.textContent = "Provider: " + (activity.provider || "unavailable") +
        " · " + (activity.transactionCount ?? walletActivityItems.length) + " transactions loaded" +
        ((activity.hasMoreTransactions || activity.hasMoreTokenTransfers) ? " · more history available" : "") +
        (receiptUpdates ? " · " + receiptUpdates + " pending PayGuard receipt(s) reconciled" : "");
      $moreActivity.hidden = !(walletActivityCursor?.transactions || walletActivityCursor?.transfers);
      $moreHoldings.hidden = !walletPortfolioPageKey;
    } catch (error) {
      setNotice($dashboardStatus, error.message || "Wallet dashboard refresh failed.", "error");
      $activityStatus.textContent = "Wallet history may be unavailable. Locally stored transaction hashes remain available in this browser.";
      renderWalletActivity();
      $portfolioBadge.textContent = "PARTIAL";
      $portfolioBadge.className = "status warn";
      $("metric-portfolio").textContent = "PARTIAL";
    } finally {
      $refresh.disabled = !connectedWalletAddress || !stockBuyFeatureFlags.walletDashboardEnabled;
      $moreActivity.disabled = false;
      $moreHoldings.disabled = false;
    }
  }

  async function loadMoreWalletActivity() {
    if (!connectedWalletAddress || !stockActivityCursorAvailable()) return;
    $moreActivity.disabled = true;
    try {
      const encoded = btoa(JSON.stringify(walletActivityCursor)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      const response = await fetch("/api/wallet/activity?address=" + encodeURIComponent(connectedWalletAddress) +
        "&pages=3&cursor=" + encodeURIComponent(encoded), { cache: "no-store" });
      const activity = await response.json();
      if (!response.ok && !["PARTIAL", "SUCCESS"].includes(activity.status)) throw new Error(activity.error || "Unable to load older wallet activity.");
      const byHash = new Map(walletActivityItems.map(item => [item.hash, item]));
      for (const item of activity.items || []) byHash.set(item.hash, item);
      walletActivityItems = [...byHash.values()].sort((a, b) => String(b.timestamp || "").localeCompare(String(a.timestamp || "")));
      walletActivityCursor = activity.nextCursors || null;
      walletActivityComplete = activity.scanCompletionStatus === "COMPLETE" &&
        !(walletActivityCursor?.transactions || walletActivityCursor?.transfers);
      renderWalletActivity();
      await renderWalletPnl();
      $activityStatus.textContent = "Indexed activity rows loaded: " + walletActivityItems.length +
        (stockActivityCursorAvailable() ? " · more history available" : "");
      $moreActivity.hidden = !stockActivityCursorAvailable();
    } catch (error) {
      $activityStatus.textContent = error.message || "Unable to load older wallet activity.";
    } finally {
      $moreActivity.disabled = false;
    }
  }

  function stockActivityCursorAvailable() {
    return Boolean(walletActivityCursor?.transactions || walletActivityCursor?.transfers);
  }

  async function loadMoreWalletHoldings() {
    if (!connectedWalletAddress || !walletPortfolioPageKey) return;
    $moreHoldings.disabled = true;
    try {
      const response = await fetch("/api/wallet/portfolio?address=" + encodeURIComponent(connectedWalletAddress) +
        "&pages=3&pageKey=" + encodeURIComponent(walletPortfolioPageKey), { cache: "no-store" });
      const portfolio = await response.json();
      if (!response.ok || portfolio.status === "ERROR") throw new Error(portfolio.error || "Unable to load additional wallet holdings.");
      const byAddress = new Map(walletPortfolioTokens.map(item => [String(item.contractAddress || "").toLowerCase(), item]));
      for (const item of portfolio.tokens || []) byAddress.set(String(item.contractAddress || "").toLowerCase(), item);
      walletPortfolioTokens = [...byAddress.values()];
      walletPortfolioPageKey = portfolio.hasMorePages && portfolio.nextPageKey ? portfolio.nextPageKey : null;
      walletPortfolioComplete = portfolio.scanCompletionStatus === "COMPLETE" && !walletPortfolioPageKey;
      await renderPortfolioHoldings({ ...portfolio, tokens: walletPortfolioTokens });
      $dashboardStatus.textContent = "Wallet " + shortAddress(connectedWalletAddress) + " · " +
        walletPortfolioTokens.length + " token balances loaded · " + (portfolio.scanCompletionStatus || "UNKNOWN");
      $moreHoldings.hidden = !walletPortfolioPageKey;
    } catch (error) {
      $dashboardStatus.textContent = error.message || "Unable to load additional holdings.";
    } finally {
      $moreHoldings.disabled = false;
    }
  }

  function bindWalletEvents(provider) {
    if (walletEventsBound.has(provider) || typeof provider?.on !== "function") return;
    walletEventsBound.add(provider);
    // Ignore events from a wallet the user has since switched away from.
    const on = (name, handler) => provider.on(name, value => { if (provider === walletProvider) handler(value); });
    on("accountsChanged", accounts => {
      connectedWalletAddress = Array.isArray(accounts) && ADDRESS_RE.test(accounts[0] || "") ? accounts[0] : null;
      latestBuyContext = null;
      latestSellContext = null;
      $buy.classList.add("hidden");
      $sell.classList.add("hidden");
      $walletStatus.textContent = connectedWalletAddress
        ? "Wallet changed to " + shortAddress(connectedWalletAddress) + ". Refreshing Base wallet data."
        : "Wallet disconnected. No transaction can be submitted.";
      resetWalletView();
      if (connectedWalletAddress) refreshWalletDashboard().catch(() => {});
      updateControlAvailability();
    });
    on("chainChanged", chainId => {
      latestBuyContext = null;
      latestSellContext = null;
      $buy.classList.add("hidden");
      $sell.classList.add("hidden");
      const base = String(chainId).toLowerCase() === BASE_CHAIN_ID;
      $("metric-network").textContent = base ? "Base Mainnet · 8453" : "Wrong network";
      $walletStatus.textContent = base
        ? "Base Mainnet selected. A fresh quote and wallet confirmation are still required."
        : "Wrong network. Switch to Base Mainnet (8453) before requesting a purchase.";
      updateControlAvailability();
    });
    on("disconnect", () => {
      connectedWalletAddress = null;
      latestBuyContext = null;
      latestSellContext = null;
      $buy.classList.add("hidden");
      $sell.classList.add("hidden");
      resetWalletView();
      $walletStatus.textContent = "Wallet disconnected.";
      updateControlAvailability();
    });
  }

  function resetWalletView() {
    walletPortfolioTokens = [];
    walletActivityItems = [];
    walletActivityCursor = null;
    walletPortfolioPageKey = null;
    walletActivityComplete = false;
    walletPortfolioComplete = false;
    walletLivePrices = new Map();
    $holdings.textContent = "No wallet holdings loaded.";
    $activity.textContent = "No wallet activity loaded.";
    $portfolioTotals.textContent = "";
    $dashboardStatus.textContent = "Connect a Base wallet to load balances and activity.";
    $activityStatus.textContent = "No wallet activity loaded.";
    $pnlRows.replaceChildren();
    renderWalletPnl();
  }

  async function connectBaseWallet(walletKind) {
    $connect.disabled = true;
    try {
      const provider = walletKind === "base-account"
        ? await (await import("/assets/js/wallet-connect.mjs")).loadBaseAccountProvider()
        : window.ethereum;
      if (!provider || typeof provider.request !== "function") throw new Error("No compatible wallet was detected. Install a wallet extension or open PayGuard in a Base-compatible wallet.");
      const accounts = await provider.request({ method: "eth_requestAccounts" });
      if (!Array.isArray(accounts) || !accounts[0] || !ADDRESS_RE.test(accounts[0])) throw new Error("The wallet did not return a valid EVM address.");
      let chainId = await provider.request({ method: "eth_chainId" });
      if (String(chainId).toLowerCase() !== BASE_CHAIN_ID) {
        await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: BASE_CHAIN_ID }] });
        chainId = await provider.request({ method: "eth_chainId" });
      }
      if (String(chainId).toLowerCase() !== BASE_CHAIN_ID) throw new Error("Switch your wallet to Base Mainnet (8453) to continue.");
      walletProvider = provider;
      bindWalletEvents(provider);
      latestBuyContext = null;
      latestSellContext = null;
      connectedWalletAddress = accounts[0];
      $("metric-network").textContent = "Base Mainnet · 8453";
      $walletStatus.textContent = "Connected " + shortAddress(connectedWalletAddress) + " · Base Mainnet · Non-custodial wallet";
      setNotice($("walletNotice"), walletKind === "base-account"
        ? "Base Account connected for viewing only. Trading with smart wallets is not supported yet."
        : "Wallet connected. Balances and activity may now be read. Every token approval and stock purchase still needs your wallet confirmation.", "ok");
      updateControlAvailability();
      await refreshWalletDashboard();
    } catch (error) {
      setNotice($walletStatus, error.message || "Wallet connection was not completed.", "error");
    } finally {
      $connect.disabled = false;
    }
  }

  async function fetchFreshBuyGate(stock, amount, extra = {}) {
    const response = await fetch("/api/stockshield/buy-quote", {
      method: "POST",
      headers: { "Content-Type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        stockAddress: stock.contract_address,
        usdcAmount: amount,
        taker: connectedWalletAddress,
        slippageBps: 100,
        ...extra
      })
    });
    const gate = await response.json();
    if (!response.ok) throw new Error(gate.error || "Buy risk gate unavailable.");
    return gate;
  }

  async function fetchFreshSellGate(stock, amount, extra = {}) {
    const response = await fetch("/api/stockshield/sell-quote", {
      method: "POST",
      headers: { "Content-Type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        stockAddress: stock.contract_address,
        stockAmount: amount,
        taker: connectedWalletAddress,
        slippageBps: 100,
        ...extra
      })
    });
    const gate = await response.json();
    if (!response.ok) throw new Error(gate.error || "Sell security and quote gate unavailable.");
    return gate;
  }

  function selectedStock() {
    return tokenizedStockDirectory.find(item => item.contract_address.toLowerCase() === String($stock.value || "").toLowerCase()) || null;
  }

  async function requestBuyQuote() {
    latestBuyContext = null;
    $buy.classList.add("hidden");
    $buy.disabled = true;
    $buyExplorer.classList.add("hidden");
    $quote.disabled = true;
    $buyBadge.textContent = "CHECKING";
    $buyBadge.className = "status warn";
    $quoteResult.textContent = "";
    try {
      await loadFeatureFlags();
      if (!connectedWalletAddress) throw new Error("Connect your Coinbase Wallet through PayGuard Dashboard.");
      await assertMcpTradeIntentWalletMatches();
      if (!stockBuyFeatureFlags.buyQuoteEnabled) throw new Error("The server-side quote feature is disabled.");
      const stock = selectedStock();
      if (!stock) throw new Error("Select a supported tokenized stock.");
      const amount = $amount.value.trim();
      const atomicAmount = BigInt(parseUnits(amount, 6));
      if (atomicAmount > 1000n * 1000000n) throw new Error("The current per-order cap is 1,000 USDC.");
      setNotice($quoteStatus, "Checking exact token identity and current StockShield evidence…");
      const inspectionResponse = await fetch("/api/stockshield/inspect?address=" + encodeURIComponent(stock.contract_address), { cache: "no-store" });
      const inspection = await inspectionResponse.json();
      const registeredAddress = inspection?.evidence?.authenticity?.registered_asset?.address;
      if (!inspectionResponse.ok || inspection?.evidence?.authenticity?.status !== "VERIFIED" ||
          String(registeredAddress || "").toLowerCase() !== stock.contract_address.toLowerCase()) {
        throw new Error("PayGuard could not verify this exact stock contract. No executable purchase quote is available.");
      }
      setNotice($quoteStatus, "Exact stock reference matched. Running the cloud buy gate and requesting the 0x Base executable quote…");
      const gate = await fetchFreshBuyGate(stock, amount);
      const failed = (gate.checks || []).filter(check => !["PASS", "LOW", "WARNING"].includes(check.status))
        .map(check => check.status + " · " + check.id + ": " + check.detail);
      const low = gate.lowLiquidity && !["LOW_RISK", "BLOCKED"].includes(gate.lowLiquidity.tier) ? gate.lowLiquidity : null;
      $quoteResult.textContent = [
        gate.quote ? "Estimated output: " + formatUnits(gate.quote.buyAmount, Number(stock.decimals)) + " " + stock.symbol +
          " · Minimum output: " + formatUnits(gate.quote.minBuyAmount, Number(stock.decimals)) + " " + stock.symbol : "No executable quote was returned.",
        ...(low ? [
          "LIQUIDITY RISK: " + (low.riskLabel || low.tier),
          low.warning,
          "Eligible liquidity: " + (low.eligibleUsd === null ? "Not verified" : "$" + Number(low.eligibleUsd).toLocaleString()),
          "Source: " + (low.source || "Not reported") + " · " + (low.verificationStatus || "UNVERIFIED"),
          "Quote slippage: " + (low.slippageBps ?? "Unavailable") + " bps · ordinary limit 300 bps",
          "Locked minimum: " + formatUnits(String(gate.quote?.minBuyAmount || low.minAmountOut || ""), Number(stock.decimals)) + " " + stock.symbol,
          low.acknowledged === true ? "Liquidity warning confirmed." : "A separate acknowledgement is required before the wallet step."
        ] : []),
        "Spend: " + amount + " USDC",
        "Route: existing 0x Base integration",
        "Settler registry: " + (gate.settlerRegistry?.status || "UNKNOWN"),
        ...(gate.approval?.required ? ["A separate exact USDC approval will be required before the stock purchase."] : []),
        ...failed,
        ...(gate.limitations || []),
        gate.executable
          ? (stockBuyFeatureFlags.buyExecutionEnabled ? "All server checks passed. Review & Buy will request a new quote before wallet approval." : "The quote is eligible, but wallet execution is currently disabled by the deployment feature flag.")
          : "Purchase blocked until every critical identity, market, route and transaction check passes."
      ].join("\n");
      const lowReviewable = Boolean(low) && low.acknowledged !== true
        && !(gate.checks || []).some(check => check.status === "UNKNOWN" || (check.status === "FAIL" && check.id !== "execution_flag"));
      const riskReviewable = (gate.checks || []).some(check => check.id === "risk_evidence_confirmation" && check.status === "WARNING") &&
        !(gate.checks || []).some(check => check.status === "UNKNOWN" || check.status === "FAIL");
      const marketClosedReviewable = gate.marketClosedPriceCheck?.status === "WARNING" && gate.marketClosedPriceCheck.acknowledged !== true &&
        !(gate.checks || []).some(check => check.status === "UNKNOWN" || check.status === "FAIL");
      const canReview = gate.executable || lowReviewable || riskReviewable || marketClosedReviewable;
      if (canReview) {
        latestBuyContext = {
          stockAddress: stock.contract_address,
          symbol: stock.symbol,
          name: stock.name || stock.symbol,
          usdcAmount: amount,
          decimals: Number(stock.decimals)
        };
      }
      const executable = gate.executable === true && stockBuyFeatureFlags.buyExecutionEnabled === true;
      $buy.classList.toggle("hidden", !canReview || !stockBuyFeatureFlags.buyExecutionEnabled);
      $buy.disabled = !canReview || !stockBuyFeatureFlags.buyExecutionEnabled;
      $buy.textContent = lowReviewable || riskReviewable ? "Review StockShield warnings & Buy" : "Review & Buy with Wallet";
      $buyBadge.textContent = gate.executable ? (executable ? "READY FOR WALLET REVIEW" : "ELIGIBLE · FLAG OFF") : (gate.decision || "BLOCKED");
      $buyBadge.className = "status " + (executable ? "ok" : "warn");
      setNotice($quoteStatus, "Buy gate: " + (gate.decision || "UNKNOWN") +
        (gate.expiresAt ? " · Quote expires " + new Date(gate.expiresAt).toLocaleTimeString() : ""), executable ? "ok" : "warn");
    } catch (error) {
      $buyBadge.textContent = "BLOCKED";
      $buyBadge.className = "status risk";
      setNotice($quoteStatus, error.message || "Unable to prepare purchase.", "error");
    } finally {
      updateControlAvailability();
      $quote.disabled = !connectedWalletAddress || !$stock.value || !stockBuyFeatureFlags.buyQuoteEnabled;
    }
  }

  async function executeStockBuy() {
    if (buyInProgress) return;
    const context = latestBuyContext;
    if (!context) throw new Error("There is no ready-to-buy quote. Request a fresh quote.");
    buyInProgress = true;
    latestBuyContext = context;
    updateControlAvailability();
    $buy.disabled = true;
    $buy.textContent = "Preparing wallet review…";
    try {
      await loadFeatureFlags();
      if (!stockBuyFeatureFlags.buyExecutionEnabled) throw new Error("Wallet execution is disabled for this deployment.");
      const provider = getWalletProvider();
      if (!provider) throw new Error("Connect your Coinbase Wallet through PayGuard Dashboard.");
      const helpers = await getWalletHelpers();
      const walletAddress = await verifyWalletContext(provider);
      await assertMcpTradeIntentWalletMatches(walletAddress);
      await (await import("/assets/js/wallet-connect.mjs")).assertTradableWallet(provider, walletAddress);
      const stock = tokenizedStockDirectory.find(item => item.contract_address.toLowerCase() === context.stockAddress.toLowerCase());
      if (!stock) throw new Error("This stock is no longer present in the supported Base directory.");
      const spendAtomic = parseUnits(context.usdcAmount, 6);
      let gate = await fetchFreshBuyGate(stock, context.usdcAmount);
      if (gate.marketClosedPriceCheck?.status === "WARNING" && gate.marketClosedPriceCheck.acknowledged !== true) {
        const price = gate.marketClosedPriceCheck;
        const nav = typeof price.navPriceUsd === "number" ? "$" + price.navPriceUsd.toFixed(4) : "NAV unavailable";
        const quotePrice = typeof price.quotePriceUsd === "number" ? "$" + price.quotePriceUsd.toFixed(4) : "quote price unavailable";
        if (!window.confirm([
          "MARKET-CLOSED NAV PRICE WARNING",
          "",
          "Stock: " + context.symbol + " · Spend: " + context.usdcAmount + " USDC",
          "Last official NAV: " + nav,
          "Firm 0x quote price: " + quotePrice,
          "Difference: " + (typeof price.priceDifferencePct === "number" ? price.priceDifferencePct.toFixed(3) + "%" : "unavailable"),
          "The NAV comparison is incomplete or the market is closed. Other hard safety checks still apply.",
          "Confirm this price evidence before wallet review?"
        ].join("\n"))) throw new Error("Market-closed NAV confirmation declined. No wallet request was made.");
        gate = await fetchFreshBuyGate(stock, context.usdcAmount, { marketClosedPriceAcknowledged: true });
      }
      if (gate.lowLiquidity && !["LOW_RISK", "BLOCKED"].includes(gate.lowLiquidity.tier) && gate.lowLiquidity.acknowledged !== true) {
        const review = gate.lowLiquidity;
        const minimum = formatUnits(String(gate.quote?.minBuyAmount || review.minAmountOut || ""), context.decimals);
        if (!window.confirm([
          "LIQUIDITY RISK WARNING",
          "",
          "Risk: " + (review.riskLabel || review.tier),
          review.warning,
          "Order: " + context.usdcAmount + " USDC",
          "Eligible liquidity: " + (review.eligibleUsd === null ? "Not verified" : "$" + Number(review.eligibleUsd).toLocaleString()),
          "Source: " + (review.source || "Not reported") + " · " + (review.verificationStatus || "UNVERIFIED"),
          "Quote slippage: " + (review.quoteSlippageBps ?? review.slippageBps ?? "Unavailable") + " bps · ordinary limit 300 bps",
          "Locked minimum output: " + minimum + " " + context.symbol,
          "",
          "Confirm this liquidity risk before any wallet approval?"
        ].join("\n"))) {
          throw new Error("Liquidity risk acknowledgement declined. No approval or stock transaction was sent.");
        }
        gate = await fetchFreshBuyGate(stock, context.usdcAmount, { lowLiquidityAcknowledged: true });
      }
      if ((gate.checks || []).some(check => check.id === "risk_evidence_confirmation" && check.status === "WARNING")) {
        const pending = (gate.checks || []).filter(check => check.status === "WARNING" &&
          !["risk_evidence_confirmation", "low_liquidity_confirmation", "market_closed_nav_price_confirmation"].includes(check.id));
        if (!window.confirm([
          "STOCKSHIELD RISK / INCOMPLETE-EVIDENCE WARNING",
          "",
          "Stock: " + context.symbol,
          ...pending.map(check => check.id + ": " + check.detail),
          "These warnings do not by themselves reject the buy. All hard contract, quote and transaction checks remain active.",
          "Acknowledge these warnings before wallet review?"
        ].join("\n"))) throw new Error("StockShield risk acknowledgement declined. No wallet request was made.");
        gate = await fetchFreshBuyGate(stock, context.usdcAmount, {
          lowLiquidityAcknowledged: gate.lowLiquidity?.acknowledged === true,
          marketClosedPriceAcknowledged: gate.marketClosedPriceCheck?.acknowledged === true,
          riskWarningsAcknowledged: true
        });
      }
      helpers.assertReadyBuyGate(gate, {
        walletAddress,
        stockAddress: context.stockAddress,
        sellAmountAtomic: spendAtomic
      });
      let approvalHash = null;
      if (gate.approval?.required) {
        const approvalTx = helpers.buildExactUsdcApprovalTransaction({
          from: walletAddress,
          tokenAddress: gate.approval.token,
          spender: gate.approval.spender,
          amount: gate.approval.amount
        });
        const approvalSimulation = await helpers.simulateExactUsdcApproval(provider, approvalTx);
        const approvalPrompt = [
          "Review the exact USDC allowance requested for this purchase.",
          "",
          "Token: USDC",
          "Spender: " + gate.approval.spender,
          "Exact amount: " + context.usdcAmount + " USDC",
          "Preflight: " + approvalSimulation.status + " (read-only Base eth_call)",
          "",
          "This approval is separate from the stock purchase. Your wallet will display the transaction."
        ].join("\n");
        if (!window.confirm(approvalPrompt)) throw new Error("USDC approval cancelled. No stock purchase was sent.");
        await verifyWalletContext(provider);
        const approvalHashResult = await provider.request({ method: "eth_sendTransaction", params: [approvalTx] });
        if (!HASH_RE.test(String(approvalHashResult || ""))) throw new Error("Wallet did not return a valid approval transaction hash.");
        approvalHash = approvalHashResult;
        const approvalRecord = helpers.createWalletTransactionRecord({
          hash: approvalHash,
          walletAddress,
          kind: "APPROVAL",
          stockAddress: context.stockAddress,
          symbol: context.symbol,
          usdcAmount: context.usdcAmount,
          status: "PENDING"
        });
        saveWalletTransaction(approvalRecord);
        const approvalReceipt = await waitForWalletReceipt(approvalHash, walletAddress, BASE_USDC);
        if (approvalReceipt?.status !== "CONFIRMED" || approvalReceipt.verified !== true) {
          if (approvalReceipt?.status === "FAILED" || approvalReceipt?.status === "MISMATCH") {
            updateWalletTransaction(walletAddress, approvalHash, "FAILED");
          }
          throw new Error(approvalReceipt?.status === "FAILED"
            ? "USDC approval failed on Base. No stock purchase was sent."
            : "USDC approval is not independently confirmed. No stock purchase was sent.");
        }
        const allowanceData = "0xdd62ed3e" +
          walletAddress.slice(2).toLowerCase().padStart(64, "0") +
          String(gate.approval.spender).slice(2).toLowerCase().padStart(64, "0");
        const allowanceHex = await provider.request({ method: "eth_call", params: [{ to: BASE_USDC, data: allowanceData }, "latest"] });
        if (BigInt(allowanceHex) !== BigInt(spendAtomic)) {
          throw new Error("The on-chain USDC allowance does not equal the exact requested amount. Purchase blocked.");
        }
        updateWalletTransaction(walletAddress, approvalHash, "CONFIRMED");
        gate = await fetchFreshBuyGate(stock, context.usdcAmount, {
          marketClosedPriceAcknowledged: gate.marketClosedPriceCheck?.acknowledged === true,
          lowLiquidityAcknowledged: gate.lowLiquidity?.acknowledged === true
        });
        helpers.assertReadyBuyGate(gate, {
          walletAddress,
          stockAddress: context.stockAddress,
          sellAmountAtomic: spendAtomic
        });
        if (gate.approval?.required) throw new Error("The fresh quote still reports insufficient USDC allowance. Purchase blocked.");
      }

      const buyTx = helpers.buildBuyTransaction({
        from: walletAddress,
        chainId: await provider.request({ method: "eth_chainId" }),
        gate,
        walletAddress,
        stockAddress: context.stockAddress,
        sellAmountAtomic: spendAtomic
      });
      $buy.textContent = "Simulating on Base…";
      setNotice($quoteStatus, "Running a read-only Base eth_call simulation. Nothing has been signed or submitted.", "warn");
      const simulation = await helpers.simulateBaseBuyTransaction(provider, buyTx);
      const expectedOutput = formatUnits(gate.quote.buyAmount, context.decimals);
      const minOutput = formatUnits(gate.quote.minBuyAmount, context.decimals);
      const buyPrompt = [
        "Review your stock purchase before opening your wallet.",
        "",
        "Stock: " + context.symbol + " · " + context.name,
        "Contract: " + context.stockAddress,
        "Network: Base Mainnet (8453)",
        "Spend: " + context.usdcAmount + " USDC",
        "Expected output: " + expectedOutput + " " + context.symbol,
        "Minimum output: " + minOutput + " " + context.symbol,
        "Route: existing 0x Base integration",
        "Settler registry: " + (gate.settlerRegistry?.status || "UNKNOWN"),
        "Preflight: " + simulation.status + " (read-only eth_call)",
        "",
        "The connected wallet will show the exact transaction and network fee. Approve it there only after checking the details."
      ].join("\n");
      if (!window.confirm(buyPrompt)) throw new Error("Stock purchase cancelled. No buy transaction was sent.");
      // The user may leave the confirmation dialog open while wallet/account/network state changes.
      // Revalidate the wallet and quote after the dialog, immediately before the wallet request.
      await verifyWalletContext(provider);
      helpers.assertReadyBuyGate(gate, {
        walletAddress,
        stockAddress: context.stockAddress,
        sellAmountAtomic: spendAtomic
      });
      $buy.textContent = "Waiting for wallet approval…";
      const buyHash = await provider.request({ method: "eth_sendTransaction", params: [buyTx] });
      if (!HASH_RE.test(String(buyHash || ""))) throw new Error("Wallet did not return a valid purchase transaction hash.");
      const record = helpers.createWalletTransactionRecord({
        hash: buyHash,
        walletAddress,
        kind: "BUY",
        stockAddress: context.stockAddress,
        symbol: context.symbol,
        stockDecimals: context.decimals,
        usdcAmount: context.usdcAmount,
        outputAmount: expectedOutput,
        minOutputAmount: minOutput,
        status: "PENDING"
      });
      saveWalletTransaction(record);
      $buyExplorer.href = "https://basescan.org/tx/" + buyHash;
      $buyExplorer.classList.remove("hidden");
      setNotice($quoteStatus, "Purchase submitted. Waiting for an independently verified Base receipt…", "warn");
      $quoteResult.textContent = "Transaction: " + buyHash + "\nPending confirmation. PayGuard will not mark the buy confirmed until Base RPC verifies its receipt.";
      const receipt = await waitForWalletReceipt(buyHash, walletAddress, ZEROEX_ALLOWANCE_HOLDER, 30000);
      if (receipt?.status === "CONFIRMED" && receipt.verified === true) {
        const fill = helpers.extractVerifiedBuyFill(record, receipt);
        if (fill.status === "VERIFIED") {
          const { status, ...metadata } = fill;
          updateWalletTransaction(walletAddress, buyHash, "CONFIRMED", metadata);
          setNotice($quoteStatus, "Base receipt confirmed. Actual USDC spend and stock units were derived from receipt Transfer logs.", "ok");
        } else {
          updateWalletTransaction(walletAddress, buyHash, "CONFIRMED", {
            receiptVerified: false,
            costBasisStatus: "UNAVAILABLE",
            costBasisReason: fill.reason
          });
          setNotice($quoteStatus, "Base receipt confirmed, but the actual token fill could not be verified. P&L will be withheld.", "warn");
        }
      } else if (receipt?.status === "FAILED") {
        updateWalletTransaction(walletAddress, buyHash, "FAILED");
        setNotice($quoteStatus, "Purchase transaction reverted on Base.", "error");
      } else {
        setNotice($quoteStatus, "Transaction submitted, but independent receipt verification is still pending. It is not counted as a completed buy.", "warn");
      }
      latestBuyContext = null;
      $buy.classList.add("hidden");
      await refreshWalletDashboard();
    } catch (error) {
      const message = error?.message || "Wallet purchase could not be completed.";
      setNotice($quoteStatus, message, "error");
      if (/simulation/i.test(message)) $quoteResult.textContent = message + "\nNo stock-buy transaction was sent.";
      $buy.disabled = false;
    } finally {
      buyInProgress = false;
      $buy.textContent = "Review & buy with wallet";
      updateControlAvailability();
    }
  }

  async function requestSellQuote() {
    latestSellContext = null;
    $sell.classList.add("hidden");
    $sell.disabled = true;
    $sellExplorer.classList.add("hidden");
    $sellBadge.textContent = "CHECKING";
    $sellBadge.className = "status warn";
    $sellResult.textContent = "";
    try {
      await loadFeatureFlags();
      if (!connectedWalletAddress) throw new Error("Connect your Coinbase Wallet through PayGuard Dashboard.");
      await assertMcpTradeIntentWalletMatches();
      if (!stockBuyFeatureFlags.buyQuoteEnabled) throw new Error("Server-side quote preparation is disabled.");
      const stock = selectedStock();
      if (!stock) throw new Error("Select a supported Coinbase tokenized stock.");
      const amount = String($sellAmount.value || "").trim();
      const atomicAmount = BigInt(parseUnits(amount, Number(stock.decimals)));
      if (atomicAmount <= 0n) throw new Error("Enter a positive stock amount.");
      setNotice($sellStatus, "Checking exact stock identity, contract risk, liquidity and a fresh 0x Base sell quote…", "warn");
      const gate = await fetchFreshSellGate(stock, amount);
      const failures = (gate.checks || []).filter(check => check.status !== "PASS")
        .map(check => check.status + " · " + check.id + ": " + check.detail);
      const low = gate.lowLiquidity && !["LOW_RISK", "BLOCKED"].includes(gate.lowLiquidity.tier) ? gate.lowLiquidity : null;
      $sellResult.textContent = [
        gate.quote
          ? "Expected USDC proceeds: " + formatUnits(gate.quote.buyAmount, 6) +
            " · Minimum USDC proceeds: " + formatUnits(gate.quote.minBuyAmount, 6)
          : "No complete executable quote was returned.",
        ...(low ? [
          "LIQUIDITY RISK: " + (low.riskLabel || low.tier),
          low.warning,
          "Eligible liquidity: " + (low.eligibleUsd === null ? "Not verified" : "$" + Number(low.eligibleUsd).toLocaleString()),
          "Source: " + (low.source || "Not reported") + " · " + (low.verificationStatus || "UNVERIFIED"),
          "Quote slippage: " + (low.slippageBps ?? "Unavailable") + " bps · ordinary limit 300 bps",
          "Locked minimum USDC: " + formatUnits(String(gate.quote?.minBuyAmount || low.minAmountOut || ""), 6),
          low.acknowledged === true ? "Liquidity risk warning confirmed." : "A separate acknowledgement is required before the wallet step."
        ] : []),
        "Sell amount: " + amount + " " + stock.symbol,
        "Network: Base Mainnet · 8453",
        "Settler registry: " + (gate.settlerRegistry?.status || "UNKNOWN"),
        ...(gate.approval?.required ? ["A separate exact-amount approval of this stock token will be required."] : []),
        ...failures,
        ...(gate.limitations || []),
        gate.quoteReady
          ? (gate.executionEnabled && stockBuyFeatureFlags.sellExecutionEnabled
              ? "All quote and security checks passed. The sale still requires separate approval (if needed), simulation, your confirmation and wallet signing."
              : "Quote is eligible, but sell wallet execution is disabled by the deployment feature flag.")
          : (gate.decision === "WARNING"
              ? "A separate risk acknowledgement is required before wallet review. All hard safety checks remain active."
              : "Sale blocked until every required identity, market, allowance, route and simulation check passes.")
      ].join("\n");
      const hardBlocked = (gate.checks || []).some(check => check.status === "UNKNOWN" || check.status === "FAIL");
      const lowSellReviewable = Boolean(gate.quote) && Boolean(low) && low.acknowledged !== true && !hardBlocked;
      const riskWarningsReviewable = Boolean(gate.quote) && !hardBlocked &&
        (gate.checks || []).some(check => check.id === "risk_evidence_confirmation" && check.status === "WARNING");
      if (gate.quoteReady || lowSellReviewable || riskWarningsReviewable) {
        latestSellContext = {
          stockAddress: stock.contract_address,
          symbol: stock.symbol,
          name: stock.name || stock.symbol,
          stockAmount: amount,
          decimals: Number(stock.decimals)
        };
      }
      const reviewable = gate.quoteReady === true || lowSellReviewable || riskWarningsReviewable;
      const executable = reviewable && gate.executionEnabled === true &&
        stockBuyFeatureFlags.sellExecutionEnabled === true;
      $sell.classList.toggle("hidden", !executable);
      $sell.disabled = !executable;
      $sellBadge.textContent = gate.quoteReady
        ? (executable ? "READY FOR WALLET REVIEW" : "ELIGIBLE · FLAG OFF")
        : (executable ? "RISK ACKNOWLEDGEMENT REQUIRED" : (gate.decision || "BLOCKED"));
      $sellBadge.className = "status " + (executable ? "ok" : "warn");
      setNotice($sellStatus,
        "Sell gate: " + (gate.decision || "UNKNOWN") +
        (gate.expiresAt ? " · Quote expires " + new Date(gate.expiresAt).toLocaleTimeString() : ""),
        executable ? "ok" : "warn");
    } catch (error) {
      $sellBadge.textContent = "BLOCKED";
      $sellBadge.className = "status risk";
      setNotice($sellStatus, error?.message || "Unable to prepare the stock sale.", "error");
    } finally {
      updateControlAvailability();
    }
  }

  async function executeStockSell() {
    if (sellInProgress) return;
    const context = latestSellContext;
    if (!context) throw new Error("There is no eligible sell quote. Check the sell quote again.");
    sellInProgress = true;
    $sell.disabled = true;
    $sell.textContent = "Preparing wallet review…";
    updateControlAvailability();
    try {
      await loadFeatureFlags();
      if (!stockBuyFeatureFlags.sellExecutionEnabled) {
        throw new Error("Stock sell wallet execution is disabled by the server feature flag.");
      }
      const provider = getWalletProvider();
      if (!provider) throw new Error("Connect your Coinbase Wallet through PayGuard Dashboard.");
      const helpers = await import("/assets/js/stockshield-sell-wallet.mjs");
      const walletAddress = await verifyWalletContext(provider);
      await assertMcpTradeIntentWalletMatches(walletAddress);
      await (await import("/assets/js/wallet-connect.mjs")).assertTradableWallet(provider, walletAddress);
      const stock = tokenizedStockDirectory.find(item =>
        item.contract_address.toLowerCase() === context.stockAddress.toLowerCase());
      if (!stock) throw new Error("This stock is no longer present in the supported Coinbase Base directory.");
      const sellAmountAtomic = String(BigInt(parseUnits(context.stockAmount, context.decimals)));
      let gate = await fetchFreshSellGate(stock, context.stockAmount);
      let lowLiquidityAcknowledged = gate.lowLiquidity?.acknowledged === true;
      let riskWarningsAcknowledged = (gate.checks || []).some(check =>
        check.id === "risk_evidence_confirmation" && check.status === "PASS");
      if (gate.lowLiquidity && !["LOW_RISK", "BLOCKED"].includes(gate.lowLiquidity.tier) && !lowLiquidityAcknowledged) {
        const review = gate.lowLiquidity;
        if (!window.confirm([
          "LIQUIDITY RISK WARNING",
          "",
          "Risk: " + (review.riskLabel || review.tier),
          review.warning,
          "Sell: " + context.stockAmount + " " + context.symbol,
          "Estimated proceeds: " + (review.amountUsd ?? "unavailable") + " USDC",
          "Eligible liquidity: " + (review.eligibleUsd === null ? "Not verified" : "$" + Number(review.eligibleUsd).toLocaleString()),
          "Source: " + (review.source || "Not reported") + " · " + (review.verificationStatus || "UNVERIFIED"),
          "Quote slippage: " + (review.slippageBps ?? "Unavailable") + " bps · ordinary limit 300 bps",
          "Locked minimum USDC: " + formatUnits(String(gate.quote?.minBuyAmount || review.minAmountOut || ""), 6),
          "",
          "Confirm this liquidity risk before any wallet approval?"
        ].join("\n"))) {
          throw new Error("Liquidity risk acknowledgement declined. No sell transaction was sent.");
        }
        lowLiquidityAcknowledged = true;
        gate = await fetchFreshSellGate(stock, context.stockAmount, {
          lowLiquidityAcknowledged,
          riskWarningsAcknowledged
        });
      }
      const riskEvidenceWarning = (gate.checks || []).find(check =>
        check.id === "risk_evidence_confirmation" && check.status === "WARNING");
      if (riskEvidenceWarning) {
        const pendingWarnings = (gate.checks || []).filter(check =>
          check.status === "WARNING" &&
          !["risk_evidence_confirmation", "low_liquidity_confirmation"].includes(check.id));
        if (!window.confirm([
          "STOCKSHIELD RISK / INCOMPLETE-EVIDENCE WARNING",
          "",
          "Stock: " + context.symbol + " · Sell: " + context.stockAmount,
          ...pendingWarnings.map(check => check.id + ": " + check.detail),
          "",
          "These warnings do not by themselves reject the sale. All hard contract, identity, pause, quote and transaction checks remain active.",
          "Acknowledge these StockShield warnings before wallet review?"
        ].join("\n"))) {
          throw new Error("StockShield risk acknowledgement declined. No sell transaction was sent.");
        }
        riskWarningsAcknowledged = true;
        gate = await fetchFreshSellGate(stock, context.stockAmount, {
          lowLiquidityAcknowledged,
          riskWarningsAcknowledged
        });
      }
      helpers.assertReadySellGate(gate, {
        walletAddress, stockAddress: context.stockAddress, sellAmountAtomic
      });

      let allowance = await helpers.readExactStockAllowance(provider, {
        tokenAddress: context.stockAddress,
        owner: walletAddress,
        spender: ZEROEX_ALLOWANCE_HOLDER,
        requiredAmount: sellAmountAtomic
      });
      // If approval is needed or an older allowance is not exact, replace it with
      // the exact amount. A reverted approval simulation blocks the sale.
      if (gate.approval?.required || !allowance.exact) {
        const approvalTx = helpers.buildExactStockApprovalTransaction({
          from: walletAddress,
          tokenAddress: context.stockAddress,
          spender: ZEROEX_ALLOWANCE_HOLDER,
          amount: sellAmountAtomic
        });
        const approvalSimulation = await helpers.simulateExactStockApproval(
          provider, approvalTx, sellAmountAtomic
        );
        const approvalPrompt = [
          "Review the exact stock-token approval before the sale.",
          "",
          "Stock: " + context.symbol + " · " + context.name,
          "Token: " + context.stockAddress,
          "Spender: " + ZEROEX_ALLOWANCE_HOLDER,
          "Exact allowance: " + context.stockAmount + " " + context.symbol,
          "Network: Base Mainnet (8453)",
          "Preflight: " + approvalSimulation.status + " · read-only eth_call",
          "",
          "This approval is a separate transaction. No stock will be sold by approving."
        ].join("\n");
        if (!window.confirm(approvalPrompt)) {
          throw new Error("Stock approval cancelled. No sell transaction was sent.");
        }
        await verifyWalletContext(provider);
        const approvalHash = await provider.request({
          method: "eth_sendTransaction", params: [approvalTx]
        });
        if (!HASH_RE.test(String(approvalHash || ""))) {
          throw new Error("Wallet did not return a valid stock-approval transaction hash.");
        }
        const approvalReceipt = await waitForWalletReceipt(
          approvalHash, walletAddress, context.stockAddress, 30_000
        );
        if (approvalReceipt?.status !== "CONFIRMED" || approvalReceipt.verified !== true) {
          throw new Error(approvalReceipt?.status === "FAILED"
            ? "Stock-token approval failed on Base. No sell transaction was sent."
            : "Stock-token approval is not independently confirmed. No sell transaction was sent.");
        }
        allowance = await helpers.readExactStockAllowance(provider, {
          tokenAddress: context.stockAddress,
          owner: walletAddress,
          spender: ZEROEX_ALLOWANCE_HOLDER,
          requiredAmount: sellAmountAtomic
        });
        if (!allowance.exact) {
          throw new Error("Base did not report the exact requested stock-token allowance. Sale blocked.");
        }
        gate = await fetchFreshSellGate(stock, context.stockAmount, {
          lowLiquidityAcknowledged,
          riskWarningsAcknowledged
        });
        helpers.assertReadySellGate(gate, {
          walletAddress, stockAddress: context.stockAddress, sellAmountAtomic
        });
        if (gate.approval?.required) {
          throw new Error("The fresh 0x sell quote still reports insufficient stock-token allowance. Sale blocked.");
        }
      } else if (!allowance.sufficient || !allowance.exact) {
        throw new Error("The on-chain stock-token allowance does not equal the exact sell amount. Sale blocked.");
      }

      const sellTx = helpers.buildSellTransaction({
        from: walletAddress,
        chainId: await provider.request({ method: "eth_chainId" }),
        gate,
        walletAddress,
        stockAddress: context.stockAddress,
        sellAmountAtomic
      });
      setNotice($sellStatus, "Running a read-only Base eth_call simulation. Nothing has been signed or submitted.", "warn");
      const simulation = await helpers.simulateBaseSellTransaction(provider, sellTx);
      const expectedUsdc = formatUnits(gate.quote.buyAmount, 6);
      const minimumUsdc = formatUnits(gate.quote.minBuyAmount, 6);
      const sellPrompt = [
        "Review your stock sale before opening your wallet.",
        "",
        "Stock: " + context.symbol + " · " + context.name,
        "Contract: " + context.stockAddress,
        "Network: Base Mainnet (8453)",
        "Sell: " + context.stockAmount + " " + context.symbol,
        "Expected proceeds: " + expectedUsdc + " USDC",
        "Minimum proceeds: " + minimumUsdc + " USDC",
        "Slippage: " + (gate.quote.slippageBps ?? 100) + " bps",
        "0x Settler registry: " + (gate.settlerRegistry?.status || "UNKNOWN"),
        "Preflight: " + simulation.status + " · read-only Base eth_call",
        "",
        "Only your connected wallet can submit this transaction. Check the wallet's transaction and gas before confirming."
      ].join("\n");
      if (!window.confirm(sellPrompt)) throw new Error("Stock sale cancelled. No sell transaction was sent.");
      // The dialog may have remained open while the account or network changed.
      // Re-check wallet identity and quote expiry immediately before signing.
      await verifyWalletContext(provider);
      await loadFeatureFlags();
      if (!stockBuyFeatureFlags.sellExecutionEnabled) {
        throw new Error("Sell execution was disabled before wallet submission. No sale was sent.");
      }
      helpers.assertReadySellGate(gate, {
        walletAddress, stockAddress: context.stockAddress, sellAmountAtomic, now: Date.now()
      });
      const finalAllowance = await helpers.readExactStockAllowance(provider, {
        tokenAddress: context.stockAddress,
        owner: walletAddress,
        spender: ZEROEX_ALLOWANCE_HOLDER,
        requiredAmount: sellAmountAtomic
      });
      if (!finalAllowance.exact) {
        throw new Error("The exact stock-token allowance changed before wallet submission. Sale blocked; request a fresh quote.");
      }
      const finalSimulation = await helpers.simulateBaseSellTransaction(provider, sellTx);
      if (finalSimulation.status !== "SIMULATED") {
        throw new Error("The final Base sell simulation did not pass. No sale was sent.");
      }
      $sell.textContent = "Waiting for wallet approval…";
      const sellHash = await provider.request({
        method: "eth_sendTransaction", params: [sellTx]
      });
      if (!HASH_RE.test(String(sellHash || ""))) {
        throw new Error("Wallet did not return a valid stock-sale transaction hash.");
      }
      const record = helpers.createWalletSellTransactionRecord({
        hash: sellHash,
        walletAddress,
        stockAddress: context.stockAddress,
        symbol: context.symbol,
        stockDecimals: context.decimals,
        stockAmountAtomic: sellAmountAtomic,
        minUsdcOutputAtomic: gate.quote.minBuyAmount,
        status: "PENDING"
      });
      saveWalletTransaction(record);
      $sellExplorer.href = "https://basescan.org/tx/" + sellHash;
      $sellExplorer.classList.remove("hidden");
      $sellResult.textContent = "Sale submitted: " + sellHash +
        "\nWaiting for the independently verified Base receipt. No proceeds or realized P&L are counted until the actual receipt transfer logs reconcile.";
      setNotice($sellStatus, "Sale submitted by your wallet. Waiting for independent Base receipt verification…", "warn");
      latestSellContext = null;
      $sell.classList.add("hidden");
      const receipt = await waitForWalletReceipt(sellHash, walletAddress, ZEROEX_ALLOWANCE_HOLDER, 30_000);
      if (receipt?.status === "CONFIRMED" && receipt.verified === true) {
        const fill = helpers.extractVerifiedSellFill(record, receipt);
        if (fill.status === "VERIFIED") {
          const { status, ...metadata } = fill;
          updateWalletTransaction(walletAddress, sellHash, "CONFIRMED", metadata);
          $sellResult.textContent = "Verified sale: " +
            formatUnits(fill.actualStockSoldAtomic, context.decimals) + " " + context.symbol +
            " sold · actual proceeds " + formatUnits(fill.actualUsdcReceivedAtomic, 6) + " USDC" +
            "\nReceipt transfer logs independently matched the requested stock amount and minimum quoted proceeds.";
          setNotice($sellStatus, "Base sale receipt verified. Actual stock sold and USDC proceeds were derived from on-chain Transfer logs.", "ok");
        } else {
          updateWalletTransaction(walletAddress, sellHash, "CONFIRMED", {
            receiptVerified: false,
            realizedPnlStatus: "UNAVAILABLE",
            realizedPnlReason: fill.reason
          });
          setNotice($sellStatus, "Base transaction is confirmed, but the actual fill could not be reconciled. Realized P&L is withheld.", "warn");
        }
      } else if (receipt?.status === "FAILED") {
        updateWalletTransaction(walletAddress, sellHash, "FAILED");
        setNotice($sellStatus, "Stock sale reverted on Base. No sale fill or realized P&L is recorded.", "error");
      } else {
        setNotice($sellStatus, "Sale is submitted but receipt verification is pending. It is not yet counted as a completed sale. Do not submit it again.", "warn");
      }
      await refreshWalletDashboard();
    } catch (error) {
      setNotice($sellStatus, error?.message || "Wallet stock sale could not be completed.", "error");
    } finally {
      sellInProgress = false;
      $sell.textContent = "Review & sell with wallet";
      updateControlAvailability();
    }
  }

  $connect.addEventListener("click", connectBaseWallet);
  $("connectBaseAccountBtn")?.addEventListener("click", () => connectBaseWallet("base-account"));
  $refresh.addEventListener("click", refreshWalletDashboard);
  $loadMcpTradeIntent.addEventListener("click", loadMcpTradeIntent);
  $stock.addEventListener("change", () => {
    latestBuyContext = null;
    $buy.classList.add("hidden");
    updateControlAvailability();
  });
  $quote.addEventListener("click", requestBuyQuote);
  $onrampCountry.addEventListener("change", () => {
    onrampOptions = null; onrampQuote = null; $onrampSubdivision.value = "";
    $onrampOpenCheckout.classList.add("hidden"); $onrampResult.textContent = "";
    loadCoinbaseOnrampOptions().catch(() => {});
  });
  $onrampLoadOptions.addEventListener("click", () => loadCoinbaseOnrampOptions());
  $onrampCurrency.addEventListener("change", () => { onrampQuote = null; $onrampOpenCheckout.classList.add("hidden"); updateControlAvailability(); });
  $onrampMethod.addEventListener("change", () => { onrampQuote = null; $onrampOpenCheckout.classList.add("hidden"); updateControlAvailability(); });
  $onrampSubdivision.addEventListener("change", () => { onrampOptions = null; onrampQuote = null; $onrampOpenCheckout.classList.add("hidden"); loadCoinbaseOnrampOptions().catch(() => {}); });
  $onrampAmount.addEventListener("input", () => { onrampQuote = null; $onrampOpenCheckout.classList.add("hidden"); updateControlAvailability(); });
  $onrampCreateQuote.addEventListener("click", createCoinbaseOnrampQuote);
  $onrampOpenCheckout.addEventListener("click", openCoinbaseOnrampCheckout);
  $buy.addEventListener("click", executeStockBuy);
  $sellQuote.addEventListener("click", requestSellQuote);
  $sell.addEventListener("click", executeStockSell);
  $amount.addEventListener("input", () => {
    latestX402PaidContext = null;
    latestBuyContext = null;
    $buy.classList.add("hidden");
    updateControlAvailability();
  });
  $sellAmount.addEventListener("input", () => {
    latestX402PaidContext = null;
    latestSellContext = null;
    $sell.classList.add("hidden");
    updateControlAvailability();
  });
  $stock.addEventListener("change", () => {
    latestX402PaidContext = null;
    activeX402Intent = null;
    latestBuyContext = null;
    latestSellContext = null;
    $buy.classList.add("hidden");
    $sell.classList.add("hidden");
    $sellBadge.textContent = "CHECK STOCK";
    $sellResult.textContent = "";
    updateControlAvailability();
  });
  $moreActivity.addEventListener("click", loadMoreWalletActivity);
  $moreHoldings.addEventListener("click", loadMoreWalletHoldings);

  captureMcpTradeIntentFromUrl();

  (async () => {
    await Promise.all([loadFeatureFlags(), loadTokenizedStockDirectory()]);
    updateControlAvailability();
    if (!window.ethereum) {
      $walletStatus.textContent = "No injected wallet is detected. Connect a Base-compatible wallet when you are ready; no wallet is accessed before you click Connect.";
    }
  })();
})();