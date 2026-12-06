#!/usr/bin/env bash
# Roda as variantes de kit-gates/variantes/ com o mesmo verificador do kit (verificar.sh).
# São outras formas de escrever as violações de G1 a G12, além das do kit: provam que os gates
# não reconhecem só os exemplos do kit. Mesmas regras de uso do kit (git status limpo etc.).
#
#   bash kit-gates/variantes.sh . "./balcao gates" [regra]
set -u
AQUI=$(cd "$(dirname "$0")" && pwd)
TMP=$(mktemp -d "${TMPDIR:-/tmp}/variantes.XXXXXX") || exit 2
trap 'rm -rf "$TMP"' EXIT
cp "$AQUI/verificar.sh" "$TMP/verificar.sh"
cp -R "$AQUI/variantes" "$TMP/violacoes"
bash "$TMP/verificar.sh" "$@"
