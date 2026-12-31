// "Template" and "+ Property" of the capture sheet (flowplan#1936, #1937,
// src/capture-fields.ts), when it saves a new record of a database: the
// database's record templates with its default preselected, and any property
// the person may set, one line each with ✕. Lists open in place, like "Save
// to", one at a time; dates use the system's picker (Expo UI, already in
// the app). An instance from before 0.17.1: neither. None reachable: a line
// says that both are back with the connection, and they load then.
import { createContext, useContext, useEffect, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { Keyboard, Platform, Pressable, Switch, Text, TextInput, View } from "react-native";
import { clockHours24, clockTime, intlLocale, locale, t } from "../i18n";
import { localDay } from "../summary";
import { connection } from "../native/suite";
import { networkConnected, onNetworkChange } from "../network-changes";
import {
  captureOffer,
  captureRecords,
  chooseTemplate,
  dateValue,
  MAX_NUMBER_TEXT,
  MAX_PROPERTIES,
  MAX_TEXT_VALUE,
  newProperty,
  numberInvalid,
  offerUnreachable,
  pick,
  pickedOf,
  pickerDate,
  picksSeveral,
  shownTemplate,
  withoutTime,
  withTime,
  type CaptureField,
  type CaptureOffer,
  type CaptureProperty,
  type Named,
  type TemplateChoice,
} from "../capture-fields";
import { ListNote, styles, useAnnounced, usePalette } from "../ui";

// A list from this many entries on gets a search (also in a widget's settings,
// WidgetConfig.tsx), and shows at most as many as "Save to".
export const SEARCH_FROM = 9;
const MAX_SHOWN = 60;
const RECORD_DELAY = 250;
const TARGET = 44;

// Scrolls something of the sheet to its top (Capture.tsx): the hits of a
// search would stay behind the keyboard.
// `searching`: told while a search has the keyboard, its hits need the room.
export const Reveal = createContext<{ reveal: (view: ComponentRef<typeof View>) => void; searching: (on: boolean) => void }>({ reveal: () => {}, searching: () => {} });

export function CaptureProperties({
  targetId,
  database,
  properties,
  onChange,
  template,
  onTemplate,
}: {
  // The database the new record goes to.
  targetId: string;
  // Known to be a database (not a widget's target still unknown).
  database: boolean;
  properties: CaptureProperty[];
  onChange: (next: CaptureProperty[]) => void;
  template: TemplateChoice;
  onTemplate: (next: TemplateChoice) => void;
}) {
  const p = usePalette();
  // The answer and the database it is for: another one's is never offered.
  const [found, setFound] = useState<{ targetId: string; offer: CaptureOffer } | null>(null);
  // The one open list: the templates, the properties to add, or a property's own.
  const [open, setOpen] = useState<string | null>(null);
  // The property added last gets the keyboard, one of a kept draft does not.
  const [added, setAdded] = useState<string | null>(null);
  const [unreachable, setUnreachable] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => setOpen(null), [targetId]);
  // Connected again: asked again.
  useEffect(() => {
    if (!unreachable) return;
    return onNetworkChange((state) => networkConnected(state) && setRetry((value) => value + 1));
  }, [unreachable]);
  useEffect(() => {
    const server = connection();
    if (!server) return;
    let current = true;
    void captureOffer(server, targetId).then((result) => {
      if (!current) return;
      setUnreachable(offerUnreachable(result));
      setFound(result.ok ? { targetId, offer: result.value } : null);
    });
    return () => {
      current = false;
    };
  }, [targetId, retry]);

  const answer = found?.targetId === targetId ? found.offer : null;
  const offline = !answer && unreachable && database && t("capturePropertiesOffline");
  useAnnounced(offline);
  const hint = offline ? <Text style={[styles.small, { color: p.muted, marginTop: 12 }]}>{offline}</Text> : null;
  // Without an answer only what a kept draft already has.
  if (!answer && !properties.length) return hint;
  const offer = answer ?? NO_OFFER;
  const free = properties.length < MAX_PROPERTIES ? offer.fields.filter((field) => !properties.some((each) => each.field.id === field.id)) : [];
  const toggle = (id: string) => setOpen((now) => (now === id ? null : id));
  const change = (next: CaptureProperty) => onChange(properties.map((each) => (each.field.id === next.field.id ? next : each)));
  const chosen = shownTemplate(offer.templates, template);
  const add = (field: CaptureField) => {
    onChange([...properties, newProperty(field, localDay())]);
    setAdded(field.id);
    // What is picked from a list opens it at once.
    setOpen(listed(field) ? `field:${field.id}` : null);
  };
  return (
    <View>
      {offer.templates.length ? (
        <>
          <Toggle label={`${t("captureTemplate")}: ${chosen?.name ?? t("captureNoTemplate")} ${open === "template" ? "▴" : "▾"}`} spoken={`${t("captureTemplate")}: ${chosen?.name ?? t("captureNoTemplate")}`} expanded={open === "template"} onPress={() => toggle("template")} />
          {open === "template" ? (
            <Choices
              items={[{ id: "", title: t("captureNoTemplate") }, ...offer.templates.map((each) => ({ id: each.id, title: each.name }))]}
              chosen={[chosen?.id ?? ""]}
              onPick={(item) => {
                onTemplate(chooseTemplate(offer.templates, item.id || null));
                setOpen(null);
              }}
            />
          ) : null}
        </>
      ) : null}
      {properties.length ? (
        <View style={{ marginTop: 8, backgroundColor: p.card, borderRadius: 12, overflow: "hidden" }}>
          {properties.map((property, index) => {
            const { field } = property;
            const id = `field:${field.id}`;
            return (
              <View key={field.id} style={{ borderTopWidth: index ? 1 : 0, borderColor: p.line }}>
                <View style={{ flexDirection: "row", alignItems: "center", paddingLeft: 14, minHeight: 48 }}>
                  <Text style={[styles.small, { color: p.muted, width: "32%", paddingRight: 8 }]} numberOfLines={2}>
                    {field.name}
                  </Text>
                  <View style={{ flex: 1 }}>
                    <Value property={property} members={offer.members} added={added === field.id} open={open === id} onToggle={() => toggle(id)} onChange={change} />
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("capturePropertyRemove", { name: field.name })}
                    onPress={() => {
                      onChange(properties.filter((each) => each.field.id !== field.id));
                      if (open === id) setOpen(null);
                    }}
                    style={{ width: 48, minHeight: 48, alignItems: "center", justifyContent: "center" }}
                  >
                    <Text style={{ color: p.muted, fontSize: 17 }}>✕</Text>
                  </Pressable>
                </View>
                {open === id && listed(field) ? (
                  <View style={{ paddingHorizontal: 14, paddingBottom: 12 }}>
                    {field.type === "relation" ? (
                      <Records
                        targetId={targetId}
                        property={property}
                        onPick={(item) => {
                          change(pick(property, item));
                          if (!picksSeveral(field)) setOpen(null);
                        }}
                      />
                    ) : (
                      <Choices
                        items={itemsOf(field, offer.members)}
                        chosen={pickedOf(property.value)}
                        several={picksSeveral(field)}
                        inset
                        onPick={(item) => {
                          change(pick(property, item));
                          if (!picksSeveral(field)) setOpen(null);
                        }}
                      />
                    )}
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      ) : null}
      {free.length ? (
        <>
          <Toggle label={`+ ${t("captureProperty")}`} spoken={t("capturePropertyAdd")} expanded={open === "add"} onPress={() => toggle("add")} />
          {open === "add" ? (
            <Choices
              items={free.map((field) => ({ id: field.id, title: field.name }))}
              onPick={(item) => {
                const field = free.find((each) => each.id === item.id);
                if (field) add(field);
              }}
            />
          ) : null}
        </>
      ) : null}
      {hint}
    </View>
  );
}

const NO_OFFER: CaptureOffer = { fields: [], members: [], templates: [] };
const listed = (field: CaptureField) => field.type === "select" || field.type === "multiselect" || field.type === "person" || field.type === "relation";
const itemsOf = (field: CaptureField, members: Named[]): Named[] => (field.type === "person" ? members : (field.options ?? []).map((option) => ({ id: option, title: option })));

// A small line in the brand's colour, like "+ Text", that opens something.
function Toggle({ label, spoken, expanded, onPress }: { label: string; spoken: string; expanded?: boolean; onPress: () => void }) {
  const p = usePalette();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={spoken}
      accessibilityState={expanded === undefined ? undefined : { expanded }}
      style={{ alignSelf: "flex-start", minHeight: TARGET, minWidth: TARGET, justifyContent: "center" }}
    >
      <Text style={[styles.small, { color: p.brand }]}>{label}</Text>
    </Pressable>
  );
}

// ---- One property's value ----

function Value({ property, members, added, open, onToggle, onChange }: { property: CaptureProperty; members: Named[]; added: boolean; open: boolean; onToggle: () => void; onChange: (next: CaptureProperty) => void }) {
  const p = usePalette();
  const { field, value, titles } = property;
  const invalid = numberInvalid(property);
  useAnnounced(invalid && t("captureNumberInvalid"));
  if (field.type === "checkbox")
    return (
      <View style={{ alignItems: "flex-start" }}>
        <Switch value={value === true} onValueChange={(on) => onChange({ ...property, value: on })} trackColor={{ true: p.brand }} accessibilityLabel={field.name} />
      </View>
    );
  if (field.type === "date") return <DateField property={property} onChange={onChange} />;
  if (listed(field)) {
    const items = itemsOf(field, members);
    const names = pickedOf(value).map((id) => titles?.[id] ?? items.find((item) => item.id === id)?.title ?? id);
    const text = names.join(", ") || t("captureChoose");
    return (
      <Pressable
        onPress={onToggle}
        accessibilityRole="button"
        accessibilityLabel={`${field.name}: ${text}`}
        accessibilityState={{ expanded: open }}
        style={{ minHeight: 48, justifyContent: "center" }}
      >
        <Text style={[styles.text, { color: names.length ? p.text : p.brand }]} numberOfLines={3}>{`${text} ${open ? "▴" : "▾"}`}</Text>
      </Pressable>
    );
  }
  const number = field.type === "number";
  return (
    <>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <TextInput
          value={typeof value === "string" ? value : ""}
          onChangeText={(text) => onChange({ ...property, value: text })}
          // Just added: one types next.
          autoFocus={added}
          // With a minus and a comma, which the plain number pad lacks.
          keyboardType={number ? (Platform.OS === "ios" ? "numbers-and-punctuation" : "numeric") : field.type === "email" ? "email-address" : field.type === "phone" ? "phone-pad" : field.type === "url" ? "url" : "default"}
          autoCapitalize={field.type === "text" ? "sentences" : "none"}
          autoCorrect={field.type === "text"}
          maxLength={number ? MAX_NUMBER_TEXT : MAX_TEXT_VALUE}
          style={{ flex: 1, fontSize: 16, color: p.text, minHeight: 48, paddingVertical: 10 }}
          accessibilityLabel={field.unit ? `${field.name} (${field.unit})` : field.name}
        />
        {field.unit ? <Text style={[styles.small, { color: p.muted, marginLeft: 8 }]}>{field.unit}</Text> : null}
      </View>
      {invalid ? <Text style={[styles.small, { color: p.error, marginBottom: 8 }]}>{t("captureNumberInvalid")}</Text> : null}
    </>
  );
}

// The system's date and time: on iOS its compact controls in the line, on
// Android the day and time as text that open its dialogs.
function DateField({ property, onChange }: { property: CaptureProperty; onChange: (next: CaptureProperty) => void }) {
  const p = usePalette();
  const [dialog, setDialog] = useState<"date" | "time" | null>(null);
  // Loaded with the first date line only.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { DateTimePicker } = require("@expo/ui/community/datetime-picker") as typeof import("@expo/ui/community/datetime-picker");
  const { field } = property;
  const value = String(property.value);
  const timed = !field.noTime && value.includes("T");
  const date = pickerDate(value);
  const set = (next: string) => onChange({ ...property, value: next });
  const control = (mode: "date" | "time"): ReactNode => {
    if (Platform.OS === "ios") return <DateTimePicker mode={mode} display="compact" value={date} accentColor={p.brand} onValueChange={(_event, next) => set(dateValue(next, timed))} />;
    const label = mode === "time" ? clockTime(date, locale()) : new Intl.DateTimeFormat(intlLocale(locale()), { weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(date);
    return (
      <Pressable onPress={() => setDialog(mode)} accessibilityRole="button" accessibilityLabel={`${field.name}: ${label}`} style={{ minHeight: 48, minWidth: TARGET, justifyContent: "center" }}>
        <Text style={[styles.text, { color: p.brand }]}>{label}</Text>
      </Pressable>
    );
  };
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 12, minHeight: 48 }}>
      {control("date")}
      {timed ? control("time") : null}
      {field.noTime ? null : (
        <Toggle label={`${timed ? "– " : "+ "}${t("captureTime")}`} spoken={t(timed ? "captureTimeRemove" : "captureTimeAdd")} onPress={() => set(timed ? withoutTime(value) : withTime(value))} />
      )}
      {dialog ? (
        <DateTimePicker
          mode={dialog}
          presentation="dialog"
          value={date}
          is24Hour={clockHours24() ?? undefined}
          accentColor={p.brand}
          positiveButton={{ label: t("done") }}
          negativeButton={{ label: t("cancel") }}
          onValueChange={(_event, next) => {
            setDialog(null);
            set(dateValue(next, timed));
          }}
          onDismiss={() => setDialog(null)}
        />
      ) : null}
    </View>
  );
}

// ---- Lists ----

export function SearchField({ value, onChangeText, label, placeholder = t("captureSearch"), autoFocus, inset, hits }: { value: string; onChangeText: (text: string) => void; label: string; placeholder?: string; autoFocus?: boolean; inset?: boolean; hits: unknown }) {
  const p = usePalette();
  const { reveal, searching } = useContext(Reveal);
  const box = useRef<ComponentRef<typeof View>>(null);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) return;
    searching(true);
    return () => searching(false);
  }, [focused, searching]);
  // The field to the top once the keyboard is there and when hits arrive,
  // a moment later, when they have their place.
  useEffect(() => {
    if (!focused) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const show = () => {
      clearTimeout(timer);
      timer = setTimeout(() => box.current && reveal(box.current), 60);
    };
    show();
    const keyboard = Keyboard.addListener("keyboardDidShow", show);
    return () => {
      clearTimeout(timer);
      keyboard.remove();
    };
  }, [focused, hits, reveal]);
  return (
    <View ref={box} collapsable={false}>
      <TextInput
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={p.muted}
        style={[styles.input, { color: p.text, borderColor: p.fieldLine, backgroundColor: inset ? p.background : p.card, marginBottom: 10 }]}
        accessibilityLabel={label}
        autoCorrect={false}
        // Android, landscape: no full-screen keyboard over the hits.
        disableFullscreenUI
        autoFocus={autoFocus}
        clearButtonMode="while-editing"
      />
    </View>
  );
}

// The rows of "Save to", with a search when there are many. `inset`: within
// a property's card. Without `chosen` each row does something (a button).
function Choices({ items, chosen, several = false, inset = false, onPick }: { items: Named[]; chosen?: string[]; several?: boolean; inset?: boolean; onPick: (item: Named) => void }) {
  const [query, setQuery] = useState("");
  const words = query.trim().toLowerCase();
  const shown = words ? items.filter((item) => item.title.toLowerCase().includes(words)) : items;
  return (
    <View style={{ marginBottom: 4 }}>
      {items.length >= SEARCH_FROM ? <SearchField value={query} onChangeText={setQuery} label={t("captureSearch")} inset={inset} hits={shown.length} /> : null}
      <Rows items={shown} chosen={chosen} several={several} inset={inset} onPick={onPick} empty={t("captureNothingFound")} />
    </View>
  );
}

function Rows({ items, chosen, several, inset, onPick, empty }: { items: Named[]; chosen?: string[]; several: boolean; inset: boolean; onPick: (item: Named) => void; empty: string }) {
  const p = usePalette();
  if (!items.length) return <ListNote said text={empty} />;
  const list = (
    <View style={{ backgroundColor: inset ? p.background : p.card, borderRadius: 12, overflow: "hidden" }}>
      {items.slice(0, MAX_SHOWN).map((item, index) => {
        const checked = !!chosen?.includes(item.id);
        return (
          <Pressable
            key={item.id}
            accessibilityRole={!chosen ? "button" : several ? "checkbox" : "radio"}
            accessibilityState={chosen ? { checked } : undefined}
            onPress={() => onPick(item)}
            style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 14, paddingVertical: 11, minHeight: TARGET, borderTopWidth: index ? 1 : 0, borderColor: p.line }}
          >
            <Text style={[styles.text, { color: p.text, flex: 1 }]} numberOfLines={2}>
              {item.title}
            </Text>
            {checked ? <Text aria-hidden style={{ color: p.brand, fontSize: 18 }}>✓</Text> : null}
          </Pressable>
        );
      })}
    </View>
  );
  return items.length > MAX_SHOWN ? (
    <>
      {list}
      <ListNote text={t("captureMore", { n: items.length - MAX_SHOWN })} />
    </>
  ) : (
    list
  );
}

// Records of a relation's database by title; without words the most recently
// changed. The chosen ones come first, to take them away again.
function Records({ targetId, property, onPick }: { targetId: string; property: CaptureProperty; onPick: (item: Named) => void }) {
  const { field, value, titles } = property;
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ query: string; records: Named[]; error?: string } | null>(null);
  const asked = query.trim();
  useEffect(() => {
    let current = true;
    const timer = setTimeout(
      () => {
        const server = connection();
        if (!server) return;
        void captureRecords(server, targetId, field.id, asked).then((result) => {
          if (!current) return;
          setFound(result.ok ? { query: asked, records: result.value } : { query: asked, records: [], error: ("error" in result && result.error) || t("widgetOffline") });
        });
      },
      asked ? RECORD_DELAY : 0,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [targetId, field.id, asked]);
  const picked = pickedOf(value).map((id) => ({ id, title: titles?.[id] ?? id }));
  const words = asked.toLowerCase();
  const items = [...picked.filter((item) => item.title.toLowerCase().includes(words)), ...(found?.records ?? []).filter((item) => !picked.some((each) => each.id === item.id))];
  const settled = found?.query === asked;
  return (
    <View>
      <SearchField value={query} onChangeText={setQuery} label={field.relation?.title ? `${t("captureSearch")} ${field.relation.title}` : t("captureSearch")} autoFocus inset hits={found} />
      {items.length || settled ? <Rows items={items} chosen={picked.map((item) => item.id)} several={picksSeveral(field)} inset onPick={onPick} empty={found?.error || t("captureNothingFound")} /> : null}
    </View>
  );
}
