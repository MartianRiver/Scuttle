package com.martianriver.scuttle.ledger;

/** Ledger entries by absolute block position, whichever chunk they fall in. */
public interface CellStore {
    String ownerAt(int x, int y, int z);

    void put(int x, int y, int z, String owner);

    void clear(int x, int y, int z);
}
