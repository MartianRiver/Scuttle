package com.martianriver.scuttle.ledger;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class LedgerCodecTest {

    private static final String U1 = "11111111-2222-3333-4444-555555555555";

    @Test
    void emptyChunkIsOnePageWithNoRuns() {
        List<String> pages = LedgerCodec.pages(0, false, new ChunkLedger(false, 0, false).snapshot());
        assertEquals(1, pages.size());
        JsonObject o = JsonParser.parseString(pages.get(0)).getAsJsonObject();
        assertEquals("ok", o.get("state").getAsString());
        assertEquals(0, o.get("page").getAsInt());
        assertEquals(1, o.get("pages").getAsInt());
        assertEquals(0, o.getAsJsonArray("runs").size());
        assertEquals(0, o.getAsJsonArray("owners").size());
        assertFalse(o.get("old").getAsBoolean());
    }

    @Test
    void smallChunkRendersTheProtocolFields() {
        ChunkLedger l = new ChunkLedger(true, 7, true);
        l.put(3, 4, -5, U1);
        l.put(3, 4, -4, U1);
        List<String> pages = LedgerCodec.pages(l.rev(), l.old(), l.snapshot());
        JsonObject o = JsonParser.parseString(pages.get(0)).getAsJsonObject();
        assertEquals(1, o.get("v").getAsInt());
        assertEquals(9, o.get("rev").getAsInt());
        assertTrue(o.get("old").getAsBoolean());
        assertEquals(U1, o.getAsJsonArray("owners").get(0).getAsString());
        assertEquals("[3,4,-5,2,0]", o.getAsJsonArray("runs").toString());
    }

    @Test
    void aThousandRunsSplitUnderTheCapAndRejoinInOrder() {
        ChunkLedger l = new ChunkLedger(false, 0, false);
        // alternating owners in one column so no two cells merge: 1,000 runs
        for (int y = -64; y < 936; y++) l.put(5, 6, y, y % 2 == 0 ? U1 : "?");
        ChunkLedger.Snapshot snap = l.snapshot();
        assertEquals(1000, snap.runCount());

        List<String> pages = LedgerCodec.pages(l.rev(), l.old(), snap);
        assertTrue(pages.size() > 1);
        List<Integer> joined = new ArrayList<>();
        for (int p = 0; p < pages.size(); p++) {
            String page = pages.get(p);
            assertTrue(page.length() <= LedgerCodec.PAGE_CAP, "page " + p + " is " + page.length());
            JsonObject o = JsonParser.parseString(page).getAsJsonObject();
            assertEquals(p, o.get("page").getAsInt());
            assertEquals(pages.size(), o.get("pages").getAsInt());
            assertEquals(p == 0, o.has("owners"));
            JsonArray runs = o.getAsJsonArray("runs");
            assertEquals(0, runs.size() % 5);
            runs.forEach(e -> joined.add(e.getAsInt()));
        }
        int[] flat = joined.stream().mapToInt(Integer::intValue).toArray();
        assertArrayEquals(snap.runs(), flat);
    }

    @Test
    void manyOwnersStillKeepEveryPageUnderTheCap() {
        ChunkLedger l = new ChunkLedger(false, 123456, false);
        for (int i = 0; i < 40; i++) l.put(i % 16, i / 16, 64, UUID.randomUUID().toString());
        for (int y = 0; y < 400; y += 2) l.put(0, 15, y, U1);
        List<String> pages = LedgerCodec.pages(l.rev(), l.old(), l.snapshot());
        for (String p : pages) assertTrue(p.length() <= LedgerCodec.PAGE_CAP);
        assertTrue(pages.size() > 1);
    }

    @Test
    void bytesRoundTripWithNegativeYAndSeveralOwners() {
        ChunkLedger l = new ChunkLedger(false, 0, false);
        for (int y = -64; y < 300; y++) l.put(15, 0, y, U1);
        l.put(0, 15, -64, "?");
        l.put(7, 7, 2000, "other");
        ChunkLedger.Snapshot s = l.snapshot();

        ChunkLedger.Snapshot back = LedgerCodec.fromBytes(LedgerCodec.toBytes(s));
        assertNotNull(back);
        assertEquals(s.owners(), back.owners());
        assertArrayEquals(s.runs(), back.runs());
    }

    @Test
    void unknownFormatAndDamagedBytesReadAsNull() {
        byte[] bytes = LedgerCodec.toBytes(new ChunkLedger(false, 0, false).snapshot());
        bytes[0] = 99;
        assertNull(LedgerCodec.fromBytes(bytes));
        assertNull(LedgerCodec.fromBytes(new byte[] {1, 0, 5}));
        assertNull(LedgerCodec.fromBytes(new byte[0]));
    }

    @Test
    void errorAndUnloadedAreOneLineJson() {
        assertEquals("{\"v\":1,\"state\":\"unloaded\"}", LedgerCodec.unloaded());
        JsonObject e = JsonParser.parseString(LedgerCodec.error("bad \"thing\"")).getAsJsonObject();
        assertEquals("error", e.get("state").getAsString());
        assertFalse(LedgerCodec.error("x").contains("\n"));
    }
}
