#!/bin/sh
# Generate a local CA and server certificate for https://healix.localhost:8443.
set -eu
TLS_DIR="${HEALIX_TLS_DIR:-$HOME/.config/healix/tls}"
mkdir -p "$TLS_DIR"; chmod 700 "$TLS_DIR"
if [ -f "$TLS_DIR/fullchain.pem" ] && [ -f "$TLS_DIR/privkey.pem" ] && [ -f "$TLS_DIR/ca.pem" ]; then
  echo "tls: existing certificate in $TLS_DIR"
  exit 0
fi
openssl req -x509 -newkey rsa:2048 -nodes -days 825 -sha256 \
  -keyout "$TLS_DIR/ca.key" -out "$TLS_DIR/ca.pem" \
  -subj "/CN=HELIX Local CA" >/dev/null 2>&1
cat > "$TLS_DIR/server.ext" <<'EOF'
basicConstraints=CA:FALSE
keyUsage=digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=DNS:healix.localhost,DNS:localhost,IP:127.0.0.1
EOF
openssl req -newkey rsa:2048 -nodes -sha256 \
  -keyout "$TLS_DIR/privkey.pem" -out "$TLS_DIR/server.csr" \
  -subj "/CN=healix.localhost" >/dev/null 2>&1
openssl x509 -req -in "$TLS_DIR/server.csr" -CA "$TLS_DIR/ca.pem" -CAkey "$TLS_DIR/ca.key" \
  -CAcreateserial -out "$TLS_DIR/fullchain.pem" -days 825 -sha256 -extfile "$TLS_DIR/server.ext" >/dev/null 2>&1
chmod 600 "$TLS_DIR/ca.key" "$TLS_DIR/privkey.pem"
chmod 644 "$TLS_DIR/ca.pem" "$TLS_DIR/fullchain.pem" "$TLS_DIR/server.ext"
# chain the local CA for clients that load fullchain.pem
cat "$TLS_DIR/fullchain.pem" "$TLS_DIR/ca.pem" > "$TLS_DIR/fullchain.chain.pem"
mv "$TLS_DIR/fullchain.chain.pem" "$TLS_DIR/fullchain.pem"
chmod 644 "$TLS_DIR/fullchain.pem"
echo "tls: generated local CA + server cert in $TLS_DIR for healix.localhost/localhost/127.0.0.1"
