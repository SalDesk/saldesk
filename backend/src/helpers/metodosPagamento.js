/* Metodos de pagamento online de cada operador (Definicoes > Pagamentos).
   PayPal precisa do Client ID e do Client Secret; Vinti4 (SISP) do POS ID e do codigo de
   autorizacao. Com so uma das partes o pagamento falha, por isso conta como nao configurado.
   Pagar no local esta sempre disponivel. */
const CAMPOS_CREDENCIAIS = 'paypal_client_id_enc, paypal_client_secret_enc, sisp_merchant_id_enc, sisp_api_key_enc';
const COLUNAS = CAMPOS_CREDENCIAIS.split(', ');

function metodosDisponiveis(linha) {
  const l = linha || {};
  return {
    paypal: !!(l.paypal_client_id_enc && l.paypal_client_secret_enc),
    sisp: !!(l.sisp_merchant_id_enc && l.sisp_api_key_enc),
  };
}

function metodoIndisponivel(metodo, metodos) {
  if (metodo === 'paypal') return !metodos.paypal;
  if (metodo === 'sisp') return !metodos.sisp;
  return false;
}

/* Tira as colunas cifradas de um operador antes de o mandar para a pagina publica */
function separarCredenciais(operador) {
  const resto = { ...operador };
  COLUNAS.forEach((c) => { delete resto[c]; });
  return { operador: resto, metodos: metodosDisponiveis(operador) };
}

const RESPOSTA_METODO_INDISPONIVEL = {
  error: 'Este método de pagamento não está disponível. Escolha outro.',
  message_en: 'This payment method is not available. Please choose another one.',
  code: 'PAYMENT_METHOD_UNAVAILABLE',
};

module.exports = { CAMPOS_CREDENCIAIS, metodosDisponiveis, metodoIndisponivel, separarCredenciais, RESPOSTA_METODO_INDISPONIVEL };
