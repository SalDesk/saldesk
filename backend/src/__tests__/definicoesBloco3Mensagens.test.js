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
    expect(enfileirar.mock.calls[0][0].text).toContain('Ponto de encontro: Hotel Riu, recepção');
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
    expect(enfileirar.mock.calls[0][0].text).not.toContain('Ponto de encontro');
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
