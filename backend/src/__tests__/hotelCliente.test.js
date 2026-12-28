/* Hotel que o vendedor de praia escreve em notes_guest (JSON). O campo pode trazer qualquer coisa: so
   texto e numeros chegam ao email. */
const { hotelDoCliente } = require('../helpers/hotelCliente');

const de = (dados) => hotelDoCliente(JSON.stringify(dados));

describe('hotelDoCliente', () => {
  it('hotel e quarto, em texto ou numero', () => {
    expect(de({ hotel: 'Hotel Riu', room: '12' })).toBe('Hotel Riu — Quarto/Apto 12');
    expect(de({ hotel: 'Hotel Riu', room: 12 })).toBe('Hotel Riu — Quarto/Apto 12');
    expect(de({ hotel: 'Hotel Riu' })).toBe('Hotel Riu');
    expect(de({ hotel: 33 })).toBe('33');
  });

  it.each([[{ a: 1 }], [['x']], [true]])('hotel %j e ignorado', (hotel) => {
    expect(de({ hotel, room: '12' })).toBeUndefined();
  });

  it.each([[{ a: 1 }], [['x']], [true], ['  ']])('quarto %j e ignorado, o hotel fica', (room) => {
    expect(de({ hotel: 'Hotel Riu', room })).toBe('Hotel Riu');
  });

  it('texto livre, null ou vazio: sem hotel', () => {
    for (const notas of ['Chega tarde', 'null', '"Hotel"', '12', '', null, undefined, '{"hotel":"  "}']) {
      expect(hotelDoCliente(notas)).toBeUndefined();
    }
  });
});
