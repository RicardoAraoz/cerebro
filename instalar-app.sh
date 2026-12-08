#!/bin/bash
# Instala la app de Cerebro en tu Mac: arranca sola al iniciar sesión, se reinicia si falla
# y, si tienes Tailscale, queda disponible con HTTPS en tus otros dispositivos.
#
#   ./instalar-app.sh --vault "Personal=/ruta/Personal" --vault "Trabajo=/ruta/Trabajo" [--nombre Ana] [--puerto 4747] [--solo-lectura]
#   ./instalar-app.sh --desinstalar
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
LABEL="local.cerebro.app"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
CONFIG="$HOME/.config/cerebro"
LOG="$HOME/Library/Logs/cerebro-app.log"
PORT=4747
NOMBRE=""
SOLO_LECTURA=""
VAULTS=()

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
fail() { printf '\n\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

tailscale_cli() {
  if command -v tailscale >/dev/null 2>&1; then command -v tailscale
  elif [ -x /Applications/Tailscale.app/Contents/MacOS/Tailscale ]; then echo /Applications/Tailscale.app/Contents/MacOS/Tailscale
  fi
}

while [ $# -gt 0 ]; do
  case "$1" in
    --vault) VAULTS+=("$2"); shift 2 ;;
    --nombre) NOMBRE="$2"; shift 2 ;;
    --puerto) PORT="$2"; shift 2 ;;
    --solo-lectura) SOLO_LECTURA=1; shift ;;
    --desinstalar)
      launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
      rm -f "$PLIST"
      TS="$(tailscale_cli)"; [ -n "$TS" ] && "$TS" serve --https=443 off 2>/dev/null || true
      say "Cerebro se desinstaló. Tus notas y ~/.config/cerebro no se tocaron."
      exit 0 ;;
    *) fail "Opción desconocida: $1" ;;
  esac
done

[ "$(uname)" = "Darwin" ] || fail "Este instalador es para macOS."
[ ${#VAULTS[@]} -gt 0 ] || fail 'Indica tus vaults, por ejemplo: --vault "Personal=$HOME/Notas/Personal"'

NODE="$(command -v node || true)"
[ -n "$NODE" ] || fail "No encontré Node.js. Instálalo (por ejemplo con: brew install node) y vuelve a correr este instalador."
NODE_REAL="$(cd "$(dirname "$NODE")" && cd "$(dirname "$(readlink "$NODE" || echo "$NODE")")" && pwd)/$(basename "$(readlink "$NODE" || echo "$NODE")")"
MAJOR="$("$NODE" -p 'process.versions.node.split(".")[0]')"
[ "$MAJOR" -ge 22 ] || fail "Cerebro necesita Node 22 o más reciente; tienes $("$NODE" --version)."

say "Revisando tus vaults"
ARGS=()
for v in "${VAULTS[@]}"; do ARGS+=(--vault "$v"); done
"$NODE" "$DIR/dist/cerebro.mjs" "${ARGS[@]}" --revisar | grep -E '^[^ ]|notas:' || fail "No pude leer los vaults."

mkdir -p "$CONFIG" && chmod 700 "$CONFIG"
if [ -z "${ANTHROPIC_API_KEY:-}" ] && [ ! -s "$CONFIG/anthropic_key" ]; then
  say "Llave de la API de Claude"
  echo "El asistente la necesita para contestar preguntas. Créala en https://platform.claude.com/settings/keys"
  printf "Pégala aquí (no se mostrará) o deja vacío para omitir: "
  read -rs KEY || KEY=""; echo
  if [ -n "$KEY" ]; then
    umask 077; printf '%s\n' "$KEY" > "$CONFIG/anthropic_key"
    echo "Guardada en $CONFIG/anthropic_key (solo tú puedes leerla)."
  else
    echo "Sin llave: podrás buscar, leer y capturar; el asistente quedará apagado."
  fi
fi

say "Configurando el arranque automático"
xml() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }
{
  echo '<?xml version="1.0" encoding="UTF-8"?>'
  echo '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">'
  echo '<plist version="1.0"><dict>'
  echo "  <key>Label</key><string>$LABEL</string>"
  echo '  <key>ProgramArguments</key><array>'
  # La ruta de PATH (p. ej. /opt/homebrew/bin/node) y no la real con número de versión:
  # así el servicio sigue arrancando cuando Homebrew actualiza Node. macOS aplica los
  # permisos al binario real en ambos casos.
  APP=("$NODE" "$DIR/dist/cerebro.mjs" --app --puerto "$PORT")
  if [ -n "$NOMBRE" ]; then APP+=(--nombre "$NOMBRE"); fi
  if [ -n "$SOLO_LECTURA" ]; then APP+=(--solo-lectura); fi
  for a in "${APP[@]}" "${ARGS[@]}"; do
    echo "    <string>$(xml "$a")</string>"
  done
  echo '  </array>'
  echo '  <key>RunAtLoad</key><true/>'
  echo '  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>'
  echo '  <key>ThrottleInterval</key><integer>30</integer>'
  echo "  <key>StandardErrorPath</key><string>$(xml "$LOG")</string>"
  echo "  <key>StandardOutPath</key><string>$(xml "$LOG")</string>"
  echo '</dict></plist>'
} > "$PLIST"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
for _ in $(seq 1 20); do
  launchctl print "gui/$(id -u)/$LABEL" >/dev/null 2>&1 || break
  sleep 0.5
done
: > "$LOG"
chmod 600 "$LOG"
launchctl bootstrap "gui/$(id -u)" "$PLIST" || { sleep 2; launchctl bootstrap "gui/$(id -u)" "$PLIST"; }

for _ in $(seq 1 20); do
  curl -fsS "http://127.0.0.1:$PORT/icono.svg" >/dev/null 2>&1 && break
  sleep 0.5
done
if ! curl -fsS "http://127.0.0.1:$PORT/icono.svg" >/dev/null 2>&1; then
  if grep -q "Acceso total al disco" "$LOG"; then
    say "Falta un permiso de macOS"
    echo "Tus vaults están en carpetas protegidas (Escritorio o Documentos). Para que Cerebro las lea en segundo plano:"
    echo "  1. Se abrirá Ajustes del Sistema > Privacidad y seguridad > Acceso total al disco."
    echo "  2. Pulsa +, presiona Cmd+Shift+G, pega esta ruta y agrégala:"
    echo "       $NODE_REAL"
    echo "  3. Vuelve a correr este mismo comando."
    open "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles" || true
    exit 1
  fi
  tail -20 "$LOG" >&2
  fail "Cerebro no arrancó. Arriba está el final de su registro ($LOG)."
fi

ENLACE="$(cat "$CONFIG/enlace.txt")"
CLAVE="${ENLACE##*clave=}"
say "Cerebro está corriendo"
echo "En esta Mac:   http://127.0.0.1:$PORT/entrar?clave=$CLAVE"

TS="$(tailscale_cli)"
if [ -n "$TS" ] && "$TS" status >/dev/null 2>&1; then
  "$TS" serve --bg "$PORT" || echo "Tailscale no pudo publicar la app; si te pidió activar HTTPS en tu tailnet, actívalo y vuelve a correr este comando." 
  HOST="$("$TS" status --json | "$NODE" -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).Self.DNSName.replace(/\.$/,"")))')"
  echo "En tu celular: https://$HOST/entrar?clave=$CLAVE"
  echo
  echo "Abre ese enlace en el celular (con Tailscale encendido). En iPhone, después usa Compartir > Agregar a inicio para tenerla como app."
  echo "Solo tus dispositivos de Tailscale pueden abrirla, y además piden esta clave la primera vez."
else
  echo
  echo "No encontré Tailscale corriendo en esta Mac, así que por ahora solo funciona aquí."
  echo "Instala la app de Tailscale en la Mac, inicia sesión y vuelve a correr este comando para usarla desde el celular."
fi
echo
echo "Guarda la clave como un secreto (por ejemplo, en Vaultwarden). Registro: $LOG"
