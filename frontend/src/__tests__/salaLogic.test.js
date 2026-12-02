/* Logica pura da sala do restaurante (Hoje, estilo Mare). */
import { describe, expect, it } from 'vitest';
import {
  mesasAtivas, servicoDe, curvaSala, contagemMesas, seriePrePedidos, mapaServicos,
} from '../pages/dashboard/salaLogic';

const HOJE = '2026-12-02';
const mesa = (id, capMax, extra = {}) => ({
  id, name: `Mesa ${id}`, unit_type: 'table', status: 'active', is_active: true, capacity: 2,
  description: capMax === null ? '' : JSON.stringify({ capacity_max: capMax }), ...extra,
});
const unidades = [
  mesa('m1', 4),
  mesa('m2', 2),
  mesa('m3', 6, { status: 'inactive' }),
  { id: 'p1', name: 'Prato', unit_type: 'menu_item', status: 'active', is_active: true, capacity: null, description: '' },
];
let seq = 0;
const res = (unit_id, start_time, guests, extra = {}) => {
  seq += 1;
  return { id: `r${seq}`, unit_id, check_in: HOJE, start_time, guests, status: 'confirmed', ...extra };
};
const ponto = (curva, hora) => curva.pontos.find((p) => p.hora === hora)?.pessoas;

describe('mesasAtivas', () => {
  it('so mesas activas, sem pratos', () => {
    expect(mesasAtivas(unidades).map((u) => u.id)).toEqual(['m1', 'm2']);
  });
});

describe('curvaSala', () => {
  it('curvaSala_mesa_de_90_minutos_ocupa_13h_e_14h', () => {
    const c = curvaSala([res('m1', '13:00', 3)], unidades);
    expect(ponto(c, 13)).toBe(3);
    expect(ponto(c, 14)).toBe(3);
    expect(ponto(c, 15)).toBe(0);
    expect(c.pico).toEqual({ hora: 13, pessoas: 3 });
  });

  it('curvaSala_duracao_propria', () => {
    const c = curvaSala([res('m1', '13:00', 3, { duration_minutes: 60 })], unidades);
    expect(ponto(c, 13)).toBe(3);
    expect(ponto(c, 14)).toBe(0);
  });

  it('curvaSala_ignora_pratos_mesas_inactivas_sem_hora_e_canceladas', () => {
    const c = curvaSala([
      res('p1', '13:00', 2),
      res('m3', '13:00', 2),
      res('m1', null, 2),
      res('m1', '13:00', 2, { status: 'cancelled' }),
      res('m1', '13:00', 2, { status: 'no_show' }),
    ], unidades);
    expect(c.pico).toBeNull();
    expect(c.saidas).toEqual([]);
    expect(c.pontos.every((p) => p.pessoas === 0)).toBe(true);
  });

  it('curvaSala_eixo_11_23_e_alarga', () => {
    const vazia = curvaSala([], unidades);
    expect(vazia.pico).toBeNull();
    expect([vazia.inicioHora, vazia.fimHora]).toEqual([11, 23]);
    expect(vazia.pontos).toHaveLength(13);
    const cedo = curvaSala([res('m1', '10:00', 2)], unidades);
    expect(cedo.inicioHora).toBe(10);
    expect(cedo.fimHora).toBe(23);
  });

  it('curvaSala_saidas_por_hora_com_servico', () => {
    const c = curvaSala([
      res('m1', '13:00', 3), res('m2', '13:00:00', 2), res('m1', '20:00', 4),
    ], unidades);
    expect(c.saidas).toEqual([
      { inicio: '13:00', pessoas: 5, servico: 'almoco' },
      { inicio: '20:00', pessoas: 4, servico: 'jantar' },
    ]);
  });

  it('nao conta duas vezes o mesmo id', () => {
    const r = res('m1', '13:00', 3);
    const c = curvaSala([r, { ...r }], unidades);
    expect(ponto(c, 13)).toBe(3);
  });
});

describe('servicoDe', () => {
  it('servicoDe_17h_ja_e_jantar', () => {
    expect(servicoDe(17 * 60)).toBe('jantar');
    expect(servicoDe(16 * 60 + 59)).toBe('almoco');
  });
});

describe('contagemMesas', () => {
  const reservas = [
    res('m1', '13:00', 3),
    res('m2', null, 2),
    res('p1', '13:00', 5),
    res('m1', '13:00', 4, { check_in: '2026-12-01' }),
    res('m1', '13:00', 4, { status: 'cancelled' }),
  ];
  it('contagemMesas_reservas_e_pessoas', () => {
    expect(contagemMesas(reservas, unidades, HOJE, 3, 'reservas')).toEqual([0, 1, 2]);
    expect(contagemMesas(reservas, unidades, HOJE, 3, 'pessoas')).toEqual([0, 4, 5]);
  });
});

describe('seriePrePedidos', () => {
  it('seriePrePedidos_ignora_cancelados_e_sem_reserva', () => {
    const ped = (id, extra = {}) => ({
      id, status: 'pending', reservation_id: 'r1', reservations: { check_in: HOJE }, ...extra,
    });
    const pedidos = [
      ped('o1'),
      ped('o1'),
      ped('o2', { status: 'cancelled' }),
      ped('o3', { reservation_id: null, reservations: null }),
      ped('o4', { reservation_id: 'r2', reservations: { check_in: '2026-12-01' } }),
    ];
    expect(seriePrePedidos(pedidos, HOJE, 3)).toEqual([0, 1, 1]);
  });
});

describe('seriePrePedidos: reservas distintas e validas', () => {
  const ped = (id, reservation_id, extra = {}) => ({
    id, reservation_id, status: 'pending', reservations: { check_in: HOJE }, ...extra,
  });
  it('seriePrePedidos_dois_pedidos_da_mesma_reserva_contam_1', () => {
    expect(seriePrePedidos([ped('o1', 'r1'), ped('o2', 'r1')], HOJE, 1)).toEqual([1]);
  });
  it('seriePrePedidos_reserva_fora_do_conjunto_valido_nao_conta', () => {
    const validos = new Set(['r1']);
    expect(seriePrePedidos([ped('o1', 'r1'), ped('o2', 'r2')], HOJE, 1, validos)).toEqual([1]);
  });
});

describe('mapaServicos', () => {
  const rotulos = { almoco: 'Almoco', jantar: 'Jantar' };
  const dias = [HOJE];
  it('mapaServicos_almoco_e_jantar_com_lotacao', () => {
    const linhas = mapaServicos([
      res('m1', '13:00', 3), res('m2', '20:00', 2), res('m1', null, 4), res('p1', '13:00', 9),
    ], unidades, dias, rotulos);
    expect(linhas.map((l) => [l.tourId, l.nome])).toEqual([['almoco', 'Almoco'], ['jantar', 'Jantar']]);
    expect(linhas[0].celulas[0]).toEqual({ data: HOJE, pessoas: 3, capacidade: 6, pct: 50 });
    expect(linhas[1].celulas[0]).toEqual({ data: HOJE, pessoas: 2, capacidade: 6, pct: 33 });
  });

  it('usa capacity quando nao ha capacity_max', () => {
    const us = [mesa('a', null, { capacity: 5 })];
    const linhas = mapaServicos([res('a', '13:00', 1)], us, dias, rotulos);
    expect(linhas[0].celulas[0].capacidade).toBe(5);
  });

  it('mapaServicos_sem_lotacao_pct_null', () => {
    const us = [mesa('a', null, { capacity: null })];
    const linhas = mapaServicos([res('a', '13:00', 2)], us, dias, rotulos);
    expect(linhas[0].celulas[0]).toEqual({ data: HOJE, pessoas: 2, capacidade: null, pct: null });
  });

  it('descricao invalida ou nao texto nao rebenta', () => {
    const us = [mesa('a', null, { capacity: 3, description: '{mau' }), mesa('b', null, { capacity: 2, description: { x: 1 } })];
    expect(mapaServicos([], us, dias, rotulos)[0].celulas[0].capacidade).toBe(5);
  });

  it('mapaServicos_rotacao_de_mesas_usa_pico', () => {
    const us = [mesa('a', 6)];
    /* 19:00 e 21:00 de 90 min nao se sobrepoem: o pico e 4, nao 8 */
    const seq2 = mapaServicos([res('a', '19:00', 4), res('a', '21:00', 4)], us, dias, rotulos);
    expect(seq2[1].celulas[0]).toEqual({ data: HOJE, pessoas: 8, capacidade: 6, pct: 67 });
    /* 19:00 e 20:00 sobrepoem-se: 8 pessoas ao mesmo tempo */
    const junto = mapaServicos([res('a', '19:00', 4), res('a', '20:00', 4)], us, dias, rotulos);
    expect(junto[1].celulas[0]).toEqual({ data: HOJE, pessoas: 8, capacidade: 6, pct: 133 });
  });

  it('mapaServicos_pico_respeita_duration_minutes', () => {
    const us = [mesa('a', 6)];
    const linhas = mapaServicos([
      res('a', '19:00', 4, { duration_minutes: 30 }), res('a', '19:30', 4, { duration_minutes: 30 }),
    ], us, dias, rotulos);
    expect(linhas[1].celulas[0]).toEqual({ data: HOJE, pessoas: 8, capacidade: 6, pct: 67 });
  });
});
