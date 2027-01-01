// Files saved from the page on Android keep their names (flowplan#2130):
// DownloadName.java runs here, the wiring is checked against the sources.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const dir = "modules/flowplan-native/android/src/main/java/app/flowplan/nativeshell";

const url = "https://plan.example.org/api/files/abc123";
const encoded = (name: string) => `attachment; filename*=UTF-8''${encodeURIComponent(name)}`;
const long = `${"ü".repeat(150)}.pdf`;
const cases: [url: string, disposition: string, name: string][] = [
  [url, encoded("report.pdf"), "report.pdf"],
  [url, encoded("Übersicht 2027 + 1.docx"), "Übersicht 2027 + 1.docx"],
  [url, encoded("backup.tar.gz"), "backup.tar.gz"],
  [url, encoded("数据 😀.xlsx"), "数据 😀.xlsx"],
  // A picture is sent "inline", and its name counts just the same.
  [url, `inline; filename*=UTF-8''photo.png`, "photo.png"],
  [url, `attachment; filename="flowplan.zip"; filename*=UTF-8''My%20pages.zip`, "My pages.zip"],
  [url, `attachment; filename="a; b.txt"`, "a; b.txt"],
  [url, `attachment; filename=plain.csv`, "plain.csv"],
  [url, encoded("README"), "README"],
  // Never a path or a hidden file.
  [url, encoded("../../etc/passwd"), "_.._etc_passwd"],
  [url, encoded(".."), "download"],
  [url, encoded("50% off?.pdf"), "50_ off_.pdf"],
  [url, encoded(long), `${"ü".repeat(98)}.pdf`],
  // Without a name: the end of the address.
  ["https://plan.example.org/files/list%20a.csv?x=1#y", "", "list a.csv"],
  ["https://plan.example.org/", "attachment", "download"],
  ["https://plan.example.org/100%", "", "100_"],
];

test("the name the instance sends, with its ending", { skip: spawnSync("javac", ["-version"]).error ? "no JDK" : false }, () => {
  const work = mkdtempSync(join(tmpdir(), "download-name-"));
  try {
    copyFileSync(join(root, dir, "DownloadName.java"), join(work, "DownloadName.java"));
    writeFileSync(
      join(work, "Run.java"),
      `package app.flowplan.nativeshell;
import java.util.Base64;
import static java.nio.charset.StandardCharsets.UTF_8;
public class Run {
  public static void main(String[] args) {
    Base64.Decoder in = Base64.getDecoder();
    for (int i = 0; i < args.length; i += 2)
      System.out.println(Base64.getEncoder().encodeToString(DownloadName.of(new String(in.decode(args[i]), UTF_8), new String(in.decode(args[i + 1]), UTF_8)).getBytes(UTF_8)));
  }
}
`,
    );
    const quiet = { stdio: ["ignore", "pipe", "ignore"] as ("ignore" | "pipe")[], encoding: "utf8" as const };
    execFileSync("javac", ["-encoding", "UTF-8", "-d", work, join(work, "DownloadName.java"), join(work, "Run.java")], quiet);
    const base64 = (text: string) => Buffer.from(text, "utf8").toString("base64");
    const out = execFileSync("java", ["-cp", work, "app.flowplan.nativeshell.Run", ...cases.flatMap(([from, header]) => [base64(from), base64(header)])], quiet);
    assert.deepEqual(out.trim().split("\n").map((line) => Buffer.from(line.trim(), "base64").toString("utf8")), cases.map((each) => each[2]));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test("every web view of the window gets the listener with each document", () => {
  const module = read(`${dir}/FlowplanNativeModule.kt`);
  assert.match(module, /AsyncFunction\("nameDownloads"\) \{[\s\S]*?NamedDownloads\.arm\(it\)[\s\S]*?\}\.runOnQueue\(Queues\.MAIN\)/);
  assert.ok(read("modules/flowplan-native/src/index.ts").includes("native?.nameDownloads?.()"));
  assert.match(read("src/screens/Shell.tsx"), /onLoadStart=\{\(event\) => \{\s*nameDownloads\(\);/);
  const downloads = read(`${dir}/NamedDownloads.kt`);
  assert.ok(downloads.includes("DownloadName.of(url, disposition)"));
  assert.ok(downloads.includes("request.setMimeType(it)"));
  // The app has no storage permission: below Android 10 nothing changes.
  assert.ok(downloads.includes("Build.VERSION.SDK_INT < Build.VERSION_CODES.Q"));
});
