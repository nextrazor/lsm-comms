import { existsSync } from "node:fs";
import path from "node:path";
import { config } from "dotenv";
import { defineConfig } from "drizzle-kit";

config({ path: path.resolve(process.cwd(), "../../.env") });

const bundledSchema = path.resolve(process.cwd(), "dist/db-schema.cjs");

export default defineConfig({
  schema: existsSync(bundledSchema) ? "./dist/db-schema.cjs" : "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "postgresql://lsm:lsm_dev_password@localhost:5432/lsm_comms",
  },
});
