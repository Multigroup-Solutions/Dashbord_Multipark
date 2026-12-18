/**
 * Comunicação → Central, separadores "Chamadas" e "Perdidas": as chamadas que os
 * avisos do portal One Net contam (interruptor CENTRAL_ONENET_CALLS). Cada
 * pessoa vê as dos números da central em que está; admin e super admin, todas.
 * Servidor: server/centralRouter.ts (calls, missed, missedHandled).
 */
import { useState } from "react";
import { Link } from "wouter";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../../server/routers";
import { Check, Loader2, Phone, PhoneIncoming, PhoneOutgoing, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { QueryErrorNote } from "@/components/QueryErrorNote";
import { fmtPhone } from "@/components/crm/crmUi";
import { usePersistedState } from "@/hooks/usePersistedState";
import { fmtPTDateTime } from "@/lib/lisbonTime";
import { telHref } from "@shared/phone";
import { centralNumberText } from "./centralNumberText";
import { CENTRAL_MISSED_DAYS, CENTRAL_STATE_LABELS, formatTalk, type CentralCallState } from "@shared/centralPhoneCalls";

type Call = inferRouterOutputs<AppRouter>["central"]["calls"]["calls"][number];
type Who = Call["who"];
/** Com a página à vista, a lista atualiza-se sozinha (escondida, o browser não pergunta). */
const REFRESH_MS = 30_000;

const STATE_CLS: Record<CentralCallState, string> = {
  ringing: "bg-sky-100 text-sky-800 border-sky-200", in_progress: "bg-sky-100 text-sky-800 border-sky-200",
  answered: "bg-emerald-100 text-emerald-800 border-emerald-200", answered_elsewhere: "bg-emerald-50 text-emerald-800 border-emerald-200",
  missed: "bg-red-100 text-red-800 border-red-200", not_answered: "bg-amber-100 text-amber-900 border-amber-200", unknown: "bg-muted text-muted-foreground",
};
const stateLabel = (c: Pick<Call, "state" | "direction">) => (c.state === "ringing" && c.direction === "out" ? "A chamar" : CENTRAL_STATE_LABELS[c.state]);

function Direction({ value }: { value: Call["direction"] }) {
  if (value === "in") return <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400"><PhoneIncoming className="h-4 w-4" />Recebida</span>;
  if (value === "out") return <span className="inline-flex items-center gap-1 text-sky-700 dark:text-sky-400"><PhoneOutgoing className="h-4 w-4" />Feita</span>;
  return <span className="text-muted-foreground">—</span>;
}
function WhoName({ who, hidden }: { who: Who; hidden: boolean }) {
  if (!who) return <span className="text-muted-foreground">{hidden ? "Número oculto" : "Sem ficha"}</span>;
  return (
    <>
      {who.href ? <Link href={who.href} className="text-primary hover:underline">{who.name}</Link> : who.name}
      {who.probable && <span className="ml-1 text-[11px] text-muted-foreground">(provável)</span>}
      {who.code && <span className="ml-1.5 font-mono text-[11px] text-muted-foreground">{who.code}</span>}
      <span className="ml-1.5 text-[11px] text-muted-foreground">{who.kind}</span>
    </>
  );
}

function PhoneLink({ phone, hidden }: { phone: string | null; hidden: boolean }) {
  if (hidden || !phone) return <>—</>;
  return telHref(phone) ? <a href={telHref(phone)} className="whitespace-nowrap hover:underline">{fmtPhone(phone)}</a> : <>{phone}</>;
}

const PERIODS = [{ value: "hoje", label: "Hoje" }, { value: "7d", label: "7 dias" }, { value: "30d", label: "30 dias" }, { value: "tudo", label: "Tudo" }] as const;
const FILTERS = [
  { value: "all", label: "Todas" }, { value: "in", label: "Recebidas" }, { value: "out", label: "Feitas" },
  { value: "answered", label: "Atendidas" }, { value: "missed", label: "Perdidas" }, { value: "not_answered", label: "Não atenderam" },
] as const;

const NO_NUMBER = "Ainda não estás em nenhum número da central. Quem trata disso é o super admin, em Integrações → Central Vodafone.";
/** "Mostrar as chamadas à equipa" desligado: só o super admin as vê. */
export const CENTRAL_HIDDEN_NOTE = "As chamadas novas da central ainda não estão disponíveis para a equipa.";

export function CentralCallsTab() {
  const [period, setPeriod] = usePersistedState<(typeof PERIODS)[number]["value"]>("central.period", "7d");
  const [filter, setFilter] = usePersistedState<(typeof FILTERS)[number]["value"]>("central.filter", "all");
  const [target, setTarget] = useState("all");
  const q = trpc.central.calls.useQuery({
    period, direction: filter === "in" || filter === "out" ? filter : null, filter: filter === "in" || filter === "out" ? "all" : filter, target: target === "all" ? null : target,
  }, { placeholderData: (p) => p, refetchInterval: REFRESH_MS });
  const d = q.data;
  const numberOf = (t: string) => d?.numbers.find((n) => n.target === t);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1">
          {PERIODS.map((p) => <Button key={p.value} size="sm" variant={period === p.value ? "selected" : "outline"} className="h-8" onClick={() => setPeriod(p.value)}>{p.label}</Button>)}
        </div>
        <Select value={filter} onValueChange={(v) => setFilter(v as typeof filter)}>
          <SelectTrigger className="h-8 w-[150px]" aria-label="Que chamadas"><SelectValue /></SelectTrigger>
          <SelectContent>{FILTERS.map((f) => <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}</SelectContent>
        </Select>
        {d && (d.seesAll || d.numbers.length > 1) && (
          <Select value={target} onValueChange={setTarget}>
            <SelectTrigger className="h-8 w-[200px]" aria-label="Número da central"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todos os números</SelectItem>
              {d.numbers.map((n) => <SelectItem key={n.target} value={n.target}>{centralNumberText(n)}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
      </div>

      {q.isError && <QueryErrorNote error={q.error} what="as chamadas" onRetry={() => q.refetch()} retrying={q.isFetching} />}
      {q.isLoading && <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />}

      {d && d.calls.length === 0 && !q.isError && (
        <p className="text-sm text-muted-foreground">{d.hidden ? CENTRAL_HIDDEN_NOTE : !d.seesAll && d.numbers.length === 0 ? NO_NUMBER : "Sem chamadas com estes filtros."}</p>
      )}
      {d && d.calls.length > 0 && (
        <>
          <div className="space-y-2 md:hidden">
            {d.calls.map((c) => (
              <div key={c.id} className="rounded-lg border bg-card p-3 text-sm space-y-1">
                <div className="flex items-center justify-between gap-2"><span className="tabular-nums text-muted-foreground">{fmtPTDateTime(c.startedAt)}</span><Badge variant="outline" className={STATE_CLS[c.state]}>{stateLabel(c)}</Badge></div>
                <div className="break-words font-medium"><WhoName who={c.who} hidden={c.hidden} /></div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><Direction value={c.direction} /><PhoneLink phone={c.phone} hidden={c.hidden} />{c.talkS !== null && <span>{formatTalk(c.talkS)}</span>}</div>
                <div className="text-xs text-muted-foreground"><NumberLabel target={c.target} number={numberOf(c.target)} /></div>
              </div>
            ))}
          </div>
          <div className="hidden overflow-x-auto rounded-lg border bg-card md:block">
            <table className="w-full text-sm">
              <thead className="bg-muted text-left text-[11px] font-bold uppercase text-muted-foreground">
                <tr>{["Quando", "", "Com quem", "Número", "Estado", "Duração", "Número da central"].map((h, i) => <th key={i} className="px-3 py-2">{h}</th>)}</tr>
              </thead>
              <tbody>
                {d.calls.map((c) => (
                  <tr key={c.id} className="border-t">
                    <td className="px-3 py-2 whitespace-nowrap">{fmtPTDateTime(c.startedAt)}</td>
                    <td className="px-3 py-2 whitespace-nowrap"><Direction value={c.direction} /></td>
                    <td className="px-3 py-2"><WhoName who={c.who} hidden={c.hidden} /></td>
                    <td className="px-3 py-2"><PhoneLink phone={c.phone} hidden={c.hidden} /></td>
                    <td className="px-3 py-2"><Badge variant="outline" className={STATE_CLS[c.state]}>{stateLabel(c)}</Badge></td>
                    <td className="px-3 py-2 whitespace-nowrap tabular-nums">{formatTalk(c.talkS)}</td>
                    <td className="px-3 py-2"><NumberLabel target={c.target} number={numberOf(c.target)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {d.truncated && <p className="text-xs text-muted-foreground">Só as {d.calls.length} mais recentes. Para ver outras, muda o período ou os filtros.</p>}
        </>
      )}
      <p className="text-xs text-muted-foreground">
        "Sem informação": a central avisou que a chamada começou, mas não como acabou. Estas chamadas não contam no Desempenho nem nos tempos de entrega.
      </p>
    </div>
  );
}

function NumberLabel({ target, number }: { target: string; number?: { code: string | null; name: string | null; probable: boolean; people: string[] } }) {
  return (
    <>
      {centralNumberText(number ? { ...number, target } : { target, name: null })}
      {!!number?.people.length && <span className="block text-[11px] text-muted-foreground">{number.people.join(", ")}</span>}
    </>
  );
}

/** Quantos números faltam tratar: só a contagem, para o separador. Se falhar, fica o último valor; sem nenhum por mostrar, null (não se sabe, não é zero). */
export function useMissedCount(): number | null {
  const q = trpc.central.missedCount.useQuery(undefined, { refetchInterval: REFRESH_MS });
  return q.data || (q.isError ? null : 0);
}

export function CentralMissedTab() {
  const utils = trpc.useUtils();
  const [handled, setHandled] = useState(false);
  const q = trpc.central.missed.useQuery({ handled }, { refetchInterval: REFRESH_MS });
  const mark = trpc.central.missedHandled.useMutation({ onSettled: () => Promise.all([utils.central.missed.invalidate(), utils.central.missedCount.invalidate()]), onError: (e) => toast.error(e.message) });
  // `undo` = a marcação que se viu; sem ela, marca como tratada
  const setDone = (ids: number[], undo?: { at: number; by: number } | null) => mark.mutate({ ids, handled: !undo, mark: undo ?? undefined }, {
    // Desfaz só as que este clique marcou: as que outra pessoa já tinha marcado ficam como estavam
    onSuccess: (r) => { if (!undo && r.ids.length) toast.success("Marcada como tratada.", { action: { label: "Desfazer", onClick: () => setDone(r.ids, r.mark) } }); },
  });
  const d = q.data;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1">
        <Button size="sm" variant={handled ? "outline" : "selected"} className="h-8" onClick={() => setHandled(false)}>Por tratar</Button>
        <Button size="sm" variant={handled ? "selected" : "outline"} className="h-8" onClick={() => setHandled(true)}>Já tratadas</Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {handled
          ? `As que alguém marcou com "Já tratei", nos últimos ${CENTRAL_MISSED_DAYS} dias.`
          : `Chamadas de fora que ninguém atendeu, nos últimos ${CENTRAL_MISSED_DAYS} dias. Saem sozinhas quando alguém liga para esse número pela central, ou quando ele volta a ligar e é atendido.`}
      </p>

      {q.isError && <QueryErrorNote error={q.error} what="as perdidas" onRetry={() => q.refetch()} retrying={q.isFetching} />}
      {q.isLoading && <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />}
      {d && d.groups.length === 0 && !q.isError && (
        <p className="text-sm text-muted-foreground">{d.hidden ? CENTRAL_HIDDEN_NOTE : !d.hasNumbers ? NO_NUMBER : handled ? "Nenhuma marcada como tratada." : "Nenhuma perdida por tratar."}</p>
      )}
      <div className="space-y-2">
        {d?.groups.map((g) => (
          <div key={g.key} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border bg-card p-3 text-sm">
            <div className="min-w-0 flex-1 basis-56 space-y-0.5">
              <div className="break-words font-medium"><WhoName who={g.who} hidden={g.hidden} /></div>
              {!g.hidden && <div className="text-muted-foreground"><PhoneLink phone={g.phone} hidden={g.hidden} /></div>}
              <div className="text-xs text-muted-foreground">
                {g.times === 1 ? "1 vez" : `${g.times} vezes`} · a última {fmtPTDateTime(g.lastAt)} · para {g.numbers.map(centralNumberText).join(", ")}
              </div>
              {g.hidden && <div className="text-xs text-muted-foreground">{handled ? "" : "Sem número não dá para ligar de volta, nem para saber se são a mesma pessoa. Só saem daqui com \"Já tratei\"."}</div>}
              {handled && g.handledAt && <div className="text-xs text-muted-foreground">Tratada{g.handledBy ? ` por ${g.handledBy}` : ""}, {fmtPTDateTime(g.handledAt)}</div>}
            </div>
            <div className="flex gap-2">
              {!handled && !g.hidden && telHref(g.phone) && <Button asChild size="sm"><a href={telHref(g.phone)}><Phone className="mr-1.5 h-4 w-4" />Ligar</a></Button>}
              {d.canMark && (handled
                ? <Button size="sm" variant="outline" disabled={mark.isPending} onClick={() => setDone(g.ids, g.mark)}><Undo2 className="mr-1.5 h-4 w-4" />Desfazer</Button>
                : <Button size="sm" variant="outline" disabled={mark.isPending} onClick={() => setDone(g.ids)}><Check className="mr-1.5 h-4 w-4" />Já tratei</Button>)}
            </div>
          </div>
        ))}
      </div>
      {d?.truncated && <p className="text-xs text-muted-foreground">Há mais: aqui estão só as das 500 chamadas mais recentes.</p>}
    </div>
  );
}
