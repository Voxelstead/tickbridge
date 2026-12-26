package aster;

import java.util.*;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.TextDecoration;
import org.bukkit.*;
import org.bukkit.enchantments.Enchantment;
import org.bukkit.entity.*;
import org.bukkit.event.*;
import org.bukkit.event.inventory.*;
import org.bukkit.inventory.*;
import org.bukkit.inventory.meta.LeatherArmorMeta;
import org.bukkit.potion.*;
import static aster.Asterfall.*;
import static net.kyori.adventure.text.Component.text;
import static net.kyori.adventure.text.format.NamedTextColor.*;
import static org.bukkit.Material.*;

/** Forge stocks, shared public wells and guarded one-purchase shop windows. */
final class Market implements Listener {
    private final Asterfall game;
    private final Arena arena;
    private final List<Well> wells=new ArrayList<>();
    private static final Set<Material> CURRENCY=Set.of(IRON_INGOT,GOLD_INGOT,DIAMOND,EMERALD);
    static final int PULSE=1200;
    private static final Material[] MONEY={IRON_INGOT,GOLD_INGOT,DIAMOND,EMERALD};
    private static final String[] UNIT={"Eisen","Gold","Diamant","Smaragd"};
    private final int[][] bank=new int[4][4];
    private static final class Well {
        final Location at;
        final Material item;
        final int team,cap;
        int remaining,stock,next;
        Well(Location at,Material item,int cap,int team){
            this.at=at;this.item=item;this.cap=cap;this.team=team;
        }
    }
    Market(Asterfall game) {
        this.game=game;
        arena=game.arena;
        for(int i=0;i<4;i++){
            wells.add(new Well(arena.base(i,0,-7),IRON_INGOT,40,i));
            wells.add(new Well(arena.base(i,0,-7),GOLD_INGOT,10,i));
            wells.add(new Well(arena.point(i,Arena.SIDE,-Arena.SIDE,0),DIAMOND,6,-1));
        }
        wells.add(new Well(arena.point(0,0,0,0),EMERALD,5,-1));
    }
    void reset(){
        for(Well w:wells){w.stock=0;w.next=0;w.remaining=0;}
        for(int[] reserve:bank)Arrays.fill(reserve,0);
    }
    void begin(){
        reset();
        for(Well w:wells){
            w.stock=switch(w.item){case IRON_INGOT->4;case GOLD_INGOT,EMERALD->1;case DIAMOND->2;default->0;};
            w.remaining=period(w);
        }
    }
    private int period(Well w){
        int tier=(int)Math.min(2,game.elapsed()/4800);
        return switch(w.item){
            case IRON_INGOT -> new int[]{16,11,8}[game.teams[w.team].forge];
            case GOLD_INGOT -> new int[]{100,75,55}[game.teams[w.team].forge];
            case DIAMOND -> 400-tier*90;
            case EMERALD -> 560-tier*130;
            default -> throw new IllegalStateException();
        };
    }
    private boolean close(Player p,Location l,double radius){
        return p!=null&&p.getWorld()==l.getWorld()&&p.getLocation().distanceSquared(l)<=radius*radius;
    }
    private void pulse(){
        Set<Integer> sides=new HashSet<>();
        List<Pilot> present=new ArrayList<>();
        Location mid=arena.point(0,0,0,0);
        for(Pilot f:game.pilots.values())if(f.alive()&&close(f.player(),mid,5.25)){
            sides.add(f.team);present.add(f);
        }
        if(sides.size()!=1){
            game.all("Sonnenwende · Niemand kontrolliert die Mitte");return;
        }
        int team=present.getFirst().team;
        give(present.getFirst().player(),new ItemStack(EMERALD,2));
        for(Pilot f:game.pilots.values())if(f.team==team&&f.alive()&&f.player()!=null)
            f.player().addPotionEffect(new PotionEffect(PotionEffectType.SPEED,240,0));
        game.all("Sonnenwende · "+Asterfall.NAMES[team]+" gewinnt den Rückenwind für 12 s");
        arena.w.spawnParticle(Particle.END_ROD,mid.clone().add(0,1.8,0),48,1.3,1.2,1.3,.03);
    }
    void tick(){
        long age=game.elapsed();
        if(age>0 && age%PULSE==0)pulse();
        if(age%PULSE==PULSE-200)game.all("Sonnenwende in 10 s · Besetze allein mit deinem Team die Mitte");
        if(age==4800||age==9600)game.all("Neue Stufe · Diamanten und Smaragde erscheinen schneller");
        if(age==BEDS-600)game.all("Alle Betten erlöschen in 30 s");
        for(Well w:wells){
            if(--w.remaining<=0){
                w.stock=Math.min(w.cap,w.stock+1);
                w.remaining=period(w);
            }
            if(w.stock==0||game.clock%4!=0)continue;
            List<Player> queue=new ArrayList<>(4);
            for(Pilot f:game.pilots.values()){
                Player p=f.player();
                if(f.alive()&&close(p,w.at,1.82))queue.add(p);
            }
            if(queue.isEmpty())continue;
            int blocked=0;
            while(w.stock>0&&blocked<queue.size()){
                Player recipient=queue.get((w.next++&Integer.MAX_VALUE)%queue.size());
                if(give(recipient,new ItemStack(w.item))){w.stock--;blocked=0;}else blocked++;
            }
        }
    }
    String stock(int i){
        Well w=wells.get(i);
        return w.stock+" · "+((w.remaining+19)/20)+" s";
    }
    void alarm(Pilot f,Location loc){
        for(int i=0;i<4;i++){
            Team t=game.teams[i];
            if(i==f.team||!t.alarm||!t.bed||arena.spawn(i).distanceSquared(loc)>169)continue;
            t.alarm=false;
            f.player().addPotionEffect(new PotionEffect(PotionEffectType.SLOWNESS,100,1));
            f.player().addPotionEffect(new PotionEffect(PotionEffectType.GLOWING,140,0));
            for(Pilot friend:game.pilots.values())if(friend.team==i&&friend.player()!=null)
                title(friend.player(),"Alarm!",Asterfall.NAMES[f.team]+" betritt den Hafen",RED);
        }
    }
    static int amount(Player p,Material type){
        int total=0;
        for(ItemStack item:p.getInventory().getStorageContents())
            if(item!=null&&item.getType()==type)total+=item.getAmount();
        return total;
    }
    private static boolean room(Player p,ItemStack value){
        int space=0;
        for(ItemStack stack:p.getInventory().getStorageContents()){
            if(stack==null||stack.isEmpty())space+=value.getMaxStackSize();
            else if(stack.isSimilar(value))space+=Math.max(0,stack.getMaxStackSize()-stack.getAmount());
            if(space>=value.getAmount())return true;
        }
        return false;
    }
    private static boolean give(Player p,ItemStack value){
        return room(p,value)&&p.getInventory().addItem(value).isEmpty();
    }
    void loot(Player from,Player to){
        for(Material currency:CURRENCY){
            int n=amount(from,currency);
            while(n>0){
                int take=Math.min(64,n);
                if(!give(to,new ItemStack(currency,take)))break;
                n-=take;
            }
        }
    }
    private static ItemStack tool(Material type,int enchant){
        ItemStack item=new ItemStack(type);
        item.editMeta(meta->meta.setUnbreakable(true));
        if(enchant>0)item.addEnchantment(Enchantment.EFFICIENCY,enchant);
        return item;
    }
    private void armour(Pilot f){
        PlayerInventory inv=f.player().getInventory();
        Team team=game.teams[f.team];
        String lower=switch(f.armour){case 2->"DIAMOND";case 1->"IRON";default->"LEATHER";};
        String[] parts={"BOOTS","LEGGINGS","CHESTPLATE","HELMET"};
        ItemStack[] kit=new ItemStack[4];
        for(int i=0;i<4;i++){
            kit[i]=tool(Material.valueOf((i<2?lower:"LEATHER")+"_"+parts[i]),0);
            kit[i].editMeta(meta->{if(meta instanceof LeatherArmorMeta leather)leather.setColor(DYES[f.team].getColor());});
            if(team.protection>0)kit[i].addEnchantment(Enchantment.PROTECTION,team.protection);
        }
        inv.setArmorContents(kit);
    }
    private static void sharpen(ItemStack item){
        if(item!=null&&item.getType().name().endsWith("_SWORD"))item.addEnchantment(Enchantment.SHARPNESS,1);
    }
    void equip(Pilot f){
        Player p=f.player();
        armour(f);
        ItemStack sword=tool(WOODEN_SWORD,0);
        if(game.teams[f.team].sharp)sharpen(sword);
        p.getInventory().setItem(0,sword);
        if(f.shears)give(p,tool(SHEARS,0));
        if(f.pick>0)give(p,tool(f.pick==2?DIAMOND_PICKAXE:STONE_PICKAXE,1));
        if(f.axe>0)give(p,tool(IRON_AXE,1));
    }
    enum Deal { PLAIN, SWORD, PICK, AXE, SHEARS, ARMOUR, SHARP, PROTECTION, FORGE, ALARM }
    record Offer(String label,Material item,int amount,Material pay,int price,Deal deal,int level){}
    static final class Menu implements InventoryHolder {
        final Inventory inventory;
        final boolean upgrades;
        final UUID owner;
        final Map<Integer,Offer> offers=new LinkedHashMap<>();
        boolean used;
        final boolean bank;
        Menu(Player p,boolean upgrades,boolean bank){
            this.upgrades=upgrades;this.bank=bank;owner=p.getUniqueId();
            inventory=Bukkit.createInventory(this,bank||upgrades?27:45,
                text(bank?"Hafen · Teamdepot":upgrades?"Hafen · Ausbau":"Hafen · Markt",DARK_AQUA));
        }
        @Override public Inventory getInventory(){return inventory;}
        void item(int slot,String label,Material item,int n,Material pay,int price){
            item(slot,label,item,n,pay,price,Deal.PLAIN,0);
        }
        void item(int slot,String label,Material item,int n,Material pay,int price,Deal deal,int level){
            offers.put(slot,new Offer(label,item,n,pay,price,deal,level));
            var icon=new ItemStack(item,n);
            icon.editMeta(meta->{
                meta.displayName(text(label,GOLD).decoration(TextDecoration.ITALIC,false));
                String value=switch(pay){case IRON_INGOT->"Eisen";case GOLD_INGOT->"Gold";case DIAMOND->"Diamanten";case EMERALD->"Smaragde";default->"?";};
                String period=upgrades?"Für das Team":deal==Deal.PLAIN||deal==Deal.SWORD?"Bis zum Tod":"Bis zum Rundenende";
                meta.lore(List.of(text(price+" "+value,AQUA),text(period,GRAY)));
            });
            inventory.setItem(slot,icon);
        }
    }

    boolean vaultBlock(org.bukkit.block.Block b){
        if(b.getType()!=GOLD_BLOCK)return false;
        for(int i=0;i<4;i++)if(arena.base(i,2,-8).getBlock().equals(b))return true;
        return false;
    }
    void bank(Pilot f){
        Player p=f.player();
        if(!game.playing()||!f.alive()||!close(p,arena.base(f.team,2,-8),4.6)){
            send(p,"Teamdepot nur an der eigenen Schmiede");return;
        }
        var menu=new Menu(p,false,true);
        for(int j=0;j<4;j++)for(int row=0;row<2;row++){
            Material type=MONEY[j];
            int stock=bank[f.team][j],hand=amount(p,type);
            boolean deposit=row==0;
            int n=Math.min(deposit?hand:stock,64);
            ItemStack icon=new ItemStack(type,Math.max(1,n));
            String label=(deposit?"Einlagern":"Abheben")+" · "+UNIT[j];
            icon.editMeta(meta->{
                meta.displayName(text(label,n==0?GRAY:deposit?GOLD:AQUA));
                meta.lore(List.of(text("Bei dir "+hand+" · Im Team "+stock,WHITE),
                    text(n==0?"Nicht verfügbar":"Übertragen ×"+n,YELLOW)));
            });
            int slot=1+2*j+row*18;
            menu.inventory.setItem(slot,icon);
            if(n!=0)menu.offers.put(slot,new Offer(label,type,n,type,0,Deal.PLAIN,j));
        }
        p.openInventory(menu.inventory);
    }
    private void transfer(Pilot f,Offer o,boolean deposit){
        Player p=f.player();
        if(!close(p,arena.base(f.team,2,-8),4.6)){send(p,"Außer Reichweite");return;}
        int[] reserve=bank[f.team];
        int n=o.amount;
        if(deposit){
            if(amount(p,o.item)<n){send(p,"Bestand geändert");return;}
            if(!p.getInventory().removeItem(new ItemStack(o.item,n)).isEmpty()){send(p,"Einlagerung fehlgeschlagen");return;}
            reserve[o.level]+=n;
        }else{
            if(reserve[o.level]<n){send(p,"Depot geändert");return;}
            if(!give(p,new ItemStack(o.item,n))){send(p,"Inventar voll");return;}
            reserve[o.level]-=n;
        }
        send(p,o.label+" ×"+n+" · Depot "+reserve[o.level]);
    }
    private boolean nearCounter(Player p,boolean upgrades){
        for(int i=0;i<4;i++)if(close(p,arena.base(i,upgrades?4:-4,-4),4.6))return true;
        return false;
    }
    void open(Pilot f,boolean upgrades){
        var p=f.player();
        if(!game.playing()||!f.alive()){send(p,"Der Markt öffnet zum Start");return;}
        if(!nearCounter(p,upgrades)){send(p,"Zu weit vom Stand entfernt");return;}
        var menu=new Menu(p,upgrades,false);
        Team t=game.teams[f.team];
        if(!upgrades){
            menu.item(10,"Hafenwolle",Material.valueOf(IDS[f.team].toUpperCase(Locale.ROOT)+"_WOOL"),16,IRON_INGOT,4);
            menu.item(11,"Endstein",END_STONE,12,IRON_INGOT,24);
            menu.item(12,"Eichenholz",OAK_PLANKS,16,GOLD_INGOT,4);
            menu.item(13,"Sprengfestes Glas",GLASS,6,IRON_INGOT,12);
            menu.item(14,"Obsidian",OBSIDIAN,4,EMERALD,4);
            menu.item(15,"Sprengladung",TNT,1,GOLD_INGOT,4);
            menu.item(16,"Goldapfel",GOLDEN_APPLE,1,GOLD_INGOT,3);
            menu.item(19,"Steinschwert",STONE_SWORD,1,IRON_INGOT,10,Deal.SWORD,0);
            menu.item(20,"Eisenschwert",IRON_SWORD,1,GOLD_INGOT,7,Deal.SWORD,0);
            menu.item(21,"Diamantschwert",DIAMOND_SWORD,1,EMERALD,4,Deal.SWORD,0);
            menu.item(22,"Bogen",BOW,1,GOLD_INGOT,10);
            menu.item(23,"Pfeile",ARROW,8,GOLD_INGOT,2);
            menu.item(24,"Enderperle",ENDER_PEARL,1,EMERALD,4);
            menu.item(25,"Windladung",WIND_CHARGE,2,IRON_INGOT,24);
            if(!f.shears)menu.item(28,"Schere",SHEARS,1,IRON_INGOT,20,Deal.SHEARS,1);
            if(f.pick==0)menu.item(29,"Steinspitzhacke",STONE_PICKAXE,1,IRON_INGOT,10,Deal.PICK,1);
            if(f.pick==1)menu.item(29,"Diamantspitzhacke",DIAMOND_PICKAXE,1,GOLD_INGOT,6,Deal.PICK,2);
            if(f.axe==0)menu.item(30,"Eisenaxt",IRON_AXE,1,IRON_INGOT,16,Deal.AXE,1);
            if(f.armour<1)menu.item(32,"Eisenrüstung",IRON_BOOTS,1,GOLD_INGOT,12,Deal.ARMOUR,1);
            if(f.armour<2)menu.item(33,"Diamantrüstung",DIAMOND_BOOTS,1,EMERALD,6,Deal.ARMOUR,2);
        }else{
            if(!t.sharp)menu.item(10,"Schärfe",IRON_SWORD,1,DIAMOND,4,Deal.SHARP,1);
            if(t.protection<3)menu.item(12,"Schutz "+(t.protection+1),IRON_CHESTPLATE,1,DIAMOND,COSTS[t.protection],Deal.PROTECTION,t.protection+1);
            if(t.forge<2)menu.item(14,"Schmiede "+(t.forge+1),FURNACE,1,DIAMOND,COSTS[t.forge],Deal.FORGE,t.forge+1);
            if(!t.alarm&&t.bed)menu.item(16,"Hafenalarm",BELL,1,DIAMOND,1,Deal.ALARM,1);
        }
        p.openInventory(menu.inventory);
    }
    private static boolean current(Team t,Pilot f,Offer o){
        return switch(o.deal){
            case PROTECTION -> t.protection+1==o.level;
            case FORGE -> t.forge+1==o.level;
            case SHARP -> !t.sharp;
            case ALARM -> !t.alarm&&t.bed;
            case ARMOUR -> f.armour<o.level;
            case SHEARS -> !f.shears;
            case PICK -> f.pick+1==o.level;
            case AXE -> f.axe==0;
            default -> true;
        };
    }
    @EventHandler public void click(InventoryClickEvent e){
        if(!(e.getView().getTopInventory().getHolder() instanceof Menu menu))return;
        e.setCancelled(true);
        if(menu.used||!(e.getWhoClicked() instanceof Player p)||!menu.owner.equals(p.getUniqueId()))return;
        if(e.getClick()!=ClickType.LEFT||e.getClickedInventory()!=menu.inventory)return;
        var f=game.find(p);
        Offer o=menu.offers.get(e.getRawSlot());
        if(f==null||!f.alive()||o==null||!game.playing())return;
        Team t=game.teams[f.team];
        // Consume this window exactly once. Revalidate shared prices after parallel clicks.
        menu.used=true;
        Bukkit.getScheduler().runTask(game,()->{
            if(p.isOnline()&&p.getOpenInventory().getTopInventory().getHolder()==menu)p.closeInventory();
        });
        if(menu.bank){transfer(f,o,e.getRawSlot()<9);return;}
        if(!nearCounter(p,menu.upgrades)){send(p,"Außer Reichweite");return;}
        if(!current(t,f,o)){send(p,"Angebot überholt");return;}
        if(amount(p,o.pay)<o.price){send(p,"Zu wenig Rohstoffe");return;}
        var inv=p.getInventory();
        ItemStack item=switch(o.deal){
            case PLAIN -> new ItemStack(o.item,o.amount);
            case PICK,AXE -> tool(o.item,1);
            case SHEARS,SWORD -> tool(o.item,0);
            default -> null;
        };
        if(item!=null&&t.sharp)sharpen(item);
        // Paper stack operations are confined to this event on the main thread.
        var old=Arrays.stream(inv.getStorageContents()).map(v->v==null?null:v.clone()).toArray(ItemStack[]::new);
        if(!inv.removeItem(new ItemStack(o.pay,o.price)).isEmpty()||(item!=null&&!give(p,item))){
            inv.setStorageContents(old);send(p,"Inventar voll oder Zahlung fehlgeschlagen");return;
        }
        switch(o.deal){
            case ARMOUR -> {f.armour=o.level;armour(f);}
            case SHEARS -> f.shears=true;
            case AXE -> f.axe=1;
            case PICK -> {
                if(f.pick==1)inv.remove(STONE_PICKAXE);
                f.pick=o.level;
            }
            case PROTECTION -> t.protection=o.level;
            case SHARP -> t.sharp=true;
            case ALARM -> t.alarm=true;
            case FORGE -> t.forge=o.level;
            default -> {}
        }
        if(menu.upgrades)for(Pilot mate:game.pilots.values()){
            if(mate.team!=f.team||mate.player()==null||!mate.alive())continue;
            if(o.deal==Deal.PROTECTION)armour(mate);
            if(o.deal==Deal.SHARP)for(ItemStack stack:mate.player().getInventory().getContents())sharpen(stack);
            send(mate.player(),"Team · "+o.label);
        }
        send(p,"Gekauft · "+o.label+" ×"+o.amount);
    }
}
