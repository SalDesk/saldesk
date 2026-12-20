/* API de catalogo: a chave do operador. Na BD so fica o hash (sha256) e os ultimos 4 caracteres. */
const crypto = require('crypto');
const { gerarChave, hashChave, ultimos4, lerChaveDoCabecalho } = require('../helpers/chaveCatalogo');

describe('chave da API de catalogo', () => {
  it('gerarChave_tem_prefixo_sdk_e_40_caracteres_base64url', () => {
    const a = gerarChave();
    const b = gerarChave();
    expect(a).toMatch(/^sdk_[A-Za-z0-9_-]{40}$/);
    expect(b).toMatch(/^sdk_[A-Za-z0-9_-]{40}$/);
    expect(a).not.toBe(b);
  });

  it('hashChave_e_o_sha256_em_hex_e_determinista', () => {
    const esperado = crypto.createHash('sha256').update('sdk_x').digest('hex');
    expect(hashChave('sdk_x')).toBe(esperado);
    expect(hashChave('sdk_x')).toHaveLength(64);
    expect(hashChave('sdk_x')).toBe(hashChave('sdk_x'));
  });

  it('ultimos4_devolve_os_4_ultimos_caracteres', () => {
    expect(ultimos4('sdk_abcd1234')).toBe('1234');
  });

  it('lerChaveDoCabecalho_aceita_Bearer_com_espacos_a_volta', () => {
    expect(lerChaveDoCabecalho('Bearer  sdk_abc ')).toBe('sdk_abc');
    expect(lerChaveDoCabecalho('Bearer sdk_abc')).toBe('sdk_abc');
  });

  it('lerChaveDoCabecalho_recusa_cabecalhos_invalidos', () => {
    expect(lerChaveDoCabecalho(undefined)).toBeNull();
    expect(lerChaveDoCabecalho('')).toBeNull();
    expect(lerChaveDoCabecalho('Basic x')).toBeNull();
    expect(lerChaveDoCabecalho('Bearer xyz')).toBeNull();
    expect(lerChaveDoCabecalho(['Bearer sdk_a'])).toBeNull();
  });
});
