package snully.agent;

import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.font.FontRenderContext;
import java.awt.font.GlyphVector;
import java.awt.geom.Rectangle2D;
import java.awt.image.BufferedImage;
import java.util.HashMap;
import java.util.Map;

/**
 * A font baked into a texture with Java's own text renderer, at the exact pixel size it is
 * drawn at, so text is as sharp as in the Snully window (Minecraft's font is 8 px pixel art).
 */
final class Font {
    static final String CHARS;
    static {
        StringBuilder sb = new StringBuilder();
        for (char c = 32; c < 127; c++) sb.append(c);
        sb.append("·—…★☆✫✪⚝✥❀⚔❁❂✿✦✧✰✩⭐•×↑↓‹›“”‘’–−✓✔✕→←»«°");
        CHARS = sb.toString();
    }

    static final class Glyph { float u0, v0, u1, v1; int w, h, adv; }

    final int px;
    final int tex;
    final int ascent;
    final int lineHeight;
    private final Map<Character, Glyph> glyphs = new HashMap<Character, Glyph>();
    private final Glyph space;

    private Font(int px, int tex, int ascent, int lineHeight, Map<Character, Glyph> g) {
        this.px = px; this.tex = tex; this.ascent = ascent; this.lineHeight = lineHeight;
        glyphs.putAll(g);
        space = glyphs.get(' ');
    }

    static java.awt.Font pick(String[] families, int style, int px) {
        for (String f : families) {
            java.awt.Font font = new java.awt.Font(f, style, px);
            if (font.getFamily().equalsIgnoreCase(f) || font.getFontName().toLowerCase().startsWith(f.toLowerCase())) return font;
        }
        return new java.awt.Font(java.awt.Font.SANS_SERIF, style, px);
    }

    static Font bake(String[] families, int style, int px) {
        java.awt.Font main = pick(families, style, px);
        java.awt.Font symbols = pick(new String[] { "Segoe UI Symbol", "Segoe UI Emoji" }, style, px);
        FontRenderContext frc = new FontRenderContext(null, true, true);
        int pad = Math.max(2, px / 6);
        int cellH = (int) Math.ceil(main.getLineMetrics("Ag", frc).getHeight()) + pad * 2;
        int ascent = (int) Math.ceil(main.getLineMetrics("Ag", frc).getAscent());

        // Lay the glyphs out in rows of a 512-wide sheet.
        int sheetW = 512, x = 0, y = 0;
        Map<Character, int[]> pos = new HashMap<Character, int[]>();
        for (int i = 0; i < CHARS.length(); i++) {
            char c = CHARS.charAt(i);
            java.awt.Font f = main.canDisplay(c) ? main : symbols.canDisplay(c) ? symbols : null;
            if (f == null) continue;
            GlyphVector gv = f.createGlyphVector(frc, String.valueOf(c));
            Rectangle2D lb = gv.getLogicalBounds();
            int adv = (int) Math.round(lb.getWidth());
            int w = adv + pad * 2;
            if (x + w > sheetW) { x = 0; y += cellH; }
            pos.put(c, new int[] { x, y, w, adv, f == main ? 0 : 1 });
            x += w;
        }
        int sheetH = 1;
        while (sheetH < y + cellH) sheetH <<= 1;

        BufferedImage img = new BufferedImage(sheetW, sheetH, BufferedImage.TYPE_INT_ARGB);
        Graphics2D g = img.createGraphics();
        g.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_ON);
        g.setRenderingHint(RenderingHints.KEY_FRACTIONALMETRICS, RenderingHints.VALUE_FRACTIONALMETRICS_ON);
        g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
        g.setColor(java.awt.Color.WHITE);
        Map<Character, Glyph> out = new HashMap<Character, Glyph>();
        for (Map.Entry<Character, int[]> e : pos.entrySet()) {
            int[] p = e.getValue();
            g.setFont(p[4] == 0 ? main : symbols);
            g.drawString(String.valueOf(e.getKey()), p[0] + pad, p[1] + pad + ascent);
            Glyph gl = new Glyph();
            gl.u0 = (float) p[0] / sheetW; gl.v0 = (float) p[1] / sheetH;
            gl.u1 = (float) (p[0] + p[2]) / sheetW; gl.v1 = (float) (p[1] + cellH) / sheetH;
            gl.w = p[2]; gl.h = cellH; gl.adv = p[3];
            out.put(e.getKey(), gl);
        }
        g.dispose();
        int[] argb = img.getRGB(0, 0, sheetW, sheetH, null, 0, sheetW);
        int tex = Gl.texture(sheetW, sheetH, argb, false);
        Font font = new Font(px, tex, ascent, cellH - pad * 2, out);
        font.pad = pad;
        return font;
    }

    int pad;

    void dispose() { Gl.deleteTexture(tex); }

    private Glyph glyph(char c) {
        Glyph g = glyphs.get(c);
        return g != null ? g : glyphs.get('?');
    }

    /** Width of text, ignoring § formatting codes. */
    int width(String s) {
        int w = 0;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '§' && i + 1 < s.length()) { i++; continue; }
            Glyph g = glyph(c);
            if (g != null) w += g.adv;
        }
        return w;
    }

    static String plain(String s) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '§' && i + 1 < s.length()) { i++; continue; }
            sb.append(c);
        }
        return sb.toString();
    }

    /** Break text into lines no wider than max (§ codes carry over to the next line). */
    java.util.List<String> wrap(String s, int max) {
        java.util.List<String> out = new java.util.ArrayList<String>();
        for (String para : s.split("\n")) {
            String[] words = para.split(" ");
            StringBuilder line = new StringBuilder();
            String carry = "";
            for (String w : words) {
                String next = line.length() == 0 ? w : line + " " + w;
                if (line.length() > 0 && width(next) > max) {
                    out.add(line.toString());
                    carry = lastCodes(carry + line);
                    line = new StringBuilder(carry).append(w);
                } else line = new StringBuilder(next);
            }
            out.add(line.toString());
        }
        return out;
    }

    private static String lastCodes(String s) {
        int at = s.lastIndexOf('§');
        return at >= 0 && at + 1 < s.length() ? s.substring(at, at + 2) : "";
    }

    /** Cut text to fit a width, adding an ellipsis. */
    String fit(String s, int max) {
        if (width(s) <= max) return s;
        int ell = width("…"), w = 0;
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '§' && i + 1 < s.length()) { sb.append(c).append(s.charAt(++i)); continue; }
            Glyph g = glyph(c);
            int adv = g == null ? 0 : g.adv;
            if (w + adv + ell > max) break;
            sb.append(c);
            w += adv;
        }
        return sb.append("…").toString();
    }

    /**
     * Draw text with its top at y. Minecraft § colour codes are honoured (for prestige colours);
     * anything else uses the given colour. Returns the x after the text.
     */
    int draw(String s, int x, int y, int argb) {
        Gl.enable(Gl.TEXTURE_2D);
        Gl.bindTexture(tex);
        int color = argb;
        setColor(color);
        Gl.begin(Gl.QUADS);
        int cx = x - pad, top = y - pad;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '§' && i + 1 < s.length()) {
                char code = Character.toLowerCase(s.charAt(++i));
                int idx = "0123456789abcdef".indexOf(code);
                if (idx >= 0) setColor(color = (argb & 0xFF000000) | MC[idx]);
                else if (code == 'r') setColor(color = argb);
                continue;
            }
            Glyph g = glyph(c);
            if (g == null) continue;
            if (c != ' ') {
                Gl.texCoord(g.u0, g.v0); Gl.vertex(cx, top);
                Gl.texCoord(g.u0, g.v1); Gl.vertex(cx, top + g.h);
                Gl.texCoord(g.u1, g.v1); Gl.vertex(cx + g.w, top + g.h);
                Gl.texCoord(g.u1, g.v0); Gl.vertex(cx + g.w, top);
            }
            cx += g.adv;
        }
        Gl.end();
        return cx + pad;
    }

    private static void setColor(int argb) {
        Gl.color(((argb >> 16) & 255) / 255f, ((argb >> 8) & 255) / 255f, (argb & 255) / 255f, ((argb >>> 24) & 255) / 255f);
    }

    /** Minecraft's 16 text colours, slightly softened as in the Snully window. */
    static final int[] MC = {
        // §4 §c §6 §e §d §9 §a are the tag colours (assets/tags/icons.js), so tag text matches its icon.
        0x1a1a1a, 0x3a5bd0, 0x3fae5a, 0x3ab3b3, 0xe0393e, 0xa34ac2, 0xff9b3d, 0xb0b0b0,
        0x6e6e6e, 0x6fa8ff, 0x5fd68a, 0x7fe3e3, 0xff5a5f, 0xc58cff, 0xf2d14b, 0xf2f2f2,
    };
}
