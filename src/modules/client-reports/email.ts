import type { ReportData, Sections } from "./data";

export const LANGUAGES = ["pt", "en", "es", "he"] as const;
export type Language = (typeof LANGUAGES)[number];

const COPY = {
  pt: {
    subject: "{project} · resumo da semana ({range})", hello: "Olá, {name}!", headline: "{project} está {percent}% pronto.",
    weekly: "Resumo semanal · {range}", progress: "Progresso", week: "+{n}% na semana", deadline: "Entrega: {date}", noDeadline: "Sem data de entrega",
    onTrack: "No prazo", atRisk: "Precisa de atenção", waiting: "Esperando por você · {n}", approval: "Aprovar: {title}", request: "Responder: {title}",
    since: "desde {date}", openPortal: "Abrir no portal", done: "Feito nesta semana", next: "Próxima semana", hours: "Horas trabalhadas na semana: {n} h",
    byLio: "Resumo escrito pelo Lio", reviewedBy: "Resumo escrito pelo Lio e revisado por {name}",
    footer: "Você recebe este resumo porque acompanha o projeto {project} com {org}.", stop: "Parar de receber",
    fallback: "Nesta semana o projeto avançou para {percent}% concluído, com {done} entregas finalizadas.", fallbackWaiting: " Há {n} itens esperando a sua resposta.",
  },
  en: {
    subject: "{project} · weekly summary ({range})", hello: "Hi {name}!", headline: "{project} is {percent}% done.",
    weekly: "Weekly summary · {range}", progress: "Progress", week: "+{n}% this week", deadline: "Delivery: {date}", noDeadline: "No delivery date",
    onTrack: "On track", atRisk: "Needs attention", waiting: "Waiting for you · {n}", approval: "Approve: {title}", request: "Reply: {title}",
    since: "since {date}", openPortal: "Open in the portal", done: "Done this week", next: "Next week", hours: "Hours worked this week: {n} h",
    byLio: "Summary written by Lio", reviewedBy: "Summary written by Lio and reviewed by {name}",
    footer: "You get this summary because you follow the project {project} with {org}.", stop: "Stop receiving",
    fallback: "This week the project moved to {percent}% complete, with {done} deliverables finished.", fallbackWaiting: " {n} items are waiting for your reply.",
  },
  es: {
    subject: "{project} · resumen de la semana ({range})", hello: "¡Hola, {name}!", headline: "{project} está {percent}% listo.",
    weekly: "Resumen semanal · {range}", progress: "Progreso", week: "+{n}% en la semana", deadline: "Entrega: {date}", noDeadline: "Sin fecha de entrega",
    onTrack: "En plazo", atRisk: "Necesita atención", waiting: "Esperándote · {n}", approval: "Aprobar: {title}", request: "Responder: {title}",
    since: "desde {date}", openPortal: "Abrir en el portal", done: "Hecho esta semana", next: "Próxima semana", hours: "Horas trabajadas en la semana: {n} h",
    byLio: "Resumen escrito por Lio", reviewedBy: "Resumen escrito por Lio y revisado por {name}",
    footer: "Recibes este resumen porque sigues el proyecto {project} con {org}.", stop: "Dejar de recibir",
    fallback: "Esta semana el proyecto avanzó a {percent}% completado, con {done} entregas terminadas.", fallbackWaiting: " Hay {n} elementos esperando tu respuesta.",
  },
  he: {
    subject: "{project} · סיכום שבועי ({range})", hello: "שלום {name}!", headline: "{project} הושלם ב-{percent}%.",
    weekly: "סיכום שבועי · {range}", progress: "התקדמות", week: "+{n}% השבוע", deadline: "מסירה: {date}", noDeadline: "אין תאריך מסירה",
    onTrack: "בזמן", atRisk: "דורש תשומת לב", waiting: "מחכה לך · {n}", approval: "לאשר: {title}", request: "לענות: {title}",
    since: "מאז {date}", openPortal: "פתיחה בפורטל", done: "בוצע השבוע", next: "בשבוע הבא", hours: "שעות עבודה השבוע: {n}",
    byLio: "הסיכום נכתב על ידי Lio", reviewedBy: "הסיכום נכתב על ידי Lio ונבדק על ידי {name}",
    footer: "קיבלת את הסיכום כי את/ה עוקב/ת אחרי הפרויקט {project} עם {org}.", stop: "הפסקת קבלה",
    fallback: "השבוע הפרויקט התקדם ל-{percent}% השלמה, עם {done} תוצרים שהסתיימו.", fallbackWaiting: " {n} פריטים מחכים לתשובה שלך.",
  },
} satisfies Record<Language, Record<string, string>>;

const escape = (value: string) => value.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const fill = (template: string, values: Record<string, string | number>) => template.replace(/\{(\w+)\}/g, (_, key) => String(values[key] ?? ""));
export const copyFor = (language: string) => COPY[(LANGUAGES as readonly string[]).includes(language) ? (language as Language) : "pt"];

const dateLabel = (iso: string, language: string) => {
  const locale = { pt: "pt-BR", en: "en-US", es: "es", he: "he-IL" }[language as Language] ?? "pt-BR";
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString(locale, { day: "numeric", month: "short", timeZone: "UTC" });
};
export const rangeLabel = (data: ReportData, language: string) => `${dateLabel(data.weekStart, language)} – ${dateLabel(data.weekEnd, language)}`;

/** The summary used when Lio cannot write one (no AI credits) and in previews. */
export function fallbackSummary(data: ReportData, language: string) {
  const copy = copyFor(language);
  return fill(copy.fallback, { percent: data.progress.percent, done: data.done.length }) + (data.waiting.length ? fill(copy.fallbackWaiting, { n: data.waiting.length }) : "");
}

export function subjectFor(data: ReportData, language: string) {
  return fill(copyFor(language).subject, { project: data.projectName, range: rangeLabel(data, language) });
}

/**
 * The e-mail as table-free, inline-styled HTML that mail clients render. Every value is escaped:
 * task titles, names and the summary come from users.
 */
export function renderReportEmail(input: {
  data: ReportData; language: string; sections: Sections; summary: string; reviewerName: string | null;
  recipientName: string | null; portalUrl: string; unsubscribeUrl: string;
}) {
  const { data, language, sections } = input;
  const copy = copyFor(language);
  const dir = language === "he" ? "rtl" : "ltr";
  const t = (key: keyof typeof copy, values: Record<string, string | number> = {}) => escape(fill(copy[key], values));
  const list = (items: string[], color: string) => items.map(item =>
    `<div style="display:flex;gap:10px;align-items:flex-start;font-size:15px;line-height:1.5;color:#2a333e;margin:6px 0"><span style="width:8px;height:8px;border-radius:50%;background:${color};margin-top:8px;flex:none;display:inline-block"></span><span>${escape(item)}</span></div>`).join("");
  const heading = (text: string, color = "#5b6573") => `<h2 style="margin:0 0 8px;font-size:13px;font-weight:600;color:${color};text-transform:uppercase;letter-spacing:.05em">${text}</h2>`;
  const blocks: string[] = [];

  blocks.push(`<h1 style="margin:0 0 8px;font-size:22px;line-height:1.3">${input.recipientName ? t("hello", { name: input.recipientName.split(" ")[0] }) + " " : ""}${t("headline", { project: data.projectName, percent: data.progress.percent })}</h1>`);
  if (sections.summary && input.summary) {
    blocks.push(`<p style="margin:0;font-size:15px;line-height:1.6;color:#2a333e;white-space:pre-wrap">${escape(input.summary)}</p><p style="margin:6px 0 0;font-size:12px;color:#5b6573">${input.reviewerName ? t("reviewedBy", { name: input.reviewerName }) : t("byLio")}</p>`);
  }
  if (sections.progress) {
    const base = Math.max(0, data.progress.percent - data.progress.weekPercent);
    blocks.push(`<div style="background:#f5f7f9;border-radius:12px;padding:16px 18px">
      <div style="display:flex;justify-content:space-between;font-size:14px;font-weight:600"><span>${t("progress")}</span><span style="color:#0b4a5b">${data.progress.percent}%${data.progress.weekPercent ? " · " + t("week", { n: data.progress.weekPercent }) : ""}</span></div>
      <div style="height:10px;background:#dde5eb;border-radius:999px;overflow:hidden;margin:10px 0;display:flex"><div style="width:${base}%;background:#1797b9"></div><div style="width:${data.progress.weekPercent}%;background:#8bcbdc"></div></div>
      <div style="font-size:13px;color:#3d4753">${data.deadline.date ? t("deadline", { date: dateLabel(data.deadline.date, language) }) : t("noDeadline")} · <strong style="color:${data.deadline.onTrack ? "#0d4a2c" : "#8a3a12"}">${data.deadline.onTrack ? t("onTrack") : t("atRisk")}</strong></div>
    </div>`);
  }
  if (sections.waiting && data.waiting.length) {
    const items = data.waiting.map(item => `${fill(item.kind === "approval" ? copy.approval : copy.request, { title: item.title })} · ${fill(copy.since, { date: dateLabel(item.since, language) })}`);
    blocks.push(`<div style="border:1px solid #f0b48f;background:#fdf0e8;border-radius:12px;padding:16px 18px">${heading(t("waiting", { n: data.waiting.length }), "#8a3a12")}${list(items, "#d9622b")}
      <a href="${escape(input.portalUrl)}" style="display:inline-block;margin-top:10px;background:#1797b9;color:#fff;text-decoration:none;font-weight:600;font-size:15px;padding:11px 18px;border-radius:10px">${t("openPortal")}</a></div>`);
  }
  if (sections.done && data.done.length) blocks.push(`<div>${heading(t("done"))}${list(data.done, "#2f9e62")}</div>`);
  if (sections.next && data.next.length) blocks.push(`<div>${heading(t("next"))}${list(data.next, "#1797b9")}</div>`);
  if (sections.hours && data.hours !== null) blocks.push(`<p style="margin:0;font-size:14px;color:#3d4753">${t("hours", { n: data.hours })}</p>`);

  const logo = data.organizationLogo && /^https:\/\//.test(data.organizationLogo)
    ? `<img src="${escape(data.organizationLogo)}" alt="" width="40" height="40" style="border-radius:10px;object-fit:cover">`
    : `<div style="width:40px;height:40px;border-radius:10px;background:#1b2430;color:#fff;font-weight:700;font-size:18px;line-height:40px;text-align:center">${escape(data.organizationName.slice(0, 1).toUpperCase())}</div>`;
  return `<!doctype html><html lang="${language}" dir="${dir}"><body style="margin:0;background:#eef3f6;padding:24px 12px;font-family:Arial,Helvetica,sans-serif;color:#1b2430">
  <div style="max-width:600px;margin:0 auto;background:#fff;border:1px solid #e2e7ec;border-radius:16px;overflow:hidden">
    <div style="padding:22px 28px;display:flex;gap:12px;align-items:center;border-bottom:1px solid #eef1f4">${logo}<div><div style="font-weight:700;font-size:15px">${escape(data.organizationName)}</div><div style="font-size:13px;color:#5b6573">${t("weekly", { range: rangeLabel(data, language) })}</div></div></div>
    <div style="padding:24px 28px">${blocks.map(block => `<div style="margin-bottom:22px">${block}</div>`).join("")}</div>
    <div style="padding:18px 28px;background:#f5f7f9;font-size:12px;color:#5b6573;line-height:1.6">${t("footer", { project: data.projectName, org: data.organizationName })} <a href="${escape(input.unsubscribeUrl)}" style="color:#0f6f8a">${t("stop")}</a></div>
  </div></body></html>`;
}
