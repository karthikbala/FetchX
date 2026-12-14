# FetchX in the MCP Registry

The official MCP Registry lists FetchX Studio as `ai.fetchx/fetchx-studio`.
Clients connecting to `https://mcp.fetchx.ai/mcp` see `fetchx-studio` in
`serverInfo.name`. The initial registry version, `1.0.0`, was published on
2026-12-11. The `1.31.0` manifest uses the running API version and points to
the [Studio setup guide](https://fetchx.ai/docs/mcp). Publishing requires
Karthik's go-ahead.

Check the latest published record with
`curl -fsS 'https://registry.modelcontextprotocol.io/v0.1/servers/ai.fetchx%2Ffetchx-studio/versions/latest'`.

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
4. For each new registry release, use the running server's API version from
   `serverInfo.version`. The registry accepts each version once. Keep
   `name` as `ai.fetchx/fetchx-studio` so the new version appears in the
   existing listing.

To rotate the key, publish the new TXT record, remove the old one, and sign
in again. Docs: https://modelcontextprotocol.io/registry/authentication and
https://modelcontextprotocol.io/registry/remote-servers.
