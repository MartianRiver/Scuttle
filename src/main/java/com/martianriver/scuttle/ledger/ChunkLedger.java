package com.martianriver.scuttle.ledger;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Who placed what in one chunk. Positions are packed into an int so the
 * natural sort is x, then z, then y, which is the order the wire format wants.
 */
public final class ChunkLedger {

    public static final int MIN_Y = -2048;
    public static final int MAX_Y = 2047;
    static final int Y_BIAS = 2048;

    /** Owners re-indexed to only the ones still holding blocks, runs flat: x, z, y0, len, owner. */
    public record Snapshot(List<String> owners, int[] runs) {
        public int runCount() {
            return runs.length / 5;
        }
    }

    private final Map<Integer, Integer> cells = new HashMap<>();
    private final List<String> palette = new ArrayList<>();
    private final Map<String, Integer> paletteIndex = new HashMap<>();
    private int rev;
    private final boolean old;
    private boolean dirty;
    private boolean flagPersisted;

    public ChunkLedger(boolean old, int rev, boolean flagPersisted) {
        this.old = old;
        this.rev = rev;
        this.flagPersisted = flagPersisted;
    }

    /** Local x and z are 0..15; y is absolute. */
    public static int pack(int x, int z, int y) {
        return (((x & 15) << 4 | (z & 15)) << 12) | (y + Y_BIAS);
    }

    public static boolean validY(int y) {
        return y >= MIN_Y && y <= MAX_Y;
    }

    public String ownerAt(int x, int z, int y) {
        if (!validY(y)) return null;
        Integer idx = cells.get(pack(x, z, y));
        return idx == null ? null : palette.get(idx);
    }

    /** True if anything changed; a same-owner put is not a change. */
    public boolean put(int x, int z, int y, String owner) {
        if (!validY(y)) return false;
        int idx = paletteIndex.computeIfAbsent(owner, o -> {
            palette.add(o);
            return palette.size() - 1;
        });
        Integer prev = cells.put(pack(x, z, y), idx);
        if (prev != null && prev == idx) return false;
        touch();
        return true;
    }

    public boolean remove(int x, int z, int y) {
        if (!validY(y)) return false;
        if (cells.remove(pack(x, z, y)) == null) return false;
        touch();
        return true;
    }

    private void touch() {
        rev++;
        dirty = true;
    }

    public int size() {
        return cells.size();
    }

    public int rev() {
        return rev;
    }

    public boolean old() {
        return old;
    }

    public boolean dirty() {
        return dirty;
    }

    public void markClean() {
        dirty = false;
    }

    public boolean flagPersisted() {
        return flagPersisted;
    }

    public void markFlagPersisted() {
        flagPersisted = true;
    }

    /** Replaces the contents without bumping the revision; used when reading from disk. */
    public void load(Snapshot s) {
        cells.clear();
        palette.clear();
        paletteIndex.clear();
        for (String o : s.owners()) {
            paletteIndex.put(o, palette.size());
            palette.add(o);
        }
        int[] r = s.runs();
        for (int i = 0; i + 4 < r.length; i += 5) {
            for (int k = 0; k < r[i + 3]; k++) {
                cells.put(pack(r[i], r[i + 1], r[i + 2] + k), r[i + 4]);
            }
        }
    }

    public Snapshot snapshot() {
        int[] keys = new int[cells.size()];
        int n = 0;
        for (int k : cells.keySet()) keys[n++] = k;
        Arrays.sort(keys);

        // palette order of first use, so the same contents always give the same indexes
        List<String> owners = new ArrayList<>();
        Map<Integer, Integer> remap = new HashMap<>();
        int[] runs = new int[keys.length * 5];
        int out = 0;
        for (int key : keys) {
            int x = key >> 16 & 15;
            int z = key >> 12 & 15;
            int y = (key & 0xFFF) - Y_BIAS;
            int ownerIdx = remap.computeIfAbsent(cells.get(key), idx -> {
                owners.add(palette.get(idx));
                return owners.size() - 1;
            });
            boolean contiguous = out > 0
                    && runs[out - 5] == x && runs[out - 4] == z
                    && runs[out - 3] + runs[out - 2] == y && runs[out - 1] == ownerIdx;
            if (contiguous) {
                runs[out - 2]++;
            } else {
                runs[out++] = x;
                runs[out++] = z;
                runs[out++] = y;
                runs[out++] = 1;
                runs[out++] = ownerIdx;
            }
        }
        return new Snapshot(owners, Arrays.copyOf(runs, out));
    }
}
