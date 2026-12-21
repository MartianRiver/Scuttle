// The live ledger reader: fetches chunk answers over an injected transport (RCON in the bot, a fake in tests), keeps
// them in the cache, and runs the keeper that refreshes the chunks round the body. Nothing here throws: a failed call
// leaves the chunk to go stale, which reads as unknown, which the policy treats as "don't touch".
import type { Pos } from "./block-rules";
import { LedgerCache, LEDGER_TTL_MS } from "./ledger-cache";
import { assemble, chunkKey, chunkOf, parseReply, parseStatus, UNKNOWN_CELL, type ChunkData, type LedgerCell, type Page, type Status } from "./ledger-codec";

export type Send = (command: string) => Promise<string>;

const READ_TRIES = 3; // a chunk that changes between two pages is read again
const KEEP_RADIUS = 2; // chunks round the body the keeper holds fresh
const WANTED_MS = 60_000; // a chunk a door or the pathfinder asked about stays on the keeper's list this long
const MAX_WANTED = 64;
const PER_TICK = 6;
const PARALLEL = 3;
const WARN_EVERY_MS = 60_000;

export async function probeStatus(send: Send): Promise<Status | null> {
  try {
    return parseStatus(await send("scuttle ledger status"));
  } catch {
    return null;
  }
}

// one chunk, every page, or null when the ledger could not give a clean read
export async function readChunk(send: Send, world: string, cx: number, cz: number): Promise<ChunkData | "unloaded" | null> {
  for (let attempt = 0; attempt < READ_TRIES; attempt++) {
    const pages: Page[] = [];
    for (let page = 0; page === 0 || page < pages[0].pages; page++) {
      const reply = parseReply(await send(`scuttle ledger chunk ${world} ${cx} ${cz} ${page}`));
      if (!reply || reply.state === "error") return null;
      if (reply.state === "unloaded") return "unloaded";
      pages.push(reply);
    }
    const data = assemble(pages);
    if (data !== "stale") return data;
  }
  return null;
}

export interface LedgerDeps {
  send: Send;
  world: () => string | null; // the world name of the body's dimension
  self: () => string | null; // the body's own UUID
  center: () => Pos | null; // where the body is, for the keeper
  now?: () => number;
  warn?: (message: string, meta?: Record<string, unknown>) => void;
  ttl?: number;
}

type Want = { world: string; cx: number; cz: number; at: number };

export class Ledger {
  readonly cache: LedgerCache;
  private readonly now: () => number;
  private readonly ttl: number;
  private wanted = new Map<string, Want>();
  private inflight = new Map<string, Promise<void>>();
  private last = { world: "", cx: NaN, cz: NaN, at: 0 };
  private sweeping = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastWarn = -Infinity;

  constructor(private readonly deps: LedgerDeps) {
    this.now = deps.now ?? Date.now;
    this.ttl = deps.ttl ?? LEDGER_TTL_MS;
    this.cache = new LedgerCache(this.ttl);
  }

  // sync, from the cache; asking marks the chunk for the keeper
  cellAt(p: Pos): LedgerCell {
    const world = this.deps.world();
    if (world === null) return UNKNOWN_CELL;
    const now = this.now();
    const cx = chunkOf(p.x);
    const cz = chunkOf(p.z);
    if (cx !== this.last.cx || cz !== this.last.cz || world !== this.last.world || now - this.last.at > 5_000) {
      this.last = { world, cx, cz, at: now };
      this.want(world, cx, cz, now);
    }
    return this.cache.cellAt(world, p, this.deps.self(), now);
  }

  needsWarm(p: Pos, maxAge = this.ttl): boolean {
    const world = this.deps.world();
    return world !== null && this.cache.stale(world, chunkOf(p.x), chunkOf(p.z), this.now(), maxAge);
  }

  // reads the cell's chunk when it is stale: one attempt, bounded; a cell still unread then is unknown
  async warm(p: Pos, timeoutMs = 1500, maxAge = this.ttl): Promise<void> {
    const world = this.deps.world();
    if (world === null || !this.needsWarm(p, maxAge)) return;
    const cx = chunkOf(p.x);
    const cz = chunkOf(p.z);
    this.want(world, cx, cz, this.now());
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>((r) => (timer = setTimeout(r, timeoutMs)));
    try {
      await Promise.race([this.fetch(world, cx, cz), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  private want(world: string, cx: number, cz: number, now: number): void {
    const key = chunkKey(world, cx, cz);
    this.wanted.delete(key);
    this.wanted.set(key, { world, cx, cz, at: now });
    for (const k of this.wanted.keys()) {
      if (this.wanted.size <= MAX_WANTED) break;
      this.wanted.delete(k);
    }
  }

  private fetch(world: string, cx: number, cz: number): Promise<void> {
    const key = chunkKey(world, cx, cz);
    const running = this.inflight.get(key);
    if (running) return running;
    const job = (async () => {
      try {
        const data = await readChunk(this.deps.send, world, cx, cz);
        if (data === null) this.fail(`no clean read of chunk ${cx} ${cz}`);
        else this.cache.put(world, cx, cz, data, this.now());
      } catch (err) {
        this.fail((err as Error).message);
      } finally {
        this.inflight.delete(key);
      }
    })();
    this.inflight.set(key, job);
    return job;
  }

  private fail(reason: string): void {
    const now = this.now();
    if (now - this.lastWarn < WARN_EVERY_MS) return;
    this.lastWarn = now;
    this.deps.warn?.("ledger read failed, its cells stay unknown until it answers", { reason });
  }

  // the stale chunks the keeper wants, nearest the body first
  due(): Array<{ world: string; cx: number; cz: number }> {
    const world = this.deps.world();
    const c = this.deps.center();
    const now = this.now();
    const out = new Map<string, { world: string; cx: number; cz: number; d: number }>();
    if (world !== null && c) {
      const bx = chunkOf(c.x);
      const bz = chunkOf(c.z);
      for (let dx = -KEEP_RADIUS; dx <= KEEP_RADIUS; dx++)
        for (let dz = -KEEP_RADIUS; dz <= KEEP_RADIUS; dz++) out.set(chunkKey(world, bx + dx, bz + dz), { world, cx: bx + dx, cz: bz + dz, d: dx * dx + dz * dz });
    }
    for (const [k, w] of this.wanted) {
      if (now - w.at > WANTED_MS) this.wanted.delete(k);
      else if (!out.has(k)) out.set(k, { world: w.world, cx: w.cx, cz: w.cz, d: c ? (w.cx - chunkOf(c.x)) ** 2 + (w.cz - chunkOf(c.z)) ** 2 : 0 });
    }
    return [...out.values()]
      .filter((w) => this.cache.stale(w.world, w.cx, w.cz, now) && !this.inflight.has(chunkKey(w.world, w.cx, w.cz)))
      .sort((a, b) => a.d - b.d)
      .slice(0, PER_TICK);
  }

  // one keeper pass; passes never overlap
  async sweep(): Promise<void> {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      const todo = this.due();
      for (let i = 0; i < todo.length; i += PARALLEL) await Promise.all(todo.slice(i, i + PARALLEL).map((w) => this.fetch(w.world, w.cx, w.cz)));
    } catch (err) {
      this.fail((err as Error).message);
    } finally {
      this.sweeping = false;
    }
  }

  start(everyMs = 1000): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.sweep(), everyMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
