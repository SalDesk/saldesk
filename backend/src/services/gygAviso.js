/* Aviso de vagas a GetYourGuide: qualquer canal que mude os lugares de uma actividade chama
   avisarGyg(unitId) depois de gravar. O envio le as vagas da BD na altura, por isso um aviso a mais
   nunca faz mal; um a menos deixa a GYG a vender lugares ja vendidos.
   - Os pedidos da mesma actividade em 10 s dao um so envio, no fim dessa janela.
   - Se falhar, tenta mais uma vez 60 s depois; um pedido novo entretanto troca essa tentativa por uma
     janela normal.
   - Um pedido feito com um envio a decorrer da outro envio a seguir, nunca dois ao mesmo tempo: o
     ultimo a chegar a GYG tem de levar o ultimo estado. */
const JANELA_MS = 10 * 1000;
const NOVA_TENTATIVA_MS = 60 * 1000;

// unitId -> { fase: 'janela' | 'envio' | 'espera', timer, pedidoNovo }. So os avisos por acabar.
const avisos = new Map();

function agendar(unitId, fase, espera) {
  const timer = setTimeout(() => enviar(unitId, fase === 'espera'), espera);
  timer.unref(); // nunca prende o processo
  avisos.set(unitId, { fase, timer });
}

async function enviar(unitId, segundaTentativa) {
  const aviso = { fase: 'envio', pedidoNovo: false };
  avisos.set(unitId, aviso);
  let falhou = false;
  try {
    // Carregado aqui: o controller da GYG carrega este modulo
    const { notifyAvailabilityChanged } = require('../controllers/gygIntegratorController');
    await notifyAvailabilityChanged(unitId);
  } catch (err) {
    falhou = true;
    // So a mensagem: o erro do axios leva as credenciais
    const http = err?.response?.status ? `HTTP ${err.response.status}: ` : '';
    console.error(`[GYG] Aviso de vagas da unidade ${unitId} falhou${segundaTentativa ? ' outra vez' : ''}: ${http}${err?.message}`);
  }
  avisos.delete(unitId);
  if (aviso.pedidoNovo) agendar(unitId, 'janela', JANELA_MS);
  else if (falhou && !segundaTentativa) agendar(unitId, 'espera', NOVA_TENTATIVA_MS);
}

// Volta logo e nunca lanca.
function avisarGyg(unitId) {
  if (!unitId) return;
  const aviso = avisos.get(unitId);
  if (aviso?.fase === 'janela') return;
  if (aviso?.fase === 'envio') {
    aviso.pedidoNovo = true;
    return;
  }
  if (aviso) clearTimeout(aviso.timer); // segunda tentativa a espera
  agendar(unitId, 'janela', JANELA_MS);
}

module.exports = { avisarGyg };
