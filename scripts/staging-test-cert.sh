#!/bin/bash
# A throwaway authority and a "localhost" certificate for scripts/test-staging-postgres.mjs.
# Usage: staging-test-cert.sh <empty directory>. Writes ca.crt, server.crt and server.key.
set -euo pipefail
cd "$1"
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=Aperture test authority" \
  -keyout ca.key -out ca.crt 2>/dev/null
openssl req -newkey rsa:2048 -nodes -subj "/CN=localhost" -keyout server.key -out server.csr 2>/dev/null
openssl x509 -req -days 2 -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial \
  -extfile <(printf "subjectAltName=DNS:localhost") -out server.crt 2>/dev/null
rm ca.key server.csr
chmod 600 server.key
