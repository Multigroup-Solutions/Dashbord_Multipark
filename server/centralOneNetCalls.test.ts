/**
 * Central Vodafone, fase 2 — dos avisos do portal às chamadas, às perdidas e ao
 * aviso no ecrã. Sem rede. O SQL corre a sério numa SQLite em memória, traduzido
 * do MySQL por `lite()` (a sintaxe MySQL em si não é provada aqui).
 * Telefones inventados (351910000000…).
 */
import { readFileSync } from "node:fs";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  db: null as any,
  queries: [] as string[],
  logs: [] as any[],
  fail: null as RegExp | null,
  failWith: null as ((sql: string, params: unknown[]) => string | null) | null,
  hang: null as RegExp | null,
  before: null as ((sql: string) => Promise<void>) | null,
  access: {} as any,
  scopeSeen: [] as any[],
  visibleClients: [] as number[],
  bookings: [] as any[],
  bookingError: false,
  bookingHang: false,
  bookingCalls: 0,
  user: null as any,
  overrides: {} as any,
}));
const dialect = new MySqlDialect();
const lite = (s: string) => s
  .replace(/\/\*\+.*?\*\//g, "").replace(/INSERT IGNORE INTO/g, "INSERT OR IGNORE INTO").replace(/ON DUPLICATE KEY UPDATE/g, "ON CONFLICT DO UPDATE SET")
  .replace(/VALUES\((\w+)\)/g, "excluded.$1").replace(/\bLEAST\(/g, "min(").replace(/\bGREATEST\(/g, "max(").replace(/\bIF\(/g, "iif(");
const fakeDb = {
  execute: async (q: any) => {
    const { sql, params } = dialect.sqlToQuery(q);
    h.queries.push(sql);
    if (h.before) await h.before(sql);
    if (h.fail?.test(sql)) throw Object.assign(new Error(`Failed query\nparams: ${params.join(",")}`), { cause: { code: "ER_LOCK_DEADLOCK" } });
    const code = h.failWith?.(sql, params);
    if (code) throw Object.assign(new Error("Failed query"), { cause: { code } });
    if (h.hang?.test(sql)) return new Promise(() => undefined);
    const st = h.db.prepare(lite(sql));
    if (/^\s*SELECT/i.test(sql)) return [st.all(...params)];
    const r = st.run(...params);
    return [{ affectedRows: Number(r.changes), insertId: Number(r.lastInsertRowid) }];
  },
};
vi.mock("./db", async (orig) => ({ ...(await orig<typeof import("./db")>()), getDb: async () => fakeDb, logActivity: async (x: any) => { h.logs.push(x); }, getEmployeeByUserId: async () => null, getUserModuleOverrides: async () => h.overrides }));
vi.mock("./cityAccess", async (orig) => ({ ...(await orig<typeof import("./cityAccess")>()), loadCityAccess: async () => ({ ...h.access }), loadCityAccessParts: async () => ({ base: { ...h.access }, all: null }) }));
vi.mock("@vercel/functions", async (orig) => ({ ...(await orig<typeof import("@vercel/functions")>()), waitUntil: () => undefined }));
vi.mock("./_core/context", () => ({ createContext: async () => ({ user: h.user, req: { headers: {} }, res: {} }) }));
vi.mock("./crm/scope", async (orig) => ({
  ...(await orig<typeof import("./crm/scope")>()),
  visibleClientIds: async (_db: any, ids: number[]) => { h.scopeSeen.push((await import("./cityScope")).scopedProjectIds()); return new Set(ids.filter((x) => h.visibleClients.includes(x))); },
}));
vi.mock("./multiparkDb/bookingSearch", async (orig) => ({
  ...(await orig<typeof import("./multiparkDb/bookingSearch")>()),
  searchLiveBookings: async () => {
    h.bookingCalls += 1;
    if (h.bookingHang) return new Promise(() => undefined);
    if (h.bookingError) throw Object.assign(new Error("timeout +351910000000"), { code: "57014" });
    return h.bookings;
  },
}));

import {
  CENTRAL_POPUP_ANSWERED_S, CENTRAL_POPUP_RING_S, centralCallState, centralRingPollMs, centralTalkSeconds, centralTargetKey, countCalls, currentOrNextBooking, foldPatches, formatTalk, internalName, isHiddenNumber, patchOfNotice, readCentralNumber,
} from "../shared/centralPhoneCalls";
import { applyNotices, interpretNotice, listCalls, listMissed, liveCallsFor, resetCentralCalls, streamCallsFor, sweepPending, type RawNotice } from "./centralOneNetCalls";
import { resetCallerNames } from "./centralCallerNames";
import { handleCentralCallStream } from "./centralCallStream";
import { centralRouter } from "./centralRouter";
import { setCachedFeatureOverride } from "./_core/featureFlags";
import { can } from "../shared/access";
import { AUTOMATION_FLAGS } from "../shared/appSettings";
import { MIGRATION_0960_STATEMENTS } from "./migrations/migration_0960";
import { actionAllowed, procedureAllowed } from "./mcpProceduresApi";

const OUT = "351910000000";
const OUT2 = "351910000001";
const db = fakeDb as any;
const all = () => h.db.prepare("SELECT * FROM central_onenet_calls ORDER BY id").all() as any[];
const run = (s: string) => h.db.exec(s);
let seq = 0;
/** Um aviso como o recetor o guarda. `at` = "HH:MM:SS" de 17 dez 2026 (UTC) ou um instante em ms. */
const notice = (at: string | number, event: string, o: { session?: string; target?: string; remote?: string | null } = {}): RawNotice => ({
  id: ++seq, at: typeof at === "number" ? new Date(at).toISOString().slice(0, 23).replace("T", " ") : `2026-12-17 ${at}.000`,
  paramsJson: JSON.stringify({ query: [["sessionId", o.session ?? "s1"], ["target", o.target ?? "510"], ...(o.remote === null ? [] : [["remote", o.remote ?? "410"]]), ["event", event]], body: [], headers: [], cut: [] }),
});
/** O mesmo aviso, já guardado na tabela crua. */
const store = (n: RawNotice, kind = "evento") => {
  h.db.prepare("INSERT INTO central_onenet_events (id, at, kind, paramsJson) VALUES (?, ?, ?, ?)").run(n.id, n.at, kind, n.paramsJson);
  return n;
};
const T = (hms: string) => Date.parse(`2026-12-17T${hms}Z`);
const NOW = T("12:00:00");
const as = (role: string, id = 1) => centralRouter.createCaller({ user: { id, role, name: "Ana", isActive: 1, accessOverrides: {} }, req: { headers: {} }, res: {} } as any);
/** `team` = "mostrar as chamadas à equipa" (fase 3A); estes testes são do comportamento com ele ligado. */
const turn = (calls: boolean | null, popup: boolean | null, team: boolean | null = calls === null ? null : true) => {
  setCachedFeatureOverride("CENTRAL_ONENET_CALLS", calls); setCachedFeatureOverride("CENTRAL_ONENET_POPUP", popup); setCachedFeatureOverride("CENTRAL_ONENET_TEAM", team);
};
const person = (target: string, userId: number, removed = false) => run(`INSERT INTO central_number_people (target, userId, addedAt, removedAt) VALUES ('${target}', ${userId}, '2026-12-17', ${removed ? "'2026-12-17'" : "NULL"})`);
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  const { DatabaseSync } = (process as any).getBuiltinModule("node:sqlite");
  h.db = new DatabaseSync(":memory:");
  // as tabelas saem da própria migração
  for (const s of MIGRATION_0960_STATEMENTS.filter((x) => x.startsWith("CREATE")))
    run(s.replace(/(BIG)?INT NOT NULL AUTO_INCREMENT PRIMARY KEY/, "INTEGER PRIMARY KEY AUTOINCREMENT").replace(/CHARACTER SET utf8mb4 COLLATE utf8mb4_bin /g, "")
      .replace(/UNIQUE KEY `\w+` /g, "UNIQUE ").replace(/,\s*KEY [^\n]*\)(?=,?\n)/g, "").replace(/\) DEFAULT CHARSET=utf8mb4$/, ")"));
  run(`CREATE TABLE central_onenet_events (id INTEGER PRIMARY KEY, at TEXT, kind TEXT, paramsJson TEXT, interpretedAt TEXT);
    CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, email TEXT, role TEXT, isActive INTEGER);
    CREATE TABLE user_permissions (userId INTEGER, permission TEXT, mode TEXT, scope TEXT, actions TEXT, expiresOn TEXT);
    CREATE TABLE employees (id INTEGER PRIMARY KEY, fullName TEXT, phone TEXT, personalPhone TEXT, projectId INTEGER, position TEXT, userId INTEGER, isActive INTEGER);
    CREATE TABLE crm_clients (id INTEGER PRIMARY KEY, status TEXT, displayName TEXT, firstName TEXT, lastName TEXT);
    CREATE TABLE crm_client_phones (clientId INTEGER, phone TEXT);
    CREATE TABLE crm_contacts (id INTEGER PRIMARY KEY, name TEXT, phoneE164 TEXT);
    INSERT INTO users VALUES (1,'Ana','a@x','frontoffice',1),(2,'Bruno','b@x','frontoffice',1),(3,'Carla','c@x','super_admin',1),(4,'Dario','d@x','extra',1),(5,'Eva','e@x','frontoffice',0),(6,'Filipa','f@x','frontoffice',1),(7,'Gil','g@x','extra',1);`);
  Object.assign(h, { queries: [], logs: [], fail: null, failWith: null, hang: null, before: null, access: { all: true, defaultCityId: null, cityIds: [], projectIds: [], missingCostCenter: false }, scopeSeen: [], visibleClients: [], bookings: [], bookingError: false, bookingHang: false, bookingCalls: 0, user: null, overrides: {} });
  resetCentralCalls(); resetCallerNames();
  turn(true, true);
  warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  turn(null, null);
  vi.useRealTimers();
  // nada do que vai para a consola do servidor leva telefones
  expect(JSON.stringify(warn.mock.calls)).not.toMatch(/\d{7,}/);
  warn.mockRestore();
  h.db.close();
});

describe("números", () => {
  it("de fora: o espaço à frente é o +; aceita as outras formas e dá sempre o mesmo", () => {
    for (const x of [` ${OUT}`, `+${OUT}`, OUT, "910000000", `00${OUT}`, "  351 910 000 000"]) expect(readCentralNumber(x), x).toEqual({ e164: `+${OUT}`, internal: null });
    expect(readCentralNumber(" 34600000000").e164).toBe("+34600000000");
    expect(readCentralNumber("34600000000").e164).toBe("+34600000000");
    expect(readCentralNumber("0034600000000").e164).toBe("+34600000000");
    // com o espaço, 9 algarismos são um número completo de outro país, não de Portugal
    expect(readCentralNumber(" 290000000").e164).toBe("+290000000");
  });
  it("internos de qualquer tamanho curto ficam como vieram; ocultos não dão número", () => {
    for (const x of ["410", "1410", " 410"]) expect(readCentralNumber(x)).toEqual({ e164: null, internal: x.trim() });
    for (const x of ["", null, undefined, "anonymous", "Anónimo", "unavailable", "0", "0000", " 00"]) { expect(readCentralNumber(x)).toEqual({ e164: null, internal: null }); expect(isHiddenNumber(x)).toBe(true); }
  });
  it("o nosso número como chave: curto igual, comprido sempre a mesma", () => {
    expect(centralTargetKey("510")).toBe("510");
    expect(centralTargetKey("1510")).toBe("1510");
    for (const x of [" 351210000000", "+351210000000", "351210000000", "210000000"]) expect(centralTargetKey(x)).toBe("+351210000000");
    expect(centralTargetKey("")).toBeNull();
  });
  it("nome de um interno de 4 algarismos: o próprio, senão o dos últimos 3", () => {
    expect(internalName("1410", new Map([["410", "Receção"]]))).toBe("Receção");
    expect(internalName("1410", new Map([["410", "Receção"], ["1410", "Armazém"]]))).toBe("Armazém");
    expect(internalName("1410", new Map())).toBeNull();
    expect(internalName("21410", new Map([["410", "Receção"]]))).toBeNull();
    expect(internalName("410", new Map([["1410", "Armazém"]]))).toBeNull();
  });
});

describe("avisos → chamada", () => {
  const one = async (...ns: RawNotice[]) => { await applyNotices(db, ns); return (await listCalls(db, null, { period: "tudo", direction: null, filter: "all" }, NOW)).rows; };

  it("a sequência real das 00:17: tocou 7 s, falou 12 s", async () => {
    const [c] = await one(notice("00:17:13", "IncomingCall"), notice("00:17:20", "Connected"), notice("00:17:32", "Disconnected"));
    expect(c).toMatchObject({ target: "510", remoteRaw: "410", internal: true, direction: "in", state: "answered", startedAt: T("00:17:13"), talkS: 12 });
  });
  it("a sequência real da 01:09: feita e não atenderam", async () => {
    const [c] = await one(notice("01:09:05", "OutgoingCall", { remote: ` ${OUT}` }), notice("01:09:19", "Disconnected", { remote: ` ${OUT}` }));
    expect(c).toMatchObject({ direction: "out", state: "not_answered", talkS: null, remoteRaw: ` ${OUT}`, remoteE164: `+${OUT}` });
  });
  it("as sequências reais da 01:17 e 01:19 (MissedCall): as duas são perdidas, sem distinguir", async () => {
    const rows = await one(notice("01:17:26", "IncomingCall", { session: "a", remote: "1410" }), notice("01:17:57", "MissedCall", { session: "a", remote: "1410" }),
      notice("01:19:06", "IncomingCall", { session: "b", remote: "1410" }), notice("01:19:22", "MissedCall", { session: "b", remote: "1410" }));
    expect(rows.map((r) => [r.state, r.remoteRaw, r.direction, r.startedAt])).toEqual([["missed", "1410", "in", T("01:19:06")], ["missed", "1410", "in", T("01:17:26")]]);
  });
  it("só o MissedCall: existe, recebida e perdida, com a hora dele; se o início chegar depois, ganha a hora do início", async () => {
    const miss = notice("01:17:57", "MissedCall");
    expect((await one(miss))[0]).toMatchObject({ direction: "in", state: "missed", startedAt: T("01:17:57") });
    const [c, ...rest] = await one(notice("01:17:26", "IncomingCall"));
    expect(rest).toEqual([]);
    expect(c).toMatchObject({ state: "missed", startedAt: T("01:17:26") });
  });
  it("Connected e MissedCall na mesma chamada: ganha o Connected, por qualquer ordem", async () => {
    const ns = [notice("02:00:00", "IncomingCall"), notice("02:00:09", "MissedCall"), notice("02:00:10", "Connected"), notice("02:00:40", "Disconnected")];
    expect((await one(...ns))[0]).toMatchObject({ state: "answered", talkS: 30 });
    run("DELETE FROM central_onenet_calls");
    expect((await applyNotices(db, [ns[2], ns[1]]), await listCalls(db, null, { period: "tudo", direction: null, filter: "all" }, T("02:05:00"))).rows[0].state).toBe("in_progress");
  });
  it("recebida que acabou sem Connected também é perdida; só o início não é: fica sem informação", async () => {
    expect((await one(notice("03:00:00", "IncomingCall"), notice("03:00:20", "Disconnected")))[0].state).toBe("missed");
    const base = { direction: "in" as const, startedAt: 0, connectedAt: null, endedAt: null, missedAt: null };
    expect(centralCallState(base, 60_000)).toBe("ringing");
    expect(centralCallState(base, 6 * 60_000)).toBe("unknown");
    expect(centralCallState({ ...base, connectedAt: 1 }, 3600_000)).toBe("in_progress");
    expect(centralCallState({ ...base, connectedAt: 1 }, 7 * 3600_000)).toBe("unknown");
    // um fim sem se saber se foi feita ou recebida nunca é perdida
    expect(centralCallState({ ...base, direction: null, endedAt: 1 }, 2)).toBe("unknown");
  });
  it("fora de ordem, repetidos, um a um, em blocos ou em paralelo: sempre a mesma linha", async () => {
    const ns = [notice("00:17:13", "IncomingCall", { remote: ` ${OUT}` }), notice("00:17:20", "Connected", { remote: OUT }), notice("00:17:32", "Disconnected", { remote: null })];
    const orders = [[0, 1, 2], [2, 1, 0], [1, 0, 2], [2, 0, 1], [1, 2, 0], [0, 2, 1]];
    const results = new Set<string>();
    const snap = () => results.add(JSON.stringify(all().map(({ id: _id, ...r }) => r)));
    const clear = () => run("DELETE FROM central_onenet_calls");
    for (const o of orders) {
      for (const i of o) await applyNotices(db, [ns[i]]);
      snap();
      for (const i of o) await applyNotices(db, [ns[i]]); // repetidos
      snap(); clear();
      await applyNotices(db, [...o, ...o].map((i) => ns[i])); snap(); clear();
      await Promise.all(o.map((i) => applyNotices(db, [ns[i]]))); snap(); clear();
      expect(foldPatches(o.map((i) => patchOfNotice({ id: ns[i].id, at: ns[i].at, params: JSON.parse(ns[i].paramsJson!) })!))).toHaveLength(1);
    }
    expect([...results]).toHaveLength(1);
    expect(JSON.parse([...results][0])[0]).toMatchObject({ remoteRaw: ` ${OUT}`, remoteE164: `+${OUT}`, direction: "in" });
  });
  it("evento desconhecido, aviso sem sessão ou sem número, texto partido: nada muda e não volta a ser lido", async () => {
    await one(notice("00:17:13", "IncomingCall"));
    const before = all();
    const broken = (paramsJson: string | null): RawNotice => ({ id: ++seq, at: "2026-12-17 00:17:18.000", paramsJson });
    for (const n of [notice("00:17:15", "Hold"), notice("00:17:16", "IncomingCall", { session: "" }), notice("00:17:17", "IncomingCall", { target: "" }), broken("{partido"), broken(null)]) store(n);
    expect(await sweepPending(db, 0)).toBe(5);
    expect(all()).toEqual(before);
    resetCentralCalls();
    expect(await sweepPending(db, 0)).toBe(0);
  });
  it("o ON DUPLICATE KEY muda o originKey no fim (no MySQL as colunas são lidas por ordem)", () => {
    const s = readFileSync("server/centralOneNetCalls.ts", "utf8");
    const upsert = s.slice(s.indexOf("ON DUPLICATE KEY UPDATE"), s.indexOf("await db.execute(sql`UPDATE central_onenet_events"));
    expect(upsert.match(/^ {8}\w+ = /gm)!.map((x) => x.trim().split(" ")[0]).at(-1)).toBe("originKey");
  });
  it("duração por extenso", () => {
    expect([12, 65, 3720, null].map(formatTalk)).toEqual(["12 s", "1 min 05 s", "1 h 02 min", "—"]);
    expect(centralTalkSeconds({ connectedAt: 5_000, endedAt: 4_000 })).toBeNull(); // o atender chegou depois do fim: não se sabe
  });
});

describe("varrimento e fila", () => {
  it("lê os avisos antigos uma só vez, em blocos, e põe os números na lista", async () => {
    for (let i = 0; i < 250; i++) store(notice(T("05:00:00") + i * 1000, "IncomingCall", { session: `v${i}`, target: i % 2 ? "510" : "511" }));
    store(notice("05:10:00", "IncomingCall", { session: "teste" }), "teste");
    expect(await sweepPending(db, 0)).toBe(250);
    expect(all()).toHaveLength(250);
    expect(h.db.prepare("SELECT target FROM central_numbers ORDER BY target").all().map((x: any) => x.target)).toEqual(["510", "511"]);
    h.queries = [];
    expect(await sweepPending(db, 60_000)).toBe(0); // travão: nem vai à BD
    expect(h.queries).toEqual([]);
    resetCentralCalls();
    expect(await sweepPending(db, 0)).toBe(0);
    expect(all()).toHaveLength(250);
  });
  it("se a escrita falhar, não lança, o aviso fica por ler e o varrimento apanha-o depois", async () => {
    const n = store(notice("06:00:00", "IncomingCall", { remote: ` ${OUT}` }));
    h.fail = /INSERT INTO central_onenet_calls/;
    await expect(interpretNotice(db, n)).resolves.toBeUndefined();
    expect(all()).toEqual([]);
    expect(h.db.prepare("SELECT interpretedAt FROM central_onenet_events").get().interpretedAt).toBeNull();
    expect(JSON.stringify(warn.mock.calls)).toContain("ER_LOCK_DEADLOCK");
    h.fail = null; resetCentralCalls();
    expect(await sweepPending(db, 0)).toBe(1);
    expect(all()).toHaveLength(1);
  });
  it("um aviso que falha sempre não prende os outros, não é dado como lido e o varrimento seguinte passa-lhe à frente", async () => {
    for (let i = 0; i < 230; i++) store(notice(T("05:00:00") + i * 1000, "IncomingCall", { session: `f${i}` }));
    h.failWith = (q, params) => (/INSERT INTO central_onenet_calls/.test(q) && params.includes("f7") ? "ER_DATA_TOO_LONG" : null);
    expect(await sweepPending(db, 0)).toBe(229);
    expect(all()).toHaveLength(229);
    expect(h.db.prepare("SELECT COUNT(*) AS n FROM central_onenet_events WHERE interpretedAt IS NULL").get().n).toBe(1);
    store(notice("06:00:00", "IncomingCall", { session: "novo" }));
    h.queries = [];
    expect(await sweepPending(db, 0)).toBe(1);
    expect(h.queries.filter((q) => /INSERT INTO central_onenet_calls/.test(q))).toHaveLength(1); // o que falha nem foi tentado
    // dez minutos depois volta a tentar; se já der, entra
    h.failWith = null;
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 11 * 60_000 });
    expect(await sweepPending(db, 0)).toBe(1);
    expect(all()).toHaveLength(231);
  });
  it("na fila é igual: o aviso mau fica por ler e os do mesmo bloco entram", async () => {
    h.failWith = (q, params) => (/INSERT INTO central_onenet_calls/.test(q) && params.includes("mau") ? "ER_DATA_TOO_LONG" : null);
    const ns = ["a", "mau", "b", "c"].map((session) => store(notice("06:00:00", "IncomingCall", { session })));
    await Promise.all(ns.map((n) => interpretNotice(db, n)));
    expect(all().map((c) => c.sessionId).sort()).toEqual(["a", "b", "c"]);
    expect(h.db.prepare("SELECT id FROM central_onenet_events WHERE interpretedAt IS NULL").all().map((e: any) => e.id)).toEqual([ns[1].id]);
  });
  it("se falhar tudo (tabela em falta) ou a ligação cair, para depressa em vez de tentar um a um", async () => {
    for (let i = 0; i < 100; i++) store(notice("05:00:00", "IncomingCall", { session: `t${i}` }));
    h.failWith = (q) => (/INSERT INTO central_onenet_calls/.test(q) ? "ECONNRESET" : null);
    expect(await sweepPending(db, 0)).toBe(0);
    expect(h.queries.filter((q) => /INSERT INTO central_onenet_calls/.test(q))).toHaveLength(1);
    h.failWith = (q) => (/INSERT INTO central_onenet_calls/.test(q) ? "ER_NO_SUCH_TABLE" : null); h.queries = [];
    await sweepPending(db, 0);
    expect(h.queries.filter((q) => /INSERT INTO central_onenet_calls/.test(q)).length).toBeLessThan(50);
  });
  const inserts = () => h.queries.filter((q) => /INSERT INTO central_onenet_calls/.test(q)).length;
  const unread = () => h.db.prepare("SELECT id FROM central_onenet_events WHERE interpretedAt IS NULL ORDER BY id").all().map((e: any) => e.id);
  it("um bloqueio passageiro na BD num aviso sozinho: repete e a chamada aparece logo", async () => {
    for (const code of ["ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT"]) {
      let times = 2;
      h.failWith = (q) => (/INSERT INTO central_onenet_calls/.test(q) && times-- > 0 ? code : null);
      await interpretNotice(db, store(notice("06:00:00", "IncomingCall", { session: code })));
      expect(all().map((c) => c.sessionId), code).toContain(code);
    }
    expect(unread()).toEqual([]);
    // se continuar, desiste à terceira sem pôr o aviso de lado: o varrimento seguinte apanha-o
    h.failWith = (q) => (/INSERT INTO central_onenet_calls/.test(q) ? "ER_LOCK_DEADLOCK" : null); h.queries = [];
    await interpretNotice(db, store(notice("06:01:00", "IncomingCall", { session: "teimoso" })));
    expect(inserts()).toBe(3);
    h.failWith = null;
    expect(await sweepPending(db, 0)).toBe(1);
    expect(all()).toHaveLength(3);
  });
  it("outro erro passageiro (BD a desligar, consulta interrompida, só de leitura) num aviso sozinho: entra no varrimento seguinte", async () => {
    for (const code of ["ER_SERVER_SHUTDOWN", "ER_QUERY_INTERRUPTED", "ER_OPTION_PREVENTS_STATEMENT", "ER_INVENTADO"]) {
      h.failWith = (q) => (/INSERT INTO central_onenet_calls/.test(q) ? code : null); h.queries = [];
      await interpretNotice(db, store(notice("06:00:00", "IncomingCall", { session: code })));
      expect(inserts(), code).toBe(1);
      h.failWith = null;
      expect(await sweepPending(db, 0), code).toBe(1);
    }
    expect(all()).toHaveLength(4);
  });
  it("a BD em baixo durante vários varrimentos: quando volta entram todos no primeiro", async () => {
    for (let i = 0; i < 130; i++) store(notice(T("05:00:00") + i * 1000, "IncomingCall", { session: `b${i}` }));
    h.failWith = (q) => (/INSERT|UPDATE/.test(q) ? "ER_OPTION_PREVENTS_STATEMENT" : null);
    for (let i = 0; i < 6; i++) expect(await sweepPending(db, 0)).toBe(0);
    h.failWith = null;
    expect(await sweepPending(db, 0)).toBe(130);
    expect(unread()).toEqual([]);
  });
  it("um erro desconhecido e permanente num só aviso: os outros entram no 2.º varrimento e ao 4.º já nem se tenta", async () => {
    const ns = Array.from({ length: 230 }, (_, i) => store(notice(T("05:00:00") + i * 1000, "IncomingCall", { session: `p${i}` })));
    h.failWith = (q, params) => (/INSERT INTO central_onenet_calls/.test(q) && params.includes("p7") ? "ER_INVENTADO" : null);
    expect(await sweepPending(db, 0)).toBe(0); // pode ser passageiro: fica tudo para o seguinte
    expect(await sweepPending(db, 0)).toBe(229);
    expect(unread()).toEqual([ns[7].id]);
    store(notice("06:00:00", "IncomingCall", { session: "n1" }));
    expect(await sweepPending(db, 0)).toBe(1); // segunda vez seguida que falha sozinho: posto de lado
    store(notice("06:01:00", "IncomingCall", { session: "n2" })); h.queries = [];
    expect(await sweepPending(db, 0)).toBe(1);
    expect(inserts()).toBe(1);
    expect(unread()).toEqual([ns[7].id]);
  });
  it("as linhas são escritas por ordem de sessão e número, venham os avisos como vierem", async () => {
    await applyNotices(db, [["s2", "510"], ["s1", "511"], ["s10", "510"], ["s1", "510"]].map(([session, target]) => notice("06:00:00", "IncomingCall", { session, target })));
    expect(all().map((c) => `${c.sessionId}/${c.target}`)).toEqual(["s1/510", "s1/511", "s10/510", "s2/510"]);
  });
  it("uma escrita pendurada não para a fila: ao fim de 10 s desiste e o aviso seguinte entra", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: Date.now() });
    const n = store(notice("06:00:00", "IncomingCall", { session: "presa" }));
    h.hang = /INSERT INTO central_onenet_calls/;
    const stuck = interpretNotice(db, n);
    await vi.advanceTimersByTimeAsync(10_500);
    await expect(stuck).resolves.toBeUndefined();
    expect(JSON.stringify(warn.mock.calls)).toContain("CENTRAL_TIMEOUT");
    h.hang = null;
    await interpretNotice(db, store(notice("06:01:00", "IncomingCall", { session: "seguinte" })));
    expect(all().map((c) => c.sessionId).sort()).toEqual(["presa", "seguinte"]); // a presa foi apanhada pelo varrimento
  });
  it("uma rajada de 100 avisos não abre 100 escritas", async () => {
    const ns = Array.from({ length: 100 }, (_, i) => store(notice("07:00:00", "IncomingCall", { session: `r${i}` })));
    await Promise.all(ns.map((n) => interpretNotice(db, n)));
    expect(all()).toHaveLength(100);
    expect(h.queries.length).toBeLessThanOrEqual(6);
  });
});

describe("atendida noutro número e perdidas", () => {
  const states = async () => (await listCalls(db, null, { period: "tudo", direction: null, filter: "all" }, T("08:05:00"))).rows.map((r) => `${r.target}:${r.state}`).sort();
  const missed = async (now = NOW) => (await listMissed(db, null, false, now)).rows;
  const ext = { remote: ` ${OUT}` };

  it("a mesma sessão atendida noutro número: não é perdida", async () => {
    await applyNotices(db, [notice("08:00:00", "IncomingCall", ext), notice("08:00:20", "MissedCall", ext), notice("08:00:01", "IncomingCall", { ...ext, target: "511" }), notice("08:00:15", "Connected", { ...ext, target: "511" })]);
    expect(await states()).toEqual(["510:answered_elsewhere", "511:in_progress"]);
    expect(await missed()).toEqual([]);
    expect((await listCalls(db, null, { period: "tudo", direction: null, filter: "missed" }, NOW)).rows).toEqual([]);
  });
  it("duas chamadas ao mesmo tempo do mesmo número de fora: a que ninguém atendeu continua perdida até se falar DEPOIS", async () => {
    // a 2.ª começa depois da 1.ª e é atendida enquanto a 1.ª ainda toca
    await applyNotices(db, [notice("08:00:00", "IncomingCall", ext), notice("08:00:30", "MissedCall", ext), notice("08:00:05", "IncomingCall", { ...ext, target: "511", session: "s2" }), notice("08:00:10", "Connected", { ...ext, target: "511", session: "s2" })]);
    expect(await states()).toEqual(["510:missed", "511:in_progress"]);
    expect((await missed()).map((r) => r.target)).toEqual(["510"]);
    await applyNotices(db, [notice("08:00:31", "OutgoingCall", { ...ext, session: "volta" })]);
    expect(await missed()).toEqual([]);
  });
  it("outro número de fora, ou o mesmo atendido antes, não esconde a perdida", async () => {
    await applyNotices(db, [notice("08:00:00", "IncomingCall", { ...ext, session: "antes", target: "511" }), notice("08:00:05", "Connected", { ...ext, session: "antes", target: "511" }),
      notice("08:10:00", "IncomingCall", ext), notice("08:10:20", "MissedCall", ext), notice("08:10:05", "IncomingCall", { remote: ` ${OUT2}`, target: "511", session: "x" }), notice("08:10:06", "Connected", { remote: ` ${OUT2}`, target: "511", session: "x" })]);
    expect((await missed()).map((r) => r.target)).toEqual(["510"]);
  });
  it("sai quando alguém liga depois para esse número, ou quando ele volta a ligar e é atendido; antes disso não", async () => {
    await applyNotices(db, [notice("08:00:00", "OutgoingCall", { ...ext, session: "antes" }), notice("09:00:00", "IncomingCall", ext), notice("09:00:20", "MissedCall", ext)]);
    expect(await missed()).toHaveLength(1);
    // voltou a ligar e ninguém atendeu: continuam as duas
    await applyNotices(db, [notice("09:30:00", "IncomingCall", { ...ext, session: "s2" }), notice("09:30:20", "MissedCall", { ...ext, session: "s2" })]);
    expect(await missed()).toHaveLength(2);
    await applyNotices(db, [notice("09:40:00", "OutgoingCall", { remote: OUT, session: "volta", target: "511" })]);
    expect(await missed()).toEqual([]);
    run("DELETE FROM central_onenet_calls WHERE sessionId = 'volta'");
    expect(await missed()).toHaveLength(2);
    await applyNotices(db, [notice("09:50:00", "IncomingCall", { ...ext, session: "s3" }), notice("09:50:05", "Connected", { ...ext, session: "s3" })]);
    expect(await missed()).toEqual([]);
  });
  it("internas e sem informação não entram; as com mais de 30 dias também não", async () => {
    await applyNotices(db, [notice("09:00:00", "IncomingCall", { remote: "1410" }), notice("09:00:20", "MissedCall", { remote: "1410" }), notice("09:05:00", "IncomingCall", { ...ext, session: "só início" }), notice("09:06:00", "IncomingCall", { ...ext, session: "velha" }), notice("09:06:20", "MissedCall", { ...ext, session: "velha" })]);
    expect(await missed()).toHaveLength(1);
    expect(await missed(NOW + 31 * 86_400_000)).toEqual([]);
  });
});

describe("o que cada pessoa vê", () => {
  const t0 = () => Date.now() - 3600_000;
  const lost = (target: string, remote: string | null, session: string, ago = 0) => applyNotices(db, [notice(t0() + ago, "IncomingCall", { target, remote, session }), notice(t0() + ago + 20_000, "MissedCall", { target, remote, session })]);
  beforeEach(async () => {
    await lost("510", ` ${OUT}`, "a"); await lost("510", ` ${OUT}`, "b", 60_000); await lost("511", ` ${OUT2}`, "c"); await lost("510", "", "d"); await lost("510", "", "e");
    person("510", 1); person("511", 2); person("511", 1, true); // a Ana já saiu do 511
    h.queries = [];
  });

  it("own → só os números dela; national → todos; sem número → nada; quem não tem o módulo → recusado", async () => {
    const ana = await as("frontoffice", 1).calls();
    expect(new Set(ana.calls.map((c) => c.target))).toEqual(new Set(["510"]));
    expect(ana).toMatchObject({ seesAll: false, numbers: [{ target: "510", people: ["Ana"] }] });
    expect((await as("frontoffice", 1).calls({ target: "511" })).calls).toEqual([]);
    expect(new Set((await as("admin", 9).calls()).calls.map((c) => c.target))).toEqual(new Set(["510", "511"]));
    expect((await as("frontoffice", 7).calls()).calls).toEqual([]);
    expect(await as("frontoffice", 7).missed()).toMatchObject({ hasNumbers: false, groups: [] });
    await expect(as("extra", 4).calls()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(as("extra", 4).setup()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it("perdidas juntas por número, com as ocultas à parte e sem telefone para ligar", async () => {
    const { groups } = await as("frontoffice", 1).missed();
    expect(groups).toHaveLength(2);
    expect(groups.find((g) => !g.hidden)).toMatchObject({ phone: `+${OUT}`, times: 2, ids: [2, 1], numbers: [{ target: "510", name: null }] });
    expect(groups.find((g) => g.hidden)).toMatchObject({ key: "oculto", phone: null, times: 2, who: null });
  });
  it("quantas vezes ligou: uma chamada que toca em 3 números é uma, com a mesma sessão ou com sessões ao mesmo tempo", async () => {
    run("DELETE FROM central_onenet_calls");
    for (const [i, target] of ["510", "511", "512"].entries()) {
      await lost(target, ` ${OUT}`, "uma", i * 1000); // a mesma sessionId nos três
      await lost(target, ` ${OUT}`, `sep${i}`, 600_000 + i * 1000); // sessões diferentes, a tocar ao mesmo tempo
    }
    const { groups } = await as("admin", 9).missed();
    expect(groups).toMatchObject([{ times: 2, ids: { length: 6 } }]);
    expect(groups[0].numbers).toHaveLength(3);
    const at = (sessionId: string, from: number, to: number) => ({ sessionId, startedAt: from, stoppedAt: to });
    expect(countCalls([at("a", 0, 20), at("b", 20, 40), at("c", 60, 80)])).toBe(3); // seguidas não são ao mesmo tempo
    expect(countCalls([at("a", 0, 50), at("b", 10, 20), at("c", 30, 60)])).toBe(1);
    expect(countCalls([at("a", 0, 50), at("b", 10, 20)], false)).toBe(2); // ocultos: podem ser pessoas diferentes
    expect(countCalls([])).toBe(0);
  });
  it("a contagem do separador é uma só consulta de chamadas e bate com a lista", async () => {
    for (const [role, id] of [["frontoffice", 1], ["frontoffice", 2], ["frontoffice", 7], ["admin", 9]] as const) {
      const n = (await as(role, id).missed()).groups.length;
      h.queries = [];
      expect(await as(role, id).missedCount(), `${role} ${id}`).toBe(n);
      // a lista de números da central (fase 3A) é uma leitura à parte, sem chamadas
      expect(h.queries.filter((s) => !/central_line/.test(s)).length).toBeLessThanOrEqual(role === "admin" ? 1 : 2);
    }
    await expect(as("extra", 4).missedCount()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it("já tratadas: cada marcação à parte; desfazer uma não mexe na de outra pessoa", async () => {
    person("510", 6);
    const ana = as("frontoffice", 1), filipa = as("frontoffice", 6);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    expect(await ana.missedHandled({ ids: [1], handled: true })).toMatchObject({ ids: [1], mark: { by: 1 } });
    vi.setSystemTime(Date.now() + 60_000);
    // o ecrã da Filipa ainda mostrava as duas: só marca a que faltava, e é só essa que o "Desfazer" repõe
    expect(await filipa.missedHandled({ ids: [1, 2], handled: true })).toMatchObject({ ids: [2], mark: { by: 6 } });
    const { groups } = await ana.missed({ handled: true });
    expect(groups.map((g) => [g.ids, g.handledBy, g.times])).toEqual([[[2], "Filipa", 1], [[1], "Ana", 1]]);
    expect(new Set(groups.map((g) => g.key)).size).toBe(2);
    await filipa.missedHandled({ ids: groups[0].ids, handled: false, mark: groups[0].mark! });
    expect((await ana.missed({ handled: true })).groups.map((g) => g.ids)).toEqual([[1]]);
  });
  it("duas pessoas a carregar ao mesmo tempo: cada chamada fica só de uma, com um registo, e o Desfazer da outra não lhe mexe", async () => {
    person("510", 6);
    const ana = as("frontoffice", 1), filipa = as("frontoffice", 6);
    /** Só deixa passar as escritas depois de as duas pessoas terem lido. */
    const together = async <T,>(work: () => Promise<T>) => {
      let reads = 0, open = () => undefined as void;
      const both = new Promise<void>((r) => { open = r; });
      h.before = async (q) => { if (/^SELECT c\.id, c\.sessionId, c\.handledAt/.test(q) && ++reads === 2) open(); if (/^UPDATE central_onenet_calls/.test(q)) await both; };
      try { return await work(); } finally { h.before = null; }
    };
    const done = await together(() => Promise.all([ana, filipa].map((p) => p.missedHandled({ ids: [1, 2], handled: true }))));
    expect(done.map((d) => d.ids.length).sort()).toEqual([0, 2]);
    expect(h.logs).toHaveLength(1);
    const winner = done[0].ids.length ? 0 : 1, users = [ana, filipa];
    expect(h.logs[0].userId).toBe(done[winner].mark.by);
    // quem perdeu não desfaz a de quem ganhou, nem com os ids à mão
    expect((await users[1 - winner].missedHandled({ ids: [1, 2], handled: false, mark: done[1 - winner].mark })).ids).toEqual([]);
    expect(all().filter((c) => c.handledByUserId === done[winner].mark.by).map((c) => c.id)).toEqual([1, 2]);
    // desfazer ao mesmo tempo a mesma marcação: também só conta uma vez
    const mark = done[winner].mark;
    const undone = await together(() => Promise.all(users.map((p) => p.missedHandled({ ids: [1, 2], handled: false, mark }))));
    expect(undone.map((d) => d.ids.length).sort()).toEqual([0, 2]);
    expect(h.logs).toHaveLength(2);
    await expect(ana.missedHandled({ ids: [1], handled: false })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
  it("o Desfazer de uma lista antiga não apaga uma marcação mais nova da mesma pessoa", async () => {
    const ana = as("frontoffice", 1);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    const old = await ana.missedHandled({ ids: [1], handled: true });
    await ana.missedHandled({ ids: [1], handled: false, mark: old.mark });
    vi.setSystemTime(Date.now() + 5_000);
    await ana.missedHandled({ ids: [1], handled: true });
    expect((await ana.missedHandled({ ids: [1], handled: false, mark: old.mark })).ids).toEqual([]);
    expect(all()[0].handledAt).not.toBeNull();
  });
  it("a contagem do separador: com erro nunca parece zero", async () => {
    const q = { data: undefined as number | undefined, isError: false };
    vi.doMock("@/lib/trpc", () => ({ trpc: { central: { missedCount: { useQuery: () => q } } } }));
    const { useMissedCount } = await import("../client/src/components/central/CentralLiveCalls");
    expect(useMissedCount()).toBe(0);
    q.isError = true;
    expect(useMissedCount()).toBeNull();
    q.data = 3;
    expect(useMissedCount()).toBe(3); // o último valor bom
    Object.assign(q, { data: 0, isError: false });
    expect(useMissedCount()).toBe(0);
    vi.doUnmock("@/lib/trpc");
  });
  it("quem só pode ver: a lista diz que não pode marcar, e marcar é recusado", async () => {
    expect((await as("frontoffice", 1).missed()).canMark).toBe(true);
    h.overrides = { central: { access: "own", actions: ["view"] } };
    expect((await as("frontoffice", 1).missed()).canMark).toBe(false);
    await expect(as("frontoffice", 1).missedHandled({ ids: [1], handled: true })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(readFileSync("client/src/components/central/CentralLiveCalls.tsx", "utf8")).toContain("{d.canMark && (handled");
  });
  it("Já tratei e desfazer; a de outro número é recusada e não mexe em nenhuma", async () => {
    const ana = as("frontoffice", 1);
    await expect(ana.missedHandled({ ids: [1, 3], handled: true })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(ana.missedHandled({ ids: [999], handled: true })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(all().every((r) => r.handledAt === null)).toBe(true);
    expect(h.logs).toEqual([]);
    const { mark } = await ana.missedHandled({ ids: [1, 2], handled: true });
    expect((await ana.missed()).groups.map((g) => g.hidden)).toEqual([true]);
    expect((await ana.missed({ handled: true })).groups).toMatchObject([{ ids: [2, 1], handledBy: "Ana" }]);
    expect(JSON.stringify(h.logs)).toMatch(/2 chamadas perdidas/);
    expect(JSON.stringify(h.logs)).not.toMatch(/\d{7,}/);
    await ana.missedHandled({ ids: [1, 2], handled: false, mark });
    expect((await ana.missed()).groups).toHaveLength(2);
    await as("admin", 9).missedHandled({ ids: [3], handled: true });
    // só perdidas: uma atendida não se marca
    await applyNotices(db, [notice(t0(), "Connected", { session: "a" })]);
    await expect(ana.missedHandled({ ids: [1], handled: true })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it("a matriz: editar só no módulo central, mais nada", () => {
    for (const role of ["team_leader", "supervisor", "frontoffice", "backoffice", "admin", "super_admin"]) {
      const u = { id: 1, role, accessOverrides: {} } as any;
      expect(can(u, "central", "edit"), role).toBe(true);
      expect(can(u, "central", "manage"), role).toBe(false);
    }
    expect(can({ id: 1, role: "extra", accessOverrides: {} } as any, "central", "edit")).toBe(false);
  });
});

describe("quem é", () => {
  const now = () => Date.now() - 60_000;
  const who = async (role = "admin", id = 9) => Object.fromEntries((await as(role, id).calls()).calls.map((c) => [c.phone ?? "oculto", c.who]));
  beforeEach(async () => {
    await applyNotices(db, [0, 1, 2, 3, 4].map((i) => notice(now(), "IncomingCall", { remote: ` 35191000000${i}`, session: `q${i}` })));
    run(`INSERT INTO employees VALUES (7,'Rui Teste','910 000 000',NULL,20,'extra',NULL,1),(8,'Saiu Teste','910000001',NULL,20,'extra',NULL,0);
      INSERT INTO crm_clients VALUES (70,'active','Cliente Um',NULL,NULL),(71,'active','Dois A',NULL,NULL),(72,'active','Dois B',NULL,NULL),(73,'merged','Fundido',NULL,NULL);
      INSERT INTO crm_client_phones VALUES (70,'+351910000000'),(70,'+351910000001'),(71,'+351910000002'),(72,'+351910000002'),(73,'+351910000003');
      INSERT INTO crm_contacts VALUES (5,'Contacto Um','+351910000003');`);
    h.visibleClients = [70];
  });
  it("colaborador, cliente, contacto, ou ninguém; vários clientes: diz que há vários", async () => {
    const w = await who();
    expect(w["+351910000000"]).toEqual({ kind: "Equipa", name: "Rui Teste", href: "/rh?employeeId=7" });
    expect(w["+351910000001"]).toEqual({ kind: "Cliente", name: "Cliente Um", href: "/clientes/70" });
    expect(w["+351910000002"]).toEqual({ kind: "Cliente", name: "2 clientes com este número", href: null });
    expect(w["+351910000003"]).toMatchObject({ kind: "Contacto", name: "Contacto Um" });
    expect(w["+351910000004"]).toBeNull();
  });
  it("o nome vê-se sempre; a ficha só dentro do que a pessoa já vê, com as cidades dela", async () => {
    h.access = { all: false, defaultCityId: 1, cityIds: [1], projectIds: [10], missingCostCenter: false };
    h.visibleClients = [];
    person("510", 1);
    const w = await who("supervisor", 1);
    expect(w["+351910000000"]).toEqual({ kind: "Equipa", name: "Rui Teste", href: null });
    expect(w["+351910000001"]).toEqual({ kind: "Cliente", name: "Cliente Um", href: null });
    expect(h.scopeSeen).toContainEqual([10]);
  });
  it("interno: 1410 mostra o nome do 410, com o número que veio; o próprio 1410 tem prioridade", async () => {
    await applyNotices(db, [notice(now(), "IncomingCall", { remote: "1410", session: "int" })]);
    // fase 3A: o número de uma chamada interna só vai ao super admin; aos outros vai o nome
    const sa = () => who("super_admin", 3);
    expect((await sa())["1410"]).toEqual({ kind: "Interna", name: "Número interno 1410", href: null });
    run("INSERT INTO central_numbers (target, name, createdAt) VALUES ('410', 'Receção', '2026-12-17')");
    expect((await sa())["1410"]).toMatchObject({ name: "Receção", probable: true });
    run("INSERT INTO central_numbers (target, name, createdAt) VALUES ('1410', 'Armazém', '2026-12-17')");
    expect((await sa())["1410"]).toMatchObject({ name: "Armazém" });
    expect((await sa())["1410"]).not.toHaveProperty("probable");
    const forAdmin = (await as("admin", 9).calls()).calls.find((c) => c.internal);
    expect(forAdmin).toMatchObject({ phone: null, who: { kind: "Interna", name: "Armazém", code: "1410" } });
    // só para mostrar: estar no 510 não dá acesso ao 1510
    await applyNotices(db, [notice(now(), "IncomingCall", { target: "1510", session: "outro" })]);
    person("510", 1);
    expect((await as("frontoffice", 1).calls()).calls.some((c) => c.target === "1510")).toBe(false);
  });
  it("se uma leitura de nomes falhar, a lista aparece na mesma", async () => {
    h.fail = /FROM crm_client_phones/;
    const w = await who();
    expect(w["+351910000001"]).toBeNull();
    expect(w["+351910000000"]).toMatchObject({ name: "Rui Teste" });
  });
  it("os nomes vêm em lote: o número de consultas não cresce com as chamadas", async () => {
    await who();
    h.queries = [];
    await who();
    const few = h.queries.length;
    await applyNotices(db, Array.from({ length: 60 }, (_, i) => notice(now(), "IncomingCall", { remote: ` 3519200000${String(i).padStart(2, "0")}`, session: `m${i}` })));
    h.queries = [];
    await who();
    expect(h.queries.length).toBe(few);
  });
});

describe("aviso no ecrã", () => {
  const ring = (session = "t", target = "510", remote = ` ${OUT}`) => applyNotices(db, [notice(Date.now() - 5_000, "IncomingCall", { session, target, remote })]);
  beforeEach(() => { person("510", 1); person("511", 2); });

  it("só para quem está nesse número, mesmo o admin; com nome e prazo", async () => {
    await ring();
    const mine = await as("frontoffice", 1).ringing();
    expect(mine.calls).toMatchObject([{ target: "510", state: "ringing", phone: `+${OUT}`, external: true }]);
    expect(mine.calls[0].expiresInMs).toBeLessThanOrEqual((CENTRAL_POPUP_RING_S - 5) * 1000);
    expect(await as("frontoffice", 2).ringing()).toEqual({ on: true, calls: [] });
    expect(await as("super_admin", 3).ringing()).toEqual({ on: false, calls: [] });
    expect(await as("frontoffice", 2).ringingBooking({ id: 1 })).toEqual({ status: "not_ringing" });
    expect(h.bookingCalls).toBe(0);
  });
  it("some com Disconnected ou MissedCall, passa a atendida por uns segundos com Connected, e acaba sempre no prazo", async () => {
    for (const end of ["Disconnected", "MissedCall"]) {
      await ring(end);
      expect(await liveCallsFor(db, ["510"])).toHaveLength(1);
      await applyNotices(db, [notice(Date.now(), end, { session: end })]);
      expect(await liveCallsFor(db, ["510"]), end).toEqual([]);
    }
    await ring("at");
    await applyNotices(db, [notice(Date.now(), "Connected", { session: "at" })]);
    const [c] = await liveCallsFor(db, ["510"]);
    expect(c.state).toBe("answered");
    expect(c.expiresAt - Date.now()).toBeLessThanOrEqual(CENTRAL_POPUP_ANSWERED_S * 1000);
    run("DELETE FROM central_onenet_calls");
    await applyNotices(db, [notice(Date.now() - (CENTRAL_POPUP_RING_S + 5) * 1000, "IncomingCall", { session: "velha" }), notice(Date.now(), "OutgoingCall", { session: "feita" })]);
    expect(await liveCallsFor(db, ["510"])).toEqual([]);
  });
  it("de quanto em quanto tempo o browser pergunta", () => {
    expect(centralRingPollMs({ stream: true, onScreen: false })).toBe(60_000);
    expect(centralRingPollMs({ stream: true, onScreen: true })).toBe(15_000);
    expect(centralRingPollMs({ stream: false, onScreen: false })).toBe(10_000);
  });
  it("o browser: pergunta ao abrir e ao reabrir o stream, a cada sinal e ao ser recusado; parar fecha tudo", async () => {
    const { listenToCentralCalls } = await import("../client/src/lib/centralCallStream");
    const made: any[] = [];
    class FakeES { static CLOSED = 2; readyState = 1; on: Record<string, () => void> = {}; onopen?: () => void; onerror?: () => void; close = vi.fn(); constructor() { made.push(this); } addEventListener(e: string, f: () => void) { this.on[e] = f; } }
    vi.stubGlobal("EventSource", FakeES);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const signal = vi.fn(), connected = vi.fn();
      const stop = listenToCentralCalls({ signal, connected });
      made[0].onopen(); expect(signal).toHaveBeenCalledTimes(1); expect(connected).toHaveBeenLastCalledWith(true);
      made[0].on.ring(); made[0].on["ring-cleared"](); expect(signal).toHaveBeenCalledTimes(3);
      // o servidor fecha aos 50 s e o browser volta a ligar-se sozinho: ao reabrir, pergunta
      made[0].readyState = 0; made[0].onerror(); expect(signal).toHaveBeenCalledTimes(3); expect(connected).toHaveBeenLastCalledWith(false);
      made[0].onopen(); expect(signal).toHaveBeenCalledTimes(4);
      // recusado (204): pergunta já, e só volta a ligar aos 30 s
      made[0].readyState = 2; made[0].onerror(); expect(signal).toHaveBeenCalledTimes(5); expect(made).toHaveLength(1);
      vi.advanceTimersByTime(30_000); expect(made).toHaveLength(2);
      made[1].readyState = 2; made[1].onerror(); stop();
      vi.advanceTimersByTime(120_000); expect(made).toHaveLength(2); expect(made[1].close).toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });
  it("muita gente a ouvir ao mesmo tempo: uma só leitura", async () => {
    await ring(); h.queries = [];
    await Promise.all(Array.from({ length: 50 }, () => streamCallsFor(db, ["510"])));
    expect(h.queries).toHaveLength(1);
    await streamCallsFor(db, []); await liveCallsFor(db, []);
    expect(h.queries).toHaveLength(1);
  });
  it("a reserva: a atual, com ligação; se a Multipark falhar ou demorar, diz que falhou e o aviso fica", async () => {
    await ring();
    const row = (o: any) => ({ externalId: "x", bookingNumber: "B1", status: "BOOKED", parkName: "P", checkIn: "2026-12-30 10:00:00", checkOut: null, licensePlate: "AA-00-AA", clientPhone: `+${OUT}`, ...o });
    h.bookings = [row({}), row({ bookingNumber: "B2", status: "CHECKED_IN", checkIn: "2026-12-10 10:00:00" }), row({ bookingNumber: "B3", status: "CHECKED_IN", clientPhone: "+34910000000" })];
    const ana = as("frontoffice", 1);
    expect(await ana.ringingBooking({ id: 1 })).toMatchObject({ status: "ok", allCities: true, booking: { code: "B2", href: "/operacoes?tab=dia&q=B2&de=2026-12-10" } });
    h.bookings = [];
    expect(await ana.ringingBooking({ id: 1 })).toEqual({ status: "ok", booking: null, allCities: true }); // viu-se e não há
    h.bookingError = true;
    expect(await ana.ringingBooking({ id: 1 })).toEqual({ status: "failed" });
    h.bookingError = false; h.bookingHang = true;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const slow = ana.ringingBooking({ id: 1 });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await slow).toEqual({ status: "failed" });
    expect((await ana.ringing()).calls).toHaveLength(1);
  });
  it("a reserva só a quem tem acesso às Reservas: sem ele nem se pergunta à Multipark", async () => {
    await ring();
    h.overrides = { reservas_operacoes: { access: "none", actions: [] } };
    const closed = as("frontoffice", 1);
    expect((await closed.ringing()).calls).toHaveLength(1);
    expect(await closed.ringingBooking({ id: 1 })).toEqual({ status: "no_access" });
    expect(h.bookingCalls).toBe(0);
  });
  it("que reserva se mostra: o carro cá, senão a próxima; nunca canceladas nem acabadas", () => {
    const now = 1_000 * 3600_000;
    const r = (status: string, hours: number) => ({ status, checkIn: now + hours * 3600_000 });
    expect(currentOrNextBooking([r("BOOKED", 5), r("CHECKED_IN", -50)], now)?.status).toBe("CHECKED_IN");
    expect(currentOrNextBooking([r("BOOKED", 50), r("BOOKED", 5), r("CANCELLED", 1), r("CHECKED_OUT", -90), r("BOOKED", -48)], now)?.checkIn).toBe(now + 5 * 3600_000);
    expect(currentOrNextBooking([], now)).toBeNull();
  });

  const fakeRes = () => {
    const on: Record<string, () => void> = {};
    const res: any = { code: 0, out: "", ended: false, status(c: number) { res.code = c; return res; }, setHeader() {}, flushHeaders() {}, write(s: string) { res.out += s; }, end() { res.ended = true; }, on(e: string, f: () => void) { on[e] = f; }, close: () => on.close?.() };
    return res;
  };
  const listen = (user: any) => { h.user = user && { name: "x", isActive: 1, accessOverrides: {}, ...user }; const res = fakeRes(); return { res, done: handleCentralCallStream({ headers: {} } as any, res) }; };
  it("stream: sem sessão 401, sem módulo 403, interruptor desligado 204 sem ir à BD, sem número 204", async () => {
    let s = listen(null); await s.done; expect(s.res.code).toBe(401);
    s = listen({ id: 4, role: "extra" }); await s.done; expect(s.res.code).toBe(403);
    h.queries = []; turn(true, false);
    s = listen({ id: 1, role: "frontoffice" }); await s.done; expect(s.res.code).toBe(204);
    expect(h.queries).toEqual([]);
    turn(true, true);
    s = listen({ id: 7, role: "frontoffice" }); await s.done; expect(s.res.code).toBe(204);
    expect(h.queries).toHaveLength(1);
  });
  it("stream reaberto: com a chamada ainda a tocar volta a dar o sinal; acabada entre as duas ligações, não dá nada (a pergunta ao abrir é que a tira)", async () => {
    await ring();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: Date.now() });
    const open = async () => { const s = listen({ id: 1, role: "frontoffice" }); await vi.advanceTimersByTimeAsync(3_000); s.res.close(); await vi.advanceTimersByTimeAsync(3_000); await s.done; return s.res.out as string; };
    expect(await open()).toContain("event: ring\n");
    expect(await open()).toContain("event: ring\n");
    await applyNotices(db, [notice(Date.now(), "MissedCall", { session: "t" })]);
    expect(await open()).not.toContain("event:");
    expect((await as("frontoffice", 1).ringing()).calls).toEqual([]);
  });
  it("stream: avisa quando começa e quando deixa de tocar, só com o id; fechada a ligação, não lê mais nada", async () => {
    await ring();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: Date.now() });
    const s = listen({ id: 1, role: "frontoffice" });
    await vi.advanceTimersByTimeAsync(3_000);
    await applyNotices(db, [notice(Date.now(), "MissedCall", { session: "t" })]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(s.res.out).toMatch(/event: ring\n/);
    expect(s.res.out).toMatch(/event: ring-cleared\n/);
    expect(s.res.out).not.toMatch(/\d{7,}/);
    s.res.close();
    await vi.advanceTimersByTimeAsync(3_000);
    await s.done;
    h.queries = [];
    await vi.advanceTimersByTimeAsync(30_000);
    expect(h.queries).toEqual([]);
  });
});

describe("desligado = como hoje", () => {
  it("vêm desligados e são do super admin", () => {
    for (const n of ["CENTRAL_ONENET_CALLS", "CENTRAL_ONENET_POPUP", "CENTRAL_ONENET_TEAM"]) expect(AUTOMATION_FLAGS.find((f) => f.name === n)).toMatchObject({ defaultEnabled: false, superAdminOnly: true });
  });
  it("sem registo: nenhuma consulta, nem com o aviso ligado", async () => {
    person("510", 1);
    for (const calls of [null, false]) {
      turn(calls, true); h.queries = [];
      const ana = as("frontoffice", 1);
      expect(await ana.setup()).toEqual({ calls: false, popup: false, hidden: false });
      expect(await ana.ringing()).toEqual({ on: false, calls: [] });
      expect(await ana.ringingBooking({ id: 1 })).toEqual({ status: "not_ringing" });
      await expect(ana.calls()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      await expect(ana.missed()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      await expect(ana.missedHandled({ ids: [1], handled: true })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      expect(h.queries).toEqual([]);
    }
    turn(true, null);
    expect(await as("frontoffice", 1).setup()).toEqual({ calls: true, popup: false, hidden: false });
    turn(true, true);
    expect(await as("frontoffice", 1).setup()).toEqual({ calls: true, popup: true, hidden: false });
    expect(await as("frontoffice", 7).setup()).toEqual({ calls: true, popup: false, hidden: false });
  });
  it("a página: desligada é só o histórico; o aviso só se monta com o interruptor e um número, e não faz som", () => {
    expect(readFileSync("client/src/pages/CentralPage.tsx", "utf8")).toContain("setup.data?.calls ? <LiveCentral /> : <ConsoleHistory hiddenLive={!!setup.data?.hidden} />");
    expect(readFileSync("client/src/components/DashboardLayout.tsx", "utf8")).toContain("{centralSetup.data?.popup && <CentralCallAlert />}");
    expect(readFileSync("client/src/components/central/CentralCallAlert.tsx", "utf8")).not.toMatch(/Audio|ringtone|\.play\(/i);
    for (const f of ["server/_core/api-entry.ts", "server/_core/index.ts"]) expect(readFileSync(f, "utf8")).toContain("registerCentralCallStreamRoute(app);");
  });
});

describe("números e pessoas (só o super admin)", () => {
  it("dar nome, pôr, tirar (fica a data) e voltar a pôr; os outros não entram; o MCP também não", async () => {
    await applyNotices(db, [notice("10:00:00", "IncomingCall")]);
    run("INSERT INTO user_permissions VALUES (4,'module.central','grant','own','ve',NULL),(6,'module.central','deny',NULL,NULL,NULL),(7,'module.central','grant','own','v','2026-01-01')");
    for (const role of ["admin", "frontoffice"]) {
      await expect(as(role).onenetNumbers()).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(as(role).onenetNumberPerson({ target: "510", userId: 1, on: true })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(as(role).onenetNumberName({ target: "510", name: "x" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    const sa = as("super_admin", 3);
    expect((await sa.onenetNumbers()).users.map((u) => u.name)).toEqual(["Ana", "Bruno", "Carla", "Dario"]); // Eva inativa, Filipa sem o módulo, Gil com a permissão acabada
    await sa.onenetNumberName({ target: "510", name: " Receção " });
    await sa.onenetNumberPerson({ target: "510", userId: 1, on: true });
    await sa.onenetNumberPerson({ target: "510", userId: 2, on: true });
    await sa.onenetNumberPerson({ target: "510", userId: 1, on: true }); // repetido não estraga
    expect((await sa.onenetNumbers()).numbers).toEqual([{ target: "510", name: "Receção", people: [{ userId: 1, name: "Ana" }, { userId: 2, name: "Bruno" }] }]);
    await sa.onenetNumberPerson({ target: "510", userId: 1, on: false });
    expect(h.db.prepare("SELECT removedById, removedAt FROM central_number_people WHERE userId = 1").get()).toMatchObject({ removedById: 3, removedAt: expect.any(String) });
    expect((await sa.onenetNumbers()).numbers[0].people).toEqual([{ userId: 2, name: "Bruno" }]);
    await sa.onenetNumberPerson({ target: "510", userId: 1, on: true });
    expect((await sa.onenetNumbers()).numbers[0].people).toHaveLength(2);
    for (const bad of [{ target: "999", userId: 1 }, { target: "510", userId: 5 }]) await expect(sa.onenetNumberPerson({ ...bad, on: true })).rejects.toMatchObject({ code: "NOT_FOUND" });
    for (const p of ["central.onenetNumbers", "central.onenetNumberName", "central.onenetNumberPerson"]) { expect(procedureAllowed(p, "query"), p).toMatchObject({ ok: false }); expect(actionAllowed(p, "mutation", true), p).toMatchObject({ ok: false, status: 403 }); }
  });
});

describe("migração 0960", () => {
  it("registada, só acrescenta e não toca em central_calls", () => {
    expect(readFileSync("server/migrations/index.ts", "utf8")).toContain('["0960", () => import("./migration_0960")');
    for (const s of MIGRATION_0960_STATEMENTS) {
      expect(s).toMatch(/^(CREATE TABLE IF NOT EXISTS|ALTER TABLE `central_onenet_events` ADD )/);
      expect(s).not.toMatch(/DROP|DELETE|UPDATE|central_calls/);
    }
  });
});

// Fica no fim: o resetModules troca os módulos que os imports dinâmicos vão buscar.
describe("mostrar as chamadas à equipa (fase 3A, decisão de 18 dez)", () => {
  const fakeRes = () => {
    const on: Record<string, () => void> = {};
    const res: any = { code: 0, out: "", status(c: number) { res.code = c; return res; }, setHeader() {}, flushHeaders() {}, write(s: string) { res.out += s; }, end() {}, on(e: string, f: () => void) { on[e] = f; }, close: () => on.close?.() };
    return res;
  };
  const listen = (user: any) => { h.user = { name: "x", isActive: 1, accessOverrides: {}, ...user }; const res = fakeRes(); return { res, done: handleCentralCallStream({ headers: {} } as any, res) }; };
  beforeEach(async () => {
    person("510", 1); person("510", 3); person("510", 9);
    // uma perdida de fora e uma a tocar no 510
    await applyNotices(db, [notice(Date.now() - 120_000, "IncomingCall", { session: "p", remote: ` ${OUT}` }), notice(Date.now() - 100_000, "MissedCall", { session: "p" }),
      notice(Date.now() - 5_000, "IncomingCall", { session: "t", remote: ` ${OUT2}` })]);
  });
  it("desligado: o admin e quem está no número não recebem nada (sem erro); o super admin vê tudo", async () => {
    turn(true, true, false);
    for (const [role, id] of [["admin", 9], ["frontoffice", 1]] as const) {
      const u = as(role, id);
      expect(await u.setup(), role).toEqual({ calls: false, popup: false, hidden: true });
      expect(await u.calls(), role).toMatchObject({ hidden: true, calls: [], numbers: [] });
      expect(await u.missed(), role).toMatchObject({ hidden: true, groups: [] });
      expect(await u.missedCount(), role).toBe(0);
      expect(await u.ringing(), role).toEqual({ on: false, calls: [] });
      expect(await u.ringingBooking({ id: 2 }), role).toEqual({ status: "not_ringing" });
      await expect(u.missedHandled({ ids: [1], handled: true }), role).rejects.toMatchObject({ code: "FORBIDDEN" });
      const s = listen({ id, role }); await s.done; expect(s.res.code, role).toBe(204);
    }
    const sa = as("super_admin", 3);
    expect(await sa.setup()).toEqual({ calls: true, popup: true, hidden: false });
    expect((await sa.calls()).calls.length).toBe(2);
    expect((await sa.missed()).groups).toHaveLength(1);
    expect(await sa.missedCount()).toBe(1);
    expect((await sa.ringing()).calls).toHaveLength(1);
  });
  it("ligado: as regras de antes (cada um os seus números; admin todas)", async () => {
    turn(true, true, true);
    expect((await as("frontoffice", 1).calls()).calls.length).toBe(2);
    expect((await as("frontoffice", 2).calls()).calls).toEqual([]);
    expect(await as("admin", 9).missedCount()).toBe(1);
    expect((await as("frontoffice", 1).ringing()).calls).toHaveLength(1);
    expect(await as("frontoffice", 1).setup()).toEqual({ calls: true, popup: true, hidden: false });
  });
  it("o ecrã diz porquê, numa frase curta", () => {
    expect(readFileSync("client/src/components/central/CentralLiveCalls.tsx", "utf8")).toContain("CENTRAL_HIDDEN_NOTE");
    expect(readFileSync("client/src/pages/CentralPage.tsx", "utf8")).toContain("hiddenLive ? CENTRAL_HIDDEN_NOTE");
  });
});

describe("duas instâncias sobre a mesma base de dados", () => {
  it("o sinal vem de uma e a pergunta cai na outra, com a leitura do stream ainda fresca: vê o início e o fim", async () => {
    person("510", 1);
    vi.resetModules();
    const b = { calls: await import("./centralOneNetCalls"), router: (await import("./centralRouter")).centralRouter, flags: await import("./_core/featureFlags") };
    expect(b.calls.streamCallsFor).not.toBe(streamCallsFor);
    for (const f of ["CENTRAL_ONENET_CALLS", "CENTRAL_ONENET_POPUP", "CENTRAL_ONENET_TEAM"]) b.flags.setCachedFeatureOverride(f, true);
    const onB = b.router.createCaller({ user: { id: 1, role: "frontoffice", name: "Ana", isActive: 1, accessOverrides: {} }, req: { headers: {} }, res: {} } as any);
    expect(await b.calls.streamCallsFor(db, ["510"])).toEqual([]); // a B acabou de ler: nada a tocar
    await applyNotices(db, [notice(Date.now() - 5_000, "IncomingCall", { session: "t", remote: ` ${OUT}` })]); // chega à A
    expect(await streamCallsFor(db, ["510"])).toHaveLength(1);
    expect(await b.calls.streamCallsFor(db, ["510"])).toEqual([]); // a memória da B ainda não sabe…
    expect((await onB.ringing()).calls).toHaveLength(1); // …mas a pergunta sim
    expect(await onB.ringingBooking({ id: 1 })).toMatchObject({ status: "ok" });
    await applyNotices(db, [notice(Date.now(), "MissedCall", { session: "t" })]);
    expect((await onB.ringing()).calls).toEqual([]);
  });
});
