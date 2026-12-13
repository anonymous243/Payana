import { NextResponse } from "next/server";
import { sql, pool } from "@/lib/db";
import { S3Client, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { requirePermission } from "@/lib/apiAuth";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const auth = await requirePermission(req, "health:read");
  if (auth.errorResponse) return auth.errorResponse;

  const startTime = Date.now();
  const checks: Record<string, any> = {};

  // 1. PostgreSQL Database Handshake & Latency Check
  try {
    const dbStart = Date.now();
    const [dbResult] = await sql`
      SELECT 
        NOW() as current_time, 
        current_database() as db_name,
        version() as pg_version;
    `;
    const dbLatencyMs = Date.now() - dbStart;

    let poolStats = null;
    if (pool) {
      poolStats = {
        totalCount: pool.totalCount ?? 1,
        idleCount: pool.idleCount ?? 1,
        waitingCount: pool.waitingCount ?? 0,
      };
    }

    // Check inventory holds
    const [holdsResult] = await sql`
      SELECT 
        COUNT(*) FILTER (WHERE status = 'HELD') as active_holds,
        COUNT(*) FILTER (WHERE status = 'CONFIRMED') as confirmed_allocations,
        COUNT(*) FILTER (WHERE status = 'MAINTENANCE_BLOCKED') as maintenance_blocks
      FROM inventory_allocations;
    `;

    // Table inspection for admin telemetry
    const tablesResult = await sql`
      SELECT table_name 
      FROM information_schema.tables 
      WHERE table_schema = 'public'
      ORDER BY table_name;
    `;

    checks.database = {
      status: "healthy",
      latencyMs: dbLatencyMs,
      database: dbResult?.db_name || "railway",
      postgresVersion: dbResult?.pg_version,
      serverTime: dbResult?.current_time,
      tables: tablesResult.map((t: any) => t.table_name),
      pool: poolStats,
      inventoryStats: {
        activeHolds: Number(holdsResult?.active_holds || 0),
        confirmedAllocations: Number(holdsResult?.confirmed_allocations || 0),
        maintenanceBlocks: Number(holdsResult?.maintenance_blocks || 0),
      },
    };
  } catch {
    checks.database = {
      status: "unhealthy",
      error: "Failed to reach PostgreSQL database.",
    };
  }

  // 2. Cloudflare R2 Media Storage Connectivity
  try {
    const r2AccountId = process.env.R2_ACCOUNT_ID;
    const r2AccessKey = process.env.R2_ACCESS_KEY_ID;
    const r2SecretKey = process.env.R2_SECRET_ACCESS_KEY;
    const r2BucketName = process.env.R2_BUCKET_NAME || "payana-media";

    if (r2AccountId && r2AccessKey && r2SecretKey) {
      const s3Client = new S3Client({
        region: "auto",
        endpoint: `https://${r2AccountId}.r2.cloudflarestorage.com`,
        credentials: {
          accessKeyId: r2AccessKey,
          secretAccessKey: r2SecretKey,
        },
      });

      const r2Start = Date.now();
      const command = new ListObjectsV2Command({
        Bucket: r2BucketName,
        MaxKeys: 1,
      });
      await s3Client.send(command);
      const r2LatencyMs = Date.now() - r2Start;

      checks.storage = {
        status: "healthy",
        provider: "Cloudflare R2",
        bucket: r2BucketName,
        publicDomain: process.env.R2_PUBLIC_URL || "https://media.payana.in",
        latencyMs: r2LatencyMs,
      };
    } else {
      checks.storage = {
        status: "simulated_local",
        provider: "Local Storage Fallback",
        message: "R2 credentials not fully set, operating on local media directory",
      };
    }
  } catch {
    checks.storage = {
      status: "degraded",
      provider: "Cloudflare R2",
      error: "R2 storage ping check failed.",
    };
  }

  // 3. Resend Email Dispatch Gateway
  const hasResendKey = Boolean(process.env.RESEND_API_KEY);
  checks.email = {
    status: hasResendKey ? "healthy" : "simulated",
    provider: "Resend",
    fromDomain: process.env.RESEND_FROM_EMAIL || "Payana <support@payana.in>",
    supportReplyTo: "support@payana.in",
    configured: hasResendKey,
  };

  // 4. Payment Gateway (Razorpay)
  const hasRazorpayKey = Boolean(process.env.RAZORPAY_KEY_ID);
  const isRazorpayTest = process.env.RAZORPAY_KEY_ID?.startsWith("rzp_test_");
  checks.payments = {
    status: hasRazorpayKey ? "healthy" : "mock_sandbox",
    provider: "Razorpay",
    mode: isRazorpayTest ? "Test Sandbox (rzp_test_*)" : hasRazorpayKey ? "Live Production" : "Offline Mock",
    keyConfigured: hasRazorpayKey,
    webhookSignatureEnforced: Boolean(process.env.RAZORPAY_WEBHOOK_SECRET),
  };

  // 5. Cron Job Heartbeats
  try {
    const cronRows = await sql`
      SELECT DISTINCT ON (job_name)
        job_name, status, duration_ms, records_processed, error_message, ran_at
      FROM cron_runs
      ORDER BY job_name, ran_at DESC;
    `;
    checks.cronJobs = {
      status: cronRows.some((r: any) => r.status === "failed") ? "degraded" : "healthy",
      jobs: cronRows,
    };
  } catch {
    checks.cronJobs = {
      status: "uninitialized",
      jobs: [],
    };
  }

  // 6. Node Process & Runtime Memory
  const memUsage = process.memoryUsage();
  checks.system = {
    uptimeSeconds: Math.floor(process.uptime()),
    nodeVersion: process.version,
    platform: process.platform,
    env: process.env.NODE_ENV || "development",
    memory: {
      rssMb: Math.round(memUsage.rss / 1024 / 1024),
      heapTotalMb: Math.round(memUsage.heapTotal / 1024 / 1024),
      heapUsedMb: Math.round(memUsage.heapUsed / 1024 / 1024),
      externalMb: Math.round(memUsage.external / 1024 / 1024),
    },
  };

  const totalDurationMs = Date.now() - startTime;
  const isFullyHealthy = checks.database.status === "healthy";

  return NextResponse.json({
    status: isFullyHealthy ? "operational" : "degraded",
    diagnosticsDurationMs: totalDurationMs,
    timestamp: new Date().toISOString(),
    services: checks,
  });
}

