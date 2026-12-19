import test from "node:test";
import assert from "node:assert/strict";
import {analyzeStockUrl,matchStockCompanyDomain,stockUrlCompanies,stockUrlCompanyCount} from "../src/stock-url-analysis.mjs";

test("keeps uncorroborated issuer records as candidates until independent evidence is recorded",()=>{
  assert.equal(stockUrlCompanyCount,60);
  assert.equal(stockUrlCompanies.length,60);
  assert.equal(stockUrlCompanies.filter(company=>company.verification_status==="VERIFIED").length,1);
  assert.equal(stockUrlCompanies.filter(company=>company.verification_status==="UNVERIFIED_CANDIDATE").length,59);
  assert.ok(stockUrlCompanies.every(company=>company.registered_domain==="apple.com" || (
    company.verified_at===null && company.verification_source===null &&
    company.verification_basis==="CANDIDATE_DOMAIN_ONLY" &&
    company.investor_relations_url===null
  )));
  assert.deepEqual(stockUrlCompanies.find(company=>company.registered_domain==="apple.com"),{
    company_name:"Apple",ticker:"AAPL",registered_domain:"apple.com",verification_status:"VERIFIED",
    verified_at:"2026-12-12T00:00:00.000Z",verification_basis:"AUTHORITATIVE_OFFICIAL_EVIDENCE",
    verification_source:"https://www.sec.gov/Archives/edgar/data/320193/000032019326000026/aapl-20260926.htm",
    investor_relations_url:"https://investor.apple.com/investor-relations/",
    approved_subdomains:["investor.apple.com"]
  });
  assert.ok(stockUrlCompanies.every(company=>Object.isFrozen(company) && Object.isFrozen(company.approved_subdomains)));
  assert.ok(stockUrlCompanies.every(Object.isFrozen));
  const result=analyzeStockUrl("https://apple.com");
  assert.equal(result.verdict,"VERIFIED");
  assert.equal(result.domain_verification.status,"VERIFIED");
  assert.equal(result.domain_verification.company,"Apple");
  assert.equal(result.domain_verification.ticker,"AAPL");
  assert.equal(result.domain_verification.canonical_domain,"apple.com");
  assert.equal(result.domain_verification.matched_official_domain,"apple.com");
  assert.equal(result.domain_verification.verification_basis,"AUTHORITATIVE_OFFICIAL_EVIDENCE");
  assert.equal(result.domain_verification.verification_source,"https://www.sec.gov/Archives/edgar/data/320193/000032019326000026/aapl-20260926.htm");
});

test("matches canonical domains and only explicitly approved subdomains",()=>{
  assert.equal(matchStockCompanyDomain("APPLE.COM")?.ticker,"AAPL");
  assert.equal(matchStockCompanyDomain("www.apple.com")?.ticker,"AAPL");
  const fixture=[{company_name:"Example Issuer",ticker:"EXM",registered_domain:"example.test",approved_subdomains:["investor.example.test"]}];
  assert.equal(matchStockCompanyDomain("investor.example.test",fixture),fixture[0]);
  assert.equal(matchStockCompanyDomain("www.example.test",fixture),fixture[0]);
  assert.equal(matchStockCompanyDomain("news.example.test",fixture),null);
  assert.equal(matchStockCompanyDomain("other-example.test",fixture),null);
});

test("accepts www while keeping other unapproved subdomains out of issuer matching",()=>{
  const result=analyzeStockUrl("https://www.apple.com");
  assert.equal(result.verdict,"VERIFIED");
  assert.equal(result.domain_verification.status,"VERIFIED");
  assert.equal(result.domain_verification.company,"Apple");
  assert.equal(result.domain_verification.matched_official_domain,"apple.com");
  assert.equal(result.domain_verification.subdomain_authorized,true);
  assert.deepEqual(result.domain_verification.structural_flags,[]);
  assert.ok(result.evidence.includes("OFFICIAL_DOMAIN_EVIDENCE_RECORDED"));

  const unapproved=analyzeStockUrl("https://news.apple.com");
  assert.equal(unapproved.verdict,"NO_VERIFIED_MATCH");
  assert.equal(unapproved.domain_verification.subdomain_authorized,false);
  assert.ok(unapproved.domain_verification.structural_flags.includes("UNAPPROVED_SUBDOMAIN"));
  assert.ok(unapproved.evidence.includes("SUBDOMAIN_NOT_EXPLICITLY_APPROVED"));
});

test("unknown domains are not called malicious solely for lacking a registry match",()=>{
  const result=analyzeStockUrl("https://unlisted-company.example");
  assert.equal(result.verdict,"NO_VERIFIED_MATCH");
  assert.equal(result.domain_verification.status,"NO_VERIFIED_MATCH");
  assert.equal(result.domain_verification.company,null);
  assert.equal(result.domain_verification.matched_official_domain,null);
  assert.match(result.reason,/does not establish maliciousness/i);
  assert.equal(result.lookalike_warnings.length,0);
});

test("uses the registrable root for multi-label public suffixes",()=>{
  const result=analyzeStockUrl("https://investor.example.co.uk");
  assert.equal(result.registered_domain,"example.co.uk");
  assert.equal(result.domain_verification.status,"NO_VERIFIED_MATCH");
  assert.equal(result.domain_verification.company,null);
});

test("detects likely lookalikes without asserting that they are malicious",()=>{
  for(const url of ["https://apple.net","https://amaz0n.com","https://paypa1.com","https://apple.com.evil.io","https://apple-login.com"]){
    const result=analyzeStockUrl(url);
    assert.equal(result.verdict,"SUSPICIOUS_LOOKALIKE",url);
    assert.equal(result.domain_verification.status,"SUSPICIOUS_LOOKALIKE",url);
    assert.ok(result.lookalike_warnings.length>0,url);
    assert.doesNotMatch(result.reason,/confirmed phishing|is malicious/i,url);
  }
});

test("reports HTTP and punycode structural warnings separately from issuer matching",()=>{
  const insecure=analyzeStockUrl("http://apple.com");
  assert.equal(insecure.verdict,"VERIFIED");
  assert.equal(insecure.domain_verification.status,"VERIFIED");
  assert.ok(insecure.domain_verification.structural_flags.includes("NOT_HTTPS"));
  const internationalized=analyzeStockUrl("https://xn--e1afmkfd.example");
  assert.ok(internationalized.domain_verification.structural_flags.includes("PUNYCODE_HOSTNAME"));
  assert.equal(internationalized.verdict,"NO_VERIFIED_MATCH");
});

test("threat intelligence is separate supplementary evidence and does not change domain verification",()=>{
  const low=analyzeStockUrl("https://microsoft.com",{threatIntel:{provider:"Test feed",status:"MATCH",matched:true,riskLevel:"LOW",sourceFlags:["feed-a"],matchScope:"domain"}});
  assert.equal(low.verdict,"UNVERIFIED_CANDIDATE");
  assert.equal(low.domain_verification.status,"UNVERIFIED_CANDIDATE");
  assert.equal(low.threat_intelligence.status,"MATCH");
  assert.equal(low.threat_intelligence.matched,true);
  assert.equal(low.threat_intelligence.high_confidence_match,false);
  assert.deepEqual(low.threat_intelligence.sources,["feed-a"]);
  const high=analyzeStockUrl("https://microsoft.com",{threatIntel:{status:"MATCH",matched:true,riskLevel:"HIGH",sourceFlags:["feed-b"]}});
  assert.equal(high.verdict,"THREAT_MATCH");
  assert.equal(high.domain_verification.status,"UNVERIFIED_CANDIDATE");
  assert.equal(high.domain_verification.company,"Microsoft");
  assert.equal(high.threat_intelligence.high_confidence_match,true);
  assert.ok(high.evidence.includes("SUPPLEMENTARY_THREAT_INTELLIGENCE_HIGH_CONFIDENCE_MATCH"));
  assert.match(high.reason,/issuer-domain verification is shown independently/i);
});

test("general ML output cannot override stock analysis or enter its result schema",()=>{
  const result=analyzeStockUrl("https://microsoft.com",{ml:{status:"AVAILABLE",label:"PHISHING",probability:.999}});
  assert.equal(result.verdict,"UNVERIFIED_CANDIDATE");
  assert.equal(result.domain_verification.status,"UNVERIFIED_CANDIDATE");
  assert.equal(Object.hasOwn(result,"ml"),false);
  assert.equal(JSON.stringify(result).includes("PHISHING"),false);
});

test("issuer-domain matching does not authenticate a token, offer, wallet or contract",()=>{
  const result=analyzeStockUrl("https://apple.com");
  assert.equal(result.verdict,"VERIFIED");
  assert.match(result.notice,/does not authenticate a tokenized stock, investment offer, wallet, smart contract, or transaction/i);
  assert.equal(result.advisory_only,true);
});

test("normalizes valid URL input and rejects unsupported schemes, credentials and local hosts",()=>{
  const normalized=analyzeStockUrl("APPLE.COM");
  assert.equal(normalized.normalized_url,"https://apple.com/");
  for(const url of ["https://apple.com@evil.io","http://localhost","ftp://example.com","javascript:alert(1)","","http://127.0.0.1","https://user:pass@apple.com"]){
    assert.throws(()=>analyzeStockUrl(url),TypeError,url);
  }
});
