package snully.agent;

import java.io.File;
import java.lang.instrument.Instrumentation;
import java.util.jar.JarFile;

/**
 * Entry point when Snully loads itself into Minecraft 1.8.9 (Internal mode).
 *
 * The jar is added to the bootstrap class path first, so every class loader in the game
 * (vanilla's, Lunar's, Forge's) can see snully.agent.Hook, which the frame hook calls.
 * Everything else then runs from the bootstrap copy (snully.agent.Core).
 */
public final class Agent {
    private Agent() {}

    public static void premain(String args, Instrumentation inst) { boot(args, inst); }

    public static void agentmain(String args, Instrumentation inst) { boot(args, inst); }

    private static void boot(String args, Instrumentation inst) {
        try {
            File jar = new File(Agent.class.getProtectionDomain().getCodeSource().getLocation().toURI());
            inst.appendToBootstrapClassLoaderSearch(new JarFile(jar));
            Class<?> core = Class.forName("snully.agent.Core", true, null);
            core.getMethod("start", String.class, Instrumentation.class, String.class).invoke(null, args, inst, jar.getAbsolutePath());
        } catch (Throwable t) {
            System.err.println("[Snully] Could not start: " + t);
        }
    }
}
