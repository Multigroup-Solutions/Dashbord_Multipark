/**
 * Central Vodafone, fase 3A — a lista de números da central ("linhas"): o que
 * cada número é, o nome e quem o usa. Regras PURAS; quem lê e escreve é
 * server/centralLines.ts.
 *
 *  - Uma LINHA é uma coisa (pessoa, mesa, PDA, portão, fila, marca…); tem um ou
 *    mais NÚMEROS (fixo, telemóvel, computador, número da empresa).
 *  - A chave de cada número é a mesma da chamada (`centralTargetKey`), por isso
 *    a lista nunca muda a chave de uma chamada: só lhe dá nome.
 *  - Um curto de 9 algarismos diferente do número público da mesma linha é
 *    "ambíguo": tem a chave de um telemóvel de fora. Serve só para dar nome ao
 *    número da central que tocou, nunca torna interno quem liga.
 *  - O que se escreve na dashboard ganha ao portal (`nameSource`/`kindSource`).
 */
import { matchKey } from "./textKey";
import { centralTargetKey, probableExtension as probableFrom } from "./centralPhoneCalls";

export const LINE_KINDS = ["pessoa", "mesa", "pda", "portao", "fila", "marca", "outra"] as const;
export type LineKind = (typeof LINE_KINDS)[number];
export const LINE_KIND_LABELS: Record<LineKind, string> = { pessoa: "Pessoa", mesa: "Mesa", pda: "PDA", portao: "Portão", fila: "Fila", marca: "Marca", outra: "Outra" };

export const LINE_DEVICES = ["fixo", "telemovel", "computador", "empresa"] as const;
export type LineDevice = (typeof LINE_DEVICES)[number];
export const LINE_DEVICE_LABELS: Record<LineDevice, string> = { fixo: "Fixo", telemovel: "Telemóvel", computador: "Computador", empresa: "Número da empresa" };

export const LINE_HOLDERS = ["colaborador", "extra", "nenhum"] as const;
export type LineHolder = (typeof LINE_HOLDERS)[number];
/** "Extra (sem ficha fixa)": não confundir com o extra do RH. */
export const LINE_HOLDER_LABELS: Record<LineHolder, string> = { colaborador: "Colaborador", extra: "Extra (sem ficha fixa)", nenhum: "Ninguém" };

export const LINE_CITIES = ["lisbon", "porto", "faro"] as const;
export type LineCity = (typeof LINE_CITIES)[number];
export const LINE_CITY_LABELS: Record<LineCity, string> = { lisbon: "Lisboa", porto: "Porto", faro: "Faro" };

export type PortalSection = "utilizadores" | "empresa";
export const PORTAL_SECTION_LABELS: Record<PortalSection, string> = { utilizadores: "Números de utilizadores", empresa: "Números da empresa" };
export type ValueSource = "portal" | "manual";

/** Nome de uma linha que fica sem nada depois de tirar os telefones. */
export const LINE_NO_NAME = "Linha sem nome";
/** Nota dos curtos antigos dos computadores (antes de 17 dez 2026). */
export const OLD_SHORT_NOTE = "curto antigo (até 17 dez)";
/** Proteção contra colar só uma página: não se desativa mais do que isto dos números ativos da secção. */
export const IMPORT_MAX_DEACTIVATE_SHARE = 0.2;
/** Uma colagem nunca tem mais do que isto (o portal tem perto de 140 números). */
export const IMPORT_MAX_ROWS = 1000;
export const LINE_NAME_MAX = 80;
export const PORTAL_NAME_MAX = 120;

// ─── Nomes ──────────────────────────────────────────────────────────────────

/**
 * Nomes do portal que não dizem quem é: "NAO ATRIBUIDO", "WhatsApp", só
 * algarismos, "Reencaminhamento…" (também com o erro "Reemcaminhamento"),
 * vazio. Estes dão sempre uma linha por número. PURA.
 */
export function isGenericPortalName(name: string | null | undefined): boolean {
  const k = matchKey(name);
  if (!k || /^\d+$/.test(k)) return true;
  if (/^naoatribuid[oa]/.test(k)) return true;
  if (k === "whatsapp") return true;
  // "Reencaminhamento", e o "Reemcaminhamento" do portal
  if (/^ree?[mn]caminhamento/.test(k)) return true;
  // "NAO ATRIBUIDO - 9…" ou "WhatsApp - 9…": o resto são só algarismos
  const letters = k.replace(/\d+/g, "");
  return letters === "naoatribuido" || letters === "whatsapp";
}

const SEPARATORS = /[\s\-–—·,;:/|+()]+/;
/**
 * O nome mostrado nasce do nome do portal SEM telefones: tira-se qualquer
 * sequência de 7 ou mais algarismos (com espaços pelo meio) e os separadores que
 * sobrarem. Sem nada → "Linha sem nome". PURA.
 */
export function cleanDisplayName(name: string | null | undefined): string {
  let s = String(name ?? "").normalize("NFKC").replace(/\d(?:[ .]?\d){6,}/g, " ");
  s = s.replace(/\s+/g, " ");
  const edge = new RegExp(`^(?:${SEPARATORS.source})|(?:${SEPARATORS.source})$`, "g");
  for (let i = 0; i < 5; i++) s = s.replace(edge, "");
  // separadores seguidos que ficaram no meio ("Ana -  - Porto" → "Ana - Porto")
  s = s.replace(/\s*([-–—·,;:/|])(?:\s*[-–—·,;:/|])+\s*/g, " $1 ").replace(/\s+/g, " ").trim();
  return s.slice(0, LINE_NAME_MAX).trim() || LINE_NO_NAME;
}

/** O tipo de linha que o nome do portal sugere. PURA. */
export function guessLineKind(name: string | null | undefined, section: PortalSection): LineKind {
  const k = ` ${String(name ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
  if (section === "empresa") {
    if (/ (fila|entregas|reservas|recolha) /.test(k)) return "fila";
    if (/(skypark|airpark|redpark|multivalet)/.test(k)) return "marca";
    return "outra";
  }
  if (/ mesa/.test(k)) return "mesa";
  if (/ pda /.test(k)) return "pda";
  if (/ portao /.test(k)) return "portao";
  if (/ fila /.test(k)) return "fila";
  if (isGenericPortalName(name)) return "outra";
  return "pessoa";
}

/** A cidade que o nome do portal sugere (null = não diz). PURA. */
export function guessLineCity(name: string | null | undefined): LineCity | null {
  const k = ` ${String(name ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z]+/g, " ")} `;
  if (/ lisboa /.test(k)) return "lisbon";
  if (/ porto /.test(k)) return "porto";
  if (/ faro /.test(k)) return "faro";
  return null;
}

/** Só algarismos de 1 a 8 = um curto que se pode mostrar (os de 9 são telefones). PURA. */
export const isShowableShortCode = (code: string | null | undefined): boolean => /^\d{1,8}$/.test(code ?? "");

// ─── Colagem da tabela do portal ────────────────────────────────────────────

export interface ParsedPortalRow {
  /** Linha do texto colado (1 = a do cabeçalho). */
  line: number;
  device: LineDevice;
  shortCode: string;
  shortKey: string;
  /** "+351…" ou null ("Cliente PC"). */
  publicNumber: string | null;
  publicKey: string | null;
  ambiguous: boolean;
  name: string;
  group: string | null;
}
export interface ParsedPortalTable { section: PortalSection | null; rows: ParsedPortalRow[]; errors: Array<{ line: number; message: string }> }

const headerKey = (s: string) => matchKey(s);
const COLUMNS: Record<string, "number" | "short" | "userName" | "name" | "group"> = {
  numero: "number", numerocurto: "short", nomedeutilizador: "userName", nome: "name", nomedogrupo: "group",
};
function splitCells(line: string, sep: string): string[] {
  return line.split(sep).map((c) => c.replace(/\s+/g, " ").trim());
}
const PUBLIC_DIGITS = /^\+?\d{9,15}$/;

/**
 * Lê a tabela "Números de utilizadores" OU a "Números da empresa" do portal,
 * copiada com o cabeçalho. As colunas reconhecem-se pelo cabeçalho, por
 * qualquer ordem; aceita tabulações ou ";", CRLF, espaços não separáveis e
 * "351…" sem "+". O que não perceber fica nos erros, com a linha. PURA.
 */
export function parsePortalTable(text: string): ParsedPortalTable {
  const lines = String(text ?? "").normalize("NFKC").split(/\r\n|\r|\n/);
  const errors: ParsedPortalTable["errors"] = [];
  const first = lines.findIndex((l) => l.trim() !== "");
  if (first < 0) return { section: null, rows: [], errors: [{ line: 1, message: "Não há nada colado." }] };
  const sep = lines[first].includes("\t") ? "\t" : ";";
  const header = splitCells(lines[first], sep).map((c) => COLUMNS[headerKey(c)] ?? null);
  const col = (k: string) => header.indexOf(k as never);
  const iNumber = col("number"), iShort = col("short"), iGroup = col("group");
  const iUser = col("userName"), iName = col("name");
  const section: PortalSection | null = iUser >= 0 ? "utilizadores" : iName >= 0 ? "empresa" : null;
  const iWho = iUser >= 0 ? iUser : iName;
  if (iNumber < 0 || iShort < 0 || !section) {
    return { section: null, rows: [], errors: [{ line: first + 1, message: "Não encontrei o cabeçalho (Número, Número curto e Nome de utilizador ou Nome). Copia a tabela com a linha dos títulos." }] };
  }
  const rows: ParsedPortalRow[] = [];
  const seen = new Map<string, number>();
  for (let i = first + 1; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const n = i + 1;
    if (rows.length >= IMPORT_MAX_ROWS) { errors.push({ line: n, message: `Mais de ${IMPORT_MAX_ROWS} linhas: cola uma secção de cada vez.` }); break; }
    const cells = splitCells(lines[i], sep);
    const numberCell = cells[iNumber] ?? "";
    const shortCell = (cells[iShort] ?? "").replace(/\s+/g, "");
    const name = (cells[iWho] ?? "").slice(0, PORTAL_NAME_MAX);
    const group = iGroup >= 0 ? (cells[iGroup] || null) : null;
    const pc = matchKey(numberCell) === "clientepc";
    const publicDigits = numberCell.replace(/[\s().-]/g, "");
    if (!pc && !PUBLIC_DIGITS.test(publicDigits)) { errors.push({ line: n, message: "O número não se percebe (esperava um número de telefone ou \"Cliente PC\")." }); continue; }
    if (!/^\d{1,15}$/.test(shortCell)) { errors.push({ line: n, message: "O número curto não se percebe (só algarismos)." }); continue; }
    if (section === "empresa" && pc) { errors.push({ line: n, message: "\"Cliente PC\" na tabela dos números da empresa." }); continue; }
    const shortKey = centralTargetKey(shortCell)!;
    const publicKey = pc ? null : centralTargetKey(publicDigits);
    if (!pc && !publicKey?.startsWith("+")) { errors.push({ line: n, message: "O número não se percebe (esperava um número de telefone ou \"Cliente PC\")." }); continue; }
    for (const k of new Set([shortKey, publicKey].filter((x): x is string => !!x))) {
      const prev = seen.get(k);
      if (prev !== undefined) errors.push({ line: n, message: `O mesmo número já está na linha ${prev}.` });
      else seen.set(k, n);
    }
    const device: LineDevice = pc ? "computador" : section === "empresa" ? "empresa" : publicKey!.startsWith("+3519") ? "telemovel" : "fixo";
    rows.push({ line: n, device, shortCode: shortCell, shortKey, publicNumber: publicKey, publicKey, ambiguous: shortKey.startsWith("+") && shortKey !== publicKey, name, group });
  }
  if (!rows.length && !errors.length) errors.push({ line: first + 1, message: "Só veio o cabeçalho." });
  return { section, rows, errors };
}

export interface PortalGroup { name: string; generic: boolean; rows: ParsedPortalRow[] }
/**
 * Junta numa linha os números com o nome do portal EXATAMENTE igual e não
 * genérico; os genéricos dão uma linha por número. Pela ordem da colagem. PURA.
 */
export function groupPortalRows(rows: readonly ParsedPortalRow[]): PortalGroup[] {
  const out: PortalGroup[] = [];
  const byName = new Map<string, PortalGroup>();
  for (const r of rows) {
    const generic = isGenericPortalName(r.name);
    const name = r.name.trim();
    const g = generic ? null : byName.get(name);
    if (g) { g.rows.push(r); continue; }
    const fresh: PortalGroup = { name, generic, rows: [r] };
    out.push(fresh);
    if (!generic) byName.set(name, fresh);
  }
  return out;
}

// ─── Curtos antigos (antigo ; novo) ─────────────────────────────────────────

export interface OldShortPair { line: number; oldCode: string; oldKey: string; newCode: string; newKey: string }
/** Duas colunas por linha: curto antigo e curto novo (";", tabulação, espaço). PURA. */
export function parseOldShortCodes(text: string): { pairs: OldShortPair[]; errors: Array<{ line: number; message: string }> } {
  const pairs: OldShortPair[] = [];
  const errors: Array<{ line: number; message: string }> = [];
  const seen = new Set<string>();
  String(text ?? "").normalize("NFKC").split(/\r\n|\r|\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    const cells = line.split(/[;\t,]|\s+/).map((c) => c.trim()).filter(Boolean);
    if (cells.length === 2 && cells.every((c) => !/\d/.test(c))) return; // cabeçalho
    if (cells.length !== 2 || !cells.every((c) => /^\d{1,15}$/.test(c))) { errors.push({ line: i + 1, message: "Esperava dois curtos: o antigo e o novo." }); return; }
    const [oldCode, newCode] = cells;
    if (oldCode === newCode) { errors.push({ line: i + 1, message: "O antigo e o novo são iguais." }); return; }
    const oldKey = centralTargetKey(oldCode)!;
    if (seen.has(oldKey)) { errors.push({ line: i + 1, message: "Esse curto antigo já está noutra linha da colagem." }); return; }
    seen.add(oldKey);
    pairs.push({ line: i + 1, oldCode, oldKey, newCode, newKey: centralTargetKey(newCode)! });
  });
  return { pairs, errors };
}

// ─── Estado e plano da importação ───────────────────────────────────────────

export interface LineState {
  id: number; oneNetName: string | null; displayName: string; kind: LineKind; city: LineCity | null;
  nameSource: ValueSource; kindSource: ValueSource; active: boolean; holder: LineHolder; employeeId: number | null; version: number;
}
export interface NumberState {
  id: number; lineId: number; device: LineDevice; shortCode: string; publicNumber: string | null; shortKey: string; publicKey: string | null;
  ambiguous: boolean; source: ValueSource; section: PortalSection | null; lineManual: boolean; active: boolean; offBy: string | null; note: string | null; version: number;
}
/** Uma linha nova ainda sem id: "n1", "n2"… */
export type LineRef = number | string;

/** `confirmPhoneChanges`: aceitar que um curto passe a ter outro número público (mudou de pessoa). Sem isso fica em conflito. */
export interface ImportOptions { confirmMoves: boolean; confirmConflicts: boolean; deactivateMissing: boolean; confirmPhoneChanges?: boolean; expectedUsers?: number | null }
export interface ImportPlan {
  section: PortalSection;
  newLines: Array<{ ref: string; oneNetName: string; displayName: string; kind: LineKind; city: LineCity | null }>;
  lineUpdates: Array<{ id: number; version: number; set: Partial<Pick<LineState, "oneNetName" | "displayName" | "kind" | "city">> }>;
  newNumbers: Array<{ lineRef: LineRef; device: LineDevice; shortCode: string; shortKey: string; publicNumber: string | null; publicKey: string | null; ambiguous: boolean; section: PortalSection }>;
  numberUpdates: Array<{ id: number; version: number; set: Partial<Pick<NumberState, "shortCode" | "shortKey" | "publicNumber" | "publicKey" | "ambiguous" | "section" | "active" | "offBy" | "source" | "note">> & { lineRef?: LineRef } }>;
  /** Para mostrar. As que se aplicam já estão nas listas de cima. */
  moves: Array<{ numberId: number; shortCode: string; fromLineId: number; to: string; applied: boolean }>;
  conflicts: Array<{ shortCode: string; withNumberId: number; withShortCode: string; withLineId: number; reason: string; applied: boolean }>;
  missing: Array<{ numberId: number; lineId: number; shortCode: string; applied: boolean }>;
  /** O mesmo curto com outro número público (antes → depois). Aplicado: o número antigo fica inativo e entra um novo na linha do grupo. */
  phoneChanges: Array<{ numberId: number; shortCode: string; lineId: number; from: string | null; to: string | null; applied: boolean }>;
  /** Linhas que mudam de nome (antes → depois). */
  renames: Array<{ lineId: number; from: string; to: string }>;
  /** Chaves que deixam de ser nossas (desativadas): as perdidas delas voltam a contar. */
  keysOff: string[];
  counts: { rows: number; groups: number; newLines: number; newNumbers: number; changed: number; same: number; moves: number; conflicts: number; missing: number; phoneChanges: number };
  warnings: string[];
  /** Não se pode aplicar, e porquê. */
  blocked: string | null;
}

const N = <T>(v: T | undefined | null) => (v === undefined ? null : v);
/** O nome da linha vindo do portal: um nome genérico ("Não atribuído", só algarismos…) não é nome. */
const shownName = (g: PortalGroup) => (g.generic ? LINE_NO_NAME : cleanDisplayName(g.name));

/**
 * O que uma colagem muda na lista. A identidade de um número é a sua chave
 * curta (e a pública): um número que já existe fica na linha onde está, salvo
 * confirmação; o que foi separado ou junto à mão nunca muda. O curto sozinho não
 * decide: o mesmo curto com outro número público é "mudou de pessoa" e fica em
 * conflito, salvo confirmação. Um grupo com conflitos não muda o nome da linha. Os números manuais
 * nunca "deixam de vir". O nome, o tipo e a cidade só se escrevem se a origem
 * ainda for o portal; o colaborador e o "quem usa" nunca. PURA.
 */
export function planImport(lines: readonly LineState[], numbers: readonly NumberState[], section: PortalSection, parsed: readonly ParsedPortalRow[], opts: ImportOptions): ImportPlan {
  const lineById = new Map(lines.map((l) => [l.id, l]));
  const active = numbers.filter((n) => n.active);
  const byShort = new Map(active.map((n) => [n.shortKey, n]));
  const byPublic = new Map(active.filter((n) => n.publicKey).map((n) => [n.publicKey!, n]));
  const plan: ImportPlan = {
    section, newLines: [], lineUpdates: [], newNumbers: [], numberUpdates: [], moves: [], conflicts: [], missing: [], phoneChanges: [], renames: [], keysOff: [],
    counts: { rows: parsed.length, groups: 0, newLines: 0, newNumbers: 0, changed: 0, same: 0, moves: 0, conflicts: 0, missing: 0, phoneChanges: 0 }, warnings: [], blocked: null,
  };
  const matched = new Set<number>();
  const takenOff = new Set<number>();
  const groups = groupPortalRows(parsed);
  plan.counts.groups = groups.length;
  const claimed = new Set<LineRef>();
  let fresh = 0;
  const numUpdate = new Map<number, ImportPlan["numberUpdates"][number]>();
  const updateOf = (n: NumberState) => {
    let u = numUpdate.get(n.id);
    if (!u) { u = { id: n.id, version: n.version, set: {} }; numUpdate.set(n.id, u); }
    return u;
  };
  /** Onde ficam as chaves ativas no fim, para ver se uma aparece em duas linhas. */
  const lineOfKey = new Map<string, { lineId: LineRef; numberId: number | null }>();
  for (const n of active) {
    const l = lineById.get(n.lineId);
    if (!l) continue;
    for (const k of [n.shortKey, n.publicKey]) if (k) lineOfKey.set(k, { lineId: n.lineId, numberId: n.id });
  }

  for (const g of groups) {
    // 1. Que número já existe para cada linha colada
    const found: Array<{ row: ParsedPortalRow; existing: NumberState | null; skip: boolean; person: boolean }> = [];
    let conflicted = false;
    for (const row of g.rows) {
      let existing = byShort.get(row.shortKey) ?? (row.publicKey ? byPublic.get(row.publicKey) ?? null : null);
      if (existing && existing.shortKey !== row.shortKey && existing.publicKey !== row.publicKey) existing = null;
      if (existing && existing.source === "manual") {
        plan.conflicts.push({ shortCode: row.shortCode, withNumberId: existing.id, withShortCode: existing.shortCode, withLineId: existing.lineId, reason: "Já existe como número escrito à mão.", applied: opts.confirmConflicts });
        if (!opts.confirmConflicts) { matched.add(existing.id); found.push({ row, existing, skip: true, person: false }); conflicted = true; continue; }
      }
      // O mesmo curto com outro número público: mudou de pessoa (ou trocaram curtos). Nunca muda em silêncio.
      let person = false;
      if (existing && existing.shortKey === row.shortKey && N(existing.publicKey) !== row.publicKey) {
        plan.phoneChanges.push({ numberId: existing.id, shortCode: row.shortCode, lineId: existing.lineId, from: existing.publicNumber, to: row.publicNumber, applied: !!opts.confirmPhoneChanges });
        if (!opts.confirmPhoneChanges) {
          plan.conflicts.push({ shortCode: row.shortCode, withNumberId: existing.id, withShortCode: existing.shortCode, withLineId: existing.lineId, reason: "O mesmo curto tem agora outro número público: mudou de pessoa?", applied: false });
          matched.add(existing.id); found.push({ row, existing, skip: true, person: false }); conflicted = true; continue;
        }
        person = true;
      }
      if (!existing) {
        // um número que a importação desativou e voltou a vir: reativa-se (os desativados à mão não)
        const back = numbers.filter((n) => !n.active && n.offBy === "importacao" && n.source === "portal" && n.shortKey === row.shortKey).sort((a, b) => b.id - a.id)[0];
        if (back && !lineOfKey.has(back.shortKey) && !(back.publicKey && lineOfKey.has(back.publicKey))) existing = back;
      }
      if (existing) matched.add(existing.id);
      found.push({ row, existing: existing ?? null, skip: false, person });
    }
    // 2. A linha do grupo: a do 1.º número que já existe (e não foi mudado à mão); senão a do mesmo nome; senão uma nova
    let target: LineRef | null = null;
    for (const f of found) {
      if (f.skip || f.person || !f.existing || f.existing.lineManual) continue;
      if (!claimed.has(f.existing.lineId) && lineById.has(f.existing.lineId)) { target = f.existing.lineId; break; }
    }
    if (target === null && !g.generic) {
      const same = lines.filter((l) => l.active && l.oneNetName === g.name && !claimed.has(l.id));
      if (same.length === 1) target = same[0].id;
      else if (same.length > 1) plan.warnings.push(`Há ${same.length} linhas com o nome "${cleanDisplayName(g.name)}": os números novos ficam numa linha nova.`);
    }
    const needsLine = found.some((f) => !f.skip && (!f.existing || f.person || (!f.existing.lineManual && f.existing.lineId !== target)));
    if (target === null && needsLine) {
      target = `n${++fresh}`;
      plan.newLines.push({ ref: target, oneNetName: g.name, displayName: shownName(g), kind: guessLineKind(g.name, section), city: guessLineCity(g.name) });
    }
    if (target !== null) claimed.add(target);
    if (g.rows.length > 3 && !g.generic) plan.warnings.push(`"${cleanDisplayName(g.name)}" tem ${g.rows.length} números com o mesmo nome: confirma que é uma só linha.`);

    // 3. Cada número
    for (const f of found) {
      if (f.skip) continue;
      const { row, existing } = f;
      // a mesma chave noutra linha (ex.: o curto de um é o número público de outro)
      const dest: LineRef = existing && !f.person && (existing.lineManual || (existing.lineId !== target && !opts.confirmMoves)) ? existing.lineId : target!;
      let blockedRow = false;
      for (const k of [row.shortKey, row.publicKey]) {
        if (!k) continue;
        const at = lineOfKey.get(k);
        if (!at || at.numberId === (existing?.id ?? -1) || at.lineId === dest || at.numberId === null) continue;
        const other = active.find((n) => n.id === at.numberId)!;
        plan.conflicts.push({ shortCode: row.shortCode, withNumberId: other.id, withShortCode: other.shortCode, withLineId: other.lineId, reason: "A mesma chave já é de um número de outra linha.", applied: opts.confirmConflicts });
        if (!opts.confirmConflicts) { blockedRow = true; continue; }
        if (!takenOff.has(other.id)) {
          takenOff.add(other.id);
          matched.add(other.id);
          Object.assign(updateOf(other).set, { active: false, offBy: "importacao" });
          for (const ok of [other.shortKey, other.publicKey]) if (ok) { lineOfKey.delete(ok); plan.keysOff.push(ok); }
        }
      }
      if (blockedRow) { if (existing) matched.add(existing.id); conflicted = true; continue; }
      if (existing && f.person) {
        // mudou de pessoa (confirmado): o número antigo fica inativo e entra um novo na linha do grupo
        if (!takenOff.has(existing.id)) {
          takenOff.add(existing.id);
          Object.assign(updateOf(existing).set, { active: false, offBy: "importacao" });
          for (const k of [existing.shortKey, existing.publicKey]) {
            if (!k) continue;
            if (lineOfKey.get(k)?.numberId === existing.id) lineOfKey.delete(k);
            if (k !== row.shortKey && k !== row.publicKey) plan.keysOff.push(k);
          }
        }
        plan.newNumbers.push({ lineRef: dest, device: row.device, shortCode: row.shortCode, shortKey: row.shortKey, publicNumber: row.publicNumber, publicKey: row.publicKey, ambiguous: row.ambiguous, section });
        for (const k of [row.shortKey, row.publicKey]) if (k) lineOfKey.set(k, { lineId: dest, numberId: null });
        plan.counts.changed += 1;
        continue;
      }
      if (!existing) {
        plan.newNumbers.push({ lineRef: dest, device: row.device, shortCode: row.shortCode, shortKey: row.shortKey, publicNumber: row.publicNumber, publicKey: row.publicKey, ambiguous: row.ambiguous, section });
        for (const k of [row.shortKey, row.publicKey]) if (k) lineOfKey.set(k, { lineId: dest, numberId: null });
        continue;
      }
      const set: ImportPlan["numberUpdates"][number]["set"] & { lineRef?: LineRef } = {};
      if (!existing.active) Object.assign(set, { active: true, offBy: null });
      if (existing.source === "manual") Object.assign(set, { source: "portal", note: null });
      if (existing.shortCode !== row.shortCode) set.shortCode = row.shortCode;
      if (existing.shortKey !== row.shortKey) set.shortKey = row.shortKey;
      if (N(existing.publicNumber) !== row.publicNumber) set.publicNumber = row.publicNumber;
      if (N(existing.publicKey) !== row.publicKey) set.publicKey = row.publicKey;
      if (existing.ambiguous !== row.ambiguous) set.ambiguous = row.ambiguous;
      if (existing.section !== section) set.section = section;
      if (!existing.lineManual && existing.lineId !== target && target !== null) {
        plan.moves.push({ numberId: existing.id, shortCode: existing.shortCode, fromLineId: existing.lineId, to: typeof target === "number" ? `#${target}` : cleanDisplayName(g.name), applied: opts.confirmMoves });
        if (opts.confirmMoves) set.lineRef = target;
      } else if (existing.lineManual && existing.lineId !== target) {
        plan.warnings.push(`O ${existing.shortCode} foi mudado de linha à mão: fica onde está.`);
      }
      const changed = Object.keys(set).filter((k) => k !== "lineRef").length > 0;
      if (Object.keys(set).length) Object.assign(updateOf(existing).set, set);
      if (changed) plan.counts.changed += 1; else plan.counts.same += 1;
      for (const k of [row.shortKey, row.publicKey]) if (k) lineOfKey.set(k, { lineId: set.lineRef ?? existing.lineId, numberId: existing.id });
    }
    // 4. O nome da linha: só se nenhum número do grupo ficou em conflito
    if (typeof target === "number" && !conflicted) {
      const l = lineById.get(target)!;
      const set: ImportPlan["lineUpdates"][number]["set"] = {};
      if (l.oneNetName !== g.name) set.oneNetName = g.name;
      if (l.nameSource === "portal" && l.displayName !== shownName(g)) set.displayName = shownName(g);
      if (l.kindSource === "portal") {
        const kind = guessLineKind(g.name, section), city = guessLineCity(g.name);
        if (l.kind !== kind) set.kind = kind;
        if (l.city !== city) set.city = city;
      }
      if (set.displayName) plan.renames.push({ lineId: l.id, from: l.displayName, to: set.displayName });
      if (Object.keys(set).length) plan.lineUpdates.push({ id: l.id, version: l.version, set });
    } else if (typeof target === "number" && conflicted && lineById.get(target)!.oneNetName !== g.name) {
      plan.warnings.push(`"${cleanDisplayName(g.name)}" tem números em conflito: o nome da linha #${target} fica como está.`);
    }
  }
  // 5. Deixaram de vir: só os do portal desta secção (os manuais nunca)
  const sectionActive = active.filter((n) => n.source === "portal" && n.section === section);
  for (const n of sectionActive) {
    if (matched.has(n.id) || takenOff.has(n.id)) continue;
    plan.missing.push({ numberId: n.id, lineId: n.lineId, shortCode: n.shortCode, applied: opts.deactivateMissing });
  }
  if (opts.deactivateMissing && plan.missing.length) {
    const share = plan.missing.length / Math.max(1, sectionActive.length);
    if (share > IMPORT_MAX_DEACTIVATE_SHARE) {
      plan.blocked = `Ficavam inativos ${plan.missing.length} de ${sectionActive.length} números desta secção (mais de ${Math.round(IMPORT_MAX_DEACTIVATE_SHARE * 100)} %). Colaste a tabela toda? Se sim, tira a caixa "Desativar os que deixaram de vir" e desativa-os à mão.`;
    }
    for (const m of plan.missing) {
      const n = active.find((x) => x.id === m.numberId)!;
      Object.assign(updateOf(n).set, { active: false, offBy: "importacao" });
      for (const k of [n.shortKey, n.publicKey]) if (k) { plan.keysOff.push(k); if (lineOfKey.get(k)?.numberId === n.id) lineOfKey.delete(k); }
    }
  }
  plan.numberUpdates = [...numUpdate.values()].filter((u) => Object.keys(u.set).length).sort((a, b) => a.id - b.id);
  plan.counts.newLines = plan.newLines.length;
  plan.counts.newNumbers = plan.newNumbers.length;
  plan.counts.moves = plan.moves.length;
  plan.counts.conflicts = plan.conflicts.length;
  plan.counts.missing = plan.missing.length;
  plan.counts.phoneChanges = plan.phoneChanges.length;
  if (opts.expectedUsers != null && section === "utilizadores") {
    const named = groups.filter((g) => !g.generic).length;
    if (named !== opts.expectedUsers) plan.warnings.push(`Disseste ${opts.expectedUsers} utilizadores com nome, e a colagem dá ${named} linhas com nome. Vê os agrupamentos antes de aplicar.`);
  }
  // só as que deixam mesmo de ser nossas (uma chave que passa para um número novo continua nossa)
  plan.keysOff = [...new Set(plan.keysOff)].filter((k) => !lineOfKey.has(k)).sort();
  return plan;
}

/**
 * Uma chave ativa em linhas diferentes (o curto de uma igual ao público de
 * outra). Devolve as chaves repetidas. PURA.
 */
export function crossLineKeys(numbers: ReadonlyArray<Pick<NumberState, "lineId" | "shortKey" | "publicKey" | "active">>): string[] {
  const at = new Map<string, number>();
  const bad = new Set<string>();
  for (const n of numbers) {
    if (!n.active) continue;
    for (const k of new Set([n.shortKey, n.publicKey].filter((x): x is string => !!x))) {
      const prev = at.get(k);
      if (prev !== undefined && prev !== n.lineId) bad.add(k);
      else at.set(k, n.lineId);
    }
  }
  return [...bad].sort();
}

/** "Quem usa": as regras que o servidor verifica. Devolve o erro, ou null. PURA. */
export function holderError(o: { holder: LineHolder; employeeId: number | null; nameSource: ValueSource; displayName: string }): string | null {
  if (o.holder === "colaborador" && o.employeeId == null) return "Escolhe o colaborador.";
  if (o.holder !== "colaborador" && o.employeeId != null) return "Só uma linha de um colaborador tem ficha ligada.";
  if (o.holder === "extra" && (o.nameSource !== "manual" || !o.displayName.trim() || o.displayName === LINE_NO_NAME)) return "Um extra (sem ficha fixa) precisa de um nome escrito à mão.";
  return null;
}

/**
 * O nome de um número da central, pela ordem única (fase 3A, ponto 4.4):
 *  1. nome escrito à mão no número (o que já existia, `central_numbers.name`);
 *  2. nome da linha escrito à mão;
 *  3. colaborador ligado e ativo;
 *  4. nome da linha vindo do portal;
 *  5. o mesmo para a extensão "provável" (1410 → 410; 41000 → 410), marcado.
 * PURA.
 */
export interface LabelSources {
  numberName(key: string): string | null;
  line(key: string): { displayName: string; nameSource: ValueSource; employeeName: string | null } | null;
}
export function resolveLineLabel(key: string, src: LabelSources): { name: string; probable: boolean } | null {
  const direct = (k: string): string | null => {
    const own = src.numberName(k);
    if (own) return own;
    const l = src.line(k);
    if (!l) return null;
    if (l.nameSource === "manual") return l.displayName;
    return l.employeeName ?? l.displayName;
  };
  const name = direct(key);
  if (name) return { name, probable: false };
  const ext = /^\d+$/.test(key) ? probableFrom(key) : null;
  const guess = ext ? direct(ext) : null;
  return guess ? { name: guess, probable: true } : null;
}
