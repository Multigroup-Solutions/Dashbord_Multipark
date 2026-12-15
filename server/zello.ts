import crypto from "crypto";
import { MAX_PLAUSIBLE_KMH, MIN_IMPLICIT_GAP_S, zelloAccuracyOk, zelloBattery, zelloSpeedKmh, zelloTimestamp } from "./zelloGps";
import { ENV } from "./_core/env";
import { fetchWithTimeout } from "./_core/fetchWithTimeout";

const NETWORK = process.env.ZELLO_NETWORK ?? "airpark";
const BASE_URL = `https://${NETWORK}.zellowork.com`;
const USERNAME = process.env.ZELLO_USERNAME ?? "";
const PASSWORD = process.env.ZELLO_PASSWORD ?? "";

// Session management — reuse sid across calls
let currentSid: string | null = null;
let sidExpiresAt = 0;

/** Get a fresh token + sid from Zello */
async function getToken(): Promise<{ token: string; sid: string }> {
  const res = await fetchWithTimeout(`${BASE_URL}/user/gettoken`);
  const data = await res.json();
  if (data.status !== "OK") throw new Error(`Zello gettoken failed: ${data.status}`);
  return { token: data.token, sid: data.sid };
}

/** Authenticate and get a valid session */
async function authenticate(): Promise<string> {
  // Reuse session if still valid (sessions last ~10 min, we refresh every 8)
  if (currentSid && Date.now() < sidExpiresAt) return currentSid;

  const apiKey = ENV.zelloApiKey;
  if (!apiKey) throw new Error("ZELLO_API_KEY not configured");
  if (!USERNAME) throw new Error("ZELLO_USERNAME not configured");
  if (!PASSWORD) throw new Error("ZELLO_PASSWORD not configured");

  const { token, sid } = await getToken();

  // Hash: md5(md5(password) + token + api_key)
  const md5pass = crypto.createHash("md5").update(PASSWORD).digest("hex");
  const combined = md5pass + token + apiKey;
  const authHash = crypto.createHash("md5").update(combined).digest("hex");

  const params = new URLSearchParams({ username: USERNAME, password: authHash });
  const res = await fetchWithTimeout(`${BASE_URL}/user/login?sid=${sid}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString(),
  });
  const data = await res.json();
  if (data.status !== "OK") throw new Error(`Zello login failed: ${data.status}`);

  currentSid = sid;
  sidExpiresAt = Date.now() + 8 * 60 * 1000; // 8 minutes
  return sid;
}

/**
 * Teste barato (Integrações → Testar): gettoken + login, sem ler dados.
 * Força uma sessão nova para testar mesmo as credenciais atuais.
 */
export async function testZelloLogin(): Promise<void> {
  currentSid = null;
  sidExpiresAt = 0;
  await authenticate();
}

/** O corpo da resposta; se não for JSON (ex.: a página de um 502), o erro diz o estado HTTP. */
async function readZelloJson(res: Response): Promise<any> {
  const text = await res.text();
  try { return JSON.parse(text); } catch { throw new Error(`O Zello respondeu HTTP ${res.status} sem JSON.`); }
}

/** Helper to make authenticated GET requests */
async function zelloGet(path: string, params?: Record<string, string>): Promise<any> {
  return (await zelloGetWithStatus(path, params)).data;
}

async function zelloGetWithStatus(path: string, params?: Record<string, string>): Promise<{ httpStatus: number; data: any }> {
  const sid = await authenticate();
  const url = new URL(`${BASE_URL}/${path}`);
  url.searchParams.set("sid", sid);
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      url.searchParams.set(k, v);
    }
  }
  const res = await fetchWithTimeout(url.toString());
  const data = await readZelloJson(res);

  // If session expired, retry once
  if (data?.code === "301") {
    currentSid = null;
    sidExpiresAt = 0;
    const newSid = await authenticate();
    url.searchParams.set("sid", newSid);
    const retryRes = await fetchWithTimeout(url.toString());
    return { httpStatus: retryRes.status, data: await readZelloJson(retryRes) };
  }

  return { httpStatus: res.status, data };
}

/**
 * Muda o nome que aparece (full_name) de um utilizador do Zello — é o nome que
 * se vê no mapa e nos canais. Usado para o PDA mostrar quem o tem agora.
 * POST user/save (só name + full_name: o resto do utilizador não muda).
 */
export async function setZelloUserFullName(username: string, fullName: string): Promise<void> {
  const call = async (sid: string) => {
    const res = await fetchWithTimeout(`${BASE_URL}/user/save?sid=${sid}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ name: username, full_name: fullName }).toString(),
    });
    return res.json();
  };
  let data = await call(await authenticate());
  if (data?.code === "301") { currentSid = null; sidExpiresAt = 0; data = await call(await authenticate()); }
  if (data?.status !== "OK") throw new Error(`Zello user/save falhou: ${data?.status ?? "?"}`);
}

// ============ PUBLIC API ============

export interface ZelloUser {
  name: string;
  email: string;
  phone: string;
  fullName: string;
  job: string;
  admin: boolean;
  channels: string[];
  geotrackingOff: boolean;
}

export interface ZelloLocation {
  username: string;
  displayName: string;
  latitude: number;
  longitude: number;
  speed: number; // km/h
  heading: number;
  altitude: number;
  batteryLevel: number;
  chargingStatus: number;
  signalStrength: number;
  accuracy: number;
  status: string;
  lastReport: number; // epoch seconds
  lastReportDelay: number;
}

export interface ZelloChannel {
  name: string;
  count: number;
  isShared: boolean;
  isDispatch: boolean;
}

export function isZelloConfigured(): boolean {
  return !!(ENV.zelloApiKey && USERNAME && PASSWORD);
}

/** Get all users in the network */
export async function getZelloUsers(): Promise<ZelloUser[]> {
  if (!isZelloConfigured()) return [];
  const data = await zelloGet("user/get");
  if (data.status !== "OK") throw new Error(`Zello user/get failed: ${data.status}`);
  return (data.users || []).map((u: any) => ({
    name: u.name,
    email: u.email || "",
    phone: u.phone || u.profile_phone || "",
    fullName: u.full_name || u.name,
    job: u.job || "",
    admin: !!u.admin,
    channels: u.channels || [],
    geotrackingOff: !!u.geotracking_off,
  }));
}

/**
 * Contas Zello excluídas do GPS (Definições → "Contas Zello excluídas do GPS").
 * Nunca lança: sem definição (ou erro) → ninguém excluído.
 */
export async function loadZelloGpsExclusions(): Promise<Set<string>> {
  try {
    const { getSetting } = await import("./appSettings");
    const { ZELLO_GPS_EXCLUDED_KEY, zelloExclusionSet } = await import("../shared/appSettings");
    return zelloExclusionSet(await getSetting(ZELLO_GPS_EXCLUDED_KEY));
  } catch (err) {
    console.warn("[zello] ler as contas excluídas do GPS falhou (ninguém excluído):", err);
    return new Set();
  }
}

/** Utilizadores Zello que entram no GPS (fora só os da lista explícita). */
export async function getZelloGpsUsers(): Promise<ZelloUser[]> {
  const [users, excluded] = await Promise.all([getZelloUsers(), loadZelloGpsExclusions()]);
  const { isZelloGpsExcluded } = await import("../shared/appSettings");
  return users.filter((u) => !isZelloGpsExcluded(u.name, excluded));
}

/** Get all channels */
export async function getZelloChannels(): Promise<ZelloChannel[]> {
  if (!isZelloConfigured()) return [];
  const data = await zelloGet("channel/get");
  if (data.status !== "OK") throw new Error(`Zello channel/get failed: ${data.status}`);
  return (data.channels || []).map((c: any) => ({
    name: c.name,
    count: parseInt(c.count, 10) || 0,
    isShared: !!c.is_shared,
    isDispatch: !!c.is_dispatch,
  }));
}

/** Get current GPS locations of all active users */
export async function getZelloLocations(): Promise<ZelloLocation[]> {
  if (!isZelloConfigured()) return [];
  // (máx. 100 por pedido: ZELLO_LOCATIONS_MAX — quem não couber pede-se à parte, getZelloUserLocationOf)
  const data = await zelloGet("location/get", { filter: "none", max: "100" });
  if (data.status !== "OK") throw new Error(`Zello location/get failed: ${data.status}`);
  return (data.locations || []).map(mapZelloLocation);
}

/** location/get devolve no máximo isto (o resto fica de fora da lista). */
export const ZELLO_LOCATIONS_MAX = 100;

/** Uma posição do Zello (location/get ou location/getuser) no formato da app. PURA. */
export function mapZelloLocation(l: any): ZelloLocation {
  return {
    username: l.username || l.name || "",
    displayName: l.displayName || l.display_name || l.username || "",
    latitude: parseFloat(l.latitude) || 0,
    longitude: parseFloat(l.longitude) || 0,
    // A API já devolve km/h (antes multiplicava-se por 3,6 — velocidades malucas)
    speed: zelloSpeedKmh(l),
    heading: parseFloat(l.heading) || 0,
    altitude: parseFloat(l.altitude) || 0,
    // A API usa camelCase; os nomes com _ ficam só como recurso
    batteryLevel: zelloBattery(l),
    chargingStatus: parseInt(l.chargingStatus ?? l.charging_status, 10) || 0,
    signalStrength: parseInt(l.signalStrength ?? l.signal_strength, 10) || 0,
    accuracy: parseFloat(l.accuracy) || 0,
    status: l.status || "unknown",
    lastReport: parseInt(l.lastReport ?? l.last_report, 10) || 0,
    lastReportDelay: parseInt(l.lastReportDelay ?? l.last_report_delay, 10) || 0,
  };
}

/**
 * Resposta de location/getuser/{username} → a posição desse utilizador, ou
 * null. Aceita `location: {...}`, `locations: [...]` ou a posição no topo;
 * outra pessoa (username diferente) ou sem latitude/longitude → null. PURA.
 */
export function parseZelloUserLocation(data: any, username: string): ZelloLocation | null {
  if (!data || typeof data !== "object") return null;
  if (data.status != null && String(data.status) !== "OK") return null;
  const key = String(username ?? "").trim().toLowerCase();
  const cands = [data.location, ...(Array.isArray(data.locations) ? data.locations : []), data].filter((x) => x && typeof x === "object");
  for (const c of cands) {
    if (c.latitude == null || c.longitude == null || c.latitude === "" || c.longitude === "") continue;
    const u = c.username ?? c.name;
    if (u != null && String(u).trim().toLowerCase() !== key) continue;
    return mapZelloLocation({ ...c, username: c.username ?? c.name ?? username });
  }
  return null;
}

/** Posição de UM utilizador (para quem não coube nos 100 de location/get). null = sem posição. */
export async function getZelloUserLocationOf(username: string): Promise<ZelloLocation | null> {
  if (!isZelloConfigured()) return null;
  return parseZelloUserLocation(await getZelloUserLocation(username), username);
}

/**
 * O que está mal numa resposta do histórico GPS, ou null se serve. Um erro do
 * Zello (500 em JSON, por exemplo) não pode passar por "dia sem pontos": até
 * dez 2026 passava, e a recolha gravava zeros por cima do que já havia. PURA.
 */
export function zelloHistoryProblem(httpStatus: number, data: any): string | null {
  const said = data && typeof data === "object" && (data.status != null || data.code != null) ? ` (${[data.code, data.status].filter((x) => x != null).map((x) => String(x).slice(0, 60)).join(" ")})` : "";
  if (httpStatus < 200 || httpStatus >= 300) return `O Zello respondeu HTTP ${httpStatus}${said}.`;
  if (!data || typeof data !== "object") return "O Zello respondeu num formato inesperado.";
  if ((data.status != null && String(data.status) !== "OK") || (data.code != null && String(data.code) !== "200") || data.error) return `O Zello respondeu com erro${said}.`;
  if (Array.isArray(data.features)) return null;
  // sem GeoJSON, só serve o "não há posições" dito com todas as letras
  if (String(data.status) === "OK" && Array.isArray(data.locations) && data.locations.length === 0) return null;
  return "O Zello respondeu num formato inesperado.";
}

/** Get location history for a specific user. Lança se o Zello responder com erro (nunca devolve um erro como "sem pontos"). */
export async function getZelloUserHistory(
  username: string,
  startTs: number,
  endTs: number
): Promise<any> {
  if (!isZelloConfigured()) return { locations: [] };
  const { httpStatus, data } = await zelloGetWithStatus(`location/getuser/${encodeURIComponent(username)}/history`, {
    start_ts: String(startTs),
    end_ts: String(endTs),
    format: "geojson",
    speedUnits: "kmh",
  });
  const problem = zelloHistoryProblem(httpStatus, data);
  if (problem) throw new Error(problem);
  return data;
}

/** Get current location for a specific user */
export async function getZelloUserLocation(username: string): Promise<any> {
  if (!isZelloConfigured()) return { locations: [] };
  const data = await zelloGet(`location/getuser/${encodeURIComponent(username)}`);
  return data;
}

export interface ZelloShiftSummary {
  km: number;
  avgSpeed: number;
  maxSpeed: number;
  /** minutos SEM reports do Zello dentro do turno (gaps > 10 min + pontas) */
  offlineMinutes: number;
  /** minutos com o Zello a reportar */
  onlineMinutes: number;
  points: number;
}

/**
 * Resumo do turno de um condutor a partir do histórico GPS do Zello:
 * km percorridos, velocidades e tempo com o Zello desligado (sem reports).
 * Usado no check-out do ponto — melhor esforço, nunca deve rebentar o ponto.
 */
export async function summarizeZelloShift(
  username: string,
  start: Date,
  end: Date
): Promise<ZelloShiftSummary | null> {
  if (!isZelloConfigured()) return null;
  const startTs = Math.floor(start.getTime() / 1000);
  const endTs = Math.floor(end.getTime() / 1000);
  if (endTs <= startTs) return null;
  const shiftMinutes = Math.round((endTs - startTs) / 60);

  const data = await getZelloUserHistory(username, startTs, endTs);
  const features: any[] = Array.isArray(data?.features) ? data.features : [];

  // Extrai pontos (ts, speed, lat/lon) — mesmo parsing do job diário
  const pts: { ts: number; speed: number; lat: number | null; lon: number | null }[] = [];
  for (const f of features) {
    const p = f.properties || {};
    const ts = zelloTimestamp(p);
    if (ts <= 0) continue;
    const speed = zelloAccuracyOk(p) ? zelloSpeedKmh(p) : 0; // já em km/h
    let lat: number | null = null, lon: number | null = null;
    if (f.geometry?.type === "Point" && Array.isArray(f.geometry.coordinates) && zelloAccuracyOk(p)) {
      const [gLon, gLat] = f.geometry.coordinates;
      if (Number.isFinite(gLat) && Number.isFinite(gLon) && (gLat !== 0 || gLon !== 0)) {
        lat = gLat; lon = gLon;
      }
    }
    pts.push({ ts, speed, lat, lon });
  }
  pts.sort((a, b) => a.ts - b.ts);

  // Sem um único report durante o turno = Zello desligado o turno inteiro
  if (pts.length === 0) {
    return { km: 0, avgSpeed: 0, maxSpeed: 0, offlineMinutes: shiftMinutes, onlineMinutes: 0, points: 0 };
  }

  const haversine = (lat1: number, lon1: number, lat2: number, lon2: number) => {
    const R = 6371, dLat = ((lat2 - lat1) * Math.PI) / 180, dLon = ((lon2 - lon1) * Math.PI) / 180;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  };

  // km e velocidades (mesmos filtros de ruído do job diário: gap < 1h,
  // salto < 2 km entre reports, velocidade implícita ≤ 150 km/h)
  let km = 0, maxSpeed = 0, speedSum = 0, speedCount = 0;
  const implicit: number[] = [];
  let lastFix: { ts: number; lat: number; lon: number } | null = null;
  for (const cur of pts) {
    if (cur.speed > 0 && cur.speed <= 150) { speedSum += cur.speed; speedCount++; if (cur.speed > maxSpeed) maxSpeed = cur.speed; }
    if (cur.lat != null && cur.lon != null) {
      if (lastFix) {
        const gapS = cur.ts - lastFix.ts;
        const segKm = haversine(lastFix.lat, lastFix.lon, cur.lat, cur.lon);
        if (gapS > 0 && gapS < 3600 && segKm < 2) {
          const implKmh = (segKm / gapS) * 3600;
          if (implKmh <= MAX_PLAUSIBLE_KMH) { km += segKm; if (implKmh > 3 && gapS >= MIN_IMPLICIT_GAP_S) implicit.push(implKmh); }
        }
      }
      lastFix = { ts: cur.ts, lat: cur.lat, lon: cur.lon };
    }
  }
  if (speedCount === 0 && implicit.length > 0) {
    speedSum = implicit.reduce((s, v) => s + v, 0);
    speedCount = implicit.length;
    maxSpeed = Math.max(...implicit);
  }

  // Offline: gaps > 10 min entre reports consecutivos, mais as pontas
  // (entrada→1º report e último report→saída)
  const GAP_S = 10 * 60;
  let offlineS = 0;
  if (pts[0].ts - startTs > GAP_S) offlineS += pts[0].ts - startTs;
  for (let i = 1; i < pts.length; i++) {
    const dt = pts[i].ts - pts[i - 1].ts;
    if (dt > GAP_S) offlineS += dt;
  }
  if (endTs - pts[pts.length - 1].ts > GAP_S) offlineS += endTs - pts[pts.length - 1].ts;
  const offlineMinutes = Math.min(shiftMinutes, Math.round(offlineS / 60));

  return {
    km: Math.round(km * 100) / 100,
    avgSpeed: speedCount > 0 ? Math.round((speedSum / speedCount) * 100) / 100 : 0,
    maxSpeed: Math.round(maxSpeed * 100) / 100,
    offlineMinutes,
    onlineMinutes: Math.max(0, shiftMinutes - offlineMinutes),
    points: pts.length,
  };
}

// ─── Histórico de mensagens (Rádio, 32a) ────────────────────────────────────

/** POST autenticado (form), com nova sessão se a atual expirou (code 301). */
async function zelloPost(path: string, form: Record<string, string>): Promise<any> {
  const call = async (sid: string) => {
    const res = await fetchWithTimeout(`${BASE_URL}/${path}?sid=${sid}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(form).toString(),
    });
    return res.json();
  };
  let data = await call(await authenticate());
  if (data?.code === "301") { currentSid = null; sidExpiresAt = 0; data = await call(await authenticate()); }
  return data;
}

export interface ZelloHistoryFilter {
  startTs: number; endTs: number;
  sender?: string; recipient?: string; viaChannel?: string;
  type?: "voice" | "image" | "call_alert";
  max?: number; start?: number;
}

/**
 * history/getmetadata: mensagens guardadas no Zello (voz, imagem, alerta)
 * entre start_ts e end_ts (segundos), mais antigas primeiro. Traz a
 * transcrição do Zello quando a rede a tem ligada.
 */
export async function getZelloHistoryMetadata(f: ZelloHistoryFilter): Promise<{ messages: any[]; total: number | null }> {
  if (!isZelloConfigured()) throw new Error("Zello não configurado");
  const form: Record<string, string> = {
    start_ts: String(Math.floor(f.startTs)), end_ts: String(Math.floor(f.endTs)),
    max: String(Math.max(1, Math.min(f.max ?? 100, 500))), start: String(Math.max(0, f.start ?? 0)),
    sort: "ts", sort_order: "asc",
  };
  if (f.sender) form.sender = f.sender;
  if (f.recipient) form.recipient = f.recipient;
  if (f.viaChannel) form.via_channel = f.viaChannel;
  if (f.type) form.type = f.type;
  const data = await zelloPost("history/getmetadata", form);
  if (data?.status !== "OK") throw new Error(`Zello history/getmetadata falhou: ${data?.status ?? "?"}`);
  const total = Number(data.total ?? data.count);
  return { messages: Array.isArray(data.messages) ? data.messages : [], total: Number.isFinite(total) ? total : null };
}

/**
 * 36a: descarrega pelo servidor o ficheiro de um link do getmedia. O browser
 * a abrir o link diretamente ficava a "0 segundos" (o Zello pode pedir a
 * sessão). Tenta sem e, se o Zello recusar ou não vier áudio, com a sessão.
 * Só links do Zello; confirma pelos primeiros bytes que é mesmo áudio.
 */
export async function downloadZelloMedia(url: string, maxBytes = 8 * 1024 * 1024): Promise<{ bytes: Buffer; mime: string }> {
  const { sniffAudioMime } = await import("../shared/radioCross");
  const u = new URL(url);
  if (!/(^|\.)zellowork\.com$/.test(u.hostname)) throw new Error("O áudio não veio do Zello.");
  const get = async (withSid: boolean) => {
    const target = new URL(u.toString());
    if (withSid) target.searchParams.set("sid", await authenticate());
    const res = await fetchWithTimeout(target.toString(), { redirect: "follow", timeoutMs: 20_000 });
    const bytes = res.ok ? Buffer.from(await res.arrayBuffer()) : Buffer.alloc(0);
    return { status: res.status, bytes, mime: res.ok ? sniffAudioMime(bytes) : null };
  };
  let r = await get(false);
  if (!r.mime) r = await get(true);
  if (r.status < 200 || r.status >= 300) throw new Error(`O Zello não deu o áudio (erro ${r.status}).`);
  if (!r.bytes.length) throw new Error("O áudio veio vazio do Zello.");
  if (!r.mime) throw new Error("O Zello não devolveu um áudio (veio outra coisa no lugar do ficheiro).");
  if (r.bytes.length > maxBytes) throw new Error("O áudio é grande demais.");
  return { bytes: r.bytes, mime: r.mime };
}

/**
 * history/getmedia: link temporário do áudio (MP3) ou da imagem. Enquanto o
 * Zello o prepara devolve "Waiting"/"Working" com o progresso.
 */
export async function getZelloMedia(key: string): Promise<{ ready: boolean; url: string | null; progress: number | null; expires: number | null; status: string }> {
  if (!isZelloConfigured()) throw new Error("Zello não configurado");
  const data = await zelloGet(`history/getmedia/key/${encodeURIComponent(key)}`);
  const status = String(data?.status ?? "?");
  if (status !== "OK" && status !== "Waiting" && status !== "Working") throw new Error(`Zello history/getmedia falhou: ${status}`);
  const url = typeof data?.url === "string" && /^https?:\/\//.test(data.url) ? data.url : null;
  return { ready: status === "OK" && !!url, url, progress: data?.progress == null ? null : Number(data.progress), expires: data?.expires == null ? null : Number(data.expires), status };
}

