/**
 * Node entry on a loopback socket, served by the SAME server construction
 * main() uses (src/main.ts createNodeServer, including its createServer
 * options): an over-limit body is answered by the APP's guard (hardened
 * headers, audit line), never by the SDK adapter's own bare 413, whether the
 * size is declared up front or only discovered while streaming; duplicate
 * Authorization / Host headers fail closed before any tool is dispatched.
 */
import { request as httpRequest, type Server } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config.ts";
import { buildApp, createNodeServer } from "../../src/main.ts";
import { MAX_BODY, PUBLIC_HOST } from "../helpers/auth-fixtures.ts";
import { createFakeChain, TEST_DEPLOYMENT } from "../helpers/chain-fake-rpc.ts";
import { e2eEnv } from "../helpers/e2e-stack.ts";
import { createFakeFetch, jsonResponse } from "../helpers/backend-fake.ts";

interface Reply {
  readonly status: number;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly body: string;
}

let server: Server;
let port = 0;
const auditLines: string[] = [];
const chain = createFakeChain();
const backend = createFakeFetch(() => jsonResponse(500, {}));

beforeAll(async () => {
  const config = loadConfig(e2eEnv());
  const app = buildApp(config, {
    write: (line) => void auditLines.push(line),
    backendFetch: backend.fetch,
    chainTransport: chain.transport,
    chainDeployment: TEST_DEPLOYMENT,
    jwks: async () => {
      throw new Error("no key needed in this file");
    },
  });
  server = createNodeServer(app, config);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function send(body: Buffer, mode: "declared" | "chunked"): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: "127.0.0.1",
        port,
        method: "POST",
        path: "/mcp",
        headers: {
          host: PUBLIC_HOST,
          "content-type": "application/json",
          ...(mode === "declared" ? { "content-length": String(body.byteLength) } : { "transfer-encoding": "chunked" }),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
      },
    );
    // The server may answer and close before the whole body is written.
    req.on("error", (error: NodeJS.ErrnoException) => (error.code === "ECONNRESET" || error.code === "EPIPE" ? undefined : reject(error)));
    if (mode === "chunked") {
      for (let offset = 0; offset < body.byteLength; offset += 1024) req.write(body.subarray(offset, offset + 1024));
      req.end();
    } else {
      req.end(body);
    }
  });
}

function expectAppRejection(reply: Reply, status: number, reasonCode: string): void {
  expect(reply.status).toBe(status);
  expect(reply.headers["cache-control"]).toBe("no-store");
  expect(reply.headers["x-content-type-options"]).toBe("nosniff");
  expect(reply.headers["content-security-policy"]).toContain("default-src 'none'");
  expect(typeof reply.headers["x-correlation-id"]).toBe("string");
  expect(JSON.parse(reply.body)).toMatchObject({ error: { message: reasonCode } });
}

describe("Node entry body-size cap", () => {
  for (const mode of ["declared", "chunked"] as const) {
    it(`an over-limit body (${mode}) gets the app's hardened, audited 413`, async () => {
      const before = auditLines.length;
      const reply = await send(Buffer.alloc(MAX_BODY * 4, 0x20), mode);
      expectAppRejection(reply, 413, "BODY_TOO_LARGE");
      expect(reply.body).not.toContain("Payload Too Large");
      expect(auditLines.slice(before).some((line) => line.includes('"reasonCode":"BODY_TOO_LARGE"'))).toBe(true);
    });
  }

  it("a body of exactly the limit passes the size guard (then fails auth: 401)", async () => {
    const reply = await send(Buffer.alloc(MAX_BODY, 0x20), "declared");
    expectAppRejection(reply, 401, "TOKEN_MISSING");
  });

  it("a body one byte over the limit is rejected (chunked, no declared length)", async () => {
    const reply = await send(Buffer.alloc(MAX_BODY + 1, 0x20), "chunked");
    expectAppRejection(reply, 413, "BODY_TOO_LARGE");
  });

});

function dechunk(raw: string): string {
  let out = "";
  let rest = raw;
  for (;;) {
    const lineEnd = rest.indexOf("\r\n");
    const size = Number.parseInt(rest.slice(0, lineEnd), 16);
    if (lineEnd === -1 || !Number.isInteger(size) || size === 0) return out;
    out += rest.slice(lineEnd + 2, lineEnd + 2 + size);
    rest = rest.slice(lineEnd + 2 + size + 2);
  }
}

/** Raw HTTP/1.1 over a socket: fetch/undici and node:http clients cannot send a header twice. */
function sendRaw(lines: readonly string[], body: string): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const socket = connect(port, "127.0.0.1");
    const chunks: Buffer[] = [];
    socket.on("data", (chunk: Buffer) => chunks.push(chunk));
    socket.on("error", reject);
    socket.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      const split = text.indexOf("\r\n\r\n");
      const head = split === -1 ? text : text.slice(0, split);
      const [statusLine = "", ...headerLines] = head.split("\r\n");
      const headers: Record<string, string> = {};
      for (const line of headerLines) {
        const colon = line.indexOf(":");
        if (colon > 0) headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
      }
      const raw = split === -1 ? "" : text.slice(split + 4);
      resolve({ status: Number(statusLine.split(" ")[1] ?? 0), headers, body: headers["transfer-encoding"] === "chunked" ? dechunk(raw) : raw });
    });
    socket.end(
      [...lines, "content-type: application/json", "accept: application/json, text/event-stream", `content-length: ${Buffer.byteLength(body)}`, "connection: close", "", body].join(
        "\r\n",
      ),
    );
  });
}

const TOOLS_CALL = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  method: "tools/call",
  params: { name: "atp_get_execution_attempt", arguments: { jobRef: "job.owned-1" } },
});
const MCP_HEADERS = ["mcp-protocol-version: 2026-07-28", "mcp-method: tools/call", "mcp-name: atp_get_execution_attempt"];
/** Shaped like a bearer; never verified because the duplicate is refused first. */
const BEARER = "eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ4In0.c2lnbmF0dXJl";

describe("Node entry duplicate headers", () => {
  it("two Authorization headers → 401 AUTHORIZATION_HEADER_MULTIPLE, hardened and audited", async () => {
    const before = auditLines.length;
    const reply = await sendRaw(
      ["POST /mcp HTTP/1.1", `host: ${PUBLIC_HOST}`, `authorization: Bearer ${BEARER}`, `authorization: Bearer ${BEARER}x`, ...MCP_HEADERS],
      TOOLS_CALL,
    );
    expectAppRejection(reply, 401, "AUTHORIZATION_HEADER_MULTIPLE");
    expect(reply.headers["www-authenticate"]).toContain('error_description="AUTHORIZATION_HEADER_MULTIPLE"');
    expect(auditLines.slice(before).some((line) => line.includes('"reasonCode":"AUTHORIZATION_HEADER_MULTIPLE"'))).toBe(true);
  });

  // Joined ("a, a") the Host no longer forms a URL, so the SDK's Node adapter
  // answers its own bare 500 before the app runs: closed, but without the
  // app's hardened headers or audit line (documented limitation).
  it("two Host headers fail closed (status >= 400, no tool dispatched)", async () => {
    const before = auditLines.length;
    const reply = await sendRaw(["POST /mcp HTTP/1.1", `host: ${PUBLIC_HOST}`, `host: ${PUBLIC_HOST}`, `authorization: Bearer ${BEARER}`, ...MCP_HEADERS], TOOLS_CALL);
    expect(reply.status).toBeGreaterThanOrEqual(400);
    expect(auditLines.slice(before).some((line) => line.includes('"tool"'))).toBe(false);
    expect(reply.body).not.toMatch(/at \S+ \(|node_modules/);
  });
});

describe("Node entry downstream isolation", () => {
  it("no downstream call was made by any request in this file", () => {
    expect(chain.log).toHaveLength(0);
    expect(backend.requests).toHaveLength(0);
  });
});
