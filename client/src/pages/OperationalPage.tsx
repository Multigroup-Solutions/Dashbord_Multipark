import React, { useState, useMemo, useEffect } from "react";
import { trpc } from "@/lib/trpc";
import { fmtPTDateTime, fmtPTTime } from "@/lib/lisbonTime";
import { useAuth } from "@/_core/hooks/useAuth";
import { useGlobalFilters } from "@/contexts/GlobalFiltersContext";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { useTableSort, Th } from "@/components/SortableTable";
import { ZelloLiveTab } from "@/components/ZelloLiveTab";
import { LoginCodesCard } from "@/components/login/LoginCodesCard";
import { TerminalLiveCard } from "@/components/terminal/TerminalLiveCard";
import { OpsPresencePanel } from "@/components/OpsPresencePanel";
import { PersonalDeviceCard } from "@/components/PersonalDeviceCard";
import { ResplitBackfillCard } from "@/components/ResplitBackfillCard";
import { usePersonalMigration } from "@/components/PersonalDeviceBinder";
import { DEVICE_CHANGED_EVENT, getPersonalToken } from "@/lib/pdaDevice";
import { PERSONAL_DEVICE_HELP } from "@shared/personalDevice";
import RadioPage from "@/pages/RadioPage";
import { UniDateNav } from "@/components/DateRangeNav";
import { usePersistedState } from "@/hooks/usePersistedState";
import { lisbonToday } from "@shared/expensePeriods";
import { addDays, daysInRange, zelloLatestDay } from "@shared/lisbonDay";
import { useOpenEmployee } from "@/hooks/useOpenEmployee";
import { PDA_ZELLO_LABELS } from "@shared/pdaZelloMatch";
import { SpeedTrackMap } from "@/components/maps/SpeedTrackMap";
import {
  Plus, Trash2, Eye, Gauge, ArrowUpDown, Satellite, Users, Settings,
  History, Smartphone, Camera, LogOut, CalendarDays, Route, QrCode, Activity, RefreshCw, Radio, BarChart3, CalendarRange, Trophy, UserRound,
} from "lucide-react";
import QRCodeLib from "qrcode";
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { ROLE_RANK, can, seesBeyondOwn, type ModuleId } from "@shared/access";
// 12 out 2026 (Jorge): Resumo do dia (veio da Passagem de turno), Semana e Avaliação do mês.
import DaySummaryTab, { DepartedComplaintsCard } from "@/components/shiftDay/DaySummaryTab";
import WeekActivityTab from "@/components/operacoes/WeekActivityTab";
import MonthEvaluationTab from "@/components/evaluation/MonthEvaluationTab";
import { OPERATIONAL_TABS as TABS, operationalAccess, type OperationalTab as TabKey } from "@shared/operationalTabs";
import { retryTransient } from "@/lib/queryRetry";
import { QueryErrorNote } from "@/components/QueryErrorNote";
import { useMultisPage } from "@/components/assistant/useMultisPage";

/** Pode fazer `action` no módulo para além do que é seu? (a mesma regra do servidor) */
function useCan(module: ModuleId, action: "view" | "edit" | "manage" = "view"): boolean {
  const { user } = useAuth();
  return !!user && can(user as any, module, action) && seesBeyondOwn(user as any, module);
}

/** Recolha GPS: o cron diário corre às 03:30 UTC (≈ 04:30 de Lisboa no verão, 03:30 no inverno). */
const GPS_COLLECTION_TEXT = "de madrugada (≈ 04:30 em Lisboa no verão, 03:30 no inverno)";

type SpeedTarget = { employeeId?: number; zelloUsername?: string } | null;

export default function OperationalPage() {
  const { user } = useAuth();
  // Abas pelas permissões (as do servidor); condutor/extra: só o próprio histórico de velocidade.
  const { tabs: allowed, ownSpeedOnly } = operationalAccess(user as any);
  const [rawTab, setTab] = usePersistedState<string>("operacional.tab", "dia");
  const tab: TabKey = (allowed as string[]).includes(rawTab) ? (rawTab as TabKey) : (allowed[0] ?? "dia");
  // Plano MPV §3.1: o Multis sabe o separador aberto.
  useMultisPage({ tab: ownSpeedOnly ? "history" : tab });
  // Links das notificações: /operacional?tab=pdas abre esse separador.
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    if (t && (TABS as readonly string[]).includes(t)) setTab(t);
  }, []);
  const [speedTarget, setSpeedTarget] = useState<SpeedTarget>(null);
  const openSpeedHistory = (t: SpeedTarget) => { setSpeedTarget(t); setTab("history"); };
  if (ownSpeedOnly) {
    return (
      <div className="space-y-6">
        <p className="text-muted-foreground">O teu histórico de velocidade (GPS do Zello, por dia).</p>
        <SpeedHistoryCard target={{ employeeId: 0 }} onTarget={() => undefined} people={undefined} threshold={null} own />
      </div>
    );
  }
  if (!allowed.length) {
    return <Card className="p-8 text-center text-sm text-muted-foreground">A tua conta não tem acesso à Actividade Diária.</Card>;
  }
  const has = (t: TabKey) => allowed.includes(t);
  // Avaliação do mês: "Recalcular" e ajustes como no separador "Mês" da Avaliação.
  const evalSupervisor = !!user && can(user as any, "avaliacao", "edit");
  return (
    <div className="space-y-6">
      <div>
        <p className="text-muted-foreground">Quem fez o quê, o resumo do dia, a semana por hora, km e velocidades, os PDAs e o rádio.</p>
      </div>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="flex-wrap h-auto">
          {has("dia") && <TabsTrigger value="dia"><Activity className="w-4 h-4 mr-1" />Atividade do Dia</TabsTrigger>}
          {has("resumo") && <TabsTrigger value="resumo"><BarChart3 className="w-4 h-4 mr-1" />Resumo do dia</TabsTrigger>}
          {has("semana") && <TabsTrigger value="semana"><CalendarRange className="w-4 h-4 mr-1" />Semana</TabsTrigger>}
          {has("mes") && <TabsTrigger value="mes"><Trophy className="w-4 h-4 mr-1" />Avaliação do mês</TabsTrigger>}
          {has("live") && <TabsTrigger value="live"><Satellite className="w-4 h-4 mr-1" />Ao Vivo</TabsTrigger>}
          {has("history") && <TabsTrigger value="history"><Gauge className="w-4 h-4 mr-1" />Histórico Diário</TabsTrigger>}
          {has("pdas") && <TabsTrigger value="pdas"><Smartphone className="w-4 h-4 mr-1" />PDAs</TabsTrigger>}
          {has("radio") && <TabsTrigger value="radio"><Radio className="w-4 h-4 mr-1" />Rádio</TabsTrigger>}
        </TabsList>
        {has("dia") && <TabsContent value="dia"><DayActivityTab onOpenSpeedHistory={has("history") ? openSpeedHistory : undefined} /></TabsContent>}
        {has("resumo") && <TabsContent value="resumo">{tab === "resumo" && <DaySummaryTab />}</TabsContent>}
        {has("semana") && <TabsContent value="semana">{tab === "semana" && <WeekActivityTab />}</TabsContent>}
        {has("mes") && <TabsContent value="mes" className="mt-4">{tab === "mes" && <MonthEvaluationTab isSupervisor={evalSupervisor} />}</TabsContent>}
        {/* Plano 56: terminal (PONTO_TERMINAL) e códigos de entrada pedidos ao TL/supervisor (ENTRAR_COM_CODIGO); só com os interruptores ligados. */}
        {has("live") && <TabsContent value="live">{tab === "live" && <><TerminalLiveCard /><LoginCodesCard /><ZelloLiveTab /></>}</TabsContent>}
        {has("history") && <TabsContent value="history">{tab === "history" && <DriverHistoryTab speedTarget={speedTarget} onSpeedTarget={setSpeedTarget} />}</TabsContent>}
        {has("pdas") && <TabsContent value="pdas">{tab === "pdas" && <PdasTab />}</TabsContent>}
        {has("radio") && <TabsContent value="radio">{tab === "radio" && <RadioPage />}</TabsContent>}
      </Tabs>
    </div>
  );
}

/** Tipo de pessoa na Atividade, por extenso (o ícone sozinho não chega). */
const PERSON_KIND_LABEL: Record<string, { icon: string; label: string; title: string }> = {
  colaborador: { icon: "", label: "", title: "Colaborador (ficha ligada ao agente da Multipark)" },
  parceiro: { icon: "🤝", label: "parceiro", title: "Parceiro/agência: marca reservas pelo portal" },
  por_ligar: { icon: "⚠", label: "agente por ligar", title: "Agente da Multipark sem ficha ligada — liga-o em RH → Agentes" },
  sem_login: { icon: "📡", label: "PDA sem login", title: "Km do PDA sem ninguém com login (check-in de PDA)" },
};

const fmtEur = (n: number) => n.toLocaleString("pt-PT", { style: "currency", currency: "EUR" });
const pct = (a: number, total: number) => (total > 0 ? `${Math.round((a / total) * 100)}%` : "—");

// ─── ATIVIDADE DO DIA (ecrã principal) ───────────────────────────────────────
// Por pessoa, num dia ou intervalo: ações nas reservas (dia do turno), no
// horário vs fora (escala extras-dia), custo dos extras (só quem vê totais),
// km/velocidades do GPS e ponto. Clicar numa pessoa abre o dia dela.
type Preset = "today" | "yesterday" | "last7" | "last30" | "month" | "custom";

/** Máximo de dias por pedido (o servidor recusa mais). */
const ACTIVITY_MAX_DAYS = 93;

function DayActivityTab({ onOpenSpeedHistory }: { onOpenSpeedHistory?: (t: SpeedTarget) => void }) {
  const { projectId } = useGlobalFilters();
  const today = lisbonToday();
  const [preset, setPreset] = usePersistedState<Preset>("operacional.dia.preset", "today");
  const [custom, setCustom] = usePersistedState("operacional.dia.custom", { start: today, end: today });
  const { startDate, endDate } = useMemo(() => {
    switch (preset) {
      case "yesterday": return { startDate: addDays(today, -1), endDate: addDays(today, -1) };
      case "last7": return { startDate: addDays(today, -6), endDate: today };
      case "last30": return { startDate: addDays(today, -29), endDate: today };
      case "month": return { startDate: `${today.slice(0, 8)}01`, endDate: today };
      case "custom": return { startDate: custom.start, endDate: custom.end >= custom.start ? custom.end : custom.start };
      default: return { startDate: today, endDate: today };
    }
  }, [preset, custom, today]);
  const single = startDate === endDate;
  const tooLong = daysInRange(startDate, endDate).length > ACTIVITY_MAX_DAYS;
  const activityQ = trpc.multipark.dayActivity.useQuery(
    { startDate, endDate, projectId },
    { enabled: !!startDate && !tooLong, refetchOnWindowFocus: false, retry: retryTransient },
  );
  const { data, isLoading } = activityQ;
  const totals = data?.totals;
  // 12 out 2026 (Jorge): reclamações dos carros que SAÍRAM nestes dias (à parte: não atrasa a atividade).
  const departedQ = trpc.multipark.departedComplaints.useQuery(
    { startDate, endDate, projectId },
    { enabled: !!startDate && !tooLong, refetchOnWindowFocus: false, retry: retryTransient, staleTime: 2 * 60_000 },
  );
  const allPeople = (data?.people ?? []) as any[];
  // 43a: escolher a pessoa (o nome abre a ficha; o resto da linha, o dia dela)
  const [who, setWho] = usePersistedState<string>("operacional.dia.who", "");
  const people = useMemo(() => (who ? allPeople.filter((p) => p.key === who) : allPeople), [allPeople, who]);
  const whoOptions = useMemo(() => [...allPeople].sort((a, b) => String(a.name).localeCompare(String(b.name), "pt")).map((p) => ({ value: String(p.key), label: String(p.name) })), [allPeople]);
  const openEmployee = useOpenEmployee();
  const canSeeCost = !!data?.canSeeCost;
  const daySort = useTableSort(people);
  const dailySort = useTableSort((data?.daily ?? []) as any[]);
  const [drawer, setDrawer] = useState<{ key: string; name: string; employeeId: number | null; zello: string | null } | null>(null);

  return (
    <div className="space-y-4 mt-4">
      <Card>
        <CardContent className="p-4 flex flex-wrap items-end gap-2">
          {([
            ["today", "Hoje"], ["yesterday", "Ontem"], ["last7", "Últimos 7d"], ["last30", "Últimos 30d"], ["month", "Este mês"], ["custom", "Intervalo"],
          ] as const).map(([k, label]) => (
            <Button key={k} size="sm" variant={preset === k ? "selected" : "outline"} onClick={() => setPreset(k)}>{label}</Button>
          ))}
          {preset === "custom" ? (
            <>
              <div><Label className="text-xs">De</Label><Input type="date" className="w-40" value={custom.start} max={today} onChange={(e) => setCustom({ ...custom, start: e.target.value })} /></div>
              <div><Label className="text-xs">Até</Label><Input type="date" className="w-40" value={custom.end} max={today} onChange={(e) => setCustom({ ...custom, end: e.target.value })} /></div>
            </>
          ) : single ? (
            <div>
              <Label className="text-xs mb-1 block">Dia</Label>
              <UniDateNav date={startDate} onChange={(d) => { setCustom({ start: d, end: d }); setPreset(d === today ? "today" : d === addDays(today, -1) ? "yesterday" : "custom"); }} />
            </div>
          ) : null}
          <div className="ml-auto text-xs text-muted-foreground">{single ? startDate : `${startDate} → ${endDate}`}</div>
        </CardContent>
      </Card>

      {tooLong && (
        <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1">
          Intervalo demasiado longo: no máximo {ACTIVITY_MAX_DAYS} dias de cada vez.
        </p>
      )}
      {activityQ.error && !data && (
        <QueryErrorNote error={activityQ.error} onRetry={() => activityQ.refetch()} retrying={activityQ.isFetching} what="a atividade" />
      )}

      {data?.actionsNotice && (
        <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1">
          {data.actionsNotice}
        </p>
      )}
      {data && data.gpsMissingDays.length > 0 && (
        <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1">
          Ainda sem recolha GPS para {data.gpsMissingDays.length === 1 ? data.gpsMissingDays[0] : `${data.gpsMissingDays.length} dias`} — a recolha corre {GPS_COLLECTION_TEXT}.
          Os km desses dias vêm do check-out do ponto e aparecem como <b>provisório</b>. As ações vêm ao vivo da BD da Multipark.
        </p>
      )}

      {totals && (
        <div className="grid grid-cols-2 md:grid-cols-4 2xl:grid-cols-8 gap-3">
          <Card className="p-3 gap-0.5 min-w-0"><p className="text-xs text-muted-foreground">Recolhas</p><p className="text-xl font-bold tabular-nums truncate text-emerald-700">{totals.checkins}</p></Card>
          <Card className="p-3 gap-0.5 min-w-0"><p className="text-xs text-muted-foreground">Entregas</p><p className="text-xl font-bold tabular-nums truncate text-blue-700">{totals.checkouts}</p></Card>
          <Card className="p-3 gap-0.5 min-w-0" title="Levar ao parque e entre garagens. O início de cada deslocação não conta; as mudanças de lugar (mesma garagem) contam nas ações, não aqui."><p className="text-xs text-muted-foreground">Movimentações</p><p className="text-xl font-bold tabular-nums truncate">{totals.movements}</p></Card>
          <Card className="p-3 gap-0.5 min-w-0"><p className="text-xs text-muted-foreground">Cancelamentos</p><p className="text-xl font-bold tabular-nums truncate text-red-700">{totals.cancels}</p></Card>
          <Card className="p-3 gap-0.5 min-w-0">
            <p className="text-xs text-muted-foreground">No horário / fora</p>
            <p className="text-xl font-bold tabular-nums truncate"><span className="text-emerald-700">{totals.inShift}</span> <span className="text-muted-foreground text-base">/</span> <span className="text-amber-700">{totals.outOfShift}</span></p>
            <p className="text-[11px] leading-snug text-muted-foreground">{pct(totals.inShift, totals.inShift + totals.outOfShift)} no horário · {totals.scheduledPeople} escalados</p>
          </Card>
          <Card className="p-3 gap-0.5 min-w-0"><p className="text-xs text-muted-foreground">Km GPS</p><p className="text-xl font-bold tabular-nums truncate text-purple-700">{Number(totals.totalKm).toLocaleString("pt-PT", { maximumFractionDigits: 1 })} km</p><p className="text-[11px] text-muted-foreground">{totals.violations} excessos</p></Card>
          <Card className="p-3 gap-0.5 min-w-0"><p className="text-xs text-muted-foreground">Pessoas ativas</p><p className="text-xl font-bold tabular-nums truncate">{totals.activePeople}</p></Card>
          <DepartedComplaintsCard
            loading={departedQ.isLoading}
            value={departedQ.data ?? (departedQ.error ? { available: false, reason: departedQ.error.message } : undefined)}
          />
          {canSeeCost && totals.totalCost != null && (
            <Card className="p-3 gap-0.5 min-w-0">
              <p className="text-xs text-muted-foreground">Custo extras</p>
              <p className="text-xl font-bold tabular-nums truncate">{fmtEur(totals.totalCost)}</p>
              <p className="text-[11px] text-muted-foreground">{totals.costPerAction != null ? `${fmtEur(totals.costPerAction)}/ação` : "—"}</p>
            </Card>
          )}
        </div>
      )}

      {data && !single && data.daily.length > 1 && (
        <Card>
          <CardHeader><CardTitle className="text-base">Por dia</CardTitle></CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-xs uppercase text-muted-foreground">
                    <Th k="date" label="Dia" sortKey={dailySort.sortKey} sortDir={dailySort.sortDir} onToggle={dailySort.toggle} />
                    <Th k="actions" label="Ações" align="right" sortKey={dailySort.sortKey} sortDir={dailySort.sortDir} onToggle={dailySort.toggle} />
                    <Th k="inShift" label="No horário" align="right" className="text-emerald-700" sortKey={dailySort.sortKey} sortDir={dailySort.sortDir} onToggle={dailySort.toggle} />
                    <Th k="outOfShift" label="Fora horário" align="right" className="text-amber-700" sortKey={dailySort.sortKey} sortDir={dailySort.sortDir} onToggle={dailySort.toggle} />
                    <Th k="scheduled" label="Escalados" align="right" sortKey={dailySort.sortKey} sortDir={dailySort.sortDir} onToggle={dailySort.toggle} />
                    {canSeeCost && <Th k="cost" label="Custo" align="right" sortKey={dailySort.sortKey} sortDir={dailySort.sortDir} onToggle={dailySort.toggle} />}
                    <Th k="km" label="Km" align="right" sortKey={dailySort.sortKey} sortDir={dailySort.sortDir} onToggle={dailySort.toggle} />
                  </tr>
                </thead>
                <tbody>
                  {(dailySort.sorted as any[]).map((d) => (
                    <tr key={d.date} className="border-b hover:bg-muted/30">
                      <td className="py-1.5 px-2 font-mono">{d.date}{data.gpsMissingDays.includes(d.date) && <span className="ml-1 text-[11px] text-amber-700">(GPS provisório)</span>}</td>
                      <td className="py-1.5 px-2 text-right font-semibold tabular-nums">{d.actions}</td>
                      <td className="py-1.5 px-2 text-right text-emerald-700 tabular-nums">{d.inShift}</td>
                      <td className="py-1.5 px-2 text-right text-amber-700 tabular-nums">{d.outOfShift}</td>
                      <td className="py-1.5 px-2 text-right tabular-nums">{d.scheduled}</td>
                      {canSeeCost && <td className="py-1.5 px-2 text-right tabular-nums">{d.cost != null ? fmtEur(d.cost) : "—"}</td>}
                      <td className="py-1.5 px-2 text-right tabular-nums">{d.km > 0 ? `${d.km} km` : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle className="text-base">Quem fez o quê — {single ? startDate : `${startDate} → ${endDate}`}</CardTitle>
            <div className="ml-auto flex items-center gap-1.5">
              <div className="w-56"><SearchableSelect options={whoOptions} value={who} onChange={setWho} placeholder="Todas as pessoas" /></div>
              {who && <Button size="sm" variant="ghost" onClick={() => setWho("")}>Todas</Button>}
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            Clica no <b>nome</b> para abrir a ficha da pessoa; no resto da linha para ver o dia dela. As ações contam no dia do TURNO (a noite que passa a meia-noite fica no dia em que começou).
            O GPS de um PDA partilhado vai para quem o tinha em cada momento. 🤝 = parceiro/agência · ⚠ = agente por ligar (RH → Agentes) · 📡 = km do PDA sem ninguém com login.
          </p>
        </CardHeader>
        <CardContent>
          {activityQ.error && !data ? <p className="text-sm text-muted-foreground">Sem números (ver o aviso acima).</p> : tooLong ? null : isLoading ? <p className="text-sm text-muted-foreground">A carregar…</p> : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left">
                    <Th k="name" label="Pessoa / Agente" sortKey={daySort.sortKey} sortDir={daySort.sortDir} onToggle={daySort.toggle} />
                    <Th k="checkins" label="Recolhas" align="right" sortKey={daySort.sortKey} sortDir={daySort.sortDir} onToggle={daySort.toggle} />
                    <Th k="checkouts" label="Entregas" align="right" sortKey={daySort.sortKey} sortDir={daySort.sortDir} onToggle={daySort.toggle} />
                    <Th k="movements" label="Movs" align="right" sortKey={daySort.sortKey} sortDir={daySort.sortDir} onToggle={daySort.toggle} />
                    <Th k="cancels" label="Canc." align="right" sortKey={daySort.sortKey} sortDir={daySort.sortDir} onToggle={daySort.toggle} />
                    <Th k="totalActions" label="Total" align="right" className="font-bold" sortKey={daySort.sortKey} sortDir={daySort.sortDir} onToggle={daySort.toggle} />
                    <Th k="inShift" label="No horário" align="right" className="text-emerald-700" sortKey={daySort.sortKey} sortDir={daySort.sortDir} onToggle={daySort.toggle} />
                    <Th k="outOfShift" label="Fora" align="right" className="text-amber-700" sortKey={daySort.sortKey} sortDir={daySort.sortDir} onToggle={daySort.toggle} />
                    {canSeeCost && <Th k="cost" label="Custo" align="right" sortKey={daySort.sortKey} sortDir={daySort.sortDir} onToggle={daySort.toggle} />}
                    {canSeeCost && <Th k="costPerAction" label="€/ação" align="right" sortKey={daySort.sortKey} sortDir={daySort.sortDir} onToggle={daySort.toggle} />}
                    <Th k="totalKm" label="Km" align="right" sortKey={daySort.sortKey} sortDir={daySort.sortDir} onToggle={daySort.toggle} />
                    <Th k="hoursWorked" label="H. movimento" align="right" sortKey={daySort.sortKey} sortDir={daySort.sortDir} onToggle={daySort.toggle} />
                    <Th k="maxSpeed" label="Vel. máx" align="right" sortKey={daySort.sortKey} sortDir={daySort.sortDir} onToggle={daySort.toggle} />
                    <Th k="violations" label="Excessos" align="right" sortKey={daySort.sortKey} sortDir={daySort.sortDir} onToggle={daySort.toggle} />
                    <Th k="pontoHours" label="Ponto" align="right" sortKey={daySort.sortKey} sortDir={daySort.sortDir} onToggle={daySort.toggle} />
                    <Th k="pdaNames" label="PDA" sortKey={daySort.sortKey} sortDir={daySort.sortDir} onToggle={daySort.toggle} />
                  </tr>
                </thead>
                <tbody>
                  {(daySort.sorted as any[]).map((pers) => {
                    const open = () => setDrawer({ key: pers.key, name: pers.name, employeeId: pers.employeeId, zello: pers.kind === "sem_login" ? pers.key.slice(5) : null });
                    const kind = PERSON_KIND_LABEL[pers.kind] ?? PERSON_KIND_LABEL.colaborador;
                    return (
                    <tr
                      key={pers.key}
                      className={`border-b hover:bg-muted/40 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${pers.kind === "por_ligar" || pers.kind === "sem_login" ? "bg-amber-50/40 dark:bg-amber-950/20" : ""}`}
                      onClick={open}
                      tabIndex={0}
                      aria-label={`Ver o dia de ${pers.name}`}
                      onKeyDown={(e) => { if (e.key === "Enter") open(); }}
                    >
                      <td className="p-2 font-medium min-w-[11rem]" title={kind.title}>
                        {kind.icon && <span aria-hidden>{kind.icon} </span>}
                        {pers.employeeId != null ? (
                          <button type="button" className="font-medium text-primary hover:underline" title="Abrir a ficha no RH"
                            onClick={(e) => { e.stopPropagation(); openEmployee(pers.employeeId); }}>{pers.name}</button>
                        ) : pers.name}
                        {kind.label && <span className="ml-1 text-[11px] font-normal text-muted-foreground">({kind.label})</span>}
                        {pers.isTeamLeader && <Badge className="ml-1 bg-amber-100 text-amber-800 border-amber-300 text-[11px] px-1.5 py-0">TL</Badge>}
                      </td>
                      <td className="p-2 text-right text-emerald-700 tabular-nums">{pers.checkins || ""}</td>
                      <td className="p-2 text-right text-blue-700 tabular-nums">{pers.checkouts || ""}</td>
                      <td className="p-2 text-right tabular-nums">{pers.movements || ""}</td>
                      <td className="p-2 text-right text-red-700 tabular-nums">{pers.cancels || ""}</td>
                      <td className="p-2 text-right font-bold tabular-nums">{pers.totalActions || ""}</td>
                      <td className="p-2 text-right text-emerald-700 tabular-nums">{pers.inShift ?? <span className="text-muted-foreground">—</span>}</td>
                      <td className="p-2 text-right text-amber-700 tabular-nums">{pers.outOfShift ?? <span className="text-muted-foreground">—</span>}</td>
                      {canSeeCost && <td className="p-2 text-right tabular-nums">{pers.cost ? fmtEur(pers.cost) : "—"}</td>}
                      {canSeeCost && <td className="p-2 text-right tabular-nums">{pers.costPerAction != null ? fmtEur(pers.costPerAction) : "—"}</td>}
                      <td className="p-2 text-right tabular-nums">
                        {pers.totalKm != null && pers.totalKm > 0 ? `${pers.totalKm} km` : "—"}
                        {pers.provisionalKm && <span className="block text-[11px] text-amber-700">provisório</span>}
                      </td>
                      <td className="p-2 text-right tabular-nums">
                        {pers.hoursWorked != null && pers.hoursWorked > 0 ? `${pers.hoursWorked}h`
                          : pers.hoursOnline != null && pers.hoursOnline > 0 ? <span className="text-muted-foreground" title="Sem minutos em movimento guardados — tempo com o PDA">{pers.hoursOnline}h c/ PDA</span>
                          : "—"}
                      </td>
                      <td className="p-2 text-right tabular-nums">{pers.maxSpeed != null && pers.maxSpeed > 0 ? `${Math.round(pers.maxSpeed)} km/h` : "—"}</td>
                      <td className={`p-2 text-right tabular-nums ${pers.violations > 0 ? "text-red-700 font-semibold" : ""}`}>{pers.violations || ""}</td>
                      <td className="p-2 text-right tabular-nums">{pers.pontoHours != null ? `${pers.pontoHours}h` : "—"}</td>
                      <td className="p-2 text-xs text-muted-foreground">{pers.pdaNames ?? ""}</td>
                    </tr>
                    );
                  })}
                  {people.length === 0 && <tr><td colSpan={16} className="p-6 text-center text-muted-foreground">{who ? "Esta pessoa não tem atividade neste período." : "Sem atividade registada neste período."}</td></tr>}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {drawer && (
        <PersonDayDrawer
          person={drawer}
          defaultDate={endDate}
          minDate={startDate}
          maxDate={endDate}
          onClose={() => setDrawer(null)}
          onOpenSpeedHistory={onOpenSpeedHistory ? () => {
            const t = drawer.employeeId != null ? { employeeId: drawer.employeeId } : drawer.zello ? { zelloUsername: drawer.zello } : null;
            setDrawer(null);
            if (t) onOpenSpeedHistory(t);
          } : undefined}
        />
      )}
    </div>
  );
}

const CHANGE_LABEL: Record<string, string> = {
  CHECK_IN: "Recolha", CHECKIN: "Recolha", CHECK_OUT: "Entrega", CHECKOUT: "Entrega",
  MOVEMENT: "Movimento", SPOT_CHANGE: "Mudança de lugar", CANCELLED: "Cancelamento", CANCELLATION: "Cancelamento", CREATED: "Criada", UPDATE: "Alteração",
};

// Gaveta com o dia de UMA pessoa: ações, GPS (trajeto), PDAs e ponto.
function PersonDayDrawer({ person, defaultDate, minDate, maxDate, onClose, onOpenSpeedHistory }: {
  person: { key: string; name: string; employeeId: number | null; zello: string | null };
  defaultDate: string; minDate: string; maxDate: string;
  onClose: () => void; onOpenSpeedHistory?: () => void;
}) {
  const { projectId } = useGlobalFilters();
  const [date, setDate] = useState(defaultDate);
  const clamped = date < minDate ? minDate : date > maxDate ? maxDate : date;
  const dayQ = trpc.multipark.personDay.useQuery({ date: clamped, key: person.key, projectId }, { refetchOnWindowFocus: false, retry: retryTransient });
  const { data, isLoading } = dayQ;
  const d = data as any;
  const canSpeed = !!onOpenSpeedHistory && (person.employeeId != null || !!person.zello);
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full sm:max-w-2xl overflow-y-auto">
        <SheetHeader>
          <SheetTitle>{person.name}</SheetTitle>
          <SheetDescription>O dia desta pessoa: ações nas reservas, GPS, PDAs e ponto.</SheetDescription>
        </SheetHeader>
        <div className="px-4 pb-6 space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            {minDate !== maxDate
              ? <Input type="date" className="w-44" value={clamped} min={minDate} max={maxDate} onChange={(e) => setDate(e.target.value)} />
              : <span className="text-sm font-mono">{clamped}</span>}
            {canSpeed && (
              <Button size="sm" variant="outline" onClick={onOpenSpeedHistory}><Gauge className="w-4 h-4 mr-1" />Histórico de velocidade</Button>
            )}
          </div>
          {dayQ.error && !d ? (
            <QueryErrorNote error={dayQ.error} onRetry={() => dayQ.refetch()} retrying={dayQ.isFetching} what="o dia desta pessoa" />
          ) : isLoading || !d ? <p className="text-sm text-muted-foreground">A carregar…</p> : (
            <>
              <section>
                <h3 className="text-sm font-semibold mb-1">Ações ({d.actions.length})</h3>
                {d.actionsNotice && <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1 mb-1">{d.actionsNotice}</p>}
                {d.actions.length === 0 ? <p className="text-xs text-muted-foreground">Sem ações neste dia.</p> : (
                  <table className="w-full text-xs">
                    <thead><tr className="border-b text-left text-muted-foreground"><th className="p-1">Hora</th><th className="p-1">Ação</th><th className="p-1">Matrícula</th><th className="p-1">Reserva</th><th className="p-1">Parque</th></tr></thead>
                    <tbody>
                      {d.actions.map((a: any, i: number) => (
                        <tr key={i} className="border-b">
                          <td className="p-1 tabular-nums">{fmtPTTime(a.actionTime)}</td>
                          <td className="p-1">{CHANGE_LABEL[a.changeType] ?? a.changeType}</td>
                          <td className="p-1 font-mono">{a.licensePlate ?? ""}</td>
                          <td className="p-1 font-mono">{a.bookingNumber ?? a.bookingExternalId}</td>
                          <td className="p-1 text-muted-foreground">{a.parkName ?? ""}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>
              <section>
                <h3 className="text-sm font-semibold mb-1">GPS</h3>
                {d.gps.length === 0 ? <p className="text-xs text-muted-foreground">Sem GPS recolhido para este dia (a recolha corre {GPS_COLLECTION_TEXT}).</p> : (
                  <table className="w-full text-xs">
                    <thead><tr className="border-b text-left text-muted-foreground"><th className="p-1">Zello</th><th className="p-1 text-right">Km</th><th className="p-1 text-right">Em movimento</th><th className="p-1 text-right">Com PDA</th><th className="p-1 text-right">Vel. máx</th><th className="p-1 text-right">Vel. média</th><th className="p-1 text-right">Excessos</th><th className="p-1">Trajeto</th></tr></thead>
                    <tbody>
                      {d.gps.map((g: any, i: number) => (
                        <tr key={i} className="border-b">
                          <td className="p-1">{g.zelloUsername}{g.src === "parte" && <span className="text-muted-foreground"> (parte do PDA)</span>}</td>
                          <td className="p-1 text-right tabular-nums">{g.km.toFixed(1)}</td>
                          <td className="p-1 text-right tabular-nums">{g.movingMinutes != null ? `${(g.movingMinutes / 60).toFixed(1)}h` : "—"}</td>
                          <td className="p-1 text-right tabular-nums">{g.minutes != null ? `${(g.minutes / 60).toFixed(1)}h` : "—"}</td>
                          <td className="p-1 text-right tabular-nums">{Math.round(g.maxSpeed)} km/h</td>
                          <td className="p-1 text-right tabular-nums">{g.avgSpeed.toFixed(0)} km/h</td>
                          <td className={`p-1 text-right tabular-nums ${g.violations > 0 ? "text-red-700 font-semibold" : ""}`}>{g.violations}</td>
                          <td className="p-1">{g.geoJsonUrl ? <a className="text-primary underline" href={g.geoJsonUrl} target="_blank" rel="noopener">GeoJSON</a> : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>
              <section>
                <h3 className="text-sm font-semibold mb-1">PDAs</h3>
                {d.pda.length === 0 ? <p className="text-xs text-muted-foreground">Sem check-in em PDAs neste dia.</p> : (
                  <ul className="text-xs space-y-0.5">
                    {d.pda.map((p: any, i: number) => (
                      <li key={i}><b>{p.pdaName}</b>{p.employeeName ? ` — ${p.employeeName}` : ""}: {fmtPTDateTime(p.checkinAt)} → {p.checkoutAt ? fmtPTDateTime(p.checkoutAt) : "em uso"}</li>
                    ))}
                  </ul>
                )}
              </section>
              {person.employeeId != null && (
                <section>
                  <h3 className="text-sm font-semibold mb-1">Ponto</h3>
                  {d.ponto.length === 0 ? <p className="text-xs text-muted-foreground">Sem picagens neste dia.</p> : (
                    <ul className="text-xs space-y-0.5">
                      {d.ponto.map((t: any, i: number) => (
                        <li key={i} className={t.reviewStatus === "rejected" ? "line-through text-muted-foreground" : ""}>
                          {t.type === "check_in" ? "Entrada" : "Saída"} {fmtPTTime(t.recordedAt)}
                          {t.hoursWorked != null && ` · ${Number(t.hoursWorked).toFixed(2)}h`}
                          {t.zelloKm != null && ` · ${Number(t.zelloKm).toFixed(1)} km (Zello)`}
                          {t.reviewStatus && t.reviewStatus !== "ok" && <Badge variant="outline" className="ml-1 text-[11px]">{t.reviewStatus === "rejected" ? "rejeitado" : t.reviewStatus === "suspicious" ? "suspeito" : "aprovado"}</Badge>}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )}
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

// ─── HISTÓRICO DIÁRIO (GPS por dia + histórico de velocidade por pessoa) ─────

function DriverHistoryTab({ speedTarget, onSpeedTarget }: { speedTarget: SpeedTarget; onSpeedTarget: (t: SpeedTarget) => void }) {
  const { projectId } = useGlobalFilters();
  // Recolher / re-dividir: a mesma permissão do servidor (gerir o Histórico diário).
  const isAdmin = useCan("historico_diario", "manage");
  // 43a: abre no último dia que o Zello já dá (D-2); "ontem" ainda não vem e dava "0 motoristas"
  const [selectedDate, setSelectedDate] = usePersistedState("operacional.hist.date", zelloLatestDay(Date.now()));
  const utils = trpc.useUtils();
  const openEmployee = useOpenEmployee();
  const [trackId, setTrackId] = useState<number | null>(null);

  const historyQ = trpc.operational.driverHistory.byDate.useQuery({ date: selectedDate, projectId }, { retry: retryTransient });
  const { data: history, isLoading } = historyQ;
  const histSort = useTableSort(((history ?? []) as any[]));
  const statsQ = trpc.operational.driverHistory.stats.useQuery({ date: selectedDate, projectId }, { retry: retryTransient });
  const stats = statsQ.data;
  // Sem números (a carregar ou erro): "—", nunca 0.
  const st = (v: number | undefined, f: (n: number) => string) => (stats ? f(v ?? 0) : "—");
  const { data: peopleData } = trpc.operational.driverHistory.people.useQuery({ projectId }, { retry: retryTransient });
  const threshold = peopleData?.threshold ?? null;

  const [running, setRunning] = useState<null | "collect" | "resplit">(null);
  const collectMut = trpc.operational.driverHistory.collectDay.useMutation();
  const run = async (mode: "collect" | "resplit") => {
    const msg = mode === "collect"
      ? `Recolher do Zello os dados de ${selectedDate}? (hoje = provisório; ontem o Zello não dá — só daqui a 2 dias; dias anteriores = final, substitui o provisório. Continua de onde parou.)`
      : `Voltar a partir o GPS de ${selectedDate} por quem tinha cada PDA? Usa os check-ins de PDA atuais (depois de os corrigir). Os km/velocidades não mudam.`;
    if (!confirm(msg)) return;
    setRunning(mode);
    try {
      let afterId: number | undefined;
      let processed = 0;
      const failed = new Set<string>();
      for (let round = 0; round < 10; round++) {
        const r = await collectMut.mutateAsync({ date: selectedDate, resplit: mode === "resplit", afterId, skip: failed.size ? Array.from(failed) : undefined });
        processed += r.driversProcessed;
        for (const u of r.failed) failed.add(u);
        if (r.errors?.length) toast.warning(`${r.errors.length} erro(s): ${r.errors.slice(0, 2).join("; ")}`);
        if (r.done) {
          if (failed.size && !processed) toast.error(`Nada recolhido: ${failed.size} conta(s) falharam. Ficou o que havia.`);
          else toast.success(mode === "collect" ? `Recolha concluída: ${processed} motoristas${failed.size ? `, ${failed.size} conta(s) por recolher` : ""}` : `Re-divisão concluída: ${processed} linhas`);
          break;
        }
        afterId = r.nextAfterId ?? undefined;
        toast.info(`Parcial (${processed} até agora) — a continuar…`);
        if (round === 9) toast.warning("Ficou a meio — carrega outra vez para continuar.");
      }
    } catch (e: any) {
      toast.error(e?.message ?? "Erro na recolha");
    } finally {
      setRunning(null);
      utils.operational.driverHistory.invalidate();
      utils.multipark.dayActivity.invalidate();
    }
  };

  return (
    <div className="space-y-4 mt-4">
      <div className="flex items-center gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <CalendarDays className="w-4 h-4 text-muted-foreground" />
          <UniDateNav date={selectedDate} onChange={setSelectedDate} />
        </div>
        {isAdmin && (
          <>
            <Button variant="outline" onClick={() => run("collect")} disabled={!!running}
              title="Vai buscar agora ao Zello o GPS deste dia (km, velocidades, trajeto) de todos os utilizadores. O Zello só dá um dia completo 2 dias depois; o de hoje fica provisório. A recolha automática faz isto de madrugada.">
              {running === "collect" ? "A recolher…" : "Recolher Dados"}
            </Button>
            <Button variant="outline" onClick={() => run("resplit")} disabled={!!running}
              title="Volta a repartir o GPS já recolhido pelas pessoas que tinham cada PDA (pelos check-ins de PDA). Usa depois de corrigir um check-in de PDA; não volta ao Zello nem muda os km, mas refaz a velocidade máxima e os excessos com o limite em vigor (sem avisar ninguém).">
              <RefreshCw className="w-4 h-4 mr-1" />{running === "resplit" ? "A dividir…" : "Forçar re-divisão"}
            </Button>
          </>
        )}
        <Button
          variant="outline"
          disabled={!history || history.length === 0}
          onClick={() => {
            if (!history) return;
            const headers = ["Pessoa", "Zello", "Km", "Km sem login", "Horas Mov.", "Horas Parado", "Vel. Méd.", "Vel. Máx.", "Excessos", "Bateria", "Pontos GPS", "Trajeto"];
            const rows = history.map((h: any) => [
              (h.employeeName || h.displayName || h.zelloUsername).replace(/;/g, ","),
              (h.displayName || h.zelloUsername).replace(/;/g, ","),
              parseFloat(h.totalKm || "0").toFixed(1),
              Number(h.leftoverKm ?? 0).toFixed(1),
              parseFloat(h.hoursWorked || "0").toFixed(1),
              parseFloat(h.hoursStopped || "0").toFixed(1),
              parseFloat(h.avgSpeed || "0").toFixed(1),
              parseFloat(h.maxSpeed || "0").toFixed(1),
              h.speedViolations || 0,
              h.avgBattery || 0,
              h.gpsPointsCount || 0,
              h.geoJsonUrl || "",
            ]);
            downloadCsv(`historico_${selectedDate}.csv`, [headers, ...rows]);
          }}
        >
          <ArrowUpDown className="w-4 h-4 mr-1" /> Export CSV
        </Button>
        <p className="text-sm text-muted-foreground">Recolha automática {GPS_COLLECTION_TEXT}, com os dados do dia anterior.</p>
      </div>

      {(historyQ.error || statsQ.error) && !(history && stats) && (
        <QueryErrorNote
          error={(historyQ.error ?? statsQ.error)!}
          onRetry={() => { historyQ.refetch(); statsQ.refetch(); }}
          retrying={historyQ.isFetching || statsQ.isFetching}
          what={`o GPS de ${selectedDate}`}
        />
      )}
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-7 gap-3">
        <Card className="py-0 gap-0 min-w-0"><CardContent className="p-3"><p className="text-xs text-muted-foreground">Zellos com GPS</p><p className="text-xl font-bold tabular-nums truncate">{st(stats?.totalDrivers, String)}</p></CardContent></Card>
        <Card className="py-0 gap-0 min-w-0"><CardContent className="p-3"><p className="text-xs text-muted-foreground">Km Total</p><p className="text-xl font-bold tabular-nums truncate">{st(stats?.totalKm, (n) => n.toFixed(1))}</p></CardContent></Card>
        <Card className="py-0 gap-0 min-w-0"><CardContent className="p-3"><p className="text-xs text-muted-foreground">Horas em movimento</p><p className="text-xl font-bold tabular-nums truncate">{st(stats?.totalHoursWorked, (n) => `${n.toFixed(1)}h`)}</p></CardContent></Card>
        <Card className="py-0 gap-0 min-w-0"><CardContent className="p-3"><p className="text-xs text-muted-foreground">Horas Parado</p><p className="text-xl font-bold tabular-nums truncate">{st(stats?.totalHoursStopped, (n) => `${n.toFixed(1)}h`)}</p></CardContent></Card>
        <Card className="py-0 gap-0 min-w-0"><CardContent className="p-3"><p className="text-xs text-muted-foreground">Vel. Máx</p><p className="text-xl font-bold tabular-nums truncate text-red-600">{st(stats?.maxSpeedOfDay, (n) => `${n.toFixed(0)} km/h`)}</p></CardContent></Card>
        <Card className="py-0 gap-0 min-w-0"><CardContent className="p-3"><p className="text-xs text-muted-foreground">Bat. Média</p><p className="text-xl font-bold tabular-nums truncate">{st(stats?.avgBattery, (n) => `${n}%`)}</p></CardContent></Card>
        <Card className="py-0 gap-0 min-w-0"><CardContent className="p-3"><p className="text-xs text-muted-foreground">Excessos{threshold ? ` (> ${Math.round(threshold)} km/h)` : ""}</p><p className="text-xl font-bold tabular-nums truncate text-amber-600">{st(stats?.totalViolations, String)}</p></CardContent></Card>
      </div>

      {/* tarefa 62 (P1b): re-dividir uma vez os últimos 31 dias com o limite de hoje (só o super admin vê) */}
      <ResplitBackfillCard />

      <SpeedHistoryCard target={speedTarget} onTarget={onSpeedTarget} people={peopleData} threshold={threshold} />

      <Card>
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <History className="w-5 h-5" />
            GPS de {selectedDate}
            {history && <Badge variant="outline">{history.length} registos</Badge>}
          </CardTitle>
          <p className="text-xs text-muted-foreground">Clica no <b>nome</b> para abrir a ficha; no resto da linha para ver o histórico de velocidade dessa pessoa; em <b>Trajeto</b> para ver o dia no mapa, pintado pela velocidade. PDA partilhado: aparecem todas as pessoas que o tiveram e os km sem ninguém com login.</p>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <p className="text-center text-muted-foreground py-8">A carregar...</p>
          ) : historyQ.error && !history ? (
            <p className="text-center text-muted-foreground py-8">Sem números (ver o aviso acima).</p>
          ) : !history || history.length === 0 ? (
            <div className="text-center py-8">
              <History className="w-12 h-12 mx-auto text-muted-foreground/40 mb-3" />
              <p className="text-muted-foreground">Sem dados para esta data.</p>
              {isAdmin && <p className="text-sm text-muted-foreground mt-1">Usa o botão "Recolher Dados" para importar do Zello.</p>}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead>
                  <tr className="border-b text-left">
                    <Th k="employeeName" label="Pessoa" sortKey={histSort.sortKey} sortDir={histSort.sortDir} onToggle={histSort.toggle} />
                    <Th k="totalKm" label="Km" align="right" sortKey={histSort.sortKey} sortDir={histSort.sortDir} onToggle={histSort.toggle} />
                    <Th k="hoursWorked" label="H. movimento" align="right" sortKey={histSort.sortKey} sortDir={histSort.sortDir} onToggle={histSort.toggle} />
                    <Th k="hoursStopped" label="H. parado" align="right" sortKey={histSort.sortKey} sortDir={histSort.sortDir} onToggle={histSort.toggle} />
                    <Th k="avgSpeed" label="Vel. Média" align="right" sortKey={histSort.sortKey} sortDir={histSort.sortDir} onToggle={histSort.toggle} />
                    <Th k="maxSpeed" label="Vel. Máx" align="right" sortKey={histSort.sortKey} sortDir={histSort.sortDir} onToggle={histSort.toggle} />
                    <Th k="speedViolations" label="Excessos" align="right" sortKey={histSort.sortKey} sortDir={histSort.sortDir} onToggle={histSort.toggle} />
                    <Th k="avgBattery" label="Bateria" align="right" sortKey={histSort.sortKey} sortDir={histSort.sortDir} onToggle={histSort.toggle} />
                    <Th k="gpsPointsCount" label="Pontos GPS" align="right" sortKey={histSort.sortKey} sortDir={histSort.sortDir} onToggle={histSort.toggle} />
                    <th className="p-2">Trajeto</th>
                  </tr>
                </thead>
                <tbody>
                  {(histSort.sorted as any[]).map((h: any) => (
                    <tr
                      key={h.id}
                      className="border-b hover:bg-muted/50 cursor-pointer"
                      onClick={() => onSpeedTarget(h.resolvedEmployeeId != null ? { employeeId: h.resolvedEmployeeId } : { zelloUsername: h.zelloUsername })}
                    >
                      <td className="p-2 font-medium">
                        {h.resolvedEmployeeId != null ? (
                          <button type="button" className="font-medium text-primary hover:underline" title="Abrir a ficha no RH"
                            onClick={(e) => { e.stopPropagation(); openEmployee(h.resolvedEmployeeId); }}>{h.employeeName || h.displayName || h.zelloUsername}</button>
                        ) : (h.employeeName || h.displayName || h.zelloUsername)}
                        <p className="text-xs text-muted-foreground font-normal">
                          {h.displayName || h.zelloUsername}
                          {h.shares?.length > 1 && ` · ${h.shares.map((s: any) => `${s.name.split(" ")[0]} ${s.km.toFixed(1)} km`).join(", ")}`}
                          {h.leftoverKm > 0.05 && (h.leftoverOwnerName
                            ? <span> · {h.leftoverKm.toFixed(1)} km do dono ({h.leftoverOwnerName})</span>
                            : <span className="text-amber-700"> · {h.leftoverKm.toFixed(1)} km sem login</span>)}
                        </p>
                      </td>
                      <td className="p-2 text-right font-mono">{parseFloat(h.totalKm || "0").toFixed(1)}</td>
                      <td className="p-2 text-right font-mono">{parseFloat(h.hoursWorked || "0").toFixed(1)}h</td>
                      <td className="p-2 text-right font-mono">{parseFloat(h.hoursStopped || "0").toFixed(1)}h</td>
                      <td className="p-2 text-right font-mono">{parseFloat(h.avgSpeed || "0").toFixed(1)}</td>
                      <td className="p-2 text-right font-mono">
                        <span className={threshold != null && parseFloat(h.maxSpeed || "0") > threshold ? "text-red-600 font-bold" : ""}>{parseFloat(h.maxSpeed || "0").toFixed(1)}</span>
                      </td>
                      <td className="p-2 text-right">{h.speedViolations > 0 ? <Badge variant="destructive">{h.speedViolations}</Badge> : <span className="text-green-600">0</span>}</td>
                      <td className="p-2 text-right">
                        <div className="flex items-center justify-end gap-1">
                          <div className={`w-2 h-2 rounded-full ${(h.avgBattery || 0) > 50 ? "bg-green-500" : (h.avgBattery || 0) > 20 ? "bg-amber-500" : "bg-red-500"}`} />
                          {h.avgBattery || 0}%
                        </div>
                      </td>
                      <td className="p-2 text-right text-muted-foreground">{h.gpsPointsCount || 0}</td>
                      <td className="p-2" onClick={(e) => e.stopPropagation()}>
                        {h.geoJsonUrl && (
                          <Button size="sm" variant="outline" onClick={() => setTrackId(h.id)} title="Ver o trajeto no mapa, pintado pela velocidade">
                            <Route className="w-3 h-3 mr-1" />Trajeto
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
      {trackId != null && <TrackDialog id={trackId} onClose={() => setTrackId(null)} />}
    </div>
  );
}

/** 43a: o trajeto do dia no mapa, pintado pela velocidade, e a velocidade ao longo do dia. */
function TrackDialog({ id, onClose }: { id: number; onClose: () => void }) {
  const q = trpc.operational.driverHistory.track.useQuery({ id }, { retry: retryTransient, staleTime: 10 * 60_000 });
  const t = q.data?.ok ? q.data.track : null;
  const chart = useMemo(() => (t?.points ?? []).map((p) => ({ t: fmtPTTime(p.ts * 1000), v: p.speed })), [t]);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-4xl overflow-y-auto">
        <DialogHeader><DialogTitle>Trajeto{t ? ` — ${t.name} · ${t.date}` : ""}</DialogTitle></DialogHeader>
        {q.isLoading ? <p className="py-10 text-center text-sm text-muted-foreground">A ler o trajeto…</p>
          : q.error ? <QueryErrorNote error={q.error} onRetry={() => q.refetch()} retrying={q.isFetching} what="o trajeto" />
          : q.data && !q.data.ok ? <p className="py-6 text-center text-sm text-muted-foreground">{q.data.reason}</p>
          : t ? (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2 text-sm">
                <Badge variant="outline">{t.total.toLocaleString("pt-PT")} pontos GPS{t.points.length < t.total ? ` (mapa com ${t.points.length.toLocaleString("pt-PT")})` : ""}</Badge>
                <Badge variant="outline" className={t.threshold != null && t.maxSpeed > t.threshold ? "border-red-300 text-red-700" : ""}>máxima {Math.round(t.maxSpeed)} km/h{t.maxAt ? ` às ${fmtPTTime(t.maxAt * 1000)}` : ""}</Badge>
                {t.threshold != null && <Badge variant="outline">limite {Math.round(t.threshold)} km/h</Badge>}
              </div>
              <SpeedTrackMap points={t.points} threshold={t.threshold} maxAt={t.maxAt} />
              {chart.length > 1 && (
                <ResponsiveContainer width="100%" height={180}>
                  <LineChart data={chart} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} opacity={0.4} />
                    <XAxis dataKey="t" tick={{ fontSize: 11 }} interval="preserveStartEnd" minTickGap={40} />
                    <YAxis tick={{ fontSize: 11 }} width={40} unit="" />
                    <Tooltip formatter={(v: number) => [`${v} km/h`, "velocidade"]} />
                    {t.threshold != null && <ReferenceLine y={t.threshold} stroke="#dc2626" strokeDasharray="4 4" />}
                    <Line type="monotone" dataKey="v" name="Velocidade" stroke="#256abf" strokeWidth={2} dot={false} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              )}
              <p className="text-xs text-muted-foreground">Velocidade ao longo do dia (km/h); a linha vermelha é o limite dos excessos.</p>
            </div>
          ) : null}
      </DialogContent>
    </Dialog>
  );
}

function downloadCsv(filename: string, rows: (string | number)[][]) {
  const csv = rows.map((r) => r.join(";")).join("\n");
  const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

// Histórico de velocidade de UMA pessoa: últimos 30/90 dias — gráfico da
// máxima e da média em movimento (com o limite dos excessos) + tabela.
function SpeedHistoryCard({ target, onTarget, people, threshold, own }: {
  target: SpeedTarget; onTarget: (t: SpeedTarget) => void;
  people: { employees: { id: number; name: string }[]; zellos: { zelloUsername: string; name: string }[] } | undefined;
  threshold: number | null;
  /** Condutor/extra: só o próprio (o servidor ignora a pessoa pedida e usa a da conta). */
  own?: boolean;
}) {
  const { projectId } = useGlobalFilters();
  const [days, setDays] = usePersistedState<number>("operacional.hist.days", 30);
  const value = target?.employeeId != null ? `e:${target.employeeId}` : target?.zelloUsername ? `z:${target.zelloUsername}` : "";
  const options = useMemo(() => [
    ...(people?.employees ?? []).map((e) => ({ value: `e:${e.id}`, label: e.name })),
    ...(people?.zellos ?? []).map((z) => ({ value: `z:${z.zelloUsername}`, label: `📡 ${z.name} (sem login)` })),
  ], [people]);
  const speedQ = trpc.operational.driverHistory.personHistory.useQuery(
    { employeeId: target?.employeeId, zelloUsername: target?.zelloUsername, days, projectId },
    { enabled: !!target, refetchOnWindowFocus: false, retry: retryTransient },
  );
  const { data, isLoading } = speedQ;
  const rows = (data?.days ?? []) as any[];
  const chartData = useMemo(() => [...rows].reverse().map((r) => ({ date: r.date.slice(5), max: r.maxSpeed, avg: r.avgSpeed })), [rows]);
  const lim = data?.threshold ?? threshold;
  useEffect(() => {
    if (target && !own) document.getElementById("speed-history-card")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [target, own]);

  return (
    <Card id="speed-history-card">
      <CardHeader>
        <CardTitle className="text-base flex items-center gap-2"><Gauge className="w-4 h-4" />{own ? "O meu histórico de velocidade" : "Histórico de velocidade por pessoa"}</CardTitle>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {!own && (
            <SearchableSelect
              className="w-full sm:w-72"
              value={value}
              onChange={(v) => onTarget(!v ? null : v.startsWith("e:") ? { employeeId: Number(v.slice(2)) } : { zelloUsername: v.slice(2) })}
              options={options}
              placeholder="Escolher pessoa…"
              searchPlaceholder="Pesquisar por nome…"
              emptyText="Sem GPS nos últimos 90 dias"
            />
          )}
          {[30, 90].map((n) => (
            <Button key={n} size="sm" variant={days === n ? "selected" : "outline"} onClick={() => setDays(n)}>{n} dias</Button>
          ))}
          {rows.length > 0 && (
            <Button size="sm" variant="outline" onClick={() => downloadCsv(`velocidade_${(data?.name ?? "pessoa").replace(/\s+/g, "_")}_${days}d.csv`, [
              ["Dia", "Km", "Vel. máx (km/h)", "Vel. média em movimento (km/h)", "Horas em movimento", "Excessos", "Trajetos"],
              ...rows.map((r) => [r.date, r.km.toFixed(1), r.maxSpeed, r.avgSpeed, r.hoursMoving ?? "", r.violations, r.tracks.join(" ")]),
            ])}>
              <ArrowUpDown className="w-4 h-4 mr-1" />CSV
            </Button>
          )}
          {lim != null && <span className="text-xs text-muted-foreground">Excesso = acima de {Math.round(lim)} km/h (limite padrão + tolerância)</span>}
        </div>
      </CardHeader>
      <CardContent>
        {!target ? (
          <p className="text-sm text-muted-foreground">Escolhe uma pessoa (ou clica numa linha da Atividade do Dia / da tabela abaixo) para ver como anda ao longo dos dias.</p>
        ) : speedQ.error && !data ? (
          <QueryErrorNote error={speedQ.error} onRetry={() => speedQ.refetch()} retrying={speedQ.isFetching} what="o histórico de velocidade" />
        ) : isLoading ? (
          <p className="text-sm text-muted-foreground">A carregar…</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Sem GPS para {own ? "ti" : data?.name ?? "esta pessoa"} nos últimos {days} dias.</p>
        ) : (
          <div className="space-y-3">
            <p className="text-sm font-medium">{data?.name}</p>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData} margin={{ top: 8, right: 16, bottom: 0, left: -8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} stroke="var(--muted-foreground)" />
                  <YAxis unit=" km/h" tick={{ fontSize: 11 }} width={72} stroke="var(--muted-foreground)" />
                  <Tooltip formatter={(v: any, n: any) => [`${v} km/h`, n]} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  {lim != null && <ReferenceLine y={Math.round(lim)} stroke="var(--muted-foreground)" strokeDasharray="4 4" label={{ value: `limite ${Math.round(lim)}`, position: "insideTopRight", fontSize: 11, fill: "var(--muted-foreground)" }} />}
                  <Line type="monotone" dataKey="max" name="Vel. máxima" stroke="var(--chart-1)" strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 5 }} />
                  <Line type="monotone" dataKey="avg" name="Média em movimento" stroke="#d97706" strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 5 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th className="p-2">Dia</th><th className="p-2 text-right">Km</th><th className="p-2 text-right">Vel. máx</th><th className="p-2 text-right">Média em mov.</th>
                    <th className="p-2 text-right">H. movimento</th><th className="p-2 text-right">Excessos</th><th className="p-2">Trajeto</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.date} className="border-b">
                      <td className="p-2 font-mono">{r.date}</td>
                      <td className="p-2 text-right tabular-nums">{r.km.toFixed(1)}</td>
                      <td className={`p-2 text-right tabular-nums ${lim != null && r.maxSpeed > lim ? "text-red-600 font-semibold" : ""}`}>{Math.round(r.maxSpeed)} km/h</td>
                      <td className="p-2 text-right tabular-nums">{r.avgSpeed ? `${Math.round(r.avgSpeed)} km/h` : "—"}</td>
                      <td className="p-2 text-right tabular-nums">{r.hoursMoving != null ? `${r.hoursMoving}h` : "—"}</td>
                      <td className={`p-2 text-right tabular-nums ${r.violations > 0 ? "text-red-700 font-semibold" : ""}`}>{r.violations}</td>
                      <td className="p-2 text-xs">{r.tracks.map((t: string, i: number) => <a key={t} href={t} target="_blank" rel="noopener" className="text-primary underline mr-1">{r.tracks.length > 1 ? `#${i + 1}` : "GeoJSON"}</a>)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ─── PDAs TAB ───────────────────────────────────────────────────────────────

// "Este aparelho": regista o browser do próprio PDA — a partir daí, quem picar
// o ponto neste aparelho fica automaticamente ligado ao PDA/Zello (e a app
// troca sozinha quando entra outro). Pedido do Jorge 2026-08-06.
function ThisDeviceCard({ pdaList, canRegister }: { pdaList: any[]; canRegister: boolean }) {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem("mp.pda.deviceToken"));
  // Telemóvel pessoal (não é PDA): o cartão mostra-o em vez do "lê o QR".
  const [personal, setPersonal] = useState<string | null>(() => getPersonalToken());
  useEffect(() => {
    const on = () => { setToken(localStorage.getItem("mp.pda.deviceToken")); setPersonal(getPersonalToken()); };
    window.addEventListener(DEVICE_CHANGED_EVENT, on);
    return () => window.removeEventListener(DEVICE_CHANGED_EVENT, on);
  }, []);
  // Plano 56 (A2): mutação (o token vai no corpo do pedido, nunca no endereço — senão ficava nos registos).
  const info = trpc.operational.pdas.deviceInfo.useMutation();
  // O PDA deixou de reconhecer este token: pode ter sido convertido em telemóvel pessoal por uma chefia
  // (o token muda de chave e os avisos passam a ser da pessoa, como no PersonalDeviceBinder).
  const migrate = usePersonalMigration();
  const personalSeen = trpc.operational.personalDevices.seen.useMutation({
    onSuccess: (r, vars) => { if (r.kind === "pessoal" && r.migrated && vars.pdaToken) migrate(vars.pdaToken, r.device?.title); },
  });
  useEffect(() => {
    if (token) info.mutate({ token }, { onSuccess: (d) => { if (!d) personalSeen.mutate({ pdaToken: token }); } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);
  const deviceInfo = token ? info.data : undefined;
  const isLoading = !!token && (info.isIdle || info.isPending || personalSeen.isPending);

  return (
    <Card className={token && deviceInfo ? "border-green-300" : "border-dashed"}>
      <CardContent className="p-4">
        {token && deviceInfo ? (
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <Smartphone className="w-5 h-5 text-green-600" />
              <div>
                <p className="text-sm font-semibold">Este aparelho é o {deviceInfo.name}</p>
                <p className="text-xs text-muted-foreground">
                  {deviceInfo.zelloUsername ? `Zello: ${deviceInfo.zelloUsername} · ` : ""}
                  {deviceInfo.currentHolder ? `agora com: ${deviceInfo.currentHolder}` : "livre — o próximo check-in do ponto fica com ele"}
                </p>
              </div>
            </div>
            <Button size="sm" variant="outline" onClick={() => { localStorage.removeItem("mp.pda.deviceToken"); setToken(null); toast.info("Aparelho desregistado neste browser."); }}>
              Desregistar
            </Button>
          </div>
        ) : token && !isLoading && !deviceInfo ? (
          <div className="flex items-center justify-between flex-wrap gap-2">
            <p className="text-sm text-amber-700">O registo deste aparelho já não é válido (o PDA foi re-registado noutro browser?).</p>
            <Button size="sm" variant="outline" onClick={() => { localStorage.removeItem("mp.pda.deviceToken"); setToken(null); }}>Limpar</Button>
          </div>
        ) : (
          <div className="space-y-3">
            {!personal && (
              <div className="flex items-center gap-2">
                <Smartphone className="w-5 h-5 text-muted-foreground" />
                <div>
                  <p className="text-sm font-medium">Registar um PDA: lê o QR colado no aparelho</p>
                  <p className="text-xs text-muted-foreground">
                    Uma chefia lê o QR (botão <QrCode className="inline w-3 h-3" /> em cada PDA) <b>no próprio aparelho</b>, uma vez. Depois, quem entrar nele fica com o PDA/Zello.
                    O <b>teu telemóvel</b> não é um PDA: regista-o como teu aqui em baixo (ou no Perfil).
                  </p>
                </div>
              </div>
            )}
            <PersonalDeviceCard className="shadow-none" />
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function PdasTab() {
  // As mesmas permissões do servidor: criar/editar/QR = editar PDAs; eliminar = gerir.
  const canManage = useCan("pdas", "edit");
  const canDelete = useCan("pdas", "manage");
  // "Pessoal?" (PDA → telemóvel pessoal): quem edita PDAs, do team leader para cima (como o servidor).
  const { user: me } = useAuth();
  const canConvert = canManage && (ROLE_RANK[(me as any)?.role as keyof typeof ROLE_RANK] ?? 0) >= ROLE_RANK.team_leader;
  const [showCreate, setShowCreate] = useState(false);
  const [editPda, setEditPda] = useState<any | null>(null);
  const [viewPda, setViewPda] = useState<number | null>(null);
  const [qrPda, setQrPda] = useState<{ id: number; name: string } | null>(null);
  const [convertPda, setConvertPda] = useState<{ id: number; name: string; holderId: number | null } | null>(null);
  const utils = trpc.useUtils();
  // Telemóveis pessoais (não são PDAs partilhados): à parte, com o nome de quem lá está.
  const personalQ = trpc.operational.personalDevices.list.useQuery(undefined, { retry: retryTransient });
  const convertedPdaIds = useMemo(() => new Set(personalQ.data?.convertedPdaIds ?? []), [personalQ.data]);

  const pdasQ = trpc.operational.pdas.list.useQuery(undefined, { retry: retryTransient });
  const { data: pdaList, isLoading } = pdasQ;
  const { data: allProjects } = trpc.projects.list.useQuery();
  const cityName = new Map<number, string>(((allProjects as any[]) ?? []).filter((p) => p.level === "city").map((p) => [Number(p.id), String(p.name)]));
  const activeQ = trpc.operational.pdas.checkins.active.useQuery(undefined, { retry: retryTransient });
  const activeCheckins = activeQ.data;
  // Sem lista (a carregar ou erro): "—", nunca 0.
  const n = (v: number | undefined) => (v == null ? "—" : String(v));
  // "Retirar" passa o PDA a Inativo: o histórico (quem o teve, GPS) fica.
  const retireMut = trpc.operational.pdas.delete.useMutation({
    onSuccess: () => { utils.operational.pdas.list.invalidate(); toast.success("PDA retirado (passou a Inativo; o histórico fica)."); },
    onError: (e) => toast.error(e.message),
  });
  // 43b: o Zello de cada PDA bate certo com o Zello? (e corrigir com um clique)
  const zelloCheckQ = trpc.operational.pdas.zelloCheck.useQuery(undefined, { retry: false, staleTime: 5 * 60_000 });
  const zelloCheckBy = useMemo(() => new Map(((zelloCheckQ.data?.available ? zelloCheckQ.data.checks : []) ?? []).map((c) => [c.pdaId, c])), [zelloCheckQ.data]);
  const personalZelloBy = useMemo(() => new Map(((zelloCheckQ.data?.available ? zelloCheckQ.data.personal : []) ?? []).map((c) => [c.deviceId, c])), [zelloCheckQ.data]);
  const fixZelloMut = trpc.operational.pdas.update.useMutation({
    onSuccess: () => { utils.operational.pdas.list.invalidate(); utils.operational.pdas.zelloCheck.invalidate(); toast.success("Zello do PDA corrigido."); },
    onError: (e) => toast.error(e.message),
  });

  const PDA_STATUS_LABELS: Record<string, string> = { active: "Ativo", inactive: "Inativo", maintenance: "Manutenção", lost: "Perdido" };
  const PDA_STATUS_COLORS: Record<string, string> = { active: "bg-green-100 text-green-800", inactive: "bg-gray-100 text-gray-800", maintenance: "bg-amber-100 text-amber-800", lost: "bg-red-100 text-red-800" };

  // Map active checkins to PDA IDs
  const checkinByPda = useMemo(() => {
    const m = new Map<number, any>();
    (activeCheckins || []).forEach((c: any) => m.set(c.pdaId, c));
    return m;
  }, [activeCheckins]);

  return (
    // 43b: os alertas "a trabalhar sem PDA/Zello" ficam pequenos e de lado (no telemóvel, por cima)
    <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px] lg:items-start">
    <aside className="order-first min-w-0 lg:order-last lg:sticky lg:top-4"><OpsPresencePanel /></aside>
    <div className="min-w-0 space-y-4">
      {/* KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card>
          <CardContent className="pt-3 pb-2">
            <p className="text-xs text-muted-foreground">Total PDAs</p>
            <p className="text-xl font-bold tabular-nums truncate">{n(pdaList?.length)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-3 pb-2">
            <p className="text-xs text-muted-foreground">Ativos</p>
            <p className="text-xl font-bold tabular-nums truncate text-green-600">{n(pdaList?.filter((p: any) => p.status === "active").length)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-3 pb-2">
            <p className="text-xs text-muted-foreground">Em Uso (Check-in)</p>
            <p className="text-xl font-bold tabular-nums truncate text-blue-600">{n(activeCheckins?.length)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-3 pb-2">
            <p className="text-xs text-muted-foreground">Manutenção / Perdido</p>
            <p className="text-xl font-bold tabular-nums truncate text-amber-600">{n(pdaList?.filter((p: any) => p.status === "maintenance" || p.status === "lost").length)}</p>
          </CardContent>
        </Card>
      </div>

      {canManage && (
        <div className="flex items-center gap-3">
          <Button onClick={() => setShowCreate(true)}><Plus className="w-4 h-4 mr-1" />Novo PDA</Button>
        </div>
      )}

      {/* Este aparelho: ponto→PDA automático (QR é o caminho principal) */}
      <ThisDeviceCard pdaList={pdaList || []} canRegister={canManage} />

      {activeQ.error && !activeCheckins && (
        <QueryErrorNote error={activeQ.error} onRetry={() => activeQ.refetch()} retrying={activeQ.isFetching} what="quem está com cada PDA" />
      )}
      {/* PDA Cards */}
      {isLoading ? (
        <p className="text-center text-muted-foreground py-8">A carregar...</p>
      ) : pdasQ.error && !pdaList ? (
        <QueryErrorNote error={pdasQ.error} onRetry={() => pdasQ.refetch()} retrying={pdasQ.isFetching} what="os PDAs" />
      ) : !pdaList || pdaList.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center text-muted-foreground">
            <Smartphone className="w-12 h-12 mx-auto text-muted-foreground/40 mb-3" />
            <p>Sem PDAs registados. Adiciona o primeiro dispositivo.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {pdaList.map((pda: any) => {
            const checkin = checkinByPda.get(pda.id);
            return (
              <Card key={pda.id} className={checkin ? "border-blue-300 dark:border-blue-700" : ""}>
                <CardContent className="p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 min-w-0">
                      <Smartphone className="w-5 h-5 text-primary" />
                      <span className="font-bold truncate">{pda.name}</span>
                      <span className={`text-xs ${pda.projectId ? "text-muted-foreground" : "text-amber-700"}`}>{pda.projectId ? cityName.get(Number(pda.projectId)) ?? "" : "sem cidade"}</span>
                    </div>
                    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${PDA_STATUS_COLORS[pda.status]}`}>
                      {PDA_STATUS_LABELS[pda.status]}
                    </span>
                  </div>
                  {convertedPdaIds.has(pda.id) && (
                    <p className="text-xs text-muted-foreground">Passou a telemóvel pessoal (ver em baixo). O histórico de quem o teve fica.</p>
                  )}

                  <div className="text-sm space-y-1 text-muted-foreground">
                    {(() => {
                      const zc = zelloCheckBy.get(pda.id);
                      const bad = zc && zc.status !== "ok";
                      return (
                        <div className={bad ? "rounded border border-amber-300 bg-amber-50 p-1.5 text-amber-900 dark:bg-amber-950/30 dark:text-amber-200" : ""}>
                          <p>Zello: <span className="font-medium text-foreground">{pda.zelloUsername || "—"}</span>{zc && <span className="ml-1 text-xs">· {PDA_ZELLO_LABELS[zc.status]}</span>}</p>
                          {bad && <p className="text-xs">{zc!.detail}</p>}
                          {bad && zc!.suggestion && canManage && zc!.status !== "duplicado" && (
                            <Button size="sm" variant="outline" className="mt-1 h-7 px-2 text-xs" disabled={fixZelloMut.isPending}
                              onClick={() => fixZelloMut.mutate({ id: pda.id, data: { zelloUsername: zc!.suggestion } })}>
                              Corrigir para {zc!.suggestion}
                            </Button>
                          )}
                        </div>
                      );
                    })()}
                    {pda.model && <p>Modelo: {pda.model}</p>}
                    {pda.phoneNumber && <p>Nº: {pda.phoneNumber}</p>}
                    {pda.simDataPlan && <p>Plano: {pda.simDataPlan}</p>}
                    {pda.imei && <p className="text-xs">IMEI: {pda.imei}</p>}
                  </div>

                  {checkin && (
                    <div className="bg-blue-50 dark:bg-blue-950/30 rounded-lg p-2 text-sm">
                      <p className="font-medium text-blue-700 dark:text-blue-300 flex items-center gap-1">
                        <Users className="w-3 h-3" /> Em uso
                      </p>
                      {checkin.employeeName && <p className="text-xs font-medium">{checkin.employeeName}</p>}
                      {checkin.zelloUsername && <p className="text-xs">Zello: {checkin.zelloUsername}</p>}
                      <p className="text-xs text-muted-foreground">
                        Desde {fmtPTDateTime(checkin.checkinAt)}
                      </p>
                    </div>
                  )}

                  <div className="flex gap-1 flex-wrap">
                    {checkin && (
                      <CheckoutButton checkinId={checkin.id} pdaName={pda.name} />
                    )}
                    {canManage && (
                      <Button size="sm" variant="outline" title="Editar" onClick={() => setEditPda(pda)}>
                        <Settings className="w-3 h-3" />
                      </Button>
                    )}
                    {canManage && (
                      <Button size="sm" variant="outline" title="QR para colar no aparelho" onClick={() => setQrPda({ id: pda.id, name: pda.name })}>
                        <QrCode className="w-3 h-3" />
                      </Button>
                    )}
                    {canConvert && pda.registered && !convertedPdaIds.has(pda.id) && (
                      <Button size="sm" variant="outline" title="É um telemóvel pessoal (de uma pessoa, não um PDA partilhado)" aria-label={`O ${pda.name} é um telemóvel pessoal`}
                        onClick={() => setConvertPda({ id: pda.id, name: pda.name, holderId: checkin?.employeeId ?? null })}>
                        <UserRound className="w-3 h-3 mr-1" />Pessoal?
                      </Button>
                    )}
                    <Button size="sm" variant="outline" title="Histórico de quem o teve" aria-label={`Histórico do ${pda.name}`} onClick={() => setViewPda(pda.id)}>
                      <Eye className="w-3 h-3" />
                    </Button>
                    {canDelete && pda.status !== "inactive" && (
                      <Button size="sm" variant="ghost" className="text-red-600" title="Retirar (passa a Inativo)" aria-label={`Retirar o ${pda.name}`} disabled={retireMut.isPending} onClick={() => {
                        if (confirm(`Retirar o ${pda.name}? Passa a Inativo; o histórico de quem o teve fica.`)) retireMut.mutate({ id: pda.id });
                      }}>
                        <Trash2 className="w-3 h-3" />
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <PersonalDevicesSection q={personalQ} zelloBy={personalZelloBy} canManage={canManage} />

      {/* Dialogs */}
      {convertPda && <ConvertPdaDialog pda={convertPda} onClose={() => setConvertPda(null)} />}
      {showCreate && <CreatePdaDialog onClose={() => setShowCreate(false)} />}
      {editPda && <EditPdaDialog pda={editPda} onClose={() => setEditPda(null)} />}
      {viewPda !== null && <PdaHistoryDialog pdaId={viewPda} pdaName={pdaList?.find((p: any) => p.id === viewPda)?.name ?? null} onClose={() => setViewPda(null)} />}
      {qrPda && <PdaQrDialog pda={qrPda} onClose={() => setQrPda(null)} />}
    </div>
    </div>
  );
}

// Telemóveis pessoais (shared/personalDevice.ts): o telemóvel de UMA pessoa
// (TL, supervisor…), registado por ela no próprio aparelho. Aparece com o nome
// de quem tem sessão nele agora e o Zello da ficha do dono. Não é um PDA.
function PersonalDevicesSection({ q, zelloBy, canManage }: {
  q: { data?: { devices: any[] } | undefined; isLoading: boolean; error: any; isFetching: boolean; refetch: () => unknown };
  zelloBy: Map<number, { status: string; problem: boolean; detail: string }>;
  canManage: boolean;
}) {
  const utils = trpc.useUtils();
  const unregister = trpc.operational.personalDevices.unregister.useMutation({
    onSuccess: () => { utils.operational.personalDevices.list.invalidate(); toast.info("Deixou de ser telemóvel pessoal (fica no histórico)."); },
    onError: (e) => toast.error(e.message),
  });
  const devices = q.data?.devices ?? [];
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex items-center gap-2"><UserRound className="w-4 h-4" />Telemóveis pessoais{q.data ? ` (${devices.length})` : ""}</CardTitle>
        <p className="text-xs text-muted-foreground">{PERSONAL_DEVICE_HELP} Cada pessoa regista o seu no <b>Perfil → Este telemóvel</b>.</p>
      </CardHeader>
      <CardContent>
        {q.isLoading ? (
          <p className="text-sm text-muted-foreground">A carregar…</p>
        ) : q.error && !q.data ? (
          <QueryErrorNote error={q.error} onRetry={() => q.refetch()} retrying={q.isFetching} what="os telemóveis pessoais" />
        ) : devices.length === 0 ? (
          <p className="text-sm text-muted-foreground">Ainda não há telemóveis pessoais registados.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {devices.map((d: any) => {
              const zc = zelloBy.get(d.id);
              return (
                <div key={d.id} className="rounded-lg border p-3 space-y-1 text-sm min-w-0">
                  <p className="font-semibold truncate" title={d.title}>{d.title}</p>
                  <p className="text-xs text-muted-foreground">
                    {d.currentName
                      ? <>Agora com <span className="font-medium text-foreground">{d.currentName}</span>{d.currentSince ? ` desde ${fmtPTDateTime(d.currentSince)}` : ""}</>
                      : <>Ninguém com sessão{d.lastName ? ` · último: ${d.lastName}${d.lastSeenAt ? ` (${fmtPTDateTime(d.lastSeenAt)})` : ""}` : ""}</>}
                  </p>
                  {d.ownerName && d.ownerName !== d.currentName && <p className="text-xs text-muted-foreground">Dono: {d.ownerName}</p>}
                  <p className={`text-xs ${zc?.problem ? "rounded border border-amber-300 bg-amber-50 p-1 text-amber-900 dark:bg-amber-950/30 dark:text-amber-200" : "text-muted-foreground"}`}>
                    Zello: <span className="font-medium">{d.zelloUsername || "—"}</span>{d.zelloOf ? ` (da ficha de ${d.zelloOf})` : ""}
                    {zc && zc.status !== "ok" && <span className="block">{zc.detail}</span>}
                  </p>
                  <p className="text-[11px] text-muted-foreground">{d.label ?? ""}{d.convertedFromPdaId ? " · era um PDA" : ""}</p>
                  {canManage && (
                    <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={unregister.isPending}
                      onClick={() => { if (confirm(`${d.title} deixa de ser telemóvel pessoal? Fica no histórico; a pessoa pode voltar a registá-lo.`)) unregister.mutate({ id: d.id }); }}>
                      Deixar de ser pessoal
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// "É um telemóvel pessoal": um PDA que afinal é o telemóvel de alguém (o do
// Jorge, da Márcia, do Marco…) passa a telemóvel pessoal dessa pessoa. O PDA
// fica Inativo (o histórico fica); o telemóvel passa sozinho na próxima entrada.
function ConvertPdaDialog({ pda, onClose }: { pda: { id: number; name: string; holderId: number | null }; onClose: () => void }) {
  const utils = trpc.useUtils();
  const histQ = trpc.operational.pdas.checkins.byPda.useQuery({ pdaId: pda.id, limit: PDA_HISTORY_LIMIT }, { retry: retryTransient });
  // Quem já o teve (o dono costuma ser quem mais o usou): o atual primeiro.
  const people = useMemo(() => {
    const seen = new Map<number, string>();
    for (const c of (histQ.data as any[]) ?? []) if (c.employeeId && c.employeeName && !seen.has(Number(c.employeeId))) seen.set(Number(c.employeeId), String(c.employeeName));
    return [...seen].map(([id, name]) => ({ value: String(id), label: name }));
  }, [histQ.data]);
  // Por omissão quem o tem agora (senão quem mais recentemente o teve); "none" = ninguém, escolhido de propósito.
  const [picked, setPicked] = useState<string | null>(pda.holderId ? String(pda.holderId) : null);
  const owner = picked ?? people[0]?.value ?? "none";
  const convert = trpc.operational.personalDevices.convertFromPda.useMutation({
    onSuccess: (r) => {
      utils.operational.pdas.list.invalidate();
      utils.operational.pdas.checkins.active.invalidate();
      utils.operational.personalDevices.list.invalidate();
      utils.operational.pdas.zelloCheck.invalidate();
      toast.success(`O ${r.pdaName} passou a ${r.device?.title ?? "telemóvel pessoal"}.${r.zelloAdopted ? ` O Zello ${r.zelloAdopted} passou para a ficha.` : ""}`, { duration: 10000 });
      if (r.zelloLeft) {
        toast.warning(`O Zello ${r.zelloLeft} do PDA não passou para a ficha (a ficha já tem outro, ou outra ficha tem este). Confirma na ficha qual é o Zello deste telemóvel.`, { duration: 15000 });
      }
      onClose();
    },
    onError: (e) => toast.error(e.message, { duration: 10000 }),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>O {pda.name} é um telemóvel pessoal?</DialogTitle></DialogHeader>
        <div className="space-y-3 text-sm">
          <p className="text-muted-foreground">
            Para o telemóvel de uma pessoa (TL, supervisor…) registado por engano como PDA. Passa a <b>telemóvel pessoal</b>:
            deixa de ser PDA partilhado (fica <b>Inativo</b>, com o histórico), a sessão de PDA que lá estiver termina e a pessoa entra outra vez.
            A partir daí a sessão não acaba na saída do ponto e o telemóvel não tira o Zello a ninguém.
          </p>
          <div>
            <Label>De quem é o telemóvel?</Label>
            {histQ.isLoading ? <p className="text-xs text-muted-foreground">A carregar quem o teve…</p> : (
              <Select value={owner} onValueChange={setPicked}>
                <SelectTrigger><SelectValue placeholder="Escolher a pessoa" /></SelectTrigger>
                <SelectContent>
                  {people.map((p) => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}
                  <SelectItem value="none">Ninguém por agora (fica de quem o registar no Perfil)</SelectItem>
                </SelectContent>
              </Select>
            )}
            <p className="text-xs text-muted-foreground mt-1">Aparece com o nome de quem estiver ligado nele; o Zello é o da ficha do dono.</p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button disabled={convert.isPending || histQ.isLoading} onClick={() => convert.mutate({ pdaId: pda.id, employeeId: owner !== "none" ? Number(owner) : null })}>
            {convert.isPending ? "A converter…" : "Passar a telemóvel pessoal"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// QR para imprimir e colar no PDA (Fase 2): lido no próprio aparelho, regista-o
// como este PDA; depois quem faz login nele fica com o PDA/Zello até sair.
function PdaQrDialog({ pda, onClose }: { pda: { id: number; name: string }; onClose: () => void }) {
  const { data, error } = trpc.operational.pdas.qrLink.useQuery({ pdaId: pda.id });
  const [img, setImg] = useState<string | null>(null);
  const url = data ? `${window.location.origin}${data.path}` : null;
  useEffect(() => {
    if (!url) return;
    QRCodeLib.toDataURL(url, { width: 320, margin: 2 }).then(setImg).catch(() => setImg(null));
  }, [url]);
  const print = () => {
    if (!img) return;
    const name = pda.name.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
    const w = window.open("", "_blank", "width=420,height=560");
    if (!w) return;
    w.document.write(`<html><head><title>${name}</title></head><body style="font-family:sans-serif;text-align:center;padding:24px">
      <h2 style="margin:0 0 8px">${name}</h2><img src="${img}" style="width:280px;height:280px"/>
      <p style="font-size:12px;color:#555">Ler com este aparelho para o registar como ${name}.</p></body></html>`);
    w.document.close();
    w.focus();
    w.print();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader><DialogTitle>QR do {pda.name}</DialogTitle></DialogHeader>
        <div className="text-center space-y-3">
          {error ? <p className="text-sm text-red-600">{error.message}</p> : img ? <img src={img} alt={`QR ${pda.name}`} className="mx-auto w-64 h-64" /> : <p className="text-sm text-muted-foreground">A gerar…</p>}
          <p className="text-xs text-muted-foreground">
            Imprime e cola no aparelho. Uma chefia lê o QR <b>no próprio PDA</b> (uma vez) e fica registado.
            Depois, quem fizer login nele fica com o PDA e o Zello até sair ou entrar outra pessoa.
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Fechar</Button>
          <Button onClick={print} disabled={!img}>Imprimir</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CheckoutButton({ checkinId, pdaName }: { checkinId: number; pdaName: string }) {
  const utils = trpc.useUtils();
  const checkoutMut = trpc.operational.pdas.checkins.checkout.useMutation({
    onSuccess: () => {
      utils.operational.pdas.checkins.active.invalidate();
      toast.success(`Check-out ${pdaName} concluído`);
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <Button size="sm" variant="secondary" onClick={() => checkoutMut.mutate({ id: checkinId })} disabled={checkoutMut.isPending}>
      <LogOut className="w-3 h-3 mr-1" />{checkoutMut.isPending ? "..." : "Check-out"}
    </Button>
  );
}

// Cidade fixa do PDA (decisão do dono, 29 set 2026): Lisboa / Porto / Faro.
function PdaCitySelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { data: projects } = trpc.projects.list.useQuery();
  const cities = ((projects as any[]) ?? []).filter((p) => p.level === "city").sort((a, b) => String(a.name).localeCompare(String(b.name)));
  return (
    <div>
      <Label>Cidade *</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger><SelectValue placeholder="Escolher cidade" /></SelectTrigger>
        <SelectContent>{cities.map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>)}</SelectContent>
      </Select>
    </div>
  );
}

function CreatePdaDialog({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [imei, setImei] = useState("");
  const [model, setModel] = useState("");
  const [zelloUsername, setZelloUsername] = useState("");
  const [simDataPlan, setSimDataPlan] = useState("");
  const [notes, setNotes] = useState("");
  const [cityId, setCityId] = useState("");
  const utils = trpc.useUtils();

  const createMut = trpc.operational.pdas.create.useMutation({
    onSuccess: () => { utils.operational.pdas.list.invalidate(); toast.success("PDA criado"); onClose(); },
    onError: (e) => toast.error(e.message),
  });

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent>
        <DialogHeader><DialogTitle>Novo PDA</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div><Label>Etiqueta (nome ou número) *</Label><Input value={name} onChange={e => setName(e.target.value)} placeholder="Ex: PDA 12" /></div>
          <PdaCitySelect value={cityId} onChange={setCityId} />
          <div><Label>Modelo</Label><Input value={model} onChange={e => setModel(e.target.value)} placeholder="Ex: Samsung Galaxy XCover" /></div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><Label>Nº Telemóvel</Label><Input value={phoneNumber} onChange={e => setPhoneNumber(e.target.value)} placeholder="Ex: 912345678" /></div>
            <div><Label>IMEI</Label><Input value={imei} onChange={e => setImei(e.target.value)} placeholder="IMEI do dispositivo" /></div>
          </div>
          <div>
            <Label>Utilizador Zello (instalado neste PDA)</Label>
            <Input value={zelloUsername} onChange={e => setZelloUsername(e.target.value)} placeholder="Ex: pda01" />
            <p className="text-xs text-muted-foreground mt-1">Só aparece aqui — na atividade/GPS mostra-se o funcionário com check-in no PDA.</p>
          </div>
          <div><Label>Plano de Dados</Label><Input value={simDataPlan} onChange={e => setSimDataPlan(e.target.value)} placeholder="Ex: 5GB NOS" /></div>
          <div><Label>Notas</Label><Textarea value={notes} onChange={e => setNotes(e.target.value)} placeholder="Observações..." /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button disabled={!name || !cityId || createMut.isPending} onClick={() => createMut.mutate({
            name, projectId: Number(cityId), phoneNumber: phoneNumber || undefined, imei: imei || undefined,
            model: model || undefined, zelloUsername: zelloUsername || undefined,
            simDataPlan: simDataPlan || undefined, notes: notes || undefined,
          })}>{createMut.isPending ? "A criar..." : "Criar PDA"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EditPdaDialog({ pda, onClose }: { pda: any; onClose: () => void }) {
  const [name, setName] = useState(pda.name);
  const [phoneNumber, setPhoneNumber] = useState(pda.phoneNumber || "");
  const [imei, setImei] = useState(pda.imei || "");
  const [model, setModel] = useState(pda.model || "");
  const [zelloUsername, setZelloUsername] = useState(pda.zelloUsername || "");
  const [simDataPlan, setSimDataPlan] = useState(pda.simDataPlan || "");
  const [status, setStatus] = useState(pda.status);
  const [notes, setNotes] = useState(pda.notes || "");
  const [cityId, setCityId] = useState(pda.projectId ? String(pda.projectId) : "");
  const utils = trpc.useUtils();

  const updateMut = trpc.operational.pdas.update.useMutation({
    onSuccess: () => { utils.operational.pdas.list.invalidate(); toast.success("PDA atualizado"); onClose(); },
    onError: (e) => toast.error(e.message),
  });

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent>
        <DialogHeader><DialogTitle>Editar PDA — {pda.name}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div><Label>Etiqueta (nome ou número)</Label><Input value={name} onChange={e => setName(e.target.value)} /></div>
          <PdaCitySelect value={cityId} onChange={setCityId} />
          <div><Label>Modelo</Label><Input value={model} onChange={e => setModel(e.target.value)} /></div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><Label>Nº Telemóvel</Label><Input value={phoneNumber} onChange={e => setPhoneNumber(e.target.value)} /></div>
            <div><Label>IMEI</Label><Input value={imei} onChange={e => setImei(e.target.value)} /></div>
          </div>
          <div><Label>Utilizador Zello (instalado neste PDA)</Label><Input value={zelloUsername} onChange={e => setZelloUsername(e.target.value)} placeholder="Ex: pda01" /></div>
          <div><Label>Plano de Dados</Label><Input value={simDataPlan} onChange={e => setSimDataPlan(e.target.value)} /></div>
          <div>
            <Label>Estado</Label>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="active">Ativo</SelectItem>
                <SelectItem value="inactive">Inativo</SelectItem>
                <SelectItem value="maintenance">Manutenção</SelectItem>
                <SelectItem value="lost">Perdido</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div><Label>Notas</Label><Textarea value={notes} onChange={e => setNotes(e.target.value)} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button disabled={updateMut.isPending} onClick={() => updateMut.mutate({
            id: pda.id,
            data: { name, projectId: cityId ? Number(cityId) : null, phoneNumber: phoneNumber || null, imei: imei || null, model: model || null, zelloUsername: zelloUsername || null, simDataPlan: simDataPlan || null, status: status as any, notes: notes || null },
          })}>{updateMut.isPending ? "A guardar..." : "Guardar"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Últimos check-ins mostrados no histórico de um PDA. */
const PDA_HISTORY_LIMIT = 100;

function PdaHistoryDialog({ pdaId, pdaName, onClose }: { pdaId: number; pdaName: string | null; onClose: () => void }) {
  const histQ = trpc.operational.pdas.checkins.byPda.useQuery({ pdaId, limit: PDA_HISTORY_LIMIT }, { retry: retryTransient });
  const { data: checkins, isLoading } = histQ;

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader><DialogTitle>Histórico do {pdaName ?? `PDA #${pdaId}`}</DialogTitle></DialogHeader>
        {isLoading ? (
          <p className="text-center py-4 text-muted-foreground">A carregar...</p>
        ) : histQ.error && !checkins ? (
          <QueryErrorNote error={histQ.error} onRetry={() => histQ.refetch()} retrying={histQ.isFetching} what="o histórico deste PDA" />
        ) : !checkins || checkins.length === 0 ? (
          <p className="text-center py-4 text-muted-foreground">Sem registos de check-in.</p>
        ) : (
          <div className="max-h-[400px] overflow-y-auto overflow-x-auto">
            <table className="w-full min-w-[520px] text-sm">
              <thead>
                <tr className="border-b text-left">
                  <th className="p-2">Utilizador</th>
                  <th className="p-2">Check-in</th>
                  <th className="p-2">Check-out</th>
                  <th className="p-2">Dados</th>
                  <th className="p-2">Estado</th>
                </tr>
              </thead>
              <tbody>
                {checkins.map((c: any) => (
                  <tr key={c.id} className="border-b">
                    <td className="p-2 font-medium">
                      {c.employeeName || (c.employeeId ? `ficha #${c.employeeId} (já não existe)` : c.zelloUsername || "sem pessoa")}
                      {c.employeeName && c.zelloUsername && (
                        <p className="text-xs text-muted-foreground font-normal">{c.zelloUsername}</p>
                      )}
                    </td>
                    <td className="p-2 text-muted-foreground">{fmtPTDateTime(c.checkinAt)}</td>
                    <td className="p-2 text-muted-foreground">{c.checkoutAt ? fmtPTDateTime(c.checkoutAt) : "-"}</td>
                    <td className="p-2 text-xs">
                      {c.mobileDataMbStart != null && c.mobileDataMbEnd != null
                        ? `${c.mobileDataMbEnd - c.mobileDataMbStart} MB`
                        : c.mobileDataMbStart != null ? `Início: ${c.mobileDataMbStart} MB` : "-"}
                    </td>
                    <td className="p-2">
                      {/* 43b: a coluna chama-se checkinStatus (antes lia c.status e dizia sempre "Devolvido") */}
                      <Badge variant={(c.checkinStatus ?? c.status) === "checked_in" ? "default" : "secondary"}>
                        {(c.checkinStatus ?? c.status) === "checked_in" ? "Em uso" : "Devolvido"}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {checkins.length >= PDA_HISTORY_LIMIT && (
              <p className="p-2 text-xs text-muted-foreground">Mostram-se os últimos {PDA_HISTORY_LIMIT} check-ins.</p>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Fechar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// Redimensiona uma imagem no browser (máx `maxPx` no lado maior, JPEG).
// Necessário porque o Vercel limita o corpo do pedido a ~4.5MB.
async function resizeImageFile(file: File, maxPx: number, quality: number): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = url;
    });
    const scale = Math.min(1, maxPx / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext("2d")?.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (!blob) throw new Error("resize falhou");
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

