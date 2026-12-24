package dev.voxelstead;

import net.minecraftforge.fml.common.Mod;

/** Server-only witness. No client channels or gameplay changes. */
@Mod("tickbridge_probe")
public final class Probe {
    public Probe() {
        System.out.println("TICKBRIDGE_MOD_READY forge " + System.getProperty("tickbridge.run"));
    }
}
