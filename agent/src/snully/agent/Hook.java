package snully.agent;

/** Called by the game (through the handlers Core puts in System properties). Must never throw. */
public final class Hook {
    private Hook() {}

    private static int errors, bridgeErrors;
    /** The frame hook has run at least once: Snully is really inside the game. */
    static volatile boolean frameRan;

    /**
     * For Snully: "true" once a frame was drawn; "false" when the hook is in place but no frame came within
     * 20 s (the game's loader refused it); "null" while the game is still starting.
     */
    static String frameState() {
        if (frameRan) return "true";
        long at = Core.frameHookedAt;
        return at > 0 && System.currentTimeMillis() - at > 20000 ? "false" : "null";
    }

    public static void frame() {
        frameRan = true;
        if (bridgeErrors < 30) {
            try { Bridge.tick(); }
            catch (Throwable t) { if (++bridgeErrors == 1) Core.log("Reading the game failed: " + t); }
        }
        if (errors >= 30) return;
        try {
            Hud.frame();
        } catch (Throwable t) {
            errors++;
            if (errors == 1 || errors == 30) Core.log("HUD error" + (errors == 30 ? " (HUD turned off)" : "") + ": " + t);
            if (Core.debug) t.printStackTrace();
            try { Gl.recover(); } catch (Throwable ignored) { /* nothing more to do */ }
        }
    }

    /** A chat message the player is sending. True: Snully handled it, the server never sees it. */
    public static boolean chat(Object msg) {
        try { return Bridge.onChat(msg); } catch (Throwable t) { return false; }
    }
}
