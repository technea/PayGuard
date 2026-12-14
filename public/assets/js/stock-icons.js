(() => {
  "use strict";

  const BRAND_SLUGS = Object.freeze({
    AAPL: "apple", AMD: "amd", AMZN: "amazon", ANT: "anthropic", ARM: "arm", AVGO: "broadcom", BIDU: "baidu", BILI: "bilibili", BUD: "anheuserbuschinbev", GOOGL: "google", HIMS: "hims", HSAI: "hesai", INFY: "infosys", LLY: "elililly", LI: "li-auto", META: "meta", MRVL: "marvelltechnology", MSFT: "microsoft", MSTR: "strategy", MU: "microntechnology", NFLX: "netflix", NIO: "nio", NOK: "nokia", NVDA: "nvidia", NVO: "novo-nordisk", ORCL: "oracle", PDD: "pinduoduo", PLTR: "palantir", SAP: "sap", SAN: "santander", SE: "sea", SNDK: "sandisk", SKHY: "skhynix", SONY: "sony", SPCX: "spacex", TSLA: "tesla", UL: "unilever", VALE: "vale", WRD: "weride",
    BAC: "bankofamerica", BRK: "berkshirehathaway", CAT: "caterpillar", C: "citi", COIN: "coinbase", COST: "costco", CRM: "salesforce", CSCO: "cisco", CVX: "chevron", DIS: "disneyplus", GOOG: "google", HD: "homedepot", IBM: "ibm", INTC: "intel", JNJ: "johnsonandjohnson", JPM: "jpmorgan", KO: "cocacola", MCD: "mcdonalds", NKE: "nike", PEP: "pepsi", PFE: "pfizer", PYPL: "paypal", QCOM: "qualcomm", SBUX: "starbucks", T: "att", TGT: "target", UBER: "uber", UNH: "unitedhealthgroup", V: "visa", VZ: "verizon", WMT: "walmart", XOM: "exxonmobil"
  });

  const cleanTicker = (value) => String(value || "").trim().toUpperCase().replace(/C$/, "").replace(/[^A-Z0-9.]/g, "");
  const initials = (stock, ticker) => String(ticker || stock?.symbol || stock?.name || "ASSET").replace(/[^A-Z0-9]/gi, "").slice(0, 5).toUpperCase() || "ASSET";
  const fallbackIcon = (label) => "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="1" y="1" width="62" height="62" rx="31" fill="#0b1218"/><text x="32" y="35" fill="#e2e8f0" font-family="Arial,sans-serif" font-size="' + (label.length > 3 ? 17 : 22) + '" font-weight="700" text-anchor="middle" dominant-baseline="middle">' + label + '</text></svg>');
  const safeIconUrl = (value) => {
    try { return new URL(value).protocol === "https:" ? value : null; }
    catch { return null; }
  };

  window.PayGuardStockIcons = Object.freeze({
    resolve(stock, ticker) {
      const normalized = cleanTicker(ticker || stock?.underlying_ticker || stock?.symbol);
      const slug = Object.prototype.hasOwnProperty.call(BRAND_SLUGS, normalized) ? BRAND_SLUGS[normalized] : null;
      const fallback = initials(stock, normalized);
      return {
        url: safeIconUrl(stock?.icon_url) || (slug ? "https://cdn.simpleicons.org/" + slug : fallbackIcon(fallback)),
        fallback,
        fallbackUrl: fallbackIcon(fallback),
        brand: slug || null,
      };
    },
  });
})();
