# Excursões: Fase 0, diagnóstico

Data: 21 de Dezembro de 2026. Feito só com leituras: código do repositório e consultas SELECT à base de dados de produção. Nenhum ficheiro de código nem dado foi alterado.

Os caminhos são relativos à raiz do repositório.

---

## 1. Estado de cada funcionalidade

| Funcionalidade | Estado | Onde está hoje |
|---|---|---|
| Saídas (actividade + data + hora com capacidade e estado próprios) | Não existe | Não há tabela. As "saídas" são calculadas no ecrã a partir das reservas (`frontend/src/pages/dashboard/agendaLogic.js:44-81`, `AgendaSaidas.jsx`). A capacidade por hora vive em `time_slots` dentro do JSON de `units.description` |
| Horários com capacidade | Incompleta | `meta.time_slots [{time, capacity}]` (`TourForm.jsx:405`, `bookingHelpers.js:391-506`). Só 3 das 29 actividades activas de operadores reais os usam |
| Locais de pickup | Não existe | Só há a caixa "recolha incluída" (`meta.pickup_included`), o texto `meeting_point` com coordenadas e uma pergunta livre "Onde está alojado?", que vai parar ao campo `notes` (`ServiceDetail.jsx:755-756, 829`). As `stops` são o itinerário do passeio, não recolhas |
| Quota por pickup | Não existe | — |
| Pickup, hora e preço guardados na reserva | Não existe | — |
| Confirmação directa | Existe, parcial | `operators.auto_confirm_bookings` é por operador, não por actividade, e só se aplica a reservas a pagar em dinheiro (`politicaOperador.js:17`, `publicController.js:812`). Com cartão, a reserva confirma quando o pagamento é capturado |
| Confirmação manual | Existe, parcial | Reserva `pending` + mudança de estado no painel (`reservationsController.js:753-859`). O cliente não recebe email quando o operador confirma, só uma notificação na área do viajante, em PT fixo |
| Confirmação após mínimo de participantes | Não existe | — |
| Cancelar uma saída inteira | Não existe | Só reserva a reserva (`ActivityTable.jsx:19-30`, com `window.confirm`) |
| Reembolsos | Incompleta | Manuais, pelo operador (`paymentController.js:719-756`). PayPal por API; SISP só muda o estado. Um reembolso parcial marca `refunded`. Não há registo de valores reembolsados |
| Sinal (pagamento parcial) | Não existe nas reservas | Só `groups.signal_pct` nas propostas de grupo. `payment_status='partial'` existe, mas o pagamento online cobra sempre o total; `partial` aparece quando a captura vem abaixo do total (tratado como anomalia) ou nos pagamentos manuais |
| Valor pago e valor em aberto | Incompleta | `amount_paid` existe e aparece no detalhe da reserva. O manifesto mostra `total_price`, não o que falta pagar |
| Emails editáveis por operador | Incompleta | Editáveis: automações (`automations`, PT/EN, pré-visualização só no browser) e pedido de avaliação (`review_request_templates`). Fixos no código: confirmação da reserva e recibo (`emailTemplates.js:134`). O modelo com predefinição e pré-visualização no servidor só existe para WhatsApp (`backend/src/messaging/templates.js`, tabela `message_templates`) |
| Emails de a aguardar, cancelamento, lista de espera, vaga, lembrete de pagamento | Não existem | — |
| Lista por saída (A4, PDF) | Incompleta | `ManifestoModal.jsx`: filtra por actividade e data (não por hora), ordena por nome, não agrupa por pickup, mostra o total e não o valor em aberto, e o "PDF" é `window.print()` |
| Lista de espera | Não existe | — |
| Gift cards | Não existe | `vouchers` só tem `percent` e `fixed`, sem saldo nem movimentos |
| Vários dias ou passeios na mesma reserva | Não existe | Um pagamento corresponde a uma reserva em todo o código de pagamentos |

## 2. Quem lê ou altera preço, capacidade e disponibilidade

### 2.1 Regras de hoje

- Contam como lugar ocupado as reservas em `pending`, `confirmed` e `checked_in`, mais os lugares retidos pela GYG (`ota_reservation_holds` em `held` e por expirar).
- **Actividade sem horários:** a primeira reserva do dia bloqueia a actividade inteira nesse dia. `units.capacity` não entra na conta (`verificarDisponibilidade`, `bookingHelpers.js:28`).
- **Actividade com horários:** lugares livres = capacidade do horário menos a soma de `guests` e dos retidos da GYG. Uma reserva privada ocupa o horário todo (`ocupacaoDoSlot`, `bookingHelpers.js:391`).
- **Na base de dados não há protecção contra overbooking de actividades.** As regras de exclusão 040 e 048 só cobrem estadias e reservas com duração. As actividades gravam `check_in = check_out` e `duration_minutes = null`, por isso ficam fora. Todos os caminhos lêem os lugares em JavaScript e depois inserem.
- A única protecção real é a função `criar_reserva_parceiro` (migração 079), que bloqueia a linha da unidade com `FOR UPDATE`. Só protege as reservas de parceiros umas contra as outras, porque os outros caminhos não bloqueiam a unidade.

### 2.2 Por canal

| Canal | Preço | Capacidade | Ficheiros |
|---|---|---|---|
| Página pública e widget | Calculado no servidor (`precoActividade`, `bookingHelpers.js:167-263`): adulto, criança, privado, escalões, opções, suplemento de idioma, oferta ou voucher | Verifica antes de inserir e reconta depois (`perdeuOLugar`); se perdeu o lugar, apaga a reserva | `publicController.js:390-926`, `ReservaActividade.jsx`, `CalendarioReserva.jsx`, `HorariosReserva.jsx` |
| Painel (reserva manual) | O servidor calcula, mas `total_amount` enviado pelo ecrã substitui o cálculo (`reservationsController.js:220`) | Verifica antes de inserir, sem recontagem; o tamanho do grupo não é limitado pela capacidade | `reservationsController.js:95-382`, `ReservationForm.jsx` |
| Beach Seller | Calculado no telemóvel (`BeachSale.jsx:146-160`) e enviado como `total_amount` | Não pede disponibilidade; mostra só "máx. N pax". Usa a mesma rota do painel | `BeachSale.jsx`, `BeachSeller.jsx` |
| Parcerias | `partner_price` da oferta; o preço de venda vem do vendedor | Verificação em JS e depois a função com bloqueio. Só para actividades com horários | `partnerBookingsController.js:60-184`, migração 079 |
| Conect / Discover | Preço "desde" calculado no browser (`_cartao.js:112-128`) | Regra de dia inteiro, ignora os horários | `discoverCatalogService.js:107-135` |
| GetYourGuide | `calcularPreco` × participantes; ignora preço de criança e opções | Retém 60 min; ao confirmar, não volta a contar | `gygIntegratorController.js:452-805` |
| API de catálogo | Só leitura | `diasLivresDoMes` | `backend/src/routes/catalog.js:70-100` |
| Viator, Booking.com, Airbnb | Não há código que crie reservas; só existem como valores de `source` | — | — |
| Edição da actividade | — | Mudar a capacidade ou os horários não verifica as reservas que já existem | `unitsController.js:246-248` |
| Datas bloqueadas | — | Bloqueiam o dia inteiro de uma unidade; não há forma de bloquear só um horário | `calendarController.js:84-169` |

## 3. Erros que já existem e afectam estas fases

São erros de hoje, independentes do pedido. Ficam aqui porque o modelo novo tem de os resolver ou contornar.

1. **Actividades sem horários vendem uma reserva por dia.** 25 das 29 actividades activas de operadores reais estão assim, incluindo as 9 da Zy Tours. Uma segunda família não consegue reservar o mesmo passeio no mesmo dia, mesmo com lugares livres.
2. **Reservas da GYG gravam a saída no dia seguinte** (`gygIntegratorController.js:501`). Por isso entram na regra de exclusão 040, e uma segunda reserva GYG confirmada para a mesma actividade no mesmo dia (por exemplo às 09:00 e às 15:00) é recusada pela base de dados.
3. **Painel e Beach Seller aceitam o preço enviado pelo ecrã** e não recontam os lugares depois de inserir.
4. **A GYG só é avisada de mudanças de disponibilidade** quando a reserva vem da própria GYG (`notifyAvailabilityChanged`, `:863`). Uma venda no balcão não actualiza a GYG.
5. **Reembolso parcial marca `refunded`**, não valida o valor e não tem chave de idempotência.
6. **Pagamento manual** soma a `amount_paid` com leitura e escrita separadas; dois registos ao mesmo tempo podem perder um.
7. **O webhook da PayPal responde 200 antes de processar.** Se o processamento falhar, a PayPal não volta a tentar.
8. **O voucher é contado depois de inserir a reserva.** Se o limite de usos for atingido entre as duas operações, a reserva fica com o desconto.
9. **O email de confirmação mete o nome do cliente no HTML sem escapar.**
10. **O manifesto lê o hotel de `notes_guest`**, que só o Beach Seller preenche. A página pública guarda o hotel dentro de `notes`, em texto livre.
11. **`free_cancellation_hours` é só texto mostrado ao cliente.** Nenhuma regra o aplica.
12. **Retidos da GYG nunca expiram por tarefa automática.** Deixam de contar quando passa a hora, mas ficam na tabela como `held`.

## 4. Modelo de dados proposto

Princípios:
- Tabelas novas com `operator_id`, RLS ligado e acesso retirado a `anon` e `authenticated`, como nas migrações 079 e 083. O backend continua a usar a chave de serviço e a filtrar por operador.
- Tudo é opcional por actividade. Uma actividade sem saídas activadas continua com as regras de hoje.
- Preço, desconto, saldo e lugares validados só no servidor.

### Fase 1: saídas e pickup

**`departures`** (uma linha por actividade, data e hora)
- `id`, `operator_id`, `unit_id`, `date`, `start_time`, `capacity`, `status` (`open`, `closed`, `cancelled`), `pickup_mode` (`shared`, `quota`), `cancel_reason`, `created_at`, `updated_at`
- `unique (unit_id, date, start_time)`
- Criada quando é precisa, a partir dos horários da actividade: na primeira reserva, ou quando o operador abre, fecha ou muda a capacidade de uma saída. Não se geram linhas para todos os dias futuros.

**`pickup_points`** (locais do operador)
- `id`, `operator_id`, `name_pt`, `name_en`, `address`, `lat`, `lng`, `active`

**`unit_pickups`** (pickup associado a uma actividade)
- `id`, `operator_id`, `unit_id`, `pickup_point_id`, `pickup_time` (ou minutos antes da saída), `price`, `price_basis` (`person`, `booking`), `quota` (só no modo quota), `active`, `sort`

**Colunas novas em `units`**: `uses_departures boolean default false`, `pickup_mode` por omissão.

**Colunas novas em `reservations`**, todas opcionais:
- `departure_id`, `pickup_point_id`
- cópias no momento da reserva: `pickup_name`, `pickup_time`, `pickup_price`, `pickup_total`

**Colunas novas em `ota_reservation_holds`**: `departure_id`, para os retidos da GYG contarem na mesma conta.

**Protecção contra overbooking:** um gatilho `BEFORE INSERT OR UPDATE` em `reservations` que, quando há `departure_id`:
1. bloqueia a linha da saída com `FOR UPDATE`;
2. soma os lugares das reservas que ocupam lugar e dos retidos válidos;
3. no modo quota, soma também por pickup;
4. recusa com `DEPARTURE_FULL` ou `PICKUP_FULL` se passar do limite.

Escolho o gatilho em vez de uma função chamada pelo código, porque apanha todos os caminhos, incluindo os que ainda não existem e os que hoje não bloqueiam (painel, Beach Seller, GYG). As reservas simultâneas para a mesma saída ficam em fila nessa linha. O `criar_reserva_parceiro` passa a beneficiar do mesmo bloqueio.

### Fase 2: confirmação e cancelamento

**Colunas novas em `units`**:
- `confirmation_mode` (`instant`, `manual`, `minimum`)
- `min_participants`
- `min_deadline_hours` (prazo antes da saída)

**Colunas novas em `departures`**: `min_reached_at`, `min_decision` (`keep`, `postpone`, `cancel`), `min_alerted_at`.

**Reservas a aguardar mínimo:** o estado continua `pending`, e uma coluna nova `pending_reason` (`payment`, `manual`, `minimum`) diz porquê. Acrescentar um estado novo a `reservations.status` obrigava a mexer em dezenas de filtros que hoje contam `pending/confirmed/checked_in`.

**`reservation_refunds`** (reembolsos por fazer e feitos)
- `id`, `operator_id`, `reservation_id`, `amount`, `method`, `status` (`pending`, `done`, `failed`), `provider_ref`, `reason`, `created_by`, `done_at`
- Resolve também o erro 5 da secção 3. Nada é reembolsado sem o operador carregar no botão.

**`scheduled_jobs`** (tarefas com registo e nova tentativa)
- `id`, `operator_id`, `kind`, `ref_id`, `run_at`, `status`, `attempts`, `last_error`, `dedupe_key unique`
- Tiradas da fila com `FOR UPDATE SKIP LOCKED`, como em `messaging_claim`. Corre no processo `saldesk-messaging-worker`, que já tem ciclo de 15 s.

### Fase 3: pagamento parcial, emails e listas

**Colunas novas em `units`**: `payment_mode` (`full`, `deposit`, `later`), `deposit_type` (`percent`, `fixed`), `deposit_value`.

**`reservation_payments`** (movimentos de pagamento)
- `id`, `operator_id`, `reservation_id`, `kind` (`payment`, `refund`), `amount`, `method`, `provider`, `provider_ref`, `created_at`
- `unique (provider, provider_ref)` torna os webhooks idempotentes na própria base de dados.
- `amount_paid` passa a ser mantido a partir desta tabela, o que resolve o erro 6.

**`email_templates`** (por operador; a predefinição fica no código)
- `operator_id`, `trigger`, `locale`, `subject`, `body`, `updated_at`
- `unique (operator_id, trigger, locale)`
- Gatilhos: confirmação, a aguardar confirmação, lista de espera, vaga disponível, cancelamento, lembrete de pagamento.
- Segue o modelo de `message_templates`: predefinição em código, pré-visualização no servidor, variáveis com `renderTemplate`.

**`email_outbox`**
- `unique (operator_id, dedupe_key)` para não haver envios repetidos. Reaproveita o reenvio de `emailRetryService`.

**Lista por saída**
- PDF gerado no servidor com pdfkit, que já é usado nos recibos.
- Agrupada por pickup e ordenada pela hora de recolha.

### Fase 4: lista de espera, gift cards e vários dias

**`waitlist_entries`**
- `id`, `operator_id`, `departure_id`, `customer_id`, nome, contacto, `guests`, `pickup_point_id`, `status` (`waiting`, `offered`, `expired`, `converted`, `cancelled`), `offer_token_hash`, `offer_expires_at`, `created_at`
- A ordem é a de `created_at`.
- Quando abre uma vaga, uma tarefa em `scheduled_jobs` oferece-a ao primeiro que cabe. Se o prazo expirar, passa ao seguinte.

**`gift_cards`**
- `id`, `operator_id`, `code` (único, gerado com `crypto`, 16 caracteres), `initial_amount`, `balance`, `currency`, `expires_at`, `status`, `source` (`online`, `manual`), comprador, destinatário, `created_at`

**`gift_card_movements`**
- `id`, `operator_id`, `gift_card_id`, `kind` (`issue`, `redeem`, `refund`, `adjust`, `expire`), `amount`, `balance_after`, `reservation_id`, `created_by`, `created_at`
- O uso é feito numa função com `FOR UPDATE` na linha do cartão. O `loyalty_ledger` actual não serve de modelo, porque actualiza o saldo em dois passos sem transação.

**`booking_bundles`** (vários dias ou passeios num só pagamento)
- `id`, `operator_id`, cliente, `total`, estado do pagamento
- `reservations.bundle_id`
- Cada dia continua a ser uma reserva própria e pode ser cancelado sozinho, com o reembolso dessa linha registado em `reservation_refunds`.

## 5. Riscos

- **Pagamentos (Fases 3 e 4).** Hoje um pagamento corresponde a uma reserva em todo o `paymentController`. O sinal e o pacote de vários dias mexem no coração dos pagamentos, que nunca foram testados ao vivo com SISP.
- **Vários caminhos de reserva.** São cinco (página pública, painel, Beach Seller, Parcerias, GYG), cada um com regras próprias. O gatilho cobre a contagem de lugares, mas o preço do pickup tem de ser aplicado em cada caminho.
- **GYG.** Mudar a forma como os lugares são contados afecta uma integração certificada. Os testes de certificação têm de voltar a passar.
- **Dados no JSON da descrição.** Horários, preços de criança e opções estão em `units.description`. As saídas novas lêem daí a capacidade inicial; não proponho mudar esse JSON agora.
- **Ambiente de teste.** Não há Postgres local, Docker nem Supabase CLI neste computador. Os testes de concorrência precisam de um Postgres a sério (ver secção 7).
- **Comportamento das actividades sem horários.** Passar a contar lugares muda o que essas actividades vendem. Por isso a activação é por actividade, desligada por omissão.

## 6. Estimativa por fase

Contas em dias de trabalho meus. Incluem testes e implantação, e não incluem a espera pelas suas aprovações.

| Fase | Dias | O que pesa mais |
|---|---|---|
| 1. Saídas e pickup | 7 a 9 | Gatilho e migração; os cinco caminhos de reserva; ecrã de pickups; escolha do pickup na página pública; testes de concorrência |
| 2. Confirmação e cancelamento | 5 a 6 | Mínimo de participantes com prazo e decisão; cancelar saída com pré-visualização; reembolsos pendentes; tarefas com nova tentativa |
| 3. Pagamento parcial, emails e listas | 7 a 9 | Sinal em PayPal e SISP; movimentos de pagamento; editor de emails com pré-visualização; PDF da lista |
| 4. Lista de espera, gift cards, vários dias | 8 a 11 | Pacote com um só pagamento e cancelamento por dia; compra online de gift cards |

## 7. Decisões que preciso de si antes da Fase 1

1. **Actividades que já existem.** Ficam como estão até o operador ligar as saídas, uma a uma (proposta), ou passam todas a contar lugares de uma vez?
2. **Preço do pickup.** Por pessoa, por reserva, ou o operador escolhe em cada pickup (proposta: por pessoa por omissão, por reserva nas opções avançadas)?
3. **Ambiente separado para testar migrações e concorrência.** Opções:
   - um ramo do Supabase (pago à hora, apaga-se no fim);
   - um segundo projecto Supabase gratuito só para testes;
   - instalar Postgres neste computador.
4. **Erros da secção 3.** Corrijo os erros 1 e 2 já dentro da Fase 1, porque o gatilho novo depende deles, e deixo os outros para o bloco da fase em que cada um entra? Ou prefere um bloco de correcções separado antes de tudo?
