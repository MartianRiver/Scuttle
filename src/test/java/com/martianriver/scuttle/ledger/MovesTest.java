package com.martianriver.scuttle.ledger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import java.util.List;
import org.junit.jupiter.api.Test;

class MovesTest {

    @Test
    void movesFollowTheirBlocksAcrossAChunkBorder() {
        // two chunks side by side, x 0..15 and 16..31
        ChunkLedger[] chunks = {new ChunkLedger(false, 0, false), new ChunkLedger(false, 0, false)};
        CellStore store = new CellStore() {
            public String ownerAt(int x, int y, int z) {
                return chunks[x >> 4].ownerAt(x & 15, z & 15, y);
            }

            public void put(int x, int y, int z, String o) {
                chunks[x >> 4].put(x & 15, z & 15, y, o);
            }

            public void clear(int x, int y, int z) {
                chunks[x >> 4].remove(x & 15, z & 15, y);
            }
        };
        store.put(14, 70, 3, "a");
        store.put(15, 70, 3, "b");
        // 16,70,3 holds a block nobody placed that the push will shove aside; 17 holds a stale entry
        store.put(17, 70, 3, "stale");

        Moves.apply(store, List.of(new int[] {14, 70, 3}, new int[] {15, 70, 3},
                new int[] {16, 70, 3}), 1, 0, 0);

        assertNull(store.ownerAt(14, 70, 3));
        assertEquals("a", store.ownerAt(15, 70, 3));
        assertEquals("b", store.ownerAt(16, 70, 3));
        assertNull(store.ownerAt(17, 70, 3));
    }
}
