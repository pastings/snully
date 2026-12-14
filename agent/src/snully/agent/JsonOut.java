package snully.agent;

/** Minimal JSON writer. */
final class JsonOut {
    private final StringBuilder sb = new StringBuilder();
    private boolean first = true;

    private void comma() { if (!first) sb.append(','); first = false; }

    JsonOut begin() { comma(); sb.append('{'); first = true; return this; }
    JsonOut end() { sb.append('}'); first = false; return this; }
    JsonOut array() { sb.append('['); first = true; return this; }
    JsonOut endArray() { sb.append(']'); first = false; return this; }
    JsonOut key(String k) { comma(); str(k); sb.append(':'); first = true; return this; }
    JsonOut val(String s) { comma(); if (s == null) sb.append("null"); else str(s); first = false; return this; }
    JsonOut val(long n) { comma(); sb.append(n); first = false; return this; }
    JsonOut val(boolean b) { comma(); sb.append(b); first = false; return this; }
    /** Insert already-written JSON. */
    JsonOut raw(String json) { comma(); sb.append(json); first = false; return this; }

    private void str(String s) {
        sb.append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"': sb.append("\\\""); break;
                case '\\': sb.append("\\\\"); break;
                case '\n': sb.append("\\n"); break;
                case '\r': sb.append("\\r"); break;
                case '\t': sb.append("\\t"); break;
                default:
                    if (c < 0x20 || c > 0x7e) sb.append(String.format("\\u%04x", (int) c));
                    else sb.append(c);
            }
        }
        sb.append('"');
    }

    public String toString() { return sb.toString(); }
}
