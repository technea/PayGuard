import test from "node:test";
import assert from "node:assert/strict";
import { createStockShieldTools, STOCKSHIELD_TOOL_NAMES } from "../src/mcp/stockshield-tools.mjs";
import { SERVER_INSTRUCTIONS } from "../src/mcp/stockshield-interpret.mjs";
import { runWithClientIp } from "../src/mcp/request-context.mjs";

const WALLET="0x1111111111111111111111111111111111111111";

test("get_usdc_funding_options lists country and checks Base USDC availability",async()=>{
 const calls=[];
 const tools=createStockShieldTools({onrampService:{
  loadConfig:async()=>({statusCode:200,body:{status:"AVAILABLE",countries:[{id:"PK",paymentMethods:["CARD"],subdivisions:[]}]}}),
  loadOptions:async input=>{calls.push(input);return {statusCode:200,body:{status:"AVAILABLE",baseUsdcAvailable:true,paymentCurrencies:[{id:"USD",limits:[{id:"CARD",min:"10",max:"1000"}]}]}};}
 }});
 const tool=tools.find(x=>x.name==="get_usdc_funding_options");assert.ok(tool);assert.ok(STOCKSHIELD_TOOL_NAMES.includes(tool.name));
 const all=await tool.run({});assert.equal(all.status,"OK");assert.equal(all.data.countries[0].id,"PK");
 const options=await tool.run({country:"pk"});assert.equal(options.status,"OK");assert.equal(options.data.baseUsdcAvailable,true);assert.deepEqual(calls,[{country:"PK",subdivision:""}]);
});

test("get_usdc_funding_options does not guess when Coinbase is unavailable",async()=>{
 const tools=createStockShieldTools({onrampService:{loadConfig:async()=>({statusCode:503,body:{status:"UNAVAILABLE",error:"CDP not configured"}}),loadOptions:async()=>{throw new Error("must not run");}}});
 const r=await tools.find(x=>x.name==="get_usdc_funding_options").run({country:"PK"});
 assert.equal(r.status,"UNAVAILABLE");assert.match(r.errors.join(" "),/CDP not configured/);
});

test("prepare_usdc_funding_quote returns a Coinbase checkout intent, never an authorized payment",async()=>{
 let received;
 const tools=createStockShieldTools({onrampService:{createQuote:async(input,options)=>{received={input,options};return {statusCode:200,body:{status:"QUOTE_READY",quoteId:"q-1",checkoutUrl:"https://pay.coinbase.com/buy?q=q-1",purchase:{value:"12.5",currency:"USDC"},paymentTotal:{value:"10.5",currency:"USD"},coinbaseFee:{value:"0.4",currency:"USD"},networkFee:{value:"0.1",currency:"USD"},destinationAddress:WALLET,network:"base",asset:"USDC"}};}}});
 const tool=tools.find(x=>x.name==="prepare_usdc_funding_quote");assert.ok(tool);assert.ok(STOCKSHIELD_TOOL_NAMES.includes(tool.name));
 const r=await runWithClientIp("203.0.113.8",()=>tool.run({country:"PK",paymentAmount:"10.5",paymentCurrency:"USD",paymentMethod:"CARD",destinationAddress:WALLET,chainId:8453}));
 assert.equal(received.options.clientIp,"203.0.113.8");assert.equal(received.input.destinationAddress,WALLET);
 assert.equal(r.status,"OK");assert.equal(r.quote_ready,true);assert.equal(r.payment_authorized,false);assert.equal(r.payment_submitted,false);assert.equal(r.wallet_signing_enabled,false);
 assert.match(r.interpretation.headline,/Coinbase hosted fiat-to-USDC quote is ready/i);
 assert.match(r.interpretation.not_confirmed.join(" "),/No fiat payment has been made/i);
 assert.match(SERVER_INSTRUCTIONS,/prepare_usdc_funding_quote/);
});

test("invalid or unavailable funding quote never returns a fake checkout URL",async()=>{
 const invalid=createStockShieldTools({onrampService:{createQuote:async()=>({statusCode:400,body:{status:"INVALID_INPUT",error:"bad amount"}})}});
 const a=await invalid.find(x=>x.name==="prepare_usdc_funding_quote").run({});assert.equal(a.status,"INVALID_INPUT");assert.equal(a.quote_ready,false);assert.equal(a.data.checkoutUrl,undefined);
 const offline=createStockShieldTools({onrampService:{createQuote:async()=>({statusCode:503,body:{status:"UNAVAILABLE",error:"CDP missing"}})}});
 const b=await offline.find(x=>x.name==="prepare_usdc_funding_quote").run({});assert.equal(b.status,"PARTIAL");assert.equal(b.quote_ready,false);assert.equal(b.data.checkoutUrl,undefined);
});
