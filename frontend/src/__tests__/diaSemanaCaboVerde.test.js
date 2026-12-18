import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { diaSemanaCaboVerde, hojeCaboVerde } from '../utils/hojeCaboVerde';

/* "Prato do dia": o dia da semana e o de Cabo Verde (UTC-1), nunca o do dispositivo do cliente. */
afterEach(() => { vi.useRealTimers(); });

describe('diaSemanaCaboVerde', () => {
  it('00:30 UTC de segunda ainda e domingo em Cabo Verde', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-21T00:30:00Z'));
    expect(hojeCaboVerde()).toBe('2026-12-20');
    expect(diaSemanaCaboVerde()).toBe(0);
  });

  it('01:30 UTC de segunda ja e segunda em Cabo Verde', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-21T01:30:00Z'));
    expect(diaSemanaCaboVerde()).toBe(1);
  });

  it('sabado ao fim do dia em Cabo Verde', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-27T00:59:00Z'));
    expect(diaSemanaCaboVerde()).toBe(6);
  });
});

describe('o prato do dia usa o dia de Cabo Verde', () => {
  const ficheiros = [
    'pages/MenuDigital.jsx',
    'pages/PublicBooking.jsx',
    'pages/ServiceDetail.jsx',
    'components/restaurant/RestaurantReservationWidget.jsx',
  ];
  it.each(ficheiros)('%s', (rel) => {
    const src = fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8');
    expect(src).not.toMatch(/new Date\(\)\.getDay\(\)/);
    expect(src).toMatch(/diaSemanaCaboVerde\(\)/);
  });
});
