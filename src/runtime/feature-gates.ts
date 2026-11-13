/**
 * Operator-owned static feature gates. Default deny: an application is enabled
 * only when listed explicitly; any unknown value (including a non-application
 * string at runtime) is false. The gates are independent — enabling execution
 * does not enable preflight and vice versa; neither grants any ATP authority.
 */
import { APPLICATIONS } from "../core/types.ts";
import type { FeatureGates } from "../core/ports.ts";
import type { Application } from "../core/types.ts";

export interface StaticFeatureGatesOptions {
  readonly preflightEnabledApps?: readonly Application[];
  readonly executionEnabledApps?: readonly Application[];
}

function toSet(name: string, values: readonly Application[] | undefined): ReadonlySet<Application> {
  const set = new Set<Application>();
  if (values === undefined) return set;
  if (!Array.isArray(values)) throw new TypeError(`${name} must be an array`);
  for (const value of values) {
    const app = APPLICATIONS.find((a) => a === value);
    // A misconfigured gate is an operator error; refuse to start rather than guess.
    if (app === undefined) throw new TypeError(`${name} contains an unknown application`);
    set.add(app);
  }
  return set;
}

export function createStaticFeatureGates(options: StaticFeatureGatesOptions = {}): FeatureGates {
  const preflight = toSet("preflightEnabledApps", options.preflightEnabledApps);
  const execution = toSet("executionEnabledApps", options.executionEnabledApps);
  const has = (set: ReadonlySet<Application>, value: unknown): boolean => {
    const app = APPLICATIONS.find((a) => a === value);
    return app !== undefined && set.has(app);
  };
  return Object.freeze({
    preflightEnabled(application: Application): boolean {
      return has(preflight, application);
    },
    executionEnabled(application: Application): boolean {
      return has(execution, application);
    },
  });
}
