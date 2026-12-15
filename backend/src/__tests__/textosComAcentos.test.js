/* O painel em portugues mostra o texto do proprio servidor (mensagemErro) e os emails levam-no
   tal como esta: nenhum erro, mensagem, assunto ou corpo pode ir sem acentos. */
const fs = require('fs');
const path = require('path');

const SEM_ACENTO = /(?<![A-Za-zÀ-ú_{$])(nao|Nao|ja|Ja|sao|obrigatori[oa]s?|invalid[oa]s?|Invalid[oa]s?|possivel|disponivel|indisponivel|codigo|Codigo|sessao|Sessao|subscricao|Subscricao|preco|Preco|comissao|Comissao|comissoes|Comissoes|configuracao|Configuracao|notificacao|Notificacao|periodo|maximo|Maximo|minimo|numero|historico|Historico|servico|servicos|avaliacao|Ola|mes|gratis|Proxima|cobranca|ferias|Ferias|Definicoes|Facturacao)(?![A-Za-zÀ-ú_}=])/;
const CAMPO = /\b(?:error|message|subject|text|title|content)\s*:\s*(['"`])((?:\\.|(?!\1).)*)\1/g;

function ficheiros(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === '__tests__' ? [] : ficheiros(p);
    return p.endsWith('.js') ? [p] : [];
  });
}

it('erros, mensagens e emails do servidor levam acentos', () => {
  const maus = [];
  ficheiros(path.join(__dirname, '..')).forEach((p) => {
    fs.readFileSync(p, 'utf8').split('\n').forEach((linha, i) => {
      if (/^\s*(\*|\/\/|\/\*)/.test(linha)) return;
      for (const m of linha.matchAll(CAMPO)) {
        const texto = m[2].replace(/\\n/g, ' ').replace(/\$\{[^}]*\}/g, ' ');
        if (SEM_ACENTO.test(texto)) maus.push(`${path.basename(p)}:${i + 1} ${texto.slice(0, 80)}`);
      }
    });
  });
  expect(maus).toEqual([]);
});
