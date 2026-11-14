/**
 * Pinned ATP 2.4.0 deployment `bsc-testnet-20261008` (BSC Testnet, chain 97).
 *
 * Every value below was derived offline from the READ-ONLY sources listed in
 * PROVENANCE (exact path + sha256 of the file read). Nothing here is fetched
 * or "learned" from an RPC at runtime: the reader compares the chain against
 * these values and refuses to answer on any mismatch.
 *
 * Runtime hash choice. Two independent pins exist for the same runtime bytes:
 *  - keccak256 (atp-protocol-docs active-deployment-verification-v3.json
 *    `expectedRuntimes[].expectedRuntimeKeccak256`, mirrored byte-for-byte by
 *    atp-dashboard-client deployment-record.ts), and
 *  - SHA-256 (sinera-app sinera-atp-deployment.ts `runtimeSHA256`).
 * The PRIMARY pin is keccak256 because it is the protocol docs' own verified
 * artefact and the EVM-native code hash. Both were cross-checked offline: the
 * runtime reconstructed from the forge `deployedBytecode` plus the immutable
 * values/offsets listed in verification-v3 hashes to exactly the docs keccak256
 * AND the sinera SHA-256 for every module below (and for all 16 modules of the
 * manifest). Because the check is cheap, the reader verifies BOTH digests and
 * the byte length; any single disagreement is UNSUPPORTED_DEPLOYMENT.
 *
 * Addresses, chain id, protocol version and configId agree across the manifest,
 * verification-v3, the dashboard record and the sinera 20261008 record. (The
 * sinera file also carries an OLDER deployment, bsc-testnet-20260920, with a
 * different configId and addresses; it is a distinct deployment, not a
 * disagreement about this one, and is deliberately not supported here.)
 */
import type { DeploymentPin } from "../../core/ports.ts";
import type { Address, Hex32 } from "../../core/types.ts";

export interface SourceProvenance {
  readonly path: string;
  readonly sha256: string;
  readonly used: string;
}

export const PROVENANCE: readonly SourceProvenance[] = [
  {
    path: "/home/user/atp-protocol-docs/deployments/bsc-testnet-20261008/deployment-manifest.json",
    sha256: "9cda0b325cfeda970fabace2b10a08d74ffa5863a974f51b6bfa1450882745dd",
    used: "chainId, protocolVersion, configId, module addresses",
  },
  {
    path: "/home/user/atp-protocol-docs/deployments/bsc-testnet-20261008/active-deployment-verification-v3.json",
    sha256: "334a25defae5e009d72984edf6c9208baeb12c77145db6f0b10de760912fb4aa",
    used: "expectedRuntimes[].expectedRuntimeKeccak256, immutables (runtime reconstruction), moduleCode.runtimeBytes, sourceBindings",
  },
  {
    path: "/home/user/atp-protocol-docs/deployments/bsc-testnet-20261008/local-validation/cache-reuse/out/AtomCore.sol/AtomCore.json",
    sha256: "c8178c6d7b99cfa9dd42224c20704f2f8328fc039661d414b94c675d58361886",
    used: "ABI fragments (atomStatus, receiptData, protocolVersion, AtomNotFound); deployedBytecode for the offline SHA-256 cross-check",
  },
  {
    path: "/home/user/atp-protocol-docs/deployments/bsc-testnet-20261008/local-validation/cache-reuse/out/DelegationManager.sol/DelegationManager.json",
    sha256: "f5b86675688c94c13b262d67cefd13e1e0179d8866b92414df08d93b7c058c3f",
    used: "ABI fragments (sessionTerms, isSessionActive, sessionEpoch, rootEpoch, lifetimeSpent, protocolVersion, SessionUnknown)",
  },
  {
    path: "/home/user/atp-dashboard-client/src/lib/atp/chain/deployment-record.ts",
    sha256: "7c60e07de340882df47fe9beefc3679967ec5d0daf9de070ee987990b2555235",
    used: "cross-check of addresses, configId and keccak256 runtime hashes (all equal)",
  },
  {
    path: "/home/user/sinera-app/supabase/functions/server/sinera-atp-deployment.ts",
    sha256: "c7a592a820e8356bf226d00988ee52273f840e74774fa51f50b56c80c8f93124",
    used: "cross-check of addresses, configId (ATP_DEPLOYMENT_20261008) and SHA-256 runtime hashes (all equal)",
  },
  {
    path: "/home/user/atp-protocol-docs/docs/ATP_PROTOCOL_SPECIFICATION.md",
    sha256: "2fd1438de63e53391bc8dac54765031c895f0f16ff785f2e916ed667723cc1f0",
    used: "§3 enum ordinals, §11 action bits / lifetimes / root epoch, §13 ReceiptData layout, §14 finality",
  },
  {
    path: "/home/user/atp-protocol-docs/formal/atp-v24/source-proof-composition-replay/runs/20260920T140932844062Z/workspace/src/core/AtomCore.sol",
    sha256: "93d4254afc2d83a522a7406aceb803aa95c0129058df212d164f110c299801fc",
    used: "not-found semantics (atomStatus/receiptData revert AtomNotFound); receiptData dispute projection calls; sha256 equals verification-v3 sourceBindings",
  },
  {
    path: "/home/user/atp-protocol-docs/formal/atp-v24/source-proof-composition-replay/runs/20260920T140932844062Z/workspace/src/delegation/DelegationManager.sol",
    sha256: "7e52cbb21707339b19d20d6d69539be0a4cc00a893ff095902e86aa07ac12db2",
    used: "not-found semantics (sessionTerms/sessionEpoch revert SessionUnknown), _isActive epoch rule, term validity rules; sha256 equals verification-v3 sourceBindings",
  },
  {
    path: "/home/user/sinera-app/supabase/functions/server/sinera-delegate-chain.ts",
    sha256: "558eb630759f44ffc34f71ee148fb30f460da1007b02a063db9c1298fd1af770",
    used: "reference semantics only: finalized tag, 120 s staleness / 30 s future refusal, epochCurrent = sessionEpoch == rootEpoch(root)",
  },
  {
    path: "/home/user/atp-dashboard-client/src/lib/atp/chain/snapshot.ts",
    sha256: "23552b722f58af5d6716b8df1c4af33330a33a54a02554090125de24840a2696",
    used: "reference semantics only: read pinned to one block, keccak256 runtime comparison, ordinal fail-closed",
  },
] as const;

export interface PinnedModule {
  readonly address: Address;
  /** Primary pin: keccak256 of the complete deployed runtime (immutables included). */
  readonly runtimeKeccak256: Hex32;
  /** Secondary pin: SHA-256 of the same bytes, 0x-prefixed (sinera stores it without the prefix). */
  readonly runtimeSha256: Hex32;
  readonly runtimeBytes: number;
}

export const PINNED_MODULE_NAMES = [
  "AtomCore",
  "DelegationManager",
  "IntentValidator",
  "ProtocolConfigRegistry",
  "ArbitrationCaseManager",
] as const;
export type PinnedModuleName = (typeof PINNED_MODULE_NAMES)[number];

/**
 * Code executed by each read. receiptData of a disputed Atom delegates to the
 * immutable IntentValidator, which reads the config's ArbitrationCaseManager
 * resolved through ProtocolConfigRegistry; all of them are verified for Atom reads.
 * Session reads execute DelegationManager storage getters only.
 */
export const ATOM_READ_MODULES: readonly PinnedModuleName[] = [
  "AtomCore",
  "IntentValidator",
  "ProtocolConfigRegistry",
  "ArbitrationCaseManager",
];
export const SESSION_READ_MODULES: readonly PinnedModuleName[] = ["DelegationManager"];

export interface ChainDeployment extends DeploymentPin {
  readonly modules: Readonly<Record<PinnedModuleName, PinnedModule>>;
  readonly provenance: readonly SourceProvenance[];
}

export const PINNED_DEPLOYMENT: ChainDeployment = {
  deploymentId: "bsc-testnet-20261008",
  protocolVersion: "2.4.0",
  chainId: 97,
  configId: "0x7abc539244cf4517dc09c0ea4bb3458eddecf79a2c37249e740da03f3d5b36bd",
  atomCore: "0x5db8ce9604c03cc43a5dc9dc20fb76583ba5a46c",
  delegationManager: "0x1624463de4727d91d027fcc16c6b3d932cbd38d5",
  modules: {
    AtomCore: {
      address: "0x5db8ce9604c03cc43a5dc9dc20fb76583ba5a46c",
      runtimeKeccak256: "0x206d00cbdde264c6ebd40571b72a0c9b00b74ca98ab4a05930f2f39f302f5917",
      runtimeSha256: "0xe2f5693c9ca643b6987ba582ea547125d009ef0fab79af925a8bc7941c3d6329",
      runtimeBytes: 24480,
    },
    DelegationManager: {
      address: "0x1624463de4727d91d027fcc16c6b3d932cbd38d5",
      runtimeKeccak256: "0x201b67f223347594edd3042f2d498bfb19e6a0ec0e45566a421bff38e8e8c018",
      runtimeSha256: "0xa3fb9ef984cc0b478e53ef08bf03f2f52904eadeef01f29c791d4caf456daca2",
      runtimeBytes: 10787,
    },
    IntentValidator: {
      address: "0xf93fd14b260e240e01d3aadb2b8ac2541619ee9b",
      runtimeKeccak256: "0x17c7b9865330b846a900e68bba4287bec2a2fd321f4e7081dc4e8bf0c18cc99d",
      runtimeSha256: "0x3bc8310829183ca60a8775ddf1a80e7c3d88326870f063219605d72edde71e4c",
      runtimeBytes: 11015,
    },
    ProtocolConfigRegistry: {
      address: "0xe13eb0ab51da756a3595644b3b8ba9620131a181",
      runtimeKeccak256: "0xfc2fd691bfb683ec0a077ded675eb11d78b6a326f8de7c560f83b9ffbde987fd",
      runtimeSha256: "0x7ab18db2ee5777d44857317a7a0efc95733d187a2420485251455c0637cc8662",
      runtimeBytes: 8647,
    },
    ArbitrationCaseManager: {
      address: "0xd507edd7a0cde5f6980afadba1798c57e2093b2b",
      runtimeKeccak256: "0xbc1da42d7d8c723083aa61d896c12de1fd0e007799a665e57eafed04a4244f14",
      runtimeSha256: "0xc32f923b655693a8251f4722ef5c42b5be1dae2b5d17cc197571efa534d4a8ca",
      runtimeBytes: 17891,
    },
  },
  provenance: PROVENANCE,
};

const ADDRESS_RE = /^0x[0-9a-f]{40}$/;
const HEX32_RE = /^0x[0-9a-f]{64}$/;

/**
 * Structural validation of a deployment pin (the default one or an injected
 * test pin). Throws a plain Error: this is construction-time operator/test
 * configuration, never a request-time path.
 */
export function assertValidDeployment(d: ChainDeployment): void {
  const fail = (what: string): never => {
    throw new Error(`invalid chain deployment pin: ${what}`);
  };
  if (!/^[a-z0-9-]{3,64}$/.test(d.deploymentId)) fail("deploymentId");
  if (!/^\d+\.\d+\.\d+$/.test(d.protocolVersion)) fail("protocolVersion");
  if (!Number.isSafeInteger(d.chainId) || d.chainId <= 0) fail("chainId");
  if (!HEX32_RE.test(d.configId) || /^0x0+$/.test(d.configId)) fail("configId");
  for (const name of PINNED_MODULE_NAMES) {
    const m = d.modules[name];
    if (!ADDRESS_RE.test(m.address) || /^0x0+$/.test(m.address)) fail(`${name}.address`);
    if (!HEX32_RE.test(m.runtimeKeccak256)) fail(`${name}.runtimeKeccak256`);
    if (!HEX32_RE.test(m.runtimeSha256)) fail(`${name}.runtimeSha256`);
    if (!Number.isSafeInteger(m.runtimeBytes) || m.runtimeBytes <= 0) fail(`${name}.runtimeBytes`);
  }
  if (d.modules.AtomCore.address !== d.atomCore) fail("atomCore != modules.AtomCore.address");
  if (d.modules.DelegationManager.address !== d.delegationManager) {
    fail("delegationManager != modules.DelegationManager.address");
  }
}
