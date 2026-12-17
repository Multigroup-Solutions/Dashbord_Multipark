/**
 * Central Vodafone — "Integração CRM" do portal One Net: receber os avisos.
 *
 * O portal (Gestão de chamadas → Integração CRM) manda avisos das chamadas de
 * todos os números da empresa para um endereço nosso, por HTTP GET e com
 * utilizador e palavra-passe. A Vodafone não disse que dados vêm, nem com que
 * nomes, nem se acrescenta algo ao caminho. Por isso aqui só há regras para
 * RECEBER E MOSTRAR o que chega tal como chega; as que fazem dos avisos
 * chamadas estão em shared/centralPhoneCalls.ts.
 * Regras PURAS; o recetor está em server/centralOneNet.ts.
 */

export const CENTRAL_ONENET_BASE_PATH = "/api/central/onenet";
export const CENTRAL_ONENET_FLAG = "CENTRAL_ONENET";
export const CENTRAL_ONENET_DEFAULT_USERNAME = "multipark-onenet";
/** Interruptor e palavra-passe ficam isto em memória por instância: é o que uma mudança demora a valer em todo o lado, com a BD a responder. */
export const CENTRAL_ONENET_CACHE_S = 15;
/** Se a BD falhar, usa-se o último estado lido até esta idade (uma palavra-passe antiga pode valer até lá). */
export const CENTRAL_ONENET_STALE_MIN = 5;
export const ONENET_HIDDEN = "[oculto]";
/** Tetos do que se guarda de cada pedido (um corpo em texto corrido pode ir até ao total). */
export const ONENET_LIMITS = { params: 100, name: 100, value: 1000, total: 16_000 } as const;

export type OneNetKind = "evento" | "teste" | "tentativa";
export type OneNetPair = [name: string, value: string];
/** O que fica em `paramsJson`: query, corpo e cabeçalhos fora do habitual, pela ordem em que vieram, com repetidos. */
export interface OneNetParams { query: OneNetPair[]; body: OneNetPair[]; headers: OneNetPair[]; cut: boolean }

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

/**
 * Só para os pedidos RECUSADOS, de que se guardam apenas nomes: este nome parece
 * de uma credencial? É largo de propósito. O que se esconde nos avisos que
 * entram é outra regra (`shownValue`). PURA.
 */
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
    // {"name":"password","value":"…"}: quem diz que é um segredo é o "name"
    const label = entries.find(([k, x]) => /^name$/i.test(k) && typeof x === "string")?.[1];
    const secret = typeof label === "string" && fieldRule(label) === "hide";
    for (const [k, x] of entries) flattenJson(secret && /^value$/i.test(k) ? ONENET_HIDDEN : x, path ? `${path}.${k}` : k, out, depth + 1);
    return;
  }
  // Mais fundo que isto fica só o aviso: em texto corrido podia levar uma credencial
  out.push([path || ONENET_RAW_BODY, v && typeof v === "object" ? "[demasiado fundo]" : String(v)]);
}

/** Corpo → pares. JSON e formulário abrem-se; o resto (XML, texto) fica inteiro em "(corpo)". PURA. */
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

/** Cabeçalhos de qualquer pedido HTTP, os das credenciais e os que a Vercel, o Railway ou um proxy acrescentam (alguns com o IP ou com segredos). */
const USUAL_HEADERS = /^(authorization|cookie|set-cookie|host|connection|keep-alive|accept|accept-.*|user-agent|content-type|content-length|content-encoding|transfer-encoding|cache-control|pragma|date|expect|te|trailer|upgrade|upgrade-insecure-requests|priority|dnt|via|forwarded|if-.*|proxy-.*|sec-.*|cf-.*|cdn-.*|x-vercel-.*|x-now-.*|x-railway-.*|x-middleware-.*|x-matched-path|x-invocation-id|x-forwarded(-.*)?|x-real-ip|x-request-start|x-client-ip|x-cluster-client-ip|true-client-ip|fastly-client-ip|client-ip|x-original-forwarded-for|x-envoy-.*|x-amzn-trace-id|x-request-id|traceparent|tracestate|baggage)$/;
/** Só os cabeçalhos fora do habitual: podem trazer dados da chamada. PURA. */
export function unusualHeaders(headers: Record<string, string | string[] | undefined>): OneNetPair[] {
  const out: OneNetPair[] = [];
  for (const [k, v] of Object.entries(headers)) {
    if (v === undefined || USUAL_HEADERS.test(k.toLowerCase())) continue;
    const t = Array.isArray(v) ? v.join(", ") : v;
    // o Node entrega os bytes em Latin-1: se forem UTF-8, volta a lê-los como tal
    out.push([k, /^[\x00-\xff]*$/.test(t) ? decodeBytes(Uint8Array.from(t, (c) => c.charCodeAt(0))) : t]);
  }
  return out;
}

// ─── O que se esconde de um aviso que entrou ────────────────────────────────
// Por VALOR: a palavra-passe usada, em qualquer sítio (`makeHider`). Por NOME:
// só o que é mesmo um segredo. Tudo o resto fica à vista (userId, callKey…): é
// para ver isso que esta fase existe.

/** Último pedaço de "call[0].xsi:password" → "password"; índices de lista e "value"/"text" não contam. PURA. */
function leafName(name: string): string {
  const parts = name.split(/[.:/[\]]+/).filter(Boolean);
  while (parts.length > 1 && /^(\d+|value|#?text|_|\$)$/i.test(parts[parts.length - 1])) parts.pop();
  return parts.pop() ?? "";
}
/** O que o ecrã mostra do valor deste campo: "hide" (segredo), "mask" (key, sig ou pin sozinhos) ou "show". PURA. */
export function fieldRule(name: string): "hide" | "mask" | "show" {
  // só o fim do nome: um nome enorme prendia o servidor
  const leaf = leafName(name.slice(-200)).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "").replace(/\d+$/, "");
  if (/((password|passwd|pwd|pass)(hash)?|psw|passcode|passphrase|palavrapasse|senha|secret|segredo|token|jwt|cookie|credentials|authorization|(api|access|private|secret|auth)key)$|^(user)?pw$/.test(leaf) && !/(com|by)pass$/.test(leaf)) return "hide";
  return /^(key|sig|pin)$/.test(leaf) ? "mask" : "show";
}
/** O valor como se guarda. Mascarado: comprimento e últimos 4 (num valor curto, só o comprimento). PURA. */
export function shownValue(name: string, value: string): string {
  if (!value) return value;
  const rule = fieldRule(name);
  if (rule === "hide") return ONENET_HIDDEN;
  if (rule === "mask") return `[${value.length} car.${value.length > 8 ? `, …${value.slice(-4)}` : ""}]`;
  return value;
}

/**
 * Esconde o conteúdo inteiro dos elementos XML que são segredos, com CDATA e
 * elementos lá dentro. Percorre o texto uma só vez (sem recuos); um elemento por
 * fechar fica escondido até ao fim. PURA.
 */
function redactXml(text: string): string {
  if (!text.includes("<")) return text;
  // <param name="password" value="…"/> e <field name="password">…</field>: conta o atributo "name"
  const attr = (attrs: string, name: RegExp) => { const a = name.exec(attrs); return a ? a[1] ?? a[2] ?? "" : null; };
  const re = /<!\[CDATA\[|<!--|<(\/?)([\w:.-]{1,100})(?=[\s/>])([^<>]*)>/g;
  let out = "";
  let pos = 0;
  let open: { name: string; depth: number } | null = null;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (!m[2]) { // CDATA ou comentário dentro de um segredo: salta-se até ao fim dele. Fora, varre-se por dentro (pode trazer outro XML)
      if (!open) continue;
      const close = m[0] === "<!--" ? "-->" : "]]>";
      const end = text.indexOf(close, re.lastIndex);
      if (end < 0) break;
      re.lastIndex = end + 3;
      continue;
    }
    const closing = m[1] === "/";
    const empty = m[3].endsWith("/");
    if (open) {
      if (m[2] !== open.name || empty) continue;
      open.depth += closing ? -1 : 1;
      if (open.depth > 0) continue;
      if (text.slice(pos, m.index).trim()) out += ONENET_HIDDEN;
      pos = m.index;
      open = null;
    } else if (!closing) {
      const named = fieldRule(attr(m[3], /\sname=(?:"([^"]*)"|'([^']*)')/i) ?? "") === "hide";
      const inValue = named && attr(m[3], /\svalue=(?:"([^"]*)"|'([^']*)')/i) !== null;
      if (!inValue && (empty || !(named || fieldRule(m[2]) === "hide"))) continue;
      const tag = inValue ? m[0].replace(/(\svalue=)(?:"[^"]*"|'[^']*')/i, `$1"${ONENET_HIDDEN}"`) : m[0];
      out += text.slice(pos, m.index) + tag;
      pos = re.lastIndex;
      if (!empty && !inValue) open = { name: m[2], depth: 1 };
    }
  }
  return out + (open ? ONENET_HIDDEN : text.slice(pos));
}

/** Tira os segredos de um corpo em texto (XML, multipart, "chave: valor"). PURA. */
export function redactText(text: string): string {
  return redactXml(text)
    .replace(/(<((?:[\w.-]{1,60}:)?(?:key|sig|pin))(?:\s[^<>]*)?>)(?:<!\[CDATA\[([^\]]*)\]\]>|([^<]+))/gi, (_all, tag: string, name: string, cdata?: string, plain?: string) => `${tag}${shownValue(name, cdata ?? plain ?? "")}`)
    .replace(/(name="([^"]*)"[^\r\n]*(?:\r?\n[^\r\n]+)*\r?\n\r?\n)([\s\S]*?)(?=\r?\n--)/g, (_all, head: string, name: string, value: string) => `${head}${shownValue(name, value)}`)
    .replace(/(["']?)((?:[\w.-]{1,60}:)?[\p{L}\w.-]{1,60})\1(\s{0,5}[=:]\s{0,5})("[^"]*"|'[^']*'|(?:(?:basic|bearer|digest)\s+)?[^\s&;,<>"']+)/giu, (all, q: string, name: string, sep: string, value: string) =>
      (fieldRule(name) === "show" ? all : `${q}${name}${q}${sep}${shownValue(name, value.replace(/^(["'])([\s\S]*)\1$/, "$2"))}`));
}

/**
 * Esconde estes valores onde quer que apareçam, com ou sem codificação de URL
 * ("%2B"), sem olhar a maiúsculas. Os muito curtos não contam: apagavam tudo. PURA.
 */
export function makeHider(secrets: string[]): (s: string) => string {
  const enc = new TextEncoder();
  const patterns = [...new Set(secrets)].filter((x) => x.length >= 6).map((x) => Array.from(x, (ch) => {
    const pct = Array.from(enc.encode(ch), (b) => `%${b.toString(16).padStart(2, "0")}`).join("");
    return `(?:${ch.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&")}|${pct})`;
  }).join(""));
  if (!patterns.length) return (s) => s;
  const re = new RegExp(patterns.join("|"), "gi");
  return (s) => s.replace(re, ONENET_HIDDEN);
}

// ─── Tetos ──────────────────────────────────────────────────────────────────

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

/**
 * O que se guarda de um aviso: tudo pela ordem em que veio, menos os segredos
 * (`hide` por valor, `shownValue` por nome). Acima dos tetos corta e marca
 * `cut`; os cabeçalhos contam antes do corpo, que é o que pode ser enorme. PURA.
 */
export function buildParams(input: { query: OneNetPair[]; headers?: OneNetPair[]; body?: OneNetPair[] }, hide: (s: string) => string = (s) => s): OneNetParams {
  let n = 0;
  let total = 0;
  let cut = false;
  const take = (pairs: OneNetPair[]): OneNetPair[] => {
    const out: OneNetPair[] = [];
    for (const [k, v] of pairs) {
      if (n >= ONENET_LIMITS.params || total >= ONENET_LIMITS.total) { cut = true; break; }
      const safeName = hide(k.slice(0, 5000)); // muito acima do que se guarda (100)
      const safeValue = shownValue(k, hide(v));
      const name = clip(safeName, ONENET_LIMITS.name);
      const value = clip(safeValue, Math.min(k === ONENET_RAW_BODY ? ONENET_LIMITS.total : ONENET_LIMITS.value, ONENET_LIMITS.total - total));
      if (name !== safeName || value !== safeValue) cut = true;
      n += 1;
      total += name.length + value.length;
      out.push([name, value]);
    }
    return out;
  };
  const query = take(input.query);
  const headers = take(input.headers ?? []);
  const body = take(input.body ?? []);
  return { query, body, headers, cut };
}

/** O caminho depois do endereço base, sem a query e sem a palavra-passe usada. PURA. */
export const eventPath = (path: string, hide: (s: string) => string = (s) => s): string => clip(hide(path) || "/", 480);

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

export type OneNetState = "off" | "no_credential" | "waiting" | "receiving" | "stale";
/** Em que ponto está a ligação. Um teste sem dados não conta como evento; "stale" = o último tem mais de 24 h. PURA. */
export function oneNetState(s: { enabled: boolean; hasCredential: boolean; lastEventAt: string | null }, now: number): OneNetState {
  if (!s.enabled) return "off";
  if (!s.hasCredential) return "no_credential";
  if (!s.lastEventAt) return "waiting";
  return now - Date.parse(s.lastEventAt) > 24 * 3600_000 ? "stale" : "receiving";
}

/** "há 12 s", "há 5 min", "há 3 h", "há 4 dias". PURA. */
export function agoText(iso: string, now: number): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return `há ${s} s`;
  if (s < 3600) return `há ${Math.floor(s / 60)} min`;
  if (s < 48 * 3600) return `há ${Math.floor(s / 3600)} h`;
  return `há ${Math.floor(s / 86_400)} dias`;
}
