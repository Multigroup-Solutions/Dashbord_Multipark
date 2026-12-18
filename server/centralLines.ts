/**
 * Central Vodafone, fase 3A — a lista de números da central (linhas): ler,
 * importar do portal, editar à mão, desfazer e corrigir as chaves antigas.
 * Regras puras em shared/centralLines.ts; tabelas da migração 0965.
 *
 *  - A chave de uma chamada nunca depende desta lista (shared/centralPhoneCalls.ts).
 *    A lista resolve-se SEMPRE ao ler, nunca fica gravada na chamada.
 *  - Sem as tabelas (deploy antes da migração), a leitura volta à regra antiga
 *    sem dar erro: livro vazio.
 *  - Nada se apaga: desativa-se. Cada importação, correção e edição fica em
 *    `central_imports` com o antes e o depois; desfazer compara os VALORES de
 *    agora com os de depois e recusa se alguém mexeu entretanto.
 *  - Toda a escrita em linhas e números é compare-and-set (`version`).
 *  - Para a consola do servidor só vão códigos de erro, nunca telefones.
 */
import { createHash, createHmac } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import { centralErrCode, inList, missedFromPhones, rowsOf, type Db } from "./centralOneNetCalls";
import { ENV } from "./_core/env";
import {
  OLD_SHORT_NOTE, crossLineKeys, holderError, isShowableShortCode, parseOldShortCodes, parsePortalTable, planImport, resolveLineLabel,
  type ImportOptions, type ImportPlan, type LineCity, type LineDevice, type LineHolder, type LineKind, type LineState, type NumberState, type PortalSection, type ValueSource,
} from "../shared/centralLines";
import { centralTargetKey, readCentralNumber } from "../shared/centralPhoneCalls";

const utc = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");
const affected = (res: unknown): number => Number((Array.isArray(res) ? res[0] : res as any)?.affectedRows ?? 0);
const insertIdOf = (res: unknown): number => Number((Array.isArray(res) ? res[0] : res as any)?.insertId ?? 0);
const col = (c: string) => { if (!/^[A-Za-z][A-Za-z0-9]*$/.test(c)) throw new Error("coluna inválida"); return sql.raw(`\`${c}\``); };
const dbv = (v: unknown) => (typeof v === "boolean" ? (v ? 1 : 0) : v ?? null);
/** Para comparar valores lidos da BD com os guardados: 1/"1"/true dão o mesmo. */
const norm = (v: unknown): string | null => (v === null || v === undefined ? null : typeof v === "boolean" ? (v ? "1" : "0") : String(v));

/** Erro de "alguém mexeu entretanto": o router mostra-o como CONFLICT. */
export class CentralLinesConflict extends Error {
  constructor(message: string) { super(message); this.name = "CentralLinesConflict"; }
}
/** Erro de dados que a pessoa pode corrigir: o router mostra-o como BAD_REQUEST. */
export class CentralLinesInvalid extends Error {
  constructor(message: string) { super(message); this.name = "CentralLinesInvalid"; }
}

/** Numa transação, se a BD a tiver (nos testes corre direto). */
async function inTx<T>(db: Db, fn: (tx: Db) => Promise<T>): Promise<T> {
  const d = db as Db & { transaction?: (f: (tx: Db) => Promise<T>) => Promise<T> };
  return typeof d.transaction === "function" ? d.transaction(fn) : fn(db);
}

// ─── O livro: os números ativos e os nomes, para as leituras das chamadas ──────

export interface BookEmployee { id: number; fullName: string; projectId: number | null; position: string | null; role: string | null }
export interface BookEntry { lineId: number; displayName: string; nameSource: ValueSource; shortCode: string; ambiguous: boolean; employee: BookEmployee | null }
export interface LineBook {
  /** false = as tabelas não existem ou não deu para ler: tudo como antes. */
  ok: boolean;
  /** Chave → número ativo de uma linha ativa (curtas e públicas). */
  entries: Map<string, BookEntry>;
  /** Os nomes escritos à mão por número (`central_numbers.name`). */
  numberNames: Map<string, string>;
  /** As chaves de telefone ("+…") de números nossos ativos e NÃO ambíguos: quem liga delas é interno. */
  ourKeys: string[];
}
export const emptyBook = (names: ReadonlyArray<{ target: string; name: string | null }> = []): LineBook => ({
  ok: false, entries: new Map(), ourKeys: [], numberNames: new Map(names.filter((n) => n.name).map((n) => [n.target, n.name!])),
});

/**
 * Lê os números ativos das linhas ativas, de uma vez. `names` = a lista de
 * `central_numbers` já lida (para não ler duas vezes). Se falhar, livro vazio.
 */
export async function loadLineBook(db: Db, names: ReadonlyArray<{ target: string; name: string | null }> = []): Promise<LineBook> {
  const book = emptyBook(names);
  try {
    const rows = rowsOf(await db.execute(sql`SELECT /*+ MAX_EXECUTION_TIME(5000) */ n.shortKey, n.publicKey, n.shortCode, n.ambiguous, l.id AS lineId, l.displayName, l.nameSource,
        l.holder, l.employeeId, e.fullName, e.isActive AS employeeActive, e.projectId, e.position, u.role
      FROM central_line_numbers n JOIN central_lines l ON l.id = n.lineId AND l.active = 1
      LEFT JOIN employees e ON e.id = l.employeeId LEFT JOIN users u ON u.id = e.userId
      WHERE n.active = 1 ORDER BY n.id LIMIT 5000`));
    for (const r of rows) {
      const employee = r.holder === "colaborador" && r.employeeId != null && Number(r.employeeActive) === 1 && r.fullName
        ? { id: Number(r.employeeId), fullName: String(r.fullName), projectId: r.projectId == null ? null : Number(r.projectId), position: r.position ?? null, role: r.role ?? null } : null;
      const entry: BookEntry = { lineId: Number(r.lineId), displayName: String(r.displayName), nameSource: r.nameSource === "manual" ? "manual" : "portal", shortCode: String(r.shortCode), ambiguous: Number(r.ambiguous) === 1, employee };
      const shortKey = String(r.shortKey);
      book.entries.set(shortKey, entry);
      if (r.publicKey) book.entries.set(String(r.publicKey), { ...entry, ambiguous: false });
      if (!entry.ambiguous && shortKey.startsWith("+")) book.ourKeys.push(shortKey);
      if (r.publicKey && String(r.publicKey).startsWith("+")) book.ourKeys.push(String(r.publicKey));
    }
    book.ourKeys = [...new Set(book.ourKeys)].sort();
    book.ok = true;
  } catch (e) {
    console.warn("[central-linhas] lista de números por ler, fica a regra antiga:", centralErrCode(e));
  }
  return book;
}

/** O nome de um número da central, pela ordem única (shared/centralLines.ts → resolveLineLabel). */
export function lineLabel(book: LineBook, key: string): { name: string; probable: boolean } | null {
  return resolveLineLabel(key, {
    numberName: (k) => book.numberNames.get(k) ?? null,
    line: (k) => {
      const e = book.entries.get(k);
      return e ? { displayName: e.displayName, nameSource: e.nameSource, employeeName: e.employee?.fullName ?? null } : null;
    },
  });
}

/** Quem liga de um número nosso ativo e não ambíguo é interno. */
export const isOurRemote = (book: LineBook, e164: string | null | undefined): boolean => !!e164 && book.ourKeys.includes(e164);

/**
 * A MESMA regra no SQL: "este telefone é um número nosso". Uma só função para
 * todas as leituras (perdidas, contagem, devolvidas). Sem livro → nunca.
 */
export function ourRemoteSql(book: LineBook, column: SQL): SQL {
  return book.ourKeys.length ? sql`(${column} IS NOT NULL AND ${column} IN (${inList(book.ourKeys)}))` : sql`1 = 0`;
}

// ─── O que quem não é super admin pode ver de um número nosso ───────────────

/** Marca opaca de um número da central que é um telefone: estável, sem o telefone. */
export function opaqueTarget(key: string): string {
  return `n${createHmac("sha256", ENV.cookieSecret || "central-onenet").update(`central-target:${key}`).digest("base64url").slice(0, 16)}`;
}
export interface TargetView { id: string; code: string | null; name: string | null; probable: boolean }
/**
 * Um número da central como se mostra. Super admin: a chave toda. Os outros:
 * o curto (até 8 algarismos) ou nada, e uma marca opaca quando a chave não é
 * só um curto (um telefone, ou um texto que a Vodafone mandou); nunca o
 * telefone de um número nosso.
 */
export function targetView(book: LineBook, key: string, superAdmin: boolean): TargetView {
  const label = lineLabel(book, key);
  const base = { name: label?.name ?? null, probable: label?.probable ?? false };
  if (superAdmin) return { id: key, code: key, ...base };
  if (isShowableShortCode(key)) return { id: key, code: key, ...base };
  const entry = book.entries.get(key);
  return { id: opaqueTarget(key), code: entry && isShowableShortCode(entry.shortCode) ? entry.shortCode : null, ...base };
}
/** O filtro por número: aceita a chave (super admin) ou o que `targetView` mandou. */
export function resolveTargetFilter(book: LineBook, wanted: string, candidates: readonly string[], superAdmin: boolean): string | null {
  if (superAdmin) return wanted;
  return candidates.find((k) => targetView(book, k, false).id === wanted) ?? null;
}

// ─── Estado completo (gestão, só super admin) ───────────────────────────────

async function readState(db: Db): Promise<{ lines: LineState[]; numbers: NumberState[] }> {
  const lines = rowsOf(await db.execute(sql`SELECT id, oneNetName, displayName, kind, city, nameSource, kindSource, active, holder, employeeId, version FROM central_lines ORDER BY id LIMIT 5000`)).map((r): LineState => ({
    id: Number(r.id), oneNetName: r.oneNetName == null ? null : String(r.oneNetName), displayName: String(r.displayName), kind: String(r.kind) as LineKind, city: (r.city ?? null) as LineCity | null,
    nameSource: r.nameSource === "manual" ? "manual" : "portal", kindSource: r.kindSource === "manual" ? "manual" : "portal", active: Number(r.active) === 1,
    holder: (r.holder ?? "nenhum") as LineHolder, employeeId: r.employeeId == null ? null : Number(r.employeeId), version: Number(r.version),
  }));
  const numbers = rowsOf(await db.execute(sql`SELECT id, lineId, device, shortCode, publicNumber, shortKey, publicKey, ambiguous, source, section, lineManual, active, offBy, note, version FROM central_line_numbers ORDER BY id LIMIT 20000`)).map((r): NumberState => ({
    id: Number(r.id), lineId: Number(r.lineId), device: String(r.device) as LineDevice, shortCode: String(r.shortCode), publicNumber: r.publicNumber == null ? null : String(r.publicNumber),
    shortKey: String(r.shortKey), publicKey: r.publicKey == null ? null : String(r.publicKey), ambiguous: Number(r.ambiguous) === 1, source: r.source === "manual" ? "manual" : "portal",
    section: (r.section ?? null) as PortalSection | null, lineManual: Number(r.lineManual) === 1, active: Number(r.active) === 1, offBy: r.offBy == null ? null : String(r.offBy), note: r.note == null ? null : String(r.note), version: Number(r.version),
  }));
  return { lines, numbers };
}
/** A "versão" de toda a lista: muda com qualquer escrita. Para o compare-and-set da importação. */
function stampOf(s: { lines: LineState[]; numbers: NumberState[] }): string {
  const parts = [...s.lines.map((l) => `l${l.id}:${l.version}:${l.active ? 1 : 0}`), ...s.numbers.map((n) => `n${n.id}:${n.version}:${n.active ? 1 : 0}`)];
  return createHash("sha256").update(parts.join("|")).digest("hex").slice(0, 32);
}

export interface LineView {
  id: number; oneNetName: string | null; displayName: string; kind: LineKind; city: LineCity | null; nameSource: ValueSource; kindSource: ValueSource; active: boolean;
  holder: LineHolder; employeeId: number | null; employeeName: string | null; employeeInactive: boolean; version: number;
  numbers: Array<{ id: number; device: LineDevice; shortCode: string; publicNumber: string | null; ambiguous: boolean; source: ValueSource; section: string | null; lineManual: boolean; active: boolean; note: string | null; version: number; numberName: string | null }>;
}
/** A lista para o ecrã de gestão (super admin). */
export async function listLines(db: Db): Promise<{ lines: LineView[]; stamp: string }> {
  const state = await readState(db);
  const empIds = [...new Set(state.lines.map((l) => l.employeeId).filter((x): x is number => x != null))];
  const emps = empIds.length ? rowsOf(await db.execute(sql`SELECT id, fullName, isActive FROM employees WHERE id IN (${inList(empIds)})`)) : [];
  const empById = new Map(emps.map((e) => [Number(e.id), { name: String(e.fullName), active: Number(e.isActive) === 1 }]));
  const keys = state.numbers.flatMap((n) => [n.shortKey, n.publicKey].filter((k): k is string => !!k));
  const names = keys.length ? rowsOf(await db.execute(sql`SELECT target, name FROM central_numbers WHERE name IS NOT NULL AND target IN (${inList([...new Set(keys)])})`)) : [];
  const nameOf = new Map(names.map((r) => [String(r.target), String(r.name)]));
  return {
    stamp: stampOf(state),
    lines: state.lines.map((l) => {
      const emp = l.employeeId == null ? null : empById.get(l.employeeId) ?? null;
      return {
        ...l, employeeName: emp?.name ?? null, employeeInactive: l.employeeId != null && !emp?.active,
        numbers: state.numbers.filter((n) => n.lineId === l.id).map((n) => ({
          id: n.id, device: n.device, shortCode: n.shortCode, publicNumber: n.publicNumber, ambiguous: n.ambiguous, source: n.source, section: n.section, lineManual: n.lineManual,
          active: n.active, note: n.note, version: n.version, numberName: nameOf.get(n.shortKey) ?? (n.publicKey ? nameOf.get(n.publicKey) ?? null : null),
        })),
      };
    }),
  };
}

/** As fichas que se podem ligar a uma linha: ativas, fora as empresas parceiras. Só `id` e `fullName`. */
export async function linkableEmployees(db: Db): Promise<Array<{ id: number; fullName: string }>> {
  return rowsOf(await db.execute(sql`SELECT id, fullName FROM employees WHERE isActive = 1 AND (contractType IS NULL OR contractType <> 'partner_company') ORDER BY fullName LIMIT 3000`))
    .map((e) => ({ id: Number(e.id), fullName: String(e.fullName) }));
}

// ─── Registo das operações (para desfazer) ──────────────────────────────────

type Rec = Record<string, unknown>;
export type ChangeTable = "line" | "number" | "cname" | "call" | "person";
/** Uma linha mexida: onde está DEPOIS (`id`), os campos escritos antes (null = criada) e depois. */
export interface Change { t: ChangeTable; id: number | string; before: Rec | null; after: Rec }
const SPEC: Record<ChangeTable, { table: string; key: string; versioned: boolean; label: string }> = {
  line: { table: "central_lines", key: "id", versioned: true, label: "linha" },
  number: { table: "central_line_numbers", key: "id", versioned: true, label: "número" },
  cname: { table: "central_numbers", key: "target", versioned: false, label: "nome do número" },
  call: { table: "central_onenet_calls", key: "id", versioned: false, label: "chamada" },
  person: { table: "central_number_people", key: "id", versioned: false, label: "pessoa num número" },
};
export type OperationKind = "importacao" | "correcao" | "edicao";

async function openOperation(tx: Db, kind: OperationKind | "desfazer", section: string | null, userId: number, now: string, summary: string, undoOfId: number | null = null): Promise<number> {
  const res = await tx.execute(sql`INSERT INTO central_imports (kind, section, byUserId, at, summary, undoOfId) VALUES (${kind}, ${section}, ${userId}, ${now}, ${summary.slice(0, 500)}, ${undoOfId})`);
  const id = insertIdOf(res);
  if (!id) throw new Error("CENTRAL_SEM_ID");
  return id;
}
async function closeOperation(tx: Db, id: number, changes: Change[], counts: Rec): Promise<void> {
  await tx.execute(sql`UPDATE central_imports SET changesJson = ${JSON.stringify(changes)}, countsJson = ${JSON.stringify(counts)} WHERE id = ${id}`);
}

async function updateVersioned(tx: Db, table: "central_lines" | "central_line_numbers", id: number, version: number, set: Rec, userId: number, now: string): Promise<void> {
  const cols = Object.entries(set);
  const res = await tx.execute(sql`UPDATE ${sql.raw(table)} SET ${sql.join(cols.map(([c, v]) => sql`${col(c)} = ${dbv(v)}`), sql`, `)}${cols.length ? sql`, ` : sql``}version = version + 1, updatedAt = ${now}, updatedById = ${userId}
      WHERE id = ${id} AND version = ${version}`);
  if (!affected(res)) throw new CentralLinesConflict("Alguém mudou esta lista entretanto. Volta a abrir e refaz.");
}
const pick = (row: Rec, fields: readonly string[]): Rec => Object.fromEntries(fields.map((f) => [f, row[f] ?? null]));
async function readOne(tx: Db, t: ChangeTable, id: number | string): Promise<Rec | null> {
  const s = SPEC[t];
  return rowsOf(await tx.execute(sql`SELECT * FROM ${sql.raw(s.table)} WHERE ${col(s.key)} = ${id} LIMIT 1`))[0] ?? null;
}

/** As diferenças entre o que está agora e o que ficou depois da operação (por valores). */
async function diffsOf(tx: Db, changes: readonly Change[]): Promise<string[]> {
  const out: string[] = [];
  for (const c of changes) {
    const row = await readOne(tx, c.t, c.id);
    const what = `${SPEC[c.t].label} #${c.id}`;
    if (!row) { out.push(`${what}: já não existe`); continue; }
    const changed = Object.keys(c.after).filter((f) => norm(row[f]) !== norm(c.after[f]));
    if (changed.length) out.push(`${what}: mudou depois (${changed.join(", ")})`);
  }
  return out;
}

/** Repõe o antes (ou desativa o que foi criado), com compare-and-set. Devolve as mudanças ao contrário. */
async function restore(tx: Db, changes: readonly Change[], userId: number, now: string): Promise<Change[]> {
  // outra vez dentro da transação: entre a verificação e aqui alguém pode ter mexido
  const rowsNow: Rec[] = [];
  for (const c of changes) {
    const row = await readOne(tx, c.t, c.id);
    if (!row) throw new CentralLinesConflict(`${SPEC[c.t].label} #${c.id} já não existe.`);
    if (Object.keys(c.after).some((f) => norm(row[f]) !== norm(c.after[f]))) throw new CentralLinesConflict(`${SPEC[c.t].label} #${c.id} mudou entretanto.`);
    rowsNow.push(row);
  }
  // As chaves que voltam a ficar ativas não podem estar ativas noutro número (criado ou reativado depois)
  const mine = new Set(changes.filter((c) => c.t === "number").map((c) => Number(c.id)));
  const back = new Set<string>();
  changes.forEach((c, i) => {
    if (c.t !== "number" || !c.before) return;
    const end = { ...rowsNow[i], ...c.before };
    if (Number(end.active) !== 1) return;
    for (const k of [end.shortKey, end.publicKey]) if (k != null && k !== "") back.add(String(k));
  });
  if (back.size) {
    const keys = [...back];
    const clash = rowsOf(await tx.execute(sql`SELECT id, shortCode, lineId FROM central_line_numbers WHERE active = 1
        AND (shortKey IN (${sql.join(keys.map((k) => sql`${k}`), sql`, `)}) OR publicKey IN (${sql.join(keys.map((k) => sql`${k}`), sql`, `)}))`)).find((r) => !mine.has(Number(r.id)));
    if (clash) throw new CentralLinesConflict(`O ${String(clash.shortCode)} já está ativo na linha #${Number(clash.lineId)}: desativa-o primeiro.`);
  }
  // Em dois tempos, como na importação: 1.º os números saem de ativo (as chaves ficam livres); 2.º repõe-se o antes
  const bumped = new Set<number>();
  for (let i = 0; i < changes.length; i++) {
    const c = changes[i];
    if (c.t !== "number" || Number(rowsNow[i].active) !== 1) continue;
    await updateVersioned(tx, "central_line_numbers", Number(c.id), Number(rowsNow[i].version), { active: 0 }, userId, now);
    bumped.add(i);
  }
  const inverse: Change[] = [];
  for (let i = 0; i < changes.length; i++) {
    const c = changes[i], row = rowsNow[i], s = SPEC[c.t];
    let set: Rec = c.before ?? (c.t === "number" ? { active: 0, offBy: "desfazer" } : { active: 0 });
    if (c.t === "number" && !("active" in set)) set = { ...set, active: Number(row.active) };
    if (s.versioned) {
      await updateVersioned(tx, s.table as "central_lines" | "central_line_numbers", Number(c.id), Number(row.version) + (bumped.has(i) ? 1 : 0), set, userId, now);
    } else {
      const same = Object.entries(c.after).map(([f, v]) => (v === null ? sql`${col(f)} IS NULL` : sql`${col(f)} = ${dbv(v)}`));
      const res = await tx.execute(sql`UPDATE ${sql.raw(s.table)} SET ${sql.join(Object.entries(set).map(([f, v]) => sql`${col(f)} = ${dbv(v)}`), sql`, `)}
          WHERE ${col(s.key)} = ${c.id} AND ${sql.join(same, sql` AND `)}`);
      if (!affected(res)) throw new CentralLinesConflict(`${s.label} #${c.id} mudou entretanto.`);
    }
    const back = c.t === "cname" && set.target != null ? String(set.target) : c.id;
    inverse.push({ t: c.t, id: back, before: pick(row, Object.keys(set)), after: set });
  }
  return inverse;
}

export interface OperationView { id: number; kind: string; section: string | null; at: string; by: string | null; summary: string | null; undoneAt: string | null; undoOfId: number | null; canUndo: boolean }
/** As últimas operações, com o "Desfazer" das que ainda se podem desfazer. */
export async function listOperations(db: Db): Promise<OperationView[]> {
  return rowsOf(await db.execute(sql`SELECT o.id, o.kind, o.section, o.at, o.summary, o.undoneAt, o.undoOfId, u.name AS byName FROM central_imports o LEFT JOIN users u ON u.id = o.byUserId
      ORDER BY o.id DESC LIMIT 30`)).map((r) => ({
    id: Number(r.id), kind: String(r.kind), section: r.section == null ? null : String(r.section), at: `${String(r.at).replace(" ", "T").slice(0, 19)}Z`, by: r.byName ? String(r.byName) : null,
    summary: r.summary == null ? null : String(r.summary), undoneAt: r.undoneAt == null ? null : `${String(r.undoneAt).replace(" ", "T").slice(0, 19)}Z`,
    undoOfId: r.undoOfId == null ? null : Number(r.undoOfId), canUndo: r.kind !== "desfazer" && r.undoneAt == null,
  }));
}

/**
 * Desfaz uma operação, por id e por tipo: desfazer uma importação nunca desfaz
 * uma correção de chaves nem uma edição, e vice-versa. Recusa se alguma coisa
 * mudou depois (comparando os valores), e diz o quê.
 */
export async function undoOperation(db: Db, userId: number, id: number, kind: OperationKind, now = Date.now()): Promise<{ undone: number }> {
  const op = rowsOf(await db.execute(sql`SELECT id, kind, section, changesJson, undoneAt FROM central_imports WHERE id = ${id}`))[0];
  if (!op) throw new CentralLinesInvalid("Essa operação não existe.");
  if (op.kind !== kind) throw new CentralLinesInvalid("Essa operação não é desse tipo: cada tipo desfaz-se no seu sítio.");
  if (op.undoneAt != null) throw new CentralLinesConflict("Essa operação já foi desfeita.");
  const changes: Change[] = op.changesJson ? JSON.parse(String(op.changesJson)) : [];
  const diffs = await diffsOf(db, changes);
  if (diffs.length) throw new CentralLinesConflict(`Não se pode desfazer: houve mudanças depois. Revê primeiro: ${diffs.slice(0, 8).join("; ")}${diffs.length > 8 ? `; e mais ${diffs.length - 8}` : ""}.`);
  const at = utc(now);
  return inTx(db, async (tx) => {
    const claimed = await tx.execute(sql`UPDATE central_imports SET undoneAt = ${at}, undoneById = ${userId} WHERE id = ${id} AND undoneAt IS NULL`);
    if (!affected(claimed)) throw new CentralLinesConflict("Essa operação já foi desfeita.");
    const opId = await openOperation(tx, "desfazer", op.section == null ? null : String(op.section), userId, at, `Desfazer a operação #${id}`, id);
    const inverse = await restore(tx, changes, userId, at);
    await assertNoCrossLineKeys(tx);
    await closeOperation(tx, opId, inverse, { changes: inverse.length });
    return { undone: inverse.length };
  });
}

// ─── Importar do portal ─────────────────────────────────────────────────────

/** Quantas perdidas por tratar voltariam a contar se estas chaves deixarem de ser nossas (as regras do separador Perdidas). */
async function missedBack(db: Db, keys: readonly string[], now: number): Promise<number> {
  return missedFromPhones(db, keys.filter((k) => k.startsWith("+")), now);
}

export interface ImportPreview {
  section: PortalSection | null;
  errors: Array<{ line: number; message: string }>;
  stamp: string;
  plan: ImportPlan | null;
  missedBack: number;
  /** Os agrupamentos, para ver antes de aplicar. */
  groups: Array<{ name: string; numbers: string[]; line: string }>;
}

async function prepareImport(db: Db, text: string, opts: ImportOptions, now: number): Promise<{ preview: ImportPreview; state: { lines: LineState[]; numbers: NumberState[] } }> {
  const parsed = parsePortalTable(text);
  const state = await readState(db);
  const stamp = stampOf(state);
  if (parsed.errors.length || !parsed.section) return { state, preview: { section: parsed.section, errors: parsed.errors, stamp, plan: null, missedBack: 0, groups: [] } };
  const plan = planImport(state.lines, state.numbers, parsed.section, parsed.rows, opts);
  const lineName = new Map(state.lines.map((l) => [l.id, l.displayName]));
  const groupsByRef = new Map<string, { name: string; numbers: string[]; line: string }>();
  for (const nl of plan.newLines) groupsByRef.set(nl.ref, { name: nl.displayName, numbers: [], line: "nova" });
  for (const n of plan.newNumbers) {
    const ref = String(n.lineRef);
    const g = groupsByRef.get(ref) ?? { name: typeof n.lineRef === "number" ? lineName.get(n.lineRef) ?? `#${n.lineRef}` : ref, numbers: [], line: typeof n.lineRef === "number" ? `#${n.lineRef}` : "nova" };
    g.numbers.push(n.shortCode);
    groupsByRef.set(ref, g);
  }
  return { state, preview: { section: parsed.section, errors: [], stamp, plan, missedBack: await missedBack(db, plan.keysOff, now), groups: [...groupsByRef.values()] } };
}

export async function previewImport(db: Db, text: string, opts: ImportOptions, now = Date.now()): Promise<ImportPreview> {
  return (await prepareImport(db, text, opts, now)).preview;
}

/** Aplica a importação vista na pré-visualização; recusa se a lista mudou entretanto (`stamp`). */
export async function applyImport(db: Db, userId: number, text: string, opts: ImportOptions, stamp: string, now = Date.now()): Promise<{ id: number; counts: ImportPlan["counts"] }> {
  const { preview } = await prepareImport(db, text, opts, now);
  if (preview.errors.length || !preview.plan || !preview.section) throw new CentralLinesInvalid("A colagem tem erros: vê a pré-visualização.");
  if (preview.stamp !== stamp) throw new CentralLinesConflict("A lista mudou desde a pré-visualização (outra importação ou edição). Faz a pré-visualização outra vez.");
  const plan = preview.plan;
  if (plan.blocked) throw new CentralLinesInvalid(plan.blocked);
  const at = utc(now);
  const section = preview.section;
  return inTx(db, async (tx) => {
    const c = plan.counts;
    const opId = await openOperation(tx, "importacao", section, userId, at,
      `Importação (${section === "empresa" ? "números da empresa" : "números de utilizadores"}): ${c.newNumbers} novos, ${c.changed} mudados, ${plan.missing.filter((m) => m.applied).length} desativados`);
    const changes: Change[] = [];
    const refs = new Map<string, number>();
    for (const nl of plan.newLines) {
      const res = await tx.execute(sql`INSERT INTO central_lines (oneNetName, displayName, kind, city, nameSource, kindSource, holder, active, importId, version, createdAt, createdById)
          VALUES (${nl.oneNetName}, ${nl.displayName}, ${nl.kind}, ${nl.city}, 'portal', 'portal', 'nenhum', 1, ${opId}, 0, ${at}, ${userId})`);
      const id = insertIdOf(res);
      refs.set(nl.ref, id);
      changes.push({ t: "line", id, before: null, after: { oneNetName: nl.oneNetName, displayName: nl.displayName, kind: nl.kind, city: nl.city, active: 1 } });
    }
    const lineRef = (r: number | string) => (typeof r === "number" ? r : refs.get(r)!);
    for (const u of plan.lineUpdates) {
      const before = pick((await readOne(tx, "line", u.id)) ?? {}, Object.keys(u.set));
      await updateVersioned(tx, "central_lines", u.id, u.version, { ...u.set, importId: opId }, userId, at);
      changes.push({ t: "line", id: u.id, before, after: { ...u.set } });
    }
    // Em dois tempos: 1.º sai de ativo tudo o que muda (as chaves únicas ficam livres, mesmo numa troca ou
    // renumeração em cadeia); 2.º escreve-se o fim. A simulação do plano já garantiu que o fim não repete chaves.
    const live = new Map<number, Rec>();
    for (const u of plan.numberUpdates) live.set(u.id, (await readOne(tx, "number", u.id)) ?? {});
    for (const u of plan.numberUpdates) if (Number(live.get(u.id)!.active) === 1) await updateVersioned(tx, "central_line_numbers", u.id, u.version, { active: 0 }, userId, at);
    for (const u of plan.numberUpdates) {
      const row = live.get(u.id)!;
      const wasOn = Number(row.active) === 1;
      const { lineRef: ref, ...rest } = u.set;
      const set: Rec = { ...rest };
      if (ref !== undefined) set.lineId = lineRef(ref);
      if (!("active" in set)) set.active = wasOn;
      for (const k of Object.keys(set)) if (typeof set[k] === "boolean") set[k] = set[k] ? 1 : 0;
      const before = pick(row, Object.keys(set));
      await updateVersioned(tx, "central_line_numbers", u.id, u.version + (wasOn ? 1 : 0), { ...set, importId: opId }, userId, at);
      changes.push({ t: "number", id: u.id, before, after: set });
    }
    for (const n of plan.newNumbers) {
      const lineId = lineRef(n.lineRef);
      const res = await tx.execute(sql`INSERT INTO central_line_numbers (lineId, device, shortCode, publicNumber, shortKey, publicKey, ambiguous, source, section, lineManual, active, importId, version, createdAt, createdById)
          VALUES (${lineId}, ${n.device}, ${n.shortCode}, ${n.publicNumber}, ${n.shortKey}, ${n.publicKey}, ${n.ambiguous ? 1 : 0}, 'portal', ${n.section}, 0, 1, ${opId}, 0, ${at}, ${userId})`);
      changes.push({ t: "number", id: insertIdOf(res), before: null, after: { lineId, device: n.device, shortCode: n.shortCode, shortKey: n.shortKey, publicNumber: n.publicNumber, publicKey: n.publicKey, ambiguous: n.ambiguous ? 1 : 0, source: "portal", section: n.section, active: 1 } });
    }
    await assertNoCrossLineKeys(tx);
    await closeOperation(tx, opId, changes, plan.counts);
    return { id: opId, counts: plan.counts };
  });
}

/** Nenhuma chave ativa em duas linhas diferentes; se houver, a operação não fica. */
async function assertNoCrossLineKeys(tx: Db): Promise<void> {
  const bad = crossLineKeys((await readState(tx)).numbers);
  if (bad.length) throw new CentralLinesConflict(`Ficava o mesmo número em duas linhas diferentes (${bad.length}). Nada foi gravado: revê os conflitos.`);
}

// ─── Curtos antigos ─────────────────────────────────────────────────────────

export interface OldShortPreview {
  errors: Array<{ line: number; message: string }>;
  stamp: string;
  rows: Array<{ line: number; oldCode: string; newCode: string; lineId: number | null; lineName: string | null; status: "novo" | "ja_esta" | "sem_novo" | "conflito" }>;
}
async function prepareOldShorts(db: Db, text: string): Promise<{ preview: OldShortPreview; state: { lines: LineState[]; numbers: NumberState[] } }> {
  const { pairs, errors } = parseOldShortCodes(text);
  const state = await readState(db);
  const activeLines = new Map(state.lines.filter((l) => l.active).map((l) => [l.id, l]));
  const live = state.numbers.filter((n) => n.active);
  const rows: OldShortPreview["rows"] = pairs.map((p) => {
    const target = live.find((n) => n.shortKey === p.newKey && activeLines.has(n.lineId));
    if (!target) return { line: p.line, oldCode: p.oldCode, newCode: p.newCode, lineId: null, lineName: null, status: "sem_novo" as const };
    const line = activeLines.get(target.lineId)!;
    const taken = live.find((n) => n.shortKey === p.oldKey || n.publicKey === p.oldKey);
    const status = !taken ? "novo" as const : taken.lineId === target.lineId ? "ja_esta" as const : "conflito" as const;
    return { line: p.line, oldCode: p.oldCode, newCode: p.newCode, lineId: line.id, lineName: line.displayName, status };
  });
  return { state, preview: { errors, stamp: stampOf(state), rows } };
}
export async function previewOldShorts(db: Db, text: string): Promise<OldShortPreview> {
  return (await prepareOldShorts(db, text)).preview;
}
/** Junta cada curto antigo à linha do novo, como número manual de computador. */
export async function applyOldShorts(db: Db, userId: number, text: string, stamp: string, now = Date.now()): Promise<{ id: number; added: number }> {
  const { preview } = await prepareOldShorts(db, text);
  if (preview.errors.length) throw new CentralLinesInvalid("A colagem tem erros: vê a pré-visualização.");
  if (preview.stamp !== stamp) throw new CentralLinesConflict("A lista mudou desde a pré-visualização. Faz a pré-visualização outra vez.");
  const todo = preview.rows.filter((r) => r.status === "novo");
  if (!todo.length) throw new CentralLinesInvalid("Não há nenhum curto antigo para juntar.");
  const at = utc(now);
  return inTx(db, async (tx) => {
    const opId = await openOperation(tx, "importacao", "antigos", userId, at, `Curtos antigos: ${todo.length} juntos às linhas dos novos`);
    const changes: Change[] = [];
    for (const r of todo) {
      const shortKey = centralTargetKey(r.oldCode)!;
      const res = await tx.execute(sql`INSERT INTO central_line_numbers (lineId, device, shortCode, publicNumber, shortKey, publicKey, ambiguous, source, section, lineManual, note, active, importId, version, createdAt, createdById)
          VALUES (${r.lineId}, 'computador', ${r.oldCode}, NULL, ${shortKey}, NULL, 0, 'manual', NULL, 0, ${OLD_SHORT_NOTE}, 1, ${opId}, 0, ${at}, ${userId})`);
      changes.push({ t: "number", id: insertIdOf(res), before: null, after: { lineId: r.lineId, device: "computador", shortCode: r.oldCode, shortKey, source: "manual", note: OLD_SHORT_NOTE, active: 1 } });
    }
    await assertNoCrossLineKeys(tx);
    await closeOperation(tx, opId, changes, { added: todo.length });
    return { id: opId, added: todo.length };
  });
}

// ─── Edições à mão ──────────────────────────────────────────────────────────

async function recordEdit(tx: Db, userId: number, at: string, summary: string, changes: Change[]): Promise<number> {
  const id = await openOperation(tx, "edicao", null, userId, at, summary);
  await closeOperation(tx, id, changes, { changes: changes.length });
  return id;
}
async function lineRow(db: Db, id: number): Promise<LineState> {
  const l = (await readState(db)).lines.find((x) => x.id === id);
  if (!l) throw new CentralLinesInvalid("Essa linha não existe.");
  return l;
}

export interface LineEdit {
  id: number; version: number;
  displayName?: string; kind?: LineKind; city?: LineCity | null;
  holder?: LineHolder; employeeId?: number | null; active?: boolean;
}
/**
 * Nome, tipo e cidade (passam a "escritos à mão"), quem usa a linha e ativar
 * ou desativar. Ligar a um colaborador é só identificação: não dá acesso a nada.
 */
export async function editLine(db: Db, userId: number, e: LineEdit, now = Date.now()): Promise<{ id: number; operationId: number }> {
  const l = await lineRow(db, e.id);
  if (l.version !== e.version) throw new CentralLinesConflict("Alguém mudou esta linha entretanto. Volta a abrir e refaz.");
  const set: Rec = {};
  if (e.displayName !== undefined) {
    const name = e.displayName.trim().slice(0, 80);
    if (!name) throw new CentralLinesInvalid("O nome não pode ficar vazio.");
    if (/\d{7,}/.test(name.replace(/[\s.]/g, ""))) throw new CentralLinesInvalid("O nome não leva telefones.");
    if (name !== l.displayName || l.nameSource !== "manual") Object.assign(set, { displayName: name, nameSource: "manual" });
  }
  if (e.kind !== undefined && (e.kind !== l.kind || l.kindSource !== "manual")) Object.assign(set, { kind: e.kind, kindSource: "manual" });
  if (e.city !== undefined && (e.city !== l.city || l.kindSource !== "manual")) Object.assign(set, { city: e.city, kindSource: "manual" });
  const holder = e.holder ?? l.holder;
  const employeeId = e.holder !== undefined && e.holder !== "colaborador" ? null : e.employeeId !== undefined ? e.employeeId : l.employeeId;
  if (holder !== l.holder) set.holder = holder;
  if (employeeId !== l.employeeId) set.employeeId = employeeId;
  const err = holderError({ holder, employeeId, nameSource: (set.nameSource as ValueSource) ?? l.nameSource, displayName: (set.displayName as string) ?? l.displayName });
  if (err) throw new CentralLinesInvalid(err);
  if (set.employeeId != null) {
    const emp = rowsOf(await db.execute(sql`SELECT id FROM employees WHERE id = ${Number(set.employeeId)} AND isActive = 1 AND (contractType IS NULL OR contractType <> 'partner_company')`))[0];
    if (!emp) throw new CentralLinesInvalid("Essa ficha não está ativa (ou é de uma empresa parceira).");
  }
  if (e.active !== undefined && e.active !== l.active) set.active = e.active ? 1 : 0;
  if (!Object.keys(set).length) return { id: l.id, operationId: 0 };
  const at = utc(now);
  const before = pick(l as unknown as Rec, Object.keys(set).map((k) => k));
  if ("active" in set) before.active = l.active ? 1 : 0;
  return inTx(db, async (tx) => {
    await updateVersioned(tx, "central_lines", l.id, l.version, set, userId, at);
    const opId = await recordEdit(tx, userId, at, `Linha #${l.id}: ${Object.keys(set).filter((k) => !/Source$/.test(k)).join(", ")}`, [{ t: "line", id: l.id, before, after: set }]);
    return { id: l.id, operationId: opId };
  });
}

export interface NumberEdit { id: number; version: number; device?: LineDevice; active?: boolean; note?: string | null }
/** Tipo de aparelho, nota, ativar e desativar um número. */
export async function editNumber(db: Db, userId: number, e: NumberEdit, now = Date.now()): Promise<{ operationId: number }> {
  const state = await readState(db);
  const n = state.numbers.find((x) => x.id === e.id);
  if (!n) throw new CentralLinesInvalid("Esse número não existe.");
  if (n.version !== e.version) throw new CentralLinesConflict("Alguém mudou este número entretanto. Volta a abrir e refaz.");
  const set: Rec = {};
  if (e.device !== undefined && e.device !== n.device) set.device = e.device;
  if (e.note !== undefined && (e.note?.trim() || null) !== n.note) set.note = e.note?.trim().slice(0, 80) || null;
  if (e.active !== undefined && e.active !== n.active) Object.assign(set, { active: e.active ? 1 : 0, offBy: e.active ? null : "manual" });
  if (!Object.keys(set).length) return { operationId: 0 };
  if (set.active === 1) {
    if (!state.lines.find((l) => l.id === n.lineId)?.active) throw new CentralLinesInvalid("A linha deste número está inativa: ativa primeiro a linha.");
    const clash = state.numbers.some((o) => o.active && o.id !== n.id && [o.shortKey, o.publicKey].some((k) => k && (k === n.shortKey || k === n.publicKey)));
    if (clash) throw new CentralLinesConflict("Já há um número ativo com a mesma chave.");
  }
  const at = utc(now);
  return inTx(db, async (tx) => {
    const before = pick(n as unknown as Rec, Object.keys(set));
    if ("active" in set) before.active = n.active ? 1 : 0;
    await updateVersioned(tx, "central_line_numbers", n.id, n.version, set, userId, at);
    await assertNoCrossLineKeys(tx);
    return { operationId: await recordEdit(tx, userId, at, `Número ${n.shortCode}: ${Object.keys(set).join(", ")}`, [{ t: "number", id: n.id, before, after: set }]) };
  });
}

/** Um número escrito à mão (ex.: um curto que o portal não mostra). */
export async function addManualNumber(db: Db, userId: number, a: { lineId: number; shortCode: string; publicNumber?: string | null; device: LineDevice; note?: string | null }, now = Date.now()): Promise<{ id: number; operationId: number }> {
  const l = await lineRow(db, a.lineId);
  if (!l.active) throw new CentralLinesInvalid("Essa linha está inativa: ativa-a primeiro.");
  const code = a.shortCode.replace(/\s+/g, "");
  if (!/^\d{1,15}$/.test(code)) throw new CentralLinesInvalid("O curto leva só algarismos.");
  const shortKey = centralTargetKey(code)!;
  const pub = a.publicNumber?.replace(/[\s().-]/g, "") || null;
  if (pub && !/^\+?\d{9,15}$/.test(pub)) throw new CentralLinesInvalid("O número público não se percebe.");
  const publicKey = pub ? centralTargetKey(pub) : null;
  const state = await readState(db);
  const keys = [shortKey, publicKey].filter((k): k is string => !!k);
  const clash = state.numbers.find((o) => o.active && [o.shortKey, o.publicKey].some((k) => k && keys.includes(k)));
  if (clash) throw new CentralLinesConflict(`Esse número já está ativo${clash.lineId === l.id ? " nesta linha" : " noutra linha"} (${clash.shortCode}).`);
  const at = utc(now);
  const ambiguous = shortKey.startsWith("+") && shortKey !== publicKey ? 1 : 0;
  return inTx(db, async (tx) => {
    const opId = await openOperation(tx, "edicao", null, userId, at, `Linha #${l.id}: número ${code} acrescentado à mão`);
    const res = await tx.execute(sql`INSERT INTO central_line_numbers (lineId, device, shortCode, publicNumber, shortKey, publicKey, ambiguous, source, section, lineManual, note, active, importId, version, createdAt, createdById)
        VALUES (${l.id}, ${a.device}, ${code}, ${publicKey}, ${shortKey}, ${publicKey}, ${ambiguous}, 'manual', NULL, 0, ${a.note?.trim().slice(0, 80) || null}, 1, NULL, 0, ${at}, ${userId})`);
    const id = insertIdOf(res);
    await assertNoCrossLineKeys(tx);
    await closeOperation(tx, opId, [{ t: "number", id, before: null, after: { lineId: l.id, device: a.device, shortCode: code, shortKey, publicKey, source: "manual", active: 1 } }], { changes: 1 });
    return { id, operationId: opId };
  });
}

/**
 * Separar (para uma linha nova, sem colaborador) ou mudar números para outra
 * linha. Ficam marcados "mudado à mão": a importação nunca os volta a mudar.
 */
export async function moveNumbers(db: Db, userId: number, m: { numbers: Array<{ id: number; version: number }>; toLineId?: number | null; newLineName?: string | null }, now = Date.now()): Promise<{ lineId: number; operationId: number }> {
  const state = await readState(db);
  const moving = m.numbers.map((x) => {
    const n = state.numbers.find((o) => o.id === x.id);
    if (!n) throw new CentralLinesInvalid("Um desses números já não existe.");
    if (n.version !== x.version) throw new CentralLinesConflict("Alguém mudou um destes números entretanto. Volta a abrir e refaz.");
    return n;
  });
  const name = m.newLineName?.trim().slice(0, 80) ?? "";
  if (!m.toLineId && !name) throw new CentralLinesInvalid("Dá um nome à linha nova.");
  const toLine = m.toLineId ? state.lines.find((l) => l.id === m.toLineId) : null;
  if (m.toLineId && !toLine) throw new CentralLinesInvalid("Essa linha não existe.");
  if (toLine && !toLine.active) throw new CentralLinesInvalid("Essa linha está inativa: ativa-a primeiro, ou escolhe outra.");
  if (/\d{7,}/.test(name.replace(/[\s.]/g, ""))) throw new CentralLinesInvalid("O nome não leva telefones.");
  const at = utc(now);
  return inTx(db, async (tx) => {
    const opId = await openOperation(tx, "edicao", null, userId, at, m.toLineId ? `${moving.length} número(s) mudados para a linha #${m.toLineId}` : `${moving.length} número(s) separados para a linha "${name}"`);
    const changes: Change[] = [];
    let lineId = m.toLineId ?? 0;
    if (!lineId) {
      const source = state.lines.find((l) => l.id === moving[0]?.lineId);
      const res = await tx.execute(sql`INSERT INTO central_lines (oneNetName, displayName, kind, city, nameSource, kindSource, holder, active, importId, version, createdAt, createdById)
          VALUES (NULL, ${name}, ${source?.kind ?? "outra"}, ${source?.city ?? null}, 'manual', 'manual', 'nenhum', 1, NULL, 0, ${at}, ${userId})`);
      lineId = insertIdOf(res);
      changes.push({ t: "line", id: lineId, before: null, after: { displayName: name, active: 1 } });
    }
    for (const n of moving) {
      if (n.lineId === lineId) continue;
      await updateVersioned(tx, "central_line_numbers", n.id, n.version, { lineId, lineManual: 1 }, userId, at);
      changes.push({ t: "number", id: n.id, before: { lineId: n.lineId, lineManual: n.lineManual ? 1 : 0 }, after: { lineId, lineManual: 1 } });
    }
    await assertNoCrossLineKeys(tx);
    await closeOperation(tx, opId, changes, { changes: changes.length });
    return { lineId, operationId: opId };
  });
}

/** Juntar uma linha a outra: os números passam (mudados à mão) e a que sai fica inativa. Colaboradores diferentes → recusa. */
export async function joinLines(db: Db, userId: number, j: { fromId: number; fromVersion: number; intoId: number; intoVersion: number }, now = Date.now()): Promise<{ operationId: number }> {
  if (j.fromId === j.intoId) throw new CentralLinesInvalid("Escolhe duas linhas diferentes.");
  const state = await readState(db);
  const from = state.lines.find((l) => l.id === j.fromId), into = state.lines.find((l) => l.id === j.intoId);
  if (!from || !into) throw new CentralLinesInvalid("Essa linha não existe.");
  if (!into.active) throw new CentralLinesInvalid("A linha que fica está inativa: ativa-a primeiro, ou junta ao contrário.");
  if (from.version !== j.fromVersion || into.version !== j.intoVersion) throw new CentralLinesConflict("Alguém mudou estas linhas entretanto. Volta a abrir e refaz.");
  if (from.employeeId != null && from.employeeId !== into.employeeId) throw new CentralLinesInvalid("As duas linhas têm colaboradores diferentes (ou só a que sai tem). Escolhe primeiro um: tira o colaborador da que sai.");
  const at = utc(now);
  return inTx(db, async (tx) => {
    const opId = await openOperation(tx, "edicao", null, userId, at, `Linha #${from.id} junta à linha #${into.id}`);
    const changes: Change[] = [];
    for (const n of state.numbers.filter((x) => x.lineId === from.id)) {
      await updateVersioned(tx, "central_line_numbers", n.id, n.version, { lineId: into.id, lineManual: 1 }, userId, at);
      changes.push({ t: "number", id: n.id, before: { lineId: from.id, lineManual: n.lineManual ? 1 : 0 }, after: { lineId: into.id, lineManual: 1 } });
    }
    await updateVersioned(tx, "central_lines", from.id, from.version, { active: 0 }, userId, at);
    changes.push({ t: "line", id: from.id, before: { active: from.active ? 1 : 0 }, after: { active: 0 } });
    await closeOperation(tx, opId, changes, { changes: changes.length });
    return { operationId: opId };
  });
}

/** "Usar o nome da linha": limpa os nomes antigos por número (`central_numbers.name`) dos números desta linha. */
export async function useLineName(db: Db, userId: number, lineId: number, now = Date.now()): Promise<{ cleared: number; operationId: number }> {
  const state = await readState(db);
  const keys = [...new Set(state.numbers.filter((n) => n.lineId === lineId).flatMap((n) => [n.shortKey, n.publicKey].filter((k): k is string => !!k)))];
  const named = keys.length ? rowsOf(await db.execute(sql`SELECT target, name FROM central_numbers WHERE name IS NOT NULL AND target IN (${inList(keys)})`)) : [];
  if (!named.length) return { cleared: 0, operationId: 0 };
  const at = utc(now);
  return inTx(db, async (tx) => {
    const opId = await openOperation(tx, "edicao", null, userId, at, `Linha #${lineId}: nomes antigos por número limpos (${named.length})`);
    const changes: Change[] = [];
    for (const r of named) {
      const res = await tx.execute(sql`UPDATE central_numbers SET name = NULL, updatedById = ${userId}, updatedAt = ${at} WHERE target = ${String(r.target)} AND name = ${String(r.name)}`);
      if (!affected(res)) throw new CentralLinesConflict("Um nome mudou entretanto. Volta a abrir e refaz.");
      changes.push({ t: "cname", id: String(r.target), before: { name: String(r.name) }, after: { name: null } });
    }
    await closeOperation(tx, opId, changes, { cleared: changes.length });
    return { cleared: changes.length, operationId: opId };
  });
}

// ─── Chaves antigas ("+" e 8 algarismos) ────────────────────────────────────

/** A forma errada da leitura antiga: "+" seguido de exatamente 8 algarismos (um curto de computador). */
const OLD_KEY = /^\+\d{8}$/;
const LIKE_OLD = "+________";
/** Quantos registos muda cada "Corrigir chaves antigas" (o ecrã repete enquanto faltarem). */
export const OLD_KEYS_BATCH = 500;
const OLD_KEYS_SCAN = 20_000;

export interface OldKeysCount { calls: number; numbers: number; people: number }
interface OldKeyWork {
  calls: Array<{ id: number; set: Rec; before: Rec }>;
  numbers: Array<{ from: string; to: string; passName: string | null }>;
  people: Array<{ id: number; from: string; to: string }>;
  kept: string[];
}
/**
 * O que a correção mudaria: a MESMA condição serve para contar e para corrigir.
 * Quem ligou só passa a interno se o `remoteRaw` relido pela leitura nova der
 * interno (ex.: " 50012345", com espaço, continua de fora). Os que ficam por
 * colisão com a chave nova não contam.
 */
async function oldKeyWork(db: Db): Promise<OldKeyWork> {
  const strip = (k: string) => k.slice(1);
  const work: OldKeyWork = { calls: [], numbers: [], people: [], kept: [] };
  const calls = rowsOf(await db.execute(sql`SELECT /*+ MAX_EXECUTION_TIME(8000) */ c.id, c.target, c.remoteRaw, c.remoteE164, c.internal,
      (SELECT d.id FROM central_onenet_calls d WHERE d.sessionId = c.sessionId AND d.target = SUBSTRING(c.target, 2) LIMIT 1) AS clashId
      FROM central_onenet_calls c WHERE c.target LIKE ${LIKE_OLD} OR c.remoteE164 LIKE ${LIKE_OLD} ORDER BY c.id LIMIT ${sql.raw(String(OLD_KEYS_SCAN))}`));
  for (const c of calls) {
    const set: Rec = {}, before: Rec = {};
    const remote = String(c.remoteE164 ?? "");
    if (OLD_KEY.test(remote)) {
      if (readCentralNumber(c.remoteRaw).internal) { Object.assign(set, { remoteE164: null, internal: 1 }); Object.assign(before, { remoteE164: remote, internal: Number(c.internal) }); }
      else work.kept.push(`chamada #${c.id}: o outro número não é interno pela leitura nova`);
    }
    const target = String(c.target);
    if (OLD_KEY.test(target)) {
      if (c.clashId != null) work.kept.push(`chamada #${c.id} (já existe a mesma com a chave nova: #${c.clashId})`);
      else { set.target = strip(target); before.target = target; }
    }
    if (Object.keys(set).length) work.calls.push({ id: Number(c.id), set, before });
  }
  const numbers = rowsOf(await db.execute(sql`SELECT n.target, n.name, d.target AS clash, d.name AS clashName FROM central_numbers n
      LEFT JOIN central_numbers d ON d.target = SUBSTRING(n.target, 2) WHERE n.target LIKE ${LIKE_OLD} LIMIT 5000`));
  for (const n of numbers) {
    const from = String(n.target);
    if (!OLD_KEY.test(from)) continue;
    if (n.clash == null) work.numbers.push({ from, to: strip(from), passName: null });
    // já existe o número com a chave nova: só lhe passa o nome, se ele não tiver (depois disso já não conta)
    else if (n.name && !n.clashName) work.numbers.push({ from, to: strip(from), passName: String(n.name) });
    else work.kept.push(`número ${strip(from)} (já existe com a chave nova)`);
  }
  const people = rowsOf(await db.execute(sql`SELECT p.id, p.target, p.userId, d.id AS clash FROM central_number_people p
      LEFT JOIN central_number_people d ON d.target = SUBSTRING(p.target, 2) AND d.userId = p.userId WHERE p.target LIKE ${LIKE_OLD} LIMIT 5000`));
  for (const r of people) {
    const from = String(r.target);
    if (!OLD_KEY.test(from)) continue;
    if (r.clash != null) work.kept.push(`conta #${r.userId} no número ${strip(from)} (já lá estava com a chave nova)`);
    else work.people.push({ id: Number(r.id), from, to: strip(from) });
  }
  return work;
}
/** Quantos registos a correção ainda mudaria. Só conta, não muda nada. */
export async function countOldKeys(db: Db): Promise<OldKeysCount> {
  const w = await oldKeyWork(db);
  return { calls: w.calls.length, numbers: w.numbers.length, people: w.people.length };
}

/**
 * "Corrigir chaves antigas": passa o número da central para a chave nova e quem
 * ligou de um computador para interno (fica o `remoteRaw`), com cópia para
 * desfazer. Um lote de cada vez (`OLD_KEYS_BATCH`); cada registo só muda se
 * ainda estiver como foi lido (compare-and-set): com duas abas, a segunda recusa
 * e nada fica a meio. Numa colisão não se junta nada à força: fica e vem na lista.
 */
export async function fixOldKeys(db: Db, userId: number, now = Date.now()): Promise<{ id: number; fixed: OldKeysCount; kept: string[]; remaining: number }> {
  const work = await oldKeyWork(db);
  const total = work.calls.length + work.numbers.length + work.people.length;
  if (!total) throw new CentralLinesInvalid("Não há chaves antigas para corrigir.");
  let room = OLD_KEYS_BATCH;
  const take = <T>(xs: T[]): T[] => { const out = xs.slice(0, Math.max(0, room)); room -= out.length; return out; };
  const calls = take(work.calls), numbers = take(work.numbers), people = take(work.people);
  const at = utc(now);
  const raced = () => new CentralLinesConflict("Estes registos mudaram entretanto (outra correção noutra aba?). Volta a abrir e vê o que falta.");
  const same = (before: Rec) => sql.join(Object.entries(before).map(([f, v]) => (v === null ? sql`${col(f)} IS NULL` : sql`${col(f)} = ${v}`)), sql` AND `);
  return inTx(db, async (tx) => {
    const opId = await openOperation(tx, "correcao", null, userId, at, `Chaves antigas: ${calls.length} chamadas, ${numbers.length} números, ${people.length} pessoas`);
    const changes: Change[] = [];
    for (const c of calls) {
      const res = await tx.execute(sql`UPDATE central_onenet_calls SET ${sql.join(Object.entries(c.set).map(([f, v]) => sql`${col(f)} = ${v}`), sql`, `)} WHERE id = ${c.id} AND ${same(c.before)}`);
      if (!affected(res)) throw raced();
      changes.push({ t: "call", id: c.id, before: c.before, after: c.set });
    }
    for (const n of numbers) {
      if (n.passName !== null) {
        const res = await tx.execute(sql`UPDATE central_numbers SET name = ${n.passName} WHERE target = ${n.to} AND name IS NULL`);
        if (!affected(res)) throw raced();
        changes.push({ t: "cname", id: n.to, before: { name: null }, after: { name: n.passName } });
        continue;
      }
      const res = await tx.execute(sql`UPDATE central_numbers SET target = ${n.to} WHERE target = ${n.from}`);
      if (!affected(res)) throw raced();
      changes.push({ t: "cname", id: n.to, before: { target: n.from }, after: { target: n.to } });
    }
    for (const p of people) {
      const res = await tx.execute(sql`UPDATE central_number_people SET target = ${p.to} WHERE id = ${p.id} AND target = ${p.from}`);
      if (!affected(res)) throw raced();
      changes.push({ t: "person", id: p.id, before: { target: p.from }, after: { target: p.to } });
    }
    const fixed: OldKeysCount = { calls: calls.length, numbers: numbers.length, people: people.length };
    await closeOperation(tx, opId, changes, { ...fixed, kept: work.kept.length });
    return { id: opId, fixed, kept: work.kept, remaining: total - calls.length - numbers.length - people.length };
  });
}