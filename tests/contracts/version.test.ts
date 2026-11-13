/**
 * The server version is single-sourced in src/version.ts and must equal
 * package.json; serverInfo on the wire carries exactly that constant.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SERVER_INFO, SERVER_NAME, SERVER_VERSION } from "../../src/version.ts";
import { CLIENT_SINERA } from "../helpers/auth-fixtures.ts";
import { connect, createStack, tokenFor } from "../helpers/e2e-stack.ts";

const pkg: unknown = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "package.json"), "utf8"));

describe("server version", () => {
  it("SERVER_VERSION and SERVER_NAME equal package.json", () => {
    expect(typeof pkg === "object" && pkg !== null ? Reflect.get(pkg, "version") : undefined).toBe(SERVER_VERSION);
    expect(typeof pkg === "object" && pkg !== null ? Reflect.get(pkg, "name") : undefined).toBe(SERVER_NAME);
    expect(SERVER_INFO).toEqual({ name: SERVER_NAME, version: SERVER_VERSION });
  });

  it("the composed server reports exactly SERVER_INFO as serverInfo", async () => {
    const stack = await createStack();
    const client = await connect(stack, await tokenFor(stack, CLIENT_SINERA, "atp:read"));
    expect(client.getServerVersion()).toMatchObject({ name: SERVER_NAME, version: SERVER_VERSION });
    await client.close();
  });
});
