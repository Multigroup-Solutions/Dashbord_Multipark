/** Central Vodafone — prazos e códigos de erro da BD, iguais no recetor (centralOneNet.ts) e em quem interpreta os avisos (centralOneNetCalls.ts). */

/** Erros a abrir a ligação: a escrita nem chegou a ser enviada, por isso repetir não duplica. */
export const NOT_SENT = new Set(["ER_CON_COUNT_ERROR", "ER_TOO_MANY_USER_CONNECTIONS", "ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"]);
export const failure = (code: string) => Object.assign(new Error(code), { code });
/** Só o código do erro: a mensagem do drizzle traz os valores da consulta (telefones). */
export const errCode = (e: unknown): string => {
  const x = e as { code?: unknown; cause?: { code?: unknown }; name?: unknown } | null;
  return String(x?.cause?.code ?? x?.code ?? x?.name ?? "erro").slice(0, 60);
};
/** A ligação não abriu ou caiu (e não um erro da consulta, como a tabela não existir). */
export const connectionError = (e: unknown) => NOT_SENT.has(errCode(e)) || /^(PROTOCOL_\w+|E[A-Z]+)$/.test(errCode(e));
/** O resultado de `work`, ou um erro com este código ao fim de `ms`. O que ficar pendurado não dá rejeições por tratar. */
export async function within<T>(work: Promise<T>, ms: number, code: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_r, reject) => { timer = setTimeout(() => reject(failure(code)), Math.max(0, ms)); })]);
  } finally {
    clearTimeout(timer);
    work.catch(() => null);
  }
}
