import test from "node:test";
import assert from "node:assert/strict";
import {analyzeStockUrl,stockUrlCompanyCount} from "../src/stock-url-analysis.mjs";

test("verifies Apple only from recorded SEC evidence while leaving other candidates unverified",()=>{
  assert.equal(stockUrlCompanyCount,60);
  const apple=analyzeStockUrl("https://apple.com");
  assert.equal(apple.verdict,"UNVERIFIED");
  assert.equal(apple.domain_verification.status,"VERIFIED");
  assert.equal(apple.domain_verification.verification_status,"VERIFIED");
  assert.match(apple.domain_verification.verification_source,/sec.gov/);
  assert.equal(apple.evidence.includes("COMPANY_DOMAIN_VERIFIED"),true);
  assert.match(apple.reason,/does not verify any token/i);
  const microsoft=analyzeStockUrl("https://microsoft.com");
  assert.equal(microsoft.domain_verification.status,"UNVERIFIED_CANDIDATE");
});
test("detects lookalike domains without claiming confirmed phishing",()=>{
  for(const url of ["https://apple.net","https://amaz0n.com","https://paypa1.com","https://apple.com.evil.io","https://apple-login.com"])
    assert.equal(analyzeStockUrl(url).verdict,"SUSPICIOUS_LOOKALIKE",url);
});
test("ML phishing prediction never changes the verdict",()=>{
  const result=analyzeStockUrl("https://unknown-site.io",{ml:{status:"AVAILABLE",label:"PHISHING",probability:.999}});
  assert.equal(result.verdict,"UNVERIFIED");
});
test("only high confidence URL Sentinel match confirms phishing",()=>{
  assert.equal(analyzeStockUrl("https://unknown-site.io",{threatIntel:{status:"MATCH",matched:true,riskLevel:"HIGH"}}).verdict,"PHISHING_CONFIRMED");
  assert.equal(analyzeStockUrl("https://unknown-site.io",{threatIntel:{status:"MATCH",matched:true,riskLevel:"LOW"}}).verdict,"UNVERIFIED");
});
test("rejects credentials, localhost and invalid schemes",()=>{
  for(const url of ["https://apple.com@evil.io","http://localhost","ftp://example.com","javascript:alert(1)",""])
    assert.throws(()=>analyzeStockUrl(url));
});
