/**
 * Central Vodafone — de quem é um número: colaborador, cliente do CRM, contacto
 * do CRM; um interno fica com o nome do número da central. E a reserva de quem
 * está a ligar. Só lê.
 *
 * O NOME vê-o quem recebe a chamada. A LIGAÇÃO para a ficha e a RESERVA só
 * aparecem a quem já tem acesso ao módulo respetivo, dentro das cidades dele,
 * com as mesmas regras das páginas (requireAccess + cityScope).
 */
import { TRPCError } from "@trpc/server";
import { sql } from "drizzle-orm";
import { canAccess, requireAccess } from "./_core/access";
import { cityScope, scopedProjectIds } from "./cityScope";
import { centralErrCode, inList, rowsOf, type CentralNumber, type Db } from "./centralOneNetCalls";
import { canViewEmployee } from "./rhAccess";
import { currentOrNextBooking, internalName, isHiddenNumber, readCentralNumber } from "../shared/centralPhoneCalls";
import { employeeFichaHref } from "../shared/centralCalls";
import { phoneKey } from "../shared/crmIdentity";
import { lisbonDayOf } from "../shared/lisbonDay";
import type { ModuleId } from "../shared/access";

type User = { id: number; role: string };
export interface Caller { kind: "Equipa" | "Cliente" | "Contacto" | "Interna"; name: string; href: string | null }
interface Party { remoteRaw: string | null; remoteE164: string | null; internal: boolean }
interface Employee { id: number; fullName: string; phones: string[]; projectId: number | null; position: string | null; role: string | null }

/** As fichas ativas com telefone (texto livre, sem índice): lidas de uma vez e em memória 1 min. */
const EMPLOYEES_TTL_MS = 60_000;
let employees: { at: number; read: Promise<Employee[]> } | null = null;
function activeEmployees(db: Db): Promise<Employee[]> {
  if (employees && Date.now() - employees.at < EMPLOYEES_TTL_MS) return employees.read;
  const read = (async () => rowsOf(await db.execute(sql`SELECT e.id, e.fullName, e.phone, e.personalPhone, e.projectId, e.position, u.role FROM employees e LEFT JOIN users u ON u.id = e.userId
      WHERE e.isActive = 1 AND (e.phone IS NOT NULL OR e.personalPhone IS NOT NULL)`)).map((e): Employee => ({
    id: Number(e.id), fullName: String(e.fullName), phones: [phoneKey(e.phone), phoneKey(e.personalPhone)].filter(Boolean),
    projectId: e.projectId == null ? null : Number(e.projectId), position: e.position ?? null, role: e.role ?? null,
  })))();
  const mine = { at: Date.now(), read };
  employees = mine;
  read.catch(() => { if (employees === mine) employees = null; });
  return read;
}
export function resetCallerNames(): void { employees = null; }

/** Corre `work` no âmbito de cidades deste módulo, numa cópia: não mexe no do pedido. Sem acesso → null. */
async function asModule<T>(user: User, module: ModuleId, work: () => Promise<T>): Promise<T | null> {
  const base = cityScope.getStore();
  if (!base || !canAccess(user, module)) return null;
  return cityScope.run({ ...base }, async () => {
    requireAccess(user, module, "view");
    return work();
  });
}

const group = (rows: any[], key: (r: any) => string) => {
  const out = new Map<string, any[]>();
  for (const r of rows) out.set(key(r), [...(out.get(key(r)) ?? []), r]);
  return out;
};
/** Uma leitura que falhe não tira a lista: só fica sem esses nomes. */
const soft = async <T>(read: Promise<T>, empty: T): Promise<T> => {
  try { return await read; } catch (e) { console.warn("[central-chamadas] nomes por ler:", centralErrCode(e)); return empty; }
};

/** Os nomes de quem está do outro lado, em lote. Devolve uma função número → quem é (null = sem ficha). */
export async function callerNames(db: Db, user: User, parties: readonly Party[], numbers: readonly CentralNumber[]): Promise<(p: Party) => Caller | null> {
  const phones = [...new Set(parties.map((p) => p.remoteE164).filter((p): p is string => !!p))];
  const found = new Map<string, Caller>();
  if (phones.length) {
    const [team, clients, contacts] = await Promise.all([
      soft(activeEmployees(db), []),
      soft(db.execute(sql`SELECT cp.phone, c.id, c.displayName, c.firstName, c.lastName FROM crm_client_phones cp JOIN crm_clients c ON c.id = cp.clientId AND c.status = 'active'
          WHERE cp.phone IN (${inList(phones)}) ORDER BY c.id LIMIT 2000`).then(rowsOf), []),
      soft(db.execute(sql`SELECT phoneE164 AS phone, id, name FROM crm_contacts WHERE phoneE164 IN (${inList(phones)}) ORDER BY id LIMIT 2000`).then(rowsOf), []),
    ]);
    const matches = team.filter((e) => e.phones.some((p) => phones.includes(p)));
    const [openClients, openTeam] = await Promise.all([
      clients.length ? soft(asModule(user, "clientes", async () => (await import("./crm/scope")).visibleClientIds(db, clients.map((c) => Number(c.id)))), null) : null,
      matches.length ? soft(asModule(user, "rh", async () => {
        const viewer = await (await import("./rhGuards")).rhViewer(user);
        const cities = scopedProjectIds();
        return new Set(matches.filter((e) => canViewEmployee(viewer, e) && (cities === undefined || (e.projectId !== null && cities.includes(e.projectId)))).map((e) => e.id));
      }), null) : null,
    ]);
    const byClient = group(clients, (c) => String(c.phone));
    const byContact = group(contacts, (c) => String(c.phone));
    for (const phone of phones) {
      const t = matches.filter((e) => e.phones.includes(phone));
      const c = byClient.get(phone) ?? [];
      const k = byContact.get(phone) ?? [];
      // Vários com o mesmo número: diz-se quantos, sem escolher um
      if (t.length) found.set(phone, { kind: "Equipa", ...(t.length > 1 ? { name: `${t.length} colaboradores com este número`, href: null } : { name: t[0].fullName, href: openTeam?.has(t[0].id) ? employeeFichaHref(t[0].id) : null }) });
      else if (c.length) found.set(phone, { kind: "Cliente", ...(c.length > 1 ? { name: `${c.length} clientes com este número`, href: null }
        : { name: String(c[0].displayName || `${c[0].firstName ?? ""} ${c[0].lastName ?? ""}`.trim() || `Cliente #${c[0].id}`), href: openClients?.has(Number(c[0].id)) ? `/clientes/${c[0].id}` : null }) });
      else if (k.length) found.set(phone, { kind: "Contacto", ...(k.length > 1 ? { name: `${k.length} contactos com este número`, href: null }
        : { name: String(k[0].name), href: canAccess(user, "contactos") ? `/contactos?q=${encodeURIComponent(String(k[0].name))}` : null }) });
    }
  }
  const named = new Map(numbers.filter((n) => n.name).map((n) => [n.target, n.name!]));
  return (p) => {
    if (p.remoteE164) return found.get(p.remoteE164) ?? (named.has(p.remoteE164) ? { kind: "Interna", name: named.get(p.remoteE164)!, href: null } : null);
    const ext = p.internal ? readCentralNumber(p.remoteRaw).internal : null;
    return ext ? { kind: "Interna", name: internalName(ext, named) ?? `Número interno ${ext}`, href: null } : null;
  };
}

/** O número como se mostra e se marca. `hidden` = veio oculto. */
export function partyNumber(p: Party): { phone: string | null; hidden: boolean } {
  return { phone: p.remoteE164 ?? (p.remoteRaw?.trim() || null), hidden: !p.remoteE164 && isHiddenNumber(p.remoteRaw) };
}

/** O que junta as perdidas da mesma origem; os ocultos ficam todos juntos. */
export function partyKey(p: Pick<Party, "remoteRaw" | "remoteE164">): string {
  const { phone, hidden } = partyNumber({ ...p, internal: false });
  return hidden ? "oculto" : String(phone);
}

export interface CallerBooking { code: string; status: string | null; plate: string | null; park: string | null; checkIn: string | null; checkOut: string | null; href: string }
/** Prazo da leitura na BD da Multipark: o aviso já está no ecrã com o nome. */
const BOOKING_TIMEOUT_MS = 4_000;

/**
 * A reserva atual (ou a próxima) deste telefone, lida ao vivo na BD da
 * Multipark. "ok" sem reserva = viu-se e não há (`allCities: false` → nas cidades
 * da pessoa). "no_access" = sem acesso às Reservas: nem se pergunta. "failed" = a
 * leitura falhou ou demorou.
 */
export async function bookingOfCaller(user: User, e164: string): Promise<{ status: "ok"; booking: CallerBooking | null; allCities: boolean } | { status: "no_access" | "failed" }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const read = asModule(user, "reservas_operacoes", async () => {
      const { requestCities, searchLiveBookings } = await import("./multiparkDb/bookingSearch");
      const cities = await requestCities();
      return { allCities: cities === undefined, rows: await searchLiveBookings({ phone: e164 }, { cities, limit: 50 }) };
    });
    read.catch(() => null);
    const found = await Promise.race([read, new Promise<never>((_r, reject) => { timer = setTimeout(() => reject(Object.assign(new Error("RESERVA_TIMEOUT"), { code: "RESERVA_TIMEOUT" })), BOOKING_TIMEOUT_MS); })]);
    if (!found) return { status: "no_access" };
    const { rows, allCities } = found;
    const ms = (v: string | null) => { const t = v ? Date.parse(`${v.replace(" ", "T")}Z`) : NaN; return Number.isFinite(t) ? t : null; };
    // A pesquisa compara só os últimos 9 algarismos: fora os que, lidos por inteiro, são outro número
    const own = rows.filter((r) => { const k = phoneKey(r.clientPhone); return !k || k === e164; }).map((row) => ({ row, status: row.status, checkIn: ms(row.checkIn) }));
    const hit = currentOrNextBooking(own, Date.now());
    if (!hit) return { status: "ok", booking: null, allCities };
    const { row } = hit;
    const code = row.bookingNumber ?? row.externalId;
    const iso = (v: string | null) => (ms(v) === null ? null : new Date(ms(v)!).toISOString());
    return { status: "ok", allCities, booking: {
      code, status: row.status, plate: row.licensePlate, park: row.parkName, checkIn: iso(row.checkIn), checkOut: iso(row.checkOut),
      href: `/operacoes?tab=dia&q=${encodeURIComponent(code)}${hit.checkIn === null ? "" : `&de=${lisbonDayOf(hit.checkIn)}`}`,
    } };
  } catch (e) {
    if (e instanceof TRPCError && e.code === "FORBIDDEN") return { status: "no_access" };
    console.warn("[central-chamadas] reserva por ler:", centralErrCode(e));
    return { status: "failed" };
  } finally { clearTimeout(timer); }
}
