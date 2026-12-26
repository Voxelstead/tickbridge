package aster;

import java.io.IOException;
import java.util.*;
import org.bukkit.*;
import org.bukkit.block.Block;
import org.bukkit.block.data.BlockData;
import org.bukkit.entity.*;
import org.bukkit.scheduler.BukkitRunnable;

/** Dedicated, opt-in arena. Reject an occupied build volume before the first
 * write. Studio worlds are always supplied externally, never filled here. */
final class Arena {
    static final int Y=Blueprint.FLOOR, D=72, SIDE=42;
    final World w;
    final List<Blueprint.Cell> cells;
    private final Map<Block,BlockData> beds=new HashMap<>();
    private final Map<Block,Material> placed=new HashMap<>();
    private final Set<UUID> temporary=new HashSet<>();
    private final Asterfall plugin;
    private final boolean studio;
    final boolean lab;
    static final int LIMIT_XZ=94, LOW=-7, HIGH=15;
    private static final int WIDTH=LIMIT_XZ*2+1;

    Arena(Asterfall plugin) throws IOException {
        this.plugin=plugin;
        w=Bukkit.getWorlds().getFirst();
        lab=plugin.getConfig().getBoolean("lab",false) && "127.0.0.1".equals(Bukkit.getIp()) && Bukkit.getPort()==45263 && Bukkit.getServer().hasWhitelist()
            && Bukkit.getPluginManager().getPlugin("AgentObserver")!=null;
        if (!plugin.getConfig().getBoolean("dedicated",false) || (!lab && !w.getName().equals("asterfall")))
            throw new IllegalStateException("Use an explicitly enabled, fresh, dedicated flat world named asterfall.");
        String source=plugin.getConfig().getString("source","empty");
        if (!Set.of("studio","empty").contains(source)) throw new IllegalStateException("Unknown source");
        studio=source.equals("studio");
        cells=Blueprint.load();
    }

    void prepare() {
        if (studio && w.getBlockAt(0,Y-1,0).getType()!=Material.EMERALD_BLOCK) {
            plugin.getLogger().info("AF_STUDIO waiting for placement and restart");
            return;
        }
        new BukkitRunnable() {
            int chunk=0, columns=0, cursor=0, air=0;
            final BitSet expected=new BitSet();
            boolean fill=false, preflight=false;
            @Override public void run(){
                try {
                    // Hold chunks only on this dedicated server, with bounded work per tick.
                    if (chunk<144) {
                        for(int i=0;i<6 && chunk<144;i++,chunk++)
                            w.addPluginChunkTicket(chunk%12-6,chunk/12-6,plugin);
                        return;
                    }
                    if (!preflight) {
                        preflight=true;
                        fill=!studio && w.getBlockAt(0,Y-1,0).isEmpty();
                    }
                    if(fill) {
                        // Reject occupied columns before the first block or rule change.
                        int limit=Math.min(WIDTH*WIDTH,columns+4096);
                        for(;columns<limit;columns++){
                            int x=columns%WIDTH-LIMIT_XZ, z=columns/WIDTH-LIMIT_XZ;
                            if (w.getHighestBlockYAt(x,z,HeightMap.WORLD_SURFACE)>=Y-42)
                                throw new IllegalStateException("Build volume occupied. Use a fresh flat world.");
                        }
                        if(columns<WIDTH*WIDTH)return;
                        // Ground can decay under its roof during the 41 placement ticks.
                        // Freeze first, then verify every cell in an independent pass.
                        if(cursor==0)freeze();
                        int end=Math.min(cursor+2048,cells.size());
                        for(;cursor<end;cursor++){
                            var c=cells.get(cursor);
                            c.block(w).setBlockData(c.data(),false);
                        }
                        if(cursor==cells.size()){fill=false;cursor=0;}
                        return;
                    }
                    int end=Math.min(cursor+4096,cells.size());
                    for(;cursor<end;cursor++){
                        var c=cells.get(cursor);
                        if(!c.matches(w))throw new IllegalStateException("Unverified geometry at "+c.x()+","+c.y()+","+c.z());
                        if(c.data() instanceof org.bukkit.block.data.type.Bed)beds.put(c.block(w),c.data());
                        if(c.y()>=Y+LOW && c.y()<=Y+HIGH)
                            expected.set(((c.z()+LIMIT_XZ)*WIDTH+c.x()+LIMIT_XZ)*(HIGH-LOW+1)+c.y()-Y-LOW);
                    }
                    if(cursor<cells.size())return;
                    // A crash may leave wool in an otherwise valid arena. Refuse to
                    // adopt or erase unknown blocks in the playable build volume.
                    int count=WIDTH*WIDTH*(HIGH-LOW+1);
                    int limit=Math.min(count,air+24000);
                    for(;air<limit;air++){
                        if(expected.get(air))continue;
                        int x=air/(HIGH-LOW+1)%WIDTH-LIMIT_XZ;
                        int z=air/(HIGH-LOW+1)/WIDTH-LIMIT_XZ;
                        int y=Y+LOW+air%(HIGH-LOW+1);
                        if(!w.getBlockAt(x,y,z).isEmpty())
                            throw new IllegalStateException("Unexpected block at "+x+","+y+","+z+". Inspect the dedicated world.");
                    }
                    if(air<count)return;
                    if(beds.size()!=8)throw new IllegalStateException("Bed count");
                    cancel();
                    freeze();
                    w.setGameRule(GameRules.ADVANCE_WEATHER,false);
                    w.setGameRule(GameRules.ADVANCE_TIME,false);
                    w.setGameRule(GameRules.SPAWN_MOBS,false);
                    w.setGameRule(GameRules.SHOW_ADVANCEMENT_MESSAGES,false);
                    w.setGameRule(GameRules.FIRE_SPREAD_RADIUS_AROUND_PLAYER,0);
                    w.setGameRule(GameRules.MOB_GRIEFING,false);
                    w.setDifficulty(Difficulty.NORMAL);
                    w.setTime(1300); w.setStorm(false); w.setThundering(false); w.setGameRule(GameRules.PVP, true);
                    plugin.open();
                } catch(RuntimeException e) {
                    cancel();
                    plugin.getLogger().severe("AF_BOOT "+e.getMessage());
                    plugin.getServer().getPluginManager().disablePlugin(plugin);
                }
            }
        }.runTaskTimer(plugin,1L,1L);
    }

    private void freeze(){
        if(!w.setGameRule(GameRules.RANDOM_TICK_SPEED,0))throw new IllegalStateException("Cannot freeze arena");
    }

    static int[] rotate(int x,int z,int quarter) {
        return switch (quarter&3) {
            case 0 -> new int[]{x,z};
            case 1 -> new int[]{-z,x};
            case 2 -> new int[]{-x,-z};
            default -> new int[]{z,-x};
        };
    }
    Location point(int team,int x,int z,double y) {
        int[] p=rotate(x,z,team);
        return new Location(w,p[0]+.5,Y+y,p[1]+.5,90f*team,0);
    }
    Location base(int team,int x,int z) { return point(team,x,z-D,0); }
    Location spawn(int team) { return base(team,0,-4); }
    Location perch() {
        Location view=point(0,-11,-42,15);
        view.setYaw(-14);
        view.setPitch(14);
        return view;
    }
    boolean covers(Location l) {
        return l.getWorld()==w && Math.abs(l.getBlockX())<=96 && Math.abs(l.getBlockZ())<=96 && l.getY()>=Y-40 && l.getY()<Y+70;
    }
    boolean canBuild(Block block) {
        int x=block.getX(), y=block.getY()-Y, z=block.getZ();
        if(block.getWorld()!=w || y<LOW || y>HIGH || Math.abs(x)>LIMIT_XZ || Math.abs(z)>LIMIT_XZ) return false;
        if(Math.max(Math.abs(x),Math.abs(z))<2 || (Math.abs(Math.abs(x)-SIDE)<2 && Math.abs(Math.abs(z)-SIDE)<2))return false;
        for(int i=0;i<4;i++){
            int[] p=rotate(x,z,-i);
            if(Math.abs(p[0])<=6 && p[1]>=-D-10 && p[1]<=-D+3)return false;
        }
        return placed.size()<28000;
    }
    void remember(Block b) { placed.put(b,b.getType()); }
    boolean temporary(Block b) { return placed.get(b)==b.getType(); }
    void forget(Block b) { placed.remove(b); }
    int placedCount() { return placed.size(); }
    <T extends Entity> T track(T entity) {
        temporary.add(entity.getUniqueId());
        entity.setPersistent(false);
        return entity;
    }
    void forget(Entity entity){temporary.remove(entity.getUniqueId());}
    int bedAt(Block b) {
        if (!beds.containsKey(b))return -1;
        for(int team=0;team<4;team++) for(int z=8;z<=9;z++)
            if(base(team,0,z).getBlock().equals(b))return team;
        return -1;
    }
    void bed(int team,boolean enabled) {
        for(int z=8;z<=9;z++){
            Block b=base(team,0,z).getBlock();
            if(enabled)b.setBlockData(beds.get(b),false);
            else if(b.getType()==beds.get(b).getMaterial())b.setType(Material.AIR,false);
        }
    }
    void reset() {
        for(var entry:placed.entrySet())if(entry.getKey().getType()==entry.getValue())entry.getKey().setType(Material.AIR,false);
        placed.clear();
        for(UUID id:temporary){Entity e=Bukkit.getEntity(id);if(e!=null)e.remove();}
        temporary.clear();
        if(beds.size()==8)for(int team=0;team<4;team++) bed(team,true);
    }
    void release(){
        w.removePluginChunkTickets(plugin);
    }
}
