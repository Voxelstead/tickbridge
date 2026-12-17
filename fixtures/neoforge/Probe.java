package dev.voxelstead;

import net.neoforged.fml.common.Mod;
import net.neoforged.bus.api.IEventBus;
import net.neoforged.neoforge.network.event.RegisterPayloadHandlersEvent;
import net.minecraft.network.protocol.common.custom.CustomPacketPayload;
import net.minecraft.network.codec.StreamCodec;
import net.minecraft.resources.Identifier;

@Mod("tickbridge_probe")
public final class Probe {
    public Probe(IEventBus events) {
        System.out.println("TICKBRIDGE_MOD_READY neoforge " + System.getProperty("tickbridge.run"));
        if (Boolean.getBoolean("tickbridge.required")) events.addListener(Probe::requireClient);
    }
    private record Handshake() implements CustomPacketPayload {
        static final Type<Handshake> ID = new Type<>(Identifier.fromNamespaceAndPath("tickbridge_probe", "client"));
        public Type<Handshake> type() { return ID; }
    }
    private static void requireClient(RegisterPayloadHandlersEvent event) {
        event.registrar("1").playToServer(Handshake.ID, StreamCodec.unit(new Handshake()), (data, context) -> {});
    }
}
