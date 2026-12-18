/**
 * Central Vodafone, fase 2 — as chamadas que os avisos do portal One Net
 * contam: interpretar, listar, perdidas e números. Regras puras em
 * shared/centralPhoneCalls.ts; o recetor é server/centralOneNet.ts.
 *
 *  - O aviso cru já está guardado (e respondido) quando isto corre. Se falhar,
 *    o aviso fica com `interpretedAt` NULL e o varrimento volta a pegar-lhe.
 *  - Interpretar duas vezes, fora de ordem ou em duas instâncias ao mesmo tempo
 *    dá o mesmo: cada coluna guarda sempre o mais cedo (ou o mais tarde).
 *  - Uma fila por processo: uma rajada de avisos é escrita em blocos, com uma
 *    ligação à BD de cada vez (6 nov 2026: a consola esgotou as ligações).
 *  - Nada é escrito em `central_calls` (histórico, Desempenho, tempos de entrega).
 *  - Para a consola do servidor só vão códigos de erro, nunca telefones.
 */
import { sql, type SQL } from "drizzle-orm";
import { waitUntil } from "@vercel/functions";
import { getDb } from "./db";
import { connectionError, errCode as centralErrCode, within } from "./centralOneNetDb";
import { ensureFeatureFlagOverrides, isFeatureEnabled } from "./_core/featureFlags";
import { automationFlagDefault } from "../shared/appSettings";
import {
  CENTRAL_CALLS_FLAG, CENTRAL_TEAM_FLAG, CENTRAL_MISSED_DAYS, CENTRAL_POPUP_ANSWERED_S, CENTRAL_POPUP_FLAG, CENTRAL_POPUP_RING_S,
  centralCallState, centralTalkSeconds, foldPatches, patchOfNotice, type CentralCallPatch, type CentralCallState, type CentralDirection,
} from "../shared/centralPhoneCalls";
import { lisbonDayOf, addDays, lisbonMidnightUtcMs } from "../shared/lisbonDay";

export { centralErrCode };

export interface Db { execute(q: SQL): Promise<unknown> }

/** Avisos por bloco, blocos por varrimento, e de quanto em quanto tempo se varre (por processo). */
const BATCH = 100;
const SWEEP_MAX_BATCHES = 20;
const SWEEP_MAX_MS = 20_000;
export const SWEEP_EVERY_MS = 60_000;
export const SWEEP_SCREEN_EVERY_MS = 10_000;
const LIST_LIMIT = 300;
const MISSED_LIMIT = 500;

export const rowsOf = (res: unknown): any[] => {
  const r = Array.isArray(res) ? res[0] : (res as any)?.rows ?? res;
  return Array.isArray(r) ? r : [];
};
export const inList = (xs: readonly (string | number)[]) => sql.join(xs.map((x) => sql`${x}`), sql`, `);
const utcMs = (ms: number) => new Date(ms).toISOString().slice(0, 23).replace("T", " ");
const utc = (ms: number) => utcMs(ms).slice(0, 19);
/** Data da BD (UTC, texto ou Date) → ms. */
const msOf = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const t = v instanceof Date ? v.getTime() : Date.parse(`${String(v).replace(" ", "T").replace(/Z$/, "")}Z`);
  return Number.isFinite(t) ? t : null;
};

// ─── Interruptores ──────────────────────────────────────────────────────────

const flag = (name: string) => isFeatureEnabled(name, { defaultEnabled: automationFlagDefault(name) });
export async function centralCallsEnabled(): Promise<boolean> {
  await ensureFeatureFlagOverrides();
  return flag(CENTRAL_CALLS_FLAG);
}
/**
 * Quem não é super admin só vê as chamadas novas (lista, perdidas, contagem e
 * aviso no ecrã) com o interruptor "mostrar as chamadas à equipa" ligado.
 */
export async function centralCallsVisibleTo(user: { role: string }): Promise<boolean> {
  if (user.role === "super_admin") return true;
  await ensureFeatureFlagOverrides();
  return flag(CENTRAL_TEAM_FLAG);
}
/** O aviso no ecrã só funciona com o registo ligado. */
export async function centralPopupEnabled(): Promise<boolean> {
  return (await centralCallsEnabled()) && flag(CENTRAL_POPUP_FLAG);
}

// ─── Interpretar ────────────────────────────────────────────────────────────

/** `at` = UTC "AAAA-MM-DD HH:MM:SS.mmm", o mesmo que ficou gravado no aviso. */
export interface RawNotice { id: number; at: string; paramsJson: string | null }
/** Números que este processo já pôs em `central_numbers`. */
const knownTargets = new Set<string>();

function patchOf(n: RawNotice): CentralCallPatch | null {
  try { return patchOfNotice({ id: n.id, at: n.at, params: n.paramsJson ? JSON.parse(n.paramsJson) : null }); } catch { return null; }
}

/** Escreve as chamadas de um bloco de avisos e só depois os marca como interpretados. */
export async function applyNotices(db: Db, notices: RawNotice[]): Promise<void> {
  if (!notices.length) return;
  const calls = foldPatches(notices.map(patchOf).filter((p): p is CentralCallPatch => p !== null));
  const now = utc(Date.now());
  const targets = [...new Set(calls.map((c) => c.target))].filter((t) => !knownTargets.has(t)).sort();
  if (targets.length) {
    await db.execute(sql`INSERT IGNORE INTO central_numbers (target, createdAt) VALUES ${sql.join(targets.map((t) => sql`(${t}, ${now})`), sql`, `)}`);
    if (knownTargets.size > 5_000) knownTargets.clear();
    for (const t of targets) knownTargets.add(t);
  }
  if (calls.length) {
    // A mesma regra do mergeCallPatches. `originKey` muda no fim: as colunas de cima comparam com o valor antigo.
    await db.execute(sql`INSERT INTO central_onenet_calls (sessionId, target, remoteRaw, remoteE164, internal, direction, originKey, startedAt, connectedAt, endedAt, missedAt)
      VALUES ${sql.join(calls.map((c) => sql`(${c.sessionId}, ${c.target}, ${c.remoteRaw}, ${c.remoteE164}, ${c.internal ? 1 : 0}, ${c.direction}, ${c.originKey}, ${c.startedAt}, ${c.connectedAt}, ${c.endedAt}, ${c.missedAt})`), sql`, `)}
      ON DUPLICATE KEY UPDATE
        remoteRaw = IF(VALUES(originKey) < originKey, VALUES(remoteRaw), remoteRaw),
        remoteE164 = IF(VALUES(originKey) < originKey, VALUES(remoteE164), remoteE164),
        internal = IF(VALUES(originKey) < originKey, VALUES(internal), internal),
        direction = IF(VALUES(originKey) < originKey, VALUES(direction), direction),
        startedAt = LEAST(startedAt, VALUES(startedAt)),
        connectedAt = COALESCE(LEAST(connectedAt, VALUES(connectedAt)), connectedAt, VALUES(connectedAt)),
        endedAt = COALESCE(GREATEST(endedAt, VALUES(endedAt)), endedAt, VALUES(endedAt)),
        missedAt = COALESCE(LEAST(missedAt, VALUES(missedAt)), missedAt, VALUES(missedAt)),
        originKey = LEAST(originKey, VALUES(originKey))`);
  }
  await db.execute(sql`UPDATE central_onenet_events SET interpretedAt = ${now} WHERE id IN (${inList(notices.map((n) => n.id))}) AND interpretedAt IS NULL`);
}

/** Uma escrita ou leitura pendurada não para a fila do processo: ao fim disto conta como falha de ligação. */
const DB_TIMEOUT_MS = 10_000;
const DB_TIMEOUT = "CENTRAL_TIMEOUT";
const timed = (db: Db): Db => ({ execute: (q) => within(db.execute(q), DB_TIMEOUT_MS, DB_TIMEOUT) });

/** Erros do que vem no aviso: só com estes se parte logo o bloco e se põe o aviso de lado. */
const DATA_ERRORS = new Set(["ER_DATA_TOO_LONG", "ER_TRUNCATED_WRONG_VALUE", "ER_TRUNCATED_WRONG_VALUE_FOR_FIELD", "ER_WARN_DATA_OUT_OF_RANGE", "ER_BAD_NULL_ERROR"]);
/** Duas escritas à espera uma da outra: repete-se o mesmo bloco, até 2 vezes. */
const LOCK_ERRORS = new Set(["ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT"]);
/** Avisos postos de lado → quando se volta a tentar. Entretanto o varrimento passa-lhes à frente. */
const failing = new Map<number, number>();
const FAILING_RETRY_MS = 10 * 60_000;
const FAILING_MAX = 1_000;
/** Com mais falhas do que isto seguidas o mal não é de um aviso: para-se. */
const FAILURES_MAX = 20;
/**
 * Não nulo = houve um erro desconhecido (nem dados, nem bloqueio, nem ligação) e
 * o varrimento seguinte isola o aviso que o dá. Leva os que já falharam sozinhos
 * no anterior; à segunda vez seguida são postos de lado.
 */
let suspects: Set<number> | null = null;

interface Run { left: number; isolate: boolean; entered: number; alone: number[] }
const newRun = (isolate: boolean): Run => ({ left: FAILURES_MAX, isolate, entered: 0, alone: [] });
function setAside(id: number): void {
  if (failing.size >= FAILING_MAX) failing.clear();
  failing.set(id, Date.now() + FAILING_RETRY_MS);
}

async function applyRetrying(db: Db, notices: RawNotice[]): Promise<void> {
  for (let again = 2; ; again--) {
    try { return await applyNotices(db, notices); } catch (e) {
      if (!again || !LOCK_ERRORS.has(centralErrCode(e))) throw e;
      await new Promise((r) => setTimeout(r, 50 + Math.random() * 150));
    }
  }
}

/**
 * Interpreta um bloco. Se falhar por causa dos dados (ou, a isolar, com um erro
 * desconhecido), parte-o ao meio até chegar ao aviso que falha; os outros
 * passam. Com qualquer outro erro lança: fica tudo para o varrimento seguinte.
 */
async function applyAround(db: Db, notices: RawNotice[], run: Run): Promise<void> {
  try { await applyRetrying(db, notices); run.entered += notices.length; } catch (e) {
    const code = centralErrCode(e), data = DATA_ERRORS.has(code);
    if (!data) {
      if (connectionError(e) || code === DB_TIMEOUT || LOCK_ERRORS.has(code)) throw e;
      suspects ??= new Set();
      if (!run.isolate) throw e;
    }
    if (notices.length > 1) {
      const half = Math.ceil(notices.length / 2);
      await applyAround(db, notices.slice(0, half), run);
      await applyAround(db, notices.slice(half), run);
      return;
    }
    if (data) setAside(notices[0].id); else run.alone.push(notices[0].id);
    console.warn(`[central-chamadas] aviso #${notices[0].id} por interpretar:`, code);
    run.left -= 1;
    if (run.left <= 0) throw e;
  }
}

let sweeping: Promise<number> | null = null;
let sweptAt = 0;
/**
 * Interpreta o que ficou por interpretar, do mais antigo para o mais novo: o que
 * chegou antes de se ligar o interruptor e o que falhou. Um de cada vez por
 * processo, no máximo de `everyMs` em `everyMs`, com teto; o resto fica para a
 * vez seguinte. Sem cron: corre com os avisos e ao abrir o ecrã. Nunca lança.
 */
export function sweepPending(rawDb: Db, everyMs: number): Promise<number> {
  if (sweeping) return sweeping;
  if (Date.now() - sweptAt < everyMs) return Promise.resolve(0);
  const work = (async () => {
    const db = timed(rawDb);
    const started = Date.now();
    const run = newRun(suspects !== null);
    for (const [id, retryAt] of failing) if (retryAt <= started) failing.delete(id);
    const skip = [...failing.keys()];
    let lastId = 0;
    try {
      for (let i = 0; i < SWEEP_MAX_BATCHES && Date.now() - started < SWEEP_MAX_MS; i++) {
        const rows = rowsOf(await db.execute(sql`SELECT /*+ MAX_EXECUTION_TIME(8000) */ id, at, paramsJson FROM central_onenet_events
            WHERE interpretedAt IS NULL AND kind = 'evento' AND id > ${lastId} ${skip.length ? sql`AND id NOT IN (${inList(skip)})` : sql``} ORDER BY id LIMIT ${sql.raw(String(BATCH))}`));
        if (!rows.length) break;
        await applyAround(db, rows.map((r) => ({ id: Number(r.id), at: utcMs(msOf(r.at) ?? Date.now()), paramsJson: r.paramsJson ? String(r.paramsJson) : null })), run);
        lastId = Number(rows[rows.length - 1].id);
        if (rows.length < BATCH) break;
      }
    } catch (e) {
      console.warn("[central-chamadas] avisos por interpretar, ficam para a próxima:", centralErrCode(e));
    }
    if (run.isolate) {
      // Se nada entrou, o mal é da BD e não destes avisos: não contam.
      const alone = run.entered ? run.alone : [];
      for (const id of alone) if (suspects?.has(id)) setAside(id);
      suspects = run.alone.length ? new Set(alone) : null;
    }
    return run.entered;
  })().finally(() => { sweptAt = Date.now(); sweeping = null; });
  sweeping = work;
  return work;
}

/** Ao abrir o ecrã: espera um pouco pelo que estiver por interpretar, sem prender a página. */
export async function sweepBriefly(db: Db): Promise<void> {
  const work = sweepPending(db, SWEEP_SCREEN_EVERY_MS);
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([work, new Promise<void>((r) => { timer = setTimeout(r, 2_500); })]);
  clearTimeout(timer);
  waitUntil(work); // na Vercel, deixa-o acabar depois da resposta
}

let queue: RawNotice[] = [];
let draining: Promise<void> | null = null;
/**
 * Interpreta um aviso acabado de guardar. Corre depois da resposta ao portal
 * (waitUntil) e nunca lança: o que falhar fica para o varrimento.
 */
export function interpretNotice(db: Db, notice: RawNotice): Promise<void> {
  queue.push(notice);
  draining ??= (async () => {
    await Promise.resolve(); // deixa sair primeiro a resposta ao portal
    let ok = true;
    while (ok && queue.length) {
      const batch = queue.splice(0, BATCH);
      try { await applyAround(timed(db), batch, newRun(false)); } catch (e) {
        ok = false;
        queue = []; // estão guardados: apanha-os o varrimento
        console.warn("[central-chamadas] avisos por interpretar, ficam para o varrimento:", centralErrCode(e));
      }
    }
    draining = null; // logo a seguir a ver a fila vazia: quem chegar durante o varrimento abre outra volta
    if (ok) await sweepPending(db, SWEEP_EVERY_MS);
  })();
  return draining;
}

/** Esquece o que está em memória (testes). */
export function resetCentralCalls(): void {
  knownTargets.clear(); failing.clear(); suspects = null;
  sweeping = null; sweptAt = 0; queue = []; draining = null; recent = null;
}

// ─── Quem vê o quê ──────────────────────────────────────────────────────────

/** Os números da central em que a pessoa está agora. */
export async function numbersOfUser(db: Db, userId: number): Promise<string[]> {
  return rowsOf(await db.execute(sql`SELECT target FROM central_number_people WHERE userId = ${userId} AND removedAt IS NULL ORDER BY target`)).map((r) => String(r.target));
}
/** `null` = todos os números. */
export type Targets = string[] | null;
const targetSql = (targets: Targets): SQL => (targets === null ? sql`1 = 1` : targets.length ? sql`c.target IN (${inList(targets)})` : sql`1 = 0`);

export interface CentralNumber { target: string; name: string | null; people: Array<{ userId: number; name: string }> }
export async function listNumbers(db: Db): Promise<CentralNumber[]> {
  const people = rowsOf(await db.execute(sql`SELECT p.target, p.userId, u.name, u.email FROM central_number_people p LEFT JOIN users u ON u.id = p.userId WHERE p.removedAt IS NULL ORDER BY u.name, p.userId`));
  return rowsOf(await db.execute(sql`SELECT target, name FROM central_numbers ORDER BY target LIMIT 1000`)).map((n) => ({
    target: String(n.target), name: n.name ? String(n.name) : null,
    people: people.filter((p) => String(p.target) === String(n.target)).map((p) => ({ userId: Number(p.userId), name: String(p.name || p.email || `#${p.userId}`) })),
  }));
}

// ─── Listas ─────────────────────────────────────────────────────────────────

const MISSED = sql`(c.direction = 'in' AND c.connectedAt IS NULL AND (c.missedAt IS NOT NULL OR c.endedAt IS NOT NULL))`;
/** Quando deixou de tocar. */
const STOPPED = sql`COALESCE(c.missedAt, c.endedAt)`;
/**
 * Não atendida aqui, mas a mesma chamada (a mesma sessionId) foi atendida noutro
 * número. Só a mesma sessionId: uma empresa pode ter duas chamadas ao mesmo
 * tempo do mesmo número de fora, e a que ninguém atendeu é mesmo perdida.
 */
const ELSEWHERE = sql`(${MISSED} AND EXISTS (SELECT 1 FROM central_onenet_calls s WHERE s.sessionId = c.sessionId AND s.target <> c.target AND s.direction = 'in' AND s.connectedAt IS NOT NULL))`;
/**
 * Já se falou depois: uma chamada feita para esse número, ou uma recebida dele
 * que foi atendida, em qualquer número da central. Só as que COMEÇARAM depois de
 * a perdida ter acabado; as que tocavam ao mesmo tempo não contam. `since` =
 * início da janela da lista, para não percorrer todo o histórico do número.
 */
const returned = (since: string) => sql`EXISTS (SELECT 1 FROM central_onenet_calls r WHERE r.remoteE164 = c.remoteE164 AND r.startedAt >= ${since} AND r.startedAt > ${STOPPED}
    AND (r.direction = 'out' OR (r.direction = 'in' AND r.connectedAt IS NOT NULL)))`;

export type CallPeriod = "hoje" | "7d" | "30d" | "tudo";
export type CallFilter = "all" | "answered" | "missed" | "not_answered";
/** Início do período, em dias de Lisboa; "tudo" → null. */
export function periodStart(period: CallPeriod, now: number): number | null {
  const back = { hoje: 0, "7d": 6, "30d": 29, tudo: null }[period];
  return back === null ? null : lisbonMidnightUtcMs(addDays(lisbonDayOf(new Date(now)), -back));
}

export interface CallRow {
  id: number; target: string; remoteRaw: string | null; remoteE164: string | null; internal: boolean;
  direction: CentralDirection | null; state: CentralCallState; startedAt: number; connectedAt: number | null; endedAt: number | null; missedAt: number | null; talkS: number | null;
}
function callRow(r: any, now: number): CallRow {
  const direction = r.direction === "in" || r.direction === "out" ? r.direction : null;
  const times = { startedAt: msOf(r.startedAt) ?? 0, connectedAt: msOf(r.connectedAt), endedAt: msOf(r.endedAt), missedAt: msOf(r.missedAt) };
  return {
    id: Number(r.id), target: String(r.target), remoteRaw: r.remoteRaw == null ? null : String(r.remoteRaw), remoteE164: r.remoteE164 ? String(r.remoteE164) : null,
    internal: Number(r.internal) === 1, direction, ...times, talkS: centralTalkSeconds(times),
    state: centralCallState({ direction, ...times, elsewhere: Number(r.elsewhere) === 1 }, now),
  };
}

export async function listCalls(db: Db, targets: Targets, f: { period: CallPeriod; direction: CentralDirection | null; filter: CallFilter; target?: string | null }, now = Date.now()): Promise<{ rows: CallRow[]; truncated: boolean }> {
  if (targets?.length === 0) return { rows: [], truncated: false };
  const from = periodStart(f.period, now);
  const byFilter = { all: sql`1 = 1`, answered: sql`c.connectedAt IS NOT NULL`, missed: sql`(${MISSED} AND NOT ${ELSEWHERE})`,
    not_answered: sql`(c.direction = 'out' AND c.connectedAt IS NULL AND (c.endedAt IS NOT NULL OR c.missedAt IS NOT NULL))` }[f.filter];
  const rows = rowsOf(await db.execute(sql`SELECT /*+ MAX_EXECUTION_TIME(8000) */ c.id, c.target, c.remoteRaw, c.remoteE164, c.internal, c.direction, c.startedAt, c.connectedAt, c.endedAt, c.missedAt, ${ELSEWHERE} AS elsewhere
      FROM central_onenet_calls c
      WHERE ${targetSql(targets)} ${from === null ? sql`` : sql`AND c.startedAt >= ${utc(from)}`} ${f.direction ? sql`AND c.direction = ${f.direction}` : sql``}
        ${f.target ? sql`AND c.target = ${f.target}` : sql``} AND ${byFilter}
      ORDER BY c.startedAt DESC, c.id DESC LIMIT ${sql.raw(String(LIST_LIMIT + 1))}`));
  return { rows: rows.slice(0, LIST_LIMIT).map((r) => callRow(r, now)), truncated: rows.length > LIST_LIMIT };
}

export interface MissedRow { id: number; sessionId: string; target: string; remoteRaw: string | null; remoteE164: string | null; startedAt: number; stoppedAt: number; handledAt: number | null; handledById: number | null; handledBy: string | null }
/**
 * "Quem ligou é um número nosso" (fase 3A): o predicado vem de
 * server/centralLines.ts → ourRemoteSql, a mesma regra em todas as leituras.
 * Sem lista de números, nunca. Entra no WHERE (antes do LIMIT).
 */
export type OurRemote = (column: SQL) => SQL;
const NOT_OURS: OurRemote = () => sql`1 = 0`;
/** As perdidas de fora nos últimos CENTRAL_MISSED_DAYS dias: por tratar, ou as já marcadas como tratadas. */
function missedWhere(targets: Targets, handled: boolean, now: number, ours: OurRemote): SQL {
  const since = utc(now - CENTRAL_MISSED_DAYS * 86_400_000);
  return sql`${targetSql(targets)} AND c.startedAt >= ${since} AND ${MISSED} AND c.internal = 0 AND NOT ${ours(sql`c.remoteE164`)}
        AND ${handled ? sql`c.handledAt IS NOT NULL` : sql`c.handledAt IS NULL AND NOT ${ELSEWHERE} AND NOT ${returned(since)}`}`;
}
export async function listMissed(db: Db, targets: Targets, handled: boolean, now = Date.now(), ours: OurRemote = NOT_OURS): Promise<{ rows: MissedRow[]; truncated: boolean }> {
  if (targets?.length === 0) return { rows: [], truncated: false };
  const rows = rowsOf(await db.execute(sql`SELECT /*+ MAX_EXECUTION_TIME(8000) */ c.id, c.sessionId, c.target, c.remoteRaw, c.remoteE164, c.startedAt, ${STOPPED} AS stoppedAt, c.handledAt, c.handledByUserId, u.name AS handledBy
      FROM central_onenet_calls c LEFT JOIN users u ON u.id = c.handledByUserId
      WHERE ${missedWhere(targets, handled, now, ours)}
      ORDER BY ${handled ? sql`c.handledAt DESC, ` : sql``}c.startedAt DESC, c.id DESC LIMIT ${sql.raw(String(MISSED_LIMIT + 1))}`));
  return {
    rows: rows.slice(0, MISSED_LIMIT).map((r) => {
      const startedAt = msOf(r.startedAt) ?? 0;
      return { id: Number(r.id), sessionId: String(r.sessionId), target: String(r.target), remoteRaw: r.remoteRaw == null ? null : String(r.remoteRaw), remoteE164: r.remoteE164 ? String(r.remoteE164) : null,
        startedAt, stoppedAt: msOf(r.stoppedAt) ?? startedAt, handledAt: msOf(r.handledAt), handledById: r.handledByUserId == null ? null : Number(r.handledByUserId), handledBy: r.handledBy ? String(r.handledBy) : null };
    }),
    truncated: rows.length > MISSED_LIMIT,
  };
}
/**
 * Quantas perdidas por tratar vêm destes telefones, com as regras do separador
 * (fora as já tratadas, as atendidas noutro número e as já devolvidas). Para a
 * pré-visualização da importação: as que voltariam a contar.
 */
export async function missedFromPhones(db: Db, phones: readonly string[], now = Date.now()): Promise<number> {
  if (!phones.length) return 0;
  const r = rowsOf(await db.execute(sql`SELECT /*+ MAX_EXECUTION_TIME(5000) */ COUNT(*) AS n FROM central_onenet_calls c
      WHERE ${missedWhere(null, false, now, NOT_OURS)} AND c.remoteE164 IN (${inList(phones)})`))[0];
  return Number(r?.n ?? 0);
}
/** Os números de telefone com perdidas por tratar, sem mais nada (a contagem do separador). */
export async function missedPhones(db: Db, targets: Targets, now = Date.now(), ours: OurRemote = NOT_OURS): Promise<Array<{ remoteRaw: string | null; remoteE164: string | null }>> {
  if (targets?.length === 0) return [];
  return rowsOf(await db.execute(sql`SELECT /*+ MAX_EXECUTION_TIME(8000) */ DISTINCT c.remoteE164, CASE WHEN c.remoteE164 IS NULL THEN c.remoteRaw END AS remoteRaw
      FROM central_onenet_calls c WHERE ${missedWhere(targets, false, now, ours)} LIMIT 2000`)).map((r) => ({ remoteRaw: r.remoteRaw == null ? null : String(r.remoteRaw), remoteE164: r.remoteE164 ? String(r.remoteE164) : null }));
}

/** Uma marcação de "Já tratei": quando (ms, ao segundo: `handledAt` é DATETIME) e de quem. */
export interface MissedMark { at: number; by: number }
/**
 * Marca perdidas como tratadas com `mark`, ou desfaz essa marcação e só essa.
 * "forbidden" se alguma não existir ou for de um número que a pessoa não vê: aí
 * não mexe em nenhuma. Devolve as que mudaram mesmo: se duas pessoas carregarem
 * ao mesmo tempo, cada chamada fica (e conta) só para uma.
 */
export async function setMissedHandled(db: Db, targets: Targets, ids: number[], handled: boolean, mark: MissedMark): Promise<{ ids: number[]; calls: number } | "forbidden"> {
  const wanted = [...new Set(ids)];
  const read = async () => rowsOf(await db.execute(sql`SELECT c.id, c.sessionId, c.handledAt, c.handledByUserId FROM central_onenet_calls c WHERE c.id IN (${inList(wanted)}) AND ${targetSql(targets)} AND ${MISSED}`));
  const marked = (r: any) => msOf(r.handledAt) === mark.at && Number(r.handledByUserId) === mark.by;
  const seen = await read();
  if (seen.length !== wanted.length) return "forbidden";
  let change = seen.filter((r) => (handled ? r.handledAt == null : marked(r)));
  if (change.length && handled) {
    await db.execute(sql`UPDATE central_onenet_calls SET handledAt = ${utc(mark.at)}, handledByUserId = ${mark.by} WHERE id IN (${inList(change.map((r) => Number(r.id)))}) AND handledAt IS NULL`);
    const mine = new Set((await read()).filter(marked).map((r) => Number(r.id)));
    change = change.filter((r) => mine.has(Number(r.id)));
  } else if (change.length) {
    const res: any = await db.execute(sql`UPDATE central_onenet_calls SET handledAt = NULL, handledByUserId = NULL WHERE id IN (${inList(change.map((r) => Number(r.id)))}) AND handledAt = ${utc(mark.at)} AND handledByUserId = ${mark.by}`);
    if (!res?.[0]?.affectedRows) change = []; // outra pessoa desfez primeiro
  }
  return { ids: change.map((r) => Number(r.id)), calls: new Set(change.map((r) => String(r.sessionId))).size };
}

// ─── A tocar agora (aviso no ecrã) ──────────────────────────────────────────

export interface LiveCall { id: number; target: string; remoteRaw: string | null; remoteE164: string | null; internal: boolean; state: "ringing" | "answered"; expiresAt: number }
const RECENT_TTL_MS = 2_000;
let recent: { at: number; read: Promise<LiveCall[]> } | null = null;
/** As recebidas a tocar ou acabadas de atender; `targets` null = em todos os números. */
async function readIncoming(db: Db, targets: Targets): Promise<LiveCall[]> {
  return rowsOf(await db.execute(sql`SELECT /*+ MAX_EXECUTION_TIME(3000) */ c.id, c.target, c.remoteRaw, c.remoteE164, c.internal, c.startedAt, c.connectedAt FROM central_onenet_calls c
      WHERE ${targetSql(targets)} AND c.startedAt >= ${utc(Date.now() - CENTRAL_POPUP_RING_S * 1000)} AND c.direction = 'in' AND c.endedAt IS NULL AND (c.missedAt IS NULL OR c.connectedAt IS NOT NULL) ORDER BY c.id LIMIT 200`)).map((r): LiveCall => {
    const answered = msOf(r.connectedAt);
    return {
      id: Number(r.id), target: String(r.target), remoteRaw: r.remoteRaw == null ? null : String(r.remoteRaw), remoteE164: r.remoteE164 ? String(r.remoteE164) : null, internal: Number(r.internal) === 1,
      state: answered === null ? "ringing" : "answered",
      expiresAt: answered === null ? (msOf(r.startedAt) ?? 0) + CENTRAL_POPUP_RING_S * 1000 : answered + CENTRAL_POPUP_ANSWERED_S * 1000,
    };
  });
}
/** Só para o stream: UMA leitura de 2 em 2 s por processo, por muita gente que esteja a ouvir. */
function recentIncoming(db: Db): Promise<LiveCall[]> {
  const now = Date.now();
  if (recent && now - recent.at < RECENT_TTL_MS) return recent.read;
  const mine = { at: now, read: readIncoming(db, null) };
  recent = mine;
  mine.read.catch(() => { if (recent === mine) recent = null; });
  return mine.read;
}
/** As que interessam a quem está nestes números, para o stream. */
export async function streamCallsFor(db: Db, targets: readonly string[]): Promise<LiveCall[]> {
  if (!targets.length) return [];
  return (await recentIncoming(db)).filter((c) => targets.includes(c.target) && c.expiresAt > Date.now());
}
/**
 * As mesmas, lidas agora da BD. Para as perguntas que o sinal do stream provoca:
 * podem cair noutra instância, cuja leitura guardada ainda não viu a chamada
 * começar (ou acabar).
 */
export async function liveCallsFor(db: Db, targets: readonly string[]): Promise<LiveCall[]> {
  if (!targets.length) return [];
  return (await readIncoming(db, [...targets])).filter((c) => c.expiresAt > Date.now());
}

export async function centralDb(): Promise<Db> {
  const db = await getDb();
  if (!db) throw Object.assign(new Error("SEM_BD"), { code: "SEM_BD" });
  return db as unknown as Db;
}
