import { describe, it, expect, afterEach, vi } from "vitest";
import fs from "fs";
import path from "path";
import { POST as pennyDrop } from "@/app/api/admin/kyc/penny-drop/route";
import * as apiAuth from "@/lib/apiAuth";
import * as dbModule from "@/lib/db";

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");

describe("missing stays return a real 404", () => {
  it("has no loading boundary above /stays/[id] (it would send 200 before notFound runs)", () => {
    for (const f of ["src/app/loading.tsx", "src/app/stays/loading.tsx", "src/app/stays/[id]/loading.tsx"]) {
      expect(fs.existsSync(path.join(process.cwd(), f)), f).toBe(false);
    }
  });
});

describe("install banner", () => {
  it("stays off pages that have their own bottom bar", () => {
    const src = read("src/components/PwaInstallBanner.tsx");
    expect(src).toContain("/^\\/stays\\/[^/]+/");
    expect(src).toContain("/^\\/checkout/");
  });
});

describe("penny drop without an integrated provider", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("never reports success or changes the host outside tests, even when provider keys exist", async () => {
    vi.spyOn(apiAuth, "requirePermission").mockResolvedValue({ user: { id: "a1", email: "ops@example.com" } } as any);
    const queries: string[] = [];
    const sqlMock: any = (strings: TemplateStringsArray) => {
      queries.push(strings.join("?"));
      return Promise.resolve([]);
    };
    vi.spyOn(dbModule, "sql", "get").mockReturnValue(sqlMock);
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("CASHFREE_CLIENT_ID", "x");
    vi.stubEnv("CASHFREE_CLIENT_SECRET", "x");

    const res = await pennyDrop(
      new Request("http://localhost:3000/api/admin/kyc/penny-drop", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hostId: "h1", hostName: "Test Host", bankAccount: "123456789012", ifsc: "HDFC0001824" }),
      })
    );
    expect(res.status).toBe(503);
    expect((await res.json()).success).toBe(false);
    expect(queries.some((q) => /UPDATE\s+users/i.test(q))).toBe(false);
  });
});
