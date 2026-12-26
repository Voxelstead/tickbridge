package aster;

import java.io.IOException;
import java.util.*;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;
import net.kyori.adventure.title.Title;
import org.bukkit.*;
import org.bukkit.command.Command;
import org.bukkit.command.CommandSender;
import org.bukkit.entity.*;
import org.bukkit.event.*;
import org.bukkit.event.player.*;
import org.bukkit.inventory.*;
import org.bukkit.plugin.java.JavaPlugin;
import org.bukkit.util.Vector;
import static net.kyori.adventure.text.Component.text;
import static net.kyori.adventure.text.format.NamedTextColor.*;

/** A single main-thread match. All timings are server ticks. */
public final class Asterfall extends JavaPlugin implements Listener {
    enum Phase { LOADING, WAITING, COUNTDOWN, RUNNING, LAST_LIGHT, RESULT, RESET }
    static final String[] IDS={"red","blue","yellow","lime"};
    static final String[] NAMES={"Rot","Blau","Gold","Limette"};
    static final NamedTextColor[] COLORS={RED,BLUE,YELLOW,GREEN};
    static final DyeColor[] DYES={DyeColor.RED,DyeColor.BLUE,DyeColor.YELLOW,DyeColor.LIME};
    static final int RESPAWN=80, SHIELD=60, GRACE=400, BEDS=12*1200, LIMIT=16*1200;
    static final int[] COSTS={2,4,8};
    static final class Pilot {
        final UUID id;
        final String name;
        int team;
        boolean ready,out,shears;
        int armour,pick,axe,kills,finals,beds,deaths;
        long expires,spawnAt,shieldUntil,lastHit;
        UUID attacker;
        Pilot(Player p,int team){id=p.getUniqueId();name=p.getName();this.team=team;}
        Player player(){return Bukkit.getPlayer(id);}
        boolean alive(){return !out && spawnAt==0 && expires==0;}
        void clear(){
            out=ready=shears=false;
            armour=pick=axe=kills=finals=beds=deaths=0;
            spawnAt=shieldUntil=expires=lastHit=0;attacker=null;
        }
    }
    static final class Team {
        boolean bed,sharp,alarm;
        int forge,protection;
        long alarmEnd;
        int destroyed,finals;
    }
    final Map<UUID,Pilot> pilots=new LinkedHashMap<>();
    final Team[] teams=new Team[4];
    Phase phase=Phase.LOADING;
    long clock,deadline,opened;
    Arena arena;
    Market market;
    Signals ui;

    @Override public void onEnable(){
        try{
            arena=new Arena(this);
            arena.prepare();
        }catch(IOException|RuntimeException e){
            getLogger().severe("Asterfall offline. "+e.getMessage());
            getServer().getPluginManager().disablePlugin(this);
        }
    }
    void open(){
        for(int i=0;i<4;i++)teams[i]=new Team();
        market=new Market(this);
        ui=new Signals(this);
        var pm=getServer().getPluginManager();
        pm.registerEvents(this,this);
        pm.registerEvents(market,this);
        pm.registerEvents(new Rules(this),this);
        phase=Phase.WAITING;
        for(var player:arena.w.getPlayers())welcome(player);
        getServer().getScheduler().runTaskTimer(this,this::step,1,1);
        getLogger().info("AF_READY cells="+arena.cells.size());
    }
    @Override public void onDisable(){
        if(arena==null)return;
        if(ui!=null){
            for(var pilot:List.copyOf(pilots.values()))leave(pilot);
            arena.reset();
            ui.close();
        }
        arena.release();
    }

    boolean playing(){return phase==Phase.RUNNING||phase==Phase.LAST_LIGHT;}
    boolean lobby(){return phase==Phase.WAITING||phase==Phase.COUNTDOWN;}
    long elapsed(){return clock-opened;}
    int count(int team){
        int n=0;
        for(var pilot:pilots.values())if(pilot.team==team&&!pilot.out)n++;
        return n;
    }
    private int available(){
        int best=-1,n=2;
        for(int i=0;i<4;i++)if(count(i)<n){best=i;n=count(i);}
        return best;
    }
    private int surviving(){
        int n=0;
        for(int i=0;i<4;i++)if(count(i)>0)n++;
        return n;
    }
    Pilot find(Player p){return pilots.get(p.getUniqueId());}
    static void send(Player p,String message){p.sendMessage(text("✦ ",GOLD).append(text(message,AQUA)));}
    void all(String message){
        for(Pilot pilot:pilots.values()){
            Player p=pilot.player();if(p!=null)send(p,message);
        }
    }
    static void title(Player p,String top,String bottom,NamedTextColor accent){
        p.showTitle(Title.title(text(top,accent),text(bottom,WHITE)));
    }
    private static void fresh(Player p,GameMode mode,Location where){
        if(p.getGameMode()==GameMode.SPECTATOR && p.getSpectatorTarget()!=null)p.setSpectatorTarget(null);
        p.closeInventory();
        p.setItemOnCursor(null);
        // Reset only player storage, worn armour and offhand. Paper 26.3's
        // clear() additionally emits two non-window equipment slots.
        var inv=p.getInventory();
        inv.setStorageContents(new ItemStack[36]);
        inv.setArmorContents(new ItemStack[4]);
        inv.setItemInOffHand(null);
        inv.setHeldItemSlot(0);
        p.setGameMode(mode);
        p.setVelocity(new Vector());
        p.setFallDistance(0);
        p.setFireTicks(0);
        for(var effect:p.getActivePotionEffects())p.removePotionEffect(effect.getType());
        p.setHealth(20);
        p.setExhaustion(0);
        p.setFreezeTicks(0);
        p.setFoodLevel(20);
        p.setSaturation(7);
        p.setAbsorptionAmount(0);
        p.setNoDamageTicks(0);
        p.setLevel(0);p.setExp(0f);
        p.teleport(where);
    }
    private void park(Pilot pilot) {
        Player p=pilot.player();
        fresh(p,GameMode.ADVENTURE,arena.spawn(pilot.team));
        ui.assign(pilot);
        send(p,"Team "+NAMES[pilot.team]+" · /af ready zum Start · /af team für die Hafenwahl");
    }
    private void spawn(Pilot pilot){
        Player p=pilot.player();
        if(p==null)return;
        pilot.spawnAt=0;pilot.lastHit=0;pilot.attacker=null;
        pilot.shieldUntil=clock+SHIELD;
        fresh(p,GameMode.SURVIVAL,arena.spawn(pilot.team));
        market.equip(pilot);
        ui.assign(pilot);
        title(p,NAMES[pilot.team],teams[pilot.team].bed?"Dein Bett schützt dich":"Letztes Leben",COLORS[pilot.team]);
    }

    @Override public boolean onCommand(CommandSender sender,Command command,String label,String[] args){
        if(!(sender instanceof Player p)){sender.sendMessage("Asterfall "+phase);return true;}
        String arg=args.length==0?"help":args[0].toLowerCase(Locale.ROOT);
        Pilot pilot=find(p);
        if(phase==Phase.LOADING){send(p,"LOADING · Arena wird geprüft");return true;}
        if(arg.equals("status")){
            send(p,"ASTERFALL "+phase+" · "+pilots.size()+"/8 · "+arena.placedCount()+" gebaut"+
                (pilot==null?"":" · "+NAMES[pilot.team]+" · "+(pilot.out?"Aus":pilot.spawnAt>0?"Rückkehr":pilot.ready?"Bereit":"Am Hafen")+
                " · Bett "+(teams[pilot.team].bed?"aktiv":"aus")+" · "+pilot.kills+" K · "+pilot.finals+" F · "+pilot.beds+" B"));
            return true;
        }
        if(arg.equals("join")&&pilot==null){
            if(!lobby()){send(p,"Die Runde läuft. Mit /af status die nächste Runde prüfen.");return true;}
            int next=available();
            if(next<0){send(p,"Alle acht Plätze sind belegt.");return true;}
            if(p.getWorld()!=arena.w||!p.getInventory().isEmpty()||!p.getItemOnCursor().isEmpty()){
                send(p,"Im Hauptlevel mit leerem Inventar beitreten.");return true;
            }
            pilot=new Pilot(p,next);
            pilots.put(pilot.id,pilot);
            park(pilot);
            checkLobby();
            return true;
        }
        if(pilot==null){send(p,"Asterfall · /af join zum Beitreten · 2 bis 8 Spieler");return true;}
        switch(arg){
            case "leave" -> {leave(pilot);send(p,"Hafen verlassen");}
            case "team" -> {
                if(!lobby()){send(p,"Teamwechsel nur vor dem Start");break;}
                int n=args.length>1?Arrays.asList(IDS).indexOf(args[1].toLowerCase(Locale.ROOT)):-1;
                if(n<0){send(p,"/af team red | blue | yellow | lime");break;}
                if(pilot.team!=n&&count(n)>=2){send(p,"Hafen voll");break;}
                pilot.team=n;pilot.ready=false;
                park(pilot);checkLobby();
            }
            case "ready" -> {
                if(!lobby()){send(p,"Runde läuft");break;}
                pilot.ready=!pilot.ready;
                all(p.getName()+(pilot.ready?" ist bereit":" wartet"));
                checkLobby();
            }
            case "shop","upgrades" -> market.open(pilot,arg.equals("upgrades"));
            case "depot" -> market.bank(pilot);
            default -> send(p,"/af team · /af ready · /af shop · /af upgrades · /af depot · /af status · /af leave");
        }
        return true;
    }
    private void checkLobby() {
        if(!lobby())return;
        if(surviving()>=2&&pilots.values().stream().allMatch(a->a.ready)){
            if(phase==Phase.WAITING){
                phase=Phase.COUNTDOWN;deadline=clock+100;
                all("Start in fünf Sekunden");
            }
        }else if(phase==Phase.COUNTDOWN){
            phase=Phase.WAITING;
            all("Warte auf zwei Häfen und alle Bereitschaftssignale");
        }
    }
    private void start(){
        phase=Phase.RUNNING;opened=clock;deadline=clock+BEDS;
        for(int i=0;i<4;i++){
            teams[i]=new Team();
            teams[i].bed=count(i)>0;
            arena.bed(i,teams[i].bed);
        }
        market.begin();
        ui.update();
        for(Pilot f:pilots.values())spawn(f);
        all("Segel gesetzt · Eisen und Gold hinter dir. Diamanten am Koi, Smaragde im Observatorium.");
        all("Türkis · Markt    Orange · Ausbau    Gold · Teamdepot    /af für Hilfe");
        getLogger().info("AF_START players="+pilots.size()+" teams="+surviving());
    }

    private void leave(Pilot f) {
        Player p=f.player();
        if(p!=null){
            fresh(p,GameMode.SPECTATOR,arena.perch());
            ui.release(p);
        }else ui.detach(f.name);
        pilots.remove(f.id);
        retire(f.team);
        checkLobby();
    }
    private void retire(int team){
        if(!playing()||count(team)>0)return;
        teams[team].bed=false;
        arena.bed(team,false);
    }
    @EventHandler public void quit(PlayerQuitEvent e){
        Pilot f=find(e.getPlayer());
        if(f==null)return;
        if(!playing()||f.out){leave(f);return;}
        if(f.alive())fall(f,null,"Verbindung");
        if(f.out){leave(f);return;}
        f.expires=clock+GRACE;
        all(f.name+" · Verbindung getrennt · 20 s Rückkehrfrist");
    }
    private void welcome(Player p){
        if(p.getWorld()!=arena.w)return;
        if(!arena.lab && p.getInventory().isEmpty() && p.getItemOnCursor().isEmpty()){
            p.setGameMode(GameMode.SPECTATOR);
            p.teleport(arena.perch());
            title(p,"Asterfall","Vier Winde · Mit /af join mitspielen",GOLD);
        }
        send(p,"Asterfall · /af join mit leerem Inventar");
    }
    @EventHandler public void returnToGame(PlayerJoinEvent e){
        var p=e.getPlayer();
        Pilot f=find(p);
        if(f==null){welcome(p);return;}
        if(f.expires==0||f.expires<clock||!playing()){leave(f);return;}
        f.expires=0;
        fresh(p,GameMode.SPECTATOR,arena.perch());
        ui.assign(f);
        send(p,"Wieder verbunden · "+NAMES[f.team]);
    }

    void bedLost(int team,Pilot breaker){
        if(!teams[team].bed)return;
        teams[team].bed=false;
        arena.bed(team,false);
        if(breaker!=null){breaker.beds++;teams[breaker.team].destroyed++;}
        all("Bett "+NAMES[team]+" zerstört"+(breaker==null?"":" von "+breaker.name));
        for(Pilot f:pilots.values())if(f.team==team&&f.player()!=null){
            title(f.player(),"Bett zerstört","Dein nächster Tod ist endgültig",RED);
        }
    }

    void fall(Pilot f,Pilot attacker,String cause){
        if(!playing()||!f.alive())return;
        Player p=f.player();
        if(attacker==null&&f.attacker!=null&&clock-f.lastHit<=200)attacker=pilots.get(f.attacker);
        boolean finalHit=!teams[f.team].bed;
        if(attacker!=null&&attacker.team!=f.team){
            attacker.kills++;
            if(finalHit){attacker.finals++;teams[attacker.team].finals++;}
            if(p!=null&&attacker.alive()&&attacker.player()!=null)market.loot(p,attacker.player());
        }
        f.deaths++;f.shieldUntil=0;
        f.attacker=null;
        f.out=finalHit;
        f.spawnAt=finalHit?0:clock+RESPAWN;
        if(p!=null){
            fresh(p,GameMode.SPECTATOR,arena.perch());
            title(p,finalHit?"Ausgeschieden":"Gefallen",finalHit?"Du schaust zu":"Rückkehr in 4 s",finalHit?RED:GOLD);
        }
        all((finalHit?"FINAL · ":"")+f.name+" · "+cause+(attacker==null?"":" · "+attacker.name));
        if(finalHit)retire(f.team);
    }

    private void finish(boolean timed) {
        if(!playing())return;
        int best=-1,score=-1;
        for(int i=0;i<4;i++)if(count(i)>0){
            int points=count(i)*1000+teams[i].destroyed*100+teams[i].finals;
            if(points>score){best=i;score=points;}else if(points==score)best=-1;
        }
        phase=Phase.RESULT;deadline=clock+140;
        String winner=best<0?"Unentschieden":"Sieg · "+NAMES[best];
        all(winner+(timed?" · Zeitlimit":""));
        getLogger().info("AF_RESULT winner="+(best<0?"draw":IDS[best])+" placed="+arena.placedCount());
        for(Pilot f:pilots.values()){
            Player p=f.player();
            if(p==null)continue;
            p.closeInventory();
            title(p,winner,f.kills+" Kills · "+f.finals+" Final · "+f.beds+" Betten",GOLD);
            p.setGameMode(GameMode.SPECTATOR);
        }
    }

    private void reset(){
        phase=Phase.RESET;
        arena.reset();market.reset();
        for(int i=0;i<4;i++)teams[i]=new Team();
        for(Pilot f:List.copyOf(pilots.values())){
            if(f.player()==null){ui.detach(f.name);pilots.remove(f.id);continue;}
            f.clear();park(f);
        }
        phase=Phase.WAITING;
        all("Neue Runde · /af ready");
        getLogger().info("AF_RESET placed="+arena.placedCount());
    }
    private void step(){
        clock++;
        if(phase==Phase.COUNTDOWN&&clock>=deadline)start();
        if(playing()){
            for(Pilot f:pilots.values()){
                if(f.out)continue;
                if(f.expires>0){
                    if(f.expires<=clock){
                        f.expires=0;f.out=true;retire(f.team);all(f.name+" · Rückkehrfrist abgelaufen");
                    }
                    continue;
                }
                Player p=f.player();
                if(p==null)continue;
                if(f.spawnAt>0){
                    if(clock>=f.spawnAt)spawn(f);
                    continue;
                }
                Location l=p.getLocation();
                if(l.getY()<Arena.Y-15||!arena.covers(l)){
                    fall(f,null,"Abgrund");continue;
                }
                if(clock%5==0)market.alarm(f,l);
            }
            if(surviving()<=1||elapsed()>=LIMIT)finish(elapsed()>=LIMIT);
            else{
                if(phase==Phase.RUNNING&&clock>=deadline){
                    phase=Phase.LAST_LIGHT;deadline=opened+LIMIT;
                    for(int i=0;i<4;i++)bedLost(i,null);
                    all("Letztes Licht · alle Betten erloschen");
                }
                market.tick();
            }
        }else if(phase==Phase.RESULT&&clock>=deadline)reset();
        else if(lobby()&&clock%10==0)for(Pilot f:pilots.values()){
            Player p=f.player();
            if(p!=null&&p.getLocation().getY()<Arena.Y-8)park(f);
        }
        if(clock%10==0)ui.update();
    }
}
