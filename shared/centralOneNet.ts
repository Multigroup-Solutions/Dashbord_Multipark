/**
 * Central Vodafone — "Integração CRM" do portal One Net, fase 1 (observação).
 *
 * O portal (Gestão de chamadas → Integração CRM) manda avisos das chamadas de
 * todos os números da empresa para um endereço nosso, por HTTP GET e com
 * utilizador e palavra-passe. A Vodafone não disse que dados vêm, nem com que
 * nomes, nem se acrescenta algo ao caminho. Por isso aqui só há regras para
 * RECEBER E MOSTRAR o que chega tal como chega: nada é interpretado.
 * Regras PURAS; o recetor está em server/centralOneNet.ts.
 */

export const CENTRAL_ONENET_BASE_PATH = "/api/central/onenet";
export const CENTRAL_ONENET_FLAG = "CENTRAL_ONENET";
export const CENTRAL_ONENET_DEFAULT_USERNAME = "multipark-onenet";
/** Interruptor e palavra-passe ficam isto em memória por instância: é o máximo que uma mudança demora a valer em todo o lado. */
export const CENTRAL_ONENET_CACHE_S = 15;
export const ONENET_HIDDEN = "[oculto]";
/** Tetos do que se guarda de cada pedido (um corpo em texto corrido pode ir até ao total). */
export const ONENET_LIMITS = { params: 100, name: 100, value: 1000, total: 16_000 } as const;

export type OneNetKind = "evento" | "teste" | "tentativa";
export type OneNetPair = [name: string, value: string];
/** O que fica em `paramsJson`: query e corpo, pela ordem em que vieram, com repetidos. */
export interface OneNetParams { query: OneNetPair[]; body: OneNetPair[]; cut: boolean }

// ─── Credenciais no cabeçalho ───────────────────────────────────────────────

/** Bytes → texto: UTF-8 se for válido, senão Latin-1 (há sistemas que ainda mandam os acentos assim). PURA. */
export function decodeBytes(bytes: Uint8Array): string {
  try { return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes); } catch { return new TextDecoder("iso-8859-1").decode(bytes); }
}

/**
 * "Basic <base64 de utilizador:palavra-passe>" → os dois valores, ou null se
 * não for Basic ou vier mal formado. A palavra-passe pode ter ":" dentro. PURA.
 */
export function parseBasicAuth(header: unknown): { username: string; password: string } | null {
  const m = /^\s*basic +([A-Za-z0-9+/_-]+={0,2})\s*$/i.exec(typeof header === "string" ? header : "");
  if (!m) return null;
  const b64 = m[1].replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  if (b64.length % 4 === 1) return null;
  let text: string;
  try { text = decodeBytes(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))); } catch { return null; }
  const i = text.indexOf(":");
  return i < 0 ? null : { username: text.slice(0, i), password: text.slice(i + 1) };
}

/** Só os esquemas conhecidos: um cabeçalho estranho podia ser a própria palavra-passe. PURA. */
const KNOWN_SCHEMES = ["Basic", "Digest", "Bearer", "NTLM", "Negotiate", "OAuth", "HMAC", "ApiKey", "Token"];
export function authSchemeOf(header: unknown): string | null {
  const h = typeof header === "string" ? header.trim() : "";
  if (!h) return null;
  const first = /^([A-Za-z]+)(?:\s|$)/.exec(h)?.[1]?.toLowerCase();
  return KNOWN_SCHEMES.find((s) => s.toLowerCase() === first) ?? "desconhecido";
}

/** Este nome de parâmetro (ou cabeçalho) parece de uma credencial? Sem olhar a maiúsculas, separadores nem acentos. PURA. */
export function looksLikeCredential(name: string): boolean {
  const plain = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const flat = plain.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (/user|usr|utilizador|login|pwd|passw|passcode|passphrase|palavrapasse|senha|secret|segredo|token|credenc|credential|signature/.test(flat) || /(pass|key)$/.test(flat)) return true;
  return plain.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/)
    .some((w) => /^(pass|pw|pin|sig|key|keys)$/.test(w) || /^auth($|[^o]|ori[sz])/.test(w));
}

// ─── O que chega: query e corpo ─────────────────────────────────────────────

function decodePart(raw: string, isValue: boolean): string {
  // "+" é espaço num formulário, mas "+351…" por codificar é o telefone: o sinal fica
  const keepPlus = isValue && /^\+\d/.test(raw);
  const s = keepPlus ? `+${raw.slice(1).replace(/\+/g, " ")}` : raw.replace(/\+/g, " ");
  if (!s.includes("%")) return s;
  const bytes: number[] = [];
  const enc = new TextEncoder();
  for (let i = 0; i < s.length;) {
    const hex = s[i] === "%" ? s.slice(i + 1, i + 3) : "";
    if (/^[0-9a-f]{2}$/i.test(hex)) { bytes.push(parseInt(hex, 16)); i += 3; continue; }
    const ch = String.fromCodePoint(s.codePointAt(i)!);
    bytes.push(...enc.encode(ch));
    i += ch.length;
  }
  return decodeBytes(Uint8Array.from(bytes));
}

/** "a=1&a=2" → pares pela ordem em que vieram, com repetidos; aguenta acentos em UTF-8 ou Latin-1 e "%" soltos. PURA. */
export function parsePairs(raw: string): OneNetPair[] {
  return raw.split("&").filter(Boolean).map((part) => {
    const i = part.indexOf("=");
    return i < 0 ? [decodePart(part, false), ""] : [decodePart(part.slice(0, i), false), decodePart(part.slice(i + 1), true)];
  });
}

/** A query de um URL ("/x?a=1" → "a=1"). PURA. */
export const rawQueryOf = (url: string): string => { const i = url.indexOf("?"); return i < 0 ? "" : url.slice(i + 1); };

/** Nome com que fica um corpo que não se abre em parâmetros (XML, texto). */
export const ONENET_RAW_BODY = "(corpo)";
/** Um pouco acima do teto total: o que passar disto nem chega a ser tratado. */
const MAX_TEXT = 20_000;

/** JSON → pares "chamada.de" = valor (listas: "n.0", "n.1"). PURA. */
function flattenJson(v: unknown, path: string, out: OneNetPair[], depth: number): void {
  if (out.length > ONENET_LIMITS.params) return;
  if (v && typeof v === "object" && depth < 8) {
    const entries = Object.entries(v as Record<string, unknown>);
    if (!entries.length) out.push([path || ONENET_RAW_BODY, Array.isArray(v) ? "[]" : "{}"]);
    for (const [k, x] of entries) flattenJson(x, path ? `${path}.${k}` : k, out, depth + 1);
    return;
  }
  // Mais fundo que isto fica só o aviso: em texto corrido podia levar uma credencial
  out.push([path || ONENET_RAW_BODY, v && typeof v === "object" ? "[demasiado fundo]" : String(v)]);
}

/** Corpo de um POST → pares. JSON e formulário abrem-se; o resto (XML, texto) fica inteiro em "(corpo)". PURA. */
export function parseBody(text: string, contentType: string): OneNetPair[] {
  if (!text.trim()) return [];
  if (/json/i.test(contentType) || /^\s*[{[]/.test(text)) {
    try {
      // o texto original do número: um id comprido perdia os últimos algarismos
      const exact = (_k: string, v: unknown, ctx?: { source?: string }) => (typeof v === "number" && ctx?.source ? ctx.source : v);
      const out: OneNetPair[] = [];
      flattenJson(JSON.parse(text, exact as (k: string, v: unknown) => unknown), "", out, 0);
      return out;
    } catch { /* não é JSON: segue como texto */ }
  }
  if (/x-www-form-urlencoded/i.test(contentType)) return parsePairs(text.trim());
  return [[ONENET_RAW_BODY, text.length > MAX_TEXT ? `${redactText(text.slice(0, MAX_TEXT))}… (cortado)` : redactText(text)]];
}

/** Tira credenciais de um corpo em texto (XML, multipart, "chave: valor"). PURA. */
export function redactText(text: string): string {
  return text
    .replace(/(<([\w:.-]+)(?:\s[^<>]*)?>)([^<]+)/g, (all, tag: string, name: string) => (looksLikeCredential(name) ? `${tag}${ONENET_HIDDEN}` : all))
    .replace(/(name="([^"]*)"[^\r\n]*(?:\r?\n[^\r\n]+)*\r?\n\r?\n)([\s\S]*?)(?=\r?\n--)/g, (all, head: string, name: string) => (looksLikeCredential(name) ? `${head}${ONENET_HIDDEN}` : all))
    .replace(/(["']?)([\p{L}\w.-]{1,60})\1(\s{0,5}[=:]\s{0,5})("[^"]*"|'[^']*'|(?:(?:basic|bearer|digest)\s+)?[^\s&;,<>"']+)/giu, (all, q: string, name: string, sep: string) => (looksLikeCredential(name) ? `${q}${name}${q}${sep}${ONENET_HIDDEN}` : all));
}

// ─── Redação e tetos ────────────────────────────────────────────────────────

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

/**
 * O que se guarda de um evento: tudo pela ordem em que veio, menos os valores
 * das chaves com ar de credencial e qualquer repetição da palavra-passe usada
 * no pedido. Acima dos tetos corta e marca `cut`. PURA.
 */
export function buildParams(query: OneNetPair[], body: OneNetPair[], usedPassword?: string | null): OneNetParams {
  const hide = (s: string) => (usedPassword && usedPassword.length >= 6 ? s.split(usedPassword).join(ONENET_HIDDEN) : s);
  let n = 0;
  let total = 0;
  let cut = false;
  const take = (pairs: OneNetPair[]): OneNetPair[] => {
    const out: OneNetPair[] = [];
    for (const [k, v] of pairs) {
      if (n >= ONENET_LIMITS.params || total >= ONENET_LIMITS.total) { cut = true; break; }
      const safeName = hide(k);
      const safeValue = v && looksLikeCredential(k) ? ONENET_HIDDEN : hide(v);
      const name = clip(safeName, ONENET_LIMITS.name);
      const value = clip(safeValue, Math.min(k === ONENET_RAW_BODY ? ONENET_LIMITS.total : ONENET_LIMITS.value, ONENET_LIMITS.total - total));
      if (name !== safeName || value !== safeValue) cut = true;
      n += 1;
      total += name.length + value.length;
      out.push([name, value]);
    }
    return out;
  };
  return { query: take(query), body: take(body), cut };
}

/** O caminho depois do endereço base, sem a query e sem a palavra-passe usada. PURA. */
export function eventPath(path: string, usedPassword?: string | null): string {
  const p = usedPassword && usedPassword.length >= 6 ? path.split(usedPassword).join(ONENET_HIDDEN) : path;
  return clip(p || "/", 480);
}

/**
 * Pedido sem credencial válida: guarda-se só o NOME do parâmetro, e nem esse
 * se puder ser um valor (comprido, com muitos algarismos ou com símbolos). PURA.
 */
export function attemptName(name: string): string {
  const ok = /^[\p{L}_][\p{L}\w.[\]-]{0,19}$/u.test(name) && (name.match(/\d/g) ?? []).length < 5;
  return ok ? name : `[${name.length} car.]`;
}
/** O caminho de um pedido sem credencial válida: só as partes que são palavras curtas. PURA. */
export function attemptPath(path: string): string {
  const parts = path.split("/").filter(Boolean);
  const shown = parts.slice(0, 6).map((p) => (/^[A-Za-z_.-]{1,15}$/.test(p) ? p : `[${p.length} car.]`));
  return `/${shown.join("/")}${parts.length > 6 ? "/…" : ""}`;
}

/** Como é que um pedido sem credencial válida se tentou identificar (esquemas e NOMES, nunca valores). PURA. */
export function describeAttempt(input: { authorization: unknown; headerNames: string[]; paramNames: string[] }): string {
  const scheme = authSchemeOf(input.authorization);
  const parts: string[] = [];
  if (scheme === "Basic") parts.push(parseBasicAuth(input.authorization) ? "Basic com credencial errada" : "Basic mal formado");
  else if (scheme) parts.push(`esquema ${scheme} (só se aceita Basic)`);
  const headers = input.headerNames.map((h) => h.toLowerCase())
    .filter((h) => h !== "authorization" && h !== "user-agent" && !/^(x-vercel-|x-forwarded-|x-real-|x-railway-|sec-)/.test(h) && looksLikeCredential(h)).slice(0, 5).map((h) => clip(h, 40));
  if (headers.length) parts.push(`cabeçalhos com ar de credencial: ${headers.join(", ")}`);
  const params = [...new Set(input.paramNames.filter(looksLikeCredential).map(attemptName))].slice(0, 5);
  if (params.length) parts.push(`parâmetros com ar de credencial: ${params.join(", ")}`);
  return parts.length ? parts.join("; ") : "sem credenciais";
}

// ─── Ecrã ───────────────────────────────────────────────────────────────────

/** O endereço a colar em "IP de destino", sempre com a porta à vista (é o formato que a Vodafone pede). PURA. */
export function oneNetPortalUrl(origin: string): string {
  let u: URL;
  try { u = new URL(origin); } catch { return CENTRAL_ONENET_BASE_PATH; }
  return `${u.protocol}//${u.hostname}:${u.port || (u.protocol === "http:" ? "80" : "443")}${CENTRAL_ONENET_BASE_PATH}`;
}

export type OneNetState = "off" | "no_credential" | "waiting" | "receiving";
/** Em que ponto está a ligação. Um teste sem dados não conta como evento. PURA. */
export function oneNetState(s: { enabled: boolean; hasCredential: boolean; lastEventAt: string | null }): OneNetState {
  if (!s.enabled) return "off";
  if (!s.hasCredential) return "no_credential";
  return s.lastEventAt ? "receiving" : "waiting";
}

/** "há 12 s", "há 5 min", "há 3 h", "há 4 dias". PURA. */
export function agoText(iso: string, now: number): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return `há ${s} s`;
  if (s < 3600) return `há ${Math.floor(s / 60)} min`;
  if (s < 48 * 3600) return `há ${Math.floor(s / 3600)} h`;
  return `há ${Math.floor(s / 86_400)} dias`;
}
