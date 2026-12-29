// Google Assistant's App Actions (flowplan#1469; the capabilities in the
// shortcuts XML, plugins/with-android-extras.js): what a flowplan://assistant
// link asks for, checked. Like Siri's actions on iOS (plugins/intents) – but
// the Assistant only opens the app: a note or task opens the capture sheet
// with the spoken text, saved only when the person taps Save; a search opens
// the app's search. Nothing goes back to the Assistant. Pure – tested in
// test/android-tablet.test.ts.
//
// - flowplan://assistant/note?text=…     "Create a note … in Flowplan" (CREATE_THING)
// - flowplan://assistant/search?q=…      "Search … in Flowplan" (GET_THING)
// - flowplan://assistant/open?feature=…  "Open … in Flowplan" (OPEN_APP_FEATURE):
//   a new task or note, my tasks, the inbox, search, flashcards – in the
//   app's languages; anything else opens the app.
import { APP_SCHEME, safePath, type CaptureRequest } from "../navigation";

export type AssistantRequest = { kind: "capture"; request: CaptureRequest } | { kind: "open"; path: string };

const MAX_TEXT = 300;
const MAX_QUERY = 200;

// Spoken text, one line: control characters out, spaces folded, cut.
function spoken(value: string | null, max: number) {
  return (value ?? "")
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();
}

// Lower case, without accents, for matching the feature's words.
const plain = (value: string) => value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// Words per feature in the app's languages (de, en, es, fr, hi, pl, pt and pt-BR, ru,
// zh); a part of a word is enough ("aufgaben", "задачи").
const WORDS = {
  fresh: ["new", "neu", "nuev", "nouve", "nouvel", "nowa", "nowe", "nowy", "nova", "novo", "нов", "新", "नया", "नई", "create", "add", "erstell", "anleg", "crea", "ajout", "dodaj", "adicion", "criar", "созда", "добав", "创建", "建立", "添加", "बनाएं", "जोड़"],
  task: ["task", "to-do", "to do", "aufgabe", "tarea", "tache", "zadani", "zadań", "tarefa", "задач", "任务", "任務", "待办", "待辦", "कार्य", "टास्क"],
  note: ["note", "notiz", "nota", "notatk", "заметк", "笔记", "筆記", "नोट"],
  inbox: ["inbox", "eingang", "bandeja", "boite de reception", "skrzynk", "caixa de entrada", "входящ", "收件箱", "收件匣", "इनबॉक्स"],
  search: ["search", "such", "busca", "cherch", "recherch", "szuk", "wyszuk", "pesquis", "procur", "поиск", "найти", "搜索", "搜尋", "查找", "खोज"],
  study: ["flashcard", "card", "karteikart", "lernkart", "lernen", "study", "tarjeta", "estudi", "fiche", "carte", "fiszk", "cartao", "cartoes", "карточк", "卡片", "学习", "學習", "फ्लैशकार्ड"],
  voice: ["voice", "sprach", "audio", "voz", "vocal", "glos", "głos", "голос", "语音", "語音", "आवाज़", "आवाज"],
};
const has = (text: string, words: string[]) => words.some((word) => text.includes(plain(word)));

// What "Open … in Flowplan" means.
export function assistantFeature(feature: string | null): AssistantRequest {
  const text = plain(spoken(feature, MAX_QUERY));
  if (!text) return { kind: "open", path: "/" };
  const fresh = has(text, WORDS.fresh);
  if (has(text, WORDS.voice) && (fresh || has(text, WORDS.note))) return { kind: "capture", request: { mode: "voice" } };
  if (has(text, WORDS.task)) return fresh ? { kind: "capture", request: { mode: "task" } } : { kind: "open", path: "/#tasks" };
  if (has(text, WORDS.note)) return { kind: "capture", request: { mode: "note" } };
  if (has(text, WORDS.inbox)) return { kind: "open", path: "/#inbox" };
  if (has(text, WORDS.study)) return { kind: "open", path: "/#study" };
  if (has(text, WORDS.search)) return { kind: "open", path: "/#search" };
  return { kind: "open", path: "/" };
}

export function assistantRequest(link: string): AssistantRequest | null {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (url.protocol !== `${APP_SCHEME}:` || url.hostname !== "assistant") return null;
  const q = url.searchParams;
  switch (url.pathname) {
    case "/note": {
      const text = spoken(q.get("text"), MAX_TEXT);
      return { kind: "capture", request: { mode: "note", ...(text ? { text } : {}) } };
    }
    case "/search": {
      const query = spoken(q.get("q"), MAX_QUERY);
      const path = safePath(query ? `/#search=${encodeURIComponent(query)}` : "/#search");
      return path ? { kind: "open", path } : null;
    }
    case "/open":
      return assistantFeature(q.get("feature"));
    default:
      return null;
  }
}
