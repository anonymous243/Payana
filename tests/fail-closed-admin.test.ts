import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";

const read = (f: string) => fs.readFileSync(path.join(path.resolve(__dirname, ".."), f), "utf8");

describe("Admin security writes fail closed", () => {
  it("admin login: consuming a recovery code and saving the TOTP step are not swallowed", () => {
    const src = read("src/app/api/admin/auth/login/route.ts");
    expect(src).not.toMatch(/SET recovery_hashes[\s\S]{0,200}\.catch\(\(\) => \{\}\)/);
    expect(src).not.toMatch(/SET last_used_step[\s\S]{0,200}\.catch\(\(\) => \{\}\)/);
  });

  it("removing an admin: a failed status update or session revoke is reported, not hidden", () => {
    const src = read("src/app/api/admin/team/route.ts");
    expect(src).not.toMatch(/DELETE FROM sessions[\s\S]{0,200}\.catch\(\(\) => \{\}\)/);
    expect(src).toContain("Could not update the team member. Nothing was changed.");
    expect(src).toContain("Team member not found.");
  });

  it("admin audit log failures are logged instead of silently dropped", () => {
    const { execSync } = require("child_process");
    const files: string[] = execSync('grep -rl "logAuditEvent" src/app/api/admin', {
      cwd: path.resolve(__dirname, ".."),
      encoding: "utf8",
    })
      .trim()
      .split("\n");
    for (const f of files) {
      expect(read(f), f).not.toMatch(/logAuditEvent\(\{[\s\S]*?\n\s*\}\)\.catch\(\(\) => \{\}\)/);
    }
  });
});
