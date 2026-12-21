package com.martianriver.scuttle.ledger;

import com.martianriver.scuttle.config.ScuttleConfig;
import com.martianriver.scuttle.lib.Log;
import org.bukkit.Bukkit;
import org.bukkit.Chunk;
import org.bukkit.NamespacedKey;
import org.bukkit.World;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.persistence.PersistentDataContainer;
import org.bukkit.persistence.PersistentDataType;
import org.bukkit.plugin.java.JavaPlugin;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Placed-block ledger for every loaded chunk, saved into each chunk's own data.
 * Main thread only: events, RCON commands and saves all arrive there.
 */
public final class BlockLedger {

    private static final String MODULE = "ledger";

    private record CKey(UUID world, int cx, int cz) {
    }

    private final Map<CKey, ChunkLedger> chunks = new HashMap<>();
    private final NamespacedKey dataKey;
    private final NamespacedKey revKey;
    private final NamespacedKey oldKey;
    private final Path sinceFile;
    private ScuttleConfig config;
    private long installed;

    public BlockLedger(JavaPlugin plugin, ScuttleConfig config) {
        this.config = config;
        this.dataKey = new NamespacedKey(plugin, "ledger");
        this.revKey = new NamespacedKey(plugin, "ledger_rev");
        this.oldKey = new NamespacedKey(plugin, "ledger_old");
        this.sinceFile = plugin.getDataFolder().toPath().resolve("ledger-since.txt");
    }

    public boolean enabled() {
        return config.ledgerEnabled;
    }

    public void start() {
        installed = readInstalled();
        if (enabled()) classifyLoaded();
    }

    public void updateConfig(ScuttleConfig next) {
        boolean was = config.ledgerEnabled;
        config = next;
        if (was && !next.ledgerEnabled) {
            flushAll();
            chunks.clear();
        } else if (!was && next.ledgerEnabled) {
            classifyLoaded();
        }
    }

    private long readInstalled() {
        try {
            if (Files.isRegularFile(sinceFile)) return Long.parseLong(Files.readString(sinceFile).trim());
        } catch (IOException | NumberFormatException e) {
            Log.warn(MODULE, "install time unreadable, starting it now", "error", e.getMessage());
        }
        long now = System.currentTimeMillis();
        try {
            Files.createDirectories(sinceFile.getParent());
            Files.writeString(sinceFile, Long.toString(now));
        } catch (IOException e) {
            Log.warn(MODULE, "couldn't save the install time", "error", e.getMessage());
        }
        return now;
    }

    private void classifyLoaded() {
        int n = 0;
        for (World w : Bukkit.getWorlds()) {
            for (Chunk c : w.getLoadedChunks()) {
                forChunk(c);
                n++;
            }
        }
        Log.info(MODULE, "classified loaded chunks", "chunks", n, "oldTicks", config.ledgerOldGroundTicks);
    }

    public ChunkLedger forChunk(Chunk c) {
        CKey key = new CKey(c.getWorld().getUID(), c.getX(), c.getZ());
        ChunkLedger have = chunks.get(key);
        if (have != null) return have;

        PersistentDataContainer pdc = c.getPersistentDataContainer();
        Byte stored = pdc.get(oldKey, PersistentDataType.BYTE);
        boolean old = OldGround.classify(stored == null ? null : stored != 0,
                c.getInhabitedTime(), config.ledgerOldGroundTicks);
        Integer rev = pdc.get(revKey, PersistentDataType.INTEGER);
        ChunkLedger l = new ChunkLedger(old, rev == null ? 0 : rev, stored != null);
        byte[] blob = pdc.get(dataKey, PersistentDataType.BYTE_ARRAY);
        if (blob != null) {
            ChunkLedger.Snapshot snap = LedgerCodec.fromBytes(blob);
            if (snap == null) {
                Log.warn(MODULE, "unreadable ledger data, treating the chunk as empty",
                        "chunk", c.getX() + "," + c.getZ());
            } else {
                l.load(snap);
            }
        }
        chunks.put(key, l);
        return l;
    }

    // block-level changes

    private ChunkLedger at(Block b) {
        int cx = b.getX() >> 4;
        int cz = b.getZ() >> 4;
        ChunkLedger l = chunks.get(new CKey(b.getWorld().getUID(), cx, cz));
        if (l != null) return l;
        return b.getWorld().isChunkLoaded(cx, cz) ? forChunk(b.getChunk()) : null;
    }

    public void put(Block b, String owner) {
        if (!enabled()) return;
        ChunkLedger l = at(b);
        if (l != null) l.put(b.getX() & 15, b.getZ() & 15, b.getY(), owner);
    }

    public void clear(Block b) {
        if (!enabled()) return;
        ChunkLedger l = at(b);
        if (l != null) l.remove(b.getX() & 15, b.getZ() & 15, b.getY());
    }

    public void clearAll(List<Block> blocks) {
        for (Block b : blocks) clear(b);
    }

    public String ownerAt(Block b) {
        if (!enabled()) return null;
        ChunkLedger l = at(b);
        return l == null ? null : l.ownerAt(b.getX() & 15, b.getZ() & 15, b.getY());
    }

    /** The owner of the block, with the entry removed: for a block turning into a falling one. */
    public String take(Block b) {
        String owner = ownerAt(b);
        if (owner != null) clear(b);
        return owner;
    }

    /** Blocks a piston moved: each entry follows its block, and a block with no entry clears where it lands. */
    public void move(List<Block> blocks, BlockFace dir) {
        if (!enabled() || blocks.isEmpty()) return;
        World w = blocks.get(0).getWorld();
        List<int[]> from = new ArrayList<>(blocks.size());
        for (Block b : blocks) from.add(new int[] {b.getX(), b.getY(), b.getZ()});
        Moves.apply(new CellStore() {
            public String ownerAt(int x, int y, int z) {
                return BlockLedger.this.ownerAt(w.getBlockAt(x, y, z));
            }

            public void put(int x, int y, int z, String owner) {
                BlockLedger.this.put(w.getBlockAt(x, y, z), owner);
            }

            public void clear(int x, int y, int z) {
                BlockLedger.this.clear(w.getBlockAt(x, y, z));
            }
        }, from, dir.getModX(), dir.getModY(), dir.getModZ());
    }

    // persistence

    public void chunkUnloaded(Chunk c) {
        ChunkLedger l = chunks.remove(new CKey(c.getWorld().getUID(), c.getX(), c.getZ()));
        if (l != null) flush(c, l);
    }

    public void flushWorld(World w) {
        for (Map.Entry<CKey, ChunkLedger> e : chunks.entrySet()) {
            CKey k = e.getKey();
            if (!k.world().equals(w.getUID()) || !w.isChunkLoaded(k.cx(), k.cz())) continue;
            flush(w.getChunkAt(k.cx(), k.cz(), false), e.getValue());
        }
    }

    public void flushAll() {
        for (World w : Bukkit.getWorlds()) flushWorld(w);
    }

    private void flush(Chunk c, ChunkLedger l) {
        boolean flag = OldGround.needsFlagWrite(l.flagPersisted(), l.dirty(), l.old(), c.getInhabitedTime());
        if (!l.dirty() && !flag) return;
        PersistentDataContainer pdc = c.getPersistentDataContainer();
        if (l.dirty()) {
            ChunkLedger.Snapshot snap = l.snapshot();
            if (snap.runs().length == 0) {
                pdc.remove(dataKey);
            } else {
                pdc.set(dataKey, PersistentDataType.BYTE_ARRAY, LedgerCodec.toBytes(snap));
            }
            pdc.set(revKey, PersistentDataType.INTEGER, l.rev());
            l.markClean();
        }
        if (flag) {
            pdc.set(oldKey, PersistentDataType.BYTE, (byte) (l.old() ? 1 : 0));
            l.markFlagPersisted();
        }
    }

    // RCON answers

    public String status() {
        if (!enabled()) return LedgerCodec.error("ledger is off");
        int tracked = 0;
        long entries = 0;
        for (ChunkLedger l : chunks.values()) {
            if (l.size() > 0) tracked++;
            entries += l.size();
        }
        return "{\"v\":1,\"installed\":" + installed + ",\"oldTicks\":" + config.ledgerOldGroundTicks
                + ",\"tracked\":" + tracked + ",\"entries\":" + entries + "}";
    }

    public String chunkReply(String worldName, int cx, int cz, int page) {
        if (!enabled()) return LedgerCodec.error("ledger is off");
        World w = Bukkit.getWorld(worldName);
        if (w == null || !w.isChunkLoaded(cx, cz)) return LedgerCodec.unloaded();
        ChunkLedger l = forChunk(w.getChunkAt(cx, cz, false));
        List<String> pages = LedgerCodec.pages(l.rev(), l.old(), l.snapshot());
        if (page < 0 || page >= pages.size()) return LedgerCodec.error("page out of range, pages=" + pages.size());
        return pages.get(page);
    }
}
