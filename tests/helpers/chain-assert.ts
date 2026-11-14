import { expect } from "vitest";
import { AtpError, type ErrorCategory } from "../../src/core/errors.ts";

/** Awaits a rejection and asserts it is exactly the expected AtpError. Returns it for further checks. */
export async function expectAtpError(
  promise: Promise<unknown>,
  category: ErrorCategory,
  reasonCode: string,
): Promise<AtpError> {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(AtpError);
  if (!(caught instanceof AtpError)) throw new Error("unreachable");
  expect({ category: caught.category, reasonCode: caught.reasonCode }).toEqual({ category, reasonCode });
  // Public fields never carry upstream text or URLs.
  expect(caught.message).toBe(`${category}:${reasonCode}`);
  return caught;
}

/** Recursively key-sorted, whitespace-free JSON (bigint-free inputs only). */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
