/* Bloqueia no servidor o que o painel ja esconde por plano (hooks/usePlan.js no frontend).
   Corre depois de requireOperator: req.operator e a linha completa do operador, com .plan. */
const NIVEL_PLANO = { starter: 1, pro: 2, business: 3 };

function requirePlano(minimo) {
  const exigido = NIVEL_PLANO[minimo] || 99;
  return function verificarPlano(req, res, next) {
    const nivel = NIVEL_PLANO[req.operator?.plan] || 0;
    if (nivel < exigido) {
      return res.status(403).json({
        error: 'Esta funcionalidade não está incluída no plano actual.',
        code: 'PLAN_REQUIRED',
      });
    }
    next();
  };
}

module.exports = requirePlano;
module.exports.NIVEL_PLANO = NIVEL_PLANO;
