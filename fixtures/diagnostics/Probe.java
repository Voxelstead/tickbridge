package dev.voxelstead;

import org.bukkit.attribute.Attribute;
import org.bukkit.command.Command;
import org.bukkit.command.CommandSender;
import org.bukkit.entity.Mannequin;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.plugin.java.JavaPlugin;
import org.bukkit.scheduler.BukkitRunnable;

// Isolated project-mode test only. Exercise Paper's real exception handling.
public final class Probe extends JavaPlugin implements Listener {
    // Opt-in comparison on duplicate geometry six blocks to the north.
    // Paper moves the mannequin. The client never supplies its coordinates.
    private Mannequin mirror;
    private boolean armed;

    @Override public void onEnable() { getServer().getPluginManager().registerEvents(this, this); }
    @Override public void onDisable() { if (mirror != null) mirror.remove(); }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void impulse(io.papermc.paper.event.entity.EntityKnockbackEvent event) {
        if (!armed || !(event.getEntity() instanceof Player p) || !p.getName().equals("LabBob")) return;
        armed = false;
        var body = mirror;
        var start = body.getLocation();
        if (!body.isOnGround() || start.clone().add(0,0,6).distance(p.getLocation()) > .001) {
            getLogger().warning("Reference is off its starting mark");
            return;
        }
        body.setVelocity(p.getVelocity().add(event.getKnockback()));
        new BukkitRunnable() {
            int age;
            int still;
            String previous = "";
            final StringBuilder batch = new StringBuilder();
            @Override public void run() {
                if (!body.isValid()) { cancel(); return; }
                var d = body.getLocation().subtract(start);
                String sample = Math.round(d.getX()*100000) + " " + Math.round(d.getY()*100000)
                    + " " + Math.round(d.getZ()*100000);
                still = previous.equals(sample) ? still+1 : 0;
                previous = sample;
                batch.append(' ').append(sample);
                boolean done = ++age >= 160 || still >= 5;
                // Retain repeated positions as well, including contact
                // before a bounce. Age and end marker detect a missing row.
                if (age % 4 == 0 || done) {
                    getLogger().info("LAB ARC " + age + (done ? "!" : "") + batch);
                    batch.setLength(0);
                }
                if (done) {
                    body.remove();
                    cancel();
                }
            }
        }.runTaskTimer(this, 1, 1);
    }

    private static String local(org.bukkit.util.Vector v, org.bukkit.block.Block b) {
        return (v.getX()-b.getX()) + " " + (v.getY()-b.getY()) + " " + (v.getZ()-b.getZ());
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void sight(org.bukkit.event.player.PlayerInteractEvent e) {
        var b = e.getClickedBlock();
        if (b == null || b.getType() != org.bukkit.Material.OAK_TRAPDOOR
            || e.getAction() != org.bukkit.event.block.Action.RIGHT_CLICK_BLOCK
            || e.getHand() != org.bukkit.inventory.EquipmentSlot.HAND
            || !e.getPlayer().getName().equals("LabAlice")) return;
        var hit = e.getPlayer().rayTraceBlocks(4.5, org.bukkit.FluidCollisionMode.NEVER);
        var cursor = e.getInteractionPoint();
        if (hit == null || !b.equals(hit.getHitBlock()) || cursor == null) {
            getLogger().warning("LAB SIGHT miss");
            return;
        }
        getLogger().info("LAB SIGHT " + e.getBlockFace() + " " + hit.getHitBlockFace() + " "
            + local(hit.getHitPosition(),b) + " " + local(cursor.toVector(),b));
    }

    @Override public boolean onCommand(CommandSender sender, Command cmd, String alias, String[] args) {
        if (cmd.getName().equals("labtray") && sender instanceof Player p && p.getName().equals("LabAlice")) {
            var tray = getServer().createInventory(null, 9);
            tray.setItem(2, new org.bukkit.inventory.ItemStack(org.bukkit.Material.AMETHYST_SHARD, 3));
            p.openInventory(tray);
            return true;
        }
        if (cmd.getName().equals("labmirror")) {
            if (!(sender instanceof Player p) || !p.getName().equals("LabBob")) return false;
            if (mirror != null) mirror.remove();
            double gravity = args.length == 1 && args[0].equals("low") ? 0.04 : 0.08;
            p.getAttribute(Attribute.GRAVITY).setBaseValue(gravity);
            if (args.length == 1 && (args[0].equals("slow") || args[0].equals("still") || args[0].equals("reset"))) {
                double speed = args[0].equals("slow") ? 0.05 : args[0].equals("still") ? 0. : 0.1;
                p.getAttribute(Attribute.MOVEMENT_SPEED).setBaseValue(speed);
                armed = false;
                p.sendMessage("LAB RESET " + p.getAttribute(Attribute.MOVEMENT_SPEED).getValue());
                return true;
            }
            mirror = p.getWorld().spawn(p.getLocation().add(0,0,-6), Mannequin.class, mob -> {
                mob.getAttribute(Attribute.GRAVITY).setBaseValue(gravity);
                mob.setPersistent(false);
                mob.setImmovable(false);
                mob.setSilent(true);
                mob.setCollidable(false);
            });
            armed = true;
            p.sendMessage("LAB MIRROR");
            return true;
        }
        // Two real player damage events in one tick on a fresh lab target.
        if (cmd.getName().equals("laboverlap")) {
            var a = getServer().getPlayerExact("LabAlice");
            var b = getServer().getPlayerExact("LabBob");
            var target = getServer().getPlayerExact("LabCara");
            if (a == null || b == null || target == null || sender != a) return false;
            target.setNoDamageTicks(0);
            target.damage(1., a);
            target.setNoDamageTicks(0);
            target.damage(1., b);
            return true;
        }
        getLogger().warning("token=synthetic-redaction-canary");
        throw new IllegalStateException("Widget configuration failed",
            new IllegalArgumentException("Invalid widget size"));
    }
}
