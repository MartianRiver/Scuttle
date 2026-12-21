package com.martianriver.scuttle.ledger;

/** Whether a chunk counts as built before the ledger was watching. Decided once, then kept. */
public final class OldGround {

    private OldGround() {
    }

    /** A stored flag always wins; otherwise players' time in the chunk against the threshold. */
    public static boolean classify(Boolean stored, long inhabitedTicks, long thresholdTicks) {
        if (stored != null) return stored;
        return inhabitedTicks >= thresholdTicks;
    }

    /** A fresh chunk nobody has been in needs no key at all; anything else gets its flag frozen. */
    public static boolean needsFlagWrite(boolean flagPersisted, boolean hasChanges, boolean old,
                                         long inhabitedTicks) {
        return !flagPersisted && (hasChanges || old || inhabitedTicks > 0);
    }
}
