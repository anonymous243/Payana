import { sql } from "@/lib/db";

export interface CronHeartbeatInput {
  jobName: string;
  status: "success" | "failed";
  durationMs: number;
  recordsProcessed?: number;
  errorMessage?: string | null;
}

export async function recordCronHeartbeat(input: CronHeartbeatInput): Promise<void> {
  if (!sql) return;
  try {
    await sql`
      CREATE TABLE IF NOT EXISTS cron_runs (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        job_name VARCHAR(100) NOT NULL,
        status VARCHAR(32) NOT NULL,
        duration_ms INT,
        records_processed INT DEFAULT 0,
        error_message TEXT,
        ran_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `;
    await sql`
      INSERT INTO cron_runs (job_name, status, duration_ms, records_processed, error_message)
      VALUES (
        ${input.jobName},
        ${input.status},
        ${Math.max(0, Math.round(input.durationMs))},
        ${input.recordsProcessed ?? 0},
        ${input.errorMessage ?? null}
      );
    `;
  } catch {
    // Heartbeat persistence must never break cron execution
  }
}
