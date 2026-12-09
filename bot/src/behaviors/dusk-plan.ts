// Night coming, in words, and the rule for the jobs that work on the open ground. Pure: the clock in, a verdict out.
// The line it measures to is bedtime's (night.ts NIGHT_FROM), so the two never disagree about when night begins.
import { NIGHT_FROM, NIGHT_TO } from "./night";
import { numberWords } from "./dig-down-plan";

export const DUSK_LEAD = 2400; // ticks of warning, two minutes of real time
const TICKS_A_MINUTE = 1200;

// the jobs that work out in the open and end at dusk; underground work and short hand actions do not
const FIELD_ACTIONS = ["task", "collect", "explore", "clear_trees"];
// fetching what it dropped where it died is the one collect that is never held back by the dark
export const isFieldJob = (intent: string, handle?: string): boolean => FIELD_ACTIONS.includes(intent) && !(intent === "collect" && handle === "death");

// ticks until night starts, 0 from then until the morning's end of it
export function ticksToNight(timeOfDay: number): number {
  const t = ((timeOfDay % 24000) + 24000) % 24000;
  if (t >= NIGHT_FROM && t <= NIGHT_TO) return 0;
  return t < NIGHT_FROM ? NIGHT_FROM - t : NIGHT_FROM + 24000 - t;
}

// within the warning, or night itself: no field job starts, and one running ends
export const duskNear = (timeOfDay: number): boolean => ticksToNight(timeOfDay) <= DUSK_LEAD;

// no digits: "under a minute", "about a minute", "about two minutes"
export function nightWords(timeOfDay: number): string {
  const ticks = ticksToNight(timeOfDay);
  if (ticks === 0) return "night now";
  const minutes = ticks / TICKS_A_MINUTE;
  if (minutes < 0.75) return "under a minute";
  const whole = Math.round(minutes);
  return whole <= 1 ? "about a minute" : `about ${numberWords(whole)} minutes`;
}

// `dusk` goes out once a day: the first time, inside the warning, that the body is out in the open and awake. Underground
// when the warning begins, it is told on coming up (still inside the warning). The latch opens again once night is more
// than the warning away, which the morning does (and a clock set back to day, as the test world does).
export class DuskWatch {
  private told = false;

  check(timeOfDay: number, outside: boolean, asleep: boolean): string | null {
    const ticks = ticksToNight(timeOfDay);
    if (ticks > DUSK_LEAD) {
      this.told = false;
      return null;
    }
    if (ticks === 0 || this.told || !outside || asleep) return null;
    this.told = true;
    return nightWords(timeOfDay);
  }
}

// each under the 120 characters a detail keeps, with the override last so it is never the part cut
export const STOPPED_AT_DUSK = "night is coming, so it stopped here, unfinished: go to bed, or ask again with through_night";
export const NIGHT_REFUSAL = "dusk or night, and this job is in the open: go_to bed, work underground, or pass through_night";
