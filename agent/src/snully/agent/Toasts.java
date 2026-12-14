package snully.agent;

import java.util.ArrayList;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Snully's notifications in a corner of the game (Internal mode), instead of lines in chat:
 * a dark card with the alert's icon, slid in from the side, gone after a few seconds.
 * Snully sends the recent ones with every poll (src/services/toasts.js); each is shown once.
 */
final class Toasts {
    private Toasts() {}

    private static final class Shown { final Object data; final long at; final long ttl; Shown(Object d, long at, long ttl) { data = d; this.at = at; this.ttl = ttl; } }
    private static final Map<String, Shown> SHOWN = new LinkedHashMap<String, Shown>();
    private static final Map<String, Long> DONE = new LinkedHashMap<String, Long>();

    /** Pick up new toasts from Snully's last reply. */
    static void update(Object st) {
        long now = System.currentTimeMillis();
        for (Object t : Json.list(st, "toasts")) {
            String key = Json.text(t, "id", "") + "@" + Json.text(t, "time", "");
            if (SHOWN.containsKey(key) || DONE.containsKey(key)) continue;
            // Older than its time on screen (Snully kept it a little longer): skip.
            SHOWN.put(key, new Shown(t, now, (long) Json.num(t, "ttl", 6000)));
        }
        for (Iterator<Map.Entry<String, Shown>> it = SHOWN.entrySet().iterator(); it.hasNext();) {
            Map.Entry<String, Shown> e = it.next();
            if (now - e.getValue().at > e.getValue().ttl) { DONE.put(e.getKey(), now); it.remove(); }
        }
        for (Iterator<Map.Entry<String, Long>> it = DONE.entrySet().iterator(); it.hasNext();) if (now - it.next().getValue() > 60000) it.remove();
        // At most `max` at once (Snully's setting); the oldest goes first.
        int max = Math.max(1, (int) Json.num(Json.obj(st, "toast"), "max", 4));
        while (SHOWN.size() > max) { String k = SHOWN.keySet().iterator().next(); DONE.put(k, now); SHOWN.remove(k); }
    }

    static boolean any() { return !SHOWN.isEmpty(); }

    private static int r(float v, float s) { return Math.round(v * s); }

    /** The size of a one-line notification (the editor's sample, and what positions are measured with). */
    private static int[] sampleSize(float s) {
        int pad = r(14, s);
        return new int[] { r(330, s), pad * 2 + Hud.bold.lineHeight + Hud.small.lineHeight };
    }

    private static float scaleOf(Map<String, Object> cfg, int h) {
        double[] over = Editor.over("toasts");
        return Hud.screenScale(h) * (float) (over != null ? over[2] : Json.num(cfg, "scale", 1));
    }

    private static double[] posOf(Map<String, Object> cfg) {
        double[] over = Editor.over("toasts");
        return over != null ? over : new double[] { Json.num(cfg, "x", 1), Json.num(cfg, "y", 0) };
    }

    /** The layout editor's stand-in. Returns { x, y, w, h }. */
    static int[] drawSample(int w, int h, Map<String, Object> cfg) {
        float s = scaleOf(cfg, h);
        Hud.fonts(s);
        int[] size = sampleSize(s);
        double[] p = posOf(cfg);
        int[] at = Hud.place(p[0], p[1], size[0], size[1], w, h);
        int pad = r(14, s);
        Hud.panel(at[0], at[1], size[0], size[1], r(12, s), 0xF5161616, 0xF50C0C0C, 0xFF2E2E2E, r(14, s));
        int tex = Svg.texture("bell", r(24, s));
        if (tex > 0) Hud.image(tex, at[0] + pad, at[1] + pad, r(24, s), r(24, s), 0xFFFFFFFF);
        Hud.bold.draw("Notifications", at[0] + pad + r(34, s), at[1] + pad, Hud.WHITE);
        Hud.small.draw("Alerts appear here", at[0] + pad + r(34, s), at[1] + pad + Hud.bold.lineHeight, Hud.STRONG);
        return new int[] { at[0], at[1], size[0], size[1] };
    }

    /** Draw inside begin2d, where Snully's notification settings put them. */
    static void draw(int w, int h, Map<String, Object> cfg) {
        if (SHOWN.isEmpty()) return;
        float s = scaleOf(cfg, h);
        Hud.fonts(s);
        Font bold = Hud.bold, small = Hud.small;
        long now = System.currentTimeMillis();
        boolean bar = cfg == null || Json.bool(cfg, "bar");
        int tw = r(330, s), pad = r(14, s), margin = Hud.margin(h);
        int[] size = sampleSize(s);
        double[] p = posOf(cfg);
        int[] at = Hud.place(p[0], p[1], size[0], size[1], w, h);
        // In the top half they stack downwards; in the bottom half upwards. They slide in from the nearer side.
        boolean up = p[1] > 0.5, fromLeft = p[0] < 0.5;
        int x0 = at[0];
        int y = up ? at[1] + size[1] : at[1];
        List<Shown> list = new ArrayList<Shown>(SHOWN.values());
        java.util.Collections.reverse(list); // newest nearest the corner they come from
        for (Shown t : list) {
            Object d = t.data;
            long age = now - t.at;
            float in = Math.min(1f, age / 220f);
            float out = Math.min(1f, Math.max(0f, (t.ttl - age) / 350f));
            float ease = 1 - (1 - in) * (1 - in) * (1 - in);
            int slide = Math.round((1 - ease) * (tw + margin)) * (fromLeft ? -1 : 1);
            float alpha = Math.min(in * 1.5f, 1f) * out;
            if (alpha <= 0.01f) continue;

            String title = Json.str(d, "title", ""), text = Json.str(d, "text", "");
            List<Object> lines = Json.list(d, "lines");
            int textW = tw - pad * 2 - r(34, s);
            List<String> wrapped = text.isEmpty() ? new ArrayList<String>() : small.wrap(text, textW);
            if (wrapped.size() > 3) wrapped = wrapped.subList(0, 3);
            int th = pad * 2 + bold.lineHeight + wrapped.size() * small.lineHeight + lines.size() * (small.lineHeight + r(5, s)) + (lines.isEmpty() ? 0 : r(6, s));
            int x = x0 + slide;
            int ty = up ? y - th : y;

            Hud.panel(x, ty, tw, th, r(12, s), a(0xF5181818, alpha), a(0xF50C0C0C, alpha), a(0xFF2E2E2E, alpha), r(14, s));
            // A soft light behind the icon, so the eye lands on it first.
            Hud.shadow(x + pad, ty + pad, r(24, s), r(24, s), r(12, s), r(10, s), 0, a(0x1EFFFFFF, alpha));
            // Time left: a thin line along the bottom, brightest at its tip.
            float left = Math.max(0f, 1f - (float) age / t.ttl);
            if (bar) {
                int bw = Math.round((tw - r(24, s)) * left), bh = Math.max(1, r(2f, s));
                Hud.roundRect(x + r(12, s), ty + th - r(5, s), tw - r(24, s), bh, bh / 2, a(0x14FFFFFF, alpha));
                if (bw > 0) Hud.roundRect(x + r(12, s), ty + th - r(5, s), bw, bh, bh / 2, a(0x70FFFFFF, alpha));
            }

            String icon = Json.str(d, "icon", "info");
            int tex = icon.startsWith("ui:") ? Svg.texture(icon.substring(3), r(24, s)) : Hud.iconTexture(icon);
            if (tex > 0) Hud.image(tex, x + pad, ty + pad, r(24, s), r(24, s), a(0xFFFFFFFF, alpha));
            int cx = x + pad + r(34, s), cy = ty + pad;
            bold.draw(bold.fit(title, textW), cx, cy, a(Hud.WHITE, alpha));
            cy += bold.lineHeight;
            for (String l : wrapped) { small.draw(l, cx, cy, a(Hud.STRONG, alpha)); cy += small.lineHeight; }
            if (!lines.isEmpty()) cy += r(6, s);
            for (Object l : lines) {
                String li = Json.str(l, "icon", null);
                int lx = cx;
                if (li != null) {
                    int lt = li.startsWith("ui:") ? Svg.texture(li.substring(3), r(14, s)) : Hud.iconTexture(li);
                    if (lt > 0) Hud.image(lt, lx, cy + (small.lineHeight - r(14, s)) / 2, r(14, s), r(14, s), a(0xFFFFFFFF, alpha));
                    lx += r(19, s);
                }
                small.draw(small.fit(Json.str(l, "text", ""), textW - (lx - cx)), lx, cy, a(Hud.STRONG, alpha));
                cy += small.lineHeight + r(5, s);
            }
            y = up ? ty - r(8, s) : ty + th + r(8, s);
        }
    }

    /** Scale a colour's alpha. § colours in text keep the alpha of the colour given to draw(). */
    private static int a(int argb, float k) {
        int al = Math.round(((argb >>> 24) & 255) * k);
        return (al << 24) | (argb & 0xFFFFFF);
    }
}
