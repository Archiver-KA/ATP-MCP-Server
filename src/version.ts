/**
 * The one place the server's name and version are defined. Reported only in
 * MCP `serverInfo`, never on /healthz or in HTTP headers.
 * tests/contracts/version.test.ts asserts SERVER_VERSION equals package.json.
 */
export const SERVER_NAME = "atp-mcp-server";
export const SERVER_VERSION = "0.1.0";

export const SERVER_INFO: { readonly name: string; readonly version: string } = Object.freeze({
  name: SERVER_NAME,
  version: SERVER_VERSION,
});
