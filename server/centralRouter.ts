/**
 * Central Vodafone: as chamadas que a consola registou até dezembro de 2026
 * (página Central, só leitura) e o recetor dos avisos do portal One Net (só o
 * super admin). A ligação antiga da consola ("Sugar CRM", toque e Xsi) saiu.
 */
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { protectedProcedure, router } from "./_core/trpc";
import { getDb, logActivity } from "./db";
import { CENTRAL_CALL_MONTHS, centralPersonHref, employeeFichaHref, parseContactRef } from "../shared/centralCalls";
import { lisbonMidnightUtcMs } from "../shared/lisbonDay";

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

  // ── "Integração CRM" do portal One Net (observação) ──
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
