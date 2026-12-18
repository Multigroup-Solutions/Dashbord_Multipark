import { fmtPhone } from "@/components/crm/crmUi";
/**
 * Um número da central como se mostra: o nome (pela ordem única do servidor),
 * "provável" quando o nome veio da extensão, e o curto. A quem não é super
 * admin, o servidor não manda o telefone dos números nossos: fica o curto, ou
 * "Número da central".
 */
export function centralNumberText(n: { target: string; code?: string | null; name: string | null; probable?: boolean }): string {
  const raw = n.code ?? (/^\+?\d+$/.test(n.target) ? n.target : null);
  const num = raw ? (raw.startsWith("+") ? fmtPhone(raw) : raw) : null;
  if (n.name) return `${n.name}${n.probable ? " (provável)" : ""}${num ? ` · ${num}` : ""}`;
  return num ?? "Número da central";
}
