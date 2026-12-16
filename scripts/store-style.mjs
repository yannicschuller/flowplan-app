// The look of the store material (scripts/store-images.mjs,
// scripts/preview-video.mjs): Flowplan's colours (app/globals.css) and fonts
// (scripts/fonts, from the web app), and the headlines of the frames.
import { readFileSync } from "node:fs";

const root = new URL("..", import.meta.url).pathname;
const font = (file) => `data:font/woff2;base64,${readFileSync(`${root}scripts/fonts/${file}`).toString("base64")}`;
// Latin and Latin Extended (Polish); Cyrillic and Devanagari come from the
// brand fonts below (BRAND_FONTS: Inter Tight, Noto Sans Devanagari).
const LATIN = "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD";
const LATIN_EXT = "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF";
export const FONTS = `
  @font-face{font-family:"Instrument Serif";src:url(${font("instrument-serif-latin-400-normal.woff2")}) format("woff2");font-weight:400;unicode-range:${LATIN}}
  @font-face{font-family:"Instrument Serif";src:url(${font("instrument-serif-latin-ext-400-normal.woff2")}) format("woff2");font-weight:400;unicode-range:${LATIN_EXT}}
  @font-face{font-family:"Instrument Sans";src:url(${font("instrument-sans-latin-standard-normal.woff2")}) format("woff2");font-weight:400 700;unicode-range:${LATIN}}
  @font-face{font-family:"Instrument Sans";src:url(${font("instrument-sans-latin-ext-standard-normal.woff2")}) format("woff2");font-weight:400 700;unicode-range:${LATIN_EXT}}`;
export const PAPER = `radial-gradient(ellipse 75% 42% at 50% 78%,#e4e3fb 0%,rgba(228,227,251,0) 72%),radial-gradient(ellipse 55% 26% at 96% 2%,#fbe6da 0%,rgba(251,230,218,0) 70%),radial-gradient(ellipse 45% 24% at 0% 30%,#ecebfc 0%,rgba(236,235,252,0) 70%),#f6f4ef`;
export const esc = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;");
// The orange dot: a full stop, the Chinese one (。) or the Devanagari danda (।).
export const headline = (text) => esc(text).replace(/([.。।])$/, '<span class="dot">$1</span>');

// The store languages: the folder of the App Store (fastlane deliver) and of
// Google Play (fastlane supply), by the short code of the raw captures
// (scripts/store-flowplan.mjs LOCALE_TAGS) – the same, except Simplified
// Chinese, Hindi, Polish and Russian (store/README.md).
export const STORE_LOCALES = {
  de: { appStore: "de-DE", play: "de-DE" },
  en: { appStore: "en-US", play: "en-US" },
  fr: { appStore: "fr-FR", play: "fr-FR" },
  zh: { appStore: "zh-Hans", play: "zh-CN" },
  es: { appStore: "es-ES", play: "es-ES" },
  hi: { appStore: "hi", play: "hi-IN" },
  pl: { appStore: "pl", play: "pl-PL" },
  pt: { appStore: "pt-PT", play: "pt-PT" },
  ru: { appStore: "ru", play: "ru-RU" },
};
// The lang attribute of a page: the system picks the Chinese glyphs by it
// (Instrument Serif and Sans have none; Noto Serif/Sans CJK SC on Linux,
// Songti SC and PingFang SC on macOS take over).
export const htmlLang = (short) => (short === "zh" ? "zh-Hans" : short === "pt" ? "pt-PT" : short);

// Google Play's captions (scripts/store-images.mjs), by the shot names of
// scripts/screenshots.mjs: a headline (ending in Flowplan's orange dot) and
// one line below it. Wide screens show the timeline instead of the journal.
export const CAPTIONS = {
  home: {
    de: ["Alles an einem Ort.", "Notizen, Projekte und dein Team"],
    en: ["Everything in one place.", "Notes, projects and your team"],
    fr: ["Tout au même endroit.", "Notes, projets et ton équipe"],
    zh: ["一切尽在一处。", "笔记、项目和你的团队"],
    es: ["Todo en un solo lugar.", "Notas, proyectos y tu equipo"],
    hi: ["सब कुछ एक जगह।", "नोट्स, प्रोजेक्ट और आपकी टीम"],
    pl: ["Wszystko w jednym miejscu.", "Notatki, projekty i Twój zespół"],
    pt: ["Tudo num só lugar.", "Notas, projetos e a sua equipa"],
    ru: ["Всё в одном месте.", "Заметки, проекты и ваша команда"],
  },
  tasks: {
    de: ["Alles Fällige im Blick.", "Meine Aufgaben aus jedem Bereich, mit Erinnerungen"],
    en: ["Everything due, in one list.", "My tasks from every project, with reminders"],
    fr: ["Tout ce qui est dû, en une liste.", "Mes tâches de chaque projet, avec rappels"],
    zh: ["所有待办，一览无余。", "来自每个项目的任务，附带提醒"],
    es: ["Todo lo pendiente, en una lista.", "Mis tareas de cada proyecto, con recordatorios"],
    hi: ["सारे बाकी काम, एक सूची में।", "हर प्रोजेक्ट के टास्क, रिमाइंडर के साथ"],
    pl: ["Wszystkie terminy na jednej liście.", "Moje zadania z każdego projektu, z przypomnieniami"],
    pt: ["Todos os prazos numa lista.", "As minhas tarefas de cada projeto, com lembretes"],
    ru: ["Все сроки в одном списке.", "Мои задачи из каждого проекта, с напоминаниями"],
  },
  together: {
    de: ["Schreiben, das fließt.", "Dokumente mit Aufgaben, Tabellen und Erwähnungen"],
    en: ["Writing that flows.", "Docs with tasks, tables and mentions"],
    fr: ["L’écriture, tout simplement.", "Des documents avec tâches, tableaux et mentions"],
    zh: ["写作，行云流水。", "文档中可加入任务、表格和提及"],
    es: ["Escribir con fluidez.", "Documentos con tareas, tablas y menciones"],
    hi: ["लिखना, बिना रुकावट।", "टास्क, टेबल और उल्लेखों वाले दस्तावेज़"],
    pl: ["Pisanie bez przeszkód.", "Dokumenty z zadaniami, tabelami i wzmiankami"],
    pt: ["Escrever com fluidez.", "Documentos com tarefas, tabelas e menções"],
    ru: ["Пишите легко.", "Документы с задачами, таблицами и упоминаниями"],
  },
  inbox: {
    de: ["Nichts mehr verpassen.", "Erwähnungen, Kommentare und Aufgaben im Posteingang"],
    en: ["Never miss a thing.", "Mentions, comments and tasks in your inbox"],
    fr: ["Ne rate plus rien.", "Mentions, commentaires et tâches dans ta boîte de réception"],
    zh: ["不再错过任何事。", "提及、评论和任务都在收件箱里"],
    es: ["No te pierdas nada.", "Menciones, comentarios y tareas en tu bandeja de entrada"],
    hi: ["कुछ भी न छूटे।", "उल्लेख, टिप्पणियां और टास्क आपके इनबॉक्स में"],
    pl: ["Niczego nie przegapisz.", "Wzmianki, komentarze i zadania w skrzynce odbiorczej"],
    pt: ["Não perca nada.", "Menções, comentários e tarefas na caixa de entrada"],
    ru: ["Ничего не пропустите.", "Упоминания, комментарии и задачи во входящих"],
  },
  board: {
    de: ["Projekte im Blick.", "Board, Tabelle, Kalender und Zeitleiste"],
    en: ["Projects at a glance.", "Board, table, calendar and timeline"],
    fr: ["Projets en un clin d’œil.", "Kanban, tableau, calendrier et chronologie"],
    zh: ["项目一目了然。", "看板、表格、日历和时间线"],
    es: ["Proyectos de un vistazo.", "Tablero, tabla, calendario y línea de tiempo"],
    hi: ["प्रोजेक्ट एक नज़र में।", "बोर्ड, टेबल, कैलेंडर और टाइमलाइन"],
    pl: ["Projekty pod kontrolą.", "Tablica kanban, tabela, kalendarz i oś czasu"],
    pt: ["Projetos num relance.", "Quadro, tabela, calendário e cronologia"],
    ru: ["Проекты как на ладони.", "Доска, таблица, календарь и временная шкала"],
  },
  whiteboard: {
    de: ["Raum für Ideen.", "Whiteboards mit Zetteln, Formen und Mindmaps"],
    en: ["Room for ideas.", "Whiteboards with notes, shapes and mind maps"],
    fr: ["De la place pour tes idées.", "Tableaux blancs avec notes, formes et cartes mentales"],
    zh: ["给想法留出空间。", "白板上有便签、形状和思维导图"],
    es: ["Espacio para tus ideas.", "Pizarras con notas, formas y mapas mentales"],
    hi: ["आइडिया के लिए जगह।", "नोट्स, आकृतियों और माइंड मैप वाले व्हाइटबोर्ड"],
    pl: ["Miejsce na pomysły.", "Tablice z notatkami, kształtami i mapami myśli"],
    pt: ["Espaço para ideias.", "Quadros brancos com notas, formas e mapas mentais"],
    ru: ["Место для идей.", "Доски с заметками, фигурами и ментальными картами"],
  },
  plan: {
    de: ["Jeden Tag ein Journal.", "Mit Serien, Rückblick und „An diesem Tag“"],
    en: ["A journal for every day.", "With streaks, a review and “On this day”"],
    fr: ["Un journal pour chaque jour.", "Avec séries, bilan et « À pareille date »"],
    zh: ["每天一篇日记。", "连续记录、复盘和“在这一天”"],
    es: ["Un diario para cada día.", "Con rachas, balance y «Un día como hoy»"],
    hi: ["हर दिन के लिए एक जर्नल।", "स्ट्रीक, समीक्षा और “इस दिन” के साथ"],
    pl: ["Dziennik na każdy dzień.", "Z seriami, podsumowaniem i „Tego dnia”"],
    pt: ["Um diário para cada dia.", "Com sequências, revisão e «Neste dia»"],
    ru: ["Дневник на каждый день.", "Серии, обзор и «В этот день»"],
  },
  "plan-wide": {
    de: ["Zeitpläne, die passen.", "Zeitleiste und Kalender für jede Datenbank"],
    en: ["Plans that hold up.", "Timeline and calendar for every database"],
    fr: ["Des plannings clairs.", "Chronologie et calendrier pour chaque base"],
    zh: ["计划清清楚楚。", "每个数据库都有时间线和日历"],
    es: ["Planes que se cumplen.", "Línea de tiempo y calendario en cada base de datos"],
    hi: ["योजनाएं, जो पूरी हों।", "हर डेटाबेस के लिए टाइमलाइन और कैलेंडर"],
    pl: ["Plany, które się sprawdzają.", "Oś czasu i kalendarz w każdej bazie danych"],
    pt: ["Planos que se cumprem.", "Cronologia e calendário em cada base de dados"],
    ru: ["Планы, которые сбываются.", "Временная шкала и календарь в каждой базе"],
  },
  chat: {
    de: ["Abstimmen im Team.", "Kanäle, Nachrichten und Anrufe"],
    en: ["Talk it through.", "Channels, messages and calls"],
    fr: ["On en parle ensemble.", "Canaux, messages et appels"],
    zh: ["随时沟通。", "频道、消息和通话"],
    es: ["Hablarlo en equipo.", "Canales, mensajes y llamadas"],
    hi: ["टीम के साथ बातचीत।", "चैनल, मैसेज और कॉल"],
    pl: ["Rozmowy w zespole.", "Kanały, wiadomości i połączenia"],
    pt: ["Falar em equipa.", "Canais, mensagens e chamadas"],
    ru: ["Обсуждайте вместе.", "Каналы, сообщения и звонки"],
  },
};

// ---- The App Store deck (tools/store-editor) ----
// Its copy lives in the editor's project file; the preview video's cards
// use the same headlines, in the same fonts: Inter Tight, the *emphasised*
// word in Instrument Serif italic and the accent (Chinese: colour only).
const brandFont = (file) => `data:font/woff2;base64,${readFileSync(`${root}tools/store-editor/public/fonts/brand/${file}`).toString("base64")}`;
export const BRAND_FONTS = `
  @font-face{font-family:"Inter Tight";src:url(${brandFont("inter-tight-latin-wght-normal.woff2")}) format("woff2");font-weight:100 900}
  @font-face{font-family:"Inter Tight";src:url(${brandFont("inter-tight-latin-ext-wght-normal.woff2")}) format("woff2");font-weight:100 900;unicode-range:U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+1E00-1E9F,U+20A0-20C0,U+A720-A7FF}
  @font-face{font-family:"Inter Tight";src:url(${brandFont("inter-tight-cyrillic-wght-normal.woff2")}) format("woff2");font-weight:100 900;unicode-range:U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116}
  @font-face{font-family:"Noto Sans Devanagari";src:url(${brandFont("noto-sans-devanagari-devanagari-wght-normal.woff2")}) format("woff2");font-weight:100 900;unicode-range:U+0900-097F,U+1CD0-1CF4,U+1CF7-1CF9,U+200C-200D,U+20A8,U+20B9,U+20F0,U+25CC,U+A830-A839,U+A8E0-A8FF}
  @font-face{font-family:"Instrument Serif";font-style:italic;src:url(${brandFont("instrument-serif-latin-400-italic.woff2")}) format("woff2")}`;
export const BRAND = { ink: "#17172b", accent: "#4146e6", muted: "#5b5d7a", paper: "#f6f4ef" };
// The editor's language codes.
export const DECK_LOCALE = { de: "de", en: "en", fr: "fr", zh: "zh-Hans", es: "es", hi: "hi", pl: "pl", pt: "pt-PT", ru: "ru" };
export function deckSlides(device = "iphone") {
  const project = JSON.parse(readFileSync(`${root}tools/store-editor/app-store-screenshots.json`, "utf8"));
  return project.slidesByDevice[device];
}
// A slide's label and headline as HTML (line breaks kept, *word* as <em>).
export function deckCopy(slide, short) {
  const pick = (field) => field[DECK_LOCALE[short]] ?? field.en ?? "";
  return {
    label: esc(pick(slide.label)),
    headline: esc(pick(slide.headline)).replace(/\*([^*\n]+)\*/g, "<em>$1</em>").replace(/\n/g, "<br>"),
  };
}
