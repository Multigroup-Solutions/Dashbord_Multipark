/**
 * Central Vodafone depois de a ligação antiga sair (dezembro de 2026): o
 * endereço antigo responde "acabou" sem tocar na BD, o código antigo não volta,
 * e as chamadas já registadas continuam a ler-se.
 */
import express from "express";
import { createServer, type Server } from "node:http";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dialNumber, telHref } from "../shared/phone";
import { CENTRAL_RETIRED_PATHS, centralPersonHref, employeeFichaHref, last9, parseContactRef } from "../shared/centralCalls";
import { AUTOMATION_FLAGS } from "../shared/appSettings";
import { registerCentralRetired } from "./centralRetired";

const src = (p: string) => readFileSync(p, "utf8");
const tree = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? tree(p) : [p];
});

describe("o endereço antigo da central", () => {
  let server: Server;
  let app: string;
  beforeAll(async () => {
    const a = express();
    registerCentralRetired(a);
    a.use((_req, res) => { res.status(404).end(); });
    server = createServer(a);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    app = `http://127.0.0.1:${(server.address() as any).port}`;
  });
  afterAll(() => { server.closeAllConnections(); server.close(); });

  it("410 em todos os caminhos e métodos que a consola usava; o recetor novo não é apanhado", async () => {
    const asks: Array<[string, RequestInit]> = [
      ["/api/central/sugar/rest/v10/Contacts/filter", { method: "POST", headers: { "Content-Type": "application/json", "OAuth-Token": "x" }, body: JSON.stringify({ q: "*913225918*" }) }],
      ["/api/central/sugar/rest/v10/oauth2/token", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{ isto não é JSON" }],
      ["/api/central/sugar", {}],
      ["/api/central/ring/stream", {}],
    ];
    for (const [path, init] of asks) {
      const r = await fetch(app + path, init);
      expect(r.status, path).toBe(410);
      expect(r.headers.get("cache-control")).toBe("no-store");
      expect(await r.json()).toMatchObject({ error: "gone" });
    }
    expect(CENTRAL_RETIRED_PATHS).toEqual(["/api/central/sugar", "/api/central/ring"]);
    expect((await fetch(`${app}/api/central/onenet`)).status).toBe(404);
  });

  it("nos dois servidores, antes de ler o corpo", () => {
    for (const f of ["server/_core/api-entry.ts", "server/_core/index.ts"]) {
      const s = src(f);
      expect(s.indexOf("registerCentralRetired(app);"), f).toBeGreaterThan(0);
      expect(s.indexOf("registerCentralRetired(app);"), f).toBeLessThan(s.indexOf("app.use(express.json("));
    }
  });
});

describe("o código antigo saiu", () => {
  it("sem ficheiros, sem interruptores e sem nada a escrever nas tabelas antigas", () => {
    for (const f of ["server/centralSugar.ts", "server/centralRing.ts", "server/centralXsi.ts", "client/src/components/CentralRingManager.tsx", "client/src/components/central/CentralXsiSection.tsx"]) expect(existsSync(f), f).toBe(false);
    expect(AUTOMATION_FLAGS.filter((f) => f.name.startsWith("CENTRAL_")).map((f) => f.name)).toEqual(["CENTRAL_ONENET", "CENTRAL_ONENET_CALLS", "CENTRAL_ONENET_POPUP", "CENTRAL_ONENET_TEAM"]);
    const code = ["server", "shared", "client/src"].flatMap(tree).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$|\.generated\.ts$/.test(f));
    for (const f of code) {
      const s = src(f);
      expect(s, f).not.toMatch(/CENTRAL_SUGAR|CENTRAL_RING|central(Sugar|Ring|Xsi)\b|\/api\/central\/ring\/stream/);
      if (!/migrations[\\/]/.test(f)) expect(s, f).not.toMatch(/(INSERT INTO|UPDATE|DELETE FROM) `?central_(accounts|calls|requests|xsi_config)/);
    }
  });

  it("as tabelas e os dados ficam: as migrações continuam registadas e não apagam nada", () => {
    for (const id of ["0490", "0495", "0500"]) {
      expect(src("server/migrations/index.ts")).toContain(`["${id}", () => import("./migration_${id}")`);
      expect(src(`server/migrations/migration_${id}.ts`)).not.toMatch(/DROP|DELETE/);
    }
  });
});

describe("as chamadas já registadas", () => {
  it("a quem ficou ligada, os 9 dígitos e para onde leva o nome", () => {
    expect(parseContactRef("crm-123")).toEqual({ kind: "crm", id: "123" });
    expect(parseContactRef("ext-410")).toEqual({ kind: "ext", id: "410" });
    for (const x of ["crm-", "foo-1", "", null]) expect(parseContactRef(x)).toBeNull();
    expect(last9("+351 912 345 678")).toBe("912345678");
    expect(last9("410")).toBeNull();
    expect(employeeFichaHref(12)).toBe("/rh?employeeId=12");
    expect(centralPersonHref(12, 3)).toBe("/rh?employeeId=12");
    expect(centralPersonHref(null, 3)).toBe("/rh/utilizadores?userId=3");
    expect(centralPersonHref(undefined, null)).toBeNull();
    expect(centralPersonHref(0, 0)).toBeNull();
  });

  it("a página Central mostra com quem foi e a ficha de quem atendeu; diz que é só histórico", () => {
    const r = src("server/centralRouter.ts");
    expect(r).toContain('if (ctx.user.role !== "super_admin") throw new TRPCError({ code: "FORBIDDEN"');
    expect(r).toContain('kind: "Equipa", href: employeeFichaHref(Number(e.id))');
    expect(r).toContain('else if (p.kind === "ext") out.set(String(r), { name: `Extensão ${p.id}`, kind: "Interna", href: null });');
    expect(r).toContain("ORDER BY x.isActive DESC, x.viaAlias ASC, x.employeeId ASC");
    const page = src("client/src/pages/CentralPage.tsx");
    expect(page).toContain("<Link href={c.userHref}");
    expect(page).toContain("registou chamadas até {CENTRAL_CALLS_UNTIL_LABEL}");
    expect(src("client/src/components/people/PeoplePerformancePanel.tsx")).toContain("As chamadas da central Vodafone só contam até {CENTRAL_CALLS_UNTIL_LABEL}");
  });

  it("as chamadas da central já registadas contam no Desempenho de quem atendeu ou fez — 39g: sem as internas (colegas e extensões)", () => {
    const s = src("server/peoplePerformance.ts");
    expect(s).toContain("const CENTRAL_EXTERNAL_ONLY = sql`(contactRef IS NULL OR (contactRef NOT LIKE 'emp-%' AND contactRef NOT LIKE 'ext-%'))`;");
    expect(s).toContain("src(\"callsAnswered\", \"chamadas da central (atendidas)\", sql`central_calls`, sql`userId`, sql`startedAt`, sql`direction = 'in' AND held = 1 AND ${CENTRAL_EXTERNAL_ONLY}`)");
    // das internas só conta o supervisor a ligar aos extras
    expect(s).toContain("src(\"callsMade\", \"chamadas da central (feitas)\", sql`central_calls`, sql`userId`, sql`startedAt`, sql`direction = 'out' AND (${CENTRAL_EXTERNAL_ONLY} OR ${CENTRAL_SUPERVISOR_TO_EXTRA})`)");
    expect(s).toContain("AND EXISTS (SELECT 1 FROM employees x WHERE x.id = CAST(SUBSTRING(central_calls.contactRef, 5) AS UNSIGNED) AND (x.position = 'extra' OR x.contractType = 'extra'))");
    expect(s).toContain("AND (EXISTS (SELECT 1 FROM users su WHERE su.id = central_calls.userId AND su.role = 'supervisor')");
    expect(s).toContain("OR EXISTS (SELECT 1 FROM employees se WHERE se.userId = central_calls.userId AND se.position = 'supervisor')))");
    expect(s).toContain("registou na dashboard até dezembro de 2026 (Comunicação → Central)");
    expect(s).toContain("Depois disso só contam as do WhatsApp.");
    expect(s).toContain("sem as chamadas internas (colegas e extensões) — das internas só contam as do supervisor a ligar aos extras —");
    // as do WhatsApp continuam iguais
    expect(s).toContain("src(\"callsMade\", \"chamadas feitas\", sql`whatsapp_calls`, sql`startedByUserId`, sql`startedAt`, sql`direction = 'out'`)");
    expect(s).not.toContain("ainda não há ligação");
  });
});

describe("Número para marcar (tel:)", () => {
  it("Portugal sem +351; estrangeiro com 00; extensões como estão", () => {
    expect(dialNumber("+351913225918")).toBe("913225918");
    expect(dialNumber("+351 913 225 918")).toBe("913225918");
    expect(dialNumber("00351913225918")).toBe("913225918");
    expect(dialNumber("913 225 918")).toBe("913225918");
    expect(dialNumber("+351211234567")).toBe("211234567");
    expect(dialNumber("+34612345678")).toBe("0034612345678");
    expect(dialNumber("+44 7700 900123")).toBe("00447700900123");
    expect(dialNumber("410")).toBe("410");
    expect(dialNumber("")).toBe("");
    expect(dialNumber(null)).toBe("");
    expect(telHref("+351935625800")).toBe("tel:935625800");
    expect(telHref("  ")).toBe("");
  });
  it("todos os botões \"Ligar\" usam o telHref (nenhum tel: com o + à mão)", () => {
    const files: string[] = [];
    const walk = (d: string) => {
      for (const f of readdirSync(d)) {
        const p = join(d, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(f)) files.push(p);
      }
    };
    walk("client/src");
    const raw = files.filter((f) => /href=\{`tel:/.test(src(f)));
    expect(raw).toEqual([]);
    for (const f of ["client/src/components/ContactActions.tsx", "client/src/pages/CrmClientPage.tsx", "client/src/pages/ContactsPage.tsx", "client/src/pages/CrmParkPage.tsx"]) {
      expect(src(f)).toContain("href={telHref(");
    }
  });
});
