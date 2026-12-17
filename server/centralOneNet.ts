/**
 * Central Vodafone — recetor da "Integração CRM" do portal One Net. O portal
 * manda avisos das chamadas de todos os números da empresa. Aqui só se
 * autentica, guarda o que chega tal como chega e mostra ao super admin
 * (Integrações → Central Vodafone). Quem lê os avisos e faz deles chamadas é
 * server/centralOneNetCalls.ts, depois da resposta e só com o interruptor
 * CENTRAL_ONENET_CALLS ligado: nunca atrasa nem muda o que se responde. Não
 * escreve em `central_calls`. Regras puras em shared/centralOneNet.ts.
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
 *    da BD): no caminho normal cada aviso custa UM INSERT. Se a BD falhar, vale
 *    o último estado lido, até CENTRAL_ONENET_STALE_MIN.
 *  - Usa a ligação partilhada e NÃO o getDb(), que espera por todas as migrações:
 *    num arranque a frio o portal desistia antes da resposta.
 *  - Tudo tem prazo: nenhum pedido fica pendurado à espera da BD ou do corpo.
 *  - Um aviso respondido com 503 pode mesmo assim ter ficado guardado (a BD
 *    confirmou tarde): se o portal o repetir, aparece duas vezes.
 *  - Nada do que chega (query, Authorization, telefones) vai para a consola do
 *    servidor: dos erros só sai o código.
 */
import { createHash, randomInt, timingSafeEqual } from "crypto";
import express, { Router, type Request, type Response } from "express";
import { sql } from "drizzle-orm";
import { waitUntil } from "@vercel/functions";
import { getDb } from "./db";
import { parseJsonValue } from "./appSettings";
import { sharedDrizzle } from "./_core/dbPool";
import { isFeatureEnabled } from "./_core/featureFlags";
import { automationFlagDefault, flagSettingKey } from "../shared/appSettings";
import {
  CENTRAL_ONENET_BASE_PATH, CENTRAL_ONENET_CACHE_S, CENTRAL_ONENET_DEFAULT_USERNAME, CENTRAL_ONENET_FLAG, CENTRAL_ONENET_STALE_MIN, ONENET_RAW_BODY,
  attemptName, attemptPath, buildParams, decodeBytes, describeAttempt, eventPath, makeHider, parseBasicAuth, parseBody, parsePairs, rawQueryOf, unusualHeaders,
  type OneNetKind, type OneNetPair, type OneNetParams,
} from "../shared/centralOneNet";
import { CENTRAL_CALLS_FLAG } from "../shared/centralPhoneCalls";
import { interpretNotice } from "./centralOneNetCalls";

const CACHE_MS = CENTRAL_ONENET_CACHE_S * 1000;
/** Depois de uma leitura falhada só se volta a tentar a BD passado isto. */
const ERROR_CACHE_MS = 2_000;
const STALE_MS = CENTRAL_ONENET_STALE_MIN * 60_000;
/** Prazos: ler o estado, ler o corpo, guardar um aviso, guardar a marca de uma tentativa, e o pedido inteiro. */
const STATE_TIMEOUT_MS = 4_000;
const BODY_TIMEOUT_MS = 5_000;
const INSERT_TIMEOUT_MS = 10_000;
const ATTEMPT_TIMEOUT_MS = 3_000;
const REQUEST_TIMEOUT_MS = 12_000;
const RETRY_PAUSE_MS = 250;
/** Erros a abrir a ligação: o INSERT nem chegou a ser enviado, por isso repetir não duplica. */
const NOT_SENT = new Set(["ER_CON_COUNT_ERROR", "ER_TOO_MANY_USER_CONNECTIONS", "ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"]);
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
/** Parte do total que só serve para a 1.ª tentativa de cada IP: uma rajada não tapa quem bate à porta pela primeira vez. */
export const ONENET_ATTEMPTS_RESERVED = 20;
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
const failure = (code: string) => Object.assign(new Error(code), { code });
/** A ligação não abriu ou caiu (e não um erro da consulta, como a tabela não existir). */
const connectionError = (e: unknown) => NOT_SENT.has(errCode(e)) || /^(PROTOCOL_\w+|E[A-Z]+)$/.test(errCode(e));
const pause = () => new Promise((r) => setTimeout(r, RETRY_PAUSE_MS));
/** O resultado de `work`, ou um erro com este código ao fim de `ms`. O que ficar pendurado não dá rejeições por tratar. */
async function within<T>(work: Promise<T>, ms: number, code: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_r, reject) => { timer = setTimeout(() => reject(failure(code)), Math.max(0, ms)); })]);
  } finally {
    clearTimeout(timer);
    work.catch(() => null);
  }
}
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

interface State { enabled: boolean; callsEnabled: boolean; config: Config | null; credentialAt: string | null }
interface Db { execute(q: ReturnType<typeof sql>): Promise<unknown> }
let stateCache: Promise<State> | null = null;
let stateUntil = 0;
/** O último estado que se conseguiu ler (e quando). */
let lastState: { at: number; value: State } | null = null;

/**
 * Interruptores (receber e interpretar) e acesso, lidos da BD numa só consulta e sem a cache geral de
 * 30 s (o `loadFeatureFlagOverrides` não serve: passa pelo getDb()).
 */
async function readState(db: Db): Promise<State> {
  const r = rowsOf(await db.execute(sql`SELECT (SELECT \`value\` FROM app_settings WHERE settingKey = ${flagSettingKey(CENTRAL_ONENET_FLAG)} LIMIT 1) AS flag,
        (SELECT \`value\` FROM app_settings WHERE settingKey = ${flagSettingKey(CENTRAL_CALLS_FLAG)} LIMIT 1) AS callsFlag,
        c.username, c.secretHash, c.updatedAt FROM (SELECT 1 AS one) o LEFT JOIN central_onenet_config c ON c.id = 1`))[0];
  const on = (name: string, value: unknown) => {
    const saved = parseJsonValue(value);
    return isFeatureEnabled(name, { defaultEnabled: automationFlagDefault(name), overrides: new Map(typeof saved === "boolean" ? [[name, saved]] : []) });
  };
  return {
    enabled: on(CENTRAL_ONENET_FLAG, r?.flag),
    callsEnabled: on(CENTRAL_CALLS_FLAG, r?.callsFlag),
    config: r?.username ? { username: String(r.username), secretHash: String(r.secretHash) } : null,
    credentialAt: isoMs(r?.updatedAt),
  };
}
/** A ligação do recetor: a partilhada, sem esperar pelas migrações (que aqui só se põem a andar). */
function receiverDb(): Db {
  const db = sharedDrizzle();
  if (!db) throw failure("SEM_BD");
  return db as unknown as Db;
}
async function currentState(now: number): Promise<State> {
  if (!stateCache || now >= stateUntil) {
    const read = within((async () => {
      const db = receiverDb();
      waitUntil(getDb().catch(() => null)); // na Vercel, mantém a função viva até as migrações acabarem; fora dela não faz nada
      return readState(db).catch(async (e) => {
        if (!connectionError(e)) throw e;
        await pause(); // só lê: repetir não tem risco
        return readState(db);
      });
    })(), STATE_TIMEOUT_MS, "ESTADO_TIMEOUT");
    stateCache = read;
    stateUntil = now + CACHE_MS;
    // (o `=== read` evita que uma leitura antiga volte a pôr a palavra-passe que entretanto se substituiu)
    read.then((value) => { if (stateCache === read) lastState = { at: now, value }; },
      (e) => {
        console.warn("[central-onenet] estado por ler:", errCode(e)); // uma vez por leitura, não por pedido
        if (stateCache === read) stateUntil = Date.now() + ERROR_CACHE_MS;
      });
  }
  try { return await stateCache; } catch (e) {
    if (!lastState || now - lastState.at > STALE_MS) throw e;
    return lastState.value;
  }
}

// ─── Limites (por instância) ────────────────────────────────────────────────

interface Bucket { since: number; n: number }
const buckets = new Map<string, Bucket>();
/** Total de tentativas guardadas (fora do mapa, que se esvazia quando enche). */
let attempts: Bucket = { since: 0, n: 0 };
const lastAttempt = new Map<string, number>();
/** IPs que já entraram com a credencial certa há pouco. */
const lastGood = new Map<string, number>();
/** Avisos com a credencial certa respondidos com erro (429 ou por guardar), à espera de ficarem anotados no próximo pedido que se guardar. */
let lost = 0;
/** Pedidos com utilizador e palavra-passe respondidos com 503 por não se conseguir ler o estado: não se sabe se estavam certos. */
let unsure = 0;

function remember<V>(map: Map<string, V>, key: string, value: V) {
  if (map.size >= MAX_KEYS && !map.has(key)) map.clear();
  map.set(key, value);
}
/** Há lugar para guardar mais uma tentativa deste IP? (Só gasta o total quando há.) */
function takeAttempt(ip: string, now: number): boolean {
  if (now - attempts.since >= ONENET_FAIL_WINDOW_MS) attempts = { since: now, n: 0 };
  const nth = hit(`log|${ip}`, ONENET_FAIL_WINDOW_MS, now);
  if (nth > ONENET_ATTEMPTS_PER_IP || attempts.n >= ONENET_ATTEMPTS_MAX - (nth === 1 ? 0 : ONENET_ATTEMPTS_RESERVED)) return false;
  attempts.n += 1;
  return true;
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
  lastState = null;
  if (opts.limits) { buckets.clear(); lastAttempt.clear(); lastGood.clear(); attempts = { since: 0, n: 0 }; lost = 0; unsure = 0; }
}

// ─── Guardar ────────────────────────────────────────────────────────────────

interface Row { kind: OneNetKind; method: string; path: string; params: OneNetParams | { names: string[] } | null; client: string | null; status: number; note: string | null }

const lostNote = (n: number) => `antes deste, ${n === 1 ? "1 aviso foi respondido" : `${n} avisos foram respondidos`} com erro neste servidor`;
const unsureNote = (n: number) => `antes deste, ${n === 1 ? "1 pedido com palavra-passe foi respondido" : `${n} pedidos com palavra-passe foram respondidos`} com 503 sem se saber se ela estava certa`;

/** Guarda a linha e devolve o que é preciso para a interpretar (null se a BD não disser o id: fica para o varrimento). */
async function insertRow(row: Row, ms: number): Promise<{ id: number; at: string; paramsJson: string | null } | null> {
  const before = { lost, unsure };
  lost = 0; unsure = 0; // ficam anotados nesta linha; se ela falhar, voltam à conta
  const note = [before.lost ? lostNote(before.lost) : null, before.unsure ? unsureNote(before.unsure) : null].reduce<string | null>((n, x) => (x ? (n ? `${n}; ${x}` : x) : n), row.note?.slice(0, 280) ?? null);
  const at = utcMs(Date.now());
  const paramsJson = row.params ? JSON.stringify(row.params) : null;
  let late = false;
  const once = async () => receiverDb().execute(sql`INSERT INTO central_onenet_events (at, kind, method, path, paramsJson, client, status, note)
        VALUES (${at}, ${row.kind}, ${row.method.slice(0, 8)}, ${row.path}, ${paramsJson},
                ${row.client}, ${row.status}, ${note})`);
  try {
    const res: any = await within(once().catch(async (e) => {
      if (!NOT_SENT.has(errCode(e))) throw e;
      await pause();
      if (late) throw e; // já se respondeu 503: guardar agora só criava um repetido
      return once();
    }), ms, "INSERT_TIMEOUT");
    const id = Number((Array.isArray(res) ? res[0] : res)?.insertId);
    return id > 0 ? { id, at, paramsJson } : null;
  } catch (e) {
    late = true;
    lost += before.lost; unsure += before.unsure;
    throw e;
  }
}

/** Esconde a palavra-passe que veio neste pedido, o Base64 do cabeçalho e os resumos dela (MD5, SHA-1, SHA-256). */
function hiderFor(authorization: string | undefined): (s: string) => string {
  const given = parseBasicAuth(authorization);
  if (!given) return (s) => s;
  const b64 = authorization!.trim().slice("basic".length).trim().replace(/=+$/, "");
  const hashes = ["md5", "sha1", "sha256"].map((a) => createHash(a).update(given.password, "utf8").digest("hex"));
  return makeHider([given.password, b64, b64.replace(/-/g, "+").replace(/_/g, "/"), ...hashes]);
}

function clientOf(req: Request, hide: (s: string) => string): string | null {
  const ua = hide(String(req.headers["user-agent"] ?? "")).slice(0, 200);
  const ct = hide(String(req.headers["content-type"] ?? "")).slice(0, 100);
  return [ua, ct].filter(Boolean).join(" · ") || null;
}

const rawBody = express.raw({ type: () => true, limit: BODY_LIMIT });
/** O corpo em texto, em qualquer método (sem corpo, segue logo). Grande demais, ilegível ou a meio: fica a nota, e o resto do aviso não se perde. */
async function readBody(req: Request, res: Response, ms: number): Promise<{ text: string; note: string | null }> {
  if (req.headers["content-length"] === "0") return { text: "", note: null };
  try {
    await within(new Promise<void>((resolve, reject) => rawBody(req, res, (e?: unknown) => (e ? reject(e) : resolve()))), ms, "CORPO_TIMEOUT");
  } catch (e: any) {
    const why = e?.type === "entity.too.large" ? "acima de 64 KB" : e?.code === "CORPO_TIMEOUT" ? "não chegou todo a tempo" : "ilegível";
    return { text: "", note: `corpo ${why}: não foi guardado` };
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
    const path = attemptPath(req.path);
    // Quem já entrou há pouco e volta a bater sem credenciais está, em princípio, só à espera do convite:
    // fica uma linha por IP em cada janela, à parte do teto dos estranhos
    const again = status === 401 && !req.headers.authorization && now - (lastGood.get(ip) ?? -Infinity) < ONENET_FAIL_WINDOW_MS;
    const note = again ? ["sem credenciais, depois de já ter entrado", how === "sem credenciais" ? null : how].filter(Boolean).join("; ") : [reason, how].filter(Boolean).join(" — ");
    const key = again ? `again|${ip}` : [ip, req.method, path, status, note].join("|");
    if (now - (lastAttempt.get(key) ?? -Infinity) < (again ? ONENET_FAIL_WINDOW_MS : ATTEMPT_DEDUPE_MS)) return;
    if (!again && !takeAttempt(ip, now)) return;
    remember(lastAttempt, key, now);
    const body = await readBody(req, res, ATTEMPT_TIMEOUT_MS);
    const bodyNames = parseBody(body.text, String(req.headers["content-type"] ?? "")).map(([k]) => k).filter((k) => k !== ONENET_RAW_BODY);
    const names = [...new Set([...query, ...bodyNames])].slice(0, 30).map(attemptName);
    await insertRow({ kind: "tentativa", method: req.method, path, params: names.length ? { names } : null, client: clientOf(req, hiderFor(req.headers.authorization)), status, note }, ATTEMPT_TIMEOUT_MS);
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

  const given = parseBasicAuth(req.headers.authorization);
  let state: State;
  try { state = await currentState(now); } catch {
    if (given) unsure += 1;
    return text(res, 503, "Indisponível.");
  }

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
    lost += 1;
    if (n === ONENET_RATE_MAX + 1) console.warn(`[central-onenet] mais de ${ONENET_RATE_MAX} avisos em ${ONENET_RATE_WINDOW_MS / 1000} s: a responder 429`);
    return tooMany(res, ONENET_RATE_WINDOW_MS / 1000);
  }

  let saved: Awaited<ReturnType<typeof insertRow>>;
  let empty: boolean;
  try {
    const hide = hiderFor(req.headers.authorization);
    const query: OneNetPair[] = parsePairs(rawQueryOf(req.url));
    const headers = unusualHeaders(req.headers);
    const body = await readBody(req, res, BODY_TIMEOUT_MS);
    // (esconde já no texto inteiro: um corte a meio da palavra-passe deixava um pedaço dela)
    const bodyPairs = parseBody(hide(body.text), String(req.headers["content-type"] ?? ""));
    empty = !query.length && !bodyPairs.length && !body.note;
    const path = eventPath(req.path, hide);
    const extra = [path === "/" ? null : "caminho a mais", headers.length ? "cabeçalhos fora do habitual" : null].filter(Boolean).join(" e ");
    saved = await insertRow({
      kind: empty ? "teste" : "evento", method: req.method, path,
      params: empty && !headers.length ? null : buildParams({ query, headers, body: bodyPairs }, hide), client: clientOf(req, hide), status: 200,
      note: empty ? `teste/sem dados${extra ? ` (mas com ${extra})` : ""}` : body.note,
    }, Math.min(INSERT_TIMEOUT_MS, now + REQUEST_TIMEOUT_MS - Date.now()));
  } catch (e) {
    lost += 1;
    console.warn("[central-onenet] aviso por guardar, respondido 503:", errCode(e));
    return text(res, 503, "Não foi possível guardar.");
  }
  if (state.callsEnabled && saved && !empty) interpretLater(saved);
  return text(res, 200, "OK");
}

/** Põe a interpretação a andar sem esperar por ela: falhe o que falhar, o portal recebe o mesmo 200. */
function interpretLater(notice: { id: number; at: string; paramsJson: string | null }): void {
  try { waitUntil(interpretNotice(receiverDb(), notice)); } catch (e) { console.warn("[central-onenet] aviso por interpretar:", errCode(e)); }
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
  query: OneNetPair[]; body: OneNetPair[]; headers: OneNetPair[]; names: string[]; cut: boolean;
}

/** O estado para o ecrã. Nunca leva a palavra-passe nem o hash. */
export async function oneNetView() {
  const db = await getDb();
  if (!db) throw failure("SEM_BD");
  // O interruptor lê-se como o recetor o lê: diretamente da BD
  const state = await readState(db as unknown as Db);
  const last = rowsOf(await db.execute(sql`SELECT
        (SELECT COUNT(*) FROM central_onenet_events WHERE kind = 'evento' AND at >= ${utcMs(Date.now() - 86_400_000)}) AS n24,
        (SELECT MAX(at) FROM central_onenet_events WHERE kind = 'evento') AS lastEventAt,
        (SELECT MAX(at) FROM central_onenet_events WHERE kind = 'teste') AS lastTestAt`))[0];
  const rows = rowsOf(await db.execute(sql`SELECT id, at, kind, method, path, paramsJson, client, status, note FROM central_onenet_events ORDER BY id DESC LIMIT 50`));
  return {
    enabled: state.enabled, callsEnabled: state.callsEnabled, hasCredential: !!state.config, username: state.config?.username ?? CENTRAL_ONENET_DEFAULT_USERNAME, credentialAt: state.credentialAt,
    basePath: CENTRAL_ONENET_BASE_PATH, cacheSeconds: CENTRAL_ONENET_CACHE_S, staleMinutes: CENTRAL_ONENET_STALE_MIN,
    /** Avisos respondidos com erro por ESTE servidor e ainda por anotar numa linha. */
    lostHere: lost,
    /** Idem, mas sem se saber se a palavra-passe estava certa (não se conseguiu ler o estado). */
    unsureHere: unsure,
    events24h: Number(last?.n24 ?? 0), lastEventAt: isoMs(last?.lastEventAt), lastTestAt: isoMs(last?.lastTestAt),
    rows: rows.map((r): OneNetEventView => {
      let p: any = null;
      try { p = r.paramsJson ? JSON.parse(String(r.paramsJson)) : null; } catch { p = null; }
      return {
        id: Number(r.id), at: isoMs(r.at), kind: String(r.kind) as OneNetKind, method: String(r.method), path: String(r.path), status: Number(r.status),
        client: r.client ? String(r.client) : null, note: r.note ? String(r.note) : null,
        query: Array.isArray(p?.query) ? p.query : [], body: Array.isArray(p?.body) ? p.body : [], headers: Array.isArray(p?.headers) ? p.headers : [], names: Array.isArray(p?.names) ? p.names.map(String) : [], cut: p?.cut === true,
      };
    }),
  };
}

/**
 * Gera ou substitui o acesso do portal e devolve a palavra-passe esta única
 * vez. Havendo já uma, só com `replace` (a antiga deixa de funcionar). "race":
 * outra pessoa (ou outro separador) gerou uma ao mesmo tempo e é essa que vale;
 * a deste pedido não chegou a ficar gravada.
 */
export async function generateOneNetCredential(byUserId: number, replace: boolean): Promise<{ ok: true; username: string; password: string; replaced: boolean } | { ok: false; reason: "exists" | "race" }> {
  const db = await getDb();
  if (!db) throw failure("SEM_BD");
  const had = rowsOf(await db.execute(sql`SELECT secretHash FROM central_onenet_config WHERE id = 1 LIMIT 1`))[0];
  if (had && !replace) return { ok: false, reason: "exists" };
  const username = CENTRAL_ONENET_DEFAULT_USERNAME;
  const password = generateOneNetPassword();
  const now = utc(Date.now());
  const hash = hashOneNetPassword(password);
  if (had) {
    const res: any = await db.execute(sql`UPDATE central_onenet_config SET username = ${username}, secretHash = ${hash}, updatedById = ${byUserId}, updatedAt = ${now}
        WHERE id = 1 AND secretHash = ${String(had.secretHash)}`);
    if (!Number((Array.isArray(res) ? res[0] : res)?.affectedRows)) return { ok: false, reason: "race" };
  } else {
    try {
      await db.execute(sql`INSERT INTO central_onenet_config (id, username, secretHash, createdById, createdAt, updatedById, updatedAt)
        VALUES (1, ${username}, ${hash}, ${byUserId}, ${now}, ${byUserId}, ${now})`);
    } catch (e) {
      if (errCode(e) === "ER_DUP_ENTRY") return { ok: false, reason: "race" };
      throw e;
    }
  }
  resetOneNetCaches({ limits: false });
  return { ok: true, username, password, replaced: !!had };
}
