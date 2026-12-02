/* Logica pura de ocupacao por noite (painel Mare do hotel). */
import { describe, expect, it } from 'vitest';
import {
  unidadesAtivas, ocupaNoite, ocupaDia, curvaOcupacao, contagemPorDia,
  serieOcupacaoPct, serieOcupadas, mapaUnidades, reservaDoEvento,
} from '../pages/dashboard/estadiasLogic';

const HOJE = '2026-11-29';
const quarto = (id, extra = {}) => ({ id, name: `Quarto ${id}`, status: 'active', is_active: true, ...extra });
const UNIDADES = [quarto('q1'), quarto('q2'), quarto('q3'), quarto('q4', { status: 'inactive' })];
let seq = 0;
const est = (o) => ({
  id: `e${seq += 1}`, unit_id: 'q1', status: 'confirmed', check_in: '2026-11-27', check_out: '2026-11-29', ...o,
});

describe('estadiasLogic', () => {
  it('unidadesAtivas_exclui_inativas_e_manutencao', () => {
    const us = [quarto('a'), quarto('b', { status: 'maintenance' }), quarto('c', { is_active: false }), quarto('d', { status: 'inactive' })];
    expect(unidadesAtivas(us).map((u) => u.id)).toEqual(['a']);
  });

  it('ocupaNoite_conta_a_noite_de_entrada_e_nao_a_de_saida', () => {
    const r = est({ check_in: '2026-11-27', check_out: '2026-11-29' });
    expect(ocupaNoite(r, '2026-11-26', HOJE)).toBe(false);
    expect(ocupaNoite(r, '2026-11-27', HOJE)).toBe(true);
    expect(ocupaNoite(r, '2026-11-28', HOJE)).toBe(true);
    expect(ocupaNoite(r, '2026-11-29', HOJE)).toBe(false);
  });

  it('ocupaNoite_estadia_com_check_in_feito_e_saida_ultrapassada_ocupa_so_hoje', () => {
    const dentro = est({ status: 'checked_in', check_in: '2026-11-25', check_out: '2026-11-28' });
    expect(ocupaNoite(dentro, HOJE, HOJE)).toBe(true);
    expect(ocupaNoite(dentro, '2026-11-30', HOJE)).toBe(false);
    const confirmada = est({ status: 'confirmed', check_in: '2026-11-25', check_out: '2026-11-28' });
    expect(ocupaNoite(confirmada, HOJE, HOJE)).toBe(false);
  });

  it('ocupaNoite_canceladas_e_no_show_nunca_ocupam', () => {
    expect(ocupaNoite(est({ status: 'cancelled' }), '2026-11-28', HOJE)).toBe(false);
    expect(ocupaNoite(est({ status: 'no_show' }), '2026-11-28', HOJE)).toBe(false);
  });

  it('ocupaDia_conta_o_dia_de_saida', () => {
    const r = est({ check_in: '2026-11-27', check_out: '2026-11-29' });
    expect(ocupaDia(r, '2026-11-26')).toBe(false);
    expect(ocupaDia(r, '2026-11-27')).toBe(true);
    expect(ocupaDia(r, '2026-11-28')).toBe(true);
    expect(ocupaDia(r, '2026-11-29')).toBe(true);
    expect(ocupaDia(r, '2026-11-30')).toBe(false);
    expect(ocupaDia(est({ status: 'cancelled' }), '2026-11-28')).toBe(false);
  });

  it('curvaOcupacao_tem_22_dias_com_hoje_e_pico', () => {
    const reservas = [
      est({ unit_id: 'q1', check_in: '2026-11-28', check_out: '2026-11-30' }),
      est({ unit_id: 'q2', check_in: '2026-11-29', check_out: '2026-12-01' }),
    ];
    const c = curvaOcupacao(reservas, UNIDADES, HOJE);
    expect(c.dias).toHaveLength(22);
    expect(c.dias[0].data).toBe('2026-11-22');
    expect(c.dias[21].data).toBe('2026-12-13');
    expect(c.capacidade).toBe(3);
    expect(c.hoje).toEqual({ ocupadas: 2, livres: 1 });
    expect(c.pico).toEqual({ data: '2026-11-29', ocupadas: 2 });
  });

  it('curvaOcupacao_regra_dia_conta_a_saida_e_a_ultrapassagem_so_hoje', () => {
    const reservas = [
      est({ unit_id: 'q1', check_in: '2026-11-27', check_out: '2026-11-29' }),
      est({ unit_id: 'q2', status: 'checked_in', check_in: '2026-11-25', check_out: '2026-11-28' }),
    ];
    const d = curvaOcupacao(reservas, UNIDADES, HOJE, { regra: 'dia' });
    expect(d.hoje.ocupadas).toBe(2);
    expect(d.dias.find((x) => x.data === '2026-11-28').ocupadas).toBe(2);
    const n = curvaOcupacao(reservas, UNIDADES, HOJE);
    expect(n.hoje.ocupadas).toBe(1);
    expect(n.dias.find((x) => x.data === '2026-11-28').ocupadas).toBe(1);
    expect(n.dias.find((x) => x.data === '2026-11-30').ocupadas).toBe(0);
  });

  it('curvaOcupacao_ignora_duplicados_unidades_invalidas_e_sem_saida', () => {
    const dup = est({ id: 'dup', unit_id: 'q1', check_in: '2026-11-28', check_out: '2026-11-30' });
    const reservas = [
      dup, { ...dup },
      est({ unit_id: 'q4', check_in: '2026-11-28', check_out: '2026-11-30' }),
      est({ unit_id: 'zz', check_in: '2026-11-28', check_out: '2026-11-30' }),
      est({ unit_id: 'q2', check_in: '2026-11-28', check_out: null }),
      est({ unit_id: 'q3', check_in: null, check_out: '2026-11-30' }),
    ];
    const c = curvaOcupacao(reservas, UNIDADES, HOJE);
    expect(c.hoje.ocupadas).toBe(1);
    expect(c.dias.find((x) => x.data === '2026-11-28').ocupadas).toBe(1);
  });

  it('curvaOcupacao_sem_estadias_nao_tem_pico', () => {
    const c = curvaOcupacao([], UNIDADES, HOJE);
    expect(c.pico).toBeNull();
    expect(c.dias.every((d) => d.ocupadas === 0)).toBe(true);
    expect(c.hoje).toEqual({ ocupadas: 0, livres: 3 });
  });

  it('contagemPorDia_conta_saidas_de_hoje_no_ultimo_valor', () => {
    const reservas = [
      est({ check_in: '2026-11-27', check_out: HOJE }),
      est({ check_in: '2026-11-26', check_out: HOJE }),
      est({ check_in: '2026-11-26', check_out: '2026-11-28' }),
      est({ status: 'cancelled', check_in: '2026-11-26', check_out: HOJE }),
    ];
    const s = contagemPorDia(reservas, HOJE, 14, 'check_out');
    expect(s).toHaveLength(14);
    expect(s[13]).toBe(2);
    expect(s[12]).toBe(1);
    expect(contagemPorDia(reservas, HOJE, 14, 'check_in')[13]).toBe(0);
  });

  it('contagemPorDia_conta_a_mesma_reserva_uma_so_vez', () => {
    const dup = est({ id: 'dup', check_in: '2026-11-27', check_out: HOJE });
    const s = contagemPorDia([dup, { ...dup }], HOJE, 14, 'check_out');
    expect(s[13]).toBe(1);
  });

  it('serieOcupacaoPct_arredonda_e_zera_sem_quartos', () => {
    const reservas = [
      est({ unit_id: 'q1', check_in: '2026-11-28', check_out: '2026-12-01' }),
      est({ unit_id: 'q2', check_in: '2026-11-29', check_out: '2026-12-01' }),
    ];
    const s = serieOcupacaoPct(reservas, UNIDADES, HOJE, 7, HOJE);
    expect(s).toHaveLength(7);
    expect(s[6]).toBe(67);
    expect(s[5]).toBe(33);
    expect(serieOcupacaoPct(reservas, [quarto('x', { status: 'inactive' })], HOJE, 3, HOJE)).toEqual([0, 0, 0]);
  });

  it('mapaUnidades_tem_uma_linha_por_quarto_ativo_e_totais', () => {
    const reservas = [
      est({ unit_id: 'q1', check_in: '2026-11-28', check_out: '2026-11-30' }),
      est({ unit_id: 'q2', check_in: '2026-11-29', check_out: '2026-12-01' }),
    ];
    const dias = ['2026-11-29', '2026-11-30'];
    const m = mapaUnidades(reservas, UNIDADES, dias, HOJE);
    expect(m.linhas).toHaveLength(3);
    expect(m.linhas.map((l) => l.unidadeId)).toEqual(['q1', 'q2', 'q3']);
    const q1 = m.linhas[0];
    expect(q1.celulas.find((c) => c.data === '2026-11-29').ocupada).toBe(true);
    expect(q1.celulas.find((c) => c.data === '2026-11-30').ocupada).toBe(false);
    expect(m.total[0]).toEqual({ data: '2026-11-29', ocupadas: 2, capacidade: 3, pct: 67 });
  });

  it('mapaUnidades_sem_quartos_ativos_tem_pct_nulo', () => {
    const m = mapaUnidades([], [quarto('x', { status: 'inactive' })], [HOJE], HOJE);
    expect(m.linhas).toEqual([]);
    expect(m.total[0]).toEqual({ data: HOJE, ocupadas: 0, capacidade: 0, pct: null });
  });

  it('reservaDoEvento_devolve_a_reserva_ou_null', () => {
    expect(reservaDoEvento({ id: 'chegada|r7' }, [{ id: 'r7' }])).toEqual({ id: 'r7' });
    expect(reservaDoEvento({ id: 'chegada|zz' }, [{ id: 'r7' }])).toBeNull();
    expect(reservaDoEvento({ id: 'sembarra' }, [{ id: 'r7' }])).toBeNull();
    expect(reservaDoEvento(null, [{ id: 'r7' }])).toBeNull();
  });
});

/* Regra do dia (rent-a-car) com devolucao em atraso */
describe('estadiasLogic regra do dia', () => {
  const HOJE_R = '2026-12-02';
  const veiculo = (id, extra = {}) => ({ id, name: `Viatura ${id}`, status: 'active', is_active: true, ...extra });
  const FROTA = [veiculo('v1'), veiculo('v2'), veiculo('v3'), veiculo('v4', { status: 'inactive' })];
  const alug = (o) => ({
    id: `a${seq += 1}`, unit_id: 'v1', status: 'confirmed', check_in: '2026-12-01', check_out: '2026-12-03', ...o,
  });
  const DADOS = () => [
    alug({ unit_id: 'v1' }),
    alug({ unit_id: 'v2', status: 'checked_in', check_in: '2026-11-28', check_out: '2026-12-01' }),
  ];

  it('ocupaDia_devolucao_em_atraso_conta_so_hoje', () => {
    const atraso = alug({ status: 'checked_in', check_in: '2026-11-28', check_out: '2026-12-01' });
    expect(ocupaDia(atraso, HOJE_R, HOJE_R)).toBe(true);
    expect(ocupaDia(atraso, '2026-12-03', HOJE_R)).toBe(false);
    expect(ocupaDia(atraso, HOJE_R)).toBe(false);
    const confirmada = alug({ status: 'confirmed', check_in: '2026-11-28', check_out: '2026-12-01' });
    expect(ocupaDia(confirmada, HOJE_R, HOJE_R)).toBe(false);
  });

  it('ocupaDia_dia_da_devolucao_conta', () => {
    const r = alug({ status: 'confirmed', check_in: '2026-11-30', check_out: '2026-12-02' });
    expect(ocupaDia(r, HOJE_R, HOJE_R)).toBe(true);
  });

  it('curvaOcupacao_regra_dia', () => {
    const c = curvaOcupacao(DADOS(), FROTA, HOJE_R, { regra: 'dia' });
    expect(c.dias).toHaveLength(22);
    expect(c.capacidade).toBe(3);
    expect(c.hoje.ocupadas).toBe(2);
  });

  it('serieOcupadas_dia', () => {
    const dia = serieOcupadas(DADOS(), FROTA, HOJE_R, 14, HOJE_R, 'dia');
    expect(dia).toHaveLength(14);
    expect(dia[13]).toBe(2);
    /* regra da noite: a saida ultrapassada (check_out <= hoje) do hotel tambem mantem v2 hoje */
    const noite = serieOcupadas(DADOS(), FROTA, HOJE_R, 14, HOJE_R, 'noite');
    expect(noite[13]).toBe(2);
    /* sem hoje a regra da noite nao tem excecao: so v1 */
    expect(serieOcupadas(DADOS(), FROTA, HOJE_R, 14, undefined, 'noite')[13]).toBe(1);
  });

  it('ocupaNoite_ignora_a_excecao_do_dia', () => {
    const atraso = alug({ status: 'checked_in', check_in: '2026-11-28', check_out: '2026-12-01' });
    expect(ocupaNoite(atraso, '2026-12-03', HOJE_R)).toBe(false);
  });

  it('mapaUnidades_regra_dia', () => {
    const m = mapaUnidades(DADOS(), FROTA, [HOJE_R], HOJE_R, 'dia');
    const hojeCelula = (id) => m.linhas.find((l) => l.unidadeId === id).celulas[0].ocupada;
    expect(hojeCelula('v1')).toBe(true);
    expect(hojeCelula('v2')).toBe(true);
    expect(hojeCelula('v3')).toBe(false);
    expect(m.total[0]).toEqual({ data: HOJE_R, ocupadas: 2, capacidade: 3, pct: 67 });
  });
});
