/**
 * Deployment locator policy. Pure, synchronous, evaluated BEFORE any chain or
 * backend call: a locator that does not name the pinned deployment is refused
 * without touching the network.
 */
import { AtpError } from "../core/errors.ts";
import type { DeploymentPin } from "../core/ports.ts";

export interface AtomLocator {
  readonly chainId: number;
  readonly atomCore: string;
  readonly atomId: string;
}

const HEX_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** Case-insensitive hex compare after normalising both sides to lowercase. */
export function sameHexAddress(a: string, b: string): boolean {
  if (!HEX_ADDRESS.test(a) || !HEX_ADDRESS.test(b)) return false;
  return a.toLowerCase() === b.toLowerCase();
}

/** `{chainId, atomCore}` must equal the reader's pin, else UNSUPPORTED_DEPLOYMENT. */
export function assertAtomLocatorPinned(locator: AtomLocator, pin: DeploymentPin): void {
  if (!Number.isSafeInteger(locator.chainId) || locator.chainId !== pin.chainId) {
    throw new AtpError("UNSUPPORTED_DEPLOYMENT", "CHAIN_NOT_PINNED");
  }
  if (!sameHexAddress(locator.atomCore, pin.atomCore)) {
    throw new AtpError("UNSUPPORTED_DEPLOYMENT", "ATOM_CORE_NOT_PINNED");
  }
}

/** A backend-resolved session binding must name the pinned chain. */
export function assertSessionChainPinned(chainId: number, pin: DeploymentPin): void {
  if (!Number.isSafeInteger(chainId) || chainId !== pin.chainId) {
    throw new AtpError("UNSUPPORTED_DEPLOYMENT", "SESSION_CHAIN_NOT_PINNED");
  }
}
