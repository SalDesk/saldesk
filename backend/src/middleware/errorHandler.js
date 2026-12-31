const { addLog } = require('../services/logStore');

/* Erros da base de dados que sao do pedido, e nao falhas do servidor: um valor que nao serve para a coluna
   (id, data ou numero mal escritos, ou fora da lista de valores aceites) ou um registo que nao existe / e de outro operador. */
const VALOR_INVALIDO = ['22P02', '22007', '22008', '22003', '23514'];

function erroDoPedido(err) {
  if (err.status) return null;
  if (VALOR_INVALIDO.includes(err.code)) return { status: 400, corpo: { error: 'Valor inválido.', code: 'INVALID_VALUE' } };
  if (err.code === 'PGRST116' && /\b0 rows\b/.test(err.details || '')) {
    return { status: 404, corpo: { error: 'Não encontrado.', code: 'NOT_FOUND' } };
  }
  return null;
}

function errorHandler(err, req, res, next) {
  const doPedido = erroDoPedido(err);
  if (doPedido) return res.status(doPedido.status).json(doPedido.corpo);

  const status  = err.status || 500;
  const message = err.message || 'Erro interno do servidor';

  if (status >= 500) {
    addLog({
      level:    'error',
      endpoint: `${req.method} ${req.path}`,
      message,
      code:     status,
      ip:       req.ip || '',
    });
  }

  console.error(`[ERRO] ${message}`, err.stack);
  /* Numa falha do servidor o detalhe fica so no registo: pode trazer nomes de tabelas e colunas */
  if (status >= 500) return res.status(status).json({ error: 'Ocorreu um erro. Tente de novo.', code: 'INTERNAL_ERROR' });
  return res.status(status).json({ error: message, code: err.code || 'INTERNAL_ERROR' });
}

module.exports = errorHandler;
