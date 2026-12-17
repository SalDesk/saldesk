/* Contas do fundador, pelo id da conta de autenticacao. Nunca pelo user_metadata: esse campo e
   escrito pelo proprio utilizador (a chave publica do Supabase chega para o mudar).
   FOUNDER_USER_IDS (separados por virgula) substitui a lista. */
const CONTAS = (process.env.FOUNDER_USER_IDS || '2a2f83e6-f728-46f8-a92e-4a8dec205230')
  .split(',').map((id) => id.trim()).filter(Boolean);

const ehFundador = (user) => !!user?.id && CONTAS.includes(user.id);

module.exports = { ehFundador };
