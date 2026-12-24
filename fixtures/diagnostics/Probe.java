package dev.voxelstead;

import org.bukkit.command.Command;
import org.bukkit.command.CommandSender;
import org.bukkit.plugin.java.JavaPlugin;

// Isolated project-mode test only. Exercise Paper's real exception handling.
public final class Probe extends JavaPlugin {
    @Override public boolean onCommand(CommandSender sender, Command cmd, String alias, String[] args) {
        getLogger().warning("token=synthetic-redaction-canary");
        throw new IllegalStateException("Widget configuration failed",
            new IllegalArgumentException("Invalid widget size"));
    }
}
