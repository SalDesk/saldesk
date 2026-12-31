const { supabaseAdmin } = require('../config/supabase');
const { detectarIdioma } = require('../helpers/languageHelper');
const { parse } = require('csv-parse/sync');
const { filtroOrIlike } = require('../helpers/pesquisaTexto');
const { enviarEmail } = require('../helpers/emailHelper');
const { hojeCaboVerde } = require('../helpers/pedidoAvaliacao');

function getOperatorId(req) {
  return req.operator?.id || req.staff?.operator_id;
}

async function listar(req, res, next) {
  try {
    if (!req.operator) {
      return res.status(403).json({ error: 'Apenas operadores podem gerir clientes', code: 'OPERATOR_ONLY' });
    }

    const { search, country_code, sort = 'total_spent' } = req.query;

    let q = supabaseAdmin
      .from('customers')
      .select('*')
      .eq('operator_id', getOperatorId(req));

    if (search && String(search).trim()) q = q.or(filtroOrIlike(['name', 'email'], search));
    if (country_code) q = q.eq('country_code', country_code.toUpperCase());

    const sortField = ['total_spent', 'total_visits', 'created_at', 'name'].includes(sort)
      ? sort
      : 'total_spent';
    q = q.order(sortField, { ascending: sortField === 'name' });

    const { data, error } = await q;
    if (error) throw error;

    return res.json({ data, message: 'Clientes listados' });
  } catch (err) {
    next(err);
  }
}

async function obter(req, res, next) {
  try {
    if (!req.operator) {
      return res.status(403).json({ error: 'Apenas operadores podem gerir clientes', code: 'OPERATOR_ONLY' });
    }

    const [clienteRes, reservasRes] = await Promise.all([
      supabaseAdmin
        .from('customers')
        .select('*')
        .eq('id', req.params.id)
        .eq('operator_id', getOperatorId(req))
        .single(),
      supabaseAdmin
        .from('reservations')
        .select('id, check_in, check_out, total_price, status, source, units(name, unit_type)')
        .eq('customer_id', req.params.id)
        .order('check_in', { ascending: false }),
    ]);

    if (!clienteRes.data) {
      return res.status(404).json({ error: 'Cliente não encontrado', code: 'NOT_FOUND' });
    }

    return res.json({
      data: { ...clienteRes.data, reservations: reservasRes.data || [] },
      message: 'Cliente encontrado',
    });
  } catch (err) {
    next(err);
  }
}

/* Ate agora so existia CSV import para adicionar clientes -- confirmado
   pela propria Nerita (Satur) na comunidade de WhatsApp: "so vejo o botao
   para importar, tem que ser adicionado atraves do importe?". Um operador
   com poucos clientes e precos negociados individualmente nao devia ter de
   montar um CSV so para adicionar um. Mesma validacao do importarCsv
   (nome+email obrigatorios). Se ja existe um cliente com o mesmo email,
   recusa com 409 e devolve o id dele: antes era um upsert que gravava por
   cima em silencio (apagava telefone, pais, etiquetas, preco e notas). */
const CLIENTE_EXISTE = { error: 'Já existe um cliente com este email.', code: 'CUSTOMER_EXISTS' };

async function criar(req, res, next) {
  try {
    if (!req.operator) {
      return res.status(403).json({ error: 'Apenas operadores podem gerir clientes', code: 'OPERATOR_ONLY' });
    }

    const { name, email, phone, country_code, notes, tags, custom_price } = req.body;
    if ([name, email, country_code].some((v) => v !== undefined && v !== null && typeof v !== 'string')) {
      return res.status(400).json({ error: 'Valor inválido.', code: 'INVALID_VALUE' });
    }
    const emailNorm = (email || '').trim().toLowerCase();
    const nameNorm  = (name || '').trim();
    if (!emailNorm || !nameNorm) {
      return res.status(400).json({ error: 'Nome e email são obrigatórios', code: 'MISSING_FIELDS' });
    }

    const countryNorm = (country_code || '').trim().toUpperCase() || null;
    const language = detectarIdioma(countryNorm) || 'pt';
    const tagsNorm = Array.isArray(tags) ? tags.filter(Boolean) : [];
    const customPriceNorm = custom_price !== undefined && custom_price !== '' && custom_price !== null
      ? Number(custom_price)
      : null;

    const { data: existente, error: errExistente } = await supabaseAdmin
      .from('customers')
      .select('id')
      .eq('operator_id', getOperatorId(req))
      .eq('email', emailNorm)
      .maybeSingle();
    if (errExistente) throw errExistente;
    if (existente) return res.status(409).json({ ...CLIENTE_EXISTE, data: { id: existente.id } });

    const { data, error } = await supabaseAdmin
      .from('customers')
      .insert({
        operator_id:  getOperatorId(req),
        name:         nameNorm,
        email:        emailNorm,
        phone:        (phone || '').trim() || null,
        country_code: countryNorm,
        language,
        notes:        notes?.trim() || null,
        tags:         tagsNorm,
        custom_price: customPriceNorm,
        updated_at:   new Date().toISOString(),
      })
      .select()
      .single();
    /* 23505: outro pedido criou o mesmo email entre a verificacao e o insert */
    if (error?.code === '23505') return res.status(409).json(CLIENTE_EXISTE);
    if (error) throw error;

    return res.status(201).json({ data, message: 'Cliente criado' });
  } catch (err) {
    next(err);
  }
}

async function actualizar(req, res, next) {
  try {
    if (!req.operator) {
      return res.status(403).json({ error: 'Apenas operadores podem gerir clientes', code: 'OPERATOR_ONLY' });
    }

    const { name, phone, country_code, notes, tags, custom_price } = req.body;

    const updates = { updated_at: new Date().toISOString() };
    if (name !== undefined) {
      const nome = String(name || '').trim();
      if (!nome || nome.length > 200) return res.status(400).json({ error: 'Nome inválido.', code: 'INVALID_NAME' });
      updates.name = nome;
    }
    if (phone !== undefined) updates.phone = String(phone || '').trim() || null;
    if (country_code !== undefined) {
      const pais = String(country_code || '').trim().toUpperCase();
      if (pais && !/^[A-Z]{2}$/.test(pais)) {
        return res.status(400).json({ error: 'O país tem de ser um código de 2 letras (ex.: PT, CV).', code: 'INVALID_COUNTRY' });
      }
      updates.country_code = pais || null;
      updates.language = detectarIdioma(pais || null);
    }
    if (notes !== undefined) updates.notes = notes;
    if (tags !== undefined) updates.tags = Array.isArray(tags) ? tags.filter(Boolean) : [];
    if (custom_price !== undefined) {
      if (custom_price === '' || custom_price === null) {
        updates.custom_price = null;
      } else {
        const preco = Number(custom_price);
        if (!Number.isFinite(preco) || preco < 0) return res.status(400).json({ error: 'Valor inválido.', code: 'INVALID_AMOUNT' });
        updates.custom_price = preco;
      }
    }

    const { data, error } = await supabaseAdmin
      .from('customers')
      .update(updates)
      .eq('id', req.params.id)
      .eq('operator_id', getOperatorId(req))
      .select()
      .single();

    if (error || !data) {
      return res.status(404).json({ error: 'Cliente não encontrado', code: 'NOT_FOUND' });
    }

    return res.json({ data, message: 'Cliente actualizado' });
  } catch (err) {
    next(err);
  }
}

/* GET /customers/origins -- numeros dos clientes para as Analises, sobre TODOS os clientes do operador
   (lidos por paginas de 1000, so as colunas precisas):
   - origins: clientes por pais (codigo em maiusculas), do mais frequente para o menos;
   - new_last_30_days: clientes criados nos ultimos 30 dias (hoje incluido, dias de Cabo Verde);
   - repeat_pct: % dos clientes com pelo menos uma visita que voltaram (2 ou mais); null sem visitas. */
async function origens(req, res, next) {
  try {
    if (!req.operator) {
      return res.status(403).json({ error: 'Apenas operadores podem gerir clientes', code: 'OPERATOR_ONLY' });
    }

    const todos = [];
    for (let de = 0; ; de += 1000) {
      const { data, error } = await supabaseAdmin
        .from('customers')
        .select('id, country_code, total_visits, created_at')
        .eq('operator_id', getOperatorId(req))
        .order('id')
        .range(de, de + 999);
      if (error) throw error;
      todos.push(...(data || []));
      if (!data || data.length < 1000) break;
    }

    const porPais = new Map();
    for (const c of todos) {
      const codigo = String(c.country_code || '').trim().toUpperCase();
      if (codigo) porPais.set(codigo, (porPais.get(codigo) || 0) + 1);
    }
    const origins = [...porPais.entries()]
      .map(([country_code, count]) => ({ country_code, count }))
      .sort((a, b) => b.count - a.count);

    /* inicio do 1.o dos 30 dias em Cabo Verde (UTC-1): meia-noite local = 01:00 UTC */
    const primeiroDia = new Date(`${hojeCaboVerde()}T12:00:00Z`);
    primeiroDia.setUTCDate(primeiroDia.getUTCDate() - 29);
    const desde = new Date(`${primeiroDia.toISOString().slice(0, 10)}T01:00:00Z`).getTime();
    const novos = todos.filter((c) => c.created_at && new Date(c.created_at).getTime() >= desde).length;

    const comVisita = todos.filter((c) => Number(c.total_visits) >= 1).length;
    const voltaram = todos.filter((c) => Number(c.total_visits) >= 2).length;
    const repeatPct = comVisita > 0 ? Math.round((voltaram / comVisita) * 1000) / 10 : null;

    return res.json({
      data: { origins, new_last_30_days: novos, repeat_pct: repeatPct, total: todos.length },
      message: 'Origens dos clientes',
    });
  } catch (err) {
    next(err);
  }
}

async function segmentos(req, res, next) {
  try {
    if (!req.operator) {
      return res.status(403).json({ error: 'Apenas operadores podem gerir clientes', code: 'OPERATOR_ONLY' });
    }

    const { data, error } = await supabaseAdmin
      .from('customers')
      .select('*')
      .eq('operator_id', getOperatorId(req))
      .order('total_spent', { ascending: false });

    if (error) throw error;

    const todos = data || [];

    const top_spenders = todos.slice(0, 5);

    const frequent = [...todos]
      .sort((a, b) => b.total_visits - a.total_visits)
      .slice(0, 5);

    const by_nationality = todos.reduce((acc, c) => {
      if (!c.country_code) return acc;
      const existing = acc.find((x) => x.country_code === c.country_code);
      if (existing) {
        existing.count++;
        existing.total_spent = Number(existing.total_spent) + Number(c.total_spent);
      } else {
        acc.push({ country_code: c.country_code, count: 1, total_spent: Number(c.total_spent) });
      }
      return acc;
    }, []).sort((a, b) => b.count - a.count).slice(0, 8);

    return res.json({
      data: { top_spenders, frequent, by_nationality, total: todos.length },
      message: 'Segmentos calculados',
    });
  } catch (err) {
    next(err);
  }
}

async function exportCsv(req, res, next) {
  try {
    if (!req.operator) {
      return res.status(403).json({ error: 'Apenas operadores podem gerir clientes', code: 'OPERATOR_ONLY' });
    }

    const { data, error } = await supabaseAdmin
      .from('customers')
      .select('name, email, phone, country_code, language, total_visits, total_spent, notes, created_at')
      .eq('operator_id', getOperatorId(req))
      .order('total_spent', { ascending: false });

    if (error) throw error;

    const header = 'Nome,Email,Telefone,Pais,Idioma,Visitas,Total Gasto,Notas,Criado em';
    const rows = (data || []).map((c) =>
      [
        `"${(c.name || '').replace(/"/g, '""')}"`,
        `"${(c.email || '').replace(/"/g, '""')}"`,
        `"${(c.phone || '').replace(/"/g, '""')}"`,
        c.country_code || '',
        c.language || '',
        c.total_visits,
        Number(c.total_spent).toFixed(2),
        `"${(c.notes || '').replace(/"/g, '""')}"`,
        c.created_at ? c.created_at.split('T')[0] : '',
      ].join(',')
    );

    const csv = [header, ...rows].join('\n');

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="clientes-${Date.now()}.csv"`);
    return res.send('﻿' + csv);
  } catch (err) {
    next(err);
  }
}

/* Colunas em portugues (as do ficheiro que o proprio painel exporta) lidas como as do formato de importacao */
const COLUNAS_CSV = {
  nome: 'name', 'primeiro nome': 'first_name', apelido: 'last_name', 'e-mail': 'email',
  telefone: 'phone', telemovel: 'phone', pais: 'country_code', idioma: 'language', lingua: 'language',
};
function colunaCsv(cabecalho) {
  const c = String(cabecalho).trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return COLUNAS_CSV[c] || c;
}

async function importarCsv(req, res, next) {
  try {
    if (!req.operator) {
      return res.status(403).json({ error: 'Apenas operadores podem gerir clientes', code: 'OPERATOR_ONLY' });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'Nenhum ficheiro recebido', code: 'MISSING_FILE' });
    }

    let linhas;
    try {
      linhas = parse(req.file.buffer.toString('utf-8'), {
        columns: (cabecalhos) => cabecalhos.map(colunaCsv),
        delimiter: [',', ';'], /* o Excel em portugues grava com ponto e virgula */
        skip_empty_lines: true,
        trim: true,
        bom: true,
      });
    } catch {
      return res.status(400).json({ error: 'Ficheiro CSV inválido', code: 'INVALID_CSV' });
    }

    if (linhas.length > 5000) {
      return res.status(400).json({ error: 'Máximo de 5000 linhas por importação', code: 'TOO_MANY_ROWS' });
    }

    const operatorId = getOperatorId(req);
    let imported = 0;
    let updated = 0;
    let skipped = 0;

    /* Quem ja existe (por email, sem diferenca de maiusculas): so se actualizam as colunas que vem
       preenchidas -- uma coluna vazia nunca apaga o telefone ou o pais que ja estavam gravados */
    const { data: existentes, error: errExist } = await supabaseAdmin
      .from('customers').select('id, email').eq('operator_id', operatorId);
    if (errExist) throw errExist;
    const porEmail = new Map((existentes || []).filter((c) => c.email).map((c) => [c.email.trim().toLowerCase(), c.id]));

    for (const linha of linhas) {
      const email = (linha.email || '').trim().toLowerCase();
      const name = [linha.first_name, linha.last_name].filter(Boolean).join(' ').trim() || (linha.name || '').trim();
      if (!email || !name) { skipped++; continue; }

      const phone = (linha.phone || '').trim() || null;
      const paisBruto = (linha.country_code || '').trim().toUpperCase();
      const country_code = /^[A-Z]{2}$/.test(paisBruto) ? paisBruto : null;
      const linguaPedida = (linha.language || '').trim().toLowerCase();
      const linguaValida = ['pt', 'en'].includes(linguaPedida) ? linguaPedida : null;
      const agora = new Date().toISOString();

      const idExistente = porEmail.get(email);
      if (idExistente) {
        const campos = { name, updated_at: agora };
        if (phone) campos.phone = phone;
        if (country_code) campos.country_code = country_code;
        if (linguaValida) campos.language = linguaValida;
        else if (country_code) campos.language = detectarIdioma(country_code);
        const { error } = await supabaseAdmin
          .from('customers').update(campos).eq('id', idExistente).eq('operator_id', operatorId);
        if (error) { skipped++; continue; }
        updated++;
      } else {
        const { data: novo, error } = await supabaseAdmin.from('customers').insert({
          operator_id: operatorId,
          name,
          email,
          phone,
          country_code,
          language: linguaValida || detectarIdioma(country_code) || 'pt',
          updated_at: agora,
        }).select('id').single();
        if (error || !novo) { skipped++; continue; }
        /* o mesmo email repetido mais abaixo no ficheiro actualiza este cliente novo */
        porEmail.set(email, novo.id);
        imported++;
      }
    }

    return res.json({ data: { imported, updated, skipped }, message: 'Importação concluída' });
  } catch (err) {
    next(err);
  }
}

/* Email escrito pelo operador a um cliente (botao "Enviar email" no detalhe do cliente).
   Sai do endereco da SalDesk com o nome do operador; as respostas do cliente vao para o
   email do operador. Se o envio falhar fica guardado em email_failures (emailHelper). */
const MAX_ASSUNTO = 200;
const MAX_MENSAGEM = 5000;

function escaparHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

async function enviarEmailCliente(req, res, next) {
  try {
    if (!req.operator) {
      return res.status(403).json({ error: 'Apenas operadores podem gerir clientes', code: 'OPERATOR_ONLY' });
    }

    const assunto = String(req.body?.subject ?? '').trim();
    const mensagem = String(req.body?.body ?? '').trim();
    if (!assunto || !mensagem) {
      return res.status(400).json({ error: 'Assunto e mensagem são obrigatórios', code: 'MISSING_FIELDS' });
    }
    if (assunto.length > MAX_ASSUNTO || mensagem.length > MAX_MENSAGEM) {
      return res.status(400).json({
        error: `O assunto tem no máximo ${MAX_ASSUNTO} caracteres e a mensagem ${MAX_MENSAGEM}.`,
        code: 'TOO_LONG',
      });
    }

    const { data: cliente, error } = await supabaseAdmin
      .from('customers')
      .select('id, name, email')
      .eq('id', req.params.id)
      .eq('operator_id', getOperatorId(req))
      .maybeSingle();
    if (error) throw error;
    if (!cliente) return res.status(404).json({ error: 'Cliente não encontrado', code: 'NOT_FOUND' });
    if (!cliente.email) {
      return res.status(400).json({ error: 'Este cliente não tem email.', code: 'NO_EMAIL' });
    }

    const nomeOperador = String(req.operator.name || '').trim() || 'SalDesk';
    const html = '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#1A2332">'
      + `<p style="margin:0 0 16px">${escaparHtml(mensagem).replace(/\r?\n/g, '<br>')}</p>`
      + `<p style="margin:24px 0 0;color:#6B7280;font-size:13px">${escaparHtml(nomeOperador)}</p>`
      + '</div>';

    try {
      await enviarEmail({
        to: cliente.email,
        subject: assunto,
        text: `${mensagem}\n\n${nomeOperador}`,
        html,
        fromName: nomeOperador,
        replyTo: req.operator.email || undefined,
      });
    } catch (errEnvio) {
      console.error('[customers] email ao cliente falhou:', errEnvio.message);
      return res.status(502).json({
        error: 'Não foi possível enviar o email. Tente de novo mais tarde.',
        code: 'EMAIL_FAILED',
      });
    }

    return res.json({ message: 'Email enviado' });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  origens, listar, obter, criar, actualizar, segmentos, exportCsv, importarCsv, enviarEmailCliente };
