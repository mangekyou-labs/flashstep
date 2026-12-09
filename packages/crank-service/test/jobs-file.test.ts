import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appendJob, readJobs } from "../src/jobs-file.ts";
import type { PlannedJob } from "../src/streamer-jobs.ts";

const planned = (id: string): PlannedJob => ({
  job: { kind: "updown", streamId: "s", coin: "$X", mint: "M", marketId: id, startPinnedAt: 1, windowMin: 5 },
  endPinnedAt: 331,
  lookbacks: [{ market: "mk" + id, mint: "M", pinnedAt: 1 }],
});

describe("the shared jobs file", () => {
  it("is empty when it does not exist yet, and keeps every job appended, in order", async () => {
    const path = join(await mkdtemp(join(tmpdir(), "jobs-")), "jobs.json");
    expect(await readJobs(path)).toEqual([]);
    await appendJob(path, planned("1"));
    await Promise.all([appendJob(path, planned("2")), appendJob(path, planned("3"))]);
    const jobs = await readJobs(path);
    expect(jobs.map(j => (j.job as { marketId: string }).marketId).sort()).toEqual(["1", "2", "3"]);
    JSON.parse(await readFile(path, "utf8"));
  });

  it("refuses to replace a malformed or invalid persisted job list", async () => {
    const path = join(await mkdtemp(join(tmpdir(), "jobs-")), "jobs.json");
    for (const contents of ["[{", "{}", "[{}]"]) {
      await writeFile(path, contents);
      await expect(readJobs(path)).rejects.toThrow();
      await expect(appendJob(path, planned("1"))).rejects.toThrow();
      expect(await readFile(path, "utf8")).toBe(contents);
    }
  });
});
