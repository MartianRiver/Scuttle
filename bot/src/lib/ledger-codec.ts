// The placed-block ledger's wire format and the cell lookups over it: pure, no clock, no network. The plugin answers
// `scuttle ledger status` and `scuttle ledger chunk <world> <cx> <cz> [page]` with one line of JSON each (v 1); a chunk
// is a palette of owners and runs of one owner down one column. ledger-cache.ts keeps what was read, ledger.ts fetches.
import type { Pos } from "./block-rules";

export type Status = { installed: number; oldTicks: number; tracked: number; entries: number };

// who placed a block, as the policy reads it: nobody (natural), the body itself, or a player (any, "?" included)
export type Owner = "none" | "self" | "player";
// a cell the ledger cannot speak for (never read, unloaded, too old, call failed), or one it can
export type LedgerCell = { known: false } | { known: true; old: boolean; owner: Owner };
export const UNKNOWN_CELL: LedgerCell = { known: false };

export type Run = { y0: number; len: number; o: number };
export type ChunkData = { rev: number; old: boolean; owners: string[]; cols: Map<number, Run[]> };
export type Page = { rev: number; old: boolean; page: number; pages: number; owners: string[] | null; runs: number[] };
export type Reply = { state: "unloaded" } | { state: "error"; detail: string } | ({ state: "ok" } & Page);

// RCON answers cap at 4096 bytes; the plugin stays under 3000 chars
export const MAX_REPLY = 4096;
export const MAX_PAGES = 64;

const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);

export function parseStatus(text: string): Status | null {
  const j = parseLine(text);
  if (!j || j.v !== 1 || !isInt(j.installed) || !isInt(j.oldTicks) || !isInt(j.tracked) || !isInt(j.entries)) return null;
  return { installed: j.installed, oldTicks: j.oldTicks, tracked: j.tracked, entries: j.entries };
}

function parseLine(text: string): Record<string, unknown> | null {
  if (text.length === 0 || text.length > MAX_REPLY) return null;
  try {
    const j: unknown = JSON.parse(text.trim());
    return j && typeof j === "object" && !Array.isArray(j) ? (j as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

// null when the line is not one of the three answers a chunk command gives, or is malformed
export function parseReply(text: string): Reply | null {
  const j = parseLine(text);
  if (!j || j.v !== 1) return null;
  if (j.state === "unloaded") return { state: "unloaded" };
  if (j.state === "error") return { state: "error", detail: typeof j.detail === "string" ? j.detail : "" };
  if (j.state !== "ok" || !isInt(j.rev) || typeof j.old !== "boolean" || !isInt(j.page) || !isInt(j.pages)) return null;
  if (j.pages < 1 || j.pages > MAX_PAGES || j.page < 0 || j.page >= j.pages) return null;
  const owners = j.owners === undefined ? null : j.owners;
  if (owners !== null && (!Array.isArray(owners) || !owners.every((o) => typeof o === "string"))) return null;
  if (j.page === 0 && owners === null) return null;
  const runs = j.runs;
  if (!Array.isArray(runs) || runs.length % 5 !== 0 || !runs.every(isInt)) return null;
  return { state: "ok", rev: j.rev, old: j.old, page: j.page, pages: j.pages, owners: owners as string[] | null, runs };
}

// All pages of one read, in order, into one chunk. "stale" when the pages disagree on rev (the chunk changed between
// calls: the caller throws the read away and fetches again); null when the pages do not fit together or a run is bad.
export function assemble(pages: readonly Page[]): ChunkData | "stale" | null {
  const first = pages[0];
  if (!first || first.page !== 0 || !first.owners || pages.length !== first.pages) return null;
  const cols = new Map<number, Run[]>();
  for (const [i, p] of pages.entries()) {
    if (p.page !== i || p.pages !== first.pages || p.old !== first.old) return p.rev !== first.rev ? "stale" : null;
    if (p.rev !== first.rev) return "stale";
    for (let k = 0; k < p.runs.length; k += 5) {
      const [x, z, y0, len, o] = p.runs.slice(k, k + 5);
      if (x < 0 || x > 15 || z < 0 || z > 15 || len < 1 || o < 0 || o >= first.owners.length) return null;
      const col = cols.get(x * 16 + z);
      if (col) col.push({ y0, len, o });
      else cols.set(x * 16 + z, [{ y0, len, o }]);
    }
  }
  return { rev: first.rev, old: first.old, owners: first.owners, cols };
}

const dashless = (s: string): string => s.toLowerCase().replace(/-/g, "");

// who placed the block at `pos` (which must lie in this chunk): "none" when no run covers it
export function ownerAt(data: ChunkData, pos: Pos, self: string | null): Owner {
  const col = data.cols.get((pos.x & 15) * 16 + (pos.z & 15));
  const run = col?.find((r) => pos.y >= r.y0 && pos.y < r.y0 + r.len);
  if (!run) return "none";
  const who = data.owners[run.o];
  return self !== null && who !== "?" && dashless(who) === dashless(self) ? "self" : "player";
}

export const chunkOf = (n: number): number => n >> 4;
export const chunkKey = (world: string, cx: number, cz: number): string => `${world}:${cx}:${cz}`;

// the world name the server knows a dimension by; null for one the body has no word for
export function worldNameOf(dimension: string | undefined): string | null {
  const d = (dimension ?? "overworld").replace(/^minecraft:/, "");
  return d === "overworld" ? "world" : d === "the_nether" ? "world_nether" : d === "the_end" ? "world_the_end" : null;
}
