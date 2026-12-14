package snully.agent;

import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.List;

/**
 * The few Minecraft objects Snully reads, found by type rather than by name where possible,
 * so the same code works on vanilla (obfuscated names), Forge and Lunar (readable names).
 *
 * Tag icons: Minecraft 1.8.9 draws any character outside its ASCII sheet from a "unicode
 * page" texture, 256 characters per page. Snully puts its icons on page U+EBxx and tells the
 * font how wide they are, so the proxy can write .. into tab names and chat.
 */
final class Game {
    private Game() {}

    static final int PAGE = 0xEB;

    private static boolean searched, ok;
    private static Object mc;
    private static Field fontField, screenField, settingsField, hideGui, debugInfo;
    private static Class<?> chatClass;
    private static Field glyphWidth;
    static volatile long debugNotice;
    private static Class<?> screenClass;
    private static java.lang.reflect.Method display;

    /** Opens an empty game screen: the game frees the mouse and stops reacting to keys; Esc closes it. */
    static Object openBlankScreen() {
        if (!ready() || screenClass == null || display == null) return null;
        try {
            java.lang.reflect.Constructor<?> c = Screen.subclassOf(screenClass).getDeclaredConstructor();
            c.setAccessible(true);
            Object screen = c.newInstance();
            display.invoke(mc, screen);
            return screen;
        } catch (Throwable t) {
            Throwable c = t instanceof java.lang.reflect.InvocationTargetException && t.getCause() != null ? t.getCause() : t;
            Core.log("Could not open the menu: " + c);
            if (Core.debug) c.printStackTrace();
            return null;
        }
    }

    static Object currentScreen() {
        if (!ready() || screenField == null) return null;
        try { return screenField.get(mc); } catch (Throwable t) { return null; }
    }

    static void closeScreen() {
        if (!ready() || display == null) return;
        try { display.invoke(mc, new Object[] { null }); } catch (Throwable t) { /* already closed */ }
    }
    private static Object font;
    private static long lastCheck;
    private static int installedFor = -1;
    private static Method drawShadow;

    static Class<?> find(String... names) {
        for (Class<?> c : Core.inst.getAllLoadedClasses()) {
            String n = c.getName();
            for (String want : names) if (n.equals(want)) return c;
        }
        return null;
    }

    static Field fieldOfType(Class<?> owner, Class<?> type, boolean wantStatic, String... preferred) {
        for (String p : preferred) {
            try {
                Field f = owner.getDeclaredField(p);
                if (type.isAssignableFrom(f.getType()) || f.getType() == type) { f.setAccessible(true); return f; }
            } catch (NoSuchFieldException ignored) { /* next */ }
        }
        for (Field f : owner.getDeclaredFields()) {
            if (Modifier.isStatic(f.getModifiers()) != wantStatic) continue;
            if (f.getType() == type) { f.setAccessible(true); return f; }
        }
        return null;
    }

    private static void search() {
        searched = true;
        try {
            Class<?> mcClass = find("net.minecraft.client.Minecraft", "ave");
            if (mcClass == null) { Core.log("Minecraft not found: tab icons off"); return; }
            Field self = fieldOfType(mcClass, mcClass, true, "theMinecraft", "field_71432_P", "S");
            mc = self == null ? null : self.get(null);
            if (mc == null) { searched = false; return; } // still starting
            Class<?> fr = find("net.minecraft.client.gui.FontRenderer", "avn");
            fontField = fr == null ? null : fieldOfType(mcClass, fr, false, "fontRendererObj", "field_71466_p", "k");
            Class<?> screen = find("net.minecraft.client.gui.GuiScreen", "axu");
            screenField = screen == null ? null : fieldOfType(mcClass, screen, false, "currentScreen", "field_71462_r", "m");
            chatClass = find("net.minecraft.client.gui.GuiChat", "awv");
            screenClass = screen;
            if (screen != null) {
                for (java.lang.reflect.Method m : mcClass.getDeclaredMethods()) {
                    Class<?>[] p = m.getParameterTypes();
                    if (m.getReturnType() == void.class && p.length == 1 && p[0] == screen && !Modifier.isStatic(m.getModifiers())) {
                        String n = m.getName();
                        if (display == null || n.equals("displayGuiScreen") || n.equals("func_147108_a")) { m.setAccessible(true); display = m; }
                    }
                }
            }
            Class<?> gs = find("net.minecraft.client.settings.GameSettings", "avh");
            settingsField = gs == null ? null : fieldOfType(mcClass, gs, false, "gameSettings", "field_71474_y", "t");
            if (gs != null) {
                hideGui = bool(gs, "hideGUI", "field_74319_N", "aA");
                debugInfo = bool(gs, "showDebugInfo", "field_74330_P", "aC");
            }
            ok = true;
            Core.log("Found the game" + (fontField == null ? " (font not found: tab icons off)" : ""));
        } catch (Throwable t) {
            Core.log("Could not read the game: " + t);
        }
    }

    private static Field bool(Class<?> c, String... names) {
        for (String n : names) {
            try { Field f = c.getDeclaredField(n); if (f.getType() == boolean.class) { f.setAccessible(true); return f; } }
            catch (NoSuchFieldException ignored) { /* next */ }
        }
        return null;
    }

    static boolean ready() {
        if (!searched) search();
        return ok;
    }

    /** F1 (hide HUD) or F3 (debug screen) is on. */
    static boolean hudHidden() {
        if (!ready() || settingsField == null) return false;
        try {
            Object gs = settingsField.get(mc);
            return (hideGui != null && hideGui.getBoolean(gs)) || (debugInfo != null && debugInfo.getBoolean(gs));
        } catch (Throwable t) { return false; }
    }

    /** A menu other than chat is open (inventory, pause menu…). */
    static boolean menuOpen() {
        if (!ready() || screenField == null) return !Gl.mouseGrabbed();
        try {
            Object s = screenField.get(mc);
            return s != null && (chatClass == null || !chatClass.isInstance(s));
        } catch (Throwable t) { return false; }
    }

    static boolean chatOpen() {
        if (!ready() || screenField == null || chatClass == null) return false;
        try { return chatClass.isInstance(screenField.get(mc)); } catch (Throwable t) { return false; }
    }

    /** Keep the tag glyphs installed (a resource reload resets the font's widths). Runs on the render thread. */
    static void tickGlyphs(List<Object> names) {
        if (names.isEmpty() || !ready() || fontField == null) return;
        long now = System.currentTimeMillis();
        if (now - lastCheck < 1000) return;
        lastCheck = now;
        try {
            Object f = fontField.get(mc);
            if (f == null) return;
            Class<?> fr = fontField.getType();
            if (f != font || glyphWidth == null) {
                font = f;
                glyphWidth = fieldOfType(fr, byte[].class, false, "glyphWidth", "field_78287_e", "d");
                installedFor = -1;
            }
            if (installedFor != names.size()) {
                install(fr, f, names);
                installedFor = names.size();
            }
            byte[] widths = (byte[]) glyphWidth.get(f);
            for (int i = 0; i < names.size(); i++) widths[(PAGE << 8) + i] = 0x0F; // columns 0..15 of the 16-wide cell
            Net.glyphsReady = true;
        } catch (Throwable t) {
            Net.glyphsReady = false;
            installedFor = -2;
            Core.log("Tag icons are off: " + t);
            names.clear();
        }
    }

    private static void install(Class<?> fr, Object f, List<Object> names) throws Exception {
        Class<?> rl = find("net.minecraft.util.ResourceLocation", "jy");
        Class<?> tm = find("net.minecraft.client.renderer.texture.TextureManager", "bmj");
        Class<?> dt = find("net.minecraft.client.renderer.texture.DynamicTexture", "blz");
        if (rl == null || tm == null || dt == null) throw new Exception("texture classes not found");
        Field pages = null;
        for (Field x : fr.getDeclaredFields()) {
            if (Modifier.isStatic(x.getModifiers()) && x.getType().isArray() && x.getType().getComponentType() == rl) { x.setAccessible(true); pages = x; }
        }
        Field engine = fieldOfType(fr, tm, false, "renderEngine", "field_78298_i", "h");
        if (pages == null || engine == null) throw new Exception("font fields not found");
        Object textures = engine.get(f);
        Object loc = rl.getConstructor(String.class).newInstance(String.format("textures/font/unicode_page_%02x.png", PAGE));
        ((Object[]) pages.get(null))[PAGE] = loc;

        BufferedImage sheet = sheet(names);
        Constructor<?> make = dt.getConstructor(BufferedImage.class);
        Object tex = make.newInstance(sheet);
        Method load = null;
        for (Method m : tm.getMethods()) {
            Class<?>[] p = m.getParameterTypes();
            if (p.length == 2 && p[0] == rl && p[1].isAssignableFrom(dt) && m.getReturnType() == boolean.class) load = m;
        }
        if (load == null) throw new Exception("TextureManager.loadTexture not found");
        load.invoke(textures, loc, tex);
        // Smooth scaling for the icons (the game's default is pixelated). The new texture is bound now.
        Gl.texParam(Gl.MIN_FILTER, Gl.LINEAR);
        Gl.texParam(Gl.MAG_FILTER, Gl.LINEAR);
        Core.log("Tag icons installed in the game font (" + names.size() + ")");
    }

    /** 16×16 cells of 32 px: icon i at cell i, drawn 28 px with a 2 px margin. */
    private static BufferedImage sheet(List<Object> names) {
        BufferedImage img = new BufferedImage(512, 512, BufferedImage.TYPE_INT_ARGB);
        Graphics2D g = img.createGraphics();
        g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
        g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
        for (int i = 0; i < names.size() && i < 256; i++) {
            BufferedImage icon = Res.image("icons/" + names.get(i) + ".png");
            if (icon != null) g.drawImage(icon, (i % 16) * 32 + 2, (i / 16) * 32 + 2, 28, 28, null);
        }
        g.dispose();
        return img;
    }

    /** Debug only: draw a string with Minecraft's own font (to check the glyphs). */
    static void debugText(String s, int x, int y) {
        try {
            Object f = fontField == null ? null : fontField.get(mc);
            if (f == null) return; // the font is not made yet
            if (drawShadow == null) {
                for (Method m : fontField.getType().getMethods()) {
                    Class<?>[] p = m.getParameterTypes();
                    if (p.length == 4 && p[0] == String.class && p[1] == float.class && p[2] == float.class && p[3] == int.class && m.getReturnType() == int.class) drawShadow = m;
                }
            }
            drawShadow.invoke(f, s, (float) x, (float) y, 0xFFFFFF);
        } catch (Throwable t) { Core.log("debugText: " + t); }
    }
}
