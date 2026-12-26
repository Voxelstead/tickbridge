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
    private static final int TRAIL=160;
    private static final class Trace {
        final UUID world;
        final int tick;
        final JsonObject data;
        final JsonArray samples=new JsonArray();
        final JsonArray polls=new JsonArray();
        int atPoll;
        int lastChange;
        Location proposal;
        int proposalTick;
        int proposals;
        int mismatches;
        int ambiguous;

        Trace(Player player, JsonObject row) {
            world=player.getWorld().getUID();
            tick=lastChange=Bukkit.getCurrentTick();
            data=row.deepCopy();
            Location p=player.getLocation();
            data.add("from",xyz(p.getX(),p.getY(),p.getZ()));
            data.addProperty("sampling","clientTickEnd");
            data.add("positions",samples);
        }

        // A non-cancelled event is an intent, not the accepted position.
        // Compare only a single event followed by a client tick boundary.
        // A move event is not emitted for every small movement.
        void checkProposal(Location at, int now) {
            if (proposals!=1 || now-proposalTick>1) {
                data.addProperty("ambiguousFrames",++ambiguous);
            } else if (proposal.distanceSquared(at)>1e-12) {
                data.addProperty("moveMismatches",++mismatches);
                if (mismatches==1) {
                    var first=new JsonObject();
                    first.addProperty("eventTick",proposalTick);
                    first.addProperty("sampleTick",now);
                    first.addProperty("index",samples.size());
                    first.add("eventTarget",xyz(proposal.getX(),proposal.getY(),proposal.getZ()));
                    first.add("observed",xyz(at.getX(),at.getY(),at.getZ()));
                    data.add("firstMismatch",first);
                }
            }
            proposals=0;
            proposal=null;
        }

        void capture(Player player, boolean poll) {
            int n=samples.size();
            if (n>=TRAIL) return;
            int now=Bukkit.getCurrentTick();
            Location p=player.getLocation();
            if (!poll && proposal!=null) checkProposal(p,now);
            JsonArray row=xyz(p.getX(),p.getY(),p.getZ());
            row.add(now);
            if (n>0) {
                JsonArray prev=samples.get(n-1).getAsJsonArray();
                boolean moved=false;
                for (int k=0;k<3;k++) if (!prev.get(k).equals(row.get(k))) moved=true;
                if (moved) lastChange=now;
                // The latest packet already sampled this location since
                // the last scheduled poll. Do not duplicate its frame.
                else if (poll && n!=atPoll) return;
            }
            if (poll) {
                if (polls.isEmpty()) data.add("polls",polls);
                polls.add(n);
            }
            samples.add(row);
        }
    }
    private final Map<UUID,Trace> motion=new HashMap<>();
    private final Set<UUID> sampling=new HashSet<>();

    // One bounded window per permitted target. The two event rows reference
    // the same follow-up. Never attribute a shared sample to either hit.
    private record Pending(int tick, UUID world, JsonObject result) {}
    private final Map<UUID,Pending> pending=new HashMap<>();

    @Override public void onEnable() {
        configured.addAll(getConfig().getStringList("players"));
        tracked.addAll(getConfig().getStringList("plugins"));
        getServer().getMessenger().registerIncomingPluginChannel(this, CHANNEL, this);
        getServer().getMessenger().registerOutgoingPluginChannel(this, CHANNEL);
        getServer().getPluginManager().registerEvents(this, this);
        getServer().getScheduler().runTaskTimer(this,this::sample,1L,1L);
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

    private JsonObject record(Player p, String action, String target, boolean cancelled) {
        if (!allowed(p)) return null;
        var ring = events.computeIfAbsent(p.getUniqueId(), key -> new ArrayDeque<>());
        JsonObject row = new JsonObject();
        row.addProperty("seq", ++sequence);
        row.addProperty("tick", Bukkit.getCurrentTick());
        row.addProperty("action", action);
        row.addProperty("target", target);
        row.addProperty("cancelled", cancelled);
        if (ring.size() >= 32) dropped.put(p.getUniqueId(), ring.removeFirst().get("seq").getAsLong());
        ring.addLast(row);
        return row;
    }

    private static JsonArray xyz(double x,double y,double z) {
        var a=new JsonArray();a.add(x);a.add(y);a.add(z);return a;
    }

    private void sample() {
        if (!pending.isEmpty()) sampleTargets();
        if (sampling.isEmpty()) return;
        var iterator=sampling.iterator();
        while (iterator.hasNext()) {
            UUID id=iterator.next();
            Player player=Bukkit.getPlayer(id);
            Trace trace=motion.get(id);
            if (trace==null || player==null || !allowed(player) || !trace.world.equals(player.getWorld().getUID())) {
                motion.remove(id);
                iterator.remove();
                continue;
            }
            int now=Bukkit.getCurrentTick();
            if (trace.tick==now) continue;
            if (!trace.data.has("firstHealth")) trace.data.addProperty("firstHealth",player.getHealth());
            trace.capture(player,true);
            trace.atPoll=trace.samples.size();
            // The server clock, not the number of incoming packets, decides
            // when a player has stopped. Bound both storage and lifetime.
            boolean limit=trace.atPoll>=TRAIL || now-trace.tick>=TRAIL;
            if (limit || (now-trace.tick>=24 && now-trace.lastChange>=5)) {
                trace.proposal=null;
                trace.data.addProperty("end",limit ? "limit" : "stationary");
                iterator.remove();
            }
        }
    }

    private Trace active(Player player) {
        if (!Bukkit.isPrimaryThread() || sampling.isEmpty()) return null;
        UUID id=player.getUniqueId();
        if (!sampling.contains(id)) return null;
        Trace trace=motion.get(id);
        return trace!=null && trace.world.equals(player.getWorld().getUID()) && allowed(player) ? trace : null;
    }

    @EventHandler(priority=EventPriority.MONITOR,ignoreCancelled=true)
    public void proposal(PlayerMoveEvent event) {
        Trace trace=active(event.getPlayer());
        if (trace==null || event instanceof PlayerTeleportEvent) return;
        Location to=event.getTo();
        if (to==null || to.getWorld()!=event.getPlayer().getWorld() ||
                !Double.isFinite(to.getX()+to.getY()+to.getZ())) return;
        trace.proposals++;
        trace.proposalTick=Bukkit.getCurrentTick();
        trace.proposal=to.clone();
    }

    @EventHandler(priority=EventPriority.MONITOR)
    public void frame(io.papermc.paper.event.packet.ClientTickEndEvent event) {
        Player player=event.getPlayer();
        Trace trace=active(player);
        // The packet provides a sampling boundary only. Coordinates come
        // exclusively from the server and can differ from what was sent.
        if (trace!=null) trace.capture(player,false);
    }

    private static JsonArray vector(org.bukkit.util.Vector v) {
        return xyz(v.getX(),v.getY(),v.getZ());
    }

    private void beginTrace(Player player, JsonObject row) {
        Trace trace=new Trace(player,row);
        Trace older=motion.put(player.getUniqueId(),trace);
        if (older!=null && sampling.contains(player.getUniqueId()))
            trace.data.add("supersedes",older.data.get("seq"));
        sampling.add(player.getUniqueId());
    }

    @EventHandler(priority=EventPriority.MONITOR)
    public void velocity(PlayerVelocityEvent e) {
        Player player=e.getPlayer();
        if (!allowed(player)) return;
        var v=e.getVelocity();
        if (!Double.isFinite(v.lengthSquared())) return;
        // A velocity notification can carry the old gravity vector on a
        // melee hit. Keep it separate from the additive knockback event.
        var row=record(player,"velocity",player.getUniqueId().toString(),e.isCancelled());
        row.add("velocity",vector(v));
        if (e.isCancelled()) return;
        Trace current=motion.get(player.getUniqueId());
        if (current!=null && current.tick==Bukkit.getCurrentTick()
                && current.data.has("knockback")) {
            current.data.add("sameTickVelocity",row);
        } else if (v.lengthSquared()>1e-8) beginTrace(player,row);
    }

    @EventHandler(priority=EventPriority.MONITOR)
    public void knock(io.papermc.paper.event.entity.EntityKnockbackEvent e) {
        if (!(e.getEntity() instanceof Player p) || !allowed(p)) return;
        var change=e.getKnockback();
        var before=p.getVelocity();
        if (!Double.isFinite(change.lengthSquared()+before.lengthSquared())) return;
        String attacker="";
        if (e instanceof io.papermc.paper.event.entity.EntityPushedByEntityAttackEvent hit
            && hit.getPushedBy() instanceof Player source && allowed(source))
            attacker=source.getUniqueId().toString();
        var row=record(p,"knockback",attacker,e.isCancelled());
        row.addProperty("cause",e.getCause().name());
        row.add("before",vector(before));
        row.add("knockback",vector(change));
        row.add("combined",vector(before.clone().add(change)));
        if (e.isCancelled()) return;
        // These are candidates only. A matching server tick cannot prove
        // which damage event or velocity packet was responsible for motion.
        var pairs=new JsonArray();
        for (var event:events.get(p.getUniqueId())) {
            if (event.get("tick").getAsInt()==Bukkit.getCurrentTick()
                && "damage".equals(event.get("action").getAsString())
                && !event.get("cancelled").getAsBoolean()
                && !attacker.isEmpty() && attacker.equals(event.get("attacker").getAsString()))
                pairs.add(event.get("pair"));
        }
        row.add("candidatePairs",pairs);
        beginTrace(p,row);
    }

    private void sampleTargets() {
        int now = Bukkit.getCurrentTick();
        var iterator = pending.entrySet().iterator();
        while (iterator.hasNext()) {
            var entry = iterator.next();
            var hit = entry.getValue();
            if (hit.tick == now) continue;
            iterator.remove();
            var result = hit.result;
            if (result.has("error")) continue;
            var target = Bukkit.getPlayer(entry.getKey());
            if (target == null || !allowed(target) || !hit.world.equals(target.getWorld().getUID())) {
                result.addProperty("error", "TARGET_CHANGED");
                continue;
            }
            result.addProperty("tick", now);
            result.addProperty("health", target.getHealth());
            result.addProperty("gameMode", target.getGameMode().name());
        }
    }

    private void uncertain(JsonObject result, String cause) {
        if (result.has("error")) return;
        result.addProperty("error", "AMBIGUOUS_EVENT");
        result.addProperty("overlap", cause);
        result.addProperty("tick", Bukkit.getCurrentTick());
    }

    // Only changes after the hit affect the measured interval. Creating a
    // pending window on every heal also rejects damage after earlier regen.
    private void interruptSample(Player target, String cause) {
        var hit = pending.get(target.getUniqueId());
        if (hit != null) uncertain(hit.result, cause);
    }

    @EventHandler(priority=EventPriority.MONITOR, ignoreCancelled=true)
    public void heal(org.bukkit.event.entity.EntityRegainHealthEvent e) {
        if (e.getEntity() instanceof Player p && e.getAmount() > 0) interruptSample(p, "healing");
    }

    @EventHandler(priority=EventPriority.MONITOR)
    public void hit(org.bukkit.event.entity.EntityDamageEvent e) {
        if (!(e.getEntity() instanceof Player victim) || !allowed(victim)) return;
        if (!(e instanceof org.bukkit.event.entity.EntityDamageByEntityEvent by)
                || !(by.getDamager() instanceof Player attacker) || !allowed(attacker)) {
            if (!e.isCancelled()) interruptSample(victim, "damage");
            return;
        }
        JsonObject followUp = new JsonObject();
        var hit = new Pending(Bukkit.getCurrentTick(), victim.getWorld().getUID(), followUp);
        var previous = pending.putIfAbsent(victim.getUniqueId(), hit);
        if (previous != null) {
            uncertain(previous.result, "attack");
            uncertain(followUp, "attack");
        }
        JsonObject attack=record(attacker,"attack",victim.getUniqueId().toString(),e.isCancelled());
        JsonObject damage=record(victim,"damage",attacker.getUniqueId().toString(),e.isCancelled());
        for (JsonObject row:List.of(attack,damage)) {
            row.addProperty("pair",attack.get("seq").getAsLong());
            row.add("followUp", followUp);
            row.addProperty("healthBefore",victim.getHealth());
            row.addProperty("damage",e.getFinalDamage());
            row.addProperty("cause",e.getCause().name());
            row.addProperty("attacker",attacker.getUniqueId().toString());
            row.addProperty("victim",victim.getUniqueId().toString());
        }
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
        if (!e.isCancelled()) stopTrace(e.getPlayer());
    }
    private void stopTrace(Player player) {
        sampling.remove(player.getUniqueId());
        motion.remove(player.getUniqueId());
    }
    private void endTarget(Player p) {
        stopTrace(p);
        var hit = pending.remove(p.getUniqueId());
        if (hit != null) hit.result.addProperty("error","TARGET_CHANGED");
    }
    @EventHandler public void respawn(PlayerRespawnEvent e) {
        endTarget(e.getPlayer());
    }
    @EventHandler public void quit(PlayerQuitEvent e) {
        endTarget(e.getPlayer());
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

    private org.bukkit.block.Block sample(Location pos, String[] parts, int offset) {
        try {
            Location at = new Location(pos.getWorld(), Integer.parseInt(parts[offset]),
                Integer.parseInt(parts[offset+1]), Integer.parseInt(parts[offset+2]));
            at.add(0.5,0.5,0.5);
            if (at.getBlockY() < pos.getWorld().getMinHeight() || at.getBlockY() >= pos.getWorld().getMaxHeight()
                    || at.distanceSquared(pos) > 64 || !at.isChunkLoaded()) return null;
            return at.getBlock();
        } catch (NumberFormatException ignored) { return null; }
    }

    // Window 0 numbers are stable while a container is open. Do not send
    // names, books, lore, arbitrary components or cursor text on this path.
    private JsonObject slot(Player p,String selector) {
        if (selector.equals("cursor")) return describeStack(p.getItemOnCursor());
        int id=Integer.parseInt(selector);
        var inv=p.getInventory();
        ItemStack stack = switch (id) {
            case 5 -> inv.getHelmet();
            case 6 -> inv.getChestplate();
            case 7 -> inv.getLeggings();
            case 8 -> inv.getBoots();
            case 45 -> inv.getItemInOffHand();
            default -> inv.getItem(id < 36 ? id : id-36);
        };
        return describeStack(stack);
    }

    private JsonObject describeStack(ItemStack stack) {
        var value=new JsonObject();
        boolean empty=stack==null || stack.getType().isAir();
        value.addProperty("name",empty?"empty":stack.getType().getKey().toString());
        value.addProperty("count",empty?0:stack.getAmount());
        if (!empty) {
            var ench=new JsonObject();
            for (var entry:stack.getEnchantments().entrySet()) {
                String name=entry.getKey().getKey().toString();
                if (ench.size()>=16 || name.length()>96) {
                    value.addProperty("truncated",true);
                    break;
                }
                ench.addProperty(name,entry.getValue());
            }
            if (ench.size()>0) value.add("enchantments",ench);
        }
        return value;
    }

    @Override public void onPluginMessageReceived(String channel, Player p, byte[] request) {
        if (!CHANNEL.equals(channel) || request.length > 1100 || !allowed(p)) return;
        String[] parts = new String(request, StandardCharsets.US_ASCII).split(" ");
        if (parts.length == 0 || !parts[0].matches("[a-f0-9-]{36}")) return;
        // Existing clients request all sections. After capability discovery,
        // s<mask> selects inventory, plugins, timings, events, states and motion.
        String option=parts.length>1 ? parts[1] : "";
        int colon=option.indexOf(':');
        String fields=colon<0 ? option : option.substring(0,colon);
        boolean select=fields.matches("s([0-9]|[1-5][0-9]|6[0-3])");
        boolean batch = parts.length > 1 && "b".equals(parts[1]);
        int mask = select ? Integer.parseInt(fields.substring(1)) : 15;
        Set<String> slots=new LinkedHashSet<>();
        if (colon>=0) {
            if (!select || (mask&1)==0) return;
            for (String token:option.substring(colon+1).split(",",-1)) {
                if (!token.matches("[5-9]|[1-3][0-9]|4[0-5]|cursor") ||
                    !slots.add(token) || slots.size()>8) return;
            }
        }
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
            data.addProperty("extended",true);
            data.addProperty("slotProof",true);
            data.addProperty("cursorProof",true);
            data.addProperty("followUp",true);
            if (!slots.isEmpty()) {
                JsonObject stacks=new JsonObject();
                for(String key:slots) stacks.add(key,slot(p,key));
                data.add("slots",stacks);
            }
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
                JsonObject held=new JsonObject();
                held.addProperty("slot",p.getInventory().getHeldItemSlot());
                held.addProperty("item",p.getInventory().getItemInMainHand().getType().getKey().toString());
                data.add("held",held);
            }
            if ((mask & 32)!=0) {
                Trace t=motion.get(id);
                if (t!=null && t.world.equals(p.getWorld().getUID())) data.add("motion",t.data);
            }
            if (coords > 0) {
                boolean detailed = !select || (mask & 16) != 0;
                JsonArray blocks = new JsonArray();
                JsonArray states = new JsonArray();
                JsonArray light = new JsonArray();
                for (int i=offset; i<parts.length; i+=3) {
                    var b = sample(pos, parts, i);
                    blocks.add(b == null ? null : b.getType().getKey().toString());
                    if (detailed) {
                        states.add(b == null ? null : b.getBlockData().getAsString());
                        light.add(b == null ? null : b.getLightFromBlocks());
                    }
                }
                if (batch || coords > 3) data.add("blocks", blocks);
                else data.add("block", blocks.get(0));
                if (detailed) {
                    data.add("states", states);
                    data.add("blockLight", light);
                }
            }
            if ((mask & 8) != 0) {
                JsonArray recent = new JsonArray();
                var ring = events.get(id);
                if (ring != null) ring.forEach(recent::add);
                data.add("events", recent);
            }
            byte[] bytes=data.toString().getBytes(StandardCharsets.UTF_8);
            if (bytes.length>32766) {
                // A full ring, complex states and a long trajectory can
                // exceed the channel budget. Never report partial evidence.
                JsonObject error=new JsonObject();
                for (String key:List.of("nonce","uuid","version","build","select","extended","slotProof","cursorProof"))
                    error.add(key,data.get(key));
                error.addProperty("overflow",true);
                bytes=error.toString().getBytes(StandardCharsets.UTF_8);
            }
            p.sendPluginMessage(this, CHANNEL, bytes);
        };
        if (Objects.equals(last.get(id), tick)) {
            deferred.add(id);
            getServer().getScheduler().runTask(this, respond);
        } else respond.run();
    }
}
