import requestHandler from "../server.mjs";

// StockShield Agent runs multiple bounded, read-only upstream checks.
// Keep this Vercel function alive long enough for the proxy's 50-second
// upstream deadline while retaining a strict 60-second invocation ceiling.
export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  try {
    return await requestHandler(req, res);
  } catch (err) {
    console.error("[Vercel Function Fatal Error]", err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader("content-type", "application/json; charset=utf-8");
      res.end(JSON.stringify({
        error: "Internal server error. Check server logs for details."
      }));
    }
  }
}

