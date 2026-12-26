package aster;

import java.io.*;
import java.nio.file.*;
import java.util.Objects;
import static java.nio.charset.StandardCharsets.UTF_8;
import org.bukkit.Bukkit;
import org.bukkit.Location;
import org.bukkit.block.data.BlockData;
import org.bukkit.block.structure.Mirror;
import org.bukkit.block.structure.StructureRotation;
import org.bukkit.plugin.java.JavaPlugin;

/** Operator-provided test cases only. No game access needed. */
public final class Turns extends JavaPlugin {
    private static final StructureRotation[] STEPS={
        StructureRotation.NONE,StructureRotation.CLOCKWISE_90,
        StructureRotation.CLOCKWISE_180,StructureRotation.COUNTERCLOCKWISE_90
    };

    @Override public void onEnable(){
        if(!"127.0.0.1".equals(getServer().getIp()) || getServer().getPort()!=45263 ||
            !getServer().hasWhitelist() || getServer().getPluginManager().getPlugin("AgentObserver")==null)
            throw new IllegalStateException("requires the isolated local Observer fixture");
        try {
            var output=Files.createDirectories(getDataFolder().toPath()).resolve("output.tsv");
            try(var in=new BufferedReader(new InputStreamReader(Objects.requireNonNull(getResource("states.txt")),UTF_8));
                var out=Files.newBufferedWriter(output,UTF_8,StandardOpenOption.CREATE_NEW)){
                var origin=new Location(Bukkit.getWorlds().getFirst(),0,0,0);
                int rows=0;
                for(String label;(label=in.readLine())!=null;){
                    if(label.length()>256||++rows>65536)throw new IOException("invalid state fixture");
                    BlockData original=Bukkit.createBlockData("minecraft:"+label);
                    for(int i=0;i<8;i++){
                        if(i!=0)out.write('\t');
                        BlockData step=original.clone();
                        if(i>=4)step.mirror(Mirror.FRONT_BACK);
                        if(i%4!=0)step.rotate(STEPS[i%4]);
                        out.write(step.getAsString(false));
                    }
                    out.write('\t');
                    var shape=original.getCollisionShape(origin);
                    for(var b:shape.getBoundingBoxes()){
                        out.write(b.getMinX()+","+b.getMinY()+","+b.getMinZ()+","+b.getMaxX()+","+b.getMaxY()+","+b.getMaxZ()+";");
                    }
                    out.newLine();
                }
            }
        } catch (IOException e){throw new UncheckedIOException(e);}
    }
}
