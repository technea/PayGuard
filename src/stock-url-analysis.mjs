import { getRegistrableDomain } from "./domain-intelligence.mjs";
const DATASET_VERIFIED_AT = "2026-12-12T00:00:00.000Z";
const COMPANY_DOMAINS = Object.freeze([
  ["Apple","AAPL","apple.com"],["Microsoft","MSFT","microsoft.com"],["NVIDIA","NVDA","nvidia.com"],
  ["Amazon","AMZN","amazon.com"],["Alphabet","GOOGL","abc.xyz"],["Meta","META","meta.com"],
  ["Tesla","TSLA","tesla.com"],["Berkshire Hathaway","BRK.B","berkshirehathaway.com"],
  ["JPMorgan Chase","JPM","jpmorganchase.com"],["Walmart","WMT","walmart.com"],["Eli Lilly","LLY","lilly.com"],
  ["Broadcom","AVGO","broadcom.com"],["Oracle","ORCL","oracle.com"],["Costco","COST","costco.com"],
  ["Visa","V","visa.com"],["Mastercard","MA","mastercard.com"],["Netflix","NFLX","netflix.com"],
  ["AMD","AMD","amd.com"],["Salesforce","CRM","salesforce.com"],["Adobe","ADBE","adobe.com"],
  ["Qualcomm","QCOM","qualcomm.com"],["Cisco","CSCO","cisco.com"],["IBM","IBM","ibm.com"],
  ["Intel","INTC","intel.com"],["Uber","UBER","uber.com"],["Airbnb","ABNB","airbnb.com"],
  ["Disney","DIS","thewaltdisneycompany.com"],["Coca-Cola","KO","coca-colacompany.com"],
  ["PepsiCo","PEP","pepsico.com"],["McDonald's","MCD","mcdonalds.com"],["Nike","NKE","nike.com"],
  ["Procter & Gamble","PG","pg.com"],["Home Depot","HD","homedepot.com"],["Chevron","CVX","chevron.com"],
  ["Exxon Mobil","XOM","exxonmobil.com"],["Toyota","TM","toyota.com"],["Sony","SONY","sony.com"],
  ["TSMC","TSM","tsmc.com"],["ASML","ASML","asml.com"],["SAP","SAP","sap.com"],["HSBC","HSBC","hsbc.com"],
  ["Novartis","NVS","novartis.com"],["Roche","RHHBY","roche.com"],["AstraZeneca","AZN","astrazeneca.com"],
  ["Pfizer","PFE","pfizer.com"],["Merck","MRK","merck.com"],["Novo Nordisk","NVO","novonordisk.com"],
  ["LVMH","MC","lvmh.com"],["L'Oréal","OR","loreal.com"],["Siemens","SIE","siemens.com"],
  ["Schneider Electric","SU","se.com"],["Caterpillar","CAT","caterpillar.com"],
  ["GE Aerospace","GE","geaerospace.com"],["Boeing","BA","boeing.com"],["Lockheed Martin","LMT","lockheedmartin.com"],
  ["Goldman Sachs","GS","goldmansachs.com"],["Morgan Stanley","MS","morganstanley.com"],
  ["Bank of America","BAC","bankofamerica.com"],["BlackRock","BLK","blackrock.com"],["PayPal","PYPL","paypal.com"]
].map(([company_name,ticker,registered_domain])=>Object.freeze(registered_domain==="apple.com"?{
  company_name,ticker,registered_domain,verification_status:"VERIFIED",
  verified_at:DATASET_VERIFIED_AT,verification_basis:"AUTHORITATIVE_OFFICIAL_EVIDENCE",
  verification_source:"https://www.sec.gov/Archives/edgar/data/320193/000032019326000026/aapl-20260926.htm",
  investor_relations_url:"https://investor.apple.com/investor-relations/",
  approved_subdomains:Object.freeze(["investor.apple.com"])
  }:{
  company_name,ticker,registered_domain,verification_status:"UNVERIFIED_CANDIDATE",
  verified_at:null,verification_basis:"CANDIDATE_DOMAIN_ONLY",
  verification_source:null,investor_relations_url:null,approved_subdomains:Object.freeze([])
})));

const levenshtein = (a,b) => {
  const row = Array.from({length:b.length+1},(_,i)=>i);
  for(let i=1;i<=a.length;i++){
    let prev=row[0]; row[0]=i;
    for(let j=1;j<=b.length;j++){
      const old=row[j];
      row[j]=Math.min(row[j]+1,row[j-1]+1,prev+(a[i-1]===b[j-1]?0:1));
      prev=old;
    }
  }
  return row[b.length];
};
const hostToAscii = host => {
  try { return new URL("https://"+host).hostname.toLowerCase(); } catch { return ""; }
};
function parseStockUrl(raw) {
  if(typeof raw!=="string" || !raw.trim() || raw.length>2048 || /[\u0000-\u0020\u007f]/.test(raw)) throw new TypeError("Enter a valid HTTP or HTTPS URL.");
  const trimmed=raw.trim();
  const explicitScheme=trimmed.match(/^([a-z][a-z0-9+.-]*):/i);
  if(explicitScheme && !/^https?$/i.test(explicitScheme[1])) throw new TypeError("Only HTTP and HTTPS URLs are accepted.");
  const candidate=/^https?:\/\//i.test(trimmed)?trimmed:"https://"+trimmed;
  let url;
  try { url=new URL(candidate); } catch { throw new TypeError("Enter a valid HTTP or HTTPS URL."); }
  if(!["http:","https:"].includes(url.protocol) || !url.hostname || url.username || url.password) throw new TypeError("Only public HTTP/HTTPS URLs without embedded credentials are accepted.");
  const host=hostToAscii(url.hostname);
  if(!host || host==="localhost" || host.endsWith(".localhost") || host.endsWith(".local") || /^\d+(?:\.\d+){3}$/.test(host) || host.includes(":")) throw new TypeError("A public company website hostname is required.");
  return {url,host,registeredDomain:getRegistrableDomain(host)||host.split(".").slice(-2).join(".")};
}

export function matchStockCompanyDomain(host, registry=COMPANY_DOMAINS) {
  const normalized=hostToAscii(host);
  if(!normalized) return null;
  return registry.find(company=>normalized===company.registered_domain ||
    normalized==="www."+company.registered_domain ||
    (company.approved_subdomains||[]).some(subdomain=>normalized===hostToAscii(subdomain))) || null;
}

function findUnapprovedSubdomain(host, registry=COMPANY_DOMAINS) {
  return registry.find(company=>host.endsWith("."+company.registered_domain) &&
    host!=="www."+company.registered_domain &&
    !(company.approved_subdomains||[]).some(subdomain=>host===hostToAscii(subdomain))) || null;
}

function detectLookalikes(host) {
  const findings=[];
  for(const company of COMPANY_DOMAINS){
    const domain=company.registered_domain, brand=domain.split(".")[0];
    if(host===domain || host.endsWith("."+domain)) continue;
    const labels=host.split(".");
    const registered=labels.slice(-2).join(".");
    const candidateLabel=registered.split(".")[0];
    const close=levenshtein(candidateLabel,brand)<=1 && candidateLabel!==brand;
    const embedded=host.includes(domain) || host.includes(brand+"-") || host.includes("-"+brand);
    const brandish=labels.some(label=>label===brand || label.startsWith(brand+"-") || label.endsWith("-"+brand));
    if(close || embedded || brandish){
      findings.push({company:company.company_name,ticker:company.ticker,reference_domain:domain,matched_host:host,
        reason:close?"POSSIBLE_TYPO_OR_CHARACTER_SUBSTITUTION":"BRAND_NAME_EMBEDDED_IN_UNRELATED_HOST"});
    }
  }
  return findings.slice(0,5);
}

function normalizeThreatIntel(threatIntel) {
  if(!threatIntel || typeof threatIntel!=="object") return {provider:null,status:"UNAVAILABLE",matched:false,risk_level:"UNKNOWN",sources:[],scope:null};
  const sources=Array.isArray(threatIntel.sourceFlags)?threatIntel.sourceFlags.filter(value=>typeof value==="string"):
    Array.isArray(threatIntel.sources)?threatIntel.sources.filter(value=>typeof value==="string"):[];
  return {
    provider:typeof threatIntel.provider==="string"?threatIntel.provider:null,
    status:typeof threatIntel.status==="string"?threatIntel.status:"UNKNOWN",
    matched:threatIntel.matched===true,
    risk_level:typeof threatIntel.riskLevel==="string"?threatIntel.riskLevel:"UNKNOWN",
    sources,
    scope:typeof threatIntel.matchScope==="string"?threatIntel.matchScope:null
  };
}

export function analyzeStockUrl(rawUrl,{threatIntel=null}={}) {
  const parsed=parseStockUrl(rawUrl);
  const company=matchStockCompanyDomain(parsed.host);
  const unapprovedSubdomain=company?null:findUnapprovedSubdomain(parsed.host);
  const lookalikes=detectLookalikes(parsed.host);
  const intel=normalizeThreatIntel(threatIntel);
  const threatMatch=intel.matched && intel.status==="MATCH" && ["CRITICAL","HIGH"].includes(intel.risk_level.toUpperCase());
  const domainStatus=lookalikes.length?"SUSPICIOUS_LOOKALIKE":company?.verification_status||"NO_VERIFIED_MATCH";
  const verdict=lookalikes.length?"SUSPICIOUS_LOOKALIKE":threatMatch?"THREAT_MATCH":domainStatus;
  const structuralFlags=[...(parsed.url.protocol==="http:"?["NOT_HTTPS"]:[]),...(parsed.host.split(".").some(label=>label.startsWith("xn--"))?["PUNYCODE_HOSTNAME"]:[])];
  if(unapprovedSubdomain) structuralFlags.push("UNAPPROVED_SUBDOMAIN");
  const candidate=company||unapprovedSubdomain;
  const matchedOfficialDomain=company?.verification_status==="VERIFIED"?company.registered_domain:null;
  const reason=lookalikes.length?"The hostname contains a possible company-brand lookalike signal; ownership or maliciousness is not established.":
    threatMatch?"A separate threat-intelligence source reports a high-confidence match; issuer-domain verification is shown independently.":
    company?.verification_status==="VERIFIED"?(candidate?.verification_basis==="OFFICIAL_COMPANY_DOMAIN"?"The hostname matches the official company domain recorded for this issuer. This does not independently verify any token, investment offer or contract.":"The hostname matches an issuer domain with recorded official evidence. This does not verify any token, investment offer or contract."):
    company?"This canonical domain is in the supplied candidate list but has not been independently verified.":
    unapprovedSubdomain?"This hostname is under a listed candidate domain, but the subdomain is not explicitly approved and is not treated as an issuer match.":
    "No issuer-domain match is present in the supplied candidate registry; absence from the registry does not establish maliciousness.";
  const evidence=[
    ...(company?["CANONICAL_CANDIDATE_DOMAIN_MATCH"]:[]),
    ...(unapprovedSubdomain?["SUBDOMAIN_NOT_EXPLICITLY_APPROVED"]:[]),
    ...(lookalikes.map(item=>item.reason)),
    ...(threatMatch?["SUPPLEMENTARY_THREAT_INTELLIGENCE_HIGH_CONFIDENCE_MATCH"]:[]),
    ...(matchedOfficialDomain?[candidate?.verification_basis==="OFFICIAL_COMPANY_DOMAIN"?"OFFICIAL_COMPANY_DOMAIN_MATCH":"OFFICIAL_DOMAIN_EVIDENCE_RECORDED"]:[]),
    ...(!candidate&&!lookalikes.length?["NO_VERIFIED_COMPANY_DOMAIN_MATCH"]:[])
  ];
  return {
    submitted_url:rawUrl,
    normalized_url:parsed.url.toString(),
    host:parsed.host,
    registered_domain:parsed.registeredDomain,
    verdict,
    reason,
    domain_verification:{
      status:domainStatus,
      company:candidate?.company_name||null,
      ticker:candidate?.ticker||null,
      canonical_domain:candidate?.registered_domain||null,
      matched_official_domain:matchedOfficialDomain,
      verification_status:candidate?.verification_status||null,
      verified_at:candidate?.verified_at||null,
      verification_basis:candidate?.verification_basis||null,
      verification_source:candidate?.verification_source||null,
      investor_relations_url:candidate?.investor_relations_url||null,
      approved_subdomains:[...(candidate?.approved_subdomains||[])],
      subdomain_authorized:company!==null,
      structural_flags:structuralFlags,
      lookalikes
    },
    lookalike_warnings:lookalikes,
    threat_intelligence:{...intel,high_confidence_match:threatMatch},
    evidence,
    notice:"This check concerns issuer-domain matching only. It does not authenticate a tokenized stock, investment offer, wallet, smart contract, or transaction. A domain not in the candidate list is not automatically malicious.",
    advisory_only:true
  };
}

export const stockUrlCompanyCount=COMPANY_DOMAINS.length;
export const stockUrlCompanies=COMPANY_DOMAINS;
