# Contas de demonstracao (hotel, rent-a-car e restaurante)

Quatro scripts SQL enchem uma conta de hotel, de rent-a-car ou de restaurante com dados ficticios para mostrar o painel em demonstracoes comerciais.

## Scripts

- `marcar-demo.sql`: marca a conta como demonstracao (`is_demo`, plano business activo por 10 anos, tour e onboarding feitos, fuso de Cabo Verde, ilha do Sal). Recusa (tudo antes de alterar) se o operador nao existir, se tiver reservas, quartos/unidades ou clientes, ou se `created_at` tiver mais de 3 dias (a conta tem de ser recem-registada). Antes do UPDATE emite um `RAISE NOTICE` com os valores anteriores (is_demo, plan, plan_status, plan_paid_until, trial_ends_at, island_id, timezone), para se poder desfazer um engano. Guarde esse NOTICE.
- `seed-hotel.sql`: apaga os dados do operador (avaliacoes, pedidos, reservas, clientes, quartos) e cria 12 quartos (11 activos, 1 inactivo), cerca de 40 clientes ficticios (emails em example.com), reservas na janela de -10 a +14 dias e 12 blocos de historico, e 8 avaliacoes. So corre em conta de hotel com `is_demo = true`. Pode repetir-se.
- `seed-rentacar.sql`: apaga os dados do operador (avaliacoes, pedidos, reservas, clientes, viaturas) e cria 8 viaturas (7 activas, 1 inactiva; uma com o seguro a caducar em menos de 30 dias), cerca de 40 clientes ficticios (emails em example.com), alugueres na janela de -10 a +14 dias, 12 blocos de historico e 6 avaliacoes. Inclui um aluguer Executivo com motorista. So corre em conta de rent-a-car (`operator_type = 'rentacar'`) com `is_demo = true`. Pode repetir-se.
- `seed-restaurant.sql`: apaga os dados do operador (avaliacoes, pedidos, reservas, clientes, mesas e pratos) e cria 10 mesas (9 activas, 1 inactiva, em Interior e Esplanada), 6 pratos do menu digital, cerca de 40 clientes ficticios (emails em example.com), 18 reservas de hoje (8 ao almoco, 10 ao jantar, 2 pending, 1 sem hora, 3 com ocasiao ou pedidos), 6 a 14 reservas por dia na janela de -10 a +14 dias, 12 blocos de historico, 7 pre-pedidos (4 de hoje e 3 de dias passados) e 6 avaliacoes. So corre em conta de restaurante (`operator_type = 'restaurant'`) com `is_demo = true`. Pode repetir-se.

## Ordem

1. Registar a conta de demonstracao na app (tipo hotel, rent-a-car ou restaurante) e anotar o slug.
2. `marcar-demo.sql`
3. `seed-hotel.sql` (hotel), `seed-rentacar.sql` (rent-a-car) ou `seed-restaurant.sql` (restaurante)
4. A pergunta de verificacao do tipo respectivo, abaixo.

## Autorizacao

Cada execucao precisa da autorizacao explicita do dono. Nao correr nenhum script sem ela.

## Como correr

1. Copiar o ficheiro e substituir o marcador `__SLUG__` pelo slug real, entre as aspas (aparece uma unica vez em cada script, na declaracao de v_slug; pode usar substituir-tudo). Se o marcador ficar por substituir, o script recusa-se a correr.
2. Correr o script inteiro pela ferramenta de base de dados (e um unico bloco `DO`, por isso e atomico: ou entra tudo ou nada).
3. O `RAISE NOTICE` final mostra as contagens de quartos, reservas, clientes e avaliacoes.

## Pergunta de verificacao do hotel

Depois de `seed-hotel.sql`, substituir `__SLUG__` e correr. Esperado: 8 quartos ocupados esta noite, 3 chegadas, 2 saidas e 2 por receber.

```sql
WITH h AS (SELECT (now() AT TIME ZONE 'Atlantic/Cape_Verde')::date AS d)
SELECT
  (SELECT count(DISTINCT r.unit_id)
     FROM reservations r
     JOIN units u ON u.id = r.unit_id AND u.status = 'active'
    WHERE r.operator_id = o.id
      AND r.status IN ('pending', 'confirmed', 'checked_in', 'checked_out')
      AND r.check_in <= h.d AND r.check_out > h.d) AS ocupados_esta_noite,
  (SELECT count(*) FROM reservations r
    WHERE r.operator_id = o.id
      AND r.status IN ('pending', 'confirmed', 'checked_in', 'checked_out')
      AND r.check_in = h.d) AS chegadas_hoje,
  (SELECT count(*) FROM reservations r
    WHERE r.operator_id = o.id
      AND r.status IN ('pending', 'confirmed', 'checked_in', 'checked_out')
      AND r.check_out = h.d) AS saidas_hoje,
  (SELECT count(*) FROM reservations r
    WHERE r.operator_id = o.id
      AND r.status IN ('confirmed', 'checked_in', 'checked_out')
      AND r.check_in <= h.d
      AND r.payment_status IN ('pending', 'partial')) AS por_receber
FROM operators o, h
WHERE o.slug = '__SLUG__';
```

## Pergunta de verificacao do rent-a-car

Depois de `seed-rentacar.sql`, substituir `__SLUG__` e correr. Esperado: 5 viaturas na rua hoje (de 7 activas), 2 levantamentos, 2 devolucoes, 1 devolucao em atraso e 2 por receber. A viatura em atraso (checked_in com check_out antes de hoje) conta como na rua so hoje.

```sql
WITH h AS (SELECT (now() AT TIME ZONE 'Atlantic/Cape_Verde')::date AS d)
SELECT
  (SELECT count(DISTINCT r.unit_id)
     FROM reservations r
     JOIN units u ON u.id = r.unit_id AND u.status = 'active'
    WHERE r.operator_id = o.id
      AND r.status IN ('pending', 'confirmed', 'checked_in', 'checked_out')
      AND ((r.check_in <= h.d AND r.check_out >= h.d)
           OR (r.status = 'checked_in' AND r.check_out < h.d))) AS na_rua_hoje,
  (SELECT count(*) FROM units u
    WHERE u.operator_id = o.id AND u.status = 'active') AS viaturas_activas,
  (SELECT count(*) FROM reservations r
    WHERE r.operator_id = o.id
      AND r.status IN ('pending', 'confirmed')
      AND r.check_in = h.d) AS levantamentos_hoje,
  (SELECT count(*) FROM reservations r
    WHERE r.operator_id = o.id
      AND r.status = 'checked_in'
      AND r.check_out = h.d) AS devolucoes_hoje,
  (SELECT count(*) FROM reservations r
    WHERE r.operator_id = o.id
      AND r.status = 'checked_in'
      AND r.check_out < h.d) AS devolucoes_em_atraso,
  (SELECT count(*) FROM reservations r
    WHERE r.operator_id = o.id
      AND r.status IN ('confirmed', 'checked_in', 'checked_out')
      AND r.check_in <= h.d
      AND r.payment_status IN ('pending', 'partial')) AS por_receber
FROM operators o, h
WHERE o.slug = '__SLUG__';
```

## Pergunta de verificacao do restaurante

Depois de `seed-restaurant.sql`, substituir `__SLUG__` e correr. Esperado: 18 reservas hoje (8 ao almoco, 10 ao jantar), 9 mesas activas, 2 por receber e 4 pre-pedidos de hoje. As mesas sao as unidades que nao sao `menu_item`.

```sql
WITH h AS (SELECT (now() AT TIME ZONE 'Atlantic/Cape_Verde')::date AS d)
SELECT
  (SELECT count(*) FROM units u
    WHERE u.operator_id = o.id AND u.status = 'active'
      AND u.unit_type NOT IN ('menu_item', 'tasting_menu')) AS mesas_activas,
  (SELECT count(*) FROM reservations r
    WHERE r.operator_id = o.id
      AND r.status IN ('pending', 'confirmed', 'checked_in', 'checked_out')
      AND r.check_in = h.d) AS reservas_hoje,
  (SELECT count(*) FROM reservations r
    WHERE r.operator_id = o.id
      AND r.status IN ('pending', 'confirmed', 'checked_in', 'checked_out')
      AND r.check_in = h.d AND r.start_time < time '17:00') AS almoco_hoje,
  (SELECT count(*) FROM reservations r
    WHERE r.operator_id = o.id
      AND r.status IN ('pending', 'confirmed', 'checked_in', 'checked_out')
      AND r.check_in = h.d AND (r.start_time >= time '17:00' OR r.start_time IS NULL)) AS jantar_hoje,
  (SELECT count(*) FROM reservations r
    WHERE r.operator_id = o.id
      AND r.status IN ('confirmed', 'checked_in', 'checked_out')
      AND r.check_in <= h.d
      AND r.payment_status IN ('pending', 'partial')) AS por_receber,
  (SELECT count(*) FROM orders od
    WHERE od.operator_id = o.id AND od.source = 'reservation' AND od.status = 'received') AS pre_pedidos_hoje
FROM operators o, h
WHERE o.slug = '__SLUG__';
```

Nota: as datas do seed e desta pergunta usam a data local de Cabo Verde (`now() AT TIME ZONE 'Atlantic/Cape_Verde'`), nao o `current_date` do servidor (UTC).

## Cartao "Utilizacao do demo"

O cartao "Utilizacao do demo" do painel do fundador (backend adminController, getDemoUsage) conta a conta da demonstracao publica: o operador `is_demo` cujo email e o DEMO_OPERATOR_EMAIL; sem correspondencia, o operador `is_demo` mais antigo (o de actividades). As contas de demonstracao por tipo (hotel, rent-a-car, restaurante) nao entram nesse cartao.
