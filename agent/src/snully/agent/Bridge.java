package snully.agent;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentLinkedQueue;

/**
 * Snully without the proxy: the game itself is the connection. This reads what the client knows
 * (server, you, the tab list, chat) and hands it to Snully, which runs its usual modules on it;
 * what they produce comes back here and is applied in the game (tab names, chat lines, commands
 * sent as you, titles, sounds). All on the render thread, where the game's own state lives.
 */
final class Bridge {
    private Bridge() {}

    /** Events for Snully (chat lines, commands you typed), JSON objects. Drained by Net. */
    static final ConcurrentLinkedQueue<String> OUTBOX = new ConcurrentLinkedQueue<String>();
    /** Latest snapshot (server, you, tab list), JSON. Read by Net. */
    static volatile String snapshot = "{\"inWorld\":false}";
    /** Actions from Snully, applied on the render thread. */
    static final ConcurrentLinkedQueue<Object> ACTIONS = new ConcurrentLinkedQueue<Object>();
    /** Snully runs a direct session (you joined a server directly): its commands are handled here. */
    static volatile boolean direct;
    static volatile Set<String> commandRoots = Collections.emptySet();

    private static boolean searched, ok;
    private static boolean vanilla;
    private static Object mc;
    private static Field fPlayer, fWorld, fIngame, fServerData, fServerIp, fSendQueue, fInfoMap, fProfile, fDisplay, fPing, fChat, fChatLines, fLineText;
    private static Method mGetPlayerName, mTabList, mToJson, mFromJson, mFormatted, mPrint, mRefresh, mActionBar, mTitle, mSound, mSend, mProfileOfPlayer;
    private static Object tabOverlay;
    private static long lastSnap;
    private static Object lastWorld;
    private static int worldId;
    private static int nextChatId = 1;
    // By identity: Minecraft's own hashCode on chat components can throw.
    private static Set<Object> SEEN = Collections.newSetFromMap(new java.util.IdentityHashMap<Object, Boolean>());
    private static final Set<Object> OURS = Collections.newSetFromMap(new java.util.IdentityHashMap<Object, Boolean>());
    private static final LinkedHashMap<Integer, Object> LINES = new LinkedHashMap<Integer, Object>() {
        protected boolean removeEldestEntry(Map.Entry<Integer, Object> e) { return size() > 300; }
    };
    private static boolean chatPrimed;
    /** uuid → the component Snully put on that tab entry; and what the server had there. */
    private static final Map<String, Object> TAB_OURS = new HashMap<String, Object>();
    private static final Map<String, Object> TAB_SERVER = new HashMap<String, Object>();
    private static final Set<String> SENT_PROPS = new java.util.HashSet<String>();
    static volatile boolean bypass;

    private static String[] n(String named, String searge, String notch) { return vanilla ? new String[] { notch } : new String[] { named, searge }; }

    private static Field field(Class<?> c, Class<?> type, String... names) {
        for (String nm : names) {
            try { Field f = c.getDeclaredField(nm); if (type == null || f.getType() == type) { f.setAccessible(true); return f; } }
            catch (NoSuchFieldException ignored) { /* next */ }
        }
        if (type == null) return null;
        for (Field f : c.getDeclaredFields()) if (!Modifier.isStatic(f.getModifiers()) && f.getType() == type) { f.setAccessible(true); return f; }
        return null;
    }

    /** A method by its parameter and return types (names differ between clients), searching up the class tree. */
    private static Method method(Class<?> c, boolean wantStatic, Class<?> ret, Class<?>... params) {
        for (Class<?> k = c; k != null && k != Object.class; k = k.getSuperclass()) {
            for (Method m : k.getDeclaredMethods()) {
                if (Modifier.isStatic(m.getModifiers()) != wantStatic || m.getReturnType() != ret) continue;
                if (java.util.Arrays.equals(m.getParameterTypes(), params)) { m.setAccessible(true); return m; }
            }
        }
        return null;
    }

    private static Method named(Class<?> c, String[] names, Class<?>... params) {
        for (Class<?> k = c; k != null && k != Object.class; k = k.getSuperclass()) {
            for (String nm : names) {
                try { Method m = k.getDeclaredMethod(nm, params); m.setAccessible(true); return m; }
                catch (NoSuchMethodException ignored) { /* next */ }
            }
        }
        return null;
    }

    private static ClassLoader loader;

    /** The game (Minecraft instance) once found, and its class loader. */
    static Object game() { return mc; }
    static ClassLoader gameLoader() { return loader; }

    /** Classes by name through the game's own loader (they may not be loaded yet). */
    private static Class<?> load(String... names) {
        for (String n : names) {
            try { return Class.forName(n, false, loader); } catch (Throwable ignored) { /* next */ }
        }
        return null;
    }

    private static void search() {
        searched = true;
        try {
            Class<?> mcC = Game.find("net.minecraft.client.Minecraft", "ave");
            if (mcC != null) loader = mcC.getClassLoader();
            if (mcC == null) return;
            vanilla = mcC.getName().equals("ave");
            Field self = Game.fieldOfType(mcC, mcC, true, "theMinecraft", "field_71432_P", "S");
            mc = self == null ? null : self.get(null);
            if (mc == null) { searched = false; return; }
            Class<?> playerC = load("net.minecraft.client.entity.EntityPlayerSP", "bew");
            Class<?> worldC = load("net.minecraft.client.multiplayer.WorldClient", "bdb");
            Class<?> ingameC = load("net.minecraft.client.gui.GuiIngame", "avo");
            Class<?> serverDataC = load("net.minecraft.client.multiplayer.ServerData", "bde");
            Class<?> nhC = load("net.minecraft.client.network.NetHandlerPlayClient", "bcy");
            Class<?> infoC = load("net.minecraft.client.network.NetworkPlayerInfo", "bdc");
            Class<?> compC = load("net.minecraft.util.IChatComponent", "eu");
            Class<?> serC = load("net.minecraft.util.IChatComponent$Serializer", "eu$a");
            Class<?> chatC = load("net.minecraft.client.gui.GuiNewChat", "avt");
            Class<?> lineC = load("net.minecraft.client.gui.ChatLine", "ava");
            Class<?> tabC = load("net.minecraft.client.gui.GuiPlayerTabOverlay", "awh");
            Class<?> profileC = load("com.mojang.authlib.GameProfile");
            fPlayer = field(mcC, playerC, n("thePlayer", "field_71439_g", "h"));
            fWorld = field(mcC, worldC, n("theWorld", "field_71441_e", "f"));
            fIngame = field(mcC, ingameC, n("ingameGUI", "field_71456_v", "q"));
            fServerData = field(mcC, serverDataC, n("currentServerData", "field_71422_O", "Q"));
            fServerIp = serverDataC == null ? null : field(serverDataC, String.class, n("serverIP", "field_78845_b", "b"));
            fSendQueue = playerC == null ? null : field(playerC, nhC, n("sendQueue", "field_71174_a", "a"));
            fInfoMap = nhC == null ? null : field(nhC, null, n("playerInfoMap", "field_147310_i", "i"));
            fProfile = infoC == null ? null : field(infoC, profileC, n("gameProfile", "field_178867_a", "a"));
            fDisplay = infoC == null ? null : field(infoC, compC, n("displayName", "field_178872_h", "h"));
            fPing = infoC == null ? null : field(infoC, null, n("responseTime", "field_78829_b", "c"));
            fChat = ingameC == null ? null : field(ingameC, chatC, n("persistantChatGUI", "field_73840_e", "l"));
            fChatLines = chatC == null ? null : field(chatC, null, n("chatLines", "field_146252_h", "h"));
            fLineText = lineC == null ? null : field(lineC, compC, n("lineString", "field_74541_b", "b"));
            if (serC != null && compC != null) {
                mFromJson = method(serC, true, compC, String.class);
                mToJson = method(serC, true, String.class, compC);
            }
            if (compC != null) mFormatted = named(compC, n("getFormattedText", "func_150254_d", "d"));
            if (chatC != null && compC != null) {
                mPrint = method(chatC, false, void.class, compC);
                mRefresh = named(chatC, n("refreshChat", "func_146245_b", "b"));
            }
            if (ingameC != null) {
                if (compC != null) mActionBar = method(ingameC, false, void.class, compC, boolean.class);
                mTitle = method(ingameC, false, void.class, String.class, String.class, int.class, int.class, int.class);
                if (tabC != null) mTabList = method(ingameC, false, tabC);
            }
            if (tabC != null && infoC != null) mGetPlayerName = method(tabC, false, String.class, infoC);
            if (playerC != null) {
                mSound = method(playerC, false, void.class, String.class, float.class, float.class);
                mSend = named(playerC, n("sendChatMessage", "func_71165_d", "e"), String.class);
                if (profileC != null) mProfileOfPlayer = method(playerC, false, profileC);
            }
            ok = fPlayer != null && fWorld != null && fSendQueue != null && fInfoMap != null && fProfile != null && mToJson != null && mFromJson != null;
            List<String> missing = new ArrayList<String>();
            if (fChatLines == null || fLineText == null) missing.add("chat");
            if (fDisplay == null) missing.add("tab names");
            if (mSend == null) missing.add("sending commands");
            Core.log(ok ? "Reading the game" + (missing.isEmpty() ? "" : " (not available: " + missing + ")") : "Could not read the game's tab list: direct mode off");
        } catch (Throwable t) {
            Core.log("Could not read the game: " + t);
        }
    }

    static String json(Object component) {
        try { return (String) mToJson.invoke(null, component); } catch (Throwable t) { return null; }
    }

    static Object component(String json) {
        try { return mFromJson.invoke(null, json); } catch (Throwable t) { return null; }
    }

    /** Every frame. */
    static void tick() {
        if (!searched) search();
        if (!ok) return;
        try {
            applyActions();
            long now = System.currentTimeMillis();
            if (now - lastSnap >= 150) { lastSnap = now; collect(); }
        } catch (Throwable t) {
            if (Core.debug) t.printStackTrace();
        }
    }

    // ─────────────────────────── game → Snully ───────────────────────────

    private static void collect() throws Exception {
        Object player = fPlayer.get(mc), world = fWorld.get(mc);
        if (player == null || world == null) {
            snapshot = "{\"inWorld\":false}";
            lastWorld = null; chatPrimed = false;
            TAB_OURS.clear(); TAB_SERVER.clear(); SENT_PROPS.clear();
            return;
        }
        if (world != lastWorld) { lastWorld = world; worldId++; }
        Object sd = fServerData == null ? null : fServerData.get(mc);
        String ip = sd == null || fServerIp == null ? "" : String.valueOf(fServerIp.get(sd));
        JsonOut o = new JsonOut().begin();
        o.key("inWorld").val(true).key("server").val(ip).key("world").val(worldId);
        if (mProfileOfPlayer != null) {
            Object gp = mProfileOfPlayer.invoke(player);
            o.key("self").begin().key("n").val(profileName(gp)).key("u").val(profileId(gp)).end();
        }
        Object nh = fSendQueue.get(player);
        @SuppressWarnings("unchecked")
        Map<Object, Object> infos = nh == null ? null : (Map<Object, Object>) fInfoMap.get(nh);
        o.key("tab").array();
        if (infos != null) {
            for (Object info : new ArrayList<Object>(infos.values())) {
                Object gp = fProfile.get(info);
                if (gp == null) continue;
                String u = profileId(gp), name = profileName(gp);
                o.begin().key("u").val(u).key("n").val(name);
                if (fPing != null && fPing.getType() == int.class) o.key("p").val(fPing.getInt(info));
                String base = base(u, info);
                if (base != null) o.key("b").val(base);
                if (!SENT_PROPS.contains(u)) { SENT_PROPS.add(u); props(o, gp); }
                o.end();
            }
        }
        o.endArray();
        o.key("hooks").begin().key("chat").val(Core.chatHooked).end();
        snapshot = o.end().toString();
        readChat();
    }

    /** The name as tab shows it before Snully touched it (team colours, or the server's own display name). */
    private static String base(String u, Object info) throws Exception {
        if (fDisplay == null) return null;
        Object cur = fDisplay.get(info);
        Object ours = TAB_OURS.get(u);
        if (cur != null && cur != ours) { TAB_SERVER.put(u, cur); TAB_OURS.remove(u); }
        if (cur == null) TAB_SERVER.remove(u);
        Object server = TAB_SERVER.get(u);
        if (server != null && mFormatted != null) return (String) mFormatted.invoke(server);
        if (mGetPlayerName == null) return null;
        if (tabOverlay == null && mTabList != null) tabOverlay = mTabList.invoke(fIngame.get(mc));
        if (tabOverlay == null) return null;
        if (cur == null) return (String) mGetPlayerName.invoke(tabOverlay, info);
        fDisplay.set(info, null); // ours is on it: ask for the plain team-coloured name, then put ours back
        try { return (String) mGetPlayerName.invoke(tabOverlay, info); } finally { fDisplay.set(info, cur); }
    }

    private static String profileId(Object gp) throws Exception { Object id = gp.getClass().getMethod("getId").invoke(gp); return id == null ? "" : id.toString(); }
    private static String profileName(Object gp) throws Exception { return String.valueOf(gp.getClass().getMethod("getName").invoke(gp)); }

    /** Skin data, so nick detection works as through the proxy. */
    private static void props(JsonOut o, Object gp) {
        try {
            Object map = gp.getClass().getMethod("getProperties").invoke(gp);
            Collection<?> tex = (Collection<?>) map.getClass().getMethod("get", Object.class).invoke(map, "textures");
            o.key("props").array();
            for (Object p : tex) {
                Class<?> pc = p.getClass();
                o.begin().key("name").val("textures").key("value").val((String) pc.getMethod("getValue").invoke(p));
                Object sig = pc.getMethod("getSignature").invoke(p);
                if (sig != null) o.key("signature").val((String) sig);
                o.end();
            }
            o.endArray();
        } catch (Throwable ignored) { /* no skin data */ }
    }

    @SuppressWarnings("unchecked")
    private static List<Object> chatLines() throws Exception {
        if (fChat == null || fChatLines == null) return null;
        Object gui = fChat.get(fIngame.get(mc));
        return gui == null ? null : (List<Object>) fChatLines.get(gui);
    }

    /** New chat lines (newest are at index 0). Lines Snully printed itself are not sent back. */
    private static void readChat() throws Exception {
        List<Object> lines = chatLines();
        if (lines == null || fLineText == null) return;
        List<Object> fresh = new ArrayList<Object>();
        for (Object line : lines) {
            if (SEEN.contains(line)) break;
            fresh.add(line);
        }
        if (!fresh.isEmpty()) {
            // Remember only what is in chat now (it keeps at most 100 lines).
            Set<Object> now = Collections.newSetFromMap(new java.util.IdentityHashMap<Object, Boolean>());
            now.addAll(lines);
            SEEN = now;
            if (OURS.size() > 400) OURS.clear();
        }
        if (!chatPrimed) { chatPrimed = true; return; } // what was already there before Snully looked
        for (int i = fresh.size() - 1; i >= 0; i--) {
            Object line = fresh.get(i);
            Object comp = fLineText.get(line);
            if (comp == null || OURS.contains(comp)) continue;
            String j = json(comp);
            if (j == null) continue;
            int id = nextChatId++;
            LINES.put(id, line);
            OUTBOX.add(new JsonOut().begin().key("t").val("chat").key("id").val(id).key("j").val(j).end().toString());
        }
    }

    /** A message you typed. Snully's own commands stay here instead of going to the server. */
    static boolean onChat(Object msg) {
        if (bypass || !direct || !(msg instanceof String)) return false;
        String s = ((String) msg).trim();
        if (!s.startsWith("/")) return false;
        String root = s.substring(1).split(" ", 2)[0].toLowerCase();
        if (!commandRoots.contains(root)) return false;
        OUTBOX.add(new JsonOut().begin().key("t").val("cmd").key("text").val(s).end().toString());
        return true;
    }

    // ─────────────────────────── Snully → game ───────────────────────────

    private static void applyActions() throws Exception {
        boolean chatChanged = false;
        Object a;
        int budget = 200;
        while (budget-- > 0 && (a = ACTIONS.poll()) != null) {
            String t = Json.str(a, "t", "");
            try {
                if (t.equals("chat")) chat(Json.str(a, "j", null), (int) Json.num(a, "pos", 0));
                else if (t.equals("tab")) tab(Json.str(a, "u", ""), Json.str(a, "j", null));
                else if (t.equals("edit")) chatChanged |= edit((int) Json.num(a, "id", 0), Json.str(a, "j", null));
                else if (t.equals("cmd")) send(Json.str(a, "text", ""));
                else if (t.equals("title")) title(a);
                else if (t.equals("sound")) sound(a);
                else if (Core.debug) debugAction(t, a);
            } catch (Throwable e) {
                if (Core.debug) Core.log("Action " + t + " failed: " + e);
            }
        }
        if (chatChanged && mRefresh != null) {
            Object gui = fChat.get(fIngame.get(mc));
            if (gui != null) mRefresh.invoke(gui);
        }
    }

    private static void chat(String j, int pos) throws Exception {
        Object comp = j == null ? null : component(j);
        if (comp == null) return;
        OURS.add(comp);
        Object ingame = fIngame.get(mc);
        if (pos == 2 && mActionBar != null) { mActionBar.invoke(ingame, comp, false); return; }
        Object gui = fChat.get(ingame);
        if (gui != null && mPrint != null) mPrint.invoke(gui, comp);
    }

    private static void tab(String u, String j) throws Exception {
        Object player = fPlayer.get(mc);
        Object nh = player == null ? null : fSendQueue.get(player);
        if (nh == null || fDisplay == null) return;
        @SuppressWarnings("unchecked")
        Map<Object, Object> infos = (Map<Object, Object>) fInfoMap.get(nh);
        Object info = null;
        for (Map.Entry<Object, Object> e : infos.entrySet()) if (String.valueOf(e.getKey()).equals(u)) { info = e.getValue(); break; }
        if (info == null) return;
        if (j == null) { // back to what the server had
            fDisplay.set(info, TAB_SERVER.get(u));
            TAB_OURS.remove(u);
            return;
        }
        Object comp = component(j);
        if (comp == null) return;
        Object cur = fDisplay.get(info);
        if (cur != null && cur != TAB_OURS.get(u)) TAB_SERVER.put(u, cur);
        fDisplay.set(info, comp);
        TAB_OURS.put(u, comp);
    }

    /** Replace or remove a chat line Snully changed (e.g. hide /locraw's reply, add hover cards). */
    private static boolean edit(int id, String j) throws Exception {
        Object line = LINES.get(id);
        List<Object> lines = chatLines();
        if (line == null || lines == null) return false;
        if (j == null) return lines.remove(line);
        Object comp = component(j);
        if (comp == null) return false;
        OURS.add(comp);
        fLineText.set(line, comp);
        return true;
    }

    private static void send(String text) throws Exception {
        Object player = fPlayer.get(mc);
        if (player == null || mSend == null || text.isEmpty()) return;
        bypass = true;
        try { mSend.invoke(player, text); } finally { bypass = false; }
    }

    private static void title(Object a) throws Exception {
        if (mTitle == null) return;
        Object ingame = fIngame.get(mc);
        int fi = (int) Json.num(a, "fadeIn", 5), st = (int) Json.num(a, "stay", 40), fo = (int) Json.num(a, "fadeOut", 10);
        mTitle.invoke(ingame, null, null, fi, st, fo);
        String sub = Json.str(a, "sub", null);
        if (sub != null && !sub.isEmpty()) mTitle.invoke(ingame, null, sub, -1, -1, -1);
        mTitle.invoke(ingame, Json.str(a, "title", ""), null, -1, -1, -1);
    }

    private static void sound(Object a) throws Exception {
        Object player = fPlayer.get(mc);
        if (player == null || mSound == null) return;
        mSound.invoke(player, Json.str(a, "name", "note.pling"), (float) Json.num(a, "volume", 1), (float) Json.num(a, "pitch", 1));
    }

    /** Test-only actions (the agent runs with debug=1): type as the player, open the menu, screenshot, list tab names. */
    private static void debugAction(String t, Object a) throws Exception {
        if (t.equals("say")) { Object p = fPlayer.get(mc); if (p != null) mSend.invoke(p, Json.str(a, "text", "")); }
        else if (t.equals("menu")) Menu.open(Json.str(a, "route", null));
        else if (t.equals("menu-click")) Menu.debugClick(Json.str(a, "act", ""), Json.bool(a, "back"));
        else if (t.equals("menu-submit")) {
            java.util.Map<String, String> v = new java.util.HashMap<String, String>();
            java.util.Map<String, Object> in = Json.obj(a, "values");
            if (in != null) for (java.util.Map.Entry<String, Object> e : in.entrySet()) v.put(e.getKey(), String.valueOf(e.getValue()));
            Menu.debugSubmit(Json.str(a, "act", ""), v);
        }
        else if (t.equals("menu-close")) Menu.close();
        else if (t.equals("shot")) Core.shot = Json.str(a, "path", null);
        else if (t.equals("dumptab")) {
            Object nh = fSendQueue.get(fPlayer.get(mc));
            @SuppressWarnings("unchecked")
            Map<Object, Object> infos = (Map<Object, Object>) fInfoMap.get(nh);
            for (Object info : infos.values()) {
                Object d = fDisplay.get(info);
                Core.log("TAB " + profileName(fProfile.get(info)) + " = " + (d == null ? "(game's own)" : mFormatted.invoke(d)));
            }
            List<Object> lines = chatLines();
            for (int i = Math.min(lines.size(), 8) - 1; i >= 0; i--) Core.log("CHATLINE " + mFormatted.invoke(fLineText.get(lines.get(i))));
        }
    }

    /** From each Snully reply. */
    @SuppressWarnings("unchecked")
    static void fromSnully(Object st) {
        direct = Json.bool(st, "direct");
        List<Object> roots = Json.list(st, "commands");
        if (!roots.isEmpty()) {
            Set<String> s = new java.util.HashSet<String>();
            for (Object r : roots) s.add(String.valueOf(r).toLowerCase());
            commandRoots = s;
        }
        for (Object a : Json.list(st, "actions")) ACTIONS.add(a);
        for (Object j : Json.list(st, "join")) Login.request(j);
    }

}
