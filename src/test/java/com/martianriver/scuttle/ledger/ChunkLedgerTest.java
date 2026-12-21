package com.martianriver.scuttle.ledger;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import org.junit.jupiter.api.Test;

class ChunkLedgerTest {

    private static ChunkLedger fresh() {
        return new ChunkLedger(false, 0, false);
    }

    @Test
    void putAndRemoveBumpTheRevisionOnlyOnChange() {
        ChunkLedger l = fresh();
        assertTrue(l.put(1, 2, 70, "a"));
        assertEquals(1, l.rev());
        assertFalse(l.put(1, 2, 70, "a"));
        assertEquals(1, l.rev());
        assertEquals("a", l.ownerAt(1, 2, 70));
        assertFalse(l.remove(3, 3, 3));
        assertEquals(1, l.rev());
        assertTrue(l.remove(1, 2, 70));
        assertEquals(2, l.rev());
        assertNull(l.ownerAt(1, 2, 70));
        assertTrue(l.dirty());
    }

    @Test
    void anotherOwnerReplacesTheFirst() {
        ChunkLedger l = fresh();
        l.put(0, 0, 64, "a");
        assertTrue(l.put(0, 0, 64, "b"));
        assertEquals("b", l.ownerAt(0, 0, 64));
        assertEquals(1, l.size());
        assertEquals(List.of("b"), l.snapshot().owners());
    }

    @Test
    void negativeAndExtremeYWork() {
        ChunkLedger l = fresh();
        l.put(15, 15, -64, "a");
        l.put(15, 15, -63, "a");
        l.put(0, 0, 319, "b");
        assertEquals("a", l.ownerAt(15, 15, -64));
        ChunkLedger.Snapshot s = l.snapshot();
        assertArrayEquals(new int[] {0, 0, 319, 1, 0, 15, 15, -64, 2, 1}, s.runs());
        assertEquals(List.of("b", "a"), s.owners());
    }

    @Test
    void outOfRangeYIsIgnored() {
        ChunkLedger l = fresh();
        assertFalse(l.put(0, 0, 5000, "a"));
        assertFalse(l.put(0, 0, -3000, "a"));
        assertEquals(0, l.size());
        assertEquals(0, l.rev());
    }

    @Test
    void runsAreSortedAndMergeOnlySameColumnSameOwner() {
        ChunkLedger l = fresh();
        l.put(2, 0, 10, "a");
        l.put(1, 5, 11, "a");
        l.put(1, 5, 10, "a");
        l.put(1, 5, 12, "b");
        l.put(1, 5, 14, "b");
        l.put(1, 0, 3, "a");
        ChunkLedger.Snapshot s = l.snapshot();
        assertEquals(List.of("a", "b"), s.owners());
        assertArrayEquals(new int[] {
                1, 0, 3, 1, 0,
                1, 5, 10, 2, 0,
                1, 5, 12, 1, 1,
                1, 5, 14, 1, 1,
                2, 0, 10, 1, 0}, s.runs());
    }

    @Test
    void paletteDropsOwnersWithNothingLeft() {
        ChunkLedger l = fresh();
        l.put(0, 0, 1, "gone");
        l.put(0, 1, 1, "kept");
        l.remove(0, 0, 1);
        assertEquals(List.of("kept"), l.snapshot().owners());
        assertArrayEquals(new int[] {0, 1, 1, 1, 0}, l.snapshot().runs());
    }

    @Test
    void snapshotLoadsBackIdentically() {
        ChunkLedger l = fresh();
        for (int y = -10; y < 40; y++) l.put(4, 9, y, y % 7 == 0 ? "b" : "a");
        l.put(15, 0, 100, "?");
        ChunkLedger.Snapshot s = l.snapshot();

        ChunkLedger back = new ChunkLedger(true, 9, true);
        back.load(s);
        assertEquals(9, back.rev());
        assertFalse(back.dirty());
        assertEquals(l.size(), back.size());
        ChunkLedger.Snapshot s2 = back.snapshot();
        assertEquals(s.owners(), s2.owners());
        assertArrayEquals(s.runs(), s2.runs());
    }

    @Test
    void emptyChunkHasNoRuns() {
        ChunkLedger.Snapshot s = fresh().snapshot();
        assertEquals(0, s.runs().length);
        assertTrue(s.owners().isEmpty());
    }
}
