// What was read from the ledger, per world and chunk, with when. Time is always a parameter. A cell read longer ago
// than `maxAge` is unknown: the ledger changes as players build, so an old answer is no answer.
import type { Pos } from "./block-rules";
import { chunkKey, chunkOf, ownerAt, UNKNOWN_CELL, type ChunkData, type LedgerCell } from "./ledger-codec";

export const LEDGER_TTL_MS = 15_000; // the keeper refreshes a chunk older than this
export const LEDGER_MAX_AGE_MS = 45_000; // a cell read longer ago than this is unknown
const MAX_CHUNKS = 600;

type Entry = { read: number; data: ChunkData | "unloaded" };

export class LedgerCache {
  private chunks = new Map<string, Entry>();

  constructor(
    private readonly ttl = LEDGER_TTL_MS,
    private readonly maxAge = LEDGER_MAX_AGE_MS
  ) {}

  put(world: string, cx: number, cz: number, data: ChunkData | "unloaded", now: number): void {
    const k = chunkKey(world, cx, cz);
    this.chunks.delete(k); // keeps the map in read order, oldest first
    this.chunks.set(k, { read: now, data });
    for (const old of this.chunks.keys()) {
      if (this.chunks.size <= MAX_CHUNKS) break;
      this.chunks.delete(old);
    }
  }

  // never read, or read longer ago than the ttl (or than `maxAge`, for a door that wants a fresher read)
  stale(world: string, cx: number, cz: number, now: number, maxAge = this.ttl): boolean {
    const e = this.chunks.get(chunkKey(world, cx, cz));
    return !e || now - e.read > maxAge;
  }

  // past this age a cell reads unknown: never read, unloaded, or too old
  expired(world: string, cx: number, cz: number, now: number): boolean {
    const e = this.chunks.get(chunkKey(world, cx, cz));
    return !e || e.data === "unloaded" || now - e.read > this.maxAge;
  }

  cellAt(world: string, p: Pos, self: string | null, now: number): LedgerCell {
    const e = this.chunks.get(chunkKey(world, chunkOf(p.x), chunkOf(p.z)));
    if (!e || e.data === "unloaded" || now - e.read > this.maxAge) return UNKNOWN_CELL;
    return { known: true, old: e.data.old, owner: ownerAt(e.data, p, self) };
  }

  clear(): void {
    this.chunks.clear();
  }
}
