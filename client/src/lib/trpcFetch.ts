/**
 * Quando a Vercel corta um pedido antes de chegar à função, responde em TEXTO
 * (ex.: 413 "Request Entity Too Large", 504 por demorar demais) e o tRPC
 * mostrava "Unexpected token 'R', "Request En"... is not valid JSON" (8 dez
 * 2026). Aqui uma resposta de erro que não é JSON vira uma mensagem legível.
 * Os erros normais do tRPC (sempre em JSON) passam como antes.
 */

export function nonJsonErrorMessage(status: number): string {
  if (status === 413) return "O envio é demasiado grande (máx. ~4 MB por pedido). Tira a foto com menos resolução, envia um PDF comprimido ou envia menos ficheiros de cada vez.";
  if (status === 504) return "O servidor demorou demasiado a responder. Tenta outra vez daqui a pouco.";
  if (status === 429) return "Demasiados pedidos seguidos. Espera um pouco e tenta outra vez.";
  return `O servidor respondeu com um erro (HTTP ${status}). Tenta outra vez daqui a pouco.`;
}

/** Deixa passar as respostas OK e os erros em JSON; as outras dão um erro legível. PURA (além de ler os cabeçalhos). */
export function assertTrpcResponse(res: Pick<Response, "ok" | "status" | "headers">): void {
  if (res.ok) return;
  const type = res.headers.get("content-type") ?? "";
  if (type.toLowerCase().includes("json")) return;
  throw new Error(nonJsonErrorMessage(res.status));
}
