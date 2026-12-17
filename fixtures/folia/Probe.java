package dev.voxelstead;

import org.bukkit.Bukkit;
import org.bukkit.Material;
import org.bukkit.World;
import org.bukkit.plugin.java.JavaPlugin;

// The global task only obtains the world handle. Read, write, verify and
// restore on the scheduler of each chunk, including a distant second region.
public final class Probe extends JavaPlugin {
    @Override public void onEnable() {
        Bukkit.getGlobalRegionScheduler().execute(this, () -> {
            World world = Bukkit.getWorlds().getFirst();
            for (int x : new int[]{0, 8192}) {
                int chunk = x >> 4;
                world.getChunkAtAsync(chunk, 0).thenAccept(loaded ->
                    Bukkit.getRegionScheduler().execute(this, world, chunk, 0, () -> check(world, x)));
            }
        });
    }

    private void check(World world, int x) {
        if (!Bukkit.isOwnedByCurrentRegion(world, x >> 4, 0)
                || Bukkit.isOwnedByCurrentRegion(world, (8192 - x) >> 4, 0)) {
            throw new IllegalStateException("Invalid region ownership");
        }
        var cell = world.getBlockAt(x, 100, 0);
        if (!cell.getType().isAir()) throw new IllegalStateException("Expected a vacant test cell");
        var before = cell.getBlockData();
        try {
            cell.setType(Material.EMERALD_BLOCK, false);
            if (cell.getType() != Material.EMERALD_BLOCK) throw new IllegalStateException("Write not visible");
        } finally {
            cell.setBlockData(before, false);
        }
        if (!cell.getBlockData().equals(before)) throw new IllegalStateException("Restore failed");
        getLogger().info("REGION_VERIFIED x=" + x + " ownership=true restored=true");
    }
}
