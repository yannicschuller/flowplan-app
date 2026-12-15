// Android: the widgets' symbols as vector drawings (flowplan#1147) instead of
// Unicode glyphs, which every manufacturer's font draws differently (or
// not at all). react-native-android-widget draws an SVG string into the
// RemoteViews (SvgWidget, AndroidSVG). Line icons on a 24 × 24 grid, 2 units
// wide with round ends – the weight of the SF Symbols on iOS
// (plugins/widget-suite/ios, FPKind.icon) – in the widget's colours.
// Pure – tested in test/widget-design.test.ts.
import type { SuiteKind } from "./suite";
import type { Closed } from "./present";

// "C": the icon's colour; "O": a second colour drawn on it (the check mark
// on a filled circle).
const PATHS = {
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  circle: '<circle cx="12" cy="12" r="8.5"/>',
  checkCircle: '<circle cx="12" cy="12" r="9.5" fill="C" stroke="none"/><path d="M7.5 12.5l3 3 6-6.5" stroke="O"/>',
  checklist: '<path d="M3.5 6.5l1.5 1.5 3-3M3.5 14l1.5 1.5 3-3"/><path d="M11.5 7h9M11.5 14.5h9M11.5 20h9"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  calendarDot: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/><circle cx="12" cy="15" r="1.5" fill="C" stroke="none"/>',
  star: '<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.8z"/>',
  chart: '<path d="M4 19.5h16"/><path d="M5 15l4.5-4.5 3.5 3.5L19.5 7"/><path d="M15 7h4.5v4.5"/>',
  book: '<path d="M5 4.5h11a2.5 2.5 0 0 1 2.5 2.5v13H7.5A2.5 2.5 0 0 1 5 17.5z"/><path d="M5 17.5A2.5 2.5 0 0 1 7.5 15h11"/>',
  timer: '<circle cx="12" cy="13.5" r="7.5"/><path d="M12 13.5V9.5M9.5 2.5h5M18.5 6.5l1.5-1.5"/>',
  cards: '<rect x="3.5" y="7" width="13" height="13" rx="2"/><path d="M8 4h10.5a2 2 0 0 1 2 2v10.5"/>',
  hourglass: '<path d="M6.5 3.5h11M6.5 20.5h11"/><path d="M7.5 3.5c0 4.5 4.5 5.5 4.5 8.5s-4.5 4-4.5 8.5M16.5 3.5c0 4.5-4.5 5.5-4.5 8.5s4.5 4 4.5 8.5"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  tray: '<path d="M3.5 13.5l2.5-8h12l2.5 8v5a1.5 1.5 0 0 1-1.5 1.5h-14a1.5 1.5 0 0 1-1.5-1.5z"/><path d="M3.5 13.5h5l1.5 2.5h4l1.5-2.5h5"/>',
  at: '<circle cx="12" cy="12" r="3.5"/><path d="M15.5 12v1.5a2.5 2.5 0 0 0 5 0V12a8.5 8.5 0 1 0-3.5 6.9"/>',
  server: '<rect x="3.5" y="4" width="17" height="7" rx="2"/><rect x="3.5" y="13" width="17" height="7" rx="2"/><path d="M7.5 7.5h.01M7.5 16.5h.01"/>',
  pulse: '<path d="M3 12h4l2.5-6 5 12 2.5-6H21"/>',
  disk: '<rect x="3.5" y="13" width="17" height="7" rx="2"/><path d="M3.5 15l3-9.5h11l3 9.5M16.5 16.5h.01"/>',
  pencil: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5v3.5"/>',
  camera: '<path d="M3.5 8.5a2 2 0 0 1 2-2h2l1.5-2.5h6l1.5 2.5h2a2 2 0 0 1 2 2v9.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/><circle cx="12" cy="13" r="3.5"/>',
  task: '<circle cx="12" cy="12" r="8.5"/><path d="M8 12.5l2.7 2.7 5.8-5.7"/>',
  play: '<path d="M8 5.5v13l10.5-6.5z" fill="C"/>',
  stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="2" fill="C"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  mailOpen: '<path d="M3.5 10l8.5-6 8.5 6v9.5a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1z"/><path d="M3.5 10l8.5 6 8.5-6"/>',
  checkAll: '<path d="M2.5 12.5l4 4 8.5-8.5M11.5 15.5l1 1 8.5-8.5"/>',
  video: '<rect x="3" y="6.5" width="12.5" height="11" rx="2"/><path d="M15.5 10.5l5-3v9l-5-3z"/>',
  warn: '<path d="M12 3.5l9 16H3z"/><path d="M12 10v4.5M12 17.5h.01"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5v-3a4 4 0 0 1 8 0v3"/>',
  person: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/>',
  sliders: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
  offline: '<path d="M3 3l18 18"/><path d="M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 5-2.7M19 13a10 10 0 0 0-2.6-1.8M2 9.5a15 15 0 0 1 5.5-3.2M22 9.5A15 15 0 0 0 11 5.6M12 20h.01"/>',
  update: '<circle cx="12" cy="12" r="8.5"/><path d="M12 16.5v-9M8 11.5l4-4 4 4"/>',
  shield: '<path d="M12 3l7.5 3v5.5c0 4.5-3.2 8.2-7.5 9.5-4.3-1.3-7.5-5-7.5-9.5V6z"/>',
  doc: '<path d="M6 3.5h8l4.5 4.5v12.5H6z"/><path d="M14 3.5V8h4.5"/>',
  table: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M3.5 9.5h17M3.5 14.5h17M10 9.5v10"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  form: '<rect x="4.5" y="3.5" width="15" height="17" rx="2"/><path d="M8 8.5h8M8 12.5h8M8 16.5h5"/>',
  dot: '<circle cx="12" cy="12" r="6" fill="C" stroke="none"/>',
  // flowplan#1158: the cockpit, chat, on this day, progress and its streak.
  gauge: '<path d="M4 17a8 8 0 1 1 16 0"/><path d="M12 17l4-5"/><circle cx="12" cy="17" r="1.2" fill="C" stroke="none"/>',
  chat: '<path d="M4 5.5h16v10.5H10l-4 3.5v-3.5H4z"/><path d="M8 9.5h8M8 12.5h5"/>',
  history: '<path d="M3.5 12a8.5 8.5 0 1 0 2.5-6"/><path d="M3.5 4v4h4"/><path d="M12 8v4l3 2"/>',
  target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1" fill="C" stroke="none"/>',
  flame: '<path d="M12 21c-3.9 0-6.5-2.6-6.5-6 0-3.6 3-5.6 3.5-9 2 1.3 3 3 3 4.5 1-1 1.5-2.2 1.5-3.5 2.6 1.8 5 4.7 5 8 0 3.4-2.6 6-6.5 6z"/>',
} as const;
export type IconName = keyof typeof PATHS;
export const ICON_NAMES = Object.keys(PATHS) as IconName[];

const HEX = /^#[0-9a-f]{6}$/i;
// The SVG of one icon in a colour ("#rrggbb"); `on`: the colour drawn on a
// filled part (the background, for the check mark of a filled circle).
export function iconSvg(name: IconName, color: string, on = "#ffffff") {
  const c = HEX.test(color) ? color : "#000000";
  const o = HEX.test(on) ? on : "#ffffff";
  const body = PATHS[name].replace(/"C"/g, `"${c}"`).replace(/"O"/g, `"${o}"`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
}

// The symbol of each kind of widget: its header, its empty state, the
// picker – the same things the iOS widgets show (FPKind.icon).
export const KIND_ICONS: Record<SuiteKind, IconName> = {
  capture: "pencil",
  tasks: "checklist",
  calendar: "calendar",
  pinned: "star",
  counter: "chart",
  journal: "book",
  time: "timer",
  mentions: "at",
  forms: "form",
  study: "cards",
  event: "calendarDot",
  reading: "book",
  metric: "chart",
  deadline: "hourglass",
  myday: "sun",
  inbox: "tray",
  status: "server",
  cockpit: "gauge",
  chat: "chat",
  call: "video",
  onthisday: "history",
  progress: "target",
};

// Why a widget is closed, as on iOS (FPSuiteView's closed states).
export const CLOSED_ICONS: Record<Closed, IconName> = {
  signedOut: "person",
  setup: "sliders",
  gone: "warn",
  forbidden: "warn",
  offline: "offline",
  locked: "lock",
  encrypted: "shield",
  outdated: "update",
  refused: "sliders",
  serverError: "warn",
  adminOnly: "shield",
};

// The kind of a page in "Pages" (FPPagesView.icon on iOS).
export function pageIcon(kind: string): IconName {
  switch (kind) {
    case "database":
      return "table";
    case "record":
      return "cards";
    case "journal":
    case "book":
      return "book";
    case "form":
      return "form";
    default:
      return "doc";
  }
}
