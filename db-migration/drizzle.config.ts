import { defineConfig } from "drizzle-kit";

if (!process.env.DATABASE_URL) {
  throw new Error(
    "Missing DATABASE_URL. From the repo root, run: npx varlock run --inject vars -- npm --prefix db-migration run <generate|migrate>",
  );
}

const url = new URL(process.env.DATABASE_URL);
if (!url.searchParams.has("sslmode")) url.searchParams.set("sslmode", "require");

export default defineConfig({
  dialect: "postgresql",
  schema: "../src/db/schema.ts",
  out: "./migrations",
  schemaFilter: ["safe_streets_halton"],
  dbCredentials: {
    url: url.toString(),
  },
});
