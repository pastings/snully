package snully.agent;

import java.awt.BasicStroke;
import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.geom.Path2D;
import java.awt.image.BufferedImage;
import java.util.HashMap;
import java.util.Map;

/**
 * The Snully window's line icons (24×24 SVG paths, 2 px round strokes), drawn with Java's own
 * renderer at the exact size they are shown, so they are as sharp in game as in the window.
 * Snully sends the paths (GET /api/agent/icons); each is baked into a white texture once per size.
 */
final class Svg {
    private Svg() {}

    static volatile Map<String, String> paths;
    private static final Map<String, Integer> TEX = new HashMap<String, Integer>();

    /** Texture id of a line icon at px pixels, or 0 when unknown. */
    static int texture(String name, int px) {
        String k = name + '@' + px;
        Integer t = TEX.get(k);
        if (t != null) return t;
        Map<String, String> p = paths;
        if (p == null) return 0; // not loaded yet: try again next frame
        String d = p.get(name);
        int id = 0;
        if (d != null) {
            try {
                BufferedImage img = render(d, px);
                id = Gl.texture(px, px, img.getRGB(0, 0, px, px, null, 0, px), false);
            } catch (Throwable e) { Core.log("Icon " + name + ": " + e); }
        }
        TEX.put(k, id);
        return id;
    }

    static BufferedImage render(String d, int px) {
        BufferedImage img = new BufferedImage(px, px, BufferedImage.TYPE_INT_ARGB);
        Graphics2D g = img.createGraphics();
        g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
        g.setRenderingHint(RenderingHints.KEY_STROKE_CONTROL, RenderingHints.VALUE_STROKE_PURE);
        g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
        double k = px / 24.0;
        g.scale(k, k);
        g.setColor(Color.WHITE);
        g.setStroke(new BasicStroke(px <= 16 ? 2.2f : 2f, BasicStroke.CAP_ROUND, BasicStroke.JOIN_ROUND));
        g.draw(parse(d));
        g.dispose();
        return img;
    }

    // ───────────── SVG path data ─────────────
    private static int i;
    private static String s;

    static synchronized Path2D parse(String d) {
        s = d; i = 0;
        Path2D.Double p = new Path2D.Double();
        double x = 0, y = 0, sx = 0, sy = 0, cx = 0, cy = 0; // current, subpath start, last control
        char cmd = 0, prev = 0;
        while (true) {
            skip();
            if (i >= s.length()) break;
            char c = s.charAt(i);
            if (Character.isLetter(c)) { cmd = c; i++; }
            else if (cmd == 0) break;
            boolean rel = Character.isLowerCase(cmd);
            double ox = rel ? x : 0, oy = rel ? y : 0;
            switch (Character.toUpperCase(cmd)) {
                case 'M':
                    x = ox + num(); y = oy + num(); p.moveTo(x, y); sx = x; sy = y;
                    cmd = rel ? 'l' : 'L'; // further pairs are lines
                    break;
                case 'L': x = ox + num(); y = oy + num(); p.lineTo(x, y); break;
                case 'H': x = (rel ? x : 0) + num(); p.lineTo(x, y); break;
                case 'V': y = (rel ? y : 0) + num(); p.lineTo(x, y); break;
                case 'C': {
                    double x1 = ox + num(), y1 = oy + num(), x2 = ox + num(), y2 = oy + num();
                    x = ox + num(); y = oy + num();
                    p.curveTo(x1, y1, x2, y2, x, y); cx = x2; cy = y2;
                    break;
                }
                case 'S': {
                    boolean smooth = "CcSs".indexOf(prev) >= 0;
                    double x1 = smooth ? 2 * x - cx : x, y1 = smooth ? 2 * y - cy : y;
                    double x2 = ox + num(), y2 = oy + num();
                    x = ox + num(); y = oy + num();
                    p.curveTo(x1, y1, x2, y2, x, y); cx = x2; cy = y2;
                    break;
                }
                case 'Q': {
                    double x1 = ox + num(), y1 = oy + num();
                    x = ox + num(); y = oy + num();
                    p.quadTo(x1, y1, x, y); cx = x1; cy = y1;
                    break;
                }
                case 'A': {
                    double rx = num(), ry = num(), rot = num();
                    boolean large = flag(), sweep = flag();
                    double nx = ox + num(), ny = oy + num();
                    arc(p, x, y, rx, ry, rot, large, sweep, nx, ny);
                    x = nx; y = ny;
                    break;
                }
                case 'Z': p.closePath(); x = sx; y = sy; break;
                default: return p;
            }
            prev = cmd;
        }
        return p;
    }

    private static void skip() { while (i < s.length() && (s.charAt(i) == ' ' || s.charAt(i) == ',' || s.charAt(i) == '\n')) i++; }

    private static double num() {
        skip();
        int st = i;
        if (i < s.length() && (s.charAt(i) == '-' || s.charAt(i) == '+')) i++;
        boolean dot = false;
        while (i < s.length()) {
            char c = s.charAt(i);
            if (Character.isDigit(c)) i++;
            else if (c == '.' && !dot) { dot = true; i++; }
            else if ((c == 'e' || c == 'E') && i + 1 < s.length()) { i++; if (s.charAt(i) == '-' || s.charAt(i) == '+') i++; }
            else break;
        }
        return st == i ? 0 : Double.parseDouble(s.substring(st, i));
    }

    /** Arc flags are single digits and may be written without separators ("a4 4 0 1 0 8 0", "a1 1 0 010 2"). */
    private static boolean flag() {
        skip();
        return i < s.length() && s.charAt(i++) == '1';
    }

    /** SVG elliptical arc (endpoint form) as short line segments. */
    private static void arc(Path2D p, double x1, double y1, double rx, double ry, double rotDeg, boolean large, boolean sweep, double x2, double y2) {
        if (rx == 0 || ry == 0) { p.lineTo(x2, y2); return; }
        rx = Math.abs(rx); ry = Math.abs(ry);
        double phi = Math.toRadians(rotDeg), cos = Math.cos(phi), sin = Math.sin(phi);
        double dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
        double x1p = cos * dx + sin * dy, y1p = -sin * dx + cos * dy;
        double lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
        if (lam > 1) { double r = Math.sqrt(lam); rx *= r; ry *= r; }
        double num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
        double den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
        double coef = (large == sweep ? -1 : 1) * Math.sqrt(Math.max(0, num / den));
        double cxp = coef * rx * y1p / ry, cyp = -coef * ry * x1p / rx;
        double cx = cos * cxp - sin * cyp + (x1 + x2) / 2, cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
        double t1 = angle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
        double dt = angle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
        if (!sweep && dt > 0) dt -= 2 * Math.PI;
        else if (sweep && dt < 0) dt += 2 * Math.PI;
        int n = Math.max(4, (int) Math.ceil(Math.abs(dt) / (Math.PI / 24)));
        for (int k = 1; k <= n; k++) {
            double t = t1 + dt * k / n;
            double ex = rx * Math.cos(t), ey = ry * Math.sin(t);
            p.lineTo(cos * ex - sin * ey + cx, sin * ex + cos * ey + cy);
        }
    }

    private static double angle(double ux, double uy, double vx, double vy) {
        double a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
        return a;
    }
}
