import { describe, expect, it } from 'vitest';
import { textoHoraRecolha } from '../utils/horaRecolha';

/* Uma recolha depois da hora da saida e na vespera: 05:00 com 360 minutos da 23:00 */
describe('textoHoraRecolha', () => {
  it('no proprio dia e so a hora; sem hora nao ha texto', () => {
    expect(textoHoraRecolha('08:30:00', { saida: '09:00', data: '2027-01-15' }, 'pt')).toBe('08:30');
    expect(textoHoraRecolha('09:00', { saida: '09:00:00', data: '2027-01-15' }, 'pt')).toBe('09:00');
    expect(textoHoraRecolha(null, { saida: '09:00', data: '2027-01-15' }, 'pt')).toBe('');
  });

  it.each([
    ['pt', '23:00 na véspera (14 de janeiro)'],
    ['en', '23:00 the day before (14 January)'],
    ['de', '23:00 am Vortag (14. Januar)'],
    ['nl', '23:00 de dag ervoor (14 januari)'],
  ])('na vespera diz o dia, em %s', (lang, texto) => {
    expect(textoHoraRecolha('23:00:00', { saida: '05:00:00', data: '2027-01-15' }, lang)).toBe(texto);
  });

  it('o dia anterior passa o mes e o ano', () => {
    expect(textoHoraRecolha('23:00', { saida: '05:00', data: '2027-01-01' }, 'pt')).toBe('23:00 na véspera (31 de dezembro)');
    expect(textoHoraRecolha('23:00', { saida: '05:00', data: '2028-03-01' }, 'pt')).toBe('23:00 na véspera (29 de fevereiro)');
  });

  it('sem a data diz so que e na vespera; sem a hora da saida nao afirma nada', () => {
    expect(textoHoraRecolha('23:00', { saida: '05:00' }, 'pt')).toBe('23:00 na véspera');
    expect(textoHoraRecolha('23:00', { data: '2027-01-15' }, 'pt')).toBe('23:00');
    expect(textoHoraRecolha('23:00', undefined, 'pt')).toBe('23:00');
  });
});
