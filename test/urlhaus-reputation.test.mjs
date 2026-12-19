import test from "node:test";
import assert from "node:assert/strict";
import { queryUrlhaus } from "../src/urlhaus-reputation.mjs";

test("URLhaus request removes URL credentials, query and fragment before sending", async () => {
  let requestBody = "";
  const fetchImpl = async (_url, options) => {
    requestBody = String(options.body || "");
    return Response.json({ query_status: "no_results" });
  };
  const result = await queryUrlhaus(new URL("https://user:password@evil.example/private?token=secret#fragment"), {
    authKey: "test-key", fetchImpl
  });
  const submitted = new URLSearchParams(requestBody).get("url");
  assert.equal(result.status, "NO_MATCH");
  assert.equal(submitted, "https://evil.example/private");
  assert.equal(submitted.includes("user:password"), false);
  assert.equal(submitted.includes("token=secret"), false);
});
