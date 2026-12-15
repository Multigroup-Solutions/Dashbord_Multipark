/**
 * getDb com a BD cheia (dez 2026): as migrações do arranque param à 1.ª recusa,
 * os pedidos seguem, e só se volta a tentar passados 15 s. Sem BD real.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ runs: 0, done: false as boolean | Promise<boolean>, db: { fake: true } }));
vi.mock("./_core/dbPool", async (orig) => ({ ...(await orig<object>()), sharedDrizzle: () => h.db }));
vi.mock("./migrations/index", async (orig) => ({ ...(await orig<object>()), ensureRecentSchema: async () => { h.runs++; return h.done; } }));

beforeEach(() => { vi.resetModules(); vi.stubEnv("DATABASE_URL", "mysql://x"); h.runs = 0; h.done = false; });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

it("recusada: não repete a cada pedido; tenta outra vez aos 15 s; depois de aplicada não volta", async () => {
  const { getDb } = await import("./db");
  vi.useFakeTimers({ toFake: ["Date"], now: 1_000_000 });
  for (let i = 0; i < 20; i++) expect(await getDb()).toBe(h.db);
  expect(h.runs).toBe(1);
  vi.setSystemTime(1_000_000 + 14_999);
  await getDb();
  expect(h.runs).toBe(1);
  vi.setSystemTime(1_000_000 + 15_000);
  h.done = true;
  await getDb();
  expect(h.runs).toBe(2);
  vi.setSystemTime(1_000_000 + 600_000);
  for (let i = 0; i < 5; i++) await getDb();
  expect(h.runs).toBe(2);
}, 60_000);

it("pedidos ao mesmo tempo partilham a mesma tentativa", async () => {
  let release!: (v: boolean) => void;
  h.done = new Promise<boolean>((r) => { release = r; });
  const { getDb } = await import("./db");
  const all = Promise.all(Array.from({ length: 30 }, () => getDb()));
  release(false);
  expect((await all).every((d) => (d as unknown) === h.db)).toBe(true);
  expect(h.runs).toBe(1);
}, 60_000);
