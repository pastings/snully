package snully.agent;

import java.awt.image.BufferedImage;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;
import java.util.jar.JarFile;
import java.util.zip.ZipEntry;
import javax.imageio.ImageIO;

/** Files inside snully-agent.jar (read straight from the jar: the bootstrap class loader has no resource lookup we can rely on). */
final class Res {
    private Res() {}

    private static final Map<String, BufferedImage> IMAGES = new HashMap<String, BufferedImage>();

    static synchronized BufferedImage image(String name) {
        if (IMAGES.containsKey(name)) return IMAGES.get(name);
        BufferedImage img = null;
        try {
            JarFile jar = new JarFile(Core.jarPath);
            try {
                ZipEntry e = jar.getEntry(name);
                if (e != null) {
                    InputStream in = jar.getInputStream(e);
                    try { img = ImageIO.read(in); } finally { in.close(); }
                }
            } finally { jar.close(); }
        } catch (Exception ex) { Core.log("Missing " + name + ": " + ex); }
        IMAGES.put(name, img);
        return img;
    }
}
