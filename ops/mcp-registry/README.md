# FetchX in the MCP Registry

`server.json` lists FetchX's MCP server (https://mcp.fetchx.ai/mcp), which is
FetchX Studio (Studio's free crawler-building tools and FetchX's tools), in the
official MCP Registry as `ai.fetchx/fetchx`. Not published yet: publishing
needs Karthik's go-ahead.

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
   as the server's serverInfo says) and publish again.

To rotate the key, publish the new TXT record, remove the old one, and sign
in again. Docs: https://modelcontextprotocol.io/registry/authentication and
https://modelcontextprotocol.io/registry/remote-servers.
