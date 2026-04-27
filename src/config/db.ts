import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "../db/schema/index";
import { env } from "./env";

// ---------------------------------------------------------------------------
// Connection pool — shared singleton across the application
// ---------------------------------------------------------------------------
const queryClient = postgres(env.DATABASE_URL, {
  max: 10, // max pool connections
  idle_timeout: 20, // seconds before an idle connection is closed
  connect_timeout: 30,
  prepare: false, // required for PgBouncer transaction mode
});

const shouldLogSql = process.env.VERBOSE_SQL === "true";

export const db = drizzle(queryClient, {
  schema,
  logger: shouldLogSql,
});

// ---------------------------------------------------------------------------
// Graceful close — call this during SIGTERM / SIGINT
// ---------------------------------------------------------------------------
export async function closeDb(): Promise<void> {
  await queryClient.end();
}
