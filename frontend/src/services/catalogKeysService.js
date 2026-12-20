import api from './api';

/* Chave da API de catalogo (pagina Integracoes). A chave em claro so vem em criarChave. */
export const obterChave = () => api.get('/catalog-keys').then((r) => r.data.data);
export const criarChave = () => api.post('/catalog-keys').then((r) => r.data.data);
export const apagarChave = () => api.delete('/catalog-keys').then((r) => r.data.data);
