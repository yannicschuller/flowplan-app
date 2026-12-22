// The display mock's texts in the languages of the App Store listing, for
// the Apple TV's store screenshots (tvos/scripts/store-screenshots.mjs):
// /mock/lang/<code> makes the mock answer in that language (`state.lang`,
// and every text below that it sends). Only what the store screens show
// (the room, the dashboard, the live notes, presenting and the board) is
// here; anything else stays as the mock writes it. German entries replace
// the mock's placeholders ("Folie 3") with something worth showing.
//
// Keyed by the mock's German text; the columns follow LANGS.
export const LANGS = ["de", "en", "es", "fr", "hi", "pl", "pt", "ru", "zh"];

// prettier-ignore
const TEXTS = {
  "Besprechungsraum Alster": [null, "Meeting room Alster", "Sala de reuniones Alster", "Salle de réunion Alster", "मीटिंग रूम अल्स्टर", "Sala konferencyjna Alster", "Sala de reuniões Alster", "Переговорная «Альстер»", "阿尔斯特会议室"],
  "Foyer": [null, "Lobby", "Vestíbulo", "Hall d’accueil", "लॉबी", "Hol", "Átrio", "Холл", "大堂"],
  "Alster": [null, "Alster", "Alster", "Alster", "अल्स्टर", "Alster", "Alster", "Альстер", "阿尔斯特"],
  "Beispiel GmbH": [null, "Example Ltd", "Ejemplo S.L.", "Exemple SA", "उदाहरण प्रा. लि.", "Przykład sp. z o.o.", "Exemplo, Lda.", "ООО «Пример»", "示例有限公司"],
  "Sprint-Planung": [null, "Sprint planning", "Planificación del sprint", "Planification du sprint", "स्प्रिंट योजना", "Planowanie sprintu", "Planeamento do sprint", "Планирование спринта", "冲刺规划"],
  "Anna Berg": [null, "Anna Berg", "Lucía Romero", "Camille Laurent", "अनन्या शर्मा", "Anna Nowak", "Inês Carvalho", "Анна Смирнова", "李娜"],
  "Anna": [null, "Anna", "Lucía", "Camille", "अनन्या", "Anna", "Inês", "Анна", "李娜"],
  "Ben Kurz": [null, "Ben Carter", "Diego Martín", "Julien Moreau", "रोहन वर्मा", "Piotr Wiśniewski", "Tiago Ferreira", "Иван Петров", "王磊"],
  "Ben": [null, "Ben", "Diego", "Julien", "रोहन", "Piotr", "Tiago", "Иван", "王磊"],
  "Cem": [null, "Sam", "Pablo", "Hugo", "आदित्य", "Kuba", "Rui", "Олег", "张伟"],
  "Kundentermin ACME": [null, "Client meeting ACME", "Reunión con ACME", "Rendez-vous client ACME", "ACME के साथ क्लाइंट मीटिंग", "Spotkanie z klientem ACME", "Reunião com o cliente ACME", "Встреча с клиентом ACME", "ACME 客户会议"],
  "Gäste-WLAN": [null, "Guest Wi-Fi", "Wi-Fi para invitados", "Wi-Fi invités", "अतिथि Wi-Fi", "Wi-Fi dla gości", "Wi-Fi para convidados", "Гостевой Wi-Fi", "访客 Wi-Fi"],
  "Netz: Gast": [null, "Network: Guest", "Red: Invitados", "Réseau : Invités", "नेटवर्क: Guest", "Sieć: Gość", "Rede: Convidados", "Сеть: Guest", "网络：Guest"],
  "Feedback": [null, "Feedback", "Opinión", "Avis", "फ़ीडबैक", "Opinia", "Opinião", "Отзыв", "反馈"],
  "Wie war das Meeting?": [null, "How was the meeting?", "¿Qué tal la reunión?", "Comment s’est passée la réunion ?", "मीटिंग कैसी रही?", "Jak minęło spotkanie?", "Como correu a reunião?", "Как прошла встреча?", "会议怎么样？"],
  // The dashboard.
  "Vertrieb": [null, "Sales", "Ventas", "Ventes", "बिक्री", "Sprzedaż", "Vendas", "Продажи", "销售"],
  "Umsatz im Dezember": [null, "Revenue in December", "Ingresos de diciembre", "Chiffre d’affaires de décembre", "दिसंबर की आय", "Przychód w grudniu", "Receita de dezembro", "Выручка за декабрь", "12 月营收"],
  "12.400 €": [null, "€12,400", "12.400 €", "12 400 €", "€12,400", "12 400 €", "12 400 €", "12 400 €", "€12,400"],
  "Ziel 20.000 €": [null, "Target €20,000", "Objetivo 20.000 €", "Objectif 20 000 €", "लक्ष्य €20,000", "Cel 20 000 €", "Objetivo 20 000 €", "Цель 20 000 €", "目标 €20,000"],
  "Offene Anfragen": [null, "Open enquiries", "Consultas abiertas", "Demandes ouvertes", "खुली पूछताछ", "Otwarte zapytania", "Pedidos em aberto", "Открытые запросы", "待处理咨询"],
  "Anfragen pro Tag": [null, "Enquiries per day", "Consultas por día", "Demandes par jour", "प्रति दिन पूछताछ", "Zapytania dziennie", "Pedidos por dia", "Запросы по дням", "每日咨询"],
  "Mo": [null, "Mon", "lun", "lun.", "सोम", "pon.", "seg", "пн", "周一"],
  "Di": [null, "Tue", "mar", "mar.", "मंगल", "wt.", "ter", "вт", "周二"],
  "Mi": [null, "Wed", "mié", "mer.", "बुध", "śr.", "qua", "ср", "周三"],
  "Do": [null, "Thu", "jue", "jeu.", "गुरु", "czw.", "qui", "чт", "周四"],
  "Fr": [null, "Fri", "vie", "ven.", "शुक्र", "pt.", "sex", "пт", "周五"],
  "Quellen": [null, "Sources", "Origen", "Sources", "स्रोत", "Źródła", "Origens", "Источники", "来源"],
  "Web": [null, "Web", "Web", "Web", "वेब", "Strona", "Site", "Сайт", "网站"],
  "Empfehlung": [null, "Referral", "Recomendación", "Recommandation", "सिफ़ारिश", "Polecenie", "Recomendação", "Рекомендация", "推荐"],
  "Messe": [null, "Trade fair", "Feria", "Salon", "व्यापार मेला", "Targi", "Feira", "Выставка", "展会"],
  "52 %": [null, "52%", "52 %", "52 %", "52%", "52%", "52%", "52 %", "52%"],
  "31 %": [null, "31%", "31 %", "31 %", "31%", "31%", "31%", "31 %", "31%"],
  "17 %": [null, "17%", "17 %", "17 %", "17%", "17%", "17%", "17 %", "17%"],
  "Nächste Abschlüsse": [null, "Next deals", "Próximos cierres", "Prochaines signatures", "आगामी सौदे", "Najbliższe transakcje", "Próximos negócios", "Ближайшие сделки", "即将成交"],
  "Firma": [null, "Company", "Empresa", "Entreprise", "कंपनी", "Firma", "Empresa", "Компания", "公司"],
  "Status": [null, "Status", "Estado", "Statut", "स्थिति", "Status", "Estado", "Статус", "状态"],
  "Wert": [null, "Value", "Valor", "Montant", "मूल्य", "Wartość", "Valor", "Сумма", "金额"],
  "Verhandlung": [null, "Negotiating", "En negociación", "En négociation", "बातचीत जारी", "Negocjacje", "Em negociação", "Переговоры", "洽谈中"],
  "8.000 €": [null, "€8,000", "8.000 €", "8 000 €", "€8,000", "8000 €", "8000 €", "8000 €", "€8,000"],
  "Novak KG": [null, "Novak & Co", "Novak y Asociados", "Novak et Fils", "नोवाक एंड कंपनी", "Novak sp.j.", "Novak & Filhos", "Новак и партнёры", "诺瓦克公司"],
  "Zugesagt": [null, "Confirmed", "Confirmado", "Confirmé", "पक्का", "Potwierdzone", "Confirmado", "Подтверждено", "已确认"],
  "4.400 €": [null, "€4,400", "4.400 €", "4 400 €", "€4,400", "4400 €", "4400 €", "4400 €", "€4,400"],
  "Ein Unternehmen mit einem sehr langen Namen GmbH & Co. KG": ["Nordwind Logistik GmbH", "Northwind Logistics", "Logística del Norte", "Transports du Nord", "उत्तर लॉजिस्टिक्स", "Logistyka Północ", "Logística do Norte", "Северная логистика", "北风物流"],
  "Offen": [null, "Open", "Abierto", "Ouvert", "खुला", "Otwarte", "Em aberto", "Открыто", "待处理"],
  "1.200 €": [null, "€1,200", "1.200 €", "1 200 €", "€1,200", "1200 €", "1200 €", "1200 €", "€1,200"],
  "Hinweis": [null, "Notice", "Aviso", "À noter", "सूचना", "Uwaga", "Aviso", "Объявление", "提示"],
  "Am Freitag schließt das Lager um 14 Uhr.": [null, "On Friday the warehouse closes at 2 pm.", "El viernes el almacén cierra a las 14:00.", "Vendredi, l’entrepôt ferme à 14 h.", "शुक्रवार को गोदाम दोपहर 2 बजे बंद होगा।", "W piątek magazyn jest czynny do 14:00.", "Na sexta-feira, o armazém fecha às 14h.", "В пятницу склад закрывается в 14:00.", "周五仓库下午 2 点关门。"],
  // The live notes (one /mock/notes/add on top).
  "Rückblick": [null, "Review", "Repaso", "Bilan", "समीक्षा", "Podsumowanie", "Retrospetiva", "Итоги", "回顾"],
  "Ziele": [null, "Goals", "Objetivos", "Objectifs", "लक्ष्य", "Cele", "Objetivos", "Цели", "目标"],
  "Verschiedenes": [null, "Other business", "Varios", "Divers", "अन्य विषय", "Sprawy różne", "Outros assuntos", "Разное", "其他事项"],
  "Angebot schicken": [null, "Send the quote", "Enviar el presupuesto", "Envoyer le devis", "कोटेशन भेजना", "Wysłać ofertę", "Enviar o orçamento", "Отправить предложение", "发送报价"],
  "Raum buchen": [null, "Book the room", "Reservar la sala", "Réserver la salle", "कमरा बुक करना", "Zarezerwować salę", "Reservar a sala", "Забронировать переговорную", "预订会议室"],
  "Start ist am Montag": [null, "We start on Monday", "Empezamos el lunes", "On démarre lundi", "सोमवार से शुरुआत", "Startujemy w poniedziałek", "Começamos na segunda-feira", "Начинаем в понедельник", "周一开始"],
  "Aufgabe 3 aus dem Gespräch": ["Preise mit dem Vertrieb abstimmen", "Agree prices with sales", "Acordar precios con ventas", "Valider les prix avec les ventes", "बिक्री टीम के साथ कीमतें तय करना", "Uzgodnić ceny ze sprzedażą", "Acertar preços com as vendas", "Согласовать цены с отделом продаж", "与销售确认价格"],
  "Entscheidung 2": ["Budget bleibt bei 20.000 €", "Budget stays at €20,000", "El presupuesto se queda en 20.000 €", "Le budget reste à 20 000 €", "बजट €20,000 ही रहेगा", "Budżet zostaje na poziomie 20 000 €", "O orçamento mantém-se nos 20 000 €", "Бюджет остаётся 20 000 €", "预算保持 €20,000"],
  "Abschnitt 1 der Zusammenfassung: besprochen wurden Ziele und nächste Schritte.": ["Wir haben die Ziele für das erste Quartal und die nächsten Schritte besprochen.", "We discussed the goals for the first quarter and the next steps.", "Hablamos de los objetivos del primer trimestre y de los próximos pasos.", "Nous avons parlé des objectifs du premier trimestre et des prochaines étapes.", "हमने पहली तिमाही के लक्ष्यों और अगले कदमों पर बात की।", "Omówiliśmy cele na pierwszy kwartał i kolejne kroki.", "Falámos dos objetivos do primeiro trimestre e dos próximos passos.", "Обсудили цели на первый квартал и следующие шаги.", "我们讨论了第一季度的目标和下一步计划。"],
  // Presenting.
  "Quartalsbericht": [null, "Quarterly report", "Informe trimestral", "Rapport trimestriel", "तिमाही रिपोर्ट", "Raport kwartalny", "Relatório trimestral", "Квартальный отчёт", "季度报告"],
  "Q4, Stand Dezember": [null, "Q4, as of December", "T4, a diciembre", "T4, état en décembre", "Q4, दिसंबर तक", "IV kwartał, stan na grudzień", "T4, dados de dezembro", "IV квартал, на декабрь", "第四季度，截至 12 月"],
  "Folie 3": ["Ziele für das erste Quartal", "Goals for the first quarter", "Objetivos del primer trimestre", "Objectifs du premier trimestre", "पहली तिमाही के लक्ष्य", "Cele na pierwszy kwartał", "Objetivos do primeiro trimestre", "Цели на первый квартал", "第一季度目标"],
  "Umsatz": [null, "Revenue", "Ingresos", "Chiffre d’affaires", "आय", "Przychód", "Receita", "Выручка", "营收"],
  "Kosten": [null, "Costs", "Costes", "Coûts", "लागत", "Koszty", "Custos", "Расходы", "成本"],
  "Ausblick": [null, "Outlook", "Perspectivas", "Perspectives", "आगे की योजना", "Perspektywy", "Perspetivas", "Прогноз", "展望"],
  // The board.
  "Team-Board": [null, "Team board", "Tablero del equipo", "Tableau de l’équipe", "टीम बोर्ड", "Tablica zespołu", "Quadro da equipa", "Доска команды", "团队看板"],
  "In Arbeit": [null, "In progress", "En curso", "En cours", "प्रगति पर", "W toku", "Em curso", "В работе", "进行中"],
  "Fertig": [null, "Done", "Hecho", "Terminé", "पूरा", "Gotowe", "Concluído", "Готово", "已完成"],
  "Angebot für ACME": [null, "Quote for ACME", "Presupuesto para ACME", "Devis pour ACME", "ACME के लिए कोटेशन", "Oferta dla ACME", "Orçamento para a ACME", "Предложение для ACME", "给 ACME 的报价"],
  "Messestand buchen": [null, "Book the trade fair stand", "Reservar el estand de la feria", "Réserver le stand du salon", "मेले का स्टॉल बुक करना", "Zarezerwować stoisko na targach", "Reservar o stand da feira", "Забронировать стенд на выставке", "预订展位"],
  "Preisliste prüfen": [null, "Check the price list", "Revisar la lista de precios", "Vérifier la grille tarifaire", "मूल्य सूची जाँचना", "Sprawdzić cennik", "Rever a tabela de preços", "Проверить прайс-лист", "核对价目表"],
  "Release 2.4": [null, "Release 2.4", "Versión 2.4", "Version 2.4", "रिलीज़ 2.4", "Wydanie 2.4", "Versão 2.4", "Релиз 2.4", "2.4 版发布"],
  "Neue Startseite": [null, "New home page", "Nueva página de inicio", "Nouvelle page d’accueil", "नया होम पेज", "Nowa strona główna", "Nova página inicial", "Новая главная страница", "新版首页"],
  "Newsletter Dezember": [null, "December newsletter", "Boletín de diciembre", "Newsletter de décembre", "दिसंबर न्यूज़लेटर", "Newsletter grudniowy", "Newsletter de dezembro", "Рассылка за декабрь", "12 月简报"],
  "Priorität": [null, "Priority", "Prioridad", "Priorité", "प्राथमिकता", "Priorytet", "Prioridade", "Приоритет", "优先级"],
  "Hoch": [null, "High", "Alta", "Haute", "उच्च", "Wysoki", "Alta", "Высокий", "高"],
};

/** The texts of `value` (any JSON) in `lang`; what has no entry stays. */
export function translate(value, lang) {
  const column = LANGS.indexOf(lang);
  if (column < 0) return value;
  const walk = (item) => {
    if (typeof item === "string") return TEXTS[item]?.[column] ?? item;
    if (Array.isArray(item)) return item.map(walk);
    if (item && typeof item === "object") return Object.fromEntries(Object.entries(item).map(([key, inner]) => [key, walk(inner)]));
    return item;
  };
  return walk(value);
}
