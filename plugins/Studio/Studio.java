package mcp;

import com.google.gson.JsonObject;
import java.io.*;
import java.util.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.bukkit.*;
import org.bukkit.block.Block;
import org.bukkit.block.Sign;
import org.bukkit.block.Banner;
import org.bukkit.block.TileState;
import org.bukkit.block.Campfire;
import org.bukkit.block.sign.Side;
import io.papermc.paper.block.TileStateInventoryHolder;
import org.bukkit.block.data.BlockData;
import org.bukkit.block.data.Bisected;
import org.bukkit.block.data.Directional;
import org.bukkit.block.data.type.Bed;
import org.bukkit.block.data.type.Door;
import org.bukkit.block.data.type.Stairs;
import org.bukkit.block.data.type.TrapDoor;
import org.bukkit.block.data.type.PitcherCrop;
import org.bukkit.entity.Player;
import org.bukkit.event.*;
import org.bukkit.event.block.*;
import org.bukkit.plugin.java.JavaPlugin;
import org.bukkit.plugin.messaging.PluginMessageListener;
import org.bukkit.util.BoundingBox;

/** Opt-in, single-tick edits in the disposable local overworld only. */
public final class Studio extends JavaPlugin implements PluginMessageListener, Listener {
    private static final String CHANNEL = "tickbridge:studio";
    // v1 readers treat any non-zero opcode as undo. Never send new commands
    // over that channel. Neither channel is registered on public servers.
    private static final String EDIT = "tickbridge:edit";
    private static final int APPLY=0, UNDO=1, REVISE=2, AUDIT=3, CHECK=4, STRICT=8;
    static final int MAX_CELLS=131072, MAX_UNDO=64;
    static final long TTL=java.time.Duration.ofHours(2).toNanos();
    private final Map<UUID,Integer> sequences = new HashMap<>();
    private final LinkedHashMap<String,Edit> history = new LinkedHashMap<>();
    private final Map<Pos,Owned> owned = new HashMap<>();
    private Set<String> names, allowed;
    private SecretKeySpec key;
    private boolean revisions;
    private int historyCells;
    // Record a lower bound for all retained ownership timestamps. A normal
    // request below the TTL never scans the map. This also makes room for
    // batches whose *combined* new ownership crosses the available budget.
    private long oldestClaim=System.nanoTime();

    private void expireClaims() {
        long now=System.nanoTime();
        if (now-oldestClaim<TTL) return;
        oldestClaim=now;
        owned.values().removeIf(o->{
            long age=now-o.stamp.created;
            if (age>=TTL) return true;
            if (age>now-oldestClaim) oldestClaim=o.stamp.created;
            return false;
        });
    }

    record Pos(int x, int y, int z) {
        Block block(World w) {return w.getBlockAt(x,y,z);}
        boolean loaded(World w) {
            return y>=w.getMinHeight() && y<w.getMaxHeight() && w.isChunkLoaded(x>>4,z>>4);
        }
    }
    record Cell(Pos pos, BlockData before, BlockData after) {
        Cell reversed() {return new Cell(pos,after,before);}
    }
    // A logical version is not a block type. Matching geometry after an
    // intervening edit is insufficient for undo, including a removed block.
    record Stamp(UUID owner, UUID world, long created) {
        boolean valid(UUID id, World w) {
            return owner.equals(id) && world.equals(w.getUID()) && System.nanoTime()-created<TTL;
        }
    }
    record Owned(Stamp stamp, BlockData data) {}
    record Change(Cell cell, Owned previous) {}
    record Edit(Stamp stamp, List<Change> changes) {}

    private void forget(Block b) {
        if (b.getWorld().equals(Bukkit.getWorlds().getFirst()))
            owned.remove(new Pos(b.getX(),b.getY(),b.getZ()));
    }
    @EventHandler(priority=EventPriority.MONITOR,ignoreCancelled=true)
    public void broken(BlockBreakEvent e) {forget(e.getBlock());}
    @EventHandler(priority=EventPriority.MONITOR,ignoreCancelled=true)
    public void placed(BlockPlaceEvent e) {
        if (e instanceof BlockMultiPlaceEvent multi)
            multi.getReplacedBlockStates().forEach(s->forget(s.getBlock()));
        else forget(e.getBlock());
    }
    @EventHandler(priority=EventPriority.MONITOR,ignoreCancelled=true)
    public void moved(BlockPistonExtendEvent e) {
        for (Block b:e.getBlocks()) {forget(b); forget(b.getRelative(e.getDirection()));}
    }
    @EventHandler(priority=EventPriority.MONITOR,ignoreCancelled=true)
    public void pulled(BlockPistonRetractEvent e) {
        for (Block b:e.getBlocks()) {forget(b); forget(b.getRelative(e.getDirection()));}
    }
    @EventHandler(priority=EventPriority.MONITOR,ignoreCancelled=true)
    public void changed(org.bukkit.event.entity.EntityChangeBlockEvent e) {forget(e.getBlock());}
    @EventHandler(priority=EventPriority.MONITOR,ignoreCancelled=true)
    public void exploded(org.bukkit.event.entity.EntityExplodeEvent e) {e.blockList().forEach(this::forget);}
    @EventHandler(priority=EventPriority.MONITOR,ignoreCancelled=true)
    public void exploded(BlockExplodeEvent e) {e.blockList().forEach(this::forget);}
    @EventHandler(priority=EventPriority.MONITOR,ignoreCancelled=true)
    public void flowed(BlockFromToEvent e) {forget(e.getToBlock());}
    @EventHandler(priority=EventPriority.MONITOR,ignoreCancelled=true)
    public void faded(BlockFadeEvent e) {forget(e.getBlock());}
    @EventHandler(priority=EventPriority.MONITOR,ignoreCancelled=true)
    public void grew(BlockGrowEvent e) {forget(e.getBlock());}
    @EventHandler(priority=EventPriority.MONITOR,ignoreCancelled=true)
    public void formed(BlockFormEvent e) {forget(e.getBlock());}
    @EventHandler(priority=EventPriority.MONITOR,ignoreCancelled=true)
    public void burned(BlockBurnEvent e) {forget(e.getBlock());}

    private static final class Refusal extends RuntimeException {
        Refusal(String message) { super(message); }
    }
    private static void check(boolean ok, String code) { if (!ok) throw new Refusal(code); }

    @Override public void onEnable() {
        names = Set.copyOf(getConfig().getStringList("players"));
        allowed = Set.copyOf(getConfig().getStringList("blocks"));
        key = new SecretKeySpec(HexFormat.of().parseHex(getConfig().getString("key", "")), "HmacSHA256");
        check(key.getEncoded().length == 32 && !names.isEmpty() && !allowed.isEmpty(), "MISSING_CONFIG");
        if (getConfig().getBoolean("static-plot"))
            check(Bukkit.getWorlds().getFirst().setGameRule(GameRules.RANDOM_TICK_SPEED,0),"STATIC_PLOT_FAILED");
        revisions=getConfig().getBoolean("owned-revisions") && getConfig().getBoolean("static-plot");
        if (revisions) {
            String previous = System.getenv("TICKBRIDGE_STUDIO_PREVIOUS");
            if (previous != null) {
                try {
                    Transfer transfer = Transfer.load(getDataFolder().toPath(), UUID.fromString(previous),
                        key, Bukkit.getWorlds().getFirst().getUID());
                    owned.putAll(transfer.owned);
                    oldestClaim=System.nanoTime()-TTL;
                    history.putAll(transfer.history);
                    historyCells = transfer.historyCells;
                    sequences.putAll(transfer.sequences);
                } catch (IOException | GeneralSecurityException e) {
                    throw new IllegalStateException("STUDIO_TRANSFER_INVALID", e);
                }
            }
            getServer().getPluginManager().registerEvents(this,this);
            getServer().getMessenger().registerIncomingPluginChannel(this,EDIT,this);
            getServer().getMessenger().registerOutgoingPluginChannel(this,EDIT);
        }
        getServer().getMessenger().registerIncomingPluginChannel(this, CHANNEL, this);
        getServer().getMessenger().registerOutgoingPluginChannel(this, CHANNEL);
        if (revisions && System.getenv("TICKBRIDGE_STUDIO_PREVIOUS") != null)
            getLogger().info("STUDIO_TRANSFER_READY");
    }

    @Override public void onDisable() {
        String session = System.getenv("TICKBRIDGE_STUDIO_SESSION");
        if (revisions && session != null) {
            try {
                Transfer.saveIfRequested(getDataFolder().toPath(), UUID.fromString(session), key,
                    Bukkit.getWorlds().getFirst().getUID(), owned, history, sequences);
            } catch (IOException | GeneralSecurityException | RuntimeException e) {
                getLogger().severe("STUDIO_TRANSFER_FAILED");
            }
        }
        // No subsequent enable may reuse a previous in-memory proof.
        owned.clear();
        history.clear();
        historyCells=0;
        sequences.clear();
    }

    private boolean signed(byte[] message) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(key);
            mac.update(message,32,message.length-32);
            return MessageDigest.isEqual(Arrays.copyOf(message,32),mac.doFinal());
        } catch (GeneralSecurityException ignored) { return false; }
    }

    @Override public void onPluginMessageReceived(String channel, Player player, byte[] request) {
        if (!(channel.equals(CHANNEL) || (revisions && channel.equals(EDIT))) || request.length < 145 || request.length > 32766 ||
                !names.contains(player.getName()) || !signed(request)) return;
        try {
            DataInputStream in = new DataInputStream(new ByteArrayInputStream(request,32,request.length-32));
            int seq = in.readInt();
            UUID id = player.getUniqueId();
            if (!id.toString().equals(ascii(in,36)) || seq <= sequences.getOrDefault(id,0)) return;
            sequences.put(id,seq);
            String nonce = ascii(in,36), ref = ascii(in,36);
            int flags = in.readUnsignedByte();
            if (flags>1 && !channel.equals(EDIT)) return;
            getServer().getScheduler().runTask(this, () -> {
                if (!player.isOnline()) return;
                JsonObject reply = new JsonObject();
                reply.addProperty("nonce",nonce);
                reply.addProperty("uuid",id.toString());
                reply.addProperty("tick",Bukkit.getCurrentTick());
                long start = System.nanoTime();
                try {
                    execute(player,in,ref,flags,reply);
                } catch (Refusal e) {
                    reply.addProperty("error",e.getMessage());
                } catch (IOException | RuntimeException e) {
                    reply.addProperty("error","INVALID_STUDIO_REQUEST");
                }
                reply.addProperty("serverMicros",(System.nanoTime()-start)/1000);
                player.sendPluginMessage(this,channel,reply.toString().getBytes(StandardCharsets.UTF_8));
            });
        } catch (IOException ignored) { }
    }

    private static String ascii(DataInputStream in, int n) throws IOException {
        byte[] bytes = in.readNBytes(n);
        if (bytes.length != n) throw new EOFException();
        return new String(bytes,StandardCharsets.US_ASCII);
    }

    private List<Cell> read(DataInputStream in, int mode) throws IOException {
        int x=in.readInt(), y=in.readInt(), z=in.readInt();
        int n=in.readUnsignedShort(), types=in.readUnsignedByte();
        check(n>=1 && n<=4096 && types>=1 && types<=96,"STUDIO_LIMIT");
        List<BlockData> states=new ArrayList<>(types);
        for (int i=0;i<types;i++) {
            String text=ascii(in,in.readUnsignedByte());
            BlockData state=Bukkit.createBlockData("minecraft:"+text);
            String name=state.getMaterial().getKey().getKey();
            String full=state.getAsString();
            check((allowed.contains(name) || text.equals("air"))
                && !full.contains("waterlogged=true") && !full.contains("type=double"),"UNSUPPORTED_MATERIAL");
            states.add(state);
        }
        BlockData air=Material.AIR.createBlockData();
        List<Cell> cells=new ArrayList<>(n);
        Set<Integer> seen=new HashSet<>();
        for (int i=0;i<n;i++) {
            int dx=in.readUnsignedByte(), dy=in.readUnsignedByte(), dz=in.readUnsignedByte(), code=in.readUnsignedByte();
            check(dx<64 && dy<64 && dz<64 && seen.add(dx+64*dz+4096*dy),"INVALID_CELL");
            check(mode==APPLY || code<128,"INVALID_CELL");
            BlockData target=states.get(code&127);
            // Empty cells can guard a doorway or passage in a placement.
            // APPLY has no removal operation, and must read air back.
            if (mode==APPLY && target.getMaterial()==Material.AIR) check(code>=128,"INVALID_CELL");
            BlockData prior=mode==REVISE?states.get(in.readUnsignedByte()):mode==AUDIT || code>=128?target:air;
            cells.add(new Cell(new Pos(Math.addExact(x,dx),Math.addExact(y,dy),Math.addExact(z,dz)),prior,target));
        }
        return cells;
    }

    private static boolean same(Block block, BlockData data) {
        // CraftBlockData equality compares the entire state, including every property.
        return block.getBlockData().equals(data);
    }

    // A block state ID alone cannot detect an item deposit or edited sign.
    private static boolean untouched(Block block) {
        if (!(block.getState() instanceof TileState tile)) return true;
        if (!tile.getPersistentDataContainer().isEmpty()) return false;
        if (tile instanceof Nameable named && named.customName()!=null) return false;
        if (tile instanceof org.bukkit.loot.Lootable loot && loot.getLootTable()!=null) return false;
        if (tile instanceof TileStateInventoryHolder holder && !holder.getSnapshotInventory().isEmpty()) return false;
        if (tile instanceof org.bukkit.inventory.InventoryHolder holder && !holder.getInventory().isEmpty()) return false;
        if (tile instanceof org.bukkit.block.Jukebox box && box.hasRecord()) return false;
        if (tile instanceof org.bukkit.block.Beehive hive && hive.getEntityCount()!=0) return false;
        if (tile instanceof org.bukkit.block.Skull skull && skull.getProfile()!=null) return false;
        if (tile instanceof Banner banner && banner.numberOfPatterns()!=0) return false;
        if (tile instanceof Campfire fire) {
            for (int i=0;i<fire.getSize();i++) if (fire.getItem(i)!=null) return false;
        }
        if (tile instanceof Sign sign) {
            if (sign.isWaxed()) return false;
            for (Side side:Side.values()) {
                var face=sign.getSide(side);
                if (face.isGlowingText() || face.getColor()!=DyeColor.BLACK ||
                    face.lines().stream().anyMatch(line->!line.equals(net.kyori.adventure.text.Component.empty()))) return false;
            }
        }
        return true;
    }

    private static void location(JsonObject reply, Pos p) {
        reply.addProperty("x",p.x);
        reply.addProperty("y",p.y);
        reply.addProperty("z",p.z);
    }

    private static final int[][] SIDES={{0,1,0},{0,-1,0},{1,0,0},{-1,0,0},{0,0,1},{0,0,-1}};

    // canSurvive alone is not a two-cell invariant. A missing other
    // half can remain until a future neighbour update, especially when
    // block data is installed with physics disabled.
    private static boolean paired(World w,Pos p,BlockData a) {
        if (a instanceof Bed first) {
            var direction=first.getFacing();
            int s=first.getPart()==Bed.Part.FOOT?1:-1;
            var q=new Pos(p.x+s*direction.getModX(),p.y,p.z+s*direction.getModZ());
            if (!q.loaded(w)) return false;
            BlockData b=q.block(w).getBlockData();
            return b.getMaterial()==a.getMaterial() && b instanceof Bed second
                && first.getPart()!=second.getPart() && direction==second.getFacing();
        }
        if (!(a instanceof Bisected first) || a instanceof Stairs || a instanceof TrapDoor
            || a instanceof PitcherCrop crop && crop.getAge()<3) return true;
        var q=new Pos(p.x,p.y+(first.getHalf()==Bisected.Half.TOP?-1:1),p.z);
        if (!q.loaded(w)) return false;
        BlockData b=q.block(w).getBlockData();
        if (a.getMaterial()!=b.getMaterial() || !(b instanceof Bisected second)
            || first.getHalf()==second.getHalf()) return false;
        if (a instanceof Directional d && (!(b instanceof Directional mate) || d.getFacing()!=mate.getFacing())) return false;
        if (a instanceof Door d && b instanceof Door mate)
            return d.getHinge()==mate.getHinge() && d.isOpen()==mate.isOpen() && d.isPowered()==mate.isPowered();
        if (a instanceof PitcherCrop crop && b instanceof PitcherCrop mate) return crop.getAge()==mate.getAge();
        return true;
    }

    // isSupported checks survival, not a scheduled fall. Hanging spikes
    // are Fallable too, but have their own directional survival rules.
    private static boolean held(World w,Pos p,Material type) {
        if (!type.hasGravity() || type==Material.POINTED_DRIPSTONE || type.name().equals("SULFUR_SPIKE"))
            return true;
        if (p.y==w.getMinHeight()) return false;
        Block below=w.getBlockAt(p.x,p.y-1,p.z);
        return !(below.isEmpty() || below.isLiquid() || below.isReplaceable() || Tag.FIRE.isTagged(below.getType()));
    }

    // Never ask the world for a missing neighbour. Support is a property
    // of an installed shape in a world, not a prediction about future ticks.
    private static int support(World world, Pos p) {
        if (!p.loaded(world)) return -1;
        Block block=p.block(world);
        if (block.isEmpty()) return 1;
        for (int[] d:SIDES) {
            if (!world.isChunkLoaded((p.x+d[0])>>4,(p.z+d[2])>>4)) return -1;
        }
        BlockData state=block.getBlockData();
        return state.isSupported(block) && paired(world,p,state) && held(world,p,state.getMaterial())?1:0;
    }

    private static boolean audit(World world, List<Cell> cells, Set<Pos> neighbours, JsonObject reply) {
        int weak=0, unknown=0;
        var samples=new com.google.gson.JsonArray();
        for (Cell c:cells) {
            int value=support(world,c.pos);
            if (value==1) continue;
            if (value==0) weak++; else unknown++;
            if (samples.size()<8) {
                JsonObject sample=new JsonObject();
                location(sample,c.pos);
                sample.addProperty("state",c.after.getAsString());
                sample.addProperty("supported",value==0?"no":"unknown");
                samples.add(sample);
            }
        }
        int damaged=0;
        for (Pos p:neighbours) {
            if (support(world,p)==1) continue;
            damaged++;
            if (samples.size()<8) {
                JsonObject sample=new JsonObject();
                location(sample,p);
                sample.addProperty("neighbour",true);
                samples.add(sample);
            }
        }
        reply.addProperty("unsupported",weak);
        reply.addProperty("unknown",unknown);
        reply.addProperty("neighbours",neighbours.size());
        reply.addProperty("newlyUnsupported",damaged);
        if (!samples.isEmpty()) reply.add("samples",samples);
        return weak+unknown+damaged==0;
    }

    private Set<Pos> neighbours(World world, List<Change> changes) {
        Set<Pos> around=new HashSet<>();
        for (Change c:changes) {
            Pos p=c.cell.pos;
            for (int[] d:SIDES) {
                Pos other=new Pos(p.x+d[0],p.y+d[1],p.z+d[2]);
                if (other.y>=world.getMinHeight() && other.y<world.getMaxHeight()) around.add(other);
                // Hydration beside the root and a chorus branch's adjacent
                // base also affect the plant one cell up and one across.
                if (d[1]==0 && p.y+1<world.getMaxHeight() && other.loaded(world)) {
                    Pos higher=new Pos(other.x,p.y+1,other.z);
                    Material type=higher.block(world).getType();
                    if (type==Material.SUGAR_CANE || type==Material.CHORUS_PLANT) around.add(higher);
                }
            }
        }
        for (Change c:changes) around.remove(c.cell.pos);
        around.removeIf(p->{
            int ok=support(world,p);
            check(ok>=0,"UNKNOWN_NEIGHBOUR");
            return ok==0 || p.block(world).isEmpty();
        });
        return around;
    }

    private void execute(Player player, DataInputStream in, String ref, int flags, JsonObject reply) throws IOException {
        int mode=flags&3;
        boolean undo=mode==UNDO, test=(flags&CHECK)!=0, strict=(flags&STRICT)!=0;
        check(flags<16 && (revisions || flags<=1) && !(strict && test),"INVALID_OPERATION");
        UUID id=player.getUniqueId();
        World world=player.getWorld();
        check(world.equals(Bukkit.getWorlds().getFirst()) && world.getEnvironment()==World.Environment.NORMAL,"WRONG_WORLD");
        Edit prior=history.get(ref);
        List<Cell> cells;
        if (undo) {
            check(prior!=null && prior.stamp.valid(id,world),"NO_UNDO");
            cells=prior.changes.stream().map(c->c.cell.reversed()).toList();
        } else cells=read(in,mode);
        check(in.available()==0,"INVALID_LENGTH");
        List<Change> changes=new ArrayList<>();
        Location p=player.getLocation();
        List<BoundingBox> players=world.getPlayers().stream().map(Player::getBoundingBox).toList();
        if (revisions) expireClaims();
        int additions=0;
        for (Cell c:cells) {
            Pos at=c.pos;
            location(reply,at);
            check(Math.abs((long)at.x-p.getBlockX())<=48 && Math.abs((long)at.y-p.getBlockY())<=48 &&
                Math.abs((long)at.z-p.getBlockZ())<=48 && at.loaded(world),"STUDIO_RANGE");
            Block block=at.block(world);
            check(same(block,c.before),"STALE_EDIT");
            if (c.before.equals(c.after)) continue;
            Owned current=owned.get(at);
            if (revisions && (undo || c.before.getMaterial()!=Material.AIR)) {
                check(current!=null && current.stamp.valid(id,world) && current.data.equals(c.before)
                    && (!undo || current.stamp==prior.stamp),"NOT_OWNED");
                if (!undo) check(!(block.getState() instanceof TileState),"PROTECTED_DECORATION");
            }
            if (undo) check(untouched(block),"MODIFIED_DECORATION");
            BoundingBox cell=new BoundingBox(at.x,at.y,at.z,at.x+1,at.y+1,at.z+1);
            for (BoundingBox box:players) check(!box.overlaps(cell),"PLAYER_IN_CELL");
            if (current==null) additions++;
            // Never revive someone else's tombstone or a stale receipt.
            changes.add(new Change(c,current!=null && current.stamp.valid(id,world)
                && current.data.equals(c.before)?current:null));
        }
        reply.remove("x");reply.remove("y");reply.remove("z");
        if (revisions && !undo && mode!=AUDIT) {
            if (test) {
                reply.addProperty("newClaims",additions);
                reply.addProperty("freeClaims",MAX_CELLS-owned.size());
            }
            check(owned.size()+additions<=MAX_CELLS,"REVISION_BUDGET");
        }
        if (mode==AUDIT) {
            audit(world,cells,Set.of(),reply);
        } else if (strict && changes.isEmpty()) {
            check(audit(world,cells,Set.of(),reply),"UNSUPPORTED_STRUCTURE");
        } else if (!changes.isEmpty()) {
            if (!undo) check(prior==null,"STALE_EDIT");
            if (!test) {
                mutate(world,cells,changes,strict,reply);
                record(id,world,ref,changes,undo?prior:null,reply);
            }
        }
        reply.addProperty("changed",test?0:changes.size());
        if (test) reply.addProperty("wouldChange",changes.size());
        reply.addProperty("verified",cells.size());
        reply.addProperty("undoable",history.containsKey(ref) && history.get(ref).stamp.valid(id,world));
    }

    private void mutate(World world,List<Cell> cells,List<Change> changes,boolean strict,JsonObject reply) {
        Set<Pos> around=strict?neighbours(world,changes):Set.of();
        int attempted=0;
        try {
            for (Change change:changes) {
                Cell c=change.cell;
                attempted++;
                c.pos.block(world).setBlockData(c.after,false);
            }
            for (Cell c:cells) check(same(c.pos.block(world),c.after),"VERIFY_FAILED");
            if (strict) check(audit(world,cells,around,reply),"UNSUPPORTED_STRUCTURE");
        } catch (RuntimeException failure) {
            boolean restored=true;
            for (int i=attempted-1;i>=0;i--) {
                Cell c=changes.get(i).cell;
                try {
                    Block block=c.pos.block(world);
                    if (same(block,c.after)) block.setBlockData(c.before,false);
                    restored &= same(block,c.before);
                } catch (RuntimeException e) { restored=false; }
            }
            if (!restored) for (Change c:changes) owned.remove(c.cell.pos);
            reply.addProperty("rollback",restored);
            throw new Refusal(!restored?"PARTIAL_EDIT":
                "UNSUPPORTED_STRUCTURE".equals(failure.getMessage())?"UNSUPPORTED_STRUCTURE":"EDIT_ROLLED_BACK");
        }
    }

    private void record(UUID id, World w, String ref, List<Change> changes, Edit undo, JsonObject reply) {
        if (undo!=null) {
            history.remove(ref);
            historyCells-=undo.changes.size();
            if (revisions) for (Change c:undo.changes) {
                if (c.previous==null || !c.previous.stamp.valid(id,w)) owned.remove(c.cell.pos);
                else {
                    if (c.previous.stamp.created-oldestClaim<0) oldestClaim=c.previous.stamp.created;
                    owned.put(c.cell.pos,c.previous);
                }
            }
            return;
        }
        // Keep v1's single active edit. Extended labs keep a bounded
        // change history independent of the client's survey cache.
        if (!revisions) history.values().removeIf(e->{
            if (!e.stamp.owner.equals(id)) return false;
            historyCells-=e.changes.size();
            return true;
        });
        if (history.size()>=MAX_UNDO || historyCells+changes.size()>MAX_CELLS) {
            var evicted=new com.google.gson.JsonArray();
            do {
                var old=history.pollFirstEntry();
                historyCells-=old.getValue().changes.size();
                evicted.add(old.getKey());
            } while (history.size()>=MAX_UNDO || historyCells+changes.size()>MAX_CELLS);
            if (revisions) reply.add("evicted",evicted);
        }
        Stamp stamp=new Stamp(id,w.getUID(),System.nanoTime());
        if (revisions) for (Change c:changes) owned.put(c.cell.pos,new Owned(stamp,c.cell.after));
        history.put(ref,new Edit(stamp,List.copyOf(changes)));
        historyCells+=changes.size();
    }
}
