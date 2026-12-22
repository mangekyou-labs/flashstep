/** Jobs the Streamer console accepted, shared with both Crank hosts through one JSON file (put it on a volume both read, or sync it). */
import { readFile, rename, writeFile } from "node:fs/promises";
import { isSyntheticId } from "@flashstep/predict-client";
import type { PlannedJob } from "./streamer-jobs.ts";

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const nonempty = (v: unknown) => typeof v === "string" && v.length > 0;
const uint = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const id = (v: unknown) => typeof v === "string" && /^(0|[1-9]\d{0,19})$/.test(v) && BigInt(v) <= 0xffff_ffff_ffff_ffffn;

function isPlannedJob(v: unknown): v is PlannedJob {
  if (!record(v) || !record(v.job) || !uint(v.endPinnedAt) || !Array.isArray(v.lookbacks) || !v.lookbacks.length) return false;
  if (!v.lookbacks.every(l => record(l) && nonempty(l.market) && nonempty(l.mint) && uint(l.pinnedAt))) return false;
  const j = v.job;
  if (!nonempty(j.streamId) || !nonempty(j.coin) || !nonempty(j.mint)) return false;
  if (j.kind === "updown") {
    if (!id(j.marketId) || !uint(j.startPinnedAt) || (j.windowMin !== 5 && j.windowMin !== 15)) return false;
  } else if (j.kind === "pair") {
    if (!id(j.lowId) || !id(j.highId) || j.lowId === j.highId || !uint(j.openingPinnedAt) || !uint(j.durationSecs) ||
        (j.menuBps !== 5000 && j.menuBps !== 8000)) return false;
  } else return false;
  // The marker and the id prefix come together or not at all, so neither can pass for a Stream's job.
  if (v.synthetic !== undefined || isSyntheticId(j.streamId as string)) {
    return v.synthetic === true && isSyntheticId(j.streamId as string) && j.kind === "updown" &&
      v.broadcast === undefined && v.fork === undefined && v.plan === undefined;
  }
  if (v.broadcast !== undefined && (!record(v.broadcast) || !nonempty(v.broadcast.streamer) || !nonempty(v.broadcast.platformUrl) ||
    !["youtube", "twitch", "kick", "pumpfun"].includes(String(v.broadcast.platform)))) return false;
  if (v.fork === undefined) return v.plan === undefined;
  const p = v.plan;
  return v.fork === true && record(p) && p.streamId === j.streamId && p.mint === j.mint && uint(p.startPinnedAt) &&
    p.endPinnedAt === v.endPinnedAt && Array.isArray(p.legs) && p.legs.length === (j.kind === "pair" ? 2 : 1) &&
    p.legs.every(l => record(l) && id(l.marketId) && id(l.readingId) &&
      ["UpDown5", "UpDown15", "Pair20Low", "Pair20High", "Pair50Low", "Pair50High"].includes(String(l.menu)));
}

export async function readJobs(path: string): Promise<PlannedJob[]> {
  let contents: string;
  try {
    contents = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const jobs: unknown = JSON.parse(contents);
  if (!Array.isArray(jobs) || !jobs.every(isPlannedJob)) throw new Error(`Invalid jobs file at ${path}`);
  return jobs;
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
