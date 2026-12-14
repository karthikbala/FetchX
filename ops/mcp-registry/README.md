# FetchX in the MCP Registry

The official MCP Registry lists FetchX Studio as `ai.fetchx/fetchx-studio`.
Clients connecting to `https://mcp.fetchx.ai/mcp` see `fetchx-studio` in
`serverInfo.name`. Publishing requires Karthik's go-ahead.

Version `1.31.0` was published on 2026-12-14 with MCP Publisher `1.8.31` and
verified as the active, latest version. The listing points to the
[Studio setup guide](https://fetchx.ai/docs/mcp). Domain verification used a
temporary HTTPS proof at `/.well-known/mcp-registry-auth`. The proof was
removed after use. No DNS changes were made. The initial version, `1.0.0`,
was published on 2026-12-11.

## Publish a new version

1. Verify the approved signing method and confirm access to its key before
   preparing the release. Keep the Ed25519 signing key outside the checkout
   in a restricted secret store. The publisher's key file must contain the
   private key in hex and be readable only by the release operator.
2. Confirm that the `version` in `server.json` matches the running server's
   `serverInfo.version` and does not already exist in the Registry. Keep the
   name `ai.fetchx/fetchx-studio`. From this directory, run
   `mcp-publisher validate server.json`.
3. For HTTPS verification, serve the approved public key in the Registry's
   verification format at
   `https://fetchx.ai/.well-known/mcp-registry-auth`. Check that the URL
   returns HTTP 200 with the proof as plain text. Authenticate with
   `mcp-publisher login http --domain fetchx.ai --private-key-file /secure/path/to/key.hex`.
4. Run `mcp-publisher publish server.json`. Fetch the latest record, compare
   its name, version, setup URL and endpoint with the manifest, and confirm
   that the Registry marks the release as active and latest.
5. Remove the temporary proof, confirm that the URL no longer serves it, and
   clear the CLI session with `mcp-publisher logout`.

Check the latest published record with
`curl -fsS 'https://registry.modelcontextprotocol.io/v0.1/servers/ai.fetchx%2Ffetchx-studio/versions/latest'`.

[Registry authentication](https://modelcontextprotocol.io/registry/authentication) ·
[Remote server listings](https://modelcontextprotocol.io/registry/remote-servers)
