/**
 * Integrações → Central Vodafone (só super admin), fase 3A: a lista de números
 * da central. Cada linha junta os números de uma pessoa, mesa, PDA ou portão
 * (fixo, telemóvel, computador) e diz quem a usa. Importa-se do portal One Net
 * por colagem, com pré-visualização; edita-se à mão; tudo se desfaz.
 * Servidor: server/centralLines.ts (procedimentos `central.onenetLines*`).
 */
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { ClipboardPaste, History, ListTree, Undo2, Wrench } from "lucide-react";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../../server/routers";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { QueryErrorNote } from "@/components/QueryErrorNote";
import { fmtPhone } from "@/components/crm/crmUi";
import { fmtPTDateTime } from "@/lib/lisbonTime";
import {
  LINE_CITIES, LINE_CITY_LABELS, LINE_DEVICES, LINE_DEVICE_LABELS, LINE_HOLDERS, LINE_HOLDER_LABELS, LINE_KINDS, LINE_KIND_LABELS, PORTAL_SECTION_LABELS,
  type LineCity, type LineDevice, type LineHolder, type LineKind,
} from "@shared/centralLines";

type Out = inferRouterOutputs<AppRouter>["central"];
type Line = Out["onenetLines"]["lines"][number];
type Preview = Out["onenetLinesImportPreview"];
type OldPreview = Out["onenetOldShortsPreview"];
const onError = (e: { message: string }) => { toast.error(e.message); };
const OP_KIND: Record<string, string> = { importacao: "Importação", correcao: "Correção", edicao: "Edição", desfazer: "Desfazer" };

export function CentralLinesSection() {
  const utils = trpc.useUtils();
  const q = trpc.central.onenetLines.useQuery();
  const refresh = () => utils.central.onenetLines.invalidate();
  const d = q.data;
  const [filter, setFilter] = useState("");
  const [showOff, setShowOff] = useState(false);
  const lines = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return (d?.lines ?? []).filter((l) => (showOff || l.active) && (!f || l.displayName.toLowerCase().includes(f) || l.numbers.some((n) => n.shortCode.includes(f) || (n.publicNumber ?? "").includes(f))));
  }, [d, filter, showOff]);

  return (
    <div className="space-y-3 rounded-md border p-3">
      <div className="text-xs font-medium flex items-center gap-2"><ListTree className="h-3.5 w-3.5" /> Lista de números da central (linhas)</div>
      <p className="text-xs text-muted-foreground">
        Dá nome e dono a cada número: uma linha junta o fixo, o telemóvel e o computador da mesma pessoa, mesa, PDA ou portão. O nome aparece nas chamadas,
        nas perdidas e no aviso no ecrã; quem liga de um destes números conta como interno e não entra nas perdidas. Ligar uma linha a um colaborador é só
        identificação: não lhe dá acesso a nada (isso continua a ser em "Números da central e quem os atende").
      </p>
      {q.isError && <QueryErrorNote error={q.error} onRetry={() => q.refetch()} retrying={q.isFetching} what="a lista de números" />}
      {q.isLoading && <p className="text-xs text-muted-foreground">A carregar…</p>}
      {d && <OldKeys count={d.oldKeys} onDone={refresh} />}
      {d && <ImportBox stampNow={d.stamp} onDone={refresh} />}
      {d && <OldShortsBox onDone={refresh} />}
      {d && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Procurar nome ou número" aria-label="Procurar linha" className="h-8 max-w-xs text-xs" />
            <label className="flex items-center gap-1.5 text-xs"><Checkbox checked={showOff} onCheckedChange={(v) => setShowOff(v === true)} />Mostrar as inativas</label>
            <span className="text-xs text-muted-foreground">{d.lines.filter((l) => l.active).length} linhas ativas</span>
          </div>
          {d.lines.length === 0 && <p className="text-xs text-muted-foreground">Ainda não há linhas. Cola a tabela do portal One Net em "Importar do portal".</p>}
          {lines.map((l) => <LineCard key={l.id} line={l} all={d.lines} onDone={refresh} />)}
        </div>
      )}
      {d && <Operations ops={d.operations} onDone={refresh} />}
    </div>
  );
}

function OldKeys({ count, onDone }: { count: { calls: number; numbers: number; people: number } | null; onDone: () => void }) {
  // Corre por lotes: enquanto faltarem, pede o lote seguinte (cada lote é uma operação que se pode desfazer).
  const fix = trpc.central.onenetOldKeysFix.useMutation({
    onSuccess: (r) => {
      toast.success(`Corrigidas: ${r.fixed.calls} chamadas, ${r.fixed.numbers} números, ${r.fixed.people} pessoas.${r.remaining ? ` Faltam ${r.remaining}: a continuar…` : ""}${r.kept.length ? ` Ficaram ${r.kept.length} como estavam.` : ""}`);
      if (r.kept.length && !r.remaining) toast.message(r.kept.slice(0, 5).join("; "));
      if (r.remaining > 0) fix.mutate(); else onDone();
    },
    onError: (e) => { onError(e); onDone(); },
  });
  if (!count) return null;
  const total = count.calls + count.numbers + count.people;
  if (!total) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
      <Wrench className="h-3.5 w-3.5" />
      <span className="flex-1">Há registos com a leitura antiga dos curtos de 8 algarismos (como se fossem telefones de fora): {count.calls} chamadas, {count.numbers} nomes de números, {count.people} pessoas em números.</span>
      <Button size="sm" variant="outline" className="h-7" disabled={fix.isPending}
        onClick={() => { if (window.confirm("Passar estes registos para a chave nova? Fica uma cópia e pode desfazer-se em \"Últimas operações\".")) fix.mutate(); }}>Corrigir chaves antigas</Button>
    </div>
  );
}

function ImportBox({ stampNow, onDone }: { stampNow: string; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [opts, setOpts] = useState({ confirmMoves: false, confirmConflicts: false, confirmPhoneChanges: false, deactivateMissing: false });
  const [expected, setExpected] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const options = { ...opts, expectedUsers: expected.trim() ? Number(expected) : null };
  const run = trpc.central.onenetLinesImportPreview.useMutation({ onSuccess: setPreview, onError });
  const apply = trpc.central.onenetLinesImportApply.useMutation({
    onSuccess: (r) => { toast.success(`Importado: ${r.counts.newNumbers} números novos, ${r.counts.changed} mudados.`); setPreview(null); setText(""); onDone(); }, onError,
  });
  const stale = preview && preview.stamp !== stampNow;
  const p = preview?.plan;
  if (!open) return <Button size="sm" variant="outline" className="h-8" onClick={() => setOpen(true)}><ClipboardPaste className="mr-1.5 h-3.5 w-3.5" />Importar do portal</Button>;
  return (
    <div className="space-y-2 rounded-md border bg-card p-2">
      <div className="text-xs font-medium">Importar do portal One Net</div>
      <p className="text-xs text-muted-foreground">
        No portal, copia a tabela de "Números de utilizadores" (ou a de "Números da empresa") com o cabeçalho e cola aqui. Uma tabela de cada vez.
        Nada muda antes de "Aplicar". O nome, o tipo e a cidade que escreveres à mão nunca são trocados, nem quem usa a linha.
      </p>
      <Textarea value={text} onChange={(e) => { setText(e.target.value); setPreview(null); }} rows={6} className="font-mono text-xs" placeholder="Número ; Número curto ; Nome de utilizador ; Nome do grupo" aria-label="Tabela do portal" />
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <label className="flex items-center gap-1.5"><Checkbox checked={opts.confirmMoves} onCheckedChange={(v) => { setOpts({ ...opts, confirmMoves: v === true }); setPreview(null); }} />Aceitar números que mudam de linha</label>
        <label className="flex items-center gap-1.5"><Checkbox checked={opts.confirmConflicts} onCheckedChange={(v) => { setOpts({ ...opts, confirmConflicts: v === true }); setPreview(null); }} />Aceitar os conflitos (o portal ganha)</label>
        <label className="flex items-center gap-1.5"><Checkbox checked={opts.confirmPhoneChanges} onCheckedChange={(v) => { setOpts({ ...opts, confirmPhoneChanges: v === true }); setPreview(null); }} />Aceitar curtos com outro número público (mudou de pessoa)</label>
        <label className="flex items-center gap-1.5"><Checkbox checked={opts.deactivateMissing} onCheckedChange={(v) => { setOpts({ ...opts, deactivateMissing: v === true }); setPreview(null); }} />Desativar os que deixaram de vir</label>
        <label className="flex items-center gap-1.5">Utilizadores no portal<Input value={expected} onChange={(e) => { setExpected(e.target.value.replace(/\D/g, "")); setPreview(null); }} className="h-7 w-16 text-xs" inputMode="numeric" aria-label="Quantos utilizadores o portal diz ter" /></label>
      </div>
      <div className="flex gap-2">
        <Button size="sm" variant="outline" className="h-8" disabled={!text.trim() || run.isPending} onClick={() => run.mutate({ text, options })}>Pré-visualizar</Button>
        {p && !preview?.errors.length && <Button size="sm" className="h-8" disabled={!!p.blocked || !!stale || apply.isPending} onClick={() => apply.mutate({ text, options, stamp: preview!.stamp })}>Aplicar</Button>}
        <Button size="sm" variant="ghost" className="h-8" onClick={() => { setOpen(false); setPreview(null); }}>Fechar</Button>
      </div>
      {preview && <ImportPreviewView preview={preview} stale={!!stale} />}
    </div>
  );
}

function ImportPreviewView({ preview, stale }: { preview: Preview; stale: boolean }) {
  const p = preview.plan;
  return (
    <div className="space-y-1.5 text-xs">
      {preview.section && <div className="font-medium">{PORTAL_SECTION_LABELS[preview.section]}</div>}
      {preview.errors.length > 0 && (
        <ul className="list-disc pl-4 text-red-700 dark:text-red-400">{preview.errors.slice(0, 20).map((e, i) => <li key={i}>{e.line ? `Linha ${e.line}: ` : ""}{e.message}</li>)}</ul>
      )}
      {stale && <p className="text-amber-700">A lista mudou desde esta pré-visualização: faz outra.</p>}
      {p && (
        <>
          <p>{p.counts.rows} linhas coladas em {p.counts.groups} grupos: {p.counts.newLines} linhas novas, {p.counts.newNumbers} números novos, {p.counts.changed} mudados, {p.counts.same} iguais.</p>
          {p.blocked && <p className="font-medium text-red-700 dark:text-red-400">{p.blocked}</p>}
          {p.warnings.map((w, i) => <p key={i} className="text-amber-700 dark:text-amber-400">{w}</p>)}
          {p.phoneChanges.length > 0 && <Details title={`Curtos com outro número público (${p.phoneChanges.length})`} open items={p.phoneChanges.map((c) => `${c.shortCode} (linha #${c.lineId}): ${c.from ?? "sem número"} → ${c.to ?? "sem número"}${c.applied ? ": o antigo fica inativo e entra um novo" : ": fica como está (só com a confirmação)"}`)} />}
          {p.renumbers.length > 0 && <Details title={`Mudam de curto, com o mesmo número público (${p.renumbers.length})`} open items={p.renumbers.map((r) => `linha #${r.lineId}: ${r.from} → ${r.to}`)} />}
          {p.renames.length > 0 && <Details title={`Linhas que mudam de nome (${p.renames.length})`} open items={p.renames.map((r) => `#${r.lineId}: ${r.from} → ${r.to}`)} />}
          {p.moves.length > 0 && <Details title={`Mudam de linha (${p.moves.length})`} items={p.moves.map((m) => `${m.shortCode}: da linha #${m.fromLineId} para ${m.to}${m.applied ? "" : " (só com a confirmação)"}`)} />}
          {p.conflicts.length > 0 && <Details title={`Conflitos (${p.conflicts.length})`} items={p.conflicts.map((c) => `${c.shortCode}${c.withNumberId !== null ? ` ↔ ${c.withShortCode} (linha #${c.withLineId})` : ""}: ${c.reason}${c.applied ? "" : " (fica como está)"}`)} />}
          {p.missing.length > 0 && <Details title={`Deixaram de vir (${p.missing.length})`} items={p.missing.map((m) => `${m.shortCode} (linha #${m.lineId})${m.applied ? ": desativa-se" : ": fica ativo"}`)} />}
          {preview.missedBack > 0 && <p>Ao desativar, {preview.missedBack} perdidas dos últimos 30 dias voltam a contar.</p>}
          {preview.groups.length > 0 && <Details title={`Números novos por linha (${preview.groups.length})`} items={preview.groups.map((g) => `${g.name} (${g.line}): ${g.numbers.join(", ")}`)} />}
        </>
      )}
    </div>
  );
}

function Details({ title, items, open }: { title: string; items: string[]; open?: boolean }) {
  return (
    <details open={open}>
      <summary className="cursor-pointer">{title}</summary>
      <ul className="list-disc pl-4">{items.slice(0, 200).map((t, i) => <li key={i}>{t}</li>)}</ul>
      {items.length > 200 && <p className="text-muted-foreground">E mais {items.length - 200}.</p>}
    </details>
  );
}

function OldShortsBox({ onDone }: { onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<OldPreview | null>(null);
  const run = trpc.central.onenetOldShortsPreview.useMutation({ onSuccess: setPreview, onError });
  const apply = trpc.central.onenetOldShortsApply.useMutation({ onSuccess: (r) => { toast.success(`${r.added} curtos antigos juntos às linhas.`); setPreview(null); setText(""); onDone(); }, onError });
  const STATUS: Record<OldPreview["rows"][number]["status"], string> = { novo: "junta-se", ja_esta: "já está", sem_novo: "o novo não está na lista", conflito: "já está noutra linha" };
  if (!open) return <Button size="sm" variant="outline" className="ml-2 h-8" onClick={() => setOpen(true)}>Curtos antigos</Button>;
  return (
    <div className="space-y-2 rounded-md border bg-card p-2">
      <div className="text-xs font-medium">Curtos antigos dos computadores</div>
      <p className="text-xs text-muted-foreground">Uma linha por número: o curto antigo e o novo, separados por ";" (ex.: 12345678;2101). O antigo junta-se à linha do novo, para as chamadas antigas também terem nome.</p>
      <Textarea value={text} onChange={(e) => { setText(e.target.value); setPreview(null); }} rows={4} className="font-mono text-xs" placeholder="antigo;novo" aria-label="Curtos antigos e novos" />
      <div className="flex gap-2">
        <Button size="sm" variant="outline" className="h-8" disabled={!text.trim() || run.isPending} onClick={() => run.mutate({ text })}>Pré-visualizar</Button>
        {preview && !preview.errors.length && <Button size="sm" className="h-8" disabled={apply.isPending || !preview.rows.some((r) => r.status === "novo")} onClick={() => apply.mutate({ text, stamp: preview.stamp })}>Aplicar</Button>}
        <Button size="sm" variant="ghost" className="h-8" onClick={() => { setOpen(false); setPreview(null); }}>Fechar</Button>
      </div>
      {preview && (
        <div className="text-xs">
          {preview.errors.map((e, i) => <p key={i} className="text-red-700 dark:text-red-400">Linha {e.line}: {e.message}</p>)}
          <ul className="list-disc pl-4">{preview.rows.map((r) => <li key={r.line}>{r.oldCode} → {r.newCode}{r.lineName ? ` (${r.lineName})` : ""}: {STATUS[r.status]}</li>)}</ul>
        </div>
      )}
    </div>
  );
}

function LineCard({ line: l, all, onDone }: { line: Line; all: Line[]; onDone: () => void }) {
  const opts = { onSuccess: onDone, onError };
  const edit = trpc.central.onenetLineEdit.useMutation(opts);
  const editNumber = trpc.central.onenetLineNumberEdit.useMutation(opts);
  const move = trpc.central.onenetLineNumbersMove.useMutation({ ...opts, onSuccess: () => { setPicked([]); onDone(); } });
  const join = trpc.central.onenetLinesJoin.useMutation(opts);
  const useName = trpc.central.onenetLineUseName.useMutation({ ...opts, onSuccess: (r) => { toast.success(`${r.cleared} nome(s) antigo(s) limpos.`); onDone(); } });
  const add = trpc.central.onenetLineNumberAdd.useMutation({ ...opts, onSuccess: () => { setNewCode(""); onDone(); } });
  const [name, setName] = useState(l.displayName);
  const [picked, setPicked] = useState<number[]>([]);
  const [newCode, setNewCode] = useState("");
  const [employeesOn, setEmployeesOn] = useState(false);
  const employees = trpc.central.onenetLineEmployees.useQuery(undefined, { enabled: employeesOn || l.holder === "colaborador", staleTime: 5 * 60_000 });
  const busy = edit.isPending || editNumber.isPending || move.isPending || join.isPending || add.isPending;
  const base = { id: l.id, version: l.version };
  const others = all.filter((o) => o.id !== l.id && o.active);
  const hasOldNames = l.numbers.some((n) => n.numberName);

  return (
    <div className={`space-y-2 rounded-md border p-2 ${l.active ? "bg-card" : "bg-muted/40 opacity-75"}`}>
      <div className="flex flex-wrap items-center gap-2">
        <form className="flex min-w-0 items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); if (name.trim() && name.trim() !== l.displayName) edit.mutate({ ...base, displayName: name.trim() }); }}>
          <Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} aria-label="Nome da linha" className="h-8 w-56 text-xs font-semibold" />
          {name.trim() !== l.displayName && <Button type="submit" size="sm" variant="outline" className="h-8" disabled={busy}>Guardar</Button>}
        </form>
        {l.nameSource === "manual" && <span className="text-[11px] text-muted-foreground" title="A importação não troca este nome">escrito à mão</span>}
        <Select value={l.kind} onValueChange={(v) => edit.mutate({ ...base, kind: v as LineKind })} disabled={busy}>
          <SelectTrigger className="h-8 w-[110px] text-xs" aria-label="Tipo"><SelectValue /></SelectTrigger>
          <SelectContent>{LINE_KINDS.map((k) => <SelectItem key={k} value={k}>{LINE_KIND_LABELS[k]}</SelectItem>)}</SelectContent>
        </Select>
        <Select value={l.city ?? "none"} onValueChange={(v) => edit.mutate({ ...base, city: v === "none" ? null : (v as LineCity) })} disabled={busy}>
          <SelectTrigger className="h-8 w-[100px] text-xs" aria-label="Cidade"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="none">Sem cidade</SelectItem>{LINE_CITIES.map((c) => <SelectItem key={c} value={c}>{LINE_CITY_LABELS[c]}</SelectItem>)}</SelectContent>
        </Select>
        <Select value={l.holder} onValueChange={(v) => { if (v === "colaborador") setEmployeesOn(true); else edit.mutate({ ...base, holder: v as LineHolder }); }} disabled={busy}>
          <SelectTrigger className="h-8 w-[170px] text-xs" aria-label="Quem usa"><SelectValue /></SelectTrigger>
          <SelectContent>{LINE_HOLDERS.map((h) => <SelectItem key={h} value={h}>{LINE_HOLDER_LABELS[h]}</SelectItem>)}</SelectContent>
        </Select>
        {(l.holder === "colaborador" || employeesOn) && (
          <SearchableSelect value={l.employeeId ? String(l.employeeId) : ""} placeholder={l.employeeName ?? "Escolher colaborador"} className="h-8 w-[200px] max-w-full text-xs" disabled={busy || !employees.data}
            options={(employees.data ?? []).map((e) => ({ value: String(e.id), label: e.fullName }))}
            onChange={(v) => { if (v) { edit.mutate({ ...base, holder: "colaborador", employeeId: Number(v) }); setEmployeesOn(false); } }} />
        )}
        {l.employeeInactive && <span className="text-[11px] text-amber-700">ficha inativa: o nome volta ao da linha</span>}
        {l.active && !l.numbers.some((n) => n.active) && <span className="text-[11px] text-amber-700">sem números ativos</span>}
        <Button size="sm" variant="ghost" className="ml-auto h-8 text-xs" disabled={busy} onClick={() => edit.mutate({ ...base, active: !l.active })}>{l.active ? "Desativar" : "Ativar"}</Button>
      </div>
      {l.oneNetName && l.oneNetName !== l.displayName && <div className="text-[11px] text-muted-foreground">No portal: {l.oneNetName}</div>}
      <div className="space-y-1">
        {l.numbers.map((n) => (
          <div key={n.id} className={`flex flex-wrap items-center gap-2 text-xs ${n.active ? "" : "opacity-60"}`}>
            <Checkbox checked={picked.includes(n.id)} onCheckedChange={(v) => setPicked(v === true ? [...picked, n.id] : picked.filter((x) => x !== n.id))} aria-label={`Escolher ${n.shortCode}`} />
            <span className="w-24 font-mono">{n.shortCode}</span>
            <span className="w-32 tabular-nums text-muted-foreground">{n.publicNumber ? fmtPhone(n.publicNumber) : "—"}</span>
            <Select value={n.device} onValueChange={(v) => editNumber.mutate({ id: n.id, version: n.version, device: v as LineDevice })} disabled={busy}>
              <SelectTrigger className="h-7 w-[150px] text-xs" aria-label="Aparelho"><SelectValue /></SelectTrigger>
              <SelectContent>{LINE_DEVICES.map((x) => <SelectItem key={x} value={x}>{LINE_DEVICE_LABELS[x]}</SelectItem>)}</SelectContent>
            </Select>
            {n.ambiguous && <span className="text-amber-700" title="Curto de 9 algarismos diferente do público: parece um telemóvel de fora, por isso nunca torna interno quem liga">curto ambíguo</span>}
            {n.lineManual && <span className="text-muted-foreground" title="A importação não o muda de linha">mudado à mão</span>}
            {n.source === "manual" && <span className="text-muted-foreground">escrito à mão</span>}
            {n.note && <span className="text-muted-foreground">{n.note}</span>}
            {n.numberName && <span className="text-muted-foreground">nome antigo: {n.numberName}</span>}
            <Button size="sm" variant="ghost" className="ml-auto h-7 text-xs" disabled={busy} onClick={() => editNumber.mutate({ id: n.id, version: n.version, active: !n.active })}>{n.active ? "Desativar" : "Ativar"}</Button>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {picked.length > 0 && (
          <>
            <Button size="sm" variant="outline" className="h-7 text-xs" disabled={busy} onClick={() => {
              const nm = window.prompt("Nome da linha nova:");
              if (nm?.trim()) move.mutate({ numbers: l.numbers.filter((n) => picked.includes(n.id)).map((n) => ({ id: n.id, version: n.version })), newLineName: nm.trim() });
            }}>Separar para linha nova</Button>
            <SearchableSelect value="" placeholder="Mudar para a linha…" className="h-7 w-[200px] text-xs" disabled={busy}
              options={others.map((o) => ({ value: String(o.id), label: o.displayName }))}
              onChange={(v) => { if (v) move.mutate({ numbers: l.numbers.filter((n) => picked.includes(n.id)).map((n) => ({ id: n.id, version: n.version })), toLineId: Number(v) }); }} />
          </>
        )}
        {l.active && others.length > 0 && (
          <SearchableSelect value="" placeholder="Juntar esta linha a…" className="h-7 w-[200px] text-xs" disabled={busy}
            options={others.map((o) => ({ value: String(o.id), label: o.displayName }))}
            onChange={(v) => { const into = others.find((o) => o.id === Number(v)); if (into && window.confirm(`Juntar "${l.displayName}" a "${into.displayName}"? Os números passam e esta linha fica inativa.`)) join.mutate({ fromId: l.id, fromVersion: l.version, intoId: into.id, intoVersion: into.version }); }} />
        )}
        {hasOldNames && <Button size="sm" variant="ghost" className="h-7 text-xs" disabled={busy || useName.isPending} onClick={() => useName.mutate({ lineId: l.id })}>Usar o nome da linha</Button>}
        <form className="flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); if (newCode.trim()) add.mutate({ lineId: l.id, shortCode: newCode.trim(), device: "computador" }); }}>
          <Input value={newCode} onChange={(e) => setNewCode(e.target.value.replace(/[^\d]/g, ""))} placeholder="Acrescentar curto" aria-label="Acrescentar um curto à mão" className="h-7 w-32 text-xs" inputMode="numeric" />
          {newCode && <Button type="submit" size="sm" variant="outline" className="h-7 text-xs" disabled={busy}>Acrescentar</Button>}
        </form>
      </div>
    </div>
  );
}

function Operations({ ops, onDone }: { ops: Out["onenetLines"]["operations"]; onDone: () => void }) {
  const undo = trpc.central.onenetLinesUndo.useMutation({ onSuccess: (r) => { toast.success(`Desfeito (${r.undone} mudanças).`); onDone(); }, onError });
  if (!ops.length) return null;
  return (
    <details className="text-xs">
      <summary className="cursor-pointer font-medium"><History className="mr-1 inline h-3.5 w-3.5" />Últimas operações</summary>
      <ul className="mt-1 space-y-1">
        {ops.map((o) => (
          <li key={o.id} className="flex flex-wrap items-center gap-2">
            <span className="tabular-nums text-muted-foreground">{fmtPTDateTime(o.at)}</span>
            <span className="font-medium">{OP_KIND[o.kind] ?? o.kind}</span>
            <span className="flex-1">{o.summary}{o.by ? ` · ${o.by}` : ""}{o.undoneAt ? ` · desfeita ${fmtPTDateTime(o.undoneAt)}` : ""}</span>
            {o.canUndo && (o.kind === "importacao" || o.kind === "correcao" || o.kind === "edicao") && (
              <Button size="sm" variant="ghost" className="h-7 text-xs" disabled={undo.isPending}
                onClick={() => { if (window.confirm("Desfazer esta operação? Se alguma coisa mudou entretanto, recusa e diz o quê.")) undo.mutate({ id: o.id, kind: o.kind as "importacao" | "correcao" | "edicao" }); }}><Undo2 className="mr-1 h-3.5 w-3.5" />Desfazer</Button>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}
