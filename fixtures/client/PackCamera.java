import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.List;
import java.util.concurrent.*;
import java.util.function.Supplier;

import net.minecraft.client.Minecraft;
import net.minecraft.client.Screenshot;
import net.minecraft.client.main.Main;
import net.minecraft.resources.Identifier;
import net.minecraft.world.item.Items;

// All game access runs on Minecraft's render thread. The controller reads
// only its own disposable game directory, never a launcher's user profile.
public final class PackCamera {
    static Path home;
    static <T> T execute(Minecraft client, Supplier<T> work) throws Exception {
        var result = new CompletableFuture<T>();
        client.execute(() -> {
            try { result.complete(work.get()); }
            catch (Throwable ex) { result.completeExceptionally(ex); }
        });
        return result.get(25, TimeUnit.SECONDS);
    }
    static boolean ready(Minecraft m) {
        if (m.options == null || m.player == null || m.level == null) return false;
        m.options.pauseOnLostFocus = false;
        return ClientApi.visible(m);
    }
    static void shoot(Minecraft m, String label) throws Exception {
        String file = label + ".zip";
        String id = "file/" + file;
        // The first variant is selected before launch. A single in-world
        // reload switches to the negative control after a stable capture.
        boolean selected = execute(m, () -> m.getResourcePackRepository().getSelectedIds().contains(id));
        if (!selected) {
            var reload = execute(m, () -> {
                var packs = m.getResourcePackRepository();
                packs.reload();
                packs.setSelected(List.of(id));
                return m.reloadResourcePacks();
            });
            reload.get(45, TimeUnit.SECONDS);
        }
        int stable = 0;
        for (int i = 0; i < 350 && stable < 18; i++) {
            Thread.sleep(100);
            boolean valid = execute(m, () -> ready(m) &&
                m.player.getMainHandItem().is(Items.STICK) && m.player.getOffhandItem().is(Items.FEATHER));
            stable = valid ? stable + 1 : 0;
        }
        if (stable < 18) throw new Exception("Held items were not ready");
        var done = new CompletableFuture<Void>();
        execute(m, () -> {
            if (!m.getResourcePackRepository().getSelectedIds().contains(id))
                throw new IllegalStateException("Pack is not selected");
            for (String item : List.of("stick", "feather")) {
                var resource = m.getResourceManager().getResource(
                    Identifier.fromNamespaceAndPath("minecraft", "items/" + item + ".json")).orElseThrow();
                if (!resource.sourcePackId().equals(id)) throw new IllegalStateException("Item is shadowed");
            }
            Screenshot.grab(m.gameDirectory, label + ".png", ClientApi.target(m), 1, msg -> done.complete(null));
            return true;
        });
        done.get(15, TimeUnit.SECONDS);
        String hash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
            .digest(Files.readAllBytes(home.resolve("resourcepacks").resolve(file))));
        if (!Files.isRegularFile(home.resolve("screenshots").resolve(label + ".png")))
            throw new Exception("Missing framebuffer capture");
        Files.writeString(home.resolve(label + ".active"), hash);
    }
    static void control() throws Exception {
        for (int i = 0; i < 1200; i++) {
            Thread.sleep(100);
            Minecraft m = Minecraft.getInstance();
            if (m == null || !execute(m, () -> ready(m))) continue;
            boolean resume = Boolean.getBoolean("tickbridge.resume");
            String suffix = resume ? "-second" : "";
            Files.writeString(home.resolve("joined" + suffix), "ok");
            for (int n = 0; n < 200 && !Files.exists(home.resolve("equipped" + suffix)); n++) Thread.sleep(100);
            if (!resume) shoot(m, "expected");
            shoot(m, "swapped");
            m.execute(m::stop);
            return;
        }
        throw new Exception("No playable client within the deadline");
    }
    public static void main(String[] args) throws Exception {
        home = Path.of(System.getProperty("tickbridge.dir"));
        Thread controller = new Thread(() -> {
            try { control(); } catch (Throwable ex) { ex.printStackTrace(); System.exit(3); }
        }, "Tickbridge visual proof");
        controller.setDaemon(true);
        controller.start();
        Main.main(args);
    }
}
