package snully.agent;

import java.lang.reflect.Method;

/**
 * Loads snully-agent.jar into a running Minecraft: java -cp snully-agent.jar snully.agent.Attach <pid> <jar> <args>
 * Needs a Java runtime with the jdk.attach module (any JDK 9+). Exit code 0 on success.
 */
public final class Attach {
    private Attach() {}

    public static void main(String[] a) {
        if (a.length < 3) { System.err.println("usage: Attach <pid> <agent.jar> <args>"); System.exit(2); }
        try {
            Class<?> vmc = Class.forName("com.sun.tools.attach.VirtualMachine");
            Object vm = vmc.getMethod("attach", String.class).invoke(null, a[0]);
            try {
                Method load = vmc.getMethod("loadAgent", String.class, String.class);
                load.invoke(vm, a[1], a[2]);
            } finally {
                vmc.getMethod("detach").invoke(vm);
            }
            System.out.println("ok");
        } catch (ClassNotFoundException e) {
            System.err.println("This Java has no attach support (jdk.attach). Install a JDK.");
            System.exit(3);
        } catch (java.lang.reflect.InvocationTargetException e) {
            Throwable c = e.getCause();
            // A JDK 9+ attaching to a Java 8 game reads Java 8's "0" (= loaded) as an error. It did load.
            if (c != null && c.getClass().getSimpleName().equals("AgentLoadException") && "0".equals(String.valueOf(c.getMessage()).trim())) {
                System.out.println("ok");
                return;
            }
            System.err.println((c != null ? c : e).getClass().getSimpleName() + ": " + (c != null ? c : e).getMessage());
            System.exit(1);
        } catch (RuntimeException e) {
            System.err.println(e.getClass().getSimpleName() + ": " + e.getMessage());
            System.exit(1);
        } catch (Throwable t) {
            Throwable c = t.getCause() != null ? t.getCause() : t;
            System.err.println(c.getClass().getSimpleName() + ": " + c.getMessage());
            System.exit(1);
        }
    }
}
