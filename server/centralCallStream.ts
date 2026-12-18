/**
 * Central Vodafone — canal do aviso no ecrã por Server-Sent Events, igual ao das
 * chamadas do WhatsApp (server/whatsappCallStream.ts): o stream só diz "o
 * telefone X começou / deixou de tocar" (um id, sem dados pessoais) e o browser
 * pede `central.ringing` para saber quem é.
 *
 *  - Sessão e permissões: pelo mesmo `protectedProcedure` das outras leituras.
 *  - Interruptor desligado ou pessoa sem número atribuído → 204, sem mais
 *    consultas. Os números da pessoa leem-se uma vez por ligação (50 s).
 *  - De 2 em 2 s, uma leitura partilhada por todo o processo (`streamCallsFor`).
 */
import type { Express, Request, Response } from "express";
import { TRPCError } from "@trpc/server";
import { protectedProcedure, router } from "./_core/trpc";
import { requireAccess } from "./_core/access";
import { centralCallsVisibleTo, centralDb, centralErrCode, centralPopupEnabled, numbersOfUser, streamCallsFor } from "./centralOneNetCalls";
import { CENTRAL_CALL_STREAM_PATH } from "../shared/centralPhoneCalls";
import {
  CALL_STREAM_HARD_STOP_MS, CALL_STREAM_MAX_DB_ERRORS, CALL_STREAM_MAX_MS, CALL_STREAM_PING_MS, CALL_STREAM_RETRY_MS, CALL_STREAM_TICK_MS, diffRinging, formatSseEvent, ringingIds,
} from "../shared/whatsappCallSignal";

/**
 * Os números em que a pessoa deve ver o aviso; vazio = não há nada para ouvir.
 * Com "mostrar as chamadas à equipa" desligado, só o super admin (fase 3A).
 */
export async function popupNumbers(user: { id: number; role: string }): Promise<string[]> {
  requireAccess(user, "central", "view", { allowOwn: true });
  if (!(await centralPopupEnabled()) || !(await centralCallsVisibleTo(user))) return [];
  return numbersOfUser(await centralDb(), user.id);
}

/** Router interno (não faz parte do appRouter), só para a ligação passar pelo `protectedProcedure`. */
const streamAuthRouter = router({ central: router({ streamScope: protectedProcedure.query(({ ctx }) => popupNumbers(ctx.user)) }) });

async function streamNumbers(req: Request, res: Response): Promise<string[] | { status: number }> {
  try {
    const { createContext } = await import("./_core/context");
    return await streamAuthRouter.createCaller(await createContext({ req, res } as any)).central.streamScope();
  } catch (err) {
    if (err instanceof TRPCError && err.code === "UNAUTHORIZED") return { status: 401 };
    if (err instanceof TRPCError && err.code === "FORBIDDEN") return { status: 403 };
    console.warn("[central-chamadas] stream sem sessão validada:", centralErrCode(err));
    return { status: 503 };
  }
}

export async function handleCentralCallStream(req: Request, res: Response): Promise<void> {
  const startedAt = Date.now();
  const numbers = await streamNumbers(req, res);
  if (!Array.isArray(numbers)) { res.status(numbers.status).end(); return; }
  if (!numbers.length) { res.status(204).end(); return; }

  res.status(200);
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();

  let closed = false;
  res.on("close", () => { closed = true; });
  const finish = () => { if (!closed) { closed = true; res.end(); } };
  // Fecha aos 55 s mesmo com uma leitura da BD pendurada
  const hardStop = setTimeout(finish, Math.max(0, startedAt + CALL_STREAM_HARD_STOP_MS - Date.now()));
  const write = (chunk: string) => { if (!closed) res.write(chunk); };
  write(`retry: ${CALL_STREAM_RETRY_MS}\n: ligado\n\n`);

  const endAt = startedAt + CALL_STREAM_MAX_MS;
  let lastPing = Date.now();
  let prev = new Set<number>();
  let errors = 0;
  while (!closed && Date.now() < endAt) {
    try {
      const next = ringingIds((await streamCallsFor(await centralDb(), numbers)).map((c) => ({ id: c.id, status: c.state })));
      for (const ev of diffRinging(prev, next)) write(formatSseEvent(ev));
      prev = next;
      errors = 0;
    } catch (err) {
      errors += 1;
      if (errors >= CALL_STREAM_MAX_DB_ERRORS) { console.warn("[central-chamadas] BD indisponível, a fechar o stream:", centralErrCode(err)); break; }
    }
    if (Date.now() - lastPing >= CALL_STREAM_PING_MS) { write(": ping\n\n"); lastPing = Date.now(); }
    await new Promise((r) => setTimeout(r, Math.max(0, Math.min(CALL_STREAM_TICK_MS, endAt - Date.now()))));
  }
  clearTimeout(hardStop);
  finish();
}

/** Monta a rota nos dois entrypoints (Railway `index.ts` e Vercel `api-entry.ts`). */
export function registerCentralCallStreamRoute(app: Express): void {
  app.get(CENTRAL_CALL_STREAM_PATH, (req, res) => {
    handleCentralCallStream(req, res).catch((err) => {
      console.warn("[central-chamadas] stream falhou:", centralErrCode(err));
      if (!res.headersSent) res.status(500).end(); else res.end();
    });
  });
}
