package snully.agent;

import java.awt.image.BufferedImage;
import java.io.File;
import java.nio.ByteBuffer;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import javax.imageio.ImageIO;

/**
 * The in-game HUD: the same lineup as the Snully overlay window, drawn over the game.
 * Black panel, white for the players to watch, grey steps for the rest.
 */
final class Hud {
    private Hud() {}

    static final int WHITE = 0xFFF2F2F2, STRONG = 0xFFCFCFCF, MUTED = 0xFF8F8F8F, DIM = 0xFF5C5C5C;

    static Font title, body, bold, small, big, head;
    private static int bakedPx = -1;
    private static final Map<String, Integer> ICONS = new HashMap<String, Integer>();
    private static boolean keyWasDown;
    private static int lastMenuN = -1;
    private static int frames, framesWithData;
    private static boolean showKeyWas, toggled = true;
    // FPS and clicks per second for the widgets.
    private static int fpsCount, fps;
    private static long fpsAt;
    private static boolean lWas, rWas;
    private static final java.util.ArrayDeque<Long> LCLICKS = new java.util.ArrayDeque<Long>(), RCLICKS = new java.util.ArrayDeque<Long>();

    static void frame() throws Exception {
        if (!Gl.ready()) {
            if (Core.gameLoader == null) return;
            Gl.init(Core.gameLoader);
        }
        frames++;
        Object st = Net.state;
        if (st != null) framesWithData++;
        Game.tickGlyphs(st == null ? new java.util.ArrayList<Object>() : Json.list(st, "glyphs"));
        Net.client = Game.ready() ? "game" : "";

        // Right Shift (or the key Snully says) opens Snully's in-game menu; again (or Esc) closes it.
        int key = (int) Json.num(st, "menuKey", 54);
        boolean down = key > 0 && Gl.keyDown(key);
        if (down && !keyWasDown && !Menu.typing()) {
            if (Menu.isOpen()) Menu.close();
            else if (st != null && Gl.mouseGrabbed()) Menu.open(null);
            else if (st == null && Gl.mouseGrabbed()) Game.debugNotice = System.currentTimeMillis();
        }
        keyWasDown = down;
        if (st != null) {
            Toasts.update(st);
            // /snully gui (or the Snully window's "In-game menu" button) asks for the menu at a page.
            java.util.Map<String, Object> mr = Json.obj(st, "menu");
            if (mr != null) {
                int n = (int) Json.num(mr, "n", 0);
                if (lastMenuN < 0 || n < lastMenuN) lastMenuN = n;
                else if (n != lastMenuN) { lastMenuN = n; if (Game.ready()) Menu.open(Json.str(mr, "route", "home")); }
            }
        }

        tickCounters();
        int w = Gl.width(), h = Gl.height();
        if (w <= 0 || h <= 0) return;
        if (Menu.isOpen()) {
            Gl.begin2d(w, h);
            try { Menu.draw(w, h); if (Core.shot != null) screenshot(w, h); } finally { Gl.end2d(); }
            return;
        }
        if (System.currentTimeMillis() - Game.debugNotice < 3000) {
            Gl.begin2d(w, h);
            try {
                float s = Math.max(0.85f, Math.min(3f, h / 900f));
                fonts(s);
                String m = "Snully is not running: start Snully.exe to use the menu";
                int tw = body.width(m) + r(28 * s);
                roundRect((w - tw) / 2, r(40 * s), tw, body.lineHeight + r(16 * s), r(8 * s), 0xC8000000);
                body.draw(m, (w - tw) / 2 + r(14 * s), r(48 * s), WHITE);
            } finally { Gl.end2d(); }
        }
        boolean clear = st != null && !Game.hudHidden() && !Game.menuOpen();
        boolean show = clear && Json.bool(st, "show") && shownByMode(st);
        boolean widgets = clear && Json.bool(st, "live") && !Json.list(st, "widgets").isEmpty();
        boolean shot = Core.shot != null && framesWithData > 240;
        boolean toasts = st != null && Toasts.any() && !Game.hudHidden();
        if (!show && !widgets && !(Core.debug && st != null) && !shot && !toasts) return;

        Gl.begin2d(w, h);
        try {
            // Debug: drawn even without a session (but a show mode is still followed).
            if (show || (Core.debug && clear && !Json.bool(st, "show"))) lineup(st, w, h, false);
            if (widgets) for (Object wd : Json.list(st, "widgets")) Widgets.draw(wd, st, w, h);
            if (toasts) Toasts.draw(w, h, Json.obj(st, "toast"));
            if (Core.debug && Game.ready()) debugGlyphs(st, w, h);
            if (shot) screenshot(w, h);
        } finally {
            Gl.end2d();
        }
    }

    /** The overlay's show mode: always, while the key is held, toggled with it, or only before the game. */
    private static boolean shownByMode(Object st) {
        Map<String, Object> hud = Json.obj(st, "hud");
        String mode = Json.str(hud, "show", "always");
        int key = (int) Json.num(hud, "showKey", 15);
        boolean playing = Gl.mouseGrabbed();
        boolean down = key > 0 && playing && Gl.keyDown(key);
        if (down && !showKeyWas && mode.equals("toggle")) toggled = !toggled;
        showKeyWas = down;
        if (mode.equals("hold")) return down;
        if (mode.equals("toggle")) return toggled;
        if (mode.equals("lobby")) return !Json.bool(hud, "playing");
        return true;
    }

    private static void tickCounters() {
        long now = System.currentTimeMillis();
        fpsCount++;
        if (now - fpsAt >= 1000) { fps = (int) Math.round(fpsCount * 1000.0 / Math.max(1, now - fpsAt)); fpsCount = 0; fpsAt = now; }
        boolean grabbed = Gl.mouseGrabbed();
        boolean l = grabbed && Gl.mouseDown(0), r = grabbed && Gl.mouseDown(1);
        if (l && !lWas) LCLICKS.add(now);
        if (r && !rWas) RCLICKS.add(now);
        lWas = l; rWas = r;
        while (!LCLICKS.isEmpty() && now - LCLICKS.peekFirst() > 1000) LCLICKS.pollFirst();
        while (!RCLICKS.isEmpty() && now - RCLICKS.peekFirst() > 1000) RCLICKS.pollFirst();
    }

    static int fps() { return fps; }
    static int cpsLeft() { return LCLICKS.size(); }
    static int cpsRight() { return RCLICKS.size(); }

    /** The screen's base scale: 12 px text at 720p, 17 px at 1080p, 22 px at 1440p. */
    static float screenScale(int h) { return Math.max(0.85f, Math.min(3f, h / 900f)); }

    /** The gap kept from the screen's edges. */
    static int margin(int h) { return Math.round(12 * screenScale(h)); }

    /**
     * Where something ew × eh goes: fx 0 = against the left edge, 1 = against the right; fy likewise.
     * Returns { x, y }.
     */
    static int[] place(double fx, double fy, int ew, int eh, int w, int h) {
        int m = margin(h);
        fx = Math.max(0, Math.min(1, fx)); fy = Math.max(0, Math.min(1, fy));
        return new int[] { m + (int) Math.round(fx * Math.max(0, w - ew - 2 * m)), m + (int) Math.round(fy * Math.max(0, h - eh - 2 * m)) };
    }

    /** The inverse of place(): the fractions for an element whose top-left is at x, y. */
    static double[] fractions(int x, int y, int ew, int eh, int w, int h) {
        int m = margin(h);
        double fx = (x - m) / (double) Math.max(1, w - ew - 2 * m), fy = (y - m) / (double) Math.max(1, h - eh - 2 * m);
        return new double[] { Math.max(0, Math.min(1, fx)), Math.max(0, Math.min(1, fy)) };
    }

    static void fonts(float s) {
        int px = Math.round(14 * s);
        if (px == bakedPx) return;
        if (title != null) { title.dispose(); body.dispose(); bold.dispose(); small.dispose(); big.dispose(); head.dispose(); }
        title = Font.bake(new String[] { "Bahnschrift SemiBold", "Bahnschrift", "Segoe UI Semibold" }, java.awt.Font.PLAIN, Math.round(19 * s));
        body = Font.bake(new String[] { "Segoe UI" }, java.awt.Font.PLAIN, px);
        bold = Font.bake(new String[] { "Segoe UI Semibold", "Segoe UI" }, java.awt.Font.PLAIN, px);
        small = Font.bake(new String[] { "Segoe UI" }, java.awt.Font.PLAIN, Math.round(12 * s));
        big = Font.bake(new String[] { "Bahnschrift SemiBold", "Bahnschrift", "Segoe UI Semibold" }, java.awt.Font.PLAIN, Math.round(27 * s));
        head = Font.bake(new String[] { "Segoe UI Semibold", "Segoe UI" }, java.awt.Font.PLAIN, Math.round(16 * s));
        bakedPx = px;
    }

    /** The lineup. preview: in the layout editor (always with its heading). Returns { x, y, w, h }. */
    static int[] lineup(Object st, int w, int h, boolean preview) {
        Map<String, Object> hud = Json.obj(st, "hud");
        double[] over = Editor.over("lineup");
        float s = screenScale(h) * (float) (over != null ? over[2] : Json.num(st, "scale", 1));
        fonts(s);
        boolean header = preview || hud == null || Json.bool(hud, "header");
        boolean showLvl = hud == null || Json.bool(hud, "level"), showBars = hud == null || Json.bool(hud, "bars"), showIcons = hud == null || Json.bool(hud, "icons");
        int bgAlpha = (int) Math.round(255 * Math.max(0, Math.min(1, Json.num(hud, "opacity", 0.78))));
        List<Object> rows = Json.list(st, "rows");
        String heading = Json.str(st, "title", "Snully");
        String sub = Json.str(st, "sub", "");
        String label = Json.str(st, "label", "FKDR");
        int more = (int) Json.num(st, "more", 0);

        int pad = r(14 * s), rowH = r(22 * s), lvlW = showLvl ? r(62 * s) : 0, valW = r(44 * s), barW = showBars ? r(64 * s) : 0, icon = r(14 * s);
        int panelW = r((showLvl ? 340 : 280) * s - (showBars ? 0 : 50 * s));
        int headH = header ? pad + title.lineHeight + r(4 * s) + small.lineHeight + r(10 * s) : r(4 * s);
        int listH = rows.isEmpty() ? 0 : r(12 * s) + small.lineHeight + rows.size() * rowH + (more > 0 ? rowH : 0);
        int panelH = headH + listH + pad - (rows.isEmpty() ? r(10 * s) : 0);
        if (!header && rows.isEmpty()) return new int[] { 0, 0, 0, 0 };
        int x, y;
        double fx = over != null ? over[0] : Json.num(hud, "x", -1), fy = over != null ? over[1] : Json.num(hud, "y", -1);
        if (fx < 0 || fy < 0) {
            String corner = Json.str(st, "corner", "top-left");
            fx = corner.endsWith("right") ? 1 : 0;
            fy = corner.startsWith("bottom") ? 1 : 0;
        }
        int[] at = place(fx, fy, panelW, panelH, w, h);
        x = at[0]; y = at[1];

        if (bgAlpha > 0) {
            int top = (bgAlpha << 24) | 0x161616, bottom = (bgAlpha << 24) | 0x080808;
            panel(x, y, panelW, panelH, r(10 * s), top, bottom, (Math.min(255, bgAlpha / 2) << 24) | 0x3A3A3A, bgAlpha > 120 ? r(8 * s) : 0);
        }

        int cy = y + (header ? pad : r(4 * s));
        if (header) {
            title.draw(title.fit(heading, panelW - pad * 2), x + pad, cy, WHITE);
            cy += title.lineHeight + r(4 * s);
            small.draw(small.fit(sub, panelW - pad * 2), x + pad, cy, MUTED);
            cy += small.lineHeight + r(10 * s);
            if (rows.isEmpty()) return new int[] { x, y, panelW, panelH };
            rect(x + pad, cy, panelW - pad * 2, Math.max(1, r(s)), 0x1FFFFFFF);
        }
        cy += r(8 * s);
        int valX = x + panelW - pad;
        if (showLvl) small.draw("Level", x + pad, cy, DIM);
        small.draw("Player", x + pad + lvlW, cy, DIM);
        small.draw(label, valX - small.width(label), cy, DIM);
        cy += small.lineHeight + r(4 * s);

        int barX = valX - valW - barW;
        int nameX = x + pad + lvlW;
        int nameMax = barX - r(10 * s) - nameX;
        for (Object row : rows) {
            int tone = (int) Json.num(row, "tone", 0);
            int ink = tone == 2 ? WHITE : tone == 1 ? STRONG : MUTED;
            int textY = cy + (rowH - body.lineHeight) / 2;
            if (tone == 2) { roundRect(x + r(6 * s), cy + r(1 * s), panelW - r(12 * s), rowH - r(2 * s), r(5 * s), 0x14FFFFFF); rect(x + r(6 * s), cy + r(5 * s), Math.max(1, r(2 * s)), rowH - r(10 * s), 0xE0FFFFFF); }

            if (showLvl) body.draw(Json.str(row, "lvl", ""), x + pad, textY, DIM);

            List<Object> icons = showIcons ? Json.list(row, "icons") : new java.util.ArrayList<Object>();
            int iconsW = icons.size() * (icon + r(3 * s));
            Font nf = tone == 2 ? bold : body;
            String name = nf.fit(Json.str(row, "name", "?"), Math.max(r(30 * s), nameMax - iconsW));
            int after = nf.draw(name, nameX, textY, ink);
            int ix = after + r(5 * s);
            for (Object n : icons) {
                int tex = iconTexture(String.valueOf(n));
                if (tex > 0) image(tex, ix, cy + (rowH - icon) / 2, icon, icon);
                ix += icon + r(3 * s);
            }

            double bar = Json.num(row, "bar", 0);
            int barY = cy + rowH / 2 - Math.max(1, r(1.5f * s));
            int barH = Math.max(2, r(3 * s));
            if (showBars) roundRect(barX, barY, barW, barH, barH / 2, 0x14FFFFFF);
            if (showBars && bar > 0) { int bl = Math.max(barH, (int) Math.round(barW * Math.min(1, bar))); int c = tone == 2 ? 0xFFF2F2F2 : tone == 1 ? 0xFF9A9A9A : 0xFF4A4A4A; gradRectH(barX, barY, bl, barH, mix(c, 0xFF000000, 0.35f), c); }

            String val = Json.str(row, "val", "—");
            Font vf = tone == 2 ? bold : body;
            vf.draw(val, valX - vf.width(val), textY, ink);
            cy += rowH;
        }
        if (more > 0) small.draw("+" + more + " more", nameX, cy + (rowH - small.lineHeight) / 2, DIM);
        return new int[] { x, y, panelW, panelH };
    }

    private static int r(float v) { return Math.round(v); }

    static int iconTexture(String name) {
        Integer t = ICONS.get(name);
        if (t != null) return t;
        BufferedImage img = Res.image("icons/" + name + "@2x.png");
        int id = 0;
        if (img != null) id = Gl.texture(img.getWidth(), img.getHeight(), img.getRGB(0, 0, img.getWidth(), img.getHeight(), null, 0, img.getWidth()), true);
        ICONS.put(name, id);
        return id;
    }

    static void rect(int x, int y, int w, int h, int argb) {
        Gl.disable(Gl.TEXTURE_2D);
        color(argb);
        Gl.begin(Gl.QUADS);
        Gl.vertex(x, y); Gl.vertex(x, y + h); Gl.vertex(x + w, y + h); Gl.vertex(x + w, y);
        Gl.end();
    }

    static void roundRect(int x, int y, int w, int h, int rad, int argb) {
        Gl.disable(Gl.TEXTURE_2D);
        color(argb);
        Gl.begin(Gl.TRIANGLE_FAN);
        Gl.vertex(x + w / 2f, y + h / 2f);
        int seg = 8;
        float[][] corners = { { x + w - rad, y + rad, -90 }, { x + w - rad, y + h - rad, 0 }, { x + rad, y + h - rad, 90 }, { x + rad, y + rad, 180 } };
        for (float[] c : corners) {
            for (int i = 0; i <= seg; i++) {
                double a = Math.toRadians(c[2] + 90.0 * i / seg);
                Gl.vertex((float) (c[0] + Math.cos(a) * rad), (float) (c[1] + Math.sin(a) * rad));
            }
        }
        Gl.vertex(x + w - rad, y);
        Gl.end();
    }

    /** A rectangle that fades from one colour at the top to another at the bottom. */
    static void gradRect(int x, int y, int w, int h, int top, int bottom) {
        Gl.disable(Gl.TEXTURE_2D);
        Gl.begin(Gl.QUADS);
        color(top); Gl.vertex(x, y);
        color(bottom); Gl.vertex(x, y + h); Gl.vertex(x + w, y + h);
        color(top); Gl.vertex(x + w, y);
        Gl.end();
    }

    /** A rectangle that fades from one colour on the left to another on the right. */
    static void gradRectH(int x, int y, int w, int h, int left, int right) {
        Gl.disable(Gl.TEXTURE_2D);
        Gl.begin(Gl.QUADS);
        color(left); Gl.vertex(x, y); Gl.vertex(x, y + h);
        color(right); Gl.vertex(x + w, y + h); Gl.vertex(x + w, y);
        Gl.end();
    }

    /** A rounded rectangle with a top-to-bottom gradient. */
    static void roundGrad(int x, int y, int w, int h, int rad, int top, int bottom) {
        if (top == bottom) { roundRect(x, y, w, h, rad, top); return; }
        Gl.disable(Gl.TEXTURE_2D);
        Gl.begin(Gl.TRIANGLE_FAN);
        color(mix(top, bottom, 0.5f));
        Gl.vertex(x + w / 2f, y + h / 2f);
        int seg = 8;
        float[][] corners = { { x + w - rad, y + rad, -90 }, { x + w - rad, y + h - rad, 0 }, { x + rad, y + h - rad, 90 }, { x + rad, y + rad, 180 } };
        for (float[] c : corners) {
            for (int i = 0; i <= seg; i++) {
                double a = Math.toRadians(c[2] + 90.0 * i / seg);
                float vy = (float) (c[1] + Math.sin(a) * rad);
                color(mix(top, bottom, h <= 0 ? 0 : (vy - y) / h));
                Gl.vertex((float) (c[0] + Math.cos(a) * rad), vy);
            }
        }
        color(top);
        Gl.vertex(x + w - rad, y);
        Gl.end();
    }

    /**
     * A soft shadow (or glow, in white) around a rounded rectangle: rings that fade out over `size` pixels.
     * `argb` is the colour right at the edge; `drop` moves it down, like light from above.
     */
    static void shadow(int x, int y, int w, int h, int rad, int size, int drop, int argb) {
        if (size <= 0) return;
        int steps = Math.max(3, Math.min(12, size / 2));
        float peak = ((argb >>> 24) & 255) / 255f;
        for (int i = steps; i >= 1; i--) {
            float t = (float) i / steps;
            int sp = Math.round(size * t);
            float a = peak * (1 - t) * (1 - t) * 2.2f / steps;
            if (a <= 0.003f) continue;
            roundRect(x - sp, y - sp + drop, w + sp * 2, h + sp * 2, rad + sp, (Math.min(255, Math.round(a * 255)) << 24) | (argb & 0xFFFFFF));
        }
    }

    /**
     * Snully's surface: soft shadow, a 1px edge, a body lit from above and a thin highlight along the top.
     * Used by the menu, cards, toasts and the HUD so they all look like one thing.
     */
    static void panel(int x, int y, int w, int h, int rad, int top, int bottom, int edge, int shadowSize) {
        if (shadowSize > 0) shadow(x, y, w, h, rad, shadowSize, shadowSize / 3, (Math.min(255, (int) (((top >>> 24) & 255) * 0.75f)) << 24));
        if ((edge >>> 24) != 0) roundRect(x - 1, y - 1, w + 2, h + 2, rad + 1, edge);
        roundGrad(x, y, w, h, rad, top, bottom);
        int hl = Math.min(0x16, (top >>> 24) / 10);
        if (hl > 0 && w > rad * 2) rect(x + rad, y, w - rad * 2, 1, (hl << 24) | 0xFFFFFF);
    }

    /** A colour between a and b (t = 0..1), alpha included. */
    static int mix(int a, int b, float t) {
        t = Math.max(0, Math.min(1, t));
        int out = 0;
        for (int sh = 0; sh <= 24; sh += 8) {
            int ca = (a >>> sh) & 255, cb = (b >>> sh) & 255;
            out |= (Math.round(ca + (cb - ca) * t) & 255) << sh;
        }
        return out;
    }

    /** The same colour with its alpha multiplied by f. */
    static int fade(int argb, float f) {
        int al = Math.round(((argb >>> 24) & 255) * Math.max(0, Math.min(1, f)));
        return (al << 24) | (argb & 0xFFFFFF);
    }

    static void image(int tex, int x, int y, int w, int h) { image(tex, x, y, w, h, 0xFFFFFFFF); }

    /** A texture tinted by a colour (white line icons take the colour; alpha fades). */
    static void image(int tex, int x, int y, int w, int h, int argb) {
        Gl.enable(Gl.TEXTURE_2D);
        Gl.bindTexture(tex);
        color(argb);
        Gl.begin(Gl.QUADS);
        Gl.texCoord(0, 0); Gl.vertex(x, y);
        Gl.texCoord(0, 1); Gl.vertex(x, y + h);
        Gl.texCoord(1, 1); Gl.vertex(x + w, y + h);
        Gl.texCoord(1, 0); Gl.vertex(x + w, y);
        Gl.end();
    }

    private static void color(int argb) {
        Gl.color(((argb >> 16) & 255) / 255f, ((argb >> 8) & 255) / 255f, (argb & 255) / 255f, ((argb >>> 24) & 255) / 255f);
    }

    /** Debug: the icons as Minecraft's own font draws them, at GUI scale 2. */
    private static void debugGlyphs(Object st, int w, int h) {
        List<Object> names = Json.list(st, "glyphs");
        if (names.isEmpty()) return;
        StringBuilder sb = new StringBuilder("Tab icons: ");
        for (int i = 0; i < names.size(); i++) sb.append((char) ((Game.PAGE << 8) + i));
        sb.append(" §7Snury §f").append((char) ((Game.PAGE << 8) + 1)).append(" §cDone");
        Gl.color(1, 1, 1, 1);
        // Minecraft draws in GUI units: scale 2 here.
        Gl.begin2dScaled(w, h, 2);
        Game.debugText(sb.toString(), 8, h / 2 - 20);
        Gl.end2dScaled();
    }

    private static void screenshot(int w, int h) {
        String path = Core.shot;
        Core.shot = null;
        try {
            ByteBuffer buf = Gl.buffer(w * h * 4);
            Gl.readPixels(w, h, buf);
            BufferedImage img = new BufferedImage(w, h, BufferedImage.TYPE_INT_RGB);
            for (int y = 0; y < h; y++) {
                for (int x = 0; x < w; x++) {
                    int i = ((h - 1 - y) * w + x) * 4;
                    img.setRGB(x, y, ((buf.get(i) & 255) << 16) | ((buf.get(i + 1) & 255) << 8) | (buf.get(i + 2) & 255));
                }
            }
            ImageIO.write(img, "png", new File(path));
            Core.log("Screenshot saved to " + path);
        } catch (Throwable t) { Core.log("Screenshot failed: " + t); }
    }
}
