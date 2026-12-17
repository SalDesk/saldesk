import { describe, expect, it } from 'vitest';
import { diasAusencia, textoDiasAusencia } from '../utils/diasFerias';

const t = (k, v) => `${k}:${v?.n ?? ''}`;

describe('dias de ausencia', () => {
  it('ferias_contam_dias_uteis_como_no_servidor', () => {
    expect(diasAusencia({ type: 'vacation', start_date: '2027-03-01', end_date: '2027-03-14' })).toBe(10);
    expect(diasAusencia({ type: 'vacation', start_date: '2027-03-05', end_date: '2027-03-08' })).toBe(2);
    expect(diasAusencia({ type: 'vacation', start_date: '2027-03-06', end_date: '2027-03-07' })).toBe(0);
  });

  it('as_outras_ausencias_contam_todos_os_dias', () => {
    expect(diasAusencia({ type: 'sick', start_date: '2027-03-05', end_date: '2027-03-08' })).toBe(4);
  });

  it('o_texto_distingue_singular_e_dias_uteis', () => {
    expect(textoDiasAusencia({ type: 'vacation', start_date: '2027-03-05', end_date: '2027-03-05' }, t)).toBe('hr.workday:');
    expect(textoDiasAusencia({ type: 'vacation', start_date: '2027-03-05', end_date: '2027-03-08' }, t)).toBe('hr.workdaysCount:2');
    expect(textoDiasAusencia({ type: 'sick', start_date: '2027-03-05', end_date: '2027-03-05' }, t)).toBe('hr.day:');
    expect(textoDiasAusencia({ type: 'sick', start_date: '2027-03-05', end_date: '2027-03-06' }, t)).toBe('hr.daysCount:2');
  });
});
