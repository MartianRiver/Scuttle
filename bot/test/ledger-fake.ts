// A stand-in for the plugin's `scuttle ledger` commands: one line of JSON per command, chunks from a table. Injected as
// the transport, so no socket is opened.
export type FakeChunk = { old?: boolean; owners?: string[]; runs?: number[]; rev?: number; perPage?: number; unloaded?: boolean; error?: string };

export function fakePlugin(chunks: Record<string, FakeChunk> = {}, installed = true) {
  const log: string[] = [];
  const send = async (command: string): Promise<string> => {
    log.push(command);
    const parts = command.split(" ");
    if (parts[0] !== "scuttle" || parts[1] !== "ledger" || !installed) return "Unknown subcommand";
    if (parts[2] === "status") return JSON.stringify({ v: 1, installed: 1_700_000_000_000, oldTicks: 72000, tracked: 12, entries: 340 });
    const [cx, cz, page] = [Number(parts[4]), Number(parts[5]), Number(parts[6] ?? 0)];
    const c = chunks[`${cx},${cz}`] ?? {};
    if (c.unloaded) return JSON.stringify({ v: 1, state: "unloaded" });
    if (c.error) return JSON.stringify({ v: 1, state: "error", detail: c.error });
    const runs = c.runs ?? [];
    const per = (c.perPage ?? 600) * 5;
    const pages = Math.max(1, Math.ceil(runs.length / per));
    const body = { v: 1, state: "ok", rev: c.rev ?? 1, old: c.old ?? false, page, pages, ...(page === 0 && { owners: c.owners ?? [] }), runs: runs.slice(page * per, (page + 1) * per) };
    return JSON.stringify(body);
  };
  return { send, log, chunks };
}

export const SELF = "11111111-1111-1111-1111-111111111111";
export const KID = "22222222-2222-2222-2222-222222222222";
