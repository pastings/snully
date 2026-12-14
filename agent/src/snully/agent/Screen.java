package snully.agent;

import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.lang.reflect.Method;

/**
 * The game's screen class is abstract, so Snully's menu gets an empty subclass of it, defined at
 * runtime in the game's own class loader and package: it does nothing but tell the game a screen
 * is open (mouse freed, clicks and keys kept from the world, Esc closes it).
 */
final class Screen {
    private Screen() {}

    private static Class<?> made;

    static synchronized Class<?> subclassOf(Class<?> screen) throws Exception {
        if (made != null) return made;
        String sup = screen.getName().replace('.', '/');
        // A package of Snully's own in the game's loader (the vanilla jar is signed, so its own
        // package takes no new classes).
        String name = "snully/screen/SnullyMenuScreen";
        byte[] b = bytes(name, sup);
        openJavaLang();
        Method d = ClassLoader.class.getDeclaredMethod("defineClass", String.class, byte[].class, int.class, int.class);
        d.setAccessible(true);
        made = (Class<?>) d.invoke(screen.getClassLoader(), name.replace('/', '.'), b, 0, b.length);
        return made;
    }

    /** Java 9+: java.lang is closed to other modules; a Java agent may open it (to Snully only). */
    private static void openJavaLang() {
        try {
            Method getModule = Class.class.getMethod("getModule");
            Object base = getModule.invoke(Object.class), ours = getModule.invoke(Screen.class);
            Class<?> module = Class.forName("java.lang.Module");
            Method rm = java.lang.instrument.Instrumentation.class.getMethod("redefineModule", module,
                java.util.Set.class, java.util.Map.class, java.util.Map.class, java.util.Set.class, java.util.Map.class);
            rm.invoke(Core.inst, base, java.util.Collections.emptySet(), java.util.Collections.emptyMap(),
                java.util.Collections.singletonMap("java.lang", java.util.Collections.singleton(ours)),
                java.util.Collections.emptySet(), java.util.Collections.emptyMap());
        } catch (NoSuchMethodException java8) {
            // Java 8: nothing is closed.
        } catch (Throwable t) {
            Core.log("Could not open java.lang: " + t);
        }
    }

    /** public class <name> extends <sup> { public <name>() { super(); } } */
    private static byte[] bytes(String name, String sup) throws Exception {
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        DataOutputStream w = new DataOutputStream(bo);
        w.writeInt(0xCAFEBABE); w.writeShort(0); w.writeShort(50);
        w.writeShort(10);
        w.writeByte(1); w.writeUTF(name);          // 1
        w.writeByte(7); w.writeShort(1);           // 2 this
        w.writeByte(1); w.writeUTF(sup);           // 3
        w.writeByte(7); w.writeShort(3);           // 4 super
        w.writeByte(1); w.writeUTF("<init>");      // 5
        w.writeByte(1); w.writeUTF("()V");         // 6
        w.writeByte(12); w.writeShort(5); w.writeShort(6); // 7
        w.writeByte(10); w.writeShort(4); w.writeShort(7); // 8 super.<init>
        w.writeByte(1); w.writeUTF("Code");        // 9
        w.writeShort(0x0021); w.writeShort(2); w.writeShort(4);
        w.writeShort(0); w.writeShort(0);
        w.writeShort(1);
        w.writeShort(0x0001); w.writeShort(5); w.writeShort(6); w.writeShort(1);
        w.writeShort(9); w.writeInt(17);
        w.writeShort(1); w.writeShort(1); w.writeInt(5);
        w.writeByte(0x2A); w.writeByte(0xB7); w.writeShort(8); w.writeByte(0xB1);
        w.writeShort(0); w.writeShort(0);
        w.writeShort(0);
        return bo.toByteArray();
    }
}
