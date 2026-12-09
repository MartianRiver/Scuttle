import test from "node:test";
import assert from "node:assert/strict";
import { DUSK_LEAD, DuskWatch, NIGHT_REFUSAL, STOPPED_AT_DUSK, duskNear, isFieldJob, nightWords, ticksToNight } from "../src/behaviors/dusk-plan";
import { NIGHT_FROM } from "../src/behaviors/night";

test("ticks to night count down to bedtime's own line, and are zero all night", () => {
  assert.equal(ticksToNight(1000), NIGHT_FROM - 1000);
  assert.equal(ticksToNight(NIGHT_FROM), 0);
  assert.equal(ticksToNight(18000), 0);
  assert.equal(ticksToNight(23458), 0);
  assert.equal(ticksToNight(23459), NIGHT_FROM + 24000 - 23459);
  assert.equal(ticksToNight(24000 + 1000), NIGHT_FROM - 1000); // the clock can run past a day
});

test("duskNear is the last two minutes of day and the night", () => {
  assert.equal(duskNear(NIGHT_FROM - DUSK_LEAD - 1), false);
  assert.equal(duskNear(NIGHT_FROM - DUSK_LEAD), true);
  assert.equal(duskNear(15000), true);
  assert.equal(duskNear(23459), false); // dawn's end is day
});

test("night in words has no digits and climbs", () => {
  assert.equal(nightWords(NIGHT_FROM - 600), "under a minute");
  assert.equal(nightWords(NIGHT_FROM - 1200), "about a minute");
  assert.equal(nightWords(NIGHT_FROM - 2400), "about two minutes");
  assert.equal(nightWords(NIGHT_FROM - 6000), "about five minutes");
  assert.equal(nightWords(15000), "night now");
  for (const t of [0, 3000, 9000, 10000, 12000]) assert.doesNotMatch(nightWords(t), /\d/);
});

test("dusk is told once a day, outside and awake, and again after a new day", () => {
  const w = new DuskWatch();
  assert.equal(w.check(9000, true, false), null); // not yet
  assert.equal(w.check(NIGHT_FROM - DUSK_LEAD, false, false), null); // underground: kept for when it comes up
  assert.equal(w.check(NIGHT_FROM - 2000, true, true), null); // in bed
  assert.equal(w.check(NIGHT_FROM - 2000, true, false), "about two minutes");
  assert.equal(w.check(NIGHT_FROM - 1000, true, false), null); // once
  assert.equal(w.check(NIGHT_FROM + 100, true, false), null); // night itself says nothing
  assert.equal(w.check(2000, true, false), null); // the next day opens the latch
  assert.equal(w.check(NIGHT_FROM - 1200, true, false), "about a minute");
});

test("a clock set back to day opens the latch too", () => {
  const w = new DuskWatch();
  assert.ok(w.check(NIGHT_FROM - 2000, true, false));
  assert.equal(w.check(1000, true, false), null);
  assert.ok(w.check(NIGHT_FROM - 2000, true, false));
});

test("only the open-ground jobs end at dusk", () => {
  for (const i of ["task", "collect", "explore", "clear_trees"]) assert.equal(isFieldJob(i), true);
  assert.equal(isFieldJob("collect", "death"), false);
  assert.equal(isFieldJob("collect", "b1ab"), true);
  for (const i of ["tunnel", "dig_down", "dig_shaft", "climb_up", "make_mine", "ensure", "craft", "store", "take", "place", "go_to"]) assert.equal(isFieldJob(i), false);
});

test("the dusk sentences fit in a detail with the override intact", () => {
  for (const t of [STOPPED_AT_DUSK, NIGHT_REFUSAL]) {
    assert.ok(t.length <= 120, t);
    assert.ok(t.endsWith("through_night"), t);
    assert.doesNotMatch(t, /\d/);
  }
});
