/**
 * Chamadas da central Vodafone já registadas (`central_calls`, out–dez 2026):
 * o que ainda se lê delas (página Central, Desempenho, tempos de entrega).
 *
 * A ligação antiga que as escrevia (a consola One Net a falar com a dashboard
 * como se fosse um "Sugar CRM", o toque e o Xsi) saiu em dezembro de 2026: cada
 * arranque da consola fazia centenas de pesquisas e esgotava as ligações à
 * base de dados. As tabelas e os dados ficaram. As chamadas novas hão de vir dos
 * avisos do portal One Net (`server/centralOneNet.ts`).
 */

/** Onde a ligação antiga atendia. Responde só "acabou" (410), sem tocar na BD: `server/centralRetired.ts`. */
export const CENTRAL_RETIRED_PATHS = ["/api/central/sugar", "/api/central/ring"];

/** Até quando há chamadas da central (texto dos ecrãs). */
export const CENTRAL_CALLS_UNTIL_LABEL = "dezembro de 2026";

/** A quem a chamada ficou ligada: ficha do CRM, contacto do CRM, ficha do RH, só o número ou uma extensão interna. */
export type CentralContactKind = "crm" | "ct" | "emp" | "tel" | "ext";
/** "crm-123" → { kind: "crm", id: "123" }; "tel-351913225918" → número. Inválido → null. PURA. */
export function parseContactRef(raw: unknown): { kind: CentralContactKind; id: string } | null {
  const m = /^(crm|ct|emp|tel|ext)-(\d{1,20})$/.exec(String(raw ?? "").trim());
  return m ? { kind: m[1] as CentralContactKind, id: m[2] } : null;
}

/** Os últimos 9 dígitos (para cruzar números com as fichas). PURA. */
export function last9(raw: unknown): string | null {
  const d = String(raw ?? "").replace(/\D/g, "");
  return d.length >= 9 ? d.slice(-9) : null;
}

/** A ficha RH de uma pessoa (o RH abre-a com `?employeeId=`). PURA. */
export function employeeFichaHref(employeeId: number): string {
  return `/rh?employeeId=${employeeId}`;
}

/**
 * Para onde leva o nome de quem atendeu/fez a chamada: a ficha RH dessa conta
 * (a ativa primeiro); sem ficha ligada, a conta em RH → Utilizadores. PURA.
 */
export function centralPersonHref(employeeId: number | null | undefined, userId: number | null | undefined): string | null {
  if (employeeId != null && Number.isFinite(employeeId) && employeeId > 0) return employeeFichaHref(employeeId);
  if (userId != null && Number.isFinite(userId) && userId > 0) return `/rh/utilizadores?userId=${userId}`;
  return null;
}

/** Recebidas, feitas e tempo total (internas à parte). PURA. */
export function centralCallTotals(calls: ReadonlyArray<{ direction: "in" | "out"; durationS: number | null; contact?: { kind?: string } | null }>): { in: number; out: number; internal: number; durationS: number } {
  const t = { in: 0, out: 0, internal: 0, durationS: 0 };
  for (const c of calls) {
    if (c.direction === "out") t.out++; else t.in++;
    if (c.contact?.kind === "Interna") t.internal++;
    t.durationS += Math.max(0, Number(c.durationS ?? 0) || 0);
  }
  return t;
}

/** "menos de 1 min", "3 min", "1 h 05 min" (a consola só mandava minutos). PURA. */
export function formatCallDuration(s: number | null | undefined): string {
  if (s == null || !Number.isFinite(s)) return "—";
  if (s < 60) return "menos de 1 min";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}
