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

/**
 * A chave de um nome do portal para comparar: o nome mostrado (sem telefones), em
 * minúsculas, sem acentos e com os espaços reduzidos. "ANA", "Ana", "ÁNA" e
 * "ANA - 910000201" são o mesmo nome. A única regra para comparar nomes de grupo e
 * de linha. PURA.
 */
export function portalNameKey(name: string | null | undefined): string {
  return cleanDisplayName(name).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}
/** Dois nomes do portal são o mesmo (nenhum dos dois vazio). PURA. */
export function samePortalName(a: string | null | undefined, b: string | null | undefined): boolean {
  return a != null && b != null && portalNameKey(a) === portalNameKey(b);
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

/** `names`: os nomes do portal do grupo tal como vieram (sem repetidos, pela ordem da colagem). */
export interface PortalGroup { name: string; generic: boolean; rows: ParsedPortalRow[]; names: string[] }
/**
 * Junta numa linha os números com o mesmo nome do portal (`portalNameKey`) e não
 * genérico; os genéricos dão uma linha por número. Pela ordem da colagem. PURA.
 */
export function groupPortalRows(rows: readonly ParsedPortalRow[]): PortalGroup[] {
  const out: PortalGroup[] = [];
  const byName = new Map<string, PortalGroup>();
  for (const r of rows) {
    const generic = isGenericPortalName(r.name);
    const name = r.name.trim();
    const g = generic ? null : byName.get(portalNameKey(name));
    if (g) {
      g.rows.push(r);
      if (!g.names.includes(name)) g.names.push(name);
      continue;
    }
    const fresh: PortalGroup = { name, generic, rows: [r], names: [name] };
    out.push(fresh);
    if (!generic) byName.set(portalNameKey(name), fresh);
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
  numberUpdates: Array<{ id: number; version: number; set: Partial<Pick<NumberState, "shortCode" | "shortKey" | "publicNumber" | "publicKey" | "ambiguous" | "section" | "active" | "offBy">> & { lineRef?: LineRef } }>;
  /** Para mostrar. As que se aplicam já estão nas listas de cima. */
  moves: Array<{ numberId: number; shortCode: string; fromLineId: number; to: string; applied: boolean }>;
  /** `with*` null: o conflito é dentro da própria colagem. */
  conflicts: Array<{ shortCode: string; withNumberId: number | null; withShortCode: string | null; withLineId: number | null; reason: string; applied: boolean }>;
  missing: Array<{ numberId: number; lineId: number; shortCode: string; applied: boolean }>;
  /** O mesmo curto com outro número público (antes → depois). Aplicado: o número antigo fica inativo e entra um novo. */
  phoneChanges: Array<{ numberId: number; shortCode: string; lineId: number; from: string | null; to: string | null; applied: boolean }>;
  /** O mesmo número público com outro curto (renumeração): antes → depois. */
  renumbers: Array<{ numberId: number; lineId: number; from: string; to: string }>;
  /** Linhas que mudam de nome (antes → depois). */
  renames: Array<{ lineId: number; from: string; to: string }>;
  /** O que fica ativo depois de aplicar (chaves e nome da linha): o que a BD tem de ficar a ter. */
  finalActive: Array<{ shortKey: string; publicKey: string | null; line: string }>;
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
const keysOf = (x: { shortKey: string; publicKey: string | null }): string[] => [...new Set([x.shortKey, x.publicKey].filter((k): k is string => !!k))];
/** «A» e «B»; «A», «B» e «C». */
const quotedList = (xs: readonly string[]) => {
  const q = xs.map((x) => `«${x}»`);
  return q.length > 1 ? `${q.slice(0, -1).join(", ")} e ${q[q.length - 1]}` : q.join("");
};

/**
 * O que uma colagem muda na lista. PURA.
 *
 * Identidade de cada linha colada: primeiro o número público (o mesmo telefone,
 * mesmo com outro curto = renumeração); depois o curto. O curto sozinho não
 * decide: o mesmo curto com outro número público, cujo dono não vem noutra linha
 * da colagem, é "mudou de pessoa" e fica em conflito, salvo confirmação.
 *
 * Depois simula-se o fim: se uma chave ficasse ativa em dois números, a linha
 * colada fica como está (conflito) ou, com a confirmação, o outro fica inativo;
 * repete-se até não haver colisões. Nada chega ao índice único da BD. Um número
 * que já existe fica na linha onde está, salvo confirmação; o que foi mudado à
 * mão nunca muda. Os manuais nunca "deixam de vir". Um grupo com conflitos não
 * muda o nome da linha. O nome, o tipo e a cidade só se escrevem se a origem
 * ainda for o portal; o colaborador e o "quem usa" nunca.
 */
export function planImport(lines: readonly LineState[], numbers: readonly NumberState[], section: PortalSection, parsed: readonly ParsedPortalRow[], opts: ImportOptions): ImportPlan {
  const lineById = new Map(lines.map((l) => [l.id, l]));
  const numberById = new Map(numbers.map((n) => [n.id, n]));
  const active = numbers.filter((n) => n.active);
  const plan: ImportPlan = {
    section, newLines: [], lineUpdates: [], newNumbers: [], numberUpdates: [], moves: [], conflicts: [], missing: [], phoneChanges: [], renumbers: [], renames: [], finalActive: [], keysOff: [],
    counts: { rows: parsed.length, groups: 0, newLines: 0, newNumbers: 0, changed: 0, same: 0, moves: 0, conflicts: 0, missing: 0, phoneChanges: 0 }, warnings: [], blocked: null,
  };
  const groups = groupPortalRows(parsed);
  plan.counts.groups = groups.length;

  type Kind = "same" | "renumber" | "person" | "back" | "new";
  interface Row { i: number; row: ParsedPortalRow; g: number; existing: NumberState | null; kind: Kind; why: string | null; with: NumberState | null; dest: LineRef }
  const rs: Row[] = [];
  groups.forEach((g, gi) => g.rows.forEach((row) => rs.push({ i: rs.length, row, g: gi, existing: null, kind: "new", why: null, with: null, dest: 0 })));

  // 0. O mesmo número duas vezes na colagem: nenhuma das duas se aplica
  const firstOf = new Map<string, Row>();
  for (const r of rs) for (const k of keysOf(r.row)) {
    const o = firstOf.get(k);
    if (!o) { firstOf.set(k, r); continue; }
    for (const x of [o, r]) x.why ??= "O mesmo número vem duas vezes na colagem.";
  }

  // 1. Identidade: primeiro o número público, depois o curto (os manuais nunca são apanhados)
  const portal = active.filter((n) => n.source === "portal");
  const taken = new Set<number>();
  for (const r of rs) {
    if (!r.row.publicKey) continue;
    const hits = portal.filter((n) => !taken.has(n.id) && n.publicKey === r.row.publicKey);
    if (hits.length !== 1) continue;
    r.existing = hits[0];
    taken.add(hits[0].id);
    r.kind = hits[0].shortKey === r.row.shortKey ? "same" : "renumber";
  }
  for (const r of rs) {
    if (r.existing) continue;
    const n = portal.find((x) => x.shortKey === r.row.shortKey);
    if (n && !taken.has(n.id)) {
      taken.add(n.id);
      r.existing = n;
      if (N(n.publicKey) === r.row.publicKey) r.kind = "same";
      else {
        // o dono atual do curto não vem noutra linha da colagem (senão já tinha sido apanhado pelo público)
        r.kind = "person";
        if (!opts.confirmPhoneChanges) { r.why ??= "O mesmo curto tem agora outro número público: mudou de pessoa?"; r.with = n; }
      }
      continue;
    }
    if (n) continue; // o curto sai de um número que foi renumerado noutra linha da colagem: este é novo
    // um número que a importação desativou e voltou a vir igual: reativa-se (os desativados à mão não)
    const back = numbers.filter((x) => !x.active && x.offBy === "importacao" && x.source === "portal" && !taken.has(x.id) && x.shortKey === r.row.shortKey && N(x.publicKey) === r.row.publicKey)
      .sort((a, b) => b.id - a.id)[0];
    if (back) { taken.add(back.id); r.existing = back; r.kind = "back"; }
  }

  // 2. A linha de cada grupo: a de um número que já existe (não mudado à mão); num grupo genérico, a de quem mudou
  //    de pessoa se essa linha não tiver colaborador; senão a única ativa com o mesmo nome; senão uma nova
  //    (uma linha inativa conta como não haver linha; a de um colaborador com outro nome no portal é outra pessoa)
  const claimed = new Set<LineRef>();
  const target: LineRef[] = [];
  /** Número → a linha do colaborador de onde sai (com a confirmação): vai para a linha do grupo. */
  const leaves = new Map<number, number>();
  const lineActive = (id: number) => !!lineById.get(id)?.active;
  const hasEmployee = (l: LineState) => l.holder === "colaborador" || l.employeeId != null;
  let fresh = 0;
  // 1.ª volta: a linha de um número que já existe; 2.ª volta (os que ficaram sem linha): a de quem mudou de pessoa num
  // genérico, a única ativa com o mesmo nome, ou uma nova. Em duas voltas para a ordem da colagem não decidir.
  const pending: number[] = [];
  /**
   * Um número deste grupo numa linha de um colaborador a quem o portal dá outro nome: é outra pessoa.
   * Os nomes comparam-se pela forma (maiúsculas, acentos, telefones no nome não contam); os números
   * postos à mão na linha (separar, juntar, mudar) e as linhas sem nome do portal nunca entram.
   */
  const otherPerson = (r: Row) => {
    const e = r.existing;
    const l = e && r.kind !== "person" && !e.lineManual ? lineById.get(e.lineId) : undefined;
    return l && hasEmployee(l) && l.oneNetName != null && !samePortalName(l.oneNetName, groups[r.g].name) ? l : undefined;
  };
  groups.forEach((g, gi) => {
    const mine = rs.filter((r) => r.g === gi);
    const other = mine.filter((r) => !r.why && otherPerson(r));
    if (other.length && !opts.confirmPhoneChanges) {
      const why = `A linha #${otherPerson(other[0])!.id} está ligada a um colaborador e o portal deu-lhe outro nome: mudou de pessoa?`;
      for (const r of mine) if (!r.why) { r.why = why; r.with = r.existing; }
      target[gi] = `n0`;
      return;
    }
    for (const r of other) {
      // confirmado: a linha fica com o colaborador e o nome; os números deste grupo vão para a linha do grupo
      const l = otherPerson(r)!;
      leaves.set(r.existing!.id, l.id);
      plan.warnings.push(`A linha #${l.id} fica com o colaborador e o nome; o ${r.existing!.shortCode} passa para a linha de "${cleanDisplayName(g.name)}".`);
    }
    let t: number | null = null;
    for (const r of mine) {
      const e = r.existing;
      if (r.why || !e || e.lineManual || r.kind === "person" || otherPerson(r) || !lineActive(e.lineId) || claimed.has(e.lineId)) continue;
      t = e.lineId;
      break;
    }
    if (t === null) { pending.push(gi); return; }
    claimed.add(t);
    target[gi] = t;
  });
  for (const gi of pending) {
    const g = groups[gi];
    const mine = rs.filter((r) => r.g === gi);
    let t: LineRef | null = null;
    if (g.generic) {
      for (const r of mine) {
        const l = r.existing ? lineById.get(r.existing.lineId) : undefined;
        if (!r.why && r.kind === "person" && l && l.active && !hasEmployee(l) && !claimed.has(l.id)) { t = l.id; break; }
      }
    } else {
      const same = lines.filter((l) => l.active && samePortalName(l.oneNetName, g.name) && !claimed.has(l.id));
      if (same.length === 1) t = same[0].id;
      else if (same.length > 1) plan.warnings.push(`Há ${same.length} linhas com o nome "${cleanDisplayName(g.name)}": os números novos ficam numa linha nova.`);
    }
    if (t === null) t = `n${++fresh}`;
    claimed.add(t);
    target[gi] = t;
  }
  groups.forEach((g) => {
    if (g.rows.length > 3 && !g.generic) plan.warnings.push(`"${cleanDisplayName(g.name)}" tem ${g.rows.length} números com o mesmo nome: confirma que é uma só linha.`);
    // nomes do portal juntos só pela forma: um aviso por grupo, com cada nome uma vez
    if (g.names.length > 1) plan.warnings.push(`Juntei ${quotedList(g.names)} (escritos de forma diferente: maiúsculas, acentos, sinais ou telefone): confirma que é a mesma linha.`);
  });
  // 3. Para onde vai cada número (um que já existe só muda de linha com a confirmação; mudado à mão, nunca)
  for (const r of rs) {
    const t = target[r.g], e = r.existing;
    if (!e || r.kind === "person") { r.dest = t; continue; }
    // numa linha inativa, ou na linha do colaborador de onde o grupo saiu, não pode ficar
    const forced = !lineActive(e.lineId) || leaves.has(e.id);
    r.dest = forced ? t : e.lineManual ? e.lineId : e.lineId !== t && !opts.confirmMoves ? e.lineId : t;
  }

  // 4. O fim, simulado; uma chave em dois números ativos bloqueia a linha colada (ou, com a confirmação, desativa o outro)
  const missingIds = active.filter((n) => n.source === "portal" && n.section === section && !taken.has(n.id)).map((n) => n.id);
  const offByConflict = new Map<number, Row>();
  interface Entry { numberId: number | null; row: Row | null; shortKey: string; publicKey: string | null; lineRef: LineRef }
  const simulate = (): Entry[] => {
    const out = new Map<string, Entry>();
    for (const n of active) out.set(`#${n.id}`, { numberId: n.id, row: null, shortKey: n.shortKey, publicKey: n.publicKey, lineRef: n.lineId });
    for (const r of rs) {
      if (r.why) continue;
      const e = r.existing;
      const x = { row: r, shortKey: r.row.shortKey, publicKey: r.row.publicKey, lineRef: r.dest };
      if (e && r.kind !== "person") out.set(`#${e.id}`, { numberId: e.id, ...x });
      else {
        if (e) out.delete(`#${e.id}`);
        out.set(`r${r.i}`, { numberId: null, ...x });
      }
    }
    if (opts.deactivateMissing) for (const id of missingIds) out.delete(`#${id}`);
    for (const id of offByConflict.keys()) out.delete(`#${id}`);
    return [...out.values()];
  };
  for (let guard = 0; guard <= (rs.length + 1) * (numbers.length + 2); guard++) {
    const at = new Map<string, Entry[]>();
    for (const x of simulate()) for (const k of keysOf(x)) at.set(k, [...(at.get(k) ?? []), x]);
    let changed = false;
    for (const xs of at.values()) {
      if (xs.length < 2) continue;
      const pasted = xs.filter((x) => x.row);
      const standing = xs.filter((x) => !x.row && x.numberId !== null);
      if (!pasted.length) continue; // já estava assim antes da colagem
      if (pasted.length > 1) {
        for (const x of pasted) if (!x.row!.why) { x.row!.why = "Ficava o mesmo número ativo duas vezes."; changed = true; }
        continue;
      }
      const r = pasted[0].row!;
      // um número que vem na colagem mas cuja linha não pôde mudar nunca é "o outro": fica, e quem bate nele não muda
      const stuck = standing.map((x) => numberById.get(x.numberId!)!).find((n) => rs.some((y) => y.why && y.existing?.id === n.id));
      if (stuck) {
        if (!r.why) { r.why = `O ${stuck.shortCode} continua da linha #${stuck.lineId} porque o número dela não pôde mudar.`; r.with = stuck; changed = true; }
      } else if (opts.confirmConflicts) {
        for (const s of standing) if (!offByConflict.has(s.numberId!)) { offByConflict.set(s.numberId!, r); changed = true; }
      } else if (!r.why) {
        r.why = "A mesma chave já é de outro número ativo.";
        r.with = numberById.get(standing[0].numberId!) ?? null;
        changed = true;
      }
    }
    // o que uma linha agora bloqueada mandou desativar volta a ficar
    for (const [id, r] of offByConflict) if (r.why) { offByConflict.delete(id); changed = true; }
    if (!changed) break;
  }
  const final = simulate();

  // 5. As escritas
  const numUpdate = new Map<number, ImportPlan["numberUpdates"][number]>();
  const updateOf = (n: NumberState) => {
    let u = numUpdate.get(n.id);
    if (!u) { u = { id: n.id, version: n.version, set: {} }; numUpdate.set(n.id, u); }
    return u;
  };
  const newNumber = (r: Row) => plan.newNumbers.push({ lineRef: r.dest, device: r.row.device, shortCode: r.row.shortCode, shortKey: r.row.shortKey, publicNumber: r.row.publicNumber, publicKey: r.row.publicKey, ambiguous: r.row.ambiguous, section });
  for (const r of rs) {
    const e = r.existing, row = r.row, t = target[r.g];
    if (r.kind === "person" && e) plan.phoneChanges.push({ numberId: e.id, shortCode: row.shortCode, lineId: e.lineId, from: e.publicNumber, to: row.publicNumber, applied: !r.why });
    if (r.why) continue;
    if (!e) { newNumber(r); continue; }
    if (r.kind === "person") {
      Object.assign(updateOf(e).set, { active: false, offBy: "importacao" });
      newNumber(r);
      plan.counts.changed += 1;
      continue;
    }
    const set: ImportPlan["numberUpdates"][number]["set"] = {};
    if (!e.active) Object.assign(set, { active: true, offBy: null });
    if (e.shortCode !== row.shortCode) set.shortCode = row.shortCode;
    if (e.shortKey !== row.shortKey) set.shortKey = row.shortKey;
    if (N(e.publicNumber) !== row.publicNumber) set.publicNumber = row.publicNumber;
    if (N(e.publicKey) !== row.publicKey) set.publicKey = row.publicKey;
    if (e.ambiguous !== row.ambiguous) set.ambiguous = row.ambiguous;
    if (e.section !== section) set.section = section;
    if (r.dest !== e.lineId) set.lineRef = r.dest;
    const to = typeof t === "number" ? `#${t}` : cleanDisplayName(groups[r.g].name);
    if (r.dest !== e.lineId) plan.moves.push({ numberId: e.id, shortCode: e.shortCode, fromLineId: e.lineId, to, applied: true });
    else if (!e.lineManual && e.lineId !== t) plan.moves.push({ numberId: e.id, shortCode: e.shortCode, fromLineId: e.lineId, to, applied: false });
    else if (e.lineManual && e.lineId !== t) {
      // posto à mão na linha de um colaborador a quem o portal dá agora outro nome: fica, mas pode já não ser dele
      const l = lineById.get(e.lineId);
      if (l && hasEmployee(l) && l.oneNetName != null && !samePortalName(l.oneNetName, row.name)) {
        plan.warnings.push(`O ${e.shortCode} foi posto à mão na linha #${l.id}, de um colaborador, e o portal chama-lhe agora «${row.name.trim()}»: confirma se ainda é dele.`);
      } else plan.warnings.push(`O ${e.shortCode} foi mudado de linha à mão: fica onde está.`);
    }
    if (r.kind === "renumber") plan.renumbers.push({ numberId: e.id, lineId: e.lineId, from: e.shortCode, to: row.shortCode });
    if (Object.keys(set).length) { Object.assign(updateOf(e).set, set); plan.counts.changed += 1; } else plan.counts.same += 1;
  }
  for (const [id] of offByConflict) Object.assign(updateOf(numberById.get(id)!).set, { active: false, offBy: "importacao" });
  const sectionActive = active.filter((n) => n.source === "portal" && n.section === section);
  for (const id of missingIds) {
    const n = numberById.get(id)!;
    plan.missing.push({ numberId: n.id, lineId: n.lineId, shortCode: n.shortCode, applied: opts.deactivateMissing });
    if (opts.deactivateMissing) Object.assign(updateOf(n).set, { active: false, offBy: "importacao" });
  }
  if (opts.deactivateMissing && missingIds.length && missingIds.length / Math.max(1, sectionActive.length) > IMPORT_MAX_DEACTIVATE_SHARE) {
    plan.blocked = `Ficavam inativos ${missingIds.length} de ${sectionActive.length} números desta secção (mais de ${Math.round(IMPORT_MAX_DEACTIVATE_SHARE * 100)} %). Colaste a tabela toda? Se sim, tira a caixa "Desativar os que deixaram de vir" e desativa-os à mão.`;
  }
  for (const r of rs) if (r.why) plan.conflicts.push({ shortCode: r.row.shortCode, withNumberId: r.with?.id ?? null, withShortCode: r.with?.shortCode ?? null, withLineId: r.with?.lineId ?? null, reason: r.why, applied: false });
  for (const [id, r] of offByConflict) {
    const n = numberById.get(id)!;
    plan.conflicts.push({ shortCode: r.row.shortCode, withNumberId: id, withShortCode: n.shortCode, withLineId: n.lineId, reason: n.source === "manual" ? "Já existe como número escrito à mão: esse fica inativo." : "A mesma chave já é de outro número ativo: esse fica inativo.", applied: true });
  }

  // 6. As linhas: só se criam as que ficam com números; o nome só muda num grupo sem conflitos
  const usedRefs = new Set(final.map((x) => String(x.lineRef)));
  for (const id of new Set(leaves.values())) {
    if (!usedRefs.has(String(id))) plan.warnings.push(`A linha #${id} (de um colaborador) fica sem números ativos: desativa-a ou dá-lhe outro número.`);
  }
  const conflicted = new Set(rs.filter((r) => r.why).map((r) => r.g));
  const finalName = new Map<string, string>(lines.map((l) => [String(l.id), l.displayName]));
  groups.forEach((g, gi) => {
    const t = target[gi];
    if (typeof t === "string") {
      if (usedRefs.has(t)) {
        plan.newLines.push({ ref: t, oneNetName: g.name, displayName: shownName(g), kind: guessLineKind(g.name, section), city: guessLineCity(g.name) });
        finalName.set(t, shownName(g));
      }
      return;
    }
    const l = lineById.get(t)!;
    if (conflicted.has(gi)) {
      if (!samePortalName(l.oneNetName, g.name)) plan.warnings.push(`"${cleanDisplayName(g.name)}" tem números em conflito: o nome da linha #${t} fica como está.`);
      return;
    }
    const set: ImportPlan["lineUpdates"][number]["set"] = {};
    if (l.oneNetName !== g.name) set.oneNetName = g.name;
    if (l.nameSource === "portal" && l.displayName !== shownName(g)) set.displayName = shownName(g);
    if (l.kindSource === "portal") {
      const kind = guessLineKind(g.name, section), city = guessLineCity(g.name);
      if (l.kind !== kind) set.kind = kind;
      if (l.city !== city) set.city = city;
    }
    if (set.displayName) { plan.renames.push({ lineId: l.id, from: l.displayName, to: set.displayName }); finalName.set(String(l.id), set.displayName); }
    if (Object.keys(set).length) plan.lineUpdates.push({ id: l.id, version: l.version, set });
  });

  plan.numberUpdates = [...numUpdate.values()].filter((u) => Object.keys(u.set).length).sort((a, b) => a.id - b.id);
  plan.finalActive = final.map((x) => ({ shortKey: x.shortKey, publicKey: x.publicKey, line: finalName.get(String(x.lineRef)) ?? `#${x.lineRef}` }));
  const finalKeys = new Set(final.flatMap(keysOf));
  plan.keysOff = [...new Set(active.flatMap(keysOf))].filter((k) => !finalKeys.has(k)).sort();
  Object.assign(plan.counts, {
    newLines: plan.newLines.length, newNumbers: plan.newNumbers.length, moves: plan.moves.length, conflicts: plan.conflicts.length, missing: plan.missing.length, phoneChanges: plan.phoneChanges.length,
  });
  if (opts.expectedUsers != null && section === "utilizadores") {
    const named = groups.filter((g) => !g.generic).length;
    if (named !== opts.expectedUsers) plan.warnings.push(`Disseste ${opts.expectedUsers} utilizadores com nome, e a colagem dá ${named} linhas com nome. Vê os agrupamentos antes de aplicar.`);
  }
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
