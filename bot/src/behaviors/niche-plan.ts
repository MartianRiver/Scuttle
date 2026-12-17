// Where a table goes when the body stands in a 1-wide stair and nothing may be set on its last way out: a cell cut out of
// the plain rock beside it. Pure over a view of the world, so it is tested on made-up grids. A niche is a side cell at
// feet level with solid natural rock on every other face (a floor to stand the table on, a roof, three walls), so cutting
// it opens into no cave, lets no sand or water loose and leaves the stair as it was.
import { isFalling, isLiquid, type NameAt, type Pos } from "../lib/block-rules";

// plain ground only: never a made block, never an ore, never anything a player could have set
export const NICHE_ROCK = /^(stone|andesite|diorite|granite|deepslate|tuff|dirt|coarse_dirt)$/;

const SIDES: ReadonlyArray<Pos> = [
  { x: 1, y: 0, z: 0 },
  { x: -1, y: 0, z: 0 },
  { x: 0, y: 0, z: 1 },
  { x: 0, y: 0, z: -1 },
];
const FACES: ReadonlyArray<Pos> = [...SIDES, { x: 0, y: 1, z: 0 }, { x: 0, y: -1, z: 0 }];
const add = (a: Pos, b: Pos): Pos => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const same = (a: Pos, b: Pos): boolean => a.x === b.x && a.y === b.y && a.z === b.z;

export type Niche = { ok: true; cell: Pos } | { ok: false; detail: string };

// `solid` is a full block; `vet` is the gate's word on cutting the cell (null when fine)
export function planNiche(feet: Pos, nameAt: NameAt, solid: (p: Pos) => boolean, vet: (cell: Pos) => string | null): Niche {
  const why = new Set<string>();
  for (const d of SIDES) {
    const cell = add(feet, d);
    const name = nameAt(cell);
    if (name === null) {
      why.add("it cannot see far enough");
      continue;
    }
    if (/^(air|cave_air|void_air)$/.test(name)) continue; // the stair's own cells
    if (!NICHE_ROCK.test(name)) {
      why.add(`${name.replace(/_/g, " ")} is not plain rock`);
      continue;
    }
    const around = FACES.map((f) => add(cell, f)).filter((p) => !same(p, feet));
    const names = around.map(nameAt);
    if (names.some((n) => n === null)) {
      why.add("it cannot see far enough");
      continue;
    }
    if (names.some((n) => isLiquid(n as string))) {
      why.add("liquid beside the rock");
      continue;
    }
    if (names.some((n) => isFalling(n as string)) || around.some((p) => !solid(p))) {
      why.add("the rock behind it is open or loose");
      continue;
    }
    const no = vet(cell);
    if (no) {
      why.add(no);
      continue;
    }
    return { ok: true, cell };
  }
  const reasons = [...why].slice(0, 2).join(", ");
  return { ok: false, detail: `no room to set the table down here, and no plain rock beside it that is safe to cut a niche in${reasons ? ` (${reasons})` : ""}` };
}
