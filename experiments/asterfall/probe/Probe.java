package aster;

import java.io.IOException;
import java.util.*;
import org.bukkit.*;
import org.bukkit.command.Command;
import org.bukkit.command.CommandSender;
import org.bukkit.entity.Player;
import org.bukkit.event.*;
import org.bukkit.event.player.PlayerVelocityEvent;
import org.bukkit.plugin.java.JavaPlugin;
import org.bukkit.scheduler.BukkitRunnable;
import org.bukkit.util.Vector;

/** Not part of the game. No arbitrary coordinates, inventory grants, world writes or dispatch. */
public final class Probe extends JavaPlugin implements Listener {
    private static final Set<String> USERS=Set.of("LabAlice","LabBob","LabCara","LabDino","LabEmber","LabFinn","LabGrace","LabHugo");
    private static final Map<String,int[]> POSTS=Map.ofEntries(
        Map.entry("red",new int[]{0,104,-59}),Map.entry("blue",new int[]{59,104,0}),
        Map.entry("yellow",new int[]{0,104,59}),Map.entry("lime",new int[]{-59,104,0}),
        Map.entry("koi0",new int[]{42,104,-36}),Map.entry("koi1",new int[]{36,104,42}),
        Map.entry("koi2",new int[]{-42,104,36}),Map.entry("koi3",new int[]{-36,104,-42}),
        Map.entry("sol",new int[]{0,104,14}),Map.entry("plot",new int[]{0,96,39}),
        Map.entry("gate",new int[]{0,96,-76}),Map.entry("stair",new int[]{4,96,16}),
        Map.entry("quay",new int[]{0,96,-53}),Map.entry("meridian",new int[]{0,96,2}),
        Map.entry("deck",new int[]{4,102,7}),Map.entry("gem",new int[]{42,96,-42}),
        Map.entry("front",new int[]{0,96,-61}),Map.entry("star",new int[]{0,134,14}),
        Map.entry("mast",new int[]{10,116,-73}),Map.entry("west",new int[]{-17,96,-65}),
        Map.entry("landing",new int[]{0,96,-24}),Map.entry("feet",new int[]{0,96,39}),
        Map.entry("shrub",new int[]{44,96,-44}),Map.entry("sconce",new int[]{10,96,13})
    );
    private World world;
    private List<Blueprint.Cell> cells;
    private boolean reading;

    @Override public void onEnable() {
        if (!"127.0.0.1".equals(getServer().getIp()) || getServer().getPort()!=45263 ||
            !getServer().hasWhitelist() || getServer().getPluginManager().getPlugin("AgentObserver")==null)
            throw new IllegalStateException("requires the isolated local Observer fixture");
        world=Bukkit.getWorlds().getFirst();
        Bukkit.getPluginManager().registerEvents(this,this);
        try { cells=Blueprint.load(); }
        catch (IOException e) { throw new IllegalStateException(e); }
    }

    @EventHandler(priority=EventPriority.MONITOR,ignoreCancelled=true)
    public void impulse(PlayerVelocityEvent event) {
        var p=event.getPlayer();
        if(!USERS.contains(p.getName()))return;
        Vector v=event.getVelocity();
        double h=Math.hypot(v.getX(),v.getZ());
        if(h>=.02)getLogger().info("AF_PUSH horizontal1000="+Math.round(h*1000)+" vertical1000="+Math.round(v.getY()*1000));
    }
    @EventHandler(priority=EventPriority.MONITOR,ignoreCancelled=true)
    public void knock(io.papermc.paper.event.entity.EntityKnockbackEvent event){
        if(!(event.getEntity() instanceof Player p)||!USERS.contains(p.getName()))return;
        Vector v=event.getKnockback();
        getLogger().info("AF_KNOCK cause="+event.getCause()+" horizontal1000="+Math.round(Math.hypot(v.getX(),v.getZ())*1000)
            +" vertical1000="+Math.round(v.getY()*1000));
    }
    @EventHandler(priority=EventPriority.MONITOR)
    public void surface(org.bukkit.event.player.PlayerInteractEvent e) {
        if(!USERS.contains(e.getPlayer().getName()) || e.getClickedBlock()==null ||
            e.getAction()!=org.bukkit.event.block.Action.RIGHT_CLICK_BLOCK ||
            e.getHand()!=org.bukkit.inventory.EquipmentSlot.HAND)return;
        var block=e.getClickedBlock();
        if(!Set.of(Material.CRAFTING_TABLE,Material.SMITHING_TABLE,Material.GOLD_BLOCK).contains(block.getType()))return;
        var trace=e.getPlayer().rayTraceBlocks(4.5, FluidCollisionMode.NEVER);
        boolean exact=trace!=null && block.equals(trace.getHitBlock());
        var point=trace==null ? null : trace.getHitPosition().subtract(block.getLocation().toVector());
        var clicked=e.getInteractionPoint();
        var cursor=clicked==null?null:clicked.toVector().subtract(block.getLocation().toVector());
        String sent=cursor==null?"missing":Math.round(cursor.getX()*1000)+","+Math.round(cursor.getY()*1000)+","+Math.round(cursor.getZ()*1000);
        String offsets=point==null?"missing":Math.round(point.getX()*1000)+","+Math.round(point.getY()*1000)+","+Math.round(point.getZ()*1000);
        getLogger().info("AF_SURFACE "+block.getType()+" "+block.getX()+","+block.getY()+","+block.getZ()+
            " packet="+e.getBlockFace()+" aimed="+(exact?trace.getHitBlockFace():"OTHER")+" hit="+offsets+" sent="+sent);
    }
    @EventHandler(priority=EventPriority.MONITOR)
    public void treatment(org.bukkit.event.player.PlayerInteractEvent e) {
        if(!USERS.contains(e.getPlayer().getName()) || e.getClickedBlock()==null ||
            e.getAction()!=org.bukkit.event.block.Action.RIGHT_CLICK_BLOCK || e.getItem()==null ||
            e.getItem().getType()!=Material.IRON_AXE) return;
        getLogger().info("AF_AXE target="+e.getClickedBlock().getType()+" face="+e.getBlockFace()+
            " block="+e.useInteractedBlock()+" item="+e.useItemInHand());
    }
    @EventHandler(priority=EventPriority.MONITOR,ignoreCancelled=true)
    public void fade(org.bukkit.event.block.BlockFadeEvent e) {
        var b=e.getBlock();
        if(b.getType()!=Material.GRASS_BLOCK || b.getY()<80)return;
        getLogger().info("AF_FADE at="+b.getX()+","+b.getY()+","+b.getZ()+" result="+e.getNewState().getType());
    }
    @Override public boolean onCommand(CommandSender sender, Command cmd, String label, String[] args) {
        if (!(sender instanceof Player p) || !USERS.contains(p.getName()) || args.length!=1 || !cmd.getName().equals("tbaf")) return false;
        String id=args[0];
        if (id.equals("sight")) {
            var hit=p.rayTraceBlocks(4.5, FluidCollisionMode.NEVER);
            var b=hit==null?null:hit.getHitBlock();
            p.sendMessage(b==null?"AF_SIGHT none":"AF_SIGHT "+b.getX()+","+b.getY()+","+b.getZ()+" "+b.getType()+" "+hit.getHitBlockFace());
            return true;
        }
        if (id.equals("aux")) {
            if(!p.getInventory().isEmpty() || !p.getItemOnCursor().isEmpty() ||
                Bukkit.getPluginManager().getPlugin("Asterfall")!=null) return false;
            p.getInventory().clear(); // Deliberate empty BODY/SADDLE packet reproducer only.
            p.sendMessage("AF_POST aux");
            return true;
        }
        boolean supports=id.equals("support"),stage=id.equals("stage");
        if (id.equals("verify")||supports||stage) {
            if (reading) { p.sendMessage("AF_BUSY"); return true; }
            reading=true;
            new BukkitRunnable() {
                int index=0, mismatch=0, unsupported=0;
                final Map<Material,Integer> weak=new EnumMap<>(Material.class);
                final List<String> points=new ArrayList<>(64);
                final Map<Material,String> example=new EnumMap<>(Material.class);
                String first="";
                public void run() {
                    try {
                        int end=Math.min(cells.size(),index+3500);
                        for (;index<end;index++) {
                            var c=cells.get(index);
                            boolean matches=c.matches(world);
                            if ((supports||stage)&&matches&&!c.data().isSupported(c.block(world))) {
                                unsupported++;
                                if(points.size()<64)points.add(c.x()+","+c.y()+","+c.z());
                                Material mat=c.data().getMaterial();
                                weak.merge(mat,1,Integer::sum);
                                example.putIfAbsent(mat,c.x()+","+c.y()+","+c.z());
                            }
                            if (!matches && ++mismatch==1) {
                                first=" first="+c.x()+","+c.y()+","+c.z()+" actual="+c.block(world).getBlockData().getAsString();
                            }
                        }
                        if (index<cells.size()) return;
                        String summary="AF_CHECK cells="+index+" mismatch="+mismatch+first;
                        if(stage)summary="AF_STAGE placed="+(index-mismatch)+" unsupported="+unsupported+" done";
                        if(supports){
                            for(int i=0;i<points.size();i+=8)
                                getLogger().info("AF_WEAK "+String.join(" ",points.subList(i,Math.min(i+8,points.size()))));
                            weak.forEach((mat,n)->getLogger().info("AF_SUPPORT "+mat+" count="+n+" first="+example.get(mat)));
                            summary="AF_SUPPORT cells="+index+" mismatch="+mismatch+" unsupported="+unsupported+first;
                        }
                        getLogger().info(summary);
                        p.sendMessage(summary);
                        reading=false;cancel();
                    } catch (RuntimeException e) { reading=false;cancel();throw e; }
                }
            }.runTaskTimer(this,1,1);
            return true;
        }
        int[] loc=POSTS.get(id);
        if (loc==null) return false;
        boolean floating=loc[1]>102 || id.equals("plot");
        if(id.equals("shrub")||id.equals("sconce")){
            if(p.getGameMode()!=GameMode.SURVIVAL||Bukkit.getPluginManager().getPlugin("Asterfall")==null)return false;
        }else p.setGameMode(floating?GameMode.SPECTATOR:GameMode.ADVENTURE);
        p.setVelocity(new Vector());
        p.setFallDistance(0);
        if (p.teleport(new Location(world,loc[0]+.5,loc[1],loc[2]+.5,id.equals("gate")?0:180,0))) p.sendMessage("AF_POST "+id);
        return true;
    }
}
