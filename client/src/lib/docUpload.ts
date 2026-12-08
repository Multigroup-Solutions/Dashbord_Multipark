/**
 * Documentos de RH (ficha → Documentos e ecrã de bloqueio). A Vercel recusa
 * pedidos acima de ~4,5 MB com "Request Entity Too Large" em texto, e o
 * browser mostrava "Unexpected token 'R'… is not valid JSON" (8 dez 2026).
 * O base64 aumenta o ficheiro ~33%, por isso:
 *  - as fotos são reduzidas antes de enviar (2000 px, JPEG 0,85); PDFs ficam iguais;
 *  - nenhum ficheiro passa de ~3,2 MB (recusa-se aqui, com uma mensagem clara);
 *  - os ficheiros juntam-se em pedidos que cabem no limite: 2 ou 3 fotos
 *    continuam a ir num só pedido (uma entrega, como antes). A IA só lê no 1.º.
 */
import { compressImage } from "@/lib/compressImage";

/** Base64 por pedido: ~3,2 MB de ficheiro → ~4,3 MB, abaixo dos 4,5 MB da Vercel (com o JSON à volta). */
export const DOC_REQUEST_MAX_BASE64_CHARS = 4_300_000;
/** O mesmo que o `.max(10)` do rh.documents.uploadBatch — e o máximo por escolha (como antes). */
export const DOC_REQUEST_MAX_FILES = 10;
export const DOC_PICK_MAX_FILES = 10;

export type DocUploadFile = { fileBase64: string; mimeType: string; fileName: string };

export function docTooLargeMessage(names: string[]): string {
  const one = names.length === 1;
  return `${one ? "Ficheiro demasiado grande" : "Ficheiros demasiado grandes"} (máx. 3 MB cada): ${names.join(", ")}. `
    + "Tira a foto com menos resolução ou envia um PDF comprimido. Nada foi enviado.";
}

export const DOC_TOO_MANY_MESSAGE = `Escolhe até ${DOC_PICK_MAX_FILES} ficheiros de cada vez. Nada foi enviado.`;

/** Falhou a meio: diz o erro e QUAIS já entraram (para não os voltar a enviar). */
export function docPartialFailureMessage(err: unknown, sentNames: string[], fallback: string): string {
  const msg = (err as Error)?.message || fallback;
  if (!sentNames.length) return msg;
  return `${msg} Já ficaram carregados: ${sentNames.join(", ")} — envia só os restantes.`;
}

const toBase64 = (file: Blob, name: string) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
  r.onerror = () => reject(new Error(`Não foi possível ler o ficheiro "${name}". Escolhe-o outra vez (se está na nuvem, descarrega-o primeiro).`));
  r.readAsDataURL(file);
});

/** Reduz as fotos e passa a base64. `tooLarge` = nomes dos que não cabem num pedido. */
export async function prepareDocFiles(picked: File[]): Promise<{ files: DocUploadFile[]; tooLarge: string[] }> {
  const files: DocUploadFile[] = [];
  const tooLarge: string[] = [];
  for (const original of picked) {
    const file = original.type.startsWith("image/") ? await compressImage(original, 2000, 0.85) : original;
    // não vale a pena ler para base64 um ficheiro que já se sabe que não cabe
    if (Math.ceil(file.size / 3) * 4 > DOC_REQUEST_MAX_BASE64_CHARS) { tooLarge.push(original.name); continue; }
    const fileBase64 = await toBase64(file, original.name);
    files.push({ fileBase64, mimeType: file.type || "application/octet-stream", fileName: file.name.slice(0, 200) });
  }
  return { files, tooLarge };
}

/**
 * Junta os ficheiros, pela ordem escolhida (frente antes do verso), em pedidos
 * de até `maxChars` de base64 e `maxFiles` ficheiros. PURA.
 */
export function groupForRequests<T extends { fileBase64: string }>(
  files: T[],
  maxChars = DOC_REQUEST_MAX_BASE64_CHARS,
  maxFiles = DOC_REQUEST_MAX_FILES,
): T[][] {
  const groups: T[][] = [];
  let cur: T[] = [];
  let chars = 0;
  for (const f of files) {
    if (cur.length && (chars + f.fileBase64.length > maxChars || cur.length >= maxFiles)) {
      groups.push(cur);
      cur = [];
      chars = 0;
    }
    cur.push(f);
    chars += f.fileBase64.length;
  }
  if (cur.length) groups.push(cur);
  return groups;
}

/**
 * Envia os grupos em série. `skipAutofill` a partir do 2.º pedido: a IA lê só
 * o 1.º, como quando tudo ia num pedido. Pára no 1.º erro e devolve-o com os
 * nomes dos ficheiros que já entraram.
 */
export async function sendDocGroups<R>(
  files: DocUploadFile[],
  send: (group: DocUploadFile[], skipAutofill: boolean) => Promise<R>,
): Promise<{ results: R[]; sentNames: string[]; error: unknown | null }> {
  const results: R[] = [];
  const sentNames: string[] = [];
  const groups = groupForRequests(files);
  for (let i = 0; i < groups.length; i++) {
    try {
      results.push(await send(groups[i], i > 0));
    } catch (error) {
      return { results, sentNames, error };
    }
    sentNames.push(...groups[i].map((f) => f.fileName));
  }
  return { results, sentNames, error: null };
}
