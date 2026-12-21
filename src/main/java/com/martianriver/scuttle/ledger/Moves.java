package com.martianriver.scuttle.ledger;

import java.util.ArrayList;
import java.util.List;

public final class Moves {

    private Moves() {
    }

    /** Shifts the entries of {@code from} (x, y, z each) by the offset; unowned blocks clear where they land. */
    public static void apply(CellStore store, List<int[]> from, int dx, int dy, int dz) {
        List<String> owners = new ArrayList<>(from.size());
        for (int[] p : from) owners.add(store.ownerAt(p[0], p[1], p[2]));
        // all sources first, so a block moving into the cell the next one leaves isn't wiped
        for (int[] p : from) store.clear(p[0], p[1], p[2]);
        for (int i = 0; i < from.size(); i++) {
            int[] p = from.get(i);
            String owner = owners.get(i);
            if (owner != null) store.put(p[0] + dx, p[1] + dy, p[2] + dz, owner);
            else store.clear(p[0] + dx, p[1] + dy, p[2] + dz);
        }
    }
}
