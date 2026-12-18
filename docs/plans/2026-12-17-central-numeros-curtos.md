# Plano — Central Vodafone: dar nome e dono aos números curtos (fase 3)

Data: 17 dez 2026 (v4.1, aprovado pelo auditor), com a decisão D6 de 18 dez. Base: main 3dd1b068 (fase 2).

> Cópia para o repositório. Todos os telefones, curtos e nomes de pessoas foram trocados por exemplos inventados; o inventário real do portal fica fora do repositório e só entra em produção pela importação do super admin.

## 1. O que o portal mostrou (resumo)
1. A Integração CRM do portal One Net não deixa escolher o formato do número: a tradução de curto para número tem de ser feita na dashboard.
2. A integração liga-se número a número.
3. O portal tem duas tabelas: **Números de utilizadores** (Número, Número curto, Nome de utilizador, Nome do grupo) e **Números da empresa** (Número, Número curto, Nome, Nome do grupo). Cada utilizador tem até 3 números: um público (fixo ou telemóvel) com curto de 3–4 algarismos ou com o próprio número de 9 algarismos como curto, um telemóvel, e o "Cliente PC" (computador, sem número público, curto de 4 a 8 algarismos). Há curtos de 9 algarismos diferentes do número público (ex. inventado: público 210000105, curto 910000399).
4. O nome do utilizador nem sempre bate com o curto; há nomes repetidos e genéricos ("Não atribuído", "WhatsApp", nomes que são só algarismos, "Reencaminhamento"). A regra antiga (4 algarismos sem nome → nome dos últimos 3) acerta em 1410 → 410 mas não noutros casos.
5. **Erro no código**: um curto de computador com 8 algarismos (ex. 12345678) era lido como número estrangeiro ("+12345678"); com 7 algarismos ficava texto cru. Efeito: uma chamada interna de um computador entrava nas Perdidas e procurava cliente e reserva.
6. Como tocam as chamadas: marcas com menu, filas de reservas que passam a uma mesa, filas de entregas que tocam por ordem em telemóveis e computadores, e linhas mortas (detalhe só no inventário local).

## 2. Testes no portal (o Jorge liga e faz as chamadas)
- **T1 — fila de reservas** (feito a 17 dez): pela fila chegam só `Connected`/`Disconnected` com `target` = o aparelho de quem atendeu; quando o menu passa a uma pessoa chega `IncomingCall` com `divert` = número da marca. Numa chamada interna as duas pontas têm o mesmo `sessionId`.
- **T2 — grupo que toca por ordem**: `sessionId` igual ou diferente em cada aparelho?
- **T3' — computador com curto novo**: o `remote` que chega e se o "Cliente PC" tem interruptor próprio.
- **T4 — duas ao mesmo tempo no mesmo aparelho.**
- **T5 — fila sem resposta**: chega algum aviso?
- Os resultados leem-se no cartão de Integrações (imagem do Jorge) ou com autorização pontual de leitura. No fim desliga-se o que foi ligado só para os testes.

## 3. Decisões do Jorge
- **D1.** Em que números fica a integração ligada (marcas, filas, mesas, entregas; os telemóveis pessoais só depois de uma nota aos colaboradores e do prazo D4).
- **D2.** Admin e super admin veem tudo; os restantes só as linhas a que o super admin os ligou; ninguém é ligado automaticamente.
- **D3.** Linhas mortas: importá-las como "inativa" (recomendado). *Na 3A a importação deixa tudo ativo; desativa-se à mão.*
- **D4.** Prazo de guarda dos números e dos avisos (sugerido: 12 meses). Por responder.
- **D5.** Quem edita a lista: só o super admin, até o Jorge decidir.
- **D6.** Resolvida a 18 dez: publicar a 3A **com o registo de chamadas ligado**, e com um interruptor novo, **Central Vodafone: mostrar as chamadas à equipa** (`CENTRAL_ONENET_TEAM`, desligado por omissão). Enquanto desligado, só o super admin vê as chamadas, as Perdidas, a contagem, o aviso no ecrã, o stream e os números; os outros (admin incluído, e quem está num número) recebem vazio, sem erro, e o ecrã mostra uma frase curta. Ligado: as regras de hoje e as da 3A.

## 4. Princípios técnicos
1. **A chave da chamada nunca depende da lista.** `readCentralNumber`/`centralTargetKey` continuam puras. Única mudança: sem espaço nem "+" à frente, até 8 algarismos = interno. Teste: o mesmo aviso dá a mesma chave com a lista vazia, cheia ou com a linha inativa.
2. **A linha resolve-se sempre ao ler**, nunca gravada na chamada. Cada número guarda `centralTargetKey(curto)` e `centralTargetKey(número público)`. **Chaves ambíguas** (curto de 9 algarismos diferente do público) servem só para dar nome ao `target`; nunca tornam um `remote` interno.
3. **A identidade de uma linha não é o nome.** Junta-se por nome exatamente igual e não genérico; os genéricos dão uma linha por número. Reimportar não muda números de linha às escondidas ("muda de linha" só com confirmação; o que foi mudado à mão nunca muda; o nome escrito à mão fica).
4. **Ordem do nome mostrado:** (1) `central_numbers.name`; (2) nome da linha escrito à mão; (3) colaborador ligado e ativo; (4) nome da linha do portal; (5) a extensão "provável" (4 algarismos → os 3 últimos; 5 algarismos acabados em "00" → os 3 primeiros), marcada. O `displayName` nasce do nome do portal sem sequências de 7 ou mais algarismos; sem nada, "Linha sem nome".

## 5. Fases

### Fase 3A — Lista de números e correção da leitura
- **Migração aditiva** (0965): `central_lines` (com `holder`, `employeeId`, `nameSource`, `kindSource`, `version`), `central_line_numbers` (unicidade só entre ativos por colunas geradas `IF(active, chave, NULL)`, `version`) e `central_imports` (antes/depois para desfazer). A aplicação verifica que nenhuma chave ativa fica em duas linhas.
- **Importar** (só super admin, Integrações → Central Vodafone): uma tabela de cada vez, colunas pelo cabeçalho, tabulações/";", CRLF, NBSP, "351…" sem "+"; erros com a linha. Pré-visualização (novas, mudadas, iguais, mudam de linha, agrupamentos, deixaram de vir só dentro da secção, perdidas que voltariam a contar). Desativar o que deixou de vir só com caixa explícita, e recusado acima de 20 %. Conflitos: o portal só ganha com confirmação. Compare-and-set com a versão da pré-visualização. Desfazer por id e por tipo, recusado se houve mudanças depois.
- **Editar à mão** (só super admin): nome, tipo, cidade, quem usa (colaborador com ficha ativa, fora empresas parceiras; extra com nome escrito à mão; ninguém), ativar e desativar, separar, mudar, juntar (recusa colaboradores diferentes), números manuais. Ligar a um colaborador é só identificação: não dá acesso a nada. Tudo em `central_imports` com o tipo 'edição' e o seu desfazer; desfazer compara os valores (apanha a junção de fichas do RH).
- **Curtos antigos**: colar "antigo;novo"; o antigo junta-se à linha do novo como número manual de computador, com a nota "curto antigo (até 17 dez)". Os manuais nunca entram em "deixaram de vir".
- **Leitura**: uma só `lineLabel` em `server/centralCallerNames.ts` e `server/centralRouter.ts` (nomes das chamadas, perdidas, aviso e lista de números). Um `remote` que seja número nosso ativo e não ambíguo é **Interna** antes de Equipa/Cliente/Contacto, não entra nas Perdidas (no SQL, antes do LIMIT) nem procura reserva; desativar a linha faz voltar a contar.
- **Dados antigos**: contagem das chaves "+" com exatamente 8 algarismos e ação "Corrigir chaves antigas" (cópia para desfazer; colisões ficam como estão e são listadas).
- **Privacidade na API**: a quem não é super admin nunca vai `employeeId`, `oneNetName`, `publicNumber` nem o telefone de um número nosso: vai o curto (ou uma marca opaca) e o nome; o filtro aceita a marca; `phone` vazio nas internas. Os telefones de clientes ficam como hoje.
- **Robustez**: sem as tabelas novas, a leitura volta à regra antiga sem erro.
- **Ajuda** (`docs/ajuda/central.md`, `docs/ajuda/integracoes.md`) e testes com números inventados.

#### Auditoria da 3A (87/100) e o que mudou
- **M1**: o curto sozinho não decide. O mesmo curto com outro número público fica em conflito; com a confirmação, o número antigo fica inativo e entra um novo na linha da pessoa nova. Um grupo com conflitos não muda o nome da linha. A pré-visualização lista as mudanças de número público e de nome (antes → depois).
- **M2**: o endereço da ficha de uma linha interna só vai ao super admin.
- **B1, B2**: "Corrigir chaves antigas" relê o `remoteRaw`; conta e corrige com a mesma condição, as colisões deixam de contar, corre por lotes de 500 com compare-and-set, e a contagem falha sozinha.
- **B5, B6, B9, B10**: verificação das chaves em duas linhas dentro da transação (número manual, edição de número, desfazer); nada se junta ou muda para uma linha inativa; as perdidas que voltariam a contar usam as regras do separador; uma chave que não é só algarismos vai como marca opaca.
- **B3, B4, B7, B8** — aceites como Baixos conhecidos, não se corrigem na 3A: B3 perdidas antigas de curtos com 7 algarismos gravadas antes da 3A (`internal=0`, `remoteE164` NULL) ficam nas Perdidas até saírem dos 30 dias; B4 um telefone nosso só com nome em `central_numbers` (ainda fora da lista de linhas) aparece como "Interna" mas fica `internal=0` — com o TEAM ligado o telefone vai a quem não é super admin e o aviso procura reserva, até a lista ser importada; B7 uma importação no limite de 1000 linhas pode passar os 60 s da função (desfaz-se sozinha, sem danos; ~140 números leva segundos); B8 ao desligar o TEAM, um stream já aberto dura até 55 s e o `setup` do cliente até 5 min, mas o servidor já responde vazio.
- **Rondas 2 e 3 (88, 89)**: a identidade é primeiro o número público, depois o curto; o plano simula o fim e nada chega ao índice único; aplicar e desfazer em dois tempos; desfazer recusa uma chave já ativa noutro número. **Linha de um colaborador** a quem o portal dá outro nome: o grupo fica em conflito; com "Aceitar curtos com outro número público" a linha fica com o colaborador e o nome e esses números vão para a linha do nome novo (a outra opção, a linha manter o colaborador e mudar de nome, punha as chamadas da pessoa nova com o nome da ficha antiga). Uma linha inativa conta como não haver linha.
- **Ronda 4 (89)**: os nomes do portal comparam-se pela forma (`portalNameKey`: nome sem telefones, minúsculas, sem acentos, espaços reduzidos) em todo o lado: agrupar, procurar a linha com o mesmo nome e a verificação da linha de colaborador. Os números postos à mão na linha e as linhas sem nome do portal ficam fora dessa verificação. Uma linha ativa sem números ativos tem a marca "sem números ativos".

### Fase 3B — Juntar os números da mesma pessoa e controlar o acesso (depois dos testes T2, T3', T4)
- `central_line_people` (linha ↔ contas), passagem dos acessos por número com pré-visualização e sim do Jorge, uma só fonte de verdade.
- Registo e Perdidas agrupados por linha; "atendida noutro aparelho" só muda com os dados do T2.
- "Ligou para → tocou em" só nas chamadas com `divert`.

### Fase 3C — Mapa de onde toca (opcional, só leitura)
- Menus, filas e grupos guardados na BD pelo super admin, nunca no repositório.

## 6. Reversível e seguro
- Migrações só acrescentam. A importação nunca apaga e tem desfazer; as correções guardam cópia; linhas e números ficam inativos, nunca desaparecem.
- O aviso no ecrã continua atrás do seu interruptor; o que a equipa vê fica atrás de "mostrar as chamadas à equipa" (D6).
- No repositório não entram números reais. O portal é mexido só pelo Jorge.
