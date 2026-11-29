-- Dados ficticios para a conta de demonstracao do hotel.
-- Substituir o marcador do slug (ver a declaracao de v_slug) pelo slug do operador antes de correr (depois de marcar-demo.sql).
-- Idempotente: apaga os dados desse operador e volta a criar tudo.
--
-- CONSTRUCAO DOS NUMEROS FIXOS (sem sorteios; tudo por indices e restos de divisao)
-- Quartos 1 a 11 estao activos, o 12 esta inactivo e nunca recebe reservas.
-- Cada estadia e (quarto, inicio, noites) com inicio em dias relativos a hoje (0 = hoje).
-- Nenhuma estadia do mesmo quarto se sobrepoe: as de historico vivem em blocos de 30 dias
-- que nao se tocam, e as da janela verificam sobreposicao antes de entrar.
--
-- 1. Estadias fixas ("nucleo"), que garantem os numeros marcados:
--    - Dentro do hotel (checked_in, entrada < hoje < saida): quartos 1 a 5 (5 estadias, pedido: pelo menos 4).
--    - Chegadas de hoje: quarto 6 (pending, pagamento pending), quartos 7 e 8 (confirmed, paid).
--    - Saidas de hoje: quartos 9 e 10 (checked_in, saida = hoje).
--    - Ocupacao esta noite = quartos 1 a 8 = 8 de 11 (73 %). Os quartos 9, 10 e 11 ficam livres.
--    - Por receber: exactamente 2 estadias com entrada <= hoje, estado confirmed, checked_in ou
--      checked_out e pagamento partial: quarto 9 (saida de hoje) e quarto 11 (checked_out, ha dias).
--      Todas as outras com entrada <= hoje estao paid.
-- 2. Estadias de enchimento (janela de -10 a +14 dias): so entram se NAO cobrirem esta noite,
--    NAO comecarem hoje e NAO acabarem hoje. Assim nao mexem em: ocupacao de hoje, chegadas
--    de hoje, saidas de hoje, estadias em curso, nem em pagamentos por receber. As do passado
--    (acabam antes de hoje) sao checked_out e paid; as futuras sao pending ou confirmed.
--    Fins de semana tem mais estadias (limite maior na sexta, sabado, quinta e domingo).
--    A ocupacao nocturna da janela fica por volta de 55 % a 95 % (varia com o dia da semana).
-- 3. Historico: 12 blocos de 30 dias antes da janela, 4 a 8 estadias checked_out por bloco.
-- 4. Avaliacoes: 8, em estadias checked_out distintas, escolhidas de seis em seis.

DO $$
DECLARE
  v_slug     text := '__SLUG__';
  v_op       uuid;
  v_hoje     date := (now() AT TIME ZONE 'Atlantic/Cape_Verde')::date;
  v_demo     boolean;
  v_tipo     text;
  v_s        integer;
  v_r        integer;
  v_n        integer;
  v_dow      integer;
  v_lim      integer;
  v_estado   text;
  v_pag      text;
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
    'Quarto limpo e com vista fantastica. Voltaremos.',
    'Pessoal muito simpatico e pequeno-almoco excelente.',
    'Optima localizacao, perto da praia. Recomendo.',
    'Tudo correu na perfeicao, check-in muito rapido.',
    'Bom conforto e boa relacao qualidade preco.',
    'Estadia tranquila, quarto espacoso e silencioso.',
    'Fomos muito bem recebidos, obrigado a toda a equipa.',
    'Excelente para umas ferias a dois na ilha do Sal.'
  ];
  v_coment_en text[] := ARRAY[
    'Clean room with a fantastic view. We will be back.',
    'Very friendly staff and an excellent breakfast.',
    'Great location, close to the beach. Recommended.',
    'Everything went perfectly and check-in was very quick.',
    'Good comfort and good value for money.',
    'Quiet stay, spacious and silent room.',
    'We were made to feel very welcome, thank you to the whole team.',
    'Excellent for a couples holiday on Sal island.'
  ];
  v_n_unid   integer;
  v_n_res    integer;
  v_n_cli    integer;
  v_n_aval   integer;
BEGIN
  -- Guarda: so corre numa conta de hotel marcada como demonstracao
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
  IF v_tipo IS DISTINCT FROM 'hotel' THEN
    RAISE EXCEPTION 'O operador % nao e um hotel (operator_type = %)', v_slug, v_tipo;
  END IF;

  -- Limpeza dos dados deste operador, por ordem de dependencia
  DELETE FROM reviews      WHERE operator_id = v_op;
  DELETE FROM orders       WHERE operator_id = v_op;
  DELETE FROM reservations WHERE operator_id = v_op;
  DELETE FROM customers    WHERE operator_id = v_op;
  DELETE FROM units        WHERE operator_id = v_op;

  -- Tabelas temporarias de trabalho
  DROP TABLE IF EXISTS _demo_rooms;
  DROP TABLE IF EXISTS _demo_stays;
  DROP TABLE IF EXISTS _demo_clientes;
  CREATE TEMP TABLE _demo_rooms (
    idx integer, num text, rname text, tipo text, andar text, vista text,
    preco numeric, cap integer, ativo boolean
  ) ON COMMIT DROP;
  CREATE TEMP TABLE _demo_stays (
    quarto integer, inicio integer, noites integer, estado text, pagamento text
  ) ON COMMIT DROP;
  CREATE TEMP TABLE _demo_clientes (
    idx integer, nome text, pais text, lingua text, email text
  ) ON COMMIT DROP;

  -- Quartos: 12, dos quais 11 activos e 1 inactivo
  INSERT INTO _demo_rooms VALUES
    (1,  '101', 'Vista Jardim',     'Twin',   '1', 'Jardim',    85,  2, true),
    (2,  '102', 'Jardim Tranquilo', 'Twin',   '1', 'Jardim',    85,  2, true),
    (3,  '103', 'Vista Mar',        'Double', '1', 'Mar',       95,  2, true),
    (4,  '104', 'Piscina',          'Double', '1', 'Piscina',   95,  2, true),
    (5,  '201', 'Cidade',           'Twin',   '2', 'Cidade',    85,  2, true),
    (6,  '202', 'Vista Mar',        'Double', '2', 'Mar',       95,  2, true),
    (7,  '203', 'Mar Superior',     'Double', '2', 'Mar',       95,  2, true),
    (8,  '204', 'Piscina Superior', 'Double', '2', 'Piscina',   95,  2, true),
    (9,  '301', 'Suite Mar',        'Suite',  '3', 'Mar',       160, 3, true),
    (10, '302', 'Suite Panoramica', 'Suite',  '3', 'Mar',       160, 3, true),
    (11, '303', 'Vista Cidade',     'Double', '3', 'Cidade',    95,  2, true),
    (12, '304', 'Em Renovacao',     'Twin',   '3', 'Sem vista', 85,  2, false);

  INSERT INTO units (operator_id, name, description, unit_type, base_price, capacity, status, conect_status)
  SELECT v_op,
         rm.num || ' — ' || rm.rname,
         json_build_object(
           'number', rm.num, 'name', rm.rname, 'floor', rm.andar, 'view', rm.vista,
           'capacity_kids', 0, 'amenities', '[]'::json, 'included_items', '[]'::json,
           'important_info', NULL::text, 'description', NULL::text,
           'price_low', NULL::text, 'price_mid', NULL::text,
           'price_high', NULL::text, 'price_peak', NULL::text
         )::text,
         rm.tipo, rm.preco, rm.cap,
         CASE WHEN rm.ativo THEN 'active' ELSE 'inactive' END,
         'draft'
  FROM _demo_rooms rm
  ORDER BY rm.idx;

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

  -- Estadias fixas (nucleo): ver o comentario no topo
  INSERT INTO _demo_stays (quarto, inicio, noites, estado, pagamento) VALUES
    (1,  -2, 5, 'checked_in',  'paid'),
    (2,  -1, 3, 'checked_in',  'paid'),
    (3,  -3, 4, 'checked_in',  'paid'),
    (4,  -4, 7, 'checked_in',  'paid'),
    (5,  -1, 5, 'checked_in',  'paid'),
    (6,   0, 3, 'pending',     'pending'),
    (7,   0, 2, 'confirmed',   'paid'),
    (8,   0, 5, 'confirmed',   'paid'),
    (9,  -3, 3, 'checked_in',  'partial'),
    (10, -2, 2, 'checked_in',  'paid'),
    (11, -6, 3, 'checked_out', 'partial');

  -- Estadias de enchimento na janela, sem sobreposicao e fora de hoje
  FOR v_s IN -10..14 LOOP
    FOR v_r IN 1..11 LOOP
      v_n := 2 + ((v_r + v_s + 10) % 3);
      -- Nao cobrir esta noite, nem comecar ou acabar hoje
      CONTINUE WHEN v_s <= 0 AND v_s + v_n >= 0;
      v_dow := extract(dow FROM v_hoje + v_s)::integer;
      v_lim := CASE v_dow WHEN 5 THEN 8 WHEN 6 THEN 7 WHEN 4 THEN 6 WHEN 0 THEN 6 ELSE 5 END;
      CONTINUE WHEN ((v_r * 7 + v_s * 3 + 100) % 10) >= v_lim;
      CONTINUE WHEN EXISTS (
        SELECT 1 FROM _demo_stays x
        WHERE x.quarto = v_r AND x.inicio < v_s + v_n AND x.inicio + x.noites > v_s
      );
      IF v_s + v_n < 0 THEN
        v_estado := 'checked_out';
        v_pag := 'paid';
      ELSIF (v_r + v_s + 10) % 7 = 0 THEN
        v_estado := 'pending';
        v_pag := 'pending';
      ELSE
        v_estado := 'confirmed';
        v_pag := CASE (v_r + v_s + 10) % 3 WHEN 0 THEN 'paid' WHEN 1 THEN 'partial' ELSE 'pending' END;
      END IF;
      INSERT INTO _demo_stays (quarto, inicio, noites, estado, pagamento)
      VALUES (v_r, v_s, v_n, v_estado, v_pag);
    END LOOP;
  END LOOP;

  -- Historico: 12 blocos de 30 dias, 4 a 8 estadias checked_out por bloco
  INSERT INTO _demo_stays (quarto, inicio, noites, estado, pagamento)
  SELECT 1 + ((b * 5 + k * 3) % 11),
         -11 - 30 * b + 1 + k * 3,
         2 + ((b + k) % 4),
         'checked_out',
         'paid'
  FROM generate_series(1, 12) AS b, generate_series(0, 7) AS k
  WHERE k < 4 + ((b * 3) % 5);

  -- Reservas: cliente, origem, metodo e hospedes por indice da estadia
  WITH q AS (
    SELECT st.quarto, st.inicio, st.noites, st.estado, st.pagamento,
           row_number() OVER (ORDER BY st.inicio, st.quarto) AS seq
    FROM _demo_stays st
  ),
  d AS (
    SELECT q.*, rm.cap, rm.num, rm.rname,
           v_hoje + q.inicio AS ci,
           v_hoje + q.inicio + q.noites AS co,
           q.noites * rm.preco AS total,
           q.seq % 20 AS m20
    FROM q JOIN _demo_rooms rm ON rm.idx = q.quarto
  )
  INSERT INTO reservations (
    operator_id, unit_id, customer_id, customer_name, customer_email, customer_country,
    check_in, check_out, guests, total_price, status, source,
    payment_status, payment_method, amount_paid, created_at
  )
  SELECT v_op, u.id, c.id, c.name, c.email, c.country_code,
         d.ci, d.co,
         (1 + (d.seq % d.cap))::integer,
         d.total,
         d.estado,
         CASE WHEN d.m20 < 8 THEN 'direct'
              WHEN d.m20 < 14 THEN 'booking_com'
              WHEN d.m20 < 17 THEN 'airbnb'
              ELSE 'public' END,
         d.pagamento,
         CASE WHEN d.pagamento = 'pending' THEN NULL
              ELSE (ARRAY['cash', 'transfer', 'paypal'])[1 + (d.seq % 3)::integer] END,
         CASE d.pagamento WHEN 'paid' THEN d.total
                          WHEN 'partial' THEN round(d.total * 0.3, 2)
                          ELSE 0 END,
         least(least(d.ci - (3 + ((d.seq * 11) % 58))::integer, v_hoje)::timestamp + interval '10 hours', now())
  FROM d
  JOIN units u ON u.operator_id = v_op AND u.name = d.num || ' — ' || d.rname
  JOIN _demo_clientes cl ON cl.idx = 1 + ((d.seq * 7) % 40)
  JOIN customers c ON c.operator_id = v_op AND c.email = cl.email;

  -- Avaliacoes: 8, em estadias checked_out distintas, de seis em seis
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
             row_number() OVER (ORDER BY r.check_in DESC, r.id) AS rn
      FROM reservations r
      JOIN customers cl ON cl.id = r.customer_id
      WHERE r.operator_id = v_op AND r.status = 'checked_out'
    ) z
    WHERE z.rn % 6 = 1
    ORDER BY z.rn
    LIMIT 8
  ) p;

  -- Totais dos clientes a partir das estadias checked_out
  UPDATE customers c
  SET total_visits = x.visitas, total_spent = x.gasto
  FROM (
    SELECT r.customer_id, count(*)::integer AS visitas, sum(r.total_price) AS gasto
    FROM reservations r
    WHERE r.operator_id = v_op AND r.status = 'checked_out' AND r.customer_id IS NOT NULL
    GROUP BY r.customer_id
  ) x
  WHERE c.id = x.customer_id;

  SELECT count(*) INTO v_n_unid FROM units WHERE operator_id = v_op;
  SELECT count(*) INTO v_n_res  FROM reservations WHERE operator_id = v_op;
  SELECT count(*) INTO v_n_cli  FROM customers WHERE operator_id = v_op;
  SELECT count(*) INTO v_n_aval FROM reviews WHERE operator_id = v_op;

  RAISE NOTICE 'Seed do hotel %: % quartos, % reservas, % clientes, % avaliacoes',
    v_slug, v_n_unid, v_n_res, v_n_cli, v_n_aval;
END
$$;
