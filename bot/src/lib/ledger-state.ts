// The ledger as the rest of the body sees it: one switch, set once at start (ledger-start.ts), handed to the policy as
// two optional World fields. Off, nothing here exists and every rule is today's. No config or network imports, so the
// policy and its tests can reach it freely.
import type { Bot } from "mineflayer";
import type { Ledger } from "./ledger";
import type { LedgerCell } from "./ledger-codec";

export type OldGround = "strict" | "heuristic";
export const live: { ledger: Ledger | null; oldGround: OldGround } = { ledger: null, oldGround: "strict" };

export const ledgerOn = (): boolean => live.ledger !== null;

// the ledger half of a World; empty when it is off
export function ledgerWorld(): { ledger?: (p: { x: number; y: number; z: number }) => LedgerCell; oldGround?: OldGround } {
  const l = live.ledger;
  return l ? { ledger: (p) => l.cellAt(p), oldGround: live.oldGround } : {};
}

// a door wants a read newer than this; the keeper's own ttl (15 s) would let a kid's block placed a moment ago read natural
export const DOOR_MAX_AGE_MS = 2_000;

// the door's wait: a read of the cell's chunk when the last one is older than that, undefined (nothing to wait for) when it is not
export function warmLedger(p: { x: number; y: number; z: number }): Promise<void> | undefined {
  const l = live.ledger;
  return l && l.needsWarm(p, DOOR_MAX_AGE_MS) ? l.warm(p, undefined, DOOR_MAX_AGE_MS) : undefined;
}

export const uuidOf = (bot: Bot): string | null => (bot.entity as { uuid?: string } | undefined)?.uuid ?? bot.player?.uuid ?? null;

export function setLedger(ledger: Ledger | null, oldGround: OldGround = "strict"): void {
  live.ledger?.stop();
  live.ledger = ledger;
  live.oldGround = oldGround;
}
