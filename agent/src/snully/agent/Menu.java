package snully.agent;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.LinkedBlockingQueue;

/**
 * Snully's in-game menu (Right Shift): the Snully window's pages (Home, Players, Settings), drawn in
 * the game with Snully's own fonts and icons. Snully describes each page as blocks
 * (src/inject/menu.js); this lays them out, draws them and sends back what was clicked.
 *
 * An empty game screen is open underneath, so the game frees the mouse and ignores clicks and keys;
 * this reads the mouse and keyboard itself.
 */
final class Menu {
    private Menu() {}

    static final int WHITE = Hud.WHITE, STRONG = Hud.STRONG, MUTED = Hud.MUTED, DIM = Hud.DIM;
    static final int CARD = 0xFF151515, EDGE = 0xFF242424, LINE = 0x14FFFFFF, INK = 0xFF0E0E0E;

    private static Object screen;
    static volatile boolean isOpenFlag;
    private static volatile Object page;
    private static volatile String route = "home";
    private static volatile boolean busy;
    private static volatile long lastReq;
    private static volatile String toast;
    private static volatile boolean toastErr;
    private static volatile long toastAt;
    private static final LinkedBlockingQueue<String> QUEUE = new LinkedBlockingQueue<String>();
    private static Thread worker;

    private static boolean leftWas, rightWas;
    private static int scroll, contentH, viewH;
    private static String lastRoute = "";

    // Text fields: key "form#field" → text. Typed with the keyboard; Ctrl+V pastes.
    private static final Map<String, String> FIELDS = new HashMap<String, String>();
    private static final Map<String, String> SEEN_VALUE = new HashMap<String, String>();
    private static String focus;
    private static final boolean[] KEYS = new boolean[256];
    private static long backAt;
    /** A keybind waiting for its key: the act to send it with. */
    private static String capture;
    private static final boolean[] CAPTURE_WAS = new boolean[256];

    // Layout of the frame being drawn.
    private static float s;
    private static boolean DRAW;
    private static int top, bottom, mx, my;
    private static String hoverDesc;
    private static Font title, body, bold, small, big, head;

    private static final class Hit {
        final int x, y, w, h; final String kind, act; final Object data;
        Hit(int x, int y, int w, int h, String kind, String act, Object data) { this.x = x; this.y = y; this.w = w; this.h = h; this.kind = kind; this.act = act; this.data = data; }
        boolean in(int px, int py) { return px >= x && px < x + w && py >= y && py < y + h; }
    }
    private static final List<Hit> HITS = new ArrayList<Hit>();

    // ───────────── open / close ─────────────

    static boolean isOpen() {
        if (screen == null) return false;
        if (Game.currentScreen() != screen) { screen = null; isOpenFlag = false; focus = null; capture = null; Editor.close(); return false; } // Esc, or the game opened another screen
        return true;
    }

    /** Typing in a field: Right Shift is a capital letter then, not "close". */
    static boolean typing() { return isOpenFlag && (focus != null || capture != null); }

    /** For the layout editor: save a change in Snully. */
    static void send(String act, Map<String, String> values) { request(route, act, false, false, values); }

    /** Ask for the page again. */
    static void refresh() { request(route, null, false, false, null); }

    static void open(String at) {
        if (isOpen()) { if (at != null) go(at); return; }
        screen = Game.openBlankScreen();
        if (screen == null) return;
        isOpenFlag = true;
        openedAt = System.currentTimeMillis();
        leftWas = rightWas = true; // the key press must not count as a click
        focus = null;
        Gl.wheel();
        if (at != null) route = at;
        QUEUE.clear();
        request(route, null, false, false, null);
        if (Svg.paths == null) QUEUE.add("icons");
    }

    static void close() {
        if (screen != null && Game.currentScreen() == screen) Game.closeScreen();
        screen = null;
        isOpenFlag = false;
        focus = null;
        capture = null;
        Editor.close();
    }

    private static void go(String r) { request(r, "nav|" + r, false, false, null); }

    // ───────────── talking to Snully ─────────────

    private static void request(String r, String act, boolean back, boolean shift, Map<String, String> values) {
        JsonOut o = new JsonOut().begin().key("route").val(r);
        if (act != null) {
            o.key("act").val(act).key("back").val(back).key("shift").val(shift);
            if (values != null) {
                o.key("values").begin();
                for (Map.Entry<String, String> e : values.entrySet()) o.key(e.getKey()).val(e.getValue());
                o.end();
            }
        }
        if (act == null && page != null && !QUEUE.isEmpty()) return; // a refresh can wait for the clicks
        QUEUE.add(o.end().toString());
        lastReq = System.currentTimeMillis();
        startWorker();
    }

    private static synchronized void startWorker() {
        if (worker != null && worker.isAlive()) return;
        worker = new Thread(new Runnable() {
            public void run() {
                while (true) {
                    String body;
                    try { body = QUEUE.take(); } catch (InterruptedException e) { return; }
                    busy = true;
                    try {
                        if (body.equals("icons")) {
                            Object d = Json.parse(Net.request("GET", "/api/agent/icons"));
                            Map<String, String> m = new HashMap<String, String>();
                            Map<String, Object> icons = Json.obj(d, "icons");
                            if (icons != null) for (Map.Entry<String, Object> e : icons.entrySet()) if (e.getValue() instanceof String) m.put(e.getKey(), (String) e.getValue());
                            Svg.paths = m;
                        } else {
                            Object d = Json.parse(Net.post("/api/agent/menu", body));
                            page = d;
                            route = Json.str(d, "route", route);
                            Map<String, Object> t = Json.obj(d, "toast");
                            if (t != null) { toast = Json.str(t, "text", ""); toastErr = Json.bool(t, "error"); toastAt = System.currentTimeMillis(); }
                        }
                    } catch (Throwable e) {
                        Core.log("Menu: " + e.getMessage());
                        if (!body.equals("icons")) { toast = "Snully is not answering"; toastErr = true; toastAt = System.currentTimeMillis(); }
                    } finally { busy = false; }
                }
            }
        }, "Snully-Menu");
        worker.setDaemon(true);
        worker.start();
    }

    // ───────────── drawing ─────────────

    private static int u(float v) { return Math.round(v * s); }

    /** When the menu was opened: it fades and rises in over the first 180 ms. */
    private static long openedAt;

    static void draw(int w, int h) {
        if (Editor.active) { Editor.draw(w, h); return; }
        s = Math.max(0.85f, Math.min(3f, h / 900f));
        if (Math.min(w / 1100f, h / 740f) < s) s = Math.max(0.7f, Math.min(w / 1100f, h / 740f));
        Hud.fonts(s);
        title = Hud.title; body = Hud.body; bold = Hud.bold; small = Hud.small; big = Hud.big; head = Hud.head;
        HITS.clear();
        hoverDesc = null;
        mx = Gl.mouseX(); my = Gl.mouseY();
        DRAW = true;
        float in = Math.min(1f, (System.currentTimeMillis() - openedAt) / 180f);
        float ease = 1 - (1 - in) * (1 - in) * (1 - in);
        // Darker at the edges than in the middle, so the panel sits in a pool of light.
        Hud.gradRect(0, 0, w, h / 2, Hud.fade(0xB4000000, ease), Hud.fade(0x8C000000, ease));
        Hud.gradRect(0, h / 2, w, h - h / 2, Hud.fade(0x8C000000, ease), Hud.fade(0xC8000000, ease));

        int pw = Math.min(w - u(40), u(1080)), ph = Math.min(h - u(40), u(720));
        int x = (w - pw) / 2, y = (h - ph) / 2 + Math.round((1 - ease) * u(14));
        Hud.panel(x, y, pw, ph, u(16), 0xFC121212, 0xFC090909, 0xFF2A2A2A, u(36));

        Object d = page;
        int barH = u(58);
        Hud.gradRect(x + u(16), y + 1, pw - u(32), barH - 1, 0x08FFFFFF, 0x00FFFFFF);
        topBar(d, x, y, pw, barH);
        Hud.rect(x, y + barH, pw, Math.max(1, u(1)), LINE);

        top = y + barH + 1;
        bottom = y + ph - u(6);
        viewH = bottom - top;
        int cx = x + u(28), cw = pw - u(56);
        if (d == null) {
            body.draw(busy || !QUEUE.isEmpty() ? "Loading…" : "Snully is not answering. Is Snully.exe running?", cx, top + u(24), MUTED);
        } else {
            String r = Json.str(d, "route", "");
            if (!r.equals(lastRoute)) { lastRoute = r; scroll = 0; }
            if (my >= top && my < bottom && mx >= x && mx < x + pw) {
                int wheel = Gl.wheel();
                if (wheel != 0) scroll += wheel > 0 ? -u(90) : u(90);
            }
            scroll = Math.max(0, Math.min(scroll, Math.max(0, contentH - viewH)));
            Gl.scissor(x, top, pw, viewH);
            try {
                int yy = top + u(22) - scroll;
                yy += pageHead(d, cx, yy, cw);
                for (Object b : Json.list(d, "blocks")) yy += block(b, cx, yy, cw) + u(14);
                contentH = yy + scroll - top + u(10);
            } finally { Gl.noScissor(); }
            // Content fades out under the top bar and at the bottom instead of being cut.
            if (scroll > 0) Hud.gradRect(x + 1, top, pw - 2, u(18), 0xE00D0D0D, 0x000D0D0D);
            if (contentH - scroll > viewH) Hud.gradRect(x + 1, bottom - u(22), pw - 2, u(22), 0x000A0A0A, 0xF00A0A0A);
            if (contentH > viewH) {
                int track = viewH - u(16);
                int th = Math.max(u(30), track * viewH / contentH);
                int ty = top + u(8) + (track - th) * scroll / Math.max(1, contentH - viewH);
                boolean overBar = mx >= x + pw - u(16) && mx < x + pw && my >= top && my < bottom;
                Hud.roundRect(x + pw - u(9), ty, u(4), th, u(2), overBar ? 0x60FFFFFF : 0x30FFFFFF);
            }
            if (Json.bool(d, "live") && System.currentTimeMillis() - lastReq > 1500 && QUEUE.isEmpty() && !busy) request(route, null, false, false, null);
        }

        // Hover help, then a message from the last click.
        if (hoverDesc != null && !hoverDesc.isEmpty()) {
            String t = small.fit(hoverDesc, pw - u(80));
            int tw = small.width(t) + u(20);
            Hud.panel(x + (pw - tw) / 2, y + ph - u(40), tw, small.lineHeight + u(10), u(6), 0xF8262626, 0xF81C1C1C, 0xFF333333, u(10));
            small.draw(t, x + (pw - tw) / 2 + u(10), y + ph - u(35), STRONG);
        }
        String msg = toast;
        if (msg != null && System.currentTimeMillis() - toastAt < 3500) {
            int tw = body.width(msg) + u(40);
            int ty = y + ph - u(64);
            Hud.panel(x + (pw - tw) / 2, ty, tw, body.lineHeight + u(14), u(8), toastErr ? 0xFFFFFFFF : 0xFA2A2A2A, toastErr ? 0xFFE2E2E2 : 0xFA1E1E1E, toastErr ? 0 : 0xFF383838, u(14));
            body.draw(msg, x + (pw - tw) / 2 + u(20), ty + u(7), toastErr ? INK : WHITE);
        }
        input();
    }

    private static void topBar(Object d, int x, int y, int pw, int barH) {
        int bx = x + u(22);
        int ty = y + (barH - title.lineHeight) / 2;
        int mark = u(22);
        Hud.shadow(bx, y + (barH - mark) / 2, mark, mark, u(6), u(10), 0, 0x30FFFFFF);
        Hud.roundGrad(bx, y + (barH - mark) / 2, mark, mark, u(6), 0xFFFFFFFF, 0xFFD6D6D6);
        bold.draw("S", bx + (mark - bold.width("S")) / 2, y + (barH - bold.lineHeight) / 2, INK);
        bx += mark + u(10);
        bx = title.draw("Snully", bx, ty, WHITE) + u(26);
        if (d != null) {
            for (Object t : Json.list(d, "tabs")) {
                String label = Json.str(t, "label", "");
                boolean on = Json.bool(t, "on");
                int count = (int) Json.num(t, "count", 0);
                int tw = bold.width(label) + u(28) + (count > 0 ? small.width(String.valueOf(count)) + u(16) : 0);
                int th = u(32), tyy = y + (barH - th) / 2;
                Hit hit = new Hit(bx, tyy, tw, th, "act", "nav|" + Json.str(t, "id", "home"), null);
                HITS.add(hit);
                if (on) { Hud.roundGrad(bx, tyy, tw, th, u(8), 0x2AFFFFFF, 0x16FFFFFF); Hud.rect(bx + u(14), tyy + th - Math.max(1, u(2)), tw - u(28), Math.max(1, u(2)), 0xCCFFFFFF); }
                else if (hit.in(mx, my)) Hud.roundRect(bx, tyy, tw, th, u(8), 0x0FFFFFFF);
                int lx = bold.draw(label, bx + u(14), tyy + (th - bold.lineHeight) / 2, on ? WHITE : MUTED);
                if (count > 0) {
                    String c = String.valueOf(count);
                    int cw = small.width(c) + u(10), ch = small.lineHeight + u(2);
                    Hud.roundRect(lx + u(6), tyy + (th - ch) / 2, cw, ch, ch / 2, WHITE);
                    small.draw(c, lx + u(11), tyy + (th - small.lineHeight) / 2, INK);
                }
                bx += tw + u(4);
            }
        }
        // Right: who you are, and a close button.
        int rx = x + pw - u(18);
        int cs = u(28);
        Hit close = new Hit(rx - cs, y + (barH - cs) / 2, cs, cs, "close", null, null);
        HITS.add(close);
        if (close.in(mx, my)) Hud.roundRect(close.x, close.y, cs, cs, u(6), 0x14FFFFFF);
        body.draw("✕", close.x + (cs - body.width("✕")) / 2, close.y + (cs - body.lineHeight) / 2, close.in(mx, my) ? WHITE : MUTED);
        rx -= cs + u(14);
        if (d != null) {
            Map<String, Object> st = Json.obj(d, "status");
            boolean on = Json.bool(st, "on");
            String t = Json.str(st, "text", "");
            int tw = small.width(t);
            small.draw(t, rx - tw, y + (barH - small.lineHeight) / 2, on ? STRONG : DIM);
            int dot = u(7);
            if (on) {
                float pulse = 0.5f + 0.5f * (float) Math.sin(System.currentTimeMillis() / 420.0);
                Hud.shadow(rx - tw - dot - u(8), y + (barH - dot) / 2, dot, dot, dot / 2, u(6), 0, Hud.fade(0x60FFFFFF, 0.4f + 0.6f * pulse));
            }
            Hud.roundRect(rx - tw - dot - u(8), y + (barH - dot) / 2, dot, dot, dot / 2, on ? WHITE : 0xFF3A3A3A);
        }
    }

    /** Back button and title of a settings sub-page. */
    private static int pageHead(Object d, int x, int y, int w) {
        Map<String, Object> back = Json.obj(d, "back");
        Map<String, Object> hd = Json.obj(d, "head");
        if (back == null && hd == null) return 0;
        int yy = y;
        if (back != null) {
            yy += control(Json.obj(mapOf("t", "btn", "label", "‹  " + Json.str(back, "label", "Back"), "act", Json.str(back, "act", "nav|settings"), "ghost", Boolean.TRUE), "x"), x - u(10), yy, true) + u(8);
        }
        if (hd != null) {
            txt(big, Json.str(hd, "title", ""), x, yy, WHITE);
            yy += big.lineHeight + u(4);
            for (String l : body.wrap(Json.str(hd, "sub", ""), w)) { txt(body, l, x, yy, MUTED); yy += body.lineHeight; }
            yy += u(10);
        }
        return yy - y + u(4);
    }

    private static Map<String, Object> mapOf(Object... kv) {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        for (int i = 0; i < kv.length; i += 2) m.put((String) kv[i], kv[i + 1]);
        Map<String, Object> wrap = new LinkedHashMap<String, Object>();
        wrap.put("x", m);
        return wrap;
    }

    // ───────────── blocks ─────────────

    private static int block(Object b, int x, int y, int w) {
        String t = Json.str(b, "t", "");
        if (t.equals("lede")) return lede(b, x, y, w);
        if (t.equals("section")) {
            txt(small, Json.str(b, "text", "").toUpperCase(), x + u(2), y + u(8), DIM);
            return small.lineHeight + u(10);
        }
        if (t.equals("card")) return card(b, x, y, w);
        if (t.equals("callout")) return callout(b, x, y, w);
        if (t.equals("tiles")) return tiles(b, x, y, w);
        if (t.equals("cols")) {
            List<Object> cols = Json.list(b, "cols");
            List<Object> ws = Json.list(b, "w");
            int gap = u(14), cx = x, maxH = 0;
            int avail = w - gap * Math.max(0, cols.size() - 1);
            for (int i = 0; i < cols.size(); i++) {
                int cw = i < ws.size() && ws.get(i) instanceof Double ? (int) (avail * (Double) ws.get(i)) : avail / cols.size();
                int yy = y;
                Object col = cols.get(i);
                if (col instanceof List) for (Object inner : (List<?>) col) yy += block(inner, cx, yy, cw) + u(14);
                maxH = Math.max(maxH, yy - y - u(14));
                cx += cw + gap;
            }
            return maxH;
        }
        return 0;
    }

    private static int lede(Object b, int x, int y, int w) {
        int ax = x + w;
        List<Object> acts = Json.list(b, "actions");
        for (int i = acts.size() - 1; i >= 0; i--) {
            int bw = controlWidth(acts.get(i));
            ax -= bw;
            control(acts.get(i), ax, y + u(6), DRAW);
            ax -= u(8);
        }
        txt(big, big.fit(Json.str(b, "title", ""), ax - x - u(10)), x, y, WHITE);
        int yy = y + big.lineHeight + u(6);
        for (String l : body.wrap(Json.str(b, "sub", ""), ax - x - u(10))) { txt(body, l, x, yy, MUTED); yy += body.lineHeight; }
        return yy - y + u(4);
    }

    private static boolean visible(int y, int h) { return y + h >= top && y <= bottom; }

    private static int card(Object b, int x, int y, int w) {
        boolean was = DRAW;
        DRAW = false;
        int h = cardBody(b, x, y, w);
        DRAW = was;
        if (DRAW && visible(y, h)) {
            Hud.panel(x, y, w, h, u(12), 0xFF181818, 0xFF121212, EDGE, u(10));
            cardBody(b, x, y, w);
        }
        return h;
    }

    private static int cardBody(Object b, int x, int y, int w) {
        int pad = u(18);
        int yy = y + pad;
        String t = Json.str(b, "title", ""), sub = Json.str(b, "sub", "");
        Object right = Json.obj(b, "right");
        if (!t.isEmpty() || !sub.isEmpty() || right != null) {
            int rw = right == null ? 0 : controlWidth(right) + u(12);
            int tx = x + pad;
            String ic = Json.str(b, "icon", null);
            if (ic != null) { icon(ic, tx, yy + (head.lineHeight - u(18)) / 2, u(18), STRONG); tx += u(28); }
            int hy = yy;
            if (!t.isEmpty()) { txt(head, head.fit(t, x + w - pad - rw - tx), tx, yy, WHITE); yy += head.lineHeight + u(2); }
            if (!sub.isEmpty()) for (String l : small.wrap(sub, x + w - pad - rw - tx)) { txt(small, l, tx, yy, MUTED); yy += small.lineHeight; }
            if (right != null) {
                int rh = controlHeight(right);
                control(right, x + w - pad - controlWidth(right), hy + Math.max(0, (yy - hy - rh) / 2), DRAW);
                yy = Math.max(yy, hy + rh);
            }
            yy += u(10);
        }
        String prev = "";
        List<Object> rows = Json.list(b, "rows");
        for (int i = 0; i < rows.size(); i++) {
            Object r = rows.get(i);
            String rt = Json.str(r, "t", "");
            boolean list = rt.equals("setting") || rt.equals("link");
            if (list && (prev.equals("setting") || prev.equals("link"))) { if (DRAW) Hud.rect(x + pad, yy, w - pad * 2, Math.max(1, u(1)), LINE); }
            yy += row(r, x + pad, yy, w - pad * 2);
            if (!list) yy += u(6);
            prev = rt;
        }
        if (rows.isEmpty() && yy > y + pad) yy -= u(10);
        return yy - y + pad - (rows.isEmpty() ? 0 : u(4));
    }

    private static int callout(Object b, int x, int y, int w) {
        int pad = u(14);
        Object action = Json.obj(b, "action");
        int aw = action == null ? 0 : controlWidth(action) + u(12);
        List<String> lines = body.wrap(Json.str(b, "text", ""), w - pad * 2 - u(30) - aw);
        int h = Math.max(lines.size() * body.lineHeight, action == null ? 0 : controlHeight(action)) + pad * 2;
        if (DRAW && visible(y, h)) {
            Hud.roundGrad(x, y, w, h, u(12), 0x1CFFFFFF, 0x10FFFFFF);
            Hud.rect(x, y + u(10), Math.max(2, u(3)), h - u(20), 0xB0FFFFFF);
            icon("ui:" + Json.str(b, "icon", "info"), x + pad, y + pad + (body.lineHeight - u(18)) / 2, u(18), STRONG);
            int yy = y + pad + Math.max(0, (h - pad * 2 - lines.size() * body.lineHeight) / 2);
            for (String l : lines) { body.draw(l, x + pad + u(30), yy, STRONG); yy += body.lineHeight; }
            if (action != null) control(action, x + w - pad - controlWidth(action), y + (h - controlHeight(action)) / 2, true);
        }
        return h;
    }

    private static int tiles(Object b, int x, int y, int w) {
        List<Object> items = Json.list(b, "items");
        if (items.isEmpty()) return 0;
        int gap = u(12), n = items.size();
        int tw = (w - gap * (n - 1)) / n, h = u(84);
        if (!DRAW || !visible(y, h)) return h;
        for (int i = 0; i < n; i++) {
            Object it = items.get(i);
            int tx = x + i * (tw + gap);
            String num = Json.text(it, "n", "0");
            boolean zero = num.equals("0");
            boolean alarm = Json.bool(it, "alarm") && !zero;
            boolean over = mx >= tx && mx < tx + tw && my >= y && my < y + h && my >= top && my < bottom;
            if (alarm) Hud.panel(tx, y, tw, h, u(12), 0xFFFFFFFF, 0xFFDCDCDC, 0, u(16));
            else Hud.panel(tx, y, tw, h, u(12), over ? 0xFF1E1E1E : 0xFF181818, 0xFF121212, over ? 0xFF353535 : EDGE, u(8));
            big.draw(big.fit(num, tw - u(28)), tx + u(16), y + u(12), alarm ? INK : zero ? DIM : WHITE);
            int ly = y + h - u(14) - small.lineHeight;
            icon(Json.str(it, "icon", "info"), tx + u(16), ly + (small.lineHeight - u(14)) / 2, u(14), alarm ? INK : zero ? DIM : STRONG);
            small.draw(small.fit(Json.str(it, "label", ""), tw - u(48)), tx + u(36), ly, alarm ? 0xFF3A3A3A : zero ? DIM : MUTED);
        }
        return h;
    }

    // ───────────── rows ─────────────

    private static int row(Object r, int x, int y, int w) {
        String t = Json.str(r, "t", "");
        if (t.equals("setting")) return setting(r, x, y, w);
        if (t.equals("link")) return link(r, x, y, w);
        if (t.equals("text")) {
            String tone = Json.str(r, "tone", "muted");
            int col = tone.equals("dim") ? DIM : tone.equals("strong") ? STRONG : MUTED;
            int yy = y;
            for (String l : body.wrap(Json.str(r, "text", ""), w)) { txt(body, l, x, yy, col); yy += body.lineHeight; }
            return yy - y + u(4);
        }
        if (t.equals("lineup")) return lineup(r, x, y, w);
        if (t.equals("table")) return table(r, x, y, w);
        if (t.equals("matrix")) return matrix(r, x, y, w);
        if (t.equals("feed")) return feed(r, x, y, w);
        if (t.equals("figs")) return figs(r, x, y, w);
        if (t.equals("progress")) return progress(r, x, y, w);
        if (t.equals("you")) return you(r, x, y, w);
        if (t.equals("form")) return form(r, x, y, w);
        if (t.equals("tag")) return tag(r, x, y, w);
        if (t.equals("clean")) return clean(r, x, y, w);
        if (t.equals("chips")) return chips(r, x, y, w);
        return 0;
    }

    private static int setting(Object r, int x, int y, int w) {
        int pad = u(12);
        String ic = Json.str(r, "icon", null);
        Object c = Json.obj(r, "control");
        String link = Json.str(r, "link", null);
        int iw = ic != null ? u(32) : 0;
        int cw = c == null ? 0 : controlWidth(c);
        int lw = link != null ? u(30) : 0;
        int textW = w - iw - cw - lw - (cw > 0 ? u(18) : 0);
        String desc = Json.str(r, "desc", "");
        List<String> lines = desc.isEmpty() ? new ArrayList<String>() : small.wrap(desc, textW);
        int th = bold.lineHeight + (lines.isEmpty() ? 0 : u(2) + lines.size() * small.lineHeight);
        int ch = c == null ? 0 : controlHeight(c);
        int h = Math.max(th, ch) + pad * 2;
        if (DRAW && visible(y, h)) {
            if (link != null) {
                Hit hit = new Hit(x - u(8), y + u(2), w - cw - u(14) + u(8), h - u(4), "act", link, null);
                addHit(hit);
                if (hit.in(mx, my)) Hud.roundRect(hit.x, hit.y, hit.w, hit.h, u(8), 0x0AFFFFFF);
                icon("ui:chevron", x + w - cw - (cw > 0 ? u(18) : 0) - u(20), y + (h - u(16)) / 2, u(16), hit.in(mx, my) ? WHITE : DIM);
            }
            if (ic != null) icon(ic, x, y + (h - u(18)) / 2, u(18), STRONG);
            int ty = y + (h - th) / 2;
            bold.draw(bold.fit(Json.str(r, "title", ""), textW), x + iw, ty, WHITE);
            ty += bold.lineHeight + u(2);
            for (String l : lines) { small.draw(l, x + iw, ty, MUTED); ty += small.lineHeight; }
            if (c != null) control(c, x + w - cw, y + (h - ch) / 2, true);
        }
        return h;
    }

    private static int link(Object r, int x, int y, int w) {
        int pad = u(12);
        int h = bold.lineHeight + u(2) + small.lineHeight + pad * 2;
        if (DRAW && visible(y, h)) {
            Hit hit = new Hit(x - u(8), y + u(2), w + u(16), h - u(4), "act", Json.str(r, "act", ""), null);
            addHit(hit);
            boolean over = hit.in(mx, my);
            if (over) Hud.roundRect(hit.x, hit.y, hit.w, hit.h, u(8), 0x0AFFFFFF);
            icon(Json.str(r, "icon", "ui:grid"), x, y + (h - u(18)) / 2, u(18), STRONG);
            int ty = y + pad;
            bold.draw(bold.fit(Json.str(r, "title", ""), w - u(70)), x + u(32), ty, WHITE);
            small.draw(small.fit(Json.str(r, "desc", ""), w - u(70)), x + u(32), ty + bold.lineHeight + u(2), MUTED);
            icon("ui:chevron", x + w - u(18), y + (h - u(16)) / 2, u(16), over ? WHITE : DIM);
        }
        return h;
    }

    private static int chips(Object r, int x, int y, int w) {
        int cx = x, cy = y, ch = small.lineHeight + u(10);
        for (Object it : Json.list(r, "items")) {
            String l = Json.str(it, "label", "");
            int cw = small.width(l) + u(22);
            if (cx > x && cx + cw > x + w) { cx = x; cy += ch + u(6); }
            if (DRAW && visible(cy, ch)) {
                boolean on = Json.bool(it, "on");
                Hit hit = new Hit(cx, cy, cw, ch, "act", Json.str(it, "act", ""), null);
                addHit(hit);
                Hud.roundRect(cx, cy, cw, ch, ch / 2, on ? WHITE : hit.in(mx, my) ? 0x26FFFFFF : 0x14FFFFFF);
                small.draw(l, cx + u(11), cy + u(5), on ? INK : STRONG);
            }
            cx += cw + u(6);
        }
        return cy + ch - y + u(8);
    }

    private static int lineup(Object r, int x, int y, int w) {
        List<Object> rows = Json.list(r, "rows");
        int lvlW = u(70), thrW = u(80), valW = u(58), barW = Math.min(u(130), w / 5);
        int rowH = u(30);
        int yy = y;
        int valX = x + w - thrW - u(12);
        txt(small, "Level", x, yy, DIM);
        txt(small, "Player", x + lvlW, yy, DIM);
        String label = Json.str(r, "label", "FKDR");
        txt(small, label, valX - small.width(label), yy, DIM);
        txt(small, "Threat", x + w - thrW, yy, DIM);
        yy += small.lineHeight + u(6);
        int barX = valX - valW - barW;
        for (Object p : rows) {
            if (DRAW && visible(yy, rowH)) {
                boolean hot = Json.bool(p, "hot"), strong = Json.bool(p, "strong");
                int ink = hot ? WHITE : strong ? STRONG : MUTED;
                Hit hit = new Hit(x - u(8), yy, w + u(16), rowH, "act", Json.str(p, "act", ""), null);
                addHit(hit);
                if (hot) Hud.roundRect(hit.x, yy + u(1), hit.w, rowH - u(2), u(6), 0x14FFFFFF);
                if (hit.in(mx, my)) Hud.roundRect(hit.x, yy + u(1), hit.w, rowH - u(2), u(6), 0x0CFFFFFF);
                int ty = yy + (rowH - body.lineHeight) / 2;
                body.draw(body.fit(Json.str(p, "lvl", ""), lvlW - u(8)), x, ty, DIM);
                Font nf = hot ? bold : body;
                List<Object> icons = Json.list(p, "icons");
                String note = Json.str(p, "note", "");
                int extra = icons.size() * u(18) + (note.isEmpty() ? 0 : small.width(note) + u(8));
                int nx = nf.draw(nf.fit(Json.str(p, "name", ""), Math.max(u(40), barX - u(14) - x - lvlW - extra)), x + lvlW, ty, ink);
                nx += u(6);
                for (Object ic : icons) { icon(String.valueOf(ic), nx, yy + (rowH - u(15)) / 2, u(15), 0xFFFFFFFF); nx += u(18); }
                if (!note.isEmpty() && nx + small.width(note) < barX - u(8)) small.draw(note, nx + u(2), yy + (rowH - small.lineHeight) / 2, DIM);
                double bar = Json.num(p, "bar", 0);
                int bh = Math.max(2, u(4)), by = yy + (rowH - bh) / 2;
                Hud.roundRect(barX, by, barW, bh, bh / 2, 0x14FFFFFF);
                if (bar > 0) Hud.roundRect(barX, by, Math.max(bh, (int) Math.round(barW * Math.min(1, bar))), bh, bh / 2, hot ? WHITE : strong ? 0xFF9A9A9A : 0xFF4A4A4A);
                String val = Json.str(p, "val", "—");
                (hot ? bold : body).draw(val, valX - (hot ? bold : body).width(val), ty, ink);
                small.draw(Json.str(p, "thr", ""), x + w - thrW, yy + (rowH - small.lineHeight) / 2, hot ? STRONG : DIM);
            }
            yy += rowH;
        }
        return yy - y;
    }

    private static int table(Object r, int x, int y, int w) {
        List<Object> cols = Json.list(r, "cols");
        List<Object> rows = Json.list(r, "rows");
        int actW = 0;
        for (Object row : rows) {
            int aw = 0;
            for (Object a : Json.list(row, "actions")) aw += controlWidth(a) + u(6);
            actW = Math.max(actW, aw);
        }
        int avail = w - actW;
        int[] cx = new int[cols.size()], cw = new int[cols.size()];
        int px = x;
        for (int i = 0; i < cols.size(); i++) {
            cx[i] = px;
            cw[i] = (int) (avail * Json.num(cols.get(i), "w", 1.0 / cols.size()));
            px += cw[i];
        }
        int rowH = u(30);
        int yy = y;
        for (int i = 0; i < cols.size(); i++) {
            String l = Json.str(cols.get(i), "label", "");
            boolean right = Json.bool(cols.get(i), "right");
            txt(small, l, right ? cx[i] + cw[i] - u(10) - small.width(l) : cx[i], yy, DIM);
        }
        yy += small.lineHeight + u(6);
        if (rows.isEmpty()) {
            txt(body, Json.str(r, "empty", "Nothing here yet."), x, yy + u(6), DIM);
            return yy - y + body.lineHeight + u(14);
        }
        for (Object row : rows) {
            if (DRAW && visible(yy, rowH)) {
                String tone = Json.str(row, "tone", "");
                String act = Json.str(row, "act", null);
                if (act != null) {
                    Hit hit = new Hit(x - u(8), yy, avail + u(8), rowH, "act", act, null);
                    addHit(hit);
                    if (hit.in(mx, my)) Hud.roundRect(hit.x, yy + u(1), w + u(16), rowH - u(2), u(6), 0x0CFFFFFF);
                }
                if (tone.equals("hot")) Hud.roundRect(x - u(8), yy + u(1), w + u(16), rowH - u(2), u(6), 0x14FFFFFF);
                if (tone.equals("me")) Hud.roundRect(x - u(8), yy + u(1), w + u(16), rowH - u(2), u(6), 0x0AFFFFFF);
                int ink = tone.equals("hot") ? WHITE : tone.equals("strong") || tone.equals("me") ? STRONG : MUTED;
                List<Object> cells = Json.list(row, "cells");
                int ty = yy + (rowH - body.lineHeight) / 2;
                for (int i = 0; i < cols.size() && i < cells.size(); i++) {
                    Object c = cells.get(i);
                    boolean right = Json.bool(cols.get(i), "right");
                    int maxW = cw[i] - u(10);
                    if (c instanceof String) {
                        String v = body.fit((String) c, maxW);
                        body.draw(v, right ? cx[i] + cw[i] - u(10) - body.width(v) : cx[i], ty, i == 0 ? DIM : ink);
                    } else if (c instanceof Map) {
                        if (((Map<?, ?>) c).containsKey("meter")) meter(c, cx[i], yy, rowH);
                        else {
                            List<Object> icons = Json.list(c, "icons");
                            String note = Json.str(c, "note", "");
                            Font f = tone.equals("hot") || tone.equals("me") ? bold : body;
                            int extra = icons.size() * u(18) + (note.isEmpty() ? 0 : small.width(note) + u(8));
                            int nx = f.draw(f.fit(Json.str(c, "text", ""), Math.max(u(40), maxW - extra)), cx[i], ty, ink) + u(6);
                            for (Object ic : icons) { icon(String.valueOf(ic), nx, yy + (rowH - u(15)) / 2, u(15), 0xFFFFFFFF); nx += u(18); }
                            if (!note.isEmpty() && nx + small.width(note) < cx[i] + maxW) small.draw(note, nx + u(2), yy + (rowH - small.lineHeight) / 2, DIM);
                        }
                    }
                }
                int ax = x + w;
                List<Object> acts = Json.list(row, "actions");
                for (int i = acts.size() - 1; i >= 0; i--) {
                    int aw = controlWidth(acts.get(i));
                    ax -= aw;
                    control(acts.get(i), ax, yy + (rowH - controlHeight(acts.get(i))) / 2, true);
                    ax -= u(6);
                }
            }
            yy += rowH;
        }
        return yy - y;
    }

    private static void meter(Object c, int x, int y, int rowH) {
        Object v = ((Map<?, ?>) c).get("meter");
        if (!(v instanceof Double)) { body.draw("—", x, y + (rowH - body.lineHeight) / 2, DIM); return; }
        int lvl = (int) (double) (Double) v;
        int bw = u(5), bh = u(12), gap = u(2);
        int by = y + (rowH - bh) / 2;
        int col = lvl >= 4 ? WHITE : lvl == 3 ? STRONG : MUTED;
        for (int i = 0; i < 5; i++) Hud.rect(x + i * (bw + gap), by, bw, bh, i <= lvl ? col : 0x1AFFFFFF);
        String[] names = { "Low", "Medium", "High", "Very high", "Extreme" };
        small.draw(names[Math.max(0, Math.min(4, lvl))], x + 5 * (bw + gap) + u(6), y + (rowH - small.lineHeight) / 2, lvl >= 3 ? STRONG : DIM);
    }

    private static int matrix(Object r, int x, int y, int w) {
        List<Object> cols = Json.list(r, "cols");
        int colW = u(96);
        int firstW = w - colW * cols.size();
        int yy = y;
        for (int i = 0; i < cols.size(); i++) {
            String l = String.valueOf(cols.get(i));
            txt(small, l, x + firstW + i * colW + (colW - small.width(l)) / 2, yy, DIM);
        }
        txt(small, "Category", x, yy, DIM);
        yy += small.lineHeight + u(8);
        for (Object row : Json.list(r, "rows")) {
            int rh = bold.lineHeight + small.lineHeight + u(14);
            if (DRAW && visible(yy, rh)) {
                Hud.rect(x, yy, w, Math.max(1, u(1)), LINE);
                bold.draw(bold.fit(Json.str(row, "title", ""), firstW - u(10)), x, yy + u(7), WHITE);
                small.draw(small.fit(Json.str(row, "desc", ""), firstW - u(10)), x, yy + u(7) + bold.lineHeight, MUTED);
                List<Object> cells = Json.list(row, "cells");
                for (int i = 0; i < cells.size() && i < cols.size(); i++) {
                    Object c = cells.get(i);
                    Object sw = Json.obj(mapOf("t", "switch", "on", Json.bool(c, "on"), "act", Json.str(c, "act", "")), "x");
                    control(sw, x + firstW + i * colW + (colW - controlWidth(sw)) / 2, yy + (rh - controlHeight(sw)) / 2, true);
                }
            }
            yy += rh;
        }
        return yy - y;
    }

    private static int feed(Object r, int x, int y, int w) {
        List<Object> items = Json.list(r, "items");
        if (items.isEmpty()) {
            if (DRAW) { icon("ui:bell", x, y + u(4), u(16), DIM); body.draw(body.fit(Json.str(r, "empty", ""), w - u(26)), x + u(26), y + u(2), DIM); }
            return body.lineHeight + u(8);
        }
        int yy = y;
        for (Object it : items) {
            int ih = body.lineHeight + small.lineHeight + u(12);
            if (DRAW && visible(yy, ih)) {
                icon(Json.str(it, "icon", "info"), x, yy + u(3), u(18), 0xFFFFFFFF);
                body.draw(body.fit(Json.str(it, "text", ""), w - u(30)), x + u(28), yy, STRONG);
                small.draw(small.fit(Json.str(it, "meta", ""), w - u(30)), x + u(28), yy + body.lineHeight, DIM);
            }
            yy += ih;
        }
        return yy - y - u(6);
    }

    private static int figs(Object r, int x, int y, int w) {
        List<Object> items = Json.list(r, "items");
        if (items.isEmpty()) return 0;
        int fw = w / items.size();
        int h = head.lineHeight + small.lineHeight + u(10);
        if (DRAW && visible(y, h)) {
            for (int i = 0; i < items.size(); i++) {
                Object it = items.get(i);
                int fx = x + i * fw;
                if (i > 0) Hud.rect(fx - u(10), y + u(4), Math.max(1, u(1)), h - u(8), LINE);
                head.draw(head.fit(Json.str(it, "value", "—"), fw - u(16)), fx, y + u(4), WHITE);
                small.draw(small.fit(Json.str(it, "label", ""), fw - u(16)), fx, y + u(4) + head.lineHeight, DIM);
            }
        }
        return h;
    }

    private static int progress(Object r, int x, int y, int w) {
        int h = body.lineHeight + u(22) + small.lineHeight;
        if (DRAW && visible(y, h)) {
            double pct = Json.num(r, "pct", 0);
            String p = (int) Math.floor(pct * 100) + "%";
            int nx = body.draw(Json.str(r, "now", ""), x, y, WHITE);
            nx = small.draw("  to  ", nx, y + (body.lineHeight - small.lineHeight) / 2, DIM);
            body.draw(body.fit(Json.str(r, "next", ""), x + w - nx - u(60)), nx, y, WHITE);
            bold.draw(p, x + w - bold.width(p), y, WHITE);
            int by = y + body.lineHeight + u(7), bh = u(6);
            Hud.roundRect(x, by, w, bh, bh / 2, 0x14FFFFFF);
            Hud.roundRect(x, by, Math.max(bh, (int) (w * Math.max(0, Math.min(1, pct)))), bh, bh / 2, WHITE);
            small.draw(small.fit(Json.str(r, "sub", ""), w), x, by + bh + u(6), MUTED);
        }
        return h;
    }

    private static int you(Object r, int x, int y, int w) {
        int yy = y;
        txt(small, Json.str(r, "label", ""), x, yy, MUTED);
        yy += small.lineHeight + u(2);
        txt(big, big.fit(Json.str(r, "name", ""), w), x, yy, WHITE);
        yy += big.lineHeight + u(8);
        int cx = x, ch = small.lineHeight + u(8);
        List<Object> chips = Json.list(r, "chips");
        for (int i = 0; i < chips.size(); i++) {
            String c = String.valueOf(chips.get(i));
            int cw = small.width(c) + u(20);
            if (DRAW && visible(yy, ch)) {
                Hud.roundRect(cx, yy, cw, ch, ch / 2, i == 0 ? 0x26FFFFFF : 0x12FFFFFF);
                small.draw(c, cx + u(10), yy + u(4), i == 0 ? WHITE : STRONG);
            }
            cx += cw + u(6);
        }
        return yy + (chips.isEmpty() ? 0 : ch) - y + u(6);
    }

    private static int tag(Object r, int x, int y, int w) {
        int pad = u(12);
        String reason = Json.str(r, "reason", ""), meta = Json.str(r, "meta", "");
        int h = bold.lineHeight + (reason.isEmpty() ? 0 : body.lineHeight) + (meta.isEmpty() ? 0 : small.lineHeight) + pad * 2;
        if (DRAW && visible(y, h)) {
            Hud.roundRect(x, y, w, h, u(10), 0x0EFFFFFF);
            // The tag's colour as a stripe down the left.
            String col = Json.str(r, "color", "");
            if (col.matches("#[0-9a-fA-F]{6}")) Hud.roundRect(x, y + u(8), u(3), h - u(16), u(1), 0xFF000000 | Integer.parseInt(col.substring(1), 16));
            icon(Json.str(r, "icon", "info"), x + pad, y + pad, u(30), 0xFFFFFFFF);
            int tx = x + pad + u(42), ty = y + pad;
            int ex = bold.draw(Json.str(r, "label", ""), tx, ty, WHITE);
            String src = Json.str(r, "source", "");
            int pw = small.width(src) + u(14), ph = small.lineHeight + u(4);
            Hud.roundRect(ex + u(8), ty + (bold.lineHeight - ph) / 2, pw, ph, ph / 2, 0x1AFFFFFF);
            small.draw(src, ex + u(15), ty + (bold.lineHeight - small.lineHeight) / 2, STRONG);
            ty += bold.lineHeight;
            if (!reason.isEmpty()) { body.draw(body.fit(reason, w - u(60)), tx, ty, STRONG); ty += body.lineHeight; }
            if (!meta.isEmpty()) small.draw(small.fit(meta, w - u(60)), tx, ty, DIM);
        }
        return h + u(4);
    }

    private static int clean(Object r, int x, int y, int w) {
        String t = Json.str(r, "text", "");
        int h = bold.lineHeight + (t.isEmpty() ? 0 : small.lineHeight) + u(16);
        if (DRAW && visible(y, h)) {
            icon(Json.str(r, "icon", "clear"), x, y + (h - u(26)) / 2, u(26), Json.str(r, "icon", "").startsWith("ui:") ? MUTED : 0xFFFFFFFF);
            bold.draw(Json.str(r, "title", ""), x + u(38), y + u(8), WHITE);
            if (!t.isEmpty()) small.draw(small.fit(t, w - u(40)), x + u(38), y + u(8) + bold.lineHeight, MUTED);
        }
        return h;
    }

    // ───────────── forms: typed in place ─────────────

    private static int form(Object r, int x, int y, int w) {
        List<Object> fields = Json.list(r, "fields");
        List<Object> buttons = Json.list(r, "buttons");
        String formKey = buttons.isEmpty() ? "form" : Json.str(buttons.get(0), "act", "form");
        int bw = 0;
        for (Object b : buttons) bw += controlWidth(b) + u(8);
        int fh = u(34);
        int fwAll = w - bw;
        int fw = fields.isEmpty() ? 0 : (fwAll - u(8) * (fields.size() - 1)) / fields.size();
        String ic = Json.str(r, "icon", null);
        if (DRAW && visible(y, fh)) {
            int fx = x;
            for (Object f : fields) {
                String key = formKey + "#" + Json.str(f, "id", "v");
                String init = Json.str(f, "value", "");
                // A new value from Snully replaces the field, unless you are typing in it.
                if (!init.equals(SEEN_VALUE.get(key)) && !key.equals(focus)) { FIELDS.put(key, init); SEEN_VALUE.put(key, init); }
                if (!FIELDS.containsKey(key)) FIELDS.put(key, init);
                boolean on = key.equals(focus);
                List<Object> options = Json.list(f, "options");
                Hit hit = new Hit(fx, y, fw, fh, options.isEmpty() ? "field" : "option", key, f);
                addHit(hit);
                Hud.roundRect(fx - 1, y - 1, fw + 2, fh + 2, u(8), on ? 0xFF8F8F8F : hit.in(mx, my) ? 0xFF3A3A3A : 0xFF2A2A2A);
                Hud.roundRect(fx, y, fw, fh, u(8), INK);
                int tx = fx + u(12);
                if (ic != null && fx == x) { icon("ui:" + ic, tx, y + (fh - u(16)) / 2, u(16), MUTED); tx += u(24); }
                String v = FIELDS.get(key);
                if (!options.isEmpty() && v.isEmpty()) { v = String.valueOf(options.get(0)); FIELDS.put(key, v); }
                boolean secret = Json.bool(f, "secret");
                String shown = secret ? bullets(v.length()) : v;
                int ty = y + (fh - body.lineHeight) / 2;
                int room = fw - (tx - fx) - u(12);
                if (shown.isEmpty() && !on) body.draw(body.fit(Json.str(f, "placeholder", ""), room), tx, ty, DIM);
                else {
                    // Keep the end (where you type) in view.
                    while (shown.length() > 0 && body.width(shown) > room - u(4)) shown = shown.substring(1);
                    int ex = body.draw(shown, tx, ty, WHITE);
                    if (on && (System.currentTimeMillis() / 500) % 2 == 0) Hud.rect(ex + u(1), ty + u(1), Math.max(1, u(1.5f)), body.lineHeight - u(2), WHITE);
                    if (!options.isEmpty()) small.draw("‹ ›", fx + fw - u(12) - small.width("‹ ›"), y + (fh - small.lineHeight) / 2, DIM);
                }
                fx += fw + u(8);
            }
            int bx = x + fwAll + u(8);
            for (Object b : buttons) {
                Hit hit = new Hit(bx, y + (fh - controlHeight(b)) / 2, controlWidth(b), controlHeight(b), "submit", Json.str(b, "act", ""), r);
                drawButton(b, hit.x, hit.y, hit.in(mx, my));
                addHit(hit);
                bx += controlWidth(b) + u(8);
            }
        }
        return fh + u(4);
    }

    private static String bullets(int n) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < n; i++) sb.append('•');
        return sb.toString();
    }

    private static Map<String, String> formValues(Object form) {
        Map<String, String> out = new LinkedHashMap<String, String>();
        List<Object> buttons = Json.list(form, "buttons");
        String formKey = buttons.isEmpty() ? "form" : Json.str(buttons.get(0), "act", "form");
        for (Object f : Json.list(form, "fields")) {
            String id = Json.str(f, "id", "v");
            String v = FIELDS.get(formKey + "#" + id);
            out.put(id, v == null ? "" : v.trim());
        }
        return out;
    }

    private static void clearSecrets(Object form) {
        List<Object> buttons = Json.list(form, "buttons");
        String formKey = buttons.isEmpty() ? "form" : Json.str(buttons.get(0), "act", "form");
        for (Object f : Json.list(form, "fields")) if (Json.bool(f, "secret")) FIELDS.put(formKey + "#" + Json.str(f, "id", "v"), "");
    }

    // ───────────── controls ─────────────

    private static int controlWidth(Object c) {
        String t = Json.str(c, "t", "");
        if (t.equals("switch")) return u(38);
        if (t.equals("seg")) {
            int w = u(6);
            for (Object it : Json.list(c, "items")) w += small.width(Json.str(it, "label", "")) + u(22);
            return w;
        }
        if (t.equals("cycle")) return bold.width("‹   " + Json.str(c, "text", "") + "   ›") + u(8);
        if (t.equals("stepper")) return u(28) * 2 + Math.max(u(52), bold.width(Json.str(c, "text", "")) + u(16));
        if (t.equals("pill")) return small.width(Json.str(c, "text", "")) + u(20);
        if (t.equals("btn")) return bold.width(Json.str(c, "label", "")) + u(26) + (Json.str(c, "icon", null) != null ? u(22) : 0);
        if (t.equals("value")) return bold.width(Json.str(c, "text", ""));
        if (t.equals("key")) return Math.max(u(110), Math.max(bold.width(Json.str(c, "text", "")), bold.width("Press a key…")) + u(28));
        return 0;
    }

    private static int controlHeight(Object c) {
        String t = Json.str(c, "t", "");
        if (t.equals("switch")) return u(22);
        if (t.equals("pill")) return small.lineHeight + u(8);
        if (t.equals("value")) return bold.lineHeight;
        return u(30);
    }

    /** Draws a control at x,y (when draw) and registers its clicks. Returns its height. */
    private static int control(Object c, int x, int y, boolean draw) {
        int h = controlHeight(c);
        if (!draw || !DRAW) return h;
        String t = Json.str(c, "t", "");
        if (t.equals("switch")) {
            boolean on = Json.bool(c, "on");
            int w = u(38);
            Hit hit = new Hit(x - u(4), y - u(4), w + u(8), h + u(8), "act", Json.str(c, "act", ""), null);
            addHit(hit);
            if (on) { Hud.shadow(x, y, w, h, h / 2, u(8), 0, 0x28FFFFFF); Hud.roundGrad(x, y, w, h, h / 2, 0xFFFFFFFF, 0xFFDADADA); }
            else Hud.roundGrad(x, y, w, h, h / 2, hit.in(mx, my) ? 0xFF2E2E2E : 0xFF222222, hit.in(mx, my) ? 0xFF3C3C3C : 0xFF2E2E2E);
            int k = h - u(6);
            int kx = on ? x + w - k - u(3) : x + u(3);
            if (!on) Hud.shadow(kx, y + u(3), k, k, k / 2, u(3), u(1), 0x80000000);
            Hud.roundGrad(kx, y + u(3), k, k, k / 2, on ? 0xFF1A1A1A : 0xFFB4B4B4, on ? INK : 0xFF8A8A8A);
        } else if (t.equals("seg")) {
            Hud.roundRect(x, y, controlWidth(c), h, u(8), 0x12FFFFFF);
            int sx = x + u(3);
            for (Object it : Json.list(c, "items")) {
                String l = Json.str(it, "label", "");
                int iw = small.width(l) + u(22);
                boolean on = Json.bool(it, "on");
                Hit hit = new Hit(sx, y + u(3), iw, h - u(6), "act", Json.str(it, "act", ""), null);
                addHit(hit);
                if (on) { Hud.shadow(sx, y + u(3), iw, h - u(6), u(6), u(5), u(1), 0x70000000); Hud.roundGrad(sx, y + u(3), iw, h - u(6), u(6), 0xFFFFFFFF, 0xFFDDDDDD); }
                else if (hit.in(mx, my)) Hud.roundRect(sx, y + u(3), iw, h - u(6), u(6), 0x14FFFFFF);
                small.draw(l, sx + u(11), y + (h - small.lineHeight) / 2, on ? INK : STRONG);
                sx += iw;
            }
        } else if (t.equals("cycle")) {
            int w = controlWidth(c);
            Hit hit = new Hit(x, y, w, h, "act", Json.str(c, "act", ""), null);
            addHit(hit);
            Hud.roundRect(x, y, w, h, u(8), hit.in(mx, my) ? 0x22FFFFFF : 0x12FFFFFF);
            String v = Json.str(c, "text", "");
            int vx = x + (w - bold.width(v)) / 2;
            small.draw("‹", x + u(10), y + (h - small.lineHeight) / 2, MUTED);
            small.draw("›", x + w - u(10) - small.width("›"), y + (h - small.lineHeight) / 2, MUTED);
            bold.draw(v, vx, y + (h - bold.lineHeight) / 2, WHITE);
            if (hit.in(mx, my)) hoverDesc = "Click for the next value, right-click for the previous one";
        } else if (t.equals("stepper")) {
            int w = controlWidth(c), bw = u(28);
            String act = Json.str(c, "act", "");
            Hit minus = new Hit(x, y, bw, h, "minus", act, null), plus = new Hit(x + w - bw, y, bw, h, "act", act, null);
            addHit(minus); addHit(plus);
            Hud.roundRect(x, y, w, h, u(8), 0x12FFFFFF);
            if (minus.in(mx, my)) Hud.roundRect(minus.x, y, bw, h, u(8), 0x1AFFFFFF);
            if (plus.in(mx, my)) Hud.roundRect(plus.x, y, bw, h, u(8), 0x1AFFFFFF);
            bold.draw("−", x + (bw - bold.width("−")) / 2, y + (h - bold.lineHeight) / 2, STRONG);
            bold.draw("+", x + w - bw + (bw - bold.width("+")) / 2, y + (h - bold.lineHeight) / 2, STRONG);
            String v = Json.str(c, "text", "");
            bold.draw(v, x + (w - bold.width(v)) / 2, y + (h - bold.lineHeight) / 2, WHITE);
            if (minus.in(mx, my) || plus.in(mx, my)) hoverDesc = "Shift-click for bigger steps";
        } else if (t.equals("pill")) {
            boolean on = Json.bool(c, "on");
            int w = controlWidth(c);
            Hud.roundRect(x, y, w, h, h / 2, on ? 0x2EFFFFFF : 0x12FFFFFF);
            small.draw(Json.str(c, "text", ""), x + u(10), y + u(4), on ? WHITE : MUTED);
        } else if (t.equals("btn")) {
            Hit hit = new Hit(x, y, controlWidth(c), h, "act", Json.str(c, "act", ""), null);
            addHit(hit);
            drawButton(c, x, y, hit.in(mx, my));
        } else if (t.equals("value")) {
            bold.draw(Json.str(c, "text", ""), x, y, STRONG);
        } else if (t.equals("key")) {
            int w = controlWidth(c);
            String act = Json.str(c, "act", "");
            Hit hit = new Hit(x, y, w, h, "key", act, null);
            addHit(hit);
            boolean waiting = act.equals(capture);
            Hud.roundRect(x, y, w, h, u(8), waiting ? WHITE : hit.in(mx, my) ? 0x2AFFFFFF : 0x1AFFFFFF);
            String v = waiting ? "Press a key…" : Json.str(c, "text", "");
            bold.draw(v, x + (w - bold.width(v)) / 2, y + (h - bold.lineHeight) / 2, waiting ? INK : WHITE);
            if (hit.in(mx, my)) hoverDesc = waiting ? "Press the key you want · click elsewhere to cancel" : "Click, then press a key · right-click for none";
        }
        return h;
    }

    private static void drawButton(Object c, int x, int y, boolean over) {
        int w = controlWidth(c), h = controlHeight(c);
        boolean primary = Json.bool(c, "primary"), ghost = Json.bool(c, "ghost");
        if (primary) {
            Hud.shadow(x, y, w, h, u(8), over ? u(12) : u(7), 0, over ? 0x40FFFFFF : 0x1CFFFFFF);
            Hud.roundGrad(x, y, w, h, u(8), 0xFFFFFFFF, over ? 0xFFEDEDED : 0xFFD8D8D8);
        } else if (!ghost) {
            Hud.roundRect(x - 1, y - 1, w + 2, h + 2, u(8) + 1, over ? 0x30FFFFFF : 0x16FFFFFF);
            Hud.roundGrad(x, y, w, h, u(8), over ? 0xFF2C2C2C : 0xFF222222, over ? 0xFF222222 : 0xFF1A1A1A);
        } else if (over) Hud.roundRect(x, y, w, h, u(8), 0x14FFFFFF);
        int ink = primary ? INK : ghost && !over ? STRONG : WHITE;
        int tx = x + u(13);
        String ic = Json.str(c, "icon", null);
        if (ic != null) { icon("ui:" + ic, tx, y + (h - u(15)) / 2, u(15), ink); tx += u(22); }
        bold.draw(Json.str(c, "label", ""), tx, y + (h - bold.lineHeight) / 2, ink);
    }

    // ───────────── helpers ─────────────

    private static void txt(Font f, String t, int x, int y, int col) {
        if (DRAW && visible(y, f.lineHeight)) f.draw(t, x, y, col);
    }

    /** "ui:<name>" is a line icon from the Snully window; anything else a tag icon. */
    private static void icon(String name, int x, int y, int sz, int argb) {
        if (name == null || name.isEmpty()) return;
        int tex;
        if (name.startsWith("ui:")) tex = Svg.texture(name.substring(3), sz);
        else { tex = Hud.iconTexture(name); argb = 0xFFFFFFFF; }
        if (tex > 0) Hud.image(tex, x, y, sz, sz, argb);
    }

    private static void addHit(Hit h) {
        // Only what can be seen (inside the scrolling area) can be clicked.
        if (h.y + h.h <= top || h.y >= bottom) return;
        HITS.add(h);
    }

    // ───────────── input ─────────────

    private static void input() {
        boolean left = Gl.mouseDown(0), right = Gl.mouseDown(1);
        boolean click = left && !leftWas, back = right && !rightWas;
        leftWas = left; rightWas = right;
        keyboard();
        if (!click && !back) return;
        boolean shift = Gl.keyDown(42) || Gl.keyDown(54);
        // The last hit drawn is on top (top bar first, then the page).
        for (int i = HITS.size() - 1; i >= 0; i--) {
            Hit hit = HITS.get(i);
            if (!hit.in(mx, my)) continue;
            if (hit.kind.equals("close")) { close(); return; }
            if (hit.kind.equals("field")) { focus = hit.act; capture = null; return; }
            focus = null;
            if (hit.kind.equals("key")) {
                if (back) { capture = null; request(route, hit.act, true, false, null); return; }
                capture = hit.act;
                for (int k = 0; k < 256; k++) CAPTURE_WAS[k] = k > 0 && Gl.keyDown(k);
                return;
            }
            capture = null;
            if (hit.act != null && hit.act.equals("local:edit")) { Editor.open(); return; }
            if (hit.kind.equals("option")) {
                List<Object> options = Json.list(hit.data, "options");
                String cur = FIELDS.get(hit.act);
                int idx = 0;
                for (int k = 0; k < options.size(); k++) if (String.valueOf(options.get(k)).equals(cur)) idx = k;
                if (!options.isEmpty()) FIELDS.put(hit.act, String.valueOf(options.get((idx + (back ? options.size() - 1 : 1)) % options.size())));
                return;
            }
            if (hit.kind.equals("submit")) {
                Map<String, String> values = formValues(hit.data);
                request(route, hit.act, false, false, values);
                clearSecrets(hit.data);
                return;
            }
            boolean prev = back || hit.kind.equals("minus");
            if (hit.act != null && !hit.act.isEmpty()) request(route, hit.act, prev, shift, null);
            return;
        }
        focus = null;
        capture = null;
    }

    // LWJGL key codes → characters (US layout), plain and with Shift.
    private static final int[] CODES = { 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27,
        30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 57, 71, 72, 73, 75, 76, 77, 79, 80, 81, 82, 83 };
    private static final String PLAIN = "1234567890-=qwertyuiop[]asdfghjkl;'`\\zxcvbnm,./ 789456123 0.";
    private static final String SHIFTED = "!@#$%^&*()_+QWERTYUIOP{}ASDFGHJKL:\"~|ZXCVBNM<>? 789456123 0.";

    private static void keyboard() {
        if (capture != null) {
            // A keybind: the first key pressed (not one already held when it started).
            for (int k = 2; k < 256; k++) {
                boolean down = Gl.keyDown(k);
                if (down && !CAPTURE_WAS[k]) {
                    Map<String, String> v = new HashMap<String, String>();
                    v.put("v", String.valueOf(k));
                    String act = capture;
                    capture = null;
                    request(route, act, false, false, v);
                    break;
                }
                CAPTURE_WAS[k] = down;
            }
            return;
        }
        if (focus == null) {
            // Remember what is held, so a key held while clicking into a field does not type.
            for (int k : CODES) KEYS[k] = Gl.keyDown(k);
            KEYS[14] = Gl.keyDown(14); KEYS[28] = Gl.keyDown(28); KEYS[15] = Gl.keyDown(15);
            return;
        }
        boolean shift = Gl.keyDown(42) || Gl.keyDown(54), ctrl = Gl.keyDown(29) || Gl.keyDown(157);
        String v = FIELDS.containsKey(focus) ? FIELDS.get(focus) : "";
        long now = System.currentTimeMillis();
        // Backspace repeats while held.
        boolean bs = Gl.keyDown(14);
        if (bs && !KEYS[14]) { backAt = now + 400; if (v.length() > 0) v = ctrl ? "" : v.substring(0, v.length() - 1); }
        else if (bs && now > backAt && v.length() > 0) { backAt = now + 35; v = v.substring(0, v.length() - 1); }
        KEYS[14] = bs;
        boolean enter = Gl.keyDown(28) || Gl.keyDown(156);
        if (enter && !KEYS[28]) { KEYS[28] = true; FIELDS.put(focus, v); submitFocused(); return; }
        KEYS[28] = enter;
        boolean tab = Gl.keyDown(15);
        if (tab && !KEYS[15]) nextField();
        KEYS[15] = tab;
        for (int i = 0; i < CODES.length; i++) {
            int k = CODES[i];
            boolean down = Gl.keyDown(k);
            if (down && !KEYS[k]) {
                if (ctrl && k == 47) v += clean(Gl.clipboard());       // Ctrl+V
                else if (!ctrl) {
                    char ch = (shift ? SHIFTED : PLAIN).charAt(i);
                    v += ch;
                }
            }
            KEYS[k] = down;
        }
        if (v.length() > 600) v = v.substring(0, 600); // long enough for a pasted link
        FIELDS.put(focus, v);
    }

    private static String clean(String s) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < s.length() && sb.length() < 600; i++) {
            char c = s.charAt(i);
            if (c >= 32 && c < 127) sb.append(c);
        }
        return sb.toString().trim();
    }

    /** Enter: press the form's first button. */
    private static void submitFocused() {
        for (Hit h : HITS) {
            if (!h.kind.equals("submit")) continue;
            String formKey = focus.substring(0, focus.indexOf('#'));
            if (!formKey.equals(h.act)) continue;
            request(route, h.act, false, false, formValues(h.data));
            clearSecrets(h.data);
            focus = null;
            return;
        }
    }

    private static void nextField() {
        List<String> keys = new ArrayList<String>();
        for (Hit h : HITS) if (h.kind.equals("field")) keys.add(h.act);
        if (keys.isEmpty()) return;
        int i = keys.indexOf(focus);
        focus = keys.get((i + 1) % keys.size());
    }

    /** Test only: a click on an action, as if the mouse did it. */
    static void debugClick(String act, boolean back) {
        if (act.equals("local:edit")) { Editor.open(); return; }
        if (act.equals("local:done")) { Editor.close(); refresh(); return; }
        request(route, act, back, false, null);
    }

    /** Test only: type into a field of the current page, then press its button. */
    static void debugSubmit(String act, Map<String, String> values) { request(route, act, false, false, values); }
}
