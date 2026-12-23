import { describe, expect, it } from "vite-plus/test";
import { describeError } from "./describe_error.ts";

describe("describeError", () => {
  it("keeps the Postgres reason hidden in a Drizzle wrapper's cause", () => {
    const pgError = Object.assign(new Error("permission denied for table hrps_data"), {
      name: "PostgresError",
      code: "42501",
    });
    const wrapped = new Error("Failed query: insert into ...", { cause: pgError });

    expect(describeError(wrapped)).toEqual({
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
    expect(describeError("boom")).toEqual({ name: "NonError", message: "boom" });
  });
});
