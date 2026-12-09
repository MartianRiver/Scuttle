// Whether a cell sits inside something a player made: a pen, a barn, a fenced field. Pure, over a name reader.
// Four sides are looked along the compass (a made block in the feet or head row within `reach` cells closes it),
// a roof counts as one more side, and standing on made ground is enough alone. Two sides is a pen. Blocks the
// journal says the body set down itself never count, so a pen it builds for itself is not a pen of someone else's.
//
// What it cannot see: a pen of natural blocks (dirt walls, stone, a water moat, leaves), one wider than twice `reach`
// at the cell, a gap in a fence that is wider than the scan, and anything in an unloaded chunk (read as open).
import { isMade, type NameAt, type Pos } from "./block-rules";

export type Own = (p: Pos, name: string) => boolean;

const COMPASS: ReadonlyArray<readonly [number, number]> = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const ROOF_HEIGHT = 4; // cells over the head that still read as a roof

export interface Enclosure {
  sides: number; // compass sides with something made within reach, plus one for a roof
  onMade: boolean; // standing on made ground
  enclosed: boolean;
}

export function enclosureAt(cell: Pos, nameAt: NameAt, own: Own, reach: number): Enclosure {
  const made = (p: Pos): boolean => {
    const n = nameAt(p);
    return n !== null && isMade(n) && !own(p, n);
  };
  let sides = 0;
  for (const [dx, dz] of COMPASS) {
    let closed = false;
    for (let d = 1; d <= reach && !closed; d++) closed = made({ x: cell.x + dx * d, y: cell.y, z: cell.z + dz * d }) || made({ x: cell.x + dx * d, y: cell.y + 1, z: cell.z + dz * d });
    if (closed) sides++;
  }
  for (let dy = 2; dy <= ROOF_HEIGHT; dy++) {
    if (made({ x: cell.x, y: cell.y + dy, z: cell.z })) {
      sides++;
      break;
    }
  }
  const onMade = made({ x: cell.x, y: cell.y - 1, z: cell.z });
  return { sides, onMade, enclosed: onMade || sides >= 2 };
}
