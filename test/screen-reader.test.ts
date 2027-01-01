import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { load, phone, show, stubs } from "./screen";

// What VoiceOver and TalkBack say on the app's own screens, and whether a
// finger finds the small buttons (at least 44 pt).
const read = (path: string) => readFileSync(join(import.meta.dirname, "..", path), "utf8");
type Screen = ReturnType<typeof show>;
type Props = Record<string, unknown>;

const PROFILES = {
  profiles: [
    { id: "a", server: "https://work.example", name: "Work" },
    { id: "b", server: "https://home.example", name: "Home" },
  ],
  active: "a",
};
Object.assign(stubs["react-native"], {
  Animated: { View: "Animated.View", Value: class {} },
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
});
stubs["react-native-safe-area-context"] = { SafeAreaProvider: "SafeAreaProvider", useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
stubs["/store"] = { store: { profiles: () => PROFILES, customHeaders: () => [], instanceAccent: () => null, deviceTokenOf: () => "fpd_1" } };
// The instance's answer to the address typed.
const check = { run: async () => {} };
stubs["/certs/review"] = { CertificateRefused: class extends Error {}, checkServerTrusting: () => check.run() };
stubs["/native/watch"] = {
  connectProfileWatch: async () => ({ ok: false, reason: "signedOut" }),
  onWatchState: () => ({ remove: () => {} }),
  profileWatchStatus: async (id: string) => (id === "a" ? "paired" : "none"),
  watchAvailable: () => true,
  watchInfo: () => null,
};
stubs["/native/device-locale"] = { applyDeviceLocale: () => {} };
stubs["/native/suite"] = { connectionFor: () => ({ server: "https://work.example", token: "fpd_1" }), profileAccent: () => ({ light: "#3b3fd8" }), readConfigs: () => ({}), widgetBinding: () => ({ color: "instance" }), saveWidgetConfig: async () => {} };
stubs["/widgets/api"] = { widgetOptions: async () => ({ ok: true, value: { sources: [], filters: [] } }) };

const named = (screen: Screen, name: string) => screen.elements().filter((each) => (each.type as { name?: string }).name === name);
const part = (screen: Screen, name: string, at = 0) => {
  const found = named(screen, name)[at];
  assert.ok(found, name);
  return show(found.type, found.props as Props);
};
const titles = (screen: Screen) =>
  screen
    .elements()
    .filter((each) => each.props.accessibilityRole === "header")
    .map((each) => each.props.children);
const style = (props: Props) =>
  Object.assign({}, ...[typeof props.style === "function" ? props.style({ pressed: false }) : props.style].flat(3).filter(Boolean)) as { minHeight?: number; minWidth?: number };
// The button around this text.
const around = (screen: Screen, text: string) => {
  const found = screen.elements().find((each) => each.type === "Pressable" && (each.props.children as { props?: Props } | null)?.props?.children === text);
  assert.ok(found, text);
  return found.props;
};
// Also in width: "Done" is two characters in Chinese.
const finger = (props: Props) => assert.ok(style(props).minHeight! >= 44 && style(props).minWidth! >= 44);

const setup = (props: Props = {}) => {
  phone.said = [];
  const { Setup } = load("../src/screens/Setup.tsx");
  return show(Setup, { profiles: { profiles: [], active: null }, suggested: null, onConnect: () => {}, onSwitch: () => {}, ...props } as Props);
};

test("setup: both fields have a name on iOS too, and what is wrong is said when it appears", async () => {
  const screen = setup();
  await screen.type("Profile name (optional)", "Work");
  await screen.type("Instance address", "no address");
  assert.deepEqual(phone.said, []);
  await screen.press("Connect");
  assert.equal(phone.said.length, 1);
  assert.ok(screen.texts().includes(phone.said[0]), "the message below the field");
  await screen.press("Connect");
  assert.deepEqual(phone.said, [phone.said[0], phone.said[0]], "said again with the next try");
  await screen.type("Instance address", "http://192.168.1.4:3000");
  assert.match(phone.said[2], /^Connection without encryption\. Passwords/);
});

test("setup: opened to add a profile it is called that, opened to switch as before", () => {
  assert.deepEqual(titles(setup({ profiles: PROFILES, add: true })), ["Add profile"]);
  assert.deepEqual(titles(setup({ profiles: PROFILES })), ["Switch profile", "Add profile"]);
  // Every way that says "Add profile" says so; "Switch profile" does not.
  const app = read("src/App.tsx");
  assert.match(app, /onAdd=\{\(\) => closeSwitcher\(addingProfile\)\}/);
  assert.equal(app.match(/addingProfile(\(\)|\))/g)?.length, 4);
  assert.match(app, /add=\{adding\}/);
});

test("setup: Add profile in the settings or the switcher shows only the form, Cancel at the top left; any other way the profiles too", async () => {
  let left = 0;
  const onCancel = () => void left++;
  const listed = (screen: Screen) => named(screen, "ProfileList").length === 1 && screen.texts().includes("Your profiles");
  const cancelBelow = (screen: Screen) => screen.elements().some((each) => each.props.title === "Cancel");
  const form = setup({ profiles: PROFILES, add: true, onCancel });
  assert.ok(!listed(form) && !cancelBelow(form));
  const [out, title] = form.header().filter((each) => each.type === "Pressable" || each.props.accessibilityRole === "header");
  assert.deepEqual([out.props.accessibilityLabel, title.props.children], ["Cancel", "Add profile"]);
  assert.deepEqual(titles(form), []);
  assert.deepEqual(form.elements().filter((each) => each.type === "TextInput").map((each) => each.props.accessibilityLabel), ["Instance address", "Profile name (optional)"]);
  assert.ok(form.button("Add"));
  await form.press("Cancel");
  assert.equal(left, 1);
  // To switch, and a link that asks for an instance (its address is there).
  for (const props of [{}, { add: true, prefill: "https://club.example" }]) {
    const screen = setup({ profiles: PROFILES, onCancel, ...props });
    assert.ok(listed(screen) && cancelBelow(screen));
    assert.deepEqual(screen.header(), []);
  }
  assert.match(read("src/App.tsx"), /setPrefill\(target\.origin\);\s*setSettings\(false\);\s*addingProfile\(\);/);
});

test("setup: an address that is being changed keeps its form when one is to be added", async () => {
  // From another window, while this one changes the address never signed in.
  const screen = setup({ profiles: PROFILES, onCancel: () => {}, unsigned: PROFILES.profiles[0], onReplace: () => {}, onRemove: () => {} });
  await screen.press("Change address");
  await screen.give({ add: true } as Props);
  assert.deepEqual([titles(screen), screen.header()], [["Change address"], []]);
  assert.ok(screen.button("Save"));
  await screen.press("Cancel");
  assert.equal(screen.header().find((each) => each.props.accessibilityRole === "header")?.props.children, "Add profile");
});

test("setup: Cancel while the address is checked adds nothing, and says nothing afterwards", async () => {
  for (const answer of ["fine", "wrong"] as const) {
    let checked = () => {};
    check.run = () => new Promise<void>((resolve, reject) => (checked = () => (answer === "fine" ? resolve() : reject(new Error("offline")))));
    const added: unknown[] = [];
    const screen = setup({ profiles: PROFILES, add: true, onCancel: () => {}, onConnect: (server: string) => void added.push(server) });
    await screen.type("Instance address", "https://club.example");
    await screen.press("Add");
    await screen.press("Cancel");
    screen.leave();
    checked();
    await screen.settle();
    assert.deepEqual([added, phone.said], [[], []], answer);
  }
  check.run = async () => {};
});

test("setup: a header that is refused is said, its button and Advanced are named without their signs", async () => {
  const screen = setup();
  const advanced = () => screen.elements().find((each) => each.props.accessibilityLabel === "Advanced")!.props;
  assert.ok(style(advanced()).minHeight! >= 44);
  (advanced().onPress as () => void)();
  await screen.settle();
  const { HeadersEditor } = load("../src/screens/Headers.tsx");
  phone.said = [];
  const rows = [
    { key: 1, name: "Host", value: "x" },
    { key: 2, name: "X-Token", value: "" },
  ];
  const editor = show(HeadersEditor, { rows, problems: ["nameReserved", "valueEmpty"], onChange: () => {} } as Props);
  assert.equal(phone.said.length, 1);
  for (const row of rows) assert.ok(phone.said[0].includes(row.name));
  await editor.give({ rows: [...rows] } as Props);
  assert.equal(phone.said.length, 1, "not while nothing was checked");
  await editor.give({ problems: ["nameReserved", "valueEmpty"] } as Props);
  assert.equal(phone.said.length, 2);
  assert.equal((editor.button("+ Add header") as Props).accessibilityLabel, "Add header");
  finger(around(editor, "Remove"));
});

test("profiles: Done and Save are as large as a finger needs", async () => {
  const { ProfileSwitcher } = load("../src/screens/ProfileSwitcher.tsx");
  const switcher = show(ProfileSwitcher, { visible: true, profiles: PROFILES, onSwitch: () => {}, onRemove: () => {}, onAdd: () => {}, onManage: () => {}, onClose: () => {}, onDismiss: () => {} } as Props);
  finger(switcher.button("Done") as Props);
  const { ProfileList } = load("../src/screens/Profiles.tsx");
  const profiles = show(ProfileList, { ...PROFILES, onSwitch: () => {}, onRename: () => {} } as Props);
  (profiles.elements().find((each) => each.props.accessibilityLabel === "Rename: Work")!.props.onPress as () => void)();
  await profiles.settle();
  finger(around(profiles, "Save"));
});

test("the watch's buttons say whose they are, and why connecting failed is said", async () => {
  const { WatchSection } = load("../src/screens/WatchSettings.tsx");
  const screen = show(WatchSection, { profiles: PROFILES, visible: true } as Props);
  await screen.settle();
  assert.deepEqual(
    screen.elements().filter((each) => each.props.title).map((each) => each.props.accessibilityLabel),
    ["Disconnect: Work", "Connect: Home"],
  );
  await screen.press("Connect");
  phone.said = [];
  const note = part(screen, "Foot");
  assert.equal(phone.said.length, 1);
  assert.deepEqual(note.texts(), phone.said);
});

test("a widget's settings: titles are headings, fewer and more say of what, signs are not read", async () => {
  const { WidgetConfigScreen } = load("../src/screens/WidgetConfig.tsx", "android");
  const screen = part(show(WidgetConfigScreen, { widgetInfo: { widgetName: "FlowplanTaskList", widgetId: 1 }, setResult: () => {} } as Props), "WidgetConfigContent");
  await screen.settle();
  const colours = part(screen, "Choice", 1);
  assert.deepEqual(titles(colours), ["Colours"]);
  const signs = colours.elements().filter((each) => each.props.children === "✓");
  assert.deepEqual(signs.map((each) => each.props["aria-hidden"]), [true]);
  const count = part(screen, "Count");
  assert.deepEqual([count.button("−"), count.button("+")].map((button) => (button as Props).accessibilityLabel), ["Number of items: Fewer", "Number of items: More"]);
});

test("Android's app lock is not explained with Apple's words", () => {
  assert.match(read("src/screens/Settings.tsx"), /t\(Platform\.OS === "android" \? "biometricsAndroid" : "biometrics"\)/);
  for (const lang of ["de", "en", "es", "fr", "hi", "pl", "pt", "pt-BR", "ru", "zh", "zh-Hant"])
    assert.doesNotMatch((JSON.parse(read(`locales/ui/${lang}.json`)) as Record<string, string>).biometricsAndroid, /Face ID|Touch ID/, lang);
});

const light = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
// Each pair of palette colours at least this far apart, light and dark.
const apart = (least: number, pairs: string[][]) => {
  const seen: string[] = [];
  for (const mode of ["light", "dark"] as const) {
    phone.scheme = mode;
    const { usePalette } = load("../src/ui.tsx") as { usePalette: () => Record<string, string> };
    let p: Record<string, string> = {};
    show(() => void (p = usePalette()), {});
    seen.push(p.background);
    for (const [one, on] of pairs) assert.ok(contrast(p[one], p[on]) >= least, `${mode}: ${one} on ${on} ${contrast(p[one], p[on]).toFixed(2)}`);
  }
  phone.scheme = "light";
  assert.deepEqual(seen, ["#fcfbf8", "#16151b"]);
};

test("what stands on the brand and on red is readable, light and dark", () => {
  apart(4.5, [["onBrand", "brand"], ["onError", "error"], ["error", "background"], ["muted", "background"]]);
  assert.match(read("src/screens/Profiles.tsx"), /swipeStyles\.actionText, \{ color: p\.onError \}/);
});

test("an empty text field is seen: its border stands out from the background and from a card", async () => {
  apart(3, [["fieldLine", "background"], ["fieldLine", "card"]]);
  // Every field of the app has it, or red with an error, or the brand while one renames.
  const borders = readdirSync(join(import.meta.dirname, "../src/screens")).flatMap((file) => [...read(`src/screens/${file}`).matchAll(/styles\.input\b[^\n]*borderColor: ([^,}]+?) *[,}]/g)].map((found) => found[1]));
  assert.ok(borders.length >= 9);
  for (const border of borders) assert.match(border, /^(((error|problem) \? p\.error : )?p\.fieldLine|p\.brand)$/);
  // Cards keep the quiet line.
  const screen = setup();
  await screen.type("Instance address", "http://192.168.1.4:3000");
  const border = (type: string) => screen.elements().filter((each) => each.type === type).map((each) => (style(each.props) as { borderColor?: string }).borderColor).filter(Boolean);
  assert.deepEqual(border("TextInput"), ["#8f8b82", "#8f8b82"]);
  assert.deepEqual(border("View"), ["#e4e0d6"]);
});

// ---- The native parts, read as text ----

test("the share sheet of the iPhone says its messages and what was saved, and stays until it is said", () => {
  const share = read("plugins/capture/ShareView.swift");
  assert.match(share, /var message = "" \{ didSet \{ announce\(message\) \} \}/);
  assert.match(share, /var notice = "" \{ didSet \{ announce\(notice\) \} \}/);
  assert.match(share, /announce\(savedText\)[\s\S]{0,120}isVoiceOverRunning \? 3_000_000_000 : 900_000_000\)\s+finish\(true\)/);
  assert.match(share, /if shown\.isEmpty \{\s+Text\(FPSStrings\.t\("nothingFound"\)\)/);
});

test("Apple TV: the answer to a room's button is said, the chosen camera is marked", () => {
  assert.match(read("tvos/App/RoomView.swift"), /\.onChange\(of: feedback\?\.text\)[\s\S]{0,120}UIAccessibility\.post\(notification: \.announcement/);
  assert.match(read("tvos/App/Call/CallScreen.swift"), /\.accessibilityAddTraits\(camera == monitor\.camera \? \.isSelected : \[\]\)/);
});

test("the watch: the mood, a habit, quick actions and the profile say their name and state", () => {
  const more = read("plugins/watch/app/WatchMoreViews.swift");
  assert.match(more, /\.accessibilityAddTraits\(mood == value \? \.isSelected : \[\]\)/);
  assert.match(more, /\.accessibilityValue\(habit\.done == true \? L\("Done"\) : L\("Open"\)\)/);
  // "Coffee · Today, −1" with the number, not a bare minus.
  for (const step of ["−1", "+1"]) assert.ok(more.includes(`.accessibilityLabel(name + ", ${step}")\n            .accessibilityValue(Self.number(item.value))`), step);
  assert.match(more, /\.disabled\(!editable\)\s+\.accessibilityLabel\(name\)/);
  assert.match(more, /\.accessibilityAddTraits\(Self\.text\(item\.value\) == option \? \.isSelected : \[\]\)/);
  assert.match(read("plugins/watch/app/FlowplanWatchApp.swift"), /\.accessibilityAddTraits\(profile\.id == model\.profileId \? \.isSelected : \[\]\)/);
});
