package com.martianriver.scuttle.ledger;

import java.util.Locale;

/** The text side of {@code /scuttle ledger ...}: one line of JSON back for every call. */
public final class LedgerCommand {

    private LedgerCommand() {
    }

    /** Arguments are what follows the word "ledger". */
    public static String run(BlockLedger ledger, String[] args) {
        if (args.length == 0) return LedgerCodec.error("usage: ledger status | ledger chunk <world> <cx> <cz> [page]");
        switch (args[0].toLowerCase(Locale.ROOT)) {
            case "status":
                return ledger.status();
            case "chunk":
                return chunk(ledger, args);
            default:
                return LedgerCodec.error("unknown ledger command");
        }
    }

    private static String chunk(BlockLedger ledger, String[] args) {
        if (args.length < 4 || args.length > 5) {
            return LedgerCodec.error("usage: ledger chunk <world> <cx> <cz> [page]");
        }
        try {
            int cx = Integer.parseInt(args[2]);
            int cz = Integer.parseInt(args[3]);
            int page = args.length == 5 ? Integer.parseInt(args[4]) : 0;
            return ledger.chunkReply(args[1], cx, cz, page);
        } catch (NumberFormatException e) {
            return LedgerCodec.error("cx, cz and page must be whole numbers");
        }
    }
}
