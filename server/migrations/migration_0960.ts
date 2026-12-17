// Migration 0960 — Central Vodafone, fase 2: as chamadas que os avisos do
// portal One Net contam (server/centralOneNetCalls.ts), os números da central e
// quem os atende. `interpretedAt` NULL = aviso por
// interpretar. Só acrescenta; não toca em central_calls. Idempotente.
// `sessionId` e `target` são comparados letra a letra (utf8mb4_bin): são a chave.
// `originKey`: de que aviso vieram o outro número e o sentido (ganha o menor),
// para o resultado não depender da ordem em que os avisos são lidos.
const KEY_COLUMN = (name: string, size: number) => `\`${name}\` VARCHAR(${size}) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL`;

export const MIGRATION_0960_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS \`central_onenet_calls\` (
    \`id\` BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    ${KEY_COLUMN("sessionId", 128)},
    ${KEY_COLUMN("target", 64)},
    \`remoteRaw\` VARCHAR(64) NULL,
    \`remoteE164\` VARCHAR(20) NULL,
    \`internal\` TINYINT NOT NULL DEFAULT 0,
    \`direction\` VARCHAR(3) NULL,
    ${KEY_COLUMN("originKey", 48)},
    \`startedAt\` DATETIME(3) NOT NULL,
    \`connectedAt\` DATETIME(3) NULL,
    \`endedAt\` DATETIME(3) NULL,
    \`missedAt\` DATETIME(3) NULL,
    \`handledAt\` DATETIME NULL,
    \`handledByUserId\` INT NULL,
    UNIQUE KEY \`uq_central_onenet_calls\` (\`sessionId\`, \`target\`),
    KEY \`idx_central_onenet_calls_started\` (\`startedAt\`),
    KEY \`idx_central_onenet_calls_target\` (\`target\`, \`startedAt\`),
    KEY \`idx_central_onenet_calls_remote\` (\`remoteE164\`, \`startedAt\`)
  ) DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS \`central_numbers\` (
    ${KEY_COLUMN("target", 64)} PRIMARY KEY,
    \`name\` VARCHAR(80) NULL,
    \`createdAt\` DATETIME NOT NULL,
    \`updatedById\` INT NULL,
    \`updatedAt\` DATETIME NULL
  ) DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS \`central_number_people\` (
    \`id\` INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    ${KEY_COLUMN("target", 64)},
    \`userId\` INT NOT NULL,
    \`addedById\` INT NULL,
    \`addedAt\` DATETIME NOT NULL,
    \`removedById\` INT NULL,
    \`removedAt\` DATETIME NULL,
    UNIQUE KEY \`uq_central_number_people\` (\`target\`, \`userId\`),
    KEY \`idx_central_number_people_user\` (\`userId\`, \`removedAt\`)
  ) DEFAULT CHARSET=utf8mb4`,
  `ALTER TABLE \`central_onenet_events\` ADD COLUMN \`interpretedAt\` DATETIME NULL`,
  `ALTER TABLE \`central_onenet_events\` ADD INDEX \`idx_central_onenet_events_pending\` (\`interpretedAt\`, \`kind\`, \`id\`)`,
];

export const IDEMPOTENT_ERROR_CODES_0960 = new Set<string>(["ER_TABLE_EXISTS_ERROR", "ER_DUP_FIELDNAME", "ER_DUP_KEYNAME"]);
