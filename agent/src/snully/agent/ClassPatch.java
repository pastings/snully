package snully.agent;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;

/**
 * A tiny class-file editor that adds a call at the start of one method.
 *
 * The added code only names classes from java.base (System, Hashtable, Runnable, Predicate):
 * it fetches Snully's handler from System.getProperties() and calls it. Every class loader can
 * see java.base, including Lunar's, which hides other classes from the game. The handler
 * object itself is created by Snully, so the game never has to resolve a Snully class.
 *
 *   FRAME: System.getProperties().get(key) → Runnable.run()
 *   CHAT:  if (((Predicate) System.getProperties().get(key)).test(arg1)) return;
 *
 * The added code is a multiple of 4 bytes long, so tableswitch padding stays aligned. Offsets in
 * the exception table, line numbers, local variables and stack-map frames move with it.
 */
final class ClassPatch {
    private ClassPatch() {}

    enum Kind { FRAME, CHAT }

    static final int FRAME_LEN = 20, CHAT_LEN = 24;

    private static final class Pool {
        final List<byte[]> extra = new ArrayList<byte[]>();
        final String[] utf;
        final int base;
        int next;
        Pool(String[] utf, int count) { this.utf = utf; this.base = count; this.next = count; }

        int add(int tag, int... u2) throws IOException {
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            DataOutputStream d = new DataOutputStream(b);
            d.writeByte(tag);
            for (int v : u2) d.writeShort(v);
            extra.add(b.toByteArray());
            return next++;
        }

        int utf8(String s) throws IOException {
            for (int i = 1; i < utf.length; i++) if (s.equals(utf[i])) return i;
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            DataOutputStream d = new DataOutputStream(b);
            d.writeByte(1);
            d.writeUTF(s);
            extra.add(b.toByteArray());
            return next++;
        }

        int cls(String name) throws IOException { return add(7, utf8(name)); }
        int str(String s) throws IOException { return add(8, utf8(s)); }
        int nat(String name, String desc) throws IOException { return add(12, utf8(name), utf8(desc)); }
        int method(String owner, String name, String desc) throws IOException { return add(10, cls(owner), nat(name, desc)); }
        int iface(String owner, String name, String desc) throws IOException { return add(11, cls(owner), nat(name, desc)); }
    }

    /**
     * @param names accepted method names (vanilla, Forge and Lunar call methods differently)
     * @return the patched class, or null if no method matched
     */
    static byte[] patch(byte[] in, String[] names, String mDesc, Kind kind, String key) throws IOException {
        DataInputStream r = new DataInputStream(new ByteArrayInputStream(in));
        ByteArrayOutputStream bo = new ByteArrayOutputStream(in.length + 512);
        DataOutputStream w = new DataOutputStream(bo);
        w.writeInt(r.readInt());
        int minor = r.readUnsignedShort(), major = r.readUnsignedShort();
        w.writeShort(minor);
        w.writeShort(major);

        int count = r.readUnsignedShort();
        String[] utf = new String[count];
        ByteArrayOutputStream cpBytes = new ByteArrayOutputStream();
        DataOutputStream cp = new DataOutputStream(cpBytes);
        for (int i = 1; i < count; i++) {
            int tag = r.readUnsignedByte();
            cp.writeByte(tag);
            switch (tag) {
                case 1: { String s = r.readUTF(); utf[i] = s; cp.writeUTF(s); break; }
                case 3: case 4: cp.writeInt(r.readInt()); break;
                case 5: case 6: cp.writeLong(r.readLong()); i++; break;
                case 7: case 8: case 16: case 19: case 20: cp.writeShort(r.readUnsignedShort()); break;
                case 9: case 10: case 11: case 12: case 17: case 18: cp.writeInt(r.readInt()); break;
                case 15: cp.writeByte(r.readUnsignedByte()); cp.writeShort(r.readUnsignedShort()); break;
                default: throw new IOException("Unknown constant pool tag " + tag);
            }
        }
        Pool pool = new Pool(utf, count);
        byte[] code = kind == Kind.FRAME ? frameCode(pool, key) : chatCode(pool, key);
        int smt = major >= 50 && kind == Kind.CHAT ? pool.utf8("StackMapTable") : 0;

        // Copy the rest into a buffer first: the pool can only be written once all entries are known.
        ByteArrayOutputStream restBytes = new ByteArrayOutputStream(in.length);
        DataOutputStream rw = new DataOutputStream(restBytes);
        rw.writeShort(r.readUnsignedShort()); // access
        rw.writeShort(r.readUnsignedShort()); // this
        rw.writeShort(r.readUnsignedShort()); // super
        int ifaces = r.readUnsignedShort();
        rw.writeShort(ifaces);
        for (int i = 0; i < ifaces; i++) rw.writeShort(r.readUnsignedShort());
        int fields = r.readUnsignedShort();
        rw.writeShort(fields);
        for (int i = 0; i < fields; i++) {
            rw.writeShort(r.readUnsignedShort()); rw.writeShort(r.readUnsignedShort()); rw.writeShort(r.readUnsignedShort());
            copyAttributes(r, rw);
        }
        boolean done = false;
        int methods = r.readUnsignedShort();
        rw.writeShort(methods);
        for (int i = 0; i < methods; i++) {
            int access = r.readUnsignedShort(), name = r.readUnsignedShort(), desc = r.readUnsignedShort();
            rw.writeShort(access); rw.writeShort(name); rw.writeShort(desc);
            boolean target = !done && (access & 0x0400) == 0 && mDesc.equals(utf[desc]) && matches(utf[name], names);
            int attrs = r.readUnsignedShort();
            rw.writeShort(attrs);
            for (int k = 0; k < attrs; k++) {
                int an = r.readUnsignedShort();
                byte[] body = new byte[r.readInt()];
                r.readFully(body);
                if (target && "Code".equals(utf[an])) {
                    body = patchCode(body, utf, code, kind == Kind.CHAT, smt);
                    done = true;
                }
                rw.writeShort(an); rw.writeInt(body.length); rw.write(body);
            }
        }
        if (!done) return null;
        byte[] tail = new byte[r.available()];
        r.readFully(tail);
        rw.write(tail);

        w.writeShort(pool.next);
        w.write(cpBytes.toByteArray());
        for (byte[] e : pool.extra) w.write(e);
        w.write(restBytes.toByteArray());
        return bo.toByteArray();
    }

    private static boolean matches(String name, String[] names) {
        for (String n : names) if (n.equals(name) || name.startsWith(n + "$")) return true;
        return false;
    }

    /** getProperties().get(key) as Runnable, run(). 17 bytes + 3 nop. */
    private static byte[] frameCode(Pool p, String key) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        DataOutputStream c = new DataOutputStream(b);
        lookup(c, p, key, "java/lang/Runnable");
        c.writeByte(0xB9); c.writeShort(p.iface("java/lang/Runnable", "run", "()V")); c.writeByte(1); c.writeByte(0);
        while (b.size() < FRAME_LEN) c.writeByte(0x00);
        return b.toByteArray();
    }

    /** if (getProperties().get(key) as Predicate).test(arg1) return; — the jump lands right after the added code. */
    private static byte[] chatCode(Pool p, String key) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        DataOutputStream c = new DataOutputStream(b);
        lookup(c, p, key, "java/util/function/Predicate");
        c.writeByte(0x2B); // aload_1
        c.writeByte(0xB9); c.writeShort(p.iface("java/util/function/Predicate", "test", "(Ljava/lang/Object;)Z")); c.writeByte(2); c.writeByte(0);
        while (b.size() < CHAT_LEN - 4) c.writeByte(0x00);
        c.writeByte(0x99); c.writeShort(4); // ifeq → CHAT_LEN
        c.writeByte(0xB1); // return
        return b.toByteArray();
    }

    private static void lookup(DataOutputStream c, Pool p, String key, String type) throws IOException {
        c.writeByte(0xB8); c.writeShort(p.method("java/lang/System", "getProperties", "()Ljava/util/Properties;"));
        c.writeByte(0x13); c.writeShort(p.str(key)); // ldc_w
        c.writeByte(0xB6); c.writeShort(p.method("java/util/Hashtable", "get", "(Ljava/lang/Object;)Ljava/lang/Object;"));
        c.writeByte(0xC0); c.writeShort(p.cls(type)); // checkcast
    }

    private static void copyAttributes(DataInputStream r, DataOutputStream w) throws IOException {
        int n = r.readUnsignedShort();
        w.writeShort(n);
        for (int i = 0; i < n; i++) {
            w.writeShort(r.readUnsignedShort());
            byte[] b = new byte[r.readInt()];
            r.readFully(b);
            w.writeInt(b.length); w.write(b);
        }
    }

    private static byte[] patchCode(byte[] attr, String[] utf, byte[] added, boolean branch, int smtName) throws IOException {
        int shift = added.length;
        DataInputStream c = new DataInputStream(new ByteArrayInputStream(attr));
        ByteArrayOutputStream bo = new ByteArrayOutputStream(attr.length + 64);
        DataOutputStream w = new DataOutputStream(bo);
        w.writeShort(Math.max(3, c.readUnsignedShort())); // max_stack: the added code needs 3
        w.writeShort(c.readUnsignedShort()); // max_locals
        byte[] code = new byte[c.readInt()];
        c.readFully(code);
        w.writeInt(code.length + shift);
        w.write(added);
        w.write(code);

        int ex = c.readUnsignedShort();
        w.writeShort(ex);
        for (int i = 0; i < ex; i++) {
            w.writeShort(c.readUnsignedShort() + shift);
            w.writeShort(c.readUnsignedShort() + shift);
            w.writeShort(c.readUnsignedShort() + shift);
            w.writeShort(c.readUnsignedShort());
        }

        int n = c.readUnsignedShort();
        ByteArrayOutputStream ab = new ByteArrayOutputStream();
        DataOutputStream aw = new DataOutputStream(ab);
        int kept = 0;
        boolean hadFrames = false;
        for (int i = 0; i < n; i++) {
            int an = c.readUnsignedShort();
            byte[] b = new byte[c.readInt()];
            c.readFully(b);
            String name = utf[an];
            if ("RuntimeVisibleTypeAnnotations".equals(name) || "RuntimeInvisibleTypeAnnotations".equals(name)) continue;
            if ("LineNumberTable".equals(name)) b = shiftLines(b, shift);
            else if ("LocalVariableTable".equals(name) || "LocalVariableTypeTable".equals(name)) b = shiftLocals(b, shift);
            else if ("StackMapTable".equals(name)) { b = shiftFrames(b, shift, branch); hadFrames = true; }
            aw.writeShort(an); aw.writeInt(b.length); aw.write(b);
            kept++;
        }
        if (branch && !hadFrames && smtName > 0) {
            // The jump target needs a frame: the method's own starting frame (same_frame).
            aw.writeShort(smtName); aw.writeInt(3); aw.writeShort(1); aw.writeByte(shift);
            kept++;
        }
        w.writeShort(kept);
        w.write(ab.toByteArray());
        return bo.toByteArray();
    }

    private static byte[] shiftLines(byte[] b, int shift) throws IOException {
        DataInputStream r = new DataInputStream(new ByteArrayInputStream(b));
        ByteArrayOutputStream bo = new ByteArrayOutputStream(b.length);
        DataOutputStream w = new DataOutputStream(bo);
        int n = r.readUnsignedShort();
        w.writeShort(n);
        for (int i = 0; i < n; i++) {
            int pc = r.readUnsignedShort();
            w.writeShort(pc == 0 ? 0 : pc + shift);
            w.writeShort(r.readUnsignedShort());
        }
        return bo.toByteArray();
    }

    private static byte[] shiftLocals(byte[] b, int shift) throws IOException {
        DataInputStream r = new DataInputStream(new ByteArrayInputStream(b));
        ByteArrayOutputStream bo = new ByteArrayOutputStream(b.length);
        DataOutputStream w = new DataOutputStream(bo);
        int n = r.readUnsignedShort();
        w.writeShort(n);
        for (int i = 0; i < n; i++) {
            int start = r.readUnsignedShort(), len = r.readUnsignedShort();
            if (start == 0) len += shift; else start += shift;
            w.writeShort(start); w.writeShort(len);
            w.writeShort(r.readUnsignedShort()); w.writeShort(r.readUnsignedShort()); w.writeShort(r.readUnsignedShort());
        }
        return bo.toByteArray();
    }

    /**
     * Frames are deltas from the previous one; only the first is measured from the start, so only it
     * moves. With a branch, a same_frame at the end of the added code goes first (unless the method
     * already had a frame at offset 0, which then serves as the jump target's frame).
     */
    private static byte[] shiftFrames(byte[] b, int shift, boolean branch) throws IOException {
        DataInputStream r = new DataInputStream(new ByteArrayInputStream(b));
        ByteArrayOutputStream bo = new ByteArrayOutputStream(b.length + 8);
        DataOutputStream w = new DataOutputStream(bo);
        int n = r.readUnsignedShort();
        if (n == 0) {
            w.writeShort(branch ? 1 : 0);
            if (branch) w.writeByte(shift);
            return bo.toByteArray();
        }
        int type = r.readUnsignedByte();
        int delta;
        int extendedHead = -1; // for 247..255: the type byte, delta follows as u2
        if (type < 64) delta = type;
        else if (type < 128) delta = type - 64;
        else if (type >= 247) { delta = r.readUnsignedShort(); extendedHead = type; }
        else throw new IOException("Bad stack map frame " + type);

        boolean addOwn = branch && delta != 0;
        w.writeShort(addOwn ? n + 1 : n);
        int newDelta;
        if (addOwn) {
            w.writeByte(shift); // same_frame at offset `shift`
            newDelta = delta - 1; // absolute delta+shift, measured from the frame at `shift`
        } else {
            newDelta = delta + shift;
        }
        if (type < 64) {
            if (newDelta < 64) w.writeByte(newDelta); else { w.writeByte(251); w.writeShort(newDelta); }
        } else if (type < 128) {
            if (newDelta < 64) w.writeByte(64 + newDelta); else { w.writeByte(247); w.writeShort(newDelta); }
        } else {
            w.writeByte(extendedHead);
            w.writeShort(newDelta);
        }
        byte[] rest = new byte[r.available()];
        r.readFully(rest);
        w.write(rest);
        return bo.toByteArray();
    }
}
