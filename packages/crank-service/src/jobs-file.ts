/** Jobs the Streamer console accepted, shared with both Crank hosts through one JSON file (put it on a volume both read, or sync it). */
import { readFile, rename, writeFile } from "node:fs/promises";
import type { PlannedJob } from "./streamer-jobs.ts";

export async function readJobs(path: string): Promise<PlannedJob[]> {
  try {
    const v = JSON.parse(await readFile(path, "utf8")) as unknown;
    return Array.isArray(v) ? (v as PlannedJob[]) : [];
  } catch {
    return [];
  }
}

let chain: Promise<unknown> = Promise.resolve();
/** Appends one job. Writes go through a temp file and a rename so a reader never sees half a file. */
export function appendJob(path: string, job: PlannedJob): Promise<void> {
  const run = chain.then(async () => {
    const jobs = await readJobs(path);
    jobs.push(job);
    const tmp = `${path}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(jobs));
    await rename(tmp, path);
  });
  chain = run.catch(() => {});
  return run;
}
