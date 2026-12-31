// Android: the settings of one configurable widget (opened when it is added
// and from "Configure" on the home screen; react-native-android-widget's
// configuration activity). First the widget's profile (none: the active one)
// and colours, then what it shows – the options come from that profile's
// instance (GET /api/mobile/widgets/options, with that profile's device
// token); the widget works with its defaults even when nothing is chosen.
// When the instance cannot be asked, the screen says so with "Try again"
// instead of showing empty lists (flowplan#1147). Cancel and Save stay in
// sight below the lists, long ones have the capture sheet's search.
import { useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { Pressable, ScrollView, Switch, Text, View } from "react-native";
import type { WidgetConfigurationScreenProps } from "react-native-android-widget";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { sheetPadding } from "../safe-areas";
import { t } from "../i18n";
import { applyDeviceLocale } from "../native/device-locale";
import { connectionFor, readConfigs, saveWidgetConfig, widgetBinding } from "../native/suite";
import { store } from "../store";
import { widgetOptions } from "../widgets/api";
import { CAPTURE_BUTTONS, kindOfWidget, LIVE_METRICS, MAX_PROPERTIES, MAX_STUDY_DECKS, normalizeConfig, STATUS_SHOW, widgetProfileId, WIDGET_COLORS, type ServerKind, type WidgetColor } from "../widgets/suite";
import { profileAccent } from "../native/suite";
import { calendarDetail, configFor } from "../widgets/widget-config";
import { Button, ListNote, styles, useAndroidKeyboard, usePalette } from "../ui";
import { Reveal, SEARCH_FROM, SearchField } from "./CaptureProperties";

type Json = Record<string, unknown>;
// dot: a colour shown in front (a profile's).
type Item = { value: string; label: string; detail?: string; dot?: string };
const list = (value: unknown) => (Array.isArray(value) ? (value as Json[]) : []);
const str = (value: unknown) => (typeof value === "string" ? value : "");

// A page of an options answer; protected ones show their state.
const pageItem = (page: Json): Item => ({
  value: str(page.id),
  label: page.encrypted ? `🔒 ${t("widgetEncryptedShort")}` : page.locked ? `🔒 ${t("widgetLockedShort")}` : str(page.name),
  detail: [str(page.space), str(page.workspace)].filter(Boolean).join(" · "),
});
const named = (entries: unknown): Item[] => list(entries).map((e) => ({ value: String(e.id), label: str(e.name) }));

// "On this day": the years back to choose from (flowplan#1158).
const ON_THIS_DAY_CHOICES = [1, 2, 3, 5, 10] as const;

// Above a long list a search: its field, what it finds, and a line when that
// is nothing. A short list is shown as it is.
function useSearch(title: string, items: Item[]) {
  const [query, setQuery] = useState("");
  const long = items.length >= SEARCH_FROM;
  const words = long ? query.trim().toLowerCase() : "";
  const shown = words ? items.filter((item) => `${item.label} ${item.detail ?? ""}`.toLowerCase().includes(words)) : items;
  return {
    shown,
    search: long ? <SearchField value={query} onChangeText={setQuery} label={`${title}: ${t("captureSearch")}`} hits={shown.length} /> : null,
    nothing: shown.length ? null : <ListNote said text={t("captureNothingFound")} />,
  };
}

function Choice({ title, items, value, onChange }: { title: string; items: Item[]; value: string; onChange: (value: string) => void }) {
  const p = usePalette();
  const { shown, search, nothing } = useSearch(title, items);
  if (!items.length) return null;
  return (
    <View>
      <Text accessibilityRole="header" style={[styles.label, { color: p.muted }]}>
        {title}
      </Text>
      {search}
      {nothing}
      <View style={{ backgroundColor: p.card, borderRadius: 12, overflow: "hidden" }}>
        {shown.map((item, index) => (
          <Pressable
            key={item.value || index}
            accessibilityRole="radio"
            accessibilityState={{ checked: item.value === value }}
            onPress={() => onChange(item.value)}
            style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 14, paddingVertical: 12, borderTopWidth: index ? 1 : 0, borderColor: p.line }}
          >
            {item.dot ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: item.dot, marginRight: 10 }} /> : null}
            <View style={{ flex: 1 }}>
              <Text style={[styles.text, { color: p.text }]} numberOfLines={1}>
                {item.label}
              </Text>
              {item.detail ? (
                <Text style={[styles.small, { color: p.muted }]} numberOfLines={1}>
                  {item.detail}
                </Text>
              ) : null}
            </View>
            {item.value === value ? <Text aria-hidden style={{ color: p.brand, fontSize: 18 }}>✓</Text> : null}
          </Pressable>
        ))}
      </View>
    </View>
  );
}

// `max`: how many a widget takes; with that many chosen the other boxes are
// off. `none`: what choosing none means ("All").
function Many({ title, items, values, max, none, onChange }: { title: string; items: Item[]; values: string[]; max?: number; none?: string; onChange: (values: string[]) => void }) {
  const p = usePalette();
  const { shown, search, nothing } = useSearch(title, items);
  if (!items.length) return null;
  // One that is no longer offered (a calendar that is gone) could not be
  // unticked, so it takes no place.
  const offered = (value: string) => items.some((item) => item.value === value);
  const chosen = values.filter(offered);
  const gone = values.filter((value) => !offered(value));
  const full = max !== undefined && chosen.length >= max;
  const count = none && !values.length ? none : max !== undefined && items.length >= max ? t("configChosen", { count: chosen.length, max }) : none ? String(chosen.length) : "";
  return (
    <View>
      <Text accessibilityRole="header" style={[styles.label, { color: p.muted }]}>
        {count ? `${title} (${count})` : title}
      </Text>
      {search}
      {nothing}
      <View style={{ backgroundColor: p.card, borderRadius: 12, overflow: "hidden" }}>
        {shown.map((item, index) => {
          const on = values.includes(item.value);
          const off = full && !on;
          return (
            <Pressable
              key={item.value}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on, disabled: off }}
              accessibilityHint={off ? t("configFull", { max }) : undefined}
              disabled={off}
              onPress={() => onChange(on ? values.filter((v) => v !== item.value) : [...gone, ...chosen, item.value].slice(-(max ?? 99)))}
              style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 14, paddingVertical: 12, borderTopWidth: index ? 1 : 0, borderColor: p.line, opacity: off ? 0.5 : 1 }}
            >
              <View style={{ flex: 1 }}>
                <Text style={[styles.text, { color: p.text }]} numberOfLines={1}>
                  {item.label}
                </Text>
                {item.detail ? (
                  <Text style={[styles.small, { color: p.muted }]} numberOfLines={1}>
                    {item.detail}
                  </Text>
                ) : null}
              </View>
              <Text aria-hidden style={{ color: on ? p.brand : p.muted, fontSize: 18 }}>{on ? "☑" : "☐"}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function Toggle({ title, value, onChange }: { title: string; value: boolean; onChange: (value: boolean) => void }) {
  const p = usePalette();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", marginTop: 22 }}>
      <Text style={[styles.text, { color: p.text, flex: 1 }]}>{title}</Text>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: p.brand }} accessibilityLabel={title} />
    </View>
  );
}

function Count({ title, value, min, max, onChange }: { title: string; value: number; min: number; max: number; onChange: (value: number) => void }) {
  const p = usePalette();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", marginTop: 22 }}>
      <Text style={[styles.text, { color: p.text, flex: 1 }]}>{title}</Text>
      <Button title="−" accessibilityLabel={`${title}: ${t("configFewer")}`} kind="secondary" disabled={value <= min} onPress={() => onChange(value - 1)} style={{ minWidth: 48 }} />
      <Text style={[styles.text, { color: p.text, width: 40, textAlign: "center" }]} accessibilityLiveRegion="polite">
        {value}
      </Text>
      <Button title="+" accessibilityLabel={`${title}: ${t("configMore")}`} kind="secondary" disabled={value >= max} onPress={() => onChange(value + 1)} style={{ minWidth: 48 }} />
    </View>
  );
}

// Its own activity, edge to edge like the app (Android 15): clear of the
// status bar, the camera cutout and the navigation bar (#1041 in Flowplan).
export function WidgetConfigScreen(props: WidgetConfigurationScreenProps) {
  return (
    <SafeAreaProvider>
      <WidgetConfigContent {...props} />
    </SafeAreaProvider>
  );
}

function WidgetConfigContent({ widgetInfo, setResult }: WidgetConfigurationScreenProps) {
  applyDeviceLocale();
  const p = usePalette();
  const pad = sheetPadding({ platform: "android", insets: useSafeAreaInsets(), keyboard: useAndroidKeyboard() });
  // A search moves to the top of the lists, its hits below it stay in sight.
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const content = useRef<ComponentRef<typeof View>>(null);
  const inLists = useMemo(
    () => ({
      reveal: (view: ComponentRef<typeof View>) => {
        if (content.current) view.measureLayout(content.current, (_x, y) => scroll.current?.scrollTo({ y: Math.max(0, y - 8) }));
      },
      searching: () => {},
    }),
    [],
  );
  const kind = kindOfWidget(widgetInfo.widgetName);
  const profiles = store.profiles();
  const [binding] = useState(() => widgetBinding(widgetInfo.widgetId));
  // "": the active profile, whichever it is.
  const [chosenProfile, setChosenProfile] = useState(binding.profile ?? "");
  const [color, setColor] = useState<WidgetColor>(binding.color);
  const profile = widgetProfileId(profiles, chosenProfile || null);
  const target = connectionFor(profile);
  const [config, setConfigState] = useState<Json>(() => (kind ? (configFor(readConfigs(), profile, widgetInfo.widgetId, kind) as unknown as Json) : {}));
  const [options, setOptions] = useState<Json | null>(null);
  const [database, setDatabase] = useState<Json | null>(null);
  const [busy, setBusy] = useState(false);
  // The options could not be loaded (no answer, or an error of the
  // instance): said, with "Try again" (attempt starts the requests again).
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const failure = (answer: { ok: false; status?: number; error?: string } | { ok: false; signedOut: true }) =>
    setFailed("signedOut" in answer ? t("widgetSignIn") : answer.status ? `${t("configLoadFailed")} (HTTP ${answer.status}${answer.error ? `: ${answer.error.slice(0, 80)}` : ""})` : t("configLoadFailed"));
  const set = (patch: Json) => setConfigState((current) => ({ ...current, ...patch }));
  // The database whose views and properties are offered.
  const pageId = str(config.pageId);
  // "Key figure" of a database takes the counter's options, "My day" the
  // calendars of "Today" (and the habit databases of the journal, below).
  const figureDatabase = kind === "metric" && config.source === "database";
  // The inbox and the instance's state have nothing to choose from the
  // instance.
  // Neither have the cockpit, chats, on this day and progress (flowplan#1158);
  // the next call takes the calendars of "Today".
  const optionKind = (
    ["inbox", "status", "cockpit", "chat", "onthisday", "progress"].includes(kind ?? "") ? null : kind === "myday" ? "calendar" : kind === "call" ? "calendar" : kind === "time" ? "time" : figureDatabase ? "counter" : kind
  ) as ServerKind | null;
  const needsDatabase = (kind === "tasks" && config.source === "view") || (kind === "pinned" && config.mode === "page") || kind === "counter" || figureDatabase;

  // Another profile: its settings for this widget, its instance's options.
  useEffect(() => {
    if (!kind) return;
    setConfigState(configFor(readConfigs(), profile, widgetInfo.widgetId, kind) as unknown as Json);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, profile]);
  // Its options (again when "Key figure" changes its source).
  useEffect(() => {
    if (!kind) return;
    setOptions(null);
    setFailed(null);
    if (!target) return;
    if (!optionKind) return setOptions({});
    void widgetOptions(target, optionKind).then((answer) => {
      if (answer.ok) return setOptions(answer.value);
      failure(answer);
      setOptions({});
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, profile, optionKind, attempt]);
  // "My day": the habit databases, from the journal's options.
  const [habitOptions, setHabitOptions] = useState<Json[]>([]);
  useEffect(() => {
    setHabitOptions([]);
    if (kind !== "myday" || !target) return;
    void widgetOptions(target, "journal").then((answer) => (answer.ok ? setHabitOptions(list(answer.value.habits)) : failure(answer)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, profile, attempt]);
  useEffect(() => {
    setDatabase(null);
    if (!kind || !target || !pageId || !needsDatabase || !optionKind) return;
    void widgetOptions(target, optionKind, pageId).then((answer) => (answer.ok ? setDatabase((answer.value.database as Json) ?? null) : failure(answer)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, pageId, needsDatabase, profile, attempt]);
  const dashboardId = str(config.dashboardId);
  // The records of the chosen database (deadline: ?kind=deadline&pageId=…).
  const [records, setRecords] = useState<Json[]>([]);
  const deadlineDatabase = kind === "deadline" && !config.taskKey ? pageId : "";
  useEffect(() => {
    setRecords([]);
    if (!target || !deadlineDatabase) return;
    void widgetOptions(target, "deadline", deadlineDatabase).then((answer) => (answer.ok ? setRecords(list(answer.value.records)) : failure(answer)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deadlineDatabase, profile, attempt]);

  const views = useMemo(() => [{ value: "", label: t("configAllRecords") }, ...named(database?.views)], [database]);
  const properties = useMemo(() => list(database?.properties), [database]);

  useEffect(() => {
    if (!kind) setResult("cancel");
  }, [kind, setResult]);
  if (!kind) return <View />;

  const save = async () => {
    setBusy(true);
    await saveWidgetConfig(widgetInfo.widgetName, widgetInfo.widgetId, normalizeConfig(kind, config), { profile: chosenProfile || undefined, color });
    setBusy(false);
    setResult("ok");
  };

  const o = options ?? {};
  let fields: ReactNode = null;
  switch (kind) {
    case "capture":
      fields = (
        <>
          <Choice title={t("configTarget")} items={[{ value: "", label: t("configDefault") }, ...list(o.targets).map(pageItem)]} value={str(config.targetId)} onChange={(v) => set({ targetId: v || undefined })} />
          <Many
            title={t("configButtons")}
            items={CAPTURE_BUTTONS.map((b) => ({ value: b, label: t(({ note: "captureNote", task: "captureTask", voice: "captureVoice", photo: "capturePhoto" } as const)[b]) }))}
            values={(config.buttons as string[]) ?? []}
            onChange={(buttons) => set({ buttons })}
          />
        </>
      );
      break;
    case "tasks":
      fields = (
        <>
          <Choice title={t("configSource")} items={named(o.sources)} value={str(config.source)} onChange={(v) => set({ source: v, pageId: undefined, viewId: undefined })} />
          {config.source === "view" ? <Choice title={t("configDatabase")} items={list(o.databases).map(pageItem)} value={pageId} onChange={(v) => set({ pageId: v, viewId: undefined })} /> : null}
          {config.source === "view" && database ? <Choice title={t("configView")} items={views} value={str(config.viewId)} onChange={(v) => set({ viewId: v || undefined })} /> : null}
          {config.source === "page" ? <Choice title={t("configPage")} items={list(o.pages).map(pageItem)} value={pageId} onChange={(v) => set({ pageId: v })} /> : null}
          <Choice title={t("configFilter")} items={named(o.filters)} value={str(config.filter)} onChange={(v) => set({ filter: v })} />
          <Toggle title={t("configShowDetails")} value={config.details !== false} onChange={(on) => set({ details: on ? undefined : false })} />
          <Count title={t("configCount")} value={Number(config.max) || 10} min={1} max={10} onChange={(max) => set({ max })} />
        </>
      );
      break;
    case "calendar":
    case "myday": {
      const calendars = list(o.calendars).map((c) => ({ value: `${str(c.pageId)}|${str(c.viewId)}`, label: str(c.name), detail: calendarDetail(c) }));
      const chosen = list(config.sources).map((s) => `${str(s.pageId)}|${str(s.viewId)}`);
      fields = (
        <>
          <Many
            title={t("configCalendars")}
            none={t("configAll")}
            items={calendars}
            values={chosen}
            max={10}
            onChange={(values) => set({ sources: values.map((v) => ({ pageId: v.split("|")[0], viewId: v.split("|")[1] || undefined })) })}
          />
          {kind === "myday" ? (
            // Today only, the tasks are my tasks: besides the calendars only
            // the habits (none: no habits row).
            <Choice title={t("configHabits")} items={[{ value: "", label: t("configNone") }, ...named(habitOptions)]} value={str(config.habitsId)} onChange={(v) => set({ habitsId: v || undefined })} />
          ) : (
            <>
              <Choice title={t("configRange")} items={named(o.ranges)} value={str(config.range)} onChange={(v) => set({ range: v })} />
              <Toggle title={t("configShowTasks")} value={config.tasks !== false} onChange={(tasks) => set({ tasks })} />
            </>
          )}
        </>
      );
      break;
    }
    case "pinned":
      fields = (
        <>
          <Choice
            title={t("configShow")}
            // "Recently opened" is the app's (the continue-reading answer).
            items={[...named(o.modes).filter((m) => m.value !== "recent"), { value: "recent", label: t("readingRecent") }]}
            value={str(config.mode)}
            onChange={(v) => set({ mode: v, pageId: undefined, viewId: undefined, properties: [] })}
          />
          {config.mode === "page" ? <Choice title={t("configPage")} items={list(o.pages).map(pageItem)} value={pageId} onChange={(v) => set({ pageId: v, viewId: undefined, properties: [] })} /> : null}
          {config.mode === "page" && database ? <Choice title={t("configView")} items={views} value={str(config.viewId)} onChange={(v) => set({ viewId: v || undefined })} /> : null}
          {config.mode === "page" && database ? (
            <Many title={t("configProperties")} items={named(properties)} values={(config.properties as string[]) ?? []} max={MAX_PROPERTIES} onChange={(values) => set({ properties: values })} />
          ) : null}
          {config.mode === "page" ? <Text style={[styles.small, { color: p.muted, marginTop: 8 }]}>{t("configPinnedViewHint")}</Text> : null}
          <Count title={t("configCount")} value={Number(config.max) || 10} min={1} max={10} onChange={(max) => set({ max })} />
        </>
      );
      break;
    case "counter":
    case "metric": {
      const groupField = properties.find((f) => f.id === config.groupFieldId);
      const groupValues: Item[] =
        groupField?.type === "checkbox"
          ? [
              { value: "true", label: t("configChecked") },
              { value: "false", label: t("configUnchecked") },
            ]
          : list(groupField?.values).map((v) => ({ value: str(v.value ?? v.name ?? v), label: str(v.name ?? v.value ?? v) }));
      // "Key figure": a dashboard's tile, or a database's number.
      const source = (
        <Choice
          title={t("configSource")}
          items={[
            { value: "dashboard", label: t("configDashboard") },
            { value: "database", label: t("configDatabase") },
          ]}
          value={str(config.source) || "dashboard"}
          onChange={(v) => set({ source: v, pageId: undefined, dashboardId: undefined, widgetId: undefined, viewId: undefined, fieldId: undefined, groupFieldId: undefined, groupValue: undefined })}
        />
      );
      if (kind === "metric" && !figureDatabase) {
        fields = (
          <>
            {source}
            <Choice title={t("configDashboard")} items={list(o.dashboards).map(pageItem)} value={dashboardId} onChange={(v) => set({ dashboardId: v, widgetId: undefined })} />
            {dashboardId ? (
              <Choice
                title={t("configFigure")}
                items={named(list(o.dashboards).find((d) => str(d.id) === dashboardId)?.widgets)}
                value={str(config.widgetId)}
                onChange={(v) => set({ widgetId: v })}
              />
            ) : null}
          </>
        );
        break;
      }
      fields = (
        <>
          {kind === "metric" ? source : null}
          <Choice title={t("configDatabase")} items={list(o.databases).map(pageItem)} value={pageId} onChange={(v) => set({ pageId: v, viewId: undefined, fieldId: undefined, groupFieldId: undefined, groupValue: undefined })} />
          {database ? <Choice title={t("configView")} items={views} value={str(config.viewId)} onChange={(v) => set({ viewId: v || undefined })} /> : null}
          <Choice title={t("configValue")} items={named(o.aggregates)} value={str(config.aggregate)} onChange={(v) => set({ aggregate: v })} />
          {config.aggregate !== "count" && database ? (
            <Choice title={t("configNumberField")} items={named(properties.filter((f) => f.type === "number"))} value={str(config.fieldId)} onChange={(v) => set({ fieldId: v })} />
          ) : null}
          {database ? (
            <Choice
              title={t("configGroup")}
              items={[{ value: "", label: t("configNone") }, ...named(properties.filter((f) => f.type === "checkbox" || Array.isArray(f.values)))]}
              value={str(config.groupFieldId)}
              onChange={(v) => set({ groupFieldId: v || undefined, groupValue: undefined })}
            />
          ) : null}
          {groupField ? <Choice title={t("configGroupValue")} items={groupValues} value={str(config.groupValue)} onChange={(v) => set({ groupValue: v })} /> : null}
          {kind === "counter" ? <Toggle title={t("configHistory")} value={config.history !== false} onChange={(history) => set({ history })} /> : null}
        </>
      );
      break;
    }
    case "journal":
      fields = (
        <>
          <Choice title={t("configJournal")} items={[{ value: "", label: t("configDefault") }, ...list(o.journals).map(pageItem)]} value={str(config.journalId)} onChange={(v) => set({ journalId: v || undefined })} />
          <Choice title={t("configHabits")} items={[{ value: "", label: t("configNone") }, ...named(o.habits)]} value={str(config.habitsId)} onChange={(v) => set({ habitsId: v || undefined })} />
        </>
      );
      break;
    case "time": {
      const timer = (config.timer ?? {}) as Json;
      fields = (
        <Choice
          title={t("configTimer")}
          items={[{ value: "", label: t("configLatest") }, ...list(o.recent).map((r) => ({ value: `${str(r.pageId)}|${str(r.rowId)}|${str(r.fieldId)}`, label: str(r.title), detail: str(r.database) }))]}
          value={timer.rowId ? `${str(timer.pageId)}|${str(timer.rowId)}|${str(timer.fieldId)}` : ""}
          onChange={(v) => {
            const [pageId, rowId, fieldId] = v.split("|");
            set({ timer: v ? { pageId, rowId, fieldId } : undefined });
          }}
        />
      );
      break;
    }
    case "mentions":
      fields = (
        <>
          <Choice title={t("configShow")} items={named(o.show)} value={str(config.show)} onChange={(v) => set({ show: v })} />
          <Toggle title={t("configUnreadOnly")} value={config.unreadOnly !== false} onChange={(unreadOnly) => set({ unreadOnly })} />
          <Count title={t("configCount")} value={Number(config.max) || 5} min={1} max={10} onChange={(max) => set({ max })} />
        </>
      );
      break;
    case "inbox":
      fields = (
        <>
          <Choice
            title={t("configShow")}
            items={[
              { value: "all", label: t("inboxAll") },
              { value: "mentions", label: t("inboxMentions") },
            ]}
            value={str(config.filter) || "all"}
            onChange={(v) => set({ filter: v })}
          />
          <Count title={t("configCount")} value={Number(config.max) || 5} min={1} max={10} onChange={(max) => set({ max })} />
        </>
      );
      break;
    case "status": {
      const labels = {
        health: "adminHealth",
        backup: "adminLastBackup",
        disk: "adminDiskUsed",
        database: "adminDatabaseFiles",
        quota: "adminFullestShort",
        errors: "adminErrorsHour",
        live: "adminLive",
      } as const;
      const metrics = { activeNow: "adminActiveNow", requestsPerMinute: "adminRequestsMinute", errorRate: "adminErrorRate", errorsHour: "adminErrorsHour", signinsToday: "adminSigninsToday" } as const;
      fields = (
        <>
          <Choice title={t("configShow")} items={STATUS_SHOW.map((value) => ({ value, label: t(labels[value]) }))} value={str(config.show) || "health"} onChange={(v) => set({ show: v, metric: v === "live" ? "activeNow" : undefined })} />
          {config.show === "live" ? (
            <Choice title={t("configMetric")} items={LIVE_METRICS.map((value) => ({ value, label: t(metrics[value]) }))} value={str(config.metric) || "activeNow"} onChange={(v) => set({ metric: v })} />
          ) : null}
          <Text style={[styles.small, { color: p.muted, marginTop: 8 }]}>{t("configStatusHint")}</Text>
        </>
      );
      break;
    }
    case "cockpit":
      fields = (
        <>
          <Choice
            title={t("configInstances")}
            items={[
              { value: "one", label: t("cockpitOne") },
              { value: "all", label: t("cockpitAll"), detail: t("cockpitAllHint") },
            ]}
            value={str(config.instances) || "one"}
            onChange={(v) => set({ instances: v })}
          />
          <Text style={[styles.small, { color: p.muted, marginTop: 8 }]}>{t("configStatusHint")}</Text>
        </>
      );
      break;
    case "chat":
      fields = <Count title={t("configCount")} value={Number(config.max) || 5} min={1} max={10} onChange={(max) => set({ max })} />;
      break;
    case "call": {
      const calendars = list(o.calendars).map((c) => ({ value: `${str(c.pageId)}|${str(c.viewId)}`, label: str(c.name), detail: calendarDetail(c) }));
      const chosen = list(config.sources).map((s) => `${str(s.pageId)}|${str(s.viewId)}`);
      fields = (
        <Many
          title={t("configCalendars")}
          none={t("configAll")}
          items={calendars}
          values={chosen}
          max={10}
          onChange={(values) => set({ sources: values.map((v) => ({ pageId: v.split("|")[0], viewId: v.split("|")[1] || undefined })) })}
        />
      );
      break;
    }
    case "onthisday": {
      const years = (Array.isArray(config.years) ? config.years : []).map(String);
      fields = (
        <>
          <Many
            title={t("configYears")}
            items={ON_THIS_DAY_CHOICES.map((n) => ({ value: String(n), label: n === 1 ? t("yearAgo") : t("yearsAgo", { count: n }) }))}
            values={years}
            max={5}
            onChange={(values) => set({ years: values.map(Number).sort((a, b) => a - b) })}
          />
          <Choice
            title={t("configShow")}
            items={[
              { value: "both", label: t("onThisDayBoth") },
              { value: "journal", label: t("onThisDayJournal") },
              { value: "pages", label: t("onThisDayPages") },
            ]}
            value={str(config.include) || "both"}
            onChange={(v) => set({ include: v })}
          />
        </>
      );
      break;
    }
    case "forms":
      fields = (
        <>
          <Choice title={t("configForm")} items={list(o.forms).map(pageItem)} value={pageId} onChange={(v) => set({ pageId: v })} />
          <Count title={t("configCount")} value={Number(config.max) || 3} min={1} max={5} onChange={(max) => set({ max })} />
        </>
      );
      break;
    case "event": {
      const calendars = list(o.calendars).map((c) => ({ value: str(c.id) || [str(c.pageId), str(c.viewId)].filter(Boolean).join(":"), label: str(c.name), detail: calendarDetail(c) }));
      const chosen = (Array.isArray(config.calendars) ? config.calendars : []).filter((c): c is string => typeof c === "string");
      fields = (
        <>
          <Many
            title={t("configCalendars")}
            none={t("configAll")}
            items={calendars}
            values={chosen}
            max={10}
            onChange={(calendars) => set({ calendars })}
          />
          <Choice
            title={t("configWithin")}
            items={[
              { value: "today", label: t("withinToday") },
              { value: "48h", label: t("within48h") },
              { value: "week", label: t("withinWeek") },
            ]}
            value={str(config.within)}
            onChange={(v) => set({ within: v })}
          />
          <Toggle title={t("configShowJoin")} value={config.showJoin !== false} onChange={(showJoin) => set({ showJoin })} />
        </>
      );
      break;
    }
    case "reading":
      fields = (
        <>
          <Choice
            title={t("configSource")}
            items={[
              { value: "recent", label: t("readingRecent") },
              { value: "library", label: t("readingLibrary") },
            ]}
            value={str(config.source)}
            onChange={(v) => set({ source: v })}
          />
          <Count title={t("configCount")} value={Number(config.max) || 3} min={1} max={6} onChange={(max) => set({ max })} />
        </>
      );
      break;
    case "deadline": {
      // A record of a database with a due date, or one of my open tasks.
      const tasks = list(o.tasks);
      const taskValue = (task: Json) => `${str(task.pageId)}|${str(task.rowId)}|${typeof task.index === "number" ? task.index : ""}|${str(task.taskKey)}`;
      const pickTasks = !!config.taskKey || config.tasksPicked === true;
      fields = (
        <>
          <Choice
            title={t("configSource")}
            items={[...list(o.databases).map(pageItem), ...(tasks.length ? [{ value: "tasks", label: t("widgetTasks") }] : [])]}
            value={pickTasks ? "tasks" : pageId}
            onChange={(v) => setConfigState(v === "tasks" ? { tasksPicked: true } : { pageId: v })}
          />
          {!pickTasks && pageId ? (
            <Choice
              title={t("configRecord")}
              items={records.map((r) => ({ value: str(r.id), label: str(r.title), detail: str(r.due) }))}
              value={str(config.rowId)}
              onChange={(v) => set({ rowId: v })}
            />
          ) : null}
          {pickTasks ? (
            <Choice
              title={t("captureTask")}
              items={tasks.map((task) => ({ value: taskValue(task), label: str(task.text), detail: [str(task.page), str(task.due)].filter(Boolean).join(" · ") }))}
              value={config.taskKey ? `${str(config.pageId)}|${str(config.rowId)}|${typeof config.index === "number" ? config.index : ""}|${str(config.taskKey)}` : ""}
              onChange={(v) => {
                const [taskPage, taskRow, index, ...key] = v.split("|");
                setConfigState({ tasksPicked: true, pageId: taskPage, rowId: taskRow || undefined, index: index ? Number(index) : undefined, taskKey: key.join("|") });
              }}
            />
          ) : null}
        </>
      );
      break;
    }
    case "study": {
      // "Karten fällig" (#352): none chosen counts all decks.
      const chosen = (Array.isArray(config.pageIds) ? config.pageIds : []).filter((id): id is string => typeof id === "string");
      fields = (
        <Many
          title={t("configDecks")}
          none={t("configAll")}
          items={named(o.decks)}
          values={chosen}
          max={MAX_STUDY_DECKS}
          onChange={(pageIds) => set({ pageIds })}
        />
      );
      break;
    }
  }

  return (
    <View style={{ flex: 1, backgroundColor: p.background, paddingTop: pad.top, paddingBottom: pad.bottom, paddingLeft: pad.left, paddingRight: pad.right }}>
      <ScrollView ref={scroll} style={{ flex: 1 }} keyboardShouldPersistTaps="handled">
        <Reveal.Provider value={inLists}>
          <View ref={content} collapsable={false} style={{ padding: 20 }}>
            <Text style={[styles.title, { color: p.text, textAlign: "left" }]} accessibilityRole="header">
              {t("configTitle")}
            </Text>
            {profiles.profiles.length > 1 ? (
              // First the instance, when there is more than one: "Last opened"
              // (the default – follows the profile opened last), then each
              // profile with its colour dot.
              <Choice
                title={t("configProfile")}
                items={[
                  { value: "", label: t("configLastOpened"), detail: t("configLastOpenedHint") },
                  ...profiles.profiles.map((entry) => ({ value: entry.id, label: entry.name, detail: entry.id === profiles.active ? t("active") : undefined, dot: profileAccent(profiles, entry.id).light })),
                ]}
                value={chosenProfile}
                onChange={setChosenProfile}
              />
            ) : null}
            <Choice
              title={t("configColor")}
              items={WIDGET_COLORS.map((value) => ({
                value,
                label: t(({ instance: "colorInstance", accent: "colorAccent", profile: "colorProfile", system: "colorSystem", flowplan: "colorFlowplan" } as const)[value]),
              }))}
              value={color}
              onChange={(v) => setColor(v as WidgetColor)}
            />
            {failed ? (
              <View style={{ marginTop: 22 }} accessibilityLiveRegion="polite">
                <Text style={[styles.text, { color: p.muted }]}>{failed}</Text>
                <Button title={t("retry")} kind="secondary" onPress={() => setAttempt((n) => n + 1)} style={{ marginTop: 12, alignSelf: "flex-start" }} />
              </View>
            ) : null}
            {!target ? (
              <Text style={[styles.text, { color: p.muted, marginTop: 22 }]}>{t("widgetSignIn")}</Text>
            ) : options === null ? (
              <Text style={[styles.text, { color: p.muted }]}>{t("configLoading")}</Text>
            ) : (
              fields
            )}
          </View>
        </Reveal.Provider>
      </ScrollView>
      {/* Always in sight: above the keyboard and the navigation bar. */}
      <View style={[styles.row, { marginTop: 0, paddingHorizontal: 20, paddingVertical: 10, borderTopWidth: 1, borderColor: p.line }]}>
        <Button title={t("cancel")} kind="secondary" onPress={() => setResult("cancel")} style={{ flex: 1 }} />
        <Button title={t("save")} busy={busy} onPress={() => void save()} style={{ flex: 1 }} />
      </View>
    </View>
  );
}
