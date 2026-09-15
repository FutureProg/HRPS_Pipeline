import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { resolveEnvironment } from "./environment.ts";

describe("resolveEnvironment", () => {
  it("returns development when the timeline is unset", () => {
    assertEquals(resolveEnvironment(undefined), "development");
  });

  it("returns production for the production timeline", () => {
    assertEquals(resolveEnvironment("production"), "production");
  });

  it("returns preview for a branch timeline", () => {
    assertEquals(resolveEnvironment("git-branch/feature-x"), "preview");
  });

  it("returns preview for a revision preview timeline", () => {
    assertEquals(resolveEnvironment("preview/abc123"), "preview");
  });
});
