/**
 * Definições → Automações em secções (Jorge, 18 dez 2026: "como se fossem
 * menus — Extras, WhatsApp… — para ser mais fácil ligar ou desligar").
 * Só organiza o ecrã: nomes, ordem, omissões e o resto ficam iguais.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AUTOMATION_FLAGS, AUTOMATION_SECTIONS, groupFlagsBySection } from "../shared/appSettings";

// Os 108 interruptores tal como estavam no origin/main antes das secções
// (nome e omissão: ":off" = defaultEnabled false, ":on" = true explícito).
const BEFORE = [
  "EXTRAS_AUTOMATION", "EXTRAS_AVAILABILITY_AUTO_REPLY", "EXTRAS_REMINDERS:off", "EXTRAS_SCHEDULE_ALERTS:off", "EXTRAS_COMPLETE_BEFORE_CONFIRM:off",
  "WHATSAPP_SLA_NOTIFY", "LEAD_REMINDERS", "LEAD_AUTO_REPLY:off", "EXTRAS_ASK_CITY:off", "EXTRAS_DOCS_REQUEST:off", "MARKETING_WEEKLY",
  "COMPLAINT_CLIENT_REPLY_NOTIFY:off", "ACCOUNT_LINK_EMAIL_CODE:off", "RH_BANK_CHANGE_NOTIFY:off", "TASK_ASSIGNED_NOTIFY:off",
  "NOTIFY_CRITICAL_MANDATORY:off", "INTEGRATION_DISCONNECT_NOTIFY:off", "GBP_PUSH", "GBP_WINDSOR_SYNC:off", "GBP_WINDSOR_REPLY:off",
  "REVIEW_AUTO_PUBLISH_5STAR:off", "RH_FALTAS_HORARIO:off", "FERIAS_MAPA:off", "FERIAS_AVISOS:off", "FINS_DE_SEMANA:off",
  "FINS_DE_SEMANA_AVISO:off", "GPS_SPEED_ALERTS:off", "TASKS_AUTOMATION", "TASKS_AUTO_OVERDUE", "CASE_REMINDERS", "COMPLAINT_AUTO_ACK",
  "HANDOVER_EMAIL", "HANDOVER_REMINDERS", "TRAINING_REMINDERS", "KB_FAQ_WEEKLY:off", "TRAINING_BLOCKS_ESCALA:off", "OPS_BRIEFING",
  "WEEKLY_REPORTS", "WHATSAPP_CALLS:off", "MAIL_PUSH:off", "PONTO_TERMINAL:off", "PONTO_MODOS:off", "ZELLO_PDA_NAMES:off",
  "CRM_AUTO_MERGE:on", "AGENT_EMAIL_AUTOLINK:on", "PARTNER_MP_SYNC:off", "SERVICE_TASKS_TOMORROW_ALERT:off", "PARTNER_CLOSE_ALERTS:off",
  "OPS_PRESENCE_ALERTS:off", "OPS_PRESENCE_WHATSAPP:off", "ENTRAR_COM_CODIGO:off", "GOOGLE_NOS_PDAS:on", "SHARED_AUTH_LINK:off",
  "SHARED_AUTH_LOGIN:off", "CASH_STRIPE_CHECK:off", "CASH_VIVA_CHECK:off", "CASH_INVOICEXPRESS_CHECK:off", "CENTRAL_ONENET:off",
  "CENTRAL_ONENET_CALLS:off", "CENTRAL_ONENET_POPUP:off", "SERVICE_TIMES:off", "OPS_ANOMALIES", "GOOGLE_ADS_CLICK_SYNC", "AI_ENABLED",
  "AI_EXPENSE_OCR", "AI_REVIEW_DRAFTS", "AI_RADIO", "AI_HANDOVER_SUMMARY", "AI_WHATSAPP_ASSIST", "AI_QUIZ", "AI_QUIZ_LIVE", "AI_KB_FAQ",
  "AI_TRAINING_TUTOR", "AI_COMPLAINT_TRIAGE", "AI_REVIEW_AUTO_DRAFTS", "REVIEWS_FROM_EMAIL:off", "REVIEWS_EMAIL_STRICT:off",
  "REVIEWS_DEDUP:off", "AI_WHATSAPP_TRIAGE", "WA_TRIAGE_SKIP_STAFF:off", "AI_LOST_FOUND_MATCH", "AI_CRM_IDENTITY:off", "AI_ASSISTANT",
  "AI_ASSISTANT_SMART:off", "MPV:off", "AI_ASSISTANT_MEMORY", "AI_HR_AUTOFILL:off", "AI_HR_EMAIL_ATTACHMENTS:off", "AI_OPS_BRIEFING",
  "AI_WEEKLY_REPORTS", "AI_ANOMALY_EXPLAIN", "AI_AVAILABILITY_CLASSIFY", "AI_LEAD_SCORING", "AI_EVALUATION_EXPLAIN",
  "AI_HANDOVER_REPEATS", "AI_MAIL_ROUTING", "AI_MAIL_COMPLAINTS", "AI_MAIL_LOST_FOUND:off", "AI_MAIL_PARTNER_CASES:off",
  "AI_MAIL_NOTICES:off", "AI_MAIL_BACKFILL:off", "AI_MAIL_ALIAS_FILTER:off", "AI_MAIL_DRAFT", "AI_GBP_POSTS", "AI_PAGESPEED_EXPLAIN",
  "AI_WEB_INSIGHT", "AI_KNOWLEDGE", "AI_TASKS_FROM_TEXT",
];

const sig = (f: (typeof AUTOMATION_FLAGS)[number]) =>
  f.name + (f.defaultEnabled === false ? ":off" : f.defaultEnabled === true ? ":on" : "");

describe("Automações por secções", () => {
  it("nada muda no comportamento: os mesmos nomes, pela mesma ordem, com as mesmas omissões", () => {
    // Um interruptor novo (ex.: o ramo feat/central-numeros-3a) obriga a atualizar esta lista.
    expect(AUTOMATION_FLAGS.map(sig)).toEqual(BEFORE);
  });

  it("todos os interruptores têm uma secção válida", () => {
    const keys = new Set<string>(AUTOMATION_SECTIONS.map((s) => s.key));
    const bad = AUTOMATION_FLAGS.filter((f) => !keys.has(f.section)).map((f) => f.name);
    expect(bad).toEqual([]);
  });

  it("nenhuma secção fica vazia e as chaves e etiquetas são únicas", () => {
    for (const s of AUTOMATION_SECTIONS) {
      expect(AUTOMATION_FLAGS.some((f) => f.section === s.key), s.key).toBe(true);
    }
    expect(new Set(AUTOMATION_SECTIONS.map((s) => s.key)).size).toBe(AUTOMATION_SECTIONS.length);
    expect(new Set(AUTOMATION_SECTIONS.map((s) => s.label)).size).toBe(AUTOMATION_SECTIONS.length);
  });

  it("a secção IA é exatamente a dos interruptores group: \"ia\" e começa no interruptor geral", () => {
    const ia = AUTOMATION_FLAGS.filter((f) => f.section === "ia").map((f) => f.name);
    expect(ia).toEqual(AUTOMATION_FLAGS.filter((f) => f.group === "ia").map((f) => f.name));
    expect(ia[0]).toBe("AI_ENABLED");
  });

  it("os da Central, do WhatsApp e da Caixa estão na secção certa", () => {
    for (const f of AUTOMATION_FLAGS) {
      if (f.name.startsWith("CENTRAL_")) expect(f.section, f.name).toBe("central");
      if (f.name.startsWith("WHATSAPP_")) expect(f.section, f.name).toBe("whatsapp");
      if (f.name.startsWith("CASH_")) expect(f.section, f.name).toBe("caixa");
      if (f.name.startsWith("EXTRAS_")) expect(f.section, f.name).toBe("extras");
    }
  });

  it("groupFlagsBySection: ordem das secções, ordem do catálogo dentro de cada uma, sem perder nenhum", () => {
    const groups = groupFlagsBySection(AUTOMATION_FLAGS);
    expect(groups.map((g) => g.key)).toEqual(AUTOMATION_SECTIONS.map((s) => s.key));
    expect(groups.flatMap((g) => g.flags).length).toBe(AUTOMATION_FLAGS.length);
    for (const g of groups) {
      const idx = g.flags.map((f) => AUTOMATION_FLAGS.indexOf(f));
      expect(idx, g.key).toEqual([...idx].sort((a, b) => a - b));
    }
  });

  it("groupFlagsBySection: secções vazias saem e uma secção desconhecida vai para \"Outros\" no fim", () => {
    const groups = groupFlagsBySection([
      { name: "B", section: "whatsapp" },
      { name: "X", section: "nao-existe" },
      { name: "A", section: "extras" },
    ]);
    expect(groups.map((g) => [g.key, g.flags.map((f) => f.name)])).toEqual([
      ["extras", ["A"]],
      ["whatsapp", ["B"]],
      ["outros", ["X"]],
    ]);
  });

  it("a ajuda (Definições → Automações) nomeia todas as secções", () => {
    const doc = readFileSync(path.resolve(__dirname, "../docs/ajuda/definicoes.md"), "utf8");
    const sec = doc.slice(doc.indexOf("## Automações"), doc.indexOf("## Integrações"));
    for (const s of AUTOMATION_SECTIONS) expect(sec, s.label).toContain(`**${s.label}**`);
  });

  it("o ecrã usa secções que abrem e fecham, todas fechadas ao abrir, várias ao mesmo tempo", () => {
    const src = readFileSync(path.resolve(__dirname, "../client/src/pages/DefinicoesPage.tsx"), "utf8");
    const card = src.slice(src.indexOf("function AutomationsCard()"), src.indexOf("// ─── Integrações"));
    expect(card).toContain("groupFlagsBySection(q.data ?? [])");
    expect(card).toContain('<Accordion type="multiple" defaultValue={[]}>');
    expect(card).toContain("de {s.flags.length} ligados");
    // O bloco de cada interruptor continua lá: Switch, "Seguir o servidor", origem, euVertex, CONFLICT.
    for (const bit of ["<Switch", "Seguir o servidor", "flagSource(f,", "f.euVertex", '"CONFLICT"', "/multis/falhas", "!!f.superAdminOnly && !isSuperAdmin"]) {
      expect(card, bit).toContain(bit);
    }
  });
});
