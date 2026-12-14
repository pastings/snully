package snully.agent;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Talks to the Snully app on 127.0.0.1 (the same local server the Snully window uses,
 * with the same token). Polls what the HUD shows; posts key presses.
 */
final class Net implements Runnable {
    private Net() {}

    /** Last reply from GET /api/agent, parsed. Null while Snully cannot be reached. */
    static volatile Object state;
    static volatile long lastOk;
    /** What Hud reports back: whether tag glyphs are installed in the game's font. */
    static volatile boolean glyphsReady;
    static volatile String client = "";
    static final long PID = Core.pid();

    static void start() {
        Thread t = new Thread(new Net(), "Snully-Net");
        t.setDaemon(true);
        t.start();
    }

    public void run() {
        int failures = 0;
        while (true) {
            try {
                if (Core.port == 0) { Core.readHome(); if (Core.port == 0) throw new Exception("Snully is not running"); }
                // What the game sees goes with each poll; Snully answers with the HUD and what to change.
                java.util.List<String> events = new java.util.ArrayList<String>();
                String e;
                while (events.size() < 200 && (e = Bridge.OUTBOX.poll()) != null) events.add(e);
                StringBuilder sb = new StringBuilder("{\"glyphs\":").append(glyphsReady).append(",\"pid\":").append(PID)
                    .append(",\"frame\":").append(Hook.frameState()).append(",\"auth\":").append(Login.available()).append(",\"snap\":").append(Bridge.snapshot).append(",\"events\":[");
                for (int i = 0; i < events.size(); i++) { if (i > 0) sb.append(','); sb.append(events.get(i)); }
                sb.append("]}");
                String body;
                try { body = post("/api/agent", sb.toString()); }
                catch (Exception ex) { for (String ev : events) Bridge.OUTBOX.add(ev); throw ex; }
                Object st = Json.parse(body);
                state = st;
                Bridge.fromSnully(st);
                lastOk = System.currentTimeMillis();
                failures = 0;
            } catch (Throwable t) {
                failures++;
                if (failures % 5 == 0) Core.readHome(); // Snully restarted: maybe a new port or token
                if (failures == 3) Core.log("Snully is not answering (" + t.getMessage() + ")");
                if (System.currentTimeMillis() - lastOk > 5000) state = null;
            }
            // Quick while in a world (chat and commands feel instant), slow while Snully is away.
            long wait = failures > 10 ? 5000 : failures > 0 ? 1000 : Bridge.direct || Menu.isOpenFlag ? 150 : 500;
            try { Thread.sleep(wait); } catch (InterruptedException e) { return; }
        }
    }

    static void postAsync(final String path) {
        Thread t = new Thread(new Runnable() {
            public void run() {
                try { request("POST", path); } catch (Throwable e) { Core.log("Request failed: " + e.getMessage()); }
            }
        }, "Snully-Post");
        t.setDaemon(true);
        t.start();
    }

    static String post(String path, String json) throws Exception { return request("POST", path, json); }

    static String request(String method, String path) throws Exception { return request(method, path, "{}"); }

    static String request(String method, String path, String json) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL("http://127.0.0.1:" + Core.port + path).openConnection();
        c.setRequestMethod(method);
        c.setConnectTimeout(1500);
        c.setReadTimeout(3000);
        c.setUseCaches(false);
        c.setRequestProperty("X-Snully-Token", Core.token);
        c.setRequestProperty("X-Snully-View", "agent");
        if ("POST".equals(method)) {
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json");
            c.getOutputStream().write(json.getBytes("UTF-8"));
        }
        int code = c.getResponseCode();
        InputStream in = code < 400 ? c.getInputStream() : c.getErrorStream();
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        byte[] b = new byte[8192];
        int n;
        while (in != null && (n = in.read(b)) > 0) bo.write(b, 0, n);
        if (in != null) in.close();
        if (code >= 400) throw new Exception("HTTP " + code);
        return new String(bo.toByteArray(), "UTF-8");
    }
}
