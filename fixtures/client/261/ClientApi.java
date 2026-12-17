import com.mojang.blaze3d.pipeline.RenderTarget;
import net.minecraft.client.Minecraft;

final class ClientApi {
    static boolean visible(Minecraft m) { return m.screen == null && m.getOverlay() == null; }
    static RenderTarget target(Minecraft m) { return m.getMainRenderTarget(); }
}
