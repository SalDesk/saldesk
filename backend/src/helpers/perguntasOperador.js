/* Perguntas frequentes da pagina publica (operators.custom_faqs): so os quatro textos, aparados e
   com limites. Cada pergunta precisa da resposta na mesma lingua; linhas todas vazias saem. */
const CAMPOS = ['question_pt', 'question_en', 'answer_pt', 'answer_en'];
const MAX_PERGUNTAS = 30;
const MAX_PERGUNTA = 200;
const MAX_RESPOSTA = 2000;

const falha = (error) => ({ ok: false, error });

function validarPerguntas(valor) {
  if (!Array.isArray(valor)) return falha('Perguntas frequentes inválidas.');
  const perguntas = [];
  for (const linha of valor) {
    if (!linha || typeof linha !== 'object' || Array.isArray(linha)) return falha('Perguntas frequentes inválidas.');
    const limpa = {};
    for (const campo of CAMPOS) {
      const v = linha[campo];
      if (v !== undefined && v !== null && typeof v !== 'string') return falha('Perguntas frequentes inválidas.');
      limpa[campo] = (v || '').trim();
    }
    if (CAMPOS.every((c) => !limpa[c])) continue;
    for (const lingua of ['pt', 'en']) {
      const pergunta = limpa[`question_${lingua}`];
      const resposta = limpa[`answer_${lingua}`];
      if (!!pergunta !== !!resposta) {
        return falha('Cada pergunta frequente precisa da pergunta e da resposta na mesma língua.');
      }
      if (pergunta.length > MAX_PERGUNTA || resposta.length > MAX_RESPOSTA) {
        return falha(`Pergunta frequente demasiado longa (até ${MAX_PERGUNTA} letras na pergunta e ${MAX_RESPOSTA} na resposta).`);
      }
    }
    perguntas.push(limpa);
  }
  if (perguntas.length > MAX_PERGUNTAS) return falha(`Pode ter até ${MAX_PERGUNTAS} perguntas frequentes.`);
  return { ok: true, perguntas };
}

module.exports = { validarPerguntas, MAX_PERGUNTAS, MAX_PERGUNTA, MAX_RESPOSTA };
