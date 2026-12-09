// Maps the few @std/assert helpers the tests use onto Vitest's expect.
import { expect } from "vite-plus/test";

type ErrorClass = new (...args: never[]) => Error;

export function assertEquals(actual: unknown, expected: unknown): void {
  expect(actual).toEqual(expected);
}

export function assertThrows(
  fn: () => unknown,
  errorClass?: ErrorClass,
  msgIncludes?: string,
): void {
  let thrown: unknown;
  try {
    fn();
  } catch (error) {
    thrown = error;
  }
  checkThrown(thrown, errorClass, msgIncludes);
}

export async function assertRejects(
  fn: () => Promise<unknown>,
  errorClass?: ErrorClass,
  msgIncludes?: string,
): Promise<void> {
  let thrown: unknown;
  try {
    await fn();
  } catch (error) {
    thrown = error;
  }
  checkThrown(thrown, errorClass, msgIncludes);
}

// `fn` runs exactly once, so side effects the tests check afterwards are not doubled.
function checkThrown(thrown: unknown, errorClass?: ErrorClass, msgIncludes?: string): void {
  expect(thrown, "expected the call to throw").toBeDefined();
  if (errorClass) expect(thrown).toBeInstanceOf(errorClass);
  if (msgIncludes) expect((thrown as Error).message).toContain(msgIncludes);
}
