import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import Vouchers from '../pages/Vouchers';
import useAuthStore from '../store/authStore';
import useUiStore from '../store/uiStore';
import en from '../i18n/en.json';
import { listVouchers, createVoucher, updateVoucher, deleteVoucher } from '../services/vouchersService';
import { listUnits } from '../services/unitsService';
import { getBookingLink } from '../services/marketingService';
import { portuguesNoEcra, chavesCruas } from './helpers/portuguesNoEcra';

vi.mock('../services/vouchersService', () => ({
  listVouchers: vi.fn(), createVoucher: vi.fn(), updateVoucher: vi.fn(), deleteVoucher: vi.fn(),
}));
vi.mock('../services/unitsService', () => ({ listUnits: vi.fn() }));
vi.mock('../services/marketingService', () => ({ getBookingLink: vi.fn() }));

const HEX = /#[0-9A-Fa-f]{3,8}(?![0-9A-Za-z])/;
const NOMEADAS = /(?:^|[\s"'])(?:[a-z-]+:)?(?:text|bg|border|fill|ring)-(?:green|yellow|blue|red|amber)-\d/;
function dia(n) { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-CA'); }
const dataPt = (d) => new Date(d).toLocaleDateString('pt-PT', { timeZone: 'UTC' });

const UNIDADES = [{ id: 'u1', name: 'Kite' }, { id: 'u2', name: 'Mergulho' }];
const VOUCHERS = [
  { id: 'v1', code: 'VERAO20', type: 'percent', value: 20, min_amount: 50, expires_at: dia(60), max_uses: 10, uses_count: 3, unit_ids: ['u1'], active: true, created_at: '2026-11-05T10:00:00Z' },
  { id: 'v2', code: 'ESGOTADO', type: 'fixed', value: 10, min_amount: 0, expires_at: null, max_uses: 5, uses_count: 5, unit_ids: [], active: true, created_at: '2026-11-03T10:00:00Z' },
  { id: 'v3', code: 'EXPIRADO', type: 'percent', value: 15, expires_at: dia(-3), max_uses: 0, uses_count: 0, unit_ids: [], active: true, created_at: '2026-11-04T10:00:00Z' },
  { id: 'v4', code: 'INATIVO', type: 'percent', value: 5, expires_at: null, max_uses: 0, uses_count: 0, unit_ids: [], active: false, created_at: '2026-11-06T10:00:00Z' },
  { id: 'v5', code: 'BREVE', type: 'percent', value: 10, expires_at: dia(3), max_uses: 0, uses_count: 0, unit_ids: [], active: true, created_at: '2026-11-07T10:00:00Z' },
];

let spyErr; let spyWarn; let clip; let aberta;
beforeEach(() => {
  spyErr = vi.spyOn(console, 'error').mockImplementation(() => {});
  spyWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  clip = vi.fn().mockResolvedValue();
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: clip }, configurable: true });
  aberta = vi.spyOn(window, 'open').mockImplementation(() => null);
  useAuthStore.setState({ token: 'tok', operator: { id: 'op1', slug: 'sal' } });
  listVouchers.mockReset().mockResolvedValue(VOUCHERS);
  listUnits.mockReset().mockResolvedValue(UNIDADES);
  getBookingLink.mockReset().mockResolvedValue({ url: 'https://saldesk.cv/book/demo' });
  [createVoucher, updateVoucher, deleteVoucher].forEach(f => f.mockReset());
});
afterEach(() => {
  /* ler as contagens ANTES de restaurar os espioes */
  const erros = spyErr.mock.calls.map(c => String(c[0]).slice(0, 200));
  const avisos = spyWarn.mock.calls.map(c => String(c[0]).slice(0, 200));
  cleanup();
  useAuthStore.setState({ token: null, operator: null });
  vi.restoreAllMocks();
  expect(erros).toEqual([]);
  expect(avisos).toEqual([]);
});

async function montar(primeiro = 'VERAO20') {
  const r = render(<Vouchers />);
  await screen.findByText(primeiro);
  return r;
}
const linha = (codigo) => screen.getByText(codigo, { selector: 'span' }).closest('tr');
const codigosPorOrdem = () => screen.getAllByRole('row').slice(1).map(r => within(r).getAllByRole('cell')[0].textContent.replace('Copiar', '').replace('Copiado', ''));
const kpi = (rotulo) => screen.getByText(rotulo).closest('article').querySelector('p.font-display').textContent;
const chip = (rotulo) => screen.getAllByText(rotulo).find(e => e.closest('button')).closest('button');
const novoVoucher = () => screen.getAllByText('Novo voucher').find(e => e.closest('button')).closest('button');

/* ───────────────────────── caracterizacao ───────────────────────── */

describe('Vouchers: lista', () => {
  it('lista_com_codigo_desconto_minimo_validade_usos_e_tours', async () => {
    await montar();
    expect(screen.getAllByRole('columnheader').map(h => h.textContent)).toEqual(['Código', 'Desconto', 'Mínimo', 'Validade', 'Usos', 'Tours', 'Estado', '']);
    const v1 = linha('VERAO20');
    expect(v1).toHaveTextContent('20%');
    expect(v1).toHaveTextContent('€50');
    expect(v1).toHaveTextContent(dataPt(dia(60)));
    expect(v1).toHaveTextContent('3/10');
    expect(v1).toHaveTextContent('1 tour(s)');
    const v2 = linha('ESGOTADO');
    expect(v2).toHaveTextContent('€10');
    expect(v2).toHaveTextContent('5/5');
    expect(v2).toHaveTextContent('Todos');
    expect(within(v2).getAllByText('—').length).toBeGreaterThanOrEqual(2); /* minimo e validade */
  });

  it('estado_inactivo_expirado_esgotado_activo_por_precedencia', async () => {
    listVouchers.mockResolvedValue([
      ...VOUCHERS,
      { id: 'v6', code: 'INAEXP', type: 'percent', value: 5, expires_at: dia(-9), max_uses: 0, uses_count: 0, active: false, created_at: '2026-11-01T10:00:00Z' },
      { id: 'v7', code: 'EXPESG', type: 'percent', value: 5, expires_at: dia(-9), max_uses: 2, uses_count: 2, active: true, created_at: '2026-11-02T10:00:00Z' },
    ]);
    await montar();
    const estado = (c) => within(linha(c)).getAllByRole('cell')[6].textContent;
    expect(estado('VERAO20')).toBe('Activo');
    expect(estado('ESGOTADO')).toBe('Esgotado');
    expect(estado('EXPIRADO')).toBe('Expirado');
    expect(estado('INATIVO')).toBe('Inactivo');
    expect(estado('INAEXP')).toBe('Inactivo'); /* inactivo ganha a expirado */
    expect(estado('EXPESG')).toBe('Expirado'); /* expirado ganha a esgotado */
  });

  it('aviso_de_expira_em_breve_so_em_activos_a_menos_de_7_dias', async () => {
    await montar();
    const aviso = (c) => linha(c).querySelector('svg.lucide-triangle-alert, svg.lucide-alert-triangle');
    expect(aviso('BREVE')).not.toBeNull();
    expect(aviso('VERAO20')).toBeNull();
    expect(aviso('EXPIRADO')).toBeNull();
  });

  it('kpis_total_activos_expirados_e_utilizacoes', async () => {
    await montar();
    expect(kpi('Total vouchers')).toBe('5');
    expect(kpi('Total utilizações')).toBe('8');
    expect(screen.getAllByText('Activos').find(e => e.tagName === 'P').closest('article').querySelector('p.font-display').textContent).toBe('2');
    expect(screen.getAllByText('Expirados').find(e => e.tagName === 'P').closest('article').querySelector('p.font-display').textContent).toBe('1');
  });

  it('ordena_por_created_at_decrescente_e_sem_created_at_nao_ordena', async () => {
    await montar();
    expect(codigosPorOrdem()).toEqual(['BREVE', 'INATIVO', 'VERAO20', 'EXPIRADO', 'ESGOTADO']);
    cleanup();
    listVouchers.mockResolvedValue([
      { id: 'a', code: 'PRIMEIRO', type: 'percent', value: 1, active: true },
      { id: 'b', code: 'SEGUNDO', type: 'percent', value: 2, active: true },
    ]);
    await montar('PRIMEIRO');
    expect(codigosPorOrdem()).toEqual(['PRIMEIRO', 'SEGUNDO']);
  });

  it('pesquisa_por_codigo_sem_maiusculas_filtro_por_estado_e_vazio', async () => {
    await montar();
    fireEvent.change(screen.getByPlaceholderText('Pesquisar código...'), { target: { value: 'ver' } });
    expect(codigosPorOrdem()).toEqual(['VERAO20']);
    fireEvent.change(screen.getByPlaceholderText('Pesquisar código...'), { target: { value: '' } });
    fireEvent.click(chip('Activos'));
    expect(codigosPorOrdem()).toEqual(['BREVE', 'VERAO20']);
    fireEvent.click(chip('Esgotados'));
    expect(codigosPorOrdem()).toEqual(['ESGOTADO']);
    fireEvent.click(chip('Expirados'));
    expect(codigosPorOrdem()).toEqual(['EXPIRADO']);
    fireEvent.click(chip('Todos'));
    expect(codigosPorOrdem()).toHaveLength(5);
    fireEvent.change(screen.getByPlaceholderText('Pesquisar código...'), { target: { value: 'zzz' } });
    expect(screen.getByText('Sem vouchers')).toBeInTheDocument();
  });

  it('sem_vouchers_mostra_o_vazio_e_em_carga_o_texto', async () => {
    listVouchers.mockResolvedValue([]);
    render(<Vouchers />);
    expect(await screen.findByText('Sem vouchers')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Criar voucher/ }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Novo voucher');
    cleanup();
    listVouchers.mockReturnValue(new Promise(() => {}));
    listUnits.mockReturnValue(new Promise(() => {}));
    getBookingLink.mockReturnValue(new Promise(() => {}));
    render(<Vouchers />);
    expect(screen.getByText('A carregar...')).toBeInTheDocument();
  });

  it('servicos_a_falhar_nao_rebentam', async () => {
    listVouchers.mockRejectedValue(new Error('x'));
    listUnits.mockRejectedValue(new Error('x'));
    getBookingLink.mockRejectedValue(new Error('x'));
    render(<Vouchers />);
    expect(await screen.findByText('Sem vouchers')).toBeInTheDocument();
  });

  it('copiar_chama_clipboard_e_mostra_Copiado_durante_2s', async () => {
    await montar();
    fireEvent.click(within(linha('VERAO20')).getByText('Copiar'));
    expect(clip).toHaveBeenCalledWith('VERAO20');
    expect(await within(linha('VERAO20')).findByText('Copiado')).toBeInTheDocument();
    await waitFor(() => expect(within(linha('VERAO20')).queryByText('Copiado')).toBeNull(), { timeout: 3000 });
  });
});

describe('Vouchers: formulário e acções', () => {
  it('criar_valida_codigo_e_valor_e_envia_o_codigo_em_maiusculas', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    createVoucher.mockImplementation(async (d) => ({ id: 'vn', uses_count: 0, active: true, ...d }));
    await montar();
    fireEvent.click(novoVoucher());
    const dlg = screen.getByRole('dialog');
    expect(dlg).toHaveTextContent('Novo voucher');
    const codigo = within(dlg).getByPlaceholderText('Ex: VERAO2025');
    expect(codigo).toHaveValue('AAAAAAAA'); /* gerado */
    fireEvent.change(codigo, { target: { value: '   ' } });
    fireEvent.submit(dlg.querySelector('form'));
    expect(await within(dlg).findByText('O código é obrigatório.')).toBeInTheDocument();
    fireEvent.change(codigo, { target: { value: ' teste ' } });
    fireEvent.submit(dlg.querySelector('form'));
    expect(await within(dlg).findByText('O valor do desconto deve ser maior que zero.')).toBeInTheDocument();
    fireEvent.change(within(dlg).getByPlaceholderText('20'), { target: { value: '25' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Criar voucher' }));
    await waitFor(() => expect(createVoucher).toHaveBeenCalledTimes(1));
    expect(createVoucher).toHaveBeenCalledWith(expect.objectContaining({
      code: 'TESTE', type: 'percent', value: 25, min_amount: 0, max_uses: 0, unit_ids: [], active: true,
    }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('TESTE', { selector: 'span' })).toBeInTheDocument();
  });

  it('gerar_cria_um_codigo_de_8_caracteres_do_alfabeto', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.999999);
    await montar();
    fireEvent.click(novoVoucher());
    fireEvent.click(screen.getByRole('button', { name: 'Gerar' }));
    expect(screen.getByPlaceholderText('Ex: VERAO2025')).toHaveValue('99999999');
  });

  it('tipo_fixo_muda_a_etiqueta_e_os_limites_do_valor', async () => {
    await montar();
    fireEvent.click(novoVoucher());
    const dlg = within(screen.getByRole('dialog'));
    const valor = dlg.getByPlaceholderText('20');
    expect(valor).toHaveAttribute('min', '1');
    expect(valor).toHaveAttribute('max', '100');
    expect(dlg.getByText('Desconto (%)')).toBeInTheDocument();
    fireEvent.change(dlg.getAllByRole('combobox')[0], { target: { value: 'fixed' } });
    const fixo = dlg.getByPlaceholderText('10.00');
    expect(fixo).toHaveAttribute('min', '0.01');
    expect(fixo).not.toHaveAttribute('max');
    expect(dlg.getByText('Desconto (€)')).toBeInTheDocument();
  });

  it('tours_aplicaveis_alternam_o_texto_e_vao_no_pedido', async () => {
    createVoucher.mockImplementation(async (d) => ({ id: 'vn', ...d }));
    await montar();
    fireEvent.click(novoVoucher());
    const dlg = screen.getByRole('dialog');
    expect(dlg).toHaveTextContent('Aplicável a todos os tours.');
    fireEvent.click(within(dlg).getByText('Kite'));
    expect(dlg).toHaveTextContent('1 tour(s) seleccionado(s).');
    fireEvent.change(within(dlg).getByPlaceholderText('20'), { target: { value: '5' } });
    fireEvent.change(within(dlg).getByPlaceholderText('0 = sem mínimo'), { target: { value: '30' } });
    fireEvent.change(within(dlg).getByPlaceholderText('0 = ilimitado'), { target: { value: '4' } });
    fireEvent.change(dlg.querySelector('input[type="date"]'), { target: { value: '2027-01-31' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Criar voucher' }));
    await waitFor(() => expect(createVoucher).toHaveBeenCalledWith(expect.objectContaining({ unit_ids: ['u1'], min_amount: 30, max_uses: 4, expires_at: '2027-01-31' })));
  });

  it('editar_chama_updateVoucher_e_mostra_o_erro_do_servidor_ou_o_generico', async () => {
    updateVoucher.mockRejectedValueOnce({ response: { data: { error: 'Código duplicado' } } });
    await montar();
    fireEvent.click(within(linha('VERAO20')).getByTitle('Editar'));
    const dlg = screen.getByRole('dialog');
    expect(dlg).toHaveTextContent('Editar voucher');
    expect(within(dlg).getByPlaceholderText('Ex: VERAO2025')).toHaveValue('VERAO20');
    fireEvent.click(within(dlg).getByRole('button', { name: 'Guardar' }));
    expect(await within(dlg).findByText('Código duplicado')).toBeInTheDocument();
    updateVoucher.mockRejectedValueOnce(new Error('x'));
    fireEvent.click(within(dlg).getByRole('button', { name: 'Guardar' }));
    expect(await within(dlg).findByText('Erro ao guardar voucher.')).toBeInTheDocument();
    updateVoucher.mockImplementation(async (id, d) => ({ ...VOUCHERS[0], ...d }));
    fireEvent.click(within(dlg).getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(updateVoucher).toHaveBeenLastCalledWith('v1', expect.objectContaining({ code: 'VERAO20', value: 20, min_amount: 50, max_uses: 10 })));
  });

  it('em_ingles_o_erro_no_formulario_traduz_pelo_codigo_e_em_pt_fica_o_texto_do_servidor', async () => {
    const erro = { response: { data: { error: 'Já existe um voucher com este código', code: 'DUPLICATE_CODE' } } };
    updateVoucher.mockRejectedValue(erro);
    await montar();
    fireEvent.click(within(linha('VERAO20')).getByTitle('Editar'));
    const dlg = screen.getByRole('dialog');
    fireEvent.click(within(dlg).getByRole('button', { name: 'Guardar' }));
    expect(await within(dlg).findByText('Já existe um voucher com este código')).toBeInTheDocument();
    act(() => { useUiStore.setState({ lang: 'en' }); });
    try {
      fireEvent.click(within(dlg).getByRole('button', { name: /Guardar|Save/ }));
      expect(await within(dlg).findByText(en.errors.code.DUPLICATE_CODE)).toBeInTheDocument();
    } finally {
      act(() => { useUiStore.setState({ lang: 'pt' }); });
    }
  });

  it('activar_desactivar_chama_updateVoucher_com_active_invertido', async () => {
    updateVoucher.mockImplementation(async (id, d) => ({ ...VOUCHERS.find(v => v.id === id), ...d }));
    await montar();
    fireEvent.click(within(linha('VERAO20')).getByTitle('Desactivar'));
    await waitFor(() => expect(updateVoucher).toHaveBeenCalledWith('v1', { active: false }));
    await waitFor(() => expect(within(linha('VERAO20')).getAllByRole('cell')[6]).toHaveTextContent('Inactivo'));
    fireEvent.click(within(linha('INATIVO')).getByTitle('Activar'));
    await waitFor(() => expect(updateVoucher).toHaveBeenCalledWith('v4', { active: true }));
  });

  it('eliminar_pede_confirmacao_e_chama_deleteVoucher', async () => {
    const confirmar = vi.spyOn(window, 'confirm').mockReturnValue(false);
    deleteVoucher.mockResolvedValue();
    await montar();
    fireEvent.click(within(linha('VERAO20')).getByTitle('Eliminar'));
    expect(confirmar).toHaveBeenCalledWith('Eliminar este voucher?');
    expect(deleteVoucher).not.toHaveBeenCalled();
    confirmar.mockReturnValue(true);
    fireEvent.click(within(linha('VERAO20')).getByTitle('Eliminar'));
    await waitFor(() => expect(deleteVoucher).toHaveBeenCalledWith('v1'));
    await waitFor(() => expect(screen.queryByText('VERAO20')).toBeNull());
  });
});

describe('Vouchers: partilhar', () => {
  const msgPt = (link) => `Use o código *VERAO20* para obter 20% de desconto na sua próxima reserva. Válido até ${dataPt(dia(60))}. Reserve em: ${link}`;
  const msgEn = (link) => `Use code *VERAO20* to get 20% off your next booking. Valid until ${new Date(dia(60)).toLocaleDateString('en-GB', { timeZone: 'UTC' })}. Book at: ${link}`;

  it('abre_o_modal_e_envia_as_mensagens_pt_e_en_por_whatsapp_e_email', async () => {
    await montar();
    fireEvent.click(within(linha('VERAO20')).getByTitle('Partilhar'));
    const dlg = screen.getByRole('dialog');
    expect(dlg).toHaveTextContent('Partilhar — VERAO20');
    expect(dlg).toHaveTextContent('20% de desconto');
    const link = 'https://saldesk.cv/book/demo';
    const enviar = within(dlg).getAllByRole('button', { name: /Enviar/ });
    fireEvent.click(enviar[0]);
    expect(aberta).toHaveBeenLastCalledWith(`https://wa.me/?text=${encodeURIComponent(msgPt(link))}`, '_blank', 'noopener');
    fireEvent.click(enviar[1]);
    expect(aberta).toHaveBeenLastCalledWith(`https://wa.me/?text=${encodeURIComponent(msgEn(link))}`, '_blank', 'noopener');
    fireEvent.click(within(dlg).getByRole('button', { name: /Email PT/ }));
    expect(aberta).toHaveBeenLastCalledWith(`mailto:?subject=${encodeURIComponent('Voucher especial para si')}&body=${encodeURIComponent(msgPt(link))}`, '_blank');
    fireEvent.click(within(dlg).getByRole('button', { name: /Email EN/ }));
    expect(aberta).toHaveBeenLastCalledWith(`mailto:?subject=${encodeURIComponent('Special voucher for you')}&body=${encodeURIComponent(msgEn(link))}`, '_blank');
    fireEvent.click(within(dlg).getAllByText('Copiar')[0]);
    expect(clip).toHaveBeenCalledWith(msgPt(link));
    expect((await within(dlg).findAllByText('Copiado')).length).toBeGreaterThan(0);
  });

  it('sem_ligacao_do_servidor_usa_o_slug_do_operador_e_sem_validade_nao_ha_frase_de_validade', async () => {
    getBookingLink.mockRejectedValue(new Error('x'));
    await montar();
    fireEvent.click(within(linha('ESGOTADO')).getByTitle('Partilhar'));
    fireEvent.click(within(screen.getByRole('dialog')).getAllByRole('button', { name: /Enviar/ })[0]);
    expect(aberta).toHaveBeenLastCalledWith(
      `https://wa.me/?text=${encodeURIComponent(`Use o código *ESGOTADO* para obter €10 de desconto na sua próxima reserva. Reserve em: ${window.location.origin}/book/sal`)}`,
      '_blank', 'noopener',
    );
  });
});

/* ───────────────────────── design system ───────────────────────── */

describe('Vouchers com o design system', () => {
  it('a_tabela_tem_role_table_e_o_estado_e_Badge_com_a_variante_certa', async () => {
    await montar();
    expect(within(screen.getByRole('table')).getAllByRole('columnheader')).toHaveLength(8);
    const badge = (c) => within(within(linha(c)).getAllByRole('cell')[6]).getByText(/Activo|Esgotado|Expirado|Inactivo/);
    expect(badge('VERAO20').className).toContain('var(--success)');
    expect(badge('ESGOTADO').className).toContain('var(--warning)');
    expect(badge('INATIVO').className).toContain('var(--error)');
    expect(badge('EXPIRADO').className).toContain('bg-n-100');
  });

  it('os_chips_tem_aria_pressed_e_a_pesquisa_nome_acessivel', async () => {
    await montar();
    expect(screen.getByRole('button', { name: 'Todos', pressed: true })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Activos', pressed: false }));
    expect(screen.getByRole('button', { name: 'Activos', pressed: true })).toBeInTheDocument();
    expect(screen.getByLabelText('Pesquisar código')).toBeInTheDocument();
  });

  it('os_botoes_de_icone_e_os_campos_dos_modais_tem_nome_acessivel', async () => {
    await montar();
    ['Partilhar VERAO20', 'Editar VERAO20', 'Desactivar VERAO20', 'Eliminar VERAO20'].forEach(n => expect(screen.getByRole('button', { name: n })).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Activar INATIVO' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Editar VERAO20' }));
    const modal = within(screen.getByRole('dialog'));
    ['Código', 'Tipo de desconto', 'Desconto (%)', 'Mínimo de reserva (€)', 'Limite de usos', 'Válido até'].forEach(r => expect(modal.getByLabelText(r)).toBeInTheDocument());
  });

  it('o_vazio_usa_o_EmptyState', async () => {
    listVouchers.mockResolvedValue([]);
    render(<Vouchers />);
    expect(await screen.findByText('Sem vouchers')).toHaveClass('font-display');
  });

  it('sem_hexadecimais_cores_nomeadas_ou_text_error_com_o_modal_de_partilha_e_o_erro', async () => {
    updateVoucher.mockRejectedValue(new Error('x'));
    const { container } = await montar();
    fireEvent.click(within(linha('VERAO20')).getByTitle('Partilhar'));
    let html = container.innerHTML;
    fireEvent.click(within(screen.getByRole('dialog')).getAllByRole('button').find(b => /Fechar/.test(b.textContent) || b.getAttribute('aria-label') === 'Fechar'));
    fireEvent.click(within(linha('VERAO20')).getByTitle('Editar'));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Guardar' }));
    await screen.findByText('Erro ao guardar voucher.');
    html += container.innerHTML;
    expect(html).not.toMatch(HEX);
    expect(html).not.toMatch(NOMEADAS);
    expect(html.replace(/text-error ml-0[.]5/g, '').replace(/hover:text-error/g, '')).not.toMatch(/(?:text|bg|border)-error/);
  });
});

/* ───────────────────────── painel em ingles ───────────────────────── */

describe('Vouchers: painel em ingles', () => {
  const DADOS = ['VERAO20', 'ESGOTADO', 'EXPIRADO', 'INATIVO', 'BREVE', 'Kite', 'Mergulho', 'GRANDE'];
  const codigosEn = () => codigosPorOrdem().map(c => c.replace('Copy', '').replace('Copied', ''));
  const dataEn = (d) => new Date(d).toLocaleDateString('en-GB', { timeZone: 'UTC' });

  beforeEach(() => { useUiStore.setState({ lang: 'en' }); });
  afterEach(() => { cleanup(); useUiStore.setState({ lang: 'pt' }); });

  it('a_lista_mostra_rotulos_em_ingles_sem_portugues_nem_chaves_cruas', async () => {
    await montar();
    expect(screen.getAllByRole('columnheader').map(h => h.textContent)).toEqual(['Code', 'Discount', 'Minimum', 'Validity', 'Uses', 'Tours', 'Status', '']);
    const estado = (c) => within(linha(c)).getAllByRole('cell')[6].textContent;
    expect(estado('VERAO20')).toBe('Active');
    expect(estado('ESGOTADO')).toBe('Used up');
    expect(estado('EXPIRADO')).toBe('Expired');
    expect(estado('INATIVO')).toBe('Inactive');
    expect(linha('VERAO20')).toHaveTextContent('1 tour(s)');
    expect(linha('ESGOTADO')).toHaveTextContent('All');
    expect(screen.getByText('Vouchers and promotions')).toBeInTheDocument();
    expect(portuguesNoEcra(DADOS)).toEqual([]);
    expect(chavesCruas(['vouchersPage'])).toEqual([]);
  });

  it('o_filtro_por_estado_usa_o_valor_gravado_e_nao_o_rotulo', async () => {
    await montar();
    fireEvent.click(chip('Used up'));
    expect(codigosEn()).toEqual(['ESGOTADO']);
    fireEvent.click(chip('Active'));
    expect(codigosEn()).toEqual(['BREVE', 'VERAO20']);
  });

  it('valores_e_datas_seguem_a_lingua_en_com_separador_de_milhares_e_pt_como_sempre', async () => {
    const extra = { id: 'v9', code: 'GRANDE', type: 'fixed', value: 1234, min_amount: 2500, expires_at: dia(60), max_uses: 0, uses_count: 0, unit_ids: [], active: true, created_at: '2026-11-09T10:00:00Z' };
    listVouchers.mockResolvedValue([...VOUCHERS, extra]);
    await montar('GRANDE');
    expect(linha('GRANDE')).toHaveTextContent('€1,234');
    expect(linha('GRANDE')).toHaveTextContent('€2,500');
    expect(linha('GRANDE')).toHaveTextContent(dataEn(dia(60)));
    cleanup();
    useUiStore.setState({ lang: 'pt' });
    await montar('GRANDE');
    expect(linha('GRANDE')).toHaveTextContent('€1234');
    expect(linha('GRANDE')).toHaveTextContent('€2500');
    expect(linha('GRANDE')).toHaveTextContent(dataPt(dia(60)));
  });

  it('criar_um_voucher_em_ingles_grava_o_tipo_gravado_e_nao_o_rotulo', async () => {
    createVoucher.mockImplementation(async (p) => ({ id: 'novo', created_at: '2026-11-20T10:00:00Z', uses_count: 0, ...p }));
    await montar();
    fireEvent.click(screen.getAllByText('New voucher').find(e => e.closest('button')).closest('button'));
    const dlg = within(screen.getByRole('dialog'));
    fireEvent.change(dlg.getByLabelText('Code'), { target: { value: 'ingles1' } });
    const tipo = dlg.getByLabelText('Discount type');
    const fixo = dlg.getByRole('option', { name: 'Fixed amount (€)' });
    fireEvent.change(tipo, { target: { value: fixo.value } });
    fireEvent.change(dlg.getByLabelText('Discount (€)'), { target: { value: '15' } });
    expect(portuguesNoEcra(DADOS, screen.getByRole('dialog'))).toEqual([]);
    fireEvent.click(dlg.getByRole('button', { name: 'Create voucher' }));
    await waitFor(() => expect(createVoucher).toHaveBeenCalledWith(expect.objectContaining({ code: 'INGLES1', type: 'fixed', value: 15, active: true })));
  });

  it('erros_de_validacao_e_a_confirmacao_de_eliminar_aparecem_em_ingles', async () => {
    const confirma = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await montar();
    fireEvent.click(screen.getByRole('button', { name: 'Delete VERAO20' }));
    expect(confirma).toHaveBeenCalledWith('Delete this voucher?');
    fireEvent.click(screen.getAllByText('New voucher').find(e => e.closest('button')).closest('button'));
    const dlg = within(screen.getByRole('dialog'));
    fireEvent.change(dlg.getByLabelText('Code'), { target: { value: '   ' } });
    fireEvent.submit(dlg.getByLabelText('Code').closest('form'));
    expect(await screen.findByText('The code is required.')).toBeInTheDocument();
  });

  it('activar_desactivar_grava_o_campo_active_e_nao_um_texto', async () => {
    updateVoucher.mockImplementation(async (id, p) => ({ ...VOUCHERS.find(v => v.id === id), ...p }));
    await montar();
    fireEvent.click(screen.getByRole('button', { name: 'Deactivate VERAO20' }));
    await waitFor(() => expect(updateVoucher).toHaveBeenCalledWith('v1', { active: false }));
    expect(screen.getByRole('button', { name: 'Activate INATIVO' })).toBeInTheDocument();
  });

  it('as_mensagens_para_o_cliente_ficam_iguais_com_o_painel_em_ingles_e_em_portugues', async () => {
    const enviadas = async () => {
      aberta.mockClear();
      await montar();
      fireEvent.click(within(linha('VERAO20')).getByRole('button', { name: /^(Share|Partilhar) VERAO20$/ }));
      const dlg = within(screen.getByRole('dialog'));
      const enviar = dlg.getAllByRole('button', { name: /^(Send|Enviar)$/ });
      enviar.forEach(b => fireEvent.click(b));
      const emails = dlg.getAllByRole('button', { name: /^Email (PT|EN)$/ });
      emails.forEach(b => fireEvent.click(b));
      return aberta.mock.calls.map(c => c[0]);
    };
    const emIngles = await enviadas();
    cleanup();
    useUiStore.setState({ lang: 'pt' });
    const emPortugues = await enviadas();
    expect(emIngles).toHaveLength(4);
    expect(emIngles).toEqual(emPortugues);
    expect(decodeURIComponent(emIngles[0])).toContain('Use o código *VERAO20* para obter 20% de desconto na sua próxima reserva.');
    expect(decodeURIComponent(emIngles[1])).toContain('Use code *VERAO20* to get 20% off your next booking.');
    expect(decodeURIComponent(emIngles[2])).toContain('subject=Voucher especial para si');
    expect(decodeURIComponent(emIngles[3])).toContain('subject=Special voucher for you');
  });

  it('o_modal_de_partilha_tem_rotulos_ingleses', async () => {
    await montar();
    fireEvent.click(within(linha('VERAO20')).getByRole('button', { name: 'Share VERAO20' }));
    const dlg = screen.getByRole('dialog');
    expect(dlg).toHaveTextContent('Share — VERAO20');
    expect(dlg).toHaveTextContent('20% off');
    expect(within(dlg).getAllByRole('button', { name: 'Close' }).length).toBeGreaterThan(0);
    expect(portuguesNoEcra(DADOS, dlg)).toEqual([]);
  });
});

/* ───────────────────────── estilo Mare ───────────────────────── */

describe('Vouchers: estilo Mare', () => {
  const eMare = (el) => {
    expect(el).not.toBeNull();
    expect(el.className).toContain('bg-white');
    expect(el.className).toContain('border-mare-card');
    expect(el.className).toContain('rounded-[18px]');
  };
  const CODIGO_LONGO = 'PROMO' + 'ABCDEFGH'.repeat(4) + 'XYZ';

  it('mostra_o_eyebrow_da_area_Crescimento', async () => {
    await montar();
    expect(document.querySelector('[data-eyebrow]')).toHaveTextContent('Crescimento');
  });

  it('os_totais_sao_MareStat_com_os_mesmos_valores', async () => {
    await montar();
    for (const [rotulo, valor] of [['Total vouchers', '5'], ['Activos', '2'], ['Expirados', '1'], ['Total utilizações', '8']]) {
      const artigo = screen.getAllByText(rotulo).find(e => e.tagName === 'P').closest('article');
      expect(artigo).not.toBeNull();
      expect(artigo.className).toContain('border-mare-card');
      expect(artigo.querySelector('p.font-display')).toHaveTextContent(valor);
    }
  });

  it('a_lista_esta_num_cartao_Mare_e_os_vazios_tambem', async () => {
    await montar();
    eMare(screen.getByRole('table').closest('section'));
    cleanup();
    listVouchers.mockResolvedValue([]);
    render(<Vouchers />);
    eMare((await screen.findByText('Sem vouchers')).closest('section'));
  });

  it('o_estado_e_Badge_com_texto_ao_lado', async () => {
    await montar();
    const sel = within(within(linha('VERAO20')).getAllByRole('cell')[6]).getByText('Activo');
    expect(sel.className).toContain('inline-flex');
    expect(sel.className).toContain('var(--success)');
  });

  it('o_codigo_longo_e_mono_e_quebra_dentro_da_caixa', async () => {
    listVouchers.mockResolvedValue([{ ...VOUCHERS[0], id: 'vl', code: CODIGO_LONGO }]);
    await montar(CODIGO_LONGO);
    const cod = screen.getByText(CODIGO_LONGO, { selector: 'span' });
    expect(cod.className).toContain('font-mono');
    expect(cod.className).toContain('tabular-nums');
    expect(cod.className).toContain('break-all');
    expect(cod.parentElement.className).toContain('flex-wrap');
    fireEvent.click(screen.getByRole('button', { name: `Partilhar ${CODIGO_LONGO}` }));
    const dlg = within(screen.getByRole('dialog'));
    const noModal = dlg.getAllByText(CODIGO_LONGO).find(e => e.tagName === 'P');
    expect(noModal.className).toContain('font-mono');
    expect(noModal.className).toContain('break-all');
  });

  it('desconto_validade_e_usos_usam_figuras_mono', async () => {
    await montar();
    const celulas = within(linha('VERAO20')).getAllByRole('cell');
    expect(within(celulas[1]).getByText('20%').className).toContain('font-mono');
    expect(within(celulas[4]).getByText('3/10').className).toContain('tabular-nums');
    expect(celulas[3].querySelector('div').className).toContain('tabular-nums');
  });

  it('os_botoes_de_icone_tem_44px_e_o_eliminar_mantem_o_realce_vermelho', async () => {
    await montar();
    for (const n of ['Partilhar VERAO20', 'Editar VERAO20', 'Desactivar VERAO20', 'Eliminar VERAO20']) {
      const b = screen.getByRole('button', { name: n });
      expect(b.className).toContain('min-h-11');
      expect(b.className).toContain('focus-visible:ring-sand-500');
    }
    expect(screen.getByRole('button', { name: 'Eliminar VERAO20' }).className.split(/\s+/)).toContain('text-[var(--error)]');
    expect(screen.getByRole('button', { name: 'Editar VERAO20' }).className).toContain('hover:text-ocean-700');
    expect(screen.getByRole('button', { name: 'Eliminar VERAO20' }).title).toBe('Eliminar');
  });

  it('o_botao_copiar_tem_alvo_de_toque_e_foco_visivel', async () => {
    await montar();
    const b = within(linha('VERAO20')).getByRole('button', { name: /Copiar/ });
    expect(b.className).toContain('min-h-11');
    expect(b.className).toContain('focus-visible:ring-sand-500');
  });

  it('os_botoes_Enviar_do_WhatsApp_e_o_Gerar_tem_44px_no_telemovel_e_anel_de_foco', async () => {
    await montar();
    fireEvent.click(within(linha('VERAO20')).getByTitle('Partilhar'));
    const enviar = within(screen.getByRole('dialog')).getAllByRole('button', { name: /Enviar/ });
    expect(enviar).toHaveLength(2);
    for (const b of enviar) {
      expect(b.className).toContain('min-h-11');
      expect(b.className).toContain('md:min-h-0');
      expect(b.className).toContain('focus-visible:ring-sand-500');
    }
    cleanup();
    await montar();
    fireEvent.click(novoVoucher());
    expect(screen.getByRole('button', { name: 'Gerar' }).className).toContain('min-h-11');
  });
});

/* Verificacao do Menu digital (2026-12-18): os pratos e menus do restaurante sao "units", mas
   um voucher nao se restringe a um prato; e a ligacao por omissao e a da app, nao a do site. */
describe('Vouchers: restaurante', () => {
  it('a lista de servicos do voucher nao mostra pratos nem menus de degustacao', async () => {
    listUnits.mockResolvedValue([
      { id: 'm1', name: 'Mesa 1', unit_type: 'table' },
      { id: 'p1', name: 'Cachupa', unit_type: 'menu_item' },
      { id: 't1', name: 'Menu do Chef', unit_type: 'tasting_menu' },
    ]);
    await montar();
    fireEvent.click(novoVoucher());
    const dlg = screen.getByRole('dialog');
    expect(within(dlg).getByText('Mesa 1')).toBeInTheDocument();
    expect(within(dlg).queryByText('Cachupa')).toBeNull();
    expect(within(dlg).queryByText('Menu do Chef')).toBeNull();
  });

  it('sem ligacao do servidor a ligacao por omissao e a da app, nunca saldesk.cv/book', async () => {
    getBookingLink.mockRejectedValue(new Error('x'));
    await montar();
    fireEvent.click(within(linha('ESGOTADO')).getByTitle('Partilhar'));
    fireEvent.click(within(screen.getByRole('dialog')).getAllByRole('button', { name: /Enviar/ })[0]);
    const url = decodeURIComponent(aberta.mock.calls.at(-1)[0]);
    expect(url).not.toContain('https://saldesk.cv/book/');
    expect(url).toContain(`${window.location.origin}/book/sal`);
  });
});
