/**
 * Definições → Automações em secções (Jorge, 18 dez 2026: "como se fossem
 * menus — Extras, WhatsApp… — para ser mais fácil ligar ou desligar").
 * Só organiza o ecrã: nomes, ordem, omissões e o resto ficam iguais.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AI_FEATURES } from "../shared/aiFeatures";
import { AUTOMATION_FLAGS, AUTOMATION_SECTIONS, automationSectionNote, flagNeedsAiMaster, groupFlagsBySection } from "../shared/appSettings";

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
  it("nada muda no comportamento: nenhum nome antigo desapareceu nem mudou de omissão, e a ordem relativa é a mesma", () => {
    // Interruptores novos (ex.: ramos paralelos como feat/central-numeros-3a) não partem isto:
    // só se comparam os nomes que existem dos dois lados.
    const byName = new Map(AUTOMATION_FLAGS.map((f) => [f.name, sig(f)]));
    const name = (x: string) => x.split(":")[0];
    const missing = BEFORE.filter((b) => !byName.has(name(b)));
    expect(missing).toEqual([]);
    expect(BEFORE.map((b) => byName.get(name(b)))).toEqual(BEFORE);
    const oldNames = new Set(BEFORE.map(name));
    expect(AUTOMATION_FLAGS.map((f) => f.name).filter((n) => oldNames.has(n))).toEqual(BEFORE.map(name));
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

  it("secção IA: o interruptor geral em primeiro e os do assistente/Multis; o group \"ia\" não mudou", () => {
    const ia = AUTOMATION_FLAGS.filter((f) => f.section === "ia").map((f) => f.name);
    expect(ia[0]).toBe("AI_ENABLED");
    for (const n of ["AI_ASSISTANT", "AI_ASSISTANT_SMART", "MPV", "AI_ASSISTANT_MEMORY"]) expect(ia, n).toContain(n);
    // Na secção IA só há interruptores de IA.
    for (const f of AUTOMATION_FLAGS.filter((x) => x.section === "ia")) expect(f.group, f.name).toBe("ia");
    // O group "ia" continua nos mesmos 42 (o código e os testes usam-no).
    expect(AUTOMATION_FLAGS.filter((f) => f.group === "ia").length).toBe(42);
  });

  it("o tema manda: os de IA vão para a secção do assunto", () => {
    const sec = (n: string) => AUTOMATION_FLAGS.find((f) => f.name === n)?.section;
    for (const n of ["AI_WHATSAPP_ASSIST", "AI_WHATSAPP_TRIAGE", "WA_TRIAGE_SKIP_STAFF", "OPS_PRESENCE_WHATSAPP"]) expect(sec(n), n).toBe("whatsapp");
    for (const n of ["AI_AVAILABILITY_CLASSIFY", "AI_LEAD_SCORING"]) expect(sec(n), n).toBe("extras");
    for (const n of ["AI_COMPLAINT_TRIAGE", "AI_MAIL_COMPLAINTS", "AI_REVIEW_DRAFTS", "AI_REVIEW_AUTO_DRAFTS"]) expect(sec(n), n).toBe("criticas");
    for (const n of ["AI_HR_AUTOFILL", "AI_HR_EMAIL_ATTACHMENTS"]) expect(sec(n), n).toBe("rh");
    for (const n of ["AI_HANDOVER_SUMMARY", "AI_HANDOVER_REPEATS", "AI_OPS_BRIEFING", "AI_ANOMALY_EXPLAIN", "AI_RADIO"]) expect(sec(n), n).toBe("operacao");
    for (const n of ["AI_QUIZ", "AI_QUIZ_LIVE", "AI_KB_FAQ", "AI_TRAINING_TUTOR"]) expect(sec(n), n).toBe("formacao");
    expect(sec("AI_CRM_IDENTITY")).toBe("clientes");
    expect(sec("AI_EXPENSE_OCR")).toBe("caixa");
    for (const f of AUTOMATION_FLAGS) {
      if (f.name.startsWith("AI_MAIL_") && f.name !== "AI_MAIL_COMPLAINTS") expect(f.section, f.name).toBe("email");
    }
  });

  it("dependência do interruptor geral da IA: só os que são a flag de uma funcionalidade em AI_FEATURES", () => {
    const featureFlags = new Set(Object.values(AI_FEATURES).map((f) => f.flag).filter(Boolean));
    for (const f of AUTOMATION_FLAGS) expect(flagNeedsAiMaster(f.name), f.name).toBe(featureFlags.has(f.name as never) && f.name !== "AI_ENABLED");
    expect(flagNeedsAiMaster("AI_ENABLED")).toBe(false);
    expect(flagNeedsAiMaster("AI_ASSISTANT_MEMORY")).toBe(false); // grava sem IA
    expect(flagNeedsAiMaster("AI_WHATSAPP_TRIAGE")).toBe(true);
  });

  it("nota do cabeçalho: IA desligada no geral, Central sem receção, nada quando está tudo ligado", () => {
    const groups = groupFlagsBySection(AUTOMATION_FLAGS);
    const g = (k: string) => groups.find((x) => x.key === k)!.flags;
    const state = (off: string[]) => (n: string) => !off.includes(n);
    expect(automationSectionNote("ia", g("ia"), state(["AI_ENABLED"]))).toBe("desligada pelo interruptor geral");
    expect(automationSectionNote("whatsapp", g("whatsapp"), state(["AI_ENABLED"]))).toBe("os de IA estão desligados pelo interruptor geral");
    expect(automationSectionNote("caixa", g("caixa"), state(["AI_ENABLED"]))).toBe("os de IA estão desligados pelo interruptor geral");
    // Secção sem interruptores de IA: nada.
    expect(automationSectionNote("contas", g("contas"), state(["AI_ENABLED"]))).toBeNull();
    expect(automationSectionNote("central", g("central"), state(["CENTRAL_ONENET"]))).toMatch(/não chegam chamadas novas/);
    for (const s of groups) expect(automationSectionNote(s.key, s.flags, state([])), s.key).toBeNull();
    // Sem dados (a carregar): nada.
    expect(automationSectionNote("ia", g("ia"), () => undefined)).toBeNull();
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

  it("Multis → Perguntas que falharam abre a secção IA", () => {
    const src = readFileSync(path.resolve(__dirname, "../client/src/pages/MultisFalhasPage.tsx"), "utf8");
    expect(src).toContain('href="/definicoes?tab=automacoes&abrir=ia"');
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
    expect(card).toContain('<Accordion type="multiple" value={open} onValueChange={setOpen}>');
    // Começam fechadas, salvo a secção pedida no link (?abrir=ia).
    expect(card).toContain('get("abrir")');
    expect(card).toContain("return v ? [v] : [];");
    // Etiqueta "IA" nos de IA fora da secção IA, e o "Parado" com o geral desligado.
    expect(card).toContain('f.group === "ia" && s.key !== "ia"');
    expect(card).toContain("aiOff && flagNeedsAiMaster(f.name)");
    expect(card).toContain("automationSectionNote(s.key, s.flags, effectiveOf)");
    expect(card).toContain("de {s.flags.length} ligados");
    // O bloco de cada interruptor continua lá: Switch, "Seguir o servidor", origem, euVertex, CONFLICT.
    for (const bit of ["<Switch", "Seguir o servidor", "flagSource(f,", "f.euVertex", '"CONFLICT"', "/multis/falhas", "!!f.superAdminOnly && !isSuperAdmin"]) {
      expect(card, bit).toContain(bit);
    }
  });
});
