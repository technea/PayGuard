# Claude Wallet App

PayGuard exposes an interactive wallet panel through the MCP Apps extension.

## User flow

1. In Claude, call `payguard_connect_wallet`.
2. Claude renders `ui://payguard/wallet-connect`.
3. The panel loads the existing dashboard connector at `/assets/js/wallet-connect.mjs`, which in turn loads the bundled official `@base-org/account` SDK.
4. The user approves `eth_requestAccounts` in Coinbase/Base Account and the panel verifies Base Mainnet (`0x2105`).
5. The panel calls the app-only `payguard_bind_wallet_session` tool. The MCP server stores only the public address and chain ID on the current in-memory MCP session.

## Security boundary

- The MCP session stores a public address only. It does not store wallet credentials, private keys, seed phrases, signatures or session tokens from Coinbase.
- The address is marked `ownershipVerified: false`; the bind operation is not cryptographic proof of ownership and must not be used as transaction authorization.
- The panel has no signing or broadcast code. No BUY/SELL execution tool is added by this change.
- Clearing the session link removes the address from the MCP session; it does not revoke the wallet's browser permissions.
- MCP session expiry/deletion clears the in-memory association.
- Existing dashboard wallet behavior remains unchanged.

## Enablement

The feature is opt-in and does not change the default MCP tool catalogue. Set `MCP_ENABLE_WALLET_APP=true` on the PayGuard MCP deployment. The server advertises the wallet UI only when the connecting MCP client also negotiates `io.modelcontextprotocol/ui` with `text/html;profile=mcp-app`. Clients without MCP Apps support keep the original tool catalogue and behavior.

## Requirements and limitations

- Deploy the PayGuard web assets and MCP server from the same release. The UI currently imports the deployed dashboard module from `https://pay-guard-orcin.vercel.app/assets/js/wallet-connect.mjs`; update `PAYGUARD_ORIGIN` in `src/mcp/wallet-app.mjs` if the canonical production origin changes.
- The Claude client must support MCP Apps (SEP-1865) and allow the Base Account SDK's wallet-approval interaction from its sandboxed app view.
- This first implementation only connects and displays a session-scoped public address. Transaction construction, wallet signature requests, user confirmation, and broadcast remain out of scope until a separate end-to-end signing flow is designed and tested.
