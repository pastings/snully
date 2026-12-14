package snully.agent;

import java.util.ArrayList;
import java.util.List;

/**
 * Small panels placed anywhere on screen: Snully's (session, location, party) come with their
 * lines; the game's own (fps, cps, clock) are filled here.
 */
final class Widgets {
    private Widgets() {}

    private static int r(float v, float s) { return Math.round(v * s); }

    /** Draw one widget where its settings put it. Returns { x, y, w, h }. */
    static int[] draw(Object wd, Object st, int w, int h) {
        String id = Json.str(wd, "id", "");
        double[] over = Editor.over(id);
        float s = Hud.screenScale(h) * (float) (over != null ? over[2] : Json.num(wd, "scale", 1));
        Hud.fonts(s);
        Font bold = Hud.bold, small = Hud.small;
        int bgAlpha = (int) Math.round(255 * Math.max(0, Math.min(1, Json.num(Json.obj(st, "hud"), "widgetOpacity", 0.65))));
        int pad = r(9, s), gap = r(14, s);

        String title = Json.str(wd, "title", "");
        List<String[]> lines = new ArrayList<String[]>();
        boolean local = Json.bool(wd, "local");
        if (local) {
            // One line: the name, then the value.
            String v;
            if (id.equals("fps")) v = String.valueOf(Hud.fps());
            else if (id.equals("cps")) v = Hud.cpsLeft() + " | " + Hud.cpsRight();
            else if (id.equals("clock")) v = new java.text.SimpleDateFormat("HH:mm").format(new java.util.Date());
            else v = "";
            lines.add(new String[] { id.equals("clock") ? "" : title, v });
        } else {
            for (Object l : Json.list(wd, "lines")) {
                if (!(l instanceof List)) continue;
                List<?> p = (List<?>) l;
                lines.add(new String[] { p.size() > 0 ? String.valueOf(p.get(0)) : "", p.size() > 1 ? String.valueOf(p.get(1)) : "" });
            }
        }
        boolean head = !local;
        int labelW = 0, valueW = 0;
        for (String[] l : lines) { labelW = Math.max(labelW, small.width(l[0])); valueW = Math.max(valueW, bold.width(l[1])); }
        int lineH = Math.max(small.lineHeight, bold.lineHeight);
        int bw = pad * 2 + labelW + (labelW > 0 ? gap : 0) + valueW;
        if (head) bw = Math.max(bw, pad * 2 + small.width(title) + gap);
        bw = Math.max(bw, r(local ? 50 : 120, s));
        int bh = pad * 2 + lines.size() * lineH + (head ? small.lineHeight + r(4, s) : 0);

        double fx = over != null ? over[0] : Json.num(wd, "x", 0), fy = over != null ? over[1] : Json.num(wd, "y", 0);
        int[] at = Hud.place(fx, fy, bw, bh, w, h);
        int x = at[0], y = at[1];
        if (bgAlpha > 0) Hud.panel(x, y, bw, bh, r(7, s), (bgAlpha << 24) | 0x161616, (bgAlpha << 24) | 0x070707, (Math.min(255, bgAlpha / 3) << 24) | 0x3A3A3A, 0);
        int cy = y + pad;
        if (head) { small.draw(title, x + pad, cy, Hud.DIM); cy += small.lineHeight + r(4, s); }
        for (String[] l : lines) {
            if (!l[0].isEmpty()) small.draw(l[0], x + pad, cy + (lineH - small.lineHeight) / 2, Hud.MUTED);
            // Without a label the value starts at the left; otherwise it lines up on the right.
            int vx = l[0].isEmpty() ? x + pad : x + bw - pad - bold.width(l[1]);
            bold.draw(l[1], vx, cy + (lineH - bold.lineHeight) / 2, Hud.WHITE);
            cy += lineH;
        }
        return new int[] { x, y, bw, bh };
    }
}
