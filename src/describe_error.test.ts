import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { describeError } from "./describe_error.ts";

describe("describeError", () => {
  it("keeps the Postgres reason hidden in a Drizzle wrapper's cause", () => {
    const pgError = Object.assign(new Error("permission denied for table hrps_data"), {
      name: "PostgresError",
      code: "42501",
    });
    const wrapped = new Error("Failed query: insert into ...", { cause: pgError });

    assertEquals(describeError(wrapped), {
      name: "Error",
      message: "Failed query: insert into ...",
      cause: {
        name: "PostgresError",
        message: "permission denied for table hrps_data",
        code: "42501",
      },
    });
  });

  it("handles things that are not errors", () => {
    assertEquals(describeError("boom"), { name: "NonError", message: "boom" });
  });
});
