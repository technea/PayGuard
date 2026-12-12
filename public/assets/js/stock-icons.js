(() => {
  "use strict";

  const BRAND_SLUGS = Object.freeze({
    AAPL: "apple", AMD: "amd", AMZN: "amazon", AVGO: "broadcom", BAC: "bankofamerica", BRK: "berkshirehathaway", CAT: "caterpillar", C: "citi", COIN: "coinbase", COST: "costco", CRM: "salesforce", CSCO: "cisco", CVX: "chevron", DIS: "disneyplus", GOOGL: "google", GOOG: "google", HD: "homedepot", IBM: "ibm", INTC: "intel", JNJ: "johnsonandjohnson", JPM: "jpmorgan", KO: "cocacola", MCD: "mcdonalds", META: "meta", MSFT: "microsoft", NFLX: "netflix", NKE: "nike", NVDA: "nvidia", ORCL: "oracle", PEP: "pepsi", PFE: "pfizer", PLTR: "palantir", PYPL: "paypal", QCOM: "qualcomm", SBUX: "starbucks", T: "att", TGT: "target", TSLA: "tesla", UBER: "uber", UNH: "unitedhealthgroup", V: "visa", VZ: "verizon", WMT: "walmart", XOM: "exxonmobil"
  });

  const cleanTicker = (value) => String(value || "").trim().toUpperCase().replace(/C$/, "").replace(/[^A-Z0-9.]/g, "");
  const initials = (stock, ticker) => String(ticker || stock?.symbol || stock?.name || "ASSET").replace(/[^A-Z0-9]/gi, "").slice(0, 3).toUpperCase() || "ASSET";

  window.PayGuardStockIcons = Object.freeze({
    resolve(stock, ticker) {
      const normalized = cleanTicker(ticker || stock?.underlying_ticker || stock?.symbol);
      const slug = BRAND_SLUGS[normalized];
      return {
        url: slug ? `https://cdn.simpleicons.org/${slug}` : null,
        fallback: initials(stock, normalized),
        brand: slug || null,
      };
    },
  });
})();
