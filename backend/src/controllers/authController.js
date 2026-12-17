const { supabaseAdmin, supabaseAnon } = require('../config/supabase');
const { emailJaRegistado } = require('../helpers/erroContaExistente');
const https = require('https');
const {
  addFailedLogin, MAX_LOGIN_ATTEMPTS,
  recordFailedLoginAttempt, getLoginLockState, clearLoginLock,
} = require('../services/logStore');
const { enviarEmail } = require('../helpers/emailHelper');
const { passwordResetEmail } = require('../helpers/emailTemplates');
const { verificarPasswordActual } = require('../helpers/passwordAtual');
const { revogarOutrasSessoes } = require('../helpers/sessoes');

/* Chama o endpoint de token do Supabase Auth (password ou refresh_token grant) */
function supabaseTokenRequest(grantType, body) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const url = new URL(`${process.env.SUPABASE_URL}/auth/v1/token?grant_type=${grantType}`);
    const options = {
      hostname: url.hostname,
      path: url.pathname + url.search,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': process.env.SUPABASE_ANON_KEY,
        'Content-Length': Buffer.byteLength(payload),
      },
    };
    const req = https.request(options, (r) => {
      let data = '';
      r.on('data', (chunk) => data += chunk);
      r.on('end', () => { try { resolve(JSON.parse(data)); } catch (e) { reject(e); } });
    });
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

async function register(req, res, next) {
  try {
    const { email, password, name, invite_code } = req.body;

    let invite = null;
    if (invite_code) {
      const { data: inviteRow, error: inviteError } = await supabaseAdmin
        .from('invite_codes')
        .select('*')
        .eq('code', invite_code.trim().toUpperCase())
        .eq('active', true)
        .maybeSingle();

      if (inviteError) throw inviteError;
      if (!inviteRow || inviteRow.uses >= inviteRow.max_uses) {
        return res.status(400).json({ error: 'Código de convite inválido ou expirado', code: 'INVALID_INVITE' });
      }
      invite = inviteRow;
    } else {
      /* O toggle "Registo por convite" (Sistema -> Definicoes) so gravava a
         flag -- nada aqui alguma vez a lia, por isso liga-la nao impedia
         ninguem de se registar sem codigo. */
      const { data: settingRow } = await supabaseAdmin
        .from('cms_settings').select('value').eq('key', 'invite_only').maybeSingle();
      if (settingRow?.value === 'true') {
        return res.status(403).json({ error: 'Registo disponível apenas por convite', code: 'INVITE_REQUIRED' });
      }
    }

    const { data, error } = await supabaseAdmin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { name },
    });

    if (error) {
      if (emailJaRegistado(error)) {
        return res.status(409).json({ error: 'Email já registado', code: 'EMAIL_EXISTS' });
      }
      return res.status(400).json({ error: error.message, code: 'REGISTER_ERROR' });
    }

    if (invite) {
      await supabaseAdmin.from('invite_codes').update({ uses: invite.uses + 1 }).eq('id', invite.id);
    }

    return res.status(201).json({
      data: { user_id: data.user.id, email: data.user.email },
      message: 'Conta criada com sucesso',
    });
  } catch (err) {
    next(err);
  }
}

async function validateInvite(req, res, next) {
  try {
    const { code } = req.body;
    if (!code || !code.trim()) {
      return res.json({ data: { valid: false } });
    }

    const { data, error } = await supabaseAdmin
      .from('invite_codes')
      .select('*')
      .eq('code', code.trim().toUpperCase())
      .eq('active', true)
      .maybeSingle();

    if (error) throw error;

    const valid = !!data && data.uses < data.max_uses;
    return res.json({ data: { valid } });
  } catch (err) {
    next(err);
  }
}

async function login(req, res, next) {
  console.log('[LOGIN] Request recebido', req.body?.email);
  try {
    const { email, password } = req.body;

    /* Bloqueio real de conta -- antes disto so existia no frontend
       (localStorage), contornavel com um pedido directo a esta rota.
       Verificado ANTES de chamar o Supabase, para nao gastar tentativas
       de autenticacao contra uma conta ja bloqueada. */
    const lockState = getLoginLockState(email);
    if (lockState.lockedUntil > Date.now()) {
      return res.status(423).json({
        error: 'Conta temporariamente bloqueada por demasiadas tentativas falhadas',
        code: 'ACCOUNT_LOCKED',
        retry_after_seconds: Math.ceil((lockState.lockedUntil - Date.now()) / 1000),
      });
    }

    const authJson = await supabaseTokenRequest('password', { email, password });
    if (!authJson.access_token || authJson.error) {
      addFailedLogin({ ip: req.ip || '', email: email || '' });
      const newState = recordFailedLoginAttempt(email);
      if (newState.lockedUntil > Date.now()) {
        return res.status(423).json({
          error: 'Conta temporariamente bloqueada por demasiadas tentativas falhadas',
          code: 'ACCOUNT_LOCKED',
          retry_after_seconds: Math.ceil((newState.lockedUntil - Date.now()) / 1000),
        });
      }
      return res.status(401).json({
        error: 'Credenciais inválidas',
        code: 'INVALID_CREDENTIALS',
        attempts_remaining: Math.max(0, MAX_LOGIN_ATTEMPTS - newState.count),
      });
    }
    clearLoginLock(email);
    const data = {
      session: { access_token: authJson.access_token, refresh_token: authJson.refresh_token },
      user: authJson.user,
    };

    const { data: operator } = await supabaseAdmin
      .from('operators')
      .select('*')
      .eq('user_id', data.user.id)
      .single();

    return res.json({
      data: {
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
        user: data.user,
        operator: operator || null,
      },
      message: 'Login efectuado com sucesso',
    });
  } catch (err) {
    next(err);
  }
}

async function refresh(req, res, next) {
  try {
    const { refresh_token } = req.body;
    if (!refresh_token) {
      return res.status(400).json({ error: 'refresh_token em falta', code: 'MISSING_FIELDS' });
    }

    const authJson = await supabaseTokenRequest('refresh_token', { refresh_token });
    if (!authJson.access_token || authJson.error) {
      return res.status(401).json({ error: 'Sessão expirada, faça login novamente', code: 'INVALID_REFRESH_TOKEN' });
    }

    const { data: operator } = await supabaseAdmin
      .from('operators')
      .select('*')
      .eq('user_id', authJson.user.id)
      .single();

    return res.json({
      data: {
        access_token: authJson.access_token,
        refresh_token: authJson.refresh_token,
        user: authJson.user,
        operator: operator || null,
      },
      message: 'Sessão renovada',
    });
  } catch (err) {
    next(err);
  }
}

async function getMe(req, res) {
  return res.json({
    data: { user: req.user, operator: req.operator },
    message: 'Utilizador autenticado',
  });
}

async function logout(req, res, next) {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (token) {
      await supabaseAdmin.auth.admin.signOut(token);
    }
    return res.json({ data: null, message: 'Sessão terminada' });
  } catch (err) {
    next(err);
  }
}

async function changePassword(req, res, next) {
  try {
    const { password, current_password } = req.body;
    /* A password actual e verificada (com bloqueio por tentativas) ANTES de alterar nada: sem isto,
       uma sessao aberta ou um token roubado mudava a password sem a saber. */
    const verificacao = await verificarPasswordActual({
      email: req.user.email, password: current_password, ip: req.ip || '', tokenRequest: supabaseTokenRequest,
    });
    if (!verificacao.ok) return res.status(verificacao.status).json(verificacao.body);
    const { error } = await supabaseAdmin.auth.admin.updateUserById(req.user.id, { password });
    if (error) {
      return res.status(400).json({ error: error.message, code: 'PASSWORD_ERROR' });
    }
    /* Termina as outras sessoes (a deste pedido mantem-se). Melhor esforco: ver helpers/sessoes.js. */
    const token = req.headers.authorization?.split(' ')[1];
    const outrasSessoesRevogadas = await revogarOutrasSessoes(supabaseAdmin, token);
    return res.json({ data: { outras_sessoes_revogadas: outrasSessoesRevogadas }, message: 'Password alterada com sucesso' });
  } catch (err) {
    next(err);
  }
}

async function resetPassword(req, res, next) {
  try {
    const { token, password } = req.body;
    if (!token || !password) {
      return res.status(400).json({ error: 'Token e password são obrigatórios', code: 'MISSING_FIELDS' });
    }

    const { data: { user }, error: userErr } = await supabaseAdmin.auth.getUser(token);
    if (userErr || !user) {
      return res.status(400).json({ error: 'Link expirado ou inválido', code: 'INVALID_TOKEN' });
    }

    const { error } = await supabaseAdmin.auth.admin.updateUserById(user.id, { password });
    if (error) {
      return res.status(400).json({ error: error.message, code: 'PASSWORD_ERROR' });
    }

    return res.json({ data: null, message: 'Password definida com sucesso' });
  } catch (err) {
    next(err);
  }
}

async function forgotPassword(req, res, next) {
  const generic = { data: null, message: 'Se o email existir, ira receber um link de recuperacao.' };
  try {
    const { email } = req.body;
    if (!email) {
      return res.status(400).json({ error: 'Email é obrigatório', code: 'MISSING_FIELDS' });
    }

    // Nunca revelar se o email existe ou nao (anti-enumeracao)
    try {
      const { data: link, error } = await supabaseAdmin.auth.admin.generateLink({
        type: 'recovery',
        email,
        options: { redirectTo: 'https://app.saldesk.cv/reset-password' },
      });
      if (!error && link?.properties?.action_link) {
        const { subject, html, text } = passwordResetEmail({
          name: link.user?.user_metadata?.name,
          link: link.properties.action_link,
        });
        /* segredos: o link de recuperacao nao vai na copia para contacto@ */
        await enviarEmail({ to: email, subject, html, text, segredos: [link.properties.action_link] });
      }
    } catch (err) {
      console.error('[ForgotPassword] Erro ao gerar/enviar link:', err.message);
    }

    return res.json(generic);
  } catch (err) {
    next(err);
  }
}

async function demoLogin(req, res, next) {
  try {
    const email = process.env.DEMO_OPERATOR_EMAIL;
    const password = process.env.DEMO_OPERATOR_PASSWORD;
    if (!email || !password) {
      return res.status(503).json({ error: 'Conta de demonstração não configurada', code: 'DEMO_UNAVAILABLE' });
    }

    const authJson = await supabaseTokenRequest('password', { email, password });
    if (!authJson.access_token || authJson.error) {
      return res.status(503).json({ error: 'Conta de demonstração indisponível', code: 'DEMO_UNAVAILABLE' });
    }

    const { data: operator } = await supabaseAdmin
      .from('operators')
      .select('*')
      .eq('user_id', authJson.user.id)
      .eq('is_demo', true)
      .single();

    if (!operator) {
      return res.status(503).json({ error: 'Conta de demonstracao mal configurada', code: 'DEMO_UNAVAILABLE' });
    }

    return res.json({
      data: {
        access_token: authJson.access_token,
        refresh_token: authJson.refresh_token,
        user: authJson.user,
        operator,
      },
      message: 'Sessão de demonstração iniciada',
    });
  } catch (err) {
    next(err);
  }
}

module.exports = { register, login, refresh, getMe, logout, changePassword, validateInvite, resetPassword, forgotPassword, demoLogin };
