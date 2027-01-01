package app.flowplan.nativeshell;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The name a downloaded file gets: the one the instance sends in Content-Disposition, with its
 * ending (flowplan#2130). Plain Java without Android, so test/android-downloads.test.ts runs it.
 */
final class DownloadName {
  private static final Pattern ENCODED =
      Pattern.compile("(?:^|;)\\s*filename\\*\\s*=\\s*\"?UTF-8'[^']*'([^;\"]+)", Pattern.CASE_INSENSITIVE);
  private static final Pattern QUOTED =
      Pattern.compile("(?:^|;)\\s*filename\\s*=\\s*\"([^\"]*)\"", Pattern.CASE_INSENSITIVE);
  private static final Pattern PLAIN =
      Pattern.compile("(?:^|;)\\s*filename\\s*=\\s*([^;\"]+)", Pattern.CASE_INSENSITIVE);
  // A file system takes 255 bytes; some are left for the " (1)" of a second file.
  private static final int MAX_BYTES = 200;

  private DownloadName() {}

  static String of(String url, String disposition) {
    String name = null;
    if (disposition != null) {
      Matcher encoded = ENCODED.matcher(disposition);
      Matcher quoted = QUOTED.matcher(disposition);
      Matcher plain = PLAIN.matcher(disposition);
      if (encoded.find()) name = decode(encoded.group(1).trim());
      else if (quoted.find()) name = quoted.group(1);
      else if (plain.find()) name = plain.group(1);
    }
    if (name == null || name.trim().isEmpty()) {
      String path = url.split("[?#]", 2)[0];
      name = decode(path.substring(path.lastIndexOf('/') + 1));
    }
    return safe(name);
  }

  // The ending without its dot, in lower case; empty without one.
  static String ending(String name) {
    int dot = name.lastIndexOf('.');
    return dot > 0 ? name.substring(dot + 1).toLowerCase(java.util.Locale.ROOT) : "";
  }

  // Never a path, a hidden file or a character the shared storage refuses. A long name keeps its ending.
  private static String safe(String name) {
    String clean = name.replaceAll("[\\\\/:*?\"<>|%\\p{Cntrl}]", "_").trim().replaceAll("^[.\\s]+|[.\\s]+$", "");
    if (clean.isEmpty()) return "download";
    String ending = ending(clean);
    String tail = ending.isEmpty() || ending.length() > 16 ? "" : clean.substring(clean.length() - ending.length() - 1);
    String stem = clean.substring(0, clean.length() - tail.length());
    while (bytes(stem) + bytes(tail) > MAX_BYTES) stem = stem.substring(0, stem.offsetByCodePoints(stem.length(), -1));
    return stem + tail;
  }

  private static int bytes(String text) {
    return text.getBytes(StandardCharsets.UTF_8).length;
  }

  // Percent-encoded UTF-8. Not URLDecoder: it makes a space of "+" and throws at a stray "%".
  private static String decode(String text) {
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    for (int i = 0; i < text.length(); ) {
      int high = text.charAt(i) == '%' && i + 2 < text.length() ? Character.digit(text.charAt(i + 1), 16) : -1;
      int low = high >= 0 ? Character.digit(text.charAt(i + 2), 16) : -1;
      if (low >= 0) {
        out.write(high * 16 + low);
        i += 3;
        continue;
      }
      int next = text.offsetByCodePoints(i, 1);
      byte[] plain = text.substring(i, next).getBytes(StandardCharsets.UTF_8);
      out.write(plain, 0, plain.length);
      i = next;
    }
    return new String(out.toByteArray(), StandardCharsets.UTF_8);
  }
}
