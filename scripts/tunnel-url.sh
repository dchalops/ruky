#!/usr/bin/env bash
# Dirección pública actual del túnel de Cloudflare (deploy/tunnel/).
docker logs ruky-tunnel 2>&1 | grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' | tail -1
