# FetchX in the MCP Registry

`server.json` lists FetchX's MCP server (https://mcp.fetchx.ai/mcp), which is
FetchX Studio (Studio's free crawler-building tools and FetchX's tools), in the
official MCP Registry as `ai.fetchx/fetchx-studio`, the same name the server
gives in its own `serverInfo`. It is live there as version 1.0.0 (published
2026-12-11), and this file matches that entry. Publishing again needs
Karthik's go-ahead.

Check what the registry shows:
`curl -s 'https://registry.modelcontextprotocol.io/v0/servers?search=ai.fetchx'`

The `ai.fetchx/*` namespace is proven by a public key at the fetchx.ai apex,
signed for by a private key kept root-only on porttrack
(`/opt/crawling-platform/secrets/mcp-registry/key.pem`, 600). Never commit it.

1. Make the key (once, on porttrack, OpenSSL 3):
   `openssl genpkey -algorithm Ed25519 -out key.pem`
   and its public half:
   `openssl pkey -in key.pem -pubout -outform DER | tail -c 32 | base64`
2. Publish the proof, one of:
   - DNS: a TXT record on the apex `fetchx.ai` with
     `v=MCPv1; k=ed25519; p=<public key>` (check: `dig TXT fetchx.ai +short`).
   - HTTP: `https://fetchx.ai/.well-known/mcp-registry-auth` answering 200
     (no redirect) with that one line as text/plain.
3. Sign in and publish (from this folder):
   `mcp-publisher login dns --domain fetchx.ai --private-key "$(openssl pkey -in key.pem -noout -text | grep -A3 priv: | tail -n +2 | tr -d ' :\n')"`
   then `mcp-publisher publish`.
4. On each release that changes the tools, bump `version` (the API version,
   as the server's serverInfo says) and publish again. The registry refuses a
   version it already has, so the next publish must move past 1.0.0. Keep
   `name` as `ai.fetchx/fetchx-studio`: another name would add a second entry
   instead of updating this one.

To rotate the key, publish the new TXT record, remove the old one, and sign
in again. Docs: https://modelcontextprotocol.io/registry/authentication and
https://modelcontextprotocol.io/registry/remote-servers.
