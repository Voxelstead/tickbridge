import com.mojang.blaze3d.pipeline.RenderTarget;
import net.minecraft.client.Minecraft;

final class ClientApi {
    static boolean visible(Minecraft m) { return m.gui.screen() == null && m.gui.overlay() == null; }
    static RenderTarget target(Minecraft m) { return m.gameRenderer.mainRenderTarget(); }
}
