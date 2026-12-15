// Maps Deno's @std/testing/bdd onto Vitest so existing tests run unchanged.
import { describe as vitestDescribe } from "vite-plus/test";

export { afterAll, afterEach, beforeAll, beforeEach, it, vi } from "vite-plus/test";

type Body = () => void;

// Deno's describe takes an options object (sanitizeResources and friends) that Vitest has no
// equivalent for. Accept it and ignore it.
export function describe(name: string, optionsOrBody: object | Body, body?: Body): void {
  vitestDescribe(name, (typeof optionsOrBody === "function" ? optionsOrBody : body) as Body);
}
