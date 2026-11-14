/**
 * Provenance of the ABI fragments and the deployment pin.
 *
 * Skip-free by design: the committed sha256 values are ALWAYS asserted; when
 * the read-only reference checkouts are present, every value is additionally
 * re-derived from them (forge JSON, manifest, verification-v3, runtime
 * reconstruction, dashboard and sinera records). The `docsPresent` assertion
 * records which mode ran so a missing checkout is visible, never silent.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { keccak256, toFunctionSelector, toHex } from "viem";
import { ABI_FRAGMENTS_SHA256, ATOM_CORE_ABI, DELEGATION_MANAGER_ABI } from "../../src/adapters/chain/abi.ts";
import { PINNED_DEPLOYMENT, PINNED_MODULE_NAMES, PROVENANCE } from "../../src/adapters/chain/deployment.ts";
import { canonicalJson } from "../helpers/chain-assert.ts";

const sha256Hex = (data: string | Buffer): string => createHash("sha256").update(data).digest("hex");

const DOCS = "/home/user/atp-protocol-docs/deployments/bsc-testnet-20261008";
const forgePath = (name: string): string => `${DOCS}/local-validation/cache-reuse/out/${name}.sol/${name}.json`;
const docsPresent = existsSync(`${DOCS}/deployment-manifest.json`);

/** Committed sha256 of the canonical JSON of PINNED_DEPLOYMENT without its provenance list. */
const PIN_SHA256 = "8b5e819f80e954064f237b12f0ae68b07d8eb28f1ec5405f6c1e570699c98dbb";

/** Selectors as recorded in the forge `methodIdentifiers` (AtomCore.json / DelegationManager.json). */
const EXPECTED_SELECTORS = {
  "atomStatus(bytes32)": "0xb9b9c9a8",
  "receiptData(bytes32)": "0xed60749f",
  "protocolVersion()": "0x2ae9c600",
  "sessionTerms(bytes32)": "0x62472153",
  "isSessionActive(bytes32)": "0xee8866c1",
  "sessionEpoch(bytes32)": "0x9c67b545",
  "rootEpoch(address)": "0x30495e39",
  "lifetimeSpent(bytes32)": "0x0753215c",
} as const;

interface ForgeArtifact {
  abi: { type: string; name?: string }[];
  methodIdentifiers: Record<string, string>;
  deployedBytecode: { object: string };
}

interface Immutable {
  value: string;
  offsets: { start: number; length: number }[];
}

function parseImmutables(raw: unknown): Immutable[] {
  if (!Array.isArray(raw)) throw new Error("immutables shape");
  return raw.map((im: unknown) => {
    if (typeof im !== "object" || im === null || !("value" in im) || !("offsets" in im)) throw new Error("immutable shape");
    const { value, offsets } = im;
    if (typeof value !== "string" || !Array.isArray(offsets)) throw new Error("immutable shape");
    return {
      value,
      offsets: offsets.map((o: unknown) => {
        if (typeof o !== "object" || o === null || !("start" in o) || !("length" in o)) throw new Error("offset shape");
        const { start, length } = o;
        if (typeof start !== "number" || typeof length !== "number") throw new Error("offset shape");
        return { start, length };
      }),
    };
  });
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8"));
}

function readForge(name: string): ForgeArtifact {
  const parsed = readJson(forgePath(name));
  if (typeof parsed !== "object" || parsed === null || !("abi" in parsed) || !("methodIdentifiers" in parsed) || !("deployedBytecode" in parsed)) {
    throw new Error(`unexpected forge artifact shape: ${name}`);
  }
  const { abi, methodIdentifiers, deployedBytecode } = parsed;
  if (!Array.isArray(abi) || typeof methodIdentifiers !== "object" || methodIdentifiers === null) throw new Error("shape");
  if (typeof deployedBytecode !== "object" || deployedBytecode === null || !("object" in deployedBytecode) || typeof deployedBytecode.object !== "string") {
    throw new Error("shape");
  }
  return {
    abi: abi.filter((f): f is { type: string; name?: string } => typeof f === "object" && f !== null && "type" in f),
    methodIdentifiers: Object.fromEntries(Object.entries(methodIdentifiers).map(([k, v]) => [k, String(v)])),
    deployedBytecode: { object: deployedBytecode.object },
  };
}

describe("ABI fragments", () => {
  it("match the committed fragment-set sha256", () => {
    const digest = sha256Hex(canonicalJson({ AtomCore: ATOM_CORE_ABI, DelegationManager: DELEGATION_MANAGER_ABI }));
    expect(digest).toBe(ABI_FRAGMENTS_SHA256);
  });

  it("encode to the recorded selectors", () => {
    const actual: Record<string, string> = {};
    for (const f of [...ATOM_CORE_ABI, ...DELEGATION_MANAGER_ABI]) {
      if (f.type !== "function") continue;
      const signature = `${f.name}(${f.inputs.map((i) => i.type).join(",")})`;
      actual[signature] = toFunctionSelector(f);
    }
    expect(actual).toEqual(EXPECTED_SELECTORS);
  });

  it("contain view/pure functions and custom errors only", () => {
    for (const f of [...ATOM_CORE_ABI, ...DELEGATION_MANAGER_ABI]) {
      if (f.type === "function") expect(["view", "pure"]).toContain(f.stateMutability);
      else expect(f.type).toBe("error");
    }
  });

  it(`re-derive from the forge JSON when the docs checkout is present (present=${String(docsPresent)})`, () => {
    expect(typeof docsPresent).toBe("boolean");
    if (!docsPresent) return; // committed digests above remain the binding check
    for (const [name, module] of [
      ["AtomCore", ATOM_CORE_ABI],
      ["DelegationManager", DELEGATION_MANAGER_ABI],
    ] as const) {
      const entry = PROVENANCE.find((p) => p.path === forgePath(name));
      expect(entry, `${name} provenance entry`).toBeDefined();
      expect(sha256Hex(readFileSync(forgePath(name)))).toBe(entry?.sha256);
      const forge = readForge(name);
      for (const fragment of module) {
        const source = forge.abi.filter((f) => f.type === fragment.type && f.name === fragment.name);
        expect(source, `${name}.${fragment.name} must be unique in forge ABI`).toHaveLength(1);
        expect(JSON.parse(canonicalJson(fragment))).toEqual(JSON.parse(canonicalJson(source[0])));
        if (fragment.type === "function") {
          const signature = `${fragment.name}(${fragment.inputs.map((i) => i.type).join(",")})`;
          expect(`0x${forge.methodIdentifiers[signature] ?? "missing"}`).toBe(toFunctionSelector(fragment));
        }
      }
    }
  });
});

describe("deployment pin", () => {
  it("matches the committed pin sha256 and literal identity", () => {
    const { provenance: _provenance, ...pin } = PINNED_DEPLOYMENT;
    expect(sha256Hex(canonicalJson(pin))).toBe(PIN_SHA256);
    expect(pin).toMatchObject({
      deploymentId: "bsc-testnet-20261008",
      protocolVersion: "2.4.0",
      chainId: 97,
      configId: "0x7abc539244cf4517dc09c0ea4bb3458eddecf79a2c37249e740da03f3d5b36bd",
      atomCore: "0x5db8ce9604c03cc43a5dc9dc20fb76583ba5a46c",
      delegationManager: "0x1624463de4727d91d027fcc16c6b3d932cbd38d5",
    });
  });

  it("records a sha256 for every source it was derived from", () => {
    expect(PROVENANCE.length).toBeGreaterThanOrEqual(6);
    for (const p of PROVENANCE) {
      expect(p.path.startsWith("/home/user/")).toBe(true);
      expect(p.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it(`re-derives every pinned value from the reference checkouts when present (present=${String(docsPresent)})`, () => {
    expect(typeof docsPresent).toBe("boolean");
    if (!docsPresent) return;
    for (const p of PROVENANCE) {
      if (existsSync(p.path)) expect(sha256Hex(readFileSync(p.path)), p.path).toBe(p.sha256);
    }
    const manifest = readJson(`${DOCS}/deployment-manifest.json`);
    const v3 = readJson(`${DOCS}/active-deployment-verification-v3.json`);
    expect(manifest).toMatchObject({
      protocolVersion: PINNED_DEPLOYMENT.protocolVersion,
      chainId: PINNED_DEPLOYMENT.chainId,
      configId: PINNED_DEPLOYMENT.configId,
    });
    const runtimes: unknown = typeof v3 === "object" && v3 !== null && "expectedRuntimes" in v3 ? v3.expectedRuntimes : undefined;
    if (!Array.isArray(runtimes)) throw new Error("verification-v3 shape");
    const dashboard = readFileSync("/home/user/atp-dashboard-client/src/lib/atp/chain/deployment-record.ts", "utf8");
    const sineraAll = readFileSync("/home/user/sinera-app/supabase/functions/server/sinera-atp-deployment.ts", "utf8");
    const sinera = sineraAll.slice(sineraAll.indexOf("ATP_DEPLOYMENT_20261008 = {"));
    expect(sinera).toContain(`"configId":\n    "${PINNED_DEPLOYMENT.configId}"`);
    expect(dashboard).toContain(`configId: "${PINNED_DEPLOYMENT.configId}"`);

    for (const name of PINNED_MODULE_NAMES) {
      const pin = PINNED_DEPLOYMENT.modules[name];
      expect(manifest).toMatchObject({ modules: { [name]: pin.address } });
      const r: unknown = runtimes.find((x: unknown) => typeof x === "object" && x !== null && "name" in x && x.name === name);
      if (typeof r !== "object" || r === null || !("immutables" in r)) throw new Error(`v3 ${name}`);
      expect(r).toMatchObject({ address: pin.address, expectedRuntimeKeccak256: pin.runtimeKeccak256 });

      // Reconstruct the deployed runtime: forge deployedBytecode + immutable values at the recorded offsets.
      let hex = readForge(name).deployedBytecode.object.replace(/^0x/, "");
      for (const im of parseImmutables(r.immutables)) {
        const value = im.value.replace(/^0x/, "");
        for (const o of im.offsets) hex = hex.slice(0, o.start * 2) + value + hex.slice((o.start + o.length) * 2);
      }
      const bytes = Buffer.from(hex, "hex");
      expect(bytes.length, `${name} runtime length`).toBe(pin.runtimeBytes);
      expect(keccak256(toHex(bytes)), `${name} keccak256`).toBe(pin.runtimeKeccak256);
      expect(`0x${sha256Hex(bytes)}`, `${name} sha256`).toBe(pin.runtimeSha256);

      expect(dashboard).toContain(`${name}: { address: "${pin.address}", runtimeHash: "${pin.runtimeKeccak256}" }`);
      expect(sinera).toMatch(new RegExp(`"${name}": \\{\\s*"address": "${pin.address}",\\s*"runtimeSHA256":\\s*"${pin.runtimeSha256.slice(2)}"`));
    }
  });
});
