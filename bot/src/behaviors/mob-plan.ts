// Which animals the body may hunt, shear or feed, from what the server says about them. One rule for every verb that
// acts on an animal, so a kid's cow is safe from all of them: an animal that is name-tagged, leashed, tamed or standing
// in a pen is somebody's. Pure and tested; hunt.ts, shear.ts and use.ts read the world and ask here.
// Slots are found by key name (minecraft-data lists them per entity), the way shear-plan reads a sheep.

export interface MobRead {
  named: boolean;
  baby: boolean;
  tamed: boolean;
  leashed: boolean;
}

// a slot the server did not send holds its default: no name, an adult, untamed
const set = (v: unknown): boolean => v !== undefined && v !== null && v !== false && v !== 0 && v !== "";

// `keys` is the registry's metadataKeys for that entity; `leashed` comes from the client's own leash record
export function readMob(metadata: readonly unknown[] | undefined, keys: readonly string[] | undefined, leashed: boolean): MobRead | null {
  const at = (k: string): unknown => {
    const i = keys?.indexOf(k) ?? -1;
    return i < 0 ? undefined : metadata?.[i];
  };
  if (!keys || keys.indexOf("baby") < 0 || keys.indexOf("custom_name") < 0) return null;
  const flags = at("flags");
  return {
    named: set(at("custom_name")),
    baby: at("baby") === true || at("baby") === 1,
    tamed: set(at("owneruuid")) || (typeof flags === "number" && (flags & 0x04) !== 0),
    leashed,
  };
}

// what the body will hunt: the farm animals. Nothing that can be tamed, ridden or that fights back
export const HUNTABLE = ["cow", "pig", "sheep", "chicken", "rabbit", "mooshroom"] as const;
export const isHuntable = (name: string | undefined): boolean => (HUNTABLE as readonly (string | undefined)[]).includes(name);

// what each farm animal takes from a hand, to be fed (and so bred); the keys are the species it feeds
export const FEEDS: Readonly<Record<string, readonly string[]>> = {
  cow: ["wheat"],
  mooshroom: ["wheat"],
  sheep: ["wheat"],
  pig: ["carrot", "potato", "beetroot"],
  chicken: ["wheat_seeds", "beetroot_seeds", "melon_seeds", "pumpkin_seeds", "torchflower_seeds", "pitcher_pod"],
  rabbit: ["carrot", "golden_carrot", "dandelion"],
};

export type MobRefusal = { reason: "not_allowed" | "refused" | "stuck"; detail: string };

// null when the animal is fair game. `enclosed` is lib/enclosure's answer for the animal's cell; `read` is null for
// an animal whose slots cannot be read (a version that moved them), which is refused rather than guessed at
export function ownerRefusal(read: MobRead | null, enclosed: boolean): MobRefusal | null {
  if (!read) return { reason: "stuck", detail: "it cannot tell whether that animal belongs to someone" };
  if (read.named) return { reason: "refused", detail: "that animal has a name tag, so it belongs to someone" };
  if (read.leashed) return { reason: "refused", detail: "that animal is on a lead, so it belongs to someone" };
  if (read.tamed) return { reason: "refused", detail: "that animal is tamed, so it belongs to someone" };
  if (enclosed) return { reason: "refused", detail: "that animal stands in a pen or a building a player made" };
  return null;
}

export function huntRefusal(name: string | undefined, read: MobRead | null, enclosed: boolean): MobRefusal | null {
  if (!isHuntable(name)) return { reason: "not_allowed", detail: `it only hunts ${HUNTABLE.map((n) => n.replace(/_/g, " ")).join(", ")}` };
  const owned = ownerRefusal(read, enclosed);
  if (owned) return owned;
  if (read?.baby) return { reason: "refused", detail: "a calf or a lamb or any young animal is left alone" };
  return null;
}

// feeding a young animal only speeds its growing, so it is allowed; the rest of the rule holds
export function feedRefusal(name: string | undefined, item: string, read: MobRead | null, enclosed: boolean): MobRefusal | null {
  const fed = FEEDS[name ?? ""];
  if (!fed) return { reason: "not_allowed", detail: "it only feeds farm animals" };
  if (!fed.includes(item)) return { reason: "not_allowed", detail: `a ${name!.replace(/_/g, " ")} takes ${fed.map((f) => f.replace(/_/g, " ")).join(" or ")}` };
  return ownerRefusal(read, enclosed);
}

// what the hunt picks up off the ground: what farm animals drop and nothing else (a kid's dropped things lie there too)
const FARM_DROP = /^(beef|porkchop|mutton|chicken|rabbit|cooked_(beef|porkchop|mutton|chicken|rabbit)|leather|feather|rabbit_hide|rabbit_foot|[a-z_]+_wool)$/;
export const isFarmDrop = (name: string): boolean => FARM_DROP.test(name);

// A full-charge sword swing sweeps what stands about a block round the target (stance.ts): so with any other living thing
// that near, no sword is taken (an axe, else bare hands), whatever is best against the target itself
export function huntWeapon(items: readonly string[], bystanderNear: boolean, best: (names: string[]) => string | null): string | null {
  return best(bystanderNear ? items.filter((n) => !n.endsWith("_sword")) : [...items]);
}
