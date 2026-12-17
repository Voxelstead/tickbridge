package dev.voxelstead;

import net.fabricmc.api.ModInitializer;

public final class Probe implements ModInitializer {
    @Override public void onInitialize() {
        System.out.println("TICKBRIDGE_MOD_READY fabric " + System.getProperty("tickbridge.run"));
    }
}
