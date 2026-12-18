/**
 * Central Vodafone: as chamadas que a consola registou até dezembro de 2026
 * (página Central, só leitura), as que vêm dos avisos do portal One Net
 * (registo, perdidas e aviso no ecrã; atrás de interruptores) e a configuração
 * do recetor (só o super admin). A ligação antiga da consola ("Sugar CRM", toque e Xsi) saiu.
 */
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { protectedProcedure, router } from "./_core/trpc";
import { getDb, logActivity } from "./db";
import { CENTRAL_CALL_MONTHS, centralPersonHref, employeeFichaHref, parseContactRef } from "../shared/centralCalls";
import { lisbonDayOf, lisbonMidnightUtcMs } from "../shared/lisbonDay";
import { can } from "../shared/access";
import { countCalls } from "../shared/centralPhoneCalls";
import type { Targets } from "./centralOneNetCalls";

const superOnly = protectedProcedure.use(({ ctx, next }) => {
  if (ctx.user.role !== "super_admin") throw new TRPCError({ code: "FORBIDDEN", message: "Só o super admin gere a central." });
  return next({ ctx });
});
const rowsOf = (res: unknown): any[] => {
  const r = Array.isArray(res) ? res[0] : (res as any)?.rows ?? res;
  return Array.isArray(r) ? r : [];
};
async function dbOrThrow() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de dados indisponível." });
  return db;
}
const utc = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");
const iso = (v: unknown) => (v ? `${String(v).replace(" ", "T").slice(0, 19)}Z` : null);

type Db = Awaited<ReturnType<typeof dbOrThrow>>;
interface CallContact { name: string; kind: "Equipa" | "Cliente" | "Contacto" | "Sem ficha" | "Interna"; href: string | null }
/** 39e: com quem foi cada chamada (ficha do RH, cliente ou contacto do CRM), lido por lotes. */
async function callContacts(db: Db, refs: Array<string | null>): Promise<Map<string, CallContact>> {
  const out = new Map<string, CallContact>();
  const ids = { emp: new Set<number>(), crm: new Set<number>(), ct: new Set<number>() };
  for (const r of refs) {
    const p = parseContactRef(r);
    if (!p) continue;
    if (p.kind === "tel") out.set(String(r), { name: `+${p.id}`, kind: "Sem ficha", href: null });
    else if (p.kind === "ext") out.set(String(r), { name: `Extensão ${p.id}`, kind: "Interna", href: null }); // 39f
    else ids[p.kind].add(Number(p.id));
  }
  const list = (s: Set<number>) => sql.join([...s].map((n) => sql`${n}`), sql`, `);
  const read = async (q: ReturnType<typeof sql>) => rowsOf(await db.execute(q).catch(() => [[]]));
  if (ids.emp.size) for (const e of await read(sql`SELECT id, fullName FROM employees WHERE id IN (${list(ids.emp)})`))
    out.set(`emp-${e.id}`, { name: String(e.fullName ?? `Ficha #${e.id}`), kind: "Equipa", href: employeeFichaHref(Number(e.id)) });
  if (ids.crm.size) for (const c of await read(sql`SELECT id, displayName, firstName, lastName FROM crm_clients WHERE id IN (${list(ids.crm)})`))
    out.set(`crm-${c.id}`, { name: String(c.displayName || `${c.firstName ?? ""} ${c.lastName ?? ""}`.trim() || `Cliente #${c.id}`), kind: "Cliente", href: `/clientes/${c.id}` });
  if (ids.ct.size) for (const c of await read(sql`SELECT id, name FROM crm_contacts WHERE id IN (${list(ids.ct)})`))
    out.set(`ct-${c.id}`, { name: String(c.name ?? `Contacto #${c.id}`), kind: "Contacto", href: "/clientes" });
  return out;
}

/**
 * Jorge (14 out 2026): o nome de quem atendeu/fez a chamada leva à ficha dessa
 * pessoa. Conta da dashboard → ficha RH (a principal `employees.userId` ou uma
 * conta extra em `employee_accounts`; a ficha ativa primeiro). Sem ficha → null.
 */
async function employeeOfUsers(db: Db, userIds: number[]): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  const ids = [...new Set(userIds.filter((n) => Number.isInteger(n) && n > 0))];
  if (!ids.length) return out;
  const list = sql.join(ids.map((n) => sql`${n}`), sql`, `);
  const rows = rowsOf(await db.execute(sql`SELECT x.userId, x.employeeId FROM (
        SELECT e.userId AS userId, e.id AS employeeId, e.isActive AS isActive, 0 AS viaAlias FROM employees e WHERE e.userId IN (${list})
        UNION ALL
        SELECT ea.userId AS userId, e.id AS employeeId, e.isActive AS isActive, 1 AS viaAlias FROM employee_accounts ea JOIN employees e ON e.id = ea.employeeId WHERE ea.userId IN (${list})
      ) x ORDER BY x.isActive DESC, x.viaAlias ASC, x.employeeId ASC`).catch(() => [[]]));
  for (const r of rows) {
    const u = Number(r.userId);
    if (!out.has(u)) out.set(u, Number(r.employeeId));
  }
  return out;
}

/**
 * O registo de chamadas para quem pede: alcance "own" → só os números em que a
 * pessoa está; "national" → todos. Com o interruptor desligado, recusa sem ler nada.
 */
async function liveAccess(user: { id: number; role: string }, action: "view" | "edit" = "view") {
  const { requireAccess } = await import("./_core/access");
  const seesAll = requireAccess(user, "central", action, { allowOwn: true }) === "national";
  const calls = await import("./centralOneNetCalls");
  if (!(await calls.centralCallsEnabled())) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "O registo de chamadas da central está desligado." });
  // "Mostrar as chamadas à equipa" desligado: só o super admin; os outros recebem vazio, sem ler a BD
  if (!(await calls.centralCallsVisibleTo(user))) return { calls, hidden: true as const, db: null, seesAll: false, targets: [] as string[] };
  const db = await dbOrThrow();
  const targets: Targets = seesAll ? null : await calls.numbersOfUser(db, user.id);
  return { calls, hidden: false as const, db, seesAll, targets };
}
/** Um erro da BD leva os valores da consulta (telefones) na mensagem: aqui só sai o código. */
async function readable<T>(work: () => Promise<T>): Promise<T> {
  try { return await work(); } catch (e) {
    if (e instanceof TRPCError) throw e;
    const { centralErrCode } = await import("./centralOneNetCalls");
    const code = centralErrCode(e);
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: code === "ER_NO_SUCH_TABLE" || code === "ER_BAD_FIELD_ERROR"
      ? "As tabelas das chamadas ainda não existem nesta base de dados (migração 0960 por aplicar)." : `A base de dados não respondeu (${code}).` });
  }
}
const toIso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
/** Fase 3A: só o super admin vê a chave e o telefone dos números nossos. */
const isSuperAdmin = (user: { role: string }) => user.role === "super_admin";

/** A lista de números (só super admin): conflitos e dados inválidos com a mensagem certa; erros da BD só com o código. */
async function linesCall<T>(work: (lines: typeof import("./centralLines"), db: Db) => Promise<T>): Promise<T> {
  const lines = await import("./centralLines");
  try { return await work(lines, await dbOrThrow()); } catch (e) {
    if (e instanceof TRPCError) throw e;
    if (e instanceof lines.CentralLinesConflict) throw new TRPCError({ code: "CONFLICT", message: e.message });
    if (e instanceof lines.CentralLinesInvalid) throw new TRPCError({ code: "BAD_REQUEST", message: e.message });
    const { centralErrCode } = await import("./centralOneNetCalls");
    const code = centralErrCode(e);
    if (code === "ER_DUP_ENTRY") throw new TRPCError({ code: "CONFLICT", message: "Ficava o mesmo número ativo duas vezes. Nada foi gravado: revê os conflitos." });
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: code === "ER_NO_SUCH_TABLE" || code === "ER_BAD_FIELD_ERROR"
      ? "As tabelas da lista de números ainda não existem nesta base de dados (migração 0965 por aplicar)." : `A base de dados não respondeu (${code}).` });
  }
}
const log = (userId: number, details: string, entityId?: number) => logActivity({ userId, action: "update", entity: "central_lines", entityId, details: details.slice(0, 500) }).catch(() => null);
const importOptions = z.object({
  confirmMoves: z.boolean().default(false), confirmConflicts: z.boolean().default(false), deactivateMissing: z.boolean().default(false),
  confirmPhoneChanges: z.boolean().default(false),
  expectedUsers: z.number().int().min(0).max(1000).nullish(),
});
const LINE_KIND = z.enum(["pessoa", "mesa", "pda", "portao", "fila", "marca", "outra"]);
const LINE_DEVICE = z.enum(["fixo", "telemovel", "computador", "empresa"]);

export const centralRouter = router({
  /**
   * Lote 45 (Jorge: "cada um vê as SUAS chamadas, nós vemos todas"): as chamadas
   * que a consola registou (até dezembro de 2026). Módulo "central": alcance "own" → só as da pessoa;
   * "national" (admin, super admin) → todas, com filtro por pessoa. Só lê.
   */
  myCalls: protectedProcedure
    .input(z.object({
      /** Um mês (Lisboa); sem mês → tudo. */
      month: z.enum(CENTRAL_CALL_MONTHS.map((m) => m.value) as [string, ...string[]]).nullish(),
      direction: z.enum(["in", "out"]).nullish(),
      userId: z.number().int().positive().nullish(),
    }).default({}))
    .query(async ({ ctx, input }) => {
      const { requireAccess } = await import("./_core/access");
      // "own" → só as da própria pessoa; "national" (admin, super admin) → todas.
      const seesAll = requireAccess(ctx.user, "central", "view", { allowOwn: true }) === "national";
      const db = await dbOrThrow();
      const who = seesAll ? (input.userId ?? null) : ctx.user.id;
      const month = CENTRAL_CALL_MONTHS.find((m) => m.value === input.month);
      const where = sql`1 = 1 ${month ? sql`AND c.startedAt >= ${utc(lisbonMidnightUtcMs(month.from))} AND c.startedAt < ${utc(lisbonMidnightUtcMs(month.to))}` : sql``} ${who != null ? sql`AND c.userId = ${who}` : sql``} ${input.direction ? sql`AND c.direction = ${input.direction}` : sql``}`;
      const calls = rowsOf(await db.execute(sql`SELECT c.id, c.userId, c.direction, c.held, c.startedAt, c.durationS, c.phone, c.contactRef, u.name AS userName
          FROM central_calls c LEFT JOIN users u ON u.id = c.userId
          WHERE ${where}
          ORDER BY c.startedAt DESC LIMIT 500`));
      // Os totais contam todas, não só as 500 da lista.
      const t = rowsOf(await db.execute(sql`SELECT SUM(c.direction = 'in') AS nIn, SUM(c.direction = 'out') AS nOut, SUM(GREATEST(COALESCE(c.durationS, 0), 0)) AS durationS
          FROM central_calls c WHERE ${where}`))[0];
      const contacts = await callContacts(db, calls.map((c) => (c.contactRef ? String(c.contactRef) : null)));
      // Só quem vê a coluna "Quem" (todas as chamadas) precisa de saber a ficha de cada pessoa.
      const fichas = seesAll ? await employeeOfUsers(db, calls.map((c) => Number(c.userId))) : new Map<number, number>();
      const people = seesAll
        ? rowsOf(await db.execute(sql`SELECT DISTINCT a.userId, u.name FROM central_accounts a LEFT JOIN users u ON u.id = a.userId ORDER BY u.name LIMIT 200`))
          .map((p) => ({ userId: Number(p.userId), name: String(p.name ?? `#${p.userId}`) }))
        : [];
      const rows = calls.map((c) => ({
        id: Number(c.id), userId: Number(c.userId), userName: c.userName ? String(c.userName) : null,
        userHref: seesAll ? centralPersonHref(fichas.get(Number(c.userId)), Number(c.userId)) : null,
        direction: c.direction === "out" ? "out" as const : "in" as const, held: Number(c.held) === 1, startedAt: iso(c.startedAt),
        durationS: c.durationS == null ? null : Number(c.durationS), phone: c.phone ? String(c.phone) : null,
        contact: c.contactRef ? contacts.get(String(c.contactRef)) ?? null : null,
      }));
      return { seesAll, people, calls: rows, truncated: calls.length >= 500, totals: { in: Number(t?.nIn ?? 0), out: Number(t?.nOut ?? 0), durationS: Number(t?.durationS ?? 0) } };
    }),

  // ── Chamadas dos avisos do portal One Net (interruptores CENTRAL_ONENET_CALLS e CENTRAL_ONENET_POPUP) ──
  /** O que está ligado para esta pessoa. Tudo desligado → responde sem ir à BD. */
  setup: protectedProcedure.query(async ({ ctx }) => {
    const { requireAccess } = await import("./_core/access");
    requireAccess(ctx.user, "central", "view", { allowOwn: true });
    const { centralCallsEnabled } = await import("./centralOneNetCalls");
    if (!(await centralCallsEnabled())) return { calls: false, popup: false, hidden: false };
    // "Mostrar as chamadas à equipa" desligado: só o super admin vê; os outros ficam com o histórico e uma frase
    const { centralCallsVisibleTo } = await import("./centralOneNetCalls");
    if (!(await centralCallsVisibleTo(ctx.user))) return { calls: false, popup: false, hidden: true };
    const { popupNumbers } = await import("./centralCallStream");
    return { calls: true, popup: (await popupNumbers(ctx.user).catch(() => [])).length > 0, hidden: false };
  }),

  /** As chamadas dos números que a pessoa vê. */
  calls: protectedProcedure
    .input(z.object({
      period: z.enum(["hoje", "7d", "30d", "tudo"]).default("7d"),
      direction: z.enum(["in", "out"]).nullish(),
      filter: z.enum(["all", "answered", "missed", "not_answered"]).default("all"),
      target: z.string().max(64).nullish(),
    }).prefault({}))
    .query(({ ctx, input }) => readable(async () => {
      const access = await liveAccess(ctx.user);
      if (access.hidden) return { seesAll: false, truncated: false, hidden: true, numbers: [], calls: [] };
      const { calls, db, seesAll, targets } = access;
      await calls.sweepBriefly(db);
      const all = await calls.listNumbers(db);
      const lines = await import("./centralLines");
      const book = await lines.loadLineBook(db, all);
      const superAdmin = isSuperAdmin(ctx.user);
      const numbers = targets === null ? all : all.filter((n) => targets.includes(n.target));
      // o filtro chega como a lista o mandou (a quem não é super admin, sem o telefone do número)
      const wanted = input.target ? lines.resolveTargetFilter(book, input.target, numbers.map((n) => n.target), superAdmin) : null;
      const { rows, truncated } = input.target && !wanted ? { rows: [], truncated: false }
        : await calls.listCalls(db, targets, { period: input.period, direction: input.direction ?? null, filter: input.filter, target: wanted });
      const parties = rows.map((c) => ({ ...c, internal: c.internal || lines.isOurRemote(book, c.remoteE164) }));
      const { callerNames, partyView } = await import("./centralCallerNames");
      const who = await callerNames(db, ctx.user, parties, book);
      const view = (t: string) => lines.targetView(book, t, superAdmin);
      return {
        seesAll, truncated, hidden: false,
        numbers: numbers.map((n) => { const v = view(n.target); return { target: v.id, code: v.code, name: v.name, probable: v.probable, people: n.people.map((p) => p.name) }; }),
        calls: parties.map((c) => ({ id: c.id, target: view(c.target).id, direction: c.direction, state: c.state, startedAt: toIso(c.startedAt)!, talkS: c.talkS, internal: c.internal, who: who(c), ...partyView(c, superAdmin) })),
      };
    })),

  /**
   * As perdidas de fora. Por tratar: juntas por número de telefone. Já tratadas:
   * cada marcação à parte (quem e quando), para o "Desfazer" repor só essa.
   */
  missed: protectedProcedure
    .input(z.object({ handled: z.boolean().default(false) }).prefault({}))
    .query(({ ctx, input }) => readable(async () => {
      const access = await liveAccess(ctx.user);
      if (access.hidden) return { seesAll: false, truncated: false, hidden: true, hasNumbers: false, canMark: false, groups: [] };
      const { calls, db, seesAll, targets } = access;
      await calls.sweepBriefly(db);
      const all = await calls.listNumbers(db);
      const lines = await import("./centralLines");
      const book = await lines.loadLineBook(db, all);
      const superAdmin = isSuperAdmin(ctx.user);
      // os números nossos saem no próprio SQL (antes do LIMIT), com a mesma regra da contagem
      const { rows, truncated } = await calls.listMissed(db, targets, input.handled, Date.now(), (c) => lines.ourRemoteSql(book, c));
      const { callerNames, partyKey, partyNumber } = await import("./centralCallerNames");
      const { withOverrides } = await import("./_core/access");
      const parties = rows.map((r) => ({ ...r, internal: false }));
      const who = await callerNames(db, ctx.user, parties, book);
      const groups = new Map<string, typeof parties>();
      for (const r of parties) {
        const key = input.handled ? `${partyKey(r)}|${r.handledAt}|${r.handledById}` : partyKey(r);
        groups.set(key, [...(groups.get(key) ?? []), r]);
      }
      const view = (t: string) => { const v = lines.targetView(book, t, superAdmin); return { target: v.id, code: v.code, name: v.name, probable: v.probable }; };
      return {
        seesAll, truncated, hidden: false, hasNumbers: targets === null || targets.length > 0,
        canMark: can(withOverrides(ctx.user), "central", "edit"),
        groups: [...groups.entries()].map(([key, list]) => {
          const number = partyNumber(list[0]);
          return {
            key, ...number, who: who(list[0]), ids: list.map((r) => r.id), times: countCalls(list, !number.hidden), lastAt: toIso(list[0].startedAt)!,
            numbers: [...new Set(list.map((r) => r.target))].map(view),
            handledBy: list[0].handledBy, handledAt: toIso(list[0].handledAt),
            mark: list[0].handledAt !== null && list[0].handledById !== null ? { at: list[0].handledAt, by: list[0].handledById } : null,
          };
        }),
      };
    })),

  /** Quantos números de telefone têm perdidas por tratar: só a contagem do separador, sem nomes. */
  missedCount: protectedProcedure.query(({ ctx }) => readable(async () => {
    const access = await liveAccess(ctx.user);
    if (access.hidden) return 0;
    const { calls, db, targets } = access;
    const { partyKey } = await import("./centralCallerNames");
    const lines = await import("./centralLines");
    const book = await lines.loadLineBook(db);
    return new Set((await calls.missedPhones(db, targets, Date.now(), (c) => lines.ourRemoteSql(book, c))).map(partyKey)).size;
  })),

  /** "Já tratei" e desfazer. Só perdidas de números que a pessoa vê; basta uma de outro número para recusar tudo. Devolve as que mudaram e a marcação, para o "Desfazer": só desfaz a marcação que a pessoa viu (`mark`). */
  missedHandled: protectedProcedure
    .input(z.object({ ids: z.array(z.number().int().positive()).min(1).max(500), handled: z.boolean(), mark: z.object({ at: z.number().int().positive(), by: z.number().int().positive() }).optional() }).refine((x) => x.handled || x.mark, "Falta dizer que marcação se desfaz."))
    .mutation(({ ctx, input }) => readable(async () => {
      const access = await liveAccess(ctx.user, "edit");
      if (access.hidden) throw new TRPCError({ code: "FORBIDDEN", message: "As chamadas da central ainda não estão disponíveis." });
      const { calls, db, targets } = access;
      const mark = !input.handled && input.mark ? input.mark : { at: Math.floor(Date.now() / 1000) * 1000, by: ctx.user.id };
      const done = await calls.setMissedHandled(db, targets, input.ids, input.handled, mark);
      if (done === "forbidden") throw new TRPCError({ code: "FORBIDDEN", message: "Essa chamada perdida não é de um número teu." });
      if (done.ids.length) await logActivity({ userId: ctx.user.id, action: "update", entity: "central_missed", entityId: done.ids[0],
        details: `${done.calls === 1 ? "1 chamada perdida" : `${done.calls} chamadas perdidas`} da central ${input.handled ? "marcadas como tratadas" : "de volta à lista por tratar"}` }).catch(() => null);
      return { ids: done.ids, mark };
    })),

  /** As que estão a tocar num número da própria pessoa (aviso no ecrã). Só as dela, mesmo para quem vê todas as chamadas. `on: false` = já não há nada para ouvir. */
  ringing: protectedProcedure.query(({ ctx }) => readable(async () => {
    const { popupNumbers } = await import("./centralCallStream");
    const targets = await popupNumbers(ctx.user);
    if (!targets.length) return { on: false, calls: [] };
    const { listNumbers, liveCallsFor } = await import("./centralOneNetCalls");
    const db = await dbOrThrow();
    const live = await liveCallsFor(db, targets);
    if (!live.length) return { on: true, calls: [] };
    const { callerNames, partyView } = await import("./centralCallerNames");
    const lines = await import("./centralLines");
    const book = await lines.loadLineBook(db, await listNumbers(db));
    const superAdmin = isSuperAdmin(ctx.user);
    // um número nosso a ligar é interno: sem cliente, sem reserva
    const parties = live.map((c) => ({ ...c, internal: c.internal || lines.isOurRemote(book, c.remoteE164) }));
    const who = await callerNames(db, ctx.user, parties, book);
    const now = Date.now();
    return { on: true, calls: parties.map((c) => {
      const t = lines.targetView(book, c.target, superAdmin);
      return { id: c.id, state: c.state, expiresInMs: c.expiresAt - now, target: t.id, targetCode: t.code, targetName: t.name, targetProbable: t.probable, external: !!c.remoteE164 && !c.internal, who: who(c), ...partyView(c, superAdmin) };
    }) };
  })),

  /** A reserva de quem está a ligar, à parte: o aviso não espera pela BD da Multipark. */
  ringingBooking: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(({ ctx, input }) => readable(async () => {
      const { popupNumbers } = await import("./centralCallStream");
      const { liveCallsFor } = await import("./centralOneNetCalls");
      const db = await dbOrThrow();
      const call = (await liveCallsFor(db, await popupNumbers(ctx.user))).find((c) => c.id === input.id);
      if (!call?.remoteE164 || call.internal) return { status: "not_ringing" as const };
      // de um número nosso não se procura reserva (a mesma regra das perdidas)
      const lines = await import("./centralLines");
      if (lines.isOurRemote(await lines.loadLineBook(db), call.remoteE164)) return { status: "not_ringing" as const };
      const { bookingOfCaller } = await import("./centralCallerNames");
      return bookingOfCaller(ctx.user, call.remoteE164);
    })),

  // ── Configuração (só o super admin) ──
  /** Os números da central, quem os atende e quem se pode pôr. */
  onenetNumbers: superOnly.query(() => readable(async () => {
    const { listNumbers } = await import("./centralOneNetCalls");
    const db = await dbOrThrow();
    // Quem tem acesso à Central pelo papel ou por permissão própria: aos outros, pô-los num número não servia de nada
    const users = rowsOf(await db.execute(sql`SELECT u.id, u.name, u.email, u.role, p.permission, p.mode, p.scope, p.actions, p.expiresOn
        FROM users u LEFT JOIN user_permissions p ON p.userId = u.id AND p.permission = 'module.central' WHERE u.isActive = 1 ORDER BY u.name LIMIT 2000`));
    const { moduleOverridesFromRows, toPermissionRow } = await import("./db");
    const today = lisbonDayOf(Date.now());
    const hasCentral = (u: any) => can({ role: String(u.role), accessOverrides: u.permission ? moduleOverridesFromRows([toPermissionRow(u)], today) : null }, "central");
    return {
      numbers: await listNumbers(db),
      users: users.filter(hasCentral).map((u) => ({ id: Number(u.id), name: String(u.name || u.email || `#${u.id}`) })),
    };
  })),
  onenetNumberName: superOnly
    .input(z.object({ target: z.string().min(1).max(64), name: z.string().trim().max(80) }))
    .mutation(({ ctx, input }) => readable(async () => {
      const db = await dbOrThrow();
      await db.execute(sql`UPDATE central_numbers SET name = ${input.name || null}, updatedById = ${ctx.user.id}, updatedAt = ${utc(Date.now())} WHERE target = ${input.target}`);
      await logActivity({ userId: ctx.user.id, action: "update", entity: "central_numbers", details: `Número da central ${input.target}: ${input.name ? `nome "${input.name}"` : "sem nome"}` }).catch(() => null);
      return { ok: true };
    })),
  /** Pôr ou tirar uma pessoa de um número. Tirar só marca a data. */
  onenetNumberPerson: superOnly
    .input(z.object({ target: z.string().min(1).max(64), userId: z.number().int().positive(), on: z.boolean() }))
    .mutation(({ ctx, input }) => readable(async () => {
      const db = await dbOrThrow();
      const now = utc(Date.now());
      if (input.on) {
        const ok = rowsOf(await db.execute(sql`SELECT n.target, u.name FROM central_numbers n JOIN users u ON u.id = ${input.userId} AND u.isActive = 1 WHERE n.target = ${input.target}`))[0];
        if (!ok) throw new TRPCError({ code: "NOT_FOUND", message: "Esse número ou essa pessoa já não existe." });
        await db.execute(sql`INSERT INTO central_number_people (target, userId, addedById, addedAt) VALUES (${input.target}, ${input.userId}, ${ctx.user.id}, ${now})
            ON DUPLICATE KEY UPDATE addedById = IF(removedAt IS NULL, addedById, VALUES(addedById)), addedAt = IF(removedAt IS NULL, addedAt, VALUES(addedAt)), removedById = NULL, removedAt = NULL`);
      } else {
        await db.execute(sql`UPDATE central_number_people SET removedById = ${ctx.user.id}, removedAt = ${now} WHERE target = ${input.target} AND userId = ${input.userId} AND removedAt IS NULL`);
      }
      await logActivity({ userId: ctx.user.id, action: "update", entity: "central_numbers", entityId: input.userId, details: `Número da central ${input.target}: conta #${input.userId} ${input.on ? "acrescentada" : "tirada"}` }).catch(() => null);
      return { ok: true };
    })),

  // ── Fase 3A: a lista de números da central (linhas), só o super admin ──
  /** As linhas com os números, as últimas operações (com desfazer) e quantas chaves antigas há. */
  onenetLines: superOnly.query(() => linesCall(async (lines, db) => {
    const d = db as any;
    // a contagem das chaves antigas falha sozinha: o ecrã abre na mesma, sem o aviso
    const [list, operations, oldKeys] = await Promise.all([lines.listLines(d), lines.listOperations(d), lines.countOldKeys(d).catch((e: unknown) => {
      console.warn("[central-linhas] chaves antigas por contar:", (e as { code?: string })?.code ?? "erro");
      return null;
    })]);
    return { ...list, operations, oldKeys };
  })),
  /** As fichas que se podem ligar a uma linha: só id e nome. */
  onenetLineEmployees: superOnly.query(() => linesCall((lines, db) => lines.linkableEmployees(db as any))),
  /** Pré-visualização da colagem de uma tabela do portal (não grava nada). */
  onenetLinesImportPreview: superOnly
    .input(z.object({ text: z.string().min(1).max(400_000), options: importOptions }))
    .mutation(({ input }) => linesCall((lines, db) => lines.previewImport(db as any, input.text, input.options))),
  onenetLinesImportApply: superOnly
    .input(z.object({ text: z.string().min(1).max(400_000), options: importOptions, stamp: z.string().min(1).max(64) }))
    .mutation(({ ctx, input }) => linesCall(async (lines, db) => {
      const r = await lines.applyImport(db as any, ctx.user.id, input.text, input.options, input.stamp);
      await log(ctx.user.id, `Lista de números da central: importação #${r.id} (${r.counts.newNumbers} novos, ${r.counts.changed} mudados)`, r.id);
      return r;
    })),
  /** Curtos antigos dos computadores (antigo ; novo): pré-visualizar e juntar às linhas dos novos. */
  onenetOldShortsPreview: superOnly
    .input(z.object({ text: z.string().min(1).max(50_000) }))
    .mutation(({ input }) => linesCall((lines, db) => lines.previewOldShorts(db as any, input.text))),
  onenetOldShortsApply: superOnly
    .input(z.object({ text: z.string().min(1).max(50_000), stamp: z.string().min(1).max(64) }))
    .mutation(({ ctx, input }) => linesCall(async (lines, db) => {
      const r = await lines.applyOldShorts(db as any, ctx.user.id, input.text, input.stamp);
      await log(ctx.user.id, `Lista de números da central: ${r.added} curtos antigos juntos (operação #${r.id})`, r.id);
      return r;
    })),
  /** Nome, tipo, cidade, quem usa (colaborador / extra / ninguém) e ativa. */
  onenetLineEdit: superOnly
    .input(z.object({
      id: z.number().int().positive(), version: z.number().int().min(0),
      displayName: z.string().max(80).optional(), kind: LINE_KIND.optional(), city: z.enum(["lisbon", "porto", "faro"]).nullable().optional(),
      holder: z.enum(["colaborador", "extra", "nenhum"]).optional(), employeeId: z.number().int().positive().nullable().optional(), active: z.boolean().optional(),
    }))
    .mutation(({ ctx, input }) => linesCall(async (lines, db) => {
      const r = await lines.editLine(db as any, ctx.user.id, input);
      if (r.operationId) await log(ctx.user.id, `Lista de números da central: linha #${input.id} editada (operação #${r.operationId})`, input.id);
      return r;
    })),
  onenetLineNumberEdit: superOnly
    .input(z.object({ id: z.number().int().positive(), version: z.number().int().min(0), device: LINE_DEVICE.optional(), active: z.boolean().optional(), note: z.string().max(80).nullable().optional() }))
    .mutation(({ ctx, input }) => linesCall(async (lines, db) => {
      const r = await lines.editNumber(db as any, ctx.user.id, input);
      if (r.operationId) await log(ctx.user.id, `Lista de números da central: número #${input.id} editado (operação #${r.operationId})`, input.id);
      return r;
    })),
  onenetLineNumberAdd: superOnly
    .input(z.object({ lineId: z.number().int().positive(), shortCode: z.string().min(1).max(20), publicNumber: z.string().max(20).nullish(), device: LINE_DEVICE, note: z.string().max(80).nullish() }))
    .mutation(({ ctx, input }) => linesCall(async (lines, db) => {
      const r = await lines.addManualNumber(db as any, ctx.user.id, input);
      await log(ctx.user.id, `Lista de números da central: número acrescentado à mão na linha #${input.lineId} (operação #${r.operationId})`, input.lineId);
      return r;
    })),
  /** Separar números para uma linha nova, ou mudá-los para outra linha. */
  onenetLineNumbersMove: superOnly
    .input(z.object({ numbers: z.array(z.object({ id: z.number().int().positive(), version: z.number().int().min(0) })).min(1).max(50), toLineId: z.number().int().positive().nullish(), newLineName: z.string().max(80).nullish() }))
    .mutation(({ ctx, input }) => linesCall(async (lines, db) => {
      const r = await lines.moveNumbers(db as any, ctx.user.id, input);
      await log(ctx.user.id, `Lista de números da central: ${input.numbers.length} número(s) mudados para a linha #${r.lineId} (operação #${r.operationId})`, r.lineId);
      return r;
    })),
  onenetLinesJoin: superOnly
    .input(z.object({ fromId: z.number().int().positive(), fromVersion: z.number().int().min(0), intoId: z.number().int().positive(), intoVersion: z.number().int().min(0) }))
    .mutation(({ ctx, input }) => linesCall(async (lines, db) => {
      const r = await lines.joinLines(db as any, ctx.user.id, input);
      await log(ctx.user.id, `Lista de números da central: linha #${input.fromId} junta à #${input.intoId} (operação #${r.operationId})`, input.intoId);
      return r;
    })),
  /** "Usar o nome da linha": limpa os nomes antigos por número desta linha (com desfazer). */
  onenetLineUseName: superOnly
    .input(z.object({ lineId: z.number().int().positive() }))
    .mutation(({ ctx, input }) => linesCall(async (lines, db) => {
      const r = await lines.useLineName(db as any, ctx.user.id, input.lineId);
      if (r.operationId) await log(ctx.user.id, `Lista de números da central: ${r.cleared} nome(s) antigo(s) por número limpos na linha #${input.lineId} (operação #${r.operationId})`, input.lineId);
      return r;
    })),
  /** Desfazer uma importação, correção ou edição: por id e por tipo. */
  onenetLinesUndo: superOnly
    .input(z.object({ id: z.number().int().positive(), kind: z.enum(["importacao", "correcao", "edicao"]) }))
    .mutation(({ ctx, input }) => linesCall(async (lines, db) => {
      const r = await lines.undoOperation(db as any, ctx.user.id, input.id, input.kind);
      await log(ctx.user.id, `Lista de números da central: operação #${input.id} desfeita (${r.undone} mudanças)`, input.id);
      return r;
    })),
  /** "Corrigir chaves antigas" ("+" e 8 algarismos), com cópia para desfazer. */
  onenetOldKeysFix: superOnly.mutation(({ ctx }) => linesCall(async (lines, db) => {
    const r = await lines.fixOldKeys(db as any, ctx.user.id);
    await log(ctx.user.id, `Central: chaves antigas corrigidas (operação #${r.id}: ${r.fixed.calls} chamadas, ${r.fixed.numbers} números, ${r.fixed.people} pessoas; ${r.kept.length} ficaram; faltam ${r.remaining})`, r.id);
    return r;
  })),

  // ── "Integração CRM" do portal One Net: o recetor ──
  /** Estado do recetor, acesso (nunca a palavra-passe) e os últimos 50 pedidos. */
  onenetStatus: superOnly.query(async () => {
    const { oneNetErrorMessage, oneNetView } = await import("./centralOneNet");
    try { return await oneNetView(); } catch (e) { throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: oneNetErrorMessage(e) }); }
  }),

  /** Gera ou substitui o acesso do portal; devolve a palavra-passe UMA vez. */
  onenetGenerate: superOnly
    .input(z.object({ replace: z.boolean().default(false) }))
    .mutation(async ({ ctx, input }) => {
      const { generateOneNetCredential, oneNetErrorMessage } = await import("./centralOneNet");
      let r: Awaited<ReturnType<typeof generateOneNetCredential>>;
      // sem a causa: a mensagem do erro da BD traz os valores da consulta (o hash)
      try { r = await generateOneNetCredential(ctx.user.id, input.replace); } catch (e) { throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: `Não deu para gerar a palavra-passe. ${oneNetErrorMessage(e)}` }); }
      if (!r.ok) throw new TRPCError({ code: "CONFLICT", message: r.reason === "race"
        ? "Outra pessoa (ou outro separador) gerou uma palavra-passe ao mesmo tempo. Vale essa, não a deste pedido. Se não a tens, gera outra."
        : "Já existe uma palavra-passe. Confirma que a queres substituir (a antiga deixa de funcionar)." });
      await logActivity({ userId: ctx.user.id, action: r.replaced ? "update" : "create", entity: "central_onenet",
        details: `Acesso "${r.username}" do portal One Net ${r.replaced ? "substituído (o anterior deixou de valer)" : "criado"}` }).catch(() => null);
      return { username: r.username, password: r.password };
    }),
});
