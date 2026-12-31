// The settings of a widget on Android (screens/WidgetConfig.tsx): how many
// one may choose, the search of a long list, and the bar with Cancel and Save.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_PROPERTIES } from "../src/widgets/suite";
import { load, phone, show, stubs } from "./screen";

type Props = Record<string, unknown>;
type Screen = ReturnType<typeof show>;
type Row = Props & { onPress: () => void };

const insets = { top: 24, bottom: 16, left: 0, right: 0 };
let options: Props = {};
let config: Props = {};
let saved: Props[] = [];
stubs["react-native-safe-area-context"] = { SafeAreaProvider: "SafeAreaProvider", useSafeAreaInsets: () => insets };
stubs["/network-changes"] = { networkConnected: async () => true, onNetworkChange: () => () => {} };
stubs["/store"] = { store: { profiles: () => ({ profiles: [{ id: "a", server: "https://work.example", name: "Work" }], active: "a" }) } };
stubs["/native/device-locale"] = { applyDeviceLocale: () => {} };
stubs["/native/suite"] = {
  connection: () => null,
  connectionFor: () => ({ server: "https://work.example", token: "fpd_1" }),
  profileAccent: () => ({ light: "#3b3fd8" }),
  readConfigs: () => ({ configs: { 1: config }, profiles: {} }),
  widgetBinding: () => ({ color: "instance" }),
  saveWidgetConfig: async (_id: number, _kind: string, value: Props) => void saved.push(value),
};
stubs["/widgets/api"] = { call: async () => ({ ok: false }), widgetOptions: async () => ({ ok: true, value: options }) };
stubs["/widgets/widget-config"] = { calendarDetail: (entry: Props) => String(entry.database), configFor: () => config };

const component = (screen: Screen, name: string, title?: string) => screen.elements().find((each) => (each.type as { name?: string }).name === name && (title === undefined || each.props.title === title));
const names = (count: number, name = "Calendar") => Array.from({ length: count }, (_, at) => `${name} ${at + 1}`);
// Ids as the instance's: only those are kept.
const id = (at: number) => `00000000-0000-4000-8000-${String(at).padStart(12, "0")}`;
const calendars = (count: number) => names(count).map((name, at) => ({ pageId: id(at + 1), viewId: "v", name, database: at % 2 ? "Home" : "Office" }));

async function open(widgetName: string) {
  const answers: string[] = [];
  saved = [];
  phone.said = [];
  const { WidgetConfigScreen } = load("../src/screens/WidgetConfig.tsx", "android");
  const outer = show(WidgetConfigScreen, { widgetInfo: { widgetName, widgetId: 1 }, setResult: (answer: string) => void answers.push(answer), renderWidget: () => {} } as Props);
  const content = component(outer, "WidgetConfigContent")!;
  const screen = show(content.type, content.props as Props);
  await screen.settle();
  return { screen, answers };
}
// One of its lists, drawn on its own; `tap` as a finger does (a disabled box
// does nothing), then with what the screen made of it.
function list(screen: Screen, name: "Many" | "Choice", title: string) {
  const now = () => {
    const found = component(screen, name, title);
    assert.ok(found, title);
    return found;
  };
  const drawn = show(now().type, now().props as Props);
  const rows = () => drawn.elements().filter((each) => each.type === "Pressable").map((each) => each.props as Row);
  const parts = (props: Props) => [props.children].flat() as ({ type: unknown; props: Props } | null)[];
  const label = (row: Row) => String(parts(parts(row).find((each) => each && parts(each.props).some((part) => part?.type === "Text"))!.props)[0]!.props.children);
  return {
    drawn,
    rows,
    labels: () => rows().map(label),
    heading: () => {
      const found = drawn.elements().find((each) => each.props.accessibilityRole === "header")!;
      return String(found.props.children);
    },
    search: () => component(drawn, "SearchField")?.props as (Props & { onChangeText: (text: string) => void }) | undefined,
    row: (text: string) => rows().find((each) => label(each) === text)!,
    async tap(text: string) {
      const row = rows().find((each) => label(each) === text);
      assert.ok(row, text);
      if (!row.disabled) row.onPress();
      await screen.settle();
      await drawn.give(now().props as Props);
    },
  };
}
const ticked = (rows: Row[]) => rows.map((row) => (row.accessibilityState as { checked: boolean }).checked);

test("a widget with all it takes: the count beside the title, the other boxes off with the reason, nothing chosen is dropped", async () => {
  options = { modes: [{ id: "page", name: "A page" }], pages: [{ id: id(1), name: "Projects" }], database: { views: [], properties: names(5, "Property").map((name, at) => ({ id: `f${at + 1}`, name })) } };
  config = { mode: "page", pageId: id(1), properties: [] };
  const { screen } = await open("FlowplanPinned");
  const properties = list(screen, "Many", "Properties");
  assert.equal(MAX_PROPERTIES, 3);
  assert.equal(properties.heading(), "Properties (0 of 3)");
  await properties.tap("Property 1");
  await properties.tap("Property 2");
  assert.equal(properties.heading(), "Properties (2 of 3)");
  assert.ok(properties.rows().every((row) => !row.disabled && row.accessibilityHint === undefined));
  await properties.tap("Property 3");
  assert.equal(properties.heading(), "Properties (3 of 3)");
  assert.deepEqual(properties.rows().map((row) => Boolean(row.disabled)), [false, false, false, true, true]);
  assert.deepEqual(properties.rows().map((row) => (row.style as { opacity: number }).opacity < 1), [false, false, false, true, true], "and looks it");
  for (const row of properties.rows().slice(3)) {
    assert.deepEqual(row.accessibilityState, { checked: false, disabled: true });
    assert.equal(row.accessibilityHint, "At most 3. Untick one first.");
  }
  await properties.tap("Property 5");
  assert.deepEqual(ticked(properties.rows()), [true, true, true, false, false]);
  // One unticked: the others are on again.
  await properties.tap("Property 2");
  await properties.tap("Property 5");
  assert.deepEqual(ticked(properties.rows()), [true, false, true, false, true]);
  await screen.press("Save");
  assert.deepEqual(saved.map((each) => each.properties), [["f1", "f3", "f5"]]);
});

test("calendars: none chosen means all; a few need no limit, one that is gone takes no place", async () => {
  options = { calendars: calendars(4), ranges: [] };
  config = { sources: [], range: "today" };
  const few = list((await open("FlowplanAgenda")).screen, "Many", "Calendars");
  assert.equal(few.heading(), "Calendars (All)");
  await few.tap("Calendar 2");
  assert.equal(few.heading(), "Calendars (1)");
  // Ten are taken; one of those is no longer offered.
  options = { calendars: calendars(12), ranges: [] };
  config = { sources: [{ pageId: id(99), viewId: "v" }, ...calendars(9).map(({ pageId, viewId }) => ({ pageId, viewId }))], range: "today" };
  const { screen } = await open("FlowplanAgenda");
  const many = list(screen, "Many", "Calendars");
  assert.equal(many.heading(), "Calendars (9 of 10)");
  await many.tap("Calendar 10");
  assert.equal(many.heading(), "Calendars (10 of 10)");
  await many.tap("Calendar 11");
  assert.deepEqual(ticked(many.rows()), [...Array<boolean>(10).fill(true), false, false]);
  await screen.press("Save");
  assert.deepEqual((saved[0].sources as Props[]).map((source) => source.pageId), Array.from({ length: 10 }, (_, at) => id(at + 1)));
});

test("a long list has the capture sheet's search, a short one none", async () => {
  const { SEARCH_FROM } = load("../src/screens/CaptureProperties.tsx", "android") as { SEARCH_FROM: number };
  assert.ok(SEARCH_FROM >= 8 && SEARCH_FROM <= 10);
  options = { calendars: calendars(SEARCH_FROM - 1), ranges: [] };
  config = { sources: [], range: "today" };
  assert.equal(list((await open("FlowplanAgenda")).screen, "Many", "Calendars").search(), undefined);

  options = { calendars: calendars(12), ranges: [] };
  const many = list((await open("FlowplanAgenda")).screen, "Many", "Calendars");
  assert.equal(many.search()!.label, "Calendars: Search …", "which list it searches");
  const type = async (text: string) => {
    many.search()!.onChangeText(text);
    await many.drawn.settle();
  };
  await type(" calendar 1");
  assert.deepEqual(many.labels(), ["Calendar 1", "Calendar 10", "Calendar 11", "Calendar 12"]);
  await many.tap("Calendar 11");
  // By the line below the name too, and what was chosen stays chosen.
  await type("home");
  assert.equal(many.labels().length, 6);
  assert.equal(many.heading(), "Calendars (1 of 10)");
  await type("nowhere");
  assert.deepEqual(many.labels(), []);
  assert.equal(component(many.drawn, "ListNote")!.props.text, "Nothing found.");
  assert.equal(component(many.drawn, "ListNote")!.props.said, true, "a screen reader hears it");

  // One of many, the same.
  options = { databases: names(12, "Page").map((name, at) => ({ id: id(at + 1), name, space: "General" })) };
  config = {};
  const { screen } = await open("FlowplanCounter");
  const one = list(screen, "Choice", "Database");
  one.search()!.onChangeText("page 12");
  await one.drawn.settle();
  assert.deepEqual(one.labels(), ["Page 12"]);
  const colours = list(screen, "Choice", "Colours");
  assert.equal(colours.search(), undefined);
});

test("Cancel and Save stay in a bar below the lists, above the keyboard and the navigation bar", async () => {
  options = { calendars: calendars(12), ranges: [] };
  config = { sources: [], range: "today" };
  const { screen, answers } = await open("FlowplanAgenda");
  const [outer] = screen.elements();
  const children = (props: Props) => [props.children].flat() as { type: unknown; props: Props }[];
  const bar = children(outer.props).at(-1)!;
  assert.deepEqual(children(outer.props).map((each) => each.type), ["ScrollView", "View"]);
  assert.deepEqual(children(bar.props).map((each) => each.props.title), ["Cancel", "Save"]);
  const room = () => {
    const { paddingTop, paddingBottom } = screen.elements()[0].props.style as { paddingTop: number; paddingBottom: number };
    return [paddingTop, paddingBottom];
  };
  assert.deepEqual(room(), [insets.top, insets.bottom]);
  // The keyboard's height is counted from above the navigation bar.
  phone.showKeyboard(300);
  await screen.settle();
  assert.deepEqual(room(), [insets.top, 300 + insets.bottom]);
  phone.showKeyboard(0);
  await screen.settle();
  assert.deepEqual(room(), [insets.top, insets.bottom]);
  // The search one types in goes to the top of what is left above them.
  const scrolled: unknown[] = [];
  const { ref, children: lists } = screen.find("ScrollView") as { ref: { current: unknown }; children: { props: { value: { reveal: (field: unknown) => void }; children: { props: { ref: { current: unknown } } } } } };
  ref.current = { scrollTo: (to: unknown) => void scrolled.push(to) };
  lists.props.children.props.ref.current = "lists";
  lists.props.value.reveal({ measureLayout: (within: unknown, done: (x: number, y: number) => void) => void (within === "lists" && done(0, 300)) });
  assert.deepEqual(scrolled, [{ y: 292 }]);
  // A box or the bar works at the first touch while one searches.
  assert.equal(screen.find("ScrollView").keyboardShouldPersistTaps, "handled");
  await screen.press("Cancel");
  await screen.press("Save");
  assert.deepEqual(answers, ["cancel", "ok"]);
});
