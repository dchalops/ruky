#!/bin/bash
# =============================================================================
# Ruky - publica las APK para la actualización dentro de las apps
# =============================================================================
# Copia apks/ruky-pasajero.apk y apks/ruky-conductor.apk a
# deploy/oracle/ruky-web/descargas/ (https://ruky.kuntur.tech/descargas/) y
# actualiza version.json con el número de compilación de cada pubspec.yaml
# (version: X.Y.Z+N → N). Las apps lo consultan al abrir:
#   - versión < min    → pantalla «Actualiza Ruky para continuar»
#   - versión < latest → aviso «Nueva versión disponible»
#
# Uso:
#   scripts/publish-apks.sh                 # aviso opcional
#   scripts/publish-apks.sh --obligatoria   # además sube "min": versiones viejas ya no entran
#   SERVER=root@2.25.239.89 scripts/publish-apks.sh   # y lo sube al servidor (scp)
#
# Antes: subir el número de "version:" en ruky_app/pubspec.yaml y
# ruky_driver/pubspec.yaml y compilar las APK (ver CLAUDE.md).
# =============================================================================
set -e
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$ROOT/deploy/oracle/ruky-web/descargas"
REQUIRED=false
[ "$1" = "--obligatoria" ] && REQUIRED=true

build_of() { grep -m1 '^version:' "$ROOT/$1/pubspec.yaml" | sed -E 's/.*\+([0-9]+).*/\1/'; }
P=$(build_of ruky_app)
D=$(build_of ruky_driver)
mkdir -p "$OUT"
cp "$ROOT/apks/ruky-pasajero.apk" "$OUT/ruky-pasajero.apk"
cp "$ROOT/apks/ruky-conductor.apk" "$OUT/ruky-conductor.apk"

# Keep the current minimum unless --obligatoria.
current_min() {
  python - "$OUT/version.json" "$1" <<'PY' 2>/dev/null || echo 0
import json, sys
print(json.load(open(sys.argv[1], encoding='utf-8')).get(sys.argv[2], {}).get('min', 0))
PY
}
PMIN=$P; DMIN=$D
if [ "$REQUIRED" = false ] && [ -f "$OUT/version.json" ]; then
  PMIN=$(current_min passenger); DMIN=$(current_min driver)
fi

cat > "$OUT/version.json" <<JSON
{
  "passenger": {
    "latest": $P,
    "min": $PMIN,
    "url": "https://ruky.kuntur.tech/descargas/ruky-pasajero.apk",
    "notes": "Hay una nueva versión de Ruky con mejoras y correcciones."
  },
  "driver": {
    "latest": $D,
    "min": $DMIN,
    "url": "https://ruky.kuntur.tech/descargas/ruky-conductor.apk",
    "notes": "Hay una nueva versión de Ruky Conductor con mejoras y correcciones."
  }
}
JSON
echo "Publicado: pasajero $P (mín $PMIN), conductor $D (mín $DMIN) en $OUT"

if [ -n "$SERVER" ]; then
  scp "$OUT/ruky-pasajero.apk" "$OUT/ruky-conductor.apk" "$OUT/version.json" \
    "$SERVER:/opt/ruky/deploy/oracle/ruky-web/descargas/"
  echo "Subido a $SERVER (Caddy lo sirve al instante, sin reiniciar)."
fi
