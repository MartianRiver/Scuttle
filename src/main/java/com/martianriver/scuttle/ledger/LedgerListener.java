package com.martianriver.scuttle.ledger;

import com.destroystokyo.paper.event.block.BlockDestroyEvent;
import io.papermc.paper.event.block.BlockBreakBlockEvent;
import org.bukkit.Material;
import org.bukkit.NamespacedKey;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.block.BlockState;
import org.bukkit.block.data.Bisected;
import org.bukkit.block.data.BlockData;
import org.bukkit.block.data.Directional;
import org.bukkit.block.data.type.Bed;
import org.bukkit.block.data.type.Stairs;
import org.bukkit.block.data.type.TrapDoor;
import org.bukkit.entity.FallingBlock;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockBurnEvent;
import org.bukkit.event.block.BlockExplodeEvent;
import org.bukkit.event.block.BlockFadeEvent;
import org.bukkit.event.block.BlockFromToEvent;
import org.bukkit.event.block.BlockMultiPlaceEvent;
import org.bukkit.event.block.BlockPistonExtendEvent;
import org.bukkit.event.block.BlockPistonRetractEvent;
import org.bukkit.event.block.BlockPlaceEvent;
import org.bukkit.event.block.LeavesDecayEvent;
import org.bukkit.event.block.TNTPrimeEvent;
import org.bukkit.event.entity.EntityChangeBlockEvent;
import org.bukkit.event.entity.EntityExplodeEvent;
import org.bukkit.event.player.PlayerBucketEmptyEvent;
import org.bukkit.event.player.PlayerBucketFillEvent;
import org.bukkit.event.world.ChunkLoadEvent;
import org.bukkit.event.world.ChunkUnloadEvent;
import org.bukkit.event.world.WorldSaveEvent;
import org.bukkit.persistence.PersistentDataType;
import org.bukkit.plugin.java.JavaPlugin;

/** Feeds the ledger. Everything runs at MONITOR on events that went through, so a cancelled place records nothing. */
public final class LedgerListener implements Listener {

    private final BlockLedger ledger;
    private final NamespacedKey fallOwner;

    public LedgerListener(JavaPlugin plugin, BlockLedger ledger) {
        this.ledger = ledger;
        this.fallOwner = new NamespacedKey(plugin, "ledger_fall_owner");
    }

    // chunks and saves

    @EventHandler(priority = EventPriority.MONITOR)
    public void onLoad(ChunkLoadEvent e) {
        if (ledger.enabled()) ledger.forChunk(e.getChunk());
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onUnload(ChunkUnloadEvent e) {
        if (ledger.enabled()) ledger.chunkUnloaded(e.getChunk());
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onSave(WorldSaveEvent e) {
        if (ledger.enabled()) ledger.flushWorld(e.getWorld());
    }

    // placing

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onPlace(BlockPlaceEvent e) {
        if (!e.canBuild()) return;
        String owner = e.getPlayer().getUniqueId().toString();
        record(e.getBlockPlaced(), owner);
        if (e instanceof BlockMultiPlaceEvent multi) {
            for (BlockState s : multi.getReplacedBlockStates()) record(s.getBlock(), owner);
        }
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onBucketEmpty(PlayerBucketEmptyEvent e) {
        ledger.put(e.getBlock(), e.getPlayer().getUniqueId().toString());
    }

    // scooping up a source the ledger knows about takes it out; a waterlogged block stays
    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onBucketFill(PlayerBucketFillEvent e) {
        Block b = e.getBlock();
        if (b.getType() == Material.WATER || b.getType() == Material.LAVA) ledger.clear(b);
    }

    private void record(Block b, String owner) {
        ledger.put(b, owner);
        Block other = partner(b);
        if (other != null) ledger.put(other, owner);
    }

    /** The other half of a door, tall plant or bed, if the block is one. */
    private static Block partner(Block b) {
        BlockData d = b.getBlockData();
        if (d instanceof Bed bed) {
            BlockFace toHead = bed.getFacing();
            return b.getRelative(bed.getPart() == Bed.Part.FOOT ? toHead : toHead.getOppositeFace());
        }
        if (d instanceof Bisected bi && !(d instanceof Stairs) && !(d instanceof TrapDoor)) {
            Block other = b.getRelative(bi.getHalf() == Bisected.Half.BOTTOM ? BlockFace.UP : BlockFace.DOWN);
            return other.getType() == b.getType() ? other : null;
        }
        return null;
    }

    // removing

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onBreak(BlockBreakEvent e) {
        gone(e.getBlock());
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onBurn(BlockBurnEvent e) {
        gone(e.getBlock());
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onBlockExplode(BlockExplodeEvent e) {
        ledger.clearAll(e.blockList());
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onEntityExplode(EntityExplodeEvent e) {
        ledger.clearAll(e.blockList());
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onLeavesDecay(LeavesDecayEvent e) {
        ledger.clear(e.getBlock());
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onFade(BlockFadeEvent e) {
        if (e.getNewState().getType() != e.getBlock().getType()) ledger.clear(e.getBlock());
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onPhysicsDestroy(BlockDestroyEvent e) {
        gone(e.getBlock());
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onBrokenByBlock(BlockBreakBlockEvent e) {
        gone(e.getBlock());
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onPrime(TNTPrimeEvent e) {
        ledger.clear(e.getBlock());
    }

    // liquid flowing into a cell wipes out anything solid-ish that was there (torches, plants)
    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onFlow(BlockFromToEvent e) {
        Block to = e.getToBlock();
        Material t = to.getType();
        if (t.isAir() || t == Material.WATER || t == Material.LAVA) return;
        ledger.clear(to);
    }

    private void gone(Block b) {
        ledger.clear(b);
        Block other = partner(b);
        if (other != null) ledger.clear(other);
    }

    // moving

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onPistonExtend(BlockPistonExtendEvent e) {
        ledger.move(e.getBlocks(), e.getDirection());
    }

    // the blocks come toward the piston, whatever direction the event reports
    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onPistonRetract(BlockPistonRetractEvent e) {
        if (!(e.getBlock().getBlockData() instanceof Directional piston)) return;
        ledger.move(e.getBlocks(), piston.getFacing().getOppositeFace());
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onEntityChange(EntityChangeBlockEvent e) {
        Block b = e.getBlock();
        if (e.getEntity() instanceof FallingBlock fall) {
            var pdc = fall.getPersistentDataContainer();
            if (e.getTo().isAir()) {
                // taking off: the entry rides on the entity until it lands
                String owner = ledger.take(b);
                if (owner != null) pdc.set(fallOwner, PersistentDataType.STRING, owner);
                return;
            }
            String owner = pdc.get(fallOwner, PersistentDataType.STRING);
            if (owner != null) ledger.put(b, owner);
            else ledger.clear(b);
            return;
        }
        // endermen, ravagers, zombies at doors and the like; a mob swapping one block for another keeps the entry
        if (e.getTo().isAir()) ledger.clear(b);
    }
}
