package aster;

import java.util.*;
import org.bukkit.*;
import org.bukkit.block.Block;
import org.bukkit.entity.*;
import org.bukkit.event.*;
import org.bukkit.event.block.*;
import org.bukkit.event.entity.*;
import org.bukkit.event.inventory.*;
import org.bukkit.event.player.*;
import org.bukkit.inventory.*;
import static aster.Asterfall.*;
import static org.bukkit.Material.*;

final class Rules implements Listener {
    private final Asterfall game;
    private final Arena arena;
    private static final Set<Material> BUILD=Set.of(RED_WOOL,BLUE_WOOL,YELLOW_WOOL,LIME_WOOL,END_STONE,OAK_PLANKS,GLASS,OBSIDIAN,TNT);
    Rules(Asterfall game){this.game=game;arena=game.arena;}
    private Pilot active(Player p){
        Pilot f=game.find(p);
        return f!=null&&f.alive()&&game.playing()?f:null;
    }

    @EventHandler(priority=EventPriority.HIGH,ignoreCancelled=true)
    public void place(BlockPlaceEvent e){
        Block b=e.getBlockPlaced();
        var p=e.getPlayer();
        Pilot f=active(p);
        if(f==null&&!arena.covers(b.getLocation())&&game.find(p)==null)return;
        if(f==null||!BUILD.contains(b.getType())||!e.getBlockReplacedState().getType().isAir()||!arena.canBuild(b)){
            e.setCancelled(true);return;
        }
        f.shieldUntil=0;
        arena.remember(b);
        if(b.getType()==TNT)Bukkit.getScheduler().runTask(game,()->{
            if(!game.playing()||!arena.temporary(b)||b.getType()!=TNT)return;
            arena.forget(b);b.setType(AIR,false);
            var bomb=arena.track(arena.w.spawn(b.getLocation().add(.5,0,.5),TNTPrimed.class));
            bomb.setSource(p);bomb.setFuseTicks(55);bomb.setYield(3.2f);bomb.setIsIncendiary(false);
        });
    }

    @EventHandler(priority=EventPriority.HIGH,ignoreCancelled=true)
    public void breakBlock(BlockBreakEvent e){
        Block b=e.getBlock();
        Pilot f=active(e.getPlayer());
        if(f==null&&!arena.covers(b.getLocation())&&game.find(e.getPlayer())==null)return;
        if(f==null){e.setCancelled(true);return;}
        int team=arena.bedAt(b);
        if(team>=0&&game.teams[team].bed){
            e.setCancelled(true);
            if(f.team==team){send(e.getPlayer(),"Das ist dein eigenes Bett");return;}
            f.shieldUntil=0;
            game.bedLost(team,f);
            return;
        }
        if(!arena.temporary(b)){e.setCancelled(true);return;}
        f.shieldUntil=0;
        e.setDropItems(false);e.setExpToDrop(0);
        arena.forget(b);
    }

    @EventHandler(priority=EventPriority.HIGH,ignoreCancelled=true)
    public void blast(EntityExplodeEvent e){
        if(!arena.covers(e.getLocation()))return;
        boolean bomb=e.getEntity() instanceof TNTPrimed;
        e.blockList().removeIf(b->!bomb||!arena.temporary(b)||b.getType()==GLASS||b.getType()==OBSIDIAN||b.getType()==END_STONE);
        for(Block b:e.blockList())arena.forget(b);
        e.setYield(0);
        arena.forget(e.getEntity());
    }
    @EventHandler public void blockBlast(BlockExplodeEvent e){
        if(arena.covers(e.getBlock().getLocation()))e.setCancelled(true);
    }

    @EventHandler public void interact(PlayerInteractEvent e) {
        Block b=e.getClickedBlock();
        Pilot f=game.find(e.getPlayer());
        if(b==null||!arena.covers(b.getLocation())||e.getAction()!=Action.RIGHT_CLICK_BLOCK)return;
        // A tool may break a player's defence, never alter the arena's logs or wax.
        if(e.getItem()!=null && e.getItem().getType()==IRON_AXE && !arena.temporary(b))
            e.setUseItemInHand(Event.Result.DENY);
        boolean market=b.getType()==CRAFTING_TABLE,upgrade=b.getType()==SMITHING_TABLE;
        boolean bank=game.market.vaultBlock(b);
        if(market||upgrade||bank||arena.bedAt(b)>=0){
            e.setUseInteractedBlock(Event.Result.DENY);
            if(market||upgrade||bank){
                e.setUseItemInHand(Event.Result.DENY);
                if(f!=null&&e.getHand()==EquipmentSlot.HAND){
                    if(bank)game.market.bank(f);
                    else game.market.open(f,upgrade);
                }
            }
        }
    }

    @EventHandler(priority=EventPriority.HIGH,ignoreCancelled=true)
    public void damage(EntityDamageEvent e){
        if(!(e.getEntity() instanceof Player p))return;
        var f=game.find(p);
        Entity cause=e.getDamageSource().getCausingEntity();
        if(e instanceof EntityDamageByEntityEvent by&&by.getDamager() instanceof TNTPrimed tnt&&tnt.getSource()!=null)cause=tnt.getSource();
        if(f==null){
            if(cause instanceof Player actor&&game.find(actor)!=null)e.setCancelled(true);
            return;
        }
        if(!game.playing()||!f.alive()||game.clock<f.shieldUntil){e.setCancelled(true);return;}
        Pilot attacker=null;
        if(cause instanceof Player actor&&actor!=p){
            attacker=active(actor);
            if(attacker==null||attacker.team==f.team){e.setCancelled(true);return;}
            attacker.shieldUntil=0;
            f.attacker=attacker.id;f.lastHit=game.clock;
        }
        if(e.getFinalDamage()>=p.getHealth()){
            e.setCancelled(true);
            game.fall(f,attacker,e.getCause().name());
        }
    }
    @EventHandler public void projectile(ProjectileLaunchEvent e){
        if(e.getEntity().getShooter() instanceof Player p&&game.find(p)!=null){
            var a=active(p);
            if(a==null){e.setCancelled(true);return;}
            a.shieldUntil=0;
            if(e.getEntity() instanceof AbstractArrow arrow)arrow.setPickupStatus(AbstractArrow.PickupStatus.DISALLOWED);
            arena.track(e.getEntity());
        }
    }
    @EventHandler public void pearl(PlayerTeleportEvent e){
        if(game.find(e.getPlayer())==null||e.getCause()!=PlayerTeleportEvent.TeleportCause.ENDER_PEARL)return;
        var f=active(e.getPlayer());Location to=e.getTo();
        if(f==null||!arena.covers(to)||to.getY()>Arena.Y+18||to.getY()<Arena.Y-7)e.setCancelled(true);
    }
    @EventHandler public void hunger(FoodLevelChangeEvent e){
        if(e.getEntity() instanceof Player p&&game.find(p)!=null)e.setCancelled(true);
    }
    @EventHandler public void drop(PlayerDropItemEvent e){
        if(game.find(e.getPlayer())!=null)e.setCancelled(true);
    }
    @EventHandler public void drag(InventoryDragEvent e){
        if(e.getWhoClicked() instanceof Player p&&game.find(p)!=null)e.setCancelled(true);
    }
    @EventHandler public void swap(PlayerSwapHandItemsEvent e){
        if(game.find(e.getPlayer())!=null)e.setCancelled(true);
    }
    @EventHandler public void pickup(EntityPickupItemEvent e){
        if(e.getEntity() instanceof Player p&&game.find(p)!=null)e.setCancelled(true);
    }
    @EventHandler public void click(InventoryClickEvent e){
        if(!(e.getWhoClicked() instanceof Player p)||game.find(p)==null||e.getView().getTopInventory().getHolder() instanceof Market.Menu)return;
        if(e.getView().getTopInventory().getType()!=InventoryType.CRAFTING||
            e.getSlotType()==InventoryType.SlotType.ARMOR||e.getSlotType()==InventoryType.SlotType.CRAFTING||
            e.getSlotType()==InventoryType.SlotType.RESULT||e.getSlot()==40||e.getClick()==ClickType.SWAP_OFFHAND||e.isShiftClick())
            e.setCancelled(true);
    }
}
