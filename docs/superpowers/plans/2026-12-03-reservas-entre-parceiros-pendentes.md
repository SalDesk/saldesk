# Reservas entre parceiros — decisões e pendentes

Registo da execução do plano `2026-12-03-reservas-entre-parceiros.md` (ramo `feat/reservas-entre-parceiros`, e2f48e3..60b017b). Testes no fim: servidor 896/896, ecrã 4369/4369.

## Implantação (só com autorização do dono)

1. Aplicar `database/079_reservas_entre_parceiros.sql` (confirmar antes com list_migrations que não foi aplicada) e fazer a verificação ao vivo da Tarefa 4, passo 6.
2. Implantar o servidor.
3. Implantar o ecrã.

A ordem conta. Se o servidor for implantado antes da 079, cancelar e apagar reservas dá erro 500. Se o ecrã for implantado antes do servidor, todas as reservas mostram um erro na secção de serviços de parceiros.

## Decisões tomadas durante a execução

1. Os testes que dependem do dia de hoje congelam a data em 2026-12-03 12:00 UTC. Custo se estiver errado: nenhum.
2. A lista Hoje passou a usar `{ nome, parceiro }` e todos os consumidores foram actualizados. Custo se estiver errado: lista Hoje partida (os testes apanham).
3. Os avisos aos operadores não esperam pelo email. Custo se estiver errado: nenhum.
4. O pedido manual de avaliação recusa reservas de parceiro com o código `PARTNER_MESSAGES_DISABLED`. Custo se estiver errado: o texto do erro fala em mensagens "automáticas".
5. O preço de venda ao cliente vem preenchido com o custo do parceiro e é validado antes de gravar. Custo se estiver errado: o vendedor tem de editar mais um campo.
6. Os botões manuais +/- ficam escondidos para qualquer parceiro SalDesk, incluindo os pendentes. Custo se estiver errado: nenhum.
7. O prestador não pode juntar serviços de parceiros a uma reserva que recebeu de um parceiro. Custo se estiver errado: nenhum.
8. Cancelamentos vindos da Viator e da GYG (webhook, cancelBooking, rebook) passam a cancelar também os serviços de parceiro. Reservas com pagamento por cartão ainda retido não aceitam serviços de parceiro até estarem pagas. Custo se estiver errado: o vendedor espera pelo pagamento antes de juntar o serviço.
9. As correcções SQL entraram na própria 079, porque ainda não foi aplicada. Custo se estiver errado: nenhum.

## Pequenos pendentes (podem esperar)

### Servidor
- `listar` em Parcerias lê todas as ligações sem paginação, o que pode ficar curto com muito volume.
- mark-paid e criar devolvem 500 com um uuid mal formado.
- Uma ligação já paga que depois é cancelada não regista a devolução entre operadores.
- Marcar no_show na reserva do vendedor não toca no serviço do parceiro.
- As vagas não são bloqueadas entre reservas públicas, do painel e da GYG. Já era assim antes deste ramo.
- GYG createBooking: se a criação do cliente falhar, a reserva antiga fica cancelada sem cancelar o serviço do parceiro. Já era assim antes deste ramo.
- Os textos dizem "1 pessoas". `eliminar` não limita a procura ao operador.

### Ecrã
- Erros de Cancelar e de Avançar estado na tabela de actividades só vão para a consola.
- Modal de serviço de parceiro:
  - o botão Confirmar fica activo enquanto as ofertas recarregam;
  - Escape fecha também a janela de fora;
  - a data do serviço aparece em formato cru.
- Na partilha com parceiros, depois de um erro ao carregar, o formulário fica editável com os valores por defeito.
- Contas:
  - o bloco de comissões mostra 0 € quando só há parceiros SalDesk;
  - "1 pessoas";
  - o botão Cancelar fica activo durante a gravação.
- O formulário de edição não avisa que o serviço do parceiro fica como estava quando se mudam as datas.

### Testes
Faltam alguns casos (limites do mês, respostas atrasadas, vários serviços com prazos diferentes). `Reservations.test.jsx` não simula o serviço de parceiros.

## Para o dono decidir

- "Parceiros" também aparece como categoria no registo manual de despesas. Está aceite: a coluna é texto livre.
