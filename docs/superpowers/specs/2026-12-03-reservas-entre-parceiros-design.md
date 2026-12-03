# Reservas entre parceiros (fase 1: passeios e actividades)

Data: 2026-12-03. Dono: Rits Delgado.

## Intenção e porquê

O SalDesk não deve servir só para gerir um negócio turístico: deve **ligar os serviços dos operadores numa só plataforma** (palavras do dono). Um operador tem de poder vender o que os parceiros têm como se fosse seu: passeios, alojamento, mesas e carros.

Exemplo do dono: a Logan (passeios) precisa de um buggy da IMAE Dilan para um cliente. Sendo parceiras, a Logan reserva o buggy a partir do seu painel, com as vagas reais da IMAE, e a reserva entra logo confirmada no calendário da IMAE. A IMAE é avisada, mas não tem de aprovar.

Hoje isto não existe:
- as Parcerias são uma lista com termos de comissão e contadores preenchidos à mão;
- os calendários dos operadores não se vêem;
- o Conect é uma montra para viajantes, não serve para reservas entre operadores.

## Decisões do dono (2026-12-03)

1. **O turista é cliente de quem vende.** No exemplo, é cliente da Logan, e a Logan paga à IMAE.
2. **Preço de parceiro fixo.** O dono do serviço define, por serviço, quanto cobra aos parceiros. Quem vende cobra ao turista o que quiser.
3. **Acerto de contas: só registo.** O SalDesk mostra o que cada parceiro deve e o dono do serviço marca como pago. O SalDesk não movimenta dinheiro entre operadores. O pagamento pela plataforma fica para mais tarde, se houver procura.
4. **Opção A: duas reservas ligadas.** Uma reserva no sistema de quem vende e outra no sistema de quem presta o serviço, ligadas entre si.
5. **Ordem:**
   1. passeios e actividades (este documento);
   2. alojamento, rent-a-car e restaurante, um de cada vez;
   3. pacotes combinados vendidos também nas páginas públicas (opção C), aproveitando a funcionalidade de Pacotes que já existe.

## Abordagens consideradas

- **A. Duas reservas ligadas (escolhida).**
  - A reserva de quem vende guarda o turista, o preço cobrado e o pagamento.
  - A reserva de quem presta o serviço ocupa as vagas reais e tem quem vende como cliente, ao preço de parceiro.
  - Aproveita a verificação de vagas, o calendário, as reservas e a ficha de clientes que já existem.
- **B. Uma só reserva no calendário de quem presta, marcada "vendida por".** Rejeitada: a venda não existiria no sistema de quem vende (o turista, o preço, o pagamento e as finanças ficavam de fora), o que contradiz a decisão 1.
- **C. Pacotes combinados.** Não é rejeitada: é a fase 3. Precisa de A por baixo.

## Nomes usados neste documento

- **Vendedor:** o operador que vende ao turista (a Logan).
- **Prestador:** o operador que presta o serviço (a IMAE).
- **Oferta de parceiro:** um serviço que o prestador partilha com os parceiros, com preço de parceiro.
- **Reserva de parceiro:** a ligação entre a reserva do vendedor e a reserva do prestador.

## Como funciona hoje (ponto de partida do construtor)

- **Parcerias** (`backend/src/controllers/partnersController.js`, tabela `partners`):
  - cada parceria entre dois operadores SalDesk tem duas linhas, uma por lado, ligadas por `partnership_group_id`;
  - o `status` é `pending`, `accepted` ou `rejected`;
  - a linha de cada lado tem `operator_id` (o próprio) e `partner_operator_id` (o outro).
- **Reservas** (`reservations`): `unit_id` é obrigatório e é sempre uma unidade do próprio `operator_id`.
  - A restrição `reservations_no_overlap` impede duas reservas activas de vários dias na mesma unidade.
  - Por isso, a reserva do vendedor **não pode** apontar para a unidade do prestador.
  - As reservas de um só dia (passeios) têm intervalo vazio e passam a restrição.
- **Vagas de passeios:** `verificarDisponibilidadeSlot` em `backend/src/helpers/bookingHelpers.js` (horário, lugares, dia bloqueado, reserva privada). A criação de reservas pelo painel e pela página pública já a usam.
- **Contactos automáticos ao cliente de uma reserva:**
  - email de confirmação ao criar (`reservationsController.criar`, `avisosReserva.js`);
  - automações (`cronService.processarAutomacoes`, sem filtro por origem);
  - WhatsApp (`messaging/service.js`);
  - pedido de avaliação (`helpers/pedidoAvaliacao.js`, que já filtra pela origem);
  - notificações da área do viajante (`travelerNotificationHelper.js`).
- **Origem das reservas:** a restrição `reservations_source_check` não tem nenhum valor para parceiros.
- A coluna `reservations.seller_operator_id` existe, mas aponta para `seller_operators` (outra funcionalidade) e não é usada. **Não reutilizar.**

## O que se constrói na fase 1

### 1. Ofertas de parceiro (lado do prestador)

- O prestador escolhe que passeios ou actividades partilha com os parceiros. Na ficha de cada passeio, uma secção "Partilhar com parceiros" tem:
  - um interruptor "activo";
  - o preço de parceiro;
  - a base do preço: por pessoa ou por reserva;
  - o prazo de cancelamento em horas antes do início.
- **Quem vê as ofertas:** todos os parceiros com parceria aceite vêem todas as ofertas activas do prestador. Preços diferentes por parceiro ficam fora (ver Não-objectivos).
- Se a parceria deixar de estar aceite, as ofertas deixam de estar disponíveis para esse parceiro. As reservas de parceiro já feitas mantêm-se.
- Dados: uma tabela nova de ofertas, com uma oferta por unidade (operador, unidade, preço de parceiro, base, prazo de cancelamento, activa, datas).

### 2. Reservar um serviço de parceiro (lado do vendedor)

- **Onde:** na reserva do vendedor (detalhe da reserva e formulário de edição), uma acção "Adicionar serviço de parceiro".
- **O fluxo:**
  1. O vendedor escolhe o parceiro e a oferta.
  2. Escolhe a data e o horário. Por omissão é a data da sua reserva.
  3. Escolhe o número de pessoas. Por omissão são as pessoas da sua reserva.
  4. Vê as vagas reais do prestador nesse dia e horário, o preço de parceiro (o que vai pagar) e define o **preço de venda ao turista** para esse serviço.
- **O que acontece ao confirmar:** no mesmo pedido ao servidor, e tudo ou nada:
  - volta a verificar as vagas com a mesma função usada pelo prestador (`verificarDisponibilidadeSlot`), para os dois caminhos competirem pela mesma capacidade;
  - cria a **reserva do prestador**:
    - na unidade do prestador, confirmada;
    - origem nova `partner`;
    - o cliente é o vendedor, com o nome e o email do operador vendedor;
    - o cliente é criado ou reutilizado na ficha de clientes do prestador;
    - o preço é o preço de parceiro;
    - o pagamento fica pendente;
    - as notas para o prestador levam o primeiro nome do turista, as pessoas e o ponto de recolha, se existir;
  - cria a **reserva de parceiro**, que liga a reserva do vendedor à do prestador. Guarda o preço de parceiro e o preço de venda como estavam nesse momento;
  - soma o preço de venda ao total da reserva do vendedor. Se a reserva já estava paga, o estado de pagamento passa a parcial, pela regra que já existe;
  - notifica o prestador: "A Logan reservou Buggy para 4 pessoas a 20/12 às 09:00".
- **Quem pode fazer isto:** quem pode criar reservas no painel do vendedor. Os vendedores de praia (staff) ficam de fora nesta fase.
- **Se não houver vagas:** a mensagem diz que não há vagas e não se cria nada.

### 3. O que o prestador vê

- A reserva de parceiro aparece no calendário, na lista de reservas e no "Hoje" como qualquer outra, com a etiqueta "Parceiro: Logan".
- **Os dados do turista não vão para o prestador**, além do primeiro nome e das notas operacionais (decisão 1).
- **Nenhum contacto automático ao "cliente" das reservas com origem `partner`:** sem email de confirmação, automações, WhatsApp, pedido de avaliação nem área do viajante. A notificação ao prestador e o aviso ao vendedor substituem-nos.
- O prestador pode fazer check-in, check-out e no-show como numa reserva normal.

### 4. Cancelamentos

- **O vendedor cancela a sua reserva, ou remove o serviço de parceiro da reserva:**
  - Antes do prazo de cancelamento da oferta, a reserva do prestador é cancelada, o prestador é notificado e o preço de venda sai do total do vendedor.
  - Depois do prazo, o vendedor cancela a sua reserva normalmente, mas a reserva do prestador mantém-se e a dívida também. O prestador é avisado e pode cancelar do seu lado (ver respostas do dono, ponto 1). Remover só o serviço de parceiro de uma reserva que continua activa também deixa de ser possível depois do prazo.
- **O prestador cancela a reserva de parceiro** (por exemplo, por avaria do buggy):
  - o vendedor é notificado;
  - o serviço fica marcado "cancelado pelo parceiro" na reserva do vendedor e o preço de venda sai do total.
  - O reembolso ao turista é com o vendedor.
- Uma reserva de parceiro cancelada não conta para a dívida.

### 5. Contas entre parceiros

- Um ecrã "Contas com parceiros", dentro das Parcerias, mostra por parceiro e por mês:
  - **a receber:** reservas de parceiro em que sou prestador;
  - **a pagar:** reservas de parceiro em que sou vendedor.
- Contam as reservas de parceiro que não foram canceladas, pela data do serviço.
- Cada linha mostra: data, serviço, pessoas, preço de parceiro e estado.
- **Marcar como pago:**
  - só o prestador marca, porque é quem recebe;
  - pode marcar reserva a reserva ou o mês inteiro com esse parceiro;
  - ao marcar, as reservas do prestador passam a pagas, com o método escolhido (transferência ou numerário) e o valor pago igual ao preço de parceiro;
  - o vendedor vê o estado actualizado.
- O "Dashboard" das Parcerias passa a usar estes valores reais, em vez das estimativas a partir dos contadores manuais. Para parcerias com operadores SalDesk, os contadores manuais deixam de ser preenchidos à mão e passam a ser contados a partir das reservas de parceiro.

## Requisitos prévios (correcções da verificação de 2026-12-03)

Esta funcionalidade assenta em partes que hoje estão avariadas. Têm de ser corrigidas antes:

1. **O Calendário não mostra reservas de um só dia** na vista Dia nem no primeiro dia do período (a consulta usa `check_out > start`). As reservas de parceiro de passeios ficariam invisíveis ao prestador.
2. **Cancelar e Check-in no Calendário não mudam nada** (usam `PUT /reservations/:id`, que ignora o estado). As Reservas de actividades não têm a acção Cancelar. Sem isto, a regra de cancelamento do ponto 4 não tem onde ser usada.
3. **Remover uma parceria aceite só apaga um dos lados.** O outro continua a ver a parceria como activa e fica bloqueado com 409. Com esta funcionalidade, isso deixaria ofertas visíveis a um parceiro que já saiu.

## Objectivos

- O vendedor reserva um passeio ou actividade de um parceiro em menos de um minuto, com as vagas reais e sem trocar mensagens.
- O prestador nunca fica com mais pessoas do que as vagas, venha a reserva de onde vier.
- No fim do mês, cada operador sabe quanto deve e quanto tem a receber de cada parceiro.

## Não-objectivos (fase 1)

- Alojamento, rent-a-car e restaurante como serviços partilhados (fase 2).
- Pacotes vendidos na página pública com serviços de parceiros (fase 3).
- Pagamentos entre operadores pela plataforma.
- Preços diferentes por parceiro.
- Revenda de um serviço de parceiro sem uma reserva própria do vendedor (ver Perguntas em aberto).
- Opções e variantes de actividade (`unitMeta.options`) e reservas privadas em ofertas de parceiro.

## Anti-objectivos (seria um falhanço mesmo que funcionasse)

- O turista receber emails ou mensagens do prestador, ou o vendedor receber mensagens de "turista" sobre a reserva do prestador.
- Uma reserva de parceiro ultrapassar as vagas do prestador.
- Uma reserva de um lado ficar sem a do outro (meia reserva) depois de uma falha.
- O prestador ver o email, o telefone ou o preço de venda do turista.

## Deixado ao construtor

- Os nomes das tabelas e colunas novas e a migração (a próxima é a 079), incluindo acrescentar `partner` a `reservations_source_check`.
- Como garantir o "tudo ou nada" na criação. Por exemplo, uma função na base de dados, ou criar e desfazer em caso de falha, desde que não fique meia reserva.
- Onde exactamente ficam a secção de oferta na ficha do passeio e a acção na reserva, seguindo o estilo Maré.
- As mensagens de erro, com os códigos e as traduções em pt, en, de e nl (regra dos testes de `mensagemErro`).

## Escolhas minhas depois da revisão (o dono pode mudar)

- **Edições.** Depois de criada, a reserva de parceiro não se edita: a data, as pessoas e o preço ficam fixos dos dois lados.
  - Para mudar, o vendedor remove o serviço (dentro do prazo) e adiciona-o de novo.
  - Reagendar ou mudar as pessoas da reserva do vendedor não mexe na do prestador; o ecrã avisa que o serviço de parceiro fica como estava.
  - A dívida é sempre o preço de parceiro guardado na criação.
- **Avisos.** O prestador e o vendedor são avisados nas notificações do painel e por email para o endereço do operador (o mesmo dos avisos de reserva nova). Sem WhatsApp nesta fase.
- **Crianças.** O preço de parceiro "por pessoa" aplica-se a cada pessoa, sem distinguir adultos e crianças. Um preço de criança para parceiros fica para depois.
- **Como aparece ao vendedor.**
  - Na reserva do vendedor aparece como linha própria ("Buggy, IMAE Dilan, 4 pessoas, €160").
  - O recibo e as páginas de pagamento do turista continuam a mostrar só o total, como hoje.
  - No Financeiro do vendedor, quando o prestador marca como pago, regista-se uma despesa da categoria "Parceiros" com esse valor.
- **Que reservas do vendedor aceitam serviços de parceiro.** Qualquer tipo de reserva, mas só pendentes ou confirmadas, e só para hoje ou datas futuras. A data do serviço por omissão é a data de entrada da reserva; o vendedor pode escolher qualquer dia entre a entrada e a saída.

## Respostas do dono depois da revisão (2026-12-03)

1. **Cancelar depois do prazo.** O vendedor pode cancelar a sua própria reserva a qualquer momento.
   - Depois do prazo, a reserva do prestador mantém-se activa e o vendedor continua a dever o preço de parceiro.
   - O prestador recebe um aviso de que o turista do vendedor cancelou, e pode cancelar do seu lado se quiser libertar a vaga (perdoando a dívida).
   - O ponto 4 ("Cancelamentos") deve ler-se com esta regra: o vendedor nunca fica bloqueado; o que muda com o prazo é se a reserva do prestador é cancelada automaticamente.
2. **Revenda sozinha: não, por agora.** O serviço de parceiro junta-se sempre a uma reserva do vendedor (confirma o Não-objectivo). Fica para a fase dos pacotes.
3. **Moedas diferentes.** Na fase 1, as reservas entre parceiros só funcionam entre operadores com a mesma moeda.
   - As ofertas de um parceiro com outra moeda não aparecem.
   - O ecrã explica porquê.
   - A conversão entre moedas fica para quando um dos operadores em escudos precisar.
