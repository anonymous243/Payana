import { describe, it, expect, vi, afterEach } from "vitest";
import fs from "fs";
import path from "path";
import { GET as health } from "@/app/api/health/route";
import { sql } from "@/lib/db";

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");

describe.skipIf(!sql)("public uptime check", () => {
  it("returns status ok with no details when the database answers", async () => {
    const res = await health();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({ status: "ok" });
  });
});

describe("unhandled error reporting", () => {
  afterEach(() => {
    delete process.env.SENTRY_DSN;
    vi.resetModules();
    vi.doUnmock("@/lib/sentry");
  });

  it("does nothing without SENTRY_DSN", async () => {
    const capture = vi.fn(async () => {});
    vi.doMock("@/lib/sentry", () => ({ captureExceptionToSentry: capture }));
    const { onRequestError } = await import("@/instrumentation");
    await onRequestError(new Error("x"), { path: "/api/x", method: "GET" }, {});
    expect(capture).not.toHaveBeenCalled();
  });

  it("sends the error with the path only (no query string)", async () => {
    process.env.SENTRY_DSN = "https://key@o1.ingest.sentry.io/1";
    const capture = vi.fn(async () => {});
    vi.doMock("@/lib/sentry", () => ({ captureExceptionToSentry: capture }));
    vi.doMock("./lib/sentry", () => ({ captureExceptionToSentry: capture }));
    const { onRequestError } = await import("@/instrumentation");
    const err = new Error("boom");
    await onRequestError(err, { path: "/trips?email=a@b.com", method: "GET" }, { routeType: "render", routePath: "/trips" });
    expect(capture).toHaveBeenCalledTimes(1);
    const [sentErr, ctx] = (capture.mock.calls[0] as unknown) as [unknown, Record<string, unknown>];
    expect(sentErr).toBe(err);
    expect(ctx.path).toBe("/trips");
    expect(JSON.stringify(ctx)).not.toContain("a@b.com");
  });
});

describe("backup scripts and docs", () => {
  it("never put secrets on a command line and always clean up", () => {
    const backup = read("scripts/backup-db.ps1");
    expect(backup).toMatch(/Read-Host -AsSecureString/);
    expect(backup).toMatch(/-e PGPASSWORD /); // inherited from the environment, no value inline
    expect(backup).not.toMatch(/-e PGPASSWORD=/);
    expect(backup).toMatch(/Remove-Item "Env:\\\$n"/);
    expect(backup).toMatch(/aes-256-cbc -pbkdf2/);
    const drill = read("scripts/restore-drill.ps1");
    expect(drill).toMatch(/docker rm -f \$name/);
    expect(drill).not.toMatch(/-p \d+:5432/); // drill DB is never published on a port
  });

  it("backups are git-ignored", () => {
    const gi = read(".gitignore");
    expect(gi).toMatch(/^\*\.dump$/m);
    expect(gi).toMatch(/^\/backups\/$/m);
  });
});
