import { mysqlTable, mysqlSchema, AnyMySqlColumn, bigint, int, varchar, text, timestamp, datetime, index, uniqueIndex, decimal, mysqlEnum, tinyint, boolean, date, json, mediumtext, longtext, primaryKey, char, smallint } from "drizzle-orm/mysql-core"
import { sql } from "drizzle-orm"

export const activityLogs = mysqlTable("activity_logs", {
	id: bigint({ mode: "number" }).autoincrement().primaryKey(),
	userId: int().notNull(),
	action: varchar({ length: 64 }).notNull(),
	entity: varchar({ length: 64 }).notNull(),
	entityId: int(),
	details: text(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	// 0410: origem (ui, cron, api_key, site, system…); null = registos antigos.
	source: varchar({ length: 16 }),
},
(table) => [
	// Migração 0095: página de Logs (datas/entidade) + retenção por data.
	index("idx_activity_logs_createdAt").on(table.createdAt),
	index("idx_activity_logs_entity_createdAt").on(table.entity, table.createdAt),
	index("idx_activity_logs_source_createdAt").on(table.source, table.createdAt),
]);

export const annualReports = mysqlTable("annual_reports", {
	id: int().autoincrement().primaryKey(),
	projectId: int(),
	month: int().notNull(),
	year: int().notNull(),
	totalRevenue: int().default(0),
	totalExpenses: int().default(0),
	partnerShare: int().default(0),
	companyShare: int().default(0),
	splitRatio: varchar({ length: 10 }).default('60/40'),
	notes: text(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
});

export const apiKeys = mysqlTable("api_keys", {
	id: int().autoincrement().primaryKey(),
	name: varchar({ length: 100 }).notNull(),
	// LEGADO (migração 0095): a chave em claro já não é guardada — fica NULL.
	// A autenticação usa `keyHash` (SHA-256 hex); `keyPrefix` é só para a UI.
	apiKey: varchar({ length: 64 }),
	keyHash: varchar({ length: 64 }),
	keyPrefix: varchar({ length: 16 }),
	expiresAt: timestamp({ mode: 'string' }),
	permissions: text(),
	active: tinyint().default(1).notNull(),
	lastUsedAt: timestamp({ mode: 'string' }),
	createdById: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	// 0405: revogar em vez de apagar (nunca volta a funcionar).
	revokedAt: timestamp({ mode: 'string' }),
	revokedById: int(),
	revokeReason: varchar({ length: 255 }),
},
(table) => [
	index("api_keys_apiKey_unique").on(table.apiKey),
	uniqueIndex("api_keys_keyHash_unique").on(table.keyHash),
]);

export const campaignDailyStats = mysqlTable("campaign_daily_stats", {
	id: int().autoincrement().primaryKey(),
	campaignId: int().notNull(),
	date: timestamp({ mode: 'string' }).notNull(),
	spend: decimal({ precision: 10, scale: 2 }).default('0').notNull(),
	impressions: int().default(0),
	clicks: int().default(0),
	// 0063: decimal — a Google atribui conversões fracionadas
	conversions: decimal({ precision: 14, scale: 4 }).default('0'),
	conversionValue: decimal({ precision: 10, scale: 2 }).default('0'),
	cpc: decimal({ precision: 8, scale: 4 }),
	ctr: decimal({ precision: 6, scale: 4 }),
	costPerConversion: decimal({ precision: 10, scale: 2 }),
	importedById: int().notNull(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
});

// ─── Integração Google Ads (0063) — fonte ÚNICA das métricas de anúncios ─────
// Ligação OAuth (uma por fornecedor); o refresh token fica CIFRADO.
export const integrationConnections = mysqlTable("integration_connections", {
	id: int().autoincrement().primaryKey(),
	provider: varchar({ length: 32 }).notNull(),
	status: mysqlEnum(['disconnected','connected','reauth_required','error']).default('disconnected').notNull(),
	refreshTokenEnc: text(),
	scope: varchar({ length: 256 }),
	accountEmail: varchar({ length: 320 }),
	loginCustomerId: varchar({ length: 32 }),        // conta gestora (MCC) usada no acesso
	connectedById: int(),
	connectedAt: timestamp({ mode: 'string' }),
	lastCheckedAt: timestamp({ mode: 'string' }),
	lastError: text(),
	syncLockAt: timestamp({ mode: 'string' }),          // mutex da recolha (linha, não GET_LOCK: sobrevive a pool/serverless)
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_integration_connections_provider").on(table.provider),
]);

// Último estado ALERTADO por ligação/cron (migração 0105) — alertas de
// reautorização/erro/cron parado uma vez por transição.
export const integrationAlertState = mysqlTable("integration_alert_state", {
	alertKey: varchar({ length: 96 }).primaryKey(),
	state: varchar({ length: 32 }).notNull(),
	detail: varchar({ length: 500 }),
	changedAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	alertedAt: timestamp({ mode: 'string' }),
});

// Estado anti-CSRF do fluxo OAuth (consumido uma vez).
export const oauthStates = mysqlTable("oauth_states", {
	state: varchar({ length: 96 }).primaryKey(),
	provider: varchar({ length: 32 }).notNull(),
	userId: int().notNull(),
	redirectTo: varchar({ length: 512 }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	expiresAt: timestamp({ mode: 'string' }).notNull(),
});

// Contas publicitárias (customerId oficial, sem hífens). `projectId` = marca/cidade.
export const adAccounts = mysqlTable("ad_accounts", {
	id: int().autoincrement().primaryKey(),
	provider: varchar({ length: 32 }).notNull(),
	customerId: varchar({ length: 32 }).notNull(),
	loginCustomerId: varchar({ length: 32 }),
	name: varchar({ length: 256 }),
	currency: varchar({ length: 8 }),
	timezone: varchar({ length: 64 }),
	isManager: tinyint().default(0).notNull(),
	status: varchar({ length: 32 }),
	selected: tinyint().default(0).notNull(),        // a dashboard consulta esta conta
	projectId: int(),
	lastSyncAt: timestamp({ mode: 'string' }),
	lastError: text(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_ad_accounts_provider_customer").on(table.provider, table.customerId),
]);

// Campanhas por ID oficial (nomes iguais em contas diferentes são campanhas diferentes).
export const adCampaigns = mysqlTable("ad_campaigns", {
	id: int().autoincrement().primaryKey(),
	provider: varchar({ length: 32 }).notNull(),
	accountId: int().notNull(),
	externalId: varchar({ length: 64 }).notNull(),
	name: varchar({ length: 256 }),
	status: varchar({ length: 32 }),
	channelType: varchar({ length: 32 }),
	budgetMicros: bigint({ mode: 'number' }),        // orçamento (indicador separado; NUNCA gasto)
	projectId: int(),                                // marca/cidade da campanha (nó marca debaixo da cidade)
	// 0075 — 'national' = campanha da MARCA sem cidade (Brand, Pmax, Portugal):
	// conta no total da marca e em nenhuma cidade. 'city' + projectId NULL = por associar.
	scope: mysqlEnum(['city','national']).default('city').notNull(),
	legacyCampaignId: int(),                         // ligação à tabela `campaigns` antiga
	firstSeenAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	lastSeenAt: timestamp({ mode: 'string' }),
},
(table) => [
	uniqueIndex("uq_ad_campaigns_ext").on(table.provider, table.accountId, table.externalId),
]);

// UM registo por fornecedor + conta + campanha + dia + origem. Repetir a
// recolha substitui o mesmo registo. Dinheiro em micros (exato).
export const adDailyMetrics = mysqlTable("ad_daily_metrics", {
	id: int().autoincrement().primaryKey(),
	provider: varchar({ length: 32 }).notNull(),
	accountId: int().notNull(),
	campaignExternalId: varchar({ length: 64 }).notNull(),
	date: date({ mode: 'string' }).notNull(),
	costMicros: bigint({ mode: 'number' }).default(0).notNull(),
	currency: varchar({ length: 8 }),
	impressions: bigint({ mode: 'number' }).default(0).notNull(),
	clicks: bigint({ mode: 'number' }).default(0).notNull(),
	conversions: decimal({ precision: 14, scale: 4 }).default('0').notNull(),
	conversionValueMicros: bigint({ mode: 'number' }).default(0).notNull(),
	allConversions: decimal({ precision: 14, scale: 4 }).default('0').notNull(),
	source: mysqlEnum(['api','csv','email','manual']).default('api').notNull(),
	isProvisional: tinyint().default(0).notNull(),
	syncRunId: int(),
	collectedAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	uniqueIndex("uq_ad_daily_metrics").on(table.provider, table.accountId, table.campaignExternalId, table.date, table.source),
	index("idx_ad_daily_metrics_date").on(table.date),
]);

// Conversões por ação (à parte: juntar várias ações NÃO pode multiplicar o gasto).
export const adConversionActionMetrics = mysqlTable("ad_conversion_action_metrics", {
	id: int().autoincrement().primaryKey(),
	provider: varchar({ length: 32 }).notNull(),
	accountId: int().notNull(),
	campaignExternalId: varchar({ length: 64 }).notNull(),
	date: date({ mode: 'string' }).notNull(),
	actionResource: varchar({ length: 256 }).notNull(),
	actionName: varchar({ length: 256 }),
	category: varchar({ length: 64 }),
	conversions: decimal({ precision: 14, scale: 4 }).default('0').notNull(),
	valueMicros: bigint({ mode: 'number' }).default(0).notNull(),
	syncRunId: int(),
	collectedAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	uniqueIndex("uq_ad_conv_action").on(table.provider, table.accountId, table.campaignExternalId, table.date, table.actionResource),
]);

// Execuções da recolha: retomáveis (cursor), sem credenciais no registo.
export const integrationSyncRuns = mysqlTable("integration_sync_runs", {
	id: int().autoincrement().primaryKey(),
	provider: varchar({ length: 32 }).notNull(),
	kind: mysqlEnum(['initial','hourly','nightly','monthly','manual','daily','recent']).notNull(), // daily desde 0074; recent (35 dias, semanal) desde 19b; hourly/nightly = execuções antigas
	status: mysqlEnum(['running','partial','done','failed','skipped']).default('running').notNull(),
	rangeFrom: date({ mode: 'string' }),
	rangeTo: date({ mode: 'string' }),
	accountsTotal: int().default(0).notNull(),
	accountsDone: int().default(0).notNull(),
	rowsWritten: int().default(0).notNull(),
	cursor: varchar({ length: 256 }),                // JSON {accountIdx, chunkIdx}
	error: text(),
	warnings: text(),
	triggeredById: int(),
	startedAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	finishedAt: timestamp({ mode: 'string' }),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	index("idx_integration_sync_runs_provider").on(table.provider, table.startedAt),
]);

// 0610 — cliques do Google Ads (click_view): gclid → campanha. É o que liga
// uma reserva com só o gclid no link (auto-tagging) à campanha. `gclid` é a
// chave, comparada à letra (utf8mb4_bin). Sem purga.
export const googleAdsClicks = mysqlTable("google_ads_clicks", {
	gclid: varchar({ length: 128 }).primaryKey(),
	customerId: varchar({ length: 32 }).notNull(),
	campaignId: varchar({ length: 64 }).notNull(),
	adGroupId: varchar({ length: 64 }),
	clickDate: date({ mode: 'string' }).notNull(),
	fetchedAt: datetime({ mode: 'string', fsp: 3 }).notNull(),
},
(table) => [
	index("idx_google_ads_clicks_day").on(table.customerId, table.clickDate),
	index("idx_google_ads_clicks_campaign").on(table.campaignId, table.clickDate),
]);

// 0610 — dias de cada conta já lidos no click_view (com quantos cliques): os "dias em falta".
export const googleAdsClickDays = mysqlTable("google_ads_click_days", {
	customerId: varchar({ length: 32 }).notNull(),
	clickDate: date({ mode: 'string' }).notNull(),
	clicks: int().default(0).notNull(),
	fetchedAt: datetime({ mode: 'string', fsp: 3 }).notNull(),
},
(table) => [
	primaryKey({ columns: [table.customerId, table.clickDate] }),
]);

// ─── Marketing (0093) ─────────────────────────────────────────────────────────
// Orçamento mensal por nó cidade/marca (provider 'all' = todos os fornecedores).
export const marketingBudgets = mysqlTable("marketing_budgets", {
	id: int().autoincrement().primaryKey(),
	month: char({ length: 7 }).notNull(),             // "YYYY-MM"
	projectId: int().notNull(),
	provider: varchar({ length: 32 }).default('all').notNull(),
	amount: decimal({ precision: 12, scale: 2 }).notNull(),
	notes: varchar({ length: 255 }),
	createdById: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
	// 0395 — "Apagar" arquiva (fica quem e quando); voltar a definir reaproveita a linha.
	archivedAt: timestamp({ mode: 'string' }),
	archivedById: int(),
},
(table) => [
	uniqueIndex("uq_marketing_budgets").on(table.month, table.projectId, table.provider),
]);

// Campanha de anúncios (ad_campaigns.id) ↔ utm_campaign / código de desconto.
export const adCampaignLinks = mysqlTable("ad_campaign_links", {
	id: int().autoincrement().primaryKey(),
	adCampaignId: int().notNull(),
	keyType: mysqlEnum(['utm_campaign','discount_code']).notNull(),
	keyValue: varchar({ length: 256 }).notNull(),
	createdById: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	// 0395 — "Remover" arquiva; ligar outra vez reaproveita a linha.
	archivedAt: timestamp({ mode: 'string' }),
	archivedById: int(),
},
(table) => [
	uniqueIndex("uq_ad_campaign_links").on(table.keyType, table.keyValue),
	index("idx_ad_campaign_links_campaign").on(table.adCampaignId),
]);

export const campaigns = mysqlTable("campaigns", {
	id: int().autoincrement().primaryKey(),
	name: varchar({ length: 256 }).notNull(),
	platform: mysqlEnum(['google_ads','meta_ads','instagram','other']).notNull(),
	projectId: int(),
	campaignStatus: mysqlEnum(['active','paused','completed']).default('active').notNull(),
	startDate: timestamp({ mode: 'string' }),
	endDate: timestamp({ mode: 'string' }),
	budget: decimal({ precision: 10, scale: 2 }),
	notes: text(),
	createdById: int().notNull(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
});

// ─── Campanhas internas (das reservas Multipark) ──────────────────────────────
// Campanha lógica: agrupa vários campaignId/nomes/links sob um nome.
export const internalCampaigns = mysqlTable("internal_campaigns", {
	id: int().autoincrement().primaryKey(),
	name: varchar({ length: 256 }).notNull(),
	projectId: int(), // "para onde vai" — projeto/centro de custos
	dailyBudget: decimal({ precision: 10, scale: 2 }), // orçamento diário (Google Ads); gasto estimado = dailyBudget × dias
	city: varchar({ length: 64 }),
	brand: varchar({ length: 32 }),
	campaignStatus: mysqlEnum(['active','paused','completed']).default('active').notNull(),
	notes: text(),
	createdById: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
});

// Chaves que pertencem a uma campanha lógica (atribuição "uma vez").
// type: campaign_id (do originUrl) | campaign_name | url_pattern (LIKE no originUrl)
export const internalCampaignKeys = mysqlTable("internal_campaign_keys", {
	id: int().autoincrement().primaryKey(),
	campaignType: mysqlEnum(['internal','ad']).default('internal').notNull(), // internal_campaigns ou campaigns
	campaignId: int().notNull(), // FK -> internal_campaigns.id OU campaigns.id (conforme campaignType)
	keyType: mysqlEnum(['campaign_id','campaign_name','url_pattern']).notNull(),
	keyValue: varchar({ length: 512 }).notNull(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	uniqueIndex("internal_campaign_keys_type_value_unique").on(table.keyType, table.keyValue),
	index("idx_internal_campaign_keys_campaign").on(table.campaignId),
]);

// Gasto por dia de uma campanha lógica.
export const internalCampaignCosts = mysqlTable("internal_campaign_costs", {
	id: int().autoincrement().primaryKey(),
	campaignType: mysqlEnum(['internal','ad']).default('internal').notNull(),
	campaignId: int().notNull(), // FK -> internal_campaigns.id OU campaigns.id
	costDate: varchar({ length: 10 }).notNull(), // YYYY-MM-DD
	amount: decimal({ precision: 10, scale: 2 }).notNull(),
	impressions: int(),
	clicks: int(),
	ctr: decimal({ precision: 7, scale: 3 }), // %
	conversions: decimal({ precision: 10, scale: 2 }),
	conversionValue: decimal({ precision: 10, scale: 2 }),
	notes: varchar({ length: 255 }),
	createdById: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	uniqueIndex("internal_campaign_costs_campaign_date_unique").on(table.campaignType, table.campaignId, table.costDate),
]);

export const careerExamAttempts = mysqlTable("career_exam_attempts", {
	id: int().autoincrement().primaryKey(),
	examId: int().notNull(),
	employeeId: int().notNull(),
	totalQuestions: int().notNull(),
	correctAnswers: int().notNull(),
	score: int().notNull(),
	passed: tinyint().notNull(),
	timeSpentSeconds: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
});

export const careerExamQuestions = mysqlTable("career_exam_questions", {
	id: int().autoincrement().primaryKey(),
	examId: int().notNull(),
	question: text().notNull(),
	optionA: text().notNull(),
	optionB: text().notNull(),
	optionC: text().notNull(),
	optionD: text().notNull(),
	correctOption: mysqlEnum(['A','B','C','D']).notNull(),
	explanation: text(),
	points: int().default(10).notNull(),
	// 0385 — arquivada em vez de apagada (sai do exame; as tentativas antigas ficam).
	archivedAt: timestamp({ mode: 'string' }),
});

export const careerExams = mysqlTable("career_exams", {
	id: int().autoincrement().primaryKey(),
	level: varchar({ length: 32 }).notNull(), // condutor_1..4, terminal_1..4, front_1..4, team_leader, supervisor
	title: varchar({ length: 255 }).notNull(),
	description: text(),
	passingScore: int().notNull(),
	timeLimitMinutes: int().default(30),
	validityMonths: int().default(12).notNull(), // validade do certificado (0090)
	maxAttemptsPerDay: int().default(3).notNull(), // (0090)
	archivedAt: timestamp({ mode: 'string' }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
});

export const appNotifications = mysqlTable("app_notifications", {
	id: int().autoincrement().primaryKey(),
	userId: int().notNull(),
	title: varchar({ length: 255 }).notNull(),
	body: text(),
	kind: varchar({ length: 32 }).default('info'),
	link: varchar({ length: 512 }),
	isRead: tinyint().default(0).notNull(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	// 0140 — cidade da notificação (lisbon/porto/faro) e registo (deduplicação).
	cityKey: varchar({ length: 16 }),
	entityKey: varchar({ length: 96 }),
},
(table) => [
	index("idx_app_notifications_user_unread").on(table.userId, table.isRead, table.createdAt),
	index("idx_app_notifications_kind").on(table.kind),
	index("idx_app_notifications_dedupe").on(table.userId, table.kind, table.entityKey, table.createdAt),
]);

// 0140 — marcas das limpezas únicas das notificações (ex.: '0140_mark_old_read').
export const appNotificationMaintenance = mysqlTable("app_notification_maintenance", {
	id: varchar({ length: 64 }).notNull().primaryKey(),
	ranAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
});

export const complaintDriversOnDuty = mysqlTable("complaint_drivers_on_duty", {
	id: int().autoincrement().primaryKey(),
	complaintId: int().notNull(),
	employeeId: int(),
	employeeName: varchar({ length: 256 }).notNull(),
	roleAtTime: varchar({ length: 64 }),
	source: varchar({ length: 32 }).notNull(),
	penaltyPointsApplied: int().default(0).notNull(),
	notes: varchar({ length: 512 }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	index("idx_cdod_complaint").on(table.complaintId),
	index("idx_cdod_employee").on(table.employeeId),
]);

export const complaintPenaltyConfig = mysqlTable("complaint_penalty_config", {
	id: int().autoincrement().primaryKey(),
	complaintType: varchar({ length: 32 }).notNull(),
	basePoints: int().default(0).notNull(),
	description: varchar({ length: 255 }),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_complaint_type").on(table.complaintType),
]);

export const complaintMessages = mysqlTable("complaint_messages", {
	id: int().autoincrement().primaryKey(),
	complaintId: int().notNull(),
	message: text().notNull(),
	isInternal: tinyint().default(0).notNull(),
	authorId: int(),
	authorName: varchar({ length: 200 }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
});

export const complaintPhotos = mysqlTable("complaint_photos", {
	id: int().autoincrement().primaryKey(),
	complaintId: int().notNull(),
	url: varchar({ length: 500 }).notNull(),
	fileKey: varchar({ length: 500 }).notNull(),
	label: varchar({ length: 100 }),
	uploadedById: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
});

export const complaints = mysqlTable("complaints", {
	id: int().autoincrement().primaryKey(),
	title: varchar({ length: 255 }).notNull(),
	description: text(),
	complaintType: mysqlEnum("complaint_type", ['damage','dirt','delay','overcharge','staff','other']).notNull(),
	complaintStatus: mysqlEnum("complaint_status", ['new','analyzing','waiting_client','resolved','closed','converted']).default('new').notNull(),
	complaintPriority: mysqlEnum("complaint_priority", ['low','medium','high','urgent']).default('medium').notNull(),
	clientName: varchar({ length: 200 }),
	clientEmail: varchar({ length: 320 }),
	clientPhone: varchar({ length: 50 }),
	reservationRef: varchar({ length: 100 }),
	reservationStart: timestamp({ mode: 'string' }),
	reservationEnd: timestamp({ mode: 'string' }),
	vehicleId: int(),
	vehiclePlate: varchar({ length: 20 }),
	driversInvolved: text(),
	slaDeadline: timestamp({ mode: 'string' }),
	// 0140 — aviso "fora do prazo" já enviado (1× por reclamação).
	slaAlertedAt: timestamp({ mode: 'string' }),
	resolvedAt: timestamp({ mode: 'string' }),
	projectId: int(),
	assignedToId: int(),
	createdById: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
	penaltyPoints: int().default(0).notNull(),
	clientEmailSentAt: timestamp({ mode: 'string' }),
	clientEmailSubject: varchar({ length: 255 }),
	clientEmailBody: text(),
	dueDate: timestamp({ mode: 'string' }),
	investigatedById: int(),
	closedById: int(),
	closedAt: timestamp({ mode: 'string' }),
	clientNotes: text(),
	/** Aviso de receção automático enviado (sai no máximo 1×) — migration 0085. */
	autoAckSentAt: timestamp({ mode: 'string' }),
	/** Message-ID do último email enviado ao cliente (threading) — migration 0085. */
	lastOutboundMessageId: varchar({ length: 255 }),
	// 0092 — conversões não destrutivas (ligação nos dois sentidos)
	convertedToType: varchar({ length: 16 }),
	convertedToId: int(),
	convertedFromType: varchar({ length: 16 }),
	convertedFromId: int(),
	/** Triagem da IA já tentada (0123) — as sugestões ficam em ai_suggestions. */
	aiTriagedAt: timestamp({ mode: 'string' }),
	// 0340 — arquivada em vez de apagada (sai das listas, contadores e avaliação).
	archivedAt: timestamp({ mode: 'string' }),
	archivedById: int(),
	archiveReason: varchar({ length: 255 }),
	// 0630 (lote 57) — de onde veio: email | ia | whatsapp | critica | conversao | manual | api (shared/complaintFilters.ts).
	origin: varchar({ length: 16 }),
	// 0655 — a IA criou-a com certeza média: "Por confirmar (IA)" até alguém confirmar (ou arquivar).
	aiUnconfirmed: tinyint().default(0).notNull(),
});

/**
 * 0630 (lote 57) — a IA viu uma reclamação num email de OUTRA caixa: o que se
 * decidiu (criada, junta a uma aberta, sugerida, ignorada e porquê, falhou).
 * Uma linha por conversa (threadId UNIQUE): nunca duas reclamações da mesma
 * conversa. Nada se apaga ("Não é reclamação" só marca).
 */
export const complaintMailIntake = mysqlTable("complaint_mail_intake", {
	id: int().autoincrement().primaryKey(),
	threadId: int().notNull(),
	messageId: int(),
	fromBoxKey: varchar({ length: 40 }),
	aiBoxKey: varchar({ length: 40 }),
	confidence: decimal({ precision: 4, scale: 3 }),
	reason: varchar({ length: 300 }),
	status: varchar({ length: 12 }).default('pending').notNull(),
	skipReason: varchar({ length: 32 }),
	complaintId: int(),
	projectId: int(),
	attempts: int().default(0).notNull(),
	error: varchar({ length: 300 }),
	decidedById: int(),
	decidedAt: datetime({ mode: 'string' }),
	dismissReason: varchar({ length: 255 }),
	// 0655 — também os perdidos: complaint | lost_found; o caso de perdidos; criado "Por confirmar".
	caseKind: varchar({ length: 12 }).default('complaint').notNull(),
	lostFoundId: int(),
	uncertain: tinyint().default(0).notNull(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_complaint_mail_intake_thread").on(table.threadId),
	index("idx_complaint_mail_intake_status").on(table.status, table.createdAt),
	index("idx_complaint_mail_intake_complaint").on(table.complaintId),
]);

/** 0340 — o que se tira de um caso (foto, condutor associado…), com a linha inteira. Nada se apaga de vez. */
export const removedRecords = mysqlTable("removed_records", {
	id: int().autoincrement().primaryKey(),
	entity: varchar({ length: 48 }).notNull(),
	recordId: int().notNull(),
	parentId: int(),
	rowJson: text().notNull(),
	reason: varchar({ length: 255 }),
	removedById: int(),
	removedAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
});

export const dailyDriverHistory = mysqlTable("daily_driver_history", {
	id: int().autoincrement().primaryKey(),
	zelloUsername: varchar({ length: 255 }).notNull(),
	displayName: varchar({ length: 255 }),
	employeeId: int(),
	date: timestamp({ mode: 'string' }).notNull(),
	totalKm: decimal({ precision: 10, scale: 2 }).default('0'),
	hoursWorked: decimal({ precision: 6, scale: 2 }).default('0'),
	hoursStopped: decimal({ precision: 6, scale: 2 }).default('0'),
	totalHoursOnline: decimal({ precision: 6, scale: 2 }).default('0'),
	avgSpeed: decimal({ precision: 6, scale: 2 }).default('0'),
	maxSpeed: decimal({ precision: 6, scale: 2 }).default('0'),
	speedViolations: int().default(0),
	avgBattery: int().default(0),
	minBattery: int().default(0),
	gpsPointsCount: int().default(0),
	geoJsonUrl: text(),
	rawDataUrl: text(),
	notes: text(),
	/** 2 = km/h corrigidos + funcionário resolvido (migração 0078). */
	metricsVersion: int().default(1).notNull(),
	/**
	 * Limiar (km/h, já com a tolerância) com que a linha foi recolhida ou re-dividida
	 * (migração 0680, tarefa 62). NULL = antes disso (a omissão era 132): a "trava da
	 * linha GPS" (shared/speedRules.ts → gpsDayOverThreshold) conta-o como 132.
	 */
	speedThresholdKmh: decimal({ precision: 6, scale: 2 }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	/** 'sameday' = provisório (23h do próprio dia) | 'final' = D-2 (migração 0190). */
	collectionPass: varchar({ length: 12 }).default('final').notNull(),
	/** Quando esta linha foi recolhida/atualizada pela última vez (UTC). */
	collectedAt: datetime({ mode: 'string' }),
});

export const employeeDocuments = mysqlTable("employee_documents", {
	id: int().autoincrement().primaryKey(),
	employeeId: int().notNull(),
	docType: mysqlEnum(['id_card','residence_permit','driving_license','nib_proof','address_proof','contract','extra_contract','contract_annex','responsibility_term','work_accident_insurance','photo','other']).notNull(),
	label: varchar({ length: 256 }),
	fileUrl: text().notNull(),
	fileKey: varchar({ length: 512 }).notNull(),
	mimeType: varchar({ length: 128 }),
	uploadedById: int().notNull(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	// 0530 (Jorge, 7 out 2026): pendente (entregue pela pessoa/TL) → validado
	// ou recusado pelo RH; o que o RH carrega entra validado. Apagar = arquivar.
	status: mysqlEnum(['pending','validated','rejected']).default('pending').notNull(),
	validatedById: int(),
	validatedAt: datetime({ mode: 'string' }),
	rejectedReason: varchar({ length: 300 }),
	archivedAt: timestamp({ mode: 'string' }),
	archivedById: int(),
},
(table) => [
	index("idx_employee_documents_emp_type_status").on(table.employeeId, table.docType, table.status),
]);

// 0560 (pauta do Rafael, 7 out 2026): pedidos de documentos em falta aos
// extras (WhatsApp/email, à mão ou automático). Uma linha por pedido a uma
// pessoa; requestKey único (o mesmo clique ou a mesma semana não reenvia).
// Estados por canal: sending | sent | unknown | failed | skipped (NULL = não
// pedido). Nada se apaga. Regras em shared/docsRequest.ts.
export const employeeDocsRequests = mysqlTable("employee_docs_requests", {
	id: int().autoincrement().primaryKey(),
	employeeId: int().notNull(),
	/** manual | auto */
	mode: varchar({ length: 8 }).default('manual').notNull(),
	/** Quem pediu (null = pedido automático). */
	requestedById: int(),
	requestKey: varchar({ length: 96 }).notNull(),
	/** Tipos pedidos, separados por vírgulas (ex.: "photo,driving_license"). */
	docTypes: varchar({ length: 255 }).notNull(),
	/** A lista tal como seguiu ({{2}} do WhatsApp). */
	docsText: varchar({ length: 700 }),
	whatsappStatus: varchar({ length: 16 }),
	whatsappDetail: varchar({ length: 300 }),
	templateName: varchar({ length: 120 }),
	emailStatus: varchar({ length: 16 }),
	emailDetail: varchar({ length: 300 }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	finishedAt: timestamp({ mode: 'string' }),
},
(table) => [
	uniqueIndex("uq_employee_docs_requests_key").on(table.requestKey),
	index("idx_employee_docs_requests_emp_created").on(table.employeeId, table.createdAt),
]);

// 0570 (47c, 7 out 2026): "Pressão" do Extras-Dia guardada por dia — um dia
// de Lisboa × grupo de parques × parte ('group' | 'driver'), payload JSON
// (server/pressureDays.ts). Lido da Multipark uma vez; o trabalho
// extras-pressure junta os dias e escreve o ops_pressure_stats de sempre.
// Estatística derivada: substitui-se por (grupo, parte, dia); nunca se apaga.
export const opsPressureDays = mysqlTable("ops_pressure_days", {
	id: int().autoincrement().primaryKey(),
	parkGroup: varchar({ length: 40 }).notNull(),
	/** group | driver */
	part: varchar({ length: 8 }).notNull(),
	day: date({ mode: 'string' }).notNull(),
	/** Versão do cálculo + parques do grupo (outra assinatura = volta a ler-se). */
	sig: varchar({ length: 64 }).notNull(),
	/** Último dia da janela da leitura que o calculou. */
	readEnd: date({ mode: 'string' }).notNull(),
	events: int().default(0).notNull(),
	payload: mediumtext().notNull(),
	computedAt: datetime({ mode: 'string' }).notNull(),
},
(table) => [
	uniqueIndex("uq_ops_pressure_day").on(table.parkGroup, table.part, table.day),
]);

// 0685 (plano 62, P6): tempos de entrega e de recolha — uma linha por ciclo
// fechado (entrega: CHECK_OUT/CANCEL; recolha: CHECK_IN/CANCEL), feita pelo
// trabalho noturno service-times a partir da History da Multipark, das
// chamadas e do GPS. Upsert; `voidedAt` quando o ciclo deixa de aparecer.
// Q7: cada tempo guarda o seu condutor (médias por condutor e período).
// Nunca coordenadas, telefones nem dados do cliente.
export const serviceTimes = mysqlTable("service_times", {
	id: int().autoincrement().primaryKey(),
	/** entrega | recolha */
	kind: varchar({ length: 8 }).notNull(),
	bookingId: varchar({ length: 64 }).notNull(),
	/** A linha da History que fecha o ciclo. */
	anchorHistoryId: varchar({ length: 64 }).notNull(),
	anchorAt: datetime({ mode: 'string', fsp: 3 }).notNull(),
	/** entregue | reaberta | recebido | cancelado */
	outcome: varchar({ length: 12 }).notNull(),
	bookingCode: varchar({ length: 40 }),
	parkId: varchar({ length: 64 }),
	cityKey: varchar({ length: 8 }),
	parkGroup: varchar({ length: 40 }),
	terminalClass: varchar({ length: 8 }),
	/** Dia operacional (03h→03h de Lisboa) da hora de referência. */
	opDay: date({ mode: 'string' }).notNull(),
	refHour: tinyint(),
	callAt: datetime({ mode: 'string', fsp: 3 }),
	callSource: varchar({ length: 10 }),
	callHeld: tinyint(),
	/** Pendente (entregas) ou "em recolha" (recolhas). */
	requestAt: datetime({ mode: 'string', fsp: 3 }),
	requestCount: int().default(0).notNull(),
	startSource: varchar({ length: 12 }),
	customerMs: int(),
	customerStatus: varchar({ length: 32 }),
	zelloUsername: varchar({ length: 255 }),
	gpsPoints: int(),
	gpsMaxGapS: int(),
	/** none | sameday | final */
	gpsPass: varchar({ length: 10 }).default('none').notNull(),
	flags: varchar({ length: 600 }),
	startedAt: datetime({ mode: 'string', fsp: 3 }),
	startAgentId: varchar({ length: 64 }),
	startEmployeeId: int(),
	startPlatform: varchar({ length: 10 }),
	startRole: varchar({ length: 16 }),
	arrivedAt: datetime({ mode: 'string', fsp: 3 }),
	arrivedSource: varchar({ length: 24 }),
	arrivedPrecisionS: int(),
	buttonArrivedAt: datetime({ mode: 'string', fsp: 3 }),
	buttonGapS: int(),
	baggageWaitingAt: datetime({ mode: 'string', fsp: 3 }),
	deliveredAt: datetime({ mode: 'string', fsp: 3 }),
	deliverAgentId: varchar({ length: 64 }),
	/** Q7: quem fez o check-out (o Cliente da entrega é dele). */
	deliverEmployeeId: int(),
	queueMs: int(),
	transitMs: int(),
	ourMs: int(),
	totalMs: int(),
	queueStatus: varchar({ length: 32 }),
	transitStatus: varchar({ length: 32 }),
	ourStatus: varchar({ length: 32 }),
	checkInAt: datetime({ mode: 'string', fsp: 3 }),
	checkInAgentId: varchar({ length: 64 }),
	/** Q7: quem fez o check-in (Cliente da recolha e T2). */
	checkInEmployeeId: int(),
	/** Quem tirou o carro do terminal (no terminal, até à 1.ª garagem). */
	driverEmployeeId: int(),
	terminalExitAt: datetime({ mode: 'string', fsp: 3 }),
	terminalExitSource: varchar({ length: 24 }),
	terminalMs: int(),
	terminalStatus: varchar({ length: 32 }),
	firstGarage: varchar({ length: 80 }),
	firstGarageRole: varchar({ length: 12 }),
	firstGarageAt: datetime({ mode: 'string', fsp: 3 }),
	toFirstGarageMs: int(),
	p2ExitAt: datetime({ mode: 'string', fsp: 3 }),
	p2Ms: int(),
	p2Status: varchar({ length: 32 }),
	/** Q7: quem tirou o carro do P2. */
	p2EmployeeId: int(),
	parkedGarage: varchar({ length: 80 }),
	parkedAt: datetime({ mode: 'string', fsp: 3 }),
	toParkedMs: int(),
	/** arrumado | por_arrumar | sem_garagem | cancelado */
	parkedStatus: varchar({ length: 16 }),
	/** Q7: quem o arrumou no parque certo. */
	parkedEmployeeId: int(),
	spotType: varchar({ length: 12 }),
	t2DriverArrivedAt: datetime({ mode: 'string', fsp: 3 }),
	t2LateMs: int(),
	t2Status: varchar({ length: 32 }),
	calcVersion: int().notNull(),
	/** Impressão digital das zonas, papéis das garagens e janela das chamadas. */
	paramsHash: char({ length: 16 }).notNull(),
	computedAt: datetime({ mode: 'string' }).notNull(),
	voidedAt: datetime({ mode: 'string' }),
},
(table) => [
	uniqueIndex("uq_service_times_cycle").on(table.kind, table.bookingId, table.anchorHistoryId),
	index("idx_service_times_day_city").on(table.kind, table.opDay, table.cityKey),
	index("idx_service_times_driver_day").on(table.startEmployeeId, table.opDay),
	index("idx_service_times_deliver_day").on(table.deliverEmployeeId, table.opDay),
	index("idx_service_times_pickup_driver_day").on(table.driverEmployeeId, table.opDay),
	index("idx_service_times_checkin_day").on(table.checkInEmployeeId, table.opDay),
	index("idx_service_times_p2_day").on(table.p2EmployeeId, table.opDay),
	index("idx_service_times_parked_day").on(table.parkedEmployeeId, table.opDay),
	index("idx_service_times_anchor").on(table.anchorAt),
]);

// 0595 (lote 41 + Jorge, 8 out 2026): o que a IA decidiu ao separar emails das
// caixas partilhadas e conversas novas do WhatsApp pelas caixas — uma linha por
// mensagem/conversa (sourceRef UNIQUE: nunca se classifica duas vezes), com a
// caixa aplicada (info quando não percebeu ou falhou), o recrutamento em 1.º
// contacto (lead/candidatura) e quem corrigiu depois. Histórico: nada se apaga.
export const commsAiRouting = mysqlTable("comms_ai_routing", {
	id: int().autoincrement().primaryKey(),
	/** email | whatsapp */
	channel: varchar({ length: 10 }).notNull(),
	/** "mail_message:<id>" | "whatsapp_conversation:<id>" */
	sourceRef: varchar({ length: 64 }).notNull(),
	threadId: int(),
	messageId: int(),
	conversationId: int(),
	fromBoxKey: varchar({ length: 40 }),
	/** O que a IA respondeu (null = não percebeu). */
	aiBoxKey: varchar({ length: 40 }),
	/** Caixa aplicada (info / Geral quando não percebeu ou falhou). */
	boxKey: varchar({ length: 40 }),
	confidence: decimal({ precision: 4, scale: 3 }),
	reason: varchar({ length: 300 }),
	/** ai | triage | rule | fallback */
	via: varchar({ length: 12 }).default('ai').notNull(),
	/** pending | moved | kept | failed */
	status: varchar({ length: 12 }).default('pending').notNull(),
	error: varchar({ length: 200 }),
	candidateJson: text(),
	/** created | existing | employee | invalid */
	recruitOutcome: varchar({ length: 16 }),
	leadId: int(),
	applicationId: int(),
	correctedBoxKey: varchar({ length: 40 }),
	correctedById: int(),
	correctedAt: datetime({ mode: 'string' }),
	decidedAt: datetime({ mode: 'string' }),
	// 0655 — triagem: categoria final, certezas de reclamação/perdido, tentativas (a IA falhou),
	// aviso reconhecido pela regra (review | occurrence | livro), lido pela regra, lido pelo varrimento.
	category: varchar({ length: 20 }),
	complaintScore: decimal({ precision: 4, scale: 3 }),
	lostScore: decimal({ precision: 4, scale: 3 }),
	attempts: int().default(0).notNull(),
	notice: varchar({ length: 16 }),
	markedReadAt: datetime({ mode: 'string' }),
	sweptAt: datetime({ mode: 'string' }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	uniqueIndex("uq_comms_ai_routing_ref").on(table.sourceRef),
	index("idx_comms_ai_routing_thread").on(table.threadId),
	index("idx_comms_ai_routing_conv").on(table.conversationId),
	index("idx_comms_ai_routing_status").on(table.status, table.createdAt),
	index("idx_comms_ai_routing_lead").on(table.leadId),
]);

// 0535 (Jorge, 7 out 2026): notas internas da ficha — team leader e acima, no
// âmbito de cada um; a própria pessoa nunca as vê (server/rhAccess.ts).
export const employeeNotes = mysqlTable("employee_notes", {
	id: int().autoincrement().primaryKey(),
	employeeId: int().notNull(),
	body: text().notNull(),
	/** general | performance | conduct | praise (shared/employeeNotes.ts) */
	kind: varchar({ length: 16 }).default('general').notNull(),
	/** Dia de trabalho a que se refere ("YYYY-MM-DD"), opcional. */
	workDate: varchar({ length: 10 }),
	/** Linha da escala do Extras-dia (extras_dia_assignments.id), opcional. */
	assignmentId: int(),
	authorId: int().notNull(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	editedAt: timestamp({ mode: 'string' }),
	archivedAt: timestamp({ mode: 'string' }),
	archivedById: int(),
},
(table) => [
	index("idx_employee_notes_emp_created").on(table.employeeId, table.createdAt),
	index("idx_employee_notes_assignment").on(table.assignmentId),
]);

export const employees = mysqlTable("employees", {
	id: int().autoincrement().primaryKey(),
	fullName: varchar({ length: 256 }).notNull(),
	// `email`/`phone` = contactos de TRABALHO (o email é a identidade: login
	// Google e agente Multipark). Os pessoais são só para contacto e só fazem
	// sentido nos internos (extras usam o pessoal como principal) — 0067.
	email: varchar({ length: 320 }),
	phone: varchar({ length: 32 }),
	personalEmail: varchar({ length: 320 }),
	personalPhone: varchar({ length: 32 }),
	// "Não enviar" (0370, 17g): sem WhatsApp automáticos/em massa; sem emails automáticos.
	noAutoWhatsapp: tinyint().default(0).notNull(),
	noAutoEmail: tinyint().default(0).notNull(),
	// 0410: marcadores que viviam só nos logs (cidade já pedida; ficha criada pelo site).
	cityRequestedAt: timestamp({ mode: 'string' }),
	autoCreatedAt: timestamp({ mode: 'string' }),
	nif: varchar({ length: 20 }),
	// 0460 (D39): n.º do BI/CC e da carta de condução (vêm do candidato, lidos dos anexos pela IA).
	idDocNumber: varchar({ length: 32 }),
	drivingLicenseNumber: varchar({ length: 32 }),
	// 0530: data de emissão da carta (validada pelo RH ou vinda da candidatura)
	// e a validação do RH — "Carta validada" em shared/drivingLicence.ts.
	drivingLicenseIssuedAt: date({ mode: 'string' }),
	drivingLicenseValidatedAt: datetime({ mode: 'string' }),
	drivingLicenseValidatedById: int(),
	nib: varchar({ length: 30 }),
	address: text(),
	birthDate: timestamp({ mode: 'string' }),
	nationality: varchar({ length: 64 }),
	photoUrl: text(),
	photoKey: varchar({ length: 512 }),
	position: mysqlEnum(['director','supervisor','team_leader','backoffice','frontoffice','senior_driver','driver','extra']).default('driver').notNull(),
	extraLevel: int(),
	careerLevel: varchar({ length: 32 }), // nível de carreira aprovado (migration 0090)
	department: varchar({ length: 128 }),
	projectId: int(),
	// Plano 63 (passo 11, 0830): + 'partner_company' (parceiros-empresa: fora do mapa de férias e da folha)
	contractType: mysqlEnum(['permanent','fixed_term','extra','partner_company']).default('permanent'),
	contractStart: timestamp({ mode: 'string' }),
	contractEnd: timestamp({ mode: 'string' }),
	monthlySalary: decimal({ precision: 10, scale: 2 }),
	isActive: tinyint().default(1).notNull(),
	userId: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
	mealAllowancePerDay: decimal({ precision: 6, scale: 2 }),
	multiparkAgentName: varchar({ length: 256 }),
	multiparkAgentUserId: varchar({ length: 128 }),
	// Utilizador Zello ANEXADO ao colaborador (persistente, como o agente
	// Multipark) — o GPS mostra sempre o colaborador, nunca o nome Zello.
	zelloUsername: varchar({ length: 128 }),
	docsWarningAt: timestamp({ mode: 'string' }),
	loginBlocked: tinyint().default(0).notNull(),
	loginBlockedReason: varchar({ length: 255 }),
	// 0064 — motivos de bloqueio SEPARADOS (loginBlocked = OR dos três; um
	// processo nunca apaga o estado criado por outro)
	blockedByDocs: tinyint().default(0).notNull(),
	blockedByPenalties: tinyint().default(0).notNull(),
	blockedManually: tinyint().default(0).notNull(),
	// 0071 — motivo da desativação da FICHA (mesmo vocabulário do utilizador;
	// ver users.deactivationReason). Vive aqui também porque há fichas sem
	// conta associada e a ficha tem de mostrar o motivo.
	deactivationReason: varchar({ length: 48 }),
	deactivationReasonOther: varchar({ length: 200 }),
	deactivationNotes: text(),
	deactivatedAt: timestamp({ mode: 'string' }),
	deactivatedById: int(),
	// 0585 (49c): a pessoa INATIVA carregou em "Voltei, quero trabalhar" (o RH vê "Quer voltar").
	comebackRequestedAt: datetime({ mode: 'string' }),
	// 0820 (plano 63): cópia do modo do ponto de HOJE (NULL = sem modo; fixed | exempt | always_on).
	// Só para mostrar — o ordenado e a Avaliação leem o histórico (employee_ponto_modes).
	pontoMode: varchar({ length: 12 }),
});

// 0820 (plano 63, passo 1): histórico do modo do ponto — "a partir de" (dia
// operacional). Uma mudança posterior com data igual ou anterior substitui as
// seguintes (shared/pontoMode.ts). Nada se apaga.
export const employeePontoModes = mysqlTable("employee_ponto_modes", {
	id: int().autoincrement().primaryKey(),
	employeeId: int().notNull(),
	mode: varchar({ length: 12 }),
	effectiveFrom: date({ mode: 'string' }).notNull(),
	note: varchar({ length: 255 }),
	setById: int(),
	setAt: datetime({ mode: 'string' }).notNull(),
},
(table) => [
	index("idx_employee_ponto_modes_emp").on(table.employeeId, table.effectiveFrom),
]);

// 0820: alertas do ponto (zona, caras, turnos longos, fim de semana da isenção…).
// Um por (ficha, dedupeKey); a chave não leva o id da ficha (juntar fichas).
export const pontoAlerts = mysqlTable("ponto_alerts", {
	id: int().autoincrement().primaryKey(),
	employeeId: int().notNull(),
	kind: varchar({ length: 32 }).notNull(),
	day: date({ mode: 'string' }).notNull(),
	timeRecordId: int(),
	faceCheckId: int(),
	autoDayId: int(),
	detail: varchar({ length: 500 }),
	severity: varchar({ length: 8 }).default('amber').notNull(),
	status: varchar({ length: 12 }).default('open').notNull(),
	notifiedAt: datetime({ mode: 'string' }),
	reviewedById: int(),
	reviewedAt: datetime({ mode: 'string' }),
	reviewNote: varchar({ length: 255 }),
	dedupeKey: varchar({ length: 120 }).notNull(),
	createdAt: datetime({ mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
},
(table) => [
	uniqueIndex("uq_ponto_alerts_dedupe").on(table.employeeId, table.dedupeKey),
	index("idx_ponto_alerts_status").on(table.status, table.kind, table.day),
	index("idx_ponto_alerts_emp_day").on(table.employeeId, table.day),
]);

// 0820: avisos escritos lidos ("Li" na app ou em papel, registado pelo RH).
// As colunas da ativação do modo 3 (foto, GPS, Zello) só se preenchem no passo 8.
export const pontoModeAcks = mysqlTable("ponto_mode_acks", {
	id: int().autoincrement().primaryKey(),
	employeeId: int().notNull(),
	mode: varchar({ length: 12 }),
	notice: varchar({ length: 24 }).notNull(),
	channel: varchar({ length: 8 }).default('app').notNull(),
	ackAt: datetime({ mode: 'string' }).notNull(),
	ackByUserId: int(),
	note: varchar({ length: 255 }),
	photoKey: varchar({ length: 512 }),
	latitude: decimal({ precision: 10, scale: 7 }),
	longitude: decimal({ precision: 10, scale: 7 }),
	gpsAccuracyM: int(),
	zelloUsername: varchar({ length: 128 }),
	zelloSeenAt: datetime({ mode: 'string' }),
},
(table) => [
	index("idx_ponto_mode_acks_emp").on(table.employeeId, table.notice),
]);

// 0585 (49c): "Liga a tua conta" — conta Google sem ficha diz com que email/
// telefone se candidatou (kind "link"), ou possível duplicado criado pelo
// próprio candidato (kind "duplicate"). Código só em hash. Nada se apaga.
export const accountLinkRequests = mysqlTable("account_link_requests", {
	id: int().autoincrement().primaryKey(),
	kind: varchar({ length: 16 }).default('link').notNull(),
	userId: int().notNull(),
	googleEmail: varchar({ length: 320 }),
	claimedEmail: varchar({ length: 320 }),
	claimedPhone: varchar({ length: 32 }),
	employeeId: int(),
	matchedEmployeeId: int(),
	matchedApplicationId: int(),
	status: varchar({ length: 16 }).default('pending').notNull(),
	codeHash: varchar({ length: 128 }),
	codeExpiresAt: datetime({ mode: 'string' }),
	attempts: int().default(0).notNull(),
	note: varchar({ length: 255 }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	resolvedById: int(),
	resolvedAt: datetime({ mode: 'string' }),
},
(table) => [
	index("idx_account_link_user").on(table.userId, table.createdAt),
	index("idx_account_link_status").on(table.status, table.createdAt),
	index("idx_account_link_employee").on(table.matchedEmployeeId),
]);

// 0400 (19c): mudar o IBAN é um PEDIDO aprovado pelo RH; o novo fica cifrado
// até à aprovação (o antigo continua na ficha). Nada se apaga.
export const employeeBankChangeRequests = mysqlTable("employee_bank_change_requests", {
	id: int().autoincrement().primaryKey(),
	employeeId: int().notNull(),
	newNibEnc: text().notNull(),
	newNibMasked: varchar({ length: 40 }).notNull(),
	oldNibMasked: varchar({ length: 40 }),
	status: mysqlEnum(['pending','approved','rejected','superseded']).default('pending').notNull(),
	requestedById: int().notNull(),
	requestedAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	decidedById: int(),
	decidedAt: timestamp({ mode: 'string' }),
	decisionNote: varchar({ length: 300 }),
},
(table) => [
	index("idx_bank_change_employee_status").on(table.employeeId, table.status),
	index("idx_bank_change_status").on(table.status, table.requestedAt),
]);

// Candidaturas de condutores vindas do website multidriver ("Be a Driver").
// Email normalizado (lowercase/trim) e UNIQUE — re-submissões actualizam em vez
// de duplicar. `payload` guarda a candidatura completa em bruto.
export const driverApplications = mysqlTable("driver_applications", {
	id: int().autoincrement().primaryKey(),
	email: varchar({ length: 320 }).notNull(),
	fullName: varchar({ length: 256 }).notNull(),
	phone: varchar({ length: 32 }),
	city: varchar({ length: 128 }),
	country: varchar({ length: 64 }),
	nif: varchar({ length: 20 }),
	drivingExperience: varchar({ length: 64 }),
	expectedHourlyRate: varchar({ length: 32 }),
	howDidYouKnow: varchar({ length: 64 }),
	status: mysqlEnum(['new','reviewed','approved','rejected']).default('new').notNull(),
	employeeId: int(),
	payload: json(),
	submissionCount: int().default(1).notNull(),
	lastSubmittedAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	reviewedById: int(),
	reviewedAt: timestamp({ mode: 'string' }),
	notes: varchar({ length: 512 }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("driver_applications_email_unique").on(table.email),
	index("idx_driver_applications_status").on(table.status),
]);

export const employeeLeaves = mysqlTable("employee_leaves", {
	id: int().autoincrement().primaryKey(),
	employeeId: int().notNull(),
	// Plano 63 (passo 11, 0830): + 'unavailable' (a indisponibilidade dos extras: aviso, sem aprovação nem pagamento)
	leaveType: mysqlEnum(['vacation','sick','unpaid','other','unavailable']).default('vacation').notNull(),
	fromDate: varchar({ length: 10 }).notNull(),
	toDate: varchar({ length: 10 }).notNull(),
	notes: varchar({ length: 255 }),
	createdById: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	// Plano 63 (passo 11, 0830): mapa de férias. O que já existia fica 'approved'. Nada se apaga: cancela-se.
	status: varchar({ length: 10 }).default('approved').notNull(),
	/** NULL = dias inteiros; com valor = ausência justificada de parte de UM dia */
	hours: decimal({ precision: 4, scale: 2 }),
	requestedById: int(),
	requestedAt: timestamp({ mode: 'string' }),
	decidedById: int(),
	decidedAt: timestamp({ mode: 'string' }),
	decisionNote: varchar({ length: 255 }),
	/** quem podia aprovar quando se pediu (ids de conta) */
	approverUserIds: json(),
	cancelledById: int(),
	cancelledAt: timestamp({ mode: 'string' }),
},
(table) => [
	index("idx_employee_leaves_emp").on(table.employeeId),
	index("idx_employee_leaves_dates").on(table.fromDate, table.toDate),
	index("idx_employee_leaves_status").on(table.status, table.fromDate),
]);

export const employeeSalaryHistory = mysqlTable("employee_salary_history", {
	id: int().autoincrement().primaryKey(),
	employeeId: int().notNull(),
	monthlySalary: decimal({ precision: 10, scale: 2 }),
	mealAllowancePerDay: decimal({ precision: 6, scale: 2 }),
	effectiveFrom: varchar({ length: 10 }).notNull(),
	effectiveUntil: varchar({ length: 10 }),
	changedById: int(),
	notes: varchar({ length: 255 }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	index("idx_salary_history_emp").on(table.employeeId),
	index("idx_salary_history_from").on(table.effectiveFrom),
]);

export const employeePenalties = mysqlTable("employee_penalties", {
	id: int().autoincrement().primaryKey(),
	employeeId: int().notNull(),
	reason: mysqlEnum(['no_show_extra_dia','speeding','lost_found_investigation','complaint_investigation','other']).notNull(),
	severity: mysqlEnum(['warning','penalty','serious']).default('penalty').notNull(),
	points: int().default(1).notNull(),
	relatedId: int(),
	notes: varchar({ length: 512 }),
	clearedAt: timestamp({ mode: 'string' }),
	clearedById: int(),
	// 0064 — faltas automáticas nascem "pending" (possível falta) e só contam
	// pontos depois de confirmadas por alguém da operação
	status: mysqlEnum(['pending','confirmed','dismissed']).default('confirmed').notNull(),
	reviewedById: int(),
	reviewedAt: timestamp({ mode: 'string' }),
	// 0320 — quem propôs (quem confirma tem de ser outra pessoa, supervisor+)
	proposedById: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	index("idx_employee_penalties_emp").on(table.employeeId),
	index("idx_employee_penalties_open").on(table.employeeId, table.clearedAt),
	uniqueIndex("uq_employee_penalties_related").on(table.employeeId, table.reason, table.relatedId),
]);

export const expenseCategories = mysqlTable("expense_categories", {
	id: int().autoincrement().primaryKey(),
	name: varchar({ length: 128 }).notNull(),
	department: varchar({ length: 128 }),
	color: varchar({ length: 16 }).default('#6366f1'),
	// IVA da categoria em % (migração 0083); NULL = taxa normal (23%)
	vatRate: decimal({ precision: 5, scale: 2 }),
	// 0110 — custo já contado por outra via (salários/TSU/extras): fora da margem.
	// NULL = ainda sem decisão (a migração põe o valor por omissão pelo nome).
	excludeFromMargin: tinyint(),
	// 0110 — autoliquidação de IVA (Google/Meta): IVA 0% no custo.
	reverseCharge: tinyint(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
});

export const expenses = mysqlTable("expenses", {
	id: int().autoincrement().primaryKey(),
	supplier: varchar({ length: 256 }),
	description: text(),
	amount: decimal({ precision: 10, scale: 2 }).notNull(),
	currency: varchar({ length: 8 }).default('EUR').notNull(),
	paymentMethod: mysqlEnum(['cash','card','transfer','check','other']).default('card'),
	expenseDate: timestamp({ mode: 'string' }).notNull(),
	paymentDueDate: timestamp({ mode: 'string' }),
	paidAt: timestamp({ mode: 'string' }),
	status: mysqlEnum(['pending','paid','overdue','cancelled']).default('pending').notNull(),
	// 0465 (D4): "Eliminar" esconde a despesa de todo o lado mas fica guardada (só o super admin a vê, a pedido).
	deletedAt: timestamp({ mode: 'string' }),
	// 0470 (29d): despesa do turno lançada na Passagem de turno — "shift:<dia>:<turno>:<cidade>"
	cashSource: varchar({ length: 64 }),
	// 0475 (29f): período de consumo da fatura do Google/Meta (substitui o gasto dos anúncios nesses dias)
	consumptionFrom: date({ mode: 'string' }),
	consumptionTo: date({ mode: 'string' }),
	deletedById: int(),
	categoryId: int(),
	projectId: int(),
	buyerId: int(),
	insertedById: int().notNull(),
	invoiceImageUrl: text(),
	invoiceImageKey: varchar({ length: 512 }),
	extractedByAi: tinyint().default(0),
	notes: text(),
	recurringTemplateId: int(), // se gerada por um modelo recorrente
	// 0062 — fornecedor estruturado + circuito financeiro (fase 2 em diante).
	supplierNif: varchar({ length: 32 }),
	documentNumber: varchar({ length: 64 }),
	paidBy: mysqlEnum(['company','employee']),           // quem suportou a compra
	approvalStatus: mysqlEnum(['legacy','draft','submitted','approved','returned']).default('legacy').notNull(),
	submittedAt: timestamp({ mode: 'string' }),
	approvedAt: timestamp({ mode: 'string' }),
	approvedById: int(),
	returnReason: text(),
	recurringPeriod: varchar({ length: 7 }),             // "YYYY-MM" (único por modelo)
	// 0520: nota de crédito (valor NEGATIVO) da fatura `creditNoteOfId`; estado do reembolso
	creditNoteOfId: int(),
	creditNoteState: varchar({ length: 12 }),            // to_receive | received | offset
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	index("idx_expenses_date").on(table.expenseDate),
	index("idx_expenses_credit_note_of").on(table.creditNoteOfId),
	index("idx_expenses_project").on(table.projectId),
	index("idx_expenses_status").on(table.status),
	uniqueIndex("uq_expenses_recurring_period").on(table.recurringTemplateId, table.recurringPeriod),
]);

// ─── Circuito financeiro (0062) — estrutura preparada; a UI chega por fases. ───

// Contas por onde se paga: banco / cartão / caixa. `externalRef` liga à conta
// equivalente na app de caixa (a reconciliação vive lá; aqui só se importa).
export const financeAccounts = mysqlTable("finance_accounts", {
	id: int().autoincrement().primaryKey(),
	name: varchar({ length: 128 }).notNull(),
	type: mysqlEnum(['bank','card','cash']).notNull(),
	iban: varchar({ length: 34 }),
	externalRef: varchar({ length: 64 }),
	active: tinyint().default(1).notNull(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
});

// Liquidações: uma despesa pode receber vários pagamentos (parciais) e um
// pagamento pode vir de importação. `source`+`externalRef` únicos = reimportar
// nunca duplica. Estornos: `reversalOfId` aponta para o original (que fica).
export const expensePayments = mysqlTable("expense_payments", {
	id: int().autoincrement().primaryKey(),
	expenseId: int().notNull(),
	accountId: int(),
	amount: decimal({ precision: 10, scale: 2 }).notNull(),
	paidOn: date({ mode: 'string' }).notNull(),
	method: mysqlEnum(['cash','card','transfer','check','other']),
	reference: varchar({ length: 128 }),
	proofUrl: text(),
	proofKey: varchar({ length: 512 }),
	note: text(),
	source: mysqlEnum(['manual','legacy','caixa_import','bank_import']).default('manual').notNull(),
	importBatchId: int(),
	externalRef: varchar({ length: 128 }),
	reversalOfId: int(),
	reversedAt: timestamp({ mode: 'string' }),
	createdById: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	index("idx_expense_payments_expense").on(table.expenseId),
	index("idx_expense_payments_batch").on(table.importBatchId),
	uniqueIndex("uq_expense_payments_external").on(table.source, table.externalRef),
]);

// Orçamento mensal por centro de custos e/ou categoria (alertas 80%/100%).
export const expenseBudgets = mysqlTable("expense_budgets", {
	id: int().autoincrement().primaryKey(),
	projectId: int(),
	categoryId: int(),
	period: varchar({ length: 7 }).notNull(),           // "YYYY-MM"
	amount: decimal({ precision: 12, scale: 2 }).notNull(),
	createdById: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_expense_budgets_scope").on(table.projectId, table.categoryId, table.period),
]);

// Histórico de cada despesa: quem mudou o quê (valores anteriores em JSON).
export const expenseEvents = mysqlTable("expense_events", {
	id: int().autoincrement().primaryKey(),
	expenseId: int().notNull(),
	type: varchar({ length: 32 }).notNull(),             // created|updated|status|paid|document|deleted|approved|...
	userId: int(),
	before: text(),
	after: text(),
	note: text(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	index("idx_expense_events_expense").on(table.expenseId),
]);

// Lotes de importação (caixa da app externa / extratos): idempotentes por hash.
export const financeImportBatches = mysqlTable("finance_import_batches", {
	id: int().autoincrement().primaryKey(),
	source: mysqlEnum(['caixa','bank_csv']).notNull(),
	accountId: int(),
	fileName: varchar({ length: 256 }),
	fileHash: varchar({ length: 64 }),
	periodFrom: date({ mode: 'string' }),
	periodTo: date({ mode: 'string' }),
	rowsTotal: int().default(0).notNull(),
	rowsImported: int().default(0).notNull(),
	rowsMatched: int().default(0).notNull(),
	status: mysqlEnum(['pending','done','failed']).default('pending').notNull(),
	error: text(),
	importedById: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	uniqueIndex("uq_finance_import_hash").on(table.source, table.fileHash),
]);

// Despesas recorrentes (fixas do mês): geram automaticamente uma expense/mês.
export const recurringExpenses = mysqlTable("recurring_expenses", {
	id: int().autoincrement().primaryKey(),
	description: text(),
	supplier: varchar({ length: 256 }),
	amount: decimal({ precision: 10, scale: 2 }).notNull(),
	currency: varchar({ length: 8 }).default('EUR').notNull(),
	paymentMethod: mysqlEnum(['cash','card','transfer','check','other']).default('transfer'),
	categoryId: int(),
	projectId: int(),
	dayOfMonth: int().default(1).notNull(),
	active: tinyint().default(1).notNull(),
	// 0465 (D4): "Remover" = desativar e sair da lista (fica guardado; as despesas lançadas continuam ligadas).
	removedAt: timestamp({ mode: 'string' }),
	removedById: int(),
	notes: text(),
	createdById: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
});

export const extraRates = mysqlTable("extra_rates", {
	id: int().autoincrement().primaryKey(),
	level: int().notNull(),
	levelName: varchar({ length: 32 }),
	hourlyRate: decimal({ precision: 6, scale: 2 }).notNull(),
	label: varchar({ length: 64 }),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	index("extra_rates_level_unique").on(table.level),
	index("idx_extra_rates_levelname").on(table.levelName),
]);

export const extrasDiaAssignments = mysqlTable("extras_dia_assignments", {
	id: int().autoincrement().primaryKey(),
	assignmentDate: varchar({ length: 10 }).notNull(),
	employeeId: int(),
	personName: varchar({ length: 128 }).notNull(),
	level: mysqlEnum(['junior','senior','terminal','master']),
	isTeamLeader: tinyint().default(0).notNull(),
	shift: mysqlEnum(['morning','night']).default('morning').notNull(),
	city: varchar({ length: 16 }).default('lisbon').notNull(), // lisbon|porto|faro
	startHour: int().notNull(),
	endHour: int().notNull(),
	sentHomeHour: int(),
	notes: varchar({ length: 255 }),
	createdById: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
	// 0115 — escala automática: 'proposed' (por confirmar) | 'confirmed';
	// version sobe quando muda pessoa/dia/horas (1 aviso por versão).
	status: varchar({ length: 12 }).default('confirmed').notNull(),
	version: int().default(1).notNull(),
	proposalReason: varchar({ length: 500 }),
	// 0335 — 'auto' (criada pela proposta automática) | 'manual'; quem alterou por último.
	source: varchar({ length: 8 }).default('manual').notNull(),
	updatedById: int(),
	// 0830 — quando ESTA pessoa foi posta NESTE dia (linha nova, troca de pessoa ou de dia);
	// NULL nas linhas antigas (usa-se createdAt). "Avisou antes de ser escalado" conta daqui.
	personAssignedAt: timestamp({ mode: 'string' }),
},
(table) => [
	index("idx_extras_dia_date").on(table.assignmentDate),
	index("idx_extras_dia_date_city_status").on(table.assignmentDate, table.city, table.status),
]);

// 0115 — estado da escala por (dia, cidade): proposta/confirmada + suspender envio.
export const extrasDiaSchedules = mysqlTable("extras_dia_schedules", {
	assignmentDate: varchar({ length: 10 }).notNull(),
	city: varchar({ length: 16 }).notNull(),
	status: varchar({ length: 12 }).default('proposed').notNull(),
	holdAuto: tinyint().default(0).notNull(),
	proposedAt: timestamp({ mode: 'string' }),
	proposedBy: varchar({ length: 8 }),
	proposedById: int(),
	confirmedAt: timestamp({ mode: 'string' }),
	confirmedBy: varchar({ length: 8 }),
	confirmedById: int(),
	gapsJson: text(),
	summary: varchar({ length: 1000 }),
	// 0565 — última mudança feita por uma pessoa (com isto o cron já não mexe no dia).
	manualAt: timestamp({ mode: 'string' }),
	manualById: int(),
	manualWhat: varchar({ length: 32 }),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	primaryKey({ columns: [table.assignmentDate, table.city] }),
]);

// 0115 — avisos de escala (WhatsApp/email), 1 por (linha, versão, tipo, canal).
export const extrasDiaNotifications = mysqlTable("extras_dia_notifications", {
	id: int().autoincrement().primaryKey(),
	assignmentId: int().notNull(),
	version: int().notNull(),
	kind: varchar({ length: 12 }).notNull(),
	channel: varchar({ length: 12 }).notNull(),
	employeeId: int(),
	assignmentDate: varchar({ length: 10 }).notNull(),
	city: varchar({ length: 16 }).notNull(),
	status: varchar({ length: 12 }).notNull(),
	attempts: int().default(0).notNull(),
	// 0705 (plano MPV F7): teto de tentativas desta linha (as de antes ficam com 3).
	maxAttempts: int().default(3).notNull(),
	detail: varchar({ length: 300 }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_edn_version").on(table.assignmentId, table.version, table.kind, table.channel),
	index("idx_edn_date_city").on(table.assignmentDate, table.city),
]);

// 0705 (plano MPV F7) — avisos da escala que só saem uma vez (lembretes das
// 10:30/14:30, "mexido à mão", "ficaram por avisar", cobertura baixa, completado).
export const extrasDiaAlerts = mysqlTable("extras_dia_alerts", {
	id: int().autoincrement().primaryKey(),
	assignmentDate: varchar({ length: 10 }).notNull(),
	city: varchar({ length: 16 }).notNull(),
	kind: varchar({ length: 32 }).notNull(),
	alertKey: varchar({ length: 64 }).default('').notNull(),
	detail: varchar({ length: 1000 }),
	recipients: int(),
	attempts: int().default(1).notNull(),
	released: tinyint().default(0).notNull(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	uniqueIndex("uq_eda_alert").on(table.assignmentDate, table.city, table.kind, table.alertKey),
]);

// 0540 — notas internas do dia de trabalho (Extras-dia → Pressão): várias por
// (cidade, dia de calendário); hora operacional opcional (3–26); arquivar, nunca apagar.
export const extrasDayNotes = mysqlTable("extras_day_notes", {
	id: int().autoincrement().primaryKey(),
	city: varchar({ length: 16 }).notNull(), // lisbon|porto|faro
	workDate: varchar({ length: 10 }).notNull(),
	hour: tinyint(),
	body: text().notNull(),
	authorId: int().notNull(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	editedAt: timestamp({ mode: 'string' }),
	archivedAt: timestamp({ mode: 'string' }),
	archivedById: int(),
},
(table) => [
	index("idx_extras_day_notes_city_date").on(table.city, table.workDate),
]);

// Passagem de turno (team leaders) — 1 registo por (dia, turno, cidade).
// Criada pela migration 0087 (antes nascia em db.ts). `createdBy*` = autor
// original; `filledBy*` = último a editar; `version` = lock otimista.
export const shiftHandovers = mysqlTable("shift_handovers", {
	id: int().autoincrement().primaryKey(),
	handoverDate: varchar({ length: 10 }).notNull(),
	shift: varchar({ length: 10 }).notNull(),
	city: varchar({ length: 16 }).default('lisbon').notNull(),
	carsForCovered: int(),
	chargedUntilDate: varchar({ length: 10 }),
	cashClosedInSafe: tinyint(),
	checkoutCashDone: tinyint(),
	frontPouchValue: decimal({ precision: 10, scale: 2 }),
	terminalPouchValue: decimal({ precision: 10, scale: 2 }),
	ticketsExpensesPaid: decimal({ precision: 10, scale: 2 }),
	// 0645 — fecho da caixa do turno (team leader, depois de fechar na Multipark):
	// dinheiro recebido dos condutores (antes das despesas), MB recebido e o total que dava a caixa na Multipark.
	cashierCashReceived: decimal({ precision: 10, scale: 2 }),
	cashierMbReceived: decimal({ precision: 10, scale: 2 }),
	cashierMultiparkTotal: decimal({ precision: 10, scale: 2 }),
	cashierDeclaredById: int(),
	mbRolls: int(),
	mbRollsInPouch: int(),
	pensInPouch: int(),
	mbBattery: int(),
	pdasCharged: tinyint(),
	// 0088 — "Material OK?" + exceções (JSON, shared/shiftHandoverAuto.ts)
	materialOk: tinyint(),
	materialExceptions: text(),
	uniformsCount: int(),
	clothingItems: text(),
	notes: text(),
	// 0088 — pendentes que passam de turno (JSON), resumo automático (JSON) e IA
	openItems: text(),
	autoSummary: mediumtext(),
	aiSummary: text(),
	// 0600 — versão da passagem para a qual o resumo IA foi feito (< version = desatualizado)
	aiSummaryVersion: int(),
	filledById: int(),
	filledByName: varchar({ length: 255 }),
	createdById: int(),
	createdByName: varchar({ length: 255 }),
	version: int().default(1).notNull(),
	// 0088 — "Recebi" do team leader que entra + email enviado por versão
	ackById: int(),
	ackByName: varchar({ length: 255 }),
	ackAt: timestamp({ mode: 'string' }),
	emailSentVersion: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("shift_handover_unique").on(table.handoverDate, table.shift, table.city),
]);

// 0088 — lembrete de passagem de turno em falta, 1× por (dia, turno, cidade).
export const shiftHandoverReminders = mysqlTable("shift_handover_reminders", {
	handoverDate: varchar({ length: 10 }).notNull(),
	shift: varchar({ length: 10 }).notNull(),
	city: varchar({ length: 16 }).notNull(),
	reminderSentAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	recipients: int().default(0).notNull(),
},
(table) => [
	primaryKey({ columns: [table.handoverDate, table.shift, table.city] }),
]);

export const extrasAvailability = mysqlTable("extras_availability", {
	id: int().autoincrement().primaryKey(),
	employeeId: int().notNull(),
	weekStart: varchar({ length: 10 }).notNull(),
	day: varchar({ length: 10 }).notNull(),
	morning: tinyint().default(0).notNull(),
	night: tinyint().default(0).notNull(),
	fromHour: int(),
	toHour: int(),
	note: varchar({ length: 300 }),
	createdById: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("extras_availability_emp_day_unique").on(table.employeeId, table.day),
	index("extras_availability_week_idx").on(table.weekStart),
	index("extras_availability_emp_idx").on(table.employeeId),
]);

// 0580 (Jorge, 8 out 2026): dias livres HABITUAIS — um esboço, não datas.
// Uma linha por ficha; `slots` = JSON em texto (dia da semana → períodos
// manhã/tarde/noite), regras em shared/availabilityPattern.ts. Gravar
// substitui a linha; "Limpar" grava a grelha vazia (nunca se apaga).
export const extrasAvailabilityPattern = mysqlTable("extras_availability_pattern", {
	id: int().autoincrement().primaryKey(),
	employeeId: int().notNull(),
	slots: text().notNull(),
	note: varchar({ length: 300 }),
	updatedById: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("extras_availability_pattern_emp_unique").on(table.employeeId),
]);

export const faqs = mysqlTable("faqs", {
	id: int().autoincrement().primaryKey(),
	categoryId: int(),
	question: text().notNull(),
	answer: text().notNull(),
	sortOrder: int().default(0),
	// 0385 — arquivada em vez de apagada.
	archivedAt: timestamp({ mode: 'string' }),
	// 0660 — FAQ feita pela IA ('ai'; NULL = escrita por uma pessoa), documento de
	// origem na base de conhecimento e a pergunta normalizada quando nasceu (não
	// muda com edições; uma arquivada continua a impedir que a IA a repita).
	source: varchar({ length: 16 }),
	sourceKbDocId: int(),
	aiKey: varchar({ length: 190 }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [index("idx_faqs_kb_doc").on(table.sourceKbDocId)]);

export const googleReviews = mysqlTable("google_reviews", {
	googleReviewKey: varchar({ length: 64 }).unique('uq_google_review_key'),
	googleLocationId: int(),
	googleUpdatedAt: varchar({ length: 40 }),
	googleReply: text(),
	// Nome do recurso na API (accounts/…/locations/…/reviews/…) — é o que
	// permite PUBLICAR a resposta no Google a partir do dashboard (0073).
	googleReviewName: varchar({ length: 255 }),
	id: int().autoincrement().primaryKey(),
	reviewerName: varchar({ length: 200 }).notNull(),
	reviewerEmail: varchar({ length: 320 }),
	rating: int().notNull(),
	reviewText: text(),
	reviewDate: timestamp({ mode: 'string' }),
	projectId: int(),
	vehiclePlate: varchar({ length: 20 }),
	aiResponse: text(),
	aiResponseApproved: tinyint().default(0),
	respondedAt: timestamp({ mode: 'string' }),
	respondedBy: int(),
	complaintId: int(),
	status: mysqlEnum(['pending_response','ai_responded','manually_responded','converted_complaint','dismissed']).default('pending_response').notNull(),
	createdById: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
	sourceEmailId: varchar({ length: 100 }),
	sourceEmailDate: timestamp({ mode: 'string' }),
	importedAt: timestamp({ mode: 'string' }),
	// 0123 — sentimento (positivo/neutro/negativo) e rascunho automático já tentado
	aiSentiment: varchar({ length: 10 }),
	aiDraftAttemptedAt: timestamp({ mode: 'string' }),
	// 0700 (plano MPV F6b) — marcas reversíveis: não é crítica / repetida de outra (nunca se apaga).
	notAReview: tinyint().default(0).notNull(),
	duplicateOf: int(),
	reviewMarkedAt: datetime({ mode: 'string' }),
	reviewMarkedById: int(),
	reviewMarkUndoneAt: datetime({ mode: 'string' }),
	reviewMarkBackup: text(),
	// 0835 (Jorge, 15 out 2026) — críticas que vieram por email: só contam se
	// alguém as importou (à mão: quem e quando; com REVIEWS_FROM_EMAIL ligado:
	// só quando, sem pessoa). Sem marca e sem googleReviewKey = ficou só na
	// caixa de correio (fora das Críticas; nada se apaga).
	emailImportedAt: datetime({ mode: 'string' }),
	emailImportedById: int(),
},
(table) => [
	// 0700 — "repetidas desta" sem ler a tabela toda.
	index("idx_google_reviews_duplicate_of").on(table.duplicateOf),
	// 0835 — a crítica de um email (importar à mão sem a criar duas vezes).
	index("idx_google_reviews_source_email").on(table.sourceEmailId),
]);

/**
 * 0705 (plano MPV F7, §6.2) — fila das respostas automáticas às críticas de 5★
 * (interruptor REVIEW_AUTO_PUBLISH_5STAR). Uma linha por crítica; nada se apaga.
 */
export const reviewAutoPublish = mysqlTable("review_auto_publish", {
	id: int().autoincrement().primaryKey(),
	reviewId: int().notNull(),
	googleLocationId: int(),
	projectId: int(),
	status: varchar({ length: 16 }).notNull(),
	replyText: text(),
	reviewTextAtPrepare: text(),
	reason: varchar({ length: 300 }),
	scheduledFor: datetime({ mode: 'string' }),
	attempts: int().default(0).notNull(),
	lastAttemptAt: datetime({ mode: 'string' }),
	publishedAt: datetime({ mode: 'string' }),
	channel: varchar({ length: 12 }),
	cancelledById: int(),
	cancelledAt: datetime({ mode: 'string' }),
	verifiedAt: datetime({ mode: 'string' }),
	verifyFailures: int().default(0).notNull(),
	// 0715: marcador gravado antes de enviar (presas em «a publicar» com o nosso texto na fonte → publicadas).
	sentAt: datetime({ mode: 'string' }),
	alertedAt: datetime({ mode: 'string' }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_rap_review").on(table.reviewId),
	index("idx_rap_status_when").on(table.status, table.scheduledFor),
	index("idx_rap_location_published").on(table.googleLocationId, table.publishedAt),
]);

/** 0285 — alertas "a trabalhar sem PDA ou Zello ligado" (shared/opsPresence.ts). */
export const opsPresenceAlerts = mysqlTable("ops_presence_alerts", {
	id: int().autoincrement().primaryKey(),
	employeeId: int().notNull(),
	kind: varchar({ length: 32 }).notNull(),
	city: varchar({ length: 16 }),
	detail: varchar({ length: 500 }),
	openedAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	lastSeenAt: timestamp({ mode: 'string' }),
	notifiedAt: timestamp({ mode: 'string' }),
	escalatedAt: timestamp({ mode: 'string' }),
	escalationResult: varchar({ length: 255 }),
	acknowledgedById: int(),
	acknowledgedAt: timestamp({ mode: 'string' }),
	ackNote: varchar({ length: 255 }),
	resolvedAt: timestamp({ mode: 'string' }),
	resolution: varchar({ length: 16 }),
});

export const gpsAlerts = mysqlTable("gps_alerts", {
	id: int().autoincrement().primaryKey(),
	zelloUsername: varchar({ length: 255 }).notNull(),
	displayName: varchar({ length: 255 }),
	employeeId: int(),
	alertType: mysqlEnum(['gps_off','zello_off','battery_low','no_signal']).notNull(),
	message: text(),
	latitude: decimal({ precision: 10, scale: 7 }),
	longitude: decimal({ precision: 10, scale: 7 }),
	batteryLevel: int(),
	notificationSent: tinyint().default(0),
	acknowledged: tinyint().default(0),
	acknowledgedById: int(),
	acknowledgedAt: timestamp({ mode: 'string' }),
	occurredAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
});

export const incidents = mysqlTable("incidents", {
	id: int().autoincrement().primaryKey(),
	projectId: int(),
	vehiclePlate: varchar({ length: 20 }),
	employeeId: int(),
	reportedBy: int(),
	incidentType: mysqlEnum(['vidro_aberto','mal_estacionado','dano','chave_errada','combustivel','limpeza','documentos','outro']).default('outro').notNull(),
	severity: mysqlEnum(['low','medium','high','critical']).default('medium').notNull(),
	description: text().notNull(),
	status: mysqlEnum(['open','investigating','resolved','dismissed','converted']).default('open').notNull(),
	resolution: text(),
	resolvedAt: timestamp({ mode: 'string' }),
	resolvedBy: int(),
	weekNumber: int(),
	yearNumber: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
	sourceEmailId: varchar({ length: 100 }),
	sourceEmailDate: timestamp({ mode: 'string' }),
	importedAt: timestamp({ mode: 'string' }),
	gpsLatitude: varchar({ length: 20 }),
	gpsLongitude: varchar({ length: 20 }),
	reservationLink: text(),
	aiClassification: text(),
	aiSeverity: mysqlEnum(['low','medium','high','critical']),
	// 0092 — pontos justos: só conta contra o condutor com envolvimento confirmado
	driverConfirmed: tinyint().default(0).notNull(),
	driverConfirmedById: int(),
	driverConfirmedAt: timestamp({ mode: 'string' }),
	dueAt: timestamp({ mode: 'string' }),
	lastReminderAt: timestamp({ mode: 'string' }),
	costAmount: decimal({ precision: 10, scale: 2 }),
	convertedToType: varchar({ length: 16 }),
	convertedToId: int(),
	convertedFromType: varchar({ length: 16 }),
	convertedFromId: int(),
});

export const inviteTokens = mysqlTable("invite_tokens", {
	id: int().autoincrement().primaryKey(),
	token: varchar({ length: 128 }).notNull(),
	email: varchar({ length: 320 }).notNull(),
	userId: int().notNull(),
	invitedById: int().notNull(),
	inviteStatus: mysqlEnum("invite_status", ['pending','accepted','expired']).default('pending').notNull(),
	expiresAt: timestamp({ mode: 'string' }).notNull(),
	acceptedAt: timestamp({ mode: 'string' }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	index("invite_tokens_token_unique").on(table.token),
]);

export const invoices = mysqlTable("invoices", {
	id: int().autoincrement().primaryKey(),
	projectId: int(),
	invoiceNumber: varchar({ length: 100 }).notNull(),
	clientName: varchar({ length: 255 }),
	clientNif: varchar({ length: 20 }),
	issueDate: timestamp({ mode: 'string' }).notNull(),
	dueDate: timestamp({ mode: 'string' }),
	totalAmount: int().default(0).notNull(),
	taxAmount: int().default(0),
	status: mysqlEnum(['draft','issued','paid','overdue','cancelled']).default('draft').notNull(),
	paymentMethod: varchar({ length: 50 }),
	notes: text(),
	fileUrl: text(),
	fileKey: text(),
	createdBy: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
});

export const lostFoundItems = mysqlTable("lost_found_items", {
	id: int().autoincrement().primaryKey(),
	projectId: int(),
	vehiclePlate: varchar({ length: 20 }),
	clientName: varchar({ length: 255 }).notNull(),
	clientEmail: varchar({ length: 320 }),
	clientPhone: varchar({ length: 50 }),
	bookingRef: varchar({ length: 100 }),
	itemType: mysqlEnum(['money','electronics','clothing','documents','accessories','other']).default('other').notNull(),
	description: text().notNull(),
	estimatedValue: int(),
	status: mysqlEnum(['new','investigating','found','returned','closed','converted']).default('new').notNull(),
	priority: mysqlEnum(['low','medium','high']).default('medium').notNull(),
	assignedTo: int(),
	resolution: text(),
	foundLocation: varchar({ length: 255 }),
	foundByName: varchar({ length: 255 }),
	returnMethod: varchar({ length: 100 }),
	// Nota da devolução (obrigatória com o método "Outro" — migração 0435).
	returnNote: varchar({ length: 500 }),
	returnedAt: timestamp({ mode: 'string' }),
	returnPhotoUrl: text(),
	returnPhotoKey: varchar({ length: 512 }),
	clientEmailSentAt: timestamp({ mode: 'string' }),
	dueDate: timestamp({ mode: 'string' }),
	investigatedById: int(),
	closedById: int(),
	closedAt: timestamp({ mode: 'string' }),
	clientNotes: text(),
	// 0092 — conversões + reclamação relacionada + lembretes SLA
	convertedToType: varchar({ length: 16 }),
	convertedToId: int(),
	convertedFromType: varchar({ length: 16 }),
	convertedFromId: int(),
	relatedComplaintId: int(),
	lastReminderAt: timestamp({ mode: 'string' }),
	/** 0123 — correspondências perdido ↔ achado calculadas pela última vez. */
	aiMatchCheckedAt: timestamp({ mode: 'string' }),
	// 0345 — arquivado em vez de apagado (sai das listas, contadores e cruzamento).
	archivedAt: timestamp({ mode: 'string' }),
	archivedById: int(),
	archiveReason: varchar({ length: 255 }),
	// 0655 — de onde veio (email | ia | manual…) e "Por confirmar (IA)" (certeza média).
	origin: varchar({ length: 16 }),
	aiUnconfirmed: tinyint().default(0).notNull(),
	createdBy: int().notNull(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
});

export const lostFoundMessages = mysqlTable("lost_found_messages", {
	id: int().autoincrement().primaryKey(),
	itemId: int().notNull(),
	userId: int().notNull(),
	userName: varchar({ length: 255 }).notNull(),
	message: text().notNull(),
	isInternal: tinyint().default(1).notNull(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
});

export const lostFoundPhotos = mysqlTable("lost_found_photos", {
	id: int().autoincrement().primaryKey(),
	itemId: int().notNull(),
	url: text().notNull(),
	fileKey: text().notNull(),
	caption: varchar({ length: 255 }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
});

export const lostFoundAttachedDrivers = mysqlTable("lost_found_attached_drivers", {
	id: int().autoincrement().primaryKey(),
	itemId: int().notNull(),
	employeeId: int(),
	driverName: varchar({ length: 256 }).notNull(),
	source: varchar({ length: 32 }).default('manual').notNull(),
	movementDate: varchar({ length: 10 }),
	movementsSummary: varchar({ length: 512 }),
	notes: varchar({ length: 512 }),
	attachedById: int(),
	// 0092 — responsabilização: custo de recuperação + pontos (penalização RH pendente até supervisor confirmar)
	costAmount: decimal({ precision: 10, scale: 2 }),
	points: int().default(0).notNull(),
	pointsConfirmed: tinyint().default(0).notNull(),
	penaltyId: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	index("idx_lfad_item").on(table.itemId),
	index("idx_lfad_employee").on(table.employeeId),
]);

export const bookingHistory = mysqlTable("booking_history", {
	id: int().autoincrement().primaryKey(),
	historyId: varchar({ length: 128 }).notNull(),
	bookingId: varchar({ length: 128 }).notNull(),
	changeType: varchar({ length: 128 }).notNull(),
	userName: varchar({ length: 128 }),
	userLastName: varchar({ length: 128 }),
	userEmail: varchar({ length: 320 }),
	remarks: text(),
	actionDate: timestamp({ mode: 'string' }),
	parkName: varchar({ length: 128 }),
	licensePlate: varchar({ length: 32 }),
	bookingStatus: varchar({ length: 64 }),
	importedAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("bh_booking_idx").on(table.bookingId),
	index("bh_plate_idx").on(table.licensePlate),
	index("bh_user_idx").on(table.userName),
	index("bh_type_idx").on(table.changeType),
]);

export const marketingExpenses = mysqlTable("marketing_expenses", {
	id: int().autoincrement().primaryKey(),
	description: varchar({ length: 512 }).notNull(),
	mktCategory: mysqlEnum(['google_ads','meta_ads','influencer','print','merchandise','event','other']).notNull(),
	amount: decimal({ precision: 10, scale: 2 }).notNull(),
	date: timestamp({ mode: 'string' }).notNull(),
	projectId: int(),
	supplier: varchar({ length: 256 }),
	invoiceUrl: text(),
	invoiceKey: varchar({ length: 512 }),
	notes: text(),
	createdById: int().notNull(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
});

export const multiparkBookings = mysqlTable("multipark_bookings", {
	id: int().autoincrement().primaryKey(),
	externalId: varchar({ length: 128 }).notNull(),
	bookingNumber: varchar({ length: 64 }),
	status: varchar({ length: 64 }),
	checkIn: timestamp({ mode: 'string' }),
	checkOut: timestamp({ mode: 'string' }),
	checkInTime: varchar({ length: 8 }),
	checkOutTime: varchar({ length: 8 }),
	parkingType: varchar({ length: 32 }),
	vehicleType: varchar({ length: 32 }),
	clientFirstName: varchar({ length: 128 }),
	clientLastName: varchar({ length: 128 }),
	clientEmail: varchar({ length: 320 }),
	clientPhone: varchar({ length: 64 }),
	clientNif: varchar({ length: 32 }),
	licensePlate: varchar({ length: 32 }),
	vehicleBrand: varchar({ length: 64 }),
	vehicleModel: varchar({ length: 64 }),
	vehicleColor: varchar({ length: 32 }),
	totalPrice: decimal({ precision: 10, scale: 2 }),
	currency: varchar({ length: 8 }).default('EUR'),
	parkId: varchar({ length: 128 }),
	parkName: varchar({ length: 128 }),
	city: varchar({ length: 64 }),
	projectId: int(),
	deliveryService: tinyint().default(0),
	deliveryAddress: varchar({ length: 256 }),
	pickupAddress: varchar({ length: 256 }),
	campaign: varchar({ length: 128 }),
	parkingPrice: decimal({ precision: 10, scale: 2 }),
	deliveryCharges: decimal({ precision: 10, scale: 2 }),
	extrasTotal: decimal({ precision: 10, scale: 2 }),
	discount: decimal({ precision: 10, scale: 2 }),
	remainingToPay: decimal({ precision: 10, scale: 2 }),
	arrivalFlight: varchar({ length: 32 }),
	departureFlight: varchar({ length: 32 }),
	deliveryType: varchar({ length: 64 }),
	returnFlight: varchar({ length: 32 }),
	departingFlight: varchar({ length: 32 }),
	remarks: varchar({ length: 512 }),
	enrichedAt: timestamp({ mode: 'string' }),
	detailRetryAt: timestamp({ mode: 'string' }),
	detailAttempts: int().default(0).notNull(),
	detailErrorCode: varchar({ length: 64 }),
	sourceUpdatedAt: timestamp({ mode: 'string' }),
	origin: varchar({ length: 64 }),
	originUrl: varchar({ length: 512 }),
	currentGarage: varchar({ length: 64 }),
	currentSpot: varchar({ length: 64 }),
	lastKnownMileage: int(),
	checkinAgentName: varchar({ length: 256 }),
	checkinAgentUserId: varchar({ length: 128 }),
	checkoutAgentName: varchar({ length: 256 }),
	checkoutAgentUserId: varchar({ length: 128 }),
	historyFetchedAt: timestamp({ mode: 'string' }),
	historyRetryAt: timestamp({ mode: 'string' }),
	historyAttempts: int().default(0).notNull(),
	historyErrorCode: varchar({ length: 64 }),
	spotType: mysqlEnum(['covered','uncovered','indoor','unknown']),
	parkBrand: varchar({ length: 16 }),
	paymentMethod: varchar({ length: 128 }),
	totalPaid: decimal({ precision: 10, scale: 2 }),
	pro: tinyint().default(0),
	partnerId: varchar({ length: 128 }),
	partnerName: varchar({ length: 256 }),
	campaignId: varchar({ length: 128 }),
	campaignName: varchar({ length: 256 }),
	cashValidatedByName: varchar({ length: 256 }),
	driverValidatedByName: varchar({ length: 256 }),
	cashierClosedByName: varchar({ length: 256 }),
	cancelledAt: timestamp({ mode: 'string' }),
	cancelReason: text(),
	notes: text(),
	rawJson: text(),
	bookingCreatedAt: timestamp({ mode: 'string' }),
	// 0063 — atribuição ao Google Ads a partir do originUrl (regra local; nunca inventada)
	gclid: varchar({ length: 128 }),
	gbraid: varchar({ length: 128 }),
	wbraid: varchar({ length: 128 }),
	utmSource: varchar({ length: 128 }),
	utmMedium: varchar({ length: 128 }),
	utmCampaign: varchar({ length: 256 }),
	utmContent: varchar({ length: 256 }),
	utmTerm: varchar({ length: 256 }),
	adCampaignExternalId: varchar({ length: 64 }),
	adAttribution: mysqlEnum(['google_paid','meta_paid','unknown']),
	fbclid: varchar({ length: 255 }),                // 0093 — clique Meta (Facebook/Instagram)
	adAttributedAt: timestamp({ mode: 'string' }),
	syncedAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("multipark_bookings_externalId_unique").on(table.externalId),
]);

export const multiparkBookingExtras = mysqlTable("multipark_booking_extras", {
	id: int().autoincrement().primaryKey(),
	bookingExternalId: varchar({ length: 128 }).notNull(),
	extraId: varchar({ length: 128 }),
	name: varchar({ length: 256 }),
	description: varchar({ length: 512 }),
	price: decimal({ precision: 10, scale: 2 }),
	done: tinyint().default(0),
	syncedAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	index("idx_mp_booking_extras_booking").on(table.bookingExternalId),
]);

export const multiparkDailySnapshots = mysqlTable("multipark_daily_snapshots", {
	id: int().autoincrement().primaryKey(),
	snapshotDate: timestamp({ mode: 'string' }).notNull(),
	parkName: varchar({ length: 128 }).notNull(),
	city: varchar({ length: 64 }).notNull(),
	totalBookings: int().default(0).notNull(),
	reservedCount: int().default(0),
	checkinCount: int().default(0),
	checkoutCount: int().default(0),
	cancelledCount: int().default(0),
	totalRevenue: int().default(0).notNull(),
	parkingRevenue: int().default(0),
	deliveryRevenue: int().default(0),
	extrasRevenue: int().default(0),
	onlineCount: int().default(0),
	agentCount: int().default(0),
	externalCampaigns: text(),
	importSource: varchar({ length: 32 }).default('excel'),
	importedById: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
});

export const multiparkSyncLogs = mysqlTable("multipark_sync_logs", {
	id: int().autoincrement().primaryKey(),
	syncType: varchar({ length: 64 }).notNull(),
	status: varchar({ length: 32 }).notNull(),
	recordsProcessed: int().default(0),
	recordsCreated: int().default(0),
	recordsUpdated: int().default(0),
	errorMessage: text(),
	triggeredById: int(),
	startedAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	completedAt: timestamp({ mode: 'string' }),
	// Migração 0101: janela pedida e meta (JSON). NULL nas linhas antigas.
	windowStart: datetime({ mode: 'string' }),
	windowEnd: datetime({ mode: 'string' }),
	meta: text(),
});

// Migração 0101 — última cobertura completa do sync recente, por parque.
export const multiparkSyncCoverage = mysqlTable("multipark_sync_coverage", {
	parkId: varchar({ length: 64 }).primaryKey(),
	recentCoveredAt: datetime({ mode: 'string' }),
	lastRunAt: datetime({ mode: 'string' }),
	lastStatus: varchar({ length: 16 }),
	lastErrorCode: varchar({ length: 64 }),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
});

// Migração 0101 — trinco (lease) da sincronização: cron, botões e MCP.
export const multiparkSyncLock = mysqlTable("multipark_sync_lock", {
	name: varchar({ length: 64 }).primaryKey(),
	holder: varchar({ length: 64 }),
	owner: varchar({ length: 64 }),
	acquiredAt: datetime({ mode: 'string' }),
	leaseUntil: datetime({ mode: 'string' }),
});

// Migração 0101 — reconciliação diária (report D-1/D-2 vs BD).
export const multiparkReconciliation = mysqlTable("multipark_reconciliation", {
	id: int().autoincrement().primaryKey(),
	day: varchar({ length: 10 }).notNull(),
	parkId: varchar({ length: 64 }).notNull(),
	actionType: varchar({ length: 16 }).notNull(),
	apiTotal: int(),
	apiCount: int().default(0).notNull(),
	dbFound: int().default(0).notNull(),
	missing: int().default(0).notNull(),
	status: varchar({ length: 16 }).notNull(),
	errorCode: varchar({ length: 64 }),
	checkedAt: datetime({ mode: 'string' }).notNull(),
}, (table) => [
	uniqueIndex("uq_mp_recon").on(table.day, table.parkId, table.actionType),
	index("idx_mp_recon_status").on(table.status, table.day),
]);

// Migração 0101 — estado dos alertas da sincronização (1 aviso por transição).
export const multiparkSyncAlerts = mysqlTable("multipark_sync_alerts", {
	alertKey: varchar({ length: 64 }).primaryKey(),
	active: tinyint().default(0).notNull(),
	since: datetime({ mode: 'string' }),
	detail: varchar({ length: 255 }),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
});

export const partnershipInvoices = mysqlTable("partnership_invoices", {
	id: int().autoincrement().primaryKey(),
	partnershipId: int().notNull(),
	invoiceNumber: varchar({ length: 50 }),
	amount: int().default(0).notNull(),
	referenceMonth: int().notNull(),
	referenceYear: int().notNull(),
	invoiceStatus: mysqlEnum(['draft','sent','paid','overdue','cancelled']).default('draft').notNull(),
	sentAt: timestamp({ mode: 'string' }),
	dueDate: timestamp({ mode: 'string' }),
	paidAt: timestamp({ mode: 'string' }),
	invoiceNotes: text(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
});

export const partnershipTransactions = mysqlTable("partnership_transactions", {
	id: int().autoincrement().primaryKey(),
	partnershipId: int().notNull(),
	projectId: int(),
	transactionType: mysqlEnum(['booking','commission','payment','adjustment']).default('booking').notNull(),
	description: varchar({ length: 500 }),
	amount: int().default(0).notNull(),
	transactionDate: timestamp({ mode: 'string' }).defaultNow().notNull(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
});

export const partnerships = mysqlTable("partnerships", {
	id: int().autoincrement().primaryKey(),
	name: varchar({ length: 255 }).notNull(),
	campaignKey: varchar({ length: 128 }),
	partnerType: varchar({ length: 64 }).default('other').notNull(),
	contactName: varchar({ length: 255 }),
	contactEmail: varchar({ length: 320 }),
	contactPhone: varchar({ length: 50 }),
	commissionRate: int().default(0),
	billingAgreement: text(),
	partnerStatus: mysqlEnum(['active','inactive','pending']).default('active').notNull(),
	notes: text(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
	partnerNif: varchar("partner_nif", { length: 20 }),
	monthlyFee: int().default(0),
	multiparkPartnerId: varchar({ length: 128 }),
	// Migration 0082 — quando um admin gravou o parceiro no ecrã. NULL = "por
	// configurar" (ex.: criado pela sincronização automática com 0%).
	configuredAt: timestamp({ mode: 'string' }),
	// 0110 — base da comissão: 'net' (sem IVA, regra do dono) | 'gross' (exceção).
	commissionBase: varchar({ length: 8 }).default('net').notNull(),
	// 0295 — preso à Multipark: 'partner' | 'pro' | 'plan'; o que lá está (taxas
	// por parque, desconto, preço da avença) em JSON; arquivado = sem par lá.
	multiparkKind: varchar({ length: 16 }),
	multiparkSnapshot: text(),
	multiparkSyncedAt: timestamp({ mode: 'string' }),
	archivedAt: timestamp({ mode: 'string' }),
	archivedReason: varchar({ length: 255 }),
	// 0310 — junto a outro registo (o que fica) e o que se mudou (para Separar).
	mergedIntoId: int(),
	mergeJson: text(),
});

export const multiparkBookingHistory = mysqlTable("multipark_booking_history", {
	id: int().autoincrement().primaryKey(),
	bookingExternalId: varchar({ length: 128 }).notNull(),
	historyId: varchar({ length: 128 }).notNull(),
	changeType: varchar({ length: 32 }),
	actionTime: timestamp({ mode: 'string' }),
	remarks: text(),
	agentName: varchar({ length: 256 }),
	agentUserId: varchar({ length: 128 }),
	agentEmail: varchar({ length: 320 }),
	modifiedFields: text(),
	platform: varchar({ length: 32 }),
	fetchedAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	uniqueIndex("uq_booking_history").on(table.bookingExternalId, table.historyId),
	index("idx_bh_booking").on(table.bookingExternalId),
	index("idx_bh_agent").on(table.agentUserId),
	index("idx_bh_actionTime").on(table.actionTime),
	index("idx_bh_changeType").on(table.changeType),
]);

// Migração 0205 — BD Multipark como fonte (server/multiparkDb): catálogo dos
// condutores/agentes da app Multipark e cursores do sync incremental.
export const multiparkAgents = mysqlTable("multipark_agents", {
	agentUserId: varchar({ length: 128 }).primaryKey(),
	agentName: varchar({ length: 256 }),
	email: varchar({ length: 320 }),
	role: varchar({ length: 64 }),
	active: tinyint().default(1).notNull(),
	parkId: varchar({ length: 128 }),
	city: varchar({ length: 64 }),
	sourceUpdatedAt: datetime({ mode: 'string' }),
	syncedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	index("idx_multipark_agents_email").on(table.email),
]);

export const multiparkDbCursors = mysqlTable("multipark_db_cursors", {
	stream: varchar({ length: 32 }).primaryKey(),
	cursorAt: varchar({ length: 40 }),
	cursorId: varchar({ length: 128 }),
	lastRunAt: datetime({ mode: 'string' }),
	lastOkAt: datetime({ mode: 'string' }),
	lastStatus: varchar({ length: 16 }),
	lastError: varchar({ length: 500 }),
	rowsTotal: bigint({ mode: 'number' }).default(0).notNull(),
});

export const partnerAliases = mysqlTable("partner_aliases", {
	id: int().autoincrement().primaryKey(),
	partnershipId: int().notNull(),
	aliasType: mysqlEnum(['multipark_partner_id','payment_method']).notNull(),
	aliasValue: varchar({ length: 128 }).notNull(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	uniqueIndex("uq_alias").on(table.aliasType, table.aliasValue),
	index("idx_partner_aliases_partnership").on(table.partnershipId),
]);

export const payslipHistory = mysqlTable("payslip_history", {
	id: int().autoincrement().primaryKey(),
	employeeId: int(),
	employeeName: varchar({ length: 255 }),
	year: int().notNull(),
	month: int().notNull(),
	payslipType: mysqlEnum("payslip_type", ['individual','payroll','timesheet']).notNull(),
	url: text().notNull(),
	fileName: varchar({ length: 512 }),
	generatedById: int().notNull(),
	generatedByName: varchar({ length: 255 }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
});

export const pdaCheckins = mysqlTable("pda_checkins", {
	id: int().autoincrement().primaryKey(),
	pdaId: int().notNull(),
	employeeId: int(),
	zelloUsername: varchar({ length: 255 }),
	teamLeaderId: int(),
	photoEntryUrl: text(),
	photoExitUrl: text(),
	mobileDataMbStart: int(),
	mobileDataMbEnd: int(),
	checkinAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	checkoutAt: timestamp({ mode: 'string' }),
	checkinStatus: mysqlEnum("checkin_status", ['checked_in','checked_out']).default('checked_in').notNull(),
	notes: text(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
});

export const pdas = mysqlTable("pdas", {
	id: int().autoincrement().primaryKey(),
	name: varchar({ length: 255 }).notNull(),
	phoneNumber: varchar({ length: 50 }),
	imei: varchar({ length: 50 }),
	model: varchar({ length: 255 }),
	// Utilizador Zello instalado neste PDA — GPS/velocidades vêm daqui, mas a
	// atividade mostra sempre o FUNCIONÁRIO com check-in ativo no PDA.
	zelloUsername: varchar({ length: 128 }),
	// Token guardado no localStorage do browser do próprio PDA ("este aparelho
	// é o PDA X") — o check-in do ponto envia-o e liga a pessoa ao PDA/Zello
	// automaticamente, sem passos manuais.
	deviceToken: varchar({ length: 64 }),
	// Código secreto do QR colado no PDA (migração 0079) — ler o QR no próprio
	// aparelho regista-o como este PDA.
	qrCode: varchar({ length: 40 }),
	status: mysqlEnum(['active','inactive','maintenance','lost']).default('active').notNull(),
	photoUrl: text(),
	simDataPlan: varchar({ length: 255 }),
	notes: text(),
	// Cidade fixa do PDA (migração 0280): nó `level='city'` de `projects`.
	projectId: int(),
	// Sessão de PDA (plano 56 A2, migração 0635): quem tem a sessão AGORA e o
	// nonce que vai no cookie. Limpa-se (nonce NULL) quando outra pessoa entra,
	// no logout, na saída do ponto e no fecho automático; dura no máximo 16 h.
	sessionUserId: int(),
	sessionNonce: varchar({ length: 64 }),
	sessionStartedAt: datetime({ mode: 'string' }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
});

// Telemóveis pessoais (migração 0650, Jorge 13 out 2026): o telemóvel de UMA
// pessoa (TL, supervisor, qualquer um), registado por ela no próprio aparelho.
// NÃO é um PDA partilhado: não tem sessão presa, não acaba na saída do ponto,
// não tem check-ins de PDA nem Zello próprio — usa o Zello da ficha de quem lá
// está (`employees.zelloUsername`). O token vive no localStorage do aparelho
// com outra chave (`mp.device.personalToken`), por isso nunca se cruza com os
// PDAs. Nada se apaga: deixar de ser pessoal = `status = 'inactive'`.
export const personalDevices = mysqlTable("personal_devices", {
	id: int().autoincrement().primaryKey(),
	deviceToken: varchar({ length: 64 }).notNull(),
	// "Android · Chrome" (do browser que registou), ou o nome do PDA convertido.
	label: varchar({ length: 255 }),
	status: mysqlEnum(['active','inactive']).default('active').notNull(),
	// Quem o registou (o dono): a conta e a ficha dessa conta.
	ownerUserId: int(),
	ownerEmployeeId: int(),
	// Quem tem sessão nele AGORA (limpa no Sair) e quem lá esteve por último.
	currentUserId: int(),
	currentEmployeeId: int(),
	currentSince: datetime({ mode: 'string' }),
	lastUserId: int(),
	lastEmployeeId: int(),
	lastSeenAt: datetime({ mode: 'string' }),
	// Era um PDA (registado por engano como PDA) convertido em telemóvel pessoal.
	convertedFromPdaId: int(),
	deactivatedAt: datetime({ mode: 'string' }),
	deactivatedById: int(),
	createdById: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_personal_devices_token").on(table.deviceToken),
	index("idx_personal_devices_owner").on(table.ownerEmployeeId),
	index("idx_personal_devices_current").on(table.currentEmployeeId),
]);

export const performanceEvaluations = mysqlTable("performance_evaluations", {
	id: int().autoincrement().primaryKey(),
	employeeId: int().notNull(),
	weekNumber: int().notNull(),
	yearNumber: int().notNull(),
	hoursWorked: decimal({ precision: 8, scale: 2 }).default('0'),
	movementsCount: int().default(0),
	movementsPerHour: decimal({ precision: 8, scale: 2 }).default('0'),
	weeklyCost: decimal({ precision: 10, scale: 2 }), // custo da escala extras-dia na semana
	speedAlerts: int().default(0),
	incidentsPositive: int().default(0),
	incidentsNegative: int().default(0),
	positivePoints: int().default(0),
	negativePoints: int().default(0),
	totalPoints: int().default(0),
	notes: text(),
	evaluatedBy: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
});

// ─── Motor único da avaliação (migration 0099) ───────────────────────────────
// Métricas CALCULADAS por (colaborador, dia operacional 03h→03h Lisboa). Só o
// motor escreve aqui (server/evaluationEngine.ts); os ajustes manuais vivem em
// employee_metric_adjustments e aplicam-se por cima, na leitura.
export const employeeDayMetrics = mysqlTable("employee_day_metrics", {
	id: int().autoincrement().primaryKey(),
	employeeId: int().notNull(),
	day: varchar({ length: 10 }).notNull(),
	projectId: int(),
	city: varchar({ length: 16 }),
	shift: varchar({ length: 8 }),
	isTeamLeader: tinyint().default(0).notNull(),
	level: varchar({ length: 16 }),
	hoursSource: varchar({ length: 8 }),
	hoursWorked: decimal({ precision: 8, scale: 2 }).default('0').notNull(),
	suspiciousHours: decimal({ precision: 8, scale: 2 }).default('0').notNull(),
	scheduledHours: decimal({ precision: 8, scale: 2 }).default('0').notNull(),
	pontoEvents: int().default(0).notNull(),
	cost: decimal({ precision: 10, scale: 2 }).default('0').notNull(),
	actions: int().default(0).notNull(),
	actionsMorning: int().default(0).notNull(),
	actionsNight: int().default(0).notNull(),
	recolhas: int().default(0).notNull(),
	entregas: int().default(0).notNull(),
	movements: int().default(0).notNull(),
	parkingMoves: int().default(0).notNull(),
	// 0670 (14 out 2026): mudanças de lugar (MOVEMENT na mesma garagem) — não são movimentos.
	spotChanges: int().default(0).notNull(),
	cancels: int().default(0).notNull(),
	otherActions: int().default(0).notNull(),
	weightedActions: decimal({ precision: 10, scale: 2 }).default('0').notNull(),
	actionsByType: text(),
	// 0590 (49e): ações na Multipark por hora de Lisboa, "[n0,…,n23]"; NULL = dia sem ações ou de antes da 0590.
	actionsByHour: varchar({ length: 255 }),
	speedingEvents: int().default(0).notNull(),
	delays: int().default(0).notNull(),
	lateServices: int().default(0).notNull(),
	// 0670: entregas sem hora marcada (medidas pelo pedido + 30 min)
	deliveriesWithoutSchedule: int().default(0).notNull(),
	complaints: int().default(0).notNull(),
	accidents: int().default(0).notNull(),
	incidentsReported: int().default(0).notNull(),
	incidentsAgainst: int().default(0).notNull(),
	penaltyPoints: int().default(0).notNull(),
	positivePoints: decimal({ precision: 10, scale: 2 }).default('0').notNull(),
	negativePoints: decimal({ precision: 10, scale: 2 }).default('0').notNull(),
	totalPoints: decimal({ precision: 10, scale: 2 }).default('0').notNull(),
	// 0670: versão das regras com que o dia foi calculado (1 = antigas; EVALUATION_RULES_VERSION = 2)
	rulesVersion: int().default(1).notNull(),
	computedAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	uniqueIndex("uq_employee_day_metrics").on(table.employeeId, table.day),
	index("idx_edm_day").on(table.day),
	index("idx_edm_project_day").on(table.projectId, table.day),
	index("idx_edm_day_emp").on(table.day, table.employeeId),
]);

// Ajustes MANUAIS (delta sobre uma métrica de um dia) — nunca alteram o
// calculado; anulam-se (voidedAt) em vez de se apagarem.
export const employeeMetricAdjustments = mysqlTable("employee_metric_adjustments", {
	id: int().autoincrement().primaryKey(),
	employeeId: int().notNull(),
	day: varchar({ length: 10 }).notNull(),
	metric: varchar({ length: 32 }).notNull(),
	delta: decimal({ precision: 10, scale: 2 }).notNull(),
	reason: varchar({ length: 500 }).notNull(),
	authorId: int(),
	authorName: varchar({ length: 128 }),
	disputeId: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	voidedAt: timestamp({ mode: 'string' }),
	voidedById: int(),
	voidReason: varchar({ length: 255 }),
},
(table) => [
	index("idx_ema_emp_day").on(table.employeeId, table.day),
	index("idx_ema_day").on(table.day),
]);

// Acidentes confirmados (migração 0425, D15): ocorrência da app Multipark que
// um team leader (ou acima) confirmou como acidente, com quem conduzia. Nunca
// se apaga: "Desfazer" marca voidedAt e põe activeKey a NULL.
export const evaluationAccidents = mysqlTable("evaluation_accidents", {
	id: int().autoincrement().primaryKey(),
	occurrenceId: varchar({ length: 64 }).notNull(),
	activeKey: varchar({ length: 64 }),
	employeeId: int().notNull(),
	day: varchar({ length: 10 }).notNull(),
	occurredAt: datetime({ mode: 'string' }),
	title: varchar({ length: 200 }),
	bookingId: varchar({ length: 64 }),
	bookingCode: varchar({ length: 64 }),
	plate: varchar({ length: 32 }),
	parkCity: varchar({ length: 64 }),
	note: varchar({ length: 500 }),
	confirmedById: int().notNull(),
	confirmedByName: varchar({ length: 128 }),
	confirmedAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	voidedAt: datetime({ mode: 'string' }),
	voidedById: int(),
	voidedByName: varchar({ length: 128 }),
	voidReason: varchar({ length: 255 }),
},
(table) => [
	uniqueIndex("uq_eval_accidents_active").on(table.activeKey),
	index("idx_eval_accidents_occ").on(table.occurrenceId),
	index("idx_eval_accidents_day").on(table.day),
	index("idx_eval_accidents_emp_day").on(table.employeeId, table.day),
]);

// Contestações do colaborador a um dia/métrica; o gestor aceita (com ajuste
// opcional) ou recusa.
export const employeeMetricDisputes = mysqlTable("employee_metric_disputes", {
	id: int().autoincrement().primaryKey(),
	employeeId: int().notNull(),
	day: varchar({ length: 10 }).notNull(),
	metric: varchar({ length: 32 }),
	comment: text().notNull(),
	status: varchar({ length: 16 }).default('open').notNull(),
	createdByUserId: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	resolvedById: int(),
	resolvedByName: varchar({ length: 128 }),
	resolvedAt: timestamp({ mode: 'string' }),
	resolution: text(),
	adjustmentId: int(),
},
(table) => [
	index("idx_emd_emp_day").on(table.employeeId, table.day),
	index("idx_emd_status").on(table.status, table.createdAt),
]);

export const projectEmployees = mysqlTable("project_employees", {
	id: int().autoincrement().primaryKey(),
	projectId: int().notNull(),
	employeeId: int().notNull(),
	role: varchar({ length: 64 }).default('member'),
	assignedAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
});

export const projects = mysqlTable("projects", {
	id: int().autoincrement().primaryKey(),
	name: varchar({ length: 256 }).notNull(),
	description: text(),
	parentId: int(),
	isActive: tinyint().default(1).notNull(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
	level: mysqlEnum(['group','brand','city','project']).default('project').notNull(),
	color: varchar({ length: 16 }).default('#6366f1'),
	managerId: int(),
	budget: decimal({ precision: 12, scale: 2 }),
	partnerName: varchar({ length: 200 }),
	partnerPercent: decimal({ precision: 5, scale: 2 }),
});

export const quizAttempts = mysqlTable("quiz_attempts", {
	id: int().autoincrement().primaryKey(),
	employeeId: int().notNull(),
	totalQuestions: int().notNull(),
	correctAnswers: int().notNull(),
	score: int().notNull(),
	timeSpentSeconds: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
});

export const quizQuestions = mysqlTable("quiz_questions", {
	id: int().autoincrement().primaryKey(),
	categoryId: int(),
	question: text().notNull(),
	optionA: text().notNull(),
	optionB: text().notNull(),
	optionC: text().notNull(),
	optionD: text().notNull(),
	correctOption: mysqlEnum(['A','B','C','D']).notNull(),
	explanation: text(),
	difficulty: mysqlEnum(['easy','medium','hard']).default('medium').notNull(),
	points: int().default(10).notNull(),
	published: tinyint().default(1).notNull(), // 0 = rascunho (ex.: gerado por IA) — 0090
	sourceManualId: int(), // manual de origem (perguntas geradas por IA) — 0090
	sourceKbDocId: int(), // documento da base de conhecimento de origem — 0175
	// 0385 — arquivada em vez de apagada (sai do quiz).
	archivedAt: timestamp({ mode: 'string' }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
});

export const radioTranscriptions = mysqlTable("radio_transcriptions", {
	id: int().autoincrement().primaryKey(),
	audioUrl: text(),
	transcription: text(),
	summary: text(),
	employeeId: int(),
	vehicleId: int(),
	duration: int(),
	transcribedAt: timestamp({ mode: 'string' }),
	createdById: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	// 0480 (32a): mensagem do histórico do Zello que esta transcrição (IA) descreve
	zelloMessageId: bigint({ mode: 'number' }),
});

export const schedules = mysqlTable("schedules", {
	id: int().autoincrement().primaryKey(),
	employeeId: int().notNull(),
	weekday: int().notNull(),
	startTime: varchar({ length: 8 }).notNull(),
	endTime: varchar({ length: 8 }).notNull(),
	isWorkDay: tinyint().default(1).notNull(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
});

// 0825 (plano 63, passo 10b): exceções por data ao horário fixo — "trabalha das HH:MM às HH:MM" ou "folga".
// Uma ativa por pessoa e dia (activeFlag 1; NULL quando cancelada). Cancelar não apaga.
export const scheduleOverrides = mysqlTable("schedule_overrides", {
	id: int().autoincrement().primaryKey(),
	employeeId: int().notNull(),
	day: date({ mode: 'string' }).notNull(),
	kind: varchar({ length: 8 }).notNull(),
	startTime: varchar({ length: 5 }),
	endTime: varchar({ length: 5 }),
	reason: varchar({ length: 16 }).default('other').notNull(),
	city: varchar({ length: 16 }),
	note: varchar({ length: 255 }),
	activeFlag: tinyint().default(1),
	createdById: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedById: int(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
	cancelledAt: timestamp({ mode: 'string' }),
	cancelledById: int(),
},
(table) => [
	uniqueIndex("uq_schedule_overrides_active").on(table.employeeId, table.day, table.activeFlag),
	index("idx_schedule_overrides_day").on(table.day, table.activeFlag),
]);

export const services = mysqlTable("services", {
	id: int().autoincrement().primaryKey(),
	projectId: int(),
	employeeId: int(),
	serviceType: mysqlEnum(['lavagem','carregamento_eletrico','valet_flex','outro']).default('lavagem').notNull(),
	clientName: varchar({ length: 255 }),
	vehiclePlate: varchar({ length: 20 }),
	bookingRef: varchar({ length: 100 }),
	revenue: int().default(0),
	cost: int().default(0),
	commission: int().default(0),
	notes: text(),
	serviceDate: timestamp({ mode: 'string' }).defaultNow().notNull(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
});

export const speedAlerts = mysqlTable("speed_alerts", {
	id: int().autoincrement().primaryKey(),
	vehicleId: int().notNull(),
	employeeId: int(),
	speed: int().notNull(),
	speedLimit: int().notNull(),
	latitude: decimal({ precision: 10, scale: 7 }),
	longitude: decimal({ precision: 10, scale: 7 }),
	roadName: varchar({ length: 255 }),
	acknowledged: tinyint().default(0),
	acknowledgedById: int(),
	acknowledgedAt: timestamp({ mode: 'string' }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
});

export const speedLimits = mysqlTable("speed_limits", {
	id: int().autoincrement().primaryKey(),
	name: varchar({ length: 255 }).notNull(),
	maxSpeed: int().notNull(),
	tolerancePercent: int().default(10).notNull(),
	isDefault: tinyint().default(0),
	isActive: tinyint().default(1),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
});

export const speedViolations = mysqlTable("speed_violations", {
	id: int().autoincrement().primaryKey(),
	zelloUsername: varchar({ length: 255 }).notNull(),
	displayName: varchar({ length: 255 }),
	speed: decimal({ precision: 8, scale: 2 }).notNull(),
	speedLimit: int().notNull(),
	excessPercent: decimal({ precision: 5, scale: 2 }).notNull(),
	latitude: decimal({ precision: 10, scale: 7 }),
	longitude: decimal({ precision: 10, scale: 7 }),
	heading: decimal({ precision: 6, scale: 2 }),
	notificationSent: tinyint().default(0),
	acknowledged: tinyint().default(0),
	acknowledgedById: int(),
	acknowledgedAt: timestamp({ mode: 'string' }),
	notes: text(),
	occurredAt: timestamp({ mode: 'string' }).notNull(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
});

export const taskAssignees = mysqlTable("task_assignees", {
	id: int().autoincrement().primaryKey(),
	taskId: int().notNull(),
	employeeId: int().notNull(),
	assignedAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
});

export const tasks = mysqlTable("tasks", {
	id: int().autoincrement().primaryKey(),
	title: varchar({ length: 256 }).notNull(),
	description: text(),
	projectId: int(),
	assigneeId: int(),
	createdById: int().notNull(),
	taskStatus: mysqlEnum(['backlog','todo','in_progress','review','done']).default('todo').notNull(),
	taskPriority: mysqlEnum(['low','medium','high','urgent']).default('medium').notNull(),
	dueDate: timestamp({ mode: 'string' }),
	completedAt: timestamp({ mode: 'string' }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
	notifiedOverdue: tinyint().default(0),
	notifiedComplete: tinyint().default(0),
	// 0091 — origem (link + fecho automático), prazo com hora, checklists
	sourceModule: varchar({ length: 32 }),
	sourceId: int(),
	sourceKey: varchar({ length: 128 }),
	// 0325 — chave única só das tarefas de serviço (gerada; nunca se escreve)
	serviceSourceKey: varchar({ length: 128 }).generatedAlwaysAs(sql`IF(\`sourceModule\` = 'service', \`sourceKey\`, NULL)`, { mode: "stored" }),
	dueHasTime: tinyint().default(0).notNull(),
	templateId: int(),
	templateDate: varchar({ length: 10 }),
	templateShift: varchar({ length: 8 }),
	completedById: int(),
	// 0376 — "Eliminar" arquiva (os geradores continuam a ver a linha e não a recriam).
	archivedAt: timestamp({ mode: 'string' }),
	archivedById: int(),
	// 0545 — reserva da tarefa (multipark_bookings.externalId; serviços) para o
	// filtro "estado da reserva", e chave única só das tarefas de candidatura.
	bookingRef: varchar({ length: 128 }),
	leadSourceKey: varchar({ length: 128 }).generatedAlwaysAs(sql`IF(\`sourceModule\` = 'lead', \`sourceKey\`, NULL)`, { mode: "stored" }),
});

// 0091 — checklists recorrentes por turno/cidade
export const taskTemplates = mysqlTable("task_templates", {
	id: int().autoincrement().primaryKey(),
	title: varchar({ length: 256 }).notNull(),
	description: text(),
	cityProjectId: int(),
	shift: varchar({ length: 8 }).default('any').notNull(),
	weekdaysMask: int().default(127).notNull(),
	dueHour: int(),
	priority: varchar({ length: 16 }).default('medium').notNull(),
	assigneeRole: varchar({ length: 32 }),
	assigneeEmployeeIds: text(),
	active: tinyint().default(1).notNull(),
	// 0376 — "Eliminar" arquiva o modelo (e desliga-o).
	archivedAt: timestamp({ mode: 'string' }),
	archivedById: int(),
	createdById: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
});

// 0091 — comentários por tarefa
export const taskComments = mysqlTable("task_comments", {
	id: int().autoincrement().primaryKey(),
	taskId: int().notNull(),
	userId: int().notNull(),
	body: text().notNull(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
});

export const timeRecords = mysqlTable("time_records", {
	id: int().autoincrement().primaryKey(),
	employeeId: int().notNull(),
	type: mysqlEnum(['check_in','check_out']).notNull(),
	recordedAt: timestamp({ mode: 'string' }).notNull(),
	photoUrl: text(),
	photoKey: varchar({ length: 512 }),
	latitude: decimal({ precision: 10, scale: 7 }),
	longitude: decimal({ precision: 10, scale: 7 }),
	locationName: varchar({ length: 256 }),
	// 0555 — terminal no ponto (aeroporto), shared/pontoTerminal.ts:
	// atAirport 1/0/NULL (GPS no aeroporto da cidade do extra); terminalStatus
	// na entrada "start", na saída "auto" | "pending" | "partial" | "confirmed" | "rejected"
	atAirport: tinyint(),
	terminalStatus: varchar({ length: 16 }),
	// 0575 — "partial": o terminal conta até à última recolha/entrega do extra
	// na Multipark dentro do troço (UTC); o resto da saída é hora normal
	terminalUntil: datetime({ mode: 'string' }),
	terminalReviewedById: int(),
	terminalReviewedAt: timestamp({ mode: 'string' }),
	terminalNote: varchar({ length: 255 }),
	hoursWorked: decimal({ precision: 6, scale: 2 }),
	notes: text(),
	// Snapshot do Zello preenchido automaticamente no check-out (km/velocidades
	// do turno + tempo com o Zello desligado durante o turno)
	zelloKm: decimal({ precision: 10, scale: 2 }),
	zelloAvgSpeed: decimal({ precision: 6, scale: 2 }),
	zelloMaxSpeed: decimal({ precision: 6, scale: 2 }),
	zelloOfflineMinutes: int(),
	zelloOnlineMinutes: int(),
	// 0064 — revisão do ponto: suspeitos não pagam até serem aprovados
	reviewStatus: mysqlEnum(['ok','suspicious','approved','rejected']).default('ok').notNull(),
	reviewedById: int(),
	reviewedAt: timestamp({ mode: 'string' }),
	reviewNote: varchar({ length: 255 }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	// 0820 (plano 63) — rasto da picagem, só informação (nenhuma conta de horas o lê):
	// o modo do ponto nesse dia, de onde veio a selfie (camera | file), a idade do
	// ficheiro (s), a imprecisão do GPS (m) e a conta que picou.
	pontoMode: varchar({ length: 12 }),
	photoSource: varchar({ length: 8 }),
	photoFileAgeS: int(),
	gpsAccuracyM: int(),
	createdByUserId: int(),
});

// ─── Terminal pelo perfil (0625, plano 56 B; shared/terminalSession.ts) ──────
// Uma linha por estadia no terminal. `activeCityKey`/`activeEmployeeId` só
// estão preenchidos com a sessão aberta e são UNIQUE: 1 por cidade, 1 por
// pessoa (a BD recusa a segunda). Fechar = pô-los a NULL; nada se apaga.
// Instantes em UTC ("YYYY-MM-DD HH:MM:SS").
export const terminalSessions = mysqlTable("terminal_sessions", {
	id: int().autoincrement().primaryKey(),
	employeeId: int().notNull(),
	userId: int(),
	cityKey: varchar({ length: 8 }).notNull(), // lisbon | porto | faro
	startedAt: datetime({ mode: 'string' }).notNull(),
	startLat: decimal({ precision: 10, scale: 7 }),
	startLng: decimal({ precision: 10, scale: 7 }),
	startAccuracy: int(),
	startSource: mysqlEnum(['button','checkin','handover','tl','takeover','reopen']).notNull(),
	startedByUserId: int(),
	endedAt: datetime({ mode: 'string' }),
	endReason: mysqlEnum(['button','handover','tl','checkout','no_answer','stale_checkout']),
	endedByUserId: int(),
	endLat: decimal({ precision: 10, scale: 7 }),
	endLng: decimal({ precision: 10, scale: 7 }),
	endNote: varchar({ length: 255 }),
	// B2: GPS de 5 em 5 min e "Ainda estás no terminal?"
	lastInsideAt: datetime({ mode: 'string' }),
	outsideSince: datetime({ mode: 'string' }),
	outsideCount: int().default(0).notNull(),
	askedAt: datetime({ mode: 'string' }),
	stillHereAt: datetime({ mode: 'string' }),
	// Horas que contam: até quando e porquê
	countedUntil: datetime({ mode: 'string' }),
	countedBasis: mysqlEnum(['gps_close','last_gps','last_service','confirmed','pending','rejected']),
	// Nível +1 no pagamento: só extras
	payUplift: tinyint().default(0).notNull(),
	note: varchar({ length: 255 }),
	timeRecordId: int(),
	activeCityKey: varchar({ length: 8 }),
	activeEmployeeId: int(),
	// 0640 (B2): última leitura do Zello usada (instante, estado, distância) e
	// quando se olhou; reabrir sem buraco; início do que conta (reabertura/RH);
	// decisão do RH (quem, quando, motivo) e o resultado automático de antes.
	lastFixAt: datetime({ mode: 'string' }),
	lastFixState: varchar({ length: 8 }), // inside | outside | no_gps
	lastFixDistanceM: int(),
	lastCheckAt: datetime({ mode: 'string' }),
	countedFrom: datetime({ mode: 'string' }),
	prevSessionId: int(),
	reviewedByUserId: int(),
	reviewedAt: datetime({ mode: 'string' }),
	reviewNote: varchar({ length: 255 }),
	autoCountedUntil: datetime({ mode: 'string' }),
	autoCountedBasis: varchar({ length: 16 }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_terminal_sessions_active_city").on(table.activeCityKey),
	uniqueIndex("uq_terminal_sessions_active_employee").on(table.activeEmployeeId),
	index("idx_terminal_sessions_employee").on(table.employeeId, table.startedAt),
	index("idx_terminal_sessions_city").on(table.cityKey, table.startedAt),
]);

/** 0625 — "Pedir ao João para passar": pendente até Passar / Ainda estou (ou caducar). */
export const terminalHandoverRequests = mysqlTable("terminal_handover_requests", {
	id: int().autoincrement().primaryKey(),
	sessionId: int().notNull(),
	cityKey: varchar({ length: 8 }).notNull(),
	holderEmployeeId: int().notNull(),
	requesterEmployeeId: int().notNull(),
	requesterUserId: int(),
	requestedAt: datetime({ mode: 'string' }).notNull(),
	reqLat: decimal({ precision: 10, scale: 7 }),
	reqLng: decimal({ precision: 10, scale: 7 }),
	reqAccuracy: int(),
	status: mysqlEnum(['pending','passed','declined','expired','cancelled']).default('pending').notNull(),
	answeredAt: datetime({ mode: 'string' }),
	answeredByUserId: int(),
	newSessionId: int(),
	note: varchar({ length: 255 }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	index("idx_terminal_handover_session").on(table.sessionId, table.status),
	index("idx_terminal_handover_requester").on(table.requesterEmployeeId, table.requestedAt),
]);

// ─── Fecho mensal de ordenados (0064): apuramento → aprovado → pago ───────────
// Cada fecho é uma VERSÃO imutável do cálculo (linhas em JSON). O cálculo ao
// vivo continua a existir como "apuramento provisório".
export const payrollRuns = mysqlTable("payroll_runs", {
	id: int().autoincrement().primaryKey(),
	year: int().notNull(),
	month: int().notNull(),
	version: int().default(1).notNull(),
	status: mysqlEnum(['draft','approved','paid','void']).default('draft').notNull(),
	employeesCount: int().default(0).notNull(),
	totalGross: decimal({ precision: 12, scale: 2 }).default('0').notNull(),
	totalNetEstimate: decimal({ precision: 12, scale: 2 }).default('0').notNull(),
	warningsCount: int().default(0).notNull(),
	notes: text(),
	createdById: int(),
	approvedById: int(),
	approvedAt: timestamp({ mode: 'string' }),
	paidById: int(),
	paidAt: timestamp({ mode: 'string' }),
	paymentRef: varchar({ length: 128 }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	uniqueIndex("uq_payroll_runs_month_version").on(table.year, table.month, table.version),
]);

export const payrollRunLines = mysqlTable("payroll_run_lines", {
	id: int().autoincrement().primaryKey(),
	runId: int().notNull(),
	employeeId: int().notNull(),
	fullName: varchar({ length: 256 }),
	isExtra: tinyint().default(0).notNull(),
	totalHours: decimal({ precision: 8, scale: 2 }).default('0').notNull(),
	totalPayment: decimal({ precision: 12, scale: 2 }).default('0').notNull(),
	netEstimate: decimal({ precision: 12, scale: 2 }).default('0').notNull(),
	snapshot: text().notNull(),                       // JSON do cálculo completo
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	index("idx_payroll_run_lines_run").on(table.runId),
	uniqueIndex("uq_payroll_run_lines_emp").on(table.runId, table.employeeId),
]);

export const trainingCategories = mysqlTable("training_categories", {
	id: int().autoincrement().primaryKey(),
	name: varchar({ length: 255 }).notNull(),
	description: text(),
	icon: varchar({ length: 50 }),
	sortOrder: int().default(0),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
});

export const trainingManuals = mysqlTable("training_manuals", {
	id: int().autoincrement().primaryKey(),
	categoryId: int(),
	title: varchar({ length: 255 }).notNull(),
	content: text().notNull(),
	type: varchar({ length: 32 }).default('manual').notNull(), // manual|update|news|procedure|link
	published: tinyint().default(1),
	createdBy: int(),
	// 0385 — arquivado em vez de apagado (deixa de contar nos percursos).
	archivedAt: timestamp({ mode: 'string' }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
	fileUrl: text(),
	fileKey: text(),
	fileName: varchar({ length: 255 }),
	fileMimeType: varchar({ length: 100 }),
	careerLevel: varchar({ length: 32 }), // módulo de um nível de carreira (opcional)
	// 0660 — área (multipark|dashboard|operacional|comunicacao) e subsecção; NULL = proposta pelas regras.
	area: varchar({ length: 24 }),
	subarea: varchar({ length: 80 }),
});

export const trainingVideos = mysqlTable("training_videos", {
	id: int().autoincrement().primaryKey(),
	categoryId: int().notNull(),
	title: varchar({ length: 255 }).notNull(),
	description: text(),
	videoUrl: text().notNull(),
	thumbnailUrl: text(),
	durationMinutes: int(),
	careerLevel: varchar({ length: 32 }), // módulo de um nível de carreira (opcional)
	sortOrder: int().default(0),
	createdBy: int(),
	// 0385 — arquivado em vez de apagado (deixa de contar nos percursos).
	archivedAt: timestamp({ mode: 'string' }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
	// 0660 — área e subsecção (como nos manuais).
	area: varchar({ length: 24 }),
	subarea: varchar({ length: 80 }),
});

// ─── Formação: percursos obrigatórios (migration 0090) ───────────────────────
export const trainingPaths = mysqlTable("training_paths", {
	id: int().autoincrement().primaryKey(),
	name: varchar({ length: 255 }).notNull(),
	description: text(),
	targetRole: varchar({ length: 32 }), // extra | condutor | terminal | front | …
	city: varchar({ length: 16 }), // lisbon | porto | faro | null = todas
	active: tinyint().default(1).notNull(),
	isDefaultOnboarding: tinyint().default(0).notNull(),
	blocksEscala: tinyint().default(1).notNull(),
	dueDays: int().default(7).notNull(),
	// 0385 — "Apagar" arquiva (e desliga) o percurso.
	archivedAt: timestamp({ mode: 'string' }),
	createdById: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
});

export const trainingPathItems = mysqlTable("training_path_items", {
	id: int().autoincrement().primaryKey(),
	pathId: int().notNull(),
	itemType: varchar({ length: 16 }).notNull(), // video | manual | exam | quiz
	itemId: int().notNull(), // quiz: categoria (0 = geral)
	sortOrder: int().default(0).notNull(),
	required: tinyint().default(1).notNull(),
},
(table) => [index("training_path_items_path_idx").on(table.pathId)]);

export const trainingAssignments = mysqlTable("training_assignments", {
	id: int().autoincrement().primaryKey(),
	employeeId: int().notNull(),
	pathId: int().notNull(),
	status: varchar({ length: 16 }).default('assigned').notNull(), // assigned | in_progress | completed | overdue
	dueAt: datetime({ mode: 'string' }),
	assignedAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	completedAt: datetime({ mode: 'string' }),
	assignedById: int(),
	source: varchar({ length: 32 }),
	lastReminderAt: datetime({ mode: 'string' }),
	escalatedAt: datetime({ mode: 'string' }),
	// 0385 — "Remover atribuição" marca em vez de apagar (fica o rasto).
	removedAt: timestamp({ mode: 'string' }),
	removedById: int(),
},
(table) => [
	uniqueIndex("training_assignments_emp_path").on(table.employeeId, table.pathId),
	index("training_assignments_status_idx").on(table.status),
]);

export const trainingProgress = mysqlTable("training_progress", {
	id: int().autoincrement().primaryKey(),
	employeeId: int().notNull(),
	itemType: varchar({ length: 16 }).notNull(),
	itemId: int().notNull(),
	viewedAt: datetime({ mode: 'string' }),
	completedAt: datetime({ mode: 'string' }),
	seconds: int().default(0).notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [uniqueIndex("training_progress_unique").on(table.employeeId, table.itemType, table.itemId)]);

export const trainingAttemptSessions = mysqlTable("training_attempt_sessions", {
	id: int().autoincrement().primaryKey(),
	employeeId: int().notNull(),
	kind: varchar({ length: 8 }).notNull(), // quiz | exam
	examId: int(),
	categoryId: int(),
	questionIds: text().notNull(), // JSON: ids servidos nesta tentativa
	startedAt: datetime({ mode: 'string' }).notNull(),
	deadlineAt: datetime({ mode: 'string' }),
	submittedAt: datetime({ mode: 'string' }),
	resultId: int(),
	score: int(),
	passed: tinyint(),
	// 0660 — 'ai' = perguntas feitas pela IA para esta tentativa (training_quiz_ai_questions);
	// NULL/'bank' = lista fixa; 'void' = reserva anulada (não conta no limite do dia).
	// Tema pedido e respostas dadas (JSON, para rever).
	source: varchar({ length: 8 }),
	topic: varchar({ length: 160 }),
	answersJson: text(),
},
(table) => [index("training_attempt_sessions_emp_idx").on(table.employeeId, table.kind, table.startedAt)]);

// 0660 — perguntas que a IA fez para uma tentativa de quiz (a resposta certa
// fica só no servidor). Só acréscimo.
export const trainingQuizAiQuestions = mysqlTable("training_quiz_ai_questions", {
	id: int().autoincrement().primaryKey(),
	sessionId: int().notNull(),
	employeeId: int().notNull(),
	ord: int().default(0).notNull(),
	question: text().notNull(),
	optionA: text().notNull(),
	optionB: text().notNull(),
	optionC: text().notNull(),
	optionD: text().notNull(),
	correctOption: char({ length: 1 }).notNull(),
	explanation: text(),
	difficulty: varchar({ length: 8 }).default('medium').notNull(),
	points: int().default(10).notNull(),
	questionKey: varchar({ length: 190 }),
	sourceKbDocId: int(),
	sourceManualId: int(),
	sourceTitle: varchar({ length: 300 }),
	// 1 = pode ter saído de um documento restrito (papel/cidade): quem gere só a vê
	// se puder ver o documento; "Guardar nas fixas" pede confirmação.
	restricted: tinyint().default(0).notNull(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	index("idx_tqai_session").on(table.sessionId, table.ord),
	index("idx_tqai_employee").on(table.employeeId, table.createdAt),
]);

export const trainingPromotions = mysqlTable("training_promotions", {
	id: int().autoincrement().primaryKey(),
	employeeId: int().notNull(),
	examId: int().notNull(),
	attemptId: int(),
	level: varchar({ length: 32 }).notNull(),
	score: int(),
	status: varchar({ length: 16 }).default('pending').notNull(), // pending | approved | rejected
	requestedAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	decidedAt: datetime({ mode: 'string' }),
	decidedById: int(),
	note: varchar({ length: 500 }),
	certificateId: int(),
},
(table) => [index("training_promotions_status_idx").on(table.status)]);

export const trainingCertificates = mysqlTable("training_certificates", {
	id: int().autoincrement().primaryKey(),
	employeeId: int().notNull(),
	examId: int().notNull(),
	level: varchar({ length: 32 }).notNull(),
	issuedAt: datetime({ mode: 'string' }).notNull(),
	validUntil: date({ mode: 'string' }),
	fileKey: varchar({ length: 512 }),
	fileUrl: text(),
	promotionId: int(),
	recertAssignedAt: datetime({ mode: 'string' }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [index("training_certificates_emp_idx").on(table.employeeId)]);

export const users = mysqlTable("users", {
	id: int().autoincrement().primaryKey(),
	openId: varchar({ length: 64 }).notNull(),
	name: text(),
	email: varchar({ length: 320 }),
	loginMethod: varchar({ length: 64 }),
	role: mysqlEnum(['super_admin','admin','team_leader','backoffice','frontoffice','supervisor','condutor','extra','user']).default('user').notNull(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
	lastSignedIn: timestamp({ mode: 'string' }).defaultNow().notNull(),
	department: varchar({ length: 128 }),
	isActive: tinyint().default(1).notNull(),
	// 0071 — POR QUE RAZÃO está desativado. `deactivationReason` guarda o CÓDIGO
	// de shared/deactivationReasons.ts (nunca a etiqueta); o texto livre só
	// existe quando o código é `outro`. Reativar põe tudo a NULL — o histórico
	// completo fica em `activity_logs`.
	deactivationReason: varchar({ length: 48 }),
	deactivationReasonOther: varchar({ length: 200 }),
	deactivationNotes: text(),
	deactivatedAt: timestamp({ mode: 'string' }),
	deactivatedById: int(),
	// 0098 — versão da sessão: o cookie leva-a; subir invalida os cookies
	// antigos ("Terminar todas as sessões"). Cookies sem versão = 0.
	sessionVersion: int().default(0).notNull(),
	// 0098 — preferências de notificação ({ muted: string[] }).
	notificationPrefs: json(),
	// 0525 — caixa de email por onde a pessoa entra na Comunicação (chave ou "me"; NULL = automática).
	mailHomeBox: varchar({ length: 64 }),
	// 0620 — identificador da conta Google (sem "google_"); o login Google
	// procura por aqui primeiro, depois pelo openId e pelo email (plano 56).
	googleSub: varchar({ length: 64 }),
	// 0620 — a palavra-passe (passwordHash, passwordSetAt, passwordFailedDay,
	// passwordFailedCount, passwordLockedUntil) existe na tabela mas NÃO está
	// aqui de propósito: `select().from(users)` chega ao cliente (auth.me,
	// Utilizadores). Só server/loginStore.ts a lê e escreve, por SQL.
},
(table) => [
	uniqueIndex("users_openId_unique").on(table.openId),
	uniqueIndex("users_googleSub_unique").on(table.googleSub),
]);

// 0620 — pedidos de código de entrada (plano 56): o código só em HMAC, preso
// ao aparelho que o pediu (hash do cookie app_login_nonce). `deliveredTo` =
// contas a quem foi o código (TL/supervisor de serviço, ou RH/admins). Nada se apaga.
export const loginCodes = mysqlTable("login_codes", {
	id: int().autoincrement().primaryKey(),
	emailNorm: varchar({ length: 320 }).notNull(),
	userId: int(),
	employeeId: int(),
	codeHash: char({ length: 64 }).notNull(),
	deviceNonceHash: char({ length: 64 }).notNull(),
	deviceLabel: varchar({ length: 120 }),
	pdaId: int(),
	cityKey: varchar({ length: 16 }),
	deliveredTo: json(),
	deliveryMode: mysqlEnum(['duty','email']).default('duty').notNull(),
	expiresAt: datetime({ mode: 'string' }).notNull(),
	attempts: int().default(0).notNull(),
	usedAt: datetime({ mode: 'string' }),
	usedByUserId: int(),
	ipHash: varchar({ length: 32 }),
	createdAt: datetime({ mode: 'string' }).notNull(),
},
(table) => [
	index("idx_login_codes_device").on(table.emailNorm, table.deviceNonceHash, table.id),
	index("idx_login_codes_created").on(table.createdAt),
	index("idx_login_codes_user").on(table.usedByUserId, table.usedAt),
]);

export const vehicleMovements = mysqlTable("vehicle_movements", {
	id: int().autoincrement().primaryKey(),
	vehicleId: int().notNull(),
	employeeId: int().notNull(),
	movementType: mysqlEnum(['pickup','return']).notNull(),
	kmReading: int(),
	latitude: decimal({ precision: 10, scale: 7 }),
	longitude: decimal({ precision: 10, scale: 7 }),
	notes: text(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
});

export const vehicles = mysqlTable("vehicles", {
	id: int().autoincrement().primaryKey(),
	plate: varchar({ length: 20 }).notNull(),
	brand: varchar({ length: 100 }),
	model: varchar({ length: 100 }),
	year: int(),
	color: varchar({ length: 50 }),
	vehicleStatus: mysqlEnum(['active','maintenance','inactive']).default('active').notNull(),
	projectId: int(),
	notes: text(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	index("vehicles_plate_unique").on(table.plate),
]);

// ─── Inbound emails (leitura IMAP da reservas@ → roteamento para módulos) ────
export const inboundEmails = mysqlTable("inbound_emails", {
	id: int().autoincrement().primaryKey(),
	messageId: varchar({ length: 255 }).notNull(),         // Message-ID do email (dedup)
	alias: varchar({ length: 40 }).notNull(),              // criticas | reclamacoes | perdidos | recursos-humanos
	fromName: varchar({ length: 255 }),
	fromEmail: varchar({ length: 320 }),                   // remetente do cabeçalho (pode vir mascarado)
	clientName: varchar({ length: 255 }),                  // cliente real extraído do corpo
	clientEmail: varchar({ length: 320 }),
	clientPhone: varchar({ length: 50 }),
	vehiclePlate: varchar({ length: 20 }),
	bookingRef: varchar({ length: 100 }),
	subject: varchar({ length: 500 }),
	bodyText: text(),
	attachmentsJson: text(),                               // [{filename, contentType, size, url?}] — url presente desde que a ingestão guarda os ficheiros no storage (migration 0061)
	targetModule: varchar({ length: 40 }),                 // review | complaint | lostfound | rh
	targetId: int(),                                       // id do registo criado
	taskId: int(),                                         // tarefa criada (ex: RH → Kamila)
	gmThreadId: varchar({ length: 64 }),                   // X-GM-THRID (thread do Gmail) p/ agrupar respostas
	headerRefs: text(),                                    // In-Reply-To + References (message-ids) p/ threading
	notes: text(),                                         // notas internas do backoffice sobre o candidato/email (migration 0061)
	// 0510 (41d): recrutamento — NULL/'open' por tratar, 'done' pronta, 'trash' lixo (nada se apaga)
	recruitmentState: varchar({ length: 12 }),
	recruitmentStateAt: datetime({ mode: 'string' }),
	recruitmentStateById: int(),
	status: mysqlEnum(['processed', 'skipped', 'error', 'processing']).default('processed').notNull(), // processing = Message-ID reservado, reclamação a ser criada (migration 0085)
	errorMsg: varchar({ length: 500 }),
	receivedAt: timestamp({ mode: 'string' }),
	processedAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	uniqueIndex("inbound_emails_message_id_unique").on(table.messageId),
	index("inbound_emails_alias_idx").on(table.alias),
	index("inbound_emails_gm_thread_idx").on(table.gmThreadId),
	// 0630 (lote 57): emails de uma reclamação/perdido sem ler a tabela toda.
	index("idx_inbound_emails_target").on(table.targetModule, table.targetId),
]);

// ─── WhatsApp (integração Cloud API) ────────────────────────────────────────
// Conversa 1-a-1 com um contacto (chave = número E.164). lastInboundAt é a
// fonte de verdade da janela de 24h da Meta: se null ou > 24h atrás, a janela
// está fechada e só se pode enviar TEMPLATE (não texto livre).
export const whatsappConversations = mysqlTable("whatsapp_conversations", {
	id: int().autoincrement().primaryKey(),
	phoneE164: varchar({ length: 20 }).notNull(),
	employeeId: int(),
	lastInboundAt: timestamp({ mode: 'string' }),
	lastMessageAt: timestamp({ mode: 'string' }),
	unreadCount: int().default(0).notNull(),
	// Migração 0094 ─────────────────────────────────────────────────────────
	/** Pediu para não receber mensagens (STOP/PARAR…); "INICIAR" limpa. */
	optedOutAt: timestamp({ mode: 'string' }),
	/** Nome de perfil WhatsApp (contacts[].profile.name do webhook). */
	profileName: varchar({ length: 128 }),
	/** Resumo da última mensagem (lista do inbox sem ler as mensagens). */
	lastPreview: varchar({ length: 160 }),
	lastDirection: mysqlEnum(['in', 'out']),
	lastType: varchar({ length: 16 }),
	/** Cidade inferida pelo telefone de uma reserva (números sem ficha nem lead). */
	bookingProjectId: int(),
	bookingCheckedAt: timestamp({ mode: 'string' }),
	// Migração 0097 ─────────────────────────────────────────────────────────
	/** aberto/pendente/resolvido — nova mensagem recebida reabre (shared/whatsappConversation.ts). */
	status: mysqlEnum(['aberto', 'pendente', 'resolvido']).default('aberto').notNull(),
	/** Responsável pela conversa (users.id). */
	assignedUserId: int(),
	// D28 (0440): atribuída a um grupo de cidade (lisboa/porto/faro) em vez de uma pessoa.
	assignedCityKey: varchar({ length: 16 }),
	// 0450 (D34): caso criado a partir desta conversa (complaint | lost) e "Não é" à proposta.
	caseKind: varchar({ length: 16 }),
	caseId: int(),
	caseProposalDismissedAt: timestamp({ mode: 'string' }),
	// 0450 (D35): de onde veio o "não quer mensagens" — stop | promocoes (botão/texto) | meta (Parar promoções no WhatsApp).
	optOutSource: varchar({ length: 16 }),
	statusChangedAt: timestamp({ mode: 'string' }),
	resolvedAt: timestamp({ mode: 'string' }),
	/** 1.ª mensagem recebida ainda sem resposta nossa (SLA); null = respondida. */
	awaitingSince: timestamp({ mode: 'string' }),
	/** Aviso de SLA enviado (1× por período sem resposta). */
	slaAlertedAt: timestamp({ mode: 'string' }),
	/** Aviso de "janela a fechar" enviado (1× por mensagem recebida). */
	windowAlertedAt: timestamp({ mode: 'string' }),
	/** Ligação manual a uma reserva (multipark_bookings.id) / cliente (email). */
	linkedBookingId: int(),
	/** id da reserva na Multipark (migração 0250); linkedBookingId = cópia antiga */
	linkedBookingRef: varchar({ length: 128 }),
	linkedBookingLabel: varchar({ length: 255 }),
	linkedClientEmail: varchar({ length: 320 }),
	// Migração 0123 — triagem da IA (etiquetas do inbox + debounce por conversa)
	aiIntent: varchar({ length: 24 }),
	aiUrgency: varchar({ length: 10 }),
	aiTriagedAt: timestamp({ mode: 'string' }),
	aiTriageDueAt: timestamp({ mode: 'string' }),
	// Migração 0315 — falhas seguidas da triagem (à 3.ª desiste até chegar mensagem nova)
	aiTriageFails: int().default(0).notNull(),
	// 0365 (17f): caixa por tema (mail_mailboxes.mailboxKey; null = Geral) e quem a escolheu (rule | ai | manual).
	boxKey: varchar({ length: 40 }),
	boxSource: varchar({ length: 8 }),
	// 0375: 131026 seguidos (entregue/lida repõe a 0) e "sem WhatsApp" ao 2.º —
	// sem templates até a pessoa escrever (server/whatsappFailurePolicy.ts).
	undeliverableCount: int().default(0).notNull(),
	unreachableAt: timestamp({ mode: 'string' }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("whatsapp_conversations_phone_unique").on(table.phoneE164),
	index("idx_whatsapp_conversations_status").on(table.status, table.awaitingSince),
	index("idx_whatsapp_conversations_assigned").on(table.assignedUserId),
	index("idx_whatsapp_conversations_employee").on(table.employeeId),
	index("idx_whatsapp_conversations_last_message").on(table.lastMessageAt),
	index("idx_whatsapp_conversations_ai_due").on(table.aiTriageDueAt),
]);

// Mensagem individual (entrada ou saída). waMessageId (id da Meta) é único
// quando presente → serve de dedup do webhook e de correlação dos updates de
// status (sent/delivered/read/failed). MySQL permite múltiplos NULL num UNIQUE,
// por isso mensagens ainda-sem-id não colidem.
export const whatsappMessages = mysqlTable("whatsapp_messages", {
	id: int().autoincrement().primaryKey(),
	conversationId: int().notNull(),
	direction: mysqlEnum(['in', 'out']).notNull(),
	waMessageId: varchar({ length: 128 }),
	// image/audio/document/video acrescentados na 0094; linhas antigas de media
	// continuam 'text' com `mediaType` preenchido (a leitura aceita as duas).
	type: mysqlEnum(['text', 'template', 'image', 'audio', 'document', 'video']).notNull(),
	body: text(),
	templateName: varchar({ length: 128 }),
	// 0550 — cidade do registo de templates dos motoristas (LISBOA/PORTO). NULL = fora do registo.
	city: varchar({ length: 16 }),
	// Media recebida (imagem/áudio enviados pela pessoa) — migração 0065.
	// `mediaId` é o id da Meta (permite re-tentar o download); `mediaUrl`/`mediaKey`
	// apontam para o storage da app (server/storage.ts).
	mediaType: mysqlEnum(['image', 'audio', 'video', 'document', 'sticker']),
	mediaId: varchar({ length: 128 }),
	mediaMime: varchar({ length: 128 }),
	mediaUrl: text(),
	mediaKey: varchar({ length: 512 }),
	/** Tentativas de download da media falhadas (retry no cron horário, 0094). */
	mediaAttempts: int().default(0).notNull(),
	/** phone_number_id da Meta que recebeu a mensagem (metadata do webhook, 0094). */
	phoneNumberId: varchar({ length: 32 }),
	// 'unknown' (0350): a Meta não respondeu e não se sabe se saiu — reenviar pede confirmação.
	// 'accepted' (0445, D33): a Meta aceitou o pedido; só o webhook 'sent' faz "Enviado".
	status: mysqlEnum(['pending', 'sent', 'delivered', 'read', 'failed', 'unknown', 'accepted']).default('pending').notNull(),
	errorDetail: text(),
	sentById: int(),
	broadcastId: int(),
	/** Código único do envio feito por uma pessoa (0350): repetir o pedido não reenvia. */
	clientRequestId: varchar({ length: 64 }),
	// 0375 — falhas de entrega 131026 / 131049 (server/whatsappFailurePolicy.ts).
	/** Língua e categoria (UTILITY/MARKETING…) do template enviado. */
	language: varchar({ length: 16 }),
	category: varchar({ length: 16 }),
	/** Erro da Meta estruturado (o `errorDetail` continua a ser o texto para o ecrã). */
	errorCode: int(),
	errorTitle: varchar({ length: 255 }),
	/** JSON do envio de equipa (components sem o token do formulário) para a nova tentativa. */
	sendPayload: text(),
	/** Nova tentativa após 131049: scheduled → done | skipped. */
	retryState: varchar({ length: 16 }),
	retryAt: timestamp({ mode: 'string' }),
	/** Esta linha é a nova tentativa da mensagem `retryOfId`. */
	retryOfId: int(),
	/** Alternativa por email (corre uma só vez) e o resultado. */
	fallbackAt: timestamp({ mode: 'string' }),
	fallbackResult: varchar({ length: 32 }),
	waTimestamp: timestamp({ mode: 'string' }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("whatsapp_messages_wa_message_id_unique").on(table.waMessageId),
	uniqueIndex("uq_whatsapp_messages_client_request").on(table.clientRequestId),
	index("idx_whatsapp_messages_conversation").on(table.conversationId),
	index("idx_whatsapp_messages_broadcast").on(table.broadcastId),
	index("idx_whatsapp_messages_status").on(table.status),
	index("idx_whatsapp_messages_retry").on(table.retryState, table.retryAt),
]);

// Status de entrega que chegou ANTES de a linha outbound existir (a Meta pode
// mandar o 'failed' antes de o envio gravar a mensagem). Reconciliado quando o
// envio grava a linha com esse waMessageId; limpo pelo cron ao fim de 7 dias.
// Respostas rápidas do inbox de WhatsApp (migração 0097). `{{nome}}` no texto
// é trocado pelo primeiro nome do contacto ao inserir no composer.
export const whatsappQuickReplies = mysqlTable("whatsapp_quick_replies", {
	id: int().autoincrement().primaryKey(),
	title: varchar({ length: 80 }).notNull(),
	body: text().notNull(),
	// D29 (0440): cidade da resposta (lisboa/porto/faro); NULL = nacional.
	cityKey: varchar({ length: 16 }),
	createdById: int(),
	// "Apagar" arquiva (0350): sai do menu, a linha fica.
	archivedAt: timestamp({ mode: 'string' }),
	archivedById: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
});

export const whatsappPendingStatuses = mysqlTable("whatsapp_pending_statuses", {
	waMessageId: varchar({ length: 128 }).notNull().primaryKey(),
	status: mysqlEnum(['sent', 'delivered', 'read', 'failed']).notNull(),
	errorDetail: text(),
	// 0375: o erro estruturado e a categoria também esperam pela linha.
	errorCode: int(),
	errorTitle: varchar({ length: 255 }),
	category: varchar({ length: 16 }),
	receivedAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
});

// Envio em massa de um template a N destinatários (agrupa as whatsapp_messages
// resultantes via broadcastId). Contadores para o resumo no backoffice.
export const whatsappBroadcasts = mysqlTable("whatsapp_broadcasts", {
	id: int().autoincrement().primaryKey(),
	templateName: varchar({ length: 128 }).notNull(),
	// 0550 — cidade e língua do template; um lote com várias cidades gera uma difusão por cidade.
	city: varchar({ length: 16 }),
	languageCode: varchar({ length: 16 }),
	note: text(),
	createdById: int(),
	weekStart: date({ mode: 'string' }),
	totalCount: int().default(0).notNull(),
	sentCount: int().default(0).notNull(),
	failedCount: int().default(0).notNull(),
	// JSON array dos employeeId que falharam por número inválido/ausente — para
	// depois listar "extras com número inválido" e corrigir na origem.
	invalidEmployeeIds: text(),
	/** Código único do envio em massa (0355): carregar outra vez retoma, não duplica. */
	sendKey: varchar({ length: 40 }).unique('uq_whatsapp_broadcasts_send_key'),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
});

// ─── Chamadas de voz do WhatsApp (migração 0185) ───────────────────────────
// Uma chamada da WhatsApp Business Calling API (id `wacid.…` da Meta único →
// dedup dos retries do webhook). `sdpOffer`/`sdpAnswer` são de vida curta:
// limpos ao atender/terminar (server/whatsappCalls.ts).
export const whatsappCalls = mysqlTable("whatsapp_calls", {
	id: int().autoincrement().primaryKey(),
	callId: varchar({ length: 160 }).notNull(),
	conversationId: int(),
	phoneE164: varchar({ length: 20 }).notNull(),
	direction: mysqlEnum(['in', 'out']).notNull(),
	/** ringing/answering/dialing/connected/ended/missed/rejected/failed (shared/whatsappCalls.ts). */
	status: varchar({ length: 16 }).default('ringing').notNull(),
	sdpOffer: mediumtext(),
	sdpAnswer: mediumtext(),
	/** Cidade da conversa (ficha → lead → reserva), no momento da chamada. */
	projectId: int(),
	startedAt: datetime({ mode: 'string' }).notNull(),
	answeredAt: datetime({ mode: 'string' }),
	endedAt: datetime({ mode: 'string' }),
	durationSec: int(),
	answeredByUserId: int(),
	startedByUserId: int(),
	/** Chamada recebida que ninguém atendeu. */
	missed: tinyint().default(0).notNull(),
	missedNotifiedAt: datetime({ mode: 'string' }),
	/** "Por devolver" resolvido (chamada devolvida ou marcada à mão). */
	callbackDoneAt: datetime({ mode: 'string' }),
	callbackByUserId: int(),
	metaStatus: varchar({ length: 32 }),
	endReason: varchar({ length: 200 }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_whatsapp_calls_call_id").on(table.callId),
	index("idx_whatsapp_calls_status").on(table.status, table.startedAt),
	index("idx_whatsapp_calls_conversation").on(table.conversationId, table.startedAt),
	index("idx_whatsapp_calls_callback").on(table.direction, table.callbackDoneAt, table.startedAt),
]);

// Autorização do cliente para a empresa lhe ligar (call_permission_request).
export const whatsappCallPermissions = mysqlTable("whatsapp_call_permissions", {
	phoneE164: varchar({ length: 20 }).notNull().primaryKey(),
	/** none/requested/temporary/permanent/rejected */
	status: varchar({ length: 16 }).default('none').notNull(),
	expiresAt: datetime({ mode: 'string' }),
	isPermanent: tinyint().default(0).notNull(),
	lastRequestAt: datetime({ mode: 'string' }),
	/** JSON: datas dos pedidos dos últimos 7 dias (limites da Meta). */
	requestTimes: varchar({ length: 400 }),
	respondedAt: datetime({ mode: 'string' }),
	requestedByUserId: int(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
});

// Subscrições de push do browser (Web Push) — aviso de chamada do WhatsApp a
// tocar com o separador em segundo plano. Uma linha por browser (migração 0330).
export const webPushSubscriptions = mysqlTable("web_push_subscriptions", {
	id: int().autoincrement().notNull().primaryKey(),
	userId: int().notNull(),
	/** SHA-256 (hex) do endpoint: chave única (o URL pode ser longo). */
	endpointHash: char({ length: 64 }).notNull(),
	endpoint: text().notNull(),
	p256dh: varchar({ length: 255 }).notNull(),
	auth: varchar({ length: 64 }).notNull(),
	userAgent: varchar({ length: 255 }),
	lastSuccessAt: datetime({ mode: 'string' }),
	lastFailureAt: datetime({ mode: 'string' }),
	// Plano 56 A2 (migração 0635): subscrição de um PDA — é de quem tem a
	// sessão nesse PDA (muda de dono em cada entrada) e fica desligada quando a
	// sessão acaba (`disabledAt`). No PDA o aviso diz só "Tens um aviso".
	pdaId: int(),
	disabledAt: datetime({ mode: 'string' }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_web_push_endpoint").on(table.endpointHash),
	index("idx_web_push_user").on(table.userId),
	index("idx_web_push_pda").on(table.pdaId),
]);

// ─── Leads de extras (2026-09-17) ───────────────────────────────────────────
// Contactos que AINDA não são extras mas estão a ser recrutados. Vivem fora de
// `employees` de propósito: uma ficha só nasce quando a pessoa aceita (aí o
// lead passa a `converted` e aponta para o employeeId). O contacto por WhatsApp
// usa o template `seja_motorista` (sem parâmetros) e fica no inbox como conversa
// SEM ficha; `phoneE164` é a chave que liga o lead a essa conversa.
export const extraLeads = mysqlTable("extra_leads", {
	id: int().autoincrement().primaryKey(),
	fullName: varchar({ length: 256 }).notNull(),
	/** Como foi escrito (normalizado à entrada por normalizePhoneForStorage). */
	phone: varchar({ length: 32 }),
	/** E.164 — chave de envio e de ligação à conversa do inbox. */
	phoneE164: varchar({ length: 20 }),
	email: varchar({ length: 320 }),
	// 'replied' acrescentado no FIM do enum (migração 0084 — alteração instantânea).
	status: mysqlEnum(['new','contacted','converted','declined','replied']).default('new').notNull(),
	notes: varchar({ length: 512 }),
	/** manual | site (candidatura Be a Driver) | email (recursos-humanos@). */
	source: varchar({ length: 64 }).default('manual').notNull(),
	/** Origem concreta: "application:123" / "email:456" (UNIQUE, migração 0084). */
	sourceRef: varchar({ length: 64 }),
	/** Última mensagem WhatsApp RECEBIDA deste número (migração 0084). */
	lastInboundAt: datetime({ mode: 'string' }),
	/** 1.º template enviado com sucesso (métrica do funil). */
	firstContactedAt: datetime({ mode: 'string' }),
	convertedAt: datetime({ mode: 'string' }),
	/** Resposta automática com o link da candidatura já enviada (no máximo 1×). */
	autoRepliedAt: datetime({ mode: 'string' }),
	/** Pediu para não receber WhatsApp (STOP/PARAR…) — migração 0094. */
	optedOutAt: datetime({ mode: 'string' }),
	/** Nº de templates ENVIADOS com sucesso a este lead. */
	contactCount: int().default(0).notNull(),
	lastContactedAt: timestamp({ mode: 'string' }),
	/** Preenchido quando o lead vira extra (ficha criada). */
	employeeId: int(),
	/** Centro de custos (cidade) do lead — migração 0077; NULL = visível a todos. */
	projectId: int(),
	// 0380 — "Apagar" arquiva (sai da lista, do funil, dos envios e dos lembretes; pode ser reposto).
	archivedAt: timestamp({ mode: 'string' }),
	archivedById: int(),
	// 0460 (D39): lido pela IA nos anexos do email do RH (só campos vazios). NIF/BI-CC/carta só o RH vê.
	nif: varchar({ length: 16 }),
	idDocNumber: varchar({ length: 32 }),
	drivingLicenseNumber: varchar({ length: 32 }),
	/** 0530: data de emissão da carta declarada na candidatura (passa para a ficha ao converter). */
	drivingLicenseIssuedAt: date({ mode: 'string' }),
	/** Resumo do CV para quem entrevista. */
	aiSummary: text(),
	aiReadAt: timestamp({ mode: 'string' }),
	createdById: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	index("idx_extra_leads_status").on(table.status),
	index("idx_extra_leads_phone").on(table.phoneE164),
	index("idx_extra_leads_email").on(table.email),
	index("idx_extra_leads_project").on(table.projectId),
	uniqueIndex("uq_extra_leads_source_ref").on(table.sourceRef),
]);

// Candidaturas/emails já processados pela importação para leads (migração 0084):
// um lead apagado pelo backoffice não volta a ser criado pela mesma origem.
export const extraLeadSources = mysqlTable("extra_lead_sources", {
	sourceRef: varchar({ length: 64 }).primaryKey(),
	leadId: int(),
	/** created | merged | employee | invalid */
	outcome: varchar({ length: 16 }).notNull(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
});

// D39 (0460): cada anexo de um email do RH lido pela IA (uma linha por anexo; nunca se repete).
export const rhAttachmentReads = mysqlTable("rh_attachment_reads", {
	id: int().autoincrement().primaryKey(),
	inboundEmailId: int().notNull(),
	attachmentIndex: int().notNull(),
	filename: varchar({ length: 255 }),
	leadId: int(),
	/** done | failed | skipped */
	status: varchar({ length: 16 }).notNull(),
	reason: varchar({ length: 255 }),
	/** cv | id_card | residence_permit | driving_license | other */
	docKind: varchar({ length: 24 }),
	/** O que a IA leu (JSON) — só o RH vê. */
	extractedJson: text(),
	summary: text(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	uniqueIndex("uq_rh_attachment_reads").on(table.inboundEmailId, table.attachmentIndex),
	index("idx_rh_attachment_reads_lead").on(table.leadId),
]);

// ─── Tokens do formulário externo de disponibilidades (Fase 4) ──────────────
// Single-use: cada token é assinado (JWT) com um `jti` que também vive aqui.
// A submissão consome-o (usedAt) via UPDATE ... WHERE usedAt IS NULL.
export const availabilityFormTokens = mysqlTable("availability_form_tokens", {
	id: int().autoincrement().primaryKey(),
	jti: varchar({ length: 64 }).notNull(),
	employeeId: int().notNull(),
	weekStart: varchar({ length: 10 }).notNull(),
	expiresAt: timestamp({ mode: 'string' }).notNull(),
	usedAt: timestamp({ mode: 'string' }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	uniqueIndex("availability_form_tokens_jti_unique").on(table.jti),
	index("idx_availability_form_tokens_employee").on(table.employeeId),
]);

// ─── Select & Insert type aliases ───────────────────────────────────────────
export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;
export type InsertExpense = typeof expenses.$inferInsert;
export type InsertExpenseCategory = typeof expenseCategories.$inferInsert;
export type InsertExpensePayment = typeof expensePayments.$inferInsert;
export type InsertExpenseBudget = typeof expenseBudgets.$inferInsert;
export type InsertExpenseEvent = typeof expenseEvents.$inferInsert;
export type InsertFinanceAccount = typeof financeAccounts.$inferInsert;
export type InsertFinanceImportBatch = typeof financeImportBatches.$inferInsert;
export type InsertProject = typeof projects.$inferInsert;
export type InsertProjectEmployee = typeof projectEmployees.$inferInsert;
export type InsertTask = typeof tasks.$inferInsert;
export type InsertActivityLog = typeof activityLogs.$inferInsert;
export type InsertCampaign = typeof campaigns.$inferInsert;
export type InsertCampaignDailyStat = typeof campaignDailyStats.$inferInsert;
export type InsertMarketingExpense = typeof marketingExpenses.$inferInsert;
export type InsertVehicle = typeof vehicles.$inferInsert;
export type InsertVehicleMovement = typeof vehicleMovements.$inferInsert;
export type InsertSpeedAlert = typeof speedAlerts.$inferInsert;
export type InsertRadioTranscription = typeof radioTranscriptions.$inferInsert;
export type InsertApiKey = typeof apiKeys.$inferInsert;
export type InsertComplaint = typeof complaints.$inferInsert;
export type InsertComplaintMessage = typeof complaintMessages.$inferInsert;
export type InsertComplaintPhoto = typeof complaintPhotos.$inferInsert;
export type InsertGoogleReview = typeof googleReviews.$inferInsert;
export type InsertMultiparkBooking = typeof multiparkBookings.$inferInsert;
export type InsertMultiparkDailySnapshot = typeof multiparkDailySnapshots.$inferInsert;
export type InsertInviteToken = typeof inviteTokens.$inferInsert;
export type InsertPayslipHistory = typeof payslipHistory.$inferInsert;
export type InsertSpeedLimit = typeof speedLimits.$inferInsert;
export type InsertSpeedViolation = typeof speedViolations.$inferInsert;
export type InsertDailyDriverHistory = typeof dailyDriverHistory.$inferInsert;
export type InsertPda = typeof pdas.$inferInsert;
export type InsertPdaCheckin = typeof pdaCheckins.$inferInsert;
export type InsertGpsAlert = typeof gpsAlerts.$inferInsert;
export type InsertEmployee = typeof employees.$inferInsert;
export type InsertEmployeeDocument = typeof employeeDocuments.$inferInsert;
export type InsertSchedule = typeof schedules.$inferInsert;
export type InsertTimeRecord = typeof timeRecords.$inferInsert;
export type InsertExtraRate = typeof extraRates.$inferInsert;
export type LostFoundItem = typeof lostFoundItems.$inferSelect;
export type LostFoundPhoto = typeof lostFoundPhotos.$inferSelect;
export type LostFoundMessage = typeof lostFoundMessages.$inferSelect;
export type InboundEmail = typeof inboundEmails.$inferSelect;
export type InsertInboundEmail = typeof inboundEmails.$inferInsert;
export type WhatsappConversation = typeof whatsappConversations.$inferSelect;
export type InsertWhatsappConversation = typeof whatsappConversations.$inferInsert;
export type WhatsappMessage = typeof whatsappMessages.$inferSelect;
export type InsertWhatsappMessage = typeof whatsappMessages.$inferInsert;
export type WhatsappBroadcast = typeof whatsappBroadcasts.$inferSelect;
export type InsertWhatsappBroadcast = typeof whatsappBroadcasts.$inferInsert;
export type WhatsappCall = typeof whatsappCalls.$inferSelect;
export type AvailabilityFormToken = typeof availabilityFormTokens.$inferSelect;
export type InsertAvailabilityFormToken = typeof availabilityFormTokens.$inferInsert;
export type ShiftHandover = typeof shiftHandovers.$inferSelect;

// ─── Definições (0098) ────────────────────────────────────────────────────────
// Corridas dos crons /api/cron/* (GitHub Actions). ok NULL = a correr / sem resposta.
export const cronRuns = mysqlTable("cron_runs", {
	id: bigint({ mode: "number" }).autoincrement().primaryKey(),
	name: varchar({ length: 64 }).notNull(),
	startedAt: datetime({ mode: 'string', fsp: 3 }).notNull(),
	finishedAt: datetime({ mode: 'string', fsp: 3 }),
	ok: tinyint(),
	error: text(),
	durationMs: int(),
	httpStatus: int(),
	meta: varchar({ length: 255 }),
},
(table) => [
	index("idx_cron_runs_name_started").on(table.name, table.startedAt),
	index("idx_cron_runs_started").on(table.startedAt),
]);

// Agendador único /api/cron/tick (0190): estado, cursor, período feito e lease por trabalho.
export const cronJobState = mysqlTable("cron_job_state", {
	jobKey: varchar({ length: 64 }).primaryKey(),
	lastStartedAt: datetime({ mode: 'string', fsp: 3 }),
	lastFinishedAt: datetime({ mode: 'string', fsp: 3 }),
	lastOkAt: datetime({ mode: 'string', fsp: 3 }),
	lastStatus: varchar({ length: 16 }),
	lastError: varchar({ length: 1000 }),
	lastDurationMs: int(),
	resumeCursor: text(),
	periodKey: varchar({ length: 16 }),
	attempts: int().default(0).notNull(),
	leaseUntil: datetime({ mode: 'string', fsp: 3 }),
	leaseOwner: varchar({ length: 40 }),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
});

// Definições chave → valor JSON (inclui "flag.<NOME>" = sobreposição dos interruptores).
export const appSettings = mysqlTable("app_settings", {
	settingKey: varchar({ length: 100 }).primaryKey(),
	value: json().notNull(),
	updatedById: int(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
});

export const appSettingsAudit = mysqlTable("app_settings_audit", {
	id: bigint({ mode: "number" }).autoincrement().primaryKey(),
	settingKey: varchar({ length: 100 }).notNull(),
	oldValue: json(),
	newValue: json(),
	changedById: int(),
	changedAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	index("idx_app_settings_audit_key_changed").on(table.settingKey, table.changedAt),
	index("idx_app_settings_audit_changed").on(table.changedAt),
]);

// Permissões por utilizador (grant/deny além do papel) + overrides de módulo
// (`module.<id>`, migração 0100): scope/actions substituem o que o papel dá
// nesse módulo; expiresOn = último dia (Lisboa) em que vale.
export const userPermissions = mysqlTable("user_permissions", {
	userId: int().notNull(),
	permission: varchar({ length: 64 }).notNull(),
	mode: mysqlEnum(['grant','deny']).notNull(),
	grantedBy: int(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
	scope: varchar({ length: 16 }),
	actions: varchar({ length: 8 }),
	expiresOn: date({ mode: 'string' }),
	note: varchar({ length: 255 }),
	createdAt: timestamp({ mode: 'string' }).defaultNow(),
},
(table) => [
	primaryKey({ columns: [table.userId, table.permission] }),
	index("idx_user_permissions_permission").on(table.permission),
]);

export type UserPermission = typeof userPermissions.$inferSelect;

// ─── IA (0111) ────────────────────────────────────────────────────────────────
// Uma linha por chamada à IA — só metadados (nunca o prompt nem a resposta).
export const aiUsageLog = mysqlTable("ai_usage_log", {
	id: bigint({ mode: "number" }).autoincrement().primaryKey(),
	createdAt: datetime({ mode: 'string', fsp: 3 }).notNull(),
	feature: varchar({ length: 40 }).notNull(),
	tier: varchar({ length: 8 }).notNull(),
	provider: varchar({ length: 16 }).notNull(),
	model: varchar({ length: 80 }).notNull(),
	userId: int(),
	entity: varchar({ length: 40 }),
	entityId: int(),
	inputTokens: int().default(0).notNull(),
	outputTokens: int().default(0).notNull(),
	cachedTokens: int().default(0).notNull(),
	costEur: decimal({ precision: 12, scale: 6 }).default('0').notNull(),
	latencyMs: int().default(0).notNull(),
	status: varchar({ length: 16 }).notNull(),
	errorCode: varchar({ length: 40 }),
	// 0690 (plano MPV §8.3): finishReason da última resposta, voltas de
	// ferramentas, versão do chamador e chamada final sem ferramentas.
	finishReason: varchar({ length: 32 }),
	rounds: tinyint(),
	variant: varchar({ length: 16 }),
	forcedFinal: tinyint(),
},
(table) => [
	index("idx_ai_usage_created").on(table.createdAt),
	index("idx_ai_usage_feature_created").on(table.feature, table.createdAt),
	index("idx_ai_usage_feature_user_created").on(table.feature, table.userId, table.createdAt),
]);

// Mês (AAAA-MM) em que o orçamento da IA foi excedido — o aviso sai uma vez.
export const aiBudgetAlerts = mysqlTable("ai_budget_alerts", {
	month: char({ length: 7 }).primaryKey(),
	notifiedAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	spentEur: decimal({ precision: 12, scale: 4 }),
	budgetEur: decimal({ precision: 12, scale: 4 }),
});

// Limitador de pedidos (por utilizador/IP, por minuto/dia) — estado na BD (serverless).
export const aiRateLimits = mysqlTable("ai_rate_limits", {
	bucketKey: varchar({ length: 160 }).notNull(),
	windowStart: datetime({ mode: 'string' }).notNull(),
	hits: int().default(0).notNull(),
},
(table) => [
	primaryKey({ columns: [table.bucketKey, table.windowStart] }),
	index("idx_ai_rate_limits_window").on(table.windowStart),
]);

// Caches de contexto do Gemini (prefixo "system" longo e estável) partilhadas entre instâncias.
export const aiContextCaches = mysqlTable("ai_context_caches", {
	cacheKey: char({ length: 64 }).primaryKey(),
	provider: varchar({ length: 16 }).notNull(),
	model: varchar({ length: 80 }).notNull(),
	cacheName: varchar({ length: 255 }).notNull(),
	expiresAt: datetime({ mode: 'string' }).notNull(),
});

// ─── Tutor da Formação (0138) ─────────────────────────────────────────────────
// Histórico curto (30 dias) por formando e módulo; texto do formando sem dados pessoais.
export const trainingTutorMessages = mysqlTable("training_tutor_messages", {
	id: bigint({ mode: "number" }).autoincrement().primaryKey(),
	userId: int().notNull(),
	employeeId: int(),
	contextType: varchar({ length: 8 }).notNull(), // manual | video | path | quiz
	contextId: int().notNull(),
	role: varchar({ length: 10 }).notNull(), // user | assistant
	content: text().notNull(),
	outOfContent: tinyint().default(0).notNull(),
	createdAt: datetime({ mode: 'string' }).notNull(),
},
(table) => [
	index("idx_tt_messages_user_ctx").on(table.userId, table.contextType, table.contextId, table.createdAt),
	index("idx_tt_messages_created").on(table.createdAt),
]);

// Perguntas mais feitas por módulo (anónimo: sem userId) — para os formadores melhorarem os manuais.
export const trainingTutorQuestions = mysqlTable("training_tutor_questions", {
	id: int().autoincrement().primaryKey(),
	contextType: varchar({ length: 8 }).notNull(),
	contextId: int().notNull(),
	questionKey: varchar({ length: 191 }).notNull(),
	sampleText: varchar({ length: 500 }).notNull(),
	askCount: int().default(0).notNull(),
	outOfContentCount: int().default(0).notNull(),
	firstAskedAt: datetime({ mode: 'string' }).notNull(),
	lastAskedAt: datetime({ mode: 'string' }).notNull(),
},
(table) => [
	uniqueIndex("uq_tt_questions_ctx_key").on(table.contextType, table.contextId, table.questionKey),
	index("idx_tt_questions_last").on(table.lastAskedAt),
]);

// Migração 0123 — sugestões da IA separadas dos campos humanos (uma linha por
// entidade × campo; ex.: complaint × type/priority/sla/booking/duplicate/draft).
export const aiSuggestions = mysqlTable("ai_suggestions", {
	id: int().autoincrement().primaryKey(),
	entityType: varchar({ length: 24 }).notNull(),
	entityId: int().notNull(),
	field: varchar({ length: 24 }).notNull(),
	value: text(),
	confidence: decimal({ precision: 4, scale: 3 }),
	reason: varchar({ length: 500 }),
	/** pending | applied (automático) | accepted | rejected */
	status: varchar({ length: 12 }).default('pending').notNull(),
	previousValue: varchar({ length: 255 }),
	decidedById: int(),
	decidedAt: timestamp({ mode: 'string' }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_ai_suggestions_entity_field").on(table.entityType, table.entityId, table.field),
]);

// Migração 0123 — correspondências perdido ↔ achado (Perdidos & Achados).
export const lostFoundMatches = mysqlTable("lost_found_matches", {
	id: int().autoincrement().primaryKey(),
	lostId: int().notNull(),
	foundId: int().notNull(),
	prefilterScore: int().default(0).notNull(),
	aiScore: int(),
	reason: varchar({ length: 300 }),
	/** suggested | confirmed | dismissed */
	status: varchar({ length: 12 }).default('suggested').notNull(),
	decidedById: int(),
	decidedAt: timestamp({ mode: 'string' }),
	computedAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	uniqueIndex("uq_lost_found_matches_pair").on(table.lostId, table.foundId),
	index("idx_lost_found_matches_found").on(table.foundId),
]);

// ─── Assistente / chat (0130) ────────────────────────────────────────────────
// Conversas do assistente (canal "staff"; no futuro "public"). Retenção 30 dias.
export const aiChatConversations = mysqlTable("ai_chat_conversations", {
	id: bigint({ mode: "number" }).autoincrement().primaryKey(),
	channel: varchar({ length: 16 }).notNull(),
	ownerKey: varchar({ length: 80 }).notNull(),
	userId: int(),
	title: varchar({ length: 120 }),
	createdAt: datetime({ mode: 'string', fsp: 3 }).notNull(),
	updatedAt: datetime({ mode: 'string', fsp: 3 }).notNull(),
},
(table) => [
	index("idx_ai_chat_conv_owner").on(table.channel, table.ownerKey, table.updatedAt),
	index("idx_ai_chat_conv_updated").on(table.updatedAt),
]);

// Mensagens (texto) + nomes das ferramentas usadas — nunca os resultados.
export const aiChatMessages = mysqlTable("ai_chat_messages", {
	id: bigint({ mode: "number" }).autoincrement().primaryKey(),
	conversationId: bigint({ mode: "number" }).notNull(),
	role: varchar({ length: 12 }).notNull(),
	content: text().notNull(),
	tools: varchar({ length: 255 }),
	// 0605: ficheiros de ajuda usados no turno e a página onde se perguntou (para o 👍/👎).
	helpFiles: varchar({ length: 255 }),
	path: varchar({ length: 200 }),
	createdAt: datetime({ mode: 'string', fsp: 3 }).notNull(),
	// 0690: versão ("v1" | "mpv") e nível (lite/fast/smart) da resposta — para o 👍/👎.
	variant: varchar({ length: 16 }),
	tier: varchar({ length: 16 }),
	// 0695: a resposta com os nomes dos colegas como [NOME_n] + o mapa (o histórico do turno seguinte não leva os nomes).
	contentMasked: mediumtext(),
	maskedNames: text(),
},
(table) => [
	index("idx_ai_chat_msg_conv").on(table.conversationId, table.id),
	index("idx_ai_chat_msg_created").on(table.createdAt),
]);

// ─── Multis 2 (0605): memória e 👍/👎 ─────────────────────────────────────────
// Notas que o Multis segue: 'user' (da pessoa, até 30 ativas) ou 'company'
// (userId NULL; só admin/super_admin; até 100). Arquivar marca; nada se apaga.
export const assistantMemories = mysqlTable("assistant_memories", {
	id: int().autoincrement().primaryKey(),
	/** user | company */
	scope: varchar({ length: 10 }).notNull(),
	userId: int(),
	text: varchar({ length: 300 }).notNull(),
	createdById: int().notNull(),
	createdAt: datetime({ mode: 'string', fsp: 3 }).notNull(),
	archivedAt: datetime({ mode: 'string', fsp: 3 }),
	archivedById: int(),
},
(table) => [
	index("idx_assistant_memories_scope").on(table.scope, table.userId, table.archivedAt),
]);

// 👍/👎 (auto = 0) e marcas automáticas das respostas que não responderam
// (auto = 1). Cópia da pergunta/resposta (as conversas apagam-se aos 30 dias;
// isto não). Sem purga.
export const assistantFeedback = mysqlTable("assistant_feedback", {
	id: int().autoincrement().primaryKey(),
	/** ai_chat_messages.id da resposta */
	messageId: bigint({ mode: "number" }).notNull(),
	conversationId: bigint({ mode: "number" }),
	userId: int().notNull(),
	/** 1 = 👍, -1 = 👎 */
	rating: tinyint().notNull(),
	/** errada | incompleta | nao_percebeu | sem_dados | outro (shared/assistantFeedback.ts) */
	reason: varchar({ length: 20 }),
	comment: varchar({ length: 500 }),
	question: text(),
	answer: text(),
	path: varchar({ length: 200 }),
	tools: varchar({ length: 255 }),
	helpFiles: varchar({ length: 255 }),
	auto: tinyint().default(0).notNull(),
	createdAt: datetime({ mode: 'string', fsp: 3 }).notNull(),
	updatedAt: datetime({ mode: 'string', fsp: 3 }).notNull(),
	resolvedAt: datetime({ mode: 'string', fsp: 3 }),
	resolvedById: int(),
	resolvedNote: varchar({ length: 500 }),
},
(table) => [
	uniqueIndex("uq_assistant_feedback_msg").on(table.messageId, table.userId, table.auto),
	index("idx_assistant_feedback_created").on(table.createdAt),
	index("idx_assistant_feedback_open").on(table.rating, table.resolvedAt, table.createdAt),
]);

// ─── Automações internas com IA (migração 0125) ─────────────────────────────
// Os números vêm sempre do SQL/código; a IA só escreve o texto.

export const opsBriefings = mysqlTable("ops_briefings", {
	id: int().autoincrement().primaryKey(),
	city: varchar({ length: 16 }).notNull(),
	day: char({ length: 10 }).notNull(),
	data: mediumtext().notNull(),
	summary: text(),
	aiUsed: tinyint().default(0).notNull(),
	emailedAt: datetime({ mode: 'string' }),
	emailRecipients: int().default(0).notNull(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_ops_briefings_city_day").on(table.city, table.day),
	index("idx_ops_briefings_day").on(table.day),
]);

export const opsAnomalies = mysqlTable("ops_anomalies", {
	id: int().autoincrement().primaryKey(),
	day: char({ length: 10 }).notNull(),
	domain: varchar({ length: 16 }).notNull(),
	kind: varchar({ length: 32 }).notNull(),
	cityKey: varchar({ length: 16 }),
	projectId: int(),
	subject: varchar({ length: 160 }).notNull(),
	value: decimal({ precision: 14, scale: 2 }).default('0').notNull(),
	expected: decimal({ precision: 14, scale: 2 }),
	zScore: decimal({ precision: 8, scale: 2 }),
	severity: varchar({ length: 8 }).notNull(),
	detail: varchar({ length: 500 }).notNull(),
	explanation: varchar({ length: 400 }),
	refIds: varchar({ length: 255 }),
	dedupKey: varchar({ length: 191 }).notNull(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	// 0505 — tirado da lista (fica guardado; "Repor" volta a mostrar)
	dismissedAt: datetime({ mode: 'string' }),
	dismissedById: int(),
},
(table) => [
	uniqueIndex("uq_ops_anomalies_dedup").on(table.dedupKey),
	index("idx_ops_anomalies_domain_day").on(table.domain, table.day),
]);

export const aiWeeklyReports = mysqlTable("ai_weekly_reports", {
	id: int().autoincrement().primaryKey(),
	kind: varchar({ length: 24 }).notNull(),
	weekStart: char({ length: 10 }).notNull(),
	data: mediumtext().notNull(),
	narrative: text(),
	aiUsed: tinyint().default(0).notNull(),
	emailedAt: datetime({ mode: 'string' }),
	emailRecipients: int().default(0).notNull(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	uniqueIndex("uq_ai_weekly_reports_kind_week").on(table.kind, table.weekStart),
]);

export const extraLeadScores = mysqlTable("extra_lead_scores", {
	leadId: int().primaryKey(),
	score: int().default(0).notNull(),
	breakdown: text().notNull(),
	inputsHash: char({ length: 40 }).notNull(),
	summary: varchar({ length: 300 }),
	summaryHash: char({ length: 40 }),
	draftMessage: text(),
	/** pending | approved | rejected */
	draftStatus: varchar({ length: 12 }),
	draftCreatedById: int(),
	draftReviewedById: int(),
	draftReviewedAt: datetime({ mode: 'string' }),
	computedAt: datetime({ mode: 'string' }).notNull(),
},
(table) => [
	index("idx_extra_lead_scores_score").on(table.score),
]);

export const evaluationExplanations = mysqlTable("evaluation_explanations", {
	id: int().autoincrement().primaryKey(),
	employeeId: int().notNull(),
	fromDay: char({ length: 10 }).notNull(),
	toDay: char({ length: 10 }).notNull(),
	linesHash: char({ length: 40 }).notNull(),
	text: varchar({ length: 700 }),
	hiddenAt: datetime({ mode: 'string' }),
	hiddenById: int(),
	hiddenByName: varchar({ length: 255 }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_evaluation_explanations").on(table.employeeId, table.fromDay, table.toDay),
]);

// ─── Comunicação (Gmail dentro do dashboard) — migração 0145 ────────────────
// Conta Google ligada por cada utilizador ("Ligar a minha conta Google").
// O refresh token é CIFRADO (server/integrations/googleAds/crypto.ts).
export const googleUserAccounts = mysqlTable("google_user_accounts", {
	id: int().autoincrement().primaryKey(),
	userId: int().notNull(),
	email: varchar({ length: 320 }).notNull(),
	hostedDomain: varchar({ length: 255 }),
	googleSub: varchar({ length: 64 }),
	refreshTokenEnc: text(),
	scopes: text(),
	status: varchar({ length: 24 }).default('connected').notNull(),
	lastError: varchar({ length: 500 }),
	connectedAt: timestamp({ mode: 'string' }),
	lastCheckedAt: timestamp({ mode: 'string' }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_google_user_accounts_user").on(table.userId),
	index("idx_google_user_accounts_email").on(table.email),
]);

// Caixas partilhadas (regras em shared/mail.ts).
export const mailMailboxes = mysqlTable("mail_mailboxes", {
	id: int().autoincrement().primaryKey(),
	mailboxKey: varchar({ length: 40 }).notNull(),
	label: varchar({ length: 80 }).notNull(),
	addressesJson: text().notNull(),
	sourceKind: varchar({ length: 8 }).default('dwd').notNull(),
	sourceEmail: varchar({ length: 320 }),
	sourceUserId: int(),
	module: varchar({ length: 40 }).default('comunicacao').notNull(),
	pipeline: varchar({ length: 40 }),
	cityRule: varchar({ length: 8 }).default('all').notNull(),
	visibleRolesJson: text(),
	signaturesJson: text(),
	catchAll: tinyint().default(0).notNull(),
	notify: tinyint().default(1).notNull(),
	active: tinyint().default(1).notNull(),
	sortOrder: int().default(100).notNull(),
	// 0365 (17f): caixa geral — a IA separa os emails novos pelas caixas do tema.
	aiRoute: tinyint().default(0).notNull(),
	updatedById: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_mail_mailboxes_key").on(table.mailboxKey),
]);

// Estado da sincronização por conta Google ("dwd:email" / "user:<id>").
export const mailAccounts = mysqlTable("mail_accounts", {
	id: int().autoincrement().primaryKey(),
	accountKey: varchar({ length: 360 }).notNull(),
	email: varchar({ length: 320 }),
	historyId: varchar({ length: 32 }),
	backfillStartHistoryId: varchar({ length: 32 }),
	backfillPageToken: varchar({ length: 512 }),
	backfillDays: int(),
	backfillDoneAt: timestamp({ mode: 'string' }),
	status: varchar({ length: 24 }).default('pending').notNull(),
	lastError: varchar({ length: 500 }),
	lastSyncAt: timestamp({ mode: 'string' }),
	lastOkAt: timestamp({ mode: 'string' }),
	syncLockAt: timestamp({ mode: 'string' }),
	messagesStored: int().default(0).notNull(),
	watchExpiration: bigint({ mode: "number" }),
	pushPendingAt: timestamp({ mode: 'string' }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_mail_accounts_key").on(table.accountKey),
	index("idx_mail_accounts_email").on(table.email),
]);

export const mailThreads = mysqlTable("mail_threads", {
	id: int().autoincrement().primaryKey(),
	accountKey: varchar({ length: 360 }).notNull(),
	gmailThreadId: varchar({ length: 32 }).notNull(),
	mailboxKey: varchar({ length: 40 }),
	ownerUserId: int(),
	brand: varchar({ length: 16 }),
	subject: varchar({ length: 500 }),
	snippet: varchar({ length: 300 }),
	contactEmail: varchar({ length: 320 }),
	contactName: varchar({ length: 255 }),
	matchedAddress: varchar({ length: 320 }),
	messageCount: int().default(0).notNull(),
	unreadCount: int().default(0).notNull(),
	lastMessageAt: datetime({ mode: 'string' }),
	lastInboundAt: datetime({ mode: 'string' }),
	lastOutboundAt: datetime({ mode: 'string' }),
	awaitingSince: datetime({ mode: 'string' }),
	status: varchar({ length: 12 }).default('aberto').notNull(),
	assignedUserId: int(),
	statusChangedAt: timestamp({ mode: 'string' }),
	projectId: int(),
	// 0180: 1 = só automáticos (notificações de reserva; 0195: e emails de sistema) — escondida por omissão na Comunicação; NULL = por calcular.
	automated: tinyint(),
	// 0195: 1 = "Por classificar" (entrou por um endereço fora da tabela de aliases).
	needsTriage: tinyint().default(0).notNull(),
	// 0195: etiqueta do alias por onde entrou.
	routeLabel: varchar({ length: 80 }),
	// 0360: arquivada pela retenção (+5 anos, sem ligação) — fica, mas só o super admin a vê, a pedido.
	archivedAt: datetime({ mode: 'string' }),
	// 0365 (17f): movida de outra caixa (pela IA ou à mão) — de onde veio e quem moveu.
	routedFromKey: varchar({ length: 40 }),
	routedBy: varchar({ length: 8 }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_mail_threads_account_thread").on(table.accountKey, table.gmailThreadId),
	index("idx_mail_threads_mailbox").on(table.mailboxKey, table.lastMessageAt),
	index("idx_mail_threads_mailbox_auto").on(table.mailboxKey, table.automated, table.lastMessageAt),
	index("idx_mail_threads_owner").on(table.ownerUserId, table.lastMessageAt),
	index("idx_mail_threads_assigned").on(table.assignedUserId),
	index("idx_mail_threads_contact").on(table.contactEmail),
	index("idx_mail_threads_last").on(table.lastMessageAt),
	index("idx_mail_threads_triage").on(table.needsTriage, table.lastMessageAt),
]);

export const mailMessages = mysqlTable("mail_messages", {
	id: int().autoincrement().primaryKey(),
	threadId: int().notNull(),
	accountKey: varchar({ length: 360 }).notNull(),
	gmailMessageId: varchar({ length: 32 }).notNull(),
	gmailThreadId: varchar({ length: 32 }).notNull(),
	rfcMessageId: varchar({ length: 255 }),
	inReplyTo: varchar({ length: 255 }),
	referencesText: text(),
	mailboxKey: varchar({ length: 40 }),
	brand: varchar({ length: 16 }),
	direction: varchar({ length: 3 }).default('in').notNull(),
	fromName: varchar({ length: 255 }),
	fromEmail: varchar({ length: 320 }),
	toJson: text(),
	ccJson: text(),
	deliveredTo: varchar({ length: 320 }),
	matchedAddress: varchar({ length: 320 }),
	subject: varchar({ length: 500 }),
	snippet: varchar({ length: 300 }),
	bodyText: mediumtext(),
	bodyHtml: mediumtext(),
	attachmentsJson: text(),
	labelIdsJson: varchar({ length: 1000 }),
	sentAt: datetime({ mode: 'string' }),
	isRead: tinyint().default(0).notNull(),
	// 0 = pessoa, 1 = remetente automático, 2 = notificação automática de reserva (0180), 3 = envio automático da aplicação (0195/0230).
	automated: tinyint().default(0).notNull(),
	sentById: int(),
	pipeline: varchar({ length: 40 }),
	pipelineStatus: varchar({ length: 16 }),
	// 0360: tentativas do pipeline (reclamação/perdido…) e o último erro — um caso que falhou volta a ser tentado.
	pipelineAttempts: tinyint().default(0).notNull(),
	pipelineError: varchar({ length: 300 }),
	// 0360: arquivada pela retenção (+5 anos, sem ligação) — nunca se apaga.
	archivedAt: datetime({ mode: 'string' }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	uniqueIndex("uq_mail_messages_account_msg").on(table.accountKey, table.gmailMessageId),
	index("idx_mail_messages_thread").on(table.threadId, table.sentAt),
	index("idx_mail_messages_rfc").on(table.rfcMessageId),
	index("idx_mail_messages_from").on(table.fromEmail),
	index("idx_mail_messages_sent").on(table.sentAt),
]);

// 0360: envios do editor de email (código único por envio → nunca dois emails iguais ao cliente).
export const mailSendRequests = mysqlTable("mail_send_requests", {
	id: int().autoincrement().primaryKey(),
	requestId: varchar({ length: 64 }).notNull(),
	userId: int().notNull(),
	status: mysqlEnum(['sending','sent','unknown','failed']).default('sending').notNull(),
	gmailMessageId: varchar({ length: 32 }),
	threadId: int(),
	errorDetail: varchar({ length: 500 }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_mail_send_requests_request").on(table.requestId),
]);

// 0230: envios automáticos da aplicação a um colaborador/extra (pedidos e
// lembretes de disponibilidade, avisos de escala…) — ficha do extra →
// "Comunicações automáticas". A conversa na Comunicação é (accountKey, gmailThreadId).
export const mailAutoSends = mysqlTable("mail_auto_sends", {
	id: int().autoincrement().primaryKey(),
	accountKey: varchar({ length: 360 }).notNull(),
	gmailMessageId: varchar({ length: 32 }).notNull(),
	gmailThreadId: varchar({ length: 32 }),
	rfcMessageId: varchar({ length: 255 }),
	kind: varchar({ length: 40 }).notNull(),
	employeeId: int(),
	toEmail: varchar({ length: 320 }),
	subject: varchar({ length: 500 }),
	sentAt: datetime({ mode: 'string' }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	uniqueIndex("uq_mail_auto_sends_msg").on(table.accountKey, table.gmailMessageId),
	index("idx_mail_auto_sends_employee").on(table.employeeId, table.sentAt),
	index("idx_mail_auto_sends_thread").on(table.accountKey, table.gmailThreadId),
]);

export const mailLinks = mysqlTable("mail_links", {
	id: int().autoincrement().primaryKey(),
	threadId: int().notNull(),
	messageId: int(),
	entityType: varchar({ length: 16 }).notNull(),
	entityId: varchar({ length: 320 }).notNull(),
	confidence: int().default(100).notNull(),
	source: varchar({ length: 8 }).default('auto').notNull(),
	reason: varchar({ length: 120 }),
	createdById: int(),
	removedAt: timestamp({ mode: 'string' }),
	removedById: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	uniqueIndex("uq_mail_links_thread_entity").on(table.threadId, table.entityType, table.entityId),
	index("idx_mail_links_entity").on(table.entityType, table.entityId),
]);

// ─── Google Tarefas & Calendário — migração 0150 ────────────────────────────
// Estado da sincronização por utilizador (preferências, lista/calendário
// "Multipark", cursores, bloqueio, "sujo" = sincronizar já).
export const googleSyncState = mysqlTable("google_sync_state", {
	userId: int().primaryKey(),
	prefsJson: text(),
	tasksListId: varchar({ length: 255 }),
	tasksUpdatedMin: varchar({ length: 40 }),
	calendarId: varchar({ length: 255 }),
	calendarSyncToken: varchar({ length: 512 }),
	lastTasksSyncAt: timestamp({ mode: 'string' }),
	lastCalendarSyncAt: timestamp({ mode: 'string' }),
	lastRunAt: timestamp({ mode: 'string' }),
	lastStatus: varchar({ length: 24 }),
	lastError: varchar({ length: 500 }),
	lastWarning: varchar({ length: 500 }),
	lockAt: timestamp({ mode: 'string' }),
	dirtyAt: timestamp({ mode: 'string' }),
	// Migração 0200: última sincronização "online" (heartbeat do dashboard).
	lastOnlineSyncAt: datetime({ mode: 'string' }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	index("idx_google_sync_state_run").on(table.dirtyAt, table.lastRunAt),
]);

// Tarefa do dashboard ↔ tarefa do Google Tasks (por pessoa).
export const googleTaskLinks = mysqlTable("google_task_links", {
	id: int().autoincrement().primaryKey(),
	userId: int().notNull(),
	taskId: int(),
	googleTaskId: varchar({ length: 128 }).notNull(),
	listId: varchar({ length: 255 }).notNull(),
	etag: varchar({ length: 255 }),
	googleUpdatedAt: varchar({ length: 40 }),
	syncedHash: varchar({ length: 32 }),
	state: varchar({ length: 12 }).default('active').notNull(),
	lastSyncedAt: timestamp({ mode: 'string' }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_google_task_links_gtask").on(table.userId, table.googleTaskId),
	uniqueIndex("uq_google_task_links_task").on(table.userId, table.taskId),
	index("idx_google_task_links_task").on(table.taskId),
]);

// Origem (turno, escala, passagem, formação, prazo, SLA) ↔ evento do Google Calendar.
export const googleCalendarEvents = mysqlTable("google_calendar_events", {
	id: int().autoincrement().primaryKey(),
	target: varchar({ length: 40 }).notNull(),
	calendarId: varchar({ length: 255 }).notNull(),
	sourceKey: varchar({ length: 120 }).notNull(),
	eventId: varchar({ length: 128 }).notNull(),
	version: varchar({ length: 40 }),
	hash: varchar({ length: 32 }),
	startMs: bigint({ mode: "number" }),
	remoteDeleted: tinyint().default(0).notNull(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_google_calendar_events_key").on(table.target, table.sourceKey),
	index("idx_google_calendar_events_event").on(table.target, table.eventId),
]);

// Calendários partilhados "Escala Multipark — <cidade>" (conta de serviço com delegação).
export const googleSharedCalendars = mysqlTable("google_shared_calendars", {
	city: varchar({ length: 16 }).primaryKey(),
	ownerEmail: varchar({ length: 320 }).notNull(),
	calendarId: varchar({ length: 255 }),
	syncToken: varchar({ length: 512 }),
	aclDomain: varchar({ length: 255 }),
	lastSyncAt: timestamp({ mode: 'string' }),
	lastError: varchar({ length: 500 }),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
});

// ─── Google por eventos — migração 0200 (shared/googlePush.ts) ─────────────
// Canais de notificação da Google (Calendário events.watch, Drive changes.watch).
export const googleWatchChannels = mysqlTable("google_watch_channels", {
	id: varchar({ length: 64 }).primaryKey(),
	kind: varchar({ length: 16 }).notNull(),
	scopeKey: varchar({ length: 128 }).notNull(),
	resourceKey: varchar({ length: 255 }),
	userId: int(),
	resourceId: varchar({ length: 255 }),
	tokenHash: char({ length: 64 }).notNull(),
	expiration: datetime({ mode: 'string' }),
	lastMessageNumber: bigint({ mode: "number" }),
	lastNotifiedAt: datetime({ mode: 'string' }),
	notifications: int().default(0).notNull(),
	lastError: varchar({ length: 500 }),
	createdAt: datetime({ mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
},
(table) => [
	index("idx_google_watch_scope").on(table.scopeKey),
	index("idx_google_watch_exp").on(table.expiration),
]);

// Fila "sincronizar já" por âmbito (alteração no dashboard ou notificação da Google).
export const googleSyncPending = mysqlTable("google_sync_pending", {
	scopeKey: varchar({ length: 128 }).primaryKey(),
	reason: varchar({ length: 32 }),
	version: int().default(1).notNull(),
	dirtyAt: datetime({ mode: 'string' }).notNull(),
	runningUntil: datetime({ mode: 'string' }),
	attempts: int().default(0).notNull(),
	nextAttemptAt: datetime({ mode: 'string' }),
	lastError: varchar({ length: 500 }),
	createdAt: datetime({ mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
},
(table) => [
	index("idx_google_sync_pending_due").on(table.nextAttemptAt, table.dirtyAt),
]);

// Reuniões com Meet criadas a partir de um cliente / reclamação / parceria.
export const googleMeetings = mysqlTable("google_meetings", {
	id: int().autoincrement().primaryKey(),
	userId: int().notNull(),
	entityType: varchar({ length: 16 }).notNull(),
	entityId: varchar({ length: 320 }).notNull(),
	eventId: varchar({ length: 128 }).notNull(),
	title: varchar({ length: 255 }).notNull(),
	startAt: datetime({ mode: 'string' }).notNull(),
	endAt: datetime({ mode: 'string' }).notNull(),
	meetLink: varchar({ length: 500 }),
	htmlLink: varchar({ length: 1000 }),
	invitedEmail: varchar({ length: 320 }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	index("idx_google_meetings_entity").on(table.entityType, table.entityId),
]);

// ─── Contactos (Google People API) — migração 0155 ─────────────────────────
// Cache do diretório do domínio do Workspace (perfis), ligado à conta e à
// ficha pelo email.
export const googleDirectoryPeople = mysqlTable("google_directory_people", {
	id: int().autoincrement().primaryKey(),
	resourceName: varchar({ length: 128 }).notNull(),
	primaryEmail: varchar({ length: 320 }).notNull(),
	emailsJson: varchar({ length: 2000 }),
	displayName: varchar({ length: 255 }).notNull(),
	givenName: varchar({ length: 128 }),
	familyName: varchar({ length: 128 }),
	jobTitle: varchar({ length: 255 }),
	department: varchar({ length: 255 }),
	phoneE164: varchar({ length: 20 }),
	phoneRaw: varchar({ length: 64 }),
	photoUrl: varchar({ length: 1000 }),
	userId: int(),
	employeeId: int(),
	seenRunAt: bigint({ mode: "number" }),
	deletedAt: timestamp({ mode: 'string' }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_google_directory_people_resource").on(table.resourceName),
	index("idx_google_directory_people_email").on(table.primaryEmail),
	index("idx_google_directory_people_user").on(table.userId),
	index("idx_google_directory_people_employee").on(table.employeeId),
]);

// Cursor da leitura do diretório (1 linha, id = 1).
export const googleDirectoryState = mysqlTable("google_directory_state", {
	id: tinyint().primaryKey(),
	pageToken: varchar({ length: 1024 }),
	runStartedMs: bigint({ mode: "number" }),
	lastFullSyncAt: timestamp({ mode: 'string' }),
	lastRunAt: timestamp({ mode: 'string' }),
	lastError: varchar({ length: 500 }),
	peopleCount: int().default(0).notNull(),
	lockAt: timestamp({ mode: 'string' }),
});

// Estado da funcionalidade "Contactos" por utilizador (preferências, cursores, grupos).
export const googleContactsState = mysqlTable("google_contacts_state", {
	userId: int().primaryKey(),
	prefsJson: text(),
	otherSyncToken: varchar({ length: 1024 }),
	otherPageToken: varchar({ length: 1024 }),
	connSyncToken: varchar({ length: 1024 }),
	connPageToken: varchar({ length: 1024 }),
	serviceGroup: varchar({ length: 128 }),
	partnersGroup: varchar({ length: 128 }),
	lastPullAt: timestamp({ mode: 'string' }),
	lastPushAt: timestamp({ mode: 'string' }),
	lastRunAt: timestamp({ mode: 'string' }),
	lastStatus: varchar({ length: 24 }),
	lastError: varchar({ length: 500 }),
	lastWarning: varchar({ length: 500 }),
	lockAt: timestamp({ mode: 'string' }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
});

// Contactos Google da própria pessoa (nome + emails/telefones normalizados) — sugestões.
export const googleUserContacts = mysqlTable("google_user_contacts", {
	id: int().autoincrement().primaryKey(),
	userId: int().notNull(),
	resourceName: varchar({ length: 128 }).notNull(),
	source: varchar({ length: 12 }).notNull(),
	displayName: varchar({ length: 255 }),
	emailsJson: varchar({ length: 2000 }),
	phonesJson: varchar({ length: 500 }),
	primaryEmail: varchar({ length: 320 }),
	primaryPhone: varchar({ length: 20 }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_google_user_contacts_res").on(table.userId, table.resourceName),
	index("idx_google_user_contacts_email").on(table.userId, table.primaryEmail),
	index("idx_google_user_contacts_phone").on(table.userId, table.primaryPhone),
]);

// Contactos que a APP criou no Google da pessoa (grupos "Multipark — …"), com retenção.
export const googlePushedContacts = mysqlTable("google_pushed_contacts", {
	id: int().autoincrement().primaryKey(),
	userId: int().notNull(),
	groupKey: varchar({ length: 12 }).notNull(),
	sourceKey: varchar({ length: 64 }).notNull(),
	resourceName: varchar({ length: 128 }).notNull(),
	hash: varchar({ length: 32 }),
	expiresAt: bigint({ mode: "number" }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_google_pushed_contacts_key").on(table.userId, table.groupKey, table.sourceKey),
	index("idx_google_pushed_contacts_res").on(table.userId, table.resourceName),
	index("idx_google_pushed_contacts_exp").on(table.expiresAt),
]);

// Contactos do CRM criados à mão / a partir de um contacto Google (cliente ou lead comercial).
export const crmContacts = mysqlTable("crm_contacts", {
	id: int().autoincrement().primaryKey(),
	kind: varchar({ length: 12 }).default('client').notNull(),
	name: varchar({ length: 255 }).notNull(),
	email: varchar({ length: 320 }),
	phone: varchar({ length: 32 }),
	phoneE164: varchar({ length: 20 }),
	company: varchar({ length: 255 }),
	notes: varchar({ length: 1000 }),
	projectId: int(),
	source: varchar({ length: 16 }).default('manual').notNull(),
	googleResourceName: varchar({ length: 128 }),
	createdById: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	index("idx_crm_contacts_email").on(table.email),
	index("idx_crm_contacts_phone").on(table.phoneE164),
	index("idx_crm_contacts_project").on(table.projectId),
]);

// Migração 0215 — CRM de clientes, fase 1 (server/crm/*, docs/crm/desenho-crm.md).
// `crm_clients.id` é o nosso número de cliente.
export const crmClients = mysqlTable("crm_clients", {
	id: int().autoincrement().primaryKey(),
	kind: varchar({ length: 16 }).default('person').notNull(),
	status: varchar({ length: 16 }).default('active').notNull(),
	mergedInto: int(),
	displayName: varchar({ length: 255 }),
	firstName: varchar({ length: 128 }),
	lastName: varchar({ length: 128 }),
	photoUrl: varchar({ length: 1024 }),
	primaryEmail: varchar({ length: 320 }),
	primaryPhone: varchar({ length: 32 }),
	nif: varchar({ length: 16 }),
	taxName: varchar({ length: 255 }),
	taxAddress: varchar({ length: 500 }),
	address: varchar({ length: 500 }),
	zone: varchar({ length: 128 }),
	gender: varchar({ length: 16 }),
	ageBand: varchar({ length: 16 }),
	birthDate: date({ mode: 'string' }),
	language: varchar({ length: 8 }),
	ibanEnc: varchar({ length: 512 }),
	isPro: tinyint().default(0).notNull(),
	/** 1 = Pro decidido à mão na ficha (a carga deixa de o mudar). */
	proManual: tinyint().default(0).notNull(),
	proDiscount: decimal({ precision: 5, scale: 2 }),
	originPartnerId: varchar({ length: 128 }),
	originPartnerName: varchar({ length: 255 }),
	originChannel: varchar({ length: 64 }),
	consentEmail: tinyint(),
	consentWhatsapp: tinyint(),
	consentSms: tinyint(),
	tagsJson: varchar({ length: 2000 }),
	notes: text(),
	source: varchar({ length: 32 }).default('bookings').notNull(),
	syncKey: varchar({ length: 160 }),
	bookings: int().default(0).notNull(),
	completed: int().default(0).notNull(),
	cancelled: int().default(0).notNull(),
	upcoming: int().default(0).notNull(),
	partnerBookings: int().default(0).notNull(),
	totalSpent: decimal({ precision: 12, scale: 2 }),
	firstVisit: datetime({ mode: 'string' }),
	lastVisit: datetime({ mode: 'string' }),
	nextCheckIn: datetime({ mode: 'string' }),
	preferredPark: varchar({ length: 128 }),
	parksJson: varchar({ length: 2000 }),
	cities: varchar({ length: 128 }),
	cityKeys: varchar({ length: 255 }),
	channels: varchar({ length: 255 }),
	partners: varchar({ length: 1000 }),
	country: varchar({ length: 2 }),
	noEmail: tinyint().default(0).notNull(),
	genericEmailOnly: tinyint().default(0).notNull(),
	metricsAt: datetime({ mode: 'string' }),
	lastSeenAt: datetime({ mode: 'string' }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_crm_clients_syncKey").on(table.syncKey),
	index("idx_crm_clients_status_last").on(table.status, table.lastVisit),
	index("idx_crm_clients_name").on(table.displayName),
	index("idx_crm_clients_nif").on(table.nif),
	index("idx_crm_clients_pro").on(table.isPro),
	index("idx_crm_clients_country").on(table.country),
]);

export const crmClientEmails = mysqlTable("crm_client_emails", {
	id: int().autoincrement().primaryKey(),
	clientId: int().notNull(),
	email: varchar({ length: 320 }).notNull(),
	isPrimary: tinyint().default(0).notNull(),
	generic: tinyint().default(0).notNull(),
	verified: tinyint().default(0).notNull(),
	source: varchar({ length: 32 }),
	firstSeenAt: datetime({ mode: 'string' }),
	lastSeenAt: datetime({ mode: 'string' }),
},
(table) => [
	uniqueIndex("uq_crm_email_client").on(table.clientId, table.email),
	index("idx_crm_email").on(table.email),
]);

export const crmClientPhones = mysqlTable("crm_client_phones", {
	id: int().autoincrement().primaryKey(),
	clientId: int().notNull(),
	phone: varchar({ length: 32 }).notNull(),
	isPrimary: tinyint().default(0).notNull(),
	whatsapp: tinyint().default(0).notNull(),
	label: varchar({ length: 64 }),
	source: varchar({ length: 32 }),
	firstSeenAt: datetime({ mode: 'string' }),
	lastSeenAt: datetime({ mode: 'string' }),
},
(table) => [
	uniqueIndex("uq_crm_phone_client").on(table.clientId, table.phone),
	index("idx_crm_phone").on(table.phone),
]);

export const crmClientVehicles = mysqlTable("crm_client_vehicles", {
	id: int().autoincrement().primaryKey(),
	clientId: int().notNull(),
	plate: varchar({ length: 32 }).notNull(),
	plateDisplay: varchar({ length: 32 }),
	brand: varchar({ length: 64 }),
	model: varchar({ length: 96 }),
	color: varchar({ length: 48 }),
	vehicleType: varchar({ length: 24 }),
	photoUrl: varchar({ length: 1024 }),
	lastKm: int(),
	bookings: int().default(0).notNull(),
	firstSeenAt: datetime({ mode: 'string' }),
	lastSeenAt: datetime({ mode: 'string' }),
},
(table) => [
	uniqueIndex("uq_crm_vehicle_client").on(table.clientId, table.plate),
	index("idx_crm_vehicle_plate").on(table.plate),
]);

export const crmClientExternalIds = mysqlTable("crm_client_external_ids", {
	id: int().autoincrement().primaryKey(),
	clientId: int().notNull(),
	system: varchar({ length: 32 }).notNull(),
	externalId: varchar({ length: 128 }).notNull(),
	url: varchar({ length: 1024 }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	uniqueIndex("uq_crm_ext").on(table.system, table.externalId),
	index("idx_crm_ext_client").on(table.clientId),
]);

export const crmBookingLinks = mysqlTable("crm_booking_links", {
	id: int().autoincrement().primaryKey(),
	bookingExternalId: varchar({ length: 128 }).notNull(),
	clientId: int().notNull(),
	role: varchar({ length: 16 }).default('traveler').notNull(),
	rule: varchar({ length: 24 }),
	linkedAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	uniqueIndex("uq_crm_booking_role").on(table.bookingExternalId, table.role),
	index("idx_crm_booking_client").on(table.clientId),
]);

export const crmClientRelations = mysqlTable("crm_client_relations", {
	id: int().autoincrement().primaryKey(),
	clientId: int().notNull(),
	relatedClientId: int().notNull(),
	kind: varchar({ length: 16 }).notNull(),
	label: varchar({ length: 64 }),
	pays: tinyint().default(0).notNull(),
	since: date({ mode: 'string' }),
	until: date({ mode: 'string' }),
	createdBy: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	uniqueIndex("uq_crm_relation").on(table.clientId, table.relatedClientId, table.kind),
	index("idx_crm_relation_related").on(table.relatedClientId),
]);

export const crmMergeSuggestions = mysqlTable("crm_merge_suggestions", {
	id: int().autoincrement().primaryKey(),
	clientA: int().notNull(),
	clientB: int().notNull(),
	score: int().notNull(),
	reasons: varchar({ length: 255 }).notNull(),
	status: varchar({ length: 16 }).default('pending').notNull(),
	decidedBy: int(),
	decidedAt: datetime({ mode: 'string' }),
	verdict: varchar({ length: 8 }),
	signals: varchar({ length: 255 }),
	aiVerdict: varchar({ length: 8 }),
	aiConfidence: int(),
	aiReason: varchar({ length: 255 }),
	aiAt: datetime({ mode: 'string' }),
	seenAt: datetime({ mode: 'string' }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_crm_suggestion_pair").on(table.clientA, table.clientB),
	index("idx_crm_suggestion_status").on(table.status, table.score),
	index("idx_crm_suggestion_a").on(table.clientA, table.status),
	index("idx_crm_suggestion_b").on(table.clientB, table.status),
]);

export const crmMergeEvents = mysqlTable("crm_merge_events", {
	id: int().autoincrement().primaryKey(),
	survivorId: int().notNull(),
	mergedId: int().notNull(),
	snapshotJson: longtext().notNull(),
	reason: varchar({ length: 255 }),
	mergedBy: int(),
	mergedAt: datetime({ mode: 'string' }).notNull(),
	undoneAt: datetime({ mode: 'string' }),
	undoneBy: int(),
	source: varchar({ length: 8 }),
},
(table) => [
	index("idx_crm_merge_survivor").on(table.survivorId),
	index("idx_crm_merge_merged").on(table.mergedId),
]);

export const crmSavedFilters = mysqlTable("crm_saved_filters", {
	id: int().autoincrement().primaryKey(),
	userId: int().notNull(),
	name: varchar({ length: 128 }).notNull(),
	payloadJson: text().notNull(),
	shared: tinyint().default(0).notNull(),
	isDefault: tinyint().default(0).notNull(),
	// 0665: a página do filtro — "crm" (Clientes) ou "avaliacao" (Avaliação → Mês).
	page: varchar({ length: 24 }).default('crm').notNull(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	index("idx_crm_filters_user").on(table.userId),
	index("idx_crm_filters_shared").on(table.shared),
	index("idx_crm_filters_user_page").on(table.userId, table.page),
]);

/** Email/telefone/matrícula retirados à mão de uma ficha: a carga não os volta a pôr. */
export const crmBlockedIdentifiers = mysqlTable("crm_blocked_identifiers", {
	id: int().autoincrement().primaryKey(),
	clientId: int().notNull(),
	kind: varchar({ length: 8 }).notNull(), // email | phone | plate
	value: varchar({ length: 320 }).notNull(),
	blockedBy: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	uniqueIndex("uq_crm_blocked").on(table.clientId, table.kind, table.value),
]);

/**
 * CRM — o que se retirou de uma ficha (email, telefone, carro), inteiro, com
 * quem/quando/porquê; pode ser reposto (P3 lote 21b, migração 0415).
 */
export const crmRemovedItems = mysqlTable("crm_removed_items", {
	id: int().autoincrement().primaryKey(),
	clientId: int().notNull(),
	kind: varchar({ length: 16 }).notNull(), // email | phone | vehicle
	value: varchar({ length: 320 }).notNull(),
	rowJson: longtext().notNull(),
	reason: varchar({ length: 255 }),
	removedBy: int(),
	removedAt: datetime({ mode: 'string' }).notNull(),
	restoredAt: datetime({ mode: 'string' }),
	restoredBy: int(),
},
(table) => [
	index("idx_crm_removed_client").on(table.clientId, table.removedAt),
]);

// ─── CRM fase 2: clientes Pro com conta corrente — migração 0220 ────────────
// Alimentado pela BD da Multipark (só leitura). Regras: shared/crmPro.ts.

export const crmProAccounts = mysqlTable("crm_pro_accounts", {
	id: int().autoincrement().primaryKey(),
	/** "Client".id na Multipark. */
	mpClientId: varchar({ length: 64 }).notNull(),
	crmClientId: int(),
	name: varchar({ length: 255 }),
	email: varchar({ length: 320 }),
	phone: varchar({ length: 40 }),
	nif: varchar({ length: 32 }),
	taxName: varchar({ length: 255 }),
	autoBilling: tinyint().default(0).notNull(),
	active: tinyint().default(1).notNull(),
	billingEmail: varchar({ length: 320 }),
	notes: text(),
	syncedAt: datetime({ mode: 'string' }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_crm_pro_mp_client").on(table.mpClientId),
	index("idx_crm_pro_crm_client").on(table.crmClientId),
]);

export const crmProParks = mysqlTable("crm_pro_parks", {
	/** "ProClient".id na Multipark (um por cliente e parque). */
	proClientId: varchar({ length: 64 }).primaryKey(),
	accountId: int().notNull(),
	parkId: varchar({ length: 64 }),
	parkName: varchar({ length: 128 }),
	city: varchar({ length: 64 }),
	name: varchar({ length: 255 }),
	discount: decimal({ precision: 5, scale: 2 }),
	active: tinyint().default(1).notNull(),
	deactivatedAt: datetime({ mode: 'string' }),
	mpCreatedAt: datetime({ mode: 'string' }),
	goneAt: datetime({ mode: 'string' }),
},
(table) => [
	index("idx_crm_pro_parks_account").on(table.accountId),
]);

export const crmProLedger = mysqlTable("crm_pro_ledger", {
	id: int().autoincrement().primaryKey(),
	accountId: int().notNull(),
	/** booking | payment | paid_undated | settlement | online */
	kind: varchar({ length: 16 }).notNull(),
	sourceId: varchar({ length: 64 }).notNull(),
	entryAt: datetime({ mode: 'string' }).notNull(),
	/** Mês "AAAA-MM" (Lisboa) da entrada da reserva. */
	periodKey: varchar({ length: 7 }).default('').notNull(),
	mpPeriodKey: varchar({ length: 64 }),
	parkId: varchar({ length: 64 }),
	parkName: varchar({ length: 128 }),
	city: varchar({ length: 64 }),
	bookingExternalId: varchar({ length: 128 }),
	bookingCode: varchar({ length: 64 }),
	checkIn: datetime({ mode: 'string' }),
	checkOut: datetime({ mode: 'string' }),
	plate: varchar({ length: 32 }),
	/** quem viajou (cliente da reserva na Multipark) */
	travelerName: varchar({ length: 255 }),
	description: varchar({ length: 255 }),
	debit: decimal({ precision: 12, scale: 2 }).default('0').notNull(),
	credit: decimal({ precision: 12, scale: 2 }).default('0').notNull(),
	paidAmount: decimal({ precision: 12, scale: 2 }),
	listPrice: decimal({ precision: 12, scale: 2 }),
	discountAmount: decimal({ precision: 12, scale: 2 }),
	infoAmount: decimal({ precision: 12, scale: 2 }),
	status: varchar({ length: 24 }),
	method: varchar({ length: 64 }),
	goneAt: datetime({ mode: 'string' }),
	syncedAt: datetime({ mode: 'string' }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_crm_pro_ledger_source").on(table.kind, table.sourceId),
	index("idx_crm_pro_ledger_account").on(table.accountId, table.entryAt),
	index("idx_crm_pro_ledger_period").on(table.accountId, table.periodKey),
	index("idx_crm_pro_ledger_booking").on(table.bookingExternalId),
]);

// ─── CRM fase 3: parceiros e parques (dados ao vivo da Multipark) — migração 0225 ──
// Só o que é do CRM: ligação às Parcerias, notas e contacto.

export const crmPartnerLinks = mysqlTable("crm_partner_links", {
	id: int().autoincrement().primaryKey(),
	/** partner ("Partner".userId) | park ("Park".id) */
	kind: varchar({ length: 8 }).notNull(),
	mpId: varchar({ length: 64 }).notNull(),
	partnershipId: int(),
	notes: text(),
	contactName: varchar({ length: 255 }),
	contactEmail: varchar({ length: 320 }),
	contactPhone: varchar({ length: 40 }),
	updatedBy: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_crm_partner_link").on(table.kind, table.mpId),
	index("idx_crm_partner_link_partnership").on(table.partnershipId),
]);

// ─── Google Drive / Docs / Sheets — migração 0160 ───────────────────────────
// Ficheiros do Drive ligados a um registo (só a referência, nunca o conteúdo).
export const googleDriveLinks = mysqlTable("google_drive_links", {
	id: int().autoincrement().primaryKey(),
	entityType: varchar({ length: 16 }).notNull(),
	entityId: varchar({ length: 320 }).notNull(),
	fileId: varchar({ length: 200 }).notNull(),
	name: varchar({ length: 255 }).notNull(),
	mimeType: varchar({ length: 160 }),
	webViewLink: varchar({ length: 1000 }),
	iconLink: varchar({ length: 1000 }),
	ownerEmail: varchar({ length: 320 }),
	ownerName: varchar({ length: 255 }),
	source: varchar({ length: 12 }).default('link').notNull(),
	location: varchar({ length: 8 }).default('user').notNull(),
	templateId: int(),
	createdById: int(),
	removedAt: timestamp({ mode: 'string' }),
	removedById: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_google_drive_links_entity_file").on(table.entityType, table.entityId, table.fileId),
	index("idx_google_drive_links_entity").on(table.entityType, table.entityId, table.removedAt),
	index("idx_google_drive_links_file").on(table.fileId),
]);

// Pastas criadas pela app (pasta "Multipark" de cada pessoa; caminhos no Shared Drive).
export const googleDriveFolders = mysqlTable("google_drive_folders", {
	id: int().autoincrement().primaryKey(),
	scopeKey: varchar({ length: 64 }).notNull(),
	pathKey: varchar({ length: 500 }).notNull(),
	folderId: varchar({ length: 200 }).notNull(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
});

// Espelho no Shared Drive (documentos do RH, provas das reclamações) — retomável.
export const googleDriveMirror = mysqlTable("google_drive_mirror", {
	id: int().autoincrement().primaryKey(),
	sourceType: varchar({ length: 24 }).notNull(),
	sourceId: int().notNull(),
	fileId: varchar({ length: 200 }),
	status: varchar({ length: 12 }).default('pending').notNull(),
	attempts: int().default(0).notNull(),
	lastError: varchar({ length: 500 }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_google_drive_mirror_source").on(table.sourceType, table.sourceId),
	index("idx_google_drive_mirror_status").on(table.status, table.updatedAt),
]);

// Modelos Google Docs com {{marcadores}} (Definições → Comunicação → Google Drive).
export const googleDocTemplates = mysqlTable("google_doc_templates", {
	id: int().autoincrement().primaryKey(),
	name: varchar({ length: 160 }).notNull(),
	templateType: varchar({ length: 32 }).notNull(),
	fileId: varchar({ length: 200 }).notNull(),
	fileName: varchar({ length: 255 }),
	description: varchar({ length: 500 }),
	placeholdersJson: varchar({ length: 2000 }),
	active: tinyint().default(1).notNull(),
	createdById: int(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	index("idx_google_doc_templates_type").on(table.templateType, table.active),
]);

// Pequenos valores do Drive (Shared Drive resolvido, folha dos relatórios ao vivo).
export const googleDriveState = mysqlTable("google_drive_state", {
	stateKey: varchar({ length: 64 }).primaryKey(),
	value: varchar({ length: 1000 }),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
});

// ─── Web & SEO (migração 0165): GA4, Search Console e PageSpeed — só agregados ─

export const webGaDaily = mysqlTable("web_ga_daily", {
	id: int().autoincrement().primaryKey(),
	propertyId: varchar({ length: 20 }).notNull(),
	day: date({ mode: 'string' }).notNull(),
	sessions: int().default(0).notNull(),
	totalUsers: int().default(0).notNull(),
	newUsers: int().default(0).notNull(),
	engagedSessions: int().default(0).notNull(),
	keyEvents: decimal({ precision: 14, scale: 2 }).default('0').notNull(),
	revenue: decimal({ precision: 14, scale: 2 }).default('0').notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_web_ga_daily").on(table.propertyId, table.day),
]);

export const webGaDims = mysqlTable("web_ga_dims", {
	id: bigint({ mode: "number" }).autoincrement().primaryKey(),
	propertyId: varchar({ length: 20 }).notNull(),
	dim: varchar({ length: 12 }).notNull(),
	day: date({ mode: 'string' }).notNull(),
	valueHash: char({ length: 40 }).notNull(),
	dimValue: varchar({ length: 500 }).notNull(),
	sessions: int().default(0).notNull(),
	totalUsers: int().default(0).notNull(),
	engagedSessions: int().default(0).notNull(),
	keyEvents: decimal({ precision: 14, scale: 2 }).default('0').notNull(),
	revenue: decimal({ precision: 14, scale: 2 }).default('0').notNull(),
	eventCount: int().default(0).notNull(),
},
(table) => [
	uniqueIndex("uq_web_ga_dims").on(table.propertyId, table.dim, table.day, table.valueHash),
	index("idx_web_ga_dims_hash").on(table.propertyId, table.dim, table.valueHash),
]);

export const webScDaily = mysqlTable("web_sc_daily", {
	id: int().autoincrement().primaryKey(),
	siteUrl: varchar({ length: 255 }).notNull(),
	day: date({ mode: 'string' }).notNull(),
	clicks: int().default(0).notNull(),
	impressions: int().default(0).notNull(),
	position: decimal({ precision: 8, scale: 2 }),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_web_sc_daily").on(table.siteUrl, table.day),
]);

export const webScDims = mysqlTable("web_sc_dims", {
	id: bigint({ mode: "number" }).autoincrement().primaryKey(),
	siteUrl: varchar({ length: 255 }).notNull(),
	dim: varchar({ length: 12 }).notNull(),
	day: date({ mode: 'string' }).notNull(),
	valueHash: char({ length: 40 }).notNull(),
	dimValue: varchar({ length: 1000 }).notNull(),
	clicks: int().default(0).notNull(),
	impressions: int().default(0).notNull(),
	position: decimal({ precision: 8, scale: 2 }),
},
(table) => [
	uniqueIndex("uq_web_sc_dims").on(table.siteUrl, table.dim, table.day, table.valueHash),
	index("idx_web_sc_dims_hash").on(table.siteUrl, table.dim, table.valueHash),
]);

export const webPagespeedRuns = mysqlTable("web_pagespeed_runs", {
	id: int().autoincrement().primaryKey(),
	url: varchar({ length: 1000 }).notNull(),
	urlHash: char({ length: 40 }).notNull(),
	strategy: varchar({ length: 8 }).notNull(),
	runDay: date({ mode: 'string' }).notNull(),
	score: int(),
	lcpMs: int(),
	cls: decimal({ precision: 6, scale: 3 }),
	tbtMs: int(),
	fcpMs: int(),
	speedIndexMs: int(),
	inpMs: int(),
	fieldLcpMs: int(),
	fieldCls: decimal({ precision: 6, scale: 3 }),
	fieldCategory: varchar({ length: 20 }),
	error: varchar({ length: 300 }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [
	uniqueIndex("uq_web_pagespeed_runs").on(table.urlHash, table.strategy, table.runDay),
]);

export const webAnalyticsState = mysqlTable("web_analytics_state", {
	stateKey: varchar({ length: 191 }).primaryKey(),
	value: text(),
	leaseUntil: datetime({ mode: 'string' }),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
});

// ─── Google Business Profile + CrUX (migração 0170) — só agregados ─────────

export const gbpDailyMetrics = mysqlTable("gbp_daily_metrics", {
	id: int().autoincrement().primaryKey(),
	locationId: int().notNull(),
	day: date({ mode: 'string' }).notNull(),
	impDesktopMaps: int().default(0).notNull(),
	impDesktopSearch: int().default(0).notNull(),
	impMobileMaps: int().default(0).notNull(),
	impMobileSearch: int().default(0).notNull(),
	callClicks: int().default(0).notNull(),
	websiteClicks: int().default(0).notNull(),
	directionRequests: int().default(0).notNull(),
	conversations: int().default(0).notNull(),
	bookings: int().default(0).notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_gbp_daily_metrics").on(table.locationId, table.day),
	index("idx_gbp_daily_metrics_day").on(table.day),
]);

export const gbpSearchKeywords = mysqlTable("gbp_search_keywords", {
	id: bigint({ mode: "number" }).autoincrement().primaryKey(),
	locationId: int().notNull(),
	month: date({ mode: 'string' }).notNull(),
	keywordHash: char({ length: 40 }).notNull(),
	keyword: varchar({ length: 300 }).notNull(),
	impressions: int(),
	threshold: int(),
},
(table) => [
	uniqueIndex("uq_gbp_search_keywords").on(table.locationId, table.month, table.keywordHash),
	index("idx_gbp_search_keywords_month").on(table.month),
]);

export const webCruxRecords = mysqlTable("web_crux_records", {
	id: int().autoincrement().primaryKey(),
	targetType: varchar({ length: 6 }).notNull(),
	target: varchar({ length: 1000 }).notNull(),
	targetHash: char({ length: 40 }).notNull(),
	formFactor: varchar({ length: 8 }).notNull(),
	periodStart: date({ mode: 'string' }).notNull(),
	periodEnd: date({ mode: 'string' }).notNull(),
	lcpP75: int(),
	inpP75: int(),
	clsP75: decimal({ precision: 6, scale: 3 }),
	fcpP75: int(),
	ttfbP75: int(),
	lcpGood: decimal({ precision: 5, scale: 4 }), lcpNi: decimal({ precision: 5, scale: 4 }), lcpPoor: decimal({ precision: 5, scale: 4 }),
	inpGood: decimal({ precision: 5, scale: 4 }), inpNi: decimal({ precision: 5, scale: 4 }), inpPoor: decimal({ precision: 5, scale: 4 }),
	clsGood: decimal({ precision: 5, scale: 4 }), clsNi: decimal({ precision: 5, scale: 4 }), clsPoor: decimal({ precision: 5, scale: 4 }),
	fcpGood: decimal({ precision: 5, scale: 4 }), fcpNi: decimal({ precision: 5, scale: 4 }), fcpPoor: decimal({ precision: 5, scale: 4 }),
	ttfbGood: decimal({ precision: 5, scale: 4 }), ttfbNi: decimal({ precision: 5, scale: 4 }), ttfbPoor: decimal({ precision: 5, scale: 4 }),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_web_crux_records").on(table.targetHash, table.formFactor, table.periodEnd),
]);

export const webPagespeedAudits = mysqlTable("web_pagespeed_audits", {
	id: int().autoincrement().primaryKey(),
	urlHash: char({ length: 40 }).notNull(),
	strategy: varchar({ length: 8 }).notNull(),
	runDay: date({ mode: 'string' }).notNull(),
	auditId: varchar({ length: 80 }).notNull(),
	kind: varchar({ length: 12 }).notNull(),
	title: varchar({ length: 300 }).notNull(),
	displayValue: varchar({ length: 160 }),
	savingsMs: int(),
	savingsBytes: int(),
	score: decimal({ precision: 4, scale: 2 }),
},
(table) => [
	uniqueIndex("uq_web_pagespeed_audits").on(table.urlHash, table.strategy, table.runDay, table.auditId),
]);

// ─── Base de conhecimento (0175) ─────────────────────────────────────────────
// Documentos (Drive/carregados/ajuda), trechos com vetor opcional e cursores
// da sincronização. Visibilidade: papéis/cidades em JSON (vazio = todos).
export const kbDocuments = mysqlTable("kb_documents", {
	id: int().autoincrement().primaryKey(),
	source: varchar({ length: 12 }).notNull(), // drive | upload | help
	driveFileId: varchar({ length: 128 }),
	folderPath: varchar({ length: 300 }),
	title: varchar({ length: 300 }).notNull(),
	mimeType: varchar({ length: 160 }),
	webViewLink: varchar({ length: 600 }),
	fileKey: varchar({ length: 512 }),
	fileUrl: text(),
	sizeBytes: int(),
	modifiedTime: varchar({ length: 40 }),
	md5: varchar({ length: 64 }),
	checksum: char({ length: 64 }),
	// 0390 — SHA-256 dos bytes de um carregado (o mesmo ficheiro não entra duas vezes).
	uploadSha: char({ length: 64 }),
	status: varchar({ length: 12 }).default('pending').notNull(), // pending | processing | synced | error | skipped
	error: varchar({ length: 500 }),
	attempts: int().default(0).notNull(),
	visibilityRoles: varchar({ length: 400 }),
	visibilityCities: varchar({ length: 200 }),
	visibilityCustom: tinyint().default(0).notNull(), // 1 = definida à mão (a pasta não a sobrepõe)
	chunkCount: int().default(0).notNull(),
	charCount: int().default(0).notNull(),
	embedded: tinyint().default(0).notNull(),
	embedModel: varchar({ length: 80 }),
	textContent: mediumtext(),
	createdById: int(),
	syncedAt: datetime({ mode: 'string' }),
	seenAt: datetime({ mode: 'string' }),
	deletedAt: datetime({ mode: 'string' }),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	uniqueIndex("uq_kb_documents_drive").on(table.driveFileId),
	index("idx_kb_documents_status").on(table.status, table.updatedAt),
]);

export const kbChunks = mysqlTable("kb_chunks", {
	id: bigint({ mode: "number" }).autoincrement().primaryKey(),
	docId: int().notNull(),
	ord: int().notNull(),
	section: varchar({ length: 300 }),
	text: text().notNull(),
	tokens: int().default(0).notNull(),
	embedding: mediumtext(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
},
(table) => [index("idx_kb_chunks_doc").on(table.docId, table.ord)]);

export const kbSyncState = mysqlTable("kb_sync_state", {
	stateKey: varchar({ length: 64 }).primaryKey(),
	value: text(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
});

// ─── Central Vodafone: "Integração CRM" do portal One Net (0955) ─────────────
// O acesso do portal (linha única, só o hash) e cada pedido recebido, tal como
// chegou e sem credenciais (server/centralOneNet.ts). `interpretedAt` (0960):
// NULL = por interpretar (server/centralOneNetCalls.ts).
export const centralOnenetConfig = mysqlTable("central_onenet_config", {
	id: tinyint().primaryKey(),
	username: varchar({ length: 60 }).notNull(),
	secretHash: char({ length: 64 }).notNull(),
	createdById: int(),
	createdAt: datetime({ mode: 'string' }).notNull(),
	updatedById: int(),
	updatedAt: datetime({ mode: 'string' }).notNull(),
});

export const centralOnenetEvents = mysqlTable("central_onenet_events", {
	id: bigint({ mode: "number" }).autoincrement().primaryKey(),
	at: datetime({ mode: 'string', fsp: 3 }).notNull(),
	kind: varchar({ length: 12 }).notNull(), // evento | teste | tentativa
	method: varchar({ length: 8 }).notNull(),
	path: varchar({ length: 500 }).notNull(),
	paramsJson: mediumtext(),
	client: varchar({ length: 320 }),
	status: smallint().notNull(),
	note: varchar({ length: 500 }),
	interpretedAt: datetime({ mode: 'string' }),
},
(table) => [
	index("idx_central_onenet_events_at").on(table.at),
	index("idx_central_onenet_events_kind").on(table.kind, table.at),
	index("idx_central_onenet_events_pending").on(table.interpretedAt, table.kind, table.id),
]);

// ─── Central Vodafone, fase 2 (0960) ─────────────────────────────────────────
// Uma linha por chamada e número da central, lida dos avisos. `sessionId` e
// `target` são utf8mb4_bin na BD (ver a migração).
export const centralOnenetCalls = mysqlTable("central_onenet_calls", {
	id: bigint({ mode: "number" }).autoincrement().primaryKey(),
	sessionId: varchar({ length: 128 }).notNull(),
	target: varchar({ length: 64 }).notNull(), // o nosso número (extensão tal como vem; número comprido em +E.164)
	remoteRaw: varchar({ length: 64 }), // o outro número tal como veio
	remoteE164: varchar({ length: 20 }),
	internal: tinyint().default(0).notNull(),
	direction: varchar({ length: 3 }), // in | out | NULL (ainda não se sabe)
	originKey: varchar({ length: 48 }).notNull(), // de que aviso vieram o outro número e o sentido (ganha o menor)
	startedAt: datetime({ mode: 'string', fsp: 3 }).notNull(),
	connectedAt: datetime({ mode: 'string', fsp: 3 }),
	endedAt: datetime({ mode: 'string', fsp: 3 }),
	missedAt: datetime({ mode: 'string', fsp: 3 }), // aviso MissedCall: acabou sem ninguém atender
	handledAt: datetime({ mode: 'string' }), // perdida marcada como tratada
	handledByUserId: int(),
},
(table) => [
	uniqueIndex("uq_central_onenet_calls").on(table.sessionId, table.target),
	index("idx_central_onenet_calls_started").on(table.startedAt),
	index("idx_central_onenet_calls_target").on(table.target, table.startedAt),
	index("idx_central_onenet_calls_remote").on(table.remoteE164, table.startedAt),
]);

// Números da central (aparecem com a 1.ª chamada) e quem os atende; tirar uma
// pessoa marca `removedAt`.
export const centralNumbers = mysqlTable("central_numbers", {
	target: varchar({ length: 64 }).primaryKey(),
	name: varchar({ length: 80 }),
	createdAt: datetime({ mode: 'string' }).notNull(),
	updatedById: int(),
	updatedAt: datetime({ mode: 'string' }),
});

export const centralNumberPeople = mysqlTable("central_number_people", {
	id: int().autoincrement().primaryKey(),
	target: varchar({ length: 64 }).notNull(),
	userId: int().notNull(),
	addedById: int(),
	addedAt: datetime({ mode: 'string' }).notNull(),
	removedById: int(),
	removedAt: datetime({ mode: 'string' }),
},
(table) => [
	uniqueIndex("uq_central_number_people").on(table.target, table.userId),
	index("idx_central_number_people_user").on(table.userId, table.removedAt),
]);

// ─── Central Vodafone, fase 3A (0965): a lista de números da central ────────
// Uma linha (pessoa, mesa, PDA, fila, marca…) com um ou mais números; nome e
// tipo com origem (o que se escreve na dashboard ganha ao portal), quem a usa
// (`holder` + `employeeId`, só identificação) e `version` para compare-and-set.
export const centralLines = mysqlTable("central_lines", {
	id: int().autoincrement().primaryKey(),
	oneNetName: varchar({ length: 120 }),
	displayName: varchar({ length: 80 }).notNull(),
	kind: mysqlEnum(['pessoa','mesa','pda','portao','fila','marca','outra']).default('outra').notNull(),
	city: varchar({ length: 10 }), // lisbon | porto | faro
	holder: mysqlEnum(['colaborador','extra','nenhum']).default('nenhum').notNull(),
	employeeId: int(),
	nameSource: mysqlEnum(['portal','manual']).default('portal').notNull(),
	kindSource: mysqlEnum(['portal','manual']).default('portal').notNull(), // cobre também a cidade
	active: tinyint().default(1).notNull(),
	importId: int(),
	version: int().default(0).notNull(),
	createdAt: datetime({ mode: 'string' }).notNull(),
	createdById: int(),
	updatedAt: datetime({ mode: 'string' }),
	updatedById: int(),
},
(table) => [
	index("idx_central_lines_employee").on(table.employeeId),
]);

// Cada número de uma linha. `shortKey`/`publicKey` = centralTargetKey (utf8mb4_bin
// na BD). Únicos só entre os ativos (colunas geradas activeShortKey/activePublicKey).
export const centralLineNumbers = mysqlTable("central_line_numbers", {
	id: int().autoincrement().primaryKey(),
	lineId: int().notNull(),
	device: mysqlEnum(['fixo','telemovel','computador','empresa']).notNull(),
	shortCode: varchar({ length: 20 }).notNull(),
	publicNumber: varchar({ length: 20 }), // NULL no "Cliente PC"
	shortKey: varchar({ length: 64 }).notNull(),
	publicKey: varchar({ length: 64 }),
	ambiguous: tinyint().default(0).notNull(), // curto de 9 algarismos diferente do público: só dá nome ao número que tocou
	source: mysqlEnum(['portal','manual']).default('portal').notNull(),
	section: varchar({ length: 12 }), // utilizadores | empresa (de que tabela do portal veio)
	lineManual: tinyint().default(0).notNull(), // mudado de linha à mão: a importação não o volta a mudar
	note: varchar({ length: 80 }),
	active: tinyint().default(1).notNull(),
	offBy: varchar({ length: 12 }), // quem o desativou: importacao | manual | desfazer
	importId: int(),
	version: int().default(0).notNull(),
	createdAt: datetime({ mode: 'string' }).notNull(),
	createdById: int(),
	updatedAt: datetime({ mode: 'string' }),
	updatedById: int(),
	activeShortKey: varchar({ length: 64 }).generatedAlwaysAs(sql`IF(\`active\` = 1, \`shortKey\`, NULL)`, { mode: "stored" }),
	activePublicKey: varchar({ length: 64 }).generatedAlwaysAs(sql`IF(\`active\` = 1, \`publicKey\`, NULL)`, { mode: "stored" }),
},
(table) => [
	uniqueIndex("uq_central_line_numbers_short").on(table.activeShortKey),
	uniqueIndex("uq_central_line_numbers_public").on(table.activePublicKey),
	index("idx_central_line_numbers_line").on(table.lineId),
]);

// Importações, correções de chaves e edições, com o estado de antes e de depois
// (`changesJson`) para desfazer; um desfazer é uma linha com `undoOfId`.
export const centralImports = mysqlTable("central_imports", {
	id: int().autoincrement().primaryKey(),
	kind: varchar({ length: 12 }).notNull(), // importacao | correcao | edicao | desfazer
	section: varchar({ length: 12 }),
	byUserId: int(),
	at: datetime({ mode: 'string' }).notNull(),
	summary: varchar({ length: 500 }),
	countsJson: text(),
	changesJson: mediumtext(),
	undoOfId: int(),
	undoneAt: datetime({ mode: 'string' }),
	undoneById: int(),
},
(table) => [
	index("idx_central_imports_at").on(table.at),
]);
