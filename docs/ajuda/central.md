---
modulo: central
grupo: Comunicação
pagina: central
separadores: chamadas=Chamadas, perdidas=Perdidas, historico=Histórico da consola
titulo: Central (chamadas e perdidas)
rotas: /central
palavras: central, chamadas, as minhas chamadas, vodafone, consola, one net, recebidas, feitas, duração, telefone, quem ligou, ficha do colega, parar o toque, toque, deixou de tocar, chamadas novas não aparecem, perdidas, chamada perdida, ligar de volta, já tratei, devolver chamada, atendida noutro número, sem informação, número oculto, aviso no ecrã, quem está a ligar, número da central, 1410, 410, provável, extensão provável, interna, números nossos, nome da linha, curto, mostrar as chamadas à equipa, ainda não estão disponíveis
---
# Central (chamadas e perdidas)

Menu **Comunicação → Central**. As chamadas dos telefones da empresa (central Vodafone One Net).

**O que vês depende de um interruptor** que o super admin liga em Definições → Automações (**Central Vodafone: registo de chamadas e perdidas**; vem desligado):
- **Desligado**: a página é só o **histórico** da consola, sem separadores. As chamadas novas não aparecem.
- **Ligado**: três separadores, **Chamadas**, **Perdidas** e **Histórico da consola**.

Com o registo ligado, um segundo interruptor decide **quem vê** as chamadas novas (**Central Vodafone: mostrar as chamadas à equipa**; vem desligado):
- **Desligado**: só o **super admin** vê os separadores Chamadas e Perdidas, a contagem e o aviso no ecrã. Os outros, **também o admin** e quem está num número, veem só o histórico da consola, com uma frase a dizer que as chamadas novas ainda não estão disponíveis para a equipa.
- **Ligado**: cada um vê o que está explicado a seguir.

**Desempenho e tempos de entrega**: estas chamadas novas **não contam** em nenhum dos dois. As do histórico contam no Desempenho dos dias em que foram feitas.

## Quem vê o quê
- **Chamadas e Perdidas**: cada pessoa (team leader, supervisor, front office e back office) vê as dos **números da central em que está**. Um número pode ter várias pessoas, e todas veem o mesmo.
- **Histórico da consola**: cada pessoa vê só as suas.
- **Admin e super admin** veem tudo (o admin, só com **mostrar as chamadas à equipa** ligado).
- **Os números da central**: quem não é super admin vê o **curto** (ex.: 1101) e o **nome**, nunca o telefone completo de um número da empresa. Numa chamada **interna** também não aparece o telefone: aparece o nome e o curto.
- Quem põe as pessoas nos números é o super admin, em Integrações → Central Vodafone. Sem número, os separadores Chamadas e Perdidas ficam vazios e a página diz porquê.
- O **nome** de quem liga aparece a quem vê a chamada. O nome só abre a **ficha** a quem já tem acesso a ela (Clientes, RH ou Contactos, nas suas cidades).

## Chamadas
Só aparece com o registo ligado.
- **Filtros**: **Hoje / 7 dias / 30 dias / Tudo**; todas, recebidas, feitas, atendidas, perdidas ou não atenderam; e, para quem vê mais do que um, o **número da central**.
- **Cada chamada**: quando começou, recebida ou feita, com quem, o número (carrega para ligar), o estado, a duração e o número da central, com as pessoas desse número.
- **Com quem**: colaborador, cliente ou contacto, encontrado pelo telefone. Se vários tiverem o mesmo número, diz quantos são e não escolhe nenhum.
- **Interna**: um número interno, ou um número **da empresa** (o fixo, o telemóvel ou o computador de uma linha da lista de números da central), mesmo que ligue pelo número completo. Aparece com o nome da linha e o curto ao lado, antes de procurar colaborador, cliente ou contacto. Um curto de 9 algarismos diferente do número público parece um telemóvel de fora: esse continua a contar como de fora.
- **O nome de um número da central**, por esta ordem: o nome que o super admin lhe deu no número; o nome da linha escrito à mão; o colaborador ligado à linha (com a ficha ativa); o nome da linha vindo do portal. Sem nenhum, usa o de uma extensão **provável** e diz "(provável)": 1410 usa o do 410, e 41000 o do 410. Linhas sem nome no portal aparecem como "Linha sem nome".
- **Duração**: conta desde que foi atendida até acabar. Aparece "—" se não se souber.
- **Estados**:
  - **A tocar** (ou **A chamar**, nas feitas) e **Em curso**.
  - **Atendida**.
  - **Perdida**: recebida e ninguém atendeu. Não se sabe se tocou até ao fim ou se alguém a rejeitou.
  - **Atendida noutro número**: aqui ninguém atendeu, mas a mesma chamada foi atendida noutro número da central. Se a mesma empresa ligar duas vezes ao mesmo tempo e só uma for atendida, a outra continua **Perdida**.
  - **Não atenderam**: feita, e do outro lado ninguém atendeu.
  - **Sem informação**: a Vodafone avisou que começou, mas não como acabou. Não quer dizer que foi perdida.
- Mostra no máximo as 300 mais recentes. Com a página aberta, atualiza-se sozinha de 30 em 30 segundos.

## Perdidas
Só aparece com o registo ligado. São as chamadas **de fora** que ninguém atendeu nos últimos 30 dias, para alguém ligar de volta. O separador mostra quantos números faltam tratar.
- Estão **juntas por número de telefone**: quantas vezes ligou (uma chamada que toca em vários números, ou várias ao mesmo tempo, conta como uma), a hora da última e para que número da central.
- **Ligar** abre o telefone do computador ou o marcador do telemóvel.
- **Já tratei** tira esse número da lista. **Desfazer** volta a pô-lo: logo no aviso que aparece, ou mais tarde em **Já tratadas**, onde cada marcação aparece à parte, com quem tratou e quando; desfazer uma não mexe nas outras. Só vale para os números da central que tu vês: se a chamada também tocou no número de um colega, ele continua a vê-la por tratar. Só vê estes botões quem pode editar na Central. Se a pessoa voltar a ligar e ninguém atender, aparece outra vez.
- **Saem sozinhas** quando, depois da perdida, alguém liga para esse número pela central (mesmo que a pessoa não atenda), ou quando ela volta a ligar e é atendida, em qualquer número da central. Só contam chamadas que começaram depois de a perdida acabar. Uma chamada feita de outro telefone, ou pelo WhatsApp, não conta: aí carrega em **Já tratei**.
- **Número oculto**: não dá para ligar de volta nem para saber se são a mesma pessoa. Ficam todas juntas numa linha e só saem com **Já tratei**.
- As chamadas **internas** perdidas não entram aqui; estão em Chamadas. Contam como internas as de um número **da empresa** da lista de números da central: se o super admin desativar essa linha, as perdidas dela voltam a contar.

## Histórico da consola
As chamadas que a **consola da Vodafone** (One Net Attendant Console) registou na dashboard, de outubro a dezembro de 2026. A ligação da consola foi retirada em dezembro de 2026, porque sobrecarregava a aplicação; a consola continua a funcionar.
- **Tudo** ou só um mês (**Outubro**, **Novembro** ou **Dezembro** de 2026), e **Todas / Recebidas / Feitas**. Admin e super admin têm também o filtro **Pessoa**.
- No topo: quantas **recebidas**, quantas **feitas** e o **tempo** total.
- Cada chamada: quando, recebida ou feita, **com quem** (Cliente, Equipa, Contacto ou Interna, com ligação para a ficha — Equipa abre a ficha RH dessa pessoa), o **número** (carrega para ligar) e a **duração**. A consola só mandava minutos: uma chamada curta aparece como "menos de 1 min".
- As **não atendidas** não aparecem: a consola não as enviava.
- A lista mostra no máximo as 500 mais recentes de cada vez; os totais contam todas.
- Admin e super admin: na coluna **Quem**, carrega no nome de quem atendeu ou fez a chamada para abrires **a ficha RH dessa pessoa** (a ficha ativa; também com contas extra). Se a conta não tiver ficha ligada, abre a conta em RH → Utilizadores.

## Aviso no ecrã quando o telefone toca
Tem um interruptor próprio (**Central Vodafone: aviso no ecrã quando toca**; vem desligado) e só funciona com o registo de chamadas ligado. Com **mostrar as chamadas à equipa** desligado, só aparece ao super admin.
- Aparece em **qualquer página** da dashboard, a quem está no número que está a tocar. Admin e super admin só o veem nos números em que estiverem.
- **Não faz som**: o telefone já toca. Também não atende a chamada; atende no telefone.
- Mostra o **nome**, o número e **Abrir ficha**. Quando liga um número da empresa, mostra o nome da linha e o curto, sem reserva. Quem tem acesso às Reservas vê ainda a **reserva** atual ou a próxima desse telefone, nas suas cidades. Se não houver, diz que não há; se a Multipark demorar ou falhar, diz que não deu para ver e volta a tentar enquanto toca. O nome aparece na mesma.
- Chega **alguns segundos depois** de o telefone começar a tocar.
- **Desaparece** quando a chamada acaba, uns segundos depois de ser atendida, no **x**, e sempre ao fim de um minuto e meio.
- Só funciona com a dashboard aberta e à vista. Depois de o super admin ligar o interruptor ou te pôr num número, **recarrega a página** para começares a ver.

## Lista de números da central
Quem dá nome e dono aos números da empresa é o super admin, em **Integrações → Central Vodafone → Lista de números da central**: pode **Importar do portal** One Net (colando a tabela dos números), juntar o fixo, o telemóvel e o computador da mesma pessoa, mesa, PDA ou portão numa **linha**, e dizer quem a usa (um colaborador, um extra ou ninguém). Ligar uma linha a um colaborador é só para mostrar o nome: não lhe dá acesso a chamadas nem ao aviso no ecrã. Os nomes aparecem em Chamadas, em Perdidas e no aviso.
