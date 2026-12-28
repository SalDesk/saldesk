/* Escolha do local de recolha na coluna de reserva da actividade: o que cada opcao diz (hora, preco,
   lugares), o que fica desactivado, o ponto de encontro, o aviso e a falha. A ligacao a rede, ao
   preco e ao "Reservar" esta em ReservaActividade.test.jsx. */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import PickupReserva from '../components/servico/PickupReserva';

const local = (extra = {}) => ({
  pickup_point_id: 'p1', name: 'Hotel Morabeza', address: 'Santa Maria', minutes_before: 30, pickup_time: '08:30',
  price: 5, quota: null, remaining: null, price_basis: 'person', ...extra,
});
const estado = (extra = {}) => ({
  visivel: true, aCarregar: false, falhou: false, indisponivel: false, locais: [local()], local: null, escolhido: null,
  ponto: '', noPonto: false, semRecolha: false, escolher: vi.fn(), recarregar: vi.fn(), ...extra,
});
const montar = (recolha, props = {}) => render(
  <PickupReserva recolha={recolha} numero={3} pessoas={2} lang="pt" formatarPreco={(v) => `€${v}`} {...props}/>
);
const opcao = (nome) => screen.getByRole('radio', { name: new RegExp(nome) });
const cartao = (nome) => opcao(nome).closest('label');

afterEach(cleanup);

describe('PickupReserva', () => {
  it('sem locais nao mostra nada', () => {
    const { container } = montar(estado({ visivel: false, locais: [] }));
    expect(container).toBeEmptyDOMElement();
  });

  it('cada local diz nome, morada, hora e preco com a base; nada vem escolhido', () => {
    montar(estado({ locais: [
      local(),
      local({ pickup_point_id: 'p2', name: 'Vila Verde', address: null, price: 20, price_basis: 'vehicle' }),
      local({ pickup_point_id: 'p3', name: 'Pontão', price: 0, pickup_time: null }),
    ] }));
    expect(screen.getByRole('heading', { name: 'Onde o vamos buscar?' })).toBeInTheDocument();
    const grupo = screen.getByRole('group', { name: 'Onde o vamos buscar?' });
    expect(grupo.tagName).toBe('FIELDSET');
    expect(within(grupo).getAllByRole('radio')).toHaveLength(3);
    within(grupo).getAllByRole('radio').forEach((r) => expect(r).not.toBeChecked());
    expect(cartao('Morabeza')).toHaveTextContent('Santa Maria');
    expect(cartao('Morabeza')).toHaveTextContent('Recolha às 08:30 · +€5 por pessoa');
    expect(cartao('Vila Verde')).toHaveTextContent('+€20 por viatura');
    expect(cartao('Pontão')).toHaveTextContent('Grátis');
    expect(cartao('Pontão')).not.toHaveTextContent(/às|\+/);
  });

  it('lugares: so diz quantos restam quando sao poucos; sem lugar para o grupo fica desactivado', () => {
    const escolher = vi.fn();
    montar(estado({ escolher, locais: [
      local({ pickup_point_id: 'a', name: 'Muitos', remaining: 6 }),
      local({ pickup_point_id: 'b', name: 'Poucos', remaining: 5 }),
      local({ pickup_point_id: 'c', name: 'Falta um', remaining: 1 }),
      local({ pickup_point_id: 'd', name: 'Cheio', remaining: 0 }),
    ] }));
    expect(opcao('Muitos')).toBeEnabled();
    expect(cartao('Muitos')).not.toHaveTextContent(/Resta/);
    expect(opcao('Poucos')).toBeEnabled();
    expect(cartao('Poucos')).toHaveTextContent('Restam 5');
    expect(opcao('Falta um')).toBeDisabled();
    expect(cartao('Falta um')).toHaveTextContent('Resta 1');
    expect(opcao('Cheio')).toBeDisabled();
    expect(cartao('Cheio')).toHaveTextContent('Esgotado');
    fireEvent.click(opcao('Poucos'));
    expect(escolher).toHaveBeenCalledWith('b');
  });

  it('um grupo grande ve quantos lugares restam mesmo quando nao sao poucos', () => {
    montar(estado({ locais: [local({ remaining: 7 })] }), { pessoas: 8 });
    expect(opcao('Morabeza')).toBeDisabled();
    expect(cartao('Morabeza')).toHaveTextContent('Restam 7');
  });

  it('ponto de encontro: so com texto, sem linha de preco, e escolhe-se sem local', () => {
    const escolher = vi.fn();
    montar(estado({ escolher, ponto: 'Praia de Santa Maria, junto ao pontão' }));
    expect(cartao('Vou ter ao ponto de encontro')).toHaveTextContent('Praia de Santa Maria, junto ao pontão');
    expect(cartao('Vou ter ao ponto de encontro')).not.toHaveTextContent('Grátis');
    fireEvent.click(opcao('Vou ter ao ponto de encontro'));
    expect(escolher).toHaveBeenCalledWith(null);
    cleanup();
    montar(estado());
    expect(screen.queryByRole('radio', { name: /ponto de encontro/ })).toBeNull();
  });

  it('o local que deixou de servir e anunciado e descreve o grupo', () => {
    montar(estado({ indisponivel: true, escolhido: local() }));
    const aviso = screen.getByRole('alert');
    expect(aviso).toHaveTextContent('O local «Hotel Morabeza» já não está disponível para esta reserva. Escolha outra opção.');
    expect(screen.getByRole('group')).toHaveAttribute('aria-describedby', aviso.id);
    expect(opcao('Morabeza')).not.toBeChecked();
  });

  it('a falha e uma frase com "Tentar de novo"; o foco nao se perde ao repetir', () => {
    const recarregar = vi.fn();
    const { rerender } = montar(estado({ falhou: true, locais: [], recarregar }));
    expect(screen.getByRole('alert')).toHaveTextContent('Não foi possível carregar os locais de recolha');
    expect(screen.queryByRole('heading')).toBeNull();
    const botao = screen.getByRole('button', { name: 'Tentar de novo' });
    expect(botao).toHaveClass('min-h-11');
    botao.focus();
    fireEvent.click(botao);
    expect(recarregar).toHaveBeenCalledTimes(1);
    const props = { numero: 3, pessoas: 2, lang: 'pt', formatarPreco: String };
    rerender(<PickupReserva {...props} recolha={estado({ aCarregar: true, locais: [] })}/>);
    expect(screen.getByRole('status')).toHaveTextContent('A carregar os locais de recolha…');
    rerender(<PickupReserva {...props} recolha={estado({ visivel: false, locais: [] })}/>);
    expect(document.activeElement).toHaveAttribute('id', 'reserva-recolha');
  });

  it('em ingles', () => {
    montar(estado({ ponto: 'Pier', locais: [
      local({ remaining: 2 }), local({ pickup_point_id: 'p2', name: 'Vila Verde', price: 20, price_basis: 'vehicle', remaining: 0 }),
    ] }), { lang: 'en' });
    expect(screen.getByRole('group', { name: 'Where should we pick you up?' })).toBeInTheDocument();
    expect(cartao('Morabeza')).toHaveTextContent('Pickup at 08:30 · +€5 per person');
    expect(cartao('Morabeza')).toHaveTextContent('Only 2 left');
    expect(cartao('Vila Verde')).toHaveTextContent('+€20 per vehicle');
    expect(cartao('Vila Verde')).toHaveTextContent('Sold out');
    expect(cartao('I will go to the meeting point')).not.toHaveTextContent('Free');
  });
});
