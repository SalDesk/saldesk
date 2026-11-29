# Conta de demonstracao do hotel

Dois scripts SQL enchem uma conta de hotel com dados ficticios para mostrar o painel em demonstracoes comerciais.

## Scripts

- `marcar-demo.sql`: marca a conta como demonstracao (`is_demo`, plano business activo por 10 anos, tour e onboarding feitos, fuso de Cabo Verde, ilha do Sal). Recusa (tudo antes de alterar) se o operador nao existir, se tiver reservas, quartos/unidades ou clientes, ou se `created_at` tiver mais de 3 dias (a conta tem de ser recem-registada). Antes do UPDATE emite um `RAISE NOTICE` com os valores anteriores (is_demo, plan, plan_status, plan_paid_until, trial_ends_at, island_id, timezone), para se poder desfazer um engano. Guarde esse NOTICE.
- `seed-hotel.sql`: apaga os dados do operador (avaliacoes, pedidos, reservas, clientes, quartos) e cria 12 quartos (11 activos, 1 inactivo), cerca de 40 clientes ficticios (emails em example.com), reservas na janela de -10 a +14 dias e 12 blocos de historico, e 8 avaliacoes. So corre em conta de hotel com `is_demo = true`. Pode repetir-se.

## Ordem

1. Registar a conta de demonstracao na app (tipo hotel) e anotar o slug.
2. `marcar-demo.sql`
3. `seed-hotel.sql`
4. A pergunta de verificacao abaixo.

## Autorizacao

Cada execucao precisa da autorizacao explicita do dono. Nao correr nenhum script sem ela.

## Como correr

1. Copiar o ficheiro e substituir o marcador `__SLUG__` pelo slug real, entre as aspas (aparece uma unica vez em cada script, na declaracao de v_slug; pode usar substituir-tudo). Se o marcador ficar por substituir, o script recusa-se a correr.
2. Correr o script inteiro pela ferramenta de base de dados (e um unico bloco `DO`, por isso e atomico: ou entra tudo ou nada).
3. O `RAISE NOTICE` final mostra as contagens de quartos, reservas, clientes e avaliacoes.

## Pergunta de verificacao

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

Nota: as datas do seed e desta pergunta usam a data local de Cabo Verde (`now() AT TIME ZONE 'Atlantic/Cape_Verde'`), nao o `current_date` do servidor (UTC).

## Cartao "Utilizacao do demo"

O cartao "Utilizacao do demo" do painel do fundador (backend adminController, getDemoUsage) conta a conta da demonstracao publica: o operador `is_demo` cujo email e o DEMO_OPERATOR_EMAIL; sem correspondencia, o operador `is_demo` mais antigo (o de actividades). As contas de demonstracao por tipo (hotel, rent-a-car, restaurante) nao entram nesse cartao.
