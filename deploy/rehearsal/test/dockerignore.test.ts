import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const rules = readFileSync(new URL("../../../.dockerignore", import.meta.url), "utf8").split("\n").map(l => l.trim()).filter(l => l && !l.startsWith("#"));

describe(".dockerignore", () => {
  it("denies everything first, so only the allow-listed packages reach a build", () => {
    expect(rules[0]).toBe("**");
    expect(rules).toContain("!packages/crank-service");
    expect(rules).not.toContain("!packages/game-day");
  });

  it("drops env files, swap files and key material after the allow-list, so a nested one cannot be re-included", () => {
    const lastAllow = Math.max(...rules.map((r, i) => (r.startsWith("!") && r !== "!**/.env.example" ? i : -1)));
    for (const pattern of ["**/.env", "**/.env.*", "**/*.env", "**/*.swp", "**/*.pem", "**/id.json"]) {
      expect(rules.indexOf(pattern), pattern).toBeGreaterThan(lastAllow);
    }
  });
});
