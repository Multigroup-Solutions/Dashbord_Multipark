---
modulo: integracoes
grupo: Sistema
pagina: integracoes
titulo: Integrações (estado das ligações externas)
rotas: /integracoes
palavras: integração crm, portal one net, gestão de chamadas, eventos de todas as chamadas, teste de ligação, central vodafone, tocar no dashboard, quem está a ligar, +351, click to call, one net, attendant console, consola, sugar crm, telefonemas, chamadas da central, windsor, aviso ao desligar, integração desligada, integrações, integracoes, ligações, testar ligação, estado desconhecido, sem problemas conhecidos, reautorização, religar, chave de cifra, google business, google ads, meta, whatsapp, gmail, zello, ia, gemini, drive, armazenamento, s3, base de dados, bd multipark, quem pode testar, limite de testes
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

## Central Vodafone (consola One Net) (só o super admin)
- A consola da Vodafone (One Net Attendant Console) só regista chamadas num CRM conhecido. A dashboard faz de **Sugar CRM**: cada chamada que a consola regista fica na dashboard em nome de quem atendeu ou fez, e conta no **Desempenho** (Pessoas → Condutores e agentes).
- **Ligar**:
  1. Liga o interruptor **Central Vodafone: receber as chamadas da consola** (Definições → Automações; vem desligado). Desligado, a dashboard responde "desligada" e só regista que a consola tentou.
  2. Aqui, no cartão **Central Vodafone**, cria um **acesso por pessoa**: escolhe a conta da dashboard e o utilizador (ex.: ana.silva). A palavra-passe aparece **só uma vez**; escreve-a logo na consola dessa pessoa.
  3. Na consola: **Ligar a um servidor CRM → Sugar CRM**. Descrição "Dashboard", **Ativar CRM** e **Registar chamadas do histórico** ligados. No **Server URL**, cola o endereço do cartão. Quando pedir, usa o utilizador e a palavra-passe da pessoa desse computador.
- **Revogar** um acesso: a consola dessa pessoa deixa logo de registar. As chamadas que já registou ficam. O acesso revogado mostra quando e por quem.
- **Reativar** (num acesso revogado, por exemplo por engano): a consola volta a entrar com a **mesma palavra-passe** que já tem, sem mexer nela. Só se a conta da pessoa estiver ativa. Fica no histórico quem revogou e quem reativou.
- O cartão mostra as **últimas chamadas** e **o que a consola pediu e o que o Xsi respondeu** (sem palavras-passe). Serve para ver se a consola está a chegar e o que manda.
- **Quem está a ligar**: quando entra uma chamada, a consola pergunta o número à dashboard. A dashboard procura primeiro nas fichas do **RH** (a equipa a ligar), depois nas fichas do **CRM** (a com mais reservas, com "Cliente" ou "Cliente Pro" e o número de reservas) e por fim nos contactos do CRM. Se não encontrar, responde "Sem ficha (+351…)" para a consola ter onde registar a chamada.
- A chamada fica ligada a esse contacto. Abrir o contacto na consola leva à ficha do cliente na dashboard.
- A consola regista a chamada só com o contacto, sem o número. A dashboard usa o número da pesquisa que a consola acabou de fazer (até 6 horas antes). Em **Últimas chamadas registadas** vês quem atendeu ou ligou, com quem foi (Equipa, Cliente ou Contacto, com ligação para a ficha), o número e a duração. A consola só manda minutos, por isso uma chamada curta aparece como "menos de 1 min".
- **Chamadas internas**: a consola só regista uma chamada quando a pesquisa encontra um contacto. Quem liga de uma extensão (por exemplo, o 410) aparece como "Extensão 410" e a chamada fica registada como **Interna**.
- **Procurar pelo nome na consola**: na pesquisa de contactos da consola, escreve 3 ou mais letras do nome. Aparecem as fichas do **RH** (com o telefone de trabalho) e os clientes do **CRM** (com o telefone principal). A partir daí ligas pela consola. Quem não tem telefone não aparece.
- **Botões "Ligar" da dashboard**: abrem um link `tel:`, que o Windows entrega ao programa escolhido para "TEL" (por exemplo, a Ligação ao Telemóvel). Para ligar pela consola, escolhe a Attendant Console em Definições → Aplicações → Aplicações predefinidas → "TEL". A consola **não pode estar a correr como administrador** (Propriedades do atalho → Compatibilidade): se estiver, cada clique abre uma consola nova, pede o login e não liga.
  - O número vai como a central o marca: os de Portugal **sem o +351** (só os 9 dígitos) e os de fora com **00** (ex.: 0034…). Com o "+351" a consola não fazia a chamada.
- **Tocar no dashboard** (interruptor **Central Vodafone: tocar no dashboard**, em Definições → Automações; vem desligado): quando entra uma chamada na consola de uma pessoa, o dashboard dela mostra, em qualquer página, **quem está a ligar** (nome, Cliente ou Equipa, reservas) com **Abrir ficha**, e toca até 12 s.
  - Só para quem tem um acesso da consola ativo, e só com o "receber as chamadas da consola" ligado (o toque vem da pesquisa que a consola faz à dashboard).
  - **Já atendi** (ou clicar em qualquer sítio do aviso) cala esta chamada; **Sem som neste browser** deixa só o aviso. **Avisar fora do separador** pede ao Windows para mostrar a chamada também com o dashboard escondido.
  - As chamadas que fazes pelos botões **Ligar** da dashboard não tocam: o aviso diz "a ligar".
  - Atender e desligar continua a ser **na consola**. Atender a partir da dashboard só com o Xsi, quando a Vodafone der o endereço certo.
- **Desempenho**: as chamadas registadas pela consola contam para quem atendeu ou ligou: atendidas, feitas, perdidas (recebidas não atendidas), devolvidas (a 1.ª chamada feita para um número com uma perdida nas 24 h anteriores) e os minutos ao telefone. As internas (com colegas do RH ou de extensões) ficam registadas, mas não contam, exceto as do supervisor a ligar aos extras.

### Eventos de todas as chamadas (Integração CRM do portal One Net)

O portal One Net da Vodafone consegue avisar a dashboard das chamadas de **todos os números** da empresa, e não só das que passam na consola. A Vodafone não disse que dados manda. Por isso, por agora, a dashboard **só guarda e mostra** o que chega. Só o super admin vê e configura, no mesmo cartão (Integrações → Central Vodafone → **Eventos de todas as chamadas**).

Para **ligar**, por esta ordem:
1. Liga o interruptor **Central Vodafone: receber os eventos do portal One Net** (Definições → Automações; vem desligado).
2. No cartão, carrega em **Gerar palavra-passe** e copia-a logo: só aparece **uma vez**. Se a perderes, gera outra; a antiga deixa de funcionar ao fim de 15 segundos. Só se a base de dados falhar nessa altura é que pode valer mais tempo, até 5 minutos.
3. Entra no portal One Net:
   - **Para o 1.º teste, um só número** (aconselhado): Números da empresa (ou Números de utilizadores) → o número → **Integração CRM**.
   - **Para todos os números**: **Gestão de chamadas → Integração CRM**.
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

**Os telefones ficam guardados**: cada aviso guarda os números que a Vodafone mandar. Por agora não há prazo definido para os apagar.

**O que ainda não faz**: não interpreta os avisos, não os põe na lista de chamadas nem na página Central, não contam no Desempenho e não fazem tocar o dashboard. Isso só se faz depois de se ver o que a Vodafone manda.

### Xsi da One Net (todas as linhas, telemóveis incluídos)

O Xsi é a ligação direta à plataforma da Vodafone. Ao contrário da consola, vê as chamadas de toda a gente, nos fixos e nos telemóveis One Net, incluindo as não atendidas. Só o super admin o configura, no mesmo cartão (Integrações → Central Vodafone → **Xsi da One Net**):

1. **Servidor Xsi**: o endereço que a Vodafone deu (https). Pode ser só o anfitrião ou o endereço completo.
2. **Utilizador** e **palavra-passe** do Xsi. A palavra-passe fica guardada **cifrada** e nunca volta a aparecer. Para a mudar, escreve a nova e guarda.
3. **Utilizador a ler** (opcional): só se a Vodafone te deu um administrador. Põe aqui o utilizador One Net de uma pessoa para o teste.
4. **Testar ligação**: lê o perfil, o diretório da empresa e os registos de chamadas. Não muda nada na Vodafone. Mostra:
   - cada passo, com a explicação se falhar ("utilizador ou palavra-passe errados", "o IP da dashboard não está autorizado", "barrado pela proteção anti-robôs da Vodafone"…). Este último quer dizer que o servidor da Vodafone mostrou uma página de verificação em vez de responder; a Vodafone tem de autorizar o servidor da dashboard;
   - o diretório da One Net, cruzado com as fichas do RH pelo telefone. Quem aparece "sem ficha no RH com este número" precisa do número certo na ficha.
   - O que o Xsi respondeu fica em "Ver o que a consola pediu e o que o Xsi respondeu".

Por agora o Xsi só se testa. O registo automático das chamadas e o botão "Ligar pela central" vêm a seguir, com um interruptor desligado.
