# Excursões, Fase 1: saídas e locais de recolha

Relatório de 2026-12-29. Ramo `feat/excursoes-fase1`, nada em produção.

## O que mudou

- **Saídas.** Em cada actividade o operador pode ligar "Gerir saídas por data". Cada data e hora passa a ter os seus lugares e pode ser fechada. Vem desligado: as actividades actuais ficam como estão.
- **Locais de recolha.** O operador cria os seus locais e, em cada actividade, escolhe quais oferece, com preço, minutos antes da saída e lugares. O preço é por pessoa em grupo e por viatura em privado. Os lugares podem ser partilhados ou ter um máximo por local.
- **Reservar.** Na página pública, no painel e no Vendedor de Praia vê-se o local, a hora, o preço e as vagas. A reserva guarda o que foi aplicado nesse momento. Emails, detalhe e lista do passeio mostram a recolha.
- **Lugares.** A base de dados tranca a saída antes de aceitar cada reserva, venha da página pública, do painel, do vendedor, de um parceiro ou da GetYourGuide.
- **Erros antigos corrigidos.** Actividades sem horários somavam mal os lugares; as reservas da GetYourGuide ocupavam também o dia seguinte; os lugares retidos vencidos não eram fechados; a GetYourGuide só sabia de vagas mudadas por alguns canais.

## Testes

- Servidor: 146 suites, 2472 testes, todos passam (já com a correcção dos emails).
- Base de dados, no projecto saldesk-testes: 5 suites, 44 testes, todos passam. Incluem reservas simultâneas para o último lugar, máximo por local esgotado e isolamento entre operadores.
- App: 203 ficheiros, 5133 testes, todos passam. Build sem erros.
- Migração 085 e reversão ensaiadas no saldesk-testes.
- Ensaio na app: criar locais, reserva pública, do painel e do vendedor, baixar lugares abaixo dos vendidos (recusado), fechar uma saída, passeios privados, passeio antigo sem locais.
- GetYourGuide, em servidor local: os quatro tipos de produto, com reservar, confirmar, repetir, mudar quantidade e cancelar. A ferramenta de teste da própria GetYourGuide só chega ao servidor publicado, por isso corre-se logo a seguir à publicação.

Dos testes pedidos, ficam para as fases seguintes: mínimo de participantes, cancelamento de uma saída inteira, lista de espera e gift cards.

## Como testar à mão

1. Serviços, editar uma actividade com horários, abrir "Saídas e locais de recolha".
2. Ligar "Gerir saídas por data" e adicionar dois locais, com preço, minutos e lugares.
3. Abrir a página pública da actividade, escolher data, hora e local, e reservar.
4. Em Serviços, abrir as saídas da actividade: baixar os lugares abaixo das pessoas já reservadas (é recusado) e fechar a saída.
5. Voltar à página pública: essa hora deixa de aceitar reservas.

## Base de dados e reversão

- SQL: `database/085_saidas_pickup.sql`. Junta três tabelas e colunas novas. Não altera nem apaga reservas existentes. Se as tabelas estiverem ocupadas mais de 3 segundos, desiste sem mudar nada.
- Reversão completa: `database/085_saidas_pickup_reverter.sql`. Apaga as saídas, os locais e a recolha gravada nas reservas; o ficheiro diz o que exportar antes.
- Reversão leve, sem apagar nada: desligar as saídas (instruções no topo do mesmo ficheiro). As saídas fechadas voltam a vender.

## Ordem da publicação

1. Cópia de segurança da base de dados, do servidor e da app.
2. Consulta das actividades sem horários; migração 085; confirmação de permissões e funções.
3. Servidor, depois app, depois push da main.
4. Ferramenta de teste da GetYourGuide.
5. Esperar cerca de um dia antes de um operador tornar a recolha obrigatória, para as páginas antigas em cache desaparecerem.

Se algo falhar, repõe-se a app antes ou junto com o servidor, nunca só o servidor.

## Fica por fazer

- Mudar o local de recolha de uma reserva já feita.
- Locais de recolha na API de catálogo e nas reservas entre parceiros.
- Bloquear só um horário (hoje bloqueia-se o dia todo).
- Lista A4 agrupada por recolha e hora do passeio nos emails (Fase 3).

## Anexo 1: decisões tomadas durante a execução

Copiadas do registo de trabalho, por ordem, com o custo se estiverem erradas. T1 a T14 são as tarefas do plano.

- Ruling: T4 e T5 passam `capacidade: unit.capacity` ao perdeuOLugar quando a actividade nao tem horarios — sem isso o erro 1 ficava por corrigir na pagina publica e no painel — custo se errado: uma linha a mudar.
- Ruling: na T1 o implementador nao usa ferramentas MCP do Supabase; escreve o SQL delta em <workspace>/task-1-delta.sql, o controlador aplica-o no saldesk-testes e corre o GREEN — evita dar a um subagente acesso ao projecto de producao — custo se errado: um passo manual a mais.
- Ruling: nenhum subagente usa ferramentas MCP do Supabase nem toca na producao; testes de BD so via backend/.env.test.
- Task 3: Ruling: capacidade 1 por omissao bloqueia grupos (plan-mandated) — o codigo fica: em producao so 1 de 23 actividades activas sem horarios tem capacidade 1, e e um servico de teste; repetir a consulta antes de implantar — custo se errado: um operador ver grupos recusados ate corrigir a capacidade
- Task 3: Ruling: lugarRetido.js (lugarAindaLivre) e o select do getAvailabilityMonth entram ja nesta ronda e nao na T4 — sao chamadores directos da regra nova e o plano nao os atribui — custo se errado: nenhum relevante
- Task 4: Ruling: opcoes por viatura pagam a recolha por viatura (a reserva continua a partilhar lugares) — a regra do dono e "grupo por pessoa, privado por viatura" e o parametro viaturas do plano so faz sentido assim; nenhum operador tem opcoes por viatura — custo se errado: mudar uma funcao (T4, T5, T13 usam a mesma)
- Task 4: Ruling: o minor 2 (grupo privado maior do que a capacidade da saida) entra na ronda — com saidas a pagina mostra a hora livre e a reserva e sempre recusada; so muda actividades com uses_departures — custo se errado: uma condicao
- Task 5: Ruling: no painel e no Beach Seller o pickup nunca e obrigatorio (PICKUP_REQUIRED ignorado), so INVALID_PICKUP recusa — os operadores nunca sao recusados por preco/opcoes neste caminho e o ecra so ganha o campo na T12 — custo se errado: uma condicao
- Task 5: Ruling: ao editar pessoas o total refeito inclui o pickup, e pickup_total e pickup_time acompanham pessoas/hora — senao o total recalculado perdia o pickup — custo se errado: contas do total
- Task 5: Ruling: ao mudar de servico, o pickup so fica se o servico novo tiver o mesmo local; senao sai da reserva e a resposta diz preco.pickup_removido — o local pertence ao servico — custo se errado: poucas linhas
- Task 5: Ruling: reserva sem saida (hora antiga, servico sem saidas, estado que nao ocupa) grava departure_id null quando a data/hora/servico mudam; nunca cria saida para reserva cancelada — o gatilho so dispara com departure_id
- Task 5: Ruling: baixar pessoas (ou manter) na mesma saida nunca e recusado por lugares, como no gatilho — custo se errado: uma condicao
- Task 5: Ruling: reserva sem departure_id so ganha saida quando muda data/hora/servico ou AUMENTAM as pessoas; se so baixam, fica sem saida — ligar corre a verificacao completa do gatilho e podia recusar uma reducao; mais simples do que tentar e repetir — custo se errado: uma condicao
- Task 5: Ruling: preco nao recalculado + servico novo com o mesmo local: so mudam pickup_name e pickup_time, valores ficam; sem o local: limpa o pickup, total_price fica, pickup_removido true — custo se errado: poucas linhas
- Task 5: Ruling: servico que ja nao usa saidas: departure_id passa a null tambem quando as pessoas aumentam (ponto de atencao 3) — custo se errado: uma condicao
- Task 5: Ruling: actividades sao de um so dia ao criar (check_out = check_in, seja o que for enviado) e o preco e sempre por pessoa — nenhum ecra envia outra coisa; so a GYG gravou 2 datas (83 reservas) — custo se errado: actividades de varios dias precisariam de regra propria
- Task 6: Ruling: o preco GYG continua calculado sobre dia -> dia seguinte (calcularPreco com datas iguais da 0); so muda o check_out gravado — custo se errado: nenhum, e o comportamento actual
- Task 6: Ruling: na mudanca de quantidade, a reserva antiga nunca se perde: verificar saida fechada antes de a cancelar e, se o gatilho recusar a reactivacao, repor com departure_id null e registar no log — a contagem JS continua a ve-la pela hora — custo se errado: um lugar a mais numa saida que o gatilho nao ve
- Task 6: Ruling: grupo GYG maior do que a capacidade da saida e recusado (como o gatilho); so com uses_departures — custo se errado: uma condicao
- Task 6: Ruling: sem local de recolha nas reservas GYG (a GYG nao o envia nesta fase) — custo se errado: campo a preencher a mao
- Task 6: Ruling: indice unico parcial reservations_ota_hold_unico acrescentado a 085 (ainda fora de producao) e aplicado so no saldesk-testes (085c_retido_uma_reserva); reversao: cai com a coluna ota_hold_id — custo se errado: largar um indice
- Task 6: Ruling: quartos e viaturas ligados a GYG mantem a regra antiga (intervalo e check_out no dia seguinte); em producao os 4 servicos ligados sao actividades — custo se errado: um ramo a mais
- Task 6: Ruling: book repetido para um retido ja convertido devolve sucesso com os mesmos bilhetes (antes INVALID_RESERVATION), por "webhooks idempotentes" — custo se errado: se o auto-teste da GYG esperar erro, voltar atras; REPETIR O AUTO-TESTE ANTES DE PUBLICAR
- Task 7: Ruling: avisar em todos os sitios que mudam vagas, nao so nos do plano — titulo da tarefa e "todos os canais" — custo se errado: avisos a mais, juntos em 10 s e sem efeito se a actividade nao esta na GYG
- Task 6: Ruling: a ronda 2 inclui tambem o aviso no log quando a reposicao nao muda nenhuma linha (Minor do revisor), por tocar a mesma regra — custo se errado: uma linha de log
- Task 7: Ruling: os avisos de createBooking e cancelBooking da GYG passam tambem por avisarGyg (hoje os erros sao engolidos) — custo se errado: aviso ate 10 s mais tarde
- Task 7: Ruling: tempo limite de 15 s no pedido a GYG; no log so a mensagem do erro, nunca o objecto do axios (leva as credenciais) — custo se errado: uma constante
- Task 7: Ruling: gravacao que falha a meio e desfeita tambem avisa (o aviso le o estado actual, por isso nunca anuncia mal) — custo se errado: um envio a mais
- Task 7: Ruling: avisos em memoria chegam; reinicio ou falha longa corrige-se na mudanca seguinte — custo se errado: vagas antigas na GYG ate a proxima mudanca (fila persistente so com scheduled_jobs, Fase 2)
- Task 8: Ruling: a ligacao das reservas antigas corre sempre que o PUT traz uses_departures:true (nao so na passagem de false a true), depois de gravar o interruptor; so olha para as que tem departure_id null — repara uma ligacao interrompida — custo se errado: uma consulta a mais por gravacao
- Task 8: Ruling: o GET de saidas traz tambem blocked (dia bloqueado) e private (saida ocupada por privado), e as saidas existentes cujo horario ja nao esta na ficha — sem isto o ecra da T11 mostra vagas falsas — custo se errado: dois campos
- Task 8: Ruling: com uses_departures ligado, todos os horarios precisam de lugares inteiros >= 1; senao DEPARTURES_NEED_TIME_SLOTS (a tabela departures recusa outros valores) — custo se errado: mensagem
- Task 8: Ruling: PATCH recusa datas passadas e actividades com as saidas desligadas (400 DEPARTURES_OFF) — custo se errado: uma condicao
- Task 8: Ruling: ponto de recolha "em uso" = ligado a uma actividade ou a uma reserva; nos dois casos desactiva em vez de apagar — custo se errado: nenhum dado perdido
- Task 8: Ruling: leituras para operador e colaborador, escritas so para o operador, como em unitsController; sem limite por plano (decisao do dono: base em todos)
- Task 8: Ruling: a ronda inclui os Minor 1, 2, 3 (contagem de quem esta por ligar) e 4 (reserva reactivada sem saida ganha uma), por serem a mesma regra: nenhuma reserva activa fica fora da conta do gatilho sem aviso — custo se errado: ronda um pouco maior
- Task 8: Ruling: o servidor liga as reservas por ligar sempre que grava description ou uses_departures com as saidas ligadas no estado final, sem depender do ecra — custo se errado: uma consulta por gravacao
- Task 9: Ruling: p_departure_id so vai no pedido quando ha saida — custo se errado: nenhum (a funcao tem valor por omissao)
- Task 9: Ruling: reservas de parceiro sem escolha de pickup nesta fase, e nao se recusam por isso — custo se errado: campo a acrescentar depois
- Task 10: Ruling: a seccao so se usa depois de a actividade existir ("Guarde primeiro a actividade"), como a de Parcerias — evita POST seguido de PUT — custo se errado: um passo a mais ao criar
- Task 10: Ruling: texto PT "recolha" e nao "pickup" (os erros e o resto da app ja dizem "local de recolha") — custo se errado: textos
- Task 10: Ruling: gravar primeiro a actividade e depois os locais; os locais so vao se foram carregados sem erro e mudaram (o PUT substitui a lista: um carregamento falhado apagava tudo) — custo se errado: nenhum
- Task 10: Ruling: avisos mostrados na propria janela depois de gravar, com "Fechar"; o aviso de lotacao vai sem numeros porque a API nao os traz — custo se errado: texto
- Task 9: Ruling: a tranca da unidade passa a FOR NO KEY UPDATE na 085 — as chamadas de parceiro continuam em fila entre si e as FK deixam de esperar — custo se errado: voltar a FOR UPDATE
- Task 9: Ruling: a ronda inclui o Minor 1 (teste de concorrencia que nao disputava a saida), porque e o teste que prova a correccao
- Task 9: Ruling: a linha de co-autoria Opus 5.6 e a correcta (a instrucao actual substitui a do plano) — o Minor 3 fica sem efeito
- Task 10: Ruling: o interruptor so fica bloqueado para LIGAR sem horarios; desligar e sempre possivel — custo se errado: nenhum
- Task 10: Ruling: se os locais falharem depois de a actividade gravar, a janela fica aberta com o erro e "guardar" outra vez repete tudo — custo se errado: texto
- Task 11: Ruling: as pessoas mostradas sao booked + held (reservas da GYG por confirmar contam como lugares ocupados), com a linha a dize-lo quando held > 0 — custo se errado: texto
- Task 11: Ruling: o PATCH devolve warnings; o ecra mostra-os como na ficha (T10) — custo se errado: texto
- Task 11: Ruling: capacity so vai no PATCH quando o numero mudou (grava sempre capacity_custom) — custo se errado: nenhum
- Task 10: Ruling: subir a quota tem de ligar logo as reservas recusadas por PICKUP_FULL: PUT /units/:id/pickups passa a correr a ligacao com as saidas ligadas e devolve warnings (mesma regra da T8) — vai na ronda de correccoes — custo se errado: uma consulta por gravacao
- Task 10: Ruling: exigir todos os horarios validos para ligar o interruptor (mais apertado do que a decisao 3) fica: e a regra do servidor — custo se errado: texto
- Task 10: Ruling: local escrito e nao adicionado bloqueia a gravacao com mensagem — fica
- Task 10: Ruling: a ronda inclui a ligacao no PUT dos locais (backend), os Minor 1 a 4 e um tempo limite de 60 s nos dois PUT — custo se errado: ronda maior
- Task 11: Ruling: nao recua para antes de hoje (hora de Cabo Verde); a janela mostra 14 dias e anda 7 de cada vez — custo se errado: um botao
- Task 11: Ruling: a T11 acerta o texto DEPARTURE_FULL da ficha, que passa a apontar para o ecra Saidas — custo se errado: texto
- Task 11: Ruling: depois de um pedido sem resposta ou 5xx, "Guardar" envia mesmo com o numero igual — fica (o servidor pode ter gravado sem ligar) — custo se errado: saida marcada como alterada a mao
- Task 11: Ruling: a ronda inclui os Minor 1 (nao fechar a janela a meio), 2 (dizer que fechar impede a GYG de confirmar os lugares retidos), 3, 4 e 5 — custo se errado: textos
- Task 12: Ruling: "Sem recolha" e o valor de partida; local com menos vagas do que as pessoas fica desactivado com as vagas a vista — custo se errado: texto
- Task 12: Ruling: na edicao o local de recolha so se mostra (o PUT ignora pickup_point_id) e avisa-se quando preco.pickup_removido — custo se errado: acrescentar edicao depois
- Task 12: Ruling: o numero de lugares na lista de horarios do formulario do painel continua o do horario, nao o da saida — minor para a revisao final
- Task 12: Ruling: criar reservas a partir do Calendario com horarios (recusadas com INVALID_TIME_SLOT, erro que ja existia) corrige-se na ronda da T12: o formulario precisa das unidades completas — custo se errado: um pedido a mais
- Task 12: Ruling: arrastar no Calendario tem de avisar quando a recolha e retirada; BeachSale limpa a hora ao mudar de tour — na mesma ronda
- Task 12: Ruling: a ronda inclui os 6 Minor, os 3 pontos ja decididos (Calendario com horarios, arrastar com aviso, hora ao mudar de tour) e o mesmo valor por omissao em BeachSeller.jsx:102 — custo se errado: ronda maior
- Task 13: Ruling: a escolha faz-se so na coluna (ReservaActividade); o ActivityModal mostra-a na revisao e envia pickup_point_id. O caminho do modal sem seleccao ja nao se usa (nunca abre sem a coluna) e fica como esta — custo se errado: um caminho antigo sem recolha, que o servidor recusa com PICKUP_REQUIRED
- Task 13: Ruling: GET pickups leva date, time, mode, option e lang; "Vou ter ao ponto de encontro" envia pickup vazio; textos com "recolha", nunca "pickup" — custo se errado: texto
- Task 13: Ruling: PICKUP_FULL/INVALID_PICKUP/PICKUP_REQUIRED no envio voltam a coluna com os dados do cliente guardados e a lista pedida de novo — custo se errado: o cliente volta a escrever os dados
- Task 13: Ruling: despachada em paralelo com a nova revisao da T12 (ficheiros diferentes; o revisor le do git) — custo se errado: uma ronda da T12 espera pela T13
- Task 14: Ruling: escapar todos os dados vindos de fora nos dois emails (nome, notas, contactos, servico), nao so o nome do local: hoje vao sem escape, incluindo os da pagina publica — custo se errado: nenhum
- Task 14: Ruling: os quatro sitios que enviam estes emails (reserva no painel, avisosReserva, voucher, e o caminho pago) levam pickup_name e pickup_time; hotel continua quando nao ha local escolhido
- Task 14: Ruling: a janela "09:00 — 09:30" fica para o hotel do Vendedor de Praia (pedido explicito do dono, 510af3d); com um local de recolha escolhido mostra-se so a hora gravada, e sem hora nao ha linha — custo se errado: um texto
- Task 13: Ruling: aceites as preocupacoes 1 (lista falhada bloqueia a reserva, como a cotacao), 3 (UNAVAILABLE volta a coluna) e 5 (formato do preco da pagina); a 4 (preco a combinar com recolha paga so no local) confirma-se na revisao — custo se errado: texto ou bloqueio a mais
- Task 14: Ruling: despachada em paralelo com a revisao da T13 (ficheiros diferentes); o escape dos emails num commit proprio, o primeiro, para se poder publicar a parte se o dono quiser
- Task 13: Ruling: X descarta os dados do cliente (aparelho partilhado numa recepcao) — custo se errado: quem fecha por engano volta a escrever
- Task 14: Ruling: na ronda de correccoes, o email do operador mostra o hotel sempre que foi escrito, a coluna de pedidos especiais deixa de mostrar JSON, e o voucher reenviado leva o hotel — erros que ja existiam nos mesmos ecras ("corrigir") — custo se errado: texto a mais
- Task 14: Ruling: a lista do passeio ganha CSS de impressao minimo (so a tabela, sem altura maxima nem scroll); a lista A4 agrupada por recolha continua na Fase 3 — custo se errado: CSS a retirar
- Final: revisao final em dois revisores (servidor+BD; app+contrato), pacote abe2e81..f831920 dividido em final-servidor.diff, final-app.diff e final-textos.diff. Ruling: dividir porque o pacote inteiro (1,5 MB) nao cabe numa leitura — custo se errado: um problema entre as duas partes escapa; cada um tem a lista do contrato para conferir
- Final: Ruling: corrigem-se os 5, e dos Minor: 1, 2, 3, 4, 5, 6 (dizer "na vespera"), 7, 8 (aviso na ficha), 9 (editar e apagar locais no painel), 10, 13 — custo se errado: ronda maior. Ficam para depois: 11 (centimos nas listas), 12, 14
- Final: Ruling: revoga a decisao da T13 sobre a lista falhada: sem recolha escolhida e com cotacao valida a reserva segue — custo se errado: nenhum, o servidor recusa se for obrigatoria
- Final: Ruling: sem horarios e tour_type privado = o dia inteiro ocupado por uma reserva, como hoje em producao — custo se errado: um operador vende menos
- Final: Ruling: um retido da GYG valido converte-se mesmo com a saida fechada (so cancelada recusa); muda o gatilho da 085 e o aviso do ecra — custo se errado: mais uma pessoa numa saida fechada, ja prometida
- Final: Ruling: GET /departures sem unit_id devolve as linhas gravadas de todas as actividades com saidas; Calendario e painel inicial usam-no — custo se errado: um pedido a mais
- Final: Ruling: "na vespera" deduz-se de pickup_time > start_time, sem coluna nova — custo se errado: nenhum
- Final: Ruling: actividade sem opcoes, sem preco por pessoa e com preco privado = modo privado tambem no painel e no vendedor (passeio e recolha) — custo se errado: total diferente num caso que hoje nao existe
- Final: Ruling: GET /public/:slug ganha has_pickups por actividade e GET /pickup-points ganha units [{id,name}] por local (pedidos pela metade da app, itens 12 e 13) — custo se errado: dois campos a mais
- Final: Ruling: texto dos horarios passa a "Sem horarios aqui, o cliente escolhe so a data, sem hora." nas 4 linguas -- o antigo dizia "dia inteiro (como hoje)", falso para passeios de grupo -- custo se errado: mudar uma frase.

## Anexo 2: pontos menores adiados

Copiados do registo de trabalho. Alguns foram resolvidos em tarefas posteriores, quando o próprio texto ou o anexo 1 o diz.

- Task 1: minor (deferred): bloco de reversao da 085 descreve em comentario o revoke/grant da 079 em vez de o escrever por extenso
- Task 1: minor (deferred): sem teste a chamar criar_reserva_parceiro sem p_departure_id
- Task 2: minor (deferred): resolverPickup sem startTime da "NaN:NaN" -> carregado para a T4 (actividades sem horarios com pickup), que o corrige
- Task 2: minor (deferred): resolverPickup so devolve pickup_name em PT; parametro saida sem uso
- Task 2: minor (deferred): saidasEmLote e a contagem de pickups nao filtram por operator_id (ids ja sao do operador)
- Task 2: minor (deferred): obterOuCriarSaida nao valida slot.capacity numerico
- Task 3: minor (deferred): Discover compara o total do dia com units.capacity mesmo com horarios; ignora retidos GYG e saidas
- Task 3: minor (deferred): ocupacaoDiasEmLote so embrulha ocupacaoDias
- Task 3: minor (deferred): diasLivresDoMes conta so o dia do check_in; Discover conta ate ao check_out
- Task 3: minor (deferred): perdeuOLugar pode lancar depois do insert e deixar a reserva na BD -> carregado para T4 (publica) e T5 (painel): apagar a linha e relancar
- Task 3: minor (deferred): prepararPagamento pode lancar depois de o dinheiro sair (SISP/PayPal); ver na revisao final
- Task 3: minor (deferred): ocupacaoDoSlot, retidosGygDoDia, ocupacaoSlotsEmLote, listarSlotsComDisponibilidade e a leitura de reservas do perdeuOLugar ainda ignoram erros da BD
- Task 4: minor (deferred): perdeuOLugar (leitura de reservas) e retidosGygDoDia ignoram o erro do Supabase; tratar com os outros da T3 na vaga final
- Task 4: minor (deferred): 409 antes do insert e INVALID_TIME_SLOT da reserva sem message_en
- Task 4: minor (deferred): getPickups ignora erro nas leituras de operador e unidade (404 em vez de 500)
- Task 4: minor (deferred): arredondamento total+pickup e regra "sem viaturas conta 1" repetidos
- Task 4: minor (deferred): check_out de varios dias aceite em actividade sem horarios
- Task 4: minor (deferred): repor a retida apos perdeuOLugar sem saida nao volta a ver os lugares (janela de ms, sem gatilho); chamar lugarAindaLivre antes de repor
- Task 5: minor (deferred): total_amount do dono sem validacao ('' grava 0; texto ou negativo da 500)
- Task 5: minor (deferred): perdeuOLugar ignora o erro da leitura de reservas (repetido de T3/T4: tratar na vaga final)
- Task 5: minor (deferred): desfazerReserva duplicado com publicController, argumentos trocados
- Task 5: minor (deferred): falta teste de DEPARTURE_FULL/CLOSED do gatilho na edicao
- Task 5: minor (deferred): PUT do dono aceita check_out posterior numa actividade de um dia; ReservationForm perde a duracao de reservas GYG de 2 datas ao mudar a data
- Task 6: minor (deferred, ja existia): createBooking repetido pela GYG para o mesmo retido responde INVALID_RESERVATION e dois pedidos simultaneos podem gravar 2 reservas; ver na revisao final face a regra "webhooks idempotentes"
- Task 6: minor (deferred): erros ignorados em leituras antigas (:208, :658, :669, :858); comentario de validarBookingItems fora do sitio; afterAll dos testes de BD ignora erros
- Task 6: minor (deferred): 4 casos raros de resposta perdida da BD descritos no relatorio (Fix round 1, concerns 1-4)
- Task 6: minor (deferred): bilhetes da repeticao feitos com os bookingItems do pedido repetido; 1o book nao confere gygBookingReference com external_ref; leituras paralelas de reservas e retidos; repeticao apos dupla falha salta limparReservaSubstituida
- Task 6: minor (deferred): retido por confirmar conta duas vezes ate 60 min para os outros canais (recusa vendas, nunca vende a mais)
- Task 6: minor (deferred): duas reservas ja activas da mesma referencia: so a mais nova e trocada, sem log; dois book simultaneos de retidos diferentes da mesma referencia; cancelBooking nao fecha um retido held; sem teste da falha de escrita em :415
- Task 7: minor (deferred): actividade inactiva continua anunciada com lugares; codigo GYG retirado ou trocado nao avisa o produto antigo
- Task 7: minor (deferred): cancelamentoParceiro le a unidade depois da rpc (falha perde o aviso); insert com resposta perdida so avisa no book da GYG; falta um teste que junte avisarGyg ao axios; mock repetido em 22 testes; leituras sem limite de tempo
- Task 8: minor (deferred): corrida entre ler a actividade e ligar o interruptor (Minor, janela curta); updateUnit com mais de 100 linhas; saidasActividade.js com dois assuntos
- Task 8: minor (deferred): rota de estado nao volta a conferir o estado ao gravar (reserva por pagar que expira nesse instante); reporReservaAntiga da GYG fica sem saida quando o gatilho recusa (de proposito, com log)
- Task 8: minor (deferred): retido da GYG a mudar quantidade conta em dobro ao baixar a capacidade (recusa a mais, ate 60 min); reporReservaAntiga de reserva que ja nao tinha saida volta sem log
- Task 9: minor (deferred): horario com 0 lugares fica escondido aos parceiros mesmo que a saida desse dia tenha lugares (partnerOffersController.js:125, ja existia)
- Task 9: minor (deferred): apagar uma actividade ao mesmo tempo que entra uma reserva directa pode dar deadlock (teorico, muito raro)
- Task 10: minor (deferred): texto de DEPARTURE_FULL aponta para os lugares da saida; rever quando existir o ecra das saidas (T11)
- Task 10: minor (deferred): a releitura depois de uma gravacao falhada nao cobre fechar a janela a meio do pedido nem reabrir antes de ela chegar (Units.jsx:219-222); a releitura pode repor por instantes um estado mais antigo na lista (Units.jsx:99-103); duas criacoes seguidas partilham o alvo 'create'; comentario do AvisosSaidas desactualizado; actividade so com preco privado e reserva nao privada no painel cobra recolha por pessoa
- Task 11: minor (deferred): StaffColaboradores.test.jsx falhou 1 vez em 3 (aviso act, parece tempo); Modal nao prende o Tab (ja existia); de/nl sem revisao nativa
- Task 11: minor (deferred): uma releitura pode repor por segundos uma linha um pouco mais antiga (SaidasModal 84-96)
- Task 11: minor (deferred): depois de um tempo esgotado o servidor pode gravar ja depois da releitura, e a linha diz que nao gravou
- Task 11: minor (A CORRIGIR na ronda da revisao final): o bloco "Ligar as reservas" (SaidasModal 341-349) nao se compara com uma linha mais nova: pode reabrir uma saida que outro aparelho fechou ou repor lugares antigos; mostrar so com a saida aberta e igual ao pedido, e reler antes de enviar
- Task 11: minor (deferred): quisFechar pode ficar a verdadeiro (147); numero igual ao mostrado nao volta a ser enviado (277); api.js:32 renova a sessao sem tempo limite
- Task 12: minor (deferred): getSellerMeta/saveSellerMeta usam SELLER_META_KEY, que nao existe (perdida em c0432f1); nenhum ecra grava esses dados, por isso o filtro de passeios por vendedor em BeachSale e codigo morto: retirar
- Task 12: minor (deferred): comentario desactualizado em ReservationForm.jsx:120; na edicao a hora de recolha mostrada e a guardada ate gravar
- Task 13: minor (deferred): cliente que volta atras no PayPal ve os seus proprios lugares retidos como ocupados na lista de recolha (como ja acontece nos horarios; precisa do servidor)
- Task 13: minor (deferred): aviso "ja nao esta disponivel" pode piscar antes de a escolha automatica ser limpa (useRecolhaReserva 56-64); comentario desactualizado em useLocaisRecolha 18-19; voltar do banco pela cache do browser pode mostrar a janela com os dados
- Task 14: minor (deferred): o detalhe da reserva nao mostra o pedido especial do cliente; editar reserva de restaurante com notas em texto livre perde o texto (RestaurantCreateModal.jsx:36)
- Task 14: minor (deferred): valores que nao sao texto dentro de notes_guest (so por API) partem a lista: aceitar so texto ou numero em notasDoCliente e hotelDoCliente
- Final: minor (deferred): Calendario usa o dia em UTC (das 23h em Cabo Verde abre no dia seguinte, ja existia); retidos da GYG fora do painel inicial e do Calendario; cartoes do Discover ainda leem "Recolha no hotel" da caixa antiga; dono pode gravar actividade so privada a 0 para um numero de pessoas sem preco
- Final: minor (deferred): reserve da GYG em actividade privada sem horarios nao confere o grupo com units.capacity (ja era assim); mudanca de quantidade da GYG em saida fechada entretanto e recusada e a reserva antiga fica
- Final: minor (deferred): Calendario e mapa de 14 dias mostram "4/8 vagas" (50%) num passeio privado ja ocupado; a segunda reserva e recusada pelo servidor. Ja era assim.
- Final: minor (deferred): o email ao cliente e ao operador nao diz a hora do passeio (so a da recolha); a do operador vem nas notas, menos nas vendas do vendedor de praia. Fazer na Fase 3 (emails editaveis).
- Final: minor (deferred): o formulario do painel oferece uma hora fechada; ao gravar diz "Esta saida esta fechada." e mantem os dados.
- Final: minor (deferred): a quem reserva pela pagina publica uma saida fechada entretanto, a mensagem e "Sem vagas neste horario".
- Final: minor (deferred): o primeiro toque em Confirmar do vendedor com a lista de locais a carregar perde-se se a actividade nao tiver locais (BeachSale.jsx:200).
