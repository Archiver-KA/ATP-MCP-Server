/**
 * Canonical read-only ATP chain adapter (ChainReader port).
 * See reader.ts for the per-read verification sequence and deployment.ts for provenance.
 */
export {
  createViemChainReader,
  DEFAULT_MAX_FINALIZED_AGE_SEC,
  DEFAULT_TIMEOUT_MS,
  MAX_FUTURE_SKEW_SEC,
  type ViemChainReaderOptions,
} from "./reader.ts";
export {
  PINNED_DEPLOYMENT,
  PINNED_MODULE_NAMES,
  PROVENANCE,
  ATOM_READ_MODULES,
  SESSION_READ_MODULES,
  assertValidDeployment,
  type ChainDeployment,
  type PinnedModule,
  type PinnedModuleName,
  type SourceProvenance,
} from "./deployment.ts";
export { ATOM_CORE_ABI, DELEGATION_MANAGER_ABI, ABI_FRAGMENTS_SHA256 } from "./abi.ts";
export { READ_METHODS, type ReadMethod } from "./rpc.ts";
