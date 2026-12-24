import test from "node:test";
import assert from "node:assert/strict";
import { createPublicKey, verify } from "node:crypto";
import { createCoinbaseOnrampService, generateCoinbaseJwt } from "../src/coinbase-onramp.mjs";

const WALLET="0x1111111111111111111111111111111111111111";
const CONFIG={countries:[{id:"PK",payment_methods:[{id:"CARD"}],subdivisions:[]}]};
const OPTIONS={payment_currencies:[{id:"USD",limits:[{id:"CARD",min:"10",max:"1000"}]}],purchase_currencies:[{id:"USDC",symbol:"USDC",networks:[{name:"base",chain_id:8453}]}]};
const QUOTE={quote_id:"q-1",onramp_url:"https://pay.coinbase.com/buy?q=q-1",purchase_amount:{value:"12.5",currency:"USDC"},payment_total:{value:"10.5",currency:"USD"},coinbase_fee:{value:"0.4",currency:"USD"},network_fee:{value:"0.1",currency:"USD"}};
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json"}});

function service({env={CDP_API_KEY_ID:"test-key",CDP_API_KEY_SECRET:Buffer.concat([Buffer.alloc(32,1),Buffer.alloc(32,2)]).toString("base64")},fetchImpl,jwtGenerator=async()=>"test-jwt"}={}) {
 return createCoinbaseOnrampService({env,fetchImpl:fetchImpl || (async () => json(CONFIG)),jwtGenerator,now:()=>Date.parse("2026-12-23T12:00:00Z")});
}

test("CDP Ed25519 JWT is bound to the exact method, host and path",()=>{
 const seed=Buffer.alloc(32,7);
 const secret=Buffer.concat([seed,Buffer.alloc(32,9)]).toString("base64");
 const token=generateCoinbaseJwt({apiKeyId:"test-id",apiKeySecret:secret,requestMethod:"get",requestPath:"/onramp/v1/buy/config",now:()=>100000});
 const [h,p,s]=token.split(".");
 const header=JSON.parse(Buffer.from(h,"base64url").toString());
 const payload=JSON.parse(Buffer.from(p,"base64url").toString());
 assert.equal(header.alg,"EdDSA"); assert.equal(header.kid,"test-id"); assert.ok(header.nonce);
 assert.equal(payload.uri,"GET api.developer.coinbase.com/onramp/v1/buy/config");
 assert.equal(payload.iss,"cdp"); assert.equal(payload.sub,"test-id"); assert.equal(payload.exp-payload.nbf,120);
 const pkcs8=Buffer.concat([Buffer.from("302e020100300506032b657004220420","hex"),seed]);
 const publicKey=createPublicKey({key:pkcs8,format:"der",type:"pkcs8"});
 assert.equal(verify(null,Buffer.from(h+"."+p),publicKey,Buffer.from(s,"base64url")),true);
});

test("missing CDP credentials fail closed without calling Coinbase",async()=>{
 let called=false;
 const api=service({env:{},fetchImpl:async()=>{called=true;return json(CONFIG);}});
 const r=await api.loadConfig();
 assert.equal(r.statusCode,503); assert.equal(r.body.status,"UNAVAILABLE"); assert.equal(called,false);
});


test("Coinbase CDP JSON environment names id and privateKey are accepted",async()=>{
 let jwtInput;
 const api=service({
  env:{id:"coinbase-json-key-id",privateKey:Buffer.concat([Buffer.alloc(32,3),Buffer.alloc(32,4)]).toString("base64")},
  jwtGenerator:async input=>{jwtInput=input;return "test-jwt";},
  fetchImpl:async()=>json(CONFIG)
 });
 const r=await api.loadConfig();
 assert.equal(r.statusCode,200);
 assert.equal(r.body.status,"AVAILABLE");
 assert.equal(jwtInput.apiKeyId,"coinbase-json-key-id");
 assert.equal(jwtInput.apiKeySecret,Buffer.concat([Buffer.alloc(32,3),Buffer.alloc(32,4)]).toString("base64"));
});

test("canonical CDP environment names take precedence over JSON aliases",async()=>{
 let jwtInput;
 const api=service({
  env:{
   CDP_API_KEY_ID:"canonical-id",
   CDP_API_KEY_SECRET:Buffer.concat([Buffer.alloc(32,5),Buffer.alloc(32,6)]).toString("base64"),
   id:"json-id",
   privateKey:"invalid-fallback-must-not-be-used"
  },
  jwtGenerator:async input=>{jwtInput=input;return "test-jwt";},
  fetchImpl:async()=>json(CONFIG)
 });
 const r=await api.loadConfig();
 assert.equal(r.statusCode,200);
 assert.equal(jwtInput.apiKeyId,"canonical-id");
});

test("country configuration returns only supported country and payment method fields",async()=>{
 const api=service({fetchImpl:async(url,opts)=>{assert.equal(url,"https://api.developer.coinbase.com/onramp/v1/buy/config");assert.equal(opts.headers.authorization,"Bearer test-jwt");return json(CONFIG);}});
 const r=await api.loadConfig();
 assert.equal(r.statusCode,200); assert.deepEqual(r.body.countries,[{id:"PK",paymentMethods:["CARD"],subdivisions:[]}]);
});

test("options query is restricted to Base and exposes live USDC availability",async()=>{
 const api=service({fetchImpl:async(url)=>{const u=new URL(url);assert.equal(u.pathname,"/onramp/v1/buy/options");assert.equal(u.searchParams.get("country"),"PK");assert.equal(u.searchParams.get("networks"),"base");return json(OPTIONS);}});
 const r=await api.loadOptions({country:"pk"});
 assert.equal(r.statusCode,200); assert.equal(r.body.baseUsdcAvailable,true); assert.equal(r.body.paymentCurrencies[0].id,"USD");
});

test("quote checks country, method, fiat limits and Base USDC before creating a quote",async()=>{
 const calls=[];
 const api=service({fetchImpl:async(url,opts)=>{const u=new URL(url);calls.push({u,opts});if(u.pathname.endsWith("/buy/config"))return json(CONFIG);if(u.pathname.endsWith("/buy/options"))return json(OPTIONS);if(u.pathname.endsWith("/buy/quote"))return json(QUOTE);return json({},404);}});
 const r=await api.createQuote({country:"pk",paymentAmount:"10.50",paymentCurrency:"usd",paymentMethod:"card",destinationAddress:WALLET,chainId:8453},{clientIp:"203.0.113.9"});
 assert.equal(r.statusCode,200);assert.equal(r.body.status,"QUOTE_READY");assert.equal(r.body.purchase.value,"12.5");assert.equal(r.body.destinationAddress,WALLET);assert.equal(r.body.network,"base");assert.equal(r.body.asset,"USDC");
 const payload=JSON.parse(calls[2].opts.body);
 assert.deepEqual(payload,{country:"PK",paymentAmount:"10.50",paymentCurrency:"USD",paymentMethod:"CARD",purchaseCurrency:"USDC",purchaseNetwork:"base",destinationAddress:WALLET,clientIp:"203.0.113.9"});
});

test("unsupported country, payment method and provider limits stop before quote call",async()=>{
 let quotes=0;
 const api=service({fetchImpl:async(url)=>{const u=new URL(url);if(u.pathname.endsWith("/buy/config"))return json(CONFIG);if(u.pathname.endsWith("/buy/options"))return json(OPTIONS);if(u.pathname.endsWith("/buy/quote")){quotes++;return json(QUOTE);}return json({},404);}});
 const base={country:"PK",paymentAmount:"10",paymentCurrency:"USD",paymentMethod:"CARD",destinationAddress:WALLET};
 assert.equal((await api.createQuote({...base,country:"US"},{clientIp:"203.0.113.9"})).body.status,"COUNTRY_UNSUPPORTED");
 assert.equal((await api.createQuote({...base,paymentMethod:"PAYPAL"},{clientIp:"203.0.113.9"})).body.status,"PAYMENT_METHOD_UNAVAILABLE");
 assert.equal((await api.createQuote({...base,paymentAmount:"9.99"},{clientIp:"203.0.113.9"})).body.status,"AMOUNT_OUT_OF_RANGE");
 assert.equal(quotes,0);
});

test("wrong network, missing trusted client IP and non-Base USDC fail closed",async()=>{
 const noBase={...OPTIONS,purchase_currencies:[{id:"USDC",symbol:"USDC",networks:[{name:"ethereum",chain_id:1}]}]};
 const api=service({fetchImpl:async(url)=>{const u=new URL(url);if(u.pathname.endsWith("/buy/config"))return json(CONFIG);if(u.pathname.endsWith("/buy/options"))return json(noBase);return json(QUOTE);}});
 const input={country:"PK",paymentAmount:"10",paymentCurrency:"USD",paymentMethod:"CARD",destinationAddress:WALLET};
 assert.equal((await api.createQuote(input,{clientIp:"203.0.113.9"})).body.status,"BASE_USDC_UNAVAILABLE");
 assert.equal((await api.createQuote(input,{clientIp:"not-an-ip"})).body.status,"INVALID_CLIENT_IP");
 assert.equal((await api.createQuote({...input,chainId:84532},{clientIp:"203.0.113.9"})).body.status,"INVALID_INPUT");
});

test("checkout URL must be Coinbase hosted and provider auth errors do not leak credentials",async()=>{
 const evil=service({fetchImpl:async(url)=>{const u=new URL(url);if(u.pathname.endsWith("/buy/config"))return json(CONFIG);if(u.pathname.endsWith("/buy/options"))return json(OPTIONS);return json({...QUOTE,onramp_url:"https://evil.test/checkout"});}});
 assert.equal((await evil.createQuote({country:"PK",paymentAmount:"10",paymentCurrency:"USD",paymentMethod:"CARD",destinationAddress:WALLET},{clientIp:"203.0.113.9"})).body.status,"INVALID_PROVIDER_RESPONSE");
 const bad=service({fetchImpl:async()=>json({message:"unauthorized"},401)});
 const failure=await bad.loadConfig();
 assert.equal(failure.statusCode,502);assert.doesNotMatch(JSON.stringify(failure.body),/test-jwt|test-key/);
});
