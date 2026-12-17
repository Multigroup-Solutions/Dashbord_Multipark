/**
 * Lote 45d (Jorge, 7 out 2026): na Comunicação, Drive (abre o Google Drive
 * num separador), Central ("cada um vê as SUAS chamadas, nós vemos todas") e
 * Tarefas.
 */
import { readFileSync } from "node:fs";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { describe, expect, it, vi } from "vitest";
import { can, grantFor, ROLES } from "../shared/access";
import { CENTRAL_CALL_MONTHS, formatCallDuration } from "../shared/centralCalls";

const src = (p: string) => readFileSync(p, "utf8");

describe("Menu da Comunicação", () => {
  it("ordem: Caixas de email → O meu email → Drive → WhatsApp → Central → Calendário → Tarefas", () => {
    const layout = src("client/src/components/DashboardLayout.tsx");
    const group = layout.slice(layout.indexOf('label: "Comunicação"'), layout.indexOf('label: "Sistema"'));
    const order = ["Caixas de email", "O meu email", "Drive", "WhatsApp", "Central", "Calendário", "Tarefas"].map((l) => group.indexOf(`label: "${l}"`));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // As Tarefas continuam também nas Operações.
    expect(layout.match(/label: "Tarefas", path: "\/tarefas"/g)).toHaveLength(2);
  });
  it("Drive abre o Google Drive num separador novo (menu e página dos módulos)", () => {
    const layout = src("client/src/components/DashboardLayout.tsx");
    expect(layout).toContain('{ icon: HardDrive, label: "Drive", path: "/drive", anyOf: ["ficha"], external: GOOGLE_DRIVE_URL }');
    expect(layout).toContain('window.open(item.external, "_blank", "noopener,noreferrer");');
    expect(layout).toContain("onClick={() => openMenuItem(item, navigate)}");
    expect(src("client/src/pages/ModulesPage.tsx")).toContain("onClick={() => openMenuItem(m, navigate)}");
    expect(src("client/src/App.tsx")).toContain('<Route path="/drive">');
  });
});

describe("Central: quem vê o quê", () => {
  it("cada um as suas (team leader até back office); admin e super admin todas; condutores e extras nada", () => {
    for (const r of ["team_leader", "supervisor", "frontoffice", "backoffice"] as const) expect(grantFor(r as any, "central").access).toBe("own");
    for (const r of ["admin", "super_admin"] as const) expect(grantFor(r as any, "central").access).toBe("national");
    for (const r of ["user", "extra", "condutor"] as const) expect(can(r, "central", "view")).toBe(false);
    // editar = marcar uma perdida como tratada (fase 2 da central); nada mais
    expect(ROLES.filter((r) => can(r, "central", "edit"))).toEqual(["team_leader", "supervisor", "frontoffice", "backoffice", "admin", "super_admin"]);
    expect(ROLES.filter((r) => can(r, "central", "export") || can(r, "central", "manage"))).toEqual([]);
  });
  it("o servidor filtra pela própria pessoa quando o alcance não é nacional; só lê", () => {
    const r = src("server/centralRouter.ts");
    const body = r.slice(r.indexOf("myCalls: protectedProcedure"), r.indexOf("setup: protectedProcedure"));
    expect(body).toContain('const seesAll = requireAccess(ctx.user, "central", "view", { allowOwn: true }) === "national";');
    expect(body).toContain("const who = seesAll ? (input.userId ?? null) : ctx.user.id;");
    expect(body).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/);
  });
});

describe("Central: as minhas chamadas (servidor)", () => {
  const h = vi.hoisted(() => ({ queries: [] as string[], params: [] as unknown[][] }));
  vi.mock("./cityAccess", async (original) => ({
    ...(await original<object>()),
    loadCityAccess: async () => ({ all: true, defaultCityId: null, cityName: null, cityIds: [], projectIds: [], missingCostCenter: false }),
  }));
  vi.mock("./db", async (original) => ({
    ...(await original<object>()),
    getDb: async () => ({
      execute: async (q: any) => {
        const s = new MySqlDialect().sqlToQuery(q).sql;
        h.queries.push(s); h.params.push(new MySqlDialect().sqlToQuery(q).params);
        if (s.includes("AS nIn")) return [[{ nIn: "812", nOut: "90", durationS: "7200" }]];
        if (s.includes("FROM central_calls")) return [[{ id: 1, userId: 9, direction: "in", held: 0, startedAt: "2026-10-07 10:00:00", durationS: 120, phone: "+351913225918", contactRef: "tel-351913225918", userName: "Ana" }]];
        if (s.includes("FROM central_accounts a LEFT JOIN")) return [[{ userId: 9, name: "Ana" }]];
        return [[]];
      },
    }),
    getUserModuleOverrides: async () => ({}),
  }));

  it("supervisor: só as suas, sem lista de pessoas", { timeout: 30_000 }, async () => {
    const { appRouter } = await import("./routers");
    h.queries.length = 0; h.params.length = 0;
    const r = await appRouter.createCaller({ user: { id: 9, role: "supervisor" }, req: { headers: {} }, res: {} } as any).central.myCalls({ userId: 5 });
    expect(r.seesAll).toBe(false);
    expect(r.people).toEqual([]);
    expect(r.calls[0]).toMatchObject({ direction: "in", durationS: 120, startedAt: "2026-10-07T10:00:00Z", contact: { kind: "Sem ficha" } });
    // a lista E os totais: só as da própria pessoa, mesmo que peça as de outra
    const at = h.queries.map((x, i) => (x.includes("FROM central_calls") ? i : -1)).filter((i) => i >= 0);
    expect(at).toHaveLength(2);
    for (const i of at) { expect(h.queries[i]).toContain("AND c.userId = ?"); expect(h.params[i]).toEqual([9]); }
  });

  it("super admin: todas, com a lista de pessoas; condutor recusado", async () => {
    const { appRouter } = await import("./routers");
    h.queries.length = 0;
    const r = await appRouter.createCaller({ user: { id: 1, role: "super_admin" }, req: { headers: {} }, res: {} } as any).central.myCalls({ month: "2026-10" });
    // os totais contam tudo, não só as linhas da lista
    expect(r.totals).toEqual({ in: 812, out: 90, durationS: 7200 });
    expect(r.seesAll).toBe(true);
    expect(r.people).toEqual([{ userId: 9, name: "Ana" }]);
    expect(h.queries.find((q) => q.includes("FROM central_calls"))).not.toContain("c.userId = ?");
    await expect(appRouter.createCaller({ user: { id: 5, role: "condutor" }, req: { headers: {} }, res: {} } as any).central.myCalls({})).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("sem mês lê tudo, seja qual for o dia de hoje; com mês, o mês de Lisboa; a página filtra por meses fixos", async () => {
    const { appRouter } = await import("./routers");
    const caller = appRouter.createCaller({ user: { id: 1, role: "super_admin" }, req: { headers: {} }, res: {} } as any);
    h.queries.length = 0; h.params.length = 0;
    await caller.central.myCalls({});
    for (const q of h.queries.filter((x) => x.includes("FROM central_calls"))) expect(q).not.toContain("c.startedAt >=");
    h.queries.length = 0; h.params.length = 0;
    await caller.central.myCalls({ month: "2026-10" });
    const at = h.queries.map((x, i) => (x.includes("FROM central_calls") ? i : -1)).filter((i) => i >= 0);
    expect(at).toHaveLength(2); // a lista e os totais, com o mesmo filtro
    for (const i of at) {
      expect(h.params[i]).toEqual(["2026-09-30 23:00:00", "2026-11-01 00:00:00"]);
      expect(h.queries[i]).toContain("c.startedAt >= ? AND c.startedAt < ?");
    }
    await expect(caller.central.myCalls({ month: "2027-01" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    CENTRAL_CALL_MONTHS.slice(1).forEach((m, i) => expect(m.from).toBe(CENTRAL_CALL_MONTHS[i].to));
    expect(src("client/src/pages/CentralPage.tsx")).toContain("useState<string | null>(null)");
  });
});

describe("Central: duração", () => {
  it("a consola só manda minutos", () => {
    expect(formatCallDuration(null)).toBe("—");
    expect(formatCallDuration(30)).toBe("menos de 1 min");
    expect(formatCallDuration(180)).toBe("3 min");
    expect(formatCallDuration(3900)).toBe("1 h 05 min");
  });
});
