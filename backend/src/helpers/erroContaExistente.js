/* O Supabase diz "User already registered" no registo e "A user with this email address has already
   been registered" na criacao pelo servidor; as versoes novas trazem tambem code 'email_exists'. */
function emailJaRegistado(err) {
  if (!err) return false;
  return ['email_exists', 'user_already_exists'].includes(err.code)
    || /already (been )?registered/i.test(String(err.message || ''));
}

module.exports = { emailJaRegistado };
