package com.martianriver.scuttle.ledger;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;

/** The two encodings: pages of JSON for RCON, and the bytes kept in the chunk. */
public final class LedgerCodec {

    /** RCON splits replies above 4096 bytes and the body's client does not stitch them. */
    public static final int PAGE_CAP = 3000;
    static final int FORMAT = 1;
    private static final String RUNS_TAIL = ",\"runs\":[]}";
    // the page and pages fields with six digits each, so the numbers can be filled in last
    private static final int PAGE_FIELDS = ",\"page\":,\"pages\":".length() + 12;

    private LedgerCodec() {
    }

    public static String unloaded() {
        return "{\"v\":1,\"state\":\"unloaded\"}";
    }

    public static String error(String detail) {
        return "{\"v\":1,\"state\":\"error\",\"detail\":\"" + detail.replace("\\", "/").replace("\"", "'") + "\"}";
    }

    public static List<String> pages(int rev, boolean old, ChunkLedger.Snapshot snap) {
        String head = "{\"v\":1,\"state\":\"ok\",\"rev\":" + rev + ",\"old\":" + old;
        String owners = ownersJson(snap.owners());
        int base = PAGE_CAP - head.length() - PAGE_FIELDS - RUNS_TAIL.length();

        List<StringBuilder> bodies = new ArrayList<>();
        StringBuilder cur = new StringBuilder();
        int room = base - owners.length();
        int[] r = snap.runs();
        for (int i = 0; i < r.length; i += 5) {
            String run = r[i] + "," + r[i + 1] + "," + r[i + 2] + "," + r[i + 3] + "," + r[i + 4];
            int cost = run.length() + (cur.length() > 0 ? 1 : 0);
            if (cost > room && cur.length() > 0) {
                bodies.add(cur);
                cur = new StringBuilder();
                room = base;
                cost = run.length();
            }
            if (cur.length() > 0) cur.append(',');
            cur.append(run);
            room -= cost;
        }
        bodies.add(cur);

        List<String> out = new ArrayList<>();
        for (int p = 0; p < bodies.size(); p++) {
            out.add(head + ",\"page\":" + p + ",\"pages\":" + bodies.size()
                    + (p == 0 ? owners : "") + ",\"runs\":[" + bodies.get(p) + "]}");
        }
        return out;
    }

    private static String ownersJson(List<String> owners) {
        StringBuilder sb = new StringBuilder(",\"owners\":[");
        for (int i = 0; i < owners.size(); i++) {
            if (i > 0) sb.append(',');
            sb.append('"').append(owners.get(i)).append('"');
        }
        return sb.append(']').toString();
    }

    public static byte[] toBytes(ChunkLedger.Snapshot snap) {
        try {
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            DataOutputStream out = new DataOutputStream(buf);
            out.writeByte(FORMAT);
            out.writeShort(snap.owners().size());
            for (String o : snap.owners()) out.writeUTF(o);
            out.writeInt(snap.runCount());
            int[] r = snap.runs();
            for (int i = 0; i < r.length; i += 5) {
                out.writeByte(r[i] << 4 | r[i + 1]);
                out.writeShort(r[i + 2]);
                out.writeShort(r[i + 3]);
                out.writeShort(r[i + 4]);
            }
            return buf.toByteArray();
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Null for bytes written by a format this build doesn't know, or damaged ones. */
    public static ChunkLedger.Snapshot fromBytes(byte[] bytes) {
        try {
            DataInputStream in = new DataInputStream(new ByteArrayInputStream(bytes));
            if (in.readByte() != FORMAT) return null;
            int ownerCount = in.readUnsignedShort();
            List<String> owners = new ArrayList<>(ownerCount);
            for (int i = 0; i < ownerCount; i++) owners.add(in.readUTF());
            int n = in.readInt();
            int[] runs = new int[n * 5];
            for (int i = 0; i < n; i++) {
                int xz = in.readUnsignedByte();
                runs[i * 5] = xz >> 4;
                runs[i * 5 + 1] = xz & 15;
                runs[i * 5 + 2] = in.readShort();
                runs[i * 5 + 3] = in.readUnsignedShort();
                runs[i * 5 + 4] = in.readUnsignedShort();
            }
            return new ChunkLedger.Snapshot(owners, runs);
        } catch (IOException | NegativeArraySizeException e) {
            return null;
        }
    }
}
