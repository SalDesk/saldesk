#!/bin/sh
# Guarda a caixa e a palavra-passe SMTP (Hostinger) dos alertas ao fundador no .env do backend.
# - A palavra-passe e pedida sem eco e nunca aparece no ecra.
# - Correr de novo substitui os valores (nao repete linhas no .env).
# - So substitui o .env depois de confirmar que a copia tem todas as outras linhas.
# - Correr na VPS como o utilizador saldesk, a partir de /var/www/saldesk/repo/backend:
#     sh scripts/alertas/configurar-smtp.sh
#   e depois reiniciar a API e o worker.

ENV=${ALERT_ENV_FILE:-/var/www/saldesk/repo/backend/.env}
[ -f "$ENV" ] || { echo "Nao encontrei $ENV"; exit 1; }

printf 'Caixa de envio [noreply@saldesk.cv]: '
IFS= read -r UTILIZADOR
[ -z "$UTILIZADOR" ] && UTILIZADOR=noreply@saldesk.cv

NOVO=$(mktemp "$ENV.XXXXXX") || exit 1
trap 'stty echo 2>/dev/null; rm -f "$NOVO"' EXIT
trap 'stty echo 2>/dev/null; echo; echo "Interrompido: nada foi alterado."; exit 130' INT TERM

printf 'Palavra-passe dessa caixa (nao aparece no ecra): '
stty -echo 2>/dev/null
IFS= read -r PASS
stty echo 2>/dev/null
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

# A copia tem de ter todas as outras linhas do .env (disco cheio ou erro de leitura: nao mexer no .env)
ANTES=$(grep -v '^ALERT_SMTP_USER=' "$ENV" | grep -cv '^ALERT_SMTP_PASS=')
DEPOIS=$(grep -cv '^ALERT_SMTP_' "$NOVO")
if [ "$ANTES" = "$DEPOIS" ]; then :; else
  echo "A copia do .env ficou incompleta: nada foi alterado."
  exit 1
fi

printf "ALERT_SMTP_USER='%s'\n" "$UTILIZADOR" >> "$NOVO" || { echo "Nao consegui escrever a copia: nada foi alterado."; exit 1; }
printf "ALERT_SMTP_PASS='%s'\n" "$PASS" >> "$NOVO" || { echo "Nao consegui escrever a copia: nada foi alterado."; exit 1; }
PASS=

# A copia final tem as outras linhas mais as duas novas
[ "$(wc -l < "$NOVO")" -eq $((DEPOIS + 2)) ] || { echo "A copia do .env nao confere: nada foi alterado."; exit 1; }

# cat > mantem o dono e as permissoes do .env original
if cat "$NOVO" > "$ENV"; then
  echo "guardado ($UTILIZADOR). Reinicie a API e o worker para passar a usar o SMTP."
else
  echo "ERRO ao escrever $ENV: verifique o ficheiro (havia uma copia completa em $NOVO)."
  trap - EXIT
  exit 1
fi
