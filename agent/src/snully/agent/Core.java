package snully.agent;

import java.lang.instrument.ClassFileTransformer;
import java.lang.instrument.Instrumentation;
import java.security.ProtectionDomain;
import java.util.HashMap;
import java.util.Map;

/**
 * Snully inside the game. It only draws: a HUD with the lobby lineup, and tag icons
 * (as font glyphs) in tab and chat. It never touches movement, combat or packets; the
 * proxy keeps doing all of that from outside.
 */
public final class Core {
    private Core() {}

    static final String DISPLAY = "org/lwjgl/opengl/Display";

    static volatile boolean started;
    static volatile Instrumentation inst;
    static volatile String jarPath;
    static volatile int port;
    static volatile String token = "";
    static volatile boolean debug;
    /** Debug: write a screenshot here after a few seconds of frames. */
    static volatile String shot;
    static volatile ClassLoader gameLoader;

    /** Snully's data folder: where it writes ui-port and ui-token for us. */
    static volatile String home;

    public static synchronized void start(String args, Instrumentation in, String jar) throws Exception {
        Map<String, String> a = parse(args);
        home = a.containsKey("home") ? a.get("home")
            : System.getenv("SNULLY_HOME") != null ? System.getenv("SNULLY_HOME")
            : System.getProperty("user.home") + java.io.File.separator + ".snully";
        if (a.containsKey("port")) port = Integer.parseInt(a.get("port"));
        if (a.containsKey("token")) token = a.get("token");
        // Loaded at game start (-javaagent, e.g. from Lunar's JVM arguments): Snully may not be running
        // yet, so the port and token come from Snully's files, read again whenever Snully cannot be reached.
        if (port == 0 || token.isEmpty()) readHome();
        debug = "1".equals(a.get("debug"));
        if (a.containsKey("shot")) shot = a.get("shot");
        jarPath = jar;
        if (started) { log("Reconnected to Snully on port " + port); return; }
        started = true;
        inst = in;
        // The game finds Snully's handlers through System properties (see ClassPatch), never by class name.
        System.getProperties().put(FRAME_KEY, new Runnable() { public void run() { Hook.frame(); } });
        System.getProperties().put(CHAT_KEY, new java.util.function.Predicate<Object>() {
            public boolean test(Object msg) { return Hook.chat(msg); }
        });
        Net.start();
        in.addTransformer(new Patcher(), true);
        boolean found = false;
        for (Class<?> c : in.getAllLoadedClasses()) {
            String n = c.getName().replace('.', '/');
            if (n.equals(DISPLAY)) { found = true; gameLoader = c.getClassLoader(); }
            if (n.equals(DISPLAY) || PLAYER.contains(n)) {
                try { in.retransformClasses(c); } catch (Throwable t) { log("Could not patch " + n + ": " + t); }
            }
        }
        log("Loaded into the game" + (found ? "" : " (waiting for the game window)") + (port > 0 ? ", Snully on port " + port : ", waiting for Snully"));
    }

    static final String FRAME_KEY = "snully.frame", CHAT_KEY = "snully.chat";
    /** EntityPlayerSP: Lunar/Forge name, vanilla 1.8.9 name. */
    static final java.util.List<String> PLAYER = java.util.Arrays.asList("net/minecraft/client/entity/EntityPlayerSP", "bew");
    static volatile boolean chatHooked;

    static Map<String, String> parse(String args) {
        Map<String, String> m = new HashMap<String, String>();
        if (args == null) return m;
        for (String part : args.split(";")) {
            int i = part.indexOf('=');
            if (i > 0) m.put(part.substring(0, i).trim(), part.substring(i + 1).trim());
        }
        return m;
    }

    static void readHome() {
        try {
            String p = read("ui-port"), t = read("ui-token");
            if (p != null) port = Integer.parseInt(p.trim());
            if (t != null) token = t.trim();
        } catch (Throwable ignored) { /* Snully not started yet */ }
    }

    private static String read(String name) throws Exception {
        java.io.File f = new java.io.File(home, name);
        if (!f.isFile()) return null;
        return new String(java.nio.file.Files.readAllBytes(f.toPath()), "UTF-8");
    }

    /** This game's process id (Java 9+; Java 8 via the runtime name "pid@host"). */
    static long pid() {
        try {
            Class<?> ph = Class.forName("java.lang.ProcessHandle");
            Object cur = ph.getMethod("current").invoke(null);
            return (Long) ph.getMethod("pid").invoke(cur);
        } catch (Throwable t) {
            try {
                Object rt = Class.forName("java.lang.management.ManagementFactory").getMethod("getRuntimeMXBean").invoke(null);
                String n = (String) rt.getClass().getMethod("getName").invoke(rt);
                return Long.parseLong(n.substring(0, n.indexOf('@')));
            } catch (Throwable t2) { return 0; }
        }
    }

    /** When Display.update() was patched (0: not yet, the game window is not up). */
    static volatile long frameHookedAt;

    static void log(String msg) { System.out.println("[Snully] " + msg); }

    /**
     * Display.update(): once per frame, on the render thread, GL context current (the HUD).
     * EntityPlayerSP.sendChatMessage(String): what the player sends (Snully's commands without the proxy).
     */
    static final class Patcher implements ClassFileTransformer {
        public byte[] transform(ClassLoader loader, String name, Class<?> redefined, ProtectionDomain pd, byte[] buf) {
            if (name == null) return null;
            try {
                if (DISPLAY.equals(name)) {
                    byte[] out = ClassPatch.patch(buf, new String[] { "update" }, "()V", ClassPatch.Kind.FRAME, FRAME_KEY);
                    if (out == null) { log("Display.update() not found; HUD off"); return null; }
                    if (loader != null) gameLoader = loader;
                    frameHookedAt = System.currentTimeMillis();
                    log("Frame hook installed");
                    return out;
                }
                if (PLAYER.contains(name)) {
                    byte[] out = ClassPatch.patch(buf, new String[] { "sendChatMessage", "func_71165_d", "e" }, "(Ljava/lang/String;)V", ClassPatch.Kind.CHAT, CHAT_KEY);
                    if (out == null) { log("sendChatMessage not found: Snully commands need the proxy"); return null; }
                    chatHooked = true;
                    log("Chat hook installed");
                    return out;
                }
            } catch (Throwable t) {
                log("Could not patch " + name + ": " + t);
            }
            return null;
        }
    }
}
