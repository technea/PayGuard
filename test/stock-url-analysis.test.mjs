import test from "node:test";
import assert from "node:assert/strict";
import {analyzeStockUrl,stockUrlCompanyCount} from "../src/stock-url-analysis.mjs";

test("ships 60 candidate issuer domains and trusts none by default",()=>{
  assert.equal(stockUrlCompanyCount,60);
  const result=analyzeStockUrl("https://apple.com");
  assert.equal(result.verdict,"UNVERIFIED");
  assert.equal(result.domain_verification.verification_status,"UNVERIFIED_CANDIDATE");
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
