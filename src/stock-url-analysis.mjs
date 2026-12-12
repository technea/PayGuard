const COMPANY_DOMAINS = [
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
].map(([company_name,ticker,registered_domain])=>{
  if(registered_domain==="apple.com") return {
    company_name,ticker,registered_domain,verification_status:"VERIFIED",
    verified_at:"2026-12-12T00:00:00.000Z",
    verification_source:"https://www.sec.gov/Archives/edgar/data/320193/000032019326000026/aapl-20260926.htm",
    investor_relations_url:"https://investor.apple.com/investor-relations/",
    approved_subdomains:["investor.apple.com"]
  };
  return {company_name,ticker,registered_domain,verification_status:"UNVERIFIED_CANDIDATE",
    verified_at:null,verification_source:null,investor_relations_url:null,approved_subdomains:[]};
});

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
  return {url,host,registeredDomain:host.split(".").slice(-2).join(".")};
}
function detectLookalikes(host) {
  const findings=[];
  for(const c of COMPANY_DOMAINS){
    const domain=c.registered_domain, brand=domain.split(".")[0];
    if(host===domain || host.endsWith("."+domain)) continue;
    const labels=host.split(".");
    const registered=labels.slice(-2).join(".");
    const candidateLabel=registered.split(".")[0];
    const close=levenshtein(candidateLabel,brand)<=1 && candidateLabel!==brand;
    const embedded=host.includes(domain) || host.includes(brand+"-") || host.includes("-"+brand);
    const brandish=labels.some(label=>label===brand || label.startsWith(brand+"-") || label.endsWith("-"+brand));
    if(close || embedded || brandish){
      findings.push({company:c.company_name,ticker:c.ticker,reference_domain:domain,matched_host:host,
        reason:close?"POSSIBLE_TYPO_OR_CHARACTER_SUBSTITUTION":"BRAND_NAME_EMBEDDED_IN_UNRELATED_HOST"});
    }
  }
  return findings.slice(0,5);
}
export function analyzeStockUrl(rawUrl,{threatIntel=null,ml=null}={}) {
  const parsed=parseStockUrl(rawUrl);
  const company=COMPANY_DOMAINS.find(c=>parsed.host===c.registered_domain || parsed.host.endsWith("."+c.registered_domain));
  const lookalikes=detectLookalikes(parsed.host);
  const listed=threatIntel?.status==="MATCH" && threatIntel?.matched===true &&
    ["CRITICAL","HIGH"].includes(threatIntel?.riskLevel);
  const verdict=listed?"PHISHING_CONFIRMED":lookalikes.length?"SUSPICIOUS_LOOKALIKE":"UNVERIFIED";
  return {
    submitted_url:rawUrl,normalized_url:parsed.url.toString(),host:parsed.host,registered_domain:parsed.registeredDomain,
    verdict,reason:listed?"Existing URL Sentinel threat-intelligence feed reports a high-confidence match.":
      lookalikes.length?"The hostname contains a company-brand lookalike signal; ownership is not established.":
      company?.verification_status==="VERIFIED"?"This is an independently verified official company domain. This does not verify any token, investment offer or contract.":company?"This company domain is in the candidate list but has not been independently verified.":"No independently verified issuer-domain match is available.",
    domain_verification:{status:company?.verification_status==="VERIFIED"?"VERIFIED":company?"UNVERIFIED_CANDIDATE":"NO_VERIFIED_MATCH",company:company?.company_name||null,
      ticker:company?.ticker||null,verification_status:company?.verification_status||null,verified_at:company?.verified_at||null,
      verification_source:company?.verification_source||null,investor_relations_url:company?.investor_relations_url||null,
      structural_flags:[...(parsed.url.protocol==="http:"?["not_https"]:[]),...(parsed.host.startsWith("xn--")?["punycode_hostname"]:[])],
      lookalikes},
    threat_intelligence:threatIntel?{provider:threatIntel.provider||"URL Sentinel",status:threatIntel.status,
      matched:threatIntel.matched===true,risk_level:threatIntel.riskLevel||"UNKNOWN",
      sources:threatIntel.sourceFlags||[],scope:threatIntel.matchScope||null}: {status:"UNAVAILABLE",matched:false,sources:[]},
    ml:ml?{available:ml.status==="AVAILABLE",prediction:ml.label||null,score:ml.probability??null,
      status:ml.status||"UNAVAILABLE",model_status:ml.modelStatus||null,reason:ml.reason||null}:
      {available:false,prediction:null,score:null,status:"UNAVAILABLE"},
    redirect:{status:"NOT_RESOLVED",final_url:null,crosses_domain:false},
    evidence:[...(lookalikes.map(x=>x.reason)),...(listed?["URL_SENTINEL_HIGH_CONFIDENCE_THREAT_MATCH"]:[]),
      ...(company?.verification_status==="VERIFIED"?["COMPANY_DOMAIN_VERIFIED"]:company?["COMPANY_DOMAIN_IS_UNVERIFIED_CANDIDATE"]:["NO_VERIFIED_COMPANY_DOMAIN_MATCH"])],
    notice:"A legitimate company website does not prove that a stock token, investment offer or contract is genuine.",
    advisory_only:true
  };
}
export const stockUrlCompanyCount=COMPANY_DOMAINS.length;
