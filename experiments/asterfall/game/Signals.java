package aster;

import io.papermc.paper.scoreboard.numbers.NumberFormat;
import java.util.*;
import net.kyori.adventure.bossbar.BossBar;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;
import net.kyori.adventure.text.format.TextDecoration;
import org.bukkit.*;
import org.bukkit.entity.*;
import org.bukkit.scoreboard.*;
import static aster.Asterfall.*;
import static net.kyori.adventure.text.Component.text;
import static net.kyori.adventure.text.format.NamedTextColor.*;

/** One shared scoreboard; personal stats use the action bar. */
final class Signals {
    private final Asterfall game;
    private final Scoreboard board=Bukkit.getScoreboardManager().getNewScoreboard();
    private final Objective sidebar;
    private final BossBar bar=BossBar.bossBar(text("Asterfall"),1f,BossBar.Color.YELLOW,BossBar.Overlay.PROGRESS);
    private final List<TextDisplay> signs=new ArrayList<>();
    private final Component[] lines=new Component[12];

    Signals(Asterfall game) {
        this.game=game;
        sidebar=board.registerNewObjective("asterfall",Criteria.DUMMY,text("✦  ASTERFALL  ✦",GOLD,TextDecoration.BOLD));
        sidebar.setDisplaySlot(DisplaySlot.SIDEBAR);
        for(int i=0;i<4;i++){
            var team=board.registerNewTeam(IDS[i]);
            team.color(COLORS[i]);
            team.prefix(text("["+Asterfall.NAMES[i].charAt(0)+"] ",COLORS[i]));
            team.setAllowFriendlyFire(false);
            team.setOption(org.bukkit.scoreboard.Team.Option.COLLISION_RULE,org.bukkit.scoreboard.Team.OptionStatus.FOR_OTHER_TEAMS);
        }
        for(int i=0;i<4;i++){
            sign(game.arena.base(i,0,-7).add(0,1.52,0),text("Schmiede",GOLD));
            sign(game.arena.base(i,-4,-4).add(0,1.22,0),text("Markt",AQUA));
            sign(game.arena.base(i,4,-4).add(0,1.22,0),text("Ausbau",GOLD));
            sign(game.arena.point(i,Arena.SIDE,-Arena.SIDE,1.6),text("Diamant",AQUA));
        }
        sign(game.arena.point(0,0,0,1.6),text("Smaragd",GREEN));
        for(int i=0;i<4;i++)sign(game.arena.base(i,2,-8).add(0,1.75,0),text("Depot",YELLOW));
    }
    private void sign(Location at,Component name) {
        var e=game.arena.w.spawn(at,TextDisplay.class);
        e.setPersistent(false);
        e.setInvulnerable(true);
        e.setBillboard(Display.Billboard.CENTER);
        e.setShadowed(true);
        e.setBackgroundColor(Color.fromARGB(148,10,26,38));
        e.setViewRange(.46f);
        e.text(name);
        signs.add(e);
    }
    void assign(Pilot f) {
        Player p=f.player();
        board.getTeam(IDS[f.team]).addEntry(f.name);
        p.setScoreboard(board);
        p.showBossBar(bar);
    }
    void detach(String name){
        var t=board.getEntryTeam(name);
        if(t!=null)t.removeEntry(name);
    }
    void release(Player p){
        detach(p.getName());
        p.setScoreboard(Bukkit.getScoreboardManager().getMainScoreboard());
        p.hideBossBar(bar);
    }
    void close(){for(var sign:signs)sign.remove();}
    private static String time(long ticks){
        long seconds=(Math.max(0,ticks)+19)/20;
        return seconds/60+":"+(seconds%60<10?"0":"")+seconds%60;
    }
    private void line(int row,Component c){
        if(c.equals(lines[row]))return;
        lines[row]=c;
        var s=sidebar.getScore("af"+row);
        s.setScore(12-row);
        s.customName(c);
        s.numberFormat(NumberFormat.blank());
    }
    void update() {
        var phase=game.phase;
        long remaining=game.deadline-game.clock;
        String status=switch(phase){
            case WAITING -> "Hafenwahl · /af ready";
            case COUNTDOWN -> "Start in "+time(remaining);
            case RUNNING -> "Bettfall · "+time(remaining);
            case LAST_LIGHT -> "Letztes Licht · "+time(remaining);
            case RESULT -> "Neue Runde in "+time(remaining);
            default -> "Vorbereitung";
        };
        long pulse=Market.PULSE-game.elapsed()%Market.PULSE;
        if(game.playing()){
            bar.name(text("☀  Sonnenwende  ·  "+time(pulse)+"  ·  Mitte halten",GOLD));
            bar.progress(1-(float)pulse/Market.PULSE);
        }else{
            bar.name(text("✦  "+status,AQUA));bar.progress(1);
        }
        line(0,text("Vier Winde   "+game.pilots.size()+"/8",AQUA));
        line(1,text(status,WHITE));
        line(2,text("────────────",DARK_GRAY));
        for(int i=0;i<4;i++){
            var t=game.teams[i];
            int n=game.count(i);
            String beds=game.lobby()?"  "+n+"/2":n==0?"  ×":t.bed?"  ◆  "+n:"  "+n+" übrig";
            line(3+i,text(Asterfall.NAMES[i]+beds,COLORS[i]));
            if(game.lobby()){
                signs.get(4*i).text(text("Schmiede",GOLD));
                signs.get(4*i+3).text(text("Diamant",AQUA));
            }else if(game.playing()){
                signs.get(4*i).text(text("Schmiede "+(t.forge+1),GOLD).append(text("\nEisen "+game.market.stock(3*i)+"\nGold "+game.market.stock(3*i+1),WHITE)));
                signs.get(4*i+3).text(text("Diamant\n"+game.market.stock(3*i+2),AQUA));
            }
        }
        if(game.lobby())signs.get(16).text(text("Smaragd",GREEN));
        if(game.playing())signs.get(16).text(text("Smaragd\n"+game.market.stock(12),GREEN));
        line(7,text("────────────",DARK_GRAY));
        line(8,text(game.playing()?"◆ Bett intakt":"/af team · /af ready",YELLOW));
        for(Pilot f:game.pilots.values()){
            Player p=f.player();
            if(p==null)continue;
            String detail=game.lobby()?f.ready?"Bereit":"Mit /af ready bestätigen":
                f.out?"Zuschauer":f.spawnAt>0?"Rückkehr "+time(f.spawnAt-game.clock):
                f.shieldUntil>game.clock?"Startschutz "+time(f.shieldUntil-game.clock):
                f.kills+" Kills · "+f.finals+" Final · "+f.beds+" Betten";
            p.sendActionBar(text("◆ "+Asterfall.NAMES[f.team]+"  ",COLORS[f.team]).append(text(detail,WHITE)));
        }
    }
}
