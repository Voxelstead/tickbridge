// Developer-only probe for the pinned server bundles. No world, client,
// socket, resource pack or additional library is required. Only static
// properties are exported. A world or actor query makes the property unknown.
import java.lang.reflect.*;
import java.nio.file.*;
import java.util.*;

final class OutlineProbe {
    // Public entry points in the official server mappings before 26.1.
    // SharedConstants Bootstrap BlockPos Block BlockGetter CollisionContext VoxelShape AABB Direction SupportType FallingBlock LevelReader Fluids
    private static String[] types(String version) {
        return (switch (version) {
            case "1.20.5" -> "aa alh iz dfa dbf evx ewl evn je dnb dhw dcc enx";
            case "1.20.6" -> "aa alh iz dfb dbg evy ewm evo je dnc dhx dcd eny";
            case "1.21", "1.21.1" -> "ab akt jd dfy dcc exh exv ewx ji doa diu dcz epf";
            case "1.21.2" -> "ab amb jh dkl dgm fcc fcr fbs jm dsp dni dhk etx";
            case "1.21.3" -> "ab amb jh dkm dgn fcd fcs fbt jm dsq dnj dhl ety";
            case "1.21.4" -> "ab akx ji djn dfo fbg fbv faw jn drt dmk dgm etb";
            case "1.21.5" -> "ac alt iw dno djn fgh fgw ffx jc dvz dqm dkm eyb";
            case "1.21.6", "1.21.7", "1.21.8" -> "ac amg jb dpz dly fix fjm fin jh dyl dsy dmx fam";
            case "1.21.9", "1.21.10" -> "ac aml ja duv dqu fom fpc foc jg edl dxw drt fgb";
            case "1.21.11" -> "w amv is dzq dvt ftr fug fth iz eig ecr dwr flc";
            default -> "net.minecraft.SharedConstants net.minecraft.server.Bootstrap "
                    +"net.minecraft.core.BlockPos net.minecraft.world.level.block.Block "
                    +"net.minecraft.world.level.BlockGetter net.minecraft.world.phys.shapes.CollisionContext "
                    +"net.minecraft.world.phys.shapes.VoxelShape net.minecraft.world.phys.AABB "
                    +"net.minecraft.core.Direction net.minecraft.world.level.block.SupportType "
                    +"net.minecraft.world.level.block.FallingBlock net.minecraft.world.level.LevelReader "
                    +"net.minecraft.world.level.material.Fluids";
        }).split(" ");
    }

    private static final class Dynamic extends RuntimeException {}
    private static Object guard(Class<?> type) {
        return Proxy.newProxyInstance(OutlineProbe.class.getClassLoader(),new Class<?>[]{type},
            (obj,method,args)->{throw new Dynamic();});
    }

    private static Object[] values(Class<?> cls,String names) throws ReflectiveOperationException {
        var fields=names.split(" ");
        var values=new Object[fields.length];
        for(int i=0;i<values.length;i++)values[i]=cls.getField(fields[i]).get(null);
        return values;
    }

    private final Method boxes,empty;
    private final Field[] coords=new Field[6];
    private OutlineProbe(Class<?> shape,Class<?> box,boolean named) throws ReflectiveOperationException {
        boxes=shape.getMethod(named?"toAabbs":"e");
        empty=shape.getMethod(named?"isEmpty":"c");
        String[] fields=(named?"minX minY minZ maxX maxY maxZ":"a b c d e f").split(" ");
        for(int i=0;i<6;i++)coords[i]=box.getField(fields[i]);
    }

    private String sample(Object state, Method call, Method special, Object world, Object pos, Object actor)
            throws ReflectiveOperationException {
        try {
            // Some blocks override the hit face with a second intersection.
            // Exclude them until that rule can be checked as well.
            if(special!=null && !(boolean)empty.invoke(special.invoke(state,world,pos)))return "?";
            return encode(call.invoke(state,world,pos,actor),special==null?64:32);
        }catch(InvocationTargetException e){
            if(e.getCause() instanceof Dynamic)return "?";
            throw e;
        }
    }

    private String encode(Object shape,int ceiling) throws ReflectiveOperationException {
        var list=(List<?>)boxes.invoke(shape);
        if(list.size()>16)return "?";
        StringJoiner row=new StringJoiner(" ");
        for(var box:list)for(int k=0;k<6;k++){
            double v=32*coords[k].getDouble(box);
            int max=k==4?ceiling:32;
            if(v!=Math.rint(v)||v<0||v>max)return "?";
            row.add(Integer.toString((int)v));
        }
        return row.toString();
    }

    public static void main(String[] args) throws Exception {
        String[] names=types(args[0]);
        int protocol=Integer.parseInt(args[1]), count=Integer.parseInt(args[2]);
        boolean named=protocol>=775,early=protocol<768;
        Class.forName(names[0]).getMethod(named?"tryDetectVersion":"a").invoke(null);
        Class.forName(names[1]).getMethod(named?"bootStrap":"a").invoke(null);
        Class<?> pos=Class.forName(names[2]), block=Class.forName(names[3]);
        Class<?> world=Class.forName(names[4]), actor=Class.forName(names[5]);
        var probe=new OutlineProbe(Class.forName(names[6]),Class.forName(names[7]),named);
        Object zero=pos.getField(named?"ZERO":"c").get(null);
        Object blocks=guard(world), context=guard(actor);
        var byId=block.getMethod(named?"stateById":"a",int.class);
        Class<?> state=byId.getReturnType();
        var offset=state.getMethod(named?"hasOffsetFunction":early?"q":"u");
        var outline=state.getMethod(named?"getShape":"a",world,pos,actor);
        var special=state.getMethod(named?"getInteractionShape":early?"m":"i",world,pos);
        var solid=state.getMethod(named?"getCollisionShape":"b",world,pos,actor);
        var owner=state.getMethod(named?"getBlock":"b");
        var friction=block.getMethod(named?"getFriction":early?"h":"g");
        var speed=block.getMethod(named?"getSpeedFactor":early?"j":protocol<770?"h":"i");
        var restitution=protocol>=776?block.getMethod("getBounceRestitution"):null;
        var direction=Class.forName(names[8]);
        var support=Class.forName(names[9]);
        var gravity=Class.forName(names[10]);
        var reader=Class.forName(names[11]);
        var environment=guard(reader);
        var survives=state.getMethod(named?"canSurvive":"a",reader,pos);
        var ticks=state.getMethod(named?"isRandomlyTicking":early?"v":"z");
        var dirs=values(direction,named?"DOWN UP NORTH SOUTH WEST EAST":"a b c d e f");
        var kinds=values(support,named?"FULL CENTER RIGID":"a b c");
        if(!"down up north south west east".equals(String.join(" ",Arrays.stream(dirs).map(Object::toString).toList())))
            throw new IllegalStateException("unknown directions");
        var sturdy=state.getMethod(named?"isFaceSturdy":"a",world,pos,direction,support);
        var firm=state.getMethod(named?"isSolid":"e");
        var free=gravity.getMethod(named?"isFree":early?"m":protocol==773?"p":"n",state);
        var emission=state.getMethod(named?"getLightEmission":early?"h":"k");
        Class<?>[] params=early?new Class<?>[]{world,pos}:new Class<?>[0];
        Object[] sample=early?new Object[]{blocks,zero}:new Object[0];
        var damp=state.getMethod(named?"getLightDampening":early?"b":"g",params);
        var occlude=state.getMethod(named?"canOcclude":early?"p":"t");
        var shapeBlock=state.getMethod(named?"useShapeForLightOcclusion":early?"g":"j");
        var fluid=state.getMethod(named?"getFluidState":early?"u":"y");
        var type=fluid.getReturnType().getMethod(named?"getType":"a");
        // 26.4 folded flowing water and lava into their source types.
        var source=protocol>=778?fluid.getReturnType().getMethod("isSource"):null;
        var fluids=Arrays.asList(values(Class.forName(names[12]),source!=null?"EMPTY WATER WATER LAVA LAVA":
            named?"EMPTY WATER FLOWING_WATER LAVA FLOWING_LAVA":"a c b e d"));
        var liquid=state.getMethod(named?"liquid":early?"k":"n");
        var opaque=state.getMethod(named?"isSolidRender":early?"i":"s",params);
        var shade=state.getMethod(named?"getOcclusionShape":early?"c":"h",params);
        try(var writer=Files.newBufferedWriter(Path.of(args[3]))){
            for(int i=0;i<count;i++){
                var cell=byId.invoke(null,i);
                var b=owner.invoke(cell);
                var pick=(boolean)offset.invoke(cell)?"?":probe.sample(cell,outline,special,blocks,zero,context);
                var motion=probe.sample(cell,solid,null,blocks,zero,context);
                int flags=0;
                try{
                    // Three static support tests per face, then solidity and whether a falling block can pass through.
                    for(int d=0;d<6;d++)for(int k=0;k<3;k++){
                        if((boolean)sturdy.invoke(cell,blocks,zero,dirs[d],kinds[k]))flags|=1<<(3*d+k);
                    }
                }catch(InvocationTargetException e){
                    if(!(e.getCause() instanceof Dynamic))throw e;
                    flags=1<<28;
                }
                if((boolean)firm.invoke(cell))flags|=1<<18;
                if((boolean)free.invoke(null,cell))flags|=1<<19;
                // A true result without a world read proves only the
                // survival predicate. It does not exclude future physics.
                try{
                    if((boolean)survives.invoke(cell,environment,zero))flags|=1<<30;
                }catch(InvocationTargetException e){
                    if(!(e.getCause() instanceof Dynamic))throw e;
                }
                if((boolean)ticks.invoke(cell))flags|=1<<31;
                int light=(int)emission.invoke(cell);
                if(light<0||light>15)throw new IllegalStateException("light");
                flags|=light<<20;
                String occlusion="";
                try{
                    int loss=(int)damp.invoke(cell,sample);
                    if(loss<0||loss>15)throw new IllegalStateException("dampening");
                    flags|=loss<<24;
                    if((boolean)occlude.invoke(cell)&&(boolean)shapeBlock.invoke(cell))
                        occlusion=probe.encode(shade.invoke(cell,sample),32);
                }catch(InvocationTargetException e){
                    if(!(e.getCause() instanceof Dynamic))throw e;
                    occlusion="?";
                    flags|=1<<29;
                }
                // Waterlogged decorations may contain a source without being
                // a liquid block. The two facts drive different predicates.
                Object fluidState=fluid.invoke(cell);
                int medium=fluids.indexOf(type.invoke(fluidState));
                if(source!=null && medium>0 && !(boolean)source.invoke(fluidState))medium++;
                if(medium<0)throw new IllegalStateException("unknown fluid");
                if((boolean)liquid.invoke(cell))medium|=8;
                try{
                    if((boolean)opaque.invoke(cell,sample))medium|=16;
                }catch(InvocationTargetException e){
                    if(!(e.getCause() instanceof Dynamic))throw e;
                    medium|=32;
                }
                writer.write(i+"\t"+cell+"\t"+pick+"\t"+motion+"\t"+friction.invoke(b)+"\t"+speed.invoke(b)
                    +"\t"+Integer.toUnsignedString(flags)+"\t"+occlusion+"\t"+(restitution==null?"":restitution.invoke(b))+"\t"+medium+"\n");
            }
        }
    }
}
