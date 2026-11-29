#!/bin/sh
# Guarda a caixa e a palavra-passe SMTP (Hostinger) dos alertas ao fundador no .env do backend.
# - A palavra-passe e pedida sem eco e nunca aparece no ecra.
# - Correr de novo substitui os valores (nao repete linhas no .env).
# - Correr na VPS como o utilizador saldesk; depois reiniciar a API e o worker.

ENV=${ALERT_ENV_FILE:-/var/www/saldesk/repo/backend/.env}
[ -f "$ENV" ] || { echo "Nao encontrei $ENV"; exit 1; }

printf 'Caixa de envio [noreply@saldesk.cv]: '
read -r UTILIZADOR
[ -z "$UTILIZADOR" ] && UTILIZADOR=noreply@saldesk.cv

NOVO=$(mktemp "$ENV.XXXXXX") || exit 1
trap 'stty echo 2>/dev/null; rm -f "$NOVO"' EXIT INT TERM

printf 'Palavra-passe dessa caixa (nao aparece no ecra): '
stty -echo
read -r PASS
stty echo
printf '\n'

if [ -z "$PASS" ]; then
  echo "Palavra-passe vazia: nada foi alterado."
  exit 1
fi
case "$PASS" in
  *\'*) echo "A palavra-passe tem uma plica ('): nao e suportada por este script. Nada foi alterado."; exit 1 ;;
esac

# Linhas antigas fora, valores novos no fim (entre plicas: o dotenv le-os tal e qual)
grep -v '^ALERT_SMTP_USER=' "$ENV" | grep -v '^ALERT_SMTP_PASS=' > "$NOVO"
printf "ALERT_SMTP_USER='%s'\n" "$UTILIZADOR" >> "$NOVO"
printf "ALERT_SMTP_PASS='%s'\n" "$PASS" >> "$NOVO"
PASS=
# cat > mantem o dono e as permissoes do .env original
cat "$NOVO" > "$ENV"

echo "guardado ($UTILIZADOR). Reinicie a API e o worker para passar a usar o SMTP."
