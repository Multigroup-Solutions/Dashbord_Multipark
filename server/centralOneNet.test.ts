/**
 * Central Vodafone — recetor da "Integração CRM" do portal One Net (fase 1):
 * autentica, guarda tal como chega e mostra ao super admin. Sem rede (só o
 * próprio servidor de teste em 127.0.0.1) e com BD falsa.
 */
import { readFileSync } from "node:fs";
import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  flag: true as boolean | undefined,
  /** Interruptor do registo de chamadas (fase 2) e o que a interpretação faz à BD. */
  callsFlag: undefined as boolean | undefined,
  calls: "ok" as "ok" | "fail" | "hang",
  config: null as { username: string; secretHash: string; updatedAt: string } | null,
  rows: [] as any[],
  logs: [] as any[],
  queries: [] as Array<{ sql: string; params: any[] }>,
  noTable: false,
  failInsert: false,
  hangInsert: false,
  hangState: false,
  failState: false,
  /** Erros das próximas leituras do estado, por ordem. */
  stateErrors: [] as string[],
  /** Segura a resposta da leitura do estado (já com os valores de quando foi pedida). */
  stateGate: null as Promise<void> | null,
  waited: 0,
  insertErrors: [] as string[],
  /** Um INSERT que só responde quando o teste quiser. */
  insertGate: null as Promise<never> | null,
  noDb: false,
  /** Corre entre o ler e o gravar de quem gera uma palavra-passe (outra pessoa a gerar ao mesmo tempo). */
  afterRead: null as null | (() => void),
  getDbCalls: 0,
  migrating: false,
}));
const dialect = new MySqlDialect();
const dbError = (code: string, params: unknown[]) => Object.assign(new Error(`Failed query: ...\nparams: ${params.join(",")}`), { cause: Object.assign(new Error(code), { code }) });

/** A mesma BD falsa para as duas portas: o getDb() (espera pelas migrações) e a ligação partilhada (não espera). */
const fakeDb = {
  execute: async (q: any) => {
    const { sql, params } = dialect.sqlToQuery(q);
    h.queries.push({ sql, params });
    if (h.noTable && /central_onenet/.test(sql)) throw dbError("ER_NO_SUCH_TABLE", params);
    if (/AS flag/.test(sql)) {
      if (h.hangState) return new Promise(() => undefined);
      const code = h.failState ? "PROTOCOL_CONNECTION_LOST" : h.stateErrors.shift();
      if (code) throw dbError(code, params);
      expect(params).toEqual(["flag.CENTRAL_ONENET", "flag.CENTRAL_ONENET_CALLS"]);
      const row = [[{ flag: h.flag ?? null, callsFlag: h.callsFlag ?? null, username: h.config?.username ?? null, secretHash: h.config?.secretHash ?? null, updatedAt: h.config?.updatedAt ?? null }]];
      await h.stateGate;
      return row;
    }
    if (/INSERT INTO central_onenet_events/.test(sql)) {
      if (h.hangInsert) return h.insertGate ?? new Promise(() => undefined);
      if (h.failInsert) throw dbError("ER_CON_COUNT_ERROR", params);
      const code = h.insertErrors.shift();
      if (code) throw dbError(code, params);
      const [at, kind, method, path, paramsJson, client, status, note] = params as any[];
      h.rows.push({ id: h.rows.length + 1, at, kind, method, path, paramsJson, client, status, note });
      return [{ affectedRows: 1, insertId: h.rows.length }];
    }
    if (/INSERT INTO central_onenet_calls/.test(sql)) {
      if (h.calls === "hang") return new Promise(() => undefined);
      if (h.calls === "fail") throw dbError("ER_LOCK_DEADLOCK", params);
      return [{ affectedRows: 1 }];
    }
    if (/INSERT INTO central_onenet_config/.test(sql)) {
      if (h.config) throw dbError("ER_DUP_ENTRY", params);
      h.config = { username: String(params[0]), secretHash: String(params[1]), updatedAt: String(params[3]) };
      return [{ affectedRows: 1 }];
    }
    if (/UPDATE central_onenet_config/.test(sql)) {
      if (!/WHERE id = 1 AND secretHash = \?/.test(sql) || h.config?.secretHash !== params.at(-1)) return [{ affectedRows: 0 }];
      h.config = { username: String(params[0]), secretHash: String(params[1]), updatedAt: String(params[3]) };
      return [{ affectedRows: 1 }];
    }
    if (/AS n24/.test(sql)) {
      const max = (k: string) => h.rows.filter((r) => r.kind === k).map((r) => r.at).sort().at(-1) ?? null;
      return [[{ n24: h.rows.filter((r) => r.kind === "evento" && r.at >= (params[0] as string)).length, lastEventAt: max("evento"), lastTestAt: max("teste") }]];
    }
    if (/SELECT secretHash FROM central_onenet_config/.test(sql)) {
      const rows = h.config ? [{ ...h.config }] : [];
      h.afterRead?.();
      return [rows];
    }
    if (/FROM central_onenet_events ORDER BY id DESC LIMIT 50/.test(sql)) return [[...h.rows].reverse().slice(0, 50)];
    return [[]];
  },
};
vi.mock("./_core/dbPool", async (orig) => ({ ...(await orig<typeof import("./_core/dbPool")>()), sharedDrizzle: () => (h.noDb ? null : fakeDb) }));
vi.mock("./db", async (orig) => ({
  ...(await orig<typeof import("./db")>()),
  logActivity: async (x: any) => { h.logs.push(x); },
  getDb: async () => {
    h.getDbCalls += 1;
    if (h.migrating) return new Promise(() => undefined);
    return h.noDb ? null : fakeDb;
  },
}));

vi.mock("@vercel/functions", async (orig) => ({ ...(await orig<typeof import("@vercel/functions")>()), waitUntil: (p: unknown) => { expect(p).toBeInstanceOf(Promise); h.waited += 1; } }));
vi.mock("./cityAccess", async (orig) => ({
  ...(await orig<typeof import("./cityAccess")>()),
  loadCityAccess: async () => ({ all: true, defaultCityId: null, cityIds: [], projectIds: [], missingCostCenter: false }),
}));

import {
  CENTRAL_ONENET_BASE_PATH, CENTRAL_ONENET_CACHE_S, CENTRAL_ONENET_STALE_MIN, ONENET_LIMITS, agoText, attemptName, attemptPath, authSchemeOf, buildParams, decodeBytes, describeAttempt, fieldRule, looksLikeCredential,
  makeHider, oneNetPortalUrl, oneNetState, parseBasicAuth, parseBody, parsePairs, redactText, shownValue, unusualHeaders,
} from "../shared/centralOneNet";
import { ONENET_ATTEMPTS_MAX, ONENET_ATTEMPTS_PER_IP, ONENET_ATTEMPTS_RESERVED, ONENET_FAIL_MAX, ONENET_RATE_MAX, createCentralOneNetRouter, generateOneNetPassword, hashOneNetPassword, resetOneNetCaches } from "./centralOneNet";
import { registerCentralRetired } from "./centralRetired";
import { resetCentralCalls } from "./centralOneNetCalls";
import { centralRouter } from "./centralRouter";
import { setCachedFeatureOverride } from "./_core/featureFlags";
import { createHash } from "node:crypto";
import { actionAllowed, procedureAllowed } from "./mcpProceduresApi";
import { AUTOMATION_FLAGS } from "../shared/appSettings";

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const USER = "multipark-onenet";
const PASS = "AbcdEFGH1234ijklMNOP5678";
const basic = (u = USER, p = PASS) => `Basic ${Buffer.from(`${u}:${p}`, "utf8").toString("base64")}`;

let server: Server;
let warn: ReturnType<typeof vi.spyOn>;
interface Res { status: number; headers: Record<string, any>; body: string }
/** Pedido cru (http), para o caminho e a query chegarem tal como se escrevem. */
function call(path = "", o: { method?: string; auth?: string | null; headers?: Record<string, string>; body?: string | Buffer; ip?: string; base?: string } = {}): Promise<Res> {
  const { port } = server.address() as AddressInfo;
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { "x-forwarded-for": o.ip ?? "81.90.1.1", "user-agent": "OneNet/1", ...(o.auth === null ? {} : { authorization: o.auth ?? basic() }), ...o.headers };
    const r = httpRequest({ host: "127.0.0.1", port, path: `${o.base ?? CENTRAL_ONENET_BASE_PATH}${path}`, method: o.method ?? "GET", headers }, (res) => {
      const parts: Buffer[] = [];
      res.on("data", (c) => parts.push(c));
      res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(parts).toString("utf8") }));
    });
    r.on("error", reject);
    r.end(o.body);
  });
}
const saved = (i = -1) => { const r = h.rows.at(i)!; return { ...r, params: r.paramsJson ? JSON.parse(r.paramsJson) : null }; };
const stateReads = () => h.queries.filter((q) => /AS flag/.test(q.sql)).length;
/** Espera (com os relógios falsos) até a condição se dar. */
const until = async (ok: () => boolean) => { for (let i = 0; i < 100_000 && !ok(); i++) await new Promise((r) => setImmediate(r)); expect(ok()).toBe(true); };
const later = (ms: number) => {
  const to = Date.now() + ms;
  if (!vi.isFakeTimers()) vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(to);
};
const inserts = () => h.queries.filter((q) => /INSERT INTO central_onenet_events/.test(q.sql)).length;

beforeEach(async () => {
  Object.assign(h, { flag: true, callsFlag: undefined, calls: "ok", config: { username: USER, secretHash: hashOneNetPassword(PASS), updatedAt: "2026-12-15 10:00:00" }, rows: [], logs: [], queries: [], noTable: false, failInsert: false, hangInsert: false, hangState: false, failState: false, stateErrors: [], stateGate: null, waited: 0, insertErrors: [], insertGate: null, noDb: false, afterRead: null, getDbCalls: 0, migrating: false });
  resetOneNetCaches();
  resetCentralCalls();
  warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const app = express();
  app.set("trust proxy", 1);
  // a mesma ordem do api-entry.ts
  app.use(CENTRAL_ONENET_BASE_PATH, createCentralOneNetRouter());
  app.use(express.json());
  registerCentralRetired(app);
  server = createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
});
afterEach(async () => {
  vi.useRealTimers();
  setCachedFeatureOverride("CENTRAL_ONENET", null);
  warn.mockRestore();
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
});

const as = (role: string) => centralRouter.createCaller({ user: { id: 1, role, name: "Jorge", isActive: 1, accessOverrides: {} }, req: { headers: {} }, res: {} } as any);

describe("regras puras", () => {
  it("Basic: certo, com \":\" na palavra-passe, UTF-8 e Latin-1, vazio e mal formado", () => {
    expect(parseBasicAuth(basic("ana", "x"))).toEqual({ username: "ana", password: "x" });
    expect(parseBasicAuth(basic("ana", "a:b:c"))).toEqual({ username: "ana", password: "a:b:c" });
    expect(parseBasicAuth(basic("joão", "ção"))).toEqual({ username: "joão", password: "ção" });
    expect(parseBasicAuth(`basic ${Buffer.from("joão:x", "latin1").toString("base64")}`)).toEqual({ username: "joão", password: "x" });
    expect(parseBasicAuth(`Basic ${Buffer.from("a:").toString("base64")}`)).toEqual({ username: "a", password: "" });
    for (const bad of [undefined, "", "Basic", "Basic ", "Basic ###", "Basic a", `Basic ${Buffer.from("semdoispontos").toString("base64")}`, "Bearer abc", `Digest ${basic()}`]) expect(parseBasicAuth(bad)).toBeNull();
  });

  it("esquema do Authorization: só nomes conhecidos (um valor solto nunca se repete)", () => {
    expect(authSchemeOf('Digest username="x"')).toBe("Digest");
    expect(authSchemeOf("bearer abc")).toBe("Bearer");
    expect(authSchemeOf("AminhaPalavraPasse")).toBe("desconhecido");
    expect(authSchemeOf(undefined)).toBeNull();
  });

  it("recusados (só nomes): chaves com ar de credencial, sem distinguir maiúsculas", () => {
    for (const k of ["user", "USERNAME", "userId", "pass", "Password", "pwd", "PASSWD", "token", "access_token", "Secret", "auth", "Authorization", "authCode", "key", "apiKey", "API-KEY", "login", "palavra-passe", "Utilizador", "credenciais"]) expect(looksLikeCredential(k), k).toBe(true);
    for (const k of ["caller", "callingNumber", "from", "to", "event", "callId", "duration", "keypress", "author", "authority", "passengers", "pinned", "status", "número"]) expect(looksLikeCredential(k), k).toBe(false);
  });

  it("query: repetidos e ordem, acentos (UTF-8 e Latin-1), \"+351\" por codificar, \"%\" solto", () => {
    expect(parsePairs("a=1&a=2&b=&c&d=x=y")).toEqual([["a", "1"], ["a", "2"], ["b", ""], ["c", ""], ["d", "x=y"]]);
    expect(parsePairs("nome=Jo%C3%A3o+Silva&outro=Jo%E3o")).toEqual([["nome", "João Silva"], ["outro", "João"]]);
    expect(parsePairs("n=+351912345678&m=%2B351912345678&p=100%")).toEqual([["n", "+351912345678"], ["m", "+351912345678"], ["p", "100%"]]);
    expect(parsePairs("")).toEqual([]);
  });

  it("avisos que entram: por nome só se esconde o que é mesmo segredo, pelo último pedaço do caminho", () => {
    for (const k of ["password", "Passwd", "PWD", "pass", "userPass", "passcode", "passphrase", "senha", "palavra-passe", "secret", "client_secret", "segredo", "token", "access_token", "authToken", "Authorization", "apiKey", "X-API-KEY", "accessKey", "private_key", "auth.password", "a[token]", "xsi:password", "passwords.password.0", "password.value", "password2", "pw", "userPw", "psw", "jwt", "Cookie", "credentials", "passwordHash", "secretKey", "minhaSenha", "x-auth-key"]) expect(fieldRule(k), k).toBe("hide");
    for (const k of ["user", "userId", "USERNAME", "usr", "login", "utilizador", "user.number", "xsi:userId", "callKey", "userKey", "lineKey", "hash", "callHash", "sessionKey", "digitKey", "compass", "bypass", "auth.userId", "token.callId", "keypress", "signal", "pinned", "callId", "from", "(corpo)", ""]) expect(fieldRule(k), k).toBe("show");
    for (const k of ["key", "KEY", "call.key", "sig", "pin", "xsi:pin"]) expect(fieldRule(k), k).toBe("mask");
    expect(shownValue("key", "callhalf-123456:0")).toBe("[17 car., …56:0]");
    expect(shownValue("pin", "1234")).toBe("[4 car.]"); // os "últimos 4" de um PIN eram o PIN
    expect(shownValue("password", "")).toBe("");
  });

  it("a palavra-passe usada, o Base64 do cabeçalho e os resumos escondem-se por valor, também codificados em URL", () => {
    const hex = (a: string) => createHash(a).update(PASS).digest("hex");
    const b64 = Buffer.from(`${USER}:${PASS}`).toString("base64");
    const hide = makeHider([PASS, b64.replace(/=+$/, ""), hex("md5"), hex("sha1"), hex("sha256")]);
    for (const x of [PASS, PASS.toLowerCase(), `%${PASS.charCodeAt(0).toString(16)}${PASS.slice(1)}`, hex("md5"), hex("sha1").toUpperCase(), hex("sha256")]) expect(hide(`a ${x} b`), x).toBe("a [oculto] b");
    expect(hide(`x=${encodeURIComponent(b64)}`)).not.toContain(b64.slice(4, 20));
    expect(makeHider(["p+/=(.*)ç"])("1 p%2b%2F%3D%28.%2A)%C3%A7 2")).toBe("1 [oculto] 2");
    expect(makeHider(["", "abc"])("abc")).toBe("abc"); // curtos demais: apagavam tudo
  });

  it("redação e tetos: os campos a descobrir ficam à vista, e o corte fica marcado", () => {
    const p = buildParams({ query: [["user", "ana"], ["Pwd", "x"], ["nota", `veio ${PASS} aqui`], ["de", "912"]], headers: [["x-call", "7"]] }, makeHider([PASS]));
    expect(p).toEqual({ query: [["user", "ana"], ["Pwd", "[oculto]"], ["nota", "veio [oculto] aqui"], ["de", "912"]], body: [], headers: [["x-call", "7"]], cut: false });
    const long = buildParams({ query: [["a", "x".repeat(5000)]] });
    expect(long.query[0][1]).toHaveLength(ONENET_LIMITS.value + 1);
    expect(long.cut).toBe(true);
    const many = buildParams({ query: Array.from({ length: 300 }, (_, i) => [`p${i}`, "1"] as [string, string]), body: [["z", "1"]] });
    expect(many.query).toHaveLength(ONENET_LIMITS.params);
    expect(many.body).toHaveLength(0);
    expect(many.cut).toBe(true);
    const total = buildParams({ query: Array.from({ length: 90 }, () => ["a", "y".repeat(900)] as [string, string]) });
    expect(JSON.stringify(total).length).toBeLessThan(ONENET_LIMITS.total + 2000);
    expect(total.cut).toBe(true);
  });

  it("corpo: JSON aberto em caminhos (ids compridos sem perder algarismos), formulário, XML e texto sem credenciais", () => {
    expect(parseBody('{"call":{"from":"912","n":[1,2]},"id":12345678901234567890,"ok":true,"x":null}', "application/json"))
      .toEqual([["call.from", "912"], ["call.n.0", "1"], ["call.n.1", "2"], ["id", "12345678901234567890"], ["ok", "true"], ["x", "null"]]);
    expect(parseBody("a=1&a=2", "application/x-www-form-urlencoded")).toEqual([["a", "1"], ["a", "2"]]);
    expect(parseBody("{estragado", "application/json")).toEqual([["(corpo)", "{estragado"]]);
    expect(parseBody("  ", "text/plain")).toEqual([]);
    const xml = redactText('<Event><userName>ana</userName><number>912</number><a password="abc1" xsi:userId="u1" xsi:token="abc2"/></Event>');
    expect(xml).toBe('<Event><userName>ana</userName><number>912</number><a password=[oculto] xsi:userId="u1" xsi:token=[oculto]/></Event>');
    expect(redactText("de: 912\nAuthorization: Basic QWxhZGRpbjpvcGVu\npassword = s3gr3d0")).toBe("de: 912\nAuthorization: [oculto]\npassword = [oculto]");
    expect(redactText('--x\r\nContent-Disposition: form-data; name="password"\r\n\r\ns3gr3d0\r\n--x--')).not.toContain("s3gr3d0");
  });

  it("XML: CDATA e elementos dentro de um segredo também se escondem; o resto não", () => {
    expect(redactText("<e><password><![CDATA[a</password>b]]></password><de>912</de></e>")).toBe("<e><password>[oculto]</password><de>912</de></e>");
    expect(redactText('<x:password a="1"><v>s3g</v><password>i</password></x:password><xsi:userId>ana</xsi:userId>')).toBe('<x:password a="1">[oculto]</x:password><xsi:userId>ana</xsi:userId>');
    expect(redactText("<password><password>a</password>b</password><n>1</n>")).toBe("<password>[oculto]</password><n>1</n>");
    expect(redactText("<password/><n>1</n><password></password><n>2</n>")).toBe("<password/><n>1</n><password></password><n>2</n>");
    expect(redactText("<b><![CDATA[<user><password>s3g</password><id>7</id></user>]]></b>")).toBe("<b><![CDATA[<user><password>[oculto]</password><id>7</id></user>]]></b>");
    expect(redactText("<n>1</n><password>por fechar <n>2</n>")).toBe("<n>1</n><password>[oculto]");
    expect(redactText("<call.key><![CDATA[callhalf-123456:0]]></call.key><key>callhalf-123456:0</key><key><id>7</id></key>")).toBe("<call.key><![CDATA[callhalf-123456:0]]></call.key><key>[17 car., …56:0]</key><key><id>7</id></key>");
  });

  it("pares nome/valor: conta o que o \"name\" diz", () => {
    expect(redactText('<p><param name="password" value="s3g"/><param value=\'s3g\' name=\'jwt\' /><param name="userId" value="u1"/><field name="password">s3g</field><field name="callKey">k1</field></p>'))
      .toBe('<p><param name="password" value="[oculto]"/><param value="[oculto]" name=\'jwt\' /><param name="userId" value="u1"/><field name="password">[oculto]</field><field name="callKey">k1</field></p>');
    expect(parseBody('{"f":[{"name":"password","value":"s3g"},{"value":{"a":"s3g"},"name":"x-auth-key"},{"name":"userId","value":"u1"}]}', "application/json"))
      .toEqual([["f.0.name", "password"], ["f.0.value", "[oculto]"], ["f.1.value", "[oculto]"], ["f.1.name", "x-auth-key"], ["f.2.name", "userId"], ["f.2.value", "u1"]]);
  });

  it("cabeçalhos: só os fora do habitual; nunca o Authorization, os cookies nem os da plataforma", () => {
    expect(unusualHeaders({ host: "x", authorization: "Basic x", cookie: "a=1", accept: "*/*", "accept-encoding": "gzip", "user-agent": "u", "content-type": "t", "content-length": "1", "x-forwarded-for": "1.1.1.1", "x-real-ip": "1.1.1.1",
      "x-vercel-oidc-token": "segredo", "x-railway-edge": "e", "cf-connecting-ip": "1.1.1.1", "sec-fetch-mode": "cors", traceparent: "t", tracestate: "t", baggage: "b", "x-request-id": "r", "x-amzn-trace-id": "t", "x-envoy-external-address": "1.1.1.1", "x-original-forwarded-for": "1.1.1.1", "client-ip": "1.1.1.1", "x-call-id": "7", soapaction: "notify", "x-nome": Buffer.from("João").toString("latin1"), nada: undefined }))
      .toEqual([["x-call-id", "7"], ["soapaction", "notify"], ["x-nome", "João"]]);
  });

  it("um corpo hostil não prende o servidor", () => {
    const t0 = Date.now();
    const hide = makeHider([PASS, basic().slice(6)]);
    for (const s of ["a".repeat(20_000), 'name="x"'.repeat(2500), "<a".repeat(10_000), "a:".repeat(10_000), "<password>".repeat(2000), "<key>".repeat(4000), `<${"a".repeat(19_999)}`, "<![CDATA[".repeat(2200), "<!--".repeat(5000), `<password ${"<".repeat(19_000)}`, "a.a:".repeat(5000), '<a name="password" '.repeat(1100), '<a name="password" value="x">'.repeat(700), `<a ${' name="x'.repeat(2500)}>`]) redactText(hide(s));
    // nomes enormes: só algarismos, muitos pedaços, muitas maiúsculas, e o mesmo nome comprido repetido em 100 campos
    for (const n of [`${"1".repeat(60_000)}a`, "0.".repeat(30_000), "aB".repeat(30_000), "_".repeat(60_000)]) { fieldRule(n); looksLikeCredential(n); attemptName(n); buildParams({ query: [[n, "1"]], body: parseBody(JSON.stringify({ [n]: Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`k${i}`, 1])) }), "application/json") }, hide); }
    expect(fieldRule(`${"1".repeat(60_000)}.password`)).toBe("hide");
    for (const s of ["A".repeat(64_000), "%41".repeat(21_000), PASS.slice(0, -1).repeat(2700)]) hide(s);
    expect(Date.now() - t0).toBeLessThan(3000);
  });

  it("tentativas: só nomes que não possam ser valores", () => {
    expect(attemptName("caller")).toBe("caller");
    expect(attemptName(PASS)).toBe("[24 car.]");
    expect(attemptName("351912345678")).toBe("[12 car.]");
    expect(attemptName("ana:segredo")).toBe("[11 car.]");
    expect(attemptPath("/")).toBe("/");
    expect(attemptPath(`/eventos/${USER}/${PASS}/912345678`)).toBe("/eventos/[16 car.]/[24 car.]/[9 car.]");
    expect(describeAttempt({ authorization: undefined, headerNames: ["host", "user-agent", "x-vercel-oidc-token", "X-Api-Key"], paramNames: ["pwd", "de"] }))
      .toBe("cabeçalhos com ar de credencial: x-api-key; parâmetros com ar de credencial: pwd");
    expect(describeAttempt({ authorization: undefined, headerNames: [], paramNames: ["de"] })).toBe("sem credenciais");
  });

  it("endereço para o portal, sempre com a porta; estados e \"há X\"", () => {
    expect(oneNetPortalUrl("https://dash.exemplo.pt")).toBe("https://dash.exemplo.pt:443/api/central/onenet");
    expect(oneNetPortalUrl("http://localhost:3000")).toBe("http://localhost:3000/api/central/onenet");
    const now = Date.parse("2026-12-15T12:00:00Z");
    expect(oneNetState({ enabled: false, hasCredential: true, lastEventAt: "2026-12-15T11:00:00Z" }, now)).toBe("off");
    expect(oneNetState({ enabled: true, hasCredential: false, lastEventAt: null }, now)).toBe("no_credential");
    expect(oneNetState({ enabled: true, hasCredential: true, lastEventAt: null }, now)).toBe("waiting");
    expect(oneNetState({ enabled: true, hasCredential: true, lastEventAt: "2026-12-14T12:00:00Z" }, now)).toBe("receiving");
    expect(oneNetState({ enabled: true, hasCredential: true, lastEventAt: "2026-12-14T11:59:59Z" }, now)).toBe("stale");
    expect(agoText("2026-12-15T11:59:48.000Z", now)).toBe("há 12 s");
    expect(agoText("2026-12-15T11:55:00Z", now)).toBe("há 5 min");
    expect(agoText("2026-12-15T09:00:00Z", now)).toBe("há 3 h");
    expect(agoText("2026-12-15T12:00:09Z", now)).toBe("há 0 s");
    expect(decodeBytes(Uint8Array.from([0xe7]))).toBe("ç");
  });

  it("palavra-passe gerada: 24 letras e algarismos, sempre diferente", () => {
    const all = new Set(Array.from({ length: 200 }, generateOneNetPassword));
    expect(all.size).toBe(200);
    for (const p of all) expect(p).toMatch(/^[A-Za-z0-9]{24}$/);
  });
});

describe("recetor: autenticação", () => {
  it("certa → 200 OK em texto, sem cache; guarda o evento com repetidos, acentos e milissegundos", async () => {
    const r = await call("?event=ring&n=1&n=2&nome=Jo%C3%A3o&de=+351912345678");
    expect(r).toMatchObject({ status: 200, body: "OK" });
    expect(r.headers["content-type"]).toContain("text/plain");
    expect(r.headers["cache-control"]).toBe("no-store");
    expect(saved()).toMatchObject({ kind: "evento", method: "GET", path: "/", status: 200, client: "OneNet/1", note: null,
      params: { query: [["event", "ring"], ["n", "1"], ["n", "2"], ["nome", "João"], ["de", "+351912345678"]], body: [], headers: [], cut: false } });
    expect(saved().at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}$/);
  });

  it("sem credenciais, erradas e mal formadas → 401 com o convite Basic; a resposta não diz o que falhou", async () => {
    const none = await call("?de=912345678", { auth: null });
    const badUser = await call("?de=912345678", { auth: basic("outro", PASS) });
    const badPass = await call("?de=912345678", { auth: basic(USER, "errada") });
    const malformed = await call("?de=912345678", { auth: "Basic ###" });
    for (const r of [none, badUser, badPass, malformed]) {
      expect(r.status).toBe(401);
      expect(r.headers["www-authenticate"]).toBe('Basic realm="Multipark"');
      expect(r.body).toBe(none.body);
    }
    expect(h.rows.every((r) => r.kind === "tentativa")).toBe(true);
    // utilizador errado e palavra-passe errada dão a mesma nota (por isso só uma linha)
    expect(h.rows.map((r) => r.note)).toEqual(["sem credenciais", "Basic com credencial errada", "Basic mal formado"]);
  });

  it("palavra-passe com \":\" também entra", async () => {
    h.config = { ...h.config!, secretHash: hashOneNetPassword("a:b:c:d") };
    expect((await call("?x=1", { auth: basic(USER, "a:b:c:d") })).status).toBe(200);
  });

  it("ainda sem credencial gerada → 401, mesmo com utilizador e palavra-passe vazios", async () => {
    h.config = null;
    expect((await call("", { auth: basic() })).status).toBe(401);
    expect((await call("", { auth: basic("", "") })).status).toBe(401);
    expect(h.rows[0].note).toContain("ainda não há palavra-passe gerada");
    expect(h.rows.some((r) => r.kind !== "tentativa")).toBe(false);
  });

  it("outro esquema ou credenciais na query: fica o esquema e os NOMES, nunca os valores", async () => {
    expect((await call("?user=ana&password=s3gr3d0&de=912345678", { auth: null })).status).toBe(401);
    expect((await call("", { auth: 'Digest username="ana", response="abcdef"' })).status).toBe(401);
    expect((await call(`/${PASS}`, { auth: PASS, headers: { "x-api-key": "chave-xyz" } })).status).toBe(401);
    expect((await call("", { method: "POST", auth: null, headers: { "content-type": "application/json" }, body: '{"login":"ana","pwd":"s3gr3d0","numero":"912345678"}' })).status).toBe(401);
    const all = JSON.stringify(h.rows);
    for (const v of ["ana", "s3gr3d0", "912345678", "abcdef", PASS, "chave-xyz"]) expect(all).not.toContain(v);
    expect(h.rows[0].note).toBe("parâmetros com ar de credencial: user, password");
    expect(saved(0).params).toEqual({ names: ["user", "password", "de"] });
    expect(h.rows[1].note).toContain("esquema Digest");
    expect(h.rows[2]).toMatchObject({ path: "/[24 car.]", note: "esquema desconhecido (só se aceita Basic); cabeçalhos com ar de credencial: x-api-key" });
    expect(saved(3).params).toEqual({ names: ["login", "pwd", "numero"] });
  });
});

describe("recetor: o que se aceita", () => {
  it("subcaminhos: na base (com e sem barra) e em qualquer um abaixo; o vizinho não", async () => {
    for (const p of ["?a=1", "/?a=1", "/notify?a=1", "/a/b/912345678?a=1"]) expect((await call(p)).status).toBe(200);
    expect(h.rows.map((r) => r.path)).toEqual(["/", "/", "/notify", "/a/b/912345678"]);
    expect((await call("x?a=1")).status).toBe(404);
  });

  it("teste de ligação: GET ou HEAD sem parâmetros → 200 e fica como teste", async () => {
    expect((await call("")).status).toBe(200);
    expect(saved()).toMatchObject({ kind: "teste", params: null, note: "teste/sem dados" });
    const head = await call("/ping", { method: "HEAD" });
    expect(head).toMatchObject({ status: 200, body: "" });
    expect(saved()).toMatchObject({ kind: "teste", method: "HEAD", path: "/ping" });
    for (const method of ["GET", "HEAD", "POST"]) {
      await call("", { method, headers: { "content-length": "0" } });
      expect(saved()).toMatchObject({ kind: "teste", method, params: null, note: "teste/sem dados" });
    }
    expect((await call("?e=1", { method: "HEAD" })).status).toBe(200);
    expect(saved().kind).toBe("evento");
  });

  it("um If-None-Match não troca o 200 por 304", async () => {
    expect((await call("?a=1", { headers: { "if-none-match": "*" } })).status).toBe(200);
  });

  it("POST: formulário, JSON e XML, com as credenciais de dentro ocultas", async () => {
    await call("?q=1", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "n=1&n=2&token=abc" });
    expect(saved()).toMatchObject({ kind: "evento", client: "OneNet/1 · application/x-www-form-urlencoded", params: { query: [["q", "1"]], body: [["n", "1"], ["n", "2"], ["token", "[oculto]"]] } });
    await call("", { method: "POST", headers: { "content-type": "application/json" }, body: '{"call":{"from":"912"}}' });
    expect(saved().params.body).toEqual([["call.from", "912"]]);
    await call("", { method: "POST", headers: { "content-type": "text/xml; charset=ISO-8859-1" }, body: Buffer.from("<n>João</n><password>xyz9</password>", "latin1") });
    expect(saved().params.body).toEqual([["(corpo)", "<n>João</n><password>[oculto]</password>"]]);
  });

  it("um GET com corpo também se lê, e um corpo que não chega todo não prende o pedido", async () => {
    await call("?q=1", { headers: { "content-type": "application/json", "content-length": "15" }, body: '{"userId":"u1"}' });
    expect(saved()).toMatchObject({ kind: "evento", method: "GET", params: { query: [["q", "1"]], body: [["userId", "u1"]] } });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { port } = server.address() as AddressInfo;
    const p = new Promise<number>((resolve, reject) => {
      const r = httpRequest({ host: "127.0.0.1", port, path: `${CENTRAL_ONENET_BASE_PATH}?id=8`, method: "GET", headers: { authorization: basic(), "content-length": "50" } }, (res) => { resolve(res.statusCode!); r.destroy(); });
      r.on("error", reject);
      r.write("só um bocado");
    });
    await until(() => vi.getTimerCount() > 0);
    for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
    await vi.advanceTimersByTimeAsync(5_001);
    expect(await p).toBe(200);
    expect(saved()).toMatchObject({ kind: "evento", note: "corpo não chegou todo a tempo: não foi guardado", params: { query: [["id", "8"]] } });
  });

  it("cabeçalhos fora do habitual ficam guardados, com a mesma redação; num teste sem dados também", async () => {
    await call("?a=1", { headers: { "x-call-id": "c-9", "x-auth-token": "abc", "x-eco": PASS, cookie: "s=1" } });
    expect(saved().params.headers).toEqual([["x-call-id", "c-9"], ["x-auth-token", "[oculto]"], ["x-eco", "[oculto]"]]);
    await call("", { headers: { "x-call-id": "c-10" } });
    expect(saved()).toMatchObject({ kind: "teste", note: "teste/sem dados (mas com cabeçalhos fora do habitual)", params: { headers: [["x-call-id", "c-10"]] } });
    expect(JSON.stringify(h.rows)).not.toMatch(/81\.90\.1\.1|s=1|Basic /);
  });

  it("corpo acima de 64 KB ou JSON estragado: o aviso não se perde", async () => {
    const big = await call("?id=7", { method: "POST", headers: { "content-type": "text/plain" }, body: "x".repeat(70_000) });
    expect(big.status).toBe(200);
    expect(saved()).toMatchObject({ kind: "evento", note: "corpo acima de 64 KB: não foi guardado", params: { query: [["id", "7"]], body: [] } });
    expect((await call("", { method: "POST", headers: { "content-type": "application/json" }, body: "{mau" })).status).toBe(200);
    expect(saved().params.body).toEqual([["(corpo)", "{mau"]]);
  });

  it("outros métodos → 405 com Allow, nunca como evento", async () => {
    for (const method of ["PUT", "DELETE", "PATCH", "OPTIONS"]) {
      const r = await call("?a=1", { method });
      expect(r.status).toBe(405);
      expect(r.headers.allow).toBe("GET, HEAD, POST");
    }
    expect(h.rows.length).toBeGreaterThan(0);
    expect(h.rows.every((r) => r.kind === "tentativa" && r.status === 405)).toBe(true);
    expect(h.rows[0].note).toBe("método não aceite — credencial certa");
    h.rows = [];
    await call("", { method: "PUT", auth: basic(USER, "errada") });
    await call("", { method: "PUT", auth: null, ip: "10.0.0.9" });
    expect(h.rows.map((r) => r.note)).toEqual(["método não aceite — Basic com credencial errada", "método não aceite — sem credenciais"]);
  });

  it("autenticado: userId, callKey e os outros ficam à vista; os segredos e a palavra-passe certa, em nenhum lado", async () => {
    const md5 = createHash("md5").update(PASS).digest("hex");
    const b64 = basic().slice(6);
    await call(`/%41${PASS.slice(1)}/${encodeURIComponent(b64)}?userId=ana&callKey=k1&user.number=912&Password=s3gr3d0&nota=${PASS}&h=${md5}&b=${encodeURIComponent(b64)}&key=callhalf-123456:0`, { headers: { "user-agent": `OneNet ${PASS}` } });
    expect(JSON.stringify(h.rows)).not.toMatch(new RegExp(`s3gr3d0|${PASS.slice(1)}|${md5}|${b64.slice(0, 20)}`));
    expect(saved().path).toMatch(/^\/\[oculto\]\/\[oculto\](%3D)*$/);
    expect(saved().client).toBe("OneNet [oculto]");
    expect(saved().params.query.slice(0, 6)).toEqual([["userId", "ana"], ["callKey", "k1"], ["user.number", "912"], ["Password", "[oculto]"], ["nota", "[oculto]"], ["h", "[oculto]"]]);
    expect(saved().params.query.at(-1)).toEqual(["key", "[17 car., …56:0]"]);
    await call("", { method: "POST", headers: { "content-type": "text/xml" }, body: `<xsi:userId>ana</xsi:userId><n>${PASS}</n>${"x".repeat(19_950)}${PASS}` });
    expect(saved().params.body[0][1]).toContain("<xsi:userId>ana</xsi:userId><n>[oculto]</n>");
    expect(saved().paramsJson).not.toContain(PASS.slice(0, 6));
  });
});

describe("recetor: interruptor, BD e limites", () => {
  it("desligado (ou nada gravado) → 503 e só fica a marca, sem valores", async () => {
    for (const flag of [false, undefined]) {
      h.flag = flag; h.rows = []; resetOneNetCaches();
      expect((await call("?de=912345678")).status).toBe(503);
      expect(h.rows).toHaveLength(1);
      expect(h.rows[0]).toMatchObject({ kind: "tentativa", status: 503, note: "interruptor desligado — credencial certa", paramsJson: '{"names":["de"]}' });
    }
    for (let i = 0; i < 20; i++) await call("?de=912345678");
    expect(h.rows).toHaveLength(1);
  });

  it("100 eventos iguais seguidos → 100 guardados, com um INSERT cada e o resto em memória", async () => {
    const r = await Promise.all(Array.from({ length: 100 }, () => call("?event=ring&de=912345678")));
    expect(r.every((x) => x.status === 200)).toBe(true);
    expect(h.rows.filter((x) => x.kind === "evento")).toHaveLength(100);
    expect(inserts()).toBe(100);
    expect(h.queries.length - inserts()).toBe(1); // a leitura do acesso, uma vez para todos
  });

  it("sem credenciais: deduplicado, com teto por IP e no total, e sempre 401 (o convite não pode faltar)", async () => {
    for (let i = 0; i < 50; i++) expect((await call("?a=1", { auth: null })).status).toBe(401);
    expect(h.rows).toHaveLength(1);
    const az = "abcdefghijklmnopqrstuvwxyz";
    for (let i = 0; i < 40; i++) await call(`/${az[i % 26]}${az[Math.floor(i / 26)]}`, { auth: null });
    expect(h.rows).toHaveLength(ONENET_ATTEMPTS_PER_IP);
    for (let i = 0; i < 80; i++) await call("", { auth: null, ip: `10.0.0.${i}` });
    expect(h.rows).toHaveLength(ONENET_ATTEMPTS_MAX);
  });

  it("uma rajada de poucos IPs não tapa a 1.ª tentativa de um IP novo", async () => {
    for (let ip = 0; ip < 8; ip++) for (const p of ["a", "b", "c", "d", "e", "f"]) await call(`/${p}`, { auth: null, ip: `10.0.0.${ip}` });
    expect(h.rows.length).toBeLessThan(ONENET_ATTEMPTS_MAX);
    expect(h.rows.length).toBeGreaterThanOrEqual(ONENET_ATTEMPTS_MAX - ONENET_ATTEMPTS_RESERVED);
    await call("/notify", { auth: basic(USER, "mal-copiada"), ip: "81.90.1.1" });
    expect(saved()).toMatchObject({ path: "/notify", note: "Basic com credencial errada" });
  });

  it("autenticado: 1000 num instante passam todos; a partir daí 429, e fica anotado quantos foram", async () => {
    for (let i = 0; i < ONENET_RATE_MAX; i += 100) expect((await Promise.all(Array.from({ length: 100 }, () => call("?a=1")))).every((r) => r.status === 200)).toBe(true);
    expect(h.rows).toHaveLength(ONENET_RATE_MAX);
    const r = await call("?a=1");
    expect(r).toMatchObject({ status: 429, headers: { "retry-after": "10" } });
    expect((await call("?a=1")).status).toBe(429);
    expect((await call("?a=1", { ip: "81.90.1.2" })).status).toBe(200); // o teto é por IP
    expect(saved().note).toBe("antes deste, 2 avisos foram respondidos com erro neste servidor");
    later(10_001);
    expect((await call("?a=1")).status).toBe(200);
    expect(saved().note).toBeNull();
  }, 30_000);

  it("muitas palavras-passe erradas → 429, mas a certa do mesmo IP entra sempre", async () => {
    for (let i = 0; i < ONENET_FAIL_MAX; i++) expect((await call("", { auth: basic(USER, `errada${i}`) })).status).toBe(401);
    const r = await call("", { auth: basic(USER, "errada") });
    expect(r.status).toBe(429);
    expect(r.headers["retry-after"]).toBe("600");
    expect((await call("?a=1")).status).toBe(200);
    expect((await call("?a=1", { auth: null })).status).toBe(401); // quem espera pelo convite também não fica de fora
    expect(h.rows.filter((x) => x.kind === "evento")).toHaveLength(1);
  });

  it("quem bate primeiro sem credenciais e repete com elas não enche a lista de recusados", async () => {
    for (let i = 0; i < 5; i++) { await call(`/e?i=${i}`, { auth: null }); await call(`/e?i=${i}`); }
    expect(h.rows.filter((r) => r.kind === "evento")).toHaveLength(5);
    // a 1.ª de todas, e depois só uma por IP em cada 10 min (com outro texto, e fora do teto dos estranhos)
    expect(h.rows.filter((r) => r.kind === "tentativa").map((r) => r.note)).toEqual(["sem credenciais", "sem credenciais, depois de já ter entrado"]);
    later(9 * 60_000);
    await call("/outro", { auth: null });
    expect(h.rows).toHaveLength(7);
    await call("/e?i=9");
    later(2 * 60_000);
    await call("/outro", { auth: null });
    expect(saved()).toMatchObject({ path: "/outro", note: "sem credenciais, depois de já ter entrado" });
    vi.useRealTimers(); resetOneNetCaches(); h.rows = [];
    for (let i = 0; i < ONENET_ATTEMPTS_MAX; i++) await call("", { auth: null, ip: `10.0.0.${i}` });
    await call("?a=1"); await call("", { auth: null });
    expect(saved().note).toBe("sem credenciais, depois de já ter entrado"); // mesmo com o teto dos estranhos cheio
  });

  it("INSERT falhado → 503 (nunca 200), e a consola só leva o código", async () => {
    h.failInsert = true;
    expect((await call("?de=912345678")).status).toBe(503);
    expect(h.rows).toHaveLength(0);
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toContain("ER_CON_COUNT_ERROR");
    expect(logged).not.toMatch(/912345678|Basic|params/);
    expect(inserts()).toBe(2); // uma única repetição
    expect((await as("super_admin").onenetStatus()).lostHere).toBe(1);
    expect((await call("?de=912345678")).status).toBe(503);
    h.failInsert = false;
    expect((await call("?de=912345678")).status).toBe(200);
    expect(saved().note).toBe("antes deste, 2 avisos foram respondidos com erro neste servidor");
    expect((await as("super_admin").onenetStatus()).lostHere).toBe(0);
  });

  it("repete o INSERT uma vez só quando a ligação nem chegou a abrir; se a dúvida existe, não repete", async () => {
    h.insertErrors = ["ECONNREFUSED"];
    expect((await call("?a=1")).status).toBe(200);
    expect(inserts()).toBe(2);
    expect(h.rows).toHaveLength(1);
    for (const code of ["PROTOCOL_CONNECTION_LOST", "ECONNRESET", "ETIMEDOUT", "ER_LOCK_DEADLOCK"]) {
      h.queries = []; h.insertErrors = [code];
      expect((await call("?a=1")).status).toBe(503);
      expect(inserts(), code).toBe(1);
    }
  });

  it("INSERT pendurado → 503 ao fim do prazo, não fica à espera do limite da Vercel", async () => {
    await call("?a=0");
    h.hangInsert = true;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const p = call("?a=1");
    await until(() => inserts() === 2);
    let refuse: (e: unknown) => void = () => undefined;
    h.insertGate = new Promise((_r, reject) => { refuse = reject; });
    const p2 = call("?a=2");
    await until(() => inserts() === 3);
    await vi.advanceTimersByTimeAsync(10_001);
    expect((await p).status).toBe(503);
    expect((await p2).status).toBe(503);
    // a ligação só é recusada depois do 503: já não repete (o portal pode repetir, e ficavam dois)
    h.hangInsert = false;
    refuse(dbError("ER_CON_COUNT_ERROR", []));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(inserts()).toBe(3);
    expect(h.rows).toHaveLength(1);
  });

  it("tabela ainda sem existir, ou sem BD → 503; e não volta à BD a cada pedido", async () => {
    h.noTable = true;
    const r = await Promise.all(Array.from({ length: 10 }, () => call("?a=1")));
    expect(r.every((x) => x.status === 503)).toBe(true);
    expect(h.queries).toHaveLength(1);
    expect((await call("?a=1")).status).toBe(503); // logo a seguir ainda vale o erro em memória
    expect(h.queries).toHaveLength(1);
    later(2_001);
    expect((await call("?a=1")).status).toBe(503); // 2 s depois volta a tentar
    expect(h.queries).toHaveLength(2);
    h.noTable = false;
    later(2_001);
    expect((await call("?a=1")).status).toBe(200);
    vi.useRealTimers();
    h.noDb = true; resetOneNetCaches();
    expect((await call("?a=1")).status).toBe(503);
    expect((await call("?a=1", { auth: null })).status).toBe(503);
  });

  it("arranque a frio: não espera pelas migrações, só as põe a andar", async () => {
    h.migrating = true;
    expect((await call("?a=1")).status).toBe(200);
    expect(h.getDbCalls).toBe(1);
    expect(h.waited).toBe(1); // na Vercel, a função fica viva até elas acabarem
    expect(stateReads()).toBe(1);
  });

  it("leitura do estado pendurada → 503 ao fim de 4 s, e não fica presa para os seguintes", async () => {
    h.hangState = true;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const p = Promise.all([call("?a=1"), call("?a=2")]);
    await until(() => stateReads() === 1 && vi.getTimerCount() > 0);
    for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
    await vi.advanceTimersByTimeAsync(4_001);
    expect((await p).map((r) => r.status)).toEqual([503, 503]);
    h.hangState = false;
    await vi.advanceTimersByTimeAsync(2_001);
    expect((await call("?a=1")).status).toBe(200);
  });

  it("BD a falhar: vale o último estado lido, até 5 min; nunca o de antes de se trocar a palavra-passe aqui", async () => {
    expect((await call("?a=1")).status).toBe(200);
    h.failState = true;
    later(CENTRAL_ONENET_CACHE_S * 1000 + 1);
    expect((await call("?a=1")).status).toBe(200);
    expect((await call("?a=1", { auth: basic(USER, "errada") })).status).toBe(401);
    expect(stateReads()).toBe(3); // a boa, e a que falhou com a repetição
    later(CENTRAL_ONENET_STALE_MIN * 60_000);
    expect((await call("?a=1")).status).toBe(503);
    vi.useRealTimers(); h.failState = false; resetOneNetCaches();
    expect((await call("?a=1")).status).toBe(200);
    await as("super_admin").onenetGenerate({ replace: true });
    h.failState = true;
    expect((await call("?a=1")).status).toBe(503);
  });

  it("arranque com a BD a falhar um instante: repete a leitura uma vez; se não der, conta à parte os que traziam palavra-passe", async () => {
    h.stateErrors = ["ER_CON_COUNT_ERROR"];
    expect((await call("?a=1")).status).toBe(200);
    expect(stateReads()).toBe(2);
    resetOneNetCaches(); h.rows = []; h.queries = [];
    h.stateErrors = ["ECONNRESET", "PROTOCOL_CONNECTION_LOST", "ECONNRESET"];
    expect((await Promise.all([call("?a=1"), call("?a=2", { auth: basic(USER, "errada") }), call("?a=3", { auth: null })])).map((r) => r.status)).toEqual([503, 503, 503]);
    expect(stateReads()).toBe(2);
    h.stateErrors = [];
    expect(await as("super_admin").onenetStatus()).toMatchObject({ lostHere: 0, unsureHere: 2 });
    later(2_001);
    expect((await call("?a=1")).status).toBe(200);
    expect(saved().note).toBe("antes deste, 2 pedidos com palavra-passe foram respondidos com 503 sem se saber se ela estava certa");
    expect((await as("super_admin").onenetStatus()).unsureHere).toBe(0);
  });

  it("uma leitura antiga que acaba depois de se trocar a palavra-passe não a volta a pôr a valer", async () => {
    let release: () => void = () => undefined;
    h.stateGate = new Promise((r) => { release = r; });
    const p = call("?a=1");
    await until(() => stateReads() === 1);
    await as("super_admin").onenetGenerate({ replace: true });
    release();
    expect((await p).status).toBe(200); // este já ia a meio
    h.stateGate = null;
    h.failState = true;
    expect((await call("?a=1")).status).toBe(503); // sem BD não há "último estado" com a antiga
  });

  it("prazo do pedido inteiro: estado, corpo e INSERT lentos não passam de 12 s", async () => {
    let release: () => void = () => undefined;
    h.stateGate = new Promise((r) => { release = r; });
    h.hangInsert = true;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const settle = async () => { for (let i = 0; i < 100; i++) await new Promise((r) => setImmediate(r)); };
    let status = 0;
    const { port } = server.address() as AddressInfo;
    const r = httpRequest({ host: "127.0.0.1", port, path: CENTRAL_ONENET_BASE_PATH, method: "POST", headers: { authorization: basic(), "content-length": "50" } }, (res) => { status = res.statusCode!; r.destroy(); });
    r.on("error", () => undefined);
    r.write("só um bocado");
    await until(() => stateReads() === 1);
    await vi.advanceTimersByTimeAsync(3_900);
    release();
    await settle();
    await vi.advanceTimersByTimeAsync(5_000);
    await until(() => inserts() === 1);
    await vi.advanceTimersByTimeAsync(3_000);
    await settle();
    expect(status).toBe(0); // 11,9 s
    await vi.advanceTimersByTimeAsync(101);
    await until(() => status > 0);
    expect(status).toBe(503);
  });

  it("ligar o interruptor noutra instância vale ao fim do tempo em memória", async () => {
    h.flag = false;
    expect((await call("?a=1")).status).toBe(503);
    h.flag = true;
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + CENTRAL_ONENET_CACHE_S * 1000 + 1 });
    expect((await call("?a=1")).status).toBe(200);
  });
});

describe("recetor: passar os avisos a chamadas (fase 2)", () => {
  const ring = "?sessionId=abc&target=510&remote=%20351910000000&event=IncomingCall";
  const interpreted = () => h.queries.filter((q) => /central_onenet_calls|central_numbers|interpretedAt/.test(q.sql)).length;
  const settle = () => new Promise((r) => setTimeout(r, 20));

  it("registo desligado (ou nada gravado): as mesmas consultas de sempre", async () => {
    for (const off of [undefined, false]) {
      h.callsFlag = off; resetOneNetCaches(); h.queries = [];
      expect(await call(ring)).toMatchObject({ status: 200, body: "OK" });
      await settle();
      expect(h.queries.map((q) => q.sql.slice(0, 35))).toEqual([expect.stringContaining("SELECT"), expect.stringContaining("INSERT INTO central_onenet_events")]);
    }
  });

  it("ligado: o aviso cru fica primeiro e a chamada vem depois, com o número completo; um teste não dá chamada", async () => {
    h.callsFlag = true;
    expect(await call(ring)).toMatchObject({ status: 200, body: "OK" });
    await settle();
    expect(saved().params.query).toContainEqual(["remote", " 351910000000"]);
    const order = h.queries.map((q) => q.sql);
    const raw = order.findIndex((s) => /INSERT INTO central_onenet_events/.test(s));
    const made = order.findIndex((s) => /INSERT INTO central_onenet_calls/.test(s));
    expect(made).toBeGreaterThan(raw);
    expect(h.queries[made].params).toEqual(expect.arrayContaining(["abc", "510", " 351910000000", "+351910000000", "in"]));
    h.queries = [];
    expect((await call("")).status).toBe(200);
    await settle();
    expect(interpreted()).toBe(0);
  });

  it("a interpretação a falhar ou presa não muda o 200 nem atrasa, e a consola só leva o código", async () => {
    h.callsFlag = true;
    for (const bad of ["fail", "hang"] as const) {
      h.calls = bad;
      const before = Date.now();
      expect(await call(ring)).toMatchObject({ status: 200, body: "OK" });
      expect(Date.now() - before).toBeLessThan(1_000);
      await settle();
      // um bloqueio é repetido 2 vezes, depois do 200, antes de se queixar na consola
      await vi.waitFor(() => expect(JSON.stringify(warn.mock.calls)).toContain("ER_LOCK_DEADLOCK"));
    }
    expect(JSON.stringify(warn.mock.calls)).not.toContain("351910000000");
    expect(h.rows).toHaveLength(2);
  });
});

describe("ecrã e permissões", () => {
  it("só o super admin vê e gera", async () => {
    for (const role of ["admin", "backoffice", "supervisor", "user"]) {
      await expect(as(role).onenetStatus()).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(as(role).onenetGenerate({ replace: true })).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    await expect(centralRouter.createCaller({ user: null, req: { headers: {} }, res: {} } as any).onenetStatus()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(h.config!.secretHash).toBe(hashOneNetPassword(PASS));
  });

  it("gerar: devolve uma vez, guarda só o hash, o registo e o estado não a levam, e a seguir entra", async () => {
    h.config = null;
    setCachedFeatureOverride("CENTRAL_ONENET", false); // o ecrã não usa a cache geral: lê como o recetor
    expect(await as("super_admin").onenetStatus()).toMatchObject({ enabled: true, hasCredential: false, username: USER, basePath: CENTRAL_ONENET_BASE_PATH, cacheSeconds: CENTRAL_ONENET_CACHE_S, rows: [] });
    const r = await as("super_admin").onenetGenerate({});
    expect(r.username).toBe(USER);
    expect(r.password).toMatch(/^[A-Za-z0-9]{24}$/);
    expect(h.config!.secretHash).toBe(hashOneNetPassword(r.password));
    expect((await call("?a=1", { auth: basic(r.username, r.password) })).status).toBe(200);
    const status = await as("super_admin").onenetStatus();
    for (const s of [r.password, h.config!.secretHash]) {
      expect(JSON.stringify(status)).not.toContain(s);
      expect(JSON.stringify(h.logs)).not.toContain(s);
    }
    expect(JSON.stringify(h.queries.map((q) => q.params))).not.toContain(r.password);
    expect(h.logs).toHaveLength(1);
    expect(h.logs[0]).toMatchObject({ action: "create", entity: "central_onenet" });
    expect(status).toMatchObject({ hasCredential: true, events24h: 1 });
  });

  it("duas pessoas a gerar ao mesmo tempo: só uma palavra-passe vale, e quem perdeu fica a saber", async () => {
    const other = hashOneNetPassword("a-da-outra-pessoa");
    h.afterRead = () => { h.config = { username: USER, secretHash: other, updatedAt: "2026-12-15 10:00:01" }; };
    for (const had of [false, true]) {
      h.config = had ? { username: USER, secretHash: hashOneNetPassword(PASS), updatedAt: "2026-12-15 10:00:00" } : null;
      await expect(as("super_admin").onenetGenerate({ replace: had })).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("ao mesmo tempo") });
      expect(h.config!.secretHash).toBe(other);
    }
    expect(h.logs).toHaveLength(0);
    // o INSERT da 1.ª nunca passa por cima de uma que já exista
    expect(h.queries.filter((q) => /INSERT INTO central_onenet_config/.test(q.sql)).every((q) => !/ON DUPLICATE|IGNORE|REPLACE/i.test(q.sql))).toBe(true);
  });

  it("substituir pede confirmação; a antiga deixa de valer já aqui e, noutra instância, ao fim do tempo em memória", async () => {
    expect((await call("?a=1")).status).toBe(200);
    await expect(as("super_admin").onenetGenerate({})).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await call("?a=1")).status).toBe(200);
    const r = await as("super_admin").onenetGenerate({ replace: true });
    expect((await call("?a=1")).status).toBe(401);
    expect((await call("?a=1", { auth: basic(USER, r.password) })).status).toBe(200);
    // outra instância: a BD muda sem esta memória saber
    h.config = { ...h.config!, secretHash: hashOneNetPassword("Nova") };
    expect((await call("?a=1", { auth: basic(USER, r.password) })).status).toBe(200);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + CENTRAL_ONENET_CACHE_S * 1000 + 1 });
    expect((await call("?a=1", { auth: basic(USER, r.password) })).status).toBe(401);
  });

  it("o estado traz os últimos pedidos legíveis; testes não contam como eventos", async () => {
    await call("");
    await call("?de=912&de=913");
    await call("?x=1", { auth: null, ip: "9.9.9.9" });
    const s = await as("super_admin").onenetStatus();
    expect(s.events24h).toBe(1);
    expect(s.rows.map((r) => r.kind)).toEqual(["tentativa", "evento", "teste"]);
    expect(s.rows[1]).toMatchObject({ query: [["de", "912"], ["de", "913"]], body: [], names: [], cut: false });
    expect(s.rows[0].names).toEqual(["x"]);
    expect(s.lastEventAt).toMatch(/T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(s.lastTestAt).not.toBeNull();
  });

  it("sem a tabela, o ecrã e o gerar dizem porquê, sem SQL nem o hash", async () => {
    h.noTable = true;
    await expect(as("super_admin").onenetStatus()).rejects.toThrow("migração 0955 por aplicar");
    await expect(as("super_admin").onenetGenerate({})).rejects.toThrow(/^Não deu para gerar a palavra-passe\. As tabelas.*0955/);
  });

  it("o MCP pessoal não chega lá: nem ler o estado, nem gerar", () => {
    expect(procedureAllowed("central.onenetStatus", "query")).toMatchObject({ ok: false, status: 403 });
    expect(procedureAllowed("central.onenetGenerate", "mutation").ok).toBe(false);
    expect(actionAllowed("central.onenetGenerate", "mutation", true)).toMatchObject({ ok: false, status: 403 });
    expect(procedureAllowed("central.status", "query").ok).toBe(true); // o que já havia fica igual
  });
});

describe("ligações no resto da dashboard", () => {
  it("montado nos dois servidores antes do express.json (o corpo lê-se como veio)", () => {
    for (const f of ["server/_core/api-entry.ts", "server/_core/index.ts"]) {
      const s = src(f);
      const at = s.indexOf("app.use(CENTRAL_ONENET_BASE_PATH, createCentralOneNetRouter());");
      expect(at).toBeGreaterThan(0);
      expect(at).toBeLessThan(s.indexOf('app.use(express.json({ limit: "50mb" }))'));
    }
  });

  it("interruptor desligado por omissão e só do super admin; migração que só acrescenta; nada em central_calls", () => {
    expect(AUTOMATION_FLAGS.find((f) => f.name === "CENTRAL_ONENET")).toMatchObject({ defaultEnabled: false, superAdminOnly: true });
    const m = src("server/migrations/migration_0955.ts");
    for (const t of ["central_onenet_config", "central_onenet_events"]) {
      expect(m).toContain(`CREATE TABLE IF NOT EXISTS \\\`${t}\\\``);
      expect(src("drizzle/schema.ts")).toContain(`mysqlTable("${t}"`);
    }
    expect(m).not.toMatch(/DROP|DELETE|ALTER/);
    expect(src("server/migrations/index.ts")).toContain('["0955", () => import("./migration_0955")');
    const s = src("server/centralOneNet.ts");
    expect(s).not.toMatch(/(INTO|UPDATE|FROM) central_(calls|requests|accounts)/);
    expect(s).not.toMatch(/DELETE FROM/);
  });

  it("a ajuda diz o mesmo tempo que o código; a secção está no cartão e só se atualiza à vista", () => {
    expect(src("docs/ajuda/integracoes.md")).toContain(`a antiga deixa de funcionar ao fim de ${CENTRAL_ONENET_CACHE_S} segundos`);
    expect(src("docs/ajuda/integracoes.md")).toContain(`até ${CENTRAL_ONENET_STALE_MIN} minutos`);
    const card = src("client/src/components/central/CentralVodafoneCard.tsx");
    expect(card).toContain("<CentralOneNetSection />");
    const ui = src("client/src/components/central/CentralOneNetSection.tsx");
    expect(ui).toContain("refetchInterval: view.on ? 10_000 : false");
    expect(ui).toContain("<QueryErrorNote");
  });

  it("o endereço antigo (/api/central/sugar) não passa por aqui: responde \"acabou\" sem tocar na BD", async () => {
    const r = await call("/rest/v10/ping", { base: "/api/central/sugar", auth: null });
    expect(r.status).toBe(410);
    expect(r.headers["www-authenticate"]).toBeUndefined();
    expect(h.rows).toHaveLength(0);
    expect(h.queries).toHaveLength(0);
  });
});
