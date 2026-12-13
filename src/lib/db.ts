import { neon, Pool as NeonPool } from "@neondatabase/serverless";
import { Pool as PgPool, types as pgTypes } from "pg";

// PostgreSQL DATE (oid 1082) values are calendar days, not instants. By default node-postgres turns
// them into a JS Date at the server's local midnight, which shifts the day when serialised as UTC
// (on an IST machine, check-in 2027-01-10 was shown as 2027-01-09). Return them as "YYYY-MM-DD".
// toDateOnly() and new Date("YYYY-MM-DD") already accept this form. TIMESTAMPTZ is unchanged.
pgTypes.setTypeParser(1082, (value: string) => value);

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  console.warn("⚠️ Warning: DATABASE_URL is not set in environment variables.");
}

const isNeon = Boolean(databaseUrl && (databaseUrl.includes("neon.tech") || databaseUrl.includes("neon.database")));

/**
 * Universal SQL Tagged Template Function
 * Automatically routes to Neon HTTP client if using Neon, or pg.Pool if using standard PostgreSQL (Railway, Supabase, etc.)
 */
let pgPoolInstance: PgPool | null = null;

/**
 * Connections per app instance. Keep (instances x DB_POOL_MAX) below Postgres max_connections
 * (Railway default 100), leaving room for migrations, psql and cron. Default 10.
 */
export function getPoolMax(): number {
  const n = parseInt(process.env.DB_POOL_MAX || "", 10);
  return Number.isFinite(n) && n >= 1 && n <= 50 ? n : 10;
}
let neonPoolInstance: NeonPool | null = null;

export function getDbPool(): any {
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is not configured.");
  }

  if (isNeon) {
    if (!neonPoolInstance) {
      neonPoolInstance = new NeonPool({ connectionString: databaseUrl });
    }
    return neonPoolInstance;
  } else {
    if (!pgPoolInstance) {
      pgPoolInstance = new PgPool({
        connectionString: databaseUrl,
        max: getPoolMax(),
        idleTimeoutMillis: 30_000, // close idle connections after 30s
        connectionTimeoutMillis: 10_000, // fail fast instead of hanging when the DB is saturated
        // Kill runaway queries so one slow request cannot hold a connection forever.
        statement_timeout: 30_000,
        ssl: databaseUrl.includes("sslmode=disable")
          ? false
          : databaseUrl.includes("localhost") || databaseUrl.includes("railway.internal")
          ? false
          : { rejectUnauthorized: false },
      });
      // An idle connection dropped by the server (e.g. Postgres restart) emits 'error' on the pool.
      // Without a listener Node crashes the whole app; the pool replaces the connection by itself.
      pgPoolInstance.on("error", (err: any) => {
        console.error("Postgres pool: idle connection error:", err?.code || "unknown");
      });
    }
    return pgPoolInstance;
  }
}

export const pool = databaseUrl ? getDbPool() : (null as any);

/**
 * Universal SQL Tagged Template Tag
 * Usage: await sql`SELECT * FROM users WHERE id = ${userId}`
 */
export const sql: any = databaseUrl
  ? isNeon
    ? neon(databaseUrl)
    : async function (strings: TemplateStringsArray, ...values: any[]) {
        const pool = getDbPool();
        let query = strings[0];
        for (let i = 0; i < values.length; i++) {
          query += `$${i + 1}` + strings[i + 1];
        }
        const res = await pool.query(query, values);
        return res.rows;
      }
  : (null as any);

/**
 * Execute a callback within an isolated PostgreSQL transaction.
 * Automatically handles BEGIN, COMMIT, and ROLLBACK.
 */
export async function withTransaction<T>(
  callback: (client: any) => Promise<T>
): Promise<T> {
  const p = getDbPool();
  const client = await p.connect();
  try {
    await client.query("BEGIN");
    const result = await callback(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      console.error("Error during transaction rollback:", rollbackErr);
    }
    throw err;
  } finally {
    client.release();
  }
}

export default sql;
