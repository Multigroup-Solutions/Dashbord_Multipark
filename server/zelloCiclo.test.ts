/**
 * Contas do Zello a falhar devagar (dez 2026): a recolha tem de acabar, chegar
 * às contas boas e não ocupar o agendador a noite toda. Recolha e regras do
 * agendador reais; rede, BD e relógio falsos.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  process.env.ZELLO_API_KEY = "k"; process.env.ZELLO_USERNAME = "u"; process.env.ZELLO_PASSWORD = "p";
  return { users: [] as string[], fails: (_u: string, _day: string) => false, failMs: 0, rows: [] as any[], asked: [] as string[] };
});
vi.mock("./_core/fetchWithTimeout", async (orig) => ({
  ...(await orig<object>()),
  fetchWithTimeout: async (url: string) => {
    const ok = (b: object) => new Response(JSON.stringify({ status: "OK", code: "200", ...b }));
    if (url.includes("/user/gettoken")) return ok({ token: "t", sid: "s" });
    if (url.includes("/user/login")) return ok({});
    if (url.includes("/user/get")) return ok({ users: h.users.map((name) => ({ name, full_name: name })) });
    const u = new URL(url), user = u.pathname.split("/")[3], ts = Number(u.searchParams.get("start_ts"));
    const day = new Date(ts * 1000).toISOString().slice(0, 10); // dezembro: Lisboa = UTC
    h.asked.push(`${day} ${user}`);
    const bad = h.fails(user, day);
    vi.setSystemTime(Date.now() + (bad ? h.failMs : 200));
    if (bad) return new Response(JSON.stringify({ status: "Internal error", code: "500" }), { status: 500 });
    return new Response(JSON.stringify({ type: "FeatureCollection", features: [{ properties: { timestamp: ts + 60, speed: 10, accuracy: 5 }, geometry: { type: "Point", coordinates: [-9.1, 38.7] } }] }));
  },
}));
vi.mock("./appSettings", async (orig) => ({ ...(await orig<object>()), getSetting: async () => [] }));
vi.mock("./storage", async (orig) => ({ ...(await orig<object>()), storagePut: async (key: string) => ({ key, url: key }) }));
vi.mock("./speedRule", async (orig) => ({ ...(await orig<object>()), speedRuleNow: async () => ({ rule: { limitKmh: 120, tolerancePct: 0 } }) }));
vi.mock("./notify", () => ({ notify: async () => undefined }));
vi.mock("./db", () => ({
  getDb: async () => ({
    execute: async (q: any) => {
      const text = JSON.stringify(q.queryChunks);
      if (text.includes("AS u FROM daily_driver_history")) return [h.rows.filter((r) => r.collectionPass === "final").map((r) => ({ d: r.date.slice(0, 10), u: r.zelloUsername }))];
      if (!text.includes("FROM daily_driver_history")) return [[]];
      const day = q.queryChunks.find((c: any) => typeof c === "string");
      return [h.rows.filter((r) => r.date.startsWith(day)).map((r, i) => ({ id: i + 1, ...r }))];
    },
  }),
  createDailyDriverHistory: async (row: any) => h.rows.push(row),
  createGpsAlert: async () => undefined,
  resolveZelloHoldersForDay: async () => new Map(), pdaIntervalsForDay: async () => new Map(), fixedZelloOwners: async () => new Map(),
  saveDriverShares: async () => undefined,
}));

import { dailyOpsCron, nextStalls, parseZelloTries, zelloSameDayCron } from "./cronJobs";
import { TICK_JOBS, applyOutcome, cursorForRun, isDue, periodKeyFor, type JobState } from "./cronSchedule";
import { cronOutcome } from "../shared/appSettings";

const D2 = "2026-12-14", MIN = 60_000;
const names = (n: number) => Array.from({ length: n }, (_, i) => `pda${String(i + 1).padStart(2, "0")}`);
const got = (day: string) => h.rows.filter((r) => r.date.startsWith(day)).length;
const fill = (users: string[], days: string[]) => { for (const d of days) for (const u of users) h.rows.push({ zelloUsername: u, date: `${d} 00:00:00`, collectionPass: "final", gpsPointsCount: 5 }); };
const DAYS = ["08", "09", "10", "11", "12", "13", "14"].map((d) => `2026-12-${d}`);

/** Ticks de 5 em 5 minutos com as regras reais: quantas corridas houve e como ficou. */
async function night(key: "daily-ops" | "zello-sameday", from: string, hours: number) {
  const spec = TICK_JOBS.find((j) => j.key === key)!;
  let st: JobState | null = null, runs = 0;
  const start = Date.parse(from);
  for (let t = start; t < start + hours * 60 * MIN; t += 5 * MIN) {
    vi.setSystemTime(t);
    if (!isDue(spec, st, t).due) continue;
    runs++;
    const cursor = cursorForRun(st, periodKeyFor(spec.cadence, t));
    const o = { deadlineAt: t + spec.maxMs, cursor };
    const run = key === "daily-ops" ? await dailyOpsCron({ ...o, collectOnly: true, deferStepErrors: true }) : await zelloSameDayCron(o);
    const out = cronOutcome(run.httpStatus, run.body);
    st = applyOutcome(spec, st, { ok: out.ok, done: run.done !== false, cursor: run.cursor ?? null, error: out.error, startedAt: t, finishedAt: Date.now(), giveUp: run.giveUp });
  }
  return { runs, st: st! };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  Object.assign(h, { users: names(60), fails: () => false, failMs: 0, rows: [], asked: [] });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "log").mockImplementation(() => undefined);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const early = (n: number) => (u: string) => Number(u.slice(3)) <= n;

describe("recolha final com contas a falhar", () => {
  it.each([[30, 1500], [10, 10_000], [5, 10_000]])("%i contas a falhar (%i ms), primeiras da lista: as boas entram e acaba", async (n, ms) => {
    fill(h.users, DAYS.slice(0, 6));
    Object.assign(h, { fails: early(n), failMs: ms });
    const r = await night("daily-ops", "2026-12-16T04:30:00Z", 19);
    expect(got(D2)).toBe(60 - n);
    expect(r.st).toMatchObject({ lastStatus: "ok", periodKey: "2026-12-16" });
    expect(r.runs).toBeLessThanOrEqual(5);
    expect(h.asked).toHaveLength(60); // cada conta pedida uma só vez nessa noite
  });

  it("7 dias por recolher e 30 contas sempre a falhar: as boas ficam completas em todos os dias", async () => {
    Object.assign(h, { fails: early(30), failMs: 1500 });
    const r = await night("daily-ops", "2026-12-16T04:30:00Z", 19);
    for (const d of DAYS) expect(got(d)).toBe(30);
    expect(r.st.lastStatus).toBe("ok");
    expect(r.runs).toBeLessThanOrEqual(6);
  });

  it("Zello todo em baixo e lento: 3 corridas, fica com falha e fecha até à noite seguinte", async () => {
    Object.assign(h, { fails: () => true, failMs: 10_000 });
    const r = await night("daily-ops", "2026-12-16T04:30:00Z", 19);
    expect(h.rows).toEqual([]);
    expect(r.st).toMatchObject({ lastStatus: "error", periodKey: "2026-12-16" });
    expect(r.st.lastError).toContain("HTTP 500");
    expect(r.runs).toBe(3);
  });

  it("um dia antigo que o Zello não dá não impede o de D-2", async () => {
    fill(h.users, DAYS.slice(1, 6));
    Object.assign(h, { fails: (_u: string, d: string) => d === "2026-12-08", failMs: 10_000 });
    await night("daily-ops", "2026-12-16T04:30:00Z", 19);
    expect(got(D2)).toBe(60);
    expect(h.asked[0]).toContain(D2);
  });

  it("na noite seguinte a conta que falhou é pedida outra vez, mesmo com a linha de uma conta já apagada", async () => {
    h.users = names(3);
    fill(["pda01", "pda02", "apagada"], DAYS);
    const r = await night("daily-ops", "2026-12-16T04:30:00Z", 1);
    expect(h.asked).toEqual([D2, ...DAYS.slice(0, 6)].map((d) => `${d} pda03`));
    expect(r.runs).toBe(1);
  });
});

describe("recolha provisória com contas a falhar", () => {
  it("30 a falhar (1,5 s): as boas entram dentro da janela", async () => {
    Object.assign(h, { fails: early(30), failMs: 1500 });
    const r = await night("zello-sameday", "2026-12-16T23:15:00Z", 0.7);
    expect(got("2026-12-16")).toBe(30);
    expect(r.st.lastStatus).toBe("ok");
    expect(r.runs).toBeLessThanOrEqual(3);
  });
  it("tudo a falhar devagar: 3 corridas e fecha com falha", async () => {
    Object.assign(h, { fails: () => true, failMs: 10_000 });
    const r = await night("zello-sameday", "2026-12-16T23:15:00Z", 0.7);
    expect(r.runs).toBe(3);
    expect(r.st.lastStatus).toBe("error");
    expect(h.rows).toEqual([]);
  });
});

describe("cursor", () => {
  it("lê o cursor antigo e o estragado sem rebentar; conta só corridas sem ninguém recolhido", () => {
    expect(parseZelloTries('{"s":["overdue"],"d":[],"e":[]}')).toEqual({ f: [], z: 0 });
    expect(parseZelloTries("lixo")).toEqual({ f: [], z: 0 });
    expect(parseZelloTries(null)).toEqual({ f: [], z: 0 });
    expect(parseZelloTries('{"f":["a"],"z":2}')).toEqual({ f: ["a"], z: 2 });
    expect(nextStalls(2, { done: false, processed: 1, errors: 9 })).toBe(0);
    expect(nextStalls(2, { done: false, processed: 0, errors: 1 })).toBe(3);
    expect(nextStalls(1, { done: false, processed: 0, errors: 0 })).toBe(1);
    expect(nextStalls(1, { done: true, processed: 0, errors: 4 })).toBe(1);
  });
});
