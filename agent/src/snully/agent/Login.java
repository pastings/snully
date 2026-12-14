package snully.agent;

import java.io.OutputStream;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashSet;
import java.util.Set;

/**
 * Lets Snully sign in to Urchin with the account the game is signed in to, without the proxy.
 *
 * Urchin's sign-in is the same check a server makes: Urchin hands out a server id, the signed-in game
 * tells Mojang "I am joining <server id>", and Urchin asks Mojang whether that happened. Snully gets the
 * server id from Urchin and asks for this one call; the game makes it with its own session, exactly as
 * when you join a server. The game's login token never leaves the game: Snully only learns whether it worked.
 */
final class Login {
    private Login() {}

    private static final Set<String> DONE = new HashSet<String>();
    private static boolean searched;
    private static Object session, service, profile;
    private static String token;

    /** The game is signed in and Snully can use it for the check. */
    static boolean available() {
        try { find(); } catch (Throwable ignored) { /* no session */ }
        return token != null && profile != null;
    }

    /** A join request from Snully: { id, serverId }. Each id is done once, on its own thread (it waits on the network). */
    static void request(Object j) {
        final String id = Json.text(j, "id", "");
        final String serverId = Json.str(j, "serverId", "");
        synchronized (DONE) { if (id.isEmpty() || !DONE.add(id)) return; }
        Thread t = new Thread(new Runnable() {
            public void run() {
                String error = null;
                try { join(serverId); } catch (Throwable e) { error = String.valueOf(e.getMessage() != null ? e.getMessage() : e); }
                try {
                    Net.post("/api/agent/join", new JsonOut().begin().key("id").val(id).key("ok").val(error == null).key("error").val(error).end().toString());
                } catch (Throwable e) { Core.log("Could not report the sign-in: " + e.getMessage()); }
            }
        }, "Snully-Login");
        t.setDaemon(true);
        t.start();
    }

    private static synchronized void find() throws Exception {
        if (session != null) return;
        Object mc = Bridge.game();
        if (mc == null) return;
        searched = true;
        ClassLoader cl = Bridge.gameLoader();
        Class<?> gp = Class.forName("com.mojang.authlib.GameProfile", false, cl);
        Class<?> svc = null;
        try { svc = Class.forName("com.mojang.authlib.minecraft.MinecraftSessionService", false, cl); } catch (Throwable ignored) { /* HTTP fallback */ }
        for (Class<?> k = mc.getClass(); k != null && k != Object.class; k = k.getSuperclass()) {
            for (Field f : k.getDeclaredFields()) {
                if (Modifier.isStatic(f.getModifiers())) continue;
                Class<?> type = f.getType();
                if (svc != null && service == null && svc.isAssignableFrom(type)) { f.setAccessible(true); service = f.get(mc); continue; }
                // The session: a small class with a no-argument method returning a GameProfile.
                if (session == null && !type.isPrimitive() && !type.getName().startsWith("java.")) {
                    for (Method m : type.getDeclaredMethods()) {
                        if (m.getParameterTypes().length == 0 && m.getReturnType() == gp && !Modifier.isStatic(m.getModifiers())) {
                            f.setAccessible(true);
                            Object s = f.get(mc);
                            if (s == null) break;
                            m.setAccessible(true);
                            profile = m.invoke(s);
                            session = s;
                            token = tokenOf(s);
                            Core.log(token != null ? "Game sign-in found: Urchin can use it" : "The game is not signed in to a Microsoft account (offline): Urchin needs a key");
                            break;
                        }
                    }
                }
            }
        }
    }

    /** The session id the game sends to servers is "token:<access token>:<uuid>". */
    private static String tokenOf(Object s) throws Exception {
        for (Method m : s.getClass().getDeclaredMethods()) {
            if (m.getParameterTypes().length != 0 || m.getReturnType() != String.class || Modifier.isStatic(m.getModifiers())) continue;
            m.setAccessible(true);
            Object v = m.invoke(s);
            if (v instanceof String && ((String) v).startsWith("token:")) {
                String[] parts = ((String) v).split(":");
                if (parts.length >= 3 && parts[1].length() > 20) return parts[1];
            }
        }
        return null;
    }

    private static void join(String serverId) throws Exception {
        if (!serverId.matches("[A-Za-z0-9-]{1,64}")) throw new Exception("bad server id");
        find();
        if (token == null || profile == null) throw new Exception("the game is not signed in to a Microsoft account");
        if (service != null) {
            Method m = null;
            for (Method x : service.getClass().getMethods()) {
                Class<?>[] p = x.getParameterTypes();
                if (x.getName().equals("joinServer") && p.length == 3 && p[1] == String.class && p[2] == String.class) { m = x; break; }
            }
            if (m != null) {
                try { m.invoke(service, profile, token, serverId); return; }
                catch (java.lang.reflect.InvocationTargetException e) {
                    Throwable c = e.getCause();
                    Core.log("Mojang refused the sign-in check: " + c);
                    throw new Exception(c != null && c.getMessage() != null ? c.getMessage() : "Mojang refused the check");
                }
            }
        }
        // No session service: the same request authlib makes.
        String uuid = String.valueOf(profile.getClass().getMethod("getId").invoke(profile)).replace("-", "");
        HttpURLConnection c = (HttpURLConnection) new URL("https://sessionserver.mojang.com/session/minecraft/join").openConnection();
        c.setRequestMethod("POST");
        c.setConnectTimeout(8000);
        c.setReadTimeout(8000);
        c.setDoOutput(true);
        c.setRequestProperty("Content-Type", "application/json");
        OutputStream out = c.getOutputStream();
        out.write(new JsonOut().begin().key("accessToken").val(token).key("selectedProfile").val(uuid).key("serverId").val(serverId).end().toString().getBytes("UTF-8"));
        out.close();
        int code = c.getResponseCode();
        if (code != 204 && code != 200) throw new Exception("Mojang answered " + code);
    }
}
