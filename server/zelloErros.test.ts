/**
 * Um erro do Zello não é um dia sem GPS (dez 2026): com um 500 em JSON, a
 * recolha gravava zeros, perdia a ligação ao trajeto, apagava as partes por
 * condutor e, na final, dava o dia por fechado. Sem rede nem BD reais.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lisbonDayOf, zelloLatestDay } from "../shared/lisbonDay";

const h = vi.hoisted(() => {
  process.env.ZELLO_API_KEY = "k"; process.env.ZELLO_USERNAME = "u"; process.env.ZELLO_PASSWORD = "p";
  return { history: [] as Array<{ status: number; body: string }>, asked: 0, existing: [] as any[], updates: [] as any[], created: [] as any[], shares: [] as any[], puts: [] as string[], alerts: 0, notes: 0 };
});
const J = (status: number, body: unknown) => ({ status, body: typeof body === "string" ? body : JSON.stringify(body) });

vi.mock("./_core/fetchWithTimeout", async (orig) => ({
  ...(await orig<object>()),
  fetchWithTimeout: async (url: string) => {
    if (url.includes("/user/gettoken")) return new Response(JSON.stringify({ status: "OK", token: "t", sid: "s" }));
    if (url.includes("/user/login")) return new Response(JSON.stringify({ status: "OK", code: "200" }));
    if (url.includes("/user/get")) return new Response(JSON.stringify({ status: "OK", code: "200", users: [{ name: "pda1", full_name: "PDA 1", geotracking_off: true }] }));
    h.asked++;
    const r = h.history.length > 1 ? h.history.shift()! : h.history[0];
    return new Response(r.body, { status: r.status });
  },
}));
vi.mock("./appSettings", async (orig) => ({ ...(await orig<object>()), getSetting: async () => [] }));
vi.mock("./storage", async (orig) => ({ ...(await orig<object>()), storagePut: async (key: string) => { h.puts.push(key); return { key, url: `s3://${key}` }; } }));
vi.mock("./speedRule", async (orig) => ({ ...(await orig<object>()), speedRuleNow: async () => ({ rule: { limitKmh: 120, tolerancePct: 0 } }) }));
vi.mock("./notify", () => ({ notify: async () => { h.notes++; } }));
vi.mock("./db", () => ({
  getDb: async () => ({
    execute: async (q: any) => [JSON.stringify(q.queryChunks ?? "").includes("FROM daily_driver_history") ? h.existing : []],
    update: () => ({ set: (row: any) => ({ where: async () => { h.updates.push(row); } }) }),
  }),
  createDailyDriverHistory: async (row: any) => { h.created.push(row); return 77; },
  createGpsAlert: async () => { h.alerts++; },
  resolveZelloHoldersForDay: async () => new Map(), pdaIntervalsForDay: async () => new Map(), fixedZelloOwners: async () => new Map(),
  saveDriverShares: async (...a: any[]) => { h.shares.push(a); },
}));

import { getZelloUserHistory, summarizeZelloShift, zelloHistoryProblem } from "./zello";
import { collectDailyDriverData } from "./jobs/dailyDriverCollection";

const day = zelloLatestDay(Date.now());
const noon = (d: string) => new Date(`${d}T12:00:00Z`);
const t0 = Date.parse(`${day}T10:00:00Z`) / 1000;
const pts = { type: "FeatureCollection", features: [0, 60, 120].map((s) => ({ type: "Feature", properties: { timestamp: t0 + s, speed: 30, accuracy: 5 }, geometry: { type: "Point", coordinates: [-9.13 + s / 1e5, 38.77] } })) };
const none = { type: "FeatureCollection", features: [] };
const provisional = (points: number) => [{ id: 5, zelloUsername: "pda1", collectionPass: "sameday", gpsPointsCount: points, collectedAt: `${day} 23:20:00` }];
const untouched = () => { expect(h.updates).toEqual([]); expect(h.created).toEqual([]); expect(h.shares).toEqual([]); expect(h.puts).toEqual([]); expect(h.alerts).toBe(0); expect(h.notes).toBe(0); };

beforeEach(() => {
  Object.assign(h, { history: [], asked: 0, existing: [], updates: [], created: [], shares: [], puts: [], alerts: 0, notes: 0 });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "log").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

const none0 = { type: "FeatureCollection", features: [] };
const BAD: Array<[string, { status: number; body: string }, RegExp]> = [
  ["500 em JSON", J(500, { status: "Internal error", code: "500" }), /HTTP 500 \(500 Internal error\)/],
  ["500 com um GeoJSON vazio", J(500, none), /HTTP 500/],
  ["502 em HTML", J(502, "<html>Bad gateway</html>"), /HTTP 502 sem JSON/],
  ["200 com erro da API", J(200, { status: "User not found", code: "404" }), /com erro \(404 User not found\)/],
  ["200 só com o status errado", J(200, { ...none0, status: "Internal error" }), /com erro \(Internal error\)/],
  ["200 só com o code errado", J(200, { ...none0, code: "500" }), /com erro \(500\)/],
  ["200 com { error }", J(200, { error: "x" }), /com erro/],
  ["200 noutro formato", J(200, { foo: 1 }), /formato inesperado/],
  ["200 com posições fora do GeoJSON", J(200, { status: "OK", code: "200", locations: [{}] }), /formato inesperado/],
  ["200 com null", J(200, "null"), /formato inesperado/],
];

describe("histórico GPS do Zello", () => {
  it.each(BAD)("%s → lança, nunca \"sem pontos\"", async (_n, r, msg) => {
    h.history = [r];
    await expect(getZelloUserHistory("pda1", 1, 2)).rejects.toThrow(msg);
  });

  it("pontos, coleção vazia e \"OK, sem posições\" servem", () => {
    for (const ok of [pts, none, { ...none, status: "OK", code: "200" }, { status: "OK", code: "200", locations: [] }]) expect(zelloHistoryProblem(200, ok)).toBeNull();
  });

  it("sessão expirada: entra de novo uma vez e valida também a 2.ª resposta", async () => {
    const expired = J(200, { status: "Not logged in", code: "301" });
    h.history = [expired, J(200, pts)];
    expect((await getZelloUserHistory("pda1", 1, 2)).features).toHaveLength(3);
    h.history = [expired, J(500, { status: "Internal error" })];
    await expect(getZelloUserHistory("pda1", 1, 2)).rejects.toThrow(/HTTP 500/);
    h.asked = 0; h.history = [expired];
    await expect(getZelloUserHistory("pda1", 1, 2)).rejects.toThrow(/301/);
    expect(h.asked).toBe(2);
  });

  it("saída do ponto: com erro não há resumo (antes: 0 km e o turno todo desligado); sem pontos continua a contar como desligado", async () => {
    const a = new Date("2026-12-10T08:00:00Z"), b = new Date("2026-12-10T10:00:00Z");
    h.history = [J(500, { status: "Internal error" })];
    await expect(summarizeZelloShift("pda1", a, b)).rejects.toThrow(/HTTP 500/);
    h.history = [J(200, none)];
    expect(await summarizeZelloShift("pda1", a, b)).toMatchObject({ km: 0, offlineMinutes: 120, points: 0 });
    // quem chama apanha o erro e não grava
    const rh = readFileSync(new URL("./rhService.ts", import.meta.url), "utf8");
    expect(rh.slice(rh.indexOf("const z = await summarizeZelloShift("))).toMatch(/^[\s\S]{0,900}catch \(err\)[\s\S]{0,250}return null;/);
  });
});

describe("recolha do dia", () => {
  it.each(BAD)("%s: não grava nada, com ou sem linha provisória, e diz que conta falhou", async (_n, r) => {
    for (const rows of [[], provisional(900), provisional(0)]) {
      h.history = [r]; h.existing = rows;
      const out = await collectDailyDriverData(noon(day), { pass: "final" });
      expect(out).toMatchObject({ driversProcessed: 0, done: true });
      expect(out.errors).toHaveLength(1);
      expect(out.errors[0]).toMatch(/^pda1: O Zello respondeu/);
      untouched();
    }
  });

  it("vazio confirmado: não apaga o GPS que já havia; sem GPS antes, grava o vazio", async () => {
    h.history = [J(200, none)]; h.existing = provisional(900);
    expect((await collectDailyDriverData(noon(day), { pass: "final" })).errors[0]).toContain("ficou o que havia");
    untouched();
    h.existing = provisional(0);
    expect(await collectDailyDriverData(noon(day), { pass: "final" })).toMatchObject({ driversProcessed: 1, errors: [] });
    expect(h.updates[0]).toMatchObject({ gpsPointsCount: 0, collectionPass: "final" });
    h.existing = [];
    await collectDailyDriverData(noon(day), { pass: "final" });
    expect(h.created[0]).toMatchObject({ gpsPointsCount: 0, geoJsonUrl: null });
  });

  it("com pontos continua igual: a final substitui a provisória e guarda o trajeto", async () => {
    h.history = [J(200, pts)]; h.existing = provisional(900);
    expect(await collectDailyDriverData(noon(day), { pass: "final" })).toMatchObject({ driversProcessed: 1, errors: [], success: true });
    expect(h.updates[0]).toMatchObject({ gpsPointsCount: 3, collectionPass: "final", geoJsonUrl: `s3://driver-history/${day}/pda1.geojson` });
    expect(h.puts).toEqual([`driver-history/${day}/pda1.geojson`]);
  });

  it("a conta que falhou volta a ser pedida na recolha seguinte", async () => {
    h.history = [J(500, { status: "Internal error" })]; h.existing = provisional(900);
    await collectDailyDriverData(noon(day), { pass: "final" });
    h.history = [J(200, pts)];
    expect((await collectDailyDriverData(noon(day), { pass: "final" })).driversProcessed).toBe(1);
  });

  it("provisória de hoje: um erro também não estraga a anterior", async () => {
    const today = lisbonDayOf(Date.now());
    h.history = [J(500, { status: "Internal error" })]; h.existing = provisional(900);
    expect((await collectDailyDriverData(noon(today), { pass: "sameday", passStartedAt: Date.now() + 1000 })).errors).toHaveLength(1);
    untouched();
  });
});
