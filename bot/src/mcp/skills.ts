import { COMPASS_POINTS, EXPLORE_BANDS, TASKS, type TaskName } from "../api/protocol";
import { CLEAR_DEFAULT, CLEAR_MAX, CLEAR_MIN } from "../behaviors/clear-plan";
import { ENSURE_WHATS, GOOD_LEFT, KEEP_FOOD, KEEP_TORCHES } from "../behaviors/ensure-plan";
import { CARDINALS, isLengthBand, TUNNEL_DEFAULT, TUNNEL_MAX } from "../behaviors/tunnel-plan";
import { UNDO_KINDS } from "../behaviors/undo-plan";

// What the mind is told it can do, kept by hand next to the API. test/mcp-skills.test.ts fails when
// a task in TASKS has no entry here. To add an action: one entry in ACTIONS, its argument names in
// ActArgs and WIRE, and the `act` schema in tools.ts.

export interface ActArgs {
  player?: string;
  item?: string;
  count?: number;
  task?: string;
  handle?: string;
  near?: string;
  dir?: string;
  far?: string;
  to?: string | number;
  length?: number | string;
  through?: boolean;
  through_night?: boolean;
  torches?: boolean;
  x?: number;
  y?: number;
  z?: number;
  radius?: number;
  where?: string;
  chest?: string;
  job?: string;
  what?: string;
  fuel?: string;
}

// where each act argument goes on the wire
const WIRE: Record<keyof ActArgs, string> = {
  player: "player", item: "item", count: "count", task: "name", handle: "handle", near: "near", dir: "dir", far: "far", to: "to", length: "length", through: "through", through_night: "through_night", torches: "torches", radius: "radius", x: "x", y: "y", z: "z", where: "where", chest: "chest", job: "job", what: "what", fuel: "fuel",
};

export interface ActionDef {
  does: string;
  required: (keyof ActArgs)[];
  optional: (keyof ActArgs)[];
  rejects: string[]; // the reasons it can be refused with, hints in REJECTS
  ends: string;
}

const MOVE_REJECTS = ["busy", "in_fight", "in_danger", "not_in_game", "unknown_player"];
const ACT_REJECTS = ["busy", "in_fight", "in_danger", "not_in_game"];

export const ACTIONS: Record<string, ActionDef> = {
  come_to: {
    does: "Walk to a player and stop beside them.",
    required: ["player"],
    optional: [],
    rejects: MOVE_REJECTS,
    ends: "task_finished on arrival; task_failed stuck, interrupted, died, disconnected. Replaces a running come_to, follow, guard, give or go_to.",
  },
  follow: {
    does: "Keep walking after a player until told otherwise.",
    required: ["player"],
    optional: [],
    rejects: MOVE_REJECTS,
    ends: "Never finishes on its own. Ends with stop, a newer come_to/follow/guard/give/go_to (task_stopped), or task_failed interrupted, died, disconnected.",
  },
  guard: {
    does: "Follow a player like follow and fight hostile mobs near them (within 10 blocks of the player). Says a fixed line in chat per mob.",
    required: ["player"],
    optional: [],
    rejects: ["busy", "in_fight", "not_in_game", "unknown_player"],
    ends: "Never finishes on its own. Ends with stop, a newer order, task_failed lost_ward (player out of view or over 48 blocks for 15 s), died, disconnected. Reflexes (fleeing, fighting) pause it without ending it. Accepted even when mobs are near.",
  },
  go_to: {
    does: "Walk to what a handle from observe points at (a mob, a player, a block), or to a place by name: home, table, stash, furnace, bed, stair (the one dug with dig_down or tunnel, once there is one), and death (where it last died, once it has: see death), or to a cell: x, y and z, the same numbers as pos in observe (the cell the feet are in). Give a handle or the three numbers, never both. A cell is how you stand at a branch point along your own tunnel (a point a few blocks back from where you are). On foot only, always: it never digs and never sets a block down, so a cell behind rock it would have to dig through is stuck.",
    required: [],
    optional: ["handle", "x", "y", "z"],
    rejects: ["busy", "in_fight", "in_danger", "not_in_game", "stale_handle"],
    ends: "task_finished within about 2 blocks of a block, a place (home 4) or a cell, or 3 of a mob or player, which it re-walks as they move; task_failed stale_handle (the mob went away mid-walk), refused (a cell where its digs were undone or beside something a player built; detail says which, and it does not go there), stuck (no way there on foot, the cell is too far to see, or it ran out of time; for a place the detail ends with how far and which way is still left), interrupted, died. At most 90 s. Replaces a running come_to, follow, guard, give or go_to.",
  },
  give: {
    does: "Walk to a player and throw items at their feet, one stack at a time, up to count (default everything held, max 64). Never throws a held tool, weapon or shield.",
    required: ["player", "item"],
    optional: ["count"],
    rejects: MOVE_REJECTS,
    ends: "task_finished once everything is thrown (the player still has to pick it up); task_failed none_held, stuck, interrupted, died, disconnected. Replaces a running come_to, follow, guard, give or go_to.",
  },
  task: {
    does: "Start one of the named tasks (see tasks). It runs on its own for a while: mines, crafts, smelts, stashes at home. near (optional) is a handle of a block from observe (a tree) or a place (home, table, stash, furnace, bed): the search then centres there, with the same radius; crafting, stashing and smelting still happen at home, and the body still never digs under or beside what players built. Refused places are not valid targets (they have no handle). While it runs it sends task_progress lines (step, got).",
    required: ["task"],
    optional: ["near", "through_night"],
    rejects: ["busy", "in_fight", "in_danger", "not_in_game", "stale_handle", "night"],
    ends: "task_finished (got= what it gained, counting what it stashed), or task_failed with a reason from that task's list, a detail= in words about why (e.g. three digs undone near the trees, a fair way south-west) and got= what it had gathered before. Anything running makes a task busy: stop first. Near dusk (about two minutes before night) it is refused night, and one running on the surface ends task_finished with a detail saying night is coming and the job is not finished (what it gained is kept); through_night: true turns both off.",
  },
  craft: {
    does: "Craft an item from the recipes the server has: count is how many you want made (default 1, max 64; the body rounds up to whole batches). Made in the inventory when the recipe fits a 2x2 grid, otherwise at a crafting table: one in reach or within about 16 blocks; failing that, one it carries (it sets it down beside itself, crafts, and picks it up again; only where placing is on); failing that, a table it set down itself within about sixty blocks (the mine landing's); failing that, the table at its base; with none anywhere and placing on, it makes one from planks and carries it. A table it sets down goes beside it; in a 1-wide stair, where nothing may go on the last way out, it cuts a niche in the plain rock beside it, sets the table in that and takes it back after, so the stair stays open (it needs a pickaxe for that). It makes the ingredients that come from what it holds: logs to planks, planks to sticks, planks to a crafting table, cobblestone to a furnace, so craft stone_pickaxe or wooden_pickaxe works from logs and cobblestone in one call. It does not mine, smelt or find anything: ingots, coal, cobblestone and wool have to be in the pack. Use the recipe tool first to see what an item takes.",
    required: ["item"],
    optional: ["count"],
    rejects: [...ACT_REJECTS, "unknown_item"],
    ends: "task_finished with got= what it made; task_failed missing (missing= what it lacks that it cannot make from what it holds, in total for the count), no_table (no table in reach, none carried or makeable from planks, none of its own within about sixty blocks, like the mine landing's, and none at the base), no_room (the table had nowhere to go and no plain rock beside it was safe to cut a niche in, or it carries no pickaxe to cut one; detail says which), refused or protected (a carried table had nowhere it may be set down: detail says why), no_recipe (nothing crafts it: mined, found or smelted), craft_failed, stuck, interrupted, died, disconnected. Like a task: busy while anything runs.",
  },
  collect: {
    does: "Collect {handle: death} instead walks to where the body last died and picks up what lies there (see death). Otherwise: dig the block a handle from observe points at, with the right tool from its inventory, and pick up the drops. A tree handle (the base log) takes that tree's logs within reach; a stone or ore handle takes that block, or up to count (default 1, max 16) of the same kind touching it. Natural blocks only (logs, stone, ores, dirt, sand, gravel), never under or beside what a player built, never where the server undid its digs. Where the server keeps a record of what players placed, that record decides what a player built (a kid's plain stone counts, a stronghold's bricks do not); on ground players had already built on it digs and places nothing unless someone asks, and where it cannot tell who built, it touches nothing: observe says ground: when that is so, and lists a player's blocks as a player's. Aiming it: observe lists trees, ores and the nearest stone with handles.",
    required: ["handle"],
    optional: ["count", "through_night"],
    rejects: [...ACT_REJECTS, "stale_handle", "night"],
    ends: "task_finished with got= what it picked up, and detail= why when it got fewer than count (no more in reach, the rest is under a build, the rest is where digs are undone); task_failed no_tool (detail says which pickaxe it needs), refused (not a natural block, a player's build too near, or a place where digs were undone; detail says which), protected (the server undid the dig), stale_handle (the block is gone), stuck (no way to reach it), interrupted, died, disconnected. Like a task: busy while anything runs. Near dusk (about two minutes before night) it is refused night, and one running on the surface ends task_finished with a detail saying night is coming and the job is not finished (what it gained is kept); through_night: true turns both off.",
  },
  equip: {
    does: "Put an item it carries on: armour goes to its slot, a shield to the off hand, anything else into the hand. One swap, taken at once.",
    required: ["item"],
    optional: [],
    rejects: [...ACT_REJECTS, "none_held"],
    ends: "Accepted with no taskId; the swap happens a moment later (observe held and armor show it). Rejected none_held if it carries none. Refused busy while a task or action runs, since those choose their own tools.",
  },
  store: {
    does: "Walk to one of its own chests and put items in: a chest it set down itself (place chest) or the stash chests at its base, never anyone else's. chest (optional) is a handle from observe of one of those (your chest in blocks) or the place stash; without it, a chest of its own within about 16 blocks, else the base's stash. With item (and optionally count) it stores that. With no item it stores everything except tools, weapons and armour it carries, food up to 16, 4 cobblestone, 4 coal, 8 sticks (two pickaxes underground, where there is no wood) and every torch.",
    required: [],
    optional: ["item", "count", "chest"],
    rejects: [...ACT_REJECTS, "stale_handle"],
    ends: "task_finished with stored= what went in; task_failed blocked (the chest has a solid block right above it or would not open: dig that block out), none_held (nothing to spare), stash_full (no room), no_stash (not in the overworld, or no chest where expected), not_yours (the chest handle is a chest that is not its own), stuck, interrupted, died, disconnected. Like a task: busy while anything runs. The stash tool lists what its chests held when last seen.",
  },
  take: {
    does: "Walk to its own chests and take an item out: up to count (default a stack, max 64). chest (optional) names one of its own chests as store does; without it, it opens the chests that may hold it: its own nearby ones first, then the base's stash.",
    required: ["item"],
    optional: ["count", "chest"],
    rejects: [...ACT_REJECTS, "unknown_item", "stale_handle"],
    ends: "task_finished with got= what it took (it may be less than asked); task_failed blocked (the chest has a solid block right above it or would not open: dig that block out), none_stashed (none of it in its chests), inventory_full, no_stash, not_yours (the chest is not its own), stuck, interrupted, died, disconnected. Like a task: busy while anything runs.",
  },
  explore: {
    does: `Walk in a compass direction (${COMPASS_POINTS.join(", ")}) for a distance band far (${EXPLORE_BANDS.join(", ")}; default a short walk: near ends about 8 to 16 blocks away, a short walk 16 to 32, a fair way 32 to 48, far 48 to 128), from where it stands, never past 160 blocks from home. It goes round water and cliffs when it can. Use it when nothing useful is in view.`,
    required: ["dir"],
    optional: ["far", "through_night"],
    rejects: [...ACT_REJECTS, "too_far", "night"],
    ends: "task_finished with saw= kinds newly in view on the way, in words (trees, stone, iron ore, water, lava, doors, players; no handles: call observe next); task_failed blocked or stuck with detail= what is in the way (a cliff to the north, the sea to the east), interrupted, died, disconnected. Rejected too_far at once if the end point would be past the leash from home. Like a task: busy while anything runs. Near dusk (about two minutes before night) it is refused night, and one running on the surface ends task_finished with a detail saying night is coming and the job is not finished (what it gained is kept); through_night: true turns both off.",
  },
  place: {
    does: "Set a block it carries down, as a player does. item: crafting_table, furnace, chest, torch, any bed, or dirt, cobblestone, cobbled_deepslate, netherrack (scaffolding), or a sapling (oak, spruce, birch, jungle, acacia, dark_oak, cherry); nothing else, and never a fluid, fire, TNT, sign or redstone. A sapling goes only on the top of grass_block, dirt, podzol, coarse_dirt or rooted_dirt, in light 9 or more (not under a roof or thick leaves, not in a cave), in a free cell; it grows on its own, the body never uses bone meal. A dark_oak sapling only grows from four planted side by side in a square. A sapling it plants is its own until it grows; a grown tree is an ordinary tree again, which get_wood may cut. where is a word, never a position: here (default: on the ground beside it), ahead (the cell in front of it), wall (a torch on a wall within reach) or on <handle> (on top of that block: on b17kq, or on table). The body chooses the exact cell: free, with something solid to set it on, nobody standing there, and not near anything a player built or where the server undid its work. A bed takes two cells in line away from it. What it sets down is its own: observe then lists it in blocks as your crafting table, your chest, your furnace or your bed, with a handle, so go_to, pick_up, store and take can use it. A crafting table and a furnace it carries are also set down for it by craft and by a smelt when none is near.",
    required: ["item"],
    optional: ["where"],
    rejects: [...ACT_REJECTS, "unknown_item", "stale_handle", "not_enabled"],
    ends: "task_finished with detail= what and where in words (a crafting table beside it); task_failed none_held (it carries none), not_allowed (not on the list of what it sets down), no_room (no free ground, wall or top within reach, rock right above a chest, a spot that would wall the body in, or for a sapling no grass or dirt or too dark; detail says which), refused (something a player built is too close; detail says so, try somewhere else), protected (the server undid it, so it may not build near there; that place is remembered), stale_handle, stuck, interrupted, died, disconnected. Like a task: busy while anything runs. not_enabled: placing is switched off in this world.",
  },
  pick_up: {
    does: "Break a block it set down itself and take it back into its pack: handle is a block handle from observe (your crafting table, your furnace, your chest, your bed, a torch) or a place name (table, furnace, stash, bed) that points at one. It never takes up anything it did not place, and never a block that has been replaced with a different kind since. A chest or furnace with things in it is refused so they do not spill: empty it first. A furnace needs a pickaxe.",
    required: ["handle"],
    optional: [],
    rejects: [...ACT_REJECTS, "stale_handle", "not_enabled"],
    ends: "task_finished with got= the block back in its pack and detail=; task_failed blocked (the chest has a solid block right above it or would not open: dig that block out), not_yours (it did not place that, or not that block), not_empty (it still holds things), no_tool (a furnace needs a pickaxe), stale_handle (the block is gone), refused or protected (the gate or the server said no), stuck, interrupted, died, disconnected. Like a task: busy while anything runs.",
  },
  shear: {
    does: "Shear a sheep for its wool. handle is a sheep from observe (e4kq). It needs shears in its pack (craft shears from two iron_ingot), walks to the sheep, shears it and picks up the wool: one to three wool of the sheep's colour. One sheep per call; call it again for another sheep. A lamb is refused, and so is a sheep already shorn (wool grows back as a sheep eats grass; the body does not wait for it). A bed needs three wool of one colour and three planks, so shear until it has three of a colour, then craft that colour's bed (craft white_bed, at a crafting table).",
    required: ["handle"],
    optional: [],
    rejects: [...ACT_REJECTS, "stale_handle", "not_enabled"],
    ends: "task_finished with got= the wool, e.g. white_wool:2; task_failed none_held (no shears: craft them), not_allowed (not a sheep), refused (a lamb, or the server would not let it shear there), no_wool (already shorn), stale_handle (the sheep went away), stuck (could not reach it or pick the wool up), interrupted, died, disconnected. Like a task: busy while anything runs. not_enabled: placing is switched off in this world.",
  },
  use: {
    does: "Right-click with an item, as a player does. Aim it with a handle (a block or an animal from observe) or with where: ahead (the ground in front of it, the way it faces after a walk) or here (the ground under its feet). item (default: what it holds) is equipped first. A hoe on grass_block or dirt makes farmland (small grass over it is cleared first; not under a roof, a plant or anything standing there). Seeds (wheat_seeds, beetroot_seeds, melon_seeds, pumpkin_seeds), a carrot or a potato on farmland plant that crop, in farmland it made itself. bone_meal on a crop it planted grows it. Shears on a sheep are the same as shear. Wheat, carrots, potatoes, beetroot or seeds on the animal that takes them feed it (two fed animals breed). Everything else is not_allowed: it never uses a bucket, flint and steel or anything that spills, burns or spawns. It never works ground a player built near or fenced in (grass or dirt with something made within a few blocks, or inside a pen, field or building), a player's farmland or crops, or an animal with a name tag, on a lead, tamed or standing in a pen. Tilling and planting count against the same day's cap of changed blocks as place.",
    required: [],
    optional: ["handle", "where", "item"],
    rejects: [...ACT_REJECTS, "stale_handle", "unknown_item", "not_enabled"],
    ends: "task_finished with detail= (tilled the ground into farmland, planted wheat, fed a cow); task_failed none_held (the item is not in the pack), not_allowed (not on its list: the wrong item for that block, or not an animal that takes it), no_room (something over the ground, or already in it), refused (a player built near, a pen, a name tag, a lead, a player's farm; detail says which), protected (the server undid it, or digs were undone there), stale_handle, stuck (the server would not do it, or the animal would not take it), no_wool (a shorn sheep), interrupted, died, disconnected. Like a task: busy while anything runs. Give a handle or where, never both. not_enabled: placing is switched off in this world.",
  },
  hunt: {
    does: "Kill a farm animal and take what it drops. handle is a cow, pig, sheep, chicken, rabbit or mooshroom from observe (e4kq). It walks to it, takes the best weapon in its pack (a sword or axe, else a pickaxe or shovel, else bare hands), swings until it is dead and picks up the meat, leather, wool and feathers. One animal a call. It never touches an animal that is young, has a name tag, is on a lead, is tamed or stands in a pen or building a player made (a made block within about four blocks on two sides, a roof over it, or made ground under it); it cannot see a pen made of natural blocks, water or leaves, so keep clear of animals near anyone's farm. Raw meat then goes in a furnace: smelt beef.",
    required: ["handle"],
    optional: [],
    rejects: [...ACT_REJECTS, "stale_handle", "not_enabled"],
    ends: "task_finished with got= what dropped (e.g. beef:2, leather:1) and detail=; task_failed not_allowed (not a farm animal it hunts), refused (young, named, on a lead, tamed or penned; detail says which), stale_handle (it went away), stuck (could not reach it or kill it in time), interrupted, died, disconnected. Like a task: busy while anything runs. not_enabled: placing is switched off in this world.",
  },
  smelt: {
    does: "Cook or smelt something in a furnace with fuel from its pack, and take the result. item is what goes in: beef, porkchop, mutton, chicken, rabbit, cod, salmon (cooked), potato (baked), kelp (dried), raw_iron, raw_copper, raw_gold (ingots), sand (glass), cobblestone (stone), clay_ball (brick), a log (charcoal) and the rest of what a furnace does; an item that is itself a furnace result is answered with what to give instead. count (default all it holds, at most 64) runs in one go; a full stack of 64 takes about 11 minutes, so ask for what you need. fuel (default the first it holds of charcoal, coal, planks, logs) is only ever coal, charcoal, planks or a plain log: one coal cooks 8 items, a plank 1.5, a log 1.5. It uses the mine landing's furnace when it is working in the mine, else a furnace of its own at the base; with a furnace in its pack and none near it sets one down where it stands and takes it back after (needs placing on and a pickaxe). A furnace holding anything else is left alone. It never melts its own tools or armour.",
    required: ["item"],
    optional: ["count", "fuel"],
    rejects: [...ACT_REJECTS, "unknown_item"],
    ends: "task_finished with got= the cooked item (e.g. cooked_beef:6) and detail=; task_failed none_held (it holds none of the item), no_recipe (a furnace does not cook that; detail says what makes it), refused (it will not melt its gear down, or a fuel it does not burn), no_fuel (not enough of that fuel for this many), no_tool (a furnace set down in the field needs a pickaxe to take up), smelt_failed (no furnace it may use, or nothing came out), stuck, interrupted, died, disconnected. Like a task: busy while anything runs.",
  },
  make_base: {
    does: "Make where it stands its base: home for everything it does from now on (get_wood, get_stone and get_iron walk back to its table, chest and furnace here; it sleeps in its bed here; the leash for explore is measured from here; observe shows it as home, your base). It needs its own bed, crafting table and a chest set down (place) within a few blocks of where it stands, and refuses on a place where the server undid its work or beside what a player built. A furnace of its own near them is added. It keeps the base across restarts. Without making one, home stays the fixed place it began at.",
    required: [],
    optional: [],
    rejects: [...ACT_REJECTS, "not_enabled"],
    ends: "task_finished with detail= this is its base now; task_failed not_ready (detail names what it lacks: a bed, a crafting table, a chest within a few blocks), refused (something a player built is too close, or not in the overworld), protected (a place where its digs were undone), interrupted, died, disconnected. Like a task: busy while anything runs.",
  },
  dig_down: {
    does: "Cut a one-block-wide staircase down from where it stands, facing whichever way is clear. to: stone (the default) stops on natural stone, at most twelve steps down. to: a y (a whole number, like -50) digs on through stone, deepslate and whatever else it may dig, with the pickaxe the rock needs, to the step at that y: at most sixty-four steps a call, so a long way down is two calls in a row from the foot of the stair (the second goes on the same way, and the stair is remembered as one). A y above where it stands is refused, and so is one below the bottom of the world. torches: true sets a torch on the wall every eight blocks of the way (and one at the start when it is dark there), from the torches it carries; it never runs short silently (see ends). It remembers the stair: observe lists it among the places (go_to stair walks to its top, climb_up goes there over its whole length) and the stone it stopped at as a block with a handle, so collect or get_stone can take it; tunnel then digs sideways from its foot. Refuses at once on or beside anything a player built, in a place where digs were undone, or with water or lava beside the way; a capped column of sand or gravel over the next cell (at most eight blocks, with rock over it, no water, lava or open space in it or beside it) it brings down from beside it, never from under it, breaks up block by block and carries on; it stops before any other sand or gravel overhead, a hollow below, a cave opened into, water or lava. Never digs where it would let water or lava in. It stops with pack full rather than dig on into drops it has no room for.",
    required: [],
    optional: ["to", "torches"],
    rejects: [...ACT_REJECTS, "no_torches"],
    ends: "task_finished with detail= where it stopped (stone ahead, a few blocks down; at the depth asked; sixty-four steps down, not at the depth yet: call again; pack full: go back to your chest and store, then call again), and when torches ran out on the way, out of torches six blocks back; task_progress digging down, N steps in words; task_failed refused or blocked with detail= why (a build, its own crafting table, chest, furnace or bed in the way (pick_up it first), bedrock is in the way, below the bottom of the world, sand or gravel overhead that it will not bring down (detail says why: water or lava above or beside it, an open space above it, too much of it), a cave opens ahead, water or lava below), no_tool (detail says the pickaxe the rock needs), protected (the server undid a dig), stuck (no stone within twelve steps, or could not step down), interrupted, died, disconnected. Like a task: busy while anything runs.",
  },
  tunnel: {
    does: `Dig a branch mine as a player does: a tunnel one block wide and two high at the level of its feet, in a compass direction (dir: ${CARDINALS.join(", ")}; default the way the stair it stands at the foot of faces, else the way it faces), up to length blocks (a count to ${TUNNEL_MAX}, or ${EXPLORE_BANDS.join(", ")}; default ${TUNNEL_DEFAULT}), walking in as it digs. It needs a pickaxe for stone. It looks at the walls as they open: it stops at the first ore it sees (coal, iron, copper, gold, redstone, lapis, diamond, emerald), so you can observe (the ore is listed with a handle) and collect it with the right pickaxe; call tunnel again to go on, or pass through: true to dig on past ore and have the kinds listed at the end. It takes what it digs (cobblestone, dirt). The tunnel is remembered with the stair: observe lists it among the places as the stair (go_to stair or climb_up walks back to its top, tunnel and stair). Refuses at once on or beside anything a player built, in a place where digs were undone; stops before water or lava (it never breaks into them) or a drop or hole ahead. Sand or gravel over the cell it digs next, a column of up to eight blocks with rock over it and no water, lava or open space in it or beside it, it brings down from beside it (never standing under it), breaks up block by block (the drops go in the pack) and goes on; any other sand or gravel overhead stops it. torches: true sets a torch on the wall every eight blocks of tunnel (and one at the start when it is dark there), from the torches it carries. It stops with pack full rather than dig on into drops it has no room for. Branches: go_to a cell back along your own tunnel (x, y, z; pos in observe is where you are now), then tunnel with a dir across it.`,
    required: [],
    optional: ["dir", "length", "through", "torches"],
    rejects: [...ACT_REJECTS, "no_torches"],
    ends: "task_finished with detail= why it stopped (ran out of length, iron ore in the wall, or pack full: go back to your chest and store, then call again), plus out of torches six blocks back when they ran out on the way, and got= what it dug up; with through, saw= the ore it passed (two coal ore, iron ore). task_progress tunnelling, six blocks (in words). task_failed blocked (detail: water ahead, lava behind the wall, a drop ahead, sand or gravel overhead it will not bring down (detail says why: water or lava above or beside it, an open space above it, too much of it), rock it cannot break, its own crafting table, chest, furnace or bed in the line of the tunnel: pick_up it first or tunnel another way), refused (a build a player made in the way or too close, or digs undone there), no_tool (detail says the pickaxe it lacks), protected (the server undid a dig), stuck, interrupted, died, disconnected. Like a task: busy while anything runs.",
  },
  clear_trees: {
    does: `Clear a building site of trees: fell every natural tree whose trunk stands inside a square around the base's crafting table (radius: ${CLEAR_MIN} to ${CLEAR_MAX}, default ${CLEAR_DEFAULT}, the half-width, so nineteen across by default), nearest first, and leave every tree outside it standing, however far its leaves reach in. It keeps the wood: after each tree it walks to what dropped (logs, saplings, apples, sticks) inside the square and a few blocks past it, takes down the felled tree's natural leaves it can reach from the ground, and at the end breaks the small plants on the ground inside the square (flowers of every kind, mushrooms, saplings, berry bushes) so a block can be set down there. It stashes logs, sticks, spare saplings and apples in the base chests when its pack is nearly full, and keeps a few saplings and food. A tree is a plain log with natural leaves near it: a post, a stripped trunk or a trunk under placed leaves is no tree and stays. It takes the dig rules as they are: nothing near something a player built, nothing where digs were undone. A very tall trunk keeps the logs above its reach (told in the end). Stops by itself about twenty minutes in.`,
    required: [],
    optional: ["radius", "through_night"],
    rejects: [...ACT_REJECTS, "night"],
    ends: "task_finished with got= the net items (a kind of log, then saplings, apples and sticks before other things) and detail= trees felled, plants cleared, what was left and why (at the edge, not natural, refused, out of reach, tall ones with tops left), why it stopped early if it did, and the time in words. task_progress says what it is doing (clearing trees, taking down the leaves, picking up what dropped, clearing the ground, stashing items). task_failed no_trees (detail: none in the square, only edge trees, or only logs that are no tree), refused (every tree has something a player built near it), protected (the server undid digs), stuck (the trees would not come down), too_far (the body is over 160 blocks from its base), inventory_full (pack full and nothing it could stash, no room in the stash, or the base too far to walk back), interrupted, died, disconnected. Like a task: busy while anything runs. Near dusk (about two minutes before night) it is refused night, and one running on the surface ends task_finished with a detail saying night is coming and the job is not finished (what it gained is kept); through_night: true turns both off.",
  },
  dig_shaft: {
    does: "Dig the mine's permanent way down: a one-block-wide staircase from where it stands (the surface, by your base) to the step at the y you give, like dig_down with to: a y, but the shaft is kept as the mine's, across restarts. At most sixty-four steps a call: call again to go on, and it first walks down to the foot of what is dug (from the top, or from wherever it is) and carries on the same way, so a half-dug shaft is never dug twice. It sets torches as dig_down does (torches: true). Later trips do not dig: go_to mine walks down the finished shaft, go_to shaft walks back up to its top. Refused once the mine has its landing (make_mine). Every dig and torch is in the journal under this run, so undo can take it back (only blocks it may put back: dirt, not stone).",
    required: ["to"],
    optional: ["torches"],
    rejects: [...ACT_REJECTS, "no_torches"],
    ends: "As dig_down: task_finished with detail= where it stopped (at the depth asked, pack full, out of torches); task_failed refused (the landing is already down, a build, bedrock, below the bottom of the world), blocked, no_tool, protected, stuck, interrupted, died, disconnected. Like a task: busy while anything runs.",
  },
  make_mine: {
    does: "Set up the landing at the foot of the mine's shaft: walks down to the foot if it is not there, cuts room beside it, and sets down a chest, a crafting table, a furnace and a wall torch from what it carries, then puts the torches it carries beyond sixteen in the chest (the depot: store and take use it when it is the nearest own chest, so pack_full at depth is answered there). The kit is set only where it is safe to cut and the floor is solid. What it lacks it says, and what is already down stays: asking again once it has the rest finishes the kit. After this go_to mine walks to the landing, and tasks begun in the mine measure from it instead of home (explore's leash, the search for stone), without changing your base. Needs a shaft (dig_shaft), the items, and placing switched on.",
    required: [],
    optional: [],
    rejects: [...ACT_REJECTS, "not_enabled"],
    ends: "task_finished with detail= the landing is ready and what is down; task_failed no_mine (no shaft yet), not_ready (detail says what it lacks or has no room for, and what is down so far; missing= the items), no_tool (cutting room wants a pickaxe), refused or protected (the gate or the server said no), stuck, interrupted, died, disconnected. Like a task: busy while anything runs.",
  },
  ensure: {
    does: `Bring what a strip needs back up without leaving the mine: what: pickaxe (count of pickaxes with life left, default 1; one is worn out under ${GOOD_LEFT} percent), sword (one sword with life left, no count: with one in hand the body fights a lone skeleton or a zombie it would otherwise run from), torches (count to carry, default ${KEEP_TORCHES}), food (count of items to carry, default ${KEEP_FOOD}) or kit (a spare pickaxe as well as the one in hand, a sword, ${KEEP_TORCHES} torches and ${KEEP_FOOD} food, in one call; no count). It looks in the landing chest (its own chest at the mine landing, else a chest of its own within about sixteen blocks; never walks to the surface or the base) and takes what is there, then crafts from what it holds: a stone pickaxe from three cobblestone (or cobbled deepslate or blackstone) and two sticks, an iron pickaxe from three iron ingots and two sticks, a stone sword from two cobblestone and a stick, an iron sword from two iron ingots and a stick, sticks from planks (and the planks from logs it carries), torches from coal or charcoal and sticks (never the last two sticks: they are a pickaxe), at a crafting table in reach (the landing's). It does not smelt, so raw iron stays raw: the ingots have to be in the pack or the chest. Food comes from the chest only. What it cannot make it says in words and missing= (cobblestone, stick, coal, food). A worn pickaxe stays in the pack: store it by name so tool choice does not use it again. Logs it carries become the planks and sticks a pickaxe or torches need. Making a pickaxe from ore (smelting, ingots) is not this: it is still open (roadmap 0.8.8), chain those yourself.`,
    required: ["what"],
    optional: ["count"],
    rejects: [...ACT_REJECTS],
    ends: "task_finished with got= what it took and made and detail= it now has what was asked (or already had it); task_failed missing (missing= what it still lacks, detail= short of cobblestone and stick), none_stashed (no food in its chest or pack, or the chest had none of what the plan counted on), no_table (no crafting table in reach to craft at), stuck, interrupted, died, disconnected. A part it could do is done even when another lacks something (a kit that got its torches and lacks food ends missing with got= the torches). Like a task: busy while anything runs.",
  },
  undo: {
    does: `Take back what its own last job did, newest block first, through the same checks as the job: what it set down it takes up again (a chest or furnace with things in it is left, never emptied or broken), what it dug out it puts back as what that block drops when dug, when it carries that and may set it down (stone comes back as cobblestone, deepslate as cobbled deepslate, grass as dirt; an ore or anything else it cannot set down is left). job (one of ${UNDO_KINDS.join(", ")}) picks the newest run of that kind; without it, the newest run of any of them. A cell that changed since (a player's work, or its own later work) is left alone. At most sixteen cells a call: it says so when more are left, call again. Never touches anything it did not do. Needs placing switched on.`,
    required: [],
    optional: ["job"],
    rejects: [...ACT_REJECTS, "not_enabled"],
    ends: "task_finished with detail= what was put back and taken up, and what it could not undo and why (changed since, held things, had none of what that block drops to put back, gave nothing it can set down again, was standing there), and more to undo, ask again; task_failed nothing_to_undo (it has done nothing of that kind), nothing_undone (detail says why no cell could be), interrupted, died, disconnected. Like a task: busy while anything runs.",
  },
  climb_up: {
    does: "Walk back up the stair dig_down cut, to the cell it started from; after a tunnel, back along it and up the stair.",
    required: [],
    optional: [],
    rejects: ACT_REJECTS,
    ends: "task_finished at the top; task_failed no_stair (it has dug none), stuck, interrupted, died, disconnected. Like a task: busy while anything runs.",
  },
  stop: {
    does: "Stop whatever the body is doing, at once. Always accepted. Returns the taskId of what was stopped, if anything.",
    required: [],
    optional: [],
    rejects: [],
    ends: "The stopped action ends with task_stopped. If hostile mobs are still near the body fights or flees again after a moment.",
  },
};

// Ore by y on 26.3, from the server jar's worldgen data (data/minecraft/worldgen/placed_feature/ore_*.json and feature/ore_*.json,
// biome/*.json for which biomes have a feature, material_rule/overworld/underground.json and bedrock_floor.json for deepslate and bedrock). A trapezoid is a triangle: most common at the middle, thinning to the ends;
// above_bottom N is y -64 + N. Kept by hand next to the tools: rerun it when the game version changes.
export const ORE_BANDS =
  "Where each ore is on 26.3, y from the server's worldgen data. Most is a triangle: densest at the peak, thinning to both ends. Deepslate is solid at y 0 and below and mixes in with stone up to y 8, and every ore has a deepslate version there. " +
  "coal: 0 to 192, peak 96 (more on mountain tops, 136 and up); needs any pickaxe. " +
  "copper: -16 to 112, peak 48 (dripstone caves have big veins); stone pickaxe. " +
  "iron: -24 to 56, peak 16, plus a flat spread -64 to 72 and another 80 to 384 (peak 232, the tops of mountains); stone pickaxe. " +
  "gold: -64 to 32, peak -16, a little extra at -64 to -48 (more only in badlands, 32 to 256); iron pickaxe. " +
  "redstone: -64 to 15 flat, and more at -64 to -32 densest at -64; iron pickaxe. " +
  "lapis: -32 to 32, peak 0, plus a flat spread -64 to 64 (those clusters never touch air, so a cave does not show them); stone pickaxe. " +
  "diamond: -64 to about 16, thickest at the bottom: three kinds of cluster all peak at -64, and a further kind is -64 to -4 flat; iron pickaxe. " +
  "The bottom of the world is bedrock at -64, scattered up to -60, so -59 to -50 is where a strip finds the most diamond, and -58 or -59 the tunnel level. " +
  "The buried kind (size 8) never touches air when it is made, so a cave wall will not show it; a tunnel does. " +
  "emerald: -16 to 319, peak 232, only in mountain biomes (meadow, cherry grove, groves, peaks, snowy slopes, windswept hills); iron pickaxe. " +
  "observe biome and pos tell you where you are.";

export const REJECTS: Record<string, string> = {
  busy: "a task is running, or the body is still winding one down; stop first, or wait",
  in_fight: "the body is in a fight; only stop and status are taken",
  in_danger: "a reflex has the body (mobs close, or a hazard like deep water, lava or fire); detail says which. With a sword or axe the body fights up to two weak mobs and runs from the rest; with only a pickaxe or shovel it fights one weak mob when it is healthy enough, else runs; bare hands always run. Only stop, status and guard are taken. Wait for it: wait wakes on reflex_started, hurt (what hurt it, in words), starving and reflex_ended; a reflex that finds itself cornered says so (cornered, fighting a zombie / no way to get clear)",
  not_in_game: "the body is not connected to the game server",
  unknown_item: "the game has no item by that name (lowercase_with_underscores, no namespace, like oak_planks)",
  none_held: "it does not carry that item",
  not_enabled: "placing is switched off in this world: place, pick_up, make_base, shear, use, hunt, make_mine and undo are not taken here",
  no_torches: "torches: true was asked and it carries none; craft or take some (a torch is coal or charcoal on a stick), or leave torches off",
  night: "it is dusk or night and this job works in the open: go home and sleep (go_to bed, or just wait idle: it goes to bed by itself), work underground, or pass through_night: true to do it anyway. Jobs that began in daylight end at dusk as task_finished with a detail saying so (see skills: dusk)",
  too_far: "the end point would be more than 160 blocks from home",
  stale_handle: "the body no longer has that handle (expired after 10 min unseen, from before a restart, the mob is gone, the block was mined); observe again for fresh ones",
  unknown_player: "that player is not in the body's loaded view (name wrong, offline or far away)",
  rate_limited: "too many requests (10 per 10 s) or chat too fast (one line per 2 s, 12 a minute, guard callouts included); slow down",
  bad_intent: "the body refused the request as malformed (player: 1 to 17 of letters digits _ . ; item: lowercase_with_underscores; handle: from observe or a place name; near: a block handle or a place name, not a mob; where: here, ahead, wall or on <handle>)",
  bad_args: "wrong or missing arguments for that action",
  api_offline: "the adapter has no connection to the body API; it keeps retrying",
  no_reply: "the request went out but no answer came; check status before repeating it",
};

const COMMON_FAILS = {
  stuck: "a walk made no progress, even after nudges (detail says what it was doing, and whether it was in water)",
  interrupted: "hostile mobs, a hazard or a fall took the body",
  died: "the body died",
  disconnected: "the body lost its connection to the game",
};

export interface TaskDef {
  does: string;
  needs: string;
  fails: Record<string, string>;
}

export const TASK_SKILLS: Record<TaskName, TaskDef> = {
  get_wood: {
    does: "Chops trees near home, crafts a wooden pickaxe and axe at the home crafting table, stashes the surplus logs in the home chest.",
    needs: "nothing",
    fails: {
      no_trees: "no trees it may cut in range (detail says if every tree left is in a place where its digs were undone, or has something a player built beside it)",
      protected: "the server undid the digs (a protected area); the places are remembered for 30 minutes and shown in observe refused, so aim near a tree elsewhere or somewhere else",
      ...COMMON_FAILS,
    },
  },
  get_stone: {
    does: "Mines natural stone near home (not under or beside anything a player built) until it holds 16 more cobblestone, makes a stone pickaxe and sword if it has none, keeps 4 cobblestone and stashes the rest.",
    needs: "any pickaxe in the inventory",
    fails: {
      no_pickaxe: "no pickaxe held; run get_wood first",
      no_stone: "no natural stone it may dig within 40 blocks of home above y 30",
      protected: "the server undid the digs",
      ...COMMON_FAILS,
    },
  },
  get_iron: {
    does: "Mines coal (8) then iron ore that has a face in the open (surface outcrops, cave walls), smelts it at a home furnace, makes an iron pickaxe and sword, stashes the rest. Does nothing if it already has both iron tools.",
    needs: "a stone pickaxe or better; run get_stone first",
    fails: {
      no_pickaxe: "no stone-level or better pickaxe held",
      no_ore: "no iron ore in the open within 64 blocks of home, or none it could take",
      no_fuel: "no coal to smelt on",
      smelt_failed: "no furnace it may use, or no ingot came out",
      protected: "the server undid the digs",
      ...COMMON_FAILS,
    },
  },
};

export type Built = { ok: true; fields: Record<string, unknown> } | { ok: false; detail: string };

// act arguments to the wire intent (without type and id); no field outside the action's list gets through
export function buildIntent(action: string, args: ActArgs): Built {
  const def = ACTIONS[action];
  if (!def) return { ok: false, detail: `unknown action ${action}; one of ${Object.keys(ACTIONS).join(", ")}` };
  const allowed = [...def.required, ...def.optional];
  for (const k of Object.keys(WIRE) as (keyof ActArgs)[]) {
    if (args[k] !== undefined && !allowed.includes(k)) {
      return { ok: false, detail: `${action} takes ${allowed.length ? allowed.join(", ") : "no arguments"}, not ${k}` };
    }
  }
  for (const k of def.required) if (args[k] === undefined) return { ok: false, detail: `${action} needs ${k}` };
  if (action === "task" && !(TASKS as readonly string[]).includes(args.task ?? "")) {
    return { ok: false, detail: `task must be one of ${TASKS.join(", ")}` };
  }
  if (action === "go_to") {
    const point = [args.x, args.y, args.z].filter((v) => v !== undefined).length;
    if (args.handle !== undefined && point > 0) return { ok: false, detail: "go_to takes a handle or x, y and z, not both" };
    if (args.handle === undefined && point !== 3) return { ok: false, detail: "go_to needs a handle, or all of x, y and z" };
    if (point === 3 && ![args.x, args.y, args.z].every((v) => Number.isInteger(v))) return { ok: false, detail: "go_to x, y and z are whole numbers" };
  }
  if (action === "use") {
    if ((args.handle === undefined) === (args.where === undefined)) return { ok: false, detail: "use takes a handle or where (ahead or here), not both and not neither" };
    if (args.where !== undefined && args.where !== "ahead" && args.where !== "here") return { ok: false, detail: "use where is ahead or here" };
  }
  if (action === "dig_shaft" && !Number.isInteger(args.to)) return { ok: false, detail: "dig_shaft to is a y as a whole number" };
  if (action === "ensure") {
    if (!(ENSURE_WHATS as readonly string[]).includes(args.what ?? "")) return { ok: false, detail: `ensure what is one of ${ENSURE_WHATS.join(", ")}` };
    if ((args.what === "kit" || args.what === "sword") && args.count !== undefined) return { ok: false, detail: `ensure ${args.what} takes no count${args.what === "kit" ? ": it is a spare pickaxe, a sword, torches and food" : ""}` };
  }
  if (action === "undo" && args.job !== undefined && !(UNDO_KINDS as readonly string[]).includes(args.job)) return { ok: false, detail: `undo job is one of ${UNDO_KINDS.join(", ")}` };
  if (action === "dig_down" && args.to !== undefined && args.to !== "stone" && !Number.isInteger(args.to)) {
    return { ok: false, detail: "dig_down to is stone, or a y as a whole number" };
  }
  if (action === "tunnel") {
    if (args.dir !== undefined && !(CARDINALS as readonly string[]).includes(args.dir)) return { ok: false, detail: `tunnel dir is one of ${CARDINALS.join(", ")}` };
    const len = args.length;
    if (len !== undefined && !(typeof len === "number" ? Number.isInteger(len) && len >= 1 && len <= TUNNEL_MAX : isLengthBand(len))) {
      return { ok: false, detail: `tunnel length is a count from 1 to ${TUNNEL_MAX}, or one of ${EXPLORE_BANDS.join(", ")}` };
    }
  }
  if (action === "clear_trees" && args.radius !== undefined && !(Number.isInteger(args.radius) && args.radius >= CLEAR_MIN && args.radius <= CLEAR_MAX)) {
    return { ok: false, detail: `clear_trees radius is a whole number from ${CLEAR_MIN} to ${CLEAR_MAX}` };
  }
  const fields: Record<string, unknown> = { intent: action };
  for (const k of allowed) if (args[k] !== undefined) fields[WIRE[k]] = args[k];
  return { ok: true, fields };
}

export function skillsTable() {
  const tasks = Object.fromEntries(Object.entries(TASK_SKILLS).map(([n, t]) => [n, t]));
  const actions = Object.fromEntries(
    Object.entries(ACTIONS).map(([n, a]) => [
      n,
      {
        does: a.does,
        args: [...a.required, ...a.optional.map((k) => `${k}?`)],
        refused_with: Object.fromEntries(a.rejects.map((r) => [r, REJECTS[r]])),
        ends: a.ends,
      },
    ])
  );
  return {
    tasks,
    actions,
    other: {
      say: "say(text): one public chat line, up to 100 printable ASCII characters, one per 2 s, 12 a minute.",
      recipe: "recipe(item): what crafting an item takes, answered at once: makes, needs, whether it needs a table, what it holds of that (have) and what is missing for one craft. A named kind of planks or logs fits only what it holds; with none it says planks for any wood.",
      stash: "stash(): what its own stash chests held when it last looked, counts per item, fresh (every chest looked at within 10 minutes), looked (just now, minutes ago, a while ago, never), unseen (chests it never opened). Answered from memory at once.",
      strip_mine: "A strip mine is built from the actions, not one command: dig_down {to: y, torches: true} (twice for a long way) to the depth you pick (pick it from ore_bands below; the body does not choose it for you), then tunnel {dir, torches: true} for the main tunnel, go_to {x, y, z} a few blocks back along it (pos in observe says where you are), and tunnel again sideways for a branch. You choose the depth, the pattern and when to turn back. tunnel stops at the first ore in a wall unless through: true; observe lists the ore with a handle for collect. climb_up walks back along the tunnel and up the whole stair.",
      ore_bands: ORE_BANDS,
      upkeep: "Four events wake wait while you dig. pack_full: the pack has no room for what it digs (the usual answer: climb_up or go_to stair, store at your chest, come back); it is told once, until a slot frees. tool_worn {item, left}: the pickaxe or sword in hand is at about a tenth of its life, once per tool (the usual answer: ensure pickaxe, which takes a spare from the landing chest or crafts one, or craft one yourself or equip a spare; observe tools has the percentages). torches_low {left} (underground, 3 torches or fewer) and torches_out (none): once until it carries more again (the usual answer: ensure torches). A kit before a long dig: ensure kit at the landing. observe light is block light only (torches and other sources): it is 0 on the open surface by day, so it says how lit the cell is by lamps, not whether it is day.",
      dusk: "Night starts about ten minutes into each day's twenty and mobs spawn in the open. The body goes to bed by itself when idle at night within about 48 blocks of its bed, so the usual answer to a dusk event is to finish what is in hand, then go_to bed (or just wait: idle it walks home and sleeps). status has night_in. Jobs in the open (task, collect, explore, clear_trees) are refused near dusk with night and end at dusk with a detail; underground work (tunnel, dig_down, dig_shaft, make_mine, ensure) is never ended by it. Sleeping in a bed also sets where it comes back after a death (see death).",
      death: "When the body dies it comes back at the bed it last slept in (a bed it only set down does not count, and a bed that has been broken sets it back to the world's spawn), else at the world's spawn with an empty pack, maybe a very long way from home. Sleeping at night (idle near its bed, or go_to bed) is what sets the bed. The died event says place (where it died), cause, respawn (at its bed or at the world spawn), now (where it is, from home) and drops_last (what it dropped lies on the ground for about five minutes, counted only while that ground is loaded, so longer if no player is near it). observe then lists a place death, where it died, with how far and which way and how much of that time is left. To get the pack back: go_to death (it walks there on foot; if the way is long or crosses water it ends stuck and the detail says how far and which way is still left, so walk it in legs with explore or go_to a cell), then collect {handle: death}: it walks there if it is not there already and picks up every item lying within a few blocks, ending task_finished with got= what it took. The place stays until the next death. Nothing does this by itself.",
      reasons: REJECTS,
    },
    not_possible: "Anything not listed. There are no commands or free movement: a cell goes through go_to {x, y, z} on foot, and the way down through dig_down. If you need something that is not here, say so in your own notes as a skill request instead of retrying.",
  };
}
