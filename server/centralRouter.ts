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
  const db = await dbOrThrow();
  const targets: Targets = seesAll ? null : await calls.numbersOfUser(db, user.id);
  return { calls, db, seesAll, targets };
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
    if (!(await centralCallsEnabled())) return { calls: false, popup: false };
    const { popupNumbers } = await import("./centralCallStream");
    return { calls: true, popup: (await popupNumbers(ctx.user).catch(() => [])).length > 0 };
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
      const { calls, db, seesAll, targets } = await liveAccess(ctx.user);
      await calls.sweepBriefly(db);
      const [{ rows, truncated }, all] = await Promise.all([
        calls.listCalls(db, targets, { period: input.period, direction: input.direction ?? null, filter: input.filter, target: input.target || null }), calls.listNumbers(db)]);
      const { callerNames, partyNumber } = await import("./centralCallerNames");
      const who = await callerNames(db, ctx.user, rows, all);
      const numbers = targets === null ? all : all.filter((n) => targets.includes(n.target));
      return {
        seesAll, truncated, numbers: numbers.map((n) => ({ target: n.target, name: n.name, people: n.people.map((p) => p.name) })),
        calls: rows.map((c) => ({ id: c.id, target: c.target, direction: c.direction, state: c.state, startedAt: toIso(c.startedAt)!, talkS: c.talkS, internal: c.internal, who: who(c), ...partyNumber(c) })),
      };
    })),

  /**
   * As perdidas de fora. Por tratar: juntas por número de telefone. Já tratadas:
   * cada marcação à parte (quem e quando), para o "Desfazer" repor só essa.
   */
  missed: protectedProcedure
    .input(z.object({ handled: z.boolean().default(false) }).prefault({}))
    .query(({ ctx, input }) => readable(async () => {
      const { calls, db, seesAll, targets } = await liveAccess(ctx.user);
      await calls.sweepBriefly(db);
      const [{ rows, truncated }, all] = await Promise.all([calls.listMissed(db, targets, input.handled), calls.listNumbers(db)]);
      const { callerNames, partyKey, partyNumber } = await import("./centralCallerNames");
      const { withOverrides } = await import("./_core/access");
      const parties = rows.map((r) => ({ ...r, internal: false }));
      const who = await callerNames(db, ctx.user, parties, all);
      const groups = new Map<string, typeof parties>();
      for (const r of parties) {
        const key = input.handled ? `${partyKey(r)}|${r.handledAt}|${r.handledById}` : partyKey(r);
        groups.set(key, [...(groups.get(key) ?? []), r]);
      }
      const label = new Map(all.map((n) => [n.target, n.name]));
      return {
        seesAll, truncated, hasNumbers: targets === null || targets.length > 0,
        canMark: can(withOverrides(ctx.user), "central", "edit"),
        groups: [...groups.entries()].map(([key, list]) => {
          const number = partyNumber(list[0]);
          return {
            key, ...number, who: who(list[0]), ids: list.map((r) => r.id), times: countCalls(list, !number.hidden), lastAt: toIso(list[0].startedAt)!,
            numbers: [...new Set(list.map((r) => r.target))].map((t) => ({ target: t, name: label.get(t) ?? null })),
            handledBy: list[0].handledBy, handledAt: toIso(list[0].handledAt),
            mark: list[0].handledAt !== null && list[0].handledById !== null ? { at: list[0].handledAt, by: list[0].handledById } : null,
          };
        }),
      };
    })),

  /** Quantos números de telefone têm perdidas por tratar: só a contagem do separador, sem nomes. */
  missedCount: protectedProcedure.query(({ ctx }) => readable(async () => {
    const { calls, db, targets } = await liveAccess(ctx.user);
    const { partyKey } = await import("./centralCallerNames");
    return new Set((await calls.missedPhones(db, targets)).map(partyKey)).size;
  })),

  /** "Já tratei" e desfazer. Só perdidas de números que a pessoa vê; basta uma de outro número para recusar tudo. Devolve as que mudaram e a marcação, para o "Desfazer": só desfaz a marcação que a pessoa viu (`mark`). */
  missedHandled: protectedProcedure
    .input(z.object({ ids: z.array(z.number().int().positive()).min(1).max(500), handled: z.boolean(), mark: z.object({ at: z.number().int().positive(), by: z.number().int().positive() }).optional() }).refine((x) => x.handled || x.mark, "Falta dizer que marcação se desfaz."))
    .mutation(({ ctx, input }) => readable(async () => {
      const { calls, db, targets } = await liveAccess(ctx.user, "edit");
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
    const { callerNames, partyNumber } = await import("./centralCallerNames");
    const numbers = await listNumbers(db);
    const who = await callerNames(db, ctx.user, live, numbers);
    const now = Date.now();
    return { on: true, calls: live.map((c) => ({ id: c.id, state: c.state, expiresInMs: c.expiresAt - now, target: c.target, targetName: numbers.find((n) => n.target === c.target)?.name ?? null, external: !!c.remoteE164, who: who(c), ...partyNumber(c) })) };
  })),

  /** A reserva de quem está a ligar, à parte: o aviso não espera pela BD da Multipark. */
  ringingBooking: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(({ ctx, input }) => readable(async () => {
      const { popupNumbers } = await import("./centralCallStream");
      const { liveCallsFor } = await import("./centralOneNetCalls");
      const call = (await liveCallsFor(await dbOrThrow(), await popupNumbers(ctx.user))).find((c) => c.id === input.id);
      if (!call?.remoteE164) return { status: "not_ringing" as const };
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
