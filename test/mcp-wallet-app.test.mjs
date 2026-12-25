import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import plugin from "../src/plugin.mjs";
import { createMcpHttpHandler } from "../src/mcp/streamable-http.mjs";

test("PayGuard Claude MCP App exposes the wallet UI and binds only a public address to its MCP session", async t => {
  const handler = createMcpHttpHandler({ targetPlugin: plugin, allowedHosts: ["127.0.0.1"], enableWalletApp: true });
  const server = http.createServer(handler.handleRequest);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const endpoint = `http://127.0.0.1:${server.address().port}/mcp`;
  let sessionId = null;
  let requestId = 0;

  async function rpc(method, params = {}) {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(sessionId ? { "mcp-session-id": sessionId } : {})
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++requestId, method, params })
    });
    assert.equal(response.status, 200);
    sessionId ||= response.headers.get("mcp-session-id");
    return (await response.json()).result;
  }

  const initialized = await rpc("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {
      extensions: {
        "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] }
      }
    },
    clientInfo: { name: "wallet-app-test", version: "1.0.0" }
  });
  assert.equal(initialized.protocolVersion, "2025-11-25");
  assert.ok(initialized.capabilities.resources);

  const listed = await rpc("tools/list");
  const connectTool = listed.tools.find(tool => tool.name === "payguard_connect_wallet");
  const bindTool = listed.tools.find(tool => tool.name === "payguard_bind_wallet_session");
  assert.equal(connectTool._meta.ui.resourceUri, "ui://payguard/wallet-connect");
  assert.deepEqual(bindTool._meta.ui.visibility, ["app"]);

  const resource = await rpc("resources/read", { uri: "ui://payguard/wallet-connect" });
  assert.equal(resource.contents[0].mimeType, "text/html;profile=mcp-app");
  assert.match(resource.contents[0].text, /loadBaseAccountProvider/);
  assert.match(resource.contents[0].text, /eth_requestAccounts/);
  assert.doesNotMatch(resource.contents[0].text, /eth_sendTransaction/);

  const opened = await rpc("tools/call", { name: "payguard_connect_wallet", arguments: {} });
  assert.match(opened.content[0].text, /AWAITING_USER_CONNECTION/);

  const bound = await rpc("tools/call", {
    name: "payguard_bind_wallet_session",
    arguments: { address: "0x1111111111111111111111111111111111111111", chainId: "0x2105" }
  });
  assert.match(bound.content[0].text, /CONNECTED/);
  assert.match(bound.content[0].text, /ownershipVerified/);

  const connected = await rpc("tools/call", { name: "payguard_connect_wallet", arguments: {} });
  assert.match(connected.content[0].text, /0x1111111111111111111111111111111111111111/);

  const cleared = await rpc("tools/call", {
    name: "payguard_bind_wallet_session",
    arguments: { address: "", chainId: "" }
  });
  assert.match(cleared.content[0].text, /CLEARED/);
});
