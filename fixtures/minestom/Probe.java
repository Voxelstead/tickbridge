package dev.voxelstead;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.util.concurrent.atomic.AtomicReference;
import net.kyori.adventure.text.Component;
import net.minestom.server.Auth;
import net.minestom.server.MinecraftServer;
import net.minestom.server.coordinate.Pos;
import net.minestom.server.event.player.AsyncPlayerConfigurationEvent;
import net.minestom.server.event.player.PlayerMoveEvent;
import net.minestom.server.event.player.PlayerSpawnEvent;
import net.minestom.server.event.server.ServerListPingEvent;
import net.minestom.server.instance.block.Block;
import net.minestom.server.item.ItemStack;
import net.minestom.server.item.Material;
import net.minestom.server.ping.Status;

public final class Probe {
    public static void main(String[] args) throws Exception {
        var server = MinecraftServer.init(new Auth.Offline());
        var instance = MinecraftServer.getInstanceManager().createInstanceContainer();
        instance.setGenerator(unit -> unit.modifier().fillHeight(0, 40, Block.STONE));
        var events = MinecraftServer.getGlobalEventHandler();
        var lastPosition = new AtomicReference<>(new Pos(0.5, 40, 0.5));
        var saved = new AtomicReference<>(ItemStack.AIR);
        events.addListener(ServerListPingEvent.class, event -> event.setStatus(
            Status.builder(event.getStatus()).description(Component.text(args[1])).build()));
        events.addListener(AsyncPlayerConfigurationEvent.class, event -> {
            if (!event.getPlayer().getUsername().equals("LabAlice")) {
                event.getPlayer().kick(Component.text("Private fixture"));
                return;
            }
            event.setSpawningInstance(instance);
            event.getPlayer().setRespawnPoint(lastPosition.get());
        });
        events.addListener(PlayerSpawnEvent.class, e -> e.getPlayer().getInventory().setItemStack(0, saved.get()));
        events.addListener(PlayerMoveEvent.class, e -> lastPosition.set(e.getNewPosition()));
        server.start("127.0.0.1", Integer.parseInt(args[0]));
        System.out.println("TICKBRIDGE_READY " + args[1]);
        var input = new BufferedReader(new InputStreamReader(System.in));
        for (String line; (line = input.readLine()) != null && !line.equals("stop"); ) {
            if (line.equals("give LabAlice minecraft:stone 3")) {
                var player = MinecraftServer.getConnectionManager().getOnlinePlayerByUsername("LabAlice");
                if (player != null) {
                    player.getInventory().setItemStack(0, ItemStack.of(Material.STONE, 3));
                    saved.set(player.getInventory().getItemStack(0));
                }
            }
        }
        MinecraftServer.stopCleanly();
    }
}
