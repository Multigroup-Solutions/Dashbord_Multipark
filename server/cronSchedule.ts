/**
 * Agendador único (/api/cron/tick) — a parte PURA: o registo dos trabalhos
 * (cadência, prioridade, tempo mínimo) e as regras de "está na altura?",
 * de períodos (dia/mês de Lisboa), de retoma e de lease. Sem BD nem rede: o
 * executor está em server/cronScheduler.ts e os trabalhos em server/cronJobs.ts.
 *
 * Cadências (hora de Lisboa, Europe/Lisbon — muda sozinha com a hora de verão):
 *  - interval: a cada N min, alinhado ao relógio (uma vez por "fatia" de N
 *    min, contada em UTC — as horas certas coincidem com Lisboa); com janela
 *    opcional de horas de Lisboa (ex.: 08h–23h);
 *  - daily: uma vez por dia de Lisboa, a partir de HH:MM (opcionalmente só
 *    até HH:MM — fora da janela salta o dia); opcionalmente só depois de
 *    outro trabalho diário acabar (com hora de recurso);
 *  - weekly: uma vez por semana ISO, a partir do dia da semana D às HH:MM
 *    (se falhar, apanha nos dias seguintes da mesma semana);
 *  - monthly: uma vez por mês, a partir do dia D às HH:MM (se falhar o dia D,
 *    apanha nos MONTHLY_CATCHUP_DAYS dias seguintes — não mais, para um
 *    deploy a meio do mês não voltar a pedir o mês anterior à API).
 *
 * Retoma: um trabalho que devolve "não acabei" (done:false / partial) fica
 * `partial` com o cursor e volta a correr no tick seguinte, antes dos outros.
 * Um diário/mensal só fica "feito no período" quando acaba (ou depois de
 * MAX_ATTEMPTS falhas seguidas, para não martelar uma API em baixo).
 */

export type JobCadence =
  | { kind: "interval"; minutes: number; window?: { fromHour: number; toHour: number } }
  | { kind: "daily"; from: string; until?: string; after?: { job: string; fallbackFrom: string } }
  | { kind: "weekly"; dow: number; from: string }
  | { kind: "monthly"; day: number; from: string };

export interface TickJobSpec {
  /** Chave única (linha em cron_job_state). */
  key: string;
  /** Nome no registo de corridas (cron_runs / Estado do sistema). */
  runName: string;
  label: string;
  cadence: JobCadence;
  /** Menor = mais cedo no tick. */
  priority: number;
  /** Tempo mínimo útil (ms): com menos do que isto no orçamento, fica para o tick seguinte. */
  minMs: number;
  /** Teto (ms) desta corrida dentro do tick (os outros também precisam de tempo). */
  maxMs: number;
}

const S = 1000;

/**
 * Passagem provisória do GPS do Zello (dia de HOJE): o Zello deixa de dar o
 * dia à meia-noite (assumida de Lisboa) e só o volta a dar ~2 dias depois.
 * Janela única, configurável aqui; se falhar, a passagem final (D-2, no
 * daily-ops) cobre o dia.
 */
export const ZELLO_SAMEDAY_WINDOW = { from: "23:15", until: "23:55" } as const;

/**
 * Tabela dos trabalhos (decisões do Jorge, 26 set 2026). Fora da agenda do
 * tick: knowledge-sync (botão "Sincronizar agora" e processamento imediato de
 * cada carregamento; as alterações nas pastas do Drive chegam SOZINHAS pelos
 * avisos da Google e pela verificação de 4 em 4 h do google-sync) e
 * google-business (em pausa até a Google aprovar o acesso à API).
 */
// Reservas (Jorge, 27 set 2026): nada vai buscar reservas à Multipark por
// iniciativa própria — as páginas leem a BD deles ao vivo (server/multiparkDb).
// Fica só o que a Multipark nos manda (webhook → multipark-deliveries), que
// alimenta a cópia financeira (multipark_bookings) e o CRM.
export const TICK_JOBS: readonly TickJobSpec[] = [
  { key: "mail-sync", runName: "mail-sync", label: "Comunicação: sincronização do Gmail", cadence: { kind: "interval", minutes: 5 }, priority: 10, minMs: 10 * S, maxMs: 25 * S },
  { key: "multipark-deliveries", runName: "multipark-deliveries", label: "Fila do webhook Multipark (repescagem)", cadence: { kind: "interval", minutes: 60 }, priority: 20, minMs: 15 * S, maxMs: 30 * S },
  { key: "ai-comms", runName: "ai-comms", label: "IA na comunicação com clientes", cadence: { kind: "interval", minutes: 15 }, priority: 30, minMs: 20 * S, maxMs: 30 * S },
  // 14 out 2026: casos de email que falharam (com o push o mail-sync só corre 1×/dia) + rever os emails das caixas (AI_MAIL_BACKFILL).
  { key: "mail-backfill", runName: "mail-backfill", label: "Comunicação: casos por criar e emails das caixas revistos pela IA", cadence: { kind: "interval", minutes: 15 }, priority: 32, minMs: 15 * S, maxMs: 30 * S },
  // Google por eventos (26 set 2026): o que muda vai/vem logo (push da Google,
  // fila "sincronizar já", heartbeat do dashboard); aqui só a repetição do que
  // falhou (15 min), a rede de segurança completa (4 h) e a renovação diária
  // dos canais de notificação (expiram em ≤ 7 dias).
  { key: "google-pending", runName: "google-pending", label: "Google: alterações por enviar/receber (repetição)", cadence: { kind: "interval", minutes: 60 }, priority: 38, minMs: 10 * S, maxMs: 25 * S },
  { key: "google-sync", runName: "google-sync", label: "Google Tarefas, Calendário, Contactos e Drive (rede de segurança)", cadence: { kind: "interval", minutes: 240 }, priority: 40, minMs: 12 * S, maxMs: 25 * S },
  // Plano MPV F7 (§6.1): de 15 em 15 min (era de hora a hora) — proposta às 11:00 e confirmação às 15:00 saem
  // logo; tudo idempotente. As novas tentativas dos avisos têm espera própria (30/60/90 min, extrasSchedule).
  { key: "extras-schedule", runName: "extras-schedule", label: "Escala automática dos extras (propor/confirmar/avisar)", cadence: { kind: "interval", minutes: 15, window: { fromHour: 8, toHour: 23 } }, priority: 45, minMs: 15 * S, maxMs: 45 * S },
  // Plano MPV F7: lembretes 30 min antes da proposta e da confirmação (interruptor EXTRAS_REMINDERS, desligado).
  // Depois da escala no mesmo tick (o "completar" das 14:30 já entrou quando sai o lembrete).
  { key: "extras-reminders", runName: "extras-reminders", label: "Extras-dia: lembretes antes da proposta e da confirmação", cadence: { kind: "interval", minutes: 15, window: { fromHour: 8, toHour: 23 } }, priority: 46, minMs: 10 * S, maxMs: 30 * S },
  // Plano MPV F7 (§6.2): críticas 5★ — preparar a resposta, 6 h à vista, ler na fonte e publicar (REVIEW_AUTO_PUBLISH_5STAR, desligado).
  // Só de dia: quem pode cancelar está a trabalhar.
  { key: "reviews-5star", runName: "reviews-5star", label: "Críticas 5★: responder sozinho (6 h depois, desligado por omissão)", cadence: { kind: "interval", minutes: 30, window: { fromHour: 8, toHour: 23 } }, priority: 115, minMs: 20 * S, maxMs: 40 * S },
  { key: "extras-auto", runName: "extras-auto", label: "Automação dos extras", cadence: { kind: "interval", minutes: 60 }, priority: 70, minMs: 12 * S, maxMs: 40 * S },
  { key: "identity-sweep", runName: "identity-sweep", label: "Ligações funcionário ↔ utilizador", cadence: { kind: "interval", minutes: 60 }, priority: 80, minMs: 10 * S, maxMs: 30 * S },
  { key: "crm-sync", runName: "crm-sync", label: "CRM: fichas de cliente a partir das reservas (volta diária; no dia-a-dia é o webhook)", cadence: { kind: "daily", from: "04:00" }, priority: 82, minMs: 20 * S, maxMs: 45 * S },
  // Serviços extra → tarefas (Jorge, 29–30 set 2026): as tarefas nascem quando chega o
  // webhook da reserva (saídas até 72 h; o que falha repete na fila do webhook);
  // 1×/dia às 18:00 a volta de segurança (48 h, junta os team leaders escalados) e,
  // a seguir no mesmo tick, o aviso das de amanhã (trabalho próprio: lê só a nossa BD).
  { key: "services-tasks", runName: "services-tasks", label: "Serviços: volta de segurança das tarefas (as tarefas nascem no webhook)", cadence: { kind: "daily", from: "18:00" }, priority: 83, minMs: 10 * S, maxMs: 30 * S },
  { key: "services-tomorrow", runName: "services-tomorrow", label: "Serviços: aviso das tarefas de amanhã (team leaders + supervisor)", cadence: { kind: "daily", from: "18:00" }, priority: 84, minMs: 10 * S, maxMs: 30 * S },
  // Caixa, fase 2 (29 set 2026): varredura do dinheiro (BD Multipark ao vivo) → "Correção de caixa".
  { key: "ops-presence", runName: "ops-presence", label: "Operacional: a trabalhar sem PDA ou Zello ligado", cadence: { kind: "interval", minutes: 5 }, priority: 20, minMs: 10 * S, maxMs: 30 * S },
  // Plano 56 B2: "Ainda estás no terminal?" — GPS do Zello de quem está no terminal (só com PONTO_TERMINAL).
  { key: "terminal-watch", runName: "terminal-watch", label: "Terminal: \"Ainda estás no terminal?\" (GPS de 5 em 5 min)", cadence: { kind: "interval", minutes: 5 }, priority: 21, minMs: 10 * S, maxMs: 25 * S },
  { key: "cash-sweep", runName: "cash-sweep", label: "Caixa: varredura do dinheiro (Correção de caixa)", cadence: { kind: "interval", minutes: 180 }, priority: 25, minMs: 15 * S, maxMs: 40 * S },
  // Confirmação da caixa (13 out 2026): reler os dias já fechados (retomável) — se a Multipark mudou um dia selado, reabre.
  { key: "cash-confirm-recheck", runName: "cash-confirm-recheck", label: "Caixa: reler os dias confirmados (reabre se a Multipark mudou)", cadence: { kind: "interval", minutes: 60 }, priority: 26, minMs: 15 * S, maxMs: 40 * S },
  { key: "cash-close", runName: "cash-close", label: "Caixa: fecho do dia (saídas de ontem e anteontem)", cadence: { kind: "daily", from: "06:15" }, priority: 104, minMs: 20 * S, maxMs: 45 * S },
  // Caixa, fase 4: cruzar as saídas de ontem e anteontem com a InvoiceExpress e a Stripe (chaves só de leitura).
  { key: "cash-external", runName: "cash-external", label: "Caixa: confirmar pagamentos (online, Viva, faturas)", cadence: { kind: "daily", from: "07:00" }, priority: 106, minMs: 20 * S, maxMs: 45 * S },
  { key: "crm-auto-merge", runName: "crm-auto-merge", label: "CRM: juntar sozinho as fichas óbvias (mesmo nome + telefone/email/NIF)", cadence: { kind: "daily", from: "05:15", after: { job: "crm-suggestions", fallbackFrom: "06:00" } }, priority: 85, minMs: 20 * S, maxMs: 45 * S },
  { key: "partner-mp-sync", runName: "partner-mp-sync", label: "Parcerias: ligar à Multipark (parceiros, Pros, avenças e os seus agentes)", cadence: { kind: "daily", from: "05:40" }, priority: 108, minMs: 20 * S, maxMs: 45 * S },
  { key: "partner-close", runName: "partner-close", label: "Parceiros: comparar o fecho do mês (Multipark vs memória do webhook)", cadence: { kind: "daily", from: "06:40" }, priority: 109, minMs: 20 * S, maxMs: 45 * S },
  { key: "crm-suggestions", runName: "crm-suggestions", label: "CRM: sugestões para juntar fichas", cadence: { kind: "daily", from: "05:15" }, priority: 84, minMs: 15 * S, maxMs: 45 * S },
  { key: "crm-pro-sync", runName: "crm-pro-sync", label: "CRM: conta corrente dos clientes Pro (BD Multipark)", cadence: { kind: "interval", minutes: 30 }, priority: 81, minMs: 15 * S, maxMs: 45 * S },
  // Tarefa 62 (P1b): re-dividir uma vez o GPS dos últimos 31 dias com o limite de hoje — só a pedido do
  // super admin (sem pedido não faz nada); retomável, até ~40 s por vez (server/gpsResplitBackfill.ts).
  { key: "gps-resplit-backfill", runName: "gps-resplit-backfill", label: "GPS: re-dividir os últimos 31 dias (a pedido do super admin)", cadence: { kind: "interval", minutes: 5 }, priority: 96, minMs: 15 * S, maxMs: 40 * S },
  { key: "zello-sameday", runName: "zello-sameday", label: "GPS do Zello — recolha provisória do dia", cadence: { kind: "daily", from: ZELLO_SAMEDAY_WINDOW.from, until: ZELLO_SAMEDAY_WINDOW.until }, priority: 95, minMs: 15 * S, maxMs: 45 * S },
  { key: "google-watch-renew", runName: "google-watch-renew", label: "Google: renovar canais de notificação (Calendário/Drive)", cadence: { kind: "daily", from: "03:40" }, priority: 98, minMs: 15 * S, maxMs: 40 * S },
  { key: "daily-ops", runName: "daily-ops", label: "Manutenção diária + recolha GPS final (D-2)", cadence: { kind: "daily", from: "04:30" }, priority: 100, minMs: 20 * S, maxMs: 45 * S },
  // Pressão do Extras-Dia: desde a data das Definições (extras.timesSince; acumula) da BD Multipark, por grupo de parques (retomável por grupo).
  // 47c: da Multipark lê-se só o dia que falta (um dia × grupo; guardado em ops_pressure_days) e juntam-se os dias.
  { key: "extras-pressure", runName: "extras-pressure", label: "Extras-Dia: pressão (acumula desde abril, BD Multipark)", cadence: { kind: "daily", from: "04:45" }, priority: 101, minMs: 15 * S, maxMs: 45 * S },
  { key: "rh-docs-weekly", runName: "rh-docs-weekly", label: "RH: regra documental dos extras (semanal)", cadence: { kind: "weekly", dow: 1, from: "04:45" }, priority: 102, minMs: 15 * S, maxMs: 45 * S },
  // Pauta do Rafael (7 out 2026): pedir os documentos em falta aos extras (interruptor
  // EXTRAS_DOCS_REQUEST, desligado por omissão). De manhã, não de madrugada: escreve a pessoas.
  { key: "rh-docs-request", runName: "rh-docs-request", label: "RH: pedir documentos em falta aos extras (semanal)", cadence: { kind: "weekly", dow: 1, from: "10:00" }, priority: 103, minMs: 15 * S, maxMs: 45 * S },
  // Jorge (14 out 2026): FAQs novas da base de conhecimento, 1×/semana (interruptor KB_FAQ_WEEKLY, desligado por omissão).
  { key: "kb-faq-weekly", runName: "kb-faq-weekly", label: "Formação: FAQs novas da base de conhecimento (semanal)", cadence: { kind: "weekly", dow: 1, from: "09:30" }, priority: 107, minMs: 30 * S, maxMs: 45 * S },
  { key: "ops-briefing", runName: "ops-briefing", label: "Briefing diário, anomalias e relatórios semanais", cadence: { kind: "daily", from: "07:30" }, priority: 105, minMs: 20 * S, maxMs: 45 * S },
  // MPV A1: repetições das explicações das anomalias que falharam (separado do briefing; ≤ 3 pedidos à IA; retoma se o prazo cortar).
  { key: "ops-anomaly-retries", runName: "ops-anomaly-retries", label: "Anomalias: repetir as explicações que falharam", cadence: { kind: "daily", from: "09:00" }, priority: 114, minMs: 20 * S, maxMs: 45 * S },
  // Plano 62 (P7): tempos de entrega e de recolha (D-3…D-1 + preenchimento para trás; interruptor SERVICE_TIMES, desligado).
  { key: "service-times", runName: "service-times", label: "Tempos de entrega e de recolha (BD Multipark, chamadas e GPS)", cadence: { kind: "daily", from: "05:30", after: { job: "daily-ops", fallbackFrom: "07:00" } }, priority: 112, minMs: 30 * S, maxMs: 45 * S },
  { key: "evaluation-recompute", runName: "evaluation-recompute", label: "Avaliação (recálculo do último mês)", cadence: { kind: "daily", from: "04:30", after: { job: "daily-ops", fallbackFrom: "06:00" } }, priority: 110, minMs: 15 * S, maxMs: 45 * S },
  { key: "google-ads", runName: "google-ads", label: "Google Ads (última semana)", cadence: { kind: "daily", from: "05:45" }, priority: 120, minMs: 15 * S, maxMs: 45 * S },
  { key: "google-ads-monthly", runName: "google-ads", label: "Google Ads (mês anterior)", cadence: { kind: "monthly", day: 2, from: "05:45" }, priority: 121, minMs: 15 * S, maxMs: 45 * S },
  // 19b: conversões atrasadas — a Google acerta-as até semanas depois do clique.
  { key: "google-ads-recent", runName: "google-ads", label: "Google Ads (últimos 35 dias, conversões atrasadas)", cadence: { kind: "weekly", dow: 7, from: "06:15" }, priority: 124, minMs: 15 * S, maxMs: 45 * S },
  // B1 (8 out 2026): de que campanha é cada clique (click_view) — liga as reservas só com gclid à campanha.
  // Hoje e ontem em cada volta + até 10 dias em falta por conta (janela de 90 dias); o resto na hora seguinte.
  { key: "google-ads-clicks", runName: "google-ads-clicks", label: "Google Ads: cliques (gclid → campanha)", cadence: { kind: "interval", minutes: 60 }, priority: 125, minMs: 15 * S, maxMs: 40 * S },
  { key: "meta-ads", runName: "meta-ads", label: "Meta Ads (última semana)", cadence: { kind: "daily", from: "05:45" }, priority: 122, minMs: 15 * S, maxMs: 45 * S },
  { key: "meta-ads-monthly", runName: "meta-ads", label: "Meta Ads (mês anterior)", cadence: { kind: "monthly", day: 2, from: "05:45" }, priority: 123, minMs: 15 * S, maxMs: 45 * S },
  { key: "web-analytics", runName: "web-analytics", label: "Web & SEO (GA4, Search Console, PageSpeed)", cadence: { kind: "daily", from: "09:00" }, priority: 130, minMs: 20 * S, maxMs: 45 * S },
];

// ─── Cadência do mail-sync com o push do Gmail ──────────────────────────────

/** Um push do Gmail nestas últimas horas = push saudável. */
export const MAIL_PUSH_HEALTHY_HOURS = 24;
/** mail-sync sem push saudável (é ele que traz o email). */
export const MAIL_SYNC_MINUTES = 5;
/** mail-sync com push saudável: 1×/dia, só rede de segurança e renovação do watch (expira aos 7 dias; renova-se com < 24 h). */
export const MAIL_SYNC_SAFETY_NET_MINUTES = 24 * 60;

/**
 * O push do Gmail está saudável? Interruptor MAIL_PUSH ligado, tópico
 * Pub/Sub configurado, todas as contas ativas com o watch em dia
 * (`allWatched`; omissão true) e uma notificação recebida nas últimas
 * MAIL_PUSH_HEALTHY_HOURS horas. PURA.
 */
export function mailPushHealthy(o: { flagOn: boolean; topicConfigured: boolean; lastPushAt: number | null; now: number; hours?: number; allWatched?: boolean }): boolean {
  if (!o.flagOn || !o.topicConfigured || o.lastPushAt == null || o.allWatched === false) return false;
  const age = o.now - o.lastPushAt;
  return age >= -5 * 60_000 && age <= (o.hours ?? MAIL_PUSH_HEALTHY_HOURS) * 3_600_000;
}

export interface DynamicCadence { mailPushHealthy: boolean }

/**
 * Tabela efetiva do tick: com push saudável o mail-sync passa de 5 em 5 min
 * a de hora a hora (rede de segurança); sem push volta logo aos 5 min. PURA.
 */
export function effectiveTickJobs(specs: readonly TickJobSpec[], d: DynamicCadence): TickJobSpec[] {
  return specs.map((s) => (s.key === "mail-sync"
    ? { ...s, cadence: { kind: "interval", minutes: d.mailPushHealthy ? MAIL_SYNC_SAFETY_NET_MINUTES : MAIL_SYNC_MINUTES } as JobCadence,
        label: d.mailPushHealthy ? "Comunicação: sincronização do Gmail (rede de segurança — push ativo)" : s.label }
    : s));
}

/** Dias depois do dia D em que um mensal falhado ainda é apanhado. */
export const MONTHLY_CATCHUP_DAYS = 6;
/** Falhas seguidas no mesmo período antes de um diário/mensal desistir até ao seguinte. */
export const MAX_ATTEMPTS = 3;
/** Espera entre tentativas falhadas de um diário/mensal. */
export const RETRY_AFTER_MS = 30 * 60_000;
/** Folga do lease para lá do prazo da corrida (a função pode morrer sem limpar). */
export const LEASE_GRACE_MS = 15_000;
/** Orçamento de um tick (a função tem maxDuration de 60 s no Vercel). */
export const TICK_BUDGET_MS = 50_000;
/** Margem antes do fim da função (gravar o estado e o registo de cada corrida). */
export const TICK_END_MARGIN_MS = 8_000;
/** Depois do orçamento, quanto se espera por um trabalho atrasado antes de o largar (< TICK_END_MARGIN_MS). */
export const TICK_HARD_STOP_GRACE_MS = 3_000;

export type JobStatus = "ok" | "error" | "partial" | "skipped";

export interface JobState {
  jobKey: string;
  lastStartedAt: number | null;
  lastFinishedAt: number | null;
  lastOkAt: number | null;
  lastStatus: JobStatus | null;
  lastError: string | null;
  lastDurationMs: number | null;
  /** Cursor guardado (JSON `{ p: período, c: cursor do trabalho }`). */
  resumeCursor: string | null;
  /** Período (dia "AAAA-MM-DD" / mês "AAAA-MM") dado como feito. */
  periodKey: string | null;
  /** Falhas seguidas no período atual. */
  attempts: number;
  leaseUntil: number | null;
}

export function emptyState(jobKey: string): JobState {
  return { jobKey, lastStartedAt: null, lastFinishedAt: null, lastOkAt: null, lastStatus: null, lastError: null, lastDurationMs: null, resumeCursor: null, periodKey: null, attempts: 0, leaseUntil: null };
}

// ─── Relógio de Lisboa ──────────────────────────────────────────────────────

export interface LisbonParts { date: string; month: string; day: number; hour: number; minutes: number; /** 1 = segunda … 7 = domingo */ dow: number }

const FMT = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Lisbon", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
});

export function lisbonParts(ms: number): LisbonParts {
  const p: Record<string, string> = {};
  for (const x of FMT.formatToParts(new Date(ms))) p[x.type] = x.value;
  const hour = Number(p.hour === "24" ? "0" : p.hour);
  const date = `${p.year}-${p.month}-${p.day}`;
  return { date, month: `${p.year}-${p.month}`, day: Number(p.day), hour, minutes: hour * 60 + Number(p.minute), dow: new Date(`${date}T12:00:00Z`).getUTCDay() || 7 };
}

/** Semana ISO de um dia "AAAA-MM-DD" → "AAAA-Www". PURA. */
export function isoWeekKey(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  const dow = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dow); // quinta-feira da mesma semana
  const year = d.getUTCFullYear();
  const week = Math.ceil(((d.getTime() - Date.UTC(year, 0, 1, 12)) / 86_400_000 + 1) / 7);
  return `${year}-W${String(week).padStart(2, "0")}`;
}

/** "HH:MM" → minutos do dia. */
export function hhmm(s: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (!m) throw new Error(`hora inválida: ${s}`);
  return Number(m[1]) * 60 + Number(m[2]);
}

/** Instante (epoch ms) de um dia + minutos de Lisboa (hora de verão incluída). */
export function lisbonToUtc(date: string, minutes: number): number {
  const [y, mo, d] = date.split("-").map(Number);
  const naive = Date.UTC(y, mo - 1, d, Math.floor(minutes / 60), minutes % 60);
  let guess = naive;
  for (let i = 0; i < 3; i++) {
    const p = lisbonParts(guess);
    const [py, pm, pd] = p.date.split("-").map(Number);
    const shown = Date.UTC(py, pm - 1, pd, Math.floor(p.minutes / 60), p.minutes % 60);
    const diff = shown - naive;
    if (diff === 0) break;
    guess -= diff;
  }
  return guess;
}

function addDaysIso(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// ─── Períodos e cursores ────────────────────────────────────────────────────

/** Período de um diário (dia de Lisboa) ou mensal (mês de Lisboa); intervalos → null. */
export function periodKeyFor(c: JobCadence, now: number): string | null {
  if (c.kind === "interval") return null;
  const p = lisbonParts(now);
  return c.kind === "daily" ? p.date : c.kind === "weekly" ? isoWeekKey(p.date) : p.month;
}

/** Cursor do trabalho guardado junto com o período em que foi criado. */
export function wrapCursor(period: string | null, cursor: string | null): string | null {
  return cursor == null ? null : JSON.stringify({ p: period, c: cursor });
}

/** Cursor para retomar agora (só se for do período atual; um cursor de ontem é descartado). */
export function cursorForRun(state: JobState | null | undefined, period: string | null): string | null {
  if (!state?.resumeCursor || state.lastStatus !== "partial") return null;
  try {
    const v = JSON.parse(state.resumeCursor);
    if (!v || typeof v.c !== "string") return null;
    return (v.p ?? null) === period ? v.c : null;
  } catch { return null; }
}

// ─── Está na altura? ────────────────────────────────────────────────────────

export interface DueResult { due: boolean; resume: boolean; reason: string }

function inWindow(c: Extract<JobCadence, { kind: "interval" }>, now: number): boolean {
  if (!c.window) return true;
  const h = lisbonParts(now).hour;
  return h >= c.window.fromHour && h <= c.window.toHour;
}

/**
 * O trabalho está na altura de correr agora? `states` dá o estado dos outros
 * (para "só depois de X"); `fromOverride` substitui a hora "a partir de" de um
 * diário (ex.: hora configurada nas Definições, se for mais tarde). PURA.
 */
export function isDue(spec: TickJobSpec, state: JobState | null | undefined, now: number, states: ReadonlyMap<string, JobState> = new Map(), fromOverride?: number | null): DueResult {
  const c = spec.cadence;
  const st = state ?? emptyState(spec.key);
  if (c.kind === "interval") {
    if (st.lastStatus === "partial") return { due: true, resume: true, reason: "retomar" };
    if (!inWindow(c, now)) return { due: false, resume: false, reason: "fora da janela" };
    const slot = c.minutes * 60_000;
    if (st.lastStartedAt == null) return { due: true, resume: false, reason: "nunca correu" };
    return Math.floor(st.lastStartedAt / slot) < Math.floor(now / slot)
      ? { due: true, resume: false, reason: "intervalo" }
      : { due: false, resume: false, reason: "já correu nesta fatia" };
  }
  const p = lisbonParts(now);
  const period = periodKeyFor(c, now);
  if (st.periodKey === period) return { due: false, resume: false, reason: "feito neste período" };
  if (c.kind === "daily" && c.until && p.minutes >= hhmm(c.until)) return { due: false, resume: false, reason: `fora da janela (até às ${c.until})` };
  if (c.kind === "weekly" && (p.dow < c.dow || (p.dow === c.dow && p.minutes < hhmm(c.from)))) return { due: false, resume: false, reason: `só a partir de ${WEEKDAYS[c.dow]} às ${c.from}` };
  if (c.kind === "monthly" && p.day < c.day) return { due: false, resume: false, reason: `só a partir do dia ${c.day}` };
  if (c.kind === "monthly" && p.day > c.day + MONTHLY_CATCHUP_DAYS) return { due: false, resume: false, reason: `só no dia ${c.day} do mês seguinte` };
  const from = Math.max(hhmm(c.from), fromOverride ?? 0);
  if ((c.kind === "daily" || (c.kind === "monthly" && p.day === c.day)) && p.minutes < from) return { due: false, resume: false, reason: `só a partir das ${fmtMinutes(from)}` };
  if (c.kind === "daily" && c.after) {
    const dep = states.get(c.after.job);
    const depDone = dep?.periodKey === period;
    if (!depDone && p.minutes < hhmm(c.after.fallbackFrom)) return { due: false, resume: false, reason: `à espera de ${c.after.job}` };
  }
  const resume = st.lastStatus === "partial" && cursorForRun(st, period) != null;
  if (st.lastStatus === "error" && st.attempts > 0 && st.lastFinishedAt != null && now - st.lastFinishedAt < RETRY_AFTER_MS) {
    return { due: false, resume: false, reason: "a aguardar nova tentativa" };
  }
  return { due: true, resume, reason: resume ? "retomar" : "por fazer neste período" };
}

const WEEKDAYS = ["", "segunda", "terça", "quarta", "quinta", "sexta", "sábado", "domingo"];

export function fmtMinutes(m: number): string {
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/**
 * Próxima vez que fica devido (epoch ms, aproximado ao minuto) — para o
 * cartão das Definições. `null` = só depende de outro trabalho. PURA.
 */
export function nextDueAt(spec: TickJobSpec, state: JobState | null | undefined, now: number, states: ReadonlyMap<string, JobState> = new Map(), fromOverride?: number | null): number | null {
  if (isDue(spec, state, now, states, fromOverride).due) return now;
  const st = state ?? emptyState(spec.key);
  const c = spec.cadence;
  if (c.kind === "interval") {
    const slot = c.minutes * 60_000;
    let t = (Math.floor((st.lastStartedAt ?? now) / slot) + 1) * slot;
    if (!inWindow(c, Math.max(t, now))) t = Math.max(t, (Math.floor(now / slot) + 1) * slot);
    for (let i = 0; i < 400 && !inWindow(c, t); i++) t += slot;
    return t;
  }
  const p = lisbonParts(now);
  const from = Math.max(hhmm(c.from), fromOverride ?? 0);
  const waitingRetry = st.lastStatus === "error" && st.attempts > 0 && st.lastFinishedAt != null && now - st.lastFinishedAt < RETRY_AFTER_MS;
  if (c.kind === "daily") {
    if (st.periodKey === p.date || (c.until && p.minutes >= hhmm(c.until))) return lisbonToUtc(addDaysIso(p.date, 1), from);
    if (waitingRetry) return st.lastFinishedAt! + RETRY_AFTER_MS;
    const depPending = !!c.after && states.get(c.after.job)?.periodKey !== p.date;
    return lisbonToUtc(p.date, depPending ? Math.max(from, hhmm(c.after!.fallbackFrom)) : from);
  }
  if (c.kind === "weekly") {
    const monday = addDaysIso(p.date, 1 - p.dow);
    const thisWeek = addDaysIso(monday, c.dow - 1);
    if (st.periodKey !== isoWeekKey(p.date)) {
      if (waitingRetry) return st.lastFinishedAt! + RETRY_AFTER_MS;
      return lisbonToUtc(thisWeek, from);
    }
    return lisbonToUtc(addDaysIso(thisWeek, 7), from);
  }
  const day = String(c.day).padStart(2, "0");
  if (st.periodKey !== p.month && p.day <= c.day + MONTHLY_CATCHUP_DAYS) {
    if (waitingRetry) return st.lastFinishedAt! + RETRY_AFTER_MS;
    return lisbonToUtc(`${p.month}-${day}`, from);
  }
  const [y, m] = p.month.split("-").map(Number);
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  return lisbonToUtc(`${ny}-${String(nm).padStart(2, "0")}-${day}`, from);
}

// ─── Plano do tick ──────────────────────────────────────────────────────────

export interface PlannedJob { key: string; resume: boolean; reason: string }

/** Devidos, por ordem: primeiro os que retomam, depois por prioridade. PURA. */
export function planTick(specs: readonly TickJobSpec[], states: ReadonlyMap<string, JobState>, now: number, fromOverrides: ReadonlyMap<string, number | null> = new Map()): PlannedJob[] {
  const out: Array<PlannedJob & { priority: number }> = [];
  for (const s of specs) {
    const d = isDue(s, states.get(s.key), now, states, fromOverrides.get(s.key));
    if (d.due) out.push({ key: s.key, resume: d.resume, reason: d.reason, priority: s.priority });
  }
  out.sort((a, b) => (a.resume === b.resume ? a.priority - b.priority : a.resume ? -1 : 1));
  return out.map(({ key, resume, reason }) => ({ key, resume, reason }));
}

/** Fim do orçamento do tick: 50 s depois do início, e sempre antes do prazo da função. PURA. */
export function tickBudgetEnd(startedAt: number, functionDeadline?: number | null, budgetMs = TICK_BUDGET_MS): number {
  const end = startedAt + budgetMs;
  return functionDeadline ? Math.min(end, functionDeadline - TICK_END_MARGIN_MS) : end;
}

/** Prazo de uma corrida dentro do tick; `null` = não há tempo mínimo útil (fica para o próximo). PURA. */
export function jobDeadline(spec: Pick<TickJobSpec, "minMs" | "maxMs">, now: number, budgetEndAt: number): number | null {
  if (budgetEndAt - now < spec.minMs) return null;
  return Math.min(budgetEndAt, now + spec.maxMs);
}

/** O lease está livre (sem dono ou já expirado)? PURA. */
export function leaseFree(leaseUntil: number | null | undefined, now: number): boolean {
  return leaseUntil == null || leaseUntil <= now;
}

// ─── Resultado → novo estado ────────────────────────────────────────────────

export interface RunOutcome {
  ok: boolean; done: boolean; cursor: string | null; error: string | null; startedAt: number; finishedAt: number;
  /** 20b: a corrida saiu sem fazer o trabalho (interruptor desligado, sem configuração…) — motivo. */
  skipped?: string | null;
  /** Falhou e não vale a pena repetir neste período: fica com falha e fechado até ao seguinte. */
  giveUp?: boolean;
}

/** Campos do estado depois de uma corrida (liberta o lease). PURA. */
export function applyOutcome(spec: TickJobSpec, prev: JobState | null | undefined, o: RunOutcome): JobState {
  const st = { ...(prev ?? emptyState(spec.key)) };
  const period = periodKeyFor(spec.cadence, o.startedAt);
  const periodic = spec.cadence.kind !== "interval";
  // Tentativas contam por período: um período novo recomeça do zero.
  const prevPeriod = st.lastStartedAt == null ? null : periodKeyFor(spec.cadence, st.lastStartedAt);
  const attemptsBefore = prevPeriod === period ? st.attempts : 0;
  st.lastStartedAt = o.startedAt;
  st.lastFinishedAt = o.finishedAt;
  st.lastDurationMs = Math.max(0, o.finishedAt - o.startedAt);
  st.leaseUntil = null;
  if (o.ok) {
    st.lastError = null;
    st.attempts = 0;
    if (o.done && o.skipped) {
      // 20b: saltado ≠ feito — o período fica arrumado (não repete de 5 em
      // 5 min), mas o "Último OK" não avança e o motivo fica à vista.
      st.lastStatus = "skipped";
      st.lastError = `saltado: ${o.skipped}`.slice(0, 1000);
      st.resumeCursor = null;
      if (periodic) st.periodKey = period;
    } else if (o.done) {
      st.lastStatus = "ok";
      st.lastOkAt = o.finishedAt;
      st.resumeCursor = null;
      if (periodic) st.periodKey = period;
    } else {
      st.lastStatus = "partial";
      // Sem cursor próprio, fica um marcador: "retomar" (repete a chamada).
      st.resumeCursor = wrapCursor(period, o.cursor ?? "");
    }
    return st;
  }
  st.lastStatus = "error";
  st.lastError = (o.error ?? "erro").slice(0, 1000);
  if (!periodic) { st.attempts = 0; st.resumeCursor = null; return st; }
  st.attempts = attemptsBefore + 1;
  st.resumeCursor = o.done ? null : wrapCursor(period, o.cursor ?? "");
  if (st.attempts >= MAX_ATTEMPTS || o.giveUp) { st.periodKey = period; st.resumeCursor = null; }
  return st;
}

/** "a cada 5 min", "de hora a hora (08h–23h)", "diário a partir das 04:30", … PURA. */
export function describeCadence(c: JobCadence): string {
  if (c.kind === "interval") {
    const base = c.minutes < 60 ? `a cada ${c.minutes} min` : c.minutes === 60 ? "de hora a hora" : `a cada ${c.minutes / 60} h`;
    return c.window ? `${base} (${String(c.window.fromHour).padStart(2, "0")}h–${String(c.window.toHour).padStart(2, "0")}h)` : base;
  }
  if (c.kind === "daily") {
    if (c.until) return `diário das ${c.from} às ${c.until}`;
    return `diário a partir das ${c.from}${c.after ? ` (depois de ${c.after.job}; o mais tardar ${c.after.fallbackFrom})` : ""}`;
  }
  if (c.kind === "weekly") return `semanal, ${WEEKDAYS[c.dow]} a partir das ${c.from}`;
  return `mensal, dia ${c.day} a partir das ${c.from}`;
}
