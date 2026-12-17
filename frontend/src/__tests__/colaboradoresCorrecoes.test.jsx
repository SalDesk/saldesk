/* Correccoes do bloco Colaboradores: falhas visiveis, valores que se perdiam e portal do colaborador. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import Staff from '../pages/Staff';
import StaffDetail from '../pages/StaffDetail';
import StaffPortal from '../pages/StaffPortal';
import RH from '../pages/RH';
import StaffForm from '../pages/staff/StaffForm';
import SellerCard from '../pages/staff/SellerCard';
import KanbanBoard from '../pages/staff/KanbanBoard';
import ChecklistTab from '../pages/staff/ChecklistTab';
import ChatTab from '../pages/staff/ChatTab';
import StaffChat from '../components/shared/StaffChat';
import useAuthStore from '../store/authStore';
import useToastStore from '../store/toastStore';
import useUiStore from '../store/uiStore';
import api from '../services/api';
import * as staffApi from '../services/staffService';
import * as tarefas from '../services/assignmentService';
import * as mensagens from '../services/messageService';
import { FUTURE, COLABORADORES, ATRIBUICOES, GRUPOS, dia, meta } from './helpers/staffFixtures';

vi.mock('socket.io-client', () => ({ io: vi.fn(() => ({ on: vi.fn(), emit: vi.fn(), disconnect: vi.fn() })) }));
vi.mock('../services/api', () => ({ default: { get: vi.fn(), put: vi.fn(), post: vi.fn() } }));
vi.mock('../services/staffService', () => Object.fromEntries([
  'listStaff', 'getStaff', 'createStaff', 'updateStaff', 'deleteStaff', 'createStaffAccount', 'getMyProfile', 'updateMyProfile',
  'getAvailability', 'setAvailability', 'listLeave', 'createLeave', 'updateLeaveStatus', 'getLeaveBalance', 'setLeaveBalance',
  'listDocuments', 'createDocument', 'deleteDocument', 'listCertifications', 'createCertification', 'deleteCertification', 'getHrOverview',
].map((n) => [n, vi.fn()])));
vi.mock('../services/sellerService', () => ({ listSellerCommissions: vi.fn(() => Promise.resolve([])), markCommissionPaid: vi.fn() }));
vi.mock('../services/assignmentService', () => ({
  listAssignments: vi.fn(), startAssignment: vi.fn(), completeAssignment: vi.fn(), cancelAssignment: vi.fn(), createAssignment: vi.fn(),
}));
vi.mock('../services/reservationsService', () => ({ listReservations: vi.fn(() => Promise.resolve([])) }));
vi.mock('../services/messageService', () => ({
  listMessages: vi.fn(), sendMessage: vi.fn(), getUnreadCount: vi.fn(() => Promise.resolve(0)), listGroups: vi.fn(), createGroup: vi.fn(),
}));
vi.mock('../services/unitsService', () => ({ listUnits: vi.fn(() => Promise.resolve([])) }));
vi.mock('../services/expensesService', () => ({ getSalaryConfig: vi.fn(() => Promise.resolve({})), getSalaryPayments: vi.fn(() => Promise.resolve([])) }));
vi.mock('../services/uploadService', () => ({ uploadDocument: vi.fn(), validateDocumentFile: vi.fn(() => null) }));
vi.mock('../services/authService', () => ({ forgotPassword: vi.fn() }));
vi.mock('../services/messagingService', () => ({ sendReservationMessage: vi.fn(), markMessageOpened: vi.fn() }));

const erroServidor = (error, code, status = 409) => Object.assign(new Error('http'), { response: { status, data: { error, code } } });
const toasts = () => useToastStore.getState().toasts.map((t) => `${t.type}:${t.message}`);
const rotas = (caminho, rota, el) => render(
  <MemoryRouter future={FUTURE} initialEntries={[caminho]}><Routes><Route path={rota} element={el} /><Route path="*" element={<p>OUTRA</p>} /></Routes></MemoryRouter>,
);

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
  useUiStore.setState({ lang: 'pt' });
  useToastStore.setState({ toasts: [] });
  useAuthStore.setState({
    token: 'tok', operator: { id: 'op1', operator_type: 'activity', plan: 'business' },
    user: { email: 'rui@x.cv', user_metadata: { staff_id: 's1', name: 'Rui Lopes' } },
  });
  Object.values(staffApi).forEach((f) => f.mockReset?.());
  Object.values(tarefas).forEach((f) => f.mockReset?.());
  staffApi.listStaff.mockResolvedValue(COLABORADORES);
  staffApi.getStaff.mockResolvedValue(COLABORADORES[0]);
  staffApi.listLeave.mockResolvedValue([]);
  staffApi.getLeaveBalance.mockResolvedValue({ entitled_days: 22, used_days: 0, remaining_days: 22 });
  staffApi.listDocuments.mockResolvedValue([]);
  staffApi.listCertifications.mockResolvedValue([]);
  staffApi.getAvailability.mockResolvedValue([]);
  staffApi.getMyProfile.mockResolvedValue({ id: 's1', operator_id: 'op1' });
  tarefas.listAssignments.mockResolvedValue(ATRIBUICOES);
  mensagens.listGroups.mockReset().mockResolvedValue(GRUPOS);
  mensagens.listMessages.mockReset().mockResolvedValue({ data: [] });
  mensagens.sendMessage.mockReset();
  api.get.mockReset().mockResolvedValue({ data: { data: [] } });
  api.put.mockReset().mockResolvedValue({ data: {} });
});
afterEach(cleanup);

describe('Lista de colaboradores', () => {
  const montar = () => render(<MemoryRouter future={FUTURE}><Staff /></MemoryRouter>);

  it('falha_ao_carregar_nao_parece_uma_equipa_vazia_e_da_para_tentar_de_novo', async () => {
    staffApi.listStaff.mockRejectedValueOnce(new Error('x'));
    montar();
    expect(await screen.findByText('Não foi possível carregar os colaboradores')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByText('Rui Lopes')).toBeInTheDocument();
  });

  it('eliminar_recusado_mostra_o_motivo_do_servidor', async () => {
    staffApi.deleteStaff.mockRejectedValue(erroServidor('Tem trabalhos registados', 'STAFF_HAS_HISTORY'));
    montar();
    const cartao = (await screen.findAllByText('Rui Lopes', { selector: 'p' }))[0].closest('div.flex-col');
    fireEvent.click(within(cartao).getByRole('button', { name: /Eliminar/ }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Eliminar' }));
    await waitFor(() => expect(toasts()).toContain('error:Tem trabalhos registados'));
    expect(screen.getAllByText('Rui Lopes').length).toBeGreaterThan(0);
  });

  it('pesquisa_sem_resultados_diz_que_nao_ha', async () => {
    staffApi.listStaff.mockResolvedValue([...COLABORADORES, { id: 's4', name: 'Leo', role: 'Guia', status: 'active' }]);
    montar();
    await screen.findByText('Leo');
    fireEvent.change(screen.getByRole('textbox', { name: /Pesquisar/ }), { target: { value: 'zzz' } });
    expect(screen.getByText('Sem resultados')).toBeInTheDocument();
  });

  it('no_starter_os_inactivos_nao_ocupam_lugar_como_no_servidor', async () => {
    useAuthStore.setState({ operator: { id: 'op1', operator_type: 'activity', plan: 'starter' } });
    staffApi.listStaff.mockResolvedValue([COLABORADORES[0], COLABORADORES[1]]); /* 1 activo + 1 inactivo */
    montar();
    await screen.findByText('Rui Lopes');
    expect(screen.queryByText(/Atingiu o limite/)).toBeNull();
  });

  it('conta_criada_com_o_email_por_enviar_avisa', async () => {
    staffApi.createStaffAccount.mockResolvedValue({ user_id: 'u3', email_sent: false });
    montar();
    fireEvent.click(await screen.findByRole('button', { name: /Criar conta/ })); /* so a Vera tem email sem conta */
    await waitFor(() => expect(toasts()[0]).toMatch(/^error:.*Esqueci/));
  });
});

describe('Formulário', () => {
  const montar = (props = {}) => {
    const onSave = vi.fn();
    const r = render(<StaffForm roles={['Guia', 'Vendedor de Praia']} onSave={onSave} onCancel={() => {}} {...props} />);
    return { onSave, ...r, submeter: () => fireEvent.submit(r.container.querySelector('form')) };
  };

  it('comissao_zero_mostra_se_e_mantem_se', () => {
    const { onSave, submeter } = montar({ member: { ...COLABORADORES[2], commission_pct: 0 } });
    expect(screen.getByLabelText('Comissão (%)')).toHaveValue(0);
    submeter();
    expect(onSave.mock.calls[0][0].commission_pct).toBe(0);
  });

  it('competencia_escrita_sem_Enter_nao_se_perde', () => {
    const { onSave, submeter } = montar({ member: { ...COLABORADORES[0], skills: ['PADI'] } });
    fireEvent.change(screen.getByPlaceholderText('Escrever competência + Enter'), { target: { value: ' Kitesurf ' } });
    submeter();
    expect(onSave.mock.calls[0][0].skills).toEqual(['PADI', 'Kitesurf']);
  });

  it('criar_acesso_sem_email_avisa_e_nao_envia', () => {
    const { onSave, submeter } = montar();
    fireEvent.change(screen.getByPlaceholderText('Nome e apelido'), { target: { value: 'Novo' } });
    fireEvent.click(screen.getByRole('switch'));
    submeter();
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('email');
  });

  it('foto_acima_de_2_MB_ou_que_nao_e_imagem_e_recusada_ao_escolher', async () => {
    const { container } = montar();
    const grande = new File(['x'], 'f.png', { type: 'image/png' });
    Object.defineProperty(grande, 'size', { value: 3 * 1024 * 1024 });
    for (const f of [grande, new File(['x'], 'f.pdf', { type: 'application/pdf' })]) {
      fireEvent.change(container.querySelector('input[type="file"]'), { target: { files: [f] } });
      expect(await screen.findByRole('alert')).toHaveTextContent('2 MB');
    }
    expect(container.querySelector('img')).toBeNull();
  });

  it('o_email_de_quem_ja_tem_conta_fica_bloqueado', () => {
    montar({ member: COLABORADORES[0] });
    expect(screen.getByLabelText('Email')).toBeDisabled();
  });
});

describe('Vendedor e tarefas', () => {
  it('sem_comissao_definida_nao_inventa_10_por_cento', async () => {
    render(<SellerCard seller={{ ...COLABORADORES[2], commission_pct: null }} />);
    expect(await screen.findByText('Sem comissão definida')).toBeInTheDocument();
    cleanup();
    render(<SellerCard seller={{ ...COLABORADORES[2], commission_pct: 0 }} />);
    expect(await screen.findByText('0% comissão')).toBeInTheDocument();
  });

  it('tarefa_com_prazo_de_hoje_ainda_nao_esta_atrasada', async () => {
    tarefas.listAssignments.mockResolvedValue([{ id: 'h', status: 'pending', notes_manager: meta({ title: 'Hoje', due: dia(0) }) }]);
    render(<KanbanBoard staffList={COLABORADORES} />);
    await screen.findByText('Hoje');
    expect(screen.queryByText('Atrasada')).toBeNull();
  });

  it('falha_ao_carregar_as_tarefas_avisa', async () => {
    tarefas.listAssignments.mockRejectedValue(new Error('x'));
    render(<KanbanBoard staffList={COLABORADORES} />);
    await waitFor(() => expect(toasts()).toContain('error:Não foi possível carregar as tarefas'));
  });

  it('retirar_uma_tarefa_da_checklist_nao_desloca_os_vistos', () => {
    const hoje = dia(0);
    localStorage.setItem('saldesk_checklist_v1', JSON.stringify({ tasks: ['A', 'B', 'C'], completions: { [hoje]: { 0: { at: new Date().toISOString() }, 2: { at: new Date().toISOString() } } } }));
    render(<ChecklistTab />);
    fireEvent.click(screen.getByRole('button', { name: /Configurar/i }));
    fireEvent.click(screen.getByRole('button', { name: /Remover.*A$/ }));
    expect(screen.getAllByRole('checkbox').map((c) => c.checked)).toEqual([false, true]);
  });
});

describe('Ficha e RH', () => {
  const montar = () => rotas('/colaboradores/s1', '/colaboradores/:staffId', <StaffDetail />);

  it('colaborador_que_nao_existe_diz_isso_em_vez_de_separadores_com_erros', async () => {
    staffApi.getStaff.mockRejectedValue(erroServidor('Não encontrado', 'NOT_FOUND', 404));
    montar();
    expect(await screen.findByText('Colaborador não encontrado')).toBeInTheDocument();
    expect(screen.queryByRole('tab')).toBeNull();
  });

  it('ferias_aprovadas_podem_ser_anuladas_depois_de_confirmar', async () => {
    staffApi.listLeave.mockResolvedValue([{ id: 'l1', type: 'vacation', status: 'approved', start_date: '2099-01-01', end_date: '2099-01-03' }]);
    staffApi.updateLeaveStatus.mockResolvedValue({});
    montar();
    fireEvent.click(await screen.findByRole('button', { name: 'Anular ausência' }));
    expect(staffApi.updateLeaveStatus).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Anular ausência' }));
    await waitFor(() => expect(staffApi.updateLeaveStatus).toHaveBeenCalledWith('s1', 'l1', 'rejected'));
    await waitFor(() => expect(toasts()).toContain('success:Ausência anulada'));
  });

  it('certificacao_com_ficheiro_abre_o_ficheiro_e_eliminar_pede_confirmacao', async () => {
    staffApi.listCertifications.mockResolvedValue([{ id: 'c1', name: 'PADI', file_url: 'https://x.test/p.pdf' }]);
    montar();
    fireEvent.click(await screen.findByRole('tab', { name: 'Certificações' }));
    expect(await screen.findByRole('link', { name: /PADI/ })).toHaveAttribute('href', 'https://x.test/p.pdf');
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar certificação - PADI' }));
    expect(staffApi.deleteCertification).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Eliminar' }));
    await waitFor(() => expect(staffApi.deleteCertification).toHaveBeenCalledWith('s1', 'c1'));
  });

  it('RH_mostra_o_motivo_do_servidor_ao_falhar', async () => {
    staffApi.getHrOverview.mockResolvedValue({ staff: [], expiring: [], pending_leave: [{ id: 'l1', staff_id: 's1', type: 'vacation', start_date: '2099-01-01', end_date: '2099-01-02', staff: { name: 'Rui Lopes' } }] });
    staffApi.updateLeaveStatus.mockRejectedValue(erroServidor('Motivo do servidor', 'X'));
    render(<MemoryRouter future={FUTURE}><RH /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: /Aprovar/ }));
    await waitFor(() => expect(toasts()).toContain('error:Motivo do servidor'));
  });
});

describe('Portal do colaborador', () => {
  const montar = (caminho) => rotas(caminho, '/staff/*', <StaffPortal />);
  const trabalho = (x) => ({ id: 'j1', status: 'pending', reservation_id: 'r1', reservations: { check_in: '2099-12-01', customer_name: 'Maria', status: 'pending', units: { name: 'Buggy' } }, ...x });

  it('a_tarefa_do_quadro_le_se_como_tarefa_e_nao_como_codigo', async () => {
    const nota = meta({ title: 'Levar coletes', desc: 'Dois por pessoa', priority: 'high', due: '2099-12-01', checklist: ['Agua'] });
    api.get.mockResolvedValue({ data: { data: [trabalho({ notes_manager: nota })] } });
    const { container } = montar('/staff/jobs/j1');
    expect(await screen.findByText('Levar coletes')).toBeInTheDocument();
    ['Dois por pessoa', 'Agua'].forEach((x) => expect(screen.getByText(x)).toBeInTheDocument());
    expect(container.textContent).not.toContain('{"');
  });

  it('falha_ao_mudar_o_estado_mostra_o_motivo_e_fica_no_trabalho', async () => {
    api.get.mockResolvedValue({ data: { data: [trabalho()] } });
    api.put.mockRejectedValue(erroServidor('O estado mudou entretanto', 'STATUS_CHANGED'));
    montar('/staff/jobs/j1');
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar trabalho' }));
    await waitFor(() => expect(toasts()).toContain('error:O estado mudou entretanto'));
    expect(screen.getByRole('button', { name: 'Confirmar trabalho' })).toBeInTheDocument();
  });

  it('depois_de_confirmar_a_lista_volta_a_ser_pedida', async () => {
    let estado = 'pending';
    api.get.mockImplementation(() => Promise.resolve({ data: { data: [trabalho({ status: estado })] } }));
    api.put.mockImplementation(() => { estado = 'confirmed'; return Promise.resolve({ data: {} }); });
    montar('/staff/jobs/j1');
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar trabalho' }));
    expect(await screen.findByText('Próximos trabalhos')).toBeInTheDocument();
    expect(await screen.findByText('Confirmado')).toBeInTheDocument();
  });

  it('falha_ao_carregar_os_trabalhos_avisa_em_vez_de_dizer_que_nao_ha', async () => {
    api.get.mockRejectedValueOnce(new Error('x'));
    montar('/staff/jobs');
    expect(await screen.findByText('Não foi possível carregar os trabalhos')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    await waitFor(() => expect(screen.queryByText('Não foi possível carregar os trabalhos')).toBeNull());
  });

  it('a_disponibilidade_mostra_os_dias_ja_gravados_e_mantem_os_depois_de_guardar', async () => {
    const hoje = dia(0);
    staffApi.getAvailability.mockResolvedValue([{ date: hoje, is_available: false, on_leave: false }]);
    staffApi.setAvailability.mockResolvedValue([]);
    montar('/staff/disponibilidade');
    const botao = () => screen.getByRole('button', { name: String(Number(hoje.slice(8))) });
    await waitFor(() => expect(botao()).toHaveAttribute('aria-pressed', 'true'));
    fireEvent.click(botao());
    expect(botao()).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(staffApi.setAvailability).toHaveBeenCalledWith('s1', { dates: [{ date: hoje, is_available: true }] }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Guardar' })).toBeDisabled());
    expect(botao()).toHaveAttribute('aria-pressed', 'false');
  });

  it('um_dia_de_ferias_aprovadas_nao_se_muda_no_calendario', async () => {
    const hoje = dia(0);
    staffApi.getAvailability.mockResolvedValue([{ date: hoje, is_available: false, on_leave: true }]);
    montar('/staff/disponibilidade');
    await waitFor(() => expect(screen.getByRole('button', { name: String(Number(hoje.slice(8))) })).toBeDisabled());
  });
});

describe('Chat da equipa', () => {
  it('operador_mensagem_que_falha_fica_escrita_e_avisa', async () => {
    mensagens.sendMessage.mockRejectedValue(new Error('x'));
    render(<ChatTab staffList={COLABORADORES} />);
    fireEvent.click(await screen.findByText('Equipa Campo'));
    const campo = await screen.findByRole('textbox');
    fireEvent.change(campo, { target: { value: 'Ola' } });
    fireEvent.submit(campo.closest('form'));
    await waitFor(() => expect(toasts()).toContain('error:Não foi possível enviar a mensagem'));
    expect(campo).toHaveValue('Ola');
  });

  it('colaborador_falha_ao_abrir_a_conversa_avisa', async () => {
    mensagens.listMessages.mockRejectedValue(new Error('x'));
    render(<StaffChat staffId="s1" />);
    fireEvent.click(await screen.findByText('Equipa Campo'));
    await waitFor(() => expect(toasts()).toContain('error:Não foi possível carregar as mensagens'));
  });
});
