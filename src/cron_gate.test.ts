import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { shouldRunScheduledSync } from "./cron_gate.ts";

describe("shouldRunScheduledSync", () => {
  it("runs on the production timeline", () => {
    assertEquals(shouldRunScheduledSync("production"), true);
  });

  it("does not run on a preview/branch timeline", () => {
    assertEquals(shouldRunScheduledSync("git-branch/feature-x"), false);
  });

  it("does not run when the timeline is unset (local dev)", () => {
    assertEquals(shouldRunScheduledSync(undefined), false);
  });
});
