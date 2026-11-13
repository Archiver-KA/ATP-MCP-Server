/**
 * Node entry (src/main.ts createNodeListener) on a loopback socket: an
 * over-limit body is answered by the APP's guard (hardened headers, audit
 * line), never by the SDK adapter's own bare 413, whether the size is
 * declared up front or only discovered while streaming.
 */
import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config.ts";
import { buildApp, createNodeListener } from "../../src/main.ts";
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
  server = createServer(createNodeListener(app, config.http.maxBodyBytes));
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

  it("no downstream call was made by any of these requests", () => {
    expect(chain.log).toHaveLength(0);
    expect(backend.requests).toHaveLength(0);
  });
});
