/* Paginas proprias de um tipo de operador (ex.: /frota so para actividades) nao abrem pelo endereco
   para os outros tipos: voltam ao painel. Os tipos vem do navConfig (a mesma fonte do menu). */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import { tipoPodeAbrir } from '../components/layout/navConfig';
import { TipoGuard } from '../App';
import useAuthStore from '../store/authStore';

const FUTURE = { v7_startTransition: true, v7_relativeSplatPath: true };

function abrir(caminho, tipo) {
  useAuthStore.setState({ token: 'tok', operator: { id: 'op1', operator_type: tipo, onboarding_complete: true } });
  return render(
    <MemoryRouter initialEntries={[caminho]} future={FUTURE}>
      <Routes>
        <Route path="/" element={<TipoGuard><Outlet /></TipoGuard>}>
          <Route index element={<p>Painel</p>} />
          <Route path="frota" element={<p>Frota</p>} />
          <Route path="manutencao" element={<p>Manutencao</p>} />
          <Route path="pedidos" element={<p>Pedidos</p>} />
          <Route path="reservas" element={<p>Reservas</p>} />
          <Route path="colaboradores/:id" element={<p>Colaborador</p>} />
          <Route path="perfil" element={<p>Perfil</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(() => { cleanup(); useAuthStore.setState({ token: null, operator: null }); });

describe('tipoPodeAbrir', () => {
  it('usa os tipos do menu para cada pagina', () => {
    expect(tipoPodeAbrir('/frota', 'activity')).toBe(true);
    expect(tipoPodeAbrir('/frota', 'rentacar')).toBe(false);
    expect(tipoPodeAbrir('/manutencao', 'rentacar')).toBe(true);
    expect(tipoPodeAbrir('/manutencao', 'hotel')).toBe(false);
    expect(tipoPodeAbrir('/pedidos', 'restaurant')).toBe(true);
    expect(tipoPodeAbrir('/menu-digital', 'activity')).toBe(false);
    expect(tipoPodeAbrir('/housekeeping', 'restaurant')).toBe(false);
    expect(tipoPodeAbrir('/ocorrencias', 'rentacar')).toBe(true);
    expect(tipoPodeAbrir('/ocorrencias', 'hotel')).toBe(false);
    expect(tipoPodeAbrir('/pacotes', 'restaurant')).toBe(false);
  });

  it('paginas de todos os tipos, subpaginas e paginas fora do menu abrem sempre', () => {
    for (const tipo of ['activity', 'hotel', 'rentacar', 'restaurant']) {
      expect(tipoPodeAbrir('/reservas', tipo)).toBe(true);
      expect(tipoPodeAbrir('/', tipo)).toBe(true);
      expect(tipoPodeAbrir('/colaboradores/abc', tipo)).toBe(true);
      expect(tipoPodeAbrir('/perfil', tipo)).toBe(true);
    }
  });

  it('subpagina de uma pagina restrita segue a regra da pagina', () => {
    expect(tipoPodeAbrir('/frota/v1', 'hotel')).toBe(false);
    expect(tipoPodeAbrir('/frota/v1', 'activity')).toBe(true);
  });
});

describe('TipoGuard', () => {
  it('rent-a-car que abre /frota pelo endereco volta ao painel', () => {
    abrir('/frota', 'rentacar');
    expect(screen.getByText('Painel')).toBeInTheDocument();
    expect(screen.queryByText('Frota')).not.toBeInTheDocument();
  });

  it('actividade abre /frota', () => {
    abrir('/frota', 'activity');
    expect(screen.getByText('Frota')).toBeInTheDocument();
  });

  it('hotel nao abre /manutencao nem /pedidos', () => {
    abrir('/manutencao', 'hotel');
    expect(screen.getByText('Painel')).toBeInTheDocument();
    cleanup();
    abrir('/pedidos', 'hotel');
    expect(screen.getByText('Painel')).toBeInTheDocument();
  });

  it('paginas de todos os tipos abrem para qualquer tipo', () => {
    abrir('/reservas', 'restaurant');
    expect(screen.getByText('Reservas')).toBeInTheDocument();
    cleanup();
    abrir('/colaboradores/s1', 'hotel');
    expect(screen.getByText('Colaborador')).toBeInTheDocument();
  });
});
