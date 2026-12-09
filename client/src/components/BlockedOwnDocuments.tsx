/**
 * 41c (Jorge, 7 out 2026: "cada um tem de poder alterar as suas informações e
 * carregar os seus ficheiros"): com o acesso BLOQUEADO (ex.: documentos em
 * falta), a pessoa ainda carrega os SEUS documentos daqui — antes o bloqueio
 * fechava tudo e nunca se saía dele. O servidor só deixa a própria ficha.
 */
import { useState } from "react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { DOC_PICK_MAX_FILES, DOC_TOO_MANY_MESSAGE, docPartialFailureMessage, docTooLargeMessage, prepareDocFiles, sendDocGroups } from "@/lib/docUpload";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Loader2, Upload } from "lucide-react";

/** Os que o próprio carrega (o contrato, o termo e o seguro são do RH). */
const SELF_DOCS: Array<[string, string]> = [
  ["id_card", "Documento de identificação (CC / BI)"],
  ["residence_permit", "Título de residência"],
  ["driving_license", "Carta de condução"],
  ["nib_proof", "Comprovativo do IBAN"],
  ["address_proof", "Comprovativo de morada"],
  ["photo", "Fotografia"],
  ["other", "Outro"],
];
const LABEL = Object.fromEntries(SELF_DOCS) as Record<string, string>;

export function BlockedOwnDocuments() {
  const me = trpc.rh.me.useQuery(undefined, { retry: false });
  const employeeId: number | undefined = (me.data as any)?.employee?.id;
  const checklist = trpc.rh.documents.checklist.useQuery({ employeeId: employeeId ?? 0 }, { enabled: !!employeeId, retry: false });
  const [docType, setDocType] = useState("id_card");
  const upload = trpc.rh.documents.uploadBatch.useMutation();
  const [busy, setBusy] = useState(false);
  if (!employeeId) return null;
  // Jorge (7 out 2026): o que falta, o que já foi entregue (pendente de validação) e o que foi recusado (com motivo).
  const items = (checklist.data ?? []).filter((d: any) => LABEL[d.docType]) as Array<{ docType: string; present: boolean; state?: string; rejectedReason?: string | null }>;
  const missing = items.filter((d) => d.state === "missing" || (!d.state && !d.present)).map((d) => LABEL[d.docType]);
  const pending = items.filter((d) => d.state === "pending").map((d) => LABEL[d.docType]);
  const rejected = items.filter((d) => d.state === "rejected");
  const validated = new Set(items.filter((d) => d.state === "validated").map((d) => d.docType));

  // 8 dez 2026: fotos reduzidas, nada acima de ~3 MB e pedidos abaixo do limite
  // da Vercel (~4,5 MB) — antes dava "Unexpected token 'R'… is not valid JSON".
  const onFiles = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(ev.target.files ?? []);
    ev.target.value = "";
    if (!picked.length) return;
    // antes cortava em silêncio a partir do 11.º; agora diz (igual à ficha)
    if (picked.length > DOC_PICK_MAX_FILES) { toast.error(DOC_TOO_MANY_MESSAGE); return; }
    setBusy(true);
    try {
      const { files, tooLarge } = await prepareDocFiles(picked);
      if (tooLarge.length) { toast.error(docTooLargeMessage(tooLarge)); return; }
      const { sentNames, error } = await sendDocGroups(files, (group, skipAutofill) =>
        upload.mutateAsync({ employeeId, docType: docType as any, files: group, skipAutofill }));
      if (sentNames.length) checklist.refetch();
      if (error) { toast.error(docPartialFailureMessage(error, sentNames, "Não foi possível enviar o documento.")); return; }
      toast.success("Documento entregue — fica pendente de validação pelo RH.");
    } catch (e) {
      toast.error((e as Error)?.message || "Não foi possível enviar o documento.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2 border-t pt-3 text-left">
      <p className="text-sm font-medium">Carregar os teus documentos</p>
      {missing.length > 0 && <p className="text-xs text-muted-foreground">Faltam: {missing.join(", ")}.</p>}
      {pending.length > 0 && (
        <p className="text-xs text-amber-800 dark:text-amber-200">Enviado — pendente de validação: {pending.join(", ")}. Podes voltar a enviar enquanto o RH não valida.</p>
      )}
      {rejected.map((d) => (
        <p key={d.docType} className="text-xs text-red-700 dark:text-red-300">
          Recusado: {LABEL[d.docType]}{d.rejectedReason ? ` — ${d.rejectedReason}` : ""}. Envia de novo.
        </p>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <Select value={docType} onValueChange={setDocType}>
          <SelectTrigger className="h-9 w-56 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            {SELF_DOCS.map(([k, l]) => (
              <SelectItem key={k} value={k} disabled={k !== "other" && validated.has(k)}>
                {l}{k !== "other" && validated.has(k) ? " (validado)" : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <label className="cursor-pointer">
          <input type="file" multiple accept="image/*,application/pdf" className="hidden" onChange={onFiles} disabled={busy} />
          <Button type="button" size="sm" asChild disabled={busy}>
            <span>{busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Upload className="mr-1 h-4 w-4" />}{busy ? "A carregar…" : "Escolher ficheiro"}</span>
          </Button>
        </label>
      </div>
      <p className="text-[11px] text-muted-foreground">Fotografia ou PDF, até 3 MB cada (as fotos são reduzidas ao enviar). Fica "pendente de validação" até o RH ver; depois de validado já não se substitui daqui. O contrato e o termo de responsabilidade são carregados pelo RH.</p>
    </div>
  );
}
