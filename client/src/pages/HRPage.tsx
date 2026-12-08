import { useState, useRef, useEffect, useMemo } from "react";
import { can, roleRank, seesBeyondOwn, isNationalRole } from "@shared/access";
import { useSearch, useLocation } from 'wouter';
import { usePersistedState } from "@/hooks/usePersistedState";
import { useViewPref } from "@/hooks/useViewPref";
import { ViewToggle } from "@/components/ViewToggle";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { useAuth } from "@/_core/hooks/useAuth";
import { IdentityLinksSection } from "@/components/IdentityLinksSection";
import { EmployeeAccessAvailability } from '@/components/EmployeeAccessAvailability';
import { NoLinkedRecordNotice } from "@/components/OwnAccessNotice";
import { ComeBackCard, PersonStateBadge } from "@/components/ComeBackCard";
import { EmployeeAutoMail } from '@/components/EmployeeAutoMail';
import { readImageAsJpeg } from "@/components/ProfilePhotoPrompt";
import { formatIban, ibanError, maskIban, maskNif, sameIban } from "@shared/iban";
import { QueryErrorNote } from "@/components/QueryErrorNote";
import { retryTransient } from "@/lib/queryRetry";
import { trpc } from "@/lib/trpc";
import { DOC_PICK_MAX_FILES, DOC_TOO_MANY_MESSAGE, docPartialFailureMessage, docTooLargeMessage, prepareDocFiles, sendDocGroups } from "@/lib/docUpload";
import { fmtPTDateTime, fmtPTDate } from "@/lib/lisbonTime";
import { DeactivationDialog } from "@/components/DeactivationDialog";
import { deactivationReasonLabel } from "@shared/deactivationReasons";
import { DriveFilesPanel } from "@/components/google/DriveFilesPanel";
import { ImportFromSheetButton } from "@/components/google/DriveActions";
import { toCsv } from "@shared/csv";
import { useGlobalFilters } from "@/contexts/GlobalFiltersContext";
import { DocStatusBadge, LicenceBadge } from "@/components/rh/RhBadges";
import { LicencePanel } from "@/components/rh/LicencePanel";
import { RejectDocumentDialog } from "@/components/rh/RejectDocumentDialog";
import { EmployeeNotesPanel } from "@/components/rh/EmployeeNotesPanel";
import { PontoModeCard } from "@/components/rh/PontoModeCard";
import { DocsRequestBulkDialog, DocsRequestCard } from "@/components/rh/DocsRequestDialog";
import { ScheduleOverridesSection } from "@/components/rh/ScheduleOverridesSection";
import { licenceRelevant, LICENCE_STATUS_LABELS, LICENCE_STATUSES, type LicenceStatus } from "@shared/drivingLicence";
import { docsSummaryLabel, type DocsSummary as DocsSummaryView } from "@shared/employeeDocuments";

/**
 * Documentos pessoais deixaram de abrir pela URL pública: pede-se ao servidor
 * uma URL assinada e temporária, com a permissão da ficha (rh.documents.url).
 */
function useOpenEmployeeDoc() {
  const utils = trpc.useUtils();
  return async (docId: number) => {
    const w = window.open("", "_blank");
    try {
      const r = await utils.client.rh.documents.url.query({ id: docId });
      if (r?.url) { if (w) w.location.href = r.url; else window.open(r.url, "_blank"); }
      else { w?.close(); toast.error("Documento indisponível"); }
    } catch (e: any) { w?.close(); toast.error("Sem permissão ou documento indisponível", { description: String(e?.message ?? "").slice(0, 160) }); }
  };
}
function DocThumb({ docId, mimeType, label, onOpen }: { docId: number; mimeType: string | null; label: string; onOpen: () => void }) {
  const isImg = !!mimeType && mimeType.startsWith("image/");
  const { data } = trpc.rh.documents.url.useQuery({ id: docId }, { enabled: isImg, staleTime: 5 * 60_000 });
  if (isImg && data?.url) return <div className="aspect-[4/3] bg-cover bg-center cursor-pointer" style={{ backgroundImage: `url(${data.url})` }} onClick={onOpen} role="img" aria-label={label} />;
  return (
    <div className="aspect-[4/3] flex items-center justify-center cursor-pointer" onClick={onOpen} role="button" aria-label={`Abrir ${label}`}>
      <FileText className="w-10 h-10 text-muted-foreground" />
    </div>
  );
}
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { FeriasMapButton } from "@/components/ferias/FeriasBits";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { directoryInfoFor, useDirectoryLookup } from "@/hooks/useDirectoryLookup";
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { toast } from "sonner";
import CameraCapture, { type CaptureMeta } from "@/components/CameraCapture";
import { Progress } from "@/components/ui/progress";
import {
  Users, UserPlus, Search, FileText, Clock, Calendar,
  Upload, Trash2, Eye, ChevronLeft, Camera, MapPin,
  Euro, Building2, Phone, Mail, CreditCard, Shield,
  CheckCircle2, XCircle, AlertTriangle, Image, FolderOpen, Plus, Pencil, Save, X,
  Download, Wallet, Banknote, ChevronRight, ArrowUpDown, MoreVertical, BarChart3, NotebookPen, Plane, CalendarCheck, CalendarOff
} from "lucide-react";
import { Textarea } from "@/components/ui/textarea";
import { TERMINAL_STATUS_LABELS, lisbonClock, terminalStatusLabel } from "@shared/pontoTerminal";
import { TerminalShiftSessions, sessionsInShift, useTerminalRh } from "@/components/terminal/TerminalRhSessions";
import { ContactActions } from "@/components/ContactActions";
import { Switch } from "@/components/ui/switch";
import RhDashboardPage from "./RhDashboardPage";
import ScheduleReviewPage from "./ScheduleReviewPage";
import { canonicalHhmm, scheduleDayToSave } from "@shared/scheduleReview";
import { workRowOn } from "@shared/workSchedule";
import UsersPage from "./UsersPage";
import { beginPdaSessionEnd } from "@/lib/pdaSessionEnd";
import { checkoutSummaryLines } from "@shared/pdaSession";

// ─── TYPES ────────────────────────────────────────────────────────────────────
type Position =
  | "director" | "supervisor" | "team_leader" | "backoffice"
  | "frontoffice" | "senior_driver" | "driver" | "extra";

type ContractType = "permanent" | "fixed_term" | "extra" | "partner_company";

type DocType =
  | "id_card" | "residence_permit" | "driving_license" | "nib_proof"
  | "address_proof" | "contract" | "extra_contract" | "contract_annex"
  | "responsibility_term" | "work_accident_insurance" | "photo" | "other";

const POSITION_LABELS: Record<Position, string> = {
  director: "Director",
  supervisor: "Supervisor",
  team_leader: "Team Leader",
  backoffice: "Backoffice",
  frontoffice: "Frontoffice",
  senior_driver: "Condutor Sénior",
  driver: "Condutor",
  extra: "Extra",
};

const CONTRACT_LABELS: Record<ContractType, string> = {
  permanent: "Permanente",
  fixed_term: "Termo Certo",
  extra: "Extra",
  // Plano 63 (passo 11): parceiro-empresa — fora do mapa de férias e da folha (salário só para os custos)
  partner_company: "Parceiro (empresa)",
};

const DOC_LABELS: Record<DocType, string> = {
  id_card: "Bilhete de Identidade",
  residence_permit: "Título de Residência",
  driving_license: "Carta de Condução",
  nib_proof: "Comprovativo NIB",
  address_proof: "Comprovativo de Morada",
  contract: "Contrato de Trabalho",
  extra_contract: "Contrato Extra",
  contract_annex: "Anexo de Contrato",
  responsibility_term: "Termo de Responsabilidade",
  work_accident_insurance: "Seguro de Acidentes de Trabalho",
  photo: "Fotografia",
  other: "Outro",
};

const MANDATORY_DOC_TYPES: DocType[] = [
  "photo", "id_card", "driving_license", "nib_proof",
  "address_proof", "contract", "responsibility_term",
];

const LEVEL_LABEL: Record<string, string> = {
  group: "Grupo", city: "Cidade", brand: "Marca", project: "Projeto",
};
const LEVEL_COLOR: Record<string, string> = {
  group: "bg-violet-100 text-violet-700 border-violet-200",
  city: "bg-blue-100 text-blue-700 border-blue-200",
  brand: "bg-emerald-100 text-emerald-700 border-emerald-200",
  project: "bg-amber-100 text-amber-700 border-amber-200",
};

function sortProjectsHierarchical<T extends { id: number; name: string; parentId?: number | null; level?: string | null }>(
  list: T[],
): Array<T & { __depth: number }> {
  const byParent = new Map<number | null, T[]>();
  for (const p of list) {
    const key = p.parentId ?? null;
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key)!.push(p);
  }
  for (const arr of byParent.values()) arr.sort((a, b) => a.name.localeCompare(b.name, "pt"));
  const out: Array<T & { __depth: number }> = [];
  function walk(parentId: number | null, depth: number) {
    const children = byParent.get(parentId) ?? [];
    for (const c of children) {
      out.push({ ...c, __depth: depth });
      walk(c.id, depth + 1);
    }
  }
  walk(null, 0);
  const seen = new Set(out.map((p) => p.id));
  for (const p of list) if (!seen.has(p.id)) out.push({ ...p, __depth: 0 });
  return out;
}

const POSITION_COLORS: Record<Position, string> = {
  director: "bg-purple-100 text-purple-800",
  supervisor: "bg-blue-100 text-blue-800",
  team_leader: "bg-indigo-100 text-indigo-800",
  backoffice: "bg-cyan-100 text-cyan-800",
  frontoffice: "bg-teal-100 text-teal-800",
  senior_driver: "bg-green-100 text-green-800",
  driver: "bg-emerald-100 text-emerald-800",
  extra: "bg-amber-100 text-amber-800",
};

// ─── STATS BAR ────────────────────────────────────────────────────────────────
// Plano 64 (D1/D2): as fichas que a lista mostra (a cidade/marca do topo, como a
// lista), contadas pela regra única (funcionários / extras = posto ou contrato /
// parceiros-empresa) e as horas do mês pela regra do ponto (a da ficha → Ponto e
// da folha: turnos pelo dia em que começam, sem suspeitos nem rejeitados).
function HRStatsBar() {
  const { projectId } = useGlobalFilters();
  const q = trpc.rh.stats.useQuery(projectId !== undefined ? { projectId } : {}, { retry: retryTransient });
  const stats = q.data;
  if (q.error) {
    return (
      <div className="mb-6">
        <QueryErrorNote error={q.error} onRetry={() => q.refetch()} retrying={q.isFetching} what="os números do RH" />
      </div>
    );
  }
  if (!stats) return null;
  const fmtH = (h: number) => `${h.toFixed(1).replace(".", ",")}h`;
  const items = [
    { label: "Total Ativos", value: String(stats.totalActive), hint: stats.partners > 0 ? `${stats.partners} parceiros-empresa` : null, icon: Users, color: "text-blue-600" },
    { label: "Funcionários", value: String(stats.staff), hint: "sem termo e a termo", icon: Shield, color: "text-green-600" },
    { label: "Extras", value: String(stats.extras), hint: "posto ou contrato extra", icon: Clock, color: "text-amber-600" },
    {
      label: "Horas este Mês",
      value: stats.monthlyHours != null ? fmtH(stats.monthlyHours) : "—",
      hint: stats.monthlyHours == null
        ? `Leitura falhou — não é 0${stats.monthlyHoursError ? ` (${stats.monthlyHoursError})` : ""}`
        : stats.monthlySuspiciousHours ? `suspeitas: ${fmtH(stats.monthlySuspiciousHours)} (à parte)` : null,
      icon: Calendar, color: "text-purple-600",
    },
  ];
  return (
    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
      {items.map((s) => (
        <Card key={s.label}>
          <CardContent className="p-4 flex items-center gap-3">
            <s.icon className={`w-8 h-8 ${s.color}`} />
            <div className="min-w-0">
              <p className="text-2xl font-bold tabular-nums">{s.value}</p>
              <p className="text-xs text-muted-foreground">{s.label}</p>
              {s.hint && <p className="text-[11px] text-muted-foreground truncate" title={s.hint}>{s.hint}</p>}
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

// ─── CREATE EMPLOYEE DIALOG ───────────────────────────────────────────────────
// Normaliza para "Primeiro Último" — útil para casar com a API Multipark
function multiparkNameOf(full: string): string {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "";
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[parts.length - 1]}`;
}

/** 41c: postos que o supervisor dá (abaixo dele) — o servidor confirma. */
const SUPERVISOR_POSITIONS: Position[] = ["team_leader", "senior_driver", "driver", "extra"];

function CreateEmployeeDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const utils = trpc.useUtils();
  const { user: me } = useAuth();
  // 41c: o supervisor cria fichas na sua cidade, sem salário/subsídio nem conta escolhida à mão (admin+ faz tudo).
  const isAdminCreate = roleRank(me?.role ?? "") >= roleRank("admin");
  const { data: allUsers = [] } = trpc.users.list.useQuery(undefined, { enabled: isAdminCreate });
  const { data: projectsList = [] } = trpc.projects.list.useQuery();
  const [form, setForm] = useState({
    fullName: "", email: "", multiparkAgentName: "",
    phone: "", personalEmail: "", personalPhone: "", nif: "", nib: "",
    address: "", birthDate: "", nationality: "Portuguesa",
    position: "driver" as Position,
    extraLevel: 1,
    department: "",
    projectId: null as number | null,
    contractType: "permanent" as ContractType,
    contractStart: "", contractEnd: "",
    monthlySalary: "",
    mealAllowancePerDay: "",
    userId: null as number | null,
  });
  const [confirmStep, setConfirmStep] = useState(false);

  const create = trpc.rh.create.useMutation({
    onSuccess: () => {
      utils.rh.list.invalidate();
      utils.rh.stats.invalidate();
      toast.success("Colaborador criado com sucesso!");
      onClose();
      setConfirmStep(false);
      setForm({
        fullName: "", email: "", multiparkAgentName: "",
        phone: "", personalEmail: "", personalPhone: "", nif: "", nib: "",
        address: "", birthDate: "", nationality: "Portuguesa",
        position: "driver", extraLevel: 1, department: "",
        projectId: null,
        contractType: "permanent", contractStart: "", contractEnd: "",
        monthlySalary: "", mealAllowancePerDay: "", userId: null,
      });
    },
    onError: (e) => toast.error(e.message),
  });

  const set = (k: string, v: string | number | null) => setForm(f => {
    const next = { ...f, [k]: v };
    // Auto-preenche o nome Multipark com a normalização sempre que o nome muda
    if (k === "fullName" && typeof v === "string") {
      next.multiparkAgentName = multiparkNameOf(v);
    }
    return next;
  });

  const canSubmit = !!form.fullName && !!form.email && form.projectId != null;

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) setConfirmStep(false); onClose(); }}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {confirmStep ? "Confirmar nome Multipark" : "Novo Colaborador"}
          </DialogTitle>
        </DialogHeader>

        {confirmStep ? (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Confirma que este é o nome exacto que o colaborador tem na <strong>aplicação Multipark</strong>.
              É por aqui que as reservas operadas por ele serão atribuídas.
            </p>
            <div className="rounded border bg-muted/30 p-4">
              <p className="text-xs text-muted-foreground">Nome Multipark</p>
              <Input
                value={form.multiparkAgentName}
                onChange={e => setForm(f => ({ ...f, multiparkAgentName: e.target.value }))}
                className="mt-1 font-medium"
              />
              <p className="text-xs text-muted-foreground mt-2">
                Sugerido a partir do nome completo: <strong>{multiparkNameOf(form.fullName)}</strong>. Se não souberes, deixa vazio — a ligação automática encontra o agente.
              </p>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirmStep(false)}>Voltar</Button>
              <Button
                disabled={create.isPending}
                onClick={() => create.mutate({
                  fullName: form.fullName,
                  email: form.email,
                  multiparkAgentName: form.multiparkAgentName.trim() || undefined,
                  phone: form.phone || undefined,
                  personalEmail: form.position !== "extra" ? form.personalEmail || undefined : undefined,
                  personalPhone: form.position !== "extra" ? form.personalPhone || undefined : undefined,
                  nif: form.nif || undefined,
                  nib: form.nib || undefined,
                  address: form.address || undefined,
                  birthDate: form.birthDate || undefined,
                  nationality: form.nationality || undefined,
                  position: form.position,
                  extraLevel: form.position === "extra" ? form.extraLevel : undefined,
                  department: form.department || undefined,
                  projectId: form.projectId!,
                  contractType: form.contractType,
                  contractStart: form.contractStart || undefined,
                  contractEnd: form.contractType === "fixed_term" ? form.contractEnd || undefined : undefined,
                  monthlySalary: isAdminCreate ? form.monthlySalary || undefined : undefined,
                  mealAllowancePerDay: isAdminCreate ? form.mealAllowancePerDay || undefined : undefined,
                  userId: isAdminCreate ? form.userId ?? undefined : undefined,
                })}
              >
                {create.isPending ? "A criar..." : "Confirmar e criar"}
              </Button>
            </DialogFooter>
          </div>
        ) : (
        <>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <Label>Nome Completo *</Label>
            <Input value={form.fullName} onChange={e => set("fullName", e.target.value)} placeholder="Nome completo" />
          </div>
          <div>
            <Label>Email * <span className="text-xs text-muted-foreground">{form.position === "extra" ? "(login Google)" : "(trabalho — login e Multipark)"}</span></Label>
            <Input type="email" value={form.email} onChange={e => set("email", e.target.value)} placeholder={form.position === "extra" ? "email@gmail.com" : "nome@multipark.pt"} />
          </div>
          <div>
            <Label>Telefone{form.position !== "extra" && <span className="text-xs text-muted-foreground"> (trabalho)</span>}</Label>
            <Input value={form.phone} onChange={e => set("phone", e.target.value)} placeholder="+351 9XX XXX XXX" />
          </div>
          {form.position !== "extra" && (
            <>
              <div>
                <Label>Email pessoal <span className="text-xs text-muted-foreground">(só para contacto)</span></Label>
                <Input type="email" value={form.personalEmail} onChange={e => set("personalEmail", e.target.value)} placeholder="nome@gmail.com" />
              </div>
              <div>
                <Label>Telefone pessoal <span className="text-xs text-muted-foreground">(só para contacto)</span></Label>
                <Input value={form.personalPhone} onChange={e => set("personalPhone", e.target.value)} placeholder="+351 9XX XXX XXX" />
              </div>
            </>
          )}
          <div>
            <Label>NIF</Label>
            <Input value={form.nif} onChange={e => set("nif", e.target.value)} placeholder="123456789" />
          </div>
          <div>
            <Label>NIB / IBAN</Label>
            <Input value={form.nib} onChange={e => set("nib", e.target.value)} placeholder="PT50..." />
          </div>
          <div>
            <Label>Data de Nascimento</Label>
            <Input type="date" value={form.birthDate} onChange={e => set("birthDate", e.target.value)} />
          </div>
          <div>
            <Label>Nacionalidade</Label>
            <Input value={form.nationality} onChange={e => set("nationality", e.target.value)} />
          </div>
          <div className="sm:col-span-2">
            <Label>Morada</Label>
            <Input value={form.address} onChange={e => set("address", e.target.value)} placeholder="Rua, nº, cidade" />
          </div>
          <div>
            <Label>Posto *</Label>
            <Select value={form.position} onValueChange={v => set("position", v)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {(Object.entries(POSITION_LABELS) as [Position, string][]).filter(([k]) => isAdminCreate || SUPERVISOR_POSITIONS.includes(k)).map(([k, v]) => (
                  <SelectItem key={k} value={k}>{v}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {form.position === "extra" && (
            <div>
              <Label>Nível Extra</Label>
              <Select value={String(form.extraLevel)} onValueChange={v => set("extraLevel", parseInt(v))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="1">Júnior (€4,50/h)</SelectItem>
                  <SelectItem value="2">Sénior (€5,00/h)</SelectItem>
                  <SelectItem value="3">Terminal (€5,50/h)</SelectItem>
                  <SelectItem value="4">Master (€6,00/h)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="sm:col-span-2">
            <Label>Centro de Custos *</Label>
            <Select
              value={form.projectId ? String(form.projectId) : ""}
              onValueChange={v => setForm(f => ({ ...f, projectId: parseInt(v) }))}
            >
              <SelectTrigger className={!form.projectId ? "border-amber-400" : undefined}>
                <SelectValue placeholder="Escolher centro de custos..." />
              </SelectTrigger>
              <SelectContent>
                {sortProjectsHierarchical(projectsList as any[]).map((p: any) => (
                  <SelectItem key={p.id} value={String(p.id)}>
                    <span style={{ paddingLeft: `${p.__depth * 12}px` }} className="inline-flex items-center gap-2">
                      <Badge variant="outline" className={`text-[11px] ${LEVEL_COLOR[p.level ?? "project"] ?? ""}`}>
                        {LEVEL_LABEL[p.level ?? "project"] ?? p.level}
                      </Badge>
                      {p.name}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Departamento</Label>
            <Input value={form.department} onChange={e => set("department", e.target.value)} placeholder="Ex: Lisboa" />
          </div>
          <div>
            <Label>Tipo de Contrato</Label>
            <Select value={form.contractType} onValueChange={v => set("contractType", v)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {(Object.entries(CONTRACT_LABELS) as [ContractType, string][]).map(([k, v]) => (
                  <SelectItem key={k} value={k}>{v}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Início do Contrato</Label>
            <Input type="date" value={form.contractStart} onChange={e => set("contractStart", e.target.value)} />
          </div>
          {form.contractType === "fixed_term" && (
            <div>
              <Label>Fim do Contrato</Label>
              <Input type="date" value={form.contractEnd} onChange={e => set("contractEnd", e.target.value)} />
            </div>
          )}
          {form.position !== "extra" && isAdminCreate && (
            <>
              <div>
                <Label>Salário Mensal (€)</Label>
                <Input type="number" value={form.monthlySalary} onChange={e => set("monthlySalary", e.target.value)} placeholder="1200.00" />
              </div>
              <div>
                <Label>Sub. Alimentação (€/dia)</Label>
                <Input type="number" value={form.mealAllowancePerDay} onChange={e => set("mealAllowancePerDay", e.target.value)} placeholder="6.00" />
              </div>
            </>
          )}
          {isAdminCreate && <div className="sm:col-span-2">
            <Label>Utilizador Associado</Label>
            <Select value={form.userId ? String(form.userId) : "none"} onValueChange={v => setForm(f => ({ ...f, userId: v === "none" ? null : parseInt(v) }))}>
              <SelectTrigger><SelectValue placeholder="Nenhum" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Nenhum</SelectItem>
                {allUsers.map((u: any) => (
                  <SelectItem key={u.id} value={String(u.id)}>{u.name ?? u.email} ({u.email})</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground mt-1">Liga este colaborador a um utilizador da plataforma (para picar ponto, etc.)</p>
          </div>}
        </div>
        <DialogFooter className="mt-4">
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button
            onClick={() => setConfirmStep(true)}
            disabled={!canSubmit || create.isPending}
          >
            Continuar
          </Button>
        </DialogFooter>
        </>)}
      </DialogContent>
    </Dialog>
  );
}

// ─── DOCUMENT UPLOAD (MULTI-FILE + CHECKLIST) ───────────────────────────────
// `access` vem de rh.byId: quem pode mexer nos dados pessoais carrega
// documentos; apagar é admin (ficha não protegida) ou quem carregou o ficheiro.
type EmployeeAccess = { isOwn: boolean; canEditPersonal: boolean; canEditContract: boolean; canManage?: boolean; canViewSensitive: boolean; canViewDocuments: boolean; isRh?: boolean; canChangeIban?: boolean; canApproveIban?: boolean; canValidateDocuments?: boolean; canViewNotes?: boolean };
const NO_ACCESS: EmployeeAccess = { isOwn: false, canEditPersonal: false, canEditContract: false, canManage: false, canViewSensitive: false, canViewDocuments: false, isRh: false, canChangeIban: false, canApproveIban: false, canValidateDocuments: false, canViewNotes: false };

/** Carta da ficha (rh.byId): estado + data de emissão + validação do RH. */
type LicenceInfo = { status: LicenceStatus | null; issuedAt: string | null; validatedAt: string | null };

function DocumentsTab({ employeeId, access, licence, extraName }: { employeeId: number; access: EmployeeAccess; licence?: LicenceInfo; /** Ficha de um extra: nome (para o pedido de documentos em falta). */ extraName?: string | null }) {
  const utils = trpc.useUtils();
  const { user } = useAuth();
  const canUpload = access.canEditPersonal;
  const canValidate = !!access.canValidateDocuments;
  // 41c: na própria ficha cada um carrega os SEUS documentos; contrato, anexos, termo e seguro são do RH (o servidor confirma).
  const SELF_TYPES: DocType[] = ["id_card", "residence_permit", "driving_license", "nib_proof", "address_proof", "photo", "other"];
  const openDoc = useOpenEmployeeDoc();
  const { data: docs = [] } = trpc.rh.documents.list.useQuery({ employeeId }, { enabled: access.canViewDocuments });
  const { data: checklist = [] } = trpc.rh.documents.checklist.useQuery({ employeeId }, { enabled: access.canViewDocuments });
  const [uploading, setUploading] = useState(false);
  const [uploadingCategory, setUploadingCategory] = useState<DocType | null>(null);
  const [expandedCategory, setExpandedCategory] = useState<DocType | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<{ id: number; label: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const activeDocTypeRef = useRef<DocType>("id_card");
  // Jorge (7 out 2026): depois de VALIDADO só o RH substitui ("Outros" não tranca). O servidor confirma.
  const lockedType = (t: DocType) => !canValidate && t !== "other" && docs.some((d: any) => d.docType === t && d.status === "validated");
  const canUploadType = (t: DocType) => canUpload && (!access.isOwn || access.canEditContract || SELF_TYPES.includes(t)) && !lockedType(t);
  // Retirar (= arquivar): o RH sempre; quem carregou, enquanto não está validado.
  const canDeleteDoc = (d: { uploadedById: number | null | undefined; status?: string | null }) =>
    access.canEditContract || canValidate || (d.status !== "validated" && access.canEditPersonal && d.uploadedById != null && d.uploadedById === user?.id);
  const refreshDocs = () => {
    utils.rh.documents.list.invalidate({ employeeId });
    utils.rh.documents.checklist.invalidate({ employeeId });
    utils.rh.documents.allStatus.invalidate();
    utils.rh.byId.invalidate({ id: employeeId });
  };

  // 8 dez 2026: os avisos saem do handleMultiFile — uma escolha pode ir em mais do que um pedido.
  const uploadBatch = trpc.rh.documents.uploadBatch.useMutation();

  const del = trpc.rh.documents.delete.useMutation({
    onSuccess: () => { refreshDocs(); toast.success("Documento retirado (fica arquivado)."); },
    onError: (e) => toast.error(e.message),
  });
  const validateDoc = trpc.rh.documents.validate.useMutation({
    onSuccess: () => { refreshDocs(); toast.success("Documento validado."); },
    onError: (e) => toast.error(e.message),
  });

  // 8 dez 2026: fotos reduzidas, nada acima de ~3 MB e pedidos abaixo do limite
  // da Vercel (~4,5 MB) — antes um lote grande dava "Unexpected token 'R'…".
  const handleMultiFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    if (fileRef.current) fileRef.current.value = "";
    if (picked.length === 0) return;
    if (picked.length > DOC_PICK_MAX_FILES) { toast.error(DOC_TOO_MANY_MESSAGE); return; }
    const docType = activeDocTypeRef.current;
    setUploading(true);
    setUploadingCategory(docType);
    try {
      const { files, tooLarge } = await prepareDocFiles(picked);
      if (tooLarge.length) { toast.error(docTooLargeMessage(tooLarge)); return; }
      const { results, sentNames, error } = await sendDocGroups(files, (group, skipAutofill) =>
        uploadBatch.mutateAsync({ employeeId, docType, files: group, skipAutofill }));
      if (sentNames.length) refreshDocs();
      if (error) { toast.error(docPartialFailureMessage(error, sentNames, "Não foi possível carregar os documentos.")); return; }
      const filled = results.flatMap((r) => ((r as any)?.autofill?.filled as string[] | undefined) ?? []);
      const pending = results.some((r) => (r as any)?.status === "pending");
      const head = pending ? "Documentos entregues — ficam pendentes de validação pelo RH" : "Documentos carregados";
      if (filled.length) {
        utils.rh.invalidate();
        toast.success(`${head} — a IA preencheu: ${[...new Set(filled)].join(", ")}.`);
      } else {
        toast.success(`${head}.`);
      }
    } catch (err) {
      toast.error((err as Error)?.message || "Não foi possível carregar os documentos.");
    } finally {
      setUploading(false);
      setUploadingCategory(null);
    }
  };

  const triggerUpload = (docType: DocType) => {
    activeDocTypeRef.current = docType;
    fileRef.current?.click();
  };

  // Group docs by category
  type DocItem = (typeof docs)[number];
  const docsByType = useMemo(() => {
    const map = new Map<string, DocItem[]>();
    for (const d of docs) {
      if (!map.has(d.docType)) map.set(d.docType, []);
      map.get(d.docType)!.push(d);
    }
    return map;
  }, [docs]);

  const completedCount = checklist.filter(c => c.present).length;
  const totalMandatory = checklist.length;
  const progressPct = totalMandatory > 0 ? Math.round((completedCount / totalMandatory) * 100) : 0;

  const isImage = (mime?: string | null) => mime?.startsWith("image/");

  if (!access.canViewDocuments) {
    return <p role="status" className="text-sm text-muted-foreground border rounded-md px-3 py-3 bg-muted/40">Sem permissão para ver os documentos desta ficha — só o próprio, quem gere o seu centro de custos, o backoffice e os RH.</p>;
  }

  const pendingDocs = docs.filter((d: any) => d.status === "pending").length;

  return (
    <div className="space-y-5">
      <input ref={fileRef} type="file" className="hidden" accept="image/*,.pdf" multiple onChange={handleMultiFile} />

      {/* Jorge (7 out 2026): carta de condução — estado e validação pelo RH */}
      {licence && (
        <LicencePanel employeeId={employeeId} issuedAt={licence.issuedAt} validatedAt={licence.validatedAt} licence={licence.status} canValidate={canValidate} />
      )}

      {canValidate && pendingDocs > 0 && (
        <p role="status" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
          {pendingDocs} documento{pendingDocs > 1 ? "s" : ""} por validar — abre a categoria e carrega em "Validar" ou "Recusar".
        </p>
      )}

      {/* Pauta do Rafael (7 out 2026): pedir ao extra os documentos em falta (WhatsApp/email) */}
      {canValidate && extraName && !access.isOwn && (
        <DocsRequestCard employeeId={employeeId} name={extraName} missingCount={totalMandatory - completedCount} />
      )}

      {/* Checklist de documentos obrigatórios */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <CardTitle className="text-sm flex items-center gap-2">
              <Shield className="w-4 h-4" /> Checklist de Documentos Obrigatórios
            </CardTitle>
            <Badge variant={completedCount === totalMandatory ? "default" : "secondary"} className={completedCount === totalMandatory ? "bg-green-100 text-green-700" : ""}>
              {completedCount}/{totalMandatory}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <Progress value={progressPct} className="h-2" />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {checklist.map((item: any) => (
              <div
                key={item.docType}
                className={`flex items-center justify-between gap-2 p-2.5 rounded-lg border transition-colors ${
                  item.state === "validated" ? "border-green-200 bg-green-50/50 dark:border-green-900 dark:bg-green-950/20"
                    : item.state === "pending" ? "border-amber-200 bg-amber-50/50 dark:border-amber-900 dark:bg-amber-950/20"
                    : "border-orange-200 bg-orange-50/50 dark:border-orange-900 dark:bg-orange-950/20"
                }`}
              >
                <div className="flex min-w-0 items-center gap-2">
                  {item.state === "validated" ? (
                    <CheckCircle2 className="w-4 h-4 text-green-600 shrink-0" />
                  ) : item.state === "pending" ? (
                    <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                  ) : (
                    <XCircle className="w-4 h-4 text-orange-500 shrink-0" />
                  )}
                  <span className="text-sm truncate">{DOC_LABELS[item.docType as DocType]}</span>
                  {(item.state === "pending" || item.state === "rejected") && <DocStatusBadge status={item.state} reason={item.rejectedReason} />}
                </div>
                {!item.present && canUploadType(item.docType as DocType) && (
                  <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => triggerUpload(item.docType as DocType)}>
                    <Plus className="w-3 h-3 mr-1" /> Carregar
                  </Button>
                )}
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Galeria por categoria */}
      <div className="space-y-3">
        <h3 className="text-sm font-medium flex items-center gap-2"><FolderOpen className="w-4 h-4" /> Documentos por Categoria</h3>
        {(Object.entries(DOC_LABELS) as [DocType, string][]).map(([type, label]) => {
          const typeDocs = docsByType.get(type) || [];
          const isExpanded = expandedCategory === type;
          const isMandatory = MANDATORY_DOC_TYPES.includes(type);
          const hasFiles = typeDocs.length > 0;
          const typePending = typeDocs.filter((d: any) => d.status === "pending").length;

          return (
            <Card key={type} className={`overflow-hidden ${!hasFiles && !isMandatory ? "opacity-60" : ""}`}>
              <div
                className="flex items-center justify-between p-3 cursor-pointer hover:bg-muted/50 transition-colors"
                onClick={() => setExpandedCategory(isExpanded ? null : type)}
              >
                <div className="flex items-center gap-2">
                  <FolderOpen className={`w-4 h-4 ${hasFiles ? "text-primary" : "text-muted-foreground"}`} />
                  <span className="text-sm font-medium">{label}</span>
                  {isMandatory && <Badge variant="outline" className="text-[11px] h-4 px-1">Obrigatório</Badge>}
                  {hasFiles && <Badge variant="secondary" className="text-[11px] h-4 px-1.5">{typeDocs.length}</Badge>}
                  {typePending > 0 && <Badge variant="outline" className="h-4 px-1.5 text-[11px] border-amber-300 text-amber-800 dark:text-amber-200">{typePending} por validar</Badge>}
                </div>
                <div className="flex items-center gap-2">
                  {uploading && uploadingCategory === type ? (
                    <div className="animate-spin w-4 h-4 border-2 border-primary border-t-transparent rounded-full" />
                  ) : canUploadType(type) ? (
                    <Button size="sm" variant="ghost" className="h-7" onClick={(e) => { e.stopPropagation(); triggerUpload(type); }}>
                      <Upload className="w-3 h-3 mr-1" /> Carregar
                    </Button>
                  ) : lockedType(type) && canUpload ? (
                    <span className="text-[11px] text-muted-foreground" title="Depois de validado, só o RH substitui este documento">Validado — só o RH substitui</span>
                  ) : null}
                </div>
              </div>

              {isExpanded && (
                <div className="border-t px-3 pb-3">
                  {typeDocs.length === 0 ? (
                    <div className="text-center py-6 text-muted-foreground">
                      <FileText className="w-8 h-8 mx-auto mb-2 opacity-30" />
                      <p className="text-xs">Sem documentos nesta categoria</p>
                      {canUploadType(type) && (
                        <Button size="sm" variant="outline" className="mt-2" onClick={() => triggerUpload(type)}>
                          <Upload className="w-3 h-3 mr-1" /> Carregar ficheiros
                        </Button>
                      )}
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 pt-3">
                      {typeDocs.map((doc) => (
                        <div key={doc.id} className="group relative border rounded-lg overflow-hidden bg-muted/30">
                          {/* Preview — via URL assinada (permissão da ficha) */}
                          <DocThumb docId={doc.id} mimeType={doc.mimeType} label={doc.label || doc.fileKey?.split("/").pop() || "documento"} onOpen={() => openDoc(doc.id)} />
                          {/* Info + estado (Jorge, 7 out 2026) */}
                          <div className="p-2 space-y-1">
                            <p className="text-xs font-medium truncate">{doc.label || doc.fileKey?.split("/").pop()}</p>
                            <p className="text-[11px] text-muted-foreground">{fmtPTDate(doc.createdAt)}</p>
                            <DocStatusBadge status={(doc as any).status} reason={(doc as any).rejectedReason} />
                            {(doc as any).status === "rejected" && (doc as any).rejectedReason && (
                              <p className="text-[11px] text-red-700 dark:text-red-300 line-clamp-3 break-words">Motivo: {(doc as any).rejectedReason}</p>
                            )}
                            {canValidate && (doc as any).status !== "validated" && (
                              <div className="flex gap-1 pt-0.5">
                                <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={validateDoc.isPending} onClick={() => validateDoc.mutate({ id: doc.id })}>
                                  <CheckCircle2 className="w-3 h-3 mr-1" /> Validar
                                </Button>
                                {(doc as any).status === "pending" && (
                                  <Button size="sm" variant="ghost" className="h-6 px-2 text-[11px] text-destructive" onClick={() => setRejecting({ id: doc.id, label: doc.label || DOC_LABELS[type] })}>
                                    Recusar
                                  </Button>
                                )}
                              </div>
                            )}
                            {canValidate && (doc as any).status === "validated" && (
                              <Button size="sm" variant="ghost" className="h-6 px-2 text-[11px] text-muted-foreground" onClick={() => setRejecting({ id: doc.id, label: doc.label || DOC_LABELS[type] })}>
                                Recusar
                              </Button>
                            )}
                          </div>
                          {/* Actions overlay */}
                          <div className="absolute top-1 right-1 flex gap-1 opacity-60 group-hover:opacity-100 transition-opacity">
                            <Button size="icon" variant="secondary" className="w-6 h-6" aria-label="Abrir documento" onClick={() => openDoc(doc.id)}>
                              <Eye className="w-3 h-3" />
                            </Button>
                            {canDeleteDoc(doc as any) && (
                              <Button size="icon" variant="secondary" className="w-6 h-6 text-destructive" aria-label="Retirar documento (arquivar)" title="Retirar (fica arquivado)"
                                onClick={() => { if (confirm("Retirar este documento? Fica arquivado (não se apaga).")) del.mutate({ id: doc.id }); }}>
                                <Trash2 className="w-3 h-3" />
                              </Button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </Card>
          );
        })}
      </div>

      {/* Google Drive: ficheiros ligados, documentos gerados dos modelos (contratos, declarações) */}
      <DriveFilesPanel entityType="employee" entityId={employeeId} title="Modelos e ligações do Google Drive (os documentos do RH ficam só na app)" />

      {/* Image preview dialog */}
      {previewUrl && (
        <Dialog open onOpenChange={() => setPreviewUrl(null)}>
          <DialogContent className="sm:max-w-3xl p-2">
            <img src={previewUrl} alt="Preview" className="w-full h-auto rounded" />
          </DialogContent>
        </Dialog>
      )}
      {rejecting && <RejectDocumentDialog doc={rejecting} onClose={() => setRejecting(null)} onDone={refreshDocs} />}
    </div>
  );
}

// ─── CAMERA CAPTURE COMPONENT ─────────────────────────────────────────────────
// (extraído para componente partilhado — também usado no atalho de ponto do avatar)

// ─── TIME RECORDS TAB ─────────────────────────────────────────────────────────
/** Etiqueta do terminal (aeroporto) num registo de ponto ("partial" leva a hora: "Terminal até 14:32 (última recolha/entrega)"). */
function TerminalBadge({ status, until }: { status: string | null | undefined; until?: string | null }) {
  if (!status || !(status in TERMINAL_STATUS_LABELS)) return null;
  const label = terminalStatusLabel(status, until);
  const cls = status === "pending"
    ? "bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950 dark:text-amber-200"
    : status === "rejected"
      ? "bg-muted text-muted-foreground border-border line-through"
      : "bg-sky-100 text-sky-800 border-sky-300 dark:bg-sky-950 dark:text-sky-200";
  return (
    <span className={`ml-2 inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded border ${cls}`}>
      <Plane className="w-3 h-3" />{label}{status === "pending" ? " — não paga terminal" : ""}
    </span>
  );
}

function TimeRecordsTab({ employeeId, canManage = false, isExtra = false }: { employeeId: number; canManage?: boolean; isExtra?: boolean }) {
  const utils = trpc.useUtils();
  // Terminal no ponto (aeroporto): só com o interruptor ligado. O método antigo
  // (histórico, troços nas saídas) só nos extras; o terminal pelo perfil (plano
  // 56 B2) mostra os troços de cada turno a quem os tiver (extras, condutores, TL).
  const terminalQ = trpc.rh.timeRecords.terminalEnabled.useQuery(undefined, { staleTime: 60_000 });
  const terminalOn = !!terminalQ.data?.enabled && isExtra;
  const terminalRh = useTerminalRh(employeeId, !!terminalQ.data?.enabled);
  const [terminalEdit, setTerminalEdit] = useState<{ id: number; terminal: boolean } | null>(null);
  const [terminalNote, setTerminalNote] = useState("");
  const setTerminal = trpc.rh.timeRecords.setTerminal.useMutation({
    onSuccess: (_d, v) => {
      utils.rh.timeRecords.list.invalidate();
      utils.rh.timeRecords.monthlyHours.invalidate();
      toast.success(v.terminal ? "Troço marcado como terminal" : "Terminal desmarcado");
      setTerminalEdit(null); setTerminalNote("");
    },
    onError: (e) => toast.error(e.message),
  });
  // Ponto por MÊS (escolhe-se o mês): todas as picagens do mês e as horas pela
  // regra da folha. Antes viam-se só as 30 últimas picagens e o total do mês
  // corrente — um mês passado não dava para conferir.
  const now = new Date();
  const [ym, setYm] = useState({ year: now.getFullYear(), month: now.getMonth() + 1 });
  const { year, month } = ym;
  const isCurrentMonth = year === now.getFullYear() && month === now.getMonth() + 1;
  const shiftMonth = (delta: number) => setYm(({ year: y, month: m }) => {
    const t = (y * 12 + (m - 1)) + delta;
    return { year: Math.floor(t / 12), month: (t % 12) + 1 };
  });
  // só a última picagem (entrada aberta?): as do mês vêm com as horas
  const { data: records = [] } = trpc.rh.timeRecords.list.useQuery({ employeeId, limit: 1 });
  const monthlyQ = trpc.rh.timeRecords.monthlyHours.useQuery({ employeeId, year, month });
  const monthly = monthlyQ.data;
  const monthRecords = (monthly?.records ?? []) as typeof records;
  const [cameraMode, setCameraMode] = useState<"check_in" | "check_out" | null>(null);
  const [expandedRecord, setExpandedRecord] = useState<number | null>(null);
  const { user: recUser } = useAuth();
  const reviewRecord = trpc.rh.timeRecords.review.useMutation({
    onSuccess: () => { utils.rh.timeRecords.list.invalidate(); utils.rh.timeRecords.monthlyHours.invalidate(); toast.success("Registo revisto"); },
    onError: (e) => toast.error(e.message),
  });

  const checkIn = trpc.rh.timeRecords.checkIn.useMutation({
    onSuccess: (data: any) => {
      utils.rh.timeRecords.list.invalidate();
      utils.rh.timeRecords.monthlyHours.invalidate();
      toast.success("Check-in registado com foto e GPS!");
      if (data?.pdaAttached) {
        toast.info(
          `📟 Ficaste com o ${data.pdaAttached.pdaName}` +
          (data.pdaAttached.zelloUsername ? ` (Zello: ${data.pdaAttached.zelloUsername})` : "") +
          (data.pdaAttached.replacedName ? ` — substituíste ${data.pdaAttached.replacedName}` : ""),
          { duration: 10000 }
        );
      }
      if (data?.warning) toast.warning(data.warning, { duration: 10000 });
      if (data?.outsideGeofence) toast.warning("Atenção: check-in dado FORA do raio do local de trabalho — ficou marcado.", { duration: 10000 });
      setCameraMode(null);
    },
    onError: (e) => toast.error(e.message),
  });
  const checkOut = trpc.rh.timeRecords.checkOut.useMutation({
    onSuccess: (data: any) => {
      // Plano 56 (A2): num PDA a saída acaba a sessão — o resumo fica no ecrã e "A sessão termina em 10 s".
      if (data?.pdaSessionEnded) { setCameraMode(null); beginPdaSessionEnd(checkoutSummaryLines(data)); return; }
      utils.rh.timeRecords.list.invalidate();
      utils.rh.timeRecords.monthlyHours.invalidate();
      toast.success(`Check-out registado! ${data.hoursWorked}h trabalhadas`);
      if (data?.zello) {
        const z = data.zello;
        toast.info(
          `Turno no Zello: ${Number(z.km).toFixed(1)} km · vel. máx ${Math.round(z.maxSpeed)} km/h` +
          (z.offlineMinutes > 10 ? ` · ⚠ ${z.offlineMinutes} min com Zello desligado` : ""),
          { duration: 10000 }
        );
      }
      // Terminal pelo perfil (plano 56 B1): a saída do ponto liberta o lugar no terminal
      if (data?.terminalReleased) toast.info(data.terminalReleased.message, { duration: 8000 });
      if (data?.terminal === "partial") toast.success(`${data.terminalLabel ?? "Terminal até à última recolha/entrega"}. Daí até à saída conta como hora normal.`, { duration: 10000 });
      if (data?.terminal === "pending") toast.warning("Terminal por confirmar: a saída não foi no aeroporto (ou sem GPS) e ainda não há recolhas/entregas tuas no troço. Não paga terminal até o RH confirmar.", { duration: 10000 });
      setCameraMode(null);
    },
    onError: (e) => toast.error(e.message),
  });

  // Troço de terminal aberto (última picagem = entrada no aeroporto)
  const openTerminal = terminalOn && records[0]?.type === "check_in" && records[0]?.terminalStatus === "start" ? records[0] : null;

  const submitWithPhoto = (base64: string, mimeType: string, meta?: CaptureMeta) => {
    const doSubmit = (lat: number, lng: number, accuracy: number) => {
      const payload: any = {
        employeeId,
        photoBase64: base64,
        mimeType,
        latitude: String(lat),
        longitude: String(lng),
        locationName: `${lat.toFixed(6)}, ${lng.toFixed(6)}`,
        // Se este browser é um PDA registado, o servidor liga a pessoa ao
        // PDA/Zello automaticamente no check-in
        pdaDeviceToken: localStorage.getItem("mp.pda.deviceToken") || undefined,
        // Plano 63 (passo 1): rasto da picagem (o servidor só o guarda com o interruptor PONTO_MODOS)
        trail: { photoSource: meta?.source ?? null, photoFileAgeS: meta?.fileAgeS ?? null, gpsAccuracyM: Number.isFinite(accuracy) ? Math.round(accuracy) : null },
      };
      if (cameraMode === "check_in") checkIn.mutate(payload);
      else checkOut.mutate(payload);
    };

    // Regra do Jorge: o ponto EXIGE localização exata (a app já não bloqueia
    // globalmente — a exigência vive aqui, no check-in/check-out).
    if (!navigator.geolocation) {
      toast.error("Este dispositivo não tem GPS — o ponto exige localização exata.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (pos.coords.accuracy > 2000) {
          toast.error("A localização está aproximada (Wi-Fi/IP). Liga a localização EXATA do dispositivo e tenta outra vez.");
          return;
        }
        doSubmit(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
      },
      () => toast.error("Sem acesso à localização. Autoriza a localização exata nas permissões do browser para picar o ponto."),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  };

  const openGoogleMaps = (lat: string, lng: string) => {
    window.open(`https://www.google.com/maps?q=${lat},${lng}&z=17`, "_blank");
  };

  return (
    <div className="space-y-4">
      {/* Camera capture mode */}
      {cameraMode && (
        <Card className="border-2 border-primary">
          <CardHeader>
            <CardTitle className="text-sm flex items-center gap-2">
              <Camera className="w-4 h-4" />
              {cameraMode === "check_in" ? "Foto de Entrada" : "Foto de Saída"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <CameraCapture
              onCapture={submitWithPhoto}
              onCancel={() => setCameraMode(null)}
            />
            {(checkIn.isPending || checkOut.isPending) && (
              <p className="text-sm text-muted-foreground text-center mt-2 animate-pulse">A registar ponto com foto e GPS...</p>
            )}
          </CardContent>
        </Card>
      )}

      {openTerminal && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-sky-300 bg-sky-50 dark:bg-sky-950/40 px-3 py-2 text-sm">
          <Badge className="bg-sky-600 hover:bg-sky-600 text-white gap-1"><Plane className="w-3 h-3" />Terminal</Badge>
          <span>Troço de terminal antigo (saída + entrada no aeroporto) aberto desde {fmtPTDateTime(openTerminal.recordedAt)}. A saída do ponto fecha-o como "por confirmar". Agora o terminal é pela fotografia lá em cima → "Estou no terminal".</span>
        </div>
      )}

      {/* Buttons */}
      {!cameraMode && (
        <div className="flex flex-wrap gap-3">
          <Button
            onClick={() => setCameraMode("check_in")}
            disabled={checkIn.isPending}
            className="flex-1 bg-green-600 hover:bg-green-700"
          >
            <Camera className="w-4 h-4 mr-2" /> Entrada (Foto + GPS)
          </Button>
          <Button
            onClick={() => setCameraMode("check_out")}
            disabled={checkOut.isPending}
            variant="outline"
            className="flex-1 border-red-300 text-red-600 hover:bg-red-50"
          >
            <Camera className="w-4 h-4 mr-2" /> Saída (Foto + GPS)
          </Button>
        </div>
      )}

      <Card>
        <CardContent className="p-4 flex flex-wrap items-center gap-3">
          <Calendar className="w-8 h-8 text-blue-600" />
          <div className="flex-1 min-w-[10rem]">
            <p className="text-xl font-bold">{monthly ? `${monthly.totalHours.toFixed(1)}h` : "…"}</p>
            <p className="text-xs text-muted-foreground">
              Horas que contam em {MONTH_NAMES[month - 1]} {year} (como na folha)
              {monthly && monthly.shifts > 0 ? ` · ${monthly.shifts} turno(s)` : ""}
            </p>
            {monthly && monthly.suspiciousShifts > 0 && (
              <p className="text-xs text-red-700">{monthly.suspiciousShifts} turno(s) por rever ({monthly.suspiciousHours.toFixed(1)} h) — não contam até serem aprovados</p>
            )}
            {monthly && monthly.openShifts > 0 && (
              <p className="text-xs text-amber-700">{monthly.openShifts} entrada(s) sem saída — não contam</p>
            )}
          </div>
          <div className="flex items-center gap-1">
            <Button size="sm" variant="outline" aria-label="Mês anterior" onClick={() => shiftMonth(-1)}><ChevronLeft className="w-4 h-4" /></Button>
            <span className="text-sm font-medium min-w-[8.5rem] text-center">{MONTH_NAMES[month - 1]} {year}</span>
            <Button size="sm" variant="outline" aria-label="Mês seguinte" disabled={isCurrentMonth} onClick={() => shiftMonth(1)}><ChevronRight className="w-4 h-4" /></Button>
          </div>
        </CardContent>
      </Card>

      {monthlyQ.error && <QueryErrorNote error={monthlyQ.error} onRetry={() => monthlyQ.refetch()} retrying={monthlyQ.isFetching} what={`o ponto de ${MONTH_NAMES[month - 1]}`} />}

      {/* Plano 56 B2: os troços de terminal não carregaram → diz-se (erro ≠ "sem terminal") */}
      {terminalRh.error && <QueryErrorNote error={terminalRh.error} onRetry={() => terminalRh.refetch()} retrying={terminalRh.fetching} what="os troços de terminal" />}

      {/* Records list */}
      <div className="space-y-2">
        {monthRecords.map((r, idx) => {
          const isExpanded = expandedRecord === r.id;
          // Plano 56 B2: troços do terminal pelo perfil deste turno — na saída (entrada = a picagem seguinte da lista:
          // a lista do mês traz os turnos inteiros), ou na entrada ainda aberta (a última picagem de todas).
          const shiftIn = r.type === "check_out" ? (monthRecords[idx + 1]?.type === "check_in" ? monthRecords[idx + 1].recordedAt : null) : records[0]?.id === r.id ? r.recordedAt : null;
          const shiftSessions = terminalRh.enabled && shiftIn ? sessionsInShift(terminalRh.sessions, shiftIn, r.type === "check_out" ? r.recordedAt : null) : [];
          const hasCoords = r.latitude && r.longitude;
          // Ponto suspeito (check-out esquecido cortado a 12h) ou fora do raio → VERMELHO
          const reviewStatus = (r as any).reviewStatus as string | undefined;
          const isFlagged = reviewStatus === "suspicious" || reviewStatus === "rejected" || (!reviewStatus && /\[(SUSPEITO|FORA DO RAIO)\]/.test(r.notes ?? ""));
          const canReview = reviewStatus === "suspicious" && (recUser?.role === "admin" || recUser?.role === "super_admin");
          return (
            <div
              key={r.id}
              className={`border rounded-lg overflow-hidden cursor-pointer transition-colors ${isFlagged ? "border-red-400 bg-red-50/60 hover:bg-red-50" : "hover:bg-muted/30"}`}
              onClick={() => setExpandedRecord(isExpanded ? null : r.id)}
            >
              <div className="flex items-center justify-between p-3">
                <div className="flex items-center gap-3">
                  <div className={`w-3 h-3 rounded-full ${r.type === "check_in" ? "bg-green-500" : "bg-red-500"}`} />
                  {r.photoUrl && (
                    <img src={r.photoUrl} alt="" className="w-8 h-8 rounded-full object-cover border" />
                  )}
                  <div>
                    <p className="text-sm font-medium">
                      {r.type === "check_in" ? "Entrada" : "Saída"}
                      {reviewStatus === "suspicious" && <span className="ml-2 text-[11px] px-1.5 py-0.5 rounded bg-red-100 text-red-700 border border-red-200">⚠ por rever — não paga</span>}
                      {reviewStatus === "rejected" && <span className="ml-2 text-[11px] px-1.5 py-0.5 rounded bg-red-100 text-red-700 border border-red-200">rejeitado</span>}
                      {reviewStatus === "approved" && <span className="ml-2 text-[11px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 border border-emerald-200">aprovado</span>}
                      {!reviewStatus && isFlagged && <span className="ml-2 text-[11px] px-1.5 py-0.5 rounded bg-red-100 text-red-700 border border-red-200">⚠ rever</span>}
                      {terminalOn && <TerminalBadge status={r.terminalStatus} until={r.terminalUntil} />}
                    </p>
                    {shiftSessions.length > 0 && <TerminalShiftSessions sessions={shiftSessions} canManage={canManage && terminalRh.canManage} />}
                    {terminalOn && canManage && r.type === "check_out" && r.terminalStatus === "pending" && (
                      <div className="flex gap-1 mt-1" onClick={(e) => e.stopPropagation()}>
                        <Button size="sm" variant="outline" className="h-6 text-[11px]" disabled={setTerminal.isPending} onClick={() => { setTerminalNote(""); setTerminalEdit({ id: r.id, terminal: true }); }}>Confirmar terminal</Button>
                        <Button size="sm" variant="ghost" className="h-6 text-[11px]" disabled={setTerminal.isPending} onClick={() => { setTerminalNote(""); setTerminalEdit({ id: r.id, terminal: false }); }}>Desmarcar</Button>
                      </div>
                    )}
                    {canReview && (
                      <div className="flex gap-1 mt-1" onClick={(e) => e.stopPropagation()}>
                        <Button size="sm" variant="outline" className="h-6 text-[11px]" disabled={reviewRecord.isPending} onClick={() => { const h = prompt("Horas corrigidas (deixa vazio para manter):"); const n = h && h.trim() ? Number(h.replace(",", ".")) : undefined; reviewRecord.mutate({ id: r.id, decision: "approved", correctedHours: Number.isFinite(n as number) ? n : undefined }); }}>Aprovar</Button>
                        <Button size="sm" variant="ghost" className="h-6 text-[11px] text-red-700" disabled={reviewRecord.isPending} onClick={() => reviewRecord.mutate({ id: r.id, decision: "rejected" })}>Rejeitar</Button>
                      </div>
                    )}
                    <p className="text-xs text-muted-foreground">{fmtPTDateTime(r.recordedAt)}</p>
                    {isFlagged && r.notes && <p className="text-[11px] text-red-700 mt-0.5">{r.notes}</p>}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  {hasCoords && (
                    <Badge variant="outline" className="text-xs gap-1">
                      <MapPin className="w-3 h-3" /> GPS
                    </Badge>
                  )}
                  {r.photoUrl && (
                    <Badge variant="outline" className="text-xs gap-1">
                      <Camera className="w-3 h-3" /> Foto
                    </Badge>
                  )}
                  {(r as any).zelloKm != null && (
                    <Badge variant="outline" className="text-xs gap-1">
                      🚗 {parseFloat(String((r as any).zelloKm)).toFixed(1)} km
                    </Badge>
                  )}
                  {((r as any).zelloOfflineMinutes ?? 0) > 10 && (
                    <Badge variant="outline" className="text-xs gap-1 border-amber-300 text-amber-700 bg-amber-50">
                      ⚠ {(r as any).zelloOfflineMinutes} min s/ Zello
                    </Badge>
                  )}
                  {r.hoursWorked && <p className="text-sm font-semibold">{parseFloat(String(r.hoursWorked)).toFixed(1)}h</p>}
                </div>
              </div>

              {/* Expanded details */}
              {isExpanded && (
                <div className="px-3 pb-3 space-y-3 border-t bg-muted/10">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3">
                    {/* Photo */}
                    {r.photoUrl && (
                      <div>
                        <p className="text-xs font-medium text-muted-foreground mb-1">Foto</p>
                        <img
                          src={r.photoUrl}
                          alt="Foto do ponto"
                          className="w-full max-w-[200px] rounded-lg border cursor-pointer hover:opacity-80"
                          onClick={(e) => { e.stopPropagation(); window.open(r.photoUrl!, "_blank"); }}
                        />
                      </div>
                    )}
                    {/* GPS */}
                    {hasCoords && (
                      <div>
                        <p className="text-xs font-medium text-muted-foreground mb-1">Localização GPS</p>
                        <div className="space-y-2">
                          <div className="text-xs bg-background p-2 rounded border font-mono">
                            <p>Lat: {r.latitude}</p>
                            <p>Lng: {r.longitude}</p>
                            {r.locationName && <p className="mt-1 text-muted-foreground">{r.locationName}</p>}
                          </div>
                          <Button
                            size="sm"
                            variant="outline"
                            className="w-full text-xs"
                            onClick={(e) => { e.stopPropagation(); openGoogleMaps(String(r.latitude), String(r.longitude)); }}
                          >
                            <MapPin className="w-3 h-3 mr-1" /> Ver no Google Maps
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                  {r.hoursWorked && (
                    <div className="text-xs text-muted-foreground">
                      Horas trabalhadas: <span className="font-semibold text-foreground">{parseFloat(String(r.hoursWorked)).toFixed(2)}h</span>
                    </div>
                  )}
                  {terminalOn && r.type === "check_out" && r.terminalStatus && (
                    <div className="text-xs text-muted-foreground space-y-1" onClick={(e) => e.stopPropagation()}>
                      <p>
                        Terminal (aeroporto): <span className="font-medium text-foreground">{r.terminalStatus ? terminalStatusLabel(r.terminalStatus, r.terminalUntil) : "não (troço normal)"}</span>
                        {r.terminalStatus === "partial" && <> · daí até à saída conta como hora normal</>}
                        {r.terminalUntil && r.terminalStatus !== "partial" && <> · antes: até {lisbonClock(r.terminalUntil)} (última recolha/entrega)</>}
                        {r.terminalNote && <> · motivo: {r.terminalNote}</>}
                        {r.terminalReviewedAt && <> · {fmtPTDateTime(r.terminalReviewedAt)}</>}
                      </p>
                      {canManage && (
                        <div className="flex gap-1">
                          {r.terminalStatus !== "auto" && r.terminalStatus !== "confirmed" && (
                            <Button size="sm" variant="outline" className="h-6 text-[11px]" disabled={setTerminal.isPending} onClick={() => { setTerminalNote(""); setTerminalEdit({ id: r.id, terminal: true }); }}>
                              <Plane className="w-3 h-3 mr-1" />{r.terminalStatus === "pending" ? "Confirmar terminal" : r.terminalStatus === "partial" ? "Confirmar o troço todo" : "Marcar como terminal"}
                            </Button>
                          )}
                          {r.terminalStatus && r.terminalStatus !== "rejected" && (
                            <Button size="sm" variant="ghost" className="h-6 text-[11px]" disabled={setTerminal.isPending} onClick={() => { setTerminalNote(""); setTerminalEdit({ id: r.id, terminal: false }); }}>
                              Desmarcar terminal
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                  {(r as any).zelloKm != null && (
                    <div className="text-xs text-muted-foreground space-y-0.5">
                      <p className="font-medium text-foreground">Turno no Zello (automático)</p>
                      <p>Percorreu <span className="font-semibold text-foreground">{parseFloat(String((r as any).zelloKm)).toFixed(1)} km</span>
                        {" · "}vel. média {Math.round(parseFloat(String((r as any).zelloAvgSpeed ?? 0)))} km/h
                        {" · "}vel. máxima {Math.round(parseFloat(String((r as any).zelloMaxSpeed ?? 0)))} km/h</p>
                      <p>
                        Zello ligado {Math.floor(((r as any).zelloOnlineMinutes ?? 0) / 60)}h{String(((r as any).zelloOnlineMinutes ?? 0) % 60).padStart(2, "0")}
                        {((r as any).zelloOfflineMinutes ?? 0) > 10 && (
                          <span className="text-amber-700 font-medium"> · desligado {Math.floor(((r as any).zelloOfflineMinutes ?? 0) / 60)}h{String(((r as any).zelloOfflineMinutes ?? 0) % 60).padStart(2, "0")}</span>
                        )}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {monthly && monthRecords.length === 0 && <p className="text-center text-muted-foreground py-8">Sem picagens em {MONTH_NAMES[month - 1]} {year}</p>}
      </div>

      {terminalEdit && (
        <Dialog open onOpenChange={(o) => { if (!o) setTerminalEdit(null); }}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{terminalEdit.terminal ? "Marcar este troço como terminal" : "Desmarcar o terminal deste troço"}</DialogTitle>
            </DialogHeader>
            <p className="text-sm text-muted-foreground">
              {terminalEdit.terminal
                ? "As horas deste troço TODO passam a pagar à taxa do nível seguinte (júnior → sénior, sénior → terminal, terminal → master) — mesmo que antes contasse só até à última recolha/entrega."
                : "As horas deste troço passam todas a pagar à taxa normal do extra (nenhuma de terminal)."}
              {" "}Fica registado quem mudou e porquê.
            </p>
            <div className="space-y-1">
              <Label htmlFor="terminal-note">Motivo</Label>
              <Textarea id="terminal-note" rows={3} value={terminalNote} onChange={(e) => setTerminalNote(e.target.value)} placeholder="ex.: confirmado com o TL — esteve no terminal das 14h às 18h" />
            </div>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setTerminalEdit(null)}>Cancelar</Button>
              <Button disabled={setTerminal.isPending || terminalNote.trim().length < 3}
                onClick={() => setTerminal.mutate({ id: terminalEdit.id, terminal: terminalEdit.terminal, note: terminalNote.trim() })}>
                {terminalEdit.terminal ? "Marcar terminal" : "Desmarcar"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

// ─── SCHEDULES TAB ────────────────────────────────────────────────────────────
type ScheduleDraft = { startTime: string; endTime: string; isWorkDay: boolean };

/**
 * Horário fixo da ficha (um dia da semana por linha). Plano 63 (10a): só
 * "HH:MM" (e entrada ≠ saída) nos dias de trabalho; "Pôr folga" deixa o dia
 * como folga (nada se apaga); gravar um dia muda todas as linhas desse dia
 * (acerta os duplicados); cada mudança fica no registo de atividade.
 */
function SchedulesTab({ employeeId }: { employeeId: number }) {
  const utils = trpc.useUtils();
  const { data: schedules = [] } = trpc.rh.schedules.list.useQuery({ employeeId });
  const upsert = trpc.rh.schedules.upsert.useMutation({
    onSuccess: (r) => { utils.rh.schedules.list.invalidate({ employeeId }); toast.success(r.rows > 1 ? `Horário guardado (${r.rows} linhas desse dia acertadas)` : "Horário guardado!"); },
    onError: (e) => toast.error(e.message),
  });
  const dayOff = trpc.rh.schedules.delete.useMutation({
    onSuccess: () => { utils.rh.schedules.list.invalidate({ employeeId }); toast.success("Dia passou a folga"); },
    onError: (e) => toast.error(e.message),
  });

  const DAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

  const [drafts, setDrafts] = useState<Record<number, ScheduleDraft>>({});

  useEffect(() => {
    const next: Record<number, ScheduleDraft> = {};
    for (let d = 0; d < 7; d++) {
      // a linha que conta (a de trabalho mais antiga — a da Avaliação, das faltas e da folha); só folgas → a 1.ª
      const s = workRowOn(schedules, d) ?? schedules.find(x => x.weekday === d);
      next[d] = {
        startTime: s ? canonicalHhmm(s.startTime) ?? "" : "09:00",
        endTime: s ? canonicalHhmm(s.endTime) ?? "" : "18:00",
        isWorkDay: s ? Boolean(s.isWorkDay) : (d !== 0 && d !== 6),
      };
    }
    setDrafts(next);
  }, [schedules]);

  const setDraft = (weekday: number, patch: Partial<ScheduleDraft>) =>
    setDrafts(d => ({ ...d, [weekday]: { ...d[weekday], ...patch } }));

  const save = (weekday: number, d: ScheduleDraft) => {
    const check = scheduleDayToSave(d);
    if (!check.ok) { toast.error(check.error); return; }
    upsert.mutate({ employeeId, weekday, startTime: d.startTime, endTime: d.endTime, isWorkDay: d.isWorkDay });
  };

  return (
    <div className="space-y-3">
      {DAYS.map((day, idx) => {
        const d = drafts[idx] ?? { startTime: "09:00", endTime: "18:00", isWorkDay: true };
        const rows = schedules.filter(s => s.weekday === idx);
        const savedWork = rows.some(s => Boolean(s.isWorkDay));
        const badTimes = rows.filter(s => Boolean(s.isWorkDay) && (canonicalHhmm(s.startTime) == null || canonicalHhmm(s.endTime) == null));
        return (
          <div key={idx} className={`p-3 border rounded-lg ${d.isWorkDay ? "" : "bg-muted/30"}`}>
            <div className="flex items-center gap-3 flex-wrap">
              <div className="w-10 text-sm font-medium text-muted-foreground">{day}</div>
              <Button
                size="sm"
                variant={d.isWorkDay ? "selected" : "outline"}
                className="w-20"
                onClick={() => setDraft(idx, { isWorkDay: !d.isWorkDay })}
              >
                {d.isWorkDay ? "Trabalha" : "Folga"}
              </Button>
              <Input
                type="time"
                value={d.startTime}
                disabled={!d.isWorkDay}
                onChange={e => setDraft(idx, { startTime: e.target.value })}
                className="w-28"
                aria-label={`${day}: entrada`}
              />
              <span className="text-muted-foreground">—</span>
              <Input
                type="time"
                value={d.endTime}
                disabled={!d.isWorkDay}
                onChange={e => setDraft(idx, { endTime: e.target.value })}
                className="w-28"
                aria-label={`${day}: saída`}
              />
              <Button size="sm" variant="outline" disabled={upsert.isPending} onClick={() => save(idx, d)}>
                Guardar
              </Button>
              {savedWork && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-muted-foreground"
                  title="Pôr folga neste dia (não apaga nada; fica no registo)"
                  aria-label={`${day}: pôr folga`}
                  disabled={dayOff.isPending}
                  onClick={() => dayOff.mutate({ employeeId, weekday: idx })}
                >
                  <CalendarOff className="w-3.5 h-3.5 mr-1" /> Pôr folga
                </Button>
              )}
            </div>
            {rows.length > 1 && (
              <p className="mt-1.5 text-xs text-amber-700 dark:text-amber-400">
                Este dia está em {rows.length} linhas ({Array.from(new Set(rows.map(s => Boolean(s.isWorkDay) ? `${s.startTime}–${s.endTime}` : "folga"))).join(" · ")}). Guardar acerta todas.
              </p>
            )}
            {badTimes.length > 0 && (
              <p className="mt-1.5 text-xs text-red-700 dark:text-red-400">
                Hora gravada que não se lê ({badTimes.map(s => `“${s.startTime}”–“${s.endTime}”`).join(", ")}): escreve as horas e carrega em Guardar.
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ─── RESUMO DO MÊS — horas + valor a receber ─────────────────────────────────
function MyMonthSummaryCard({ employeeId }: { employeeId: number }) {
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  // Salários: admin+ vê de todos; os restantes só o próprio resumo
  const { user } = useAuth();
  const isAdmin = ["admin", "super_admin"].includes(user?.role ?? "");
  const { data: meEmp } = trpc.rh.me.useQuery(undefined, { enabled: !isAdmin });
  const isOwn = meEmp?.employee?.id === employeeId;
  const canSee = isAdmin || isOwn;
  const { data, isLoading } = trpc.rh.myMonthSummary.useQuery({ employeeId, year, month }, { enabled: canSee });

  const fmt = (v: number | null | undefined) =>
    new Intl.NumberFormat("pt-PT", { style: "currency", currency: "EUR" }).format(Number(v ?? 0));

  if (!canSee) return null;

  return (
    <Card className="border-primary/30 bg-primary/5">
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <CardTitle className="text-sm flex items-center gap-2">
            <Wallet className="w-4 h-4" /> Resumo do mês
          </CardTitle>
          <div className="flex items-center gap-2">
            <Select value={String(month)} onValueChange={v => setMonth(parseInt(v))}>
              <SelectTrigger className="w-32 h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                {MONTH_NAMES.map((m, i) => <SelectItem key={i} value={String(i + 1)}>{m}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={String(year)} onValueChange={v => setYear(parseInt(v))}>
              <SelectTrigger className="w-24 h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                {[now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1].map(y => (
                  <SelectItem key={y} value={String(y)}>{y}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <p className="text-sm text-muted-foreground py-4 text-center">A calcular...</p>
        ) : !data ? (
          <p className="text-sm text-muted-foreground py-4 text-center">Sem dados para este mês</p>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div>
              <p className="text-[11px] text-muted-foreground uppercase">Horas</p>
              <p className="text-lg font-bold">{fmt(0).replace("0,00 €", "")}{Number(data.totalHours).toFixed(1)}h</p>
            </div>
            <div>
              <p className="text-[11px] text-muted-foreground uppercase">Dias</p>
              <p className="text-lg font-bold">{data.daysWorked}</p>
            </div>
            <div>
              <p className="text-[11px] text-muted-foreground uppercase">€/hora</p>
              <p className="text-lg font-bold">{fmt(data.hourlyRate)}</p>
            </div>
            <div>
              <p className="text-[11px] text-muted-foreground uppercase">A receber (bruto)</p>
              <p className="text-lg font-bold text-primary">{fmt(data.totalPayment)}</p>
            </div>
            <div>
              <p className="text-[11px] text-amber-700 uppercase">Líquido est.</p>
              <p className="text-lg font-bold text-amber-700">{fmt(data.netEstimate)}</p>
              <p className="text-[11px] text-amber-700">TSU 11% + IRS 15%</p>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ─── ALERTAS: docs em falta, penalizações, bloqueio ──────────────────────────
function EmployeeAlertsCard({ employeeId }: { employeeId: number }) {
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const { data: docsStatus } = trpc.rh.checkDocs.useQuery({ employeeId });
  const { data: penalties = [] } = trpc.rh.penalties.list.useQuery({ employeeId });
  const { data: emp } = trpc.rh.byId.useQuery({ id: employeeId });

  const unblock = trpc.rh.unblock.useMutation({
    onSuccess: () => { utils.rh.byId.invalidate({ id: employeeId }); utils.auth.me.invalidate(); toast.success("Login desbloqueado"); },
    onError: (e) => toast.error(e.message),
  });
  const clearPenalty = trpc.rh.penalties.clear.useMutation({
    onSuccess: () => { utils.rh.penalties.list.invalidate({ employeeId }); toast.success("Penalização levantada"); },
    onError: (e) => toast.error(e.message),
  });

  const isSupervisor = roleRank(user?.role) >= roleRank("supervisor");
  const isBlocked = Boolean(emp?.employee?.loginBlocked);
  const totalPoints = penalties.reduce((s, p) => s + Number(p.points ?? 0), 0);

  if (!docsStatus?.warning && penalties.length === 0 && !isBlocked) return null;

  return (
    <div className="space-y-2">
      {isBlocked && (
        <Card className="border-red-300 bg-red-50">
          <CardContent className="p-4 flex items-start gap-3">
            <XCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="font-semibold text-red-900">Login bloqueado</p>
              <p className="text-sm text-red-800">{emp?.employee?.loginBlockedReason ?? "—"}</p>
            </div>
            {isSupervisor && (
              <Button
                variant="outline"
                size="sm"
                disabled={unblock.isPending}
                onClick={() => unblock.mutate({ employeeId })}
              >
                Desbloquear
              </Button>
            )}
          </CardContent>
        </Card>
      )}
      {docsStatus?.warning && !isBlocked && (
        <Card className="border-amber-300 bg-amber-50">
          <CardContent className="p-4 flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="font-semibold text-amber-900">
                Documentos em falta há {docsStatus.daysSinceStart} dias
              </p>
              <p className="text-sm text-amber-800">
                Faltam: {docsStatus.missingDocs.map(d => DOC_LABELS[d as DocType] ?? d).join(", ")}.
                {docsStatus.daysSinceStart >= 14 && docsStatus.daysSinceStart < 21 && " Bloqueio aos 21 dias."}
              </p>
            </div>
          </CardContent>
        </Card>
      )}
      {penalties.length > 0 && (
        <Card className={`border ${totalPoints >= 3 ? "border-red-300 bg-red-50" : "border-amber-300 bg-amber-50"}`}>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <AlertTriangle className="w-4 h-4" />
              {totalPoints} ponto{totalPoints > 1 ? "s" : ""} de penalização aberto{totalPoints > 1 ? "s" : ""}
              {totalPoints >= 3 && <Badge variant="destructive" className="text-xs">Bloqueia escalas</Badge>}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-1">
              {penalties.slice(0, 5).map((p) => (
                <div key={p.id} className="flex items-center justify-between text-sm border-b last:border-0 py-1.5">
                  <div>
                    <span className="font-medium">{p.reason.replace(/_/g, " ")}</span>
                    {p.notes && <span className="text-xs text-muted-foreground ml-2">{p.notes}</span>}
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className="text-xs">{p.points} pt</Badge>
                    {isSupervisor && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 text-xs"
                        disabled={clearPenalty.isPending}
                        onClick={() => clearPenalty.mutate({ id: p.id })}
                      >
                        Levantar
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

// ─── EMPLOYEE DETAIL ──────────────────────────────────────────────────────────
function EmployeeDetail({ employeeId, onBack }: { employeeId: number; onBack: () => void }) {
  const utils = trpc.useUtils();
  const { data, isLoading, error } = trpc.rh.byId.useQuery({ id: employeeId });
  // O servidor diz o que ESTE utilizador pode fazer nesta ficha (rhAccess):
  // dados pessoais (o próprio, gestores do centro, backoffice) vs contratuais (admin+).
  const access: EmployeeAccess = (data as any)?.access ?? NO_ACCESS;
  const { data: allUsers = [] } = trpc.users.list.useQuery(undefined, { enabled: access.canEditContract });
  const { data: projectsList = [] } = trpc.projects.list.useQuery();
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState<Record<string, any>>({});

  const updateEmployee = trpc.rh.update.useMutation({
    onSuccess: (r) => {
      utils.rh.byId.invalidate({ id: employeeId });
      utils.rh.list.invalidate();
      utils.rh.bankChange.invalidate();
      // 19c: mudar o IBAN sem ser o RH fica à espera de aprovação (o antigo mantém-se)
      if (r.nibPending) toast.info("Dados guardados. O novo IBAN fica à espera da aprovação do RH — até lá mantém-se o atual.", { duration: 8000 });
      else toast.success("Colaborador atualizado!");
      setEditing(false);
    },
    onError: (e) => toast.error(e.message),
  });
  // Desativar abre o pop-up que pede motivo + notas (opcionais); reativar é
  // uma confirmação simples — não há nada a perguntar.
  const [showDeactivate, setShowDeactivate] = useState(false);
  // 41a: suspender = tirar o acesso por uns tempos (bloqueio manual); desbloqueia-se no RH
  const { user: detailUser } = useAuth();
  const canSuspend = can(detailUser as any, "rh", "manage");
  const suspend = trpc.identityLinks.suspend.useMutation({
    onSuccess: (r) => {
      utils.rh.byId.invalidate({ id: employeeId });
      utils.identityLinks.suspendSuggestions.invalidate();
      r.suspended ? toast.success("Suspenso: fica sem acesso até desbloquear. A ficha, a conta e o agente ficam ligados.") : toast.info("Nada mudou (já estava suspenso ou inativo).");
    },
    onError: (e) => toast.error(e.message),
  });
  const setActive = trpc.rh.setActive.useMutation({
    onSuccess: (r) => {
      utils.rh.byId.invalidate({ id: employeeId });
      utils.rh.list.invalidate();
      const scope = r.cascadedUser ? ((r as any).extraAccounts ? ` (colaborador + login + ${(r as any).extraAccounts} conta(s) extra)` : " (colaborador + login)") : "";
      toast.success(r.reasonLabel ? `Desativado${scope} — ${r.reasonLabel}` : `Estado alterado${scope}${(r as any).promotedRole ? ` · a conta passou a ${(r as any).promotedRole}` : ""}`);
      setShowDeactivate(false);
    },
    onError: (e) => toast.error(e.message),
  });
  const photoRef = useRef<HTMLInputElement>(null);
  const [showSensitive, setShowSensitive] = useState(false);
  const uploadPhoto = trpc.rh.uploadPhoto.useMutation({
    onSuccess: () => { utils.rh.byId.invalidate({ id: employeeId }); toast.success("Foto atualizada!"); },
    onError: (e) => toast.error(e.message),
  });

  // 19c: a foto vai SEMPRE reduzida para JPEG (≤ 1280 px) — o servidor só
  // aceita JPEG/PNG/WebP até 4 MB e uma foto de telemóvel passa disso.
  const handlePhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/") || file.type === "image/svg+xml") { toast.error("Escolhe uma foto (JPG, PNG ou WebP)."); return; }
    try {
      const dataUrl = await readImageAsJpeg(file);
      uploadPhoto.mutate({ employeeId, fileBase64: dataUrl.split(",")[1] ?? "", mimeType: "image/jpeg" });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não consegui ler a imagem.");
    }
  };

  const startEditing = () => {
    if (!data) return;
    const emp = data.employee;
    setEditForm({
      fullName: emp.fullName ?? "",
      email: emp.email ?? "",
      phone: emp.phone ?? "",
      personalEmail: emp.personalEmail ?? "",
      personalPhone: emp.personalPhone ?? "",
      nif: emp.nif ?? "",
      nib: emp.nib ?? "",
      address: emp.address ?? "",
      birthDate: emp.birthDate ? new Date(emp.birthDate).toISOString().split("T")[0] : "",
      nationality: emp.nationality ?? "",
      idDocNumber: (emp as any).idDocNumber ?? "",
      drivingLicenseNumber: (emp as any).drivingLicenseNumber ?? "",
      position: emp.position ?? "driver",
      extraLevel: emp.extraLevel ?? 1,
      department: emp.department ?? "",
      projectId: emp.projectId ?? null,
      contractType: emp.contractType ?? "permanent",
      contractStart: emp.contractStart ? new Date(emp.contractStart).toISOString().split("T")[0] : "",
      contractEnd: emp.contractEnd ? new Date(emp.contractEnd).toISOString().split("T")[0] : "",
      monthlySalary: emp.monthlySalary ? String(emp.monthlySalary) : "",
      mealAllowancePerDay: emp.mealAllowancePerDay ? String(emp.mealAllowancePerDay) : "",
      userId: emp.userId ?? null,
    });
    setEditing(true);
  };

  const handleSave = () => {
    // 19c: IBAN validado já aqui (o servidor volta a validar)
    if (access.canEditPersonal && editForm.nib && !sameIban(editForm.nib, data?.employee?.nib)) {
      const err = ibanError(editForm.nib);
      if (err) { toast.error(err); return; }
    }
    // Só se envia o que se pode alterar: quem não é admin manda apenas os
    // dados pessoais (o servidor recusa o resto de qualquer forma).
    const personal = access.canEditPersonal ? {
      fullName: editForm.fullName || undefined,
      phone: editForm.phone || undefined,
      // null limpa o campo; extras não têm contactos pessoais à parte.
      // O email pessoal liga fichas a contas (identidade) — só admin+ altera.
      personalEmail: !access.canEditContract ? undefined : editForm.position === "extra" ? null : (editForm.personalEmail?.trim() || null),
      personalPhone: editForm.position === "extra" ? null : (editForm.personalPhone?.trim() || null),
      nif: editForm.nif || undefined,
      nib: editForm.nib || undefined,
      address: editForm.address || undefined,
      birthDate: editForm.birthDate || undefined,
      nationality: editForm.nationality || undefined,
      // 41c: n.º do documento e da carta (null limpa)
      idDocNumber: (editForm as any).idDocNumber?.trim() || null,
      drivingLicenseNumber: (editForm as any).drivingLicenseNumber?.trim() || null,
    } : {};
    // 41c: o supervisor da cidade manda posto, centro e contrato (sem dinheiro, email de trabalho nem conta).
    const contract = access.canEditContract ? {
      email: editForm.email || undefined,
      position: editForm.position || undefined,
      extraLevel: editForm.position === "extra" ? editForm.extraLevel : undefined,
      department: editForm.department || undefined,
      projectId: editForm.projectId != null ? Number(editForm.projectId) : undefined,
      contractType: editForm.contractType || undefined,
      contractStart: editForm.contractStart || undefined,
      contractEnd: editForm.contractType === "fixed_term" ? editForm.contractEnd || undefined : undefined,
      monthlySalary: editForm.monthlySalary || undefined,
      mealAllowancePerDay: editForm.mealAllowancePerDay || undefined,
      userId: editForm.userId,
    } : access.canManage ? {
      position: editForm.position || undefined,
      extraLevel: editForm.position === "extra" ? editForm.extraLevel : undefined,
      department: editForm.department || undefined,
      projectId: editForm.projectId != null ? Number(editForm.projectId) : undefined,
      contractType: editForm.contractType || undefined,
      contractStart: editForm.contractStart || undefined,
      contractEnd: editForm.contractType === "fixed_term" ? editForm.contractEnd || undefined : undefined,
    } : {};
    updateEmployee.mutate({ id: employeeId, ...personal, ...contract });
  };
  const canEdit = access.canEditPersonal || access.canEditContract || !!access.canManage;

  const ef = (k: string, v: any) => setEditForm(f => ({ ...f, [k]: v }));

  if (isLoading) return <div className="p-8 text-center text-muted-foreground">A carregar...</div>;
  if (!data) return <div className="p-8 text-center space-y-3"><p role="alert" className="text-muted-foreground">{error?.message ?? 'Colaborador não encontrado'}</p><Button variant="outline" onClick={onBack}>Voltar ao RH</Button></div>;

  const emp = data.employee;

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3 flex-wrap">
        <Button variant="ghost" onClick={onBack}><ChevronLeft className="w-4 h-4 mr-1" /> Voltar</Button>
        <h2 className="text-xl font-semibold truncate min-w-0">{emp.fullName}</h2>
        <Badge className={POSITION_COLORS[emp.position as Position]}>{POSITION_LABELS[emp.position as Position]}</Badge>
        <Badge variant={emp.isActive ? "default" : "secondary"} className={emp.isActive ? "bg-green-600" : "bg-muted text-muted-foreground"}>
          {emp.isActive ? "Ativo" : "Inativo"}
        </Badge>
        {licenceRelevant(emp.position, (data as any).licence) && <LicenceBadge status={(data as any).licence} />}
        {/* Motivo da desativação actual — as notas e a data ficam no tooltip */}
        {!emp.isActive && emp.deactivationReason && (
          <span
            className="text-xs text-muted-foreground"
            title={[
              emp.deactivationNotes ? `Notas: ${emp.deactivationNotes}` : null,
              emp.deactivatedAt ? `Desativado em ${fmtPTDateTime(emp.deactivatedAt)}` : null,
            ].filter(Boolean).join("\n") || undefined}
          >
            {deactivationReasonLabel(emp.deactivationReason, emp.deactivationReasonOther)}
          </span>
        )}
        <div className="flex-1" />
        {/* 17f: ligar, WhatsApp e email ao colaborador (a conversa fica ligada à ficha). */}
        {!editing && (
          <ContactActions phones={[emp.phone, emp.personalPhone]} emails={[emp.email, emp.personalEmail]} employeeId={emp.id} mailbox="rh" />
        )}
        {!editing && (access.canEditContract || access.canManage) && (
          <Button
            variant={emp.isActive ? "outline" : "default"}
            disabled={setActive.isPending}
            onClick={() => {
              if (emp.isActive) {
                setShowDeactivate(true);
                return;
              }
              // 49c: aprovar o candidato não é readmissão; a conta "utilizador" passa ao papel do posto.
              const isCandidate = emp.deactivationReason === "candidato";
              if (!confirm(isCandidate
                ? `Aprovar ${emp.fullName}? A ficha passa a ativa e a conta da pessoa passa ao papel do posto. Não te esqueças da cidade (centro de custos).`
                : `Reativar ${emp.fullName}? Volta a ter acesso e a receber emails${(emp as any).comebackRequestedAt ? " (pediu para voltar)" : ""}.`)) return;
              setActive.mutate({ id: employeeId, isActive: true });
            }}
          >
            {emp.isActive ? <X className="w-4 h-4 mr-2" /> : <CheckCircle2 className="w-4 h-4 mr-2" />}
            {emp.isActive ? "Desativar" : emp.deactivationReason === "candidato" ? "Aprovar candidato" : "Reativar"}
          </Button>
        )}
        {!editing && canSuspend && emp.isActive && !(emp as any).blockedManually && (
          <Button variant="outline" disabled={suspend.isPending} title="Tira o acesso à app até alguém desbloquear. Não desativa a ficha nem solta a conta ou o agente."
            onClick={() => { if (confirm(`Suspender ${emp.fullName}? Fica sem acesso à app até alguém desbloquear (a ficha, a conta e o agente ficam como estão).`)) suspend.mutate({ employeeIds: [employeeId], why: "manual" }); }}>
            Suspender
          </Button>
        )}
        <DeactivationDialog
          open={showDeactivate}
          subjectName={emp.fullName}
          subjectKind="colaborador"
          effectNote="Sai das listas, da escala e dos avisos por email; a conta e as contas extra desativam-se já. O que acontece a seguir depende do motivo:"
          pending={setActive.isPending}
          onOpenChange={setShowDeactivate}
          onConfirm={(values) => setActive.mutate({ id: employeeId, isActive: false, ...values })}
        />
        {!editing ? (
          canEdit && (
            <Button variant="outline" onClick={startEditing}>
              <Pencil className="w-4 h-4 mr-2" /> {access.canEditContract || access.canManage ? "Editar" : access.isOwn ? "Editar os meus dados" : "Editar dados pessoais"}
            </Button>
          )
        ) : (
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setEditing(false)}>
              <X className="w-4 h-4 mr-2" /> Cancelar
            </Button>
            <Button onClick={handleSave} disabled={updateEmployee.isPending}>
              <Save className="w-4 h-4 mr-2" /> {updateEmployee.isPending ? "A guardar..." : "Guardar"}
            </Button>
          </div>
        )}
      </div>

      {/* Resumo do mês actual: horas, dias, bruto e estimativa líquido */}
      <MyMonthSummaryCard employeeId={employeeId} />

      {/* Alertas (docs, penalizações, bloqueio) */}
      <EmployeeAlertsCard employeeId={employeeId} />

      {/* Profile card — VIEW MODE */}
      {!editing ? (
        <Card>
          <CardContent className="p-6">
            <div className="flex items-start gap-6">
              <div className="relative">
                <Avatar className="w-24 h-24">
                  <AvatarImage src={emp.photoUrl ?? undefined} />
                  <AvatarFallback className="text-2xl bg-primary/10 text-primary">
                    {emp.fullName.split(" ").map((n: string) => n[0]).join("").slice(0, 2).toUpperCase()}
                  </AvatarFallback>
                </Avatar>
                {access.canEditPersonal && (
                  <Button
                    size="icon"
                    variant="outline"
                    className="absolute -bottom-2 -right-2 w-7 h-7 rounded-full"
                    aria-label="Alterar fotografia"
                    onClick={() => photoRef.current?.click()}
                  >
                    <Camera className="w-3 h-3" />
                  </Button>
                )}
                <input ref={photoRef} type="file" className="hidden" accept="image/*" onChange={handlePhoto} />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-2 flex-1">
                {emp.email && (
                  <div className="flex items-center gap-2 text-sm">
                    <Mail className="w-4 h-4 text-muted-foreground" />
                    <span className="break-all">{emp.email}</span>
                  </div>
                )}
                {emp.phone && (
                  <div className="flex items-center gap-2 text-sm">
                    <Phone className="w-4 h-4 text-muted-foreground" />
                    <span>{emp.phone}</span>
                  </div>
                )}
                {emp.personalEmail && (
                  <div className="flex items-center gap-2 text-sm">
                    <Mail className="w-4 h-4 text-muted-foreground" />
                    <span className="break-all">{emp.personalEmail}</span>
                    <Badge variant="outline" className="text-[11px]">pessoal</Badge>
                  </div>
                )}
                {emp.personalPhone && (
                  <div className="flex items-center gap-2 text-sm">
                    <Phone className="w-4 h-4 text-muted-foreground" />
                    <span>{emp.personalPhone}</span>
                    <Badge variant="outline" className="text-[11px]">pessoal</Badge>
                  </div>
                )}
                {/* 19c: NIF e IBAN mascarados (PDAs partilhados) — "mostrar" por extenso */}
                {emp.nif && (
                  <div className="flex items-center gap-2 text-sm">
                    <CreditCard className="w-4 h-4 text-muted-foreground" />
                    <span>NIF: {showSensitive ? emp.nif : maskNif(emp.nif)}</span>
                    <button type="button" className="text-xs text-primary underline" onClick={() => setShowSensitive((v) => !v)}>{showSensitive ? "esconder" : "mostrar"}</button>
                  </div>
                )}
                {emp.nib && (
                  <div className="flex items-center gap-2 text-sm">
                    <Euro className="w-4 h-4 text-muted-foreground" />
                    <span className="break-all">IBAN: {showSensitive ? formatIban(emp.nib) : maskIban(emp.nib)}</span>
                    {!emp.nif && <button type="button" className="text-xs text-primary underline" onClick={() => setShowSensitive((v) => !v)}>{showSensitive ? "esconder" : "mostrar"}</button>}
                  </div>
                )}
                {emp.address && (
                  <div className="flex items-center gap-2 text-sm sm:col-span-2">
                    <MapPin className="w-4 h-4 text-muted-foreground" />
                    <span className="break-words">{emp.address}</span>
                  </div>
                )}
                {emp.nationality && (
                  <div className="flex items-center gap-2 text-sm">
                    <Shield className="w-4 h-4 text-muted-foreground" />
                    <span>{emp.nationality}</span>
                  </div>
                )}
                {emp.birthDate && (
                  <div className="flex items-center gap-2 text-sm">
                    <Calendar className="w-4 h-4 text-muted-foreground" />
                    <span>Nasc: {new Date(emp.birthDate).toLocaleDateString("pt-PT")}</span>
                  </div>
                )}
                {emp.department && (
                  <div className="flex items-center gap-2 text-sm">
                    <Building2 className="w-4 h-4 text-muted-foreground" />
                    <span>{emp.department}</span>
                  </div>
                )}
                <div className="flex items-center gap-2 text-sm">
                  <Building2 className={`w-4 h-4 ${emp.projectId ? "text-muted-foreground" : "text-amber-600"}`} />
                  {(() => {
                    const proj = (projectsList as any[]).find(p => p.id === emp.projectId);
                    if (!proj) return <span className="text-amber-600 font-medium">Sem centro de custos — editar para atribuir</span>;
                    return <span>Centro: <span className="font-medium">{proj.name}</span></span>;
                  })()}
                </div>
                {emp.monthlySalary && (
                  <div className="flex items-center gap-2 text-sm font-medium text-green-700">
                    <Euro className="w-4 h-4" />
                    <span>{parseFloat(String(emp.monthlySalary)).toFixed(2)}€/mês</span>
                  </div>
                )}
                {emp.contractType && (
                  <div className="flex items-center gap-2 text-sm">
                    <FileText className="w-4 h-4 text-muted-foreground" />
                    <span>{CONTRACT_LABELS[emp.contractType as ContractType]}</span>
                  </div>
                )}
                {emp.contractStart && (
                  <div className="flex items-center gap-2 text-sm">
                    <Calendar className="w-4 h-4 text-muted-foreground" />
                    <span>Desde {new Date(emp.contractStart).toLocaleDateString("pt-PT")}</span>
                  </div>
                )}
              </div>
            </div>
            {/* 19c: pedido de IBAN por aprovar — linha própria, largura toda (cabe no telemóvel) */}
            {access.canEditPersonal && <BankChangeCard employeeId={emp.id} />}
            {/* "Não enviar" (17g): WhatsApp e email automáticos/em massa, por pessoa — linha própria (cabe no telemóvel). */}
            <ContactPrefsRow employeeId={emp.id} noAutoWhatsapp={!!(emp as any).noAutoWhatsapp} noAutoEmail={!!(emp as any).noAutoEmail} canEdit={!!access.isRh} />
          </CardContent>
        </Card>
      ) : (
        /* EDIT MODE */
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Editar Dados do Colaborador</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-start gap-6">
              <div className="relative">
                <Avatar className="w-24 h-24">
                  <AvatarImage src={emp.photoUrl ?? undefined} />
                  <AvatarFallback className="text-2xl bg-primary/10 text-primary">
                    {(editForm.fullName || emp.fullName).split(" ").map((n: string) => n[0]).join("").slice(0, 2).toUpperCase()}
                  </AvatarFallback>
                </Avatar>
                {access.canEditPersonal && (
                  <Button
                    size="icon"
                    variant="outline"
                    className="absolute -bottom-2 -right-2 w-7 h-7 rounded-full"
                    aria-label="Alterar fotografia"
                    onClick={() => photoRef.current?.click()}
                  >
                    <Camera className="w-3 h-3" />
                  </Button>
                )}
                <input ref={photoRef} type="file" className="hidden" accept="image/*" onChange={handlePhoto} />
              </div>
              <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <Label>Nome Completo *</Label>
                  <Input value={editForm.fullName} onChange={e => ef("fullName", e.target.value)} />
                </div>
                {access.canEditContract && (
                  <div>
                    <Label>Email <span className="text-xs text-muted-foreground">{editForm.position === "extra" ? "(login)" : "(trabalho — login e Multipark)"}</span></Label>
                    <Input type="email" value={editForm.email} onChange={e => ef("email", e.target.value)} placeholder={editForm.position === "extra" ? "email@gmail.com" : "nome@multipark.pt"} />
                  </div>
                )}
                <div>
                  <Label>Telefone{editForm.position !== "extra" && <span className="text-xs text-muted-foreground"> (trabalho)</span>}</Label>
                  <Input value={editForm.phone} onChange={e => ef("phone", e.target.value)} placeholder="+351 9XX XXX XXX" />
                </div>
                {editForm.position !== "extra" && (
                  <>
                    <div>
                      <Label>Email pessoal <span className="text-xs text-muted-foreground">(só para contacto)</span></Label>
                      <Input type="email" value={editForm.personalEmail ?? ""} onChange={e => ef("personalEmail", e.target.value)} placeholder="nome@gmail.com" readOnly={!access.canEditContract} disabled={!access.canEditContract} title={!access.canEditContract ? "Só um administrador pode alterar o email pessoal (liga a ficha à conta)." : undefined} />
                    </div>
                    <div>
                      <Label>Telefone pessoal <span className="text-xs text-muted-foreground">(só para contacto)</span></Label>
                      <Input value={editForm.personalPhone ?? ""} onChange={e => ef("personalPhone", e.target.value)} placeholder="+351 9XX XXX XXX" />
                    </div>
                  </>
                )}
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <Label>NIF</Label>
                <Input value={editForm.nif} onChange={e => ef("nif", e.target.value)} placeholder="123456789" />
              </div>
              <div>
                <Label>NIB / IBAN</Label>
                <Input value={editForm.nib} onChange={e => ef("nib", e.target.value)} placeholder="PT50..." />
                {!access.canChangeIban && <p className="text-[11px] text-muted-foreground mt-1">Mudar o IBAN fica à espera da aprovação do RH (back office ou administrador); o atual mantém-se até lá.</p>}
              </div>
              <div className="sm:col-span-2">
                <Label>Morada</Label>
                <Input value={editForm.address} onChange={e => ef("address", e.target.value)} placeholder="Rua, nº, cidade" />
              </div>
              <div>
                <Label>Data de Nascimento</Label>
                <Input type="date" value={editForm.birthDate} onChange={e => ef("birthDate", e.target.value)} />
              </div>
              <div>
                <Label>Nacionalidade</Label>
                <Input value={editForm.nationality} onChange={e => ef("nationality", e.target.value)} />
              </div>
              <div>
                <Label>N.º do documento de identificação</Label>
                <Input value={(editForm as any).idDocNumber ?? ""} onChange={e => ef("idDocNumber", e.target.value)} maxLength={32} placeholder="CC / BI / passaporte" />
              </div>
              <div>
                <Label>N.º da carta de condução</Label>
                <Input value={(editForm as any).drivingLicenseNumber ?? ""} onChange={e => ef("drivingLicenseNumber", e.target.value)} maxLength={32} />
              </div>
              {!access.canEditContract && !access.canManage && (
                <p className="sm:col-span-2 text-xs text-muted-foreground border rounded-md px-3 py-2 bg-muted/40">
                  Posto, centro de custos, contrato, salário e conta associada só podem ser alterados pelos RH (admin).
                </p>
              )}
              {!access.canEditContract && access.canManage && (
                <p className="sm:col-span-2 text-xs text-muted-foreground border rounded-md px-3 py-2 bg-muted/40">
                  Como supervisor da cidade mudas o posto (até team leader), o centro de custos e o contrato. O salário, o subsídio e a conta associada são com um administrador.
                </p>
              )}
              {(access.canEditContract || access.canManage) && (<>
              <div>
                <Label>Posto *</Label>
                <Select value={editForm.position} onValueChange={v => ef("position", v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(Object.entries(POSITION_LABELS) as [Position, string][]).filter(([k]) => access.canEditContract || SUPERVISOR_POSITIONS.includes(k) || k === editForm.position).map(([k, v]) => (
                      <SelectItem key={k} value={k}>{v}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {editForm.position === "extra" && (
                <div>
                  <Label>Nível Extra (1-5)</Label>
                  <Select value={String(editForm.extraLevel)} onValueChange={v => ef("extraLevel", parseInt(v))}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {[1, 2, 3, 4, 5].map(n => <SelectItem key={n} value={String(n)}>Nível {n}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              )}
              <div>
                <Label>Departamento</Label>
                <Input value={editForm.department} onChange={e => ef("department", e.target.value)} placeholder="Ex: Lisboa" />
              </div>
              <div className="sm:col-span-2">
                <Label>Centro de Custos *</Label>
                <Select
                  value={editForm.projectId ? String(editForm.projectId) : ""}
                  onValueChange={v => ef("projectId", parseInt(v))}
                >
                  <SelectTrigger className={!editForm.projectId ? "border-amber-400" : undefined}>
                    <SelectValue placeholder="Escolher centro de custos..." />
                  </SelectTrigger>
                  <SelectContent>
                    {sortProjectsHierarchical(projectsList as any[]).map((p: any) => (
                      <SelectItem key={p.id} value={String(p.id)}>
                        <span style={{ paddingLeft: `${p.__depth * 12}px` }} className="inline-flex items-center gap-2">
                          <Badge variant="outline" className={`text-[11px] ${LEVEL_COLOR[p.level ?? "project"] ?? ""}`}>
                            {LEVEL_LABEL[p.level ?? "project"] ?? p.level}
                          </Badge>
                          {p.name}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {!editForm.projectId && (
                  <p className="text-xs text-amber-600 mt-1">
                    Atribui um centro de custos para o colaborador entrar nas contas de RH/Anual.
                  </p>
                )}
              </div>
              <div>
                <Label>Tipo de Contrato</Label>
                <Select value={editForm.contractType} onValueChange={v => ef("contractType", v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(Object.entries(CONTRACT_LABELS) as [ContractType, string][]).map(([k, v]) => (
                      <SelectItem key={k} value={k}>{v}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Início do Contrato</Label>
                <Input type="date" value={editForm.contractStart} onChange={e => ef("contractStart", e.target.value)} />
              </div>
              {editForm.contractType === "fixed_term" && (
                <div>
                  <Label>Fim do Contrato</Label>
                  <Input type="date" value={editForm.contractEnd} onChange={e => ef("contractEnd", e.target.value)} />
                </div>
              )}
              {editForm.position !== "extra" && access.canEditContract && (
                <>
                  <div>
                    <Label>Salário Mensal (€)</Label>
                    <Input type="number" value={editForm.monthlySalary} onChange={e => ef("monthlySalary", e.target.value)} placeholder="1200.00" />
                  </div>
                  <div>
                    <Label>Sub. Alimentação (€/dia)</Label>
                    <Input type="number" value={editForm.mealAllowancePerDay} onChange={e => ef("mealAllowancePerDay", e.target.value)} placeholder="6.00" />
                  </div>
                </>
              )}
              {access.canEditContract && <div className="sm:col-span-2">
                <Label>Utilizador Associado</Label>
                <Select value={editForm.userId ? String(editForm.userId) : "none"} onValueChange={v => ef("userId", v === "none" ? null : parseInt(v))}>
                  <SelectTrigger><SelectValue placeholder="Nenhum" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Nenhum</SelectItem>
                    {allUsers.map((u: any) => (
                      <SelectItem key={u.id} value={String(u.id)}>{u.name ?? u.email} ({u.email})</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>}
              </>)}
            </div>
          </CardContent>
        </Card>
      )}

      <EmployeeAccessAvailability employeeId={employeeId} employeeName={emp.fullName} />
      <EmployeeAutoMail employeeId={employeeId} />

      {/* Tabs */}
      <Tabs defaultValue={(() => {
        // Atalhos do Perfil ("O meu ponto") pedem uma aba específica
        try {
          const t = sessionStorage.getItem("mp.hr.detailTab");
          if (t) { sessionStorage.removeItem("mp.hr.detailTab"); return t; }
        } catch { /* sem sessionStorage */ }
        return "documents";
      })()}>
        <TabsList className={`grid w-full ${access.canViewNotes ? "grid-cols-2 sm:grid-cols-4 h-auto" : "grid-cols-3"}`}>
          <TabsTrigger value="documents"><FileText className="w-4 h-4 mr-2" />Documentos</TabsTrigger>
          <TabsTrigger value="timerecords"><Clock className="w-4 h-4 mr-2" />Ponto</TabsTrigger>
          <TabsTrigger value="schedules"><Calendar className="w-4 h-4 mr-2" />Horário</TabsTrigger>
          {/* Jorge (7 out 2026): notas internas — chefia no seu âmbito; nunca na própria ficha */}
          {access.canViewNotes && <TabsTrigger value="notes"><NotebookPen className="w-4 h-4 mr-2" />Notas internas</TabsTrigger>}
        </TabsList>
        <TabsContent value="documents" className="mt-4">
          <DocumentsTab employeeId={employeeId} access={access} extraName={emp.position === "extra" ? emp.fullName : null}
            licence={licenceRelevant(emp.position, (data as any).licence) || access.canValidateDocuments
              ? { status: (data as any).licence ?? null, issuedAt: (emp as any).drivingLicenseIssuedAt ?? null, validatedAt: (emp as any).drivingLicenseValidatedAt ?? null }
              : undefined} />
        </TabsContent>
        <TabsContent value="timerecords" className="mt-4"><TimeRecordsTab employeeId={employeeId} canManage={!!access.canManage} isExtra={emp.position === "extra" || (emp as any).contractType === "extra"} /></TabsContent>
        <TabsContent value="schedules" className="mt-4 space-y-4"><PontoModeCard employeeId={employeeId} /><SchedulesTab employeeId={employeeId} /><ScheduleOverridesSection employeeId={employeeId} /></TabsContent>
        {access.canViewNotes && <TabsContent value="notes" className="mt-4"><EmployeeNotesPanel employeeId={employeeId} /></TabsContent>}
      </Tabs>
    </div>
  );
}

// ─── EXTRA RATES DIALOG ───────────────────────────────────────────────────────
function ExtraRatesDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const utils = trpc.useUtils();
  const { data: rates = [] } = trpc.rh.extraRates.list.useQuery();
  const update = trpc.rh.extraRates.update.useMutation({
    onSuccess: () => { utils.rh.extraRates.list.invalidate(); toast.success("Taxa atualizada!"); },
    onError: (e) => toast.error(e.message),
  });

  const [drafts, setDrafts] = useState<Record<number, string>>({});

  useEffect(() => {
    const next: Record<number, string> = {};
    for (const r of rates) next[r.level] = String(r.hourlyRate);
    setDrafts(next);
  }, [rates]);

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader><DialogTitle>Taxas Horárias — Extras</DialogTitle></DialogHeader>
        <div className="space-y-3">
          {rates.map((r) => (
            <div key={r.level} className="flex items-center gap-3 flex-wrap">
              <Badge variant="outline" className="w-20 justify-center">Nível {r.level}</Badge>
              <Input
                type="number"
                step="0.01"
                value={drafts[r.level] ?? ""}
                onChange={(e) => setDrafts(d => ({ ...d, [r.level]: e.target.value }))}
                className="flex-1"
              />
              <span className="text-sm text-muted-foreground">€/h</span>
              <Button
                size="sm"
                variant="outline"
                disabled={update.isPending}
                onClick={() => update.mutate({ level: r.level, hourlyRate: drafts[r.level] ?? String(r.hourlyRate) })}
              >
                OK
              </Button>
            </div>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Fechar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── MAIN PAGE ────────────────────────────────────────────────────────────────
// ─── PAYROLL TAB ──────────────────────────────────────────────────────────────
const MONTH_NAMES = ["Janeiro","Fevereiro","Março","Abril","Maio","Junho","Julho","Agosto","Setembro","Outubro","Novembro","Dezembro"];

function PayrollPage({ onBack }: { onBack: () => void }) {
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [sortField, setSortField] = useState<string>("fullName");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const [sendingEmail, setSendingEmail] = useState(false);
  const [emailDialog, setEmailDialog] = useState(false);
  const [accountantEmail, setAccountantEmail] = useState("");

  const pdfMutation = trpc.rh.payrollPdf.useMutation();
  const emailMutation = trpc.rh.sendPayrollEmail.useMutation();
  const payslipMutation = trpc.rh.payslipPdf.useMutation();
  const allPayslipsMutation = trpc.rh.allPayslipsPdf.useMutation();
  const [generatingPayslips, setGeneratingPayslips] = useState(false);
  const [payslipResults, setPayslipResults] = useState<Array<{ fullName: string; url: string }> | null>(null);
  const [generatingFor, setGeneratingFor] = useState<number | null>(null);

  const payrollFilters = useGlobalFilters();
  const { data: payroll = [], isLoading } = trpc.rh.payroll.useQuery({ year, month, projectId: payrollFilters.projectId ?? undefined });
  const { user: payrollUser } = useAuth();
  const { data: runs = [] } = trpc.rh.payrollRuns.list.useQuery({ year, month });
  const runUtils = trpc.useUtils();
  const closeRun = trpc.rh.payrollRuns.create.useMutation({ onSuccess: (r) => { runUtils.rh.payrollRuns.invalidate(); toast.success(`Apuramento fechado (v${r.version}): ${r.employeesCount} pessoas, ${r.totalGross.toFixed(2)} € bruto${r.warningsCount ? ` · ${r.warningsCount} com avisos` : ""}`); }, onError: (e) => toast.error(e.message) });
  const approveRun = trpc.rh.payrollRuns.approve.useMutation({ onSuccess: () => { runUtils.rh.payrollRuns.invalidate(); toast.success("Fecho aprovado"); }, onError: (e) => toast.error(e.message) });
  const paidRun = trpc.rh.payrollRuns.markPaid.useMutation({ onSuccess: () => { runUtils.rh.payrollRuns.invalidate(); toast.success("Marcado como pago"); }, onError: (e) => toast.error(e.message) });
  const latestRun = runs.find((r: any) => r.status !== "void") ?? null;
  const warningsRows = (payroll as any[]).filter((r) => (r.warnings?.length ?? 0) > 0);

  const sorted = useMemo(() => {
    return [...payroll].sort((a: any, b: any) => {
      const va = a[sortField] ?? "";
      const vb = b[sortField] ?? "";
      if (typeof va === "number" && typeof vb === "number") return sortDir === "asc" ? va - vb : vb - va;
      return sortDir === "asc" ? String(va).localeCompare(String(vb)) : String(vb).localeCompare(String(va));
    });
  }, [payroll, sortField, sortDir]);

  const totals = useMemo(() => {
    return payroll.reduce((acc: any, r: any) => ({
      totalHours: acc.totalHours + r.totalHours,
      overtimeHours: acc.overtimeHours + (r.overtimeHours ?? 0),
      nightHours: acc.nightHours + (r.nightHours ?? 0),
      weekendHours: acc.weekendHours + (r.weekendHours ?? 0),
      baseSalary: acc.baseSalary + r.baseSalary,
      extraPayment: acc.extraPayment + r.extraPayment,
      overtimePayment: acc.overtimePayment + r.overtimePayment,
      nightPayment: acc.nightPayment + (r.nightPayment ?? 0),
      weekendPayment: acc.weekendPayment + (r.weekendPayment ?? 0),
      thirteenthProvision: acc.thirteenthProvision + r.thirteenthProvision,
      fourteenthProvision: acc.fourteenthProvision + (r.fourteenthProvision ?? 0),
      mealAllowance: acc.mealAllowance + (r.mealAllowance ?? 0),
      totalPayment: acc.totalPayment + r.totalPayment,
      tsuEmployee: acc.tsuEmployee + (r.tsuEmployee ?? 0),
      irsEstimate: acc.irsEstimate + (r.irsEstimate ?? 0),
      netEstimate: acc.netEstimate + (r.netEstimate ?? 0),
    }), { totalHours: 0, overtimeHours: 0, nightHours: 0, weekendHours: 0, baseSalary: 0, extraPayment: 0, overtimePayment: 0, nightPayment: 0, weekendPayment: 0, thirteenthProvision: 0, fourteenthProvision: 0, mealAllowance: 0, totalPayment: 0, tsuEmployee: 0, irsEstimate: 0, netEstimate: 0 });
  }, [payroll]);

  const toggleSort = (field: string) => {
    if (sortField === field) setSortDir(d => d === "asc" ? "desc" : "asc");
    else { setSortField(field); setSortDir("asc"); }
  };

  const SortHeader = ({ field, children }: { field: string; children: React.ReactNode }) => (
    <th className="px-3 py-2 text-left text-xs font-medium text-muted-foreground cursor-pointer hover:text-foreground select-none" onClick={() => toggleSort(field)}>
      <span className="flex items-center gap-1">{children} <ArrowUpDown className="w-3 h-3" /></span>
    </th>
  );

  const fmt = (v: number) => v.toLocaleString("pt-PT", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const exportPayrollCSV = () => {
    // Terminal (aeroporto): colunas só quando há horas de terminal no mês (desligado = CSV igual).
    const withTerminal = sorted.some((r: any) => (r.terminalHours ?? 0) > 0);
    const headers = ["Nome","Posto","Departamento","NIF","NIB","Horas","Dias","Salário Base","Pag. Extra", ...(withTerminal ? ["H.Terminal","Pag. Terminal (incl.)"] : []),"H.Extra","Pag. H.Extra","H.Noturnas","Pag. Noturnas","H.FDS","Pag. FDS","Prov. 13º","Prov. 14º","Sub. Alim.","Total"];
    const rows = sorted.map((r: any) => [
      r.fullName, r.position, r.department ?? "", r.nif ?? "", r.nib ?? "",
      r.totalHours, r.daysWorked, fmt(r.baseSalary), fmt(r.extraPayment),
      ...(withTerminal ? [r.terminalHours ?? 0, fmt(r.terminalPayment ?? 0)] : []),
      r.overtimeHours, fmt(r.overtimePayment),
      r.nightHours ?? 0, fmt(r.nightPayment ?? 0),
      r.weekendHours ?? 0, fmt(r.weekendPayment ?? 0),
      fmt(r.thirteenthProvision), fmt(r.fourteenthProvision ?? 0),
      fmt(r.mealAllowance ?? 0), fmt(r.totalPayment)
    ]);
    const csv = toCsv(headers, rows); // escape de ; " quebras e fórmulas (=,+,-,@)
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = `folha_ordenados_${year}_${String(month).padStart(2,"0")}.csv`; a.click();
    URL.revokeObjectURL(url);
  };

  const exportTimesheetCSV = () => {
    const headers = ["Nome","Posto","Departamento","Horas Totais","Dias Trabalhados","Horas Extra","Valor/Hora"];
    const rows = sorted.map((r: any) => [
      r.fullName, r.position, r.department ?? "",
      r.totalHours, r.daysWorked, r.overtimeHours, fmt(r.hourlyRate)
    ]);
    const csv = toCsv(headers, rows); // escape de ; " quebras e fórmulas (=,+,-,@)
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = `folha_ponto_${year}_${String(month).padStart(2,"0")}.csv`; a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3 flex-wrap">
        <Button variant="ghost" onClick={onBack}><ChevronLeft className="w-4 h-4 mr-1" /> Voltar</Button>
        <Wallet className="w-5 h-5 text-primary" />
        <h2 className="text-xl font-semibold">Folha de Ordenados</h2>
      </div>

      {/* Estado do mês: apuramento provisório → fecho → aprovado → pago */}
      <div className={`rounded-md border px-3 py-2 text-sm flex flex-wrap items-center gap-3 ${latestRun?.status === "paid" ? "border-emerald-200 bg-emerald-50" : latestRun?.status === "approved" ? "border-sky-200 bg-sky-50" : latestRun ? "border-amber-200 bg-amber-50" : "border-muted bg-muted/40"}`} role="status">
        <span className="font-medium">
          {!latestRun ? "Apuramento provisório — sem fecho deste mês" : latestRun.status === "draft" ? `Fecho v${latestRun.version} por aprovar` : latestRun.status === "approved" ? `Fecho v${latestRun.version} aprovado` : `Fecho v${latestRun.version} pago${latestRun.paymentRef ? ` (${latestRun.paymentRef})` : ""}`}
        </span>
        {latestRun && <span className="text-xs text-muted-foreground">{latestRun.employeesCount} pessoas · {Number(latestRun.totalGross).toFixed(2)} € bruto{latestRun.warningsCount ? ` · ${latestRun.warningsCount} com avisos` : ""} · {fmtPTDateTime(latestRun.createdAt)}</span>}
        {warningsRows.length > 0 && <span className="text-xs text-amber-800">{warningsRows.length} pessoa(s) com avisos no apuramento (turnos por rever, vínculos parciais, níveis sem taxa)</span>}
        <span className="text-xs text-muted-foreground">Os valores ao vivo são uma ESTIMATIVA; só o fecho aprovado/pago conta como ordenado.</span>
        <div className="flex-1" />
        {(!latestRun || latestRun.status === "paid" || latestRun.status === "void") && (
          <Button size="sm" variant="outline" disabled={closeRun.isPending || payroll.length === 0} onClick={() => { if (confirm(`Fechar o apuramento de ${MONTH_NAMES[month - 1]} ${year} (versão imutável)?`)) closeRun.mutate({ year, month }); }}>Fechar apuramento</Button>
        )}
        {latestRun?.status === "draft" && payrollUser?.role === "super_admin" && (
          <Button size="sm" variant="outline" disabled={approveRun.isPending} onClick={() => approveRun.mutate({ id: latestRun.id })}>Aprovar</Button>
        )}
        {latestRun?.status === "draft" && (
          <Button size="sm" variant="ghost" disabled={closeRun.isPending} onClick={() => { if (confirm("Refazer o fecho com o cálculo atual (nova versão)?")) closeRun.mutate({ year, month }); }}>Refazer (nova versão)</Button>
        )}
        {latestRun?.status === "approved" && payrollUser?.role === "super_admin" && (
          <Button size="sm" variant="outline" disabled={paidRun.isPending} onClick={() => { const ref = prompt("Referência do pagamento (opcional):") ?? undefined; paidRun.mutate({ id: latestRun.id, paymentRef: ref || undefined }); }}>Marcar como pago</Button>
        )}
      </div>

      {/* Month/Year selector + Export buttons */}
      <div className="flex items-center gap-3 flex-wrap">
        <Select value={String(month)} onValueChange={v => setMonth(parseInt(v))}>
          <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
          <SelectContent>
            {MONTH_NAMES.map((m, i) => <SelectItem key={i} value={String(i + 1)}>{m}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={String(year)} onValueChange={v => setYear(parseInt(v))}>
          <SelectTrigger className="w-28"><SelectValue /></SelectTrigger>
          <SelectContent>
            {[2024, 2025, 2026, 2027].map(y => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}
          </SelectContent>
        </Select>
        <div className="flex-1" />
        <Button variant="outline" size="sm" onClick={exportTimesheetCSV}>
          <Download className="w-4 h-4 mr-2" /> Folha de Ponto
        </Button>
        <Button variant="outline" size="sm" onClick={exportPayrollCSV}>
          <Download className="w-4 h-4 mr-2" /> Folha de Ordenados
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={generatingPdf}
          onClick={async () => {
            setGeneratingPdf(true);
            try {
              const result = await pdfMutation.mutateAsync({ year, month });
              window.open(result.url, "_blank");
              toast.success("PDF gerado com sucesso!");
            } catch (e: any) { toast.error(e.message ?? "Erro ao gerar PDF"); }
            setGeneratingPdf(false);
          }}
        >
          <FileText className="w-4 h-4 mr-2" /> {generatingPdf ? "A gerar..." : "PDF"}
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={generatingPayslips}
          onClick={async () => {
            setGeneratingPayslips(true);
            try {
              const result = await allPayslipsMutation.mutateAsync({ year, month });
              setPayslipResults(result.payslips);
              toast.success(`${result.count} recibos gerados!`);
            } catch (e: any) { toast.error(e.message ?? "Erro ao gerar recibos"); }
            setGeneratingPayslips(false);
          }}
        >
          <FileText className="w-4 h-4 mr-2" /> {generatingPayslips ? "A gerar..." : "Todos os Recibos"}
        </Button>
        <Button
          size="sm"
          disabled={sendingEmail}
          onClick={() => setEmailDialog(true)}
        >
          <Mail className="w-4 h-4 mr-2" /> Folha para o contabilista
        </Button>
      </div>

      {/* Email dialog */}
      {emailDialog && (
        <Dialog open onOpenChange={() => setEmailDialog(false)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Preparar a folha para o contabilista</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <div>
                <label className="text-sm font-medium">Email do contabilista</label>
                <Input
                  type="email"
                  placeholder="contabilista@exemplo.pt"
                  value={accountantEmail}
                  onChange={e => setAccountantEmail(e.target.value)}
                />
              </div>
              <p className="text-sm text-muted-foreground">
                Gera o PDF da folha de ordenados de {MONTH_NAMES[month - 1]} {year} e avisa o RH com o link.
                O envio ao contabilista ainda se faz à mão: o PDF abre num separador novo para o descarregares e enviares.
              </p>
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setEmailDialog(false)}>Cancelar</Button>
                <Button
                  disabled={!accountantEmail || sendingEmail}
                  onClick={async () => {
                    setSendingEmail(true);
                    // abre já o separador (no clique) para o browser não o bloquear
                    const w = window.open("", "_blank");
                    try {
                      const r = await emailMutation.mutateAsync({ year, month, email: accountantEmail });
                      if (r?.url) { if (w) w.location.href = r.url; else window.open(r.url, "_blank"); } else w?.close();
                      toast.success(`PDF gerado — envia-o ao contabilista (${accountantEmail}).`);
                      setEmailDialog(false);
                    } catch (e: any) { w?.close(); toast.error(e.message ?? "Erro ao gerar o PDF"); }
                    setSendingEmail(false);
                  }}
                >
                  {sendingEmail ? "A gerar..." : "Gerar PDF"}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}

      {/* Payslip results dialog */}
      {payslipResults && (
        <Dialog open onOpenChange={() => setPayslipResults(null)}>
          <DialogContent className="max-w-lg max-h-[80vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Recibos de Vencimento — {MONTH_NAMES[month - 1]} {year}</DialogTitle>
            </DialogHeader>
            <div className="space-y-2">
              <p className="text-sm text-muted-foreground">{payslipResults.length} recibos gerados com sucesso</p>
              {payslipResults.map((ps, i) => (
                <div key={i} className="flex items-center justify-between p-2 rounded-lg border hover:bg-muted/30">
                  <span className="text-sm font-medium truncate min-w-0">{ps.fullName}</span>
                  <Button variant="outline" size="sm" onClick={() => window.open(ps.url, "_blank")}>
                    <Download className="w-3 h-3 mr-1" /> PDF
                  </Button>
                </div>
              ))}
            </div>
            <div className="flex justify-end mt-4">
              <Button variant="outline" onClick={() => setPayslipResults(null)}>Fechar</Button>
            </div>
          </DialogContent>
        </Dialog>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Salários Base</p>
            <p className="text-xl font-bold">{fmt(totals.baseSalary)}€</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Prov. 13º + 14º</p>
            <p className="text-xl font-bold">{fmt(totals.thirteenthProvision + totals.fourteenthProvision)}€</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Sub. Alimentação</p>
            <p className="text-xl font-bold">{fmt(totals.mealAllowance)}€</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Noturnas + FDS</p>
            <p className="text-xl font-bold">{fmt(totals.nightPayment + totals.weekendPayment)}€</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Extras + H.Extra</p>
            <p className="text-xl font-bold">{fmt(totals.extraPayment + totals.overtimePayment)}€</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Total Bruto</p>
            <p className="text-xl font-bold text-primary">{fmt(totals.totalPayment)}€</p>
          </CardContent>
        </Card>
        <Card className="border-amber-200 bg-amber-50/30">
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">
              Estimativa Líquido <span className="text-[11px] text-amber-700">(TSU 11% + IRS 15%)</span>
            </p>
            <p className="text-xl font-bold text-amber-700">{fmt(totals.netEstimate)}€</p>
          </CardContent>
        </Card>
      </div>

      {/* Payroll table */}
      {isLoading ? (
        <div className="text-center py-12 text-muted-foreground">A calcular...</div>
      ) : sorted.length === 0 ? (
        <div className="text-center py-12 text-muted-foreground">
          <Banknote className="w-12 h-12 mx-auto mb-3 opacity-30" />
          <p>Nenhum colaborador ativo encontrado</p>
        </div>
      ) : (
        <Card>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b bg-muted/30">
                  <tr>
                    <SortHeader field="fullName">Nome</SortHeader>
                    <SortHeader field="position">Posto</SortHeader>
                    <th className="px-3 py-2 text-left text-xs font-medium text-muted-foreground">Dept.</th>
                    <SortHeader field="totalHours">Horas</SortHeader>
                    <SortHeader field="daysWorked">Dias</SortHeader>
                    <SortHeader field="baseSalary">Sal. Base</SortHeader>
                    <SortHeader field="extraPayment">Extra</SortHeader>
                    <SortHeader field="overtimeHours">H. Extra</SortHeader>
                    <SortHeader field="overtimePayment">Pag. H.Extra</SortHeader>
                    <SortHeader field="nightPayment">Noturnas</SortHeader>
                    <SortHeader field="weekendPayment">FDS</SortHeader>
                    <SortHeader field="thirteenthProvision">Prov. 13º</SortHeader>
                    <SortHeader field="fourteenthProvision">Prov. 14º</SortHeader>
                    <SortHeader field="mealAllowance">Sub. Alim.</SortHeader>
                    <SortHeader field="totalPayment">Total</SortHeader>
                    <SortHeader field="netEstimate">Líq. est.</SortHeader>
                    <th className="px-3 py-2 text-center text-xs font-medium text-muted-foreground">Recibo</th>
                  </tr>
                </thead>
                <tbody>
                  {sorted.map((r: any) => (
                    <tr key={r.employeeId} className="border-b hover:bg-muted/20">
                      <td className="px-3 py-2 font-medium">{r.fullName}</td>
                      <td className="px-3 py-2">
                        <Badge className={`text-xs ${POSITION_COLORS[r.position as Position]}`}>
                          {POSITION_LABELS[r.position as Position]}
                          {r.isExtra && r.extraLevel ? ` N${r.extraLevel}` : ""}
                        </Badge>
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">{r.department ?? "—"}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmt(r.totalHours)}h</td>
                      <td className="px-3 py-2 text-right tabular-nums">{r.daysWorked}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{r.isExtra ? "—" : fmt(r.baseSalary) + "€"}</td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {r.isExtra ? fmt(r.extraPayment) + "€" : "—"}
                        {r.isExtra && (r.terminalHours ?? 0) > 0 && (
                          <div className="text-[11px] text-sky-700 dark:text-sky-300 whitespace-nowrap" title="Horas de terminal (aeroporto), pagas à taxa do nível seguinte — já incluídas no valor">
                            incl. {fmt(r.terminalHours)}h terminal × {fmt(r.terminalHourlyRate ?? 0)}€
                          </div>
                        )}
                        {r.isExtra && (r.terminalPendingHours ?? 0) > 0 && (
                          <div className="text-[11px] text-amber-700 whitespace-nowrap" title="Terminal por confirmar: pagas como normais até o RH confirmar na ficha → Ponto">
                            {fmt(r.terminalPendingHours)}h terminal por confirmar
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{r.isExtra ? "—" : fmt(r.overtimeHours) + "h"}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{r.isExtra ? "—" : fmt(r.overtimePayment) + "€"}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{r.isExtra ? "—" : fmt(r.nightPayment ?? 0) + "€"}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{r.isExtra ? "—" : fmt(r.weekendPayment ?? 0) + "€"}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{r.isExtra ? "—" : fmt(r.thirteenthProvision) + "€"}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{r.isExtra ? "—" : fmt(r.fourteenthProvision ?? 0) + "€"}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{r.isExtra ? "—" : fmt(r.mealAllowance ?? 0) + "€"}</td>
                      <td className="px-3 py-2 text-right tabular-nums font-semibold text-primary">{fmt(r.totalPayment)}€</td>
                      <td className="px-3 py-2 text-right tabular-nums text-amber-700">{fmt(r.netEstimate ?? 0)}€</td>
                      <td className="px-3 py-2 text-center">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 w-7 p-0"
                          disabled={generatingFor === r.employeeId}
                          onClick={async (e) => {
                            e.stopPropagation();
                            setGeneratingFor(r.employeeId);
                            try {
                              const result = await payslipMutation.mutateAsync({ year, month, employeeId: r.employeeId });
                              window.open(result.url, "_blank");
                            } catch (err: any) { toast.error(err.message ?? "Erro ao gerar recibo"); }
                            setGeneratingFor(null);
                          }}
                        >
                          {generatingFor === r.employeeId ? (
                            <span className="animate-spin">⏳</span>
                          ) : (
                            <FileText className="w-4 h-4" />
                          )}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t-2 bg-muted/30 font-semibold">
                  <tr>
                    <td className="px-3 py-2" colSpan={3}>Totais</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmt(totals.totalHours)}h</td>
                    <td className="px-3 py-2"></td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmt(totals.baseSalary)}€</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmt(totals.extraPayment)}€</td>
                    <td className="px-3 py-2"></td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmt(totals.overtimePayment)}€</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmt(totals.nightPayment)}€</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmt(totals.weekendPayment)}€</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmt(totals.thirteenthProvision)}€</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmt(totals.fourteenthProvision)}€</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmt(totals.mealAllowance)}€</td>
                    <td className="px-3 py-2 text-right tabular-nums font-bold text-primary">{fmt(totals.totalPayment)}€</td>
                    <td className="px-3 py-2 text-right tabular-nums font-bold text-amber-700">{fmt(totals.netEstimate)}€</td>
                    <td></td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

// O RECRUTAMENTO (recursos-humanos@) está nos Leads de Extras (17g-4 — Jorge,
// 2 out 2026: "fica tudo junto nas leads"); components/RecruitmentSection.

export default function HRPage() {
  const queryString = useSearch();
  const [, navigate] = useLocation();
  const { user } = useAuth();
  const userRole = user?.role ?? "user";
  // 41c: quem não vê a lista do RH (extra, condutor, conta sem posto…) abre
  // logo a SUA ficha — antes o condutor caía numa lista vazia/com erro.
  const isExtra = userRole === "extra" || userRole === "user" || !can(user as any, "rh", "view");
  // 41c: o supervisor gere o RH da cidade (cria, importa) — os botões aparecem a quem tem "gerir".
  const canManageRh = can(user as any, "rh", "manage");
  const canSalaries = can(user as any, "rh_salarios", "view");
  // Plano 63 (passo 10b): RH → Fins de semana, só com FINS_DE_SEMANA ligado (supervisor, back office, admin).
  const { data: weekendsStatus } = trpc.rh.weekends.status.useQuery(undefined, { enabled: canManageRh && !isExtra, staleTime: 60_000 });

  // Extra users: show only their own profile
  const { data: myEmployee, isLoading: myLoading, error: myError, refetch: refetchMe, isFetching: myFetching } = trpc.rh.me.useQuery(undefined, { enabled: isExtra });

  // Filtros persistem à navegação (sessionStorage) — voltar de uma ficha ou de
  // outra página mantém pesquisa, posto, conta, ativo/inativo e projeto.
  const [search, setSearch] = usePersistedState("hr.search", "");
  const [showCreate, setShowCreate] = useState(false);
  const [showRates, setShowRates] = useState(false);
  const [selectedId, setSelectedId] = usePersistedState<number | null>("hr.selectedId", null);
  const [filterPosition, setFilterPosition] = usePersistedState<string>("hr.position", "all");
  const [filterAccount, setFilterAccount] = usePersistedState<string>("hr.account", "all");
  const [filterActive, setFilterActive] = usePersistedState<string>("hr.active", "active");
  // Jorge (7 out 2026): estado da carta e "Documentos por validar".
  const [filterLicence, setFilterLicence] = usePersistedState<string>("hr.licence", "all");
  const [filterDocs, setFilterDocs] = usePersistedState<string>("hr.docs", "all");
  // Separador Colaboradores/Extras/Recrutamento também persiste — voltar de
  // uma ficha de extra mantém-nos nos Extras (bug reportado pelo Jorge)
  const [activeTab, setActiveTab] = usePersistedState<string>("hr.tab", "employees");
  // D46: cartões (com foto) ou lista — escolha guardada neste aparelho.
  const [hrView, setHrView] = useViewPref("hr", "cards");
  // O Recrutamento (recursos-humanos@) passou para os Leads de Extras (17g-4).
  useEffect(() => { if (activeTab === "recrutamento") setActiveTab("employees"); }, [activeTab, setActiveTab]);
  const isAdminRole = userRole === "admin" || userRole === "super_admin";
  // Para admins, os agentes por ligar vivem no separador Ligações
  useEffect(() => { if (isAdminRole && activeTab === "agentes") setActiveTab("ligacoes"); }, [isAdminRole, activeTab, setActiveTab]);
  const [showPayroll, setShowPayroll] = useState(false);
  // Pauta do Rafael (7 out 2026): pedir os documentos em falta aos extras (em grupo).
  const [showDocsRequest, setShowDocsRequest] = useState(false);
  const canRequestDocs = can(user as any, "rh", "edit");
  const [showImport, setShowImport] = useState(false);
  const [showDashboard, setShowDashboard] = useState(false);
  // Plano 63 (10a): RH → Horários por rever (quem gere o RH)
  const [showScheduleReview, setShowScheduleReview] = useState(false);
  const [showUsers, setShowUsers] = useState(false);

  useEffect(() => {
    const raw = new URLSearchParams(queryString).get('employeeId');
    const id = raw && /^\d+$/.test(raw) ? Number(raw) : null;
    if (id == null || !Number.isSafeInteger(id) || id <= 0 || isExtra) return;
    setSelectedId(id);
    setShowUsers(false);
    setShowPayroll(false);
    setShowDashboard(false);
    setShowScheduleReview(false);
  }, [queryString, isExtra, setSelectedId]);

  // Filtro GLOBAL de cidade/centro (topo da app) aplicado também ao RH
  const globalFilters = useGlobalFilters();
  const { data: employees = [], isLoading } = trpc.rh.list.useQuery({
    // 49c: "Inativos e desativados" e "Candidatos" são as fichas não ativas (separadas abaixo).
    isActive: filterActive === "inactive" || filterActive === "candidates" ? false : true,
    position: filterPosition !== "all" ? filterPosition : undefined,
    projectId: globalFilters.projectId ?? undefined,
  }, { enabled: !isExtra });
  const { data: docStatus = {} } = trpc.rh.documents.allStatus.useQuery(undefined, { enabled: !isExtra });
  // Diretório do Workspace (foto, cargo, telefone) para a equipa interna (os extras não têm conta do Workspace).
  const directory = useDirectoryLookup(isExtra ? [] : (employees as any[]).filter((r) => r.employee.position !== "extra").map((r) => r.employee.email));

  // Extra users go directly to their profile
  if (isExtra) {
    // Lote 46: a carregar ≠ erro ≠ conta sem ficha (antes as três diziam
    // "o seu perfil ainda não foi criado").
    if (myLoading) return <div className="p-8 text-center text-muted-foreground">A carregar a tua ficha…</div>;
    if (myError) {
      return (
        <div className="max-w-md mx-auto py-10 px-4">
          <QueryErrorNote error={myError} onRetry={() => refetchMe()} retrying={myFetching} what="a tua ficha" />
        </div>
      );
    }
    if (!myEmployee) return <NoLinkedRecordNotice email={user?.email} />;
    return <><ComeBackCard /><EmployeeDetail employeeId={myEmployee.employee.id} onBack={() => navigate("/perfil")} /></>;
  }

  const docSummaryOf = (id: number): DocsSummaryView | undefined => (docStatus as Record<number, DocsSummaryView>)[id];
  const filtered = employees.filter((row) => {
    const e = row.employee;
    const matchesSearch = e.fullName.toLowerCase().includes(search.toLowerCase()) ||
      (e.email ?? "").toLowerCase().includes(search.toLowerCase()) ||
      (e.department ?? "").toLowerCase().includes(search.toLowerCase());
    const matchesAccount = filterAccount === "all" ? true
      : filterAccount === "with" ? !!e.userId
      : !e.userId;
    const matchesLicence = filterLicence === "all" || (row as any).licence === filterLicence;
    // 49c: os candidatos (fichas da app, por aprovar) não se misturam com os inativos.
    const isCandidate = !!(row as any).candidate;
    if (filterActive === "candidates" ? !isCandidate : filterActive === "inactive" && isCandidate) return false;
    const docs = docSummaryOf(e.id);
    const matchesDocs = filterDocs === "all" ? true
      : filterDocs === "to_validate" ? (docs?.pendingCount ?? 0) > 0
      : !!docs && docs.total > docs.present;
    return matchesSearch && matchesAccount && matchesLicence && matchesDocs;
  });

  if (showPayroll) {
    return <PayrollPage onBack={() => setShowPayroll(false)} />;
  }

  if (showDashboard) {
    return <RhDashboardPage onBack={() => setShowDashboard(false)} />;
  }

  if (showScheduleReview) {
    return <ScheduleReviewPage onBack={() => setShowScheduleReview(false)} onOpenEmployee={(id) => { setShowScheduleReview(false); setSelectedId(id); }} />;
  }

  if (showUsers) {
    return <UsersPage onBack={() => setShowUsers(false)} />;
  }

  if (selectedId !== null) {
    return <EmployeeDetail key={selectedId} employeeId={selectedId} onBack={() => { setSelectedId(null); navigate('/rh', { replace: true }); }} />;
  }

  const exportEmployeesCSV = () => {
    const headers = ["Nome","Email","Telefone","Email pessoal","Telefone pessoal","NIF","NIB","Morada","Posto","Departamento","Contrato","Salário","Conta Ativa"];
    const rows = filtered.map(({ employee: e }) => [
      e.fullName, e.email ?? "", e.phone ?? "", e.personalEmail ?? "", e.personalPhone ?? "", e.nif ?? "", e.nib ?? "",
      e.address ?? "", POSITION_LABELS[e.position as Position] ?? e.position,
      e.department ?? "", CONTRACT_LABELS[(e.contractType ?? "permanent") as ContractType] ?? e.contractType,
      e.monthlySalary ? parseFloat(String(e.monthlySalary)).toFixed(2) : "",
      e.userId ? "Sim" : "Não"
    ]);
    const csv = toCsv(headers, rows); // escape de ; " quebras e fórmulas (=,+,-,@)
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = `lista_funcionarios_${new Date().toISOString().split("T")[0]}.csv`; a.click();
    URL.revokeObjectURL(url);
  };

  const employeesList = filtered.filter(({ employee: e }) => e.position !== "extra");
  const extrasList = filtered.filter(({ employee: e }) => e.position === "extra");

  const renderCard = ({ employee: emp, licence, candidate }: { employee: any; licence?: LicenceStatus; candidate?: boolean }) => (
    <Card
      key={emp.id}
      className="cursor-pointer hover:shadow-md transition-shadow"
      onClick={() => setSelectedId(emp.id)}
    >
      <CardContent className="p-4">
        <div className="flex items-center gap-3">
          <Avatar className="w-12 h-12">
            <AvatarImage src={emp.photoUrl ?? directoryInfoFor(directory, emp.email)?.photoUrl ?? undefined} referrerPolicy="no-referrer" />
            <AvatarFallback className="bg-primary/10 text-primary font-semibold">
              {emp.fullName.split(" ").map((n: string) => n[0]).join("").slice(0, 2).toUpperCase()}
            </AvatarFallback>
          </Avatar>
          <div className="flex-1 min-w-0">
            <p className="font-semibold truncate">{emp.fullName}</p>
            {directoryInfoFor(directory, emp.email)?.jobTitle && (
              <p className="text-[11px] text-muted-foreground truncate" title="Cargo no diretório Google">{directoryInfoFor(directory, emp.email)!.jobTitle}</p>
            )}
            <div className="mt-1 flex flex-wrap gap-1">
              <Badge className={`text-xs ${POSITION_COLORS[emp.position as Position]}`}>
                {POSITION_LABELS[emp.position as Position]}
                {emp.position === "extra" && emp.extraLevel ? ` N${emp.extraLevel}` : ""}
              </Badge>
              {licenceRelevant(emp.position, licence) && <LicenceBadge status={licence} />}
              <PersonStateBadge emp={emp} candidate={candidate} />
            </div>
          </div>
        </div>
        <div className="mt-3 space-y-1">
          {emp.email && (
            <p className="text-xs text-muted-foreground flex items-center gap-1 truncate">
              <Mail className="w-3 h-3 shrink-0" /> <span className="truncate">{emp.email}</span>
            </p>
          )}
          {directoryInfoFor(directory, emp.email)?.phone && (
            <p className="text-xs text-muted-foreground flex items-center gap-1 truncate" title="Telefone no diretório Google">
              <Phone className="w-3 h-3 shrink-0" /> <span className="truncate">{directoryInfoFor(directory, emp.email)!.phone}</span>
            </p>
          )}
          {emp.department && (
            <p className="text-xs text-muted-foreground flex items-start gap-1" title={emp.department}>
              <Building2 className="w-3 h-3 shrink-0 mt-0.5" /> <span className="line-clamp-2 break-words min-w-0">{emp.department}</span>
            </p>
          )}
          {emp.monthlySalary && (
            <p className="text-xs font-medium text-green-700 flex items-center gap-1">
              <Euro className="w-3 h-3 shrink-0" /> <span className="tabular-nums">{parseFloat(String(emp.monthlySalary)).toLocaleString("pt-PT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}€/mês</span>
            </p>
          )}
          {emp.userId ? (
            <p className="text-xs text-blue-700 flex items-center gap-1">
              <Shield className="w-3 h-3 shrink-0" /> Conta ativa
            </p>
          ) : (
            <p className="text-xs text-orange-700 flex items-center gap-1">
              <AlertTriangle className="w-3 h-3 shrink-0" /> Sem conta
            </p>
          )}
          {(() => {
            const status = docSummaryOf(emp.id);
            if (!status) return null;
            const missing = status.total - status.present;
            const toValidate = status.pendingCount > 0 && (
              <span className="ml-1 rounded bg-amber-100 px-1 text-[11px] font-medium text-amber-800 dark:bg-amber-950/50 dark:text-amber-200">{status.pendingCount} por validar</span>
            );
            if (missing === 0) return (
              <p className="text-xs text-green-700 flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3 shrink-0" /> Docs completos{toValidate}
              </p>
            );
            return (
              <p className="text-xs text-orange-700 flex items-center gap-1">
                <AlertTriangle className="w-3 h-3 shrink-0" /> {missing} doc{missing > 1 ? "s" : ""} em falta{toValidate}
              </p>
            );
          })()}
        </div>
      </CardContent>
    </Card>
  );

  /** D46: a mesma ficha em lista (tabela), com a foto. */
  const renderTable = (list: Array<{ employee: any; licence?: LicenceStatus; candidate?: boolean }>) => (
    <div className="overflow-x-auto rounded-lg border bg-card">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-xs uppercase text-muted-foreground">
            <th className="w-12 py-2 px-2"></th>
            <th className="text-left py-2 px-2">Nome</th>
            <th className="text-left py-2 px-2">Posto</th>
            <th className="text-left py-2 px-2">Email</th>
            <th className="text-left py-2 px-2">Departamento</th>
            <th className="text-left py-2 px-2">Conta</th>
            <th className="text-left py-2 px-2">Carta</th>
            <th className="text-left py-2 px-2">Documentos</th>
          </tr>
        </thead>
        <tbody>
          {list.map(({ employee: emp, licence, candidate }) => {
            const dir = directoryInfoFor(directory, emp.email);
            const docs = docSummaryOf(emp.id);
            return (
              <tr key={emp.id} className="border-b last:border-0 hover:bg-muted/40 cursor-pointer" onClick={() => setSelectedId(emp.id)}>
                <td className="py-2 px-2">
                  <Avatar className="w-9 h-9">
                    <AvatarImage src={emp.photoUrl ?? dir?.photoUrl ?? undefined} referrerPolicy="no-referrer" />
                    <AvatarFallback className="bg-primary/10 text-primary text-xs font-semibold">
                      {emp.fullName.split(" ").map((n: string) => n[0]).join("").slice(0, 2).toUpperCase()}
                    </AvatarFallback>
                  </Avatar>
                </td>
                <td className="py-2 px-2 min-w-[10rem]">
                  <button type="button" className="font-medium text-left hover:underline" onClick={(e) => { e.stopPropagation(); setSelectedId(emp.id); }}>{emp.fullName}</button>
                  <span className="ml-1.5 inline-flex flex-wrap gap-1 align-middle"><PersonStateBadge emp={emp} candidate={candidate} /></span>
                  {dir?.jobTitle && <div className="text-[11px] text-muted-foreground truncate max-w-[16rem]">{dir.jobTitle}</div>}
                </td>
                <td className="py-2 px-2 whitespace-nowrap">
                  <Badge className={`text-xs ${POSITION_COLORS[emp.position as Position]}`}>
                    {POSITION_LABELS[emp.position as Position]}{emp.position === "extra" && emp.extraLevel ? ` N${emp.extraLevel}` : ""}
                  </Badge>
                </td>
                <td className="py-2 px-2 max-w-[14rem] truncate text-muted-foreground" title={emp.email ?? undefined}>{emp.email ?? "—"}</td>
                <td className="py-2 px-2 max-w-[14rem] truncate text-muted-foreground" title={emp.department ?? undefined}>{emp.department ?? "—"}</td>
                <td className="py-2 px-2 whitespace-nowrap text-xs">
                  {emp.userId ? <span className="text-blue-700">Conta ativa</span> : <span className="text-orange-700">Sem conta</span>}
                </td>
                <td className="py-2 px-2 whitespace-nowrap">{licenceRelevant(emp.position, licence) ? <LicenceBadge status={licence} /> : <span className="text-xs text-muted-foreground">—</span>}</td>
                <td className="py-2 px-2 whitespace-nowrap text-xs">
                  {!docs ? <span className="text-muted-foreground">—</span>
                    : <span className={docs.total === docs.present ? (docs.pendingCount ? "text-amber-700 dark:text-amber-300" : "text-green-700") : "text-orange-700"}>{docsSummaryLabel(docs)}</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="space-y-6 max-w-7xl mx-auto w-full">
      {/* D49: pedidos de IBAN por aprovar (back office e administradores) */}
      {["backoffice", "supervisor", "admin", "super_admin"].includes(userRole) && <PendingBankChangesCard onOpen={(id) => { setSelectedId(id); setShowUsers(false); setShowPayroll(false); setShowDashboard(false); }} />}
      {/* Header com novo colaborador destacado + dropdown de ações */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="text-muted-foreground text-sm">Gestão de colaboradores, ponto e documentação</p>
        <div className="flex items-center gap-2 flex-wrap">
          {canManageRh && (
            <Button onClick={() => setShowCreate(true)} size="sm">
              <UserPlus className="w-4 h-4 mr-2" /> Novo Colaborador
            </Button>
          )}
          <FeriasMapButton />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm">
                <MoreVertical className="w-4 h-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              {userRole === "super_admin" && (
                <DropdownMenuItem onClick={() => setShowDashboard(true)}>
                  <BarChart3 className="w-4 h-4 mr-2" /> Dashboard de RH
                </DropdownMenuItem>
              )}
              {canManageRh && (
                <DropdownMenuItem onClick={() => setShowScheduleReview(true)}>
                  <CalendarCheck className="w-4 h-4 mr-2" /> Horários por rever
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onClick={exportEmployeesCSV}>
                <Download className="w-4 h-4 mr-2" /> Exportar lista (CSV)
              </DropdownMenuItem>
              {/* 41c: só o que o servidor deixa a quem vê (antes apareciam a todos e davam "sem permissão") */}
              {canSalaries && (
                <DropdownMenuItem onClick={() => setShowPayroll(true)}>
                  <Wallet className="w-4 h-4 mr-2" /> Folha de Ordenados
                </DropdownMenuItem>
              )}
              {canSalaries && (
                <DropdownMenuItem onClick={() => setShowRates(true)}>
                  <Euro className="w-4 h-4 mr-2" /> Taxas Extra
                </DropdownMenuItem>
              )}
              {weekendsStatus?.canManage && (
                <DropdownMenuItem onClick={() => navigate("/rh/fins-de-semana")}>
                  <Calendar className="w-4 h-4 mr-2" /> Fins de semana
                </DropdownMenuItem>
              )}
              {canManageRh && (
                <DropdownMenuItem onClick={() => setShowImport(true)}>
                  <Upload className="w-4 h-4 mr-2" /> Importar Extras (CSV)
                </DropdownMenuItem>
              )}
              {can(user as any, "utilizadores", "view") && (
                <DropdownMenuItem onClick={() => setShowUsers(true)}>
                  <Shield className="w-4 h-4 mr-2" /> Utilizadores e Permissões
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <HRStatsBar />

      {/* Aviso de dados em falta nos FIXOS (o que trava a folha de ordenados) */}
      {(() => {
        if (filterActive !== "active") return null;
        const fixosIncompletos = employees
          .filter(({ employee: e }: any) => e.position !== "extra" && e.contractType !== "partner_company")
          .map(({ employee: e }: any) => {
            const faltas: string[] = [];
            if (!e.monthlySalary || parseFloat(String(e.monthlySalary)) === 0) faltas.push("salário");
            if (!e.nif) faltas.push("NIF");
            if (!e.nib) faltas.push("NIB");
            return { nome: e.fullName, id: e.id, faltas };
          })
          .filter((x) => x.faltas.length > 0);
        if (fixosIncompletos.length === 0) return null;
        return (
          <Card className="border-amber-300 bg-amber-50/60">
            <CardContent className="p-3 text-sm">
              <p className="font-medium text-amber-800 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4" /> {fixosIncompletos.length} colaborador(es) fixo(s) com dados em falta para a folha de ordenados:
              </p>
              <p className="text-xs text-amber-700 mt-1">
                {fixosIncompletos.slice(0, 8).map((x) => `${x.nome} (${x.faltas.join(", ")})`).join(" · ")}
                {fixosIncompletos.length > 8 ? ` · +${fixosIncompletos.length - 8}` : ""}
              </p>
            </CardContent>
          </Card>
        );
      })()}

      {/* Filters */}
      <div className="flex gap-3 flex-wrap">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            className="pl-9"
            placeholder="Pesquisar colaborador..."
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>
        <Select value={filterPosition} onValueChange={setFilterPosition}>
          <SelectTrigger className="w-full sm:w-44"><SelectValue placeholder="Todos os postos" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todos os postos</SelectItem>
            {(Object.entries(POSITION_LABELS) as [Position, string][]).map(([k, v]) => (
              <SelectItem key={k} value={k}>{v}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={filterAccount} onValueChange={setFilterAccount}>
          <SelectTrigger className="w-full sm:w-40"><SelectValue placeholder="Conta" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todas as contas</SelectItem>
            <SelectItem value="with">Com conta</SelectItem>
            <SelectItem value="without">Sem conta</SelectItem>
          </SelectContent>
        </Select>
        {/* Ativos / desativados — os desativados mantêm histórico e podem ser reativados */}
        <Select value={filterActive} onValueChange={setFilterActive}>
          <SelectTrigger className="w-full sm:w-40"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="active">Ativos</SelectItem>
            <SelectItem value="inactive">Inativos e desativados</SelectItem>
            <SelectItem value="candidates">Candidatos (app)</SelectItem>
          </SelectContent>
        </Select>
        {/* Jorge (7 out 2026): carta e documentos por validar */}
        <Select value={filterLicence} onValueChange={setFilterLicence}>
          <SelectTrigger className="w-full sm:w-56" aria-label="Filtrar pela carta"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todas as cartas</SelectItem>
            {LICENCE_STATUSES.map((s) => <SelectItem key={s} value={s}>{LICENCE_STATUS_LABELS[s]}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={filterDocs} onValueChange={setFilterDocs}>
          <SelectTrigger className="w-full sm:w-56" aria-label="Filtrar pelos documentos"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todos os documentos</SelectItem>
            <SelectItem value="to_validate">Documentos por validar</SelectItem>
            <SelectItem value="missing">Documentos em falta</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Tabs Colaboradores / Extras */}
      {isLoading ? (
        <div className="text-center py-12 text-muted-foreground">A carregar colaboradores...</div>
      ) : (
        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <div className="flex flex-wrap items-center gap-2">
          <TabsList className="w-full max-w-full justify-start overflow-x-auto sm:w-auto">
            <TabsTrigger value="employees">
              Colaboradores <Badge variant="secondary" className="ml-2">{employeesList.length}</Badge>
            </TabsTrigger>
            <TabsTrigger value="extras">
              Extras <Badge variant="secondary" className="ml-2">{extrasList.length}</Badge>
            </TabsTrigger>
            {!isAdminRole && (
              <TabsTrigger value="agentes">
                Agentes s/ funcionário <UnlinkedAgentsBadge />
              </TabsTrigger>
            )}
            {isAdminRole && (
              <TabsTrigger value="ligacoes">Ligações</TabsTrigger>
            )}
          </TabsList>
          {activeTab === "extras" && canRequestDocs && filterActive === "active" && (
            <Button size="sm" variant="outline" className="sm:ml-auto" onClick={() => setShowDocsRequest(true)}>
              <FileText className="w-4 h-4 mr-2" /> Pedir documentos em falta
            </Button>
          )}
          {/* D46: cartões (com foto) ou lista */}
          {(activeTab === "employees" || activeTab === "extras") && <ViewToggle value={hrView} onChange={setHrView} className={activeTab === "extras" && canRequestDocs && filterActive === "active" ? "" : "sm:ml-auto"} />}
          </div>
          <TabsContent value="employees" className="mt-4">
            {employeesList.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground text-sm">
                Nenhum colaborador encontrado.
                <div><Button size="sm" variant="outline" className="mt-3" onClick={() => setShowCreate(true)}><UserPlus className="w-4 h-4 mr-2" /> Novo colaborador</Button></div>
              </div>
            ) : (
              hrView === "list" ? renderTable(employeesList) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {employeesList.map(renderCard)}
              </div>
              )
            )}
          </TabsContent>
          <TabsContent value="extras" className="mt-4">
            {extrasList.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground text-sm">Sem extras nesta categoria</div>
            ) : (
              hrView === "list" ? renderTable(extrasList) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {extrasList.map(renderCard)}
              </div>
              )
            )}
          </TabsContent>
          {!isAdminRole && (
            <TabsContent value="agentes" className="mt-4">
              <UnlinkedAgentsSection />
            </TabsContent>
          )}
          {isAdminRole && (
            <TabsContent value="ligacoes" className="mt-4">
              <IdentityLinksSection />
            </TabsContent>
          )}
        </Tabs>
      )}

      <CreateEmployeeDialog open={showCreate} onClose={() => setShowCreate(false)} />
      <ImportExtrasDialog open={showImport} onClose={() => setShowImport(false)} />
      <ExtraRatesDialog open={showRates} onClose={() => setShowRates(false)} />
      {showDocsRequest && <DocsRequestBulkDialog open={showDocsRequest} onOpenChange={setShowDocsRequest} projectId={globalFilters.projectId ?? null} />}
    </div>
  );
}

// ─── Importar extras via CSV ──────────────────────────────────────────────────

function ImportExtrasDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const utils = trpc.useUtils();
  const [csv, setCsv] = useState("");
  const [projectId, setProjectId] = useState<string>("");
  const { data: importProjects = [] } = trpc.projects.list.useQuery(undefined, { enabled: open });
  const cityProjects = useMemo(
    () => (importProjects as any[]).filter((p) => p.level === "city").sort((a, b) => String(a.name).localeCompare(String(b.name), "pt")),
    [importProjects],
  );
  useEffect(() => {
    if (!projectId && cityProjects.length === 1) setProjectId(String(cityProjects[0].id));
  }, [cityProjects, projectId]);
  const [report, setReport] = useState<{
    parsed: number;
    created: number;
    duplicates: { rowIndex: number; nome: string; reason: string }[];
    errors: { rowIndex: number; nome?: string; reason: string }[];
    unknownColumns: string[];
  } | null>(null);

  const importMutation = trpc.rh.importExtras.useMutation({
    onSuccess: (r) => {
      setReport(r);
      utils.rh.list.invalidate();
      utils.rh.stats.invalidate();
      if (r.created > 0) toast.success(`${r.created} extras criados`);
      if (r.duplicates.length > 0) toast.info(`${r.duplicates.length} já existiam — saltados`);
      if (r.errors.length > 0) toast.warning(`${r.errors.length} linhas com erro`);
    },
    onError: (e) => toast.error(e.message),
  });

  const handleFile = async (file: File | null) => {
    if (!file) return;
    const text = await file.text();
    setCsv(text);
    setReport(null);
  };

  const handleImport = () => {
    if (!csv.trim()) {
      toast.error("Cola um CSV ou seleciona um ficheiro.");
      return;
    }
    if (!projectId) {
      toast.error("Escolhe a cidade dos extras a importar.");
      return;
    }
    setReport(null);
    importMutation.mutate({ csv, projectId: Number(projectId) });
  };

  const TEMPLATE_HEADERS = [
    "nome",
    "nivel",
    "salario_mensal",
    "subsidio_alim_dia",
    "nif",
    "nib",
    "telefone",
    "email",
    "morada",
    "nacionalidade",
    "data_nascimento",
  ];
  const exampleCsv =
    TEMPLATE_HEADERS.join(",") +
    "\nJoão Silva,junior,800,7.63,123456789,PT50001801234567890123456,912345678,joao@example.pt,Rua Exemplo 1,Portuguesa,1990-05-15";

  const downloadTemplate = () => {
    // BOM ensures Excel opens with UTF-8 (preserves ç, ã, etc.)
    const csvBody = TEMPLATE_HEADERS.join(",") + "\n,,,,,,,,,,";
    const blob = new Blob(["﻿" + csvBody], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "modelo_extras.csv";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Importar Extras de CSV</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <div className="flex justify-end">
            <Button size="sm" variant="outline" onClick={downloadTemplate}>
              <Download className="w-3.5 h-3.5 mr-1" /> Descarregar modelo CSV
            </Button>
          </div>

          <div>
            <Label className="text-xs">Cidade (centro de custos) *</Label>
            <Select value={projectId} onValueChange={setProjectId}>
              <SelectTrigger className={`mt-1 ${!projectId ? "border-amber-400" : ""}`}>
                <SelectValue placeholder="Escolher cidade..." />
              </SelectTrigger>
              <SelectContent>
                {cityProjects.map((p: any) => (
                  <SelectItem key={p.id} value={String(p.id)}>{p.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground mt-1">
              Todos os extras do ficheiro ficam nesta cidade. Quem já tiver ficha (mesmo email, NIF ou telemóvel) é saltado.
            </p>
          </div>

          <div>
            <Label htmlFor="csv-file" className="text-xs">Ficheiro CSV</Label>
            <Input
              id="csv-file"
              type="file"
              accept=".csv,text/csv,text/plain"
              onChange={(e) => handleFile(e.target.files?.[0] ?? null)}
              className="mt-1"
            />
            <p className="text-xs text-muted-foreground mt-1">
              Cabeçalho obrigatório: <code>nome</code>, <code>nivel</code> (junior/senior/terminal/master).
              Opcional: <code>salario_mensal</code>, <code>subsidio_alim_dia</code>, <code>nif</code>, <code>nib</code>,{" "}
              <code>telefone</code>, <code>email</code>, <code>morada</code>, <code>nacionalidade</code>, <code>data_nascimento</code> (YYYY-MM-DD).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1">
            <ImportFromSheetButton purpose="extras" onCsv={(text) => { setCsv(text); setReport(null); }} />
            <span className="text-[11.5px] text-muted-foreground">Mesmas colunas; o conteúdo aparece abaixo para confirmares antes de importar.</span>
          </div>

          <div>
            <Label className="text-xs">Ou cola conteúdo CSV</Label>
            <textarea
              className="mt-1 w-full font-mono text-xs border rounded-md p-2 min-h-[120px] bg-card"
              value={csv}
              onChange={(e) => { setCsv(e.target.value); setReport(null); }}
              placeholder={exampleCsv}
            />
          </div>

          {report && (
            <div className="rounded-md border p-3 space-y-2 text-xs">
              <div>
                <strong>Resultado:</strong> {report.created} criados de {report.parsed} linhas.
              </div>
              {report.unknownColumns.length > 0 && (
                <div className="text-amber-700">
                  Colunas desconhecidas (ignoradas): {report.unknownColumns.join(", ")}
                </div>
              )}
              {report.duplicates.length > 0 && (
                <div className="text-amber-700">
                  <div className="font-medium">{report.duplicates.length} já existia(m) — saltado(s):</div>
                  <ul className="space-y-0.5 mt-1">
                    {report.duplicates.slice(0, 20).map((d, i) => (
                      <li key={i}>Linha {d.rowIndex} ({d.nome}): {d.reason}</li>
                    ))}
                    {report.duplicates.length > 20 && <li>...e mais {report.duplicates.length - 20}</li>}
                  </ul>
                </div>
              )}
              {report.errors.length > 0 && (
                <div className="text-red-700">
                  <div className="font-medium">{report.errors.length} erro(s):</div>
                  <ul className="space-y-0.5 mt-1">
                    {report.errors.slice(0, 20).map((e, i) => (
                      <li key={i}>
                        Linha {e.rowIndex}{e.nome ? ` (${e.nome})` : ""}: {e.reason}
                      </li>
                    ))}
                    {report.errors.length > 20 && (
                      <li>...e mais {report.errors.length - 20}</li>
                    )}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Fechar</Button>
          <Button onClick={handleImport} disabled={importMutation.isPending || !csv.trim() || !projectId}>
            {importMutation.isPending ? "A importar..." : "Importar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── AGENTES MULTIPARK SEM FUNCIONÁRIO (pedido Jorge 2026-08-06) ─────────────
// Agentes com atividade no histórico que não estão ligados a nenhum
// colaborador nem parceiro. Daqui liga-se a um colaborador existente, a um
// parceiro (agências que marcam pelo portal), ou cria-se o funcionário.
function UnlinkedAgentsBadge() {
  const { data } = trpc.multipark.unlinkedAgents.useQuery();
  const n = data?.rows.length ?? 0;
  if (n === 0) return null;
  return <Badge variant="secondary" className="ml-2">{n}</Badge>;
}

function UnlinkedAgentsSection() {
  const utils = trpc.useUtils();
  const { data: unlinked, isLoading } = trpc.multipark.unlinkedAgents.useQuery();
  const [showStale, setShowStale] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [group, setGroup] = useState<"equipa" | "parceiro">("equipa");
  const staleList = ((unlinked as any)?.stale ?? []).filter((a: any) => (a.group ?? "equipa") === group);
  const activeList = ((unlinked?.rows ?? []) as any[]).filter((a: any) => (a.group ?? "equipa") === group);
  const agents = showStale ? [...activeList, ...staleList] : activeList;
  const countOf = (g: string) => ((unlinked?.rows ?? []) as any[]).filter((a: any) => (a.group ?? "equipa") === g).length;
  const withSuggestion = agents.filter((a: any) => a.suggestion && (a.suggestion.by === "email"));
  const [accepting, setAccepting] = useState(false);
  const { data: employees = [] } = trpc.multipark.employeesForMapping.useQuery();
  const { data: partnershipsList = [] } = trpc.partnerships.list.useQuery({} as any);
  const refresh = () => { utils.multipark.unlinkedAgents.invalidate(); utils.multipark.employeesForMapping.invalidate(); };
  const mapMut = trpc.multipark.mapAgentToEmployee.useMutation({
    onSuccess: () => { refresh(); toast.success("Agente ligado ao colaborador"); },
    onError: (e) => toast.error(e.message),
  });
  const partnerMut = trpc.multipark.setAgentPartner.useMutation({
    onSuccess: () => { refresh(); toast.success("Agente ligado ao parceiro"); },
    onError: (e) => toast.error(e.message),
  });
  const createMut = trpc.multipark.createEmployeeFromAgent.useMutation({
    onSuccess: () => { refresh(); utils.rh.list.invalidate(); toast.success("Funcionário criado a partir do agente — completa a ficha (email, morada, nível)"); },
    onError: (e) => toast.error(e.message),
  });
  const { data: ignoredList = [] } = trpc.multipark.ignoredAgents.useQuery();
  const [showIgnored, setShowIgnored] = useState(false);
  const ignoreMut = trpc.multipark.ignoreAgent.useMutation({
    onSuccess: (_d, vars) => {
      refresh(); utils.multipark.ignoredAgents.invalidate();
      toast.success(vars.ignored ? "Marcado como \"não é funcionário\" — saiu da lista" : "Reposto na lista de agentes por ligar");
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <div className="space-y-3">
      <Card className="border-amber-200 bg-amber-50/40">
        <CardContent className="p-3 text-sm text-amber-900">
          Estes agentes mexeram em carros nos últimos {(unlinked as any)?.staleDays ?? 60} dias (lidos ao vivo da Multipark) e não estão ligados a ninguém.
          <strong> Equipa</strong>: liga à ficha da pessoa. <strong>Parceiros e agências</strong>: liga à parceria, para sabermos quando mexem em carros ou fazem reservas (não precisam de utilizador aqui).
          Onde houver sugestão (mesmo email ou nome parecido), aceita com um clique. Os de sistema e de teste já não aparecem.
          Liga cada um a um <strong>colaborador</strong>, a um <strong>parceiro</strong> (agências que marcam pelo portal),
          cria o funcionário — ou marca <strong>"não é funcionário"</strong> (testes, integrações, reservas de sistema) para o tirar da lista.
        </CardContent>
      </Card>
      {unlinked?.notice && (
        <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1">{unlinked.notice}</p>
      )}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Button size="sm" variant={group === "equipa" ? "selected" : "outline"} className="h-7 text-xs" onClick={() => setGroup("equipa")}>Equipa ({countOf("equipa")})</Button>
        <Button size="sm" variant={group === "parceiro" ? "selected" : "outline"} className="h-7 text-xs" onClick={() => setGroup("parceiro")}>Parceiros e agências ({countOf("parceiro")})</Button>
        {withSuggestion.length > 0 && (
          <Button size="sm" className="h-7 text-xs" disabled={accepting}
            onClick={async () => {
              if (!confirm(`Aceitar as ${withSuggestion.length} sugestão(ões) pelo email?`)) return;
              setAccepting(true);
              let n = 0;
              for (const a of withSuggestion) {
                try {
                  if (a.suggestion.type === "ficha") await mapMut.mutateAsync({ agentName: a.agentName, employeeId: a.suggestion.employeeId });
                  else await partnerMut.mutateAsync({ agentName: a.agentName, partnershipId: a.suggestion.partnershipId });
                  n++;
                } catch { /* o toast avisa */ }
              }
              setAccepting(false);
              toast.success(`${n} agente(s) ligados pelo email.`);
            }}>
            ✓ Aceitar todas as sugestões pelo email ({withSuggestion.length})
          </Button>
        )}
        {staleList.length > 0 && (
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setShowStale((v) => !v)}>
            {showStale ? "Esconder" : "Mostrar também"} os parados há mais de {(unlinked as any)?.staleDays ?? 60} dias ({staleList.length})
          </Button>
        )}
        {picked.size > 0 && (
          <Button size="sm" variant="destructive" className="h-7 text-xs" disabled={ignoreMut.isPending}
            onClick={async () => {
              if (!confirm(`Marcar ${picked.size} agente(s) como "não é funcionário"? Saem da lista (reversível).`)) return;
              for (const name of picked) { try { await ignoreMut.mutateAsync({ agentName: name, ignored: true }); } catch { /* o toast avisa */ } }
              setPicked(new Set());
            }}>
            🚫 Não é funcionário ({picked.size} selecionados)
          </Button>
        )}
      </div>
      {isLoading ? (
        <p className="text-sm text-muted-foreground">A carregar…</p>
      ) : agents.length === 0 ? (
        <Card><CardContent className="p-8 text-center text-muted-foreground">Todos os agentes estão ligados ✓</CardContent></Card>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="p-2 w-6"></th>
                <th className="p-2">Agente</th>
                <th className="p-2 text-right">Ações</th>
                <th className="p-2 text-right">In / Out / Mov</th>
                <th className="p-2">Última atividade</th>
                <th className="p-2">Sugestão</th>
                <th className="p-2">Ligar a</th>
              </tr>
            </thead>
            <tbody>
              {agents.map((a: any) => (
                <tr key={a.agentName} className="border-b hover:bg-muted/30 align-top">
                  <td className="p-2">
                    <input type="checkbox" checked={picked.has(a.agentName)} onChange={(e) => setPicked((prev) => { const n = new Set(prev); e.target.checked ? n.add(a.agentName) : n.delete(a.agentName); return n; })} />
                  </td>
                  <td className="p-2 font-medium max-w-[220px]">
                    <div className="[overflow-wrap:anywhere]">{a.agentName}</div>
                    {a.email && <div className="text-xs font-normal text-muted-foreground [overflow-wrap:anywhere]">{a.email}</div>}
                  </td>
                  <td className="p-2 text-right font-semibold tabular-nums">{a.total}</td>
                  <td className="p-2 text-right text-xs tabular-nums">
                    <span className="text-emerald-700">{a.checkins}</span> / <span className="text-blue-700">{a.checkouts}</span> / {a.movements}
                  </td>
                  <td className="p-2 text-xs text-muted-foreground">{a.lastSeen ? fmtPTDate(a.lastSeen) : "—"}</td>
                  <td className="p-2 text-xs">
                    {a.suggestion ? (
                      <div className="flex flex-col gap-1">
                        <span>{a.suggestion.type === "ficha" ? "Ficha" : "Parceria"}: <strong>{a.suggestion.name}</strong> <span className="text-muted-foreground">({a.suggestion.by === "email" ? "mesmo email" : "nome parecido"})</span></span>
                        <Button size="sm" variant="outline" className="h-7 text-xs w-fit" disabled={mapMut.isPending || partnerMut.isPending}
                          onClick={() => a.suggestion.type === "ficha"
                            ? mapMut.mutate({ agentName: a.agentName, employeeId: a.suggestion.employeeId })
                            : partnerMut.mutate({ agentName: a.agentName, partnershipId: a.suggestion.partnershipId })}>
                          ✓ Aceitar
                        </Button>
                      </div>
                    ) : <span className="text-muted-foreground">—</span>}
                  </td>
                  <td className="p-2">
                    <div className="flex flex-col gap-1">
                      <SearchableSelect
                        className="h-8 w-64"
                        value=""
                        onChange={(v: string) => v && mapMut.mutate({ agentName: a.agentName, employeeId: Number(v) })}
                        placeholder="— colaborador existente —"
                        options={(employees as any[]).map((e) => ({ value: String(e.id), label: e.fullName }))}
                      />
                      <div className="flex items-center gap-1.5">
                        <SearchableSelect
                          className="h-7 w-44 text-xs"
                          value=""
                          onChange={(v: string) => v && partnerMut.mutate({ agentName: a.agentName, partnershipId: Number(v) })}
                          placeholder="— parceiro —"
                          options={((partnershipsList as any[]) ?? []).map((pp: any) => ({ value: String(pp.id ?? pp.partnership?.id), label: pp.name ?? pp.partnership?.name ?? `#${pp.id}` }))}
                        />
                        <Button
                          size="sm" variant="outline" className="h-7 text-xs"
                          disabled={createMut.isPending}
                          onClick={() => { if (confirm(`Criar funcionário extra "${a.agentName}" (cidade Lisboa por defeito)?`)) createMut.mutate({ agentName: a.agentName }); }}
                        >
                          + Criar funcionário
                        </Button>
                        <Button
                          size="sm" variant="ghost" className="h-7 text-xs text-muted-foreground hover:text-red-600"
                          disabled={ignoreMut.isPending}
                          title="Teste, integração ou reserva de sistema — não é uma pessoa"
                          onClick={() => { if (confirm(`"${a.agentName}" não é funcionário nem parceiro? Sai da lista (reversível).`)) ignoreMut.mutate({ agentName: a.agentName, ignored: true }); }}
                        >
                          🚫 Não é funcionário
                        </Button>
                      </div>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Ignorados ("não é funcionário") — reversível */}
      {ignoredList.length > 0 && (
        <div className="space-y-2">
          <button
            type="button"
            className="text-xs text-muted-foreground hover:underline"
            onClick={() => setShowIgnored((v) => !v)}
          >
            {showIgnored ? "▾" : "▸"} {ignoredList.length} marcado(s) como "não é funcionário"
          </button>
          {showIgnored && (
            <div className="flex flex-wrap gap-2">
              {(ignoredList as string[]).map((name) => (
                <Badge key={name} variant="outline" className="gap-2 text-xs">
                  {name}
                  <button
                    type="button"
                    className="text-muted-foreground hover:text-foreground"
                    title="Repor na lista"
                    onClick={() => ignoreMut.mutate({ agentName: name, ignored: false })}
                  >
                    ↩
                  </button>
                </Badge>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * 19c: pedido de alteração do IBAN desta ficha. O próprio (ou o chefe) vê-o
 * mascarado e à espera; o RH vê o IBAN novo por extenso para conferir com o
 * comprovativo e aprova ou recusa. Até aprovar, a ficha mantém o IBAN antigo.
 */
function BankChangeCard({ employeeId }: { employeeId: number }) {
  const utils = trpc.useUtils();
  const q = trpc.rh.bankChange.forEmployee.useQuery({ employeeId }, { staleTime: 30_000 });
  const decide = trpc.rh.bankChange.decide.useMutation({
    onSuccess: (_r, v) => { toast.success(v.approve ? "IBAN aprovado e atualizado na ficha." : "Pedido recusado."); void utils.rh.bankChange.invalidate(); void utils.rh.byId.invalidate({ id: employeeId }); },
    onError: (e) => toast.error(e.message),
  });
  if (q.error) return <div className="mt-4"><QueryErrorNote error={q.error} onRetry={() => q.refetch()} retrying={q.isFetching} what="o pedido de IBAN" /></div>;
  const r = q.data?.request;
  if (!r) return null;
  const when = fmtPTDateTime(r.requestedAt);
  if (r.status !== "pending") {
    if (r.status === "rejected" && q.data?.canDecide === false) {
      return <div className="mt-4 text-xs text-muted-foreground">Último pedido de IBAN ({r.newMasked}) foi recusado{r.decisionNote ? `: ${r.decisionNote}` : ""}.</div>;
    }
    return null;
  }
  return (
    <div className="mt-4 rounded-md border border-amber-300 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 px-3 py-2 text-sm space-y-2" role="status">
      <div><b>Pedido de alteração do IBAN</b> — {r.oldMasked ?? "sem IBAN"} → {q.data?.canDecide && r.newIban ? <span className="font-mono">{formatIban(r.newIban)}</span> : r.newMasked}</div>
      <div className="text-xs">Pedido por {r.requestedByName ?? `#${r.requestedById}`} em {when}. {q.data?.canDecide ? "Confere com o documento \"Comprovativo NIB\" antes de aprovar." : "Até o RH aprovar, mantém-se o IBAN atual."}</div>
      {q.data?.canDecide && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={decide.isPending} onClick={() => { if (confirm("Aprovar e passar a pagar para este IBAN?")) decide.mutate({ requestId: r.id, approve: true }); }}>Aprovar</Button>
          <Button size="sm" variant="outline" disabled={decide.isPending} onClick={() => { const note = prompt("Motivo da recusa (opcional):") ?? undefined; decide.mutate({ requestId: r.id, approve: false, note }); }}>Recusar</Button>
        </div>
      )}
    </div>
  );
}

/**
 * 19c: pedidos de IBAN por aprovar (topo do RH, para quem os pode tratar).
 * Sem o aviso no sino (desligado por omissão), é aqui que o RH os vê.
 */
function PendingBankChangesCard({ onOpen }: { onOpen: (employeeId: number) => void }) {
  const q = trpc.rh.bankChange.pending.useQuery(undefined, { staleTime: 60_000 });
  if (q.error) return <QueryErrorNote error={q.error} onRetry={() => q.refetch()} retrying={q.isFetching} what="os pedidos de IBAN por aprovar" />;
  const rows = q.data ?? [];
  if (!rows.length) return null;
  return (
    <div className="rounded-md border border-amber-300 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 px-3 py-2 text-sm" role="status">
      <b>{rows.length} pedido(s) de IBAN por aprovar</b>
      <ul className="mt-1 space-y-0.5 text-xs">
        {rows.slice(0, 8).map((r) => (
          <li key={r.id}>
            <button type="button" className="underline" onClick={() => onOpen(r.employeeId)}>{r.employeeName ?? `#${r.employeeId}`}</button>
            {" "}— {r.oldMasked ?? "sem IBAN"} → {r.newMasked} · {fmtPTDateTime(r.requestedAt)}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** "Não enviar WhatsApp / email" (17g — Jorge, 2 out 2026): tudo o automático ou em massa; as conversas uma a uma continuam. */
function ContactPrefsRow({ employeeId, noAutoWhatsapp, noAutoEmail, canEdit }: { employeeId: number; noAutoWhatsapp: boolean; noAutoEmail: boolean; canEdit: boolean }) {
  const utils = trpc.useUtils();
  const save = trpc.rh.setContactPrefs.useMutation({
    onSuccess: () => { toast.success("Guardado."); void utils.rh.byId.invalidate({ id: employeeId }); },
    onError: (e) => toast.error(e.message),
  });
  if (!canEdit && !noAutoWhatsapp && !noAutoEmail) return null;
  // 19c (decisão do Jorge): só o RH (front/back office, administrador) liga ou desliga isto.
  const item = (label: string, checked: boolean, patch: (v: boolean) => { noAutoWhatsapp?: boolean; noAutoEmail?: boolean }) => (
    <label className="inline-flex items-center gap-2">
      <Switch checked={checked} disabled={!canEdit || save.isPending} onCheckedChange={(v) => save.mutate({ id: employeeId, ...patch(v) })} aria-label={label} />
      <span>{label}</span>
    </label>
  );
  return (
    <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm rounded-md border border-dashed px-3 py-2">
      {item("Não enviar WhatsApp", noAutoWhatsapp, (v) => ({ noAutoWhatsapp: v }))}
      {item("Não enviar email", noAutoEmail, (v) => ({ noAutoEmail: v }))}
      <span className="basis-full text-xs text-muted-foreground">
        Automáticos e em massa: disponibilidade, lembretes, escala, turno cancelado, difusões, formação. Responder uma a uma continua a funcionar.{!canEdit ? " Só o RH muda isto." : ""}
      </span>
    </div>
  );
}
