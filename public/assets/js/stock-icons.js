(() => {
  "use strict";

  const BRAND_SLUGS = Object.freeze({
    AAPL: "apple", AMD: "amd", AMZN: "amazon", ANT: "anthropic", ARM: "arm", AVGO: "broadcom", BIDU: "baidu", BILI: "bilibili", BUD: "anheuserbuschinbev", GOOGL: "google", HIMS: "hims", HSAI: "hesai", INFY: "infosys", LLY: "elililly", LI: "li-auto", META: "meta", MRVL: "marvelltechnology", MSFT: "microsoft", MSTR: "strategy", MU: "microntechnology", NFLX: "netflix", NIO: "nio", NOK: "nokia", NVDA: "nvidia", NVO: "novo-nordisk", ORCL: "oracle", PDD: "pinduoduo", PLTR: "palantir", SAP: "sap", SAN: "santander", SE: "sea", SNDK: "sandisk", SKHY: "skhynix", SONY: "sony", SPCX: "spacex", TSLA: "tesla", UL: "unilever", VALE: "vale", WRD: "weride",
    BAC: "bankofamerica", BRK: "berkshirehathaway", CAT: "caterpillar", C: "citigroup", COIN: "coinbase", COST: "costco", CRM: "salesforce", CSCO: "cisco", CVX: "chevron", DIS: "disney", GOOG: "google", HD: "homedepot", IBM: "ibm", INTC: "intel", JNJ: "johnsonandjohnson", JPM: "jpmorgan", KO: "cocacola", MCD: "mcdonalds", NKE: "nike", PEP: "pepsi", PFE: "pfizer", PYPL: "paypal", QCOM: "qualcomm", SBUX: "starbucks", T: "att", TGT: "target", UBER: "uber", UNH: "unitedhealthgroup", V: "visa", VZ: "verizon", WMT: "walmart", XOM: "exxonmobil", ABBV: "abbvie", ABT: "abbott", ACN: "accenture", ADBE: "adobe", ADI: "analogdevices", ADP: "adp", AMAT: "appliedmaterials", AMGN: "amgen", AXP: "americanexpress", BA: "boeing", BABA: "alibaba", BMY: "bristolmyerssquibb", BX: "blackstone", CMCSA: "comcast", COP: "conocophillips", DE: "deere", DELL: "dell", DHR: "danaher", F: "ford", GE: "ge", GILD: "gilead", GS: "goldmansachs", HON: "honeywell", HSBC: "hsbc", LMT: "lockheedmartin", LOW: "lowes", MA: "mastercard", MDT: "medtronic", MMM: "3m", MRK: "merck", MS: "morganstanley", NEM: "newmont", NOW: "servicenow", RTX: "rtx", SNY: "sanofi", TMO: "thermofisher", TM: "toyota", TSM: "tsmc", TXN: "texasinstruments", UPS: "ups", WFC: "wellsfargo", RACE: "ferrari", RIO: "riotinto", SHOP: "shopify", SNOW: "snowflake", TTD: "tradedesk", ZM: "zoom"
  });

  // NVIDIA uses its official Simple Icons mark: https://cdn.simpleicons.org/nvidia\n  // Coinbase token symbols use a lowercase trailing "c" (for example AAPLc).
  // Keep uppercase-C tickers such as BAC and the standalone C ticker intact.
  const cleanTicker = (value) => String(value || "").trim().replace(/c$/, "").toUpperCase().replace(/[^A-Z0-9.]/g, "");
  const initials = (stock, ticker) => {
    const words = String(stock?.name || "").replace(/\b(inc|corp|corporation|company|plc|limited|ltd)\b/gi, "").trim().split(/\s+/).filter(Boolean);
    const fromName = words.length > 1 ? words.slice(0, 2).map((word) => word[0]).join("") : "";
    return String(fromName || ticker || stock?.symbol || "SS").replace(/[^A-Z0-9]/gi, "").slice(0, 3).toUpperCase() || "SS";
  };
  const fallbackSvg = (label, ticker) => {
    const seed = Array.from(String(ticker || label)).reduce((sum, char) => ((sum * 31) + char.charCodeAt(0)) >>> 0, 7);
    const hue = seed % 360;
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="1" y="1" width="62" height="62" rx="18" fill="#101923" stroke="hsl(' + hue + ' 55% 60%)" stroke-opacity=".65"/><path d="M10 48 25 33l9 8 18-22" fill="none" stroke="hsl(' + hue + ' 68% 54%)" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/><text x="32" y="25" fill="#f3f6fa" font-family="Arial,sans-serif" font-size="16" font-weight="700" text-anchor="middle">' + label + '</text></svg>';
    return "data:image/svg+xml," + encodeURIComponent(svg);
  };

  window.PayGuardStockIcons = Object.freeze({
    resolve(stock, ticker) {
      const normalized = cleanTicker(stock?.underlying_ticker || ticker || stock?.symbol);
      const slug = Object.prototype.hasOwnProperty.call(BRAND_SLUGS, normalized) ? BRAND_SLUGS[normalized] : null;
      const fallback = initials(stock, normalized);
      const fallbackUrl = fallbackSvg(fallback, normalized);
      return {
        url: slug ? `https://cdn.simpleicons.org/${slug}` : fallbackUrl,
        fallbackUrl,
        fallback,
        brand: slug || null,
      };
    },
  });
})();
