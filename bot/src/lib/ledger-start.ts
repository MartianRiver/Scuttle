// Decides the ledger mode once, where the bot starts: on when RCON is set and the plugin answers `status`, unless
// LEDGER=off. A plugin installed later is picked up at the next start.
import type { Bot } from "mineflayer";
import { config } from "./config";
import { Ledger, probeStatus } from "./ledger";
import { worldNameOf } from "./ledger-codec";
import { setLedger, uuidOf } from "./ledger-state";
import { logger } from "./logger";
import { rconConfigured, sendRcon } from "./rcon";

const log = logger("ledger");

// returns whether the ledger is on
export async function startLedger(bot: Bot): Promise<boolean> {
  if (config.ledger.off) return off("LEDGER=off");
  if (!rconConfigured()) return config.ledger.required ? failRequired() : off("no RCON configured");
  let status = await probeStatus((c) => sendRcon(c));
  // a blip at start must not quietly hand the body back to the name guess
  for (let i = 0; !status && i < 2; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    status = await probeStatus((c) => sendRcon(c));
  }
  if (!status && !config.ledger.required) {
    log.warn("the plugin did not answer `scuttle ledger status`: the body falls back to the made-name guess; set LEDGER=on to require the ledger");
    return off("the plugin did not answer `scuttle ledger status`");
  }
  if (!status) log.warn("the plugin did not answer `scuttle ledger status`: LEDGER=on, so every cell reads unknown until it does");
  const ledger = new Ledger({
    send: (c) => sendRcon(c),
    world: () => worldNameOf(bot.game?.dimension),
    self: () => uuidOf(bot),
    center: () => (bot.entity ? { x: Math.floor(bot.entity.position.x), y: Math.floor(bot.entity.position.y), z: Math.floor(bot.entity.position.z) } : null),
    warn: (m, meta) => log.warn(m, meta),
  });
  setLedger(ledger, config.ledger.oldGround);
  ledger.start();
  log.info("ledger on", { tracked: status?.tracked, entries: status?.entries, oldGround: config.ledger.oldGround });
  return true;
}

function failRequired(): never {
  throw new Error("LEDGER=on needs RCON_HOST and RCON_PASSWORD");
}

function off(why: string): false {
  log.info("ledger off", { why });
  return false;
}
