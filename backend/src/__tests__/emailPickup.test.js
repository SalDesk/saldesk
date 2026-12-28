/* Local e hora de recolha nos emails da reserva: ao cliente, ao operador e no voucher reenviado */
jest.mock('../helpers/emailHelper', () => ({ enviarEmail: jest.fn(() => Promise.resolve()) }));
jest.mock('../helpers/textosAvisos', () => ({ criarAviso: jest.fn(() => Promise.resolve({ error: null })) }));
jest.mock('../controllers/vouchersController', () => ({ registarUsoVoucher: jest.fn(() => Promise.resolve()) }));

/* A leitura devolve so as colunas pedidas no select, como a base de dados */
const mockTabelas = {};
jest.mock('../config/supabase', () => ({
  supabaseAdmin: {
    from: jest.fn((tabela) => {
      let colunas = [];
      const b = {
        select: (texto) => { colunas = texto.replace(/\([^)]*\)/g, '').split(',').map((c) => c.trim()); return b; },
        eq: () => b,
        single: async () => ({ data: Object.fromEntries(colunas.map((c) => [c, mockTabelas[tabela][c]])), error: null }),
      };
      return b;
    }),
  },
}));

const { confirmacaoClienteEmail, notificacaoOperadorEmail } = require('../helpers/emailTemplates');
const { avisarNovaReserva, concluirReservaPaga } = require('../helpers/avisosReserva');
const { enviarVoucher } = require('../controllers/reservationsController');
const { enviarEmail } = require('../helpers/emailHelper');

const DADOS = {
  customerName: 'Ana', operatorName: 'Sal Aventura', tourName: 'Volta à ilha', checkIn: '2027-03-10', checkOut: '2027-03-10',
  guests: 2, total: 90, operator: { name: 'Sal Aventura', email: 'op@exemplo.cv' }, customer: { name: 'Ana' }, status: 'confirmed',
};
const RECOLHA = { pickupName: 'Hotel A', pickupTime: '08:30:00' };
const HOTEL = 'Hotel Morabeza — Quarto/Apto 12';

/* Valor de uma linha da tabela do email, ou null se a linha nao existir */
function linha(html, rotulo) {
  const m = html.match(new RegExp(`>${rotulo}</td>\\s*<td[^>]*>([^<]*)</td>`));
  return m ? m[1] : null;
}

describe.each([
  ['cliente em pt', (d) => confirmacaoClienteEmail(d), 'Local de recolha', 'Hora de recolha'],
  ['cliente em en', (d) => confirmacaoClienteEmail({ ...d, idioma: 'en' }), 'Pick-up location', 'Pick-up time'],
  ['operador', (d) => notificacaoOperadorEmail(d), 'Local de recolha', 'Hora de recolha'],
])('recolha escolhida: email ao %s', (_n, email, local, hora) => {
  it('mostra o local e a hora gravados, no HTML e no texto', () => {
    const e = email({ ...DADOS, ...RECOLHA });
    expect(linha(e.html, local)).toBe('Hotel A');
    expect(linha(e.html, hora)).toBe('08:30');
    expect(e.text).toContain(`- ${local}: Hotel A\n- ${hora}: 08:30\n`);
  });

  it('sem hora gravada nao ha linha da hora', () => {
    const e = email({ ...DADOS, pickupName: 'Hotel A', pickupTime: null });
    expect(linha(e.html, local)).toBe('Hotel A');
    expect(linha(e.html, hora)).toBeNull();
    expect(e.text).toContain(`- ${local}: Hotel A\n`);
    expect(e.text).not.toContain(hora);
  });

  it('sem recolha nao ha nenhuma das duas linhas', () => {
    const e = email({ ...DADOS, pickupName: null, pickupTime: null });
    for (const rotulo of [local, hora]) {
      expect(linha(e.html, rotulo)).toBeNull();
      expect(e.text).not.toContain(rotulo);
    }
  });

  it('o nome do local entra escapado no HTML', () => {
    const e = email({ ...DADOS, ...RECOLHA, pickupName: '<b>x</b>' });
    expect(e.html).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(e.html).not.toContain('<b>x</b>');
    expect(e.text).toContain('<b>x</b>');
  });
});

describe('recolha escolhida e hotel do cliente', () => {
  it('ao cliente vai o local escolhido, nunca o hotel nem a janela do hotel', () => {
    for (const idioma of ['pt', 'en']) {
      for (const pickupTime of ['08:30:00', null]) {
        const e = confirmacaoClienteEmail({ ...DADOS, idioma, pickupName: 'Hotel A', pickupTime, pickupLocation: HOTEL });
        expect(e.html + e.text).toContain('Hotel A');
        expect(e.html + e.text).not.toMatch(/Morabeza|0?9:00|9:30/);
      }
    }
  });

  it('so com o hotel, o cliente continua a receber o hotel e a janela', () => {
    const pt = confirmacaoClienteEmail({ ...DADOS, pickupLocation: HOTEL });
    expect(linha(pt.html, 'Local de recolha')).toBe(HOTEL);
    expect(linha(pt.html, 'Hora de recolha')).toBe('09:00 — 09:30');
    const en = confirmacaoClienteEmail({ ...DADOS, idioma: 'en', pickupLocation: HOTEL });
    expect(linha(en.html, 'Pick-up time')).toBe('9:00 AM — 9:30 AM');
  });

  it('o operador recebe o local escolhido e o hotel', () => {
    const e = notificacaoOperadorEmail({ ...DADOS, ...RECOLHA, hotel: HOTEL });
    expect(linha(e.html, 'Local de recolha')).toBe('Hotel A');
    expect(linha(e.html, 'Hotel')).toBe(HOTEL);
    expect(e.text).toContain(`- Hotel: ${HOTEL}\n`);
    expect(linha(notificacaoOperadorEmail({ ...DADOS, ...RECOLHA }).html, 'Hotel')).toBeNull();
    expect(notificacaoOperadorEmail({ ...DADOS, ...RECOLHA, hotel: '<b>x</b>' }).html).not.toContain('<b>x</b>');
  });
});

describe('operador: hotel sem local escolhido', () => {
  it('mostra o hotel, sem local nem hora de recolha', () => {
    const e = notificacaoOperadorEmail({ ...DADOS, hotel: HOTEL });
    expect(linha(e.html, 'Hotel')).toBe(HOTEL);
    expect(e.html + e.text).not.toMatch(/de recolha|09:00/);
  });
});

describe('frase final do email ao cliente', () => {
  it.each([
    ['pt', RECOLHA, 'nossa equipa vai recolhê-lo(a) no local e hora acima.'],
    ['pt', { pickupName: 'Hotel A' }, 'nossa equipa vai recolhê-lo(a) no local acima.'],
    ['pt', { pickupLocation: HOTEL }, 'nossa equipa vai recolhê-lo(a) no local e hora acima.'],
    ['en', RECOLHA, 'team will pick you up at the location and time above.'],
    ['en', { pickupName: 'Hotel A' }, 'team will pick you up at the location above.'],
  ])('%s %j', (idioma, recolha, frase) => {
    const e = confirmacaoClienteEmail({ ...DADOS, ...recolha, idioma });
    expect(e.html).toContain(frase);
    expect(e.text).toContain(frase);
  });

  it('sem recolha nao promete ir buscar o cliente', () => {
    const e = confirmacaoClienteEmail(DADOS);
    expect(e.html + e.text).not.toContain('recolhê-lo');
  });
});

describe('quem envia os emails passa a recolha gravada', () => {
  const RESERVA = {
    id: 'r1', status: 'confirmed', customer_name: 'Ana', customer_email: 'ana@exemplo.cv', check_in: '2027-03-10', check_out: '2027-03-10',
    guests: 2, total_price: 90, start_time: '09:00:00', pickup_name: 'Hotel A', pickup_time: '08:30:00', pickup_price: 5, pickup_total: 10,
  };
  const OPERADOR = { id: 'op1', name: 'Sal Aventura', email: 'op@exemplo.cv', currency: 'EUR', language: 'pt' };
  const para = (email) => enviarEmail.mock.calls.map(([m]) => m).find((m) => m.to === email);
  beforeEach(() => enviarEmail.mockClear());

  it('reserva publica paga no local, e a mesma reserva paga com cartao', async () => {
    const envios = [
      () => avisarNovaReserva({ reserva: RESERVA, operator: OPERADOR, unitName: 'Volta à ilha' }),
      () => concluirReservaPaga({ ...RESERVA, operators: OPERADOR, units: { name: 'Volta à ilha' } }),
    ];
    for (const enviar of envios) {
      enviarEmail.mockClear();
      await enviar();
      for (const email of ['ana@exemplo.cv', 'op@exemplo.cv']) {
        expect(para(email).text).toMatch(/: Hotel A\n- .*: 08:30\n/);
        expect(para(email).html).toContain('>Hotel A</td>');
        expect(para(email).text).toContain('90.00 EUR');
      }
    }
  });

  /* Reenvia o voucher e devolve [local, hora] do email que o cliente recebe */
  async function voucher(reserva, operador = {}) {
    Object.assign(mockTabelas, { reservations: { ...RESERVA, ...reserva }, operators: { ...OPERADOR, operator_type: 'activity', ...operador } });
    const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
    const next = jest.fn();
    await enviarVoucher({ operator: { id: 'op1' }, params: { id: 'r1' } }, res, next);
    expect(next).not.toHaveBeenCalled();
    const { html } = para('ana@exemplo.cv');
    return [linha(html, 'Local de recolha'), linha(html, 'Hora de recolha')];
  }
  const COM_HOTEL = { notes_guest: JSON.stringify({ hotel: 'Hotel Morabeza', room: '12' }) };
  const SEM_RECOLHA = { pickup_name: null, pickup_time: null };

  it('voucher reenviado ao cliente', async () => {
    expect(await voucher({})).toEqual(['Hotel A', '08:30']);
    enviarEmail.mockClear();
    expect(await voucher(COM_HOTEL)).toEqual(['Hotel A', '08:30']);
  });

  it('voucher so com hotel: o hotel e a janela, como no primeiro email', async () => {
    expect(await voucher({ ...SEM_RECOLHA, ...COM_HOTEL })).toEqual([HOTEL, '09:00 — 09:30']);
  });

  it.each([
    ['nota em texto livre', { notes_guest: 'Chega tarde' }, {}],
    ['notas a null', { notes_guest: 'null' }, {}],
    ['sem notas', { notes_guest: null }, {}],
    ['operador que nao e de actividades', COM_HOTEL, { operator_type: 'hotel' }],
  ])('voucher sem recolha: %s', async (_n, reserva, operador) => {
    expect(await voucher({ ...SEM_RECOLHA, ...reserva }, operador)).toEqual([null, null]);
  });
});

describe('recolha na vespera (a hora de recolha e depois da hora da saida)', () => {
  const VESPERA = { pickupName: 'Hotel A', pickupTime: '23:45:00', startTime: '00:15:00' };

  it.each([
    ['cliente em pt', (d) => confirmacaoClienteEmail(d), 'Hora de recolha', '23:45 na véspera (09 de março de 2027)'],
    ['cliente em en', (d) => confirmacaoClienteEmail({ ...d, idioma: 'en' }), 'Pick-up time', '23:45 the day before (09 March 2027)'],
    ['operador', (d) => notificacaoOperadorEmail(d), 'Hora de recolha', '23:45 na véspera (09 de março de 2027)'],
  ])('email ao %s diz o dia da recolha', (_n, email, rotulo, esperado) => {
    const e = email({ ...DADOS, ...VESPERA });
    expect(linha(e.html, rotulo)).toBe(esperado);
    expect(e.text).toContain(`- ${rotulo}: ${esperado}\n`);
    expect(linha(email({ ...DADOS, ...VESPERA, startTime: '23:50' }).html, rotulo)).toBe('23:45');
  });

  it('quem envia passa a hora da saida: avisos da reserva publica e voucher', async () => {
    const reserva = {
      id: 'r1', status: 'confirmed', customer_name: 'Ana', customer_email: 'ana@exemplo.cv', customer_country: 'PT', check_in: '2027-03-10',
      check_out: '2027-03-10', guests: 2, total_price: 90, start_time: '00:15:00', pickup_name: 'Hotel A', pickup_time: '23:45:00', notes_guest: null,
    };
    const operador = { id: 'op1', name: 'Sal Aventura', email: 'op@exemplo.cv', currency: 'EUR', language: 'pt', operator_type: 'activity' };
    enviarEmail.mockClear();
    await avisarNovaReserva({ reserva, operator: operador, unitName: 'Volta à ilha' });
    Object.assign(mockTabelas, { reservations: reserva, operators: operador });
    const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
    await enviarVoucher({ operator: { id: 'op1' }, params: { id: 'r1' } }, res, jest.fn());
    expect(enviarEmail).toHaveBeenCalledTimes(3);
    enviarEmail.mock.calls.forEach(([m]) => expect(m.text).toContain('23:45 na véspera (09 de março de 2027)'));
  });
});
