package snully.agent;

import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * The layout editor (from the menu's "Move and resize"): everything Snully draws over the game,
 * outlined. Drag to move, scroll over it to resize, right-click to put it back. Edges and the
 * middle of the screen pull things into line. Each change is saved in Snully straight away.
 */
final class Editor {
    private Editor() {}

    static volatile boolean active;
    private static long closedAt;
    /** id → { x, y, scale } while editing (and a moment after), so moves show before Snully answers. */
    private static final Map<String, double[]> LOCAL = new HashMap<String, double[]>();
    private static String dragging;
    private static int offX, offY;
    private static boolean leftWas = true, rightWas = true;

    static void open() { active = true; dragging = null; leftWas = rightWas = true; Gl.wheel(); }

    static void close() {
        if (!active) return;
        active = false;
        dragging = null;
        closedAt = System.currentTimeMillis();
    }

    /** The editor's position for an element, or null to use Snully's settings. */
    static synchronized double[] over(String id) {
        if (!active && System.currentTimeMillis() - closedAt > 3000) { LOCAL.clear(); return null; }
        return LOCAL.get(id);
    }

    private static synchronized void put(String id, double x, double y, double scale) { LOCAL.put(id, new double[] { x, y, scale }); }

    private static synchronized void forget(String id) { LOCAL.remove(id); }

    private static String name(String id) {
        if (id.equals("lineup")) return "Lobby overlay";
        if (id.equals("toasts")) return "Notifications";
        return Character.toUpperCase(id.charAt(0)) + id.substring(1);
    }

    static void draw(int w, int h) {
        Object st = Net.state;
        int mx = Gl.mouseX(), my = Gl.mouseY();
        float s = Hud.screenScale(h);
        Hud.rect(0, 0, w, h, 0x38000000);
        // Guides through the middle.
        Hud.rect(w / 2, 0, 1, h, 0x18FFFFFF);
        Hud.rect(0, h / 2, w, 1, 0x18FFFFFF);

        // Draw everything, and remember where it is.
        Map<String, int[]> rects = new LinkedHashMap<String, int[]>();
        Map<String, Double> scales = new HashMap<String, Double>();
        if (st != null) {
            int[] lr = Hud.lineup(st, w, h, true);
            if (lr[2] > 0) { rects.put("lineup", lr); scales.put("lineup", Json.num(st, "scale", 1)); }
            for (Object wd : Json.list(st, "widgets")) {
                String id = Json.str(wd, "id", "");
                rects.put(id, Widgets.draw(wd, st, w, h));
                scales.put(id, Json.num(wd, "scale", 1));
            }
            Map<String, Object> tc = Json.obj(st, "toast");
            rects.put("toasts", Toasts.drawSample(w, h, tc));
            scales.put("toasts", Json.num(tc, "scale", 1));
        }

        String hover = dragging;
        if (hover == null) {
            for (Map.Entry<String, int[]> e : rects.entrySet()) {
                int[] r = e.getValue();
                if (mx >= r[0] && mx < r[0] + r[2] && my >= r[1] && my < r[1] + r[3]) hover = e.getKey();
            }
        }
        Hud.fonts(s);
        for (Map.Entry<String, int[]> e : rects.entrySet()) {
            int[] r = e.getValue();
            boolean on = e.getKey().equals(hover);
            outline(r, on ? 0xFFF2F2F2 : 0x70FFFFFF, on ? Math.max(2, Math.round(2 * s)) : 1);
            if (on) {
                String label = name(e.getKey());
                double[] o = over(e.getKey());
                double sc = o != null ? o[2] : scales.containsKey(e.getKey()) ? scales.get(e.getKey()) : 1;
                label += "  ·  " + Math.round(sc * 100) + "%";
                int lw = Hud.small.width(label) + Math.round(12 * s);
                int ly = r[1] - Hud.small.lineHeight - Math.round(8 * s);
                if (ly < 0) ly = r[1] + r[3] + Math.round(4 * s);
                Hud.roundRect(r[0], ly, lw, Hud.small.lineHeight + Math.round(4 * s), Math.round(4 * s), 0xF2F2F2F2);
                Hud.small.draw(label, r[0] + Math.round(6 * s), ly + Math.round(2 * s), Menu.INK);
            }
        }

        // Help and Done, at the top middle (or the bottom when something sits there).
        String help = "Drag to move   ·   Scroll to resize   ·   Right-click to put back";
        int bw = Hud.bold.width("Done") + Math.round(28 * s);
        int cw = Hud.small.width(help) + bw + Math.round(36 * s), ch = Math.round(40 * s);
        int cx = (w - cw) / 2, cy = h / 2 - ch / 2;
        Hud.roundRect(cx, cy, cw, ch, Math.round(10 * s), 0xF00B0B0B);
        Hud.small.draw(help, cx + Math.round(14 * s), cy + (ch - Hud.small.lineHeight) / 2, Hud.STRONG);
        int bx = cx + cw - bw - Math.round(7 * s), by = cy + Math.round(6 * s), bh = ch - Math.round(12 * s);
        boolean overDone = dragging == null && mx >= bx && mx < bx + bw && my >= by && my < by + bh;
        Hud.roundRect(bx, by, bw, bh, Math.round(7 * s), overDone ? 0xFFFFFFFF : Hud.WHITE);
        Hud.bold.draw("Done", bx + Math.round(14 * s), by + (bh - Hud.bold.lineHeight) / 2, Menu.INK);

        // Input.
        boolean left = Gl.mouseDown(0), right = Gl.mouseDown(1);
        boolean press = left && !leftWas, rpress = right && !rightWas;
        leftWas = left; rightWas = right;
        int wheel = Gl.wheel();
        if (press && overDone) { close(); Menu.refresh(); return; }
        if (press && hover != null && rects.containsKey(hover)) {
            int[] r = rects.get(hover);
            dragging = hover; offX = mx - r[0]; offY = my - r[1];
        }
        if (dragging != null && rects.containsKey(dragging)) {
            int[] r = rects.get(dragging);
            int nx = mx - offX, ny = my - offY;
            double[] f = Hud.fractions(nx, ny, r[2], r[3], w, h);
            f[0] = snap(f[0], nx + r[2] / 2, w); f[1] = snap(f[1], ny + r[3] / 2, h);
            double[] o = over(dragging);
            put(dragging, f[0], f[1], o != null ? o[2] : scales.containsKey(dragging) ? scales.get(dragging) : 1);
            if (!left) {
                Map<String, String> v = new HashMap<String, String>();
                v.put("x", String.valueOf(f[0])); v.put("y", String.valueOf(f[1]));
                Menu.send("hudpos|" + dragging, v);
                dragging = null;
            }
        } else if (dragging != null && !left) dragging = null;
        if (wheel != 0 && dragging == null && hover != null && rects.containsKey(hover)) {
            int[] r = rects.get(hover);
            double[] o = over(hover);
            double sc = o != null ? o[2] : scales.containsKey(hover) ? scales.get(hover) : 1;
            sc = Math.max(0.5, Math.min(2.5, Math.round((sc + (wheel > 0 ? 0.1 : -0.1)) * 10) / 10.0));
            // Keep it where it is: its current fractions.
            double[] f = o != null ? new double[] { o[0], o[1] } : Hud.fractions(r[0], r[1], r[2], r[3], w, h);
            put(hover, f[0], f[1], sc);
            Map<String, String> v = new HashMap<String, String>();
            v.put("v", String.valueOf(sc));
            Menu.send("hudscale|" + hover, v);
            if (o == null) {
                Map<String, String> pv = new HashMap<String, String>();
                pv.put("x", String.valueOf(f[0])); pv.put("y", String.valueOf(f[1]));
                Menu.send("hudpos|" + hover, pv);
            }
        }
        if (rpress && dragging == null && hover != null) {
            forget(hover);
            Menu.send("hudreset|" + hover, null);
        }
    }

    /** Pull to the edges and the middle when close (within 1.5% of the screen). */
    private static double snap(double f, int center, int size) {
        if (f < 0.015) return 0;
        if (f > 0.985) return 1;
        if (Math.abs(center - size / 2) < size * 0.015) return 0.5;
        return Math.round(f * 1000) / 1000.0;
    }

    private static void outline(int[] r, int argb, int t) {
        Hud.rect(r[0] - t, r[1] - t, r[2] + 2 * t, t, argb);
        Hud.rect(r[0] - t, r[1] + r[3], r[2] + 2 * t, t, argb);
        Hud.rect(r[0] - t, r[1], t, r[3], argb);
        Hud.rect(r[0] + r[2], r[1], t, r[3], argb);
    }
}
