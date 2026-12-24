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
    private final Set<UUID> deferred = new HashSet<>();
    private final Map<UUID, Long> dropped = new HashMap<>();
    private final String generation = UUID.randomUUID().toString();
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
        if (ring.size() >= 32) dropped.put(p.getUniqueId(), ring.removeFirst().get("seq").getAsLong());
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
        deferred.remove(e.getPlayer().getUniqueId());
        dropped.remove(e.getPlayer().getUniqueId());
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void opened(org.bukkit.event.inventory.InventoryOpenEvent e) {
        if (e.getPlayer() instanceof Player p)
            record(p, "open", e.getInventory().getType().name(), e.isCancelled());
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void closed(org.bukkit.event.inventory.InventoryCloseEvent e) {
        if (e.getPlayer() instanceof Player p)
            record(p, "close", e.getInventory().getType().name(), false);
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void interact(PlayerInteractEvent e) {
        record(e.getPlayer(), "interact", e.getAction().name(),
            e.useInteractedBlock() == Event.Result.DENY && e.useItemInHand() == Event.Result.DENY);
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void command(PlayerCommandPreprocessEvent e) {
        // Exclude command arguments, which may contain secrets.
        String verb = e.getMessage().split(" ", 2)[0];
        record(e.getPlayer(), "command", verb.substring(0, Math.min(64, verb.length())), e.isCancelled());
    }

    private String material(Location pos, String[] parts, int offset) {
        try {
            Location at = new Location(pos.getWorld(), Integer.parseInt(parts[offset]),
                Integer.parseInt(parts[offset+1]), Integer.parseInt(parts[offset+2]));
            if (at.getBlockY() < pos.getWorld().getMinHeight() || at.getBlockY() >= pos.getWorld().getMaxHeight()
                    || at.distanceSquared(pos) > 64 || !at.isChunkLoaded()) return null;
            return at.getBlock().getType().getKey().toString();
        } catch (NumberFormatException ignored) { return null; }
    }

    @Override public void onPluginMessageReceived(String channel, Player p, byte[] request) {
        if (!CHANNEL.equals(channel) || request.length > 1100 || !allowed(p)) return;
        String[] parts = new String(request, StandardCharsets.US_ASCII).split(" ");
        if (parts.length == 0 || !parts[0].matches("[a-f0-9-]{36}")) return;
        // Existing clients request all sections. After capability discovery,
        // s<mask> selects inventory, plugins, timings and events (1/2/4/8).
        boolean select = parts.length > 1 && parts[1].matches("s([0-9]|1[0-5])");
        boolean batch = parts.length > 1 && "b".equals(parts[1]);
        int mask = select ? Integer.parseInt(parts[1].substring(1)) : 15;
        int offset = select || batch ? 2 : 1;
        int coords = parts.length - offset;
        if (coords % 3 != 0 || coords > 96 || (batch && coords == 0)
                || (!select && !batch && coords > 3)) return;
        UUID id = p.getUniqueId();
        int tick = Bukkit.getCurrentTick();
        if (!Bukkit.isPrimaryThread() || deferred.contains(id)) return;
        // Answer on the receiving tick when possible. A second read in the
        // same tick owns one deferred slot instead of being silently dropped.
        Runnable respond = () -> {
            deferred.remove(id);
            if (!p.isOnline() || !allowed(p)) return;
            last.put(id, Bukkit.getCurrentTick());
            JsonObject data = new JsonObject();
            data.addProperty("select", 1);
            data.addProperty("nonce", parts[0]);
            data.addProperty("uuid", id.toString());
            data.addProperty("version", Bukkit.getMinecraftVersion());
            data.addProperty("build", ServerBuildInfo.buildInfo().buildNumber().orElse(-1));
            data.addProperty("tick", Bukkit.getCurrentTick());
            data.addProperty("generation", generation);
            data.addProperty("eventCursor", sequence);
            data.addProperty("droppedThrough", dropped.getOrDefault(id, 0L));
            data.addProperty("world", p.getWorld().getKey().toString());
            data.addProperty("gameMode", p.getGameMode().name());
            data.addProperty("health", p.getHealth());
            if ((mask & 2) != 0) {
                JsonObject plugins = new JsonObject();
                for (String name : tracked) {
                    var plugin = getServer().getPluginManager().getPlugin(name);
                    JsonObject details = new JsonObject();
                    details.addProperty("enabled", plugin != null && plugin.isEnabled());
                    if (plugin != null) details.addProperty("version", plugin.getPluginMeta().getVersion());
                    plugins.add(name, details);
                }
                data.add("plugins", plugins);
            }
            if ((mask & 4) != 0) {
                data.addProperty("online", getServer().getOnlinePlayers().size());
                data.addProperty("tps", Math.min(20.0, Bukkit.getTPS()[0]));
                data.addProperty("mspt", Bukkit.getAverageTickTime());
            }
            Location pos = p.getLocation();
            JsonArray xyz = new JsonArray();
            xyz.add(pos.getX());
            xyz.add(pos.getY());
            xyz.add(pos.getZ());
            data.add("position", xyz);
            data.addProperty("view", p.getOpenInventory().getType().name());
            if ((mask & 1) != 0) {
                JsonObject inventory = new JsonObject();
                for (ItemStack stack : p.getInventory().getStorageContents()) {
                    if (stack == null || stack.getType().isAir()) continue;
                    String key = stack.getType().getKey().toString();
                    int count = inventory.has(key) ? inventory.get(key).getAsInt() : 0;
                    inventory.addProperty(key, count + stack.getAmount());
                }
                data.add("inventory", inventory);
            }
            if (batch || coords > 3) {
                JsonArray blocks = new JsonArray();
                for (int i = offset; i < parts.length; i += 3) blocks.add(material(pos, parts, i));
                data.add("blocks", blocks);
            } else if (coords == 3) {
                data.addProperty("block", material(pos, parts, offset));
            }
            if ((mask & 8) != 0) {
                JsonArray recent = new JsonArray();
                var ring = events.get(id);
                if (ring != null) ring.forEach(recent::add);
                data.add("events", recent);
            }
            p.sendPluginMessage(this, CHANNEL, data.toString().getBytes(StandardCharsets.UTF_8));
        };
        if (Objects.equals(last.get(id), tick)) {
            deferred.add(id);
            getServer().getScheduler().runTask(this, respond);
        } else respond.run();
    }
}
