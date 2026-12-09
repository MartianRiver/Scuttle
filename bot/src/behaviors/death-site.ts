// Where the body last died, kept for `go_to death` and `collect death`, and the words around it. In memory only: a restart
// forgets it, and so does the world, since a death drops last five minutes. Pure apart from the one remembered spot.
import { numberWords } from "./dig-down-plan";

// Items on the ground despawn at 6000 ticks (spigot.yml item-despawn-rate, and an item given age 5900 was gone in about five
// seconds on 26.3, 2026-11-26). The age only counts while the chunk is loaded, so a body that respawned far away has more time.
export const DROPS_LAST_MS = 300_000;
export const DROPS_LASTS = "about five minutes, longer if no player is near";

export interface Spot {
  x: number;
  y: number;
  z: number;
}

let site: { at: Spot; when: number } | null = null;

export const noteDeath = (at: Spot, when: number = Date.now()): void => {
  site = { at: { x: at.x, y: at.y, z: at.z }, when };
};
export const deathSite = (): Spot | null => site?.at ?? null;
export const deathAge = (now: number = Date.now()): number => (site ? now - site.when : 0);
export const resetDeathSite = (): void => {
  site = null;
};

// what is left of the drops' time, in words; "gone" is only the clock's guess (the stacks may be gone or kept)
export function dropsLeft(elapsedMs: number): string {
  const left = DROPS_LAST_MS - elapsedMs;
  if (left <= 0) return "what it dropped there has probably gone by now";
  if (left < 60_000) return "what it dropped there is about to go";
  return `what it dropped there lasts about ${numberWords(Math.ceil(left / 60_000))} more minutes`;
}

export const deathNote = (now: number = Date.now()): string | undefined => (site ? dropsLeft(now - site.when) : undefined);

export const BED_NEAR = 4; // blocks: a respawn this close to a bed cell was at the bed

export function respawnWords(at: Spot, beds: readonly Spot[]): string {
  const bed = beds.some((b) => Math.hypot(at.x - b.x, at.z - b.z) <= BED_NEAR && Math.abs(at.y - b.y) <= 3);
  return bed ? "at its bed" : "at the world spawn";
}
