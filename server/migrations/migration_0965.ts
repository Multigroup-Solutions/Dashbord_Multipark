// Migration 0965 — Central Vodafone, fase 3A: a lista de números da central
// (server/centralLines.ts). Uma LINHA (pessoa, mesa, PDA, fila, marca…) tem
// um ou mais NÚMEROS; cada número guarda a chave calculada pela mesma função da
// chamada (`centralTargetKey`). `central_imports` guarda cada importação,
// correção e edição com o estado de antes e de depois, para desfazer.
// Só cria tabelas; não altera dados. Idempotente.
//  - Unicidade só entre os números ativos: colunas geradas IF(active, chave, NULL)
//    com índice único (os NULL não colidem).
//  - `employeeId` tem exatamente este nome: a junção de fichas do RH
//    (server/employeeMerge.ts) passa-o para a ficha que fica.
//  - `version` em linhas e números: toda a escrita é compare-and-set.
const KEY = (name: string, size: number, nullable = false) => `\`${name}\` VARCHAR(${size}) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin ${nullable ? "NULL" : "NOT NULL"}`;

export const MIGRATION_0965_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS \`central_lines\` (
    \`id\` INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`oneNetName\` VARCHAR(120) NULL,
    \`displayName\` VARCHAR(80) NOT NULL,
    \`kind\` ENUM('pessoa','mesa','pda','portao','fila','marca','outra') NOT NULL DEFAULT 'outra',
    \`city\` VARCHAR(10) NULL,
    \`holder\` ENUM('colaborador','extra','nenhum') NOT NULL DEFAULT 'nenhum',
    \`employeeId\` INT NULL,
    \`nameSource\` ENUM('portal','manual') NOT NULL DEFAULT 'portal',
    \`kindSource\` ENUM('portal','manual') NOT NULL DEFAULT 'portal',
    \`active\` TINYINT NOT NULL DEFAULT 1,
    \`importId\` INT NULL,
    \`version\` INT NOT NULL DEFAULT 0,
    \`createdAt\` DATETIME NOT NULL,
    \`createdById\` INT NULL,
    \`updatedAt\` DATETIME NULL,
    \`updatedById\` INT NULL,
    KEY \`idx_central_lines_employee\` (\`employeeId\`)
  ) DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS \`central_line_numbers\` (
    \`id\` INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`lineId\` INT NOT NULL,
    \`device\` ENUM('fixo','telemovel','computador','empresa') NOT NULL,
    \`shortCode\` VARCHAR(20) NOT NULL,
    \`publicNumber\` VARCHAR(20) NULL,
    ${KEY("shortKey", 64)},
    ${KEY("publicKey", 64, true)},
    \`ambiguous\` TINYINT NOT NULL DEFAULT 0,
    \`source\` ENUM('portal','manual') NOT NULL DEFAULT 'portal',
    \`section\` VARCHAR(12) NULL,
    \`lineManual\` TINYINT NOT NULL DEFAULT 0,
    \`note\` VARCHAR(80) NULL,
    \`active\` TINYINT NOT NULL DEFAULT 1,
    \`offBy\` VARCHAR(12) NULL,
    \`importId\` INT NULL,
    \`version\` INT NOT NULL DEFAULT 0,
    \`createdAt\` DATETIME NOT NULL,
    \`createdById\` INT NULL,
    \`updatedAt\` DATETIME NULL,
    \`updatedById\` INT NULL,
    \`activeShortKey\` VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin GENERATED ALWAYS AS (IF(\`active\` = 1, \`shortKey\`, NULL)) STORED,
    \`activePublicKey\` VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin GENERATED ALWAYS AS (IF(\`active\` = 1, \`publicKey\`, NULL)) STORED,
    UNIQUE KEY \`uq_central_line_numbers_short\` (\`activeShortKey\`),
    UNIQUE KEY \`uq_central_line_numbers_public\` (\`activePublicKey\`),
    KEY \`idx_central_line_numbers_line\` (\`lineId\`)
  ) DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS \`central_imports\` (
    \`id\` INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`kind\` VARCHAR(12) NOT NULL,
    \`section\` VARCHAR(12) NULL,
    \`byUserId\` INT NULL,
    \`at\` DATETIME NOT NULL,
    \`summary\` VARCHAR(500) NULL,
    \`countsJson\` TEXT NULL,
    \`changesJson\` MEDIUMTEXT NULL,
    \`undoOfId\` INT NULL,
    \`undoneAt\` DATETIME NULL,
    \`undoneById\` INT NULL,
    KEY \`idx_central_imports_at\` (\`at\`)
  ) DEFAULT CHARSET=utf8mb4`,
];

export const IDEMPOTENT_ERROR_CODES_0965 = new Set<string>(["ER_TABLE_EXISTS_ERROR"]);
