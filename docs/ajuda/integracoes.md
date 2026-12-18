---
modulo: integracoes
grupo: Sistema
pagina: integracoes
titulo: Integrações (estado das ligações externas)
rotas: /integracoes
palavras: lista de números da central, linhas, importar do portal, números de utilizadores, números da empresa, computador da central, curtos antigos, corrigir chaves antigas, desfazer importação, integração crm, portal one net, gestão de chamadas, eventos de todas as chamadas, teste de ligação, central vodafone, tocar no dashboard, quem está a ligar, +351, click to call, one net, attendant console, consola, sugar crm, telefonemas, chamadas da central, windsor, aviso ao desligar, integração desligada, integrações, integracoes, ligações, testar ligação, estado desconhecido, sem problemas conhecidos, reautorização, religar, chave de cifra, google business, google ads, meta, whatsapp, gmail, zello, ia, gemini, drive, armazenamento, s3, base de dados, bd multipark, quem pode testar, limite de testes
---
# Integrações

Página **Integrações** (menu Sistema): um cartão por ligação externa — Google Ads, Meta, Google Business, WhatsApp, Gmail, Google Tarefas/Calendário/Contactos/Drive, Analytics, Search Console, PageSpeed, Zello, IA, BD Multipark, armazenamento.

**Quem vê**: só **administradores e super admin** (desde out 2026). Os outros papéis deixaram de ver a página (viam erros de todo o país e corriam testes com custo).
- **Ligação Google Business Profile** (conta, perfis e importar avaliações): no fundo desta página — antes estava no topo das Críticas. Só aparece a admin/super admin com todas as cidades.
- **Google Business pela Windsor** (dentro do cartão do Google Business): com a chave `WINDSOR_API_KEY` na Vercel, **Ir buscar os perfis à Windsor** traz os perfis (associa cada um ao parque e marca "Importar avaliações") e **Importar avaliações pela Windsor** traz as avaliações. Só serve quando a conta Google não está ligada diretamente. A recolha sozinha e a publicação das respostas têm interruptores próprios (vêm desligados); a publicação precisa também das ações de escrita ativas na equipa da Windsor.
- **Ligar e desligar o Google Ads e o Google Business**: só o **super admin**. Ao desligar, a autorização é **revogada na Google**; os dados recolhidos e a escolha das contas/perfis ficam. Com o interruptor **Aviso quando desligam uma integração** ligado (Definições → Automações; vem desligado), os administradores e o super admin recebem no sino "Google … foi desligado" (menos quem desligou).
- O teste da **BD Multipark** é só do super admin.

**O que cada cartão diz**
- **Configurada / Não configurada**: se as variáveis do servidor existem (os valores nunca aparecem). O **armazenamento** só fica "Configurada" com o Vercel Blob ou com as **4** variáveis do S3 (região, bucket e as duas chaves).
- **Ligado / Reautorização necessária / Erro**: o estado guardado. "Ligado, com erro" (âmbar) quando está ligado mas a última recolha falhou.
- **Última recolha com sucesso**: a última recolha que acabou bem (não a última tentativa).
- Erros e avisos (ex.: a chave de cifra, o desempenho dos perfis Google).

**Estado desconhecido**: se o estado guardado não se consegue ler (base de dados em baixo, consulta a falhar), o selo fica cinzento "Estado desconhecido" com o motivo e "Tentar de novo" — nunca "Sem problemas conhecidos" por engano.

**Testar**
- Não envia nem altera nada. As partes pessoais do **Google Drive, Tarefas/Calendário e Contactos** testam-se com a **tua** conta Google (se ainda não as ativaste no Perfil, o teste diz que essa parte ficou por testar) — nunca com a de um colega.
- No máximo **10 testes por minuto** por pessoa.
- Um teste da **Meta** com o token recusado marca a ligação como "Reautorização necessária".

**Avisos aos administradores**: quando uma ligação passa a precisar de religar ou dá erro, ou um cron para, os administradores recebem um aviso (uma vez por mudança). O detalhe vai sem segredos.

## Central Vodafone (só o super admin)
- **A ligação antiga da consola foi retirada em dezembro de 2026.** A consola One Net falava com a dashboard como se ela fosse um Sugar CRM. Em certas alturas fazia centenas de pesquisas em poucos segundos, e isso esgotava a base de dados e parava a aplicação toda. Saíram também os acessos por pessoa, o **tocar no dashboard** e o teste do **Xsi**.
- **Se uma consola ainda tiver o CRM ligado**: abre as definições de CRM na consola e desliga **Ativar CRM**. Enquanto não o fizeres, ela recebe "esta ligação foi retirada" e não identifica quem liga. As chamadas na consola funcionam na mesma.
- **As chamadas já registadas ficam**: continuam em Comunicação → Central e no **Desempenho** dos dias em que foram feitas. As novas vêm dos avisos do portal One Net (a seguir): aparecem em Comunicação → Central se ligares o registo de chamadas, e não contam no Desempenho.
- **Botões "Ligar" da dashboard**: abrem um link `tel:`, que o Windows entrega ao programa escolhido para "TEL" (por exemplo, a Ligação ao Telemóvel). Para ligar pela consola, escolhe a Attendant Console em Definições → Aplicações → Aplicações predefinidas → "TEL". A consola **não pode estar a correr como administrador** (Propriedades do atalho → Compatibilidade): se estiver, cada clique abre uma consola nova, pede o login e não liga.
  - O número vai como a central o marca: os de Portugal **sem o +351** (só os 9 dígitos) e os de fora com **00** (ex.: 0034…). Com o "+351" a consola não fazia a chamada.

### Eventos de todas as chamadas (Integração CRM do portal One Net)

O portal One Net da Vodafone consegue avisar a dashboard das chamadas de **todos os números** da empresa. A dashboard guarda e mostra aqui o que chega, tal como chega; com o **registo de chamadas** ligado, faz também a lista de chamadas e a das perdidas (a seguir). Só o super admin vê e configura, no mesmo cartão (Integrações → Central Vodafone → **Eventos de todas as chamadas**).

Para **ligar**, por esta ordem:
1. Liga o interruptor **Central Vodafone: receber os eventos do portal One Net** (Definições → Automações; vem desligado).
2. No cartão, carrega em **Gerar palavra-passe** e copia-a logo: só aparece **uma vez**. Se a perderes, gera outra; a antiga deixa de funcionar ao fim de 15 segundos. Só se a base de dados falhar nessa altura é que pode valer mais tempo, até 5 minutos.
3. Entra no portal One Net:
   - **Para o 1.º teste, um só número** (aconselhado): Números da empresa (ou Números de utilizadores) → o número → **Integração CRM**.
   - **Para todos os números**: **Gestão de chamadas → Integração CRM**.
   - No mesmo sítio, marca **Eventos avançados de tratamento de chamadas**. Sem isso a Vodafone só avisa que a chamada começou: não se sabe se foi atendida, quanto durou nem se foi perdida.
4. Copia do cartão para o portal: o endereço para **IP de destino** (vai completo, com https e a porta), o **Nome de utilizador** e a **Palavra-passe**.
5. Carrega em **Teste de ligação** e guarda no portal, se ele o pedir. Se o teste cá chegar, aparece na lista do cartão.
6. Faz uma chamada para esse número e vê no cartão o que chegou.

No cartão vês:
- O estado: **Interruptor desligado**, **Falta gerar o acesso**, **À espera do 1.º evento**, **A receber** (com há quanto tempo chegou o último) ou **Sem avisos desde…** (o último já tem mais de 24 horas).
- Os 50 pedidos mais recentes, com a hora de Lisboa. Com a lista à vista, atualiza-se sozinha de 10 em 10 segundos.
  - **Evento**: trouxe dados. Aparecem com os nomes que a Vodafone lhes dá (nome = valor), incluindo os de utilizador e de chamada. A palavra-passe do portal e os campos que são mesmo segredos (palavra-passe, token, segredo…) aparecem como "[oculto]". Os campos que se chamam só "key", "sig" ou "pin" mostram o comprimento e, se forem compridos, os últimos 4 caracteres. O que for grande demais é cortado, e a linha diz que foi. Se vierem cabeçalhos fora do habitual, também aparecem.
  - **Teste / sem dados**: entrou com a palavra-passe certa, mas sem parâmetros nem corpo.
  - **Recusado**: não entrou (interruptor desligado, sem palavra-passe, palavra-passe errada ou outra forma de se identificar). A nota diz porquê; dos parâmetros só se guardam os nomes, nunca os valores. Nem todos aparecem: os iguais no mesmo minuto contam como um, e há um máximo por cada 10 minutos. "Sem credenciais, depois de já ter entrado" costuma ser normal: há sistemas que perguntam primeiro e só depois mandam a palavra-passe.

**Avisos perdidos ou repetidos**: se a dashboard não conseguir guardar um aviso, ou se chegarem demasiados de uma vez, responde com erro. Quantos foram fica escrito na nota do pedido seguinte que se guardar ("antes deste, 3 avisos foram respondidos com erro neste servidor"). Se a base de dados nem deixar confirmar a palavra-passe, esses pedidos contam-se à parte ("sem se saber se ela estava certa"): podem ser avisos da Vodafone ou de um estranho. Não se contam os que chegam sem palavra-passe, com a errada ou com o interruptor desligado. A conta é feita por cada servidor e perde-se se ele reiniciar antes disso, por isso pode faltar algum. Em casos raros um aviso respondido com erro ficou mesmo guardado: se o portal o mandar outra vez, aparece duas vezes.

**Os telefones ficam guardados**: cada aviso guarda os números que a Vodafone mandar, e o registo de chamadas também. Por agora não há prazo definido para os apagar.

### Registo de chamadas, perdidas e aviso no ecrã

Três interruptores em Definições → Automações, todos **desligados por omissão**. Precisam dos eventos do portal (acima) a chegar.
- **Central Vodafone: registo de chamadas e perdidas**: faz dos avisos uma lista de chamadas e uma de perdidas, em Comunicação → Central. Ao ligar, lê também os avisos que já estavam guardados.
- **Central Vodafone: aviso no ecrã quando toca**: mostra quem está a ligar, sem som. Só funciona com o primeiro ligado.
- **Central Vodafone: mostrar as chamadas à equipa**: desligado, só o super admin vê as chamadas novas, as perdidas, a contagem e o aviso no ecrã; os outros (também o admin) veem só o histórico da consola, com uma frase. Liga-o quando a equipa estiver avisada. Não muda o que se recebe nem o que se guarda.

**Números da central e quem os atende** (no mesmo cartão):
- Os números aparecem sozinhos quando chega o primeiro aviso de cada um, com o registo ligado.
- Dá um **nome** a cada um (ex.: Receção) e **acrescenta as pessoas** que o atendem; um número pode ter várias. Só aparecem para escolher as contas ativas com acesso à Central.
- É isto que mostra a cada pessoa as chamadas e o aviso no ecrã. Carregar no **x** tira a pessoa do número; ela deixa de ver as chamadas dele.
- Se o mesmo telefone aparecer com outro número (ex.: 510 e 1510), são duas linhas: põe as pessoas em cada uma.

**O que não faz**: estas chamadas não contam no Desempenho nem nos tempos de entrega. Um tipo de aviso que a dashboard não conheça fica guardado e não muda nada na chamada. Se a dashboard não conseguir tratar um aviso, tenta outra vez mais tarde, com o aviso seguinte ou quando alguém abrir a página Central.

### Lista de números da central (linhas)

No mesmo cartão, só o super admin. Dá **nome e dono** aos números da empresa. Uma **linha** é uma pessoa, mesa, PDA, portão, fila ou marca, com os números dela: fixo, telemóvel e computador ("Cliente PC"). O nome da linha aparece em Comunicação → Central (chamadas, perdidas, aviso no ecrã), e quem liga destes números é **interno**: não entra nas perdidas nem se procura reserva.

**Importar do portal**
1. No portal One Net, copia a tabela **Números de utilizadores** (ou **Números da empresa**) com os títulos. Uma de cada vez.
2. Cola e carrega em **Pré-visualizar**. Nada muda ainda. Vês o que é novo, o que muda, os conflitos, os que deixaram de vir, avisos e erros (com o número da linha colada).
3. Carrega em **Aplicar**. Se alguém mudou a lista entretanto, recusa: faz a pré-visualização outra vez.

Regras da importação:
- Os números com o **mesmo nome** no portal (maiúsculas, acentos e telefones no nome não contam) ficam na mesma linha, e a pré-visualização avisa quando junta nomes escritos de forma diferente; os nomes genéricos ("Não atribuído", só algarismos) dão uma linha por número, com o nome "Linha sem nome". Os telefones no nome não ficam no nome da linha.
- O **nome, o tipo e a cidade escritos à mão** nunca são trocados; **quem usa** a linha também não.
- Um número que já existe fica na linha onde está. Só muda com **Aceitar números que mudam de linha**, e nunca se foi separado ou mudado à mão. Numa linha inativa não fica: vai para uma linha ativa.
- **Primeiro o número público, depois o curto**: o mesmo número público com outro curto é o mesmo número, renumerado (também quando duas pessoas trocam de curto), e muda logo; a pré-visualização mostra antes → depois. O mesmo curto com outro número público, cujo dono não vem noutra linha da colagem, é **mudou de pessoa**: fica em conflito e só muda com **Aceitar curtos com outro número público** (o número antigo fica inativo e entra um novo; num "Não atribuído" sem colaborador fica na mesma linha). Uma linha com números em conflito não muda de nome.
- **Linha de um colaborador**: se o portal der outro nome a um número dela, é outra pessoa e o grupo fica em conflito (os números postos à mão e as linhas criadas à mão, sem nome no portal, ficam fora). Com **Aceitar curtos com outro número público**, a linha fica com o colaborador e o nome, e esses números vão para a linha do nome novo; se ficar **sem números ativos**, desativa-a ou dá-lhe outro número. Um número posto à mão nela fica, mas se o portal lhe der outro nome a pré-visualização pede para confirmares se ainda é dele.
- **Conflitos** (o mesmo número ficava ativo duas vezes): a linha colada fica como está; com **Aceitar os conflitos**, o outro fica inativo, salvo se for um número que também não pôde mudar.
- **Deixaram de vir**: só ficam inativos com **Desativar os que deixaram de vir**, nunca os escritos à mão. Se fossem mais de 20 % dos números dessa tabela, não aplica. A pré-visualização diz quantas perdidas dos últimos 30 dias voltam a contar.
- **Utilizadores no portal**: escreve quantos o portal diz ter, para confirmar os agrupamentos.
- Um curto de 9 algarismos diferente do número público fica marcado **curto ambíguo**: parece um telemóvel de fora, por isso dá nome à linha mas nunca torna interno quem liga dele.

**Editar à mão** (numa linha inativa não se juntam, mudam, acrescentam nem reativam números): o nome, o tipo, a cidade e **quem usa** (um **colaborador**, com a ficha ativa; um **extra**, que precisa de um nome escrito à mão; ou ninguém). Ligar a um colaborador só mostra o nome dele: **não dá acesso** a chamadas nem ao aviso no ecrã (isso é em "Números da central e quem os atende"). Se a ficha ficar inativa, volta o nome da linha. Também podes ativar e desativar linhas e números, trocar o aparelho, **separar** números para uma linha nova, **mudar** números de linha, **juntar** duas linhas (recusa se tiverem colaboradores diferentes) e acrescentar um curto à mão. **Usar o nome da linha** limpa os nomes antigos desses números, para valer o da linha.

**Curtos antigos**: os computadores tinham curtos de 8 algarismos até 17 de dezembro de 2026. Cola "antigo;novo", um por linha: o antigo junta-se à linha do novo e as chamadas antigas ganham nome.

**Corrigir chaves antigas**: até à fase 3A, um curto de 8 algarismos sem espaço era lido como um telefone de fora. O cartão diz quantos há e o botão passa-os para a leitura nova, 500 de cada vez, até acabar. Quem ligou só passa a interno se o número da Vodafone, relido, der interno (com espaço à frente continua de fora). Quando já existe o mesmo registo com a chave nova, o antigo fica como está e deixa de contar. Se a contagem falhar, o cartão abre sem o aviso.

**Desfazer**: cada importação, correção e edição fica em **Últimas operações**. **Desfazer** repõe como estava e desativa o que foi criado (nada se apaga). Se alguma coisa mudou depois (outra edição, uma junção de fichas do RH, ou o mesmo número já está ativo noutro sítio), recusa e diz o quê.

**O que a equipa vê**: quem não é super admin vê o curto e o nome dos números da empresa, nunca o telefone completo deles, nem o nome do portal ou a ficha ligada.
