import { afterAll, describe, expect, it } from "vitest";
import { encodeErrorResult, toHex } from "viem";
import { DELEGATION_MANAGER_ABI } from "../../src/adapters/chain/abi.ts";
import { createViemChainReader } from "../../src/adapters/chain/index.ts";
import { READ_METHODS } from "../../src/adapters/chain/rpc.ts";
import { expectAtpError } from "../helpers/chain-assert.ts";
import {
  ALL_FAKES,
  CONFIG_ID,
  FOREIGN_CONFIG_ID,
  FORBIDDEN_METHOD_RE,
  TEST_DEPLOYMENT,
  buyerSession,
  createFakeChain,
  id,
  type FakeChain,
} from "../helpers/chain-fake-rpc.ts";

const SESSION = id(0x5e55);
const ROOT = "0x00000000000000000000000000000000000000b1";

function setup(mutate?: (fake: FakeChain) => void) {
  const fake = createFakeChain();
  fake.rootEpochs.set(ROOT, 4n);
  mutate?.(fake);
  const reader = createViemChainReader({ transport: fake.transport, deployment: TEST_DEPLOYMENT, now: () => fake.nowMs() });
  return { fake, reader };
}

describe("ChainReader.getSession — happy paths", () => {
  it("reports the bytes32 assetScope verbatim as lowercase 32-byte hex (never a decimal)", async () => {
    const scope = `0x${"f".repeat(63)}e` as const;
    const { reader } = setup((f) => f.sessions.set(SESSION, { ...buyerSession(), assetScope: scope }));
    const obs = await reader.getSession(SESSION);
    expect(obs.found).toBe(true);
    if (!obs.found) return;
    expect(obs.session.assetScope).toBe(scope);
    expect(obs.session.assetScope).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it("decodes an active NO_EXPIRY buyer session with current epoch", async () => {
    const { fake, reader } = setup((f) => f.sessions.set(SESSION, buyerSession()));
    const obs = await reader.getSession(SESSION);
    expect(obs.found).toBe(true);
    if (!obs.found) return;
    expect(obs.session).toEqual({
      sessionId: SESSION,
      root: ROOT,
      delegate: "0x00000000000000000000000000000000000000d1",
      configId: CONFIG_ID,
      settlementToken: "0x8800279b4a5528628ef069698169c58b89377809",
      actionMask: "25",
      actions: ["BUY_CREATE_AND_ESCROW", "BUY_REACCEPT_TERMS", "BUY_CONFIRM_COMPLETION"],
      completionModeMask: 3,
      lifetime: "NO_EXPIRY",
      validUntil: "0",
      active: true,
      sessionEpoch: "4",
      rootEpoch: "4",
      epochCurrent: true,
      maxPerAtom: "5000000",
      maxPerPeriod: "20000000",
      lifetimeCap: "0",
      periodSeconds: "86400",
      lifetimeSpent: "1250000",
      maxQuantity: "10",
      minGrossValue: "0",
      profileScope: id(0x9f),
      counterpartyScope: "0x00000000000000000000000000000000000000c1",
      objectScope: id(0),
      assetScope: id(0),
    });
    expect(obs.evidence).toMatchObject({ blockHash: fake.block.hash, finality: "FINALIZED", runtimeVerified: true });
    // Only DelegationManager code is verified for a session read, at the observation block.
    expect(fake.log.filter((e) => e.method === "eth_getCode").map((e) => e.params)).toEqual([
      [TEST_DEPLOYMENT.delegationManager, toHex(fake.block.number)],
    ]);
    // rootEpoch is read for the session's own on-chain root.
    const calls = fake.log.filter((e) => e.method === "eth_call");
    expect(calls).toHaveLength(6);
    for (const c of calls) expect(c.params[1]).toBe(toHex(fake.block.number));
  });

  it("reports an UNTIL_TIMESTAMP seller session verbatim", async () => {
    const { reader } = setup((f) =>
      f.sessions.set(SESSION, buyerSession({ actionMask: 2n | 4n, lifetime: 1, validUntil: 1_800_000_000n, minGrossValue: 7n })),
    );
    const obs = await reader.getSession(SESSION);
    if (!obs.found) throw new Error("expected found");
    expect(obs.session).toMatchObject({
      actions: ["SELL_ACCEPT_ORIGINAL", "SELL_PROPOSE_REVISION"],
      lifetime: "UNTIL_TIMESTAMP",
      validUntil: "1800000000",
      minGrossValue: "7",
    });
  });

  it("reports an inactive session whose root epoch advanced (revokeAll) with epochCurrent=false", async () => {
    const { reader } = setup((f) => {
      f.sessions.set(SESSION, buyerSession({ active: false }));
      f.rootEpochs.set(ROOT, 5n);
    });
    const obs = await reader.getSession(SESSION);
    if (!obs.found) throw new Error("expected found");
    expect(obs.session).toMatchObject({ active: false, sessionEpoch: "4", rootEpoch: "5", epochCurrent: false });
  });

  it("reports an individually revoked session (inactive, epoch still current)", async () => {
    const { reader } = setup((f) => f.sessions.set(SESSION, buyerSession({ active: false })));
    const obs = await reader.getSession(SESSION);
    if (!obs.found) throw new Error("expected found");
    expect(obs.session).toMatchObject({ active: false, epochCurrent: true });
  });

  it("returns found:false for an unknown session (SessionUnknown revert)", async () => {
    const { fake, reader } = setup();
    const obs = await reader.getSession(SESSION);
    expect(obs).toEqual({ found: false, sessionId: SESSION, evidence: expect.objectContaining({ blockHash: fake.block.hash }) });
    expect(fake.log.filter((e) => e.method === "eth_call")).toHaveLength(5);
  });
});

describe("ChainReader.getSession — fail closed", () => {
  it("rejects an unknown action bit instead of dropping it", async () => {
    const { reader } = setup((f) => f.sessions.set(SESSION, buyerSession({ actionMask: 1n | 32n })));
    await expectAtpError(reader.getSession(SESSION), "UNSUPPORTED_DEPLOYMENT", "UNKNOWN_SESSION_ACTION_BIT");
  });

  it("rejects a high unknown action bit", async () => {
    const { reader } = setup((f) => f.sessions.set(SESSION, buyerSession({ actionMask: 1n | (1n << 255n) })));
    await expectAtpError(reader.getSession(SESSION), "UNSUPPORTED_DEPLOYMENT", "UNKNOWN_SESSION_ACTION_BIT");
  });

  it("rejects an empty action mask", async () => {
    const { reader } = setup((f) => f.sessions.set(SESSION, buyerSession({ actionMask: 0n })));
    await expectAtpError(reader.getSession(SESSION), "UNSUPPORTED_DEPLOYMENT", "SESSION_ACTION_MASK_EMPTY");
  });

  it("rejects an out-of-range lifetime ordinal", async () => {
    const { reader } = setup((f) => f.sessions.set(SESSION, buyerSession({ lifetime: 3 })));
    await expectAtpError(reader.getSession(SESSION), "UNSUPPORTED_DEPLOYMENT", "UNKNOWN_DELEGATION_LIFETIME");
  });

  it.each([0, 8, 0b1011])("rejects completion mode mask %i", async (mask) => {
    const { reader } = setup((f) => f.sessions.set(SESSION, buyerSession({ completionModeMask: mask })));
    await expectAtpError(reader.getSession(SESSION), "UNSUPPORTED_DEPLOYMENT", "UNKNOWN_COMPLETION_MODE_BIT");
  });

  it("refuses a session bound to a foreign configId before reading rootEpoch", async () => {
    const { fake, reader } = setup((f) => f.sessions.set(SESSION, buyerSession({ configId: FOREIGN_CONFIG_ID })));
    await expectAtpError(reader.getSession(SESSION), "UNSUPPORTED_DEPLOYMENT", "SESSION_CONFIG_NOT_PINNED");
    expect(fake.log.filter((e) => e.method === "eth_call")).toHaveLength(5);
  });

  it("refuses a DelegationManager reporting another protocol version", async () => {
    const { reader } = setup((f) => {
      f.sessions.set(SESSION, buyerSession());
      f.managerVersion = "2.5.0";
    });
    await expectAtpError(reader.getSession(SESSION), "UNSUPPORTED_DEPLOYMENT", "PROTOCOL_VERSION_MISMATCH");
  });

  it("fails closed on an 'active' session whose epoch is superseded", async () => {
    const { reader } = setup((f) => {
      f.sessions.set(SESSION, buyerSession({ active: true }));
      f.rootEpochs.set(ROOT, 9n);
    });
    await expectAtpError(reader.getSession(SESSION), "DEPENDENCY_UNAVAILABLE", "CHAIN_READ_INCONSISTENT");
  });

  it("fails closed on validUntil set for a non-timestamp lifetime", async () => {
    const { reader } = setup((f) => f.sessions.set(SESSION, buyerSession({ lifetime: 0, validUntil: 10n })));
    await expectAtpError(reader.getSession(SESSION), "DEPENDENCY_UNAVAILABLE", "CHAIN_READ_INCONSISTENT");
  });

  it("fails closed when an unknown session reports spend or activity", async () => {
    const { fake, reader } = setup();
    fake.callOverrides.set("DelegationManager.isSessionActive", () => `0x${"0".repeat(63)}1`);
    await expectAtpError(reader.getSession(SESSION), "DEPENDENCY_UNAVAILABLE", "CHAIN_READ_INCONSISTENT");
  });

  it("does not treat SessionUnknown for a different id as not-found", async () => {
    const { fake, reader } = setup();
    fake.callOverrides.set("DelegationManager.sessionTerms", () => ({
      revert: encodeErrorResult({ abi: DELEGATION_MANAGER_ABI, errorName: "SessionUnknown", args: [id(0x1)] }),
    }));
    await expectAtpError(reader.getSession(SESSION), "DEPENDENCY_UNAVAILABLE", "CHAIN_UNEXPECTED_REVERT");
  });

  it("rejects a non-canonical bool word", async () => {
    const { fake, reader } = setup((f) => f.sessions.set(SESSION, buyerSession()));
    fake.callOverrides.set("DelegationManager.isSessionActive", () => `0x${"0".repeat(62)}02`);
    await expectAtpError(reader.getSession(SESSION), "DEPENDENCY_UNAVAILABLE", "CHAIN_RESPONSE_MALFORMED");
  });
});

afterAll(() => {
  const methods = ALL_FAKES.flatMap((f) => f.methods());
  expect(methods.length).toBeGreaterThan(0);
  expect(methods.filter((m) => FORBIDDEN_METHOD_RE.test(m))).toEqual([]);
  const allowed: readonly string[] = READ_METHODS;
  expect(methods.filter((m) => !allowed.includes(m))).toEqual([]);
});
