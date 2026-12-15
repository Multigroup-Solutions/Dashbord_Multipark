/**
 * O endereço antigo da central (a consola One Net como "Sugar CRM", e o toque)
 * saiu em dezembro de 2026. Aqui só se responde 410 ("acabou"), antes de ler o
 * corpo e sem tocar na base de dados: há consolas que ainda têm o CRM ligado e
 * continuam a chamar.
 */
import type { Express, Request, Response } from "express";
import { CENTRAL_RETIRED_PATHS } from "../shared/centralCalls";

export function centralRetired(_req: Request, res: Response): void {
  res.status(410).set("Cache-Control", "no-store")
    .json({ error: "gone", error_message: "Esta ligação foi retirada. Desliga o CRM na consola." });
}

/** Monta-se antes do express.json, nos dois entrypoints. */
export function registerCentralRetired(app: Express): void {
  app.use(CENTRAL_RETIRED_PATHS, centralRetired);
}
