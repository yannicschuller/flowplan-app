// A Flowplan development server with the demo workspace for the store
// material (scripts/screenshots.mjs, scripts/preview-video.mjs): starts
// `next dev` in the Flowplan repository with fresh data, signs in to the
// public demo (its workspace is made in the language of the request), adds a
// few made-up pages, people and notifications, and stops the server again.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createHash, randomBytes, randomUUID } from "node:crypto";

const root = new URL("..", import.meta.url).pathname;
// The store languages by the short code of their raw folders (store/.cache/raw/<short>):
// the browser's language tag, which picks Flowplan's interface language and
// the language of its demo workspace (lib/demo-content.ts, ct()).
export const LOCALE_TAGS = { de: "de-DE", en: "en-US", fr: "fr-FR", zh: "zh-CN", es: "es-ES", hi: "hi-IN", pl: "pl-PL", pt: "pt-PT", ru: "ru-RU" };
export const acceptLanguage = (locale) => `${LOCALE_TAGS[locale]},${locale};q=0.9`;
// Hidden: the development overlay, the demo banner, and the editing
// affordances touch screens always show (cover buttons, block handles).
export const HIDE_CSS = "nextjs-portal,.demo-banner,.cover-change,.add-cover,.block-handle-layer,.block-manager-trigger{display:none!important}";
export async function hideOnLoad(page) {
  await page.addInitScript((css) => {
    // The web app's "Flowplan is an app, too" sheet (components/app-promo.tsx)
    // never shows inside the app; here it counts as seen.
    try {
      localStorage.setItem("flowplan-app-promo", "1");
    } catch {}
    document.addEventListener("DOMContentLoaded", () => document.head.append(Object.assign(document.createElement("style"), { textContent: css })));
  }, HIDE_CSS);
}

export const userAgent = (device) =>
  device.platform === "ios"
    ? `Mozilla/5.0 (${device.tablet ? "iPad; CPU OS 18_7" : "iPhone; CPU iPhone OS 18_7"} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 FlowplanMobile/1.0.0`
    : `Mozilla/5.0 (Linux; Android 15; ${device.tablet ? "Pixel Tablet" : "Pixel 9"}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 ${device.tablet ? "" : "Mobile "}Safari/537.36 FlowplanMobile/1.0.0`;

// node:sqlite prints an "experimental" warning once; the rest is quiet.
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");

// ---- The server ----

function startServer(dataDir) {
  // next dev writes its dist folder into tsconfig.json; put the files back after.
  const keep = ["tsconfig.json", "next-env.d.ts"].map((file) => [file, readFileSync(`${flowplan}/${file}`, "utf8")]);
  const child = spawn("npx", ["next", "dev", "--port", args.port], {
    cwd: flowplan,
    detached: true,
    stdio: ["ignore", "ignore", openSync(`${root}store/.cache/server.log`, "w")],
    env: { ...process.env, FLOWPLAN_DIST_DIR: ".next/store-screenshots", FLOWPLAN_DATA_DIR: dataDir, APP_URL: base, NEXT_TELEMETRY_DISABLED: "1" },
  });
  return () => {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {}
    for (const [file, text] of keep) writeFileSync(`${flowplan}/${file}`, text);
  };
}

async function waitForServer() {
  for (let i = 0; i < 180; i++) {
    try {
      const response = await fetch(`${base}/`, { signal: AbortSignal.timeout(60_000) });
      if (response.ok) return;
    } catch {}
    await new Promise((done) => setTimeout(done, 1000));
  }
  throw new Error(`No Flowplan server on ${base}`);
}

// ---- Content: the demo workspace plus a few things that make it look used ----

// s(de, en, fr, zh, es, hi, pl, pt, ru): the text in the run's language.
const SAY = ["de", "en", "fr", "zh", "es", "hi", "pl", "pt", "ru"];
export const say = (locale) => (...texts) => texts[SAY.indexOf(locale)];
// The reader and three made-up people, with names of the listing's language
// (German, English, French and Chinese share one set). The order is their
// part: the first writes in the kick-off document and starts the call, the
// second joins it, the third comments (the second is a man, the reader,
// first and third are women – the Hindi, Polish and Russian verbs follow them).
const DEFAULT_PEOPLE = { reader: "Alex Morgan", people: [["Mara Klein", "mara@example.com"], ["Jonas Weber", "jonas@example.com"], ["Aylin Demir", "aylin@example.com"]] };
export const PEOPLE = {
  de: DEFAULT_PEOPLE,
  en: DEFAULT_PEOPLE,
  fr: DEFAULT_PEOPLE,
  zh: DEFAULT_PEOPLE,
  es: { reader: "Lucía Fernández", people: [["Marta Gil", "marta@example.com"], ["Javier Molina", "javier@example.com"], ["Elena Castro", "elena@example.com"]] },
  hi: { reader: "अनन्या शर्मा", people: [["प्रिया वर्मा", "priya@example.com"], ["राहुल मेहता", "rahul@example.com"], ["कविता जोशी", "kavita@example.com"]] },
  pl: { reader: "Anna Zielińska", people: [["Marta Nowak", "marta@example.com"], ["Jakub Wójcik", "jakub@example.com"], ["Zofia Kamińska", "zofia@example.com"]] },
  pt: { reader: "Inês Carvalho", people: [["Sofia Martins", "sofia@example.com"], ["Tiago Ferreira", "tiago@example.com"], ["Rita Costa", "rita@example.com"]] },
  ru: { reader: "Анна Орлова", people: [["Мария Соколова", "maria@example.com"], ["Иван Козлов", "ivan@example.com"], ["Ольга Белова", "olga@example.com"]] },
};
const stamp = (msAgo) => new Date(Date.now() - msAgo).toISOString().replace("T", " ").slice(0, 19);
const HOUR = 3600_000;

// A date in Berlin, `offset` days from today, as YYYY-MM-DD.
const localDay = (offset) => new Date(Date.now() + offset * 86_400_000).toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" });

export function seed(dataDir, locale) {
  const s = say(locale);
  const db = new DatabaseSync(`${dataDir}/flowplan.sqlite`);
  db.exec("PRAGMA busy_timeout=5000");
  const user = db.prepare("SELECT id FROM users WHERE demo_until IS NOT NULL ORDER BY rowid DESC LIMIT 1").get().id;
  const workspace = db.prepare("SELECT workspace_id id FROM members WHERE user_id=?").get(user).id;
  const space = db.prepare("SELECT id FROM spaces WHERE workspace_id=?").get(workspace).id;
  const pages = db.prepare("SELECT id,title,kind,icon FROM pages WHERE workspace_id=? AND deleted_at IS NULL").all(workspace);
  const find = (test) => pages.find(test)?.id;
  const ids = {
    projects: find((p) => p.kind === "database" && p.icon === "🚀"),
    team: find((p) => p.kind === "database" && p.icon === "👥"),
    whiteboard: find((p) => p.kind === "whiteboard"),
    journal: find((p) => p.kind === "journal"),
    welcome: find((p) => p.icon === "👋"),
  };

  const reader = PEOPLE[locale].reader;
  db.prepare("UPDATE users SET name=? WHERE id=?").run(reader, user);
  db.prepare("UPDATE workspaces SET name=? WHERE id=?").run(
    s("Mein Arbeitsbereich", "My workspace", "Mon espace de travail", "我的工作区", "Mi espacio de trabajo", "मेरा वर्कस्पेस", "Mój obszar pracy", "O meu espaço de trabalho", "Мое рабочее пространство"),
    workspace,
  );
  const people = PEOPLE[locale].people.map(([name, email]) => {
    const id = randomUUID();
    db.prepare("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)").run(id, `store:${id}`, name, email);
    db.prepare("INSERT INTO members VALUES(?,?,?)").run(workspace, id, "editor");
    return { id, name };
  });
  // The demo's team database (lib/demo-content.ts) has the default three
  // people, whom the projects refer to: they take this language's names.
  if (PEOPLE[locale] !== DEFAULT_PEOPLE && ids.team) {
    const rows = db.prepare("SELECT id,cells FROM rows WHERE page_id=?").all(ids.team);
    DEFAULT_PEOPLE.people.forEach(([name], i) => {
      const row = rows.find((r) => JSON.parse(r.cells).title === name);
      const [title, email] = PEOPLE[locale].people[i];
      if (row) db.prepare("UPDATE rows SET cells=? WHERE id=?").run(JSON.stringify({ ...JSON.parse(row.cells), title, email }), row.id);
    });
  }
  // The demo's welcome page talks about the demo; the start page is enough.
  if (ids.welcome) db.prepare("UPDATE pages SET deleted_at=CURRENT_TIMESTAMP WHERE id=?").run(ids.welcome);
  // The editor tour's practice tasks ("Überfällige Aufgabe") are not what
  // My tasks should show; the tour itself is not needed either.
  const tour = pages.find((p) => p.icon === "✍️")?.id;
  if (tour) {
    db.prepare("UPDATE pages SET deleted_at=CURRENT_TIMESTAMP WHERE id=?").run(tour);
    db.prepare("DELETE FROM doc_tasks WHERE page_id=?").run(tour);
  }
  // Chat and calls are opt-in per workspace (lib/workspace-modules.ts).
  db.prepare("UPDATE workspaces SET modules_on=? WHERE id=?").run(JSON.stringify(["chat", "calls"]), workspace);

  // A kick-off document with a bit of everything.
  const kickoff = randomUUID();
  const title = s("Kickoff Website-Relaunch", "Website relaunch kickoff", "Lancement de la refonte du site", "网站改版启动会", "Kickoff del nuevo sitio web", "वेबसाइट रीलॉन्च किकऑफ़", "Kick-off nowej strony", "Kickoff do novo site", "Старт редизайна сайта");
  const first = (person) => person.name.split(" ")[0];
  const mention = (person) => `<span data-mention="${person.id}" class="mention">@${person.name}</span>`;
  const task = (text, checked = false, due = "", assignees = "") =>
    `<li data-type="taskItem" data-checked="${checked}"${due ? ` data-due="${due}"` : ""}${assignees ? ` data-assignees='${assignees}'` : ""}><label><input type="checkbox"></label><div><p>${text}</p></div></li>`;
  // Two tasks given to the reader, due today and in two days: My tasks
  // lists them next to the projects' records (lib/doc-tasks.ts).
  const mine = JSON.stringify([{ id: user, name: reader }]);
  const myTasks = [
    [
      s("Server für die neue Website bestellen", "Order the server for the new site", "Commander le serveur du nouveau site", "为新网站订购服务器", "Contratar el servidor para la nueva web", "नई वेबसाइट के लिए सर्वर ऑर्डर करना", "Zamówić serwer dla nowej strony", "Encomendar o servidor para o novo site", "Заказать сервер для нового сайта"),
      localDay(0),
    ],
    [
      s("Launch-Termin mit dem Team abstimmen", "Agree on the launch date with the team", "Fixer la date de lancement avec l’équipe", "与团队确定上线日期", "Acordar la fecha de lanzamiento con el equipo", "टीम के साथ लॉन्च की तारीख तय करना", "Ustalić z zespołem datę startu", "Combinar a data de lançamento com a equipa", "Согласовать с командой дату запуска"),
      localDay(2),
    ],
  ];
  const present = s("Entwürfe präsentieren", "Present the designs", "Présenter les maquettes", "展示设计稿", "Presentar los diseños", "डिज़ाइन पेश करना", "Zaprezentować projekty", "Apresentar os designs", "Представить макеты");
  const cells = (row, tag = "td") => `<tr>${row.map((cell) => `<${tag}><p>${cell}</p></${tag}>`).join("")}</tr>`;
  const html =
    s("<h2>Ziel</h2>", "<h2>Goal</h2>", "<h2>Objectif</h2>", "<h2>目标</h2>", "<h2>Objetivo</h2>", "<h2>लक्ष्य</h2>", "<h2>Cel</h2>", "<h2>Objetivo</h2>", "<h2>Цель</h2>") +
    s(
      "<p>Bis Ende November geht die neue Website live – schneller, klarer und auf jedem Gerät gut lesbar.</p>",
      "<p>The new website goes live by the end of November – faster, clearer and easy to read on every device.</p>",
      "<p>Le nouveau site sera en ligne fin novembre : plus rapide, plus clair et lisible sur tous les appareils.</p>",
      "<p>新网站将在 11 月底上线——更快、更清晰，在任何设备上都易于阅读。</p>",
      "<p>El nuevo sitio web estará en línea a finales de noviembre: más rápido, más claro y fácil de leer en cualquier dispositivo.</p>",
      "<p>नई वेबसाइट नवंबर के अंत तक लाइव होगी – तेज़, साफ़ और हर डिवाइस पर पढ़ने में आसान।</p>",
      "<p>Nowa strona ruszy do końca listopada – szybsza, czytelniejsza i wygodna na każdym urządzeniu.</p>",
      "<p>O novo site entra no ar até ao fim de novembro – mais rápido, mais claro e fácil de ler em qualquer dispositivo.</p>",
      "<p>Новый сайт заработает к концу ноября – быстрее, понятнее и удобнее на любом устройстве.</p>",
    ) +
    s(
      '<aside data-callout="tip"><p>Entscheidungen und offene Fragen sammeln wir direkt auf dieser Seite.</p></aside>',
      '<aside data-callout="tip"><p>We collect decisions and open questions right on this page.</p></aside>',
      '<aside data-callout="tip"><p>Les décisions et les questions ouvertes sont réunies sur cette page.</p></aside>',
      '<aside data-callout="tip"><p>决定和待解决的问题都直接记录在这个页面上。</p></aside>',
      '<aside data-callout="tip"><p>Recogemos las decisiones y las preguntas abiertas directamente en esta página.</p></aside>',
      '<aside data-callout="tip"><p>फ़ैसले और खुले सवाल हम सीधे इसी पेज पर लिखते हैं।</p></aside>',
      '<aside data-callout="tip"><p>Decyzje i otwarte pytania zbieramy bezpośrednio na tej stronie.</p></aside>',
      '<aside data-callout="tip"><p>Reunimos as decisões e as questões em aberto diretamente nesta página.</p></aside>',
      '<aside data-callout="tip"><p>Решения и открытые вопросы собираем прямо на этой странице.</p></aside>',
    ) +
    s("<h2>Nächste Schritte</h2>", "<h2>Next steps</h2>", "<h2>Prochaines étapes</h2>", "<h2>后续步骤</h2>", "<h2>Próximos pasos</h2>", "<h2>अगले कदम</h2>", "<h2>Następne kroki</h2>", "<h2>Próximos passos</h2>", "<h2>Следующие шаги</h2>") +
    '<ul data-type="taskList">' +
    task(s("Interviews auswerten", "Analyse the interviews", "Analyser les entretiens", "分析访谈结果", "Analizar las entrevistas", "इंटरव्यू का विश्लेषण करना", "Przeanalizować wywiady", "Analisar as entrevistas", "Проанализировать интервью"), true) +
    task(s("Sitemap abstimmen", "Agree on the sitemap", "Valider l’arborescence", "确定网站地图", "Acordar el mapa del sitio", "साइटमैप तय करना", "Uzgodnić mapę strony", "Acordar o mapa do site", "Согласовать карту сайта"), true) +
    task(`${s("Texte für die Startseite", "Copy for the home page", "Textes de la page d’accueil", "首页文案", "Textos de la página de inicio", "होम पेज के टेक्स्ट", "Teksty na stronę główną", "Textos da página inicial", "Тексты для главной страницы")} ${mention(people[0])}`) +
    task(`${present} ${mention(people[2])}`) +
    myTasks.map(([text, due]) => task(text, false, due, mine)).join("") +
    "</ul>" +
    s("<h2>Zeitplan</h2>", "<h2>Schedule</h2>", "<h2>Calendrier</h2>", "<h2>时间安排</h2>", "<h2>Calendario</h2>", "<h2>समय-सारणी</h2>", "<h2>Harmonogram</h2>", "<h2>Calendário</h2>", "<h2>График</h2>") +
    "<table><tbody>" +
    cells(
      s(["Phase", "Wer", "Bis"], ["Phase", "Who", "Due"], ["Phase", "Qui", "Échéance"], ["阶段", "负责人", "截止"], ["Fase", "Quién", "Fecha"], ["चरण", "कौन", "कब तक"], ["Etap", "Kto", "Do"], ["Fase", "Quem", "Até"], ["Этап", "Кто", "Срок"]),
      "th",
    ) +
    cells([s("Konzept", "Concept", "Concept", "方案", "Concepto", "कॉन्सेप्ट", "Koncepcja", "Conceito", "Концепция"), first(people[0]), s("6. Nov.", "Nov 6", "6 nov.", "11月6日", "6 nov.", "6 नवंबर", "6 lis.", "6 nov.", "6 нояб.")]) +
    cells([s("Design", "Design", "Design", "设计", "Diseño", "डिज़ाइन", "Projekt", "Design", "Дизайн"), first(people[2]), s("13. Nov.", "Nov 13", "13 nov.", "11月13日", "13 nov.", "13 नवंबर", "13 lis.", "13 nov.", "13 нояб.")]) +
    cells([s("Umsetzung", "Build", "Développement", "开发", "Desarrollo", "डेवलपमेंट", "Wdrożenie", "Desenvolvimento", "Разработка"), first(people[1]), s("27. Nov.", "Nov 27", "27 nov.", "11月27日", "27 nov.", "27 नवंबर", "27 lis.", "27 nov.", "27 нояб.")]) +
    "</tbody></table>";
  db.prepare("INSERT INTO pages(id,workspace_id,space_id,parent_id,title,kind,created_by,position,icon,cover) VALUES(?,?,?,?,?,?,?,?,?,?)").run(
    kickoff, workspace, space, null, title, "document", user, -1, "🎯", "",
  );
  db.prepare("INSERT INTO documents(page_id,html) VALUES(?,?)").run(kickoff, html);
  // The task index the server keeps on every save (doc_tasks), so My tasks
  // has them before the document is first opened.
  myTasks.forEach(([text, due], i) =>
    db.prepare("INSERT INTO doc_tasks(id,page_id,row_id,idx,text,checked,assignee,due,workspace_id,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(
      randomUUID(), kickoff, "", 4 + i, text, 0, user, due, workspace, user, Date.now(),
    ),
  );


  // The inbox as the server writes it: the German body (push, e-mail) and
  // the subtype, actor and params the inbox builds its line from in the
  // reader's language (lib/notification-display.ts).
  const titleOf = (id) => pages.find((p) => p.id === id).title;
  const inbox = [
    [people[0], `${people[0].name} hat dich in „${title}“ erwähnt`, kickoff, "mention", "mention", { page: title }, null, 0.3, false],
    [people[1], `${people[1].name} kommentiert „${titleOf(ids.projects)}“`, ids.projects, "comment", "comment", { page: titleOf(ids.projects) }, s("Der Zeitplan fürs Onboarding passt so.", "The onboarding schedule works for me.", "Le calendrier de l’onboarding me va.", "入职安排的时间表没问题。", "El calendario del onboarding me parece bien.", "ऑनबोर्डिंग का शेड्यूल मुझे ठीक लगता है।", "Harmonogram onboardingu mi pasuje.", "O calendário do onboarding parece-me bem.", "График онбординга меня устраивает."), 1.2, false],
    [people[2], `${people[2].name} hat dir eine Aufgabe in „${title}“ gegeben: ${present}`, kickoff, "mention", "assignment", { page: title, task: present }, null, 3, false],
    [people[0], `${people[0].name} hat „${titleOf(ids.whiteboard)}“ geändert`, ids.whiteboard, "change", "change", { page: titleOf(ids.whiteboard) }, null, 20, true],
    [people[1], `${people[1].name} hat „${titleOf(ids.team)}“ mit dir geteilt`, ids.team, "share", "share", { page: titleOf(ids.team) }, null, 28, true],
  ];
  for (const [person, body, page, kind, subtype, params, excerpt, hours, read] of inbox)
    db.prepare("INSERT INTO notifications(id,user_id,body,page_id,kind,created_at,read_at,actor_id,subtype,params,excerpt) VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(
      randomUUID(), user, body, page, kind, stamp(hours * HOUR), read ? stamp((hours - 0.1) * HOUR) : null, person.id, subtype, JSON.stringify({ actor: person.name, ...params }), excerpt,
    );
  db.close();
  return { ...ids, kickoff, user, workspace, space, people: people.map(({ id, name }) => ({ id, name })) };
}

// "Recently edited" on the start page: the kick-off, the projects, the
// whiteboard and the team first, the journal days after them; nothing
// "recently viewed". Again before each start page, as opening pages for the
// other shots changes both.
export function recent(dataDir, ids) {
  const db = new DatabaseSync(`${dataDir}/flowplan.sqlite`);
  db.exec("PRAGMA busy_timeout=5000");
  db.prepare("UPDATE pages SET updated_at=? WHERE workspace_id=?").run(stamp(30 * HOUR), ids.workspace);
  [ids.kickoff, ids.projects, ids.whiteboard, ids.team].forEach((id, i) => db.prepare("UPDATE pages SET updated_at=? WHERE id=?").run(stamp((i * 2 + 0.2) * HOUR), id));
  db.prepare("DELETE FROM page_visits WHERE user_id=?").run(ids.user);
  db.close();
}


// ---- The server ----

// next dev writes its dist folder into tsconfig.json and next-env.d.ts; they
// are put back afterwards (checked out again if they had no changes before).
function protect(flowplan) {
  const files = ["tsconfig.json", "next-env.d.ts"];
  let clean = false;
  try {
    execFileSync("git", ["diff", "--quiet", "--", ...files], { cwd: flowplan });
    clean = true;
  } catch {}
  const saved = files.map((file) => [file, readFileSync(`${flowplan}/${file}`, "utf8")]);
  return () => {
    if (clean) {
      try {
        execFileSync("git", ["checkout", "--", ...files], { cwd: flowplan });
        return;
      } catch {}
    }
    for (const [file, text] of saved) writeFileSync(`${flowplan}/${file}`, text);
  };
}

async function waitFor(base) {
  for (let i = 0; i < 240; i++) {
    try {
      const response = await fetch(`${base}/`, { signal: AbortSignal.timeout(60_000) });
      if (response.ok) return;
    } catch {}
    await new Promise((done) => setTimeout(done, 1000));
  }
  throw new Error(`No Flowplan server on ${base}`);
}

// Runs `work({ base, state, ids, dataDir })` against a fresh server in one language.
export async function withFlowplan({ flowplan, port, distDir, locale, browser, keep = false }, work) {
  const base = `http://localhost:${port}`;
  const dataDir = `${root}store/.cache/data-${locale}-${port}`;
  rmSync(dataDir, { recursive: true, force: true });
  mkdirSync(dataDir, { recursive: true });
  const restore = protect(flowplan);
  const child = spawn("npx", ["next", "dev", "--port", String(port)], {
    cwd: flowplan,
    detached: true,
    stdio: ["ignore", "ignore", openSync(`${root}store/.cache/server-${port}.log`, "w")],
    env: { ...process.env, FLOWPLAN_DIST_DIR: distDir, FLOWPLAN_DATA_DIR: dataDir, APP_URL: base, NEXT_TELEMETRY_DISABLED: "1" },
  });
  try {
    await waitFor(base);
    // The public demo: a workspace with example content in the reader's language.
    const db = new DatabaseSync(`${dataDir}/flowplan.sqlite`);
    db.prepare("INSERT INTO instance_settings(key,value) VALUES('publicDemo','true') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run();
    db.close();
    const context = await browser.newContext({ locale: LOCALE_TAGS[locale], extraHTTPHeaders: { "Accept-Language": acceptLanguage(locale) } });
    const response = await context.request.post(`${base}/api/auth/trial`, { headers: { origin: base }, data: {} });
    if (!response.ok()) throw new Error(`Demo sign-in failed (${response.status()}): ${await response.text()}`);
    const state = await context.storageState();
    await context.close();
    const ids = seed(dataDir, locale);
    return await work({ base, state, ids, dataDir });
  } finally {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {}
    await new Promise((done) => setTimeout(done, 1500));
    restore();
    if (!keep) rmSync(dataDir, { recursive: true, force: true });
  }
}

// What the reader types into "Aufgabe hinzufügen …" on My tasks: a task,
// a due date and "!1h" – a reminder an hour before (lib/task-reminder-parse.ts).
// Date words are German, English and French only (lib/capture-parse.ts):
// Chinese takes an ISO date, the others tomorrow's date the way it is
// written there – day first, "17/12" or "17.12." (both work in every language).
const tomorrow = () => new Date(Date.now() + 86_400_000).toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" });
const dayMonth = (sep, end = "") => tomorrow().slice(5).split("-").reverse().map(Number).join(sep) + end;
export const QUICK_TASK = {
  de: () => "Angebot senden morgen 10:00 !1h",
  en: () => "Send the quote tomorrow 10am !1h",
  fr: () => "Envoyer le devis demain 10h !1h",
  zh: () => `发送报价 ${tomorrow()} 10:00 !1h`,
  es: () => `Enviar el presupuesto ${dayMonth("/")} 10:00 !1h`,
  hi: () => `कोटेशन भेजना ${dayMonth("/")} 10:00 !1h`,
  pl: () => `Wysłać ofertę ${dayMonth(".", ".")} 10:00 !1h`,
  pt: () => `Enviar o orçamento ${dayMonth("/")} 10:00 !1h`,
  ru: () => `Отправить смету ${dayMonth(".", ".")} 10:00 !1h`,
};
export async function typeQuickTask(page, locale, delay = 20) {
  const field = page.locator(".my-tasks-add input, .my-tasks-add textarea").first();
  await field.click();
  await field.pressSequentially(QUICK_TASK[locale](), { delay });
}

// ---- Other people at work: live cursors, a comment, a chat and a call ----

// A session of one of the made-up people (the same row lib/auth.ts writes:
// the cookie holds the token, the table its SHA-256). Only for the
// throwaway data directory of these runs.
export function sessionFor(dataDir, userId) {
  const token = randomBytes(32).toString("base64url");
  const db = new DatabaseSync(`${dataDir}/flowplan.sqlite`);
  db.exec("PRAGMA busy_timeout=5000");
  const now = Date.now();
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires,created_at,remember,sso,app,last_seen,agent,authenticated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(
    createHash("sha256").update(token).digest("hex"), userId, "[]", now + 86_400_000, now, 0, 0, 0, now, "", now,
  );
  db.close();
  return { token, state: { cookies: [{ name: "flowplan_session", value: token, domain: "localhost", path: "/", expires: -1, httpOnly: true, secure: false, sameSite: "Lax" }], origins: [] } };
}

// What the others write, per language.
export const TOGETHER = {
  channel: { de: "website-relaunch", en: "website-relaunch", fr: "refonte-du-site", zh: "网站改版", es: "nuevo-sitio-web", hi: "वेबसाइट-रीलॉन्च", pl: "nowa-strona", pt: "novo-site", ru: "редизайн-сайта" },
  topic: {
    de: "Vom Kickoff bis zum Launch",
    en: "From kickoff to launch",
    fr: "Du lancement à la mise en ligne",
    zh: "从启动到上线",
    es: "Del kickoff al lanzamiento",
    hi: "किकऑफ़ से लॉन्च तक",
    pl: "Od kick-offu do startu",
    pt: "Do kickoff ao lançamento",
    ru: "От старта до запуска",
  },
  messages: {
    de: ["Die neuen Entwürfe für die Startseite sind fertig 🎉", "Sehen super aus! Im Kickoff-Dokument hab ich eine Frage kommentiert.", "Kurzer Call jetzt? Dann klären wir den Zeitplan.", "Passt, bin gleich dabei 👍"],
    en: ["The new home page designs are ready 🎉", "They look great! I left a question in the kickoff doc.", "Quick call now? Then we can settle the schedule.", "Sounds good, joining in a sec 👍"],
    fr: ["Les nouvelles maquettes de l’accueil sont prêtes 🎉", "Superbes ! J’ai commenté une question dans le document de lancement.", "Un appel rapide maintenant ? On cale le calendrier.", "Parfait, j’arrive 👍"],
    zh: ["首页的新设计稿做好了 🎉", "看起来很棒！我在启动会文档里留了一个问题。", "现在简单通个话？把时间安排定下来。", "好的，马上加入 👍"],
    es: ["Los nuevos diseños de la página de inicio están listos 🎉", "¡Se ven geniales! Dejé una pregunta en el documento del kickoff.", "¿Una llamada rápida ahora? Así cerramos el calendario.", "Perfecto, me uno enseguida 👍"],
    hi: ["होम पेज के नए डिज़ाइन तैयार हैं 🎉", "बहुत बढ़िया लग रहे हैं! मैंने किकऑफ़ डॉक्यूमेंट में एक सवाल पूछा है।", "अभी एक छोटी कॉल करें? फिर शेड्यूल तय कर लेते हैं।", "ठीक है, अभी जुड़ती हूं 👍"],
    pl: ["Nowe projekty strony głównej są gotowe 🎉", "Wyglądają świetnie! Zostawiłam pytanie w dokumencie z kick-offu.", "Krótka rozmowa teraz? Ustalimy harmonogram.", "Pasuje, zaraz dołączam 👍"],
    pt: ["Os novos designs da página inicial estão prontos 🎉", "Estão ótimos! Deixei uma pergunta no documento do kickoff.", "Uma chamada rápida agora? Assim fechamos o calendário.", "Combinado, já entro 👍"],
    ru: ["Новые макеты главной страницы готовы 🎉", "Выглядят отлично! Я оставила вопрос в документе со старта.", "Быстрый созвон сейчас? Заодно утвердим график.", "Отлично, сейчас подключусь 👍"],
  },
  // Typed live by Mara at the end of the goal, the phrase Aylin comments on, and her comment.
  typing: { de: " Mobil zuerst.", en: " Mobile first.", fr: " Mobile d’abord.", zh: "移动端优先。", es: " Primero, el móvil.", hi: " पहले मोबाइल।", pl: " Najpierw telefony.", pt: " Primeiro, o telemóvel.", ru: " Сначала мобильная версия." },
  anchor: { de: "Ende November", en: "end of November", fr: "fin novembre", zh: "11 月底", es: "finales de noviembre", hi: "नवंबर के अंत", pl: "końca listopada", pt: "fim de novembro", ru: "концу ноября" },
  comment: {
    de: "Schaffen wir das bis zum 20.? Dann bleibt Zeit zum Testen.",
    en: "Can we make it by the 20th? That leaves time for testing.",
    fr: "On peut viser le 20 ? Il resterait du temps pour tester.",
    zh: "能在 20 号前完成吗？这样还有时间测试。",
    es: "¿Llegamos para el día 20? Así queda tiempo para probar.",
    hi: "क्या हम 20 तारीख तक कर पाएंगे? तब टेस्टिंग का समय बचेगा।",
    pl: "Damy radę do 20.? Zostanie czas na testy.",
    pt: "Conseguimos até dia 20? Assim fica tempo para testar.",
    ru: "Успеем к 20-му? Тогда останется время на тесты.",
  },
};

// Helper browsers are never captured: no introduction, no offline card.
const HELPER_CSS = "*:has(> #offline-offer-title),*:has(> * > #offline-offer-title){display:none!important}";

// The chat channel with a short conversation, written through the API as
// each person. Returns its id.
export async function seedChat(browser, base, ids, sessions, locale) {
  const context = await browser.newContext();
  const call = async (token, body) => {
    const response = await context.request.post(`${base}/api/command`, { headers: { origin: base, cookie: `flowplan_session=${token}` }, data: body });
    if (!response.ok()) throw new Error(`${body.action} failed (${response.status()}): ${await response.text()}`);
    return response.json();
  };
  const channelId = randomUUID();
  await call(sessions.reader.token, { action: "chat.channel.create", id: channelId, spaceId: ids.space, name: TOGETHER.channel[locale], topic: TOGETHER.topic[locale], private: false });
  for (const person of ids.people) await call(sessions[person.id].token, { action: "chat.channel.join", channelId });
  const [mara, jonas, aylin] = ids.people;
  const authors = [mara, aylin, jonas, null];
  for (const [i, text] of TOGETHER.messages[locale].entries())
    await call((authors[i] ? sessions[authors[i].id] : sessions.reader).token, { action: "chat.send", channelId, messageId: randomUUID(), text });
  await context.close();
  return channelId;
}

// The others at work while the reader's screens are taken: Mara and Jonas
// in the kick-off document (live cursors, Mara writing), Aylin's comment
// on it, then Mara and Jonas in a call in the channel. Their pages stay
// open until `stop()`.
export async function othersAtWork(browser, base, ids, sessions, locale, channelId) {
  const [mara, jonas, aylin] = ids.people;
  const open = async (person, hash) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: LOCALE_TAGS[locale], extraHTTPHeaders: { "Accept-Language": acceptLanguage(locale) }, timezoneId: "Europe/Berlin", storageState: sessions[person.id].state, permissions: ["microphone", "camera"] });
    const page = await context.newPage();
    await hideOnLoad(page);
    await page.addInitScript((css) => document.addEventListener("DOMContentLoaded", () => document.head.append(Object.assign(document.createElement("style"), { textContent: css }))), HELPER_CSS);
    await page.goto(`${base}/${hash}`);
    await page.waitForTimeout(6000);
    // The introduction for new members (Escape closes it).
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);
    }
    return { context, page };
  };
  // The cursor at the end of the first text containing `text`.
  const place = (page, text, select = false) =>
    page.evaluate(
      ([text, select]) => {
        const root = document.querySelector(".ProseMirror");
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const at = node.data.indexOf(text);
          if (at < 0) continue;
          const range = document.createRange();
          range.setStart(node, select ? at : at + text.length);
          range.setEnd(node, at + text.length);
          const selection = getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          return true;
        }
        return false;
      },
      [text, select],
    );
  const doc = `#page=${ids.kickoff}`;
  const helpers = [];
  // Aylin comments on the goal's date (Mod+Alt+M, components/editor.tsx) and leaves.
  const a = await open(aylin, doc);
  await a.page.locator(".ProseMirror").first().click();
  await place(a.page, TOGETHER.anchor[locale], true);
  await a.page.waitForTimeout(400);
  await a.page.keyboard.press("Control+Alt+KeyM");
  await a.page.waitForTimeout(1200);
  await a.page.keyboard.type(TOGETHER.comment[locale], { delay: 10 });
  await a.page.keyboard.press("Control+Enter");
  await a.page.waitForTimeout(1500);
  await a.context.close();
  // Mara writes at the end of the goal; Jonas is in the tip below it.
  const m = await open(mara, doc);
  await m.page.locator(".ProseMirror").first().click();
  const goal = await m.page.evaluate(() => document.querySelector(".ProseMirror p")?.textContent || "");
  await place(m.page, goal.slice(-12));
  await m.page.keyboard.type(TOGETHER.typing[locale], { delay: 40 });
  helpers.push(m);
  const j = await open(jonas, doc);
  await j.page.locator(".ProseMirror").first().click();
  await place(j.page, ((await j.page.evaluate(() => document.querySelector(".ProseMirror aside p")?.textContent)) || "").slice(-10));
  helpers.push(j);
  // Mara starts a call in the channel, Jonas joins – muted, cameras off
  // (components/calls/pre-join.tsx "Direkt beitreten").
  if (channelId) {
    for (const [i, helper] of [m, j].entries()) {
      const page = await helper.context.newPage();
      await hideOnLoad(page);
      await page.addInitScript((css) => document.addEventListener("DOMContentLoaded", () => document.head.append(Object.assign(document.createElement("style"), { textContent: css }))), HELPER_CSS);
      await page.goto(`${base}/#chat/${channelId}`);
      await page.waitForTimeout(5000);
      for (let k = 0; k < 3; k++) {
        await page.keyboard.press("Escape");
        await page.waitForTimeout(300);
      }
      if (i === 0) {
        await page.locator(".chat-call-start").first().click();
        await page.waitForTimeout(800);
        await page.keyboard.press("Enter");
      } else await page.locator(".chat-call-banner button").first().click();
      await page.waitForTimeout(2500);
      await page.locator(".pre-join-actions button").first().click({ timeout: 10_000 });
      await page.waitForTimeout(3000);
    }
  }
  return { mara: m.page, stop: () => Promise.all(helpers.map((h) => h.context.close().catch(() => {}))) };
}

// Sessions for the reader (from the demo sign-in) and each made-up person:
// { token, state } by user id, the reader's under "reader".
export function sessionsFor(dataDir, ids, state) {
  const sessions = { reader: { token: state.cookies.find((c) => c.name === "flowplan_session").value, state } };
  for (const person of ids.people) sessions[person.id] = sessionFor(dataDir, person.id);
  return sessions;
}
