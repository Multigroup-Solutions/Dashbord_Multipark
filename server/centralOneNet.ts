/**
 * Central Vodafone — recetor da "Integração CRM" do portal One Net, fase 1
 * (observação). O portal manda avisos das chamadas de todos os números da
 * empresa; não se sabe com que campos, por isso aqui só se autentica, guarda o
 * que chega tal como chega e mostra ao super admin (Integrações → Central
 * Vodafone). Não interpreta nada, não escreve em `central_calls` e não mexe no
 * toque. Regras puras em shared/centralOneNet.ts.
 *
 *  - HTTP Basic com um único acesso gerado por nós (só o hash fica guardado).
 *  - GET, HEAD e POST, na base e em qualquer subcaminho. Outros métodos: 405.
 *  - Interruptor CENTRAL_ONENET (desligado → 503 e só fica a marca da tentativa).
 *  - A credencial é verificada ANTES de qualquer limite: um bloqueio por
 *    tentativas falhadas nunca deixa de fora um aviso com a credencial certa.
 *  - Um pedido SEM credenciais leva sempre 401 com o convite "Basic" (há
 *    sistemas que só mandam a palavra-passe depois de o receberem): responder
 *    429 aí fazia perder os avisos.
 *  - Interruptor e acesso em memória (6 nov 2026: a consola esgotou as ligações
 *    da BD): no caminho normal cada aviso custa UM INSERT.
 *  - Nada do que chega (query, Authorization, telefones) vai para a consola do
 *    servidor: dos erros só sai o código.
 */
import { createHash, randomInt, timingSafeEqual } from "crypto";
import express, { Router, type Request, type Response } from "express";
import { sql } from "drizzle-orm";
import { getDb } from "./db";
import {
  CENTRAL_ONENET_BASE_PATH, CENTRAL_ONENET_CACHE_S, CENTRAL_ONENET_DEFAULT_USERNAME, CENTRAL_ONENET_FLAG, ONENET_RAW_BODY,
  attemptName, attemptPath, buildParams, decodeBytes, describeAttempt, eventPath, parseBasicAuth, parseBody, parsePairs, rawQueryOf,
  type OneNetKind, type OneNetPair, type OneNetParams,
} from "../shared/centralOneNet";

const CACHE_MS = CENTRAL_ONENET_CACHE_S * 1000;
/** Depois de uma leitura falhada só se volta a tentar a BD passado isto. */
const ERROR_CACHE_MS = 2_000;
/** Um INSERT à espera de ligação responde 503 ao fim disto, em vez de ficar pendurado. */
const INSERT_TIMEOUT_MS = 10_000;
const BODY_LIMIT = "64kb";

/** Teto por IP dos pedidos com a credencial certa, e (à parte) dos que vêm sem credencial: folgado, há rajadas. */
export const ONENET_RATE_WINDOW_MS = 10_000;
export const ONENET_RATE_MAX = 1_000;
/** Credenciais erradas por IP: acima disto, 429 (a certa continua a entrar). */
export const ONENET_FAIL_WINDOW_MS = 10 * 60_000;
export const ONENET_FAIL_MAX = 10;
/** Tentativas guardadas por janela: por IP e no total desta instância. */
export const ONENET_ATTEMPTS_PER_IP = 10;
export const ONENET_ATTEMPTS_MAX = 40;
const ATTEMPT_DEDUPE_MS = 60_000;
const MAX_KEYS = 5_000;

const rowsOf = (res: unknown): any[] => {
  const r = Array.isArray(res) ? res[0] : (res as any)?.rows ?? res;
  return Array.isArray(r) ? r : [];
};
const utc = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");
const utcMs = (ms: number) => new Date(ms).toISOString().slice(0, 23).replace("T", " ");
const isoMs = (v: unknown): string | null => {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(\.\d{1,3})?/.exec(v instanceof Date ? v.toISOString() : String(v ?? ""));
  return m ? `${m[1]}T${m[2]}${m[3] ?? ""}Z` : null;
};
/** Só o código do erro: a mensagem do drizzle traz os valores da consulta (telefones). */
const errCode = (e: unknown): string => {
  const x = e as { code?: unknown; cause?: { code?: unknown }; name?: unknown } | null;
  return String(x?.cause?.code ?? x?.code ?? x?.name ?? "erro").slice(0, 60);
};

// ─── Credencial ─────────────────────────────────────────────────────────────

const ALNUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
/** 24 letras e algarismos (o portal pode recusar símbolos), ~142 bits, sem viés. */
export function generateOneNetPassword(): string {
  return Array.from({ length: 24 }, () => ALNUM[randomInt(ALNUM.length)]).join("");
}
export const hashOneNetPassword = (password: string): string => createHash("sha256").update(password, "utf8").digest("hex");
const digest = (s: string) => createHash("sha256").update(s, "utf8").digest();

interface Config { username: string; secretHash: string }
/** Compara sempre as duas partes: nem a resposta nem o tempo dizem qual falhou. */
function credentialOk(given: { username: string; password: string } | null, cfg: Config | null): boolean {
  if (!given) return false;
  const stored = Buffer.from(cfg?.secretHash ?? "", "hex");
  const userOk = timingSafeEqual(digest(given.username), digest(cfg?.username ?? ""));
  const passOk = timingSafeEqual(digest(given.password), stored.length === 32 ? stored : Buffer.alloc(32));
  return !!cfg && stored.length === 32 && userOk && passOk;
}

// ─── Interruptor e acesso, em memória ───────────────────────────────────────

interface State { enabled: boolean; config: Config | null }
let stateCache: { until: number; value: Promise<State> } | null = null;

async function readState(): Promise<State> {
  const db = await getDb();
  if (!db) throw Object.assign(new Error("sem BD"), { code: "SEM_BD" });
  const [{ isFeatureEnabled }, { automationFlagDefault }, { loadFeatureFlagOverrides }] = await Promise.all([
    import("./_core/featureFlags"), import("../shared/appSettings"), import("./appSettings")]);
  // Lido direto da BD (e não da cache geral de 30 s): ligar/desligar vale em CENTRAL_ONENET_CACHE_S
  const overrides = await loadFeatureFlagOverrides();
  const enabled = isFeatureEnabled(CENTRAL_ONENET_FLAG, { defaultEnabled: automationFlagDefault(CENTRAL_ONENET_FLAG), overrides });
  const r = rowsOf(await db.execute(sql`SELECT username, secretHash FROM central_onenet_config WHERE id = 1 LIMIT 1`))[0];
  return { enabled, config: r ? { username: String(r.username), secretHash: String(r.secretHash) } : null };
}
function currentState(now = Date.now()): Promise<State> {
  if (stateCache && now < stateCache.until) return stateCache.value;
  const value = readState();
  const entry = { until: now + CACHE_MS, value };
  stateCache = entry;
  value.catch(() => { entry.until = Date.now() + ERROR_CACHE_MS; });
  return value;
}

// ─── Limites (por instância) ────────────────────────────────────────────────

interface Bucket { since: number; n: number }
const buckets = new Map<string, Bucket>();
/** Total de tentativas guardadas (fora do mapa, que se esvazia quando enche). */
let attempts: Bucket = { since: 0, n: 0 };
const lastAttempt = new Map<string, number>();
/** IPs que já entraram com a credencial certa há pouco. */
const lastGood = new Map<string, number>();

function remember<V>(map: Map<string, V>, key: string, value: V) {
  if (map.size >= MAX_KEYS && !map.has(key)) map.clear();
  map.set(key, value);
}
function attemptsFull(now: number): boolean {
  if (now - attempts.since >= ONENET_FAIL_WINDOW_MS) attempts = { since: now, n: 0 };
  return ++attempts.n > ONENET_ATTEMPTS_MAX;
}
/** Conta mais um e devolve quantos vão nesta janela. */
function hit(key: string, windowMs: number, now: number): number {
  const b = buckets.get(key);
  if (!b || now - b.since >= windowMs) { remember(buckets, key, { since: now, n: 1 }); return 1; }
  b.n += 1;
  return b.n;
}
const ipOf = (req: Request) => String(req.ip ?? req.socket?.remoteAddress ?? "?");

/** Esquece o que está em memória (acesso novo; testes). */
export function resetOneNetCaches(opts: { limits?: boolean } = { limits: true }) {
  stateCache = null;
  if (opts.limits) { buckets.clear(); lastAttempt.clear(); lastGood.clear(); attempts = { since: 0, n: 0 }; }
}

// ─── Guardar ────────────────────────────────────────────────────────────────

interface Row { kind: OneNetKind; method: string; path: string; params: OneNetParams | { names: string[] } | null; client: string | null; status: number; note: string | null }

async function insertRow(row: Row): Promise<void> {
  const write = (async () => {
    const db = await getDb();
    if (!db) throw Object.assign(new Error("sem BD"), { code: "SEM_BD" });
    await db.execute(sql`INSERT INTO central_onenet_events (at, kind, method, path, paramsJson, client, status, note)
        VALUES (${utcMs(Date.now())}, ${row.kind}, ${row.method.slice(0, 8)}, ${row.path}, ${row.params ? JSON.stringify(row.params) : null},
                ${row.client}, ${row.status}, ${row.note ? row.note.slice(0, 500) : null})`);
  })();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([write, new Promise<never>((_r, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error("INSERT demorado"), { code: "INSERT_TIMEOUT" })), INSERT_TIMEOUT_MS);
    })]);
  } finally {
    clearTimeout(timer);
    write.catch(() => null); // se perder a corrida e falhar depois, não fica uma rejeição por tratar
  }
}

function clientOf(req: Request): string | null {
  const ua = String(req.headers["user-agent"] ?? "").slice(0, 200);
  const ct = String(req.headers["content-type"] ?? "").slice(0, 100);
  return [ua, ct].filter(Boolean).join(" · ") || null;
}

const rawBody = express.raw({ type: () => true, limit: BODY_LIMIT });
/** O corpo de um POST em texto. Grande demais ou ilegível: fica a nota, e o resto do aviso não se perde. */
async function readBody(req: Request, res: Response): Promise<{ text: string; note: string | null }> {
  if (req.method !== "POST") return { text: "", note: null };
  try {
    await new Promise<void>((resolve, reject) => rawBody(req, res, (e?: unknown) => (e ? reject(e) : resolve())));
  } catch (e: any) {
    return { text: "", note: e?.type === "entity.too.large" ? "corpo acima de 64 KB: não foi guardado" : "corpo ilegível: não foi guardado" };
  }
  if (!Buffer.isBuffer(req.body) || !req.body.length) return { text: "", note: null };
  const latin1 = /charset\s*=\s*"?(?:iso-8859-1|latin1|windows-1252)/i.test(String(req.headers["content-type"] ?? ""));
  return { text: latin1 ? new TextDecoder("windows-1252").decode(req.body) : decodeBytes(req.body), note: null };
}

/**
 * Guarda a marca de um pedido recusado: esquema e NOMES, nunca valores. Com
 * deduplicação (1 min) e teto, para um estranho não encher a BD. Nunca falha.
 */
async function logAttempt(req: Request, res: Response, status: number, reason: string | null, ok: boolean): Promise<void> {
  try {
    const now = Date.now();
    const ip = ipOf(req);
    const query = parsePairs(rawQueryOf(req.url)).map(([k]) => k);
    const how = ok ? "credencial certa" : describeAttempt({ authorization: req.headers.authorization, headerNames: Object.keys(req.headers), paramNames: query });
    // Quem já entrou há pouco e volta a bater sem credenciais está só à espera do convite: não é uma tentativa
    if (status === 401 && how === "sem credenciais" && now - (lastGood.get(ip) ?? -Infinity) < ONENET_FAIL_WINDOW_MS) return;
    const path = attemptPath(req.path);
    const note = [reason, how].filter(Boolean).join(" — ");
    const key = [ip, req.method, path, status, note].join("|");
    if (now - (lastAttempt.get(key) ?? -Infinity) < ATTEMPT_DEDUPE_MS) return;
    if (hit(`log|${ip}`, ONENET_FAIL_WINDOW_MS, now) > ONENET_ATTEMPTS_PER_IP || attemptsFull(now)) return;
    remember(lastAttempt, key, now);
    const body = await readBody(req, res);
    const bodyNames = parseBody(body.text, String(req.headers["content-type"] ?? "")).map(([k]) => k).filter((k) => k !== ONENET_RAW_BODY);
    const names = [...new Set([...query, ...bodyNames])].slice(0, 30).map(attemptName);
    await insertRow({ kind: "tentativa", method: req.method, path, params: names.length ? { names } : null, client: clientOf(req), status, note });
  } catch (e) {
    console.warn("[central-onenet] tentativa por registar:", errCode(e));
  }
}

// ─── Recetor ────────────────────────────────────────────────────────────────

/** `end` e não `send`: o `send` junta um ETag e podia responder 304 em vez do 200. */
const text = (res: Response, status: number, body: string) => res.status(status).type("text/plain").end(body);
const tooMany = (res: Response, seconds: number) => { res.setHeader("Retry-After", String(seconds)); return text(res, 429, "Demasiados pedidos."); };

async function handle(req: Request, res: Response): Promise<unknown> {
  res.setHeader("Cache-Control", "no-store");
  const now = Date.now();
  const ip = ipOf(req);

  let state: State;
  try { state = await currentState(now); } catch (e) {
    console.warn("[central-onenet] estado por ler:", errCode(e));
    return text(res, 503, "Indisponível.");
  }

  const given = parseBasicAuth(req.headers.authorization);
  const ok = credentialOk(given, state.config);

  if (!["GET", "HEAD", "POST"].includes(req.method)) {
    res.setHeader("Allow", "GET, HEAD, POST");
    await logAttempt(req, res, 405, "método não aceite", ok);
    return text(res, 405, "Método não aceite.");
  }
  if (!state.enabled) {
    await logAttempt(req, res, 503, "interruptor desligado", ok);
    return text(res, 503, "Desligado.");
  }

  if (!ok) {
    // Utilizador/palavra-passe errados: ao fim de alguns, 429. Sem credenciais (ou com outro esquema, que pode
    // passar a Basic depois do convite): 401 até ao teto folgado (ver o topo do ficheiro).
    if (given && hit(`fail|${ip}`, ONENET_FAIL_WINDOW_MS, now) > ONENET_FAIL_MAX) return tooMany(res, ONENET_FAIL_WINDOW_MS / 1000);
    if (hit(`anon|${ip}`, ONENET_RATE_WINDOW_MS, now) > ONENET_RATE_MAX) return tooMany(res, ONENET_RATE_WINDOW_MS / 1000);
    await logAttempt(req, res, 401, state.config ? null : "ainda não há palavra-passe gerada", false);
    res.setHeader("WWW-Authenticate", 'Basic realm="Multipark"');
    return text(res, 401, "Autenticação necessária.");
  }

  remember(lastGood, ip, now);
  const n = hit(`good|${ip}`, ONENET_RATE_WINDOW_MS, now);
  if (n > ONENET_RATE_MAX) {
    if (n === ONENET_RATE_MAX + 1) console.warn(`[central-onenet] mais de ${ONENET_RATE_MAX} avisos em ${ONENET_RATE_WINDOW_MS / 1000} s: a responder 429`);
    return tooMany(res, ONENET_RATE_WINDOW_MS / 1000);
  }

  const query: OneNetPair[] = parsePairs(rawQueryOf(req.url));
  const body = await readBody(req, res);
  const bodyPairs = parseBody(body.text, String(req.headers["content-type"] ?? ""));
  const empty = !query.length && !bodyPairs.length && !body.note;
  const path = eventPath(req.path, given!.password);
  try {
    await insertRow({
      kind: empty ? "teste" : "evento", method: req.method, path,
      params: empty ? null : buildParams(query, bodyPairs, given!.password), client: clientOf(req), status: 200,
      note: empty ? (path === "/" ? "teste/sem dados" : "teste/sem dados (mas com caminho a mais)") : body.note,
    });
  } catch (e) {
    console.warn("[central-onenet] aviso por guardar, respondido 503:", errCode(e));
    return text(res, 503, "Não foi possível guardar.");
  }
  return text(res, 200, "OK");
}

/** Monta-se em CENTRAL_ONENET_BASE_PATH e ANTES do express.json global (lê o corpo como veio, até 64 KB). */
export function createCentralOneNetRouter(): Router {
  const r = Router();
  r.use((req: Request, res: Response) => {
    handle(req, res).catch((e) => {
      console.warn("[central-onenet] pedido falhou:", errCode(e));
      if (!res.headersSent) text(res, 503, "Indisponível.");
    });
  });
  return r;
}

// ─── Ecrã (só super admin; ver centralRouter) ───────────────────────────────

/** Erro de leitura com uma frase que se perceba, sem SQL nem valores. */
export function oneNetErrorMessage(e: unknown): string {
  return errCode(e) === "ER_NO_SUCH_TABLE"
    ? "As tabelas dos eventos do One Net ainda não existem nesta base de dados (migração 0955 por aplicar)."
    : `A base de dados não respondeu (${errCode(e)}).`;
}

export interface OneNetEventView {
  id: number; at: string | null; kind: OneNetKind; method: string; path: string; status: number; client: string | null; note: string | null;
  query: OneNetPair[]; body: OneNetPair[]; names: string[]; cut: boolean;
}

/** O estado para o ecrã. Nunca leva a palavra-passe nem o hash. */
export async function oneNetView() {
  const db = await getDb();
  if (!db) throw Object.assign(new Error("sem BD"), { code: "SEM_BD" });
  const [{ ensureFeatureFlagOverrides, isFeatureEnabled }, { automationFlagDefault }] = await Promise.all([import("./_core/featureFlags"), import("../shared/appSettings")]);
  await ensureFeatureFlagOverrides();
  const enabled = isFeatureEnabled(CENTRAL_ONENET_FLAG, { defaultEnabled: automationFlagDefault(CENTRAL_ONENET_FLAG) });
  const cfg = rowsOf(await db.execute(sql`SELECT username, updatedAt FROM central_onenet_config WHERE id = 1 LIMIT 1`))[0];
  const last = rowsOf(await db.execute(sql`SELECT
        (SELECT COUNT(*) FROM central_onenet_events WHERE kind = 'evento' AND at >= ${utcMs(Date.now() - 86_400_000)}) AS n24,
        (SELECT MAX(at) FROM central_onenet_events WHERE kind = 'evento') AS lastEventAt,
        (SELECT MAX(at) FROM central_onenet_events WHERE kind = 'teste') AS lastTestAt`))[0];
  const rows = rowsOf(await db.execute(sql`SELECT id, at, kind, method, path, paramsJson, client, status, note FROM central_onenet_events ORDER BY id DESC LIMIT 50`));
  return {
    enabled, hasCredential: !!cfg, username: cfg ? String(cfg.username) : CENTRAL_ONENET_DEFAULT_USERNAME, credentialAt: isoMs(cfg?.updatedAt),
    basePath: CENTRAL_ONENET_BASE_PATH, cacheSeconds: CENTRAL_ONENET_CACHE_S,
    events24h: Number(last?.n24 ?? 0), lastEventAt: isoMs(last?.lastEventAt), lastTestAt: isoMs(last?.lastTestAt),
    rows: rows.map((r): OneNetEventView => {
      let p: any = null;
      try { p = r.paramsJson ? JSON.parse(String(r.paramsJson)) : null; } catch { p = null; }
      return {
        id: Number(r.id), at: isoMs(r.at), kind: String(r.kind) as OneNetKind, method: String(r.method), path: String(r.path), status: Number(r.status),
        client: r.client ? String(r.client) : null, note: r.note ? String(r.note) : null,
        query: Array.isArray(p?.query) ? p.query : [], body: Array.isArray(p?.body) ? p.body : [], names: Array.isArray(p?.names) ? p.names.map(String) : [], cut: p?.cut === true,
      };
    }),
  };
}

/**
 * Gera ou substitui o acesso do portal e devolve a palavra-passe esta única
 * vez. Havendo já uma, só com `replace` (a antiga deixa de funcionar).
 */
export async function generateOneNetCredential(byUserId: number, replace: boolean): Promise<{ ok: true; username: string; password: string; replaced: boolean } | { ok: false }> {
  const db = await getDb();
  if (!db) throw Object.assign(new Error("sem BD"), { code: "SEM_BD" });
  const had = rowsOf(await db.execute(sql`SELECT username FROM central_onenet_config WHERE id = 1 LIMIT 1`))[0];
  if (had && !replace) return { ok: false };
  const username = CENTRAL_ONENET_DEFAULT_USERNAME;
  const password = generateOneNetPassword();
  const now = utc(Date.now());
  const hash = hashOneNetPassword(password);
  if (had) {
    await db.execute(sql`UPDATE central_onenet_config SET username = ${username}, secretHash = ${hash}, updatedById = ${byUserId}, updatedAt = ${now} WHERE id = 1`);
  } else {
    // Dois cliques ao mesmo tempo: só um INSERT entra (chave única); o outro dá erro em vez de trocar a palavra-passe já mostrada
    await db.execute(sql`INSERT INTO central_onenet_config (id, username, secretHash, createdById, createdAt, updatedById, updatedAt)
        VALUES (1, ${username}, ${hash}, ${byUserId}, ${now}, ${byUserId}, ${now})`);
  }
  resetOneNetCaches({ limits: false });
  return { ok: true, username, password, replaced: !!had };
}
