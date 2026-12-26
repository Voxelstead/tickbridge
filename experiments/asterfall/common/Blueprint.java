package aster;

import java.io.*;
import java.util.*;
import java.util.zip.GZIPInputStream;
import org.bukkit.Bukkit;
import org.bukkit.World;
import org.bukkit.block.Block;
import org.bukkit.block.data.BlockData;

/** All coordinates and all materials come from the pinned jar, never chat or a remote file. */
final class Blueprint {
    static final int FLOOR = 96;
    record Cell(int x, int y, int z, BlockData data) {
        Block block(World w) { return w.getBlockAt(x, y, z); }
        boolean matches(World w) { return data.equals(block(w).getBlockData()); }
    }

    static List<Cell> load() throws IOException {
        try (var stream = Blueprint.class.getResourceAsStream("/arena.af");
             var in = new DataInputStream(new BufferedInputStream(new GZIPInputStream(Objects.requireNonNull(stream))))) {
            if (!line(in).equals("ASTER1")) throw new IOException("wrong format");
            int count = Integer.parseInt(line(in));
            if (count < 1 || count > 2048) throw new IOException("bad palette");
            var palette = new BlockData[count];
            for (int i=0; i<count; i++) palette[i] = Bukkit.createBlockData("minecraft:" + line(in));
            int size = Integer.parseInt(line(in));
            if (size < 1 || size > 200000) throw new IOException("bad cell count");
            var cells = new ArrayList<Cell>(size);
            var seen = new BitSet();
            for (int i=0; i<size; i++) {
                int x=in.readByte(), y=in.readByte(), z=in.readByte(), id=in.readUnsignedShort();
                int key=((y+64)*256+z+128)*256+x+128;
                if (Math.abs(x)>100 || Math.abs(z)>100 || y < -40 || y>64 || id>=count || seen.get(key))
                    throw new IOException("invalid or duplicate cell");
                seen.set(key);
                cells.add(new Cell(x,FLOOR+y,z,palette[id]));
            }
            if (in.read()!=-1) throw new IOException("trailing bytes");
            return List.copyOf(cells);
        }
    }

    private static String line(DataInputStream in) throws IOException {
        StringBuilder text=new StringBuilder();
        while (text.length() <= 256) {
            int c=in.readUnsignedByte();
            if (c=='\n') return text.toString();
            if (c<32 || c>126) throw new IOException("invalid header");
            text.append((char)c);
        }
        throw new IOException("too long");
    }
}
