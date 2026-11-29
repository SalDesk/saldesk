/* Scripts que o fundador corre na VPS para o alerta por SMTP: a palavra-passe nunca aparece no ecra
   nem fica repetida no .env; o teste de envio nunca mostra valores do .env. */
const fs = require('fs');
const path = require('path');

const PASTA = path.join(__dirname, '..', '..', 'scripts', 'alertas');
const ler = (f) => fs.readFileSync(path.join(PASTA, f), 'utf8');

describe('scripts/alertas/configurar-smtp.sh', () => {
  const sh = () => ler('configurar-smtp.sh');

  it('pede_a_palavra_passe_sem_eco_e_repoe_o_terminal', () => {
    expect(sh()).toContain('stty -echo');
    expect(sh()).toContain('stty echo');
  });

  it('nunca_escreve_a_palavra_passe_no_ecra', () => {
    /* toda a linha que usa $PASS ou le-a, ou testa-a, ou escreve-a no ficheiro temporario */
    const linhas = sh().split(/\r?\n/).filter((l) => /\$\{?PASS\b/.test(l) && !/^\s*#/.test(l));
    expect(linhas.length).toBeGreaterThan(0);
    linhas.forEach((l) => {
      const permitida = /\[ -z "\$PASS" \]/.test(l) || /case "\$PASS"/.test(l) || />> "\$NOVO"\s*$/.test(l);
      expect({ linha: l, permitida }).toEqual({ linha: l, permitida: true });
    });
    expect(sh()).not.toMatch(/echo[^\n]*\$\{?PASS/);
  });

  it('apaga_as_linhas_ALERT_SMTP_antigas_antes_de_acrescentar', () => {
    const s = sh();
    const apagarUser = s.indexOf("grep -v '^ALERT_SMTP_USER='");
    const apagarPass = s.indexOf("grep -v '^ALERT_SMTP_PASS='");
    const acrescentar = s.indexOf('printf "ALERT_SMTP_PASS=');
    expect(apagarUser).toBeGreaterThanOrEqual(0);
    expect(apagarPass).toBeGreaterThanOrEqual(0);
    expect(acrescentar).toBeGreaterThan(apagarPass);
  });

  it('escreve_no_env_do_backend_em_producao', () => {
    expect(sh()).toContain('/var/www/saldesk/repo/backend/.env');
  });
});

describe('scripts/alertas/testar-alerta.js', () => {
  const js = () => ler('testar-alerta.js');

  it('usa_enviarAlertaEmail', () => {
    expect(js()).toContain("require('../../src/helpers/alertaEmail')");
  });

  it('nunca_mostra_o_ambiente', () => {
    expect(js()).not.toMatch(/console\.(log|error)\([^)]*process\.env/);
    expect(js()).not.toMatch(/ALERT_SMTP_PASS/);
  });
});
