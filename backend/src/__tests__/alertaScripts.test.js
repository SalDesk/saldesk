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
      const permitida = /\[ -z "\$PASS" \]/.test(l) || /case "\$PASS"/.test(l) || /"\$PASS" >> "\$NOVO"( \|\| \{[^$]*\})?\s*$/.test(l);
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

  it('so_substitui_o_env_depois_de_confirmar_que_a_copia_tem_todas_as_outras_linhas', () => {
    const s = sh();
    const conferir = s.search(/\[ "\$ANTES" = "\$DEPOIS" \]/);
    const substituir = s.indexOf('cat "$NOVO" > "$ENV"');
    expect(conferir).toBeGreaterThanOrEqual(0);
    expect(conferir).toBeLessThan(substituir);
  });

  it('ctrl_c_sai_do_script_em_vez_de_continuar', () => {
    expect(sh()).toMatch(/trap '[^']*exit 130' INT TERM/);
  });
});

/* Comportamento real do script, num .env temporario (precisa de sh: Git Bash no Windows, sh no Linux) */
describe('configurar-smtp.sh a correr', () => {
  const { execFileSync } = require('child_process');
  const os = require('os');
  let temSh = true;
  try { execFileSync('sh', ['-c', 'true']); } catch (_) { temSh = false; }
  const correr = (envFile, entrada) => execFileSync('sh', [path.join(PASTA, 'configurar-smtp.sh')], {
    input: entrada, env: { ...process.env, ALERT_ENV_FILE: envFile }, stdio: ['pipe', 'pipe', 'ignore'],
  }).toString();
  const quando = temSh ? it : it.skip;

  quando('guarda_espacos_no_inicio_e_no_fim_da_palavra_passe_e_mantem_as_outras_linhas', () => {
    const f = path.join(os.tmpdir(), `env-teste-${process.pid}-${Date.now()}`);
    fs.writeFileSync(f, 'A=1\nALERT_SMTP_PASS=velha\nB=2\n');
    try {
      correr(f, '\n  com espacos  \n');
      correr(f, 'admin@saldesk.cv\n  com espacos  \n');
      const linhas = fs.readFileSync(f, 'utf8').trim().split('\n');
      expect(linhas).toEqual(['A=1', 'B=2', "ALERT_SMTP_USER='admin@saldesk.cv'", "ALERT_SMTP_PASS='  com espacos  '"]);
      expect(require('dotenv').parse(fs.readFileSync(f)).ALERT_SMTP_PASS).toBe('  com espacos  ');
    } finally { fs.rmSync(f, { force: true }); }
  });

  quando('nunca_mostra_a_palavra_passe_na_saida', () => {
    const f = path.join(os.tmpdir(), `env-teste-${process.pid}-${Date.now()}-b`);
    fs.writeFileSync(f, 'A=1\n');
    try {
      expect(correr(f, '\nPalavraSecreta9\n')).not.toContain('PalavraSecreta9');
    } finally { fs.rmSync(f, { force: true }); }
  });
});

describe('scripts/alertas/testar-alerta.js', () => {
  const js = () => ler('testar-alerta.js');

  it('usa_enviarAlertaEmail', () => {
    expect(js()).toContain("require('../../src/helpers/alertaEmail')");
  });

  it('nunca_mostra_o_ambiente', () => {
    expect(js()).not.toMatch(/console\.(log|error)\([^)]*process\.env/);
    /* so pode verificar se a palavra-passe existe; nunca a escreve */
    js().split(/\r?\n/).filter((l) => /ALERT_SMTP_PASS/.test(l)).forEach((l) => {
      expect(l).not.toMatch(/console\./);
      expect(l).toMatch(/process\.env\.ALERT_SMTP_USER && process\.env\.ALERT_SMTP_PASS \?/);
    });
  });
});
