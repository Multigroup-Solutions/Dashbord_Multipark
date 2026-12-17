/**
 * Central Vodafone — o browser à escuta do stream "o telefone está a tocar"
 * (server/centralCallStream.ts). Recusado ou fechado de vez, volta a ligar-se
 * aos 30 s.
 */
import { CENTRAL_CALL_STREAM_PATH } from "@shared/centralPhoneCalls";
import { CALL_STREAM_REOPEN_MS } from "@shared/whatsappCallSignal";

/**
 * `onSignal`: está na hora de perguntar o que está a tocar. É a cada sinal, mas
 * também sempre que a ligação abre (o que mudou entre duas ligações não dá
 * sinal) e quando é recusada (pode ter sido desligado). Devolve como parar.
 */
export function listenToCentralCalls(on: { signal: () => void; connected: (yes: boolean) => void }): () => void {
  if (typeof EventSource === "undefined") return () => undefined;
  let es: EventSource | null = null;
  let reopen: ReturnType<typeof setTimeout> | undefined;
  const open = () => {
    es = new EventSource(CENTRAL_CALL_STREAM_PATH);
    es.onopen = () => { on.connected(true); on.signal(); };
    for (const ev of ["ring", "ring-cleared"]) es.addEventListener(ev, () => on.signal());
    es.onerror = () => {
      on.connected(false);
      if (es?.readyState !== EventSource.CLOSED) return; // o browser volta a ligar-se sozinho
      on.signal();
      reopen = setTimeout(open, CALL_STREAM_REOPEN_MS);
    };
  };
  open();
  return () => { clearTimeout(reopen); es?.close(); on.connected(false); };
}
