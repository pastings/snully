package snully.agent;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Minimal JSON reader for Snully's own replies (objects → Map, arrays → List, numbers → Double). */
final class Json {
    private final String s;
    private int i;

    private Json(String s) { this.s = s; }

    static Object parse(String s) {
        Json j = new Json(s);
        Object v = j.value();
        return v;
    }

    private void ws() { while (i < s.length() && s.charAt(i) <= ' ') i++; }

    private Object value() {
        ws();
        char c = s.charAt(i);
        if (c == '{') {
            i++;
            Map<String, Object> m = new LinkedHashMap<String, Object>();
            ws();
            if (s.charAt(i) == '}') { i++; return m; }
            while (true) {
                ws();
                String k = string();
                ws(); i++; // :
                m.put(k, value());
                ws();
                if (s.charAt(i++) == '}') return m;
            }
        }
        if (c == '[') {
            i++;
            List<Object> l = new ArrayList<Object>();
            ws();
            if (s.charAt(i) == ']') { i++; return l; }
            while (true) {
                l.add(value());
                ws();
                if (s.charAt(i++) == ']') return l;
            }
        }
        if (c == '"') return string();
        if (s.startsWith("true", i)) { i += 4; return Boolean.TRUE; }
        if (s.startsWith("false", i)) { i += 5; return Boolean.FALSE; }
        if (s.startsWith("null", i)) { i += 4; return null; }
        int st = i;
        while (i < s.length() && "+-0123456789.eE".indexOf(s.charAt(i)) >= 0) i++;
        return Double.valueOf(s.substring(st, i));
    }

    private String string() {
        StringBuilder sb = new StringBuilder();
        i++; // "
        while (true) {
            char c = s.charAt(i++);
            if (c == '"') return sb.toString();
            if (c != '\\') { sb.append(c); continue; }
            char e = s.charAt(i++);
            switch (e) {
                case 'n': sb.append('\n'); break;
                case 't': sb.append('\t'); break;
                case 'r': sb.append('\r'); break;
                case 'b': sb.append('\b'); break;
                case 'f': sb.append('\f'); break;
                case 'u': sb.append((char) Integer.parseInt(s.substring(i, i + 4), 16)); i += 4; break;
                default: sb.append(e);
            }
        }
    }

    // Typed getters that never throw.
    @SuppressWarnings("unchecked")
    static Map<String, Object> obj(Object o, String k) {
        Object v = o instanceof Map ? ((Map<String, Object>) o).get(k) : null;
        return v instanceof Map ? (Map<String, Object>) v : null;
    }

    @SuppressWarnings("unchecked")
    static List<Object> list(Object o, String k) {
        Object v = o instanceof Map ? ((Map<String, Object>) o).get(k) : null;
        return v instanceof List ? (List<Object>) v : new ArrayList<Object>();
    }

    @SuppressWarnings("unchecked")
    static String str(Object o, String k, String def) {
        Object v = o instanceof Map ? ((Map<String, Object>) o).get(k) : null;
        return v instanceof String ? (String) v : def;
    }

    @SuppressWarnings("unchecked")
    static double num(Object o, String k, double def) {
        Object v = o instanceof Map ? ((Map<String, Object>) o).get(k) : null;
        return v instanceof Double ? (Double) v : def;
    }

    /** A string, or a number written without ".0". */
    @SuppressWarnings("unchecked")
    static String text(Object o, String k, String def) {
        Object v = o instanceof Map ? ((Map<String, Object>) o).get(k) : null;
        if (v instanceof String) return (String) v;
        if (v instanceof Double) { double d = (Double) v; return d == Math.rint(d) ? String.valueOf((long) d) : String.valueOf(d); }
        return def;
    }

    @SuppressWarnings("unchecked")
    static boolean bool(Object o, String k) {
        Object v = o instanceof Map ? ((Map<String, Object>) o).get(k) : null;
        return Boolean.TRUE.equals(v);
    }
}
