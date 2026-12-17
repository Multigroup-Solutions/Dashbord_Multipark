/**
 * Ids da árvore da ajuda que mudaram de nome (antigo → novo). Os ids
 * (`pagina` ou `ficheiro.md#slug`) podem estar guardados noutros sítios —
 * Base de conhecimento (`help:<ficheiro>.md#<secção>`), perguntas de teste do
 * eval, histórico do Multis — por isso nunca desaparecem em silêncio: o
 * gerador (scripts/gen-ajuda.ts) guarda todos os que já existiram em
 * server/assistant/knowledgeTreeIds.json e falha se um deixar de existir sem
 * entrada aqui. `findHelpNode`/`openHelpNode` seguem estes aliases.
 *
 * Ao mudar o título de uma secção (ou mover/juntar), acrescenta
 * "ficheiro.md#slug-antigo": "ficheiro.md#slug-novo" (ou a página que ficou).
 */
export const HELP_ID_ALIASES: Readonly<Record<string, string>> = {
  // Plano 64 (PR B): as listas, o Dashboard das Operações e o Geral passaram a contar o mesmo.
  "operacoes-listas.md#porque-e-que-o-numero-e-diferente-do-dashboard": "operacoes-listas.md#as-listas-o-dashboard-e-o-geral-contam-o-mesmo",
  // Dez 2026: a ligação antiga da consola (Sugar CRM, toque e Xsi) saiu.
  "central.md#o-que-mostra": "central.md#historico-da-consola", // fase 2 da central: a página passou a ter separadores
  "central.md#quando-a-central-toca-no-dashboard": "central.md#aviso-no-ecra-quando-o-telefone-toca",
  "integracoes.md#central-vodafone-consola-one-net-so-o-super-admin": "integracoes.md#central-vodafone-so-o-super-admin",
  "integracoes.md#xsi-da-one-net-todas-as-linhas-telemoveis-incluidos": "integracoes.md#central-vodafone-so-o-super-admin",
};
