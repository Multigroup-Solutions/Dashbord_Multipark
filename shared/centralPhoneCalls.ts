/**
 * Central Vodafone, fase 2 — dos avisos do portal One Net às chamadas.
 * Regras PURAS; quem lê e escreve é server/centralOneNetCalls.ts.
 *
 * O que se sabe (avisos reais, dezembro de 2026): cada aviso traz `sessionId`,
 * `target` (o nosso número), `remote` (o outro lado) e `event`:
 *  - IncomingCall / OutgoingCall: começou;
 *  - Connected: atendida; Disconnected: acabou (atendida, ou feita e ninguém atendeu);
 *  - MissedCall: recebida que ninguém atendeu, tocando até ao fim ou rejeitada
 *    (não se distinguem). Vem em vez do Disconnected.
 * Sem "Eventos avançados de tratamento de chamadas" no portal só vinha o
 * começo. Um evento que não se conheça não muda nada: o aviso cru fica guardado.
 */
import { normalizePhoneE164 } from "./phone";
import type { OneNetParams } from "./centralOneNet";

export const CENTRAL_CALLS_FLAG = "CENTRAL_ONENET_CALLS";
export const CENTRAL_POPUP_FLAG = "CENTRAL_ONENET_POPUP";
/** Desligado: só o super admin vê as chamadas novas (lista, perdidas, contagem, aviso no ecrã). Fase 3A, decisão de 18 dez 2026. */
export const CENTRAL_TEAM_FLAG = "CENTRAL_ONENET_TEAM";

/** Só com o aviso do início, ao fim disto deixa de estar "a tocar": não se sabe como acabou. */
export const CENTRAL_NO_NEWS_MIN = 5;
/** Atendida e sem aviso do fim, ao fim disto deixa de estar "em curso". */
export const CENTRAL_NO_END_H = 6;
/** Até onde vai a lista das perdidas. */
export const CENTRAL_MISSED_DAYS = 30;
/** De quanto em quanto tempo o browser pergunta o que está a tocar: com uma chamada no ecrã, só à espera do sinal do stream, e sem stream. */
export const centralRingPollMs = (o: { stream: boolean; onScreen: boolean }): number => (!o.stream ? 10_000 : o.onScreen ? 15_000 : 60_000);
/** O aviso no ecrã: nunca mais do que isto a tocar, e isto depois de atendida. */
export const CENTRAL_POPUP_RING_S = 90;
export const CENTRAL_POPUP_ANSWERED_S = 8;
export const CENTRAL_CALL_STREAM_PATH = "/api/central/calls/stream";

// ─── Números ────────────────────────────────────────────────────────────────

/** Até 6 algarismos é sempre um número interno (510, 410…). */
const INTERNAL_MAX_DIGITS = 6;
/**
 * Sem espaço nem "+" à frente, até 8 algarismos também é interno: os curtos dos
 * computadores ("Cliente PC") têm de 4 a 8 algarismos, e um de 8 era lido como
 * estrangeiro (fase 3A, 17 dez 2026). Os de fora chegam sempre com o espaço.
 */
export const INTERNAL_BARE_MAX_DIGITS = 8;

/**
 * Um número como a Vodafone o manda. Os de fora chegam com um espaço à frente
 * (" 351…"), que é o "+" perdido pelo caminho: espaço ou "+" antes do primeiro
 * algarismo = número internacional completo. Por isso NÃO se pode cortar os
 * espaços antes de olhar. Sem nenhum dos dois: até 8 algarismos é interno, 9
 * algarismos são de Portugal, "00…" e "0…" seguem a regra geral, e o resto já
 * traz o indicativo. Nunca depende da lista de números da central. PURA.
 */
export function readCentralNumber(raw: unknown): { e164: string | null; internal: string | null } {
  const text = typeof raw === "string" ? raw.normalize("NFKC") : "";
  const international = /^\s+\d|^\s*\+/.test(text);
  const digits = text.replace(/[\s().-]/g, "").replace(/^\+/, "");
  if (!/^\d+$/.test(digits)) return { e164: null, internal: null };
  if (/^0+$/.test(digits)) return { e164: null, internal: null }; // só zeros: é um número oculto
  if (digits.length <= INTERNAL_MAX_DIGITS || (!international && digits.length <= INTERNAL_BARE_MAX_DIGITS)) return { e164: null, internal: digits };
  if (digits.startsWith("0")) return { e164: normalizePhoneE164(digits), internal: null };
  if (digits.length === 9 && !international) return { e164: `+351${digits}`, internal: null };
  return { e164: /^\d{8,15}$/.test(digits) ? `+${digits}` : null, internal: null };
}

/** O nosso número como chave: "510" fica "510"; " 351…", "+351…" e "351…" dão a mesma. PURA. */
export function centralTargetKey(raw: unknown): string | null {
  const n = readCentralNumber(raw);
  return n.e164 ?? n.internal ?? ((typeof raw === "string" ? raw.trim().slice(0, 64) : "") || null);
}

/**
 * O nome de um número interno, só para MOSTRAR. Cada pessoa tem mais do que um
 * número interno conforme o aparelho de onde liga (viu-se 410 e 1410): um de 4
 * algarismos sem nome próprio usa o dos últimos 3, se esse tiver nome. Nunca
 * serve para juntar chamadas nem para dar acesso. PURA.
 */
export function internalName(ext: string, named: ReadonlyMap<string, string>): string | null {
  return named.get(ext) ?? (ext.length === 4 ? named.get(ext.slice(1)) ?? null : null);
}

/**
 * A extensão "provável" de um curto sem nome próprio, só para MOSTRAR (marcado
 * como provável): um de 4 algarismos → os últimos 3 (1410 → 410); um de 5 que
 * acabe em "00" → os 3 primeiros (a regra dos computadores, extensão + 00:
 * 41000 → 410). Os outros não têm. PURA.
 */
export function probableExtension(ext: string): string | null {
  if (!/^\d+$/.test(ext)) return null;
  if (ext.length === 4) return ext.slice(1);
  if (ext.length === 5 && ext.endsWith("00")) return ext.slice(0, 3);
  return null;
}

/** Sem nenhum algarismo, ou só zeros (vazio, "anonymous", "0"…): o número veio oculto. PURA. */
export const isHiddenNumber = (raw: string | null | undefined): boolean => !/[1-9]/.test(raw ?? "");

// ─── Aviso → chamada ────────────────────────────────────────────────────────

export type CentralDirection = "in" | "out";
const EVENTS: Record<string, { start?: CentralDirection; connected?: true; ended?: true; missed?: true }> = {
  incomingcall: { start: "in" },
  outgoingcall: { start: "out" },
  connected: { connected: true },
  disconnected: { ended: true },
  missedcall: { missed: true },
};

/** Uma chamada num número da central; datas em UTC "AAAA-MM-DD HH:MM:SS.mmm" (comparam-se como texto). */
export interface CentralCallPatch {
  sessionId: string;
  target: string;
  remoteRaw: string | null;
  remoteE164: string | null;
  internal: boolean;
  direction: CentralDirection | null;
  originKey: string;
  startedAt: string;
  connectedAt: string | null;
  endedAt: string | null;
  missedAt: string | null;
}

/** O que um aviso diz da chamada; null se não disser nada que se perceba. PURA. */
export function patchOfNotice(notice: { id: number; at: string; params: Partial<OneNetParams> | null }): CentralCallPatch | null {
  const pairs = [...(notice.params?.query ?? []), ...(notice.params?.body ?? [])];
  const pick = (name: string) => pairs.find((p) => String(p?.[0]).toLowerCase() === name)?.[1];
  const event = EVENTS[String(pick("event") ?? "").toLowerCase().replace(/[^a-z]/g, "")];
  const sessionId = String(pick("sessionid") ?? "").trim().slice(0, 128);
  const target = centralTargetKey(pick("target"));
  if (!event || !sessionId || !target) return null;
  const remote = pick("remote");
  const number = readCentralNumber(remote);
  return {
    sessionId, target,
    remoteRaw: typeof remote === "string" && remote ? remote.slice(0, 64) : null,
    remoteE164: number.e164, internal: number.internal !== null,
    direction: event.start ?? (event.missed ? "in" : null),
    // o aviso do início manda sempre, depois o da perdida (que é de uma recebida); entre iguais, o mais antigo
    originKey: `${event.start ? 0 : event.missed ? 1 : 2}|${notice.at}|${String(notice.id).padStart(20, "0")}`,
    startedAt: notice.at, connectedAt: event.connected ? notice.at : null, endedAt: event.ended ? notice.at : null, missedAt: event.missed ? notice.at : null,
  };
}

const least = (a: string | null, b: string | null) => (a && b ? (a < b ? a : b) : a ?? b);
const greatest = (a: string | null, b: string | null) => (a && b ? (a > b ? a : b) : a ?? b);

/**
 * Junta dois pedaços da mesma chamada. Dá o mesmo por qualquer ordem e com
 * repetidos; o INSERT de server/centralOneNetCalls.ts segue a mesma regra. PURA.
 */
export function mergeCallPatches(a: CentralCallPatch, b: CentralCallPatch): CentralCallPatch {
  const origin = b.originKey < a.originKey ? b : a;
  return {
    ...origin,
    startedAt: least(a.startedAt, b.startedAt)!,
    connectedAt: least(a.connectedAt, b.connectedAt),
    endedAt: greatest(a.endedAt, b.endedAt),
    missedAt: least(a.missedAt, b.missedAt),
  };
}

/** Vários avisos → uma linha por chamada e número, sempre pela mesma ordem (duas instâncias não se prendem uma à outra). PURA. */
export function foldPatches(patches: CentralCallPatch[]): CentralCallPatch[] {
  const out = new Map<string, CentralCallPatch>();
  for (const p of patches) {
    const key = `${p.sessionId}\n${p.target}`;
    const prev = out.get(key);
    out.set(key, prev ? mergeCallPatches(prev, p) : p);
  }
  return [...out.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, p]) => p);
}

// ─── Estado ─────────────────────────────────────────────────────────────────

export type CentralCallState = "ringing" | "in_progress" | "answered" | "missed" | "answered_elsewhere" | "not_answered" | "unknown";

/**
 * Em que ponto está a chamada. Uma perdida precisa do aviso da perdida (ou do
 * fim, sem ter sido atendida): só com o início não se sabe, e diz-se isso. Se
 * houver "atendida" e "perdida" na mesma chamada, vale a atendida.
 * `elsewhere` = atendida noutro número (calcula-o a consulta). PURA.
 */
export function centralCallState(
  c: { direction: CentralDirection | null; startedAt: number; connectedAt: number | null; endedAt: number | null; missedAt: number | null; elsewhere?: boolean }, now: number,
): CentralCallState {
  if (c.connectedAt !== null) {
    if (c.endedAt !== null) return "answered";
    return now - c.connectedAt > CENTRAL_NO_END_H * 3600_000 ? "unknown" : "in_progress";
  }
  if (c.endedAt !== null || c.missedAt !== null) {
    if (c.direction === "out") return "not_answered";
    if (c.direction === "in") return c.elsewhere ? "answered_elsewhere" : "missed";
    return "unknown";
  }
  return now - c.startedAt > CENTRAL_NO_NEWS_MIN * 60_000 ? "unknown" : "ringing";
}

/** Segundos ao telefone (do atender ao fim), ou null se faltar uma ponta ou se o fim chegou antes do atender (não se sabe quanto durou). PURA. */
export function centralTalkSeconds(c: { connectedAt: number | null; endedAt: number | null }): number | null {
  return c.connectedAt === null || c.endedAt === null || c.endedAt < c.connectedAt ? null : Math.round((c.endedAt - c.connectedAt) / 1000);
}

/**
 * Quantas vezes alguém ligou, a partir das linhas (uma por número da central que
 * tocou): a mesma `sessionId` é uma só chamada e, do mesmo número de fora, as
 * que tocaram ao mesmo tempo também. `overlap: false` para os números ocultos:
 * duas ao mesmo tempo podem ser de pessoas diferentes. PURA.
 */
export function countCalls(rows: ReadonlyArray<{ sessionId: string; startedAt: number; stoppedAt: number }>, overlap = true): number {
  const sessions = new Map<string, { from: number; to: number }>();
  for (const r of rows) {
    const s = sessions.get(r.sessionId);
    sessions.set(r.sessionId, { from: Math.min(s?.from ?? r.startedAt, r.startedAt), to: Math.max(s?.to ?? r.stoppedAt, r.stoppedAt) });
  }
  if (!overlap) return sessions.size;
  let n = 0;
  let until = -Infinity;
  for (const s of [...sessions.values()].sort((a, b) => a.from - b.from)) {
    if (s.from >= until) n += 1;
    until = Math.max(until, s.to);
  }
  return n;
}

export const CENTRAL_STATE_LABELS: Record<CentralCallState, string> = {
  ringing: "A tocar", in_progress: "Em curso", answered: "Atendida", missed: "Perdida",
  answered_elsewhere: "Atendida noutro número", not_answered: "Não atenderam", unknown: "Sem informação",
};

/** "12 s", "1 min 05 s", "1 h 02 min". PURA. */
export function formatTalk(s: number | null): string {
  if (s === null) return "—";
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`;
  return `${Math.floor(s / 3600)} h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")} min`;
}

// ─── Reserva de quem liga ───────────────────────────────────────────────────

/** O carro está connosco, da recolha à entrega (os mesmos estados de server/multiparkDb/cashSweep.ts). */
const HERE = new Set(["CHECKING_IN", "CHECKED_IN", "MOVING", "PENDING_CHECKOUT", "CHECKING_OUT"]);
/** Já acabou ou nunca chegou a ser reserva. */
const OVER = new Set(["CHECKED_OUT", "PENDING"]);
/** Um atraso até aqui ainda é "a próxima". */
const LATE_MS = 12 * 3600_000;

/** A reserva atual (carro cá) ou, não havendo, a próxima. `checkIn` em ms. PURA. */
export function currentOrNextBooking<T extends { status: string | null; checkIn: number | null }>(rows: readonly T[], now: number): T | null {
  const status = (r: T) => String(r.status ?? "").toUpperCase();
  const here = rows.filter((r) => HERE.has(status(r))).sort((a, b) => (b.checkIn ?? 0) - (a.checkIn ?? 0));
  if (here.length) return here[0];
  return rows.filter((r) => !HERE.has(status(r)) && !OVER.has(status(r)) && !status(r).includes("CANCEL") && r.checkIn !== null && r.checkIn > now - LATE_MS)
    .sort((a, b) => a.checkIn! - b.checkIn!)[0] ?? null;
}
