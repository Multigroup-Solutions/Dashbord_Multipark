/**
 * Documentos de RH (ficha → Documentos e ecrã de bloqueio). A Vercel recusa
 * pedidos acima de ~4,5 MB com "Request Entity Too Large" em texto, e o
 * browser mostrava "Unexpected token 'R'… is not valid JSON" (8 dez 2026).
 * O base64 aumenta o ficheiro ~33%, por isso:
 *  - as fotos são reduzidas antes de enviar (2000 px, JPEG 0,85); PDFs ficam iguais;
 *  - nenhum ficheiro passa de ~3,2 MB (recusa-se aqui, com uma mensagem clara);
 *  - os ficheiros juntam-se em pedidos que cabem no limite: 2 ou 3 fotos
 *    continuam a ir num só pedido (uma entrega, como antes).
 */
import { compressImage } from "@/lib/compressImage";

/** Base64 por pedido: ~3,2 MB de ficheiro → ~4,3 MB, abaixo dos 4,5 MB da Vercel (com o JSON à volta). */
export const DOC_REQUEST_MAX_BASE64_CHARS = 4_300_000;
/** O mesmo que o `.max(10)` do rh.documents.uploadBatch. */
export const DOC_REQUEST_MAX_FILES = 10;

export type DocUploadFile = { fileBase64: string; mimeType: string; fileName: string };

export function docTooLargeMessage(names: string[]): string {
  const one = names.length === 1;
  return `${one ? "Ficheiro demasiado grande" : "Ficheiros demasiado grandes"} (máx. 3 MB cada): ${names.join(", ")}. `
    + "Tira a foto com menos resolução ou envia um PDF comprimido. Nada foi enviado.";
}

const toBase64 = (file: Blob) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
  r.onerror = () => reject(r.error);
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
    const fileBase64 = await toBase64(file);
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
