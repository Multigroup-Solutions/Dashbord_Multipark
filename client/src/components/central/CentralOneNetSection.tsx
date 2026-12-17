/**
 * "Integração CRM" do portal One Net, dentro do cartão da Central Vodafone (só
 * super admin): o endereço e o acesso a pôr no portal (a palavra-passe só
 * aparece ao gerar) e os pedidos que chegam, tal como chegam. Servidor:
 * server/centralOneNet.ts.
 */
import { useEffect, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { QueryErrorNote } from "@/components/QueryErrorNote";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { toast } from "sonner";
import { fmtPTDateTime } from "@/lib/lisbonTime";
import { agoText, oneNetPortalUrl, oneNetState, type OneNetKind } from "@shared/centralOneNet";
import { Copy, Radio } from "lucide-react";

const copy = (t: string) => {
  if (!navigator.clipboard) { toast.error("Não deu para copiar."); return; }
  navigator.clipboard.writeText(t).then(() => toast.success("Copiado."), () => toast.error("Não deu para copiar."));
};
/** Dia e hora de Lisboa com segundos (numa chamada chegam vários avisos no mesmo minuto). */
const when = (iso: string) => new Intl.DateTimeFormat("pt-PT", { timeZone: "Europe/Lisbon", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date(iso));
const KIND: Record<OneNetKind, { label: string; cls: string }> = {
  evento: { label: "evento", cls: "bg-emerald-100 text-emerald-800 border-emerald-200" },
  teste: { label: "teste / sem dados", cls: "bg-muted" },
  tentativa: { label: "recusado", cls: "bg-amber-100 text-amber-900 border-amber-200" },
};

/** Verdadeiro enquanto o elemento está no ecrã (para só atualizar sozinho quando se vê). */
function useOnScreen<T extends Element>() {
  const ref = useRef<T>(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") { setOn(true); return; }
    const io = new IntersectionObserver((e) => setOn(e[e.length - 1]?.isIntersecting ?? false));
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return { ref, on };
}

function CopyField({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-1">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="flex items-center gap-2">
        <Input readOnly value={value} className="h-8 font-mono text-xs" aria-label={label} />
        <Button size="sm" variant="outline" aria-label={`Copiar: ${label}`} onClick={() => copy(value)}><Copy className="h-4 w-4" /></Button>
      </div>
    </div>
  );
}

export function CentralOneNetSection() {
  const utils = trpc.useUtils();
  const view = useOnScreen<HTMLDivElement>();
  const q = trpc.central.onenetStatus.useQuery(undefined, { refetchInterval: view.on ? 10_000 : false });
  const [created, setCreated] = useState<{ username: string; password: string } | null>(null);
  const generate = trpc.central.onenetGenerate.useMutation({
    onSuccess: (r) => { setCreated(r); utils.central.onenetStatus.invalidate(); },
    onError: (e) => { toast.error(e.message); utils.central.onenetStatus.invalidate(); },
  });
  const d = q.data;
  const state = d ? oneNetState(d, q.dataUpdatedAt) : null;
  const portalUrl = oneNetPortalUrl(typeof window !== "undefined" ? window.location.origin : "");

  return (
    <div ref={view.ref} className="space-y-2 rounded-md border p-3">
      <div className="text-xs font-medium flex items-center gap-2 flex-wrap">
        <Radio className="h-3.5 w-3.5" /> Eventos de todas as chamadas (Integração CRM do portal One Net)
        {state === "off" && <Badge variant="outline" className="bg-muted">Interruptor desligado</Badge>}
        {state === "no_credential" && <Badge variant="outline" className="bg-amber-100 text-amber-900 border-amber-200">Falta gerar o acesso</Badge>}
        {state === "waiting" && <Badge variant="outline" className="bg-amber-100 text-amber-900 border-amber-200">À espera do 1.º evento</Badge>}
        {state === "stale" && d?.lastEventAt && (
          <Badge variant="outline" className="bg-amber-100 text-amber-900 border-amber-200">Sem avisos desde {fmtPTDateTime(d.lastEventAt)}</Badge>
        )}
        {state === "receiving" && d?.lastEventAt && (
          <Badge variant="outline" className="bg-emerald-100 text-emerald-800 border-emerald-200">A receber — último {agoText(d.lastEventAt, q.dataUpdatedAt)}</Badge>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        O portal da Vodafone avisa a dashboard das chamadas de <b>todos os números</b> da empresa. Aqui vê-se o que chega, tal como chega.
        {d && (d.callsEnabled
          ? <> O <b>registo de chamadas</b> está ligado: com isto a dashboard faz a lista de chamadas e a das perdidas, em Comunicação → Central.</>
          : <> O <b>registo de chamadas</b> está desligado: os avisos ficam só guardados. Liga-se em Definições → Automações → <b>Central Vodafone: registo de chamadas e perdidas</b>.</>)}
      </p>
      {q.isError && <QueryErrorNote error={q.error} onRetry={() => q.refetch()} retrying={q.isFetching} what="os eventos do portal One Net" />}

      {q.isLoading && <p className="text-xs text-muted-foreground">A carregar…</p>}

      <ol className="list-decimal pl-5 text-xs text-muted-foreground space-y-0.5">
        <li>Liga em Definições → Automações → <b>Central Vodafone: receber os eventos do portal One Net</b>.</li>
        <li>Gera aqui a palavra-passe e copia-a: só aparece uma vez.</li>
        <li>No portal One Net: <b>Gestão de chamadas → Integração CRM</b>. Para o 1.º teste, começa por um só número: Números da empresa (ou de utilizadores) → o número → <b>Integração CRM</b>.</li>
        <li>No mesmo sítio, marca <b>Eventos avançados de tratamento de chamadas</b>. Sem isso a Vodafone só avisa que a chamada começou: não se sabe se foi atendida, quanto durou nem se foi perdida.</li>
        <li>Cola o endereço em "IP de destino", o utilizador e a palavra-passe, e carrega em <b>Teste de ligação</b>. Se o teste cá chegar, aparece em baixo.</li>
        <li>Faz uma chamada para esse número e vê aqui o que chegou.</li>
      </ol>

      <div className="grid gap-2 sm:grid-cols-2 max-w-3xl">
        <CopyField label="IP de destino" value={portalUrl} />
        {d && <CopyField label="Nome de utilizador" value={d.username} />}
      </div>

      {d && (
        <div className="flex flex-wrap items-center gap-2">
          {d.hasCredential ? (
            <AlertDialog>
              <AlertDialogTrigger asChild><Button size="sm" variant="outline" disabled={generate.isPending}>Gerar palavra-passe nova</Button></AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Substituir a palavra-passe do portal One Net?</AlertDialogTitle>
                  <AlertDialogDescription>
                    A que está no portal deixa de funcionar ao fim de {d.cacheSeconds} segundos (até {d.staleMinutes} minutos, se a base de dados falhar nessa altura). Até pores a nova no portal, os avisos são recusados e perdem-se.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancelar</AlertDialogCancel>
                  <AlertDialogAction onClick={() => generate.mutate({ replace: true })}>Substituir</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          ) : (
            <Button size="sm" disabled={generate.isPending} onClick={() => generate.mutate({ replace: false })}>Gerar palavra-passe</Button>
          )}
          {d.credentialAt && <span className="text-xs text-muted-foreground">gerada {fmtPTDateTime(d.credentialAt)}</span>}
          <span className="text-xs text-muted-foreground">O interruptor e uma palavra-passe nova demoram até {d.cacheSeconds} s a valer em todos os servidores (até {d.staleMinutes} min se a base de dados falhar).</span>
        </div>
      )}
      {created && (
        <div className="rounded-md border border-amber-300 bg-amber-50 dark:bg-amber-950/30 p-3 space-y-1 max-w-xl">
          <div className="text-xs font-medium">A palavra-passe só aparece agora. Cola-a já no portal One Net.</div>
          <div className="flex items-center gap-2 text-xs"><span className="w-28 text-muted-foreground">Utilizador</span><code>{created.username}</code></div>
          <div className="flex items-center gap-2 text-xs"><span className="w-28 text-muted-foreground">Palavra-passe</span><code className="break-all">{created.password}</code>
            <Button size="sm" variant="ghost" className="h-6 px-2" aria-label="Copiar a palavra-passe" onClick={() => copy(created.password)}><Copy className="h-3.5 w-3.5" /></Button></div>
          <Button size="sm" variant="outline" className="h-7" onClick={() => setCreated(null)}>Já está no portal</Button>
        </div>
      )}

      {d && (
        <div className="space-y-1">
          <div className="text-xs font-medium">Últimos pedidos recebidos</div>
          <div className="text-[11px] text-muted-foreground">
            {d.events24h} {d.events24h === 1 ? "evento" : "eventos"} nas últimas 24 h{d.lastTestAt ? ` · último teste sem dados ${fmtPTDateTime(d.lastTestAt)}` : ""}. Mostram-se os 50 mais recentes.
            Dos parâmetros dos pedidos recusados só se guardam os nomes.
          </div>
          {d.lostHere > 0 && (
            <div className="text-xs text-amber-700 dark:text-amber-400">
              Este servidor respondeu com erro a {d.lostHere} {d.lostHere === 1 ? "aviso" : "avisos"} com a palavra-passe certa. Fica anotado no próximo pedido que se guardar.
            </div>
          )}
          {d.unsureHere > 0 && (
            <div className="text-xs text-amber-700 dark:text-amber-400">
              Este servidor respondeu com 503 a {d.unsureHere} {d.unsureHere === 1 ? "pedido" : "pedidos"} com palavra-passe, sem se saber se ela estava certa: a base de dados não respondeu.
            </div>
          )}
          {d.rows.length === 0 ? <div className="rounded-md border p-2 text-xs text-muted-foreground">Ainda não chegou nada.</div> : (
            <div className="max-h-96 overflow-auto rounded-md border text-xs">
              {/* No telemóvel: hora e tipo na mesma linha e o que chegou por baixo, a toda a largura */}
              <div className="hidden grid-cols-[7.5rem_8rem_1fr] text-muted-foreground sm:grid"><div className="p-2 font-medium">Hora</div><div className="p-2 font-medium">Tipo</div><div className="p-2 font-medium">O que chegou</div></div>
              <div className="divide-y">
                  {d.rows.map((r) => (
                    <div key={r.id} className="flex flex-wrap items-start sm:grid sm:grid-cols-[7.5rem_8rem_1fr]">
                      <div className="p-2 whitespace-nowrap tabular-nums">{r.at ? when(r.at) : "?"}</div>
                      <div className="p-2 whitespace-nowrap"><Badge variant="outline" className={KIND[r.kind]?.cls}>{KIND[r.kind]?.label ?? r.kind}</Badge></div>
                      <div className="w-full min-w-0 space-y-0.5 px-2 pb-2 sm:pt-2">
                        {[...r.query, ...r.body].map(([k, v], i) => (
                          <div key={i} className="font-mono text-[11px] break-all whitespace-pre-wrap"><span className="font-semibold">{k}</span> = {v}</div>
                        ))}
                        {r.headers.map(([k, v], i) => (
                          <div key={i} className="font-mono text-[11px] break-all text-muted-foreground">cabeçalho <span className="font-semibold">{k}</span> = {v}</div>
                        ))}
                        {r.names.length > 0 && <div className="font-mono text-[11px] break-all">parâmetros: {r.names.join(", ")}</div>}
                        {r.cut && <div className="text-amber-700 dark:text-amber-400">Era mais comprido: foi cortado.</div>}
                        <div className="text-[11px] text-muted-foreground break-all">
                          {r.method} {r.path} · resposta {r.status}{r.note ? ` · ${r.note}` : ""}{r.client ? ` · ${r.client}` : ""}
                        </div>
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
