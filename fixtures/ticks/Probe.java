package dev.voxelstead;

import com.destroystokyo.paper.event.server.ServerTickEndEvent;
import org.bukkit.event.EventHandler;
import org.bukkit.event.Listener;
import org.bukkit.plugin.java.JavaPlugin;
import java.nio.file.Files;
import java.nio.file.Path;
import java.io.IOException;

public final class Probe extends JavaPlugin implements Listener {
    private final StringBuilder rows = new StringBuilder();
    @Override public void onEnable() { getServer().getPluginManager().registerEvents(this, this); }
    @EventHandler public void tick(ServerTickEndEvent e) {
        if (rows.length() < 2000000)
            rows.append(System.currentTimeMillis()).append(',').append(e.getTickDuration()).append('\n');
    }
    @Override public void onDisable() {
        try {
            Files.writeString(Path.of("ticks.csv"), rows);
        } catch (IOException ex) { throw new IllegalStateException(ex); }
    }
}
