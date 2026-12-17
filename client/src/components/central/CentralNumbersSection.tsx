/**
 * Integrações → Central Vodafone (só super admin): o nome de cada número da
 * central e quem o atende. Os números aparecem sozinhos com a primeira chamada;
 * pôr aqui uma pessoa é o que lhe mostra as chamadas e o aviso no ecrã.
 */
import { useState } from "react";
import { toast } from "sonner";
import { Users, X } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { QueryErrorNote } from "@/components/QueryErrorNote";
import { fmtPhone } from "@/components/crm/crmUi";

export function CentralNumbersSection() {
  const utils = trpc.useUtils();
  const q = trpc.central.onenetNumbers.useQuery();
  const opts = { onSettled: () => utils.central.onenetNumbers.invalidate(), onError: (e: { message: string }) => { toast.error(e.message); } };
  const rename = trpc.central.onenetNumberName.useMutation(opts);
  const person = trpc.central.onenetNumberPerson.useMutation(opts);
  const d = q.data;

  return (
    <div className="space-y-2 rounded-md border p-3">
      <div className="text-xs font-medium flex items-center gap-2"><Users className="h-3.5 w-3.5" /> Números da central e quem os atende</div>
      <p className="text-xs text-muted-foreground">
        Cada pessoa vê em Comunicação → Central as chamadas dos números em que estiver aqui; é também a quem aparece o aviso no ecrã.
        Um número pode ter várias pessoas. Admin e super admin veem todas as chamadas, mas o aviso só nos números em que estiverem.
      </p>
      {q.isError && <QueryErrorNote error={q.error} onRetry={() => q.refetch()} retrying={q.isFetching} what="os números da central" />}
      {q.isLoading && <p className="text-xs text-muted-foreground">A carregar…</p>}
      {d && d.numbers.length === 0 && (
        <p className="text-xs text-muted-foreground">Ainda não há números. Aparecem sozinhos com a primeira chamada depois de ligares <b>Central Vodafone: registo de chamadas e perdidas</b> (Definições → Automações).</p>
      )}
      <div className="space-y-2">
        {d?.numbers.map((n) => (
          <div key={n.target} className="space-y-2 rounded-md border bg-card p-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold tabular-nums">{fmtPhone(n.target)}</span>
              <NameField key={n.name ?? ""} target={n.target} name={n.name ?? ""} busy={rename.isPending} onSave={(name) => rename.mutate({ target: n.target, name })} />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {n.people.map((p) => (
                <span key={p.userId} className="inline-flex items-center gap-1 rounded-full border bg-muted px-2 py-0.5 text-xs">
                  {p.name}
                  <button type="button" aria-label={`Tirar ${p.name} do número ${n.target}`} disabled={person.isPending} className="opacity-60 hover:opacity-100" onClick={() => person.mutate({ target: n.target, userId: p.userId, on: false })}><X className="h-3 w-3" /></button>
                </span>
              ))}
              <SearchableSelect value="" placeholder="Acrescentar pessoa" className="h-8 w-[200px] max-w-full text-xs" disabled={person.isPending}
                options={d.users.filter((u) => !n.people.some((p) => p.userId === u.id)).map((u) => ({ value: String(u.id), label: u.name }))}
                onChange={(v) => { if (v) person.mutate({ target: n.target, userId: Number(v), on: true }); }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function NameField({ target, name, busy, onSave }: { target: string; name: string; busy: boolean; onSave: (name: string) => void }) {
  const [value, setValue] = useState(name);
  const changed = value.trim() !== name;
  return (
    <form className="flex min-w-0 flex-1 items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (changed) onSave(value.trim()); }}>
      <Input value={value} maxLength={80} onChange={(e) => setValue(e.target.value)} placeholder="Nome (ex.: Receção)" aria-label={`Nome do número ${target}`} className="h-8 min-w-0 max-w-xs text-xs" />
      {changed && <Button type="submit" size="sm" variant="outline" className="h-8" disabled={busy}>Guardar</Button>}
    </form>
  );
}
