#!/usr/bin/env bash
cd "$(dirname "$0")"
command -v node >/dev/null || { echo "Instala Node.js 22+ desde https://nodejs.org"; exit 1; }
exec node --disable-warning=ExperimentalWarning server.js
