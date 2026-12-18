/**
 * Comunicação → Central. Com o registo de chamadas desligado (interruptor
 * CENTRAL_ONENET_CALLS) é só o histórico da consola; ligado, passa a ter três
 * separadores: as chamadas novas, as perdidas e esse histórico. Com
 * "mostrar as chamadas à equipa" (CENTRAL_ONENET_TEAM) desligado, só o super
 * admin vê os três; os outros ficam com o histórico e uma frase.
 *
 * Histórico (lote 45): as chamadas que a consola de cada pessoa
 * registou (Jorge, 7 out 2026: "cada um vê as SUAS chamadas, nós vemos
 * todas"). Módulo "central": alcance próprio → só as minhas; admin e super
 * admin → todas, com filtro por pessoa. Só lê. A consola deixou de as registar em
 * dezembro de 2026.
 */
import { useState } from "react";
import { Link } from "wouter";
import { PhoneIncoming, PhoneOutgoing, PhoneCall, Loader2 } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useMultisPage } from "@/components/assistant/useMultisPage";
import { QueryErrorNote } from "@/components/QueryErrorNote";
import { CENTRAL_HIDDEN_NOTE, CentralCallsTab, CentralMissedTab, useMissedCount } from "@/components/central/CentralLiveCalls";
import { usePersistedState } from "@/hooks/usePersistedState";
import { fmtPTDateTime } from "@/lib/lisbonTime";
import { fmtPhone } from "@/components/crm/crmUi";
import { telHref } from "@shared/phone";
import type { CentralTab } from "@shared/multisPage";
import { CENTRAL_CALLS_UNTIL_LABEL, CENTRAL_CALL_MONTHS, formatCallDuration } from "@shared/centralCalls";

/** Meses fixos: já não entram chamadas novas, e um período a contar de hoje acabava vazio. */
const PERIODS = [{ value: null, label: "Tudo" }, ...CENTRAL_CALL_MONTHS];

export default function CentralPage() {
  const setup = trpc.central.setup.useQuery(undefined, { staleTime: 5 * 60_000, refetchOnMount: "always", retry: false });
  if (setup.isLoading) return <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />;
  return setup.data?.calls ? <LiveCentral /> : <ConsoleHistory hiddenLive={!!setup.data?.hidden} />;
}

function LiveCentral() {
  const [tab, setTab] = usePersistedState<CentralTab>("central.tab", "chamadas");
  useMultisPage({ tab });
  const pending = useMissedCount();
  return (
    <div className="space-y-4">
      <h1 className="text-lg font-semibold flex items-center gap-2"><PhoneCall className="h-5 w-5" />Central</h1>
      <Tabs value={tab} onValueChange={(v) => setTab(v as CentralTab)}>
        <TabsList>
          <TabsTrigger value="chamadas">Chamadas</TabsTrigger>
          <TabsTrigger value="perdidas">Perdidas{pending === null ? <span className="text-xs text-muted-foreground" title="Não deu para contar as perdidas por tratar">(?)</span> : pending > 0 && <span className="rounded-full bg-red-600 px-1.5 text-[11px] font-bold text-white" aria-label={`${pending} por tratar`}>{pending}</span>}</TabsTrigger>
          <TabsTrigger value="historico">Histórico da consola</TabsTrigger>
        </TabsList>
        <TabsContent value="chamadas"><CentralCallsTab /></TabsContent>
        <TabsContent value="perdidas"><CentralMissedTab /></TabsContent>
        <TabsContent value="historico"><ConsoleHistory live /></TabsContent>
      </Tabs>
    </div>
  );
}

function ConsoleHistory({ live = false, hiddenLive = false }: { live?: boolean; hiddenLive?: boolean }) {
  const [month, setMonth] = useState<string | null>(null);
  const [direction, setDirection] = useState<"all" | "in" | "out">("all");
  const [person, setPerson] = useState<string>("all");
  const q = trpc.central.myCalls.useQuery({
    month,
    direction: direction === "all" ? null : direction,
    userId: person === "all" ? null : Number(person),
  }, { placeholderData: (p) => p });
  const d = q.data;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-lg font-semibold flex items-center gap-2 mr-auto"><PhoneCall className="h-5 w-5" />{d?.seesAll ? "Chamadas da central" : "As minhas chamadas"}</h1>
        <div className="flex gap-1">
          {PERIODS.map((p) => (
            <Button key={p.label} size="sm" variant={month === p.value ? "selected" : "outline"} className="h-8" onClick={() => setMonth(p.value)}>{p.label}</Button>
          ))}
        </div>
        <Select value={direction} onValueChange={(v) => setDirection(v as "all" | "in" | "out")}>
          <SelectTrigger className="h-8 w-[150px]" aria-label="Direção"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todas</SelectItem>
            <SelectItem value="in">Recebidas</SelectItem>
            <SelectItem value="out">Feitas</SelectItem>
          </SelectContent>
        </Select>
        {d?.seesAll && (
          <Select value={person} onValueChange={setPerson}>
            <SelectTrigger className="h-8 w-[200px]" aria-label="Pessoa"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todas as pessoas</SelectItem>
              {d.people.map((p) => <SelectItem key={p.userId} value={String(p.userId)}>{p.name}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
      </div>

      {q.isError && <QueryErrorNote error={q.error} what="as chamadas" onRetry={() => q.refetch()} retrying={q.isFetching} />}
      {q.isLoading && <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />}

      <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
        Só histórico: a consola da Vodafone registou chamadas até {CENTRAL_CALLS_UNTIL_LABEL}. {live ? "As novas estão no separador Chamadas." : hiddenLive ? CENTRAL_HIDDEN_NOTE : "As chamadas novas ainda não aparecem aqui."}
      </p>

      {d && (
        <>
          <div className="grid grid-cols-3 gap-2 max-w-xl">
            <Kpi label="Recebidas" value={String(d.totals.in)} />
            <Kpi label="Feitas" value={String(d.totals.out)} />
            <Kpi label="Tempo" value={formatCallDuration(d.totals.durationS)} />
          </div>
          {d.calls.length === 0 ? (
            !q.isError && <p className="text-sm text-muted-foreground">Sem chamadas registadas neste período.</p>
          ) : (
            <div className="overflow-x-auto rounded-lg border bg-card">
              <table className="w-full min-w-[680px] text-sm">
                <thead className="bg-muted text-[11px] font-bold uppercase text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 text-left">Quando</th>
                    <th className="px-3 py-2 text-left"></th>
                    <th className="px-3 py-2 text-left">Com quem</th>
                    <th className="px-3 py-2 text-left">Número</th>
                    <th className="px-3 py-2 text-left">Duração</th>
                    {d.seesAll && <th className="px-3 py-2 text-left">Quem</th>}
                  </tr>
                </thead>
                <tbody>
                  {d.calls.map((c) => (
                    <tr key={c.id} className="border-t">
                      <td className="px-3 py-2 whitespace-nowrap">{fmtPTDateTime(c.startedAt)}</td>
                      <td className="px-3 py-2">
                        {c.direction === "in"
                          ? <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400"><PhoneIncoming className="h-4 w-4" />Recebida</span>
                          : <span className="inline-flex items-center gap-1 text-sky-700 dark:text-sky-400"><PhoneOutgoing className="h-4 w-4" />Feita</span>}
                      </td>
                      <td className="px-3 py-2">
                        {c.contact
                          ? (c.contact.href ? <Link href={c.contact.href} className="text-primary hover:underline">{c.contact.name}</Link> : c.contact.name)
                          : <span className="text-muted-foreground">—</span>}
                        {c.contact && <span className="ml-1.5 text-[11px] text-muted-foreground">{c.contact.kind}</span>}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        {c.phone ? (telHref(c.phone) ? <a href={telHref(c.phone)} className="hover:underline">{fmtPhone(c.phone)}</a> : c.phone) : "—"}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">{formatCallDuration(c.durationS)}</td>
                      {d.seesAll && (
                        <td className="px-3 py-2">
                          {c.userHref
                            ? <Link href={c.userHref} className="text-primary hover:underline" title="Abrir a ficha desta pessoa">{c.userName ?? `#${c.userId}`}</Link>
                            : (c.userName ?? "—")}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {d.truncated && <p className="text-xs text-muted-foreground">A lista mostra as 500 mais recentes; os totais contam todas. Para ver mais, escolhe um mês, uma direção{d.seesAll ? " ou uma pessoa" : ""}.</p>}
          <p className="text-xs text-muted-foreground">A consola registava a chamada quando terminava; as não atendidas não chegavam aqui.</p>
        </>
      )}
    </div>
  );
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border bg-card px-3 py-2">
      <div className="text-[10px] font-bold uppercase text-muted-foreground">{label}</div>
      <div className="font-bold tabular-nums">{value}</div>
    </div>
  );
}
