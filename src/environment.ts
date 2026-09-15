export type AppEnvironment = "production" | "preview" | "development";

// Deno Deploy's DENO_TIMELINE is "production" on the production timeline,
// "git-branch/<name>" or "preview/<revision-id>" on a preview deploy, and
// unset locally.
export function resolveEnvironment(
  timeline: string | undefined,
): AppEnvironment {
  if (!timeline) return "development";
  if (timeline === "production") return "production";
  return "preview";
}
