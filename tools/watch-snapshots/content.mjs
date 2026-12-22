// The sample content of the watch screenshots, in every language with
// screenshots in the App Store (store/README.md → Apple Watch). Prints the
// snapshot (GET /api/watch/snapshot) of one language as JSON:
//   node tools/watch-snapshots/content.mjs de-DE
import { pathToFileURL } from "node:url";

// tasks (four), page names (two), events (three), timer, its database,
// people and what they write (two), the channel.
export const TEXTS = {
  "en-US": { tasks: ["Send the offer to Mia", "Book train to Hamburg", "Review the launch plan", "Water the plants"], pages: ["Sales", "Travel"], events: ["Team meeting", "Lunch with Ben", "Design review"], timer: ["Website redesign", "Projects"], chat: [["Mia", "The offer looks great, thanks!"], ["Ben", "New photos are in the folder."]], channel: "Marketing" },
  "de-DE": { tasks: ["Angebot an Mia schicken", "Zug nach Hamburg buchen", "Startplan durchsehen", "Pflanzen gießen"], pages: ["Vertrieb", "Reisen"], events: ["Teambesprechung", "Mittagessen mit Ben", "Design-Runde"], timer: ["Neue Website", "Projekte"], chat: [["Mia", "Das Angebot sieht super aus, danke!"], ["Ben", "Neue Fotos liegen im Ordner."]], channel: "Marketing" },
  "es-ES": { tasks: ["Enviar la oferta a Mia", "Reservar el tren a Sevilla", "Revisar el plan de lanzamiento", "Regar las plantas"], pages: ["Ventas", "Viajes"], events: ["Reunión de equipo", "Comida con Ben", "Revisión de diseño"], timer: ["Nueva web", "Proyectos"], chat: [["Mia", "La oferta está genial, ¡gracias!"], ["Ben", "Hay fotos nuevas en la carpeta."]], channel: "Marketing" },
  "fr-FR": { tasks: ["Envoyer l’offre à Mia", "Réserver le train pour Lyon", "Relire le plan de lancement", "Arroser les plantes"], pages: ["Ventes", "Voyages"], events: ["Réunion d’équipe", "Déjeuner avec Ben", "Revue de design"], timer: ["Nouveau site web", "Projets"], chat: [["Mia", "L’offre est parfaite, merci !"], ["Ben", "Les nouvelles photos sont dans le dossier."]], channel: "Marketing" },
  hi: { tasks: ["मिया को प्रस्ताव भेजें", "जयपुर की ट्रेन बुक करें", "लॉन्च योजना देखें", "पौधों को पानी दें"], pages: ["बिक्री", "यात्रा"], events: ["टीम मीटिंग", "बेन के साथ लंच", "डिज़ाइन समीक्षा"], timer: ["नई वेबसाइट", "प्रोजेक्ट"], chat: [["मिया", "प्रस्ताव बहुत अच्छा है, धन्यवाद!"], ["बेन", "नई तस्वीरें फ़ोल्डर में हैं।"]], channel: "मार्केटिंग" },
  pl: { tasks: ["Wysłać ofertę do Mii", "Kupić bilet do Gdańska", "Przejrzeć plan premiery", "Podlać rośliny"], pages: ["Sprzedaż", "Podróże"], events: ["Spotkanie zespołu", "Lunch z Benem", "Przegląd projektu"], timer: ["Nowa strona", "Projekty"], chat: [["Mia", "Oferta wygląda świetnie, dzięki!"], ["Ben", "Nowe zdjęcia są w folderze."]], channel: "Marketing" },
  "pt-PT": { tasks: ["Enviar a proposta à Mia", "Reservar o comboio para o Porto", "Rever o plano de lançamento", "Regar as plantas"], pages: ["Vendas", "Viagens"], events: ["Reunião de equipa", "Almoço com o Ben", "Revisão de design"], timer: ["Novo site", "Projetos"], chat: [["Mia", "A proposta está ótima, obrigada!"], ["Ben", "As fotos novas estão na pasta."]], channel: "Marketing" },
  ru: { tasks: ["Отправить предложение Мие", "Купить билет в Казань", "Проверить план запуска", "Полить цветы"], pages: ["Продажи", "Поездки"], events: ["Встреча команды", "Обед с Беном", "Обзор дизайна"], timer: ["Новый сайт", "Проекты"], chat: [["Мия", "Предложение отличное, спасибо!"], ["Бен", "Новые фото в папке."]], channel: "Маркетинг" },
  "zh-Hans": { tasks: ["把报价发给米娅", "预订去杭州的火车票", "检查发布计划", "给植物浇水"], pages: ["销售", "出行"], events: ["团队会议", "和小本吃午饭", "设计评审"], timer: ["网站改版", "项目"], chat: [["米娅", "报价很棒，谢谢！"], ["小本", "新照片已放进文件夹。"]], channel: "市场" },
};

export function snapshot(locale, now = new Date()) {
  const t = TEXTS[locale];
  if (!t) throw new Error(`No texts for ${locale}`);
  const pad = (n) => String(n).padStart(2, "0");
  const day = (offset) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };
  const task = (i, group, page) => ({ id: `t${i}`, title: t.tasks[i], due: day(group === "today" ? 0 : 1), group, page: t.pages[page], canEdit: true });
  const event = (i, offset, start, end, more = {}) => ({ id: `e${i}`, title: t.events[i], start: `${day(offset)}T${start}`, end: `${day(offset)}T${end}`, day: offset ? "tomorrow" : "today", ...more });
  const talk = (i, title, unread) => ({ id: `c${i}`, title, unread, canReply: true, messages: [{ id: `m${i}`, author: t.chat[i][0], text: t.chat[i][1], at: now.getTime() - i * 600_000 }] });
  return {
    version: 1,
    today: day(0),
    tasks: { overdue: 0, dueToday: 3, open: 4, items: [task(0, "today", 0), task(1, "today", 1), task(2, "today", 0), task(3, "later", 1)] },
    agenda: [event(0, 0, "10:30", "11:15", { joinUrl: "https://app.flowplan.org/" }), event(1, 0, "12:30", "13:30"), event(2, 1, "09:00", "10:00")],
    timer: { start: now.getTime() - 47 * 60_000, title: t.timer[0], database: t.timer[1] },
    recentTimers: [],
    focus: { phase: "idle" },
    chat: { unread: 3, conversations: [talk(0, t.chat[0][0], 1), talk(1, t.channel, 2)] },
    mentions: { unread: 0, items: [] },
    approvals: [],
    habits: [],
    quick: [],
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) process.stdout.write(process.argv[2] === "--locales" ? Object.keys(TEXTS).join("\n") : JSON.stringify(snapshot(process.argv[2])));
