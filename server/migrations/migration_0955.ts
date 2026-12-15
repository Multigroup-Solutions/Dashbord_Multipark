// Migration 0955 — Central Vodafone, "Integração CRM" do portal One Net (fase 1,
// observação): o acesso que o portal usa (uma linha, só o hash da palavra-passe)
// e cada pedido que chega, tal como chega e sem credenciais
// (server/centralOneNet.ts). Só acrescenta. Idempotente.
export const MIGRATION_0955_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS \`central_onenet_config\` (
    \`id\` TINYINT NOT NULL PRIMARY KEY,
    \`username\` VARCHAR(60) NOT NULL,
    \`secretHash\` CHAR(64) NOT NULL,
    \`createdById\` INT NULL,
    \`createdAt\` DATETIME NOT NULL,
    \`updatedById\` INT NULL,
    \`updatedAt\` DATETIME NOT NULL
  ) DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS \`central_onenet_events\` (
    \`id\` BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`at\` DATETIME(3) NOT NULL,
    \`kind\` VARCHAR(12) NOT NULL,
    \`method\` VARCHAR(8) NOT NULL,
    \`path\` VARCHAR(500) NOT NULL,
    \`paramsJson\` MEDIUMTEXT NULL,
    \`client\` VARCHAR(320) NULL,
    \`status\` SMALLINT NOT NULL,
    \`note\` VARCHAR(500) NULL,
    KEY \`idx_central_onenet_events_at\` (\`at\`),
    KEY \`idx_central_onenet_events_kind\` (\`kind\`, \`at\`)
  ) DEFAULT CHARSET=utf8mb4`,
];

export const IDEMPOTENT_ERROR_CODES_0955 = new Set<string>(["ER_TABLE_EXISTS_ERROR"]);
