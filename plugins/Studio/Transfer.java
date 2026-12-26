package mcp;

import static mcp.Studio.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.*;
import java.util.*;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.bukkit.Bukkit;
import org.bukkit.block.data.BlockData;

/** One authenticated transfer between consecutive processes holding the same
 * lab lease. No config, tile contents, world files or Java object streams.
 * The manager chooses both session IDs and removes the files on every exit. */
final class Transfer {
    private static final int LIMIT = 32 * 1024 * 1024;
    private static final int TAG = 32;
    final Map<Pos,Owned> owned = new HashMap<>();
    final Map<String,Edit> history = new LinkedHashMap<>();
    final Map<UUID,Integer> sequences = new HashMap<>();
    int historyCells;

    private static Mac auth(SecretKeySpec key, UUID session) throws GeneralSecurityException {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(key);
        mac.update(("tickbridge/studio/transfer/v1/" + session).getBytes(StandardCharsets.US_ASCII));
        return mac;
    }

    private static final class Writer extends DataOutputStream {
        // Referential identity, including buried versions, matters for undo.
        private final IdentityHashMap<Stamp,Integer> stamps = new IdentityHashMap<>();
        private final Map<BlockData,Integer> states = new HashMap<>();
        private final long now = System.nanoTime();
        private final UUID world;
        Writer(OutputStream out, UUID world) throws IOException {
            super(out);
            this.world = world;
            uuid(world);
            writeLong(System.currentTimeMillis());
        }
        void uuid(UUID id) throws IOException {
            writeLong(id.getMostSignificantBits());
            writeLong(id.getLeastSignificantBits());
        }
        void pos(Pos at) throws IOException {
            writeInt(at.x());
            writeInt(at.y());
            writeInt(at.z());
        }
        void stamp(Stamp value) throws IOException {
            Integer id = stamps.get(value);
            if (id!=null) { writeInt(id); return; }
            if (!world.equals(value.world())) throw new IOException("wrong world");
            int next=stamps.size();
            stamps.put(value,next);
            writeInt(next);
            uuid(value.owner());
            writeLong(Math.clamp(now-value.created(),0L,TTL));
        }
        void state(BlockData block) throws IOException {
            Integer id=states.get(block);
            if (id!=null) { writeInt(id); return; }
            int next=states.size();
            states.put(block,next);
            writeInt(next);
            writeUTF(block.getAsString());
        }
    }

    static void saveIfRequested(Path dir, UUID session, SecretKeySpec key, UUID world,
            Map<Pos,Owned> owned, Map<String,Edit> history, Map<UUID,Integer> sequences)
            throws IOException, GeneralSecurityException {
        Path request=dir.resolve("transfer-"+session+".request");
        if (!Files.isRegularFile(request,LinkOption.NOFOLLOW_LINKS)) return;
        Files.delete(request);
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        try (Writer out = new Writer(buf,world)) {
            out.writeInt(sequences.size());
            for (var entry:sequences.entrySet()) {
                out.uuid(entry.getKey());
                out.writeInt(entry.getValue());
            }
            out.writeInt(owned.size());
            for (var entry:owned.entrySet()) {
                out.pos(entry.getKey());
                out.stamp(entry.getValue().stamp());
                out.state(entry.getValue().data());
            }
            out.writeInt(history.size());
            for (var entry:history.entrySet()) {
                Edit edit=entry.getValue();
                out.writeUTF(entry.getKey());
                out.stamp(edit.stamp());
                out.writeInt(edit.changes().size());
                for (Change c:edit.changes()) {
                    out.pos(c.cell().pos());
                    out.state(c.cell().before());
                    out.state(c.cell().after());
                    out.writeBoolean(c.previous()!=null);
                    if (c.previous()!=null) out.stamp(c.previous().stamp());
                }
            }
        }
        if (buf.size()>LIMIT-TAG) throw new IOException("transfer size");
        byte[] body=buf.toByteArray();
        byte[] tag=auth(key,session).doFinal(body);
        try (OutputStream out=Files.newOutputStream(dir.resolve("transfer-"+session+".bin"),
                StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE)) {
            out.write(tag);
            out.write(body);
        }
    }

    private static final class Reader extends DataInputStream {
        private final List<Stamp> stamps = new ArrayList<>();
        private final List<BlockData> states = new ArrayList<>();
        private final UUID world;
        private final long origin;
        Reader(InputStream in, UUID world) throws IOException {
            super(in);
            this.world=world;
            if (!world.equals(uuid())) throw new IOException("wrong world");
            long elapsed=System.currentTimeMillis()-readLong();
            if (elapsed<0 || elapsed>180_000) throw new IOException("expired transfer");
            origin=System.nanoTime()-(elapsed+1)*1_000_000L;
        }
        int count(int max) throws IOException {
            int n=readInt();
            if (n<0 || n>max) throw new IOException("transfer bounds");
            return n;
        }
        UUID uuid() throws IOException { return new UUID(readLong(),readLong()); }
        Pos pos() throws IOException { return new Pos(readInt(),readInt(),readInt()); }
        Stamp stamp() throws IOException {
            int id=count(stamps.size());
            if (id==stamps.size()) {
                UUID owner=uuid();
                long age=readLong();
                if (age<0 || age>TTL) throw new IOException("invalid age");
                stamps.add(new Stamp(owner,world,origin-age));
            }
            return stamps.get(id);
        }
        BlockData state() throws IOException {
            int id=count(states.size());
            if (id==states.size()) states.add(Bukkit.createBlockData(readUTF()));
            return states.get(id);
        }
    }

    static Transfer load(Path dir, UUID session, SecretKeySpec key, UUID world)
            throws IOException, GeneralSecurityException {
        Path file=dir.resolve("transfer-"+session+".bin");
        byte[] data;
        try (InputStream stream=Files.newInputStream(file,LinkOption.NOFOLLOW_LINKS)) {
            data=stream.readNBytes(LIMIT+1);
        }
        Files.delete(file);
        if (data.length<=TAG || data.length>LIMIT) throw new IOException("transfer size");
        Mac mac=auth(key,session);
        mac.update(data,TAG,data.length-TAG);
        if (!MessageDigest.isEqual(Arrays.copyOf(data,TAG),mac.doFinal()))
            throw new IOException("invalid transfer");
        Transfer next=new Transfer();
        try (Reader in=new Reader(new ByteArrayInputStream(data,TAG,data.length-TAG),world)) {
            for (int n=in.count(8);n>0;n--) next.sequences.put(in.uuid(),in.readInt());
            for (int n=in.count(MAX_CELLS);n>0;n--) next.owned.put(in.pos(),new Owned(in.stamp(),in.state()));
            for (int n=in.count(MAX_UNDO);n>0;n--) {
                String ref=in.readUTF();
                Stamp stamp=in.stamp();
                int size=in.count(MAX_CELLS-next.historyCells);
                List<Change> changes=new ArrayList<>(size);
                for (int i=0;i<size;i++) {
                    Cell c=new Cell(in.pos(),in.state(),in.state());
                    // The preceding stamp was retained only for an exact match.
                    Owned previous=in.readBoolean()?new Owned(in.stamp(),c.before()):null;
                    changes.add(new Change(c,previous));
                }
                next.history.put(ref,new Edit(stamp,List.copyOf(changes)));
                next.historyCells+=size;
            }
            if (in.available()!=0) throw new IOException("trailing bytes");
        }
        return next;
    }
}
