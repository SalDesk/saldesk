-- Dados ficticios para a conta de demonstracao do restaurante.
-- Substituir o marcador do slug (ver a declaracao de v_slug) pelo slug do operador antes de correr (depois de marcar-demo.sql).
-- Idempotente: apaga os dados desse operador e volta a criar tudo.
--
-- CONSTRUCAO DOS NUMEROS FIXOS (sem sorteios; tudo por indices e restos de divisao)
-- Mesas 1 a 9 estao activas e a mesa 10 esta inactiva (nunca recebe reservas).
-- Zonas: mesas 1 a 6 em Interior, 7 a 10 em Esplanada. Lugares (capacity_max): 2, 2, 4, 4, 6, 4, 2, 4, 6 e 4
-- (activas: 34 lugares). Pratos: 6 unidades menu_item, que nunca contam como mesa.
-- Cada reserva e (dia, mesa, hora), com dia relativo a hoje (0 = hoje) e check_out = check_in.
-- Cada mesa tem 3 lugares por dia que nunca se sobrepoem: almoco (12:30, 13:00 ou 13:30), jantar
-- cedo (19:00, 19:30 ou 20:00) e jantar tarde (21:30). Com a duracao por omissao de 90 minutos
-- o jantar cedo acaba no maximo as 21:30, quando o jantar tarde comeca.
--
-- 1. Hoje ("nucleo", lista fixa): 18 reservas.
--    - 8 de almoco (12:30 a 14:00) e 10 de jantar, das quais 9 com hora (19:00 a 21:00) e 1 sem hora (mesa 4).
--    - Mesas ocupadas ao mesmo tempo: no maximo 23 pessoas ao almoco e 28 ao jantar (pico claro ao jantar).
--    - 2 pending (jantar das 20:30 e das 21:00). As outras dependem da hora em Cabo Verde:
--      terminadas (hora + duracao ja passada) = checked_out, a decorrer = checked_in, as restantes = confirmed.
--    - 3 com notes_guest em JSON (turno, ocasiao e/ou pedidos_especiais).
--    - 3 reservas de grupo (5 ou 6 pessoas) com sinal de 40, 50 e 40, ja pago; as restantes valem 0 (paga-se na mesa).
--    - 2 reservas com duration_minutes = 120 (mesas 3 e 5 ao almoco); todas as outras ficam com null.
--    - 4 reservas de hoje tem pre-pedido (encomenda recebida, estado received): mesa 5 ao almoco, mesa 3, mesa 5 e mesa 9 ao jantar.
-- 2. Janela de -10 a +14 dias (sem hoje): 6 a 14 reservas por dia (14 ao sabado, 13 a sexta, 10 a quinta,
--    9 ao domingo, 6 a 8 nos outros dias). Escolhem-se por uma permutacao fixa dos 27 lugares do dia
--    (restos de divisao), pelo que nunca se sobrepoem. Passado = checked_out; futuro = pending (1 em 7) ou confirmed.
--    Grupo (5 ou 6 pessoas) so no jantar cedo das mesas 5 e 9, com sinal de 20 a 50.
-- 3. Por receber: exactamente 2 reservas com check_in <= hoje, estado confirmed, checked_in ou checked_out
--    e pagamento partial (a da mesa 5 ha 3 dias e a da mesa 9 ha 6 dias, ambas checked_out, sinal pago pela metade).
--    Todas as outras com check_in <= hoje estao paid (as de valor 0 contam como pagas).
-- 4. Historico: 12 blocos de 30 dias antes da janela, 4 a 8 reservas checked_out por bloco.
-- 5. Pre-pedidos: 3 de dias passados (encomenda entregue, estado delivered) e os 4 de hoje; cada um com 1 a 3 pratos.
-- 6. Avaliacoes: 6, em reservas checked_out distintas de dias passados, escolhidas de seis em seis.

DO $$
DECLARE
  v_slug     text := '__SLUG__';
  v_op       uuid;
  v_hoje     date := (now() AT TIME ZONE 'Atlantic/Cape_Verde')::date;
  v_agora    time := (now() AT TIME ZONE 'Atlantic/Cape_Verde')::time;
  v_demo     boolean;
  v_tipo     text;
  v_nomes    text[] := ARRAY[
    'Joao Silva|PT','Marta Ferreira|PT','Pedro Costa|PT','Ines Carvalho|PT',
    'Lukas Weber|DE','Anna Schneider|DE','Jonas Fischer|DE','Laura Becker|DE',
    'Oliver Harris|GB','Emily Clarke|GB','James Walker|GB','Sophie Turner|GB',
    'Louis Martin|FR','Camille Dubois|FR','Hugo Laurent|FR','Chloe Moreau|FR',
    'Marco Rossi|IT','Giulia Bianchi|IT','Luca Romano|IT','Sara Conti|IT',
    'Daan Jansen|NL','Sanne Bakker|NL','Lars Visser|NL','Eva Smit|NL',
    'Carlos Tavares|CV','Neusa Lopes|CV','Edson Andrade|CV','Ludmila Fortes|CV',
    'Michael Brooks|US','Jessica Howard|US','Daniel Foster|US','Ashley Morgan|US',
    'Thomas Peeters|BE','Elise Janssens|BE','Noah Maes|BE','Lotte Claes|BE',
    'Javier Garcia|ES','Lucia Navarro|ES','Pablo Ortega|ES','Carmen Vidal|ES'
  ];
  v_coment_pt text[] := ARRAY[
    'Peixe fresco e muito bem grelhado. Voltaremos.',
    'Atendimento simpatico e a cachupa estava excelente.',
    'Esplanada tranquila e comida cheia de sabor.',
    'Reserva sem problemas e a mesa estava pronta a horas.',
    'Boa relacao qualidade preco, recomendo a lagosta.',
    'Jantar perfeito para festejar o aniversario.'
  ];
  v_coment_en text[] := ARRAY[
    'Fresh fish, beautifully grilled. We will be back.',
    'Friendly service and the cachupa was excellent.',
    'Quiet terrace and food full of flavour.',
    'Booking was easy and the table was ready on time.',
    'Good value for money, I recommend the lobster.',
    'A perfect dinner to celebrate a birthday.'
  ];
  v_n_mesas  integer;
  v_n_pratos integer;
  v_n_res    integer;
  v_n_hoje   integer;
  v_n_ped    integer;
  v_n_cli    integer;
  v_n_aval   integer;
BEGIN
  -- Guarda: so corre numa conta de restaurante marcada como demonstracao
  IF v_slug = '__' || 'SLUG__' THEN
    RAISE EXCEPTION 'O marcador do slug nao foi substituido pelo slug do operador';
  END IF;

  SELECT id, is_demo, operator_type INTO v_op, v_demo, v_tipo
  FROM operators WHERE slug = v_slug;

  IF v_op IS NULL THEN
    RAISE EXCEPTION 'Operador com slug % nao encontrado', v_slug;
  END IF;
  IF v_demo IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'O operador % nao esta marcado como demonstracao (is_demo)', v_slug;
  END IF;
  IF v_tipo IS DISTINCT FROM 'restaurant' THEN
    RAISE EXCEPTION 'O operador % nao e um restaurante (operator_type = %)', v_slug, v_tipo;
  END IF;

  -- Limpeza dos dados deste operador, por ordem de dependencia
  -- (as linhas de pedido saem com os pedidos; pedidos e pratos prendem as unidades, por isso vao antes)
  DELETE FROM reviews      WHERE operator_id = v_op;
  DELETE FROM orders       WHERE operator_id = v_op;
  DELETE FROM reservations WHERE operator_id = v_op;
  DELETE FROM customers    WHERE operator_id = v_op;
  DELETE FROM units        WHERE operator_id = v_op;

  -- Tabelas temporarias de trabalho
  DROP TABLE IF EXISTS _demo_mesas;
  DROP TABLE IF EXISTS _demo_pratos;
  DROP TABLE IF EXISTS _demo_res;
  DROP TABLE IF EXISTS _demo_clientes;
  DROP TABLE IF EXISTS _demo_pedidos;
  DROP TABLE IF EXISTS _demo_itens;
  CREATE TEMP TABLE _demo_mesas (
    idx integer, zona text, zona_chave text, cap integer, ativa boolean
  ) ON COMMIT DROP;
  CREATE TEMP TABLE _demo_pratos (
    idx integer, nome text, nome_en text, desc_pt text, desc_en text, categoria text,
    alergenos text[], dietas text[], destaque boolean, prato_dia text, preco numeric
  ) ON COMMIT DROP;
  -- turno: 1 almoco, 2 jantar cedo, 3 jantar tarde. Colunas a null sao calculadas na inclusao das reservas
  CREATE TEMP TABLE _demo_res (
    dia integer, mesa integer, turno integer, hora time, pessoas integer,
    estado text, pag text, total numeric, pago numeric, dur integer, notas text
  ) ON COMMIT DROP;
  CREATE TEMP TABLE _demo_clientes (
    idx integer, nome text, pais text, lingua text, email text
  ) ON COMMIT DROP;
  CREATE TEMP TABLE _demo_pedidos (
    k integer, reservation_id uuid, unit_id uuid, estado text, criado timestamptz
  ) ON COMMIT DROP;
  CREATE TEMP TABLE _demo_itens (
    k integer, unit_id uuid, unit_name text, unit_price numeric, qtd integer
  ) ON COMMIT DROP;

  -- Mesas: 10, das quais 9 activas e 1 inactiva
  INSERT INTO _demo_mesas VALUES
    (1,  'Interior',  'interior',  2, true),
    (2,  'Interior',  'interior',  2, true),
    (3,  'Interior',  'interior',  4, true),
    (4,  'Interior',  'interior',  4, true),
    (5,  'Interior',  'interior',  6, true),
    (6,  'Interior',  'interior',  4, true),
    (7,  'Esplanada', 'esplanada', 2, true),
    (8,  'Esplanada', 'esplanada', 4, true),
    (9,  'Esplanada', 'esplanada', 6, true),
    (10, 'Esplanada', 'esplanada', 4, false);

  -- Mesas no formato do formulario de mesas (descricao em JSON, zona como unit_type, preco 0 por hora)
  INSERT INTO units (operator_id, name, description, unit_type, base_price, price_unit, capacity, status, conect_status)
  SELECT v_op,
         'Mesa ' || m.idx,
         json_build_object(
           'number', m.idx::text, 'name', NULL::text, 'zone', m.zona_chave,
           'capacity_min', 1, 'capacity_max', m.cap, 'combinable', false,
           'amenities', '[]'::json, 'included_items', '[]'::json,
           'important_info', NULL::text
         )::text,
         m.zona, 0, 'hour', m.cap,
         CASE WHEN m.ativa THEN 'active' ELSE 'inactive' END,
         'draft'
  FROM _demo_mesas m
  ORDER BY m.idx;

  -- Pratos: 6, no formato do menu digital (descricao em JSON, preco por pessoa)
  INSERT INTO _demo_pratos VALUES
    (1, 'Pasteis de atum',      'Tuna pastries',       'Pasteis fritos recheados com atum e cebola.',               'Fried pastries filled with tuna and onion.',            'entradas',          ARRAY['gluten', 'peixe'],   ARRAY[]::text[],              false, '{}', 8),
    (2, 'Cachupa rica',         'Rich cachupa',        'O prato nacional, com milho, feijao, carnes e enchidos.',   'The national dish, with corn, beans, meats and sausage.', 'pratos_principais', ARRAY[]::text[],            ARRAY['sem_gluten'],         true,  '{}', 14),
    (3, 'Peixe grelhado do dia', 'Grilled fish of the day', 'Peixe fresco grelhado, com batata cozida e legumes.', 'Fresh grilled fish with boiled potato and vegetables.', 'pratos_principais', ARRAY['peixe'],          ARRAY['sem_gluten'],         false, '{"0": true, "1": true, "2": true, "3": true, "4": true, "5": true, "6": true}', 18),
    (4, 'Lagosta grelhada',     'Grilled lobster',     'Lagosta local grelhada com manteiga de alho.',              'Local lobster grilled with garlic butter.',             'pratos_principais', ARRAY['marisco', 'lactose'], ARRAY['sem_gluten'],      true,  '{}', 25),
    (5, 'Pudim de leite',       'Milk pudding',        'Pudim caseiro com calda de caramelo.',                      'Homemade pudding with caramel sauce.',                  'sobremesas',        ARRAY['lactose', 'ovos'],   ARRAY['vegetariano'],        false, '{}', 8),
    (6, 'Ponche de cana',       'Sugarcane punch',     'Aguardente de cana com mel e sumo de limao.',               'Sugarcane spirit with honey and lime juice.',           'bebidas',           ARRAY[]::text[],            ARRAY['vegan'],              false, '{}', 9);

  INSERT INTO units (operator_id, name, description, unit_type, base_price, price_unit, capacity, status, conect_status)
  SELECT v_op,
         p.nome,
         json_build_object(
           'name_en', p.nome_en, 'desc_pt', p.desc_pt, 'desc_en', p.desc_en,
           'category', p.categoria, 'allergens', to_json(p.alergenos), 'diets', to_json(p.dietas),
           'featured', p.destaque, 'daily_special', p.prato_dia::json
         )::text,
         'menu_item', p.preco, 'person', 1, 'active', 'draft'
  FROM _demo_pratos p
  ORDER BY p.idx;

  -- Clientes ficticios (emails sempre em example.com)
  INSERT INTO _demo_clientes (idx, nome, pais, lingua, email)
  SELECT t.i::integer,
         split_part(t.e, '|', 1),
         split_part(t.e, '|', 2),
         CASE WHEN split_part(t.e, '|', 2) IN ('PT', 'CV') THEN 'pt' ELSE 'en' END,
         lower(split_part(split_part(t.e, '|', 1), ' ', 1)) || '.' ||
         lower(split_part(split_part(t.e, '|', 1), ' ', 2)) || '@example.com'
  FROM unnest(v_nomes) WITH ORDINALITY AS t(e, i);

  INSERT INTO customers (operator_id, name, email, country_code, language)
  SELECT v_op, cl.nome, cl.email, cl.pais, cl.lingua
  FROM _demo_clientes cl
  ORDER BY cl.idx;

  -- Reservas de hoje (nucleo): ver o comentario no topo
  -- pend = true fica pending; sem hora fica confirmed; o resto segue a hora actual em Cabo Verde
  INSERT INTO _demo_res (dia, mesa, turno, hora, pessoas, estado, pag, total, pago, dur, notas)
  SELECT 0, t.mesa, t.turno, t.hora, t.pessoas,
         CASE WHEN t.pend THEN 'pending'
              WHEN t.hora IS NULL THEN 'confirmed'
              WHEN t.hora + COALESCE(t.dur, 90) * interval '1 minute' <= v_agora THEN 'checked_out'
              WHEN t.hora <= v_agora THEN 'checked_in'
              ELSE 'confirmed' END,
         'paid', t.total, t.total, t.dur, t.notas
  FROM (VALUES
    (1, 1, time '12:30', 2, false, 0,  NULL::integer, NULL::text),
    (2, 1, time '12:30', 2, false, 0,  NULL,          NULL),
    (3, 1, time '12:30', 4, false, 0,  120,           NULL),
    (4, 1, time '13:00', 3, false, 0,  NULL,          NULL),
    (5, 1, time '13:00', 6, false, 40, 120,           json_build_object('turno', 'almoco', 'ocasiao', 'negocios')::text),
    (6, 1, time '13:00', 4, false, 0,  NULL,          NULL),
    (7, 1, time '14:00', 2, false, 0,  NULL,          NULL),
    (8, 1, time '14:00', 4, false, 0,  NULL,          NULL),
    (1, 2, time '19:00', 2, false, 0,  NULL,          json_build_object('turno', 'jantar', 'ocasiao', 'lua_de_mel')::text),
    (2, 2, time '19:30', 2, false, 0,  NULL,          NULL),
    (3, 2, time '20:00', 4, false, 0,  NULL,          NULL),
    (4, 2, time '20:00', 4, false, 0,  NULL,          NULL),
    (5, 2, time '20:00', 6, false, 50, NULL,          NULL),
    (6, 2, time '20:30', 4, false, 0,  NULL,          NULL),
    (7, 2, time '20:30', 2, true,  0,  NULL,          NULL),
    (8, 2, time '21:00', 4, true,  0,  NULL,          NULL),
    (9, 2, time '19:30', 6, false, 40, NULL,          json_build_object('turno', 'jantar', 'ocasiao', 'aniversario', 'pedidos_especiais', 'Bolo com velas')::text),
    (4, 2, NULL,         3, false, 0,  NULL,          NULL)
  ) AS t(mesa, turno, hora, pessoas, pend, total, dur, notas);

  -- Reservas da janela de -10 a +14 dias (sem hoje): n por dia e os lugares escolhidos por permutacao fixa
  -- chave = ((lugar * 11 + dia * 13 + 400) % 27) e uma permutacao dos 27 lugares do dia (11 e primo com 27);
  -- ficam os n de menor chave; o jantar cedo das mesas 5 (dia -3) e 9 (dia -6) entra sempre (chave -1)
  INSERT INTO _demo_res (dia, mesa, turno, hora)
  SELECT z.dia, z.mesa, z.turno,
         CASE z.turno
           WHEN 1 THEN time '12:30' + (z.mesa % 3) * interval '30 minutes'
           WHEN 2 THEN time '19:00' + (z.mesa % 3) * interval '30 minutes'
           ELSE time '21:30'
         END
  FROM (
    SELECT p.dia, p.mesa, p.turno, p.qtd,
           row_number() OVER (PARTITION BY p.dia ORDER BY p.chave) AS rn
    FROM (
      SELECT d.dia,
             CASE extract(dow FROM v_hoje + d.dia)::integer
               WHEN 6 THEN 14 WHEN 5 THEN 13 WHEN 4 THEN 10 WHEN 0 THEN 9
               ELSE 6 + ((d.dia + 20) % 3)
             END AS qtd,
             m.idx AS mesa, t.turno,
             CASE WHEN (d.dia = -3 AND m.idx = 5 AND t.turno = 2)
                    OR (d.dia = -6 AND m.idx = 9 AND t.turno = 2) THEN -1
                  ELSE ((m.idx * 3 + t.turno) * 11 + d.dia * 13 + 400) % 27 END AS chave
      FROM (SELECT s AS dia FROM generate_series(-10, 14) AS s WHERE s <> 0) d
      CROSS JOIN (SELECT idx FROM _demo_mesas WHERE ativa) m
      CROSS JOIN generate_series(1, 3) AS t(turno)
    ) p
  ) z
  WHERE z.rn <= z.qtd;

  -- Historico: 12 blocos de 30 dias, 4 a 8 reservas checked_out por bloco (a mesma mesa nunca repete no mesmo dia)
  INSERT INTO _demo_res (dia, mesa, turno, hora)
  SELECT h.dia, h.mesa, h.turno,
         CASE h.turno
           WHEN 1 THEN time '12:30' + (h.mesa % 3) * interval '30 minutes'
           WHEN 2 THEN time '19:00' + (h.mesa % 3) * interval '30 minutes'
           ELSE time '21:30'
         END
  FROM (
    SELECT -11 - 30 * b + 1 + k * 3 AS dia,
           1 + ((b * 5 + k * 3) % 9) AS mesa,
           1 + ((b + k) % 3) AS turno
    FROM generate_series(1, 12) AS b, generate_series(0, 7) AS k
    WHERE k < 4 + ((b * 3) % 5)
  ) h;

  -- Reservas: cliente, origem, metodo, pessoas e valores por indice da reserva
  WITH q AS (
    SELECT r.*, row_number() OVER (ORDER BY r.dia, r.hora NULLS LAST, r.mesa) AS seq
    FROM _demo_res r
  ),
  d1 AS (
    SELECT q.*, m.cap,
           COALESCE(q.pessoas,
                    CASE WHEN q.mesa IN (5, 9) AND q.turno = 2 THEN 5 + (q.seq % 2)::integer
                         ELSE 2 + (q.seq % (least(m.cap, 4) - 1))::integer END) AS pes
    FROM q JOIN _demo_mesas m ON m.idx = q.mesa
  ),
  d2 AS (
    SELECT d1.*,
           COALESCE(d1.total, CASE WHEN d1.pes >= 5 THEN 20 + 10 * (d1.seq % 4) ELSE 0 END) AS tot,
           COALESCE(d1.estado, CASE WHEN d1.dia < 0 THEN 'checked_out'
                                    WHEN d1.seq % 7 = 0 THEN 'pending'
                                    ELSE 'confirmed' END) AS est,
           v_hoje + d1.dia AS ci,
           d1.seq % 20 AS m20
    FROM d1
  ),
  d3 AS (
    SELECT d2.*,
           COALESCE(d2.pag, CASE WHEN d2.dia < 0 THEN
                                   CASE WHEN (d2.dia = -3 AND d2.mesa = 5 AND d2.turno = 2)
                                          OR (d2.dia = -6 AND d2.mesa = 9 AND d2.turno = 2)
                                        THEN 'partial' ELSE 'paid' END
                                 WHEN d2.tot = 0 THEN 'paid'
                                 WHEN d2.seq % 2 = 0 THEN 'paid'
                                 ELSE 'pending' END) AS pagto
    FROM d2
  )
  INSERT INTO reservations (
    operator_id, unit_id, customer_id, customer_name, customer_email, customer_country,
    check_in, check_out, guests, total_price, status, source,
    payment_status, payment_method, amount_paid, start_time, duration_minutes, notes_guest, created_at
  )
  SELECT v_op, u.id, c.id, c.name, c.email, c.country_code,
         d3.ci, d3.ci,
         d3.pes,
         d3.tot,
         d3.est,
         CASE WHEN d3.m20 < 8 THEN 'direct'
              WHEN d3.m20 < 14 THEN 'public'
              ELSE 'manual' END,
         d3.pagto,
         CASE WHEN COALESCE(d3.pago, CASE d3.pagto WHEN 'paid' THEN d3.tot WHEN 'partial' THEN round(d3.tot / 2, 2) ELSE 0 END) > 0
              THEN (ARRAY['cash', 'transfer', 'paypal'])[1 + (d3.seq % 3)::integer] END,
         COALESCE(d3.pago, CASE d3.pagto WHEN 'paid' THEN d3.tot WHEN 'partial' THEN round(d3.tot / 2, 2) ELSE 0 END),
         d3.hora,
         d3.dur,
         d3.notas,
         least(least(d3.ci - (1 + ((d3.seq * 7) % 20))::integer, v_hoje)::timestamp + interval '10 hours', now())
  FROM d3
  JOIN units u ON u.operator_id = v_op AND u.name = 'Mesa ' || d3.mesa
  JOIN _demo_clientes cl ON cl.idx = 1 + ((d3.seq * 7) % 40)
  JOIN customers c ON c.operator_id = v_op AND c.email = cl.email;

  -- Pre-pedidos: 4 de hoje (recebidos) e 3 de dias passados (entregues), 1 a 3 pratos cada um
  INSERT INTO _demo_pedidos (k, reservation_id, unit_id, estado, criado)
  SELECT row_number() OVER (ORDER BY s.ordem, s.check_in, s.start_time, s.id), s.id, s.unit_id, s.estado,
         least(s.created_at + interval '5 minutes', now())
  FROM (
    SELECT r.id, r.unit_id, r.check_in, r.start_time, r.created_at, 'received' AS estado, 1 AS ordem
    FROM reservations r
    JOIN units u ON u.id = r.unit_id
    WHERE r.operator_id = v_op AND r.check_in = v_hoje
      AND (u.name, r.start_time) IN (('Mesa 5', time '13:00'), ('Mesa 3', time '20:00'),
                                     ('Mesa 5', time '20:00'), ('Mesa 9', time '19:30'))
    UNION ALL
    SELECT w.id, w.unit_id, w.check_in, w.start_time, w.created_at, 'delivered', 2
    FROM (
      SELECT r.id, r.unit_id, r.check_in, r.start_time, r.created_at,
             row_number() OVER (ORDER BY r.check_in DESC, r.start_time, r.id) AS rn
      FROM reservations r
      WHERE r.operator_id = v_op AND r.status = 'checked_out'
        AND r.check_in < v_hoje AND r.check_in >= v_hoje - 10
    ) w
    WHERE w.rn IN (1, 13, 25)
  ) s;

  INSERT INTO _demo_itens (k, unit_id, unit_name, unit_price, qtd)
  SELECT p.k, pr.id, pr.name, pr.base_price, 1 + ((p.k + j.j) % 3)
  FROM _demo_pedidos p
  CROSS JOIN generate_series(0, 2) AS j(j)
  JOIN _demo_pratos dp ON dp.idx = 1 + ((p.k * 2 + j.j) % 6)
  JOIN units pr ON pr.operator_id = v_op AND pr.unit_type = 'menu_item' AND pr.name = dp.nome
  WHERE j.j < 1 + (p.k % 3);

  INSERT INTO orders (operator_id, unit_id, reservation_id, source, status, total_price, created_at)
  SELECT v_op, p.unit_id, p.reservation_id, 'reservation', p.estado,
         (SELECT sum(i.unit_price * i.qtd) FROM _demo_itens i WHERE i.k = p.k),
         p.criado
  FROM _demo_pedidos p
  ORDER BY p.k;

  INSERT INTO order_items (order_id, unit_id, unit_name, unit_price, quantity)
  SELECT o.id, i.unit_id, i.unit_name, i.unit_price, i.qtd
  FROM _demo_itens i
  JOIN _demo_pedidos p ON p.k = i.k
  JOIN orders o ON o.operator_id = v_op AND o.reservation_id = p.reservation_id
  ORDER BY i.k, i.unit_name;

  -- Avaliacoes: 6, em reservas checked_out distintas de dias passados, de seis em seis
  INSERT INTO reviews (operator_id, reservation_id, customer_id, rating, comment, is_public, created_at)
  SELECT v_op, p.id, p.customer_id,
         CASE WHEN p.k % 3 = 0 THEN 4 ELSE 5 END,
         CASE WHEN p.lingua = 'pt' THEN v_coment_pt[p.k::integer] ELSE v_coment_en[p.k::integer] END,
         true,
         least((p.check_out + 1)::timestamp + interval '10 hours', now())
  FROM (
    SELECT z.*, row_number() OVER (ORDER BY z.rn) AS k
    FROM (
      SELECT r.id, r.customer_id, r.check_out, cl.language AS lingua,
             row_number() OVER (ORDER BY r.check_in DESC, r.start_time, r.id) AS rn
      FROM reservations r
      JOIN customers cl ON cl.id = r.customer_id
      WHERE r.operator_id = v_op AND r.status = 'checked_out' AND r.check_in < v_hoje
    ) z
    WHERE z.rn % 6 = 1
    ORDER BY z.rn
    LIMIT 6
  ) p;

  -- Totais dos clientes a partir das reservas checked_out
  UPDATE customers c
  SET total_visits = x.visitas, total_spent = x.gasto
  FROM (
    SELECT r.customer_id, count(*)::integer AS visitas, sum(r.total_price) AS gasto
    FROM reservations r
    WHERE r.operator_id = v_op AND r.status = 'checked_out' AND r.customer_id IS NOT NULL
    GROUP BY r.customer_id
  ) x
  WHERE c.id = x.customer_id;

  SELECT count(*) INTO v_n_mesas  FROM units WHERE operator_id = v_op AND unit_type <> 'menu_item';
  SELECT count(*) INTO v_n_pratos FROM units WHERE operator_id = v_op AND unit_type = 'menu_item';
  SELECT count(*) INTO v_n_res    FROM reservations WHERE operator_id = v_op;
  SELECT count(*) INTO v_n_hoje   FROM reservations WHERE operator_id = v_op AND check_in = v_hoje;
  SELECT count(*) INTO v_n_ped    FROM orders WHERE operator_id = v_op;
  SELECT count(*) INTO v_n_cli    FROM customers WHERE operator_id = v_op;
  SELECT count(*) INTO v_n_aval   FROM reviews WHERE operator_id = v_op;

  RAISE NOTICE 'Seed do restaurante %: % mesas, % pratos, % reservas (% hoje), % pre-pedidos, % clientes, % avaliacoes',
    v_slug, v_n_mesas, v_n_pratos, v_n_res, v_n_hoje, v_n_ped, v_n_cli, v_n_aval;
END
$$;
