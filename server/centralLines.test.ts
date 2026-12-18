/**
 * Central Vodafone, fase 3A — a lista de números da central (linhas): leitura
 * do portal, importação com desfazer, edições, nomes, números nossos como
 * internos, privacidade da API e correção das chaves antigas. Sem rede. O SQL
 * corre numa SQLite em memória com as tabelas das migrações 0960 e 0965.
 * Todos os telefones, curtos e nomes são inventados.
 */
import { readFileSync } from "node:fs";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  db: null as any,
  queries: [] as string[],
  logs: [] as any[],
  failWith: null as ((sql: string) => string | null) | null,
  user: null as any,
}));
const dialect = new MySqlDialect();
const lite = (s: string) => s
  .replace(/\/\*\+.*?\*\//g, "").replace(/INSERT IGNORE INTO/g, "INSERT OR IGNORE INTO").replace(/ON DUPLICATE KEY UPDATE/g, "ON CONFLICT DO UPDATE SET")
  .replace(/VALUES\((\w+)\)/g, "excluded.$1").replace(/\bLEAST\(/g, "min(").replace(/\bGREATEST\(/g, "max(").replace(/\bIF\(/g, "iif(");
const fakeDb = {
  execute: async (q: any) => {
    const { sql, params } = dialect.sqlToQuery(q);
    h.queries.push(sql);
    const code = h.failWith?.(sql);
    if (code) throw Object.assign(new Error("Failed query"), { cause: { code } });
    const st = h.db.prepare(lite(sql));
    if (/^\s*SELECT/i.test(sql)) return [st.all(...params)];
    const r = st.run(...params);
    return [{ affectedRows: Number(r.changes), insertId: Number(r.lastInsertRowid) }];
  },
  // como a transação do Drizzle: se der erro, nada fica
  transaction: async <T>(fn: (tx: any) => Promise<T>): Promise<T> => {
    h.db.exec("BEGIN");
    try { const r = await fn(fakeDb); h.db.exec("COMMIT"); return r; } catch (e) { h.db.exec("ROLLBACK"); throw e; }
  },
};
vi.mock("./db", async (orig) => ({ ...(await orig<typeof import("./db")>()), getDb: async () => fakeDb, logActivity: async (x: any) => { h.logs.push(x); }, getEmployeeByUserId: async () => null, getUserModuleOverrides: async () => ({}) }));
vi.mock("./cityAccess", async (orig) => ({ ...(await orig<typeof import("./cityAccess")>()), loadCityAccess: async () => ({ all: true, defaultCityId: null, cityIds: [], projectIds: [], missingCostCenter: false }), loadCityAccessParts: async () => ({ base: { all: true, defaultCityId: null, cityIds: [], projectIds: [], missingCostCenter: false }, all: null }) }));
vi.mock("@vercel/functions", async (orig) => ({ ...(await orig<typeof import("@vercel/functions")>()), waitUntil: () => undefined }));
vi.mock("./_core/context", () => ({ createContext: async () => ({ user: h.user, req: { headers: {} }, res: {} }) }));
vi.mock("./crm/scope", async (orig) => ({ ...(await orig<typeof import("./crm/scope")>()), visibleClientIds: async () => new Set<number>() }));
vi.mock("./multiparkDb/bookingSearch", async (orig) => ({ ...(await orig<typeof import("./multiparkDb/bookingSearch")>()), searchLiveBookings: async () => [] }));

import { centralTargetKey, probableExtension, readCentralNumber } from "../shared/centralPhoneCalls";
import {
  LINE_NO_NAME, cleanDisplayName, crossLineKeys, groupPortalRows, holderError, isGenericPortalName, parseOldShortCodes, parsePortalTable, planImport, portalNameKey, resolveLineLabel, samePortalName,
} from "../shared/centralLines";
import { applyNotices, resetCentralCalls, type RawNotice } from "./centralOneNetCalls";
import { resetCallerNames } from "./centralCallerNames";
import { popupNumbers } from "./centralCallStream";
import { emptyBook, targetView } from "./centralLines";
import { centralRouter } from "./centralRouter";
import { setCachedFeatureOverride } from "./_core/featureFlags";
import { MIGRATION_0960_STATEMENTS } from "./migrations/migration_0960";
import { IDEMPOTENT_ERROR_CODES_0965, MIGRATION_0965_STATEMENTS } from "./migrations/migration_0965";
import { SCHEMA_MIGRATIONS } from "./migrations";
import { actionAllowed, procedureAllowed } from "./mcpProceduresApi";
import * as schema from "../drizzle/schema";

const db = fakeDb as any;
const run = (s: string) => h.db.exec(s);
const one = (s: string) => h.db.prepare(s).get() as any;
const rows = (s: string) => h.db.prepare(s).all() as any[];
const as = (role: string, id = 1) => centralRouter.createCaller({ user: { id, role, name: "Ana", isActive: 1, accessOverrides: {} }, req: { headers: {} }, res: {} } as any);
const sa = () => as("super_admin", 3);
const NO = { confirmMoves: false, confirmConflicts: false, deactivateMissing: false };
let seq = 0;
const notice = (ms: number, event: string, o: { session?: string; target?: string; remote?: string } = {}): RawNotice => ({
  id: ++seq, at: new Date(ms).toISOString().slice(0, 23).replace("T", " "),
  paramsJson: JSON.stringify({ query: [["sessionId", o.session ?? "s1"], ["target", o.target ?? "510"], ["remote", o.remote ?? "410"], ["event", event]], body: [], headers: [], cut: [] }),
});
/** Uma perdida de fora, de `remote`, para `target`. */
const missedFrom = (remote: string, session: string, target = "510") =>
  applyNotices(db, [notice(Date.now() - 120_000, "IncomingCall", { session, target, remote }), notice(Date.now() - 100_000, "MissedCall", { session, target, remote })]);

// A tabela "Números de utilizadores" do portal (inventada), com CRLF e um espaço não separável
const USERS = [
  "Número;Número curto;Nome de utilizador;Nome do grupo",
  "351210000101;1101;MESA 101 LISBOA - 910000201;Grupo",
  "351910000301;910000301;MESA 101 LISBOA - 910000201;Grupo",
  "Cliente PC;41101;MESA 101 LISBOA - 910000201;Grupo",
  "351210000102;1102;PDA 102 PORTO;Grupo",
  "351210000105;910000399;PORTAO FARO;Grupo",
  "351210000103;1103;Não atribuído;Grupo",
  "351210000104;1104;Não atribuído;Grupo",
].join("\r\n");
const importUsers = async (text = USERS, options = NO) => {
  const p = await sa().onenetLinesImportPreview({ text, options });
  return sa().onenetLinesImportApply({ text, options, stamp: p.stamp });
};
const lineOf = async (name: string) => (await sa().onenetLines()).lines.find((l) => l.displayName === name)!;
type ActiveRow = { line: string; shortKey: string; publicKey: string | null };
const sortActive = (xs: readonly ActiveRow[]) => [...xs].map((x) => ({ line: x.line, shortKey: x.shortKey, publicKey: x.publicKey })).sort((a, b) => `${a.shortKey}|${a.publicKey}|${a.line}`.localeCompare(`${b.shortKey}|${b.publicKey}|${b.line}`));
/** O que está ativo na BD: chaves e nome da linha. */
const activeNow = () => sortActive(rows("SELECT l.displayName AS line, n.shortKey, n.publicKey FROM central_line_numbers n JOIN central_lines l ON l.id = n.lineId WHERE n.active = 1"));
const resetLines = () => run("DELETE FROM central_line_numbers; DELETE FROM central_lines; DELETE FROM central_imports;");

beforeEach(() => {
  const { DatabaseSync } = (process as any).getBuiltinModule("node:sqlite");
  h.db = new DatabaseSync(":memory:");
  const toLite = (s: string) => s.replace(/(BIG)?INT NOT NULL AUTO_INCREMENT PRIMARY KEY/, "INTEGER PRIMARY KEY AUTOINCREMENT").replace(/CHARACTER SET utf8mb4 COLLATE utf8mb4_bin /g, "")
    .replace(/ENUM\([^)]*\)/g, "TEXT").replace(/\bIF\(/g, "iif(").replace(/UNIQUE KEY `\w+` /g, "UNIQUE ").replace(/,\s*KEY `\w+` \([^)]*\)/g, "").replace(/\) DEFAULT CHARSET=utf8mb4$/, ")");
  // as tabelas saem das próprias migrações
  for (const s of [...MIGRATION_0960_STATEMENTS.filter((x) => x.startsWith("CREATE")), ...MIGRATION_0965_STATEMENTS]) run(toLite(s));
  run(`CREATE TABLE central_onenet_events (id INTEGER PRIMARY KEY, at TEXT, kind TEXT, paramsJson TEXT, interpretedAt TEXT);
    CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, email TEXT, role TEXT, isActive INTEGER);
    CREATE TABLE user_permissions (userId INTEGER, permission TEXT, mode TEXT, scope TEXT, actions TEXT, expiresOn TEXT);
    CREATE TABLE employees (id INTEGER PRIMARY KEY, fullName TEXT, phone TEXT, personalPhone TEXT, projectId INTEGER, position TEXT, userId INTEGER, isActive INTEGER, contractType TEXT);
    CREATE TABLE crm_clients (id INTEGER PRIMARY KEY, status TEXT, displayName TEXT, firstName TEXT, lastName TEXT);
    CREATE TABLE crm_client_phones (clientId INTEGER, phone TEXT);
    CREATE TABLE crm_contacts (id INTEGER PRIMARY KEY, name TEXT, phoneE164 TEXT);
    INSERT INTO users VALUES (1,'Ana','a@x','frontoffice',1),(2,'Bruno','b@x','frontoffice',1),(3,'Carla','c@x','super_admin',1);
    INSERT INTO employees (id, fullName, projectId, position, userId, isActive, contractType) VALUES (7,'Rui Teste',20,'rececao',2,1,'permanent'),(8,'Saiu Teste',20,'rececao',NULL,0,NULL),(9,'Parceira Lda',20,NULL,NULL,1,'partner_company');`);
  Object.assign(h, { queries: [], logs: [], failWith: null, user: null });
  resetCentralCalls(); resetCallerNames();
  for (const f of ["CENTRAL_ONENET_CALLS", "CENTRAL_ONENET_POPUP", "CENTRAL_ONENET_TEAM"]) setCachedFeatureOverride(f, true);
});
afterEach(() => {
  for (const f of ["CENTRAL_ONENET_CALLS", "CENTRAL_ONENET_POPUP", "CENTRAL_ONENET_TEAM"]) setCachedFeatureOverride(f, null);
  // nada do que fica no registo de atividade leva telefones
  expect(JSON.stringify(h.logs)).not.toMatch(/\d{7,}/);
  h.db.close();
});

describe("ler os números (regras puras)", () => {
  it("até 8 algarismos sem espaço nem + é interno; com o espaço ou o + é de fora", () => {
    for (const x of ["1234567", "12345678", "41101"]) expect(readCentralNumber(x), x).toEqual({ e164: null, internal: x });
    expect(readCentralNumber(" 12345678").e164).toBe("+12345678");
    expect(readCentralNumber("+12345678").e164).toBe("+12345678");
    expect(readCentralNumber("910000301").e164).toBe("+351910000301");
    expect(readCentralNumber("123456789012").e164).toBe("+123456789012");
  });
  it("a chave é sempre a mesma, com a lista vazia, cheia ou desativada (a lista resolve-se ao ler)", async () => {
    const key = centralTargetKey(" 351210000101");
    await missedFrom(" 351210000101", "a");
    await importUsers();
    await missedFrom(" 351210000101", "b");
    run("UPDATE central_lines SET active = 0");
    await missedFrom(" 351210000101", "c");
    expect(rows("SELECT DISTINCT remoteE164, internal FROM central_onenet_calls")).toEqual([{ remoteE164: key, internal: 0 }]);
  });
  it("extensão provável: 4 algarismos → os 3 últimos; 5 terminados em 00 → os 3 primeiros", () => {
    expect(probableExtension("1410")).toBe("410");
    expect(probableExtension("41000")).toBe("410");
    expect(probableExtension("41001")).toBeNull();
    expect(probableExtension("410")).toBeNull();
    expect(probableExtension("+3511410")).toBeNull();
  });
  it("a tabela do portal: cabeçalho por qualquer ordem, tabulações, CRLF, Cliente PC, curto ambíguo e erros com a linha", () => {
    const t = parsePortalTable(USERS);
    expect(t.section).toBe("utilizadores");
    expect(t.errors).toEqual([]);
    expect(t.rows).toHaveLength(7);
    expect(t.rows[0]).toMatchObject({ device: "fixo", shortKey: "1101", publicKey: "+351210000101", ambiguous: false });
    expect(t.rows[1]).toMatchObject({ device: "telemovel", shortKey: "+351910000301", publicKey: "+351910000301", ambiguous: false });
    expect(t.rows[2]).toMatchObject({ device: "computador", shortKey: "41101", publicKey: null });
    expect(t.rows[4]).toMatchObject({ shortKey: "+351910000399", publicKey: "+351210000105", ambiguous: true });
    const swapped = parsePortalTable("Nome do grupo\tNúmero curto\tNúmero\tNome de utilizador\nG\t1101\t351210000101\tMESA");
    expect(swapped.rows[0]).toMatchObject({ shortCode: "1101", publicKey: "+351210000101", name: "MESA" });
    const company = parsePortalTable("Número;Número curto;Nome;Nome do grupo\n351210000900;1900;Reencaminhamento VODAFONE;G");
    expect(company).toMatchObject({ section: "empresa", rows: [{ device: "empresa" }] });
    const bad = parsePortalTable("Número;Número curto;Nome de utilizador\n351210000101;1101;A\nabc;1102;B\n351210000103;12a;C\n351210000101;1104;D");
    expect(bad.errors.map((e) => e.line)).toEqual([3, 4, 5]);
    expect(parsePortalTable("sem cabeçalho\n1;2").errors[0].message).toMatch(/cabeçalho/);
  });
  it("agrupa pelo nome exato; os genéricos dão uma linha por número; o nome da linha não leva telefones", () => {
    const groups = groupPortalRows(parsePortalTable(USERS).rows);
    expect(groups.map((g) => g.rows.length)).toEqual([3, 1, 1, 1, 1]);
    expect(isGenericPortalName("Não atribuído")).toBe(true);
    expect(isGenericPortalName("Reemcaminhamento VODAFONE")).toBe(true);
    expect(cleanDisplayName("MESA 101 LISBOA - 910000201")).toBe("MESA 101 LISBOA");
    expect(cleanDisplayName("910000201")).toBe(LINE_NO_NAME);
  });
  it("a ordem dos nomes: nome do número, linha à mão, colaborador ativo, linha do portal, e só depois a provável", () => {
    const src = (o: { own?: Record<string, string>; line?: Record<string, { displayName: string; nameSource: "portal" | "manual"; employeeName: string | null }> }) =>
      ({ numberName: (k: string) => o.own?.[k] ?? null, line: (k: string) => o.line?.[k] ?? null });
    const portal = { displayName: "MESA", nameSource: "portal" as const, employeeName: null };
    expect(resolveLineLabel("1101", src({ own: { "1101": "Receção" }, line: { "1101": { ...portal, nameSource: "manual" } } }))).toEqual({ name: "Receção", probable: false });
    expect(resolveLineLabel("1101", src({ line: { "1101": { displayName: "Mesa à mão", nameSource: "manual", employeeName: "Rui" } } }))).toEqual({ name: "Mesa à mão", probable: false });
    expect(resolveLineLabel("1101", src({ line: { "1101": { ...portal, employeeName: "Rui" } } }))).toEqual({ name: "Rui", probable: false });
    expect(resolveLineLabel("1101", src({ line: { "1101": portal } }))).toEqual({ name: "MESA", probable: false });
    expect(resolveLineLabel("1410", src({ line: { "410": portal } }))).toEqual({ name: "MESA", probable: true });
    expect(resolveLineLabel("41000", src({ own: { "410": "Receção" } }))).toEqual({ name: "Receção", probable: true });
    expect(resolveLineLabel("1410", src({}))).toBeNull();
  });
  it("quem usa: colaborador precisa da ficha; extra precisa de nome à mão; chaves em duas linhas detetam-se", () => {
    expect(holderError({ holder: "colaborador", employeeId: null, nameSource: "portal", displayName: "X" })).toMatch(/colaborador/);
    expect(holderError({ holder: "extra", employeeId: null, nameSource: "portal", displayName: "X" })).toMatch(/nome escrito à mão/);
    expect(holderError({ holder: "extra", employeeId: null, nameSource: "manual", displayName: "Extra noite" })).toBeNull();
    expect(holderError({ holder: "nenhum", employeeId: 7, nameSource: "portal", displayName: "X" })).toMatch(/ficha/);
    expect(crossLineKeys([{ lineId: 1, shortKey: "1101", publicKey: "+351210000101", active: true }, { lineId: 2, shortKey: "+351210000101", publicKey: null, active: true }])).toEqual(["+351210000101"]);
    expect(crossLineKeys([{ lineId: 1, shortKey: "1101", publicKey: null, active: true }, { lineId: 2, shortKey: "1101", publicKey: null, active: false }])).toEqual([]);
  });
  it("curtos antigos: dois por linha, o cabeçalho salta-se", () => {
    const r = parseOldShortCodes("antigo;novo\n12345678;41101\n87654321 1102\nmal\n12345678;1103");
    expect(r.pairs.map((p) => [p.oldKey, p.newKey])).toEqual([["12345678", "41101"], ["87654321", "1102"]]);
    expect(r.errors.map((e) => e.line)).toEqual([4, 5]);
  });
});

describe("importar do portal", () => {
  it("pré-visualizar não grava; aplicar cria as linhas e os números e regista a operação", async () => {
    const p = await sa().onenetLinesImportPreview({ text: USERS, options: NO });
    expect(one("SELECT COUNT(*) AS n FROM central_lines").n).toBe(0);
    expect(p.plan!.counts).toMatchObject({ rows: 7, groups: 5, newLines: 5, newNumbers: 7 });
    const r = await sa().onenetLinesImportApply({ text: USERS, options: NO, stamp: p.stamp });
    expect(r.counts.newNumbers).toBe(7);
    const d = await sa().onenetLines();
    expect(d.lines.map((l) => l.kind)).toEqual(["mesa", "pda", "portao", "outra", "outra"]);
    expect(d.lines.map((l) => [l.displayName, l.numbers.length])).toEqual([["MESA 101 LISBOA", 3], ["PDA 102 PORTO", 1], ["PORTAO FARO", 1], [LINE_NO_NAME, 1], [LINE_NO_NAME, 1]]);
    expect(d.operations[0]).toMatchObject({ kind: "importacao", canUndo: true, by: "Carla" });
    expect(h.logs).toHaveLength(1);
  });
  it("se a lista mudou entre a pré-visualização e o aplicar, recusa", async () => {
    const p = await sa().onenetLinesImportPreview({ text: USERS, options: NO });
    await importUsers("Número;Número curto;Nome de utilizador\n351210000109;1109;OUTRA");
    await expect(sa().onenetLinesImportApply({ text: USERS, options: NO, stamp: p.stamp })).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("reimportar: o nome à mão fica; o que foi separado à mão fica onde está; mudar de linha só com confirmação", async () => {
    await importUsers();
    const mesa = await lineOf("MESA 101 LISBOA");
    await sa().onenetLineEdit({ id: mesa.id, version: mesa.version, displayName: "Mesa Lisboa" });
    const pc = (await lineOf("Mesa Lisboa")).numbers.find((n) => n.shortCode === "41101")!;
    const split = await sa().onenetLineNumbersMove({ numbers: [{ id: pc.id, version: pc.version }], newLineName: "PC da mesa" });
    const again = await sa().onenetLinesImportPreview({ text: USERS, options: NO });
    expect(again.plan!.counts).toMatchObject({ newLines: 0, newNumbers: 0, changed: 0 });
    expect(again.plan!.warnings.join(" ")).toMatch(/41101 foi mudado de linha à mão/);
    await sa().onenetLinesImportApply({ text: USERS, options: NO, stamp: again.stamp });
    expect((await lineOf("Mesa Lisboa")).numbers).toHaveLength(2);
    expect(one(`SELECT lineId FROM central_line_numbers WHERE shortCode = '41101'`).lineId).toBe(split.lineId);
    // o 1102 passa a vir com o nome da mesa: proposta, não aplicada sem confirmação
    const moved = USERS.replace("1102;PDA 102 PORTO", "1102;MESA 101 LISBOA - 910000201");
    const p = await sa().onenetLinesImportPreview({ text: moved, options: NO });
    expect(p.plan!.moves).toMatchObject([{ shortCode: "1102", applied: false }]);
    await sa().onenetLinesImportApply({ text: moved, options: NO, stamp: p.stamp });
    expect((await lineOf("PDA 102 PORTO")).numbers.map((n) => n.shortCode)).toEqual(["1102"]);
    await importUsers(moved, { ...NO, confirmMoves: true });
    expect((await lineOf("Mesa Lisboa")).numbers.map((n) => n.shortCode)).toContain("1102");
  });
  it("os que deixaram de vir: só com a caixa, nunca os escritos à mão, e nunca mais de 20 % de uma vez", async () => {
    await importUsers();
    const pda = await lineOf("PDA 102 PORTO");
    await sa().onenetLineNumberAdd({ lineId: pda.id, shortCode: "1199", device: "fixo" });
    const without = USERS.split("\r\n").filter((l) => !l.includes("1104")).join("\n");
    const p = await sa().onenetLinesImportPreview({ text: without, options: NO });
    expect(p.plan!.missing).toMatchObject([{ shortCode: "1104", applied: false }]);
    await importUsers(without, { ...NO, deactivateMissing: true });
    expect(one("SELECT active, offBy FROM central_line_numbers WHERE shortCode = '1104'")).toEqual({ active: 0, offBy: "importacao" });
    expect(one("SELECT active FROM central_line_numbers WHERE shortCode = '1199'").active).toBe(1);
    // colar só uma linha com a caixa ligada: bloqueia
    const tiny = "Número;Número curto;Nome de utilizador\n351210000101;1101;MESA 101 LISBOA - 910000201";
    const blocked = await sa().onenetLinesImportPreview({ text: tiny, options: { ...NO, deactivateMissing: true } });
    expect(blocked.plan!.blocked).toMatch(/20 %/);
    await expect(sa().onenetLinesImportApply({ text: tiny, options: { ...NO, deactivateMissing: true }, stamp: blocked.stamp })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    // e volta a ativar-se quando torna a vir
    await importUsers();
    expect(one("SELECT active FROM central_line_numbers WHERE shortCode = '1104'").active).toBe(1);
  });
  it("conflitos: um curto já escrito à mão noutra linha não muda sem confirmação; nada fica em duas linhas", async () => {
    await importUsers("Número;Número curto;Nome de utilizador\n351210000101;1101;MESA");
    const mesa = await lineOf("MESA");
    await sa().onenetLineNumberAdd({ lineId: mesa.id, shortCode: "1102", device: "fixo" });
    const p = await sa().onenetLinesImportPreview({ text: USERS, options: NO });
    expect(p.plan!.conflicts.map((c) => c.shortCode)).toContain("1102");
    await sa().onenetLinesImportApply({ text: USERS, options: NO, stamp: p.stamp });
    expect(rows("SELECT shortCode FROM central_line_numbers WHERE active = 1 AND shortCode = '1102'")).toHaveLength(1);
    await expect(sa().onenetLineNumberAdd({ lineId: mesa.id, shortCode: "1103", device: "fixo" })).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("o curto sozinho não decide: reaproveitado por outra pessoa fica em conflito e o nome da linha não muda", async () => {
    await importUsers();
    const reused = USERS.replace("351210000102;1102;PDA 102 PORTO", "351210000109;1102;NOVA PESSOA");
    const p = await sa().onenetLinesImportPreview({ text: reused, options: NO });
    expect(p.plan!.phoneChanges).toMatchObject([{ shortCode: "1102", from: "+351210000102", to: "+351210000109", applied: false }]);
    expect(p.plan!.conflicts.map((c) => c.shortCode)).toContain("1102");
    expect(p.plan!.renames).toEqual([]);
    expect(p.plan!.counts).toMatchObject({ newLines: 0, newNumbers: 0, phoneChanges: 1 });
    await sa().onenetLinesImportApply({ text: reused, options: NO, stamp: p.stamp });
    expect((await lineOf("PDA 102 PORTO")).numbers).toMatchObject([{ shortCode: "1102", publicNumber: "+351210000102", active: true }]);
    expect(await lineOf("NOVA PESSOA")).toBeUndefined();
    // com a confirmação: o antigo fica inativo e o curto entra na linha da pessoa nova; a linha antiga guarda o nome
    const { id } = await importUsers(reused, { ...NO, confirmPhoneChanges: true });
    expect(rows("SELECT n.shortCode, n.publicKey, l.displayName FROM central_line_numbers n JOIN central_lines l ON l.id = n.lineId WHERE n.active = 1 AND n.shortCode = '1102'"))
      .toEqual([{ shortCode: "1102", publicKey: "+351210000109", displayName: "NOVA PESSOA" }]);
    expect((await lineOf("PDA 102 PORTO")).numbers.map((n) => n.active)).toEqual([false]);
    await sa().onenetLinesUndo({ id, kind: "importacao" });
    expect(one("SELECT publicKey FROM central_line_numbers WHERE active = 1 AND shortCode = '1102'").publicKey).toBe("+351210000102");
  });
  it("dois curtos trocados entre duas pessoas (cada uma com o seu número público): é renumeração, cada curto vai para a pessoa certa, e desfaz-se", async () => {
    const before = "Número;Número curto;Nome de utilizador\n351210000101;1101;ANA\n351210000102;1102;BRUNO";
    const swapped = "Número;Número curto;Nome de utilizador\n351210000101;1102;ANA\n351210000102;1101;BRUNO";
    await importUsers(before);
    const start = activeNow();
    const p = await sa().onenetLinesImportPreview({ text: swapped, options: NO });
    expect(p.plan!.phoneChanges).toEqual([]);
    expect(p.plan!.conflicts).toEqual([]);
    expect(p.plan!.renames).toEqual([]);
    expect(p.plan!.renumbers.map((r) => [r.from, r.to])).toEqual([["1101", "1102"], ["1102", "1101"]]);
    const { id } = await sa().onenetLinesImportApply({ text: swapped, options: NO, stamp: p.stamp });
    expect(activeNow()).toEqual([{ line: "BRUNO", shortKey: "1101", publicKey: "+351210000102" }, { line: "ANA", shortKey: "1102", publicKey: "+351210000101" }]);
    await sa().onenetLinesUndo({ id, kind: "importacao" });
    expect(activeNow()).toEqual(start);
  });
  it("cenário 1 da auditoria: a ANA passa a 1105 e o BRUNO fica com o 1101 dela (nas duas ordens, com e sem \"Desativar\")", async () => {
    const before = "Número;Número curto;Nome de utilizador\n351210000101;1101;ANA\n351210000102;1102;BRUNO";
    const pastes = ["Número;Número curto;Nome de utilizador\n351210000101;1105;ANA\n351210000102;1101;BRUNO", "Número;Número curto;Nome de utilizador\n351210000102;1101;BRUNO\n351210000101;1105;ANA"];
    for (const paste of pastes) {
      for (const deactivateMissing of [false, true]) {
        resetLines();
        await importUsers(before);
        const options = { ...NO, deactivateMissing, confirmPhoneChanges: true };
        const p = await sa().onenetLinesImportPreview({ text: paste, options });
        expect(p.plan!.conflicts, paste).toEqual([]);
        expect(p.plan!.phoneChanges).toEqual([]);
        expect(p.plan!.numberUpdates.every((u) => u.set.active !== false)).toBe(true);
        await sa().onenetLinesImportApply({ text: paste, options, stamp: p.stamp });
        expect(activeNow()).toEqual([{ line: "BRUNO", shortKey: "1101", publicKey: "+351210000102" }, { line: "ANA", shortKey: "1105", publicKey: "+351210000101" }]);
        expect(activeNow()).toEqual(sortActive(p.plan!.finalActive));
      }
    }
    // sem confirmação nenhuma: o mesmo resultado, e nenhum conflito falso no 1101
    resetLines();
    await importUsers(before);
    const p = await sa().onenetLinesImportPreview({ text: pastes[0], options: NO });
    expect(p.plan!.conflicts).toEqual([]);
    await sa().onenetLinesImportApply({ text: pastes[0], options: NO, stamp: p.stamp });
    expect(activeNow().map((x) => x.shortKey)).toEqual(["1101", "1105"]);
  });
  it("cenário 2 da auditoria: a A fica com o curto da B, que não vem — conflito na pré-visualização, nunca o índice único", async () => {
    await importUsers("Número;Número curto;Nome de utilizador\n351210000101;1101;ANA\n351210000102;1102;BRUNO");
    const start = activeNow();
    const paste = "Número;Número curto;Nome de utilizador\n351210000101;1102;ANA";
    const p = await sa().onenetLinesImportPreview({ text: paste, options: NO });
    expect(p.plan!.conflicts).toMatchObject([{ shortCode: "1102", withShortCode: "1102", applied: false }]);
    expect(sortActive(p.plan!.finalActive)).toEqual(start);
    await sa().onenetLinesImportApply({ text: paste, options: NO, stamp: p.stamp });
    expect(activeNow()).toEqual(start);
    // com "Aceitar os conflitos": a B fica inativa e a A passa a 1102
    const ok = await sa().onenetLinesImportPreview({ text: paste, options: { ...NO, confirmConflicts: true } });
    expect(ok.plan!.conflicts).toMatchObject([{ shortCode: "1102", applied: true }]);
    await sa().onenetLinesImportApply({ text: paste, options: { ...NO, confirmConflicts: true }, stamp: ok.stamp });
    expect(activeNow()).toEqual([{ line: "ANA", shortKey: "1102", publicKey: "+351210000101" }]);
  });
  it("colagens aleatórias pequenas, duas seguidas: a BD fica como o plano previu e o plano avisa tudo o que muda", async () => {
    let seed = 20261218; // mulberry32: determinista
    const rnd = (n: number) => {
      seed = (seed + 0x6d2b79f5) | 0;
      let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
      return (((x ^ (x >>> 14)) >>> 0) / 4294967296 * n) | 0;
    };
    type Row3 = [string, string, string];
    const people = ["ANA", "BRUNO", "CARLA", "DUARTE"];
    const table = (xs: Row3[]) => ["Número;Número curto;Nome de utilizador", ...xs.map(([pub, code, name]) => `${pub};${code};${name}`)].join("\n");
    const pub = (i: number) => `35121000010${i + 1}`;
    type Num = { id: number; active: number; shortKey: string; publicKey: string | null; lineId: number; lineActive: number; employeeId: number | null; oneNetName: string };
    const snapshot = () => new Map((rows("SELECT n.id, n.active, n.shortKey, n.publicKey, n.lineId, l.active AS lineActive, l.employeeId, l.oneNetName FROM central_line_numbers n JOIN central_lines l ON l.id = n.lineId") as Num[]).map((n) => [Number(n.id), n]));
    const seen = { applied: 0, renumber: 0, person: 0, blocked: 0, othersOff: 0, missingOff: 0, newLines: 0, employeeBlocked: 0, employeeLeft: 0, offLine: 0, cascade: 0, again: 0 };
    /** Só a forma do nome muda: minúsculas, um acento, ou um telefone no nome. */
    const shape = (name: string) => [name, name, name.toLowerCase(), name.replace(/[AEIOU]/, (c) => ({ A: "Á", E: "É", I: "Í", O: "Ó", U: "Ú" })[c]!), `${name} - 9100002${rnd(10)}${rnd(10)}`][rnd(5)];
    /** Uma colagem a partir das pessoas que existem: públicos e curtos que mudam, nomes que mudam, genéricos e Cliente PC. */
    const makePaste = (np: number, nc: number, codes: string[], fillers: Row3[]): Row3[] => {
      const paste: Row3[] = [...fillers];
      for (let i = 0; i < np; i++) if (rnd(4) > 0) paste.push([rnd(5) === 0 ? `35121000019${i}` : pub(i), codes[rnd(nc)], rnd(6) === 0 ? `NOVA ${i}` : shape(people[rnd(5) === 0 ? rnd(np) : i])]);
      if (rnd(2)) paste.push([rnd(4) === 0 ? "351210000291" : "351210000201", "1201", "Não atribuído"]);
      if (rnd(2)) paste.push(["351210000202", rnd(4) === 0 ? "1203" : "1202", "Não atribuído"]);
      if (rnd(2)) paste.push(["Cliente PC", "41101", people[rnd(np)]]);
      return paste;
    };
    for (let round = 0; round < 150; round++) {
      resetLines();
      const np = 2 + rnd(3), nc = 2 + rnd(3);
      const codes = Array.from({ length: Math.max(np, nc) }, (_, i) => String(1101 + i));
      // às vezes há linhas fixas que vêm sempre, para "Desativar os que deixaram de vir" caber nos 20 %
      const fillers: Row3[] = rnd(2) ? Array.from({ length: 6 }, (_, i): Row3 => [`35121000030${i}`, String(1301 + i), `FIXA ${i}`]) : [];
      await importUsers(table([...people.slice(0, np).map((name, i): Row3 => [pub(i), codes[i], name]), ["351210000201", "1201", "Não atribuído"], ["351210000202", "1202", "Não atribuído"], ...fillers]));
      // estado de partida: um colaborador ligado, números escritos à mão, uma linha inativa
      const named = (await sa().onenetLines()).lines.filter((l) => people.includes(l.displayName));
      if (rnd(2)) { const l = named[rnd(named.length)]; await sa().onenetLineEdit({ id: l.id, version: l.version, holder: "colaborador", employeeId: 7 }); }
      if (rnd(2)) await sa().onenetLineNumberAdd({ lineId: named[rnd(named.length)].id, shortCode: rnd(2) ? "1190" : codes[rnd(nc)], device: "fixo" }).catch(() => null);
      if (rnd(3) === 0) { const l = (await sa().onenetLines()).lines.filter((x) => people.includes(x.displayName))[rnd(named.length)]; await sa().onenetLineEdit({ id: l.id, version: l.version, active: false }); }
      const undo: Array<{ id: number; before: ActiveRow[] }> = [];
      for (let step = 0; step < 2; step++) {
        const paste = makePaste(np, nc, codes, fillers);
        const options = { confirmMoves: rnd(2) === 1, confirmConflicts: rnd(2) === 1, deactivateMissing: rnd(3) === 0, confirmPhoneChanges: rnd(2) === 1 };
        const text = table(paste);
        const p = await sa().onenetLinesImportPreview({ text, options });
        const what = `${round}.${step}: ${JSON.stringify({ paste, options })}`;
        if (!p.plan) { expect(p.errors.length, what).toBeGreaterThan(0); continue; } // o mesmo número duas vezes: o leitor recusa
        if (p.plan.blocked) { await expect(sa().onenetLinesImportApply({ text, options, stamp: p.stamp }), what).rejects.toMatchObject({ code: "BAD_REQUEST" }); continue; }
        const before = activeNow(), was = snapshot();
        const { id } = await sa().onenetLinesImportApply({ text, options, stamp: p.stamp });
        undo.push({ id, before });
        const q = p.plan, now = activeNow(), is = snapshot();
        seen.applied++; seen.renumber += +!!q.renumbers.length; seen.person += +q.phoneChanges.some((c) => c.applied); seen.blocked += +q.conflicts.some((c) => !c.applied);
        seen.othersOff += +q.conflicts.some((c) => c.applied); seen.missingOff += +q.missing.some((m) => m.applied); seen.newLines += +!!q.newLines.length;
        seen.employeeBlocked += +q.conflicts.some((c) => /ligada a um colaborador/.test(c.reason)); seen.employeeLeft += +q.warnings.some((w) => /fica com o colaborador/.test(w));
        seen.offLine += +q.moves.some((m) => m.applied && !was.get(m.numberId)!.lineActive); seen.cascade += +q.conflicts.some((c) => /não pôde mudar/.test(c.reason));
        // a BD é o que o plano previu, sem chaves repetidas
        expect(now, what).toEqual(sortActive(q.finalActive));
        const keys = now.flatMap((x) => [x.shortKey, x.publicKey].filter(Boolean));
        expect(new Set(keys).size, what).toBe(keys.length);
        // o plano avisa tudo o que muda num número que já existia
        const off = new Set([...q.missing.filter((m) => m.applied).map((m) => m.numberId), ...q.conflicts.filter((c) => c.applied).map((c) => c.withNumberId), ...q.phoneChanges.filter((c) => c.applied).map((c) => c.numberId)]);
        const renumbered = new Set(q.renumbers.map((r) => r.numberId)), moved = new Set(q.moves.filter((m) => m.applied).map((m) => m.numberId));
        for (const [nid, a] of was) {
          const b = is.get(nid)!;
          if (a.active && !b.active) expect(off.has(nid), `${what} → #${nid} desativado sem aviso`).toBe(true);
          if (a.shortKey !== b.shortKey) expect(renumbered.has(nid), `${what} → #${nid} mudou de curto sem aviso`).toBe(true);
          if (a.lineId !== b.lineId) expect(moved.has(nid), `${what} → #${nid} mudou de linha sem aviso`).toBe(true);
          expect(b.publicKey, `${what} → #${nid} mudou de público`).toBe(a.publicKey);
        }
        // o que a colagem mexe fica numa linha ativa; a linha de um colaborador só fica com números do mesmo nome no portal
        const touched = new Set([...q.numberUpdates.map((u) => u.id), ...[...is.keys()].filter((k) => !was.has(k))]);
        for (const [nid, b] of is) {
          if (b.active && touched.has(nid)) expect(b.lineActive, `${what} → #${nid} numa linha inativa`).toBe(1);
          const row = paste.find(([pn, code]) => code === b.shortKey && (pn === "Cliente PC" ? b.publicKey === null : b.publicKey === `+${pn}`));
          if (b.active && b.employeeId != null && row && touched.has(nid) && b.oneNetName != null) expect(samePortalName(row[2], b.oneNetName), `${what} → #${nid} na linha do colaborador com outro nome (${row[2]} / ${b.oneNetName})`).toBe(true);
        }
        // reimportar logo a seguir a mesma colagem, que entrou toda, não traz conflitos nem mudanças
        if (q.conflicts.every((c) => c.applied)) {
          const r2 = (await sa().onenetLinesImportPreview({ text, options })).plan!;
          seen.again++;
          expect({ conflicts: r2.conflicts, numberUpdates: r2.numberUpdates, newNumbers: r2.newNumbers, newLines: r2.newLines, lineUpdates: r2.lineUpdates, moves: r2.moves.filter((m) => m.applied), phoneChanges: r2.phoneChanges, renumbers: r2.renumbers }, `${what} (outra vez)`)
            .toEqual({ conflicts: [], numberUpdates: [], newNumbers: [], newLines: [], lineUpdates: [], moves: [], phoneChanges: [], renumbers: [] });
        }
        // cada linha colada sem conflito tem o seu número ativo
        const blocked = new Set(q.conflicts.filter((c) => !c.applied).map((c) => c.shortCode));
        for (const [pn, code] of paste) {
          if (blocked.has(code)) continue;
          expect(now.some((x) => x.shortKey === code && x.publicKey === (pn === "Cliente PC" ? null : `+${pn}`)), `${what} → ${code}`).toBe(true);
        }
      }
      // e desfaz-se, da última para a primeira, para o que estava
      for (const u of undo.reverse()) {
        await sa().onenetLinesUndo({ id: u.id, kind: "importacao" });
        expect(activeNow(), `${round} (desfeita #${u.id})`).toEqual(u.before);
      }
    }
    // as colagens passaram mesmo pelos casos difíceis
    for (const [k, v] of Object.entries(seen)) expect(v, k).toBeGreaterThan(0);
  });  it("mudou de pessoa num \"Não atribuído\": fica na mesma linha (sem colaborador); confirmado mas em conflito não diz \"aplicado\"", async () => {
    await importUsers();
    const old = one("SELECT id, lineId FROM central_line_numbers WHERE shortCode = '1103'");
    const other = USERS.replace("351210000103;1103;", "351210000108;1103;");
    expect(other).not.toBe(USERS);
    await importUsers(other, { ...NO, confirmPhoneChanges: true });
    expect(one("SELECT lineId, publicKey FROM central_line_numbers WHERE active = 1 AND shortCode = '1103'")).toEqual({ lineId: old.lineId, publicKey: "+351210000108" });
    expect(one(`SELECT active FROM central_line_numbers WHERE id = ${old.id}`).active).toBe(0);
    // o 1102 passaria a ter o público de um número escrito à mão: confirmado, mas bloqueado pelo conflito
    const mesa = await lineOf("MESA 101 LISBOA");
    await sa().onenetLineNumberAdd({ lineId: mesa.id, shortCode: "1199", publicNumber: "351210000107", device: "fixo" });
    const clash = other.replace("351210000102;1102;PDA 102 PORTO", "351210000107;1102;PDA 102 PORTO");
    const p = await sa().onenetLinesImportPreview({ text: clash, options: { ...NO, confirmPhoneChanges: true } });
    expect(p.plan!.phoneChanges).toMatchObject([{ shortCode: "1102", applied: false }]);
    expect(p.plan!.conflicts).toMatchObject([{ shortCode: "1102", withShortCode: "1199", applied: false }]);
  });
  it("uma linha ligada a um colaborador não passa a ser de outra pessoa sem confirmação (nas duas ordens); com ela, fica com o colaborador e os números vão para outra linha", async () => {
    const before = "Número;Número curto;Nome de utilizador\n351210000101;1101;ANA\n351210000102;1102;BRUNO";
    const pastes = ["Número;Número curto;Nome de utilizador\n351210000102;1101;ANA\n351210000101;1102;BRUNO", "Número;Número curto;Nome de utilizador\n351210000101;1102;BRUNO\n351210000102;1101;ANA"];
    for (const paste of pastes) {
      resetLines();
      await importUsers(before);
      const ana = await lineOf("ANA");
      await sa().onenetLineEdit({ id: ana.id, version: ana.version, holder: "colaborador", employeeId: 7 });
      const start = activeNow();
      const p = await sa().onenetLinesImportPreview({ text: paste, options: { ...NO, confirmMoves: true, confirmConflicts: true } });
      expect(p.plan!.conflicts.some((c) => c.reason.includes(`linha #${ana.id} está ligada a um colaborador`)), paste).toBe(true);
      await sa().onenetLinesImportApply({ text: paste, options: { ...NO, confirmMoves: true, confirmConflicts: true }, stamp: p.stamp });
      expect(activeNow()).toEqual(start);
      // com "Aceitar curtos com outro número público": a linha da ficha 7 fica como estava, sem o X do Bruno
      const options = { ...NO, confirmPhoneChanges: true };
      const ok = await sa().onenetLinesImportPreview({ text: paste, options });
      expect(ok.plan!.conflicts).toEqual([]);
      await sa().onenetLinesImportApply({ text: paste, options, stamp: ok.stamp });
      expect(one(`SELECT oneNetName, employeeId, holder, active FROM central_lines WHERE id = ${ana.id}`)).toEqual({ oneNetName: "ANA", employeeId: 7, holder: "colaborador", active: 1 });
      expect(one(`SELECT COUNT(*) AS c FROM central_line_numbers WHERE active = 1 AND lineId = ${ana.id}`).c).toBe(0);
      expect(rows("SELECT l.oneNetName AS name, n.shortKey, n.publicKey FROM central_line_numbers n JOIN central_lines l ON l.id = n.lineId WHERE n.active = 1 ORDER BY n.shortKey"))
        .toEqual([{ name: "ANA", shortKey: "1101", publicKey: "+351210000102" }, { name: "BRUNO", shortKey: "1102", publicKey: "+351210000101" }]);
    }
  });
  it("o nome do portal compara-se pela forma: maiúsculas, acentos e telefones no nome não contam", () => {
    expect(["ANA", "Ana", "ÁNA", " ana ", "ANA - 910000201", "ANA - 910 000 999"].map(portalNameKey)).toEqual(Array(6).fill("ana"));
    expect(samePortalName("ANA", "BRUNO")).toBe(false);
    expect(samePortalName(null, "ANA")).toBe(false);
    expect(groupPortalRows(parsePortalTable("Número;Número curto;Nome de utilizador\n351210000101;1101;ANA\n351210000111;1111;Ana - 910000201").rows).length).toBe(1);
  });
  /** Reimportar não traz conflitos nem números a mudar de linha. */
  const noChange = async (text: string, options = NO) => {
    const p = await sa().onenetLinesImportPreview({ text, options });
    expect(p.plan!.conflicts, text).toEqual([]);
    expect(p.plan!.moves.filter((m) => m.applied), text).toEqual([]);
    expect(p.plan!.numberUpdates.filter((u) => u.set.lineRef !== undefined || u.set.active === false), text).toEqual([]);
    return p;
  };
  it("R2: um número separado à mão para uma linha sem nome do portal, ligada à ficha, não dá conflito ao reimportar", async () => {
    const paste = "Número;Número curto;Nome de utilizador\n351210000101;1101;ANA\n351210000111;1111;ANA";
    await importUsers(paste);
    const pc = (await lineOf("ANA")).numbers.find((n) => n.shortCode === "1111")!;
    const { lineId } = await sa().onenetLineNumbersMove({ numbers: [{ id: pc.id, version: pc.version }], newLineName: "Ana PC" });
    const l = (await sa().onenetLines()).lines.find((x) => x.id === lineId)!;
    expect(l.oneNetName).toBeNull();
    await sa().onenetLineEdit({ id: l.id, version: l.version, holder: "colaborador", employeeId: 7 });
    for (const options of [NO, { ...NO, confirmMoves: true, confirmPhoneChanges: true, confirmConflicts: true }]) {
      const p = await noChange(paste, options);
      await sa().onenetLinesImportApply({ text: paste, options, stamp: p.stamp });
      expect(one(`SELECT lineId FROM central_line_numbers WHERE active = 1 AND shortKey = '1111'`).lineId).toBe(lineId);
    }
  });
  it("R2b: uma linha juntada à mão à linha da ficha não dá conflito ao reimportar", async () => {
    const paste = "Número;Número curto;Nome de utilizador\n351210000101;1101;ANA\n351210000111;1111;ANA PC";
    await importUsers(paste);
    const ana = await lineOf("ANA"), pc = await lineOf("ANA PC");
    await sa().onenetLineEdit({ id: ana.id, version: ana.version, holder: "colaborador", employeeId: 7 });
    const into = await lineOf("ANA");
    await sa().onenetLinesJoin({ fromId: pc.id, fromVersion: pc.version, intoId: into.id, intoVersion: into.version });
    for (const options of [NO, { ...NO, confirmMoves: true, confirmPhoneChanges: true, confirmConflicts: true }]) {
      const p = await noChange(paste, options);
      expect(p.plan!.newLines).toEqual([]);
      await sa().onenetLinesImportApply({ text: paste, options, stamp: p.stamp });
      expect(rows("SELECT lineId FROM central_line_numbers WHERE active = 1").map((r) => r.lineId)).toEqual([ana.id, ana.id]);
    }
  });
  it("R3: o mesmo nome noutra forma (maiúsculas, telefone no nome, acentos) não é outra pessoa na linha da ficha", async () => {
    for (const [from, to] of [["ANA", "Ana"], ["ANA - 910000201", "ANA - 910000999"], ["ANA", "ÁNA"]]) {
      resetLines();
      await importUsers(`Número;Número curto;Nome de utilizador\n351210000101;1101;${from}\n351210000102;1102;BRUNO`);
      const ana = (await sa().onenetLines()).lines.find((l) => l.oneNetName === from)!;
      await sa().onenetLineEdit({ id: ana.id, version: ana.version, holder: "colaborador", employeeId: 7 });
      const paste = `Número;Número curto;Nome de utilizador\n351210000101;1101;${to}\n351210000102;1102;BRUNO`;
      const p = await noChange(paste);
      expect(p.plan!.newLines).toEqual([]);
      await sa().onenetLinesImportApply({ text: paste, options: NO, stamp: p.stamp });
      expect(one("SELECT lineId FROM central_line_numbers WHERE active = 1 AND shortKey = '1101'").lineId).toBe(ana.id);
      expect(one(`SELECT employeeId FROM central_lines WHERE id = ${ana.id}`).employeeId).toBe(7);
    }
  });
  it("B21: juntar nomes do portal que só diferem na forma avisa uma vez por grupo; com o nome igual, não", async () => {
    const juntei = (ws: readonly string[]) => ws.filter((w) => w.startsWith("Juntei "));
    const company = (rs: string[]) => parsePortalTable(["Número;Número curto;Nome", ...rs].join("\n"));
    const forms = company(["351210000501;1501;RESERVAS - 210000001", "351210000502;1502;Reservas - 210000002", "351210000503;1503;RESERVAS - 210000001", "351210000504;1504;Réservas", "351210000505;1505;ENTREGAS", "351210000506;1506;Entregas"]);
    const p = planImport([], [], "empresa", forms.rows, NO);
    expect(p.counts.groups).toBe(2);
    expect(juntei(p.warnings)).toEqual([
      "Juntei «RESERVAS - 210000001», «Reservas - 210000002» e «Réservas» (escritos de forma diferente: maiúsculas, acentos, sinais ou telefone): confirma que é a mesma linha.",
      "Juntei «ENTREGAS» e «Entregas» (escritos de forma diferente: maiúsculas, acentos, sinais ou telefone): confirma que é a mesma linha.",
    ]);
    // o mesmo nome escrito igual não avisa; os genéricos não se juntam, por isso também não
    const equal = company(["351210000501;1501;RESERVAS", "351210000502;1502;RESERVAS", "351210000503;1503;Não atribuído", "351210000504;1504;NAO ATRIBUIDO"]);
    expect(juntei(planImport([], [], "empresa", equal.rows, NO).warnings)).toEqual([]);
    // e chega à pré-visualização
    const text = "Número;Número curto;Nome de utilizador\n351210000101;1101;ANA\n351210000111;1111;Ana - 910000201";
    expect(juntei((await sa().onenetLinesImportPreview({ text, options: NO })).plan!.warnings)).toEqual(["Juntei «ANA» e «Ana - 910000201» (escritos de forma diferente: maiúsculas, acentos, sinais ou telefone): confirma que é a mesma linha."]);
  });
  it("B22: um número posto à mão na linha de um colaborador avisa quando o portal lhe dá outro nome; com o mesmo nome fica o aviso de sempre", async () => {
    await importUsers("Número;Número curto;Nome de utilizador\n351210000101;1101;ANA\n351210000102;1102;BRUNO");
    const [ana, bruno] = [await lineOf("ANA"), await lineOf("BRUNO")];
    await sa().onenetLineEdit({ id: ana.id, version: ana.version, holder: "colaborador", employeeId: 7 });
    // o 1101 vai à mão para a linha do Bruno e volta à da Ana: fica posto à mão na linha da ficha
    const n1 = ana.numbers[0];
    await sa().onenetLineNumbersMove({ numbers: [{ id: n1.id, version: n1.version }], toLineId: bruno.id });
    const n2 = (await lineOf("BRUNO")).numbers.find((n) => n.shortCode === "1101")!;
    await sa().onenetLineNumbersMove({ numbers: [{ id: n2.id, version: n2.version }], toLineId: ana.id });
    expect(one("SELECT lineId, lineManual FROM central_line_numbers WHERE shortKey = '1101'")).toEqual({ lineId: ana.id, lineManual: 1 });
    const all = { ...NO, confirmMoves: true, confirmConflicts: true, confirmPhoneChanges: true };
    for (const options of [NO, all]) {
      // o portal chama-lhe agora CARLA: aviso próprio, sem conflito, e o número fica onde está
      const other = "Número;Número curto;Nome de utilizador\n351210000101;1101;CARLA - 910000301\n351210000102;1102;BRUNO";
      const p = await noChange(other, options);
      expect(p.plan!.warnings).toContain(`O 1101 foi posto à mão na linha #${ana.id}, de um colaborador, e o portal chama-lhe agora «CARLA - 910000301»: confirma se ainda é dele.`);
      expect(p.plan!.warnings.join(" ")).not.toMatch(/1101 foi mudado de linha à mão/);
      await sa().onenetLinesImportApply({ text: other, options, stamp: p.stamp });
      expect(one("SELECT lineId FROM central_line_numbers WHERE active = 1 AND shortKey = '1101'").lineId).toBe(ana.id);
    }
    // o mesmo nome (noutra forma) que a linha da ficha, mas o grupo fica noutra linha: o aviso de sempre
    const same = "Número;Número curto;Nome de utilizador\n351210000101;1101;Ana\n351210000102;1102;ANA";
    const p = await noChange(same);
    expect(p.plan!.warnings).toContain("O 1101 foi mudado de linha à mão: fica onde está.");
    expect(p.plan!.warnings.join(" ")).not.toMatch(/foi posto à mão/);
  });
  it("DDI reaproveitado: a Ana sai e o número público dela vai para uma colega nova, com outro curto", async () => {
    await importUsers("Número;Número curto;Nome de utilizador\n351210000101;1101;ANA\n351210000102;1102;BRUNO");
    const ana = await lineOf("ANA");
    await sa().onenetLineEdit({ id: ana.id, version: ana.version, holder: "colaborador", employeeId: 7 });
    const start = activeNow();
    const paste = "Número;Número curto;Nome de utilizador\n351210000101;1107;CARLA\n351210000102;1102;BRUNO";
    const p = await sa().onenetLinesImportPreview({ text: paste, options: NO });
    expect(p.plan!.conflicts).toMatchObject([{ shortCode: "1107", withShortCode: "1101", applied: false }]);
    await sa().onenetLinesImportApply({ text: paste, options: NO, stamp: p.stamp });
    expect(activeNow()).toEqual(start);
    await importUsers(paste, { ...NO, confirmPhoneChanges: true });
    expect(activeNow()).toEqual([{ line: "BRUNO", shortKey: "1102", publicKey: "+351210000102" }, { line: "CARLA", shortKey: "1107", publicKey: "+351210000101" }]);
    expect(one(`SELECT employeeId, oneNetName FROM central_lines WHERE id = ${ana.id}`)).toEqual({ employeeId: 7, oneNetName: "ANA" });
  });
  it("um número ativo numa linha inativa conta como não ter linha: vai para uma linha ativa", async () => {
    await importUsers();
    const pda = await lineOf("PDA 102 PORTO");
    await sa().onenetLineEdit({ id: pda.id, version: pda.version, active: false });
    const p = await sa().onenetLinesImportPreview({ text: USERS, options: NO });
    expect(p.plan!.moves).toMatchObject([{ shortCode: "1102", fromLineId: pda.id, applied: true }]);
    await sa().onenetLinesImportApply({ text: USERS, options: NO, stamp: p.stamp });
    const n = one("SELECT n.lineId, l.active, l.oneNetName FROM central_line_numbers n JOIN central_lines l ON l.id = n.lineId WHERE n.active = 1 AND n.shortKey = '1102'");
    expect(n).toEqual({ lineId: expect.any(Number), active: 1, oneNetName: "PDA 102 PORTO" });
    expect(n.lineId).not.toBe(pda.id);
  });
  it("desfazer recusa voltar a ativar uma chave que entretanto ficou ativa noutro número", async () => {
    const base = ["Número;Número curto;Nome de utilizador", "351210000101;1101;ANA", "351210000102;1102;BRUNO", ...Array.from({ length: 6 }, (_, i) => `35121000030${i};${1301 + i};FIXA ${i}`)];
    await importUsers(base.join("\n"));
    const { id } = await importUsers(base.filter((l) => !l.includes("BRUNO")).join("\n"), { ...NO, deactivateMissing: true });
    expect(one("SELECT active FROM central_line_numbers WHERE shortKey = '1102'").active).toBe(0);
    const ana = await lineOf("ANA");
    await sa().onenetLineNumberAdd({ lineId: ana.id, shortCode: "1102", device: "fixo" });
    await expect(sa().onenetLinesUndo({ id, kind: "importacao" })).rejects.toThrow(new RegExp(`O 1102 já está ativo na linha #${ana.id}: desativa-o primeiro`));
  });  it("numa linha inativa não se acrescenta nem se reativa um número", async () => {
    await importUsers();
    const pda = await lineOf("PDA 102 PORTO");
    const n = pda.numbers[0];
    await sa().onenetLineNumberEdit({ id: n.id, version: n.version, active: false });
    await sa().onenetLineEdit({ id: pda.id, version: pda.version, active: false });
    await expect(sa().onenetLineNumberAdd({ lineId: pda.id, shortCode: "1198", device: "fixo" })).rejects.toThrow(/inativa/);
    const off = (await sa().onenetLines()).lines.find((l) => l.id === pda.id)!.numbers[0];
    await expect(sa().onenetLineNumberEdit({ id: off.id, version: off.version, active: true })).rejects.toThrow(/inativa/);
  });
  it("juntar ou mudar números para uma linha inativa é recusado", async () => {
    await importUsers();
    const [mesa, pda] = [await lineOf("MESA 101 LISBOA"), await lineOf("PDA 102 PORTO")];
    await sa().onenetLineEdit({ id: mesa.id, version: mesa.version, active: false });
    const off = await lineOf("MESA 101 LISBOA");
    const n = pda.numbers[0];
    await expect(sa().onenetLineNumbersMove({ numbers: [{ id: n.id, version: n.version }], toLineId: off.id })).rejects.toThrow(/inativa/);
    await expect(sa().onenetLinesJoin({ fromId: pda.id, fromVersion: pda.version, intoId: off.id, intoVersion: off.version })).rejects.toThrow(/inativa/);
  });
});

describe("desfazer", () => {
  it("desfazer uma importação desativa o que criou (não apaga); duas vezes não; com o tipo certo", async () => {
    const { id } = await importUsers();
    await expect(sa().onenetLinesUndo({ id, kind: "edicao" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await sa().onenetLinesUndo({ id, kind: "importacao" });
    expect(one("SELECT COUNT(*) AS n, SUM(active) AS on_ FROM central_line_numbers")).toEqual({ n: 7, on_: 0 });
    expect(one("SELECT COUNT(*) AS n, SUM(active) AS on_ FROM central_lines")).toEqual({ n: 5, on_: 0 });
    await expect(sa().onenetLinesUndo({ id, kind: "importacao" })).rejects.toMatchObject({ code: "CONFLICT" });
    // depois de desfeita, importar outra vez funciona (as chaves ficaram livres)
    await importUsers();
    expect(one("SELECT COUNT(*) AS n FROM central_line_numbers WHERE active = 1").n).toBe(7);
  });
  it("recusa se alguém mexeu depois, e diz o quê; desfeita a edição, já se pode", async () => {
    const { id } = await importUsers();
    const mesa = await lineOf("MESA 101 LISBOA");
    const edit = await sa().onenetLineEdit({ id: mesa.id, version: mesa.version, displayName: "Mesa Lisboa" });
    await expect(sa().onenetLinesUndo({ id, kind: "importacao" })).rejects.toThrow(/linha #\d+: mudou depois \(displayName/);
    await sa().onenetLinesUndo({ id: edit.operationId, kind: "edicao" });
    expect((await lineOf("MESA 101 LISBOA")).nameSource).toBe("portal");
    await sa().onenetLinesUndo({ id, kind: "importacao" });
  });
  it("recusa depois de uma junção de fichas do RH (o colaborador mudou)", async () => {
    await importUsers();
    const mesa = await lineOf("MESA 101 LISBOA");
    const r = await sa().onenetLineEdit({ id: mesa.id, version: mesa.version, holder: "colaborador", employeeId: 7 });
    run(`UPDATE central_lines SET employeeId = 8 WHERE id = ${mesa.id}`); // como server/employeeMerge.ts faz
    await expect(sa().onenetLinesUndo({ id: r.operationId, kind: "edicao" })).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("desfazer também não deixa a mesma chave em duas linhas (verificado dentro da transação)", async () => {
    await importUsers();
    const [mesa, pda] = [await lineOf("MESA 101 LISBOA"), await lineOf("PDA 102 PORTO")];
    const n = mesa.numbers.find((x) => x.shortCode === "1101")!;
    const off = await sa().onenetLineNumberEdit({ id: n.id, version: n.version, active: false });
    // o público do 1101 passa a ser o curto de um número manual de outra linha
    await sa().onenetLineNumberAdd({ lineId: pda.id, shortCode: "351210000101", device: "fixo" });
    await expect(sa().onenetLinesUndo({ id: off.operationId, kind: "edicao" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(one(`SELECT active FROM central_line_numbers WHERE id = ${n.id}`).active).toBe(0);
    expect(one(`SELECT undoneAt FROM central_imports WHERE id = ${off.operationId}`).undoneAt).toBeNull();
  });
  it("compare-and-set: uma edição com a versão velha é recusada", async () => {
    await importUsers();
    const mesa = await lineOf("MESA 101 LISBOA");
    await sa().onenetLineEdit({ id: mesa.id, version: mesa.version, kind: "pessoa" });
    await expect(sa().onenetLineEdit({ id: mesa.id, version: mesa.version, kind: "mesa" })).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("juntar linhas com colaboradores diferentes recusa; juntar desativa a que sai", async () => {
    await importUsers();
    const [mesa, pda] = [await lineOf("MESA 101 LISBOA"), await lineOf("PDA 102 PORTO")];
    const e = await sa().onenetLineEdit({ id: pda.id, version: pda.version, holder: "colaborador", employeeId: 7 });
    expect(e.operationId).toBeGreaterThan(0);
    const pda2 = await lineOf("PDA 102 PORTO");
    await expect(sa().onenetLinesJoin({ fromId: pda2.id, fromVersion: pda2.version, intoId: mesa.id, intoVersion: mesa.version })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const fresh = await lineOf("PORTAO FARO");
    await sa().onenetLinesJoin({ fromId: fresh.id, fromVersion: fresh.version, intoId: mesa.id, intoVersion: mesa.version });
    expect(one(`SELECT active FROM central_lines WHERE id = ${fresh.id}`).active).toBe(0);
    expect((await lineOf("MESA 101 LISBOA")).numbers).toHaveLength(4);
  });
});

describe("nomes e números nossos nas chamadas", () => {
  it("quem liga de um número nosso é interno: sai das perdidas e da contagem; desativada a linha, volta a contar", async () => {
    await missedFrom(" 351210000101", "a");
    await missedFrom(" 351910000399", "b"); // o curto ambíguo parece um telemóvel de fora: continua cliente
    expect(await as("admin", 9).missedCount()).toBe(2);
    await importUsers();
    const admin = as("admin", 9);
    expect(await admin.missedCount()).toBe(1);
    expect((await admin.missed()).groups.map((g) => g.phone)).toEqual(["+351910000399"]);
    const calls = (await admin.calls()).calls;
    const ours = calls.find((c) => c.internal)!;
    expect(ours).toMatchObject({ phone: null, who: { kind: "Interna", name: "MESA 101 LISBOA", code: "1101" } });
    expect(calls.find((c) => !c.internal)!.who).toBeNull();
    const mesa = await lineOf("MESA 101 LISBOA");
    await sa().onenetLineEdit({ id: mesa.id, version: mesa.version, active: false });
    expect(await admin.missedCount()).toBe(2);
  });
  it("de um número nosso a tocar: sem reserva e não é \"de fora\"", async () => {
    await importUsers();
    run("INSERT INTO central_number_people (target, userId, addedAt) VALUES ('510', 1, '2026-12-17')");
    await applyNotices(db, [notice(Date.now() - 5_000, "IncomingCall", { session: "t", remote: " 351210000102" })]);
    const r = await as("frontoffice", 1).ringing();
    expect(r.calls).toMatchObject([{ external: false, phone: null, who: { kind: "Interna", name: "PDA 102 PORTO", code: "1102" } }]);
    expect(await as("frontoffice", 1).ringingBooking({ id: r.calls[0].id })).toEqual({ status: "not_ringing" });
  });
  it("o colaborador ligado dá o nome; com a ficha inativa volta o da linha; o nome à mão ganha; ligar não dá acesso", async () => {
    await importUsers();
    await missedFrom(" 351210000102", "a");
    const pda = await lineOf("PDA 102 PORTO");
    await sa().onenetLineEdit({ id: pda.id, version: pda.version, holder: "colaborador", employeeId: 7 });
    const whoOf = async () => (await sa().calls()).calls.find((c) => c.internal)!.who;
    expect(await whoOf()).toMatchObject({ name: "Rui Teste" });
    // o Rui tem conta (userId 2), mas a linha não lhe dá números nem aviso
    expect(await popupNumbers({ id: 2, role: "frontoffice" })).toEqual([]);
    expect((await as("frontoffice", 2).calls()).calls).toEqual([]);
    run("UPDATE employees SET isActive = 0 WHERE id = 7");
    expect(await whoOf()).toMatchObject({ name: "PDA 102 PORTO" });
    run("UPDATE employees SET isActive = 1 WHERE id = 7");
    const again = await lineOf("PDA 102 PORTO");
    await sa().onenetLineEdit({ id: again.id, version: again.version, displayName: "PDA do Porto" });
    expect(await whoOf()).toMatchObject({ name: "PDA do Porto" });
    // fichas que não se podem ligar
    const now = await lineOf("PDA do Porto");
    for (const employeeId of [8, 9]) await expect(sa().onenetLineEdit({ id: now.id, version: now.version, holder: "colaborador", employeeId })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect((await sa().onenetLineEmployees()).map((e) => e.id)).toEqual([7]);
  });
  it("\"Usar o nome da linha\" limpa o nome antigo do número, com desfazer", async () => {
    await importUsers();
    run("INSERT INTO central_numbers (target, name, createdAt) VALUES ('1102', 'Nome antigo', '2026-12-17')");
    await applyNotices(db, [notice(Date.now() - 60_000, "IncomingCall", { session: "x", target: "1102", remote: " 351910000555" })]);
    const label = async () => (await sa().calls()).numbers.find((n) => n.target === "1102")!.name;
    expect(await label()).toBe("Nome antigo");
    const pda = await lineOf("PDA 102 PORTO");
    const r = await sa().onenetLineUseName({ lineId: pda.id });
    expect(r.cleared).toBe(1);
    expect(await label()).toBe("PDA 102 PORTO");
    await sa().onenetLinesUndo({ id: r.operationId, kind: "edicao" });
    expect(await label()).toBe("Nome antigo");
  });
});

describe("o que a API manda a quem não é super admin", () => {
  it("nunca o telefone de um número nosso, nem oneNetName, publicNumber ou employeeId; o filtro aceita a marca", async () => {
    await importUsers();
    const pda = await lineOf("PDA 102 PORTO");
    await sa().onenetLineEdit({ id: pda.id, version: pda.version, holder: "colaborador", employeeId: 7 });
    await applyNotices(db, [notice(Date.now() - 60_000, "IncomingCall", { session: "a", target: " 351210000102", remote: " 351910000555" }),
      notice(Date.now() - 50_000, "IncomingCall", { session: "b", target: "1101", remote: " 351210000101" })]);
    const admin = await as("admin", 9).calls();
    const json = JSON.stringify(admin);
    expect(json).not.toMatch(/210000102|210000101/);
    expect(json).not.toMatch(/oneNetName|publicNumber|employeeId/);
    expect(json).toContain("+351910000555"); // o cliente vê-se como antes
    const n = admin.numbers.find((x) => x.code === "1102")!;
    expect(n).toMatchObject({ name: "Rui Teste", code: "1102" });
    expect(n.target).toMatch(/^n[\w-]{16}$/);
    const filtered = await as("admin", 9).calls({ target: n.target });
    expect(filtered.calls.map((c) => c.phone)).toEqual(["+351910000555"]);
    expect((await as("admin", 9).calls({ target: "+351210000102" })).calls).toEqual([]);
    // uma linha ligada a um colaborador a ligar: o admin vê o nome, sem employeeId nem endereço da ficha
    await applyNotices(db, [notice(Date.now() - 40_000, "IncomingCall", { session: "c", target: "1101", remote: " 351210000102" })]);
    const fromPda = (await as("admin", 9).calls()).calls.find((c) => c.who?.name === "Rui Teste")!;
    expect(fromPda.who).toMatchObject({ kind: "Interna", name: "Rui Teste", href: null, code: "1102" });
    expect(JSON.stringify(await as("admin", 9).calls())).not.toMatch(/employeeId|\/rh/);    // o super admin vê a chave
    expect((await sa().calls()).numbers.map((x) => x.target)).toContain("+351210000102");
    expect((await sa().calls({ target: "+351210000102" })).calls).toHaveLength(1);
  });
  it("uma chave que não é só algarismos vai também como marca opaca", () => {
    for (const key of ["sip:mesa", "+351210000101", "123456789012"]) {
      const v = targetView(emptyBook(), key, false);
      expect(v.id, key).toMatch(/^n[\w-]{16}$/);
      expect(v.code, key).toBeNull();
    }
    expect(targetView(emptyBook(), "510", false)).toMatchObject({ id: "510", code: "510" });
    expect(targetView(emptyBook(), "sip:mesa", true).id).toBe("sip:mesa");
  });
  it("a gestão da lista é só do super admin, e o MCP não lhe chega", async () => {
    for (const role of ["admin", "frontoffice"]) {
      await expect(as(role, 9).onenetLines()).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(as(role, 9).onenetLinesImportApply({ text: USERS, options: NO, stamp: "x" })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(as(role, 9).onenetOldKeysFix()).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    const procs = Object.keys((centralRouter as any)._def.procedures).filter((p) => /^onenet(Line|Lines|OldShorts|OldKeys)/.test(p));
    expect(procs.length).toBeGreaterThanOrEqual(13);
    for (const p of procs) {
      expect(procedureAllowed(`central.${p}`, "query"), p).toMatchObject({ ok: false });
      expect(actionAllowed(`central.${p}`, "mutation", true), p).toMatchObject({ ok: false, status: 403 });
    }
  });
});

describe("chaves antigas e curtos antigos", () => {
  it("conta e corrige com a mesma condição: as colisões e os que não são internos pela leitura nova não contam; desfaz-se", async () => {
    run(`INSERT INTO central_onenet_calls (sessionId, target, originKey, remoteRaw, remoteE164, internal, direction, startedAt, missedAt) VALUES
        ('s1', '+12345678', 'k', '23456789', '+23456789', 0, 'in', '2026-12-16 10:00:00.000', '2026-12-16 10:00:30.000'),
        ('s2', '510', 'k', '23456789', '+23456789', 0, 'in', '2026-12-16 10:01:00.000', '2026-12-16 10:01:30.000'),
        ('s3', '+12345678', 'k', '410', NULL, 1, 'in', '2026-12-16 10:02:00.000', NULL),
        ('s3', '12345678', 'k', '410', NULL, 1, 'in', '2026-12-16 10:02:00.000', NULL),
        ('s4', '510', 'k', '+351910000555', '+351910000555', 0, 'in', '2026-12-16 10:03:00.000', '2026-12-16 10:03:30.000'),
        ('s5', '510', 'k', ' 50012345', '+50012345', 0, 'in', '2026-12-16 10:04:00.000', '2026-12-16 10:04:30.000');
      INSERT INTO central_numbers (target, name, createdAt) VALUES ('+12345678', 'PC antigo', '2026-12-16'), ('+87654321', NULL, '2026-12-16'), ('87654321', NULL, '2026-12-16');
      INSERT INTO central_number_people (target, userId, addedAt) VALUES ('+12345678', 1, '2026-12-16');`);
    // a chamada 3 colide com a 4; a 6 veio com espaço (" 50012345"): relida, continua de fora; o +87654321 colide sem nome a passar
    expect((await sa().onenetLines()).oldKeys).toEqual({ calls: 2, numbers: 1, people: 1 });
    const r = await sa().onenetOldKeysFix();
    expect(r).toMatchObject({ fixed: { calls: 2, numbers: 1, people: 1 }, remaining: 0 });
    expect(r.kept.join(" ")).toMatch(/chamada #3 .*chamada #6: o outro número não é interno/);
    expect(rows("SELECT id, target, remoteE164, internal FROM central_onenet_calls ORDER BY id")).toEqual([
      { id: 1, target: "12345678", remoteE164: null, internal: 1 }, { id: 2, target: "510", remoteE164: null, internal: 1 },
      { id: 3, target: "+12345678", remoteE164: null, internal: 1 }, { id: 4, target: "12345678", remoteE164: null, internal: 1 },
      { id: 5, target: "510", remoteE164: "+351910000555", internal: 0 }, { id: 6, target: "510", remoteE164: "+50012345", internal: 0 },
    ]);
    expect(one("SELECT name FROM central_numbers WHERE target = '12345678'").name).toBe("PC antigo");
    // o que ficou por colisão deixa de contar (o aviso desaparece)
    expect((await sa().onenetLines()).oldKeys).toEqual({ calls: 0, numbers: 0, people: 0 });
    await expect(sa().onenetOldKeysFix()).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await sa().onenetLinesUndo({ id: r.id, kind: "correcao" });
    expect((await sa().onenetLines()).oldKeys).toEqual({ calls: 2, numbers: 1, people: 1 });
    expect(one("SELECT target, remoteE164, internal FROM central_onenet_calls WHERE id = 2")).toEqual({ target: "510", remoteE164: "+23456789", internal: 0 });
  });
  it("corrige por lotes de 500; a contagem falha sozinha sem tirar o ecrã", async () => {
    run(`WITH RECURSIVE s(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM s WHERE i < 520)
      INSERT INTO central_onenet_calls (sessionId, target, originKey, remoteRaw, remoteE164, internal, direction, startedAt) SELECT 'b' || i, '510', 'k', '2' || (3000000 + i), '+2' || (3000000 + i), 0, 'in', '2026-12-16 10:00:00.000' FROM s;`);
    expect((await sa().onenetLines()).oldKeys).toEqual({ calls: 520, numbers: 0, people: 0 });
    const first = await sa().onenetOldKeysFix();
    expect(first).toMatchObject({ fixed: { calls: 500 }, remaining: 20 });
    const second = await sa().onenetOldKeysFix();
    expect(second).toMatchObject({ fixed: { calls: 20 }, remaining: 0 });
    expect(one("SELECT COUNT(*) AS n FROM central_onenet_calls WHERE internal = 1").n).toBe(520);
    h.failWith = (q) => (q.includes("SUBSTRING") ? "ER_QUERY_TIMEOUT" : null);
    const d = await sa().onenetLines();
    expect(d.oldKeys).toBeNull();
    expect(d.operations.length).toBeGreaterThan(0);
  });
  it("curtos antigos: juntam-se à linha do novo como computador, com a nota; o que não tem novo fica de fora", async () => {
    await importUsers();
    const p = await sa().onenetOldShortsPreview({ text: "12345678;41101\n87654321;9999" });
    expect(p.rows.map((r) => r.status)).toEqual(["novo", "sem_novo"]);
    const r = await sa().onenetOldShortsApply({ text: "12345678;41101\n87654321;9999", stamp: p.stamp });
    expect(r.added).toBe(1);
    expect(one("SELECT device, source, note, lineId FROM central_line_numbers WHERE shortCode = '12345678'")).toMatchObject({ device: "computador", source: "manual", note: "curto antigo (até 17 dez)", lineId: (await lineOf("MESA 101 LISBOA")).id });
    await applyNotices(db, [notice(Date.now() - 60_000, "IncomingCall", { session: "o", remote: "12345678" })]);
    expect((await sa().calls()).calls[0].who).toMatchObject({ kind: "Interna", name: "MESA 101 LISBOA", code: "12345678" });
  });
});

describe("robustez e migração", () => {
  it("sem as tabelas novas, as chamadas aparecem como antes; a gestão diz que falta a migração 0965", async () => {
    h.failWith = (s) => (/central_line|central_imports/.test(s) ? "ER_NO_SUCH_TABLE" : null);
    await missedFrom(" 351210000101", "a");
    expect(await as("admin", 9).missedCount()).toBe(1);
    expect((await as("admin", 9).calls()).calls).toHaveLength(1);
    await expect(sa().onenetLines()).rejects.toThrow(/migração 0965/);
  });
  it("a 0965 só cria tabelas, é a última e está espelhada no schema", () => {
    for (const s of MIGRATION_0965_STATEMENTS) {
      expect(s).toMatch(/^CREATE TABLE IF NOT EXISTS/);
      expect(s).not.toMatch(/\b(DROP|DELETE|UPDATE|ALTER)\b/);
    }
    expect(IDEMPOTENT_ERROR_CODES_0965.has("ER_TABLE_EXISTS_ERROR")).toBe(true);
    expect(SCHEMA_MIGRATIONS.at(-1)![0]).toBe("0965");
    expect(Object.keys(schema)).toEqual(expect.arrayContaining(["centralLines", "centralLineNumbers", "centralImports"]));
    // o nome `employeeId` é o que a junção de fichas do RH procura
    expect(MIGRATION_0965_STATEMENTS[0]).toContain("`employeeId` INT NULL");
  });
  it("a ajuda explica a importação, o nome provável e o interruptor da equipa", () => {
    const help = readFileSync("docs/ajuda/central.md", "utf8");
    expect(help).toMatch(/Importar do portal/);
    expect(help).toMatch(/provável/);
    expect(help).toMatch(/mostrar as chamadas à equipa/);
    expect(help).not.toMatch(/\d{9,}/);
  });
});
