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
import org.bukkit.entity.Player;
import org.bukkit.plugin.java.JavaPlugin;
import org.bukkit.plugin.messaging.PluginMessageListener;
import org.bukkit.util.BoundingBox;

/** Opt-in, single-tick edits in the disposable local overworld only. */
public final class Studio extends JavaPlugin implements PluginMessageListener {
    private static final String CHANNEL = "tickbridge:studio";
    private final Map<UUID,Integer> sequences = new HashMap<>();
    private final Map<UUID,Edit> history = new HashMap<>();
    private Set<String> names, allowed;
    private SecretKeySpec key;
    private record Cell(int x, int y, int z, BlockData state, boolean existing) {}
    private record Edit(String ref, UUID world, List<Cell> placed) {}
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
        getServer().getMessenger().registerIncomingPluginChannel(this, CHANNEL, this);
        getServer().getMessenger().registerOutgoingPluginChannel(this, CHANNEL);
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
        if (!channel.equals(CHANNEL) || request.length < 145 || request.length > 32766 ||
                !names.contains(player.getName()) || !signed(request)) return;
        try {
            DataInputStream in = new DataInputStream(new ByteArrayInputStream(request,32,request.length-32));
            int seq = in.readInt();
            UUID id = player.getUniqueId();
            if (!id.toString().equals(ascii(in,36)) || seq <= sequences.getOrDefault(id,0)) return;
            sequences.put(id,seq);
            String nonce = ascii(in,36), ref = ascii(in,36);
            boolean undo = in.readBoolean();
            getServer().getScheduler().runTask(this, () -> {
                if (!player.isOnline()) return;
                JsonObject reply = new JsonObject();
                reply.addProperty("nonce",nonce);
                reply.addProperty("uuid",id.toString());
                reply.addProperty("tick",Bukkit.getCurrentTick());
                long start = System.nanoTime();
                try {
                    execute(player,in,ref,undo,reply);
                } catch (Refusal e) {
                    reply.addProperty("error",e.getMessage());
                } catch (IOException | RuntimeException e) {
                    reply.addProperty("error","INVALID_STUDIO_REQUEST");
                }
                reply.addProperty("serverMicros",(System.nanoTime()-start)/1000);
                player.sendPluginMessage(this,CHANNEL,reply.toString().getBytes(StandardCharsets.UTF_8));
            });
        } catch (IOException ignored) { }
    }

    private static String ascii(DataInputStream in, int n) throws IOException {
        byte[] bytes = in.readNBytes(n);
        if (bytes.length != n) throw new EOFException();
        return new String(bytes,StandardCharsets.US_ASCII);
    }

    private List<Cell> read(DataInputStream in) throws IOException {
        int x=in.readInt(), y=in.readInt(), z=in.readInt();
        int n=in.readUnsignedShort(), types=in.readUnsignedByte();
        check(n>=1 && n<=4096 && types>=1 && types<=96,"STUDIO_LIMIT");
        List<BlockData> states=new ArrayList<>(types);
        for (int i=0;i<types;i++) {
            String text=ascii(in,in.readUnsignedByte());
            BlockData state=Bukkit.createBlockData("minecraft:"+text);
            check(allowed.contains(state.getMaterial().getKey().getKey()) && !text.contains("waterlogged=true")
                && !text.contains("type=double"),"UNSUPPORTED_MATERIAL");
            states.add(state);
        }
        List<Cell> cells=new ArrayList<>(n);
        Set<Integer> seen=new HashSet<>();
        for (int i=0;i<n;i++) {
            int dx=in.readUnsignedByte(), dy=in.readUnsignedByte(), dz=in.readUnsignedByte(), code=in.readUnsignedByte();
            check(dx<64 && dy<64 && dz<64 && seen.add(dx+64*dz+4096*dy),"INVALID_CELL");
            cells.add(new Cell(x+dx,y+dy,z+dz,states.get(code&127),(code&128)!=0));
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

    private void execute(Player player, DataInputStream in, String ref, boolean undo, JsonObject reply) throws IOException {
        UUID id=player.getUniqueId();
        World world=player.getWorld();
        check(world.equals(Bukkit.getWorlds().getFirst()) && world.getEnvironment()==World.Environment.NORMAL,"WRONG_WORLD");
        List<Cell> cells;
        if (undo) {
            Edit edit=history.get(id);
            check(edit!=null && edit.ref.equals(ref) && edit.world.equals(world.getUID()),"NO_UNDO");
            cells=edit.placed;
        } else cells=read(in);
        check(in.available()==0,"INVALID_LENGTH");
        List<Cell> changes=new ArrayList<>();
        Location p=player.getLocation();
        List<BoundingBox> players=world.getPlayers().stream().map(Player::getBoundingBox).toList();
        // Preflight every target including previously matching cells before writing.
        for (Cell c:cells) {
            check(c.y>=world.getMinHeight() && c.y<world.getMaxHeight() &&
                Math.abs((long)c.x-p.getBlockX())<=48 && Math.abs((long)c.y-p.getBlockY())<=48 &&
                Math.abs((long)c.z-p.getBlockZ())<=48 && world.isChunkLoaded(c.x>>4,c.z>>4),"STUDIO_RANGE");
            Block block=world.getBlockAt(c.x,c.y,c.z);
            if (undo || c.existing) check(same(block,c.state),"STALE_EDIT");
            else check(block.getType()==Material.AIR,"STALE_EDIT");
            if (undo) check(untouched(block),"MODIFIED_DECORATION");
            if (c.existing) continue;
            BoundingBox cell=new BoundingBox(c.x,c.y,c.z,c.x+1,c.y+1,c.z+1);
            for (BoundingBox box:players) check(!box.overlaps(cell),"PLAYER_IN_CELL");
            changes.add(c);
        }
        BlockData air=Material.AIR.createBlockData();
        int attempted=0;
        try {
            for (Cell c:changes) {
                attempted++;
                world.getBlockAt(c.x,c.y,c.z).setBlockData(undo?air:c.state,false);
            }
            for (Cell c:cells) check(same(world.getBlockAt(c.x,c.y,c.z),undo?air:c.state),"VERIFY_FAILED");
        } catch (RuntimeException failure) {
            boolean restored=true;
            for (int i=attempted-1;i>=0;i--) {
                Cell c=changes.get(i);
                try {
                    Block block=world.getBlockAt(c.x,c.y,c.z);
                    if (same(block,undo?air:c.state)) block.setBlockData(undo?c.state:air,false);
                    restored &= same(block,undo?c.state:air);
                } catch (RuntimeException e) { restored=false; }
            }
            throw new Refusal(restored?"EDIT_ROLLED_BACK":"PARTIAL_EDIT");
        }
        if (undo) history.remove(id);
        else if (!changes.isEmpty()) history.put(id,new Edit(ref,world.getUID(),List.copyOf(changes)));
        reply.addProperty("changed",changes.size());
        reply.addProperty("verified",cells.size());
        reply.addProperty("undoable",history.containsKey(id) && history.get(id).ref.equals(ref));
    }
}
