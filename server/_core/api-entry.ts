import express from "express";
import { registerOAuthRoutes } from "./oauth";
import { registerGoogleAdsRoutes } from "../integrations/googleAds/routes";
import { registerMetaAdsRoutes } from "../integrations/meta/routes";
import { registerGoogleBusinessRoutes } from "../integrations/googleBusiness/routes";
import { registerGoogleAccountRoutes } from "../google/routes";
import { registerMailRoutes } from "../mail/routes";
import { syncReviews as syncGoogleBusinessReviews } from "../integrations/googleBusiness/service";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { createExternalApiRouter } from "../externalApi";
import { createMcpApiRouter } from "../mcpApi";
import { createCentralSugarRouter } from "../centralSugar";
import { CENTRAL_SUGAR_BASE_PATH } from "../../shared/centralSugar";
import { createCentralOneNetRouter } from "../centralOneNet";
import { CENTRAL_ONENET_BASE_PATH } from "../../shared/centralOneNet";
import { createWhatsappWebhookRouter } from "../whatsappWebhook";
import { registerWhatsappCallStreamRoute } from "../whatsappCallStream";
import { registerCentralRingStreamRoute } from "../centralRing";
import { createMultiparkWebhookRouter, retryMultiparkDeliveries } from "../multiparkWebhook";
import { getDeadline, waitUntil } from "@vercel/functions";
import { deliveryErrorCode } from "../bookingDeliveryQueue";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { logTrpcServerError } from "./trpcErrorLog";
import { sdk } from "./sdk";
import { requireSession } from "./requireSession";
import { cronAuthOk as cronBearerAuthOk } from "../cronAuth";
import { cronRunRecorder } from "../cronRuns";
import { registerInitialBookingPriceRoutes } from "../multiparkDb/initialBookingPriceRoutes";
import { registerActiveAgentsExportRoutes } from "../multiparkDb/activeAgentsExportRoutes";

const app = express();
app.set("trust proxy", 1);
// WhatsApp webhook (Meta) — MONTADO ANTES do express.json global: a validação
// da assinatura HMAC precisa do raw body intacto (usa express.raw internamente).
app.use("/api/whatsapp/webhook", createWhatsappWebhookRouter());
// Webhook das Conexões Multipark (reservas em tempo real) — também precisa do
// raw body para o HMAC, por isso monta antes do express.json.
app.use("/api/multipark/webhook", createMultiparkWebhookRouter({
  afterReceive: () => waitUntil(retryMultiparkDeliveries(Date.now() + 35_000).catch(error => {
    console.error('[MultiparkWebhook] recuperação adiada:', deliveryErrorCode(error));
  })),
}));
// Central Vodafone: avisos das chamadas do portal One Net ("Integração CRM").
// Também antes do express.json: só se lê o corpo (até 64 KB) como veio.
app.use(CENTRAL_ONENET_BASE_PATH, createCentralOneNetRouter());
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ limit: "50mb", extended: true }));
registerInitialBookingPriceRoutes(app);
registerActiveAgentsExportRoutes(app);
// Registo de TODAS as corridas de /api/cron/* (tabela cron_runs → Definições →
// Estado do sistema). Montado antes das rotas; waitUntil mantém a função viva
// até a linha final estar escrita.
app.use("/api/cron", cronRunRecorder({ defer: (p) => waitUntil(p) }));

let initError: string | null = null;

try {
  registerOAuthRoutes(app);
  registerGoogleAdsRoutes(app);
  registerMetaAdsRoutes(app);
  registerGoogleBusinessRoutes(app, () => waitUntil(syncGoogleBusinessReviews().catch(() => {
    console.error('[Google Business] A recolha será retomada pelo cron.');
  })));
  // Comunicação: "Ligar a minha conta Google" (OAuth por utilizador), cron
  // /api/cron/mail-sync, push do Gmail e anexos a pedido.
  // Notificações da Google (Calendário/Drive): POST /api/google/push.
  registerGoogleAccountRoutes(app, { defer: (p) => waitUntil(p) });
  registerMailRoutes(app, { defer: (p) => waitUntil(p) });
  app.use("/api/external", createExternalApiRouter());
  app.use("/api/v1", createMcpApiRouter());
  // 39a: a central Vodafone (One Net Attendant Console) fala com a dashboard como se fosse um Sugar CRM.
  app.use(CENTRAL_SUGAR_BASE_PATH, createCentralSugarRouter());
  // Toque das chamadas do WhatsApp por SSE (GET, sessão por cookie).
  registerWhatsappCallStreamRoute(app);
  registerCentralRingStreamRoute(app);

  // Upload multipart (paridade com o index.ts do Railway — os PDAs usam isto
  // p/ a foto de entrada/saída do check-in; sem isto o Vercel dava 404).
  // NOTA: o Vercel limita o body a ~4.5MB — o cliente redimensiona antes.
  app.post("/api/upload", requireSession, async (req, res, next) => {
    const multer = (await import("multer")).default;
    const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 4 * 1024 * 1024 } });
    upload.single("file")(req as any, res as any, async (err: any) => {
      if (err) return res.status(400).json({ error: err.message || "Upload inválido" });
      try {
        const file = (req as any).file;
        if (!file) return res.status(400).json({ error: "No file" });
        const { storagePut } = await import("../storage");
        const ext = file.originalname?.split(".").pop() || "bin";
        const key = `uploads/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
        const { url } = await storagePut(key, file.buffer, file.mimetype);
        // Recibo: prova que foi esta pessoa que carregou (anexos de email, 17d).
        const { uploadTicket } = await import("../uploadTicket");
        const uid = Number((req as any).sessionUser?.id);
        return res.json({ url, key, ...(uid ? { ticket: uploadTicket(uid, key) } : {}) });
      } catch (e: any) {
        console.error("[Upload] Error:", e);
        return res.status(500).json({ error: e.message || "Upload failed" });
      }
    });
  });

  // Abre um ficheiro do storage pela KEY, com autorização por entidade e
  // redireção para um GET assinado (server/fileRoute.ts). As URLs relativas
  // "/uploads/..." gravadas na BD não são servidas no Vercel (o rewrite manda
  // tudo o que não é /api p/ o index.html) — resolvem-se por aqui.
  app.get(/^\/api\/file\/(.+)/, async (req, res) => {
    const { fileRoute } = await import("../fileRoute");
    return fileRoute(req as any, res as any);
  });

  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
      // 500 com a causa no log (caminho, código, mensagem) — nunca o input.
      onError: logTrpcServerError,
    })
  );
} catch (err: any) {
  initError = err.stack || err.message || String(err);
  console.error("[API Init Error]", initError);
}

// ─── Crons ───────────────────────────────────────────────────────────────────
// Agendador OFICIAL: /api/cron/tick, chamado de 5 em 5 min pelo cron-job.org
// (docs/ajuda/agendador.md); o GitHub Actions só o chama à mão
// (.github/workflows/cron-tick.yml, sem schedule). O tick decide pela hora de
// Lisboa o que está na altura (server/cronSchedule.ts) e corre os trabalhos
// com lease, prazo e retoma (server/cronScheduler.ts). Os endpoints de cada
// trabalho ficam para uso manual (workflow_dispatch / curl) e partilham o
// código com o tick (server/cronJobs.ts). Todos exigem Authorization: Bearer
// <CRON_SECRET>; sem a env var, nenhuma chamada é permitida (server/cronAuth).
function cronAuthOk(req: any): boolean {
  return cronBearerAuthOk(req.headers?.["authorization"]);
}

/** Prazo de um endpoint manual: < 50 s (maxDuration 60 s, margem para responder). */
const manualDeadline = (ms = 45_000) => Date.now() + ms;

// Agendador único. Responde logo 202 com o que vai arrancar e continua em
// segundo plano (waitUntil do Vercel mantém a função viva até ~60 s — o
// orçamento do tick é 50 s desde a chegada do pedido e respeita o prazo real
// da função, getDeadline). ?wait=1 → corre tudo e devolve o relatório
// completo (ok:false se algum trabalho falhou) — usado pelo GitHub Actions.
app.get("/api/cron/tick", async (req, res) => {
  if (!cronAuthOk(req)) return res.status(401).json({ error: "Unauthorized" });
  const startedAt = Date.now();
  try {
    const { planDueJobs, runTick } = await import("../cronScheduler");
    const { tickBudgetEnd } = await import("../cronSchedule");
    const budgetEndAt = tickBudgetEnd(startedAt, getDeadline()?.getTime() ?? null);
    const plan = await planDueJobs(startedAt);
    if (req.query?.wait === "1") {
      const report = await runTick(plan, budgetEndAt);
      return res.json({ ranAt: new Date().toISOString(), ...report });
    }
    const work = runTick(plan, budgetEndAt)
      .then((r) => { if (!r.ok) console.warn("[cron tick]", r.errors.join(" | ").slice(0, 500)); })
      .catch((err) => console.error("[cron tick] falhou:", String(err?.message ?? err).slice(0, 200)));
    waitUntil(work);
    return res.status(202).json({ ok: true, accepted: true, ranAt: new Date().toISOString(), budgetMs: budgetEndAt - startedAt, starting: plan.planned });
  } catch (err: any) {
    return res.status(500).json({ ok: false, error: String(err?.message ?? err).slice(0, 300) });
  }
});

// Fila de notificações + detalhe (tick: de hora a hora). Falhas
// de itens vão em `warnings` e o cron fica verde; 503 só se uma fase falhar.
app.get("/api/cron/multipark-deliveries", async (req, res) => {
  if (!cronAuthOk(req)) return res.status(401).json({ error: "Unauthorized" });
  const { multiparkDeliveriesCron, sendCronRun } = await import("../cronJobs");
  sendCronRun(res, await multiparkDeliveriesCron({ deadlineAt: manualDeadline() }));
});

// Descoberta do esquema da BD Multipark A PARTIR DA VERCEL (é onde está a
// DATABASE_URL_MULTIPARK; o valor é "sensível" e não sai de lá). Faz o mesmo
// que scripts/multipark-db-schema.ts: SÓ ESTRUTURA (tabelas, colunas, chaves,
// índices, enums, contagens aproximadas) — nunca lê linhas. Recusa se a
// sessão não ficar só de leitura. ?format=md (omissão) | json; ?schema=a,b.
// Chamado à mão pelo workflow .github/workflows/multipark-db-schema.yml.
app.get("/api/cron/multipark-db-schema", async (req, res) => {
  if (!cronAuthOk(req)) return res.status(401).json({ error: "Unauthorized" });
  const { getMultiparkDb, isMultiparkDbConfigured, redactSecrets } = await import("../multiparkDb/client");
  if (!isMultiparkDbConfigured()) {
    return res.status(503).json({ ok: false, error: "DATABASE_URL_MULTIPARK não está definida neste ambiente." });
  }
  try {
    const db = await getMultiparkDb();
    const readOnly = await db.readOnlyCheck();
    if (!readOnly) {
      return res.status(409).json({ ok: false, engine: db.engine, readOnly, error: "A sessão NÃO ficou só de leitura — parar e pedir um utilizador só de leitura." });
    }
    const { loadSchemaSnapshot, renderSchemaMarkdown } = await import("../multiparkDb/schemaDoc");
    const schemaParam = typeof req.query?.schema === "string" ? req.query.schema : "";
    const schemas = schemaParam.split(",").map((s: string) => s.trim()).filter(Boolean).slice(0, 10);
    const snap = await loadSchemaSnapshot(db, schemas.length ? { schemas } : {});
    if (req.query?.format === "json") return res.status(200).json({ ok: true, engine: db.engine, readOnly, snapshot: snap });
    res.status(200).type("text/markdown; charset=utf-8").send(renderSchemaMarkdown(snap) + "\n");
  } catch (err) {
    console.error("[multipark-db-schema] falhou:", redactSecrets(err));
    res.status(500).json({ ok: false, error: redactSecrets(err).slice(0, 500) });
  }
});

// Sonda do mapeamento da BD Multipark (README, passo 3): compara reservas e
// movimentos recentes que já temos (da API) com a BD deles — datas nos dois
// modos, ids, preços. SÓ LÊ; dados pessoais só como igual/diferente.
// ?sample=10 (máx 20) &days=14. Chamado pelo workflow multipark-db-schema.yml (modo "probe").
app.get("/api/cron/multipark-db-probe", async (req, res) => {
  if (!cronAuthOk(req)) return res.status(401).json({ error: "Unauthorized" });
  const { isMultiparkDbConfigured, redactSecrets } = await import("../multiparkDb/client");
  if (!isMultiparkDbConfigured()) {
    return res.status(503).json({ ok: false, error: "DATABASE_URL_MULTIPARK não está definida neste ambiente." });
  }
  try {
    const { runMultiparkDbProbe } = await import("../multiparkDb/probe");
    const sample = Number(req.query?.sample) || undefined;
    const days = Number(req.query?.days) || undefined;
    res.status(200).json(await runMultiparkDbProbe({ sample, days }));
  } catch (err) {
    console.error("[multipark-db-probe] falhou:", redactSecrets(err));
    res.status(500).json({ ok: false, error: redactSecrets(err).slice(0, 500) });
  }
});

// Diferenças nossa BD × BD da Multipark (a deles é a referência): lê as duas
// por inteiro, compara reserva a reserva (com o porquê e onde) e devolve o
// resultado. SÓ LÊ as duas BD; sem dados pessoais do cliente.
// ?foco=AAAA-MM-DD (lista tudo o que foi cancelado nesse dia).
// Workflow multipark-db-schema.yml (modo "diferencas").
app.get("/api/cron/multipark-db-diff", async (req, res) => {
  if (!cronAuthOk(req)) return res.status(401).json({ error: "Unauthorized" });
  const { isMultiparkDbConfigured, redactSecrets } = await import("../multiparkDb/client");
  if (!isMultiparkDbConfigured()) {
    return res.status(503).json({ ok: false, error: "DATABASE_URL_MULTIPARK não está definida neste ambiente." });
  }
  try {
    const { runMultiparkDbDiff } = await import("../multiparkDb/diff");
    const focus = typeof req.query?.foco === "string" ? req.query.foco : null;
    res.status(200).json(await runMultiparkDbDiff({ focus }));
  } catch (err) {
    console.error("[multipark-db-diff] falhou:", redactSecrets(err));
    res.status(500).json({ ok: false, error: redactSecrets(err).slice(0, 500) });
  }
});

// Perfil da BD da Multipark: o que cada tabela/coluna guarda de facto
// (% preenchida, datas, valores de categoria, chaves JSON, servidores dos
// URLs) + catálogos de negócio. SÓ LÊ; valores pessoais nunca saem.
// ?tables=A,B (vazio = todas) &catalogos=1. Devolve `pendentes` se não couber
// tudo numa chamada. Workflow multipark-db-schema.yml (modo "perfil").
app.get("/api/cron/multipark-db-profile", async (req, res) => {
  if (!cronAuthOk(req)) return res.status(401).json({ error: "Unauthorized" });
  const { isMultiparkDbConfigured, redactSecrets } = await import("../multiparkDb/client");
  if (!isMultiparkDbConfigured()) {
    return res.status(503).json({ ok: false, error: "DATABASE_URL_MULTIPARK não está definida neste ambiente." });
  }
  try {
    const { runMultiparkDbProfile } = await import("../multiparkDb/profile");
    const tables = typeof req.query?.tables === "string" && req.query.tables ? req.query.tables.split(",").map((s: string) => s.trim()).filter(Boolean).slice(0, 100) : undefined;
    res.status(200).json(await runMultiparkDbProfile({ tables, withCatalogs: req.query?.catalogos === "1", listOnly: req.query?.lista === "1" }));
  } catch (err) {
    console.error("[multipark-db-profile] falhou:", redactSecrets(err));
    res.status(500).json({ ok: false, error: redactSecrets(err).slice(0, 500) });
  }
});

// Ligações automáticas funcionário ↔ utilizador ↔ agente Multipark (Fase 1).
// Conservador e idempotente — ver server/identityLink.ts.
app.get("/api/cron/identity-sweep", async (req, res) => {
  if (!cronAuthOk(req)) return res.status(401).json({ error: "Unauthorized" });
  const { identitySweepCron, sendCronRun } = await import("../cronJobs");
  sendCronRun(res, await identitySweepCron());
});

// CRM: fichas de cliente a partir das reservas (por lotes; ?restart=1 recomeça
// do princípio sem desfazer ligações) e sugestões para juntar fichas.
app.get("/api/cron/crm-sync", async (req, res) => {
  if (!cronAuthOk(req)) return res.status(401).json({ error: "Unauthorized" });
  const { crmSyncCron, sendCronRun } = await import("../cronJobs");
  sendCronRun(res, await crmSyncCron({ deadlineAt: manualDeadline(), restart: req.query?.restart === "1" }));
});
app.get("/api/cron/crm-pro-sync", async (req, res) => {
  if (!cronAuthOk(req)) return res.status(401).json({ error: "Unauthorized" });
  const { crmProSyncCron, sendCronRun } = await import("../cronJobs");
  sendCronRun(res, await crmProSyncCron({ deadlineAt: manualDeadline() }));
});
app.get("/api/cron/crm-suggestions", async (req, res) => {
  if (!cronAuthOk(req)) return res.status(401).json({ error: "Unauthorized" });
  const { crmSuggestionsCron, sendCronRun } = await import("../cronJobs");
  sendCronRun(res, await crmSuggestionsCron({ deadlineAt: manualDeadline() }));
});

// Serviços extra das reservas → tarefas (Definições → Parâmetros → Serviços → tarefas).
app.get("/api/cron/services-tasks", async (req, res) => {
  if (!cronAuthOk(req)) return res.status(401).json({ error: "Unauthorized" });
  const { serviceTasksCron, sendCronRun } = await import("../cronJobs");
  sendCronRun(res, await serviceTasksCron({ deadlineAt: manualDeadline() }));
});

// Caixa, fase 2: varredura do dinheiro (3 em 3 h) e fecho do dia (D-1 e D-2).
app.get("/api/cron/cash-sweep", async (req, res) => {
  if (!cronAuthOk(req)) return res.status(401).json({ error: "Unauthorized" });
  const { cashSweepCron, sendCronRun } = await import("../cronJobs");
  sendCronRun(res, await cashSweepCron({ deadlineAt: manualDeadline() }));
});
app.get("/api/cron/cash-close", async (req, res) => {
  if (!cronAuthOk(req)) return res.status(401).json({ error: "Unauthorized" });
  const { cashCloseCron, sendCronRun } = await import("../cronJobs");
  sendCronRun(res, await cashCloseCron({ deadlineAt: manualDeadline() }));
});
app.get("/api/cron/cash-external", async (req, res) => {
  if (!cronAuthOk(req)) return res.status(401).json({ error: "Unauthorized" });
  const { cashExternalCron, sendCronRun } = await import("../cronJobs");
  sendCronRun(res, await cashExternalCron({ deadlineAt: manualDeadline() }));
});

// "Pressão" do Extras-Dia (desde extras.timesSince, acumula; BD Multipark → ops_pressure_stats).
// ?cursor=… retoma no grupo seguinte (vem na resposta quando done:false).
// 47c: ?reprocessar=AAAA-MM-DD (ou AAAA-MM-DD..AAAA-MM-DD) volta a ler da
// Multipark esses dias já guardados (o pedido segue no cursor das chamadas seguintes).
app.get("/api/cron/extras-pressure", async (req, res) => {
  if (!cronAuthOk(req)) return res.status(401).json({ error: "Unauthorized" });
  const { extrasPressureCron, sendCronRun } = await import("../cronJobs");
  const { parseReprocessParam } = await import("../extrasPressure");
  const cursor = typeof req.query?.cursor === "string" ? req.query.cursor.slice(0, 400) : null;
  const reprocess = typeof req.query?.reprocessar === "string" ? parseReprocessParam(req.query.reprocessar, new Date().toISOString().slice(0, 19).replace("T", " ")) : null;
  if (typeof req.query?.reprocessar === "string" && !reprocess) return res.status(400).json({ error: "reprocessar: usar AAAA-MM-DD ou AAAA-MM-DD..AAAA-MM-DD" });
  sendCronRun(res, await extrasPressureCron({ deadlineAt: manualDeadline(), cursor, reprocess }));
});

// Plano 62 (P7): tempos de entrega e de recolha. Interruptor SERVICE_TIMES (desligado
// por omissão). ?reprocessar=AAAA-MM-DD (ou AAAA-MM-DD..AAAA-MM-DD, até 120 dias) refaz
// esses dias (blocos de 7; a resposta traz `next` com o que falta) — mesmo desligado.
app.get("/api/cron/service-times", async (req, res) => {
  if (!cronAuthOk(req)) return res.status(401).json({ error: "Unauthorized" });
  const { serviceTimesCron, sendCronRun } = await import("../cronJobs");
  const { parseServiceReprocess } = await import("../serviceTimesJob");
  const reprocess = typeof req.query?.reprocessar === "string" ? parseServiceReprocess(req.query.reprocessar) : null;
  if (typeof req.query?.reprocessar === "string" && !reprocess) return res.status(400).json({ error: "reprocessar: usar AAAA-MM-DD ou AAAA-MM-DD..AAAA-MM-DD (até 120 dias)" });
  sendCronRun(res, await serviceTimesCron({ deadlineAt: manualDeadline(), reprocess }));
});

// Manutenção diária + recolha GPS FINAL do Zello (D-2 e dias
// em falta), tudo dentro do prazo e retomável (done:false → chamar outra vez).
// ?collectOnly=1 salta a manutenção; ?date=YYYY-MM-DD recolhe esse dia.
app.get("/api/cron/daily-ops", async (req, res) => {
  if (!cronAuthOk(req)) return res.status(401).json({ error: "Unauthorized" });
  const { dailyOpsCron, sendCronRun } = await import("../cronJobs");
  const date = typeof req.query?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date) ? req.query.date : null;
  sendCronRun(res, await dailyOpsCron({ deadlineAt: manualDeadline(), collectOnly: req.query?.collectOnly === "1", date }));
});

// GPS do Zello — passagem provisória do dia de hoje (tick: 23:15–23:55 de
// Lisboa). À mão só faz sentido antes da meia-noite.
app.get("/api/cron/zello-sameday", async (req, res) => {
  if (!cronAuthOk(req)) return res.status(401).json({ error: "Unauthorized" });
  const { zelloSameDayCron, sendCronRun } = await import("../cronJobs");
  sendCronRun(res, await zelloSameDayCron({ deadlineAt: manualDeadline() }));
});

// RH — regra documental dos extras (tick: segunda a partir das 04:45).
app.get("/api/cron/rh-docs-weekly", async (req, res) => {
  if (!cronAuthOk(req)) return res.status(401).json({ error: "Unauthorized" });
  const { rhDocsWeeklyCron, sendCronRun } = await import("../cronJobs");
  sendCronRun(res, await rhDocsWeeklyCron());
});

// RH — pedir os documentos em falta aos extras (tick: segunda a partir das 10:00;
// interruptor EXTRAS_DOCS_REQUEST). ?cursor=N retoma depois da ficha N.
app.get("/api/cron/rh-docs-request", async (req, res) => {
  if (!cronAuthOk(req)) return res.status(401).json({ error: "Unauthorized" });
  const { rhDocsRequestCron, sendCronRun } = await import("../cronJobs");
  const cursor = typeof req.query.cursor === "string" ? req.query.cursor : null;
  sendCronRun(res, await rhDocsRequestCron({ deadlineAt: manualDeadline(), cursor }));
});

// Avaliação (motor único): recalcula o último mês (31 dias) em fatias de 7
// dias; done:false + nextOffset → repetir com ?offsetDays=N.
app.get("/api/cron/evaluation-recompute", async (req, res) => {
  if (!cronAuthOk(req)) return res.status(401).json({ error: "Unauthorized" });
  const { evaluationRecomputeCron, offsetParam, sendCronRun } = await import("../cronJobs");
  sendCronRun(res, await evaluationRecomputeCron({ deadlineAt: manualDeadline(), offsetDays: offsetParam(req.query?.offsetDays) }));
});

// Automação dos extras (pedido de disponibilidade à quinta, lembrete ao
// sábado, aviso de escala e alerta de cobertura às 18h, …). O módulo decide
// pela hora de Lisboa; com prazo — done:false + nextStep → ?from=<passo>.
app.get("/api/cron/extras-auto", async (req, res) => {
  if (!cronAuthOk(req)) return res.status(401).json({ error: "Unauthorized" });
  const { extrasAutoCron, sendCronRun } = await import("../cronJobs");
  const from = typeof req.query?.from === "string" && /^[a-z-]{1,40}$/.test(req.query.from) ? req.query.from : null;
  sendCronRun(res, await extrasAutoCron({ deadlineAt: manualDeadline(), from }));
});

// Briefing diário por cidade (07:30 Lisboa), anomalias e, à segunda,
// relatórios semanais (server/aiOps/cron.ts). Idempotente; done:false → repetir.
app.get("/api/cron/ops-briefing", async (req, res) => {
  if (!cronAuthOk(req)) return res.status(401).json({ error: "Unauthorized" });
  const { opsBriefingCron, sendCronRun } = await import("../cronJobs");
  sendCronRun(res, await opsBriefingCron({ deadlineAt: manualDeadline(), force: req.query?.force === "1" }));
});

// MPV A1: repetições das explicações das anomalias que falharam (≤ 3 pedidos
// à IA; done:false → repetir). Trabalho `ops-anomaly-retries` do agendador.
app.get("/api/cron/ops-anomaly-retries", async (req, res) => {
  if (!cronAuthOk(req)) return res.status(401).json({ error: "Unauthorized" });
  const { opsAnomalyRetriesCron, sendCronRun } = await import("../cronJobs");
  sendCronRun(res, await opsAnomalyRetriesCron({ deadlineAt: manualDeadline() }));
});

// Escala automática dos extras (propor às 11h, confirmar e avisar às 15h, por
// omissão — Definições → Parâmetros → Extras-dia). Tick: de 15 em 15 min das
// 08h às 23h de Lisboa (plano MPV F7); tudo idempotente. ok:false só com erros.
app.get("/api/cron/extras-schedule", async (req, res) => {
  if (!cronAuthOk(req)) return res.status(401).json({ error: "Unauthorized" });
  const { extrasScheduleCron, sendCronRun } = await import("../cronJobs");
  sendCronRun(res, await extrasScheduleCron());
});

// Plano MPV F7: lembretes 30 min antes da proposta e da confirmação (interruptor
// EXTRAS_REMINDERS). Um por dia, cidade e hora. Trabalho `extras-reminders`.
app.get("/api/cron/extras-reminders", async (req, res) => {
  if (!cronAuthOk(req)) return res.status(401).json({ error: "Unauthorized" });
  const { extrasRemindersCron, sendCronRun } = await import("../cronJobs");
  sendCronRun(res, await extrasRemindersCron());
});

// Plano MPV F7 (§6.2): críticas 5★ respondidas sozinhas (interruptor
// REVIEW_AUTO_PUBLISH_5STAR, desligado; desligado não faz nada). Trabalho `reviews-5star`.
app.get("/api/cron/reviews-5star", async (req, res) => {
  if (!cronAuthOk(req)) return res.status(401).json({ error: "Unauthorized" });
  const { reviewsFiveStarCron, sendCronRun } = await import("../cronJobs");
  sendCronRun(res, await reviewsFiveStarCron({ deadlineAt: manualDeadline() }));
});

// IA na comunicação com clientes: triagem do WhatsApp, reclamações por
// triar, rascunhos das críticas e Perdidos — lotes pequenos. Nunca envia nada.
app.get("/api/cron/ai-comms", async (req, res) => {
  if (!cronAuthOk(req)) return res.status(401).json({ error: "Unauthorized" });
  const { aiCommsCron, sendCronRun } = await import("../cronJobs");
  sendCronRun(res, await aiCommsCron({ deadlineAt: manualDeadline() }));
});

// Health check. Público: só { ok, version? }. Com sessão admin/super_admin
// ou Authorization: Bearer <CRON_SECRET> → presença (booleana) das variáveis
// críticas. O erro/stack de arranque NUNCA sai na resposta — só no log.
// Servido SÓ por este bundle: uma função própria em api/ sobrepõe-se ao rewrite
// e, compilada sozinha (ESM), rebentava — ver server/apiHealth.test.ts.
app.get("/api/health", async (req, res) => {
  const { buildHealthBody, cronBearerOk } = await import("../opsRules");
  let detailed = cronBearerOk(req.headers["authorization"]);
  if (!detailed && !initError) {
    try {
      const user = await sdk.authenticateRequest(req);
      detailed = !!user && (user.role === "admin" || user.role === "super_admin");
    } catch { /* sem sessão → resposta pública */ }
  }
  res.status(initError ? 503 : 200).json(buildHealthBody({ initFailed: !!initError, detailed }));
});

// Handler for Vercel serverless
const handler = async (req: any, res: any) => {
  if (initError && !req.url.includes("/api/health")) {
    // Detalhe (stack) só no log do servidor — nunca na resposta.
    return res.status(500).json({ error: "Server init failed" });
  }
  app(req, res);
};

export default handler;
