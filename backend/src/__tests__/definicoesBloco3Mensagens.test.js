/* Definicoes, bloco 3 (verificacao de 2026-12-09), mensagens aos clientes:
   - {ponto_encontro} era oferecido no editor mas nunca preenchido (a linha desaparecia sempre);
   - clientes de Franca, Italia e Espanha recebiam as mensagens em portugues. */
jest.mock('../messaging/outbox', () => ({
  enfileirar: jest.fn(async (m) => ({ id: 'm1', created: true, provider: 'cloud', ...m })),
  resolverAgora: jest.fn(),
  erro: (status, code, message) => Object.assign(new Error(message), { status, code }),
}));
jest.mock('../messaging/context', () => ({ nomeDoGuia: jest.fn(async () => null), criarLinkAvaliacao: jest.fn() }));
jest.mock('../messaging/metaTemplates', () => ({ paramsPara: jest.fn(() => []) }));

const mockEstado = { reserva: null };
jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const b = {};
    ['select', 'eq', 'neq', 'in', 'limit', 'order'].forEach((m) => { b[m] = jest.fn(() => b); });
    const r = () => {
      if (tabela === 'reservations') return { data: mockEstado.reserva, error: null };
      if (tabela === 'operators') return { data: { name: 'Sal Aventura' }, error: null };
      return { data: null, error: null };
    };
    b.maybeSingle = jest.fn(() => Promise.resolve(r()));
    b.single = b.maybeSingle;
    b.then = (ok, ko) => Promise.resolve(r()).then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});

const { enfileirar } = require('../messaging/outbox');
const { supabaseAdmin } = require('../config/supabase');
const { enviarParaReserva } = require('../messaging/service');
const { detectarIdioma } = require('../helpers/languageHelper');
const { pontoDeEncontro } = require('../helpers/automationTemplate');

const RESERVA = {
  id: 'r1', status: 'confirmed', source: 'direct', customer_name: 'Maria', customer_phone: '+351911',
  customer_country: 'PT', check_in: '2026-12-20', start_time: '09:00:00', total_price: 50,
  customers: { language: 'pt', phone: '+351911' },
};

beforeEach(() => { jest.clearAllMocks(); });

describe('{ponto_encontro}', () => {
  it('a confirmacao leva o ponto de encontro guardado no servico', async () => {
    mockEstado.reserva = { ...RESERVA, units: { name: 'Passeio de Barco', description: JSON.stringify({ meeting_point: '  Hotel Riu, recepção ' }) } };
    await enviarParaReserva({ operatorId: 'op1', reservationId: 'r1', trigger: 'booking_confirmed' });
    expect(enfileirar.mock.calls[0][0].text).toContain('Encontro ou recolha: Hotel Riu, recepção\n');
  });

  it('a reserva e carregada com a descricao do servico (onde a ficha da actividade guarda o ponto de encontro; units nao tem coluna metadata)', async () => {
    mockEstado.reserva = { ...RESERVA, units: { name: 'Passeio', description: 'Passeio de barco a volta da ilha' } };
    await enviarParaReserva({ operatorId: 'op1', reservationId: 'r1', trigger: 'booking_confirmed' });
    const consulta = supabaseAdmin.from.mock.results.find((r, i) => supabaseAdmin.from.mock.calls[i][0] === 'reservations').value;
    expect(consulta.select.mock.calls[0][0]).toMatch(/units\(name, description\)/);
  });

  it('sem ponto de encontro a linha continua a desaparecer', async () => {
    mockEstado.reserva = { ...RESERVA, units: { name: 'Passeio', description: 'Passeio de barco a volta da ilha' } };
    await enviarParaReserva({ operatorId: 'op1', reservationId: 'r1', trigger: 'booking_confirmed' });
    expect(enfileirar.mock.calls[0][0].text).not.toMatch(/encontro|recolha/i);
  });

  it('com recolha na reserva, a mensagem leva o local e a hora da recolha, nas duas linguas', async () => {
    const units = { name: 'Passeio', description: JSON.stringify({ meeting_point: 'Pontão' }) };
    const enviar = async (extra, trigger = 'reminder_d1') => {
      mockEstado.reserva = { ...RESERVA, units, pickup_name: 'Hotel Riu', pickup_time: '08:15:00', ...extra };
      enfileirar.mockClear();
      await enviarParaReserva({ operatorId: 'op1', reservationId: 'r1', trigger });
      return enfileirar.mock.calls[0][0].text;
    };
    for (const trigger of ['reminder_d1', 'booking_confirmed']) {
      const pt = await enviar({}, trigger);
      expect(pt).toContain('\nEncontro ou recolha: Hotel Riu, 08:15\n');
      expect(pt).not.toContain('Pontão');
      expect(await enviar({ customers: { language: 'en' } }, trigger)).toContain('\nMeeting or pick-up point: Hotel Riu, 08:15\n');
    }
    expect(await enviar({ pickup_time: null })).toContain('\nEncontro ou recolha: Hotel Riu\n');
    const vespera = { start_time: '00:15:00', pickup_time: '23:45:00' };
    expect(await enviar(vespera)).toContain('Hotel Riu, 23:45 na véspera (19/12/2026)\n');
    expect(await enviar({ ...vespera, customers: { language: 'en' } })).toContain('Hotel Riu, 23:45 the day before (19/12/2026)\n');
    const consulta = supabaseAdmin.from.mock.results.find((r, i) => supabaseAdmin.from.mock.calls[i][0] === 'reservations').value;
    expect(consulta.select.mock.calls[0][0]).toMatch(/pickup_name, pickup_time/);
  });

  it('pontoDeEncontro aceita so texto', () => {
    expect(pontoDeEncontro({ description: JSON.stringify({ meeting_point: ' Praia ' }) })).toBe('Praia');
    expect(pontoDeEncontro({ description: JSON.stringify({ meeting_point: 12 }) })).toBe('');
    expect(pontoDeEncontro(null)).toBe('');
    expect(pontoDeEncontro({ description: '{mal formado' })).toBe('');
    expect(pontoDeEncontro({ description: 'Texto livre' })).toBe('');
  });
});

describe('idioma do cliente', () => {
  it.each(['FR', 'IT', 'ES', 'PL', 'CZ', 'RU', 'BE'])('%s recebe em ingles', (pais) => {
    expect(detectarIdioma(pais)).toBe('en');
  });
  it.each(['PT', 'BR', 'CV', 'AO', 'MZ', 'GW', 'ST', 'TL'])('%s (lusofono) recebe em portugues', (pais) => {
    expect(detectarIdioma(pais)).toBe('pt');
  });
});
