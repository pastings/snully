package snully.agent;

import java.lang.reflect.Method;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.HashMap;
import java.util.Map;

/**
 * OpenGL 1.x and LWJGL 2 input, through reflection on the game's own LWJGL classes
 * (they live in the game's class loader, which Snully's bootstrap classes cannot link to).
 * LWJGL's names are the same in every 1.8.9 client.
 */
final class Gl {
    private Gl() {}

    static final int TEXTURE_2D = 0x0DE1, BLEND = 0x0BE2, DEPTH_TEST = 0x0B71, CULL_FACE = 0x0B44, ALPHA_TEST = 0x0BC0,
        LIGHTING = 0x0B50, FOG = 0x0B60, SCISSOR_TEST = 0x0C11, QUADS = 7, TRIANGLE_FAN = 6, PROJECTION = 0x1701, MODELVIEW = 0x1700,
        TEXTURE = 0x1702, SRC_ALPHA = 0x0302, ONE_MINUS_SRC_ALPHA = 0x0303, ALL_ATTRIB = 0x000FFFFF, RGBA = 0x1908,
        UNSIGNED_BYTE = 0x1401, LINEAR = 0x2601, LINEAR_MIPMAP_LINEAR = 0x2703, MIN_FILTER = 0x2801, MAG_FILTER = 0x2800,
        WRAP_S = 0x2802, WRAP_T = 0x2803, CLAMP_TO_EDGE = 0x812F, GENERATE_MIPMAP = 0x8191, UNPACK_ALIGNMENT = 0x0CF5,
        PACK_ALIGNMENT = 0x0D05, TEXTURE_BINDING_2D = 0x8069, ACTIVE_TEXTURE = 0x84E0, TEXTURE0 = 0x84C0, CURRENT_PROGRAM = 0x8B8D;

    private static Class<?> gl11, gl13, gl20, display, keyboard, mouse;
    private static final Map<String, Method> CACHE = new HashMap<String, Method>();
    private static boolean pushed;
    private static int savedProgram = -1, savedActive = -1;

    static boolean ready() { return gl11 != null; }

    static void init(ClassLoader loader) throws Exception {
        if (gl11 != null) return;
        gl11 = Class.forName("org.lwjgl.opengl.GL11", true, loader);
        display = Class.forName("org.lwjgl.opengl.Display", true, loader);
        keyboard = Class.forName("org.lwjgl.input.Keyboard", true, loader);
        mouse = Class.forName("org.lwjgl.input.Mouse", true, loader);
        try { gl13 = Class.forName("org.lwjgl.opengl.GL13", true, loader); } catch (Throwable ignored) { gl13 = null; }
        try { gl20 = Class.forName("org.lwjgl.opengl.GL20", true, loader); } catch (Throwable ignored) { gl20 = null; }
    }

    private static Method m(Class<?> c, String name, Class<?>... types) throws Exception {
        String key = c.getName() + '.' + name + types.length + (types.length > 0 ? types[types.length - 1].getName() : "");
        Method x = CACHE.get(key);
        if (x == null) { x = c.getMethod(name, types); CACHE.put(key, x); }
        return x;
    }

    private static Object call(Class<?> c, String name, Class<?>[] types, Object... args) {
        try { return m(c, name, types).invoke(null, args); }
        catch (RuntimeException e) { throw e; }
        catch (Exception e) { throw new RuntimeException(name + ": " + e, e); }
    }

    private static final Class<?>[] I = { int.class }, II = { int.class, int.class }, III = { int.class, int.class, int.class },
        FF = { float.class, float.class }, FFFF = { float.class, float.class, float.class, float.class }, NONE = {},
        D6 = { double.class, double.class, double.class, double.class, double.class, double.class },
        TEX = { int.class, int.class, int.class, int.class, int.class, int.class, int.class, int.class, ByteBuffer.class },
        READ = { int.class, int.class, int.class, int.class, int.class, int.class, ByteBuffer.class }, Z = { boolean.class };

    static void enable(int cap) { call(gl11, "glEnable", I, cap); }
    static void disable(int cap) { call(gl11, "glDisable", I, cap); }
    static void blendFunc(int s, int d) { call(gl11, "glBlendFunc", II, s, d); }
    static void shadeModel(int mode) { call(gl11, "glShadeModel", I, mode); }
    static final int SMOOTH = 0x1D01;
    static void color(float r, float g, float b, float a) { call(gl11, "glColor4f", FFFF, r, g, b, a); }
    static void begin(int mode) { call(gl11, "glBegin", I, mode); }
    static void end() { call(gl11, "glEnd", NONE); }
    static void vertex(float x, float y) { call(gl11, "glVertex2f", FF, x, y); }
    static void texCoord(float u, float v) { call(gl11, "glTexCoord2f", FF, u, v); }
    static void bindTexture(int id) { call(gl11, "glBindTexture", II, TEXTURE_2D, id); }
    static int genTexture() { return (Integer) call(gl11, "glGenTextures", NONE); }
    static void deleteTexture(int id) { call(gl11, "glDeleteTextures", I, id); }
    static void texParam(int name, int value) { call(gl11, "glTexParameteri", III, TEXTURE_2D, name, value); }
    static int getInteger(int name) { return (Integer) call(gl11, "glGetInteger", I, name); }
    static void pixelStore(int name, int value) { call(gl11, "glPixelStorei", II, name, value); }

    static void texImage(int w, int h, ByteBuffer rgba) {
        call(gl11, "glTexImage2D", TEX, TEXTURE_2D, 0, RGBA, w, h, 0, RGBA, UNSIGNED_BYTE, rgba);
    }

    static void readPixels(int w, int h, ByteBuffer out) {
        call(gl11, "glReadPixels", READ, 0, 0, w, h, RGBA, UNSIGNED_BYTE, out);
    }

    static int width() { return (Integer) call(display, "getWidth", NONE); }
    static int height() { return (Integer) call(display, "getHeight", NONE); }
    static boolean keyDown(int key) {
        if (!(Boolean) call(keyboard, "isCreated", NONE)) return false;
        return (Boolean) call(keyboard, "isKeyDown", I, key);
    }
    static boolean mouseGrabbed() { return (Boolean) call(mouse, "isGrabbed", NONE); }
    static int mouseX() { return (Integer) call(mouse, "getX", NONE); }
    /** From the top, like the rest of Snully's drawing. */
    static int mouseY() { return height() - 1 - (Integer) call(mouse, "getY", NONE); }
    static boolean mouseDown(int button) { return (Boolean) call(mouse, "isButtonDown", I, button); }
    static int wheel() { return (Integer) call(mouse, "getDWheel", NONE); }

    /** Clip drawing to a rectangle (top-left origin, like the rest of Snully's drawing); null turns it off. */
    static void scissor(int x, int y, int w, int h) {
        enable(SCISSOR_TEST);
        call(gl11, "glScissor", new Class<?>[] { int.class, int.class, int.class, int.class }, x, height() - y - h, Math.max(0, w), Math.max(0, h));
    }
    static void noScissor() { disable(SCISSOR_TEST); }

    /** Text on the clipboard (LWJGL's own, else Java's), for pasting keys into the menu. */
    static String clipboard() {
        try {
            Class<?> sys = Class.forName("org.lwjgl.Sys", true, gl11.getClassLoader());
            Object v = sys.getMethod("getClipboard").invoke(null);
            if (v instanceof String) return (String) v;
        } catch (Throwable ignored) { /* fall back to AWT */ }
        try {
            Object v = java.awt.Toolkit.getDefaultToolkit().getSystemClipboard().getData(java.awt.datatransfer.DataFlavor.stringFlavor);
            return v instanceof String ? (String) v : "";
        } catch (Throwable e) { return ""; }
    }

    static ByteBuffer buffer(int bytes) { return ByteBuffer.allocateDirect(bytes).order(ByteOrder.nativeOrder()); }

    /** Save the game's GL state and switch to a 2D pixel projection over the whole window. */
    static void begin2d(int w, int h) {
        if (gl20 != null) {
            savedProgram = getInteger(CURRENT_PROGRAM);
            if (savedProgram != 0) call(gl20, "glUseProgram", I, 0);
        }
        if (gl13 != null) {
            savedActive = getInteger(ACTIVE_TEXTURE);
            if (savedActive != TEXTURE0) call(gl13, "glActiveTexture", I, TEXTURE0);
        }
        call(gl11, "glPushAttrib", I, ALL_ATTRIB);
        pushed = true;
        call(gl11, "glMatrixMode", I, PROJECTION); call(gl11, "glPushMatrix", NONE); call(gl11, "glLoadIdentity", NONE);
        call(gl11, "glOrtho", D6, 0d, (double) w, (double) h, 0d, -1d, 1d);
        call(gl11, "glMatrixMode", I, MODELVIEW); call(gl11, "glPushMatrix", NONE); call(gl11, "glLoadIdentity", NONE);
        call(gl11, "glMatrixMode", I, TEXTURE); call(gl11, "glPushMatrix", NONE); call(gl11, "glLoadIdentity", NONE);
        call(gl11, "glViewport", new Class<?>[] { int.class, int.class, int.class, int.class }, 0, 0, w, h);
        disable(DEPTH_TEST); disable(CULL_FACE); disable(LIGHTING); disable(FOG); disable(ALPHA_TEST); disable(SCISSOR_TEST);
        enable(BLEND);
        blendFunc(SRC_ALPHA, ONE_MINUS_SRC_ALPHA);
        call(gl11, "glDepthMask", Z, false);
        shadeModel(SMOOTH); // gradients; glPopAttrib in end2d puts the game's shade model back
    }

    /** Put everything back exactly as the game left it. */
    static void end2d() {
        if (!pushed) return;
        pushed = false;
        call(gl11, "glMatrixMode", I, TEXTURE); call(gl11, "glPopMatrix", NONE);
        call(gl11, "glMatrixMode", I, PROJECTION); call(gl11, "glPopMatrix", NONE);
        call(gl11, "glMatrixMode", I, MODELVIEW); call(gl11, "glPopMatrix", NONE);
        call(gl11, "glPopAttrib", NONE);
        if (gl13 != null && savedActive > 0 && savedActive != TEXTURE0) call(gl13, "glActiveTexture", I, savedActive);
        if (gl20 != null && savedProgram > 0) call(gl20, "glUseProgram", I, savedProgram);
        savedActive = -1; savedProgram = -1;
    }

    /** Inside begin2d: draw in Minecraft GUI units (debug only). */
    static void begin2dScaled(int w, int h, float scale) {
        call(gl11, "glMatrixMode", I, MODELVIEW); call(gl11, "glPushMatrix", NONE);
        call(gl11, "glScalef", new Class<?>[] { float.class, float.class, float.class }, scale, scale, 1f);
    }

    static void end2dScaled() {
        call(gl11, "glMatrixMode", I, MODELVIEW); call(gl11, "glPopMatrix", NONE);
    }

    /** After an error mid-frame: undo a half-done begin2d. */
    static void recover() {
        try { end(); } catch (Throwable ignored) { /* not inside glBegin */ }
        end2d();
    }

    /** Upload an RGBA texture from ARGB ints. */
    static int texture(int w, int h, int[] argb, boolean mipmaps) {
        ByteBuffer buf = buffer(w * h * 4);
        for (int p : argb) {
            buf.put((byte) (p >> 16)).put((byte) (p >> 8)).put((byte) p).put((byte) (p >>> 24));
        }
        buf.flip();
        int prev = getInteger(TEXTURE_BINDING_2D);
        int id = genTexture();
        bindTexture(id);
        texParam(MIN_FILTER, mipmaps ? LINEAR_MIPMAP_LINEAR : LINEAR);
        texParam(MAG_FILTER, LINEAR);
        texParam(WRAP_S, CLAMP_TO_EDGE);
        texParam(WRAP_T, CLAMP_TO_EDGE);
        if (mipmaps) texParam(GENERATE_MIPMAP, 1);
        pixelStore(UNPACK_ALIGNMENT, 4);
        texImage(w, h, buf);
        bindTexture(prev);
        return id;
    }
}
