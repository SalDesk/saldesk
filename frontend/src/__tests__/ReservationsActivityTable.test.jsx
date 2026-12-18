import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ActivityTable from '../pages/reservations/ActivityTable';
import useUiStore from '../store/uiStore';
import { changeStatus } from '../services/reservationsService';

/* Sem rede: so o que a tabela e o modal de equipa importam e simulado */
vi.mock('../services/reservationsService', () => ({
  changeStatus: vi.fn(),
}));
vi.mock('../services/fleetService', () => ({
  listFleet: vi.fn().mockResolvedValue([]),
}));
vi.mock('../services/assignmentService', () => ({
  createCompositeAssignment: vi.fn(),
}));

const FUTURE = { v7_startTransition: true, v7_relativeSplatPath: true };

/* Datas locais relativas a hoje, nunca fixas nem em UTC */
function dataLocal(dias = 0) {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  return d.toLocaleDateString('en-CA');
}
function formatada(iso) {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}
const HOJE = dataLocal(0);
const AMANHA = dataLocal(1);
const DEPOIS = dataLocal(2);
const ONTEM = dataLocal(-1);

function reserva(over) {
  return {
    id: 'aaaaaaaa-0001', unit_id: 'u1', status: 'confirmed', guests: 2, source: 'direct',
    check_in: HOJE, check_out: AMANHA, customer_name: 'Cliente Alfa', customer_country: 'CV',
    total_price: 100, units: { name: 'Tour Pedra de Lume' },
    ...over,
  };
}

const CABECALHOS = ['Ref', 'Tour', 'Data', 'Cliente', 'Pax', 'Origem', 'Estado', 'Total', ''];

describe('ActivityTable (tabela de reservas de atividades)', () => {
  let errSpy;
  let warnSpy;
  let esperaErros;
  let props;

  beforeEach(() => {
    useUiStore.setState({ lang: 'pt' });
    changeStatus.mockReset().mockImplementation(async (id, status) => ({ id, status }));
    props = {
      reservations: [reserva()],
      units: [],
      guides: [],
      onEdit: vi.fn(),
      onDelete: vi.fn(),
      onUpdate: vi.fn(),
      onReschedule: vi.fn(),
      onNoShow: vi.fn(),
      onVoucher: vi.fn(),
      voucherLoading: null,
      onView: vi.fn(),
    };
    esperaErros = false;
    errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    /* nenhum erro ou aviso no consolo, salvo no caso explicito de a mudanca de estado falhar */
    if (!esperaErros) expect(errSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    errSpy.mockRestore();
    warnSpy.mockRestore();
  });

  function renderTabela(over = {}) {
    return render(
      <MemoryRouter future={FUTURE}>
        <ActivityTable {...props} {...over} />
      </MemoryRouter>
    );
  }

  /* A tabela do ecra largo (os cartoes do telemovel sao divs, so ha uma <table>) */
  function tabela() {
    return screen.getByRole('table');
  }
  function linhas() {
    return within(tabela()).getAllByRole('row').slice(1);
  }
  function refs() {
    return linhas().map(l => within(l).getAllByRole('cell')[0].textContent);
  }
  function botao(linha, nome) {
    return within(linha).getByRole('button', { name: nome });
  }
  function semBotao(linha, nome) {
    return within(linha).queryByRole('button', { name: nome });
  }
  /* As accoes secundarias vivem no menu "..." da linha, que abre num portal */
  function abrirMenu(linha) {
    fireEvent.click(botao(linha, 'Mais acções'));
    return screen.getByRole('menu');
  }
  function acao(linha, nome) {
    abrirMenu(linha);
    return screen.getByRole('menuitem', { name: nome });
  }

  describe('conteudo (comportamento actual)', () => {
    it('mostra as nove colunas pela ordem de hoje', () => {
      renderTabela();
      const cabecalhos = within(tabela()).getAllByRole('columnheader').map(th => th.textContent);
      expect(cabecalhos).toEqual(CABECALHOS);
    });

    it('cada celula mostra os valores de hoje', () => {
      renderTabela({
        reservations: [reserva({ id: 'abcdef12-3456', check_in: AMANHA, guests: 4, source: 'viator', total_price: 99.6, status: 'pending' })],
      });
      const celulas = within(linhas()[0]).getAllByRole('cell').map(c => c.textContent);
      expect(celulas.slice(0, 8)).toEqual([
        'abcdef12',
        'Tour Pedra de Lume',
        formatada(AMANHA),
        'Cliente AlfaCV',
        '4',
        'Viator',
        'Pendente',
        '€100',
      ]);
    });

    it('o total usa total_amount quando nao ha total_price e zero quando nao ha nenhum', () => {
      renderTabela({
        reservations: [
          reserva({ id: 'aaaaaaaa-0001', total_price: undefined, total_amount: 250 }),
          reserva({ id: 'bbbbbbbb-0002', total_price: undefined, total_amount: undefined }),
        ],
      });
      const totais = linhas().map(l => within(l).getAllByRole('cell')[7].textContent);
      expect(totais).toEqual(['€250', '€0']);
    });

    it('o nome do tour vem da lista de unidades quando a reserva nao o traz', () => {
      renderTabela({
        reservations: [reserva({ units: undefined, unit_id: 'u9' })],
        units: [{ id: 'u9', name: 'Tour Salinas' }],
      });
      expect(within(linhas()[0]).getAllByRole('cell')[1]).toHaveTextContent('Tour Salinas');
    });

    it('campos em falta mostram o travessao e nao rebentam', () => {
      renderTabela({
        reservations: [reserva({
          units: undefined, unit_id: 'u-desconhecida', customer_name: undefined, customer_country: undefined,
          guests: undefined, source: undefined, check_in: undefined, total_price: undefined,
        })],
      });
      const celulas = within(linhas()[0]).getAllByRole('cell');
      expect(celulas[1]).toHaveTextContent('—');
      expect(celulas[2]).toHaveTextContent('—');
      expect(celulas[3]).toHaveTextContent('—');
      expect(celulas[4].textContent).toBe('');
      expect(celulas[7]).toHaveTextContent('€0');
    });

    it('sem reservas mostra o vazio compacto e nenhuma tabela', () => {
      renderTabela({ reservations: [] });
      expect(screen.getByText('Sem resultados')).toBeInTheDocument();
      expect(screen.queryByRole('table')).not.toBeInTheDocument();
    });
  });

  describe('accoes', () => {
    it('a coluna de accoes mostra so avancar, Ver, Editar e o menu; o resto fica escondido', () => {
      renderTabela({ reservations: [reserva({ status: 'pending' })] });
      const linha = linhas()[0];
      const nomes = within(linha).getAllByRole('button').map(b => b.getAttribute('aria-label') || b.textContent.trim());
      expect(nomes).toEqual(['Confirmar', 'Ver', 'Editar', 'Mais acções']);
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });

    it('Ver, Editar e Eliminar chamam o handler com a reserva da linha', () => {
      const r1 = reserva({ id: 'aaaaaaaa-0001' });
      const r2 = reserva({ id: 'bbbbbbbb-0002', customer_name: 'Cliente Beta' });
      renderTabela({ reservations: [r1, r2] });
      const [l1, l2] = linhas();

      fireEvent.click(botao(l2, 'Ver'));
      expect(props.onView).toHaveBeenCalledTimes(1);
      expect(props.onView).toHaveBeenCalledWith(r2);

      fireEvent.click(botao(l1, 'Editar'));
      expect(props.onEdit).toHaveBeenCalledTimes(1);
      expect(props.onEdit).toHaveBeenCalledWith(r1);

      fireEvent.click(acao(l2, 'Eliminar'));
      expect(props.onDelete).toHaveBeenCalledTimes(1);
      expect(props.onDelete).toHaveBeenCalledWith(r2);
    });

    it('Reagendar e Enviar voucher chamam o handler com a reserva da linha', () => {
      const r1 = reserva({ id: 'aaaaaaaa-0001' });
      const r2 = reserva({ id: 'bbbbbbbb-0002' });
      renderTabela({ reservations: [r1, r2] });
      const [l1, l2] = linhas();

      fireEvent.click(acao(l2, 'Reagendar'));
      expect(props.onReschedule).toHaveBeenCalledTimes(1);
      expect(props.onReschedule).toHaveBeenCalledWith(r2);

      fireEvent.click(acao(l1, 'Enviar voucher'));
      expect(props.onVoucher).toHaveBeenCalledTimes(1);
      expect(props.onVoucher).toHaveBeenCalledWith(r1);
    });

    it('o voucher fica desactivado so na linha cujo id esta a enviar', () => {
      renderTabela({
        reservations: [reserva({ id: 'aaaaaaaa-0001' }), reserva({ id: 'bbbbbbbb-0002' })],
        voucherLoading: 'bbbbbbbb-0002',
      });
      const [l1, l2] = linhas();
      expect(acao(l1, 'Enviar voucher')).not.toBeDisabled();
      fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
      expect(acao(l2, 'Enviar voucher')).toBeDisabled();
    });

    it('No-show chama o handler com a reserva da linha', () => {
      const r = reserva({ status: 'pending' });
      renderTabela({ reservations: [r] });
      fireEvent.click(acao(linhas()[0], 'No-show'));
      expect(props.onNoShow).toHaveBeenCalledTimes(1);
      expect(props.onNoShow).toHaveBeenCalledWith(r);
    });

    it('no cartao do telemovel o no-show e cinzento em repouso (muda estado, nao apaga) e o eliminar e vermelho', () => {
      const { container } = renderTabela({ reservations: [reserva({ status: 'pending' })] });
      const noCartao = nome => Array.from(container.querySelectorAll('button')).find(b => b.getAttribute('aria-label') === nome && !b.closest('table'));
      const fichas = el => el.className.split(/\s+/);
      expect(fichas(noCartao('No-show'))).toContain('text-n-500');
      expect(fichas(noCartao('No-show'))).not.toContain('text-[var(--error)]');
      expect(fichas(noCartao('No-show'))).toContain('hover:text-error');
      expect(fichas(noCartao('Eliminar'))).toContain('text-[var(--error)]');
    });

    it('Atribuir equipa abre o modal da reserva da linha e fecha-o com Cancelar', async () => {
      renderTabela({
        reservations: [
          reserva({ id: 'aaaaaaaa-0001', customer_name: 'Cliente Alfa' }),
          reserva({ id: 'bbbbbbbb-0002', customer_name: 'Cliente Beta', guests: 7 }),
        ],
      });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      fireEvent.click(acao(linhas()[1], 'Atribuir equipa'));
      const dialogo = await screen.findByRole('dialog');
      expect(within(dialogo).getByText(new RegExp(`${HOJE.split('-').reverse().join('/')} · 7 pax · Cliente Beta`))).toBeInTheDocument();
      /* espera o fim do carregamento das viaturas para nao deixar estado por assentar */
      await within(dialogo).findByText(/Nenhuma viatura cadastrada/);

      fireEvent.click(within(dialogo).getByRole('button', { name: 'Cancelar' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it.each([
      ['pending', 'Confirmar', 'confirmed'],
      ['confirmed', 'Check-in', 'checked_in'],
      ['checked_in', 'Check-out', 'checked_out'],
    ])('avancar estado de %s: o botao %s chama changeStatus com %s e depois onUpdate', async (estado, rotulo, proximo) => {
      const r = reserva({ id: 'aaaaaaaa-0001', status: estado });
      renderTabela({ reservations: [r] });
      fireEvent.click(botao(linhas()[0], rotulo));
      await waitFor(() => expect(changeStatus).toHaveBeenCalledWith('aaaaaaaa-0001', proximo));
      await waitFor(() => expect(props.onUpdate).toHaveBeenCalledWith({ id: 'aaaaaaaa-0001', status: proximo }));
    });

    it('enquanto o estado muda, o botao de avancar da linha fica desactivado', async () => {
      let resolve;
      changeStatus.mockReset().mockImplementation(() => new Promise((res) => { resolve = res; }));
      renderTabela({
        reservations: [reserva({ id: 'aaaaaaaa-0001', status: 'pending' }), reserva({ id: 'bbbbbbbb-0002', status: 'pending' })],
      });
      const [l1, l2] = linhas();
      fireEvent.click(botao(l1, 'Confirmar'));
      await waitFor(() => expect(botao(l1, 'Confirmar')).toBeDisabled());
      expect(botao(l2, 'Confirmar')).not.toBeDisabled();

      resolve({ id: 'aaaaaaaa-0001', status: 'confirmed' });
      await waitFor(() => expect(botao(linhas()[0], 'Confirmar')).not.toBeDisabled());
      expect(props.onUpdate).toHaveBeenCalledWith({ id: 'aaaaaaaa-0001', status: 'confirmed' });
    });

    it('se a mudanca de estado falhar, regista o erro, nao chama onUpdate e reactiva o botao', async () => {
      esperaErros = true;
      const erro = new Error('falha de rede');
      changeStatus.mockReset().mockRejectedValue(erro);
      renderTabela({ reservations: [reserva({ status: 'pending' })] });
      fireEvent.click(botao(linhas()[0], 'Confirmar'));
      await waitFor(() => expect(errSpy).toHaveBeenCalledWith(erro));
      await waitFor(() => expect(botao(linhas()[0], 'Confirmar')).not.toBeDisabled());
      expect(props.onUpdate).not.toHaveBeenCalled();
    });

    /* visibilidade das accoes por estado: [estado, rotulo de avancar, no-show, atribuir equipa] */
    it.each([
      ['pending',     'Confirmar', true,  true],
      ['confirmed',   'Check-in',  true,  true],
      ['checked_in',  'Check-out', true,  true],
      ['checked_out', null,        false, true],
      ['cancelled',   null,        false, false],
      ['no_show',     null,        false, false],
    ])('estado %s: avancar=%s, no-show=%s, equipa=%s', (estado, rotuloAvancar, noShow, equipa) => {
      renderTabela({ reservations: [reserva({ status: estado })] });
      const linha = linhas()[0];
      for (const rotulo of ['Confirmar', 'Check-in', 'Check-out']) {
        if (rotulo === rotuloAvancar) expect(semBotao(linha, rotulo)).toBeInTheDocument();
        else expect(semBotao(linha, rotulo)).not.toBeInTheDocument();
      }
      /* Ver e Editar estao sempre a vista; as outras accoes estao no menu */
      for (const nome of ['Ver', 'Editar']) {
        expect(botao(linha, nome)).toBeInTheDocument();
      }
      const menu = abrirMenu(linha);
      expect(!!within(menu).queryByRole('menuitem', { name: 'No-show' })).toBe(noShow);
      expect(!!within(menu).queryByRole('menuitem', { name: 'Atribuir equipa' })).toBe(equipa);
      /* estas estao sempre presentes no menu, em qualquer estado */
      for (const nome of ['Reagendar', 'Enviar voucher', 'Eliminar']) {
        expect(within(menu).getByRole('menuitem', { name: nome })).toBeInTheDocument();
      }
    });
  });

  describe('cancelar reserva (menu "...")', () => {
    afterEach(() => { vi.restoreAllMocks(); });

    it.each(['pending', 'confirmed', 'checked_in'])('estado %s: o menu tem Cancelar reserva e cancela depois de confirmar', async (estado) => {
      const confirmar = vi.spyOn(window, 'confirm').mockReturnValue(true);
      renderTabela({ reservations: [reserva({ id: 'r1', status: estado, customer_name: 'Cliente Alfa' })] });
      fireEvent.click(acao(linhas()[0], 'Cancelar reserva'));
      expect(confirmar).toHaveBeenCalledWith('Cancelar a reserva de Cliente Alfa?');
      await waitFor(() => expect(changeStatus).toHaveBeenCalledWith('r1', 'cancelled'));
      await waitFor(() => expect(props.onUpdate).toHaveBeenCalledWith({ id: 'r1', status: 'cancelled' }));
    });

    it('se o utilizador nao confirmar, nada acontece', () => {
      vi.spyOn(window, 'confirm').mockReturnValue(false);
      renderTabela({ reservations: [reserva({ id: 'r1', status: 'confirmed' })] });
      fireEvent.click(acao(linhas()[0], 'Cancelar reserva'));
      expect(changeStatus).not.toHaveBeenCalled();
      expect(props.onUpdate).not.toHaveBeenCalled();
    });

    it.each(['cancelled', 'no_show', 'checked_out'])('estado %s: o menu nao tem Cancelar reserva', (estado) => {
      renderTabela({ reservations: [reserva({ status: estado })] });
      const menu = abrirMenu(linhas()[0]);
      expect(within(menu).queryByRole('menuitem', { name: 'Cancelar reserva' })).not.toBeInTheDocument();
    });
  });

  describe('ordenacao com o componente Table', () => {
    const TRES = [
      reserva({ id: 'cccccccc-0003', check_in: DEPOIS, guests: 10, total_price: 20 }),
      reserva({ id: 'aaaaaaaa-0001', check_in: ONTEM,  guests: 2,  total_price: 300 }),
      reserva({ id: 'bbbbbbbb-0002', check_in: HOJE,   guests: 9,  total_price: 100 }),
    ];

    function cabecalho(nome) {
      return within(tabela()).getByRole('columnheader', { name: nome });
    }

    it('so Data, Pax e Total sao ordenaveis (aria-sort a none) e as outras colunas nao', () => {
      renderTabela({ reservations: TRES });
      for (const nome of ['Data', 'Pax', 'Total']) {
        expect(cabecalho(nome)).toHaveAttribute('aria-sort', 'none');
      }
      for (const nome of ['Ref', 'Tour', 'Cliente', 'Origem', 'Estado']) {
        expect(cabecalho(nome)).not.toHaveAttribute('aria-sort');
      }
    });

    it('clicar em Data ordena ascendente, depois descendente, depois repoe a ordem original', () => {
      renderTabela({ reservations: TRES });
      expect(refs()).toEqual(['cccccccc', 'aaaaaaaa', 'bbbbbbbb']);

      fireEvent.click(within(cabecalho('Data')).getByRole('button'));
      expect(cabecalho('Data')).toHaveAttribute('aria-sort', 'ascending');
      expect(refs()).toEqual(['aaaaaaaa', 'bbbbbbbb', 'cccccccc']);

      fireEvent.click(within(cabecalho('Data')).getByRole('button'));
      expect(cabecalho('Data')).toHaveAttribute('aria-sort', 'descending');
      expect(refs()).toEqual(['cccccccc', 'bbbbbbbb', 'aaaaaaaa']);

      fireEvent.click(within(cabecalho('Data')).getByRole('button'));
      expect(cabecalho('Data')).toHaveAttribute('aria-sort', 'none');
      expect(refs()).toEqual(['cccccccc', 'aaaaaaaa', 'bbbbbbbb']);
    });

    it('Pax ordena numericamente (9 antes de 10) e a terceira volta repoe a ordem original', () => {
      renderTabela({ reservations: TRES });
      fireEvent.click(within(cabecalho('Pax')).getByRole('button'));
      expect(refs()).toEqual(['aaaaaaaa', 'bbbbbbbb', 'cccccccc']); // 2, 9, 10

      fireEvent.click(within(cabecalho('Pax')).getByRole('button'));
      expect(refs()).toEqual(['cccccccc', 'bbbbbbbb', 'aaaaaaaa']); // 10, 9, 2

      fireEvent.click(within(cabecalho('Pax')).getByRole('button'));
      expect(refs()).toEqual(['cccccccc', 'aaaaaaaa', 'bbbbbbbb']);
    });

    it('Total ordena numericamente (20, 100, 300) e a terceira volta repoe a ordem original', () => {
      renderTabela({ reservations: TRES });
      fireEvent.click(within(cabecalho('Total')).getByRole('button'));
      expect(refs()).toEqual(['cccccccc', 'bbbbbbbb', 'aaaaaaaa']); // 20, 100, 300

      fireEvent.click(within(cabecalho('Total')).getByRole('button'));
      expect(refs()).toEqual(['aaaaaaaa', 'bbbbbbbb', 'cccccccc']); // 300, 100, 20

      fireEvent.click(within(cabecalho('Total')).getByRole('button'));
      expect(refs()).toEqual(['cccccccc', 'aaaaaaaa', 'bbbbbbbb']);
    });

    it('reservas com campos em falta ordenam sem rebentar', () => {
      renderTabela({
        reservations: [
          reserva({ id: 'aaaaaaaa-0001', check_in: undefined, guests: undefined, total_price: undefined }),
          reserva({ id: 'bbbbbbbb-0002', check_in: HOJE, guests: 3, total_price: 50 }),
        ],
      });
      for (const nome of ['Data', 'Pax', 'Total']) {
        fireEvent.click(within(cabecalho(nome)).getByRole('button'));
        expect(refs()).toHaveLength(2);
        fireEvent.click(within(cabecalho(nome)).getByRole('button'));
        fireEvent.click(within(cabecalho(nome)).getByRole('button'));
      }
    });

    it('as accoes continuam ligadas a reserva certa depois de ordenar', () => {
      renderTabela({ reservations: TRES });
      fireEvent.click(within(cabecalho('Data')).getByRole('button'));
      /* a primeira linha passa a ser a mais antiga (aaaaaaaa) */
      fireEvent.click(botao(linhas()[0], 'Editar'));
      expect(props.onEdit).toHaveBeenCalledWith(TRES[1]);
    });
  });

  it('reserva de parceiro mostra Parceiro: nome na origem', () => {
    renderTabela({ reservations: [reserva({ source: 'partner', customer_name: 'Logan' })] });
    expect(within(tabela()).getByText('Parceiro: Logan')).toBeInTheDocument();
  });
});

describe('ActivityTable: estilo Mare', () => {
  afterEach(() => cleanup());

  it('cartao Mare a volta da lista, data e total em font-mono e origem em pilula', () => {
    useUiStore.setState({ lang: 'pt' });
    const { container } = render(
      <MemoryRouter future={FUTURE}>
        <ActivityTable reservations={[reserva()]} units={[]} guides={[]} onEdit={vi.fn()} onDelete={vi.fn()} onUpdate={vi.fn()}
          onReschedule={vi.fn()} onNoShow={vi.fn()} onVoucher={vi.fn()} voucherLoading={null} onView={vi.fn()} />
      </MemoryRouter>
    );
    expect(container.firstChild).toHaveClass('bg-white', 'border', 'border-mare-card', 'rounded-[18px]', 'overflow-hidden');
    const tabela = within(screen.getByRole('table'));
    expect(tabela.getByText(formatada(HOJE))).toHaveClass('font-mono', 'tabular-nums');
    expect(tabela.getByText('€100')).toHaveClass('font-mono', 'tabular-nums');
    expect(tabela.getByText('Directo')).toHaveClass('rounded-full');
  });
});

describe('ActivityTable: botao do cartao de telemovel', () => {
  afterEach(() => cleanup());
  it('o botao de avancar do bloco de telemovel tem 44 px e o da tabela 36 px', () => {
    useUiStore.setState({ lang: 'pt' });
    render(
      <MemoryRouter future={FUTURE}>
        <ActivityTable reservations={[reserva()]} units={[]} guides={[]} onEdit={vi.fn()} onDelete={vi.fn()} onUpdate={vi.fn()}
          onReschedule={vi.fn()} onNoShow={vi.fn()} onVoucher={vi.fn()} voucherLoading={null} onView={vi.fn()} />
      </MemoryRouter>
    );
    const botoes = screen.getAllByRole('button', { name: 'Check-in' });
    expect(botoes).toHaveLength(2);
    expect(botoes[0]).toHaveClass('min-h-11');
    expect(botoes[1]).toHaveClass('min-h-9');
  });
});
