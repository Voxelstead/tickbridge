package mcp;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.bukkit.Bukkit;
import org.bukkit.Location;
import org.bukkit.entity.Player;
import org.bukkit.event.*;
import org.bukkit.event.block.*;
import org.bukkit.event.inventory.InventoryClickEvent;
import org.bukkit.event.player.*;
import org.bukkit.inventory.ItemStack;
import org.bukkit.plugin.java.JavaPlugin;
import org.bukkit.plugin.messaging.PluginMessageListener;
import io.papermc.paper.ServerBuildInfo;

/** Read-only, per-player observations. Every world read is on the Paper thread. */
public final class Observer extends JavaPlugin implements Listener, PluginMessageListener {
    static final String CHANNEL = "agentlab:inspect";
    private final Map<UUID, ArrayDeque<JsonObject>> events = new HashMap<>();
    private final Map<UUID, Integer> last = new HashMap<>();
    private final Set<String> configured = new HashSet<>();
    private final Set<String> tracked = new LinkedHashSet<>();
    private long sequence;

    @Override public void onEnable() {
        configured.addAll(getConfig().getStringList("players"));
        tracked.addAll(getConfig().getStringList("plugins"));
        getServer().getMessenger().registerIncomingPluginChannel(this, CHANNEL, this);
        getServer().getMessenger().registerOutgoingPluginChannel(this, CHANNEL);
        getServer().getPluginManager().registerEvents(this, this);
        getLogger().info("OBSERVER_READY " + Bukkit.getMinecraftVersion());
        getServer().getScheduler().runTask(this, () -> {
            List<String> missing = tracked.stream()
                .filter(name -> !getServer().getPluginManager().isPluginEnabled(name)).toList();
            if (missing.isEmpty()) getLogger().info("PROJECT_READY");
            else getLogger().severe("Inactive plugins " + missing);
        });
    }

    private boolean allowed(Player player) {
        return configured.contains(player.getName()) || player.hasPermission("mcp.observe");
    }

    private void record(Player p, String action, String target, boolean cancelled) {
        if (!allowed(p)) return;
        var ring = events.computeIfAbsent(p.getUniqueId(), key -> new ArrayDeque<>());
        JsonObject row = new JsonObject();
        row.addProperty("seq", ++sequence);
        row.addProperty("tick", Bukkit.getCurrentTick());
        row.addProperty("action", action);
        row.addProperty("target", target);
        row.addProperty("cancelled", cancelled);
        if (ring.size() >= 16) ring.removeFirst();
        ring.addLast(row);
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void click(InventoryClickEvent e) {
        if (e.getWhoClicked() instanceof Player p)
            record(p, "click", e.getRawSlot() + ":" + e.getClick().name(), e.isCancelled());
    }
    @EventHandler(priority = EventPriority.MONITOR)
    public void place(BlockPlaceEvent e) {
        record(e.getPlayer(), "place", e.getBlockPlaced().getType().getKey().toString(), e.isCancelled());
    }
    @EventHandler(priority = EventPriority.MONITOR)
    public void dig(BlockBreakEvent e) {
        record(e.getPlayer(), "dig", e.getBlock().getType().getKey().toString(), e.isCancelled());
    }
    @EventHandler(priority = EventPriority.MONITOR)
    public void teleport(PlayerTeleportEvent e) {
        record(e.getPlayer(), "teleport", e.getCause().name(), e.isCancelled());
    }
    @EventHandler public void quit(PlayerQuitEvent e) {
        events.remove(e.getPlayer().getUniqueId());
        last.remove(e.getPlayer().getUniqueId());
    }

    @Override public void onPluginMessageReceived(String channel, Player p, byte[] request) {
        if (!CHANNEL.equals(channel) || request.length > 100 || !allowed(p)) return;
        String[] parts = new String(request, StandardCharsets.US_ASCII).split(" ");
        if ((parts.length != 1 && parts.length != 4) || !parts[0].matches("[a-f0-9-]{36}")) return;
        UUID id = p.getUniqueId();
        int tick = Bukkit.getCurrentTick();
        if (Objects.equals(last.get(id), tick)) return;
        last.put(id, tick);
        getServer().getScheduler().runTask(this, () -> {
            if (!p.isOnline() || !allowed(p)) return;
            JsonObject data = new JsonObject();
            data.addProperty("nonce", parts[0]);
            data.addProperty("uuid", id.toString());
            data.addProperty("version", Bukkit.getMinecraftVersion());
            data.addProperty("build", ServerBuildInfo.buildInfo().buildNumber().orElse(-1));
            data.addProperty("tick", Bukkit.getCurrentTick());
            data.addProperty("world", p.getWorld().getKey().toString());
            data.addProperty("gameMode", p.getGameMode().name());
            data.addProperty("health", p.getHealth());
            data.addProperty("online", getServer().getOnlinePlayers().size());
            JsonObject plugins = new JsonObject();
            for (String name : tracked) {
                var plugin = getServer().getPluginManager().getPlugin(name);
                JsonObject details = new JsonObject();
                details.addProperty("enabled", plugin != null && plugin.isEnabled());
                if (plugin != null) details.addProperty("version", plugin.getPluginMeta().getVersion());
                plugins.add(name, details);
            }
            data.add("plugins", plugins);
            data.addProperty("tps", Math.min(20.0, Bukkit.getTPS()[0]));
            data.addProperty("mspt", Bukkit.getAverageTickTime());
            Location pos = p.getLocation();
            JsonArray xyz = new JsonArray();
            xyz.add(pos.getX());
            xyz.add(pos.getY());
            xyz.add(pos.getZ());
            data.add("position", xyz);
            data.addProperty("view", p.getOpenInventory().getType().name());
            JsonObject inventory = new JsonObject();
            for (ItemStack stack : p.getInventory().getStorageContents()) {
                if (stack == null || stack.getType().isAir()) continue;
                String key = stack.getType().getKey().toString();
                int count = inventory.has(key) ? inventory.get(key).getAsInt() : 0;
                inventory.addProperty(key, count + stack.getAmount());
            }
            data.add("inventory", inventory);
            if (parts.length == 4) {
                try {
                    Location requested = new Location(p.getWorld(), Integer.parseInt(parts[1]),
                        Integer.parseInt(parts[2]), Integer.parseInt(parts[3]));
                    if (requested.distanceSquared(pos) <= 64 && requested.isChunkLoaded()) {
                        data.addProperty("block", requested.getBlock().getType().getKey().toString());
                    }
                } catch (NumberFormatException ignored) { return; }
            }
            JsonArray recent = new JsonArray();
            events.getOrDefault(id, new ArrayDeque<>()).forEach(recent::add);
            data.add("events", recent);
            p.sendPluginMessage(this, CHANNEL, data.toString().getBytes(StandardCharsets.UTF_8));
        });
    }
}
