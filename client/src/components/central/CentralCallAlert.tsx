/**
 * Central Vodafone — enquanto o telefone toca num número da pessoa, um aviso em
 * qualquer página com quem está a ligar. Sem som (o telefone já toca). Some
 * quando a chamada acaba, uns segundos depois de ser atendida e sempre ao fim
 * do prazo que o servidor dá, mesmo que a ligação falhe.
 *
 * Só é montado para quem tem um número e com o interruptor ligado
 * (DashboardLayout). Com a página escondida não há stream nem perguntas.
 */
import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { PhoneIncoming, X } from "lucide-react";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../../server/routers";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { fmtPhone } from "@/components/crm/crmUi";
import { fmtPTDateTime } from "@/lib/lisbonTime";
import { CENTRAL_CALL_STREAM_PATH } from "@shared/centralPhoneCalls";
import { CALL_STREAM_REOPEN_MS } from "@shared/whatsappCallSignal";

const POLL_WITH_STREAM_MS = 60_000;
const POLL_ALONE_MS = 10_000;

function usePageVisible(): boolean {
  const [visible, setVisible] = useState(() => document.visibilityState !== "hidden");
  useEffect(() => {
    const onChange = () => setVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);
  return visible;
}

/** Liga-se ao stream enquanto `on`; recusado ou fechado de vez, volta a tentar aos 30 s. Devolve se está ligado. */
function useCallStream(on: boolean, onSignal: () => void): boolean {
  const [connected, setConnected] = useState(false);
  const signal = useRef(onSignal);
  signal.current = onSignal;
  useEffect(() => {
    if (!on || typeof EventSource === "undefined") return;
    let es: EventSource | null = null;
    let reopen: ReturnType<typeof setTimeout> | undefined;
    const open = () => {
      es = new EventSource(CENTRAL_CALL_STREAM_PATH);
      es.onopen = () => setConnected(true);
      for (const ev of ["ring", "ring-cleared"]) es.addEventListener(ev, () => signal.current());
      es.onerror = () => {
        setConnected(false);
        if (es?.readyState === EventSource.CLOSED) reopen = setTimeout(open, CALL_STREAM_REOPEN_MS);
      };
    };
    open();
    return () => { clearTimeout(reopen); es?.close(); setConnected(false); };
  }, [on]);
  return connected;
}

export function CentralCallAlert() {
  const visible = usePageVisible();
  const utils = trpc.useUtils();
  const [closed, setClosed] = useState<ReadonlySet<number>>(() => new Set());
  const connected = useCallStream(visible, () => { void utils.central.ringing.invalidate(); });
  const q = trpc.central.ringing.useQuery(undefined, { enabled: visible, refetchInterval: connected ? POLL_WITH_STREAM_MS : POLL_ALONE_MS, retry: false, staleTime: 0 });
  const off = q.data?.on === false;
  useEffect(() => { if (off) void utils.central.setup.invalidate(); }, [off, utils]); // desligado ou sem número: o DashboardLayout tira este componente
  const calls = (q.data?.calls ?? []).map((c) => ({ ...c, until: q.dataUpdatedAt + c.expiresInMs }));

  // O relógio só anda enquanto houver um aviso por acabar
  const [now, setNow] = useState(() => Date.now());
  const last = Math.max(0, ...calls.map((c) => c.until));
  useEffect(() => {
    setNow(Date.now());
    if (last <= Date.now()) return;
    const t = setInterval(() => { setNow(Date.now()); if (Date.now() > last) clearInterval(t); }, 1_000);
    return () => clearInterval(t);
  }, [last]);

  const shown = calls.filter((c) => c.until > now && !closed.has(c.id));
  if (!shown.length) return null;
  return (
    <div className="fixed z-[60] left-1/2 -translate-x-1/2 top-16 flex flex-col gap-2 w-[min(400px,calc(100vw-24px))]" aria-live="polite">
      {shown.map((c) => <CallCard key={c.id} call={c} onClose={() => setClosed((s) => new Set(s).add(c.id))} />)}
    </div>
  );
}

type Ringing = inferRouterOutputs<AppRouter>["central"]["ringing"]["calls"][number];

function CallCard({ call: c, onClose }: { call: Ringing; onClose: () => void }) {
  const q = trpc.central.ringingBooking.useQuery({ id: c.id }, { enabled: c.external, staleTime: Infinity, retry: false, refetchOnWindowFocus: false });
  const booking = q.data?.status === "ok" ? q.data.booking : null;
  const number = c.targetName ? `${c.targetName} (${fmtPhone(c.target)})` : fmtPhone(c.target);
  return (
    <div role="status" aria-label={`Chamada de ${c.who?.name ?? (c.hidden ? "número oculto" : c.phone)}`} className="rounded-xl border bg-card shadow-2xl p-3 animate-in slide-in-from-top-2">
      <div className="flex items-start gap-3">
        <div className={`h-10 w-10 rounded-full text-white flex items-center justify-center shrink-0 ${c.state === "ringing" ? "bg-sky-600 animate-pulse" : "bg-emerald-600"}`}><PhoneIncoming className="h-5 w-5" /></div>
        <div className="min-w-0 flex-1">
          <div className="text-[11px] uppercase tracking-wide font-semibold text-muted-foreground">{c.state === "ringing" ? "A tocar" : "Atendida"} · {number}</div>
          <div className="font-semibold break-words">{c.who?.name ?? (c.hidden ? "Número oculto" : "Sem ficha")}{c.who && <span className="ml-1.5 text-xs font-normal text-muted-foreground">{c.who.kind}</span>}</div>
          {!c.hidden && c.phone && <div className="text-sm text-muted-foreground">{fmtPhone(c.phone)}</div>}
          {booking && (
            <div className="mt-1 text-sm">
              <Link href={booking.href} className="text-primary hover:underline">Reserva {booking.code}</Link>
              <span className="block text-xs text-muted-foreground">
                {[booking.plate, booking.park, booking.checkIn && `entrada ${fmtPTDateTime(booking.checkIn)}`, booking.checkOut && `saída ${fmtPTDateTime(booking.checkOut)}`].filter(Boolean).join(" · ")}
              </span>
            </div>
          )}
        </div>
        <button type="button" aria-label="Fechar" className="opacity-60 hover:opacity-100" onClick={onClose}><X className="h-4 w-4" /></button>
      </div>
      {c.who?.href && <Button asChild size="sm" variant="outline" className="mt-2"><Link href={c.who.href}>Abrir ficha</Link></Button>}
    </div>
  );
}
