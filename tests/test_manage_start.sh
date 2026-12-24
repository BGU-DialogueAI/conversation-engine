#!/usr/bin/env bash
set -euo pipefail

project_root="$(cd "$(dirname "$0")/.." && pwd)"
test_dir="$(mktemp -d)"
trap 'rm -rf "$test_dir"' EXIT
mkdir -p "$test_dir/bin"

cat > "$test_dir/bin/ss" <<'EOF'
#!/usr/bin/env bash
exit 1
EOF

cat > "$test_dir/bin/tmux" <<'EOF'
#!/usr/bin/env bash
if [[ "$1" == "has-session" ]]; then
    exit 1
fi
printf '%s\n' "$*" >> "$MANAGE_TEST_LOG"
EOF

cat > "$test_dir/bin/curl" <<'EOF'
#!/usr/bin/env bash
exit 0
EOF

chmod +x "$test_dir/bin/ss" "$test_dir/bin/tmux" "$test_dir/bin/curl"
export PATH="$test_dir/bin:$PATH"
export MANAGE_TEST_LOG="$test_dir/tmux-calls"

bash "$project_root/scripts/manage.sh" start > "$test_dir/default-output"
for service in ollama pdf backend frontend stt benchmark tts blue-tts; do
    grep -Fq -- "-s conversation-engine-$service" "$MANAGE_TEST_LOG"
done

: > "$MANAGE_TEST_LOG"
bash "$project_root/scripts/manage.sh" start --without-tts > "$test_dir/without-tts-output"
for service in ollama pdf backend frontend stt benchmark; do
    grep -Fq -- "-s conversation-engine-$service" "$MANAGE_TEST_LOG"
done
if grep -Eq -- '-s conversation-engine-(tts|blue-tts)' "$MANAGE_TEST_LOG"; then
    echo "TTS services started with --without-tts" >&2
    exit 1
fi

: > "$MANAGE_TEST_LOG"
if bash "$project_root/scripts/manage.sh" start --with-tts > "$test_dir/invalid-output" 2>&1; then
    echo "Removed --with-tts flag was accepted" >&2
    exit 1
fi
if [[ -s "$MANAGE_TEST_LOG" ]]; then
    echo "Services started despite an invalid flag" >&2
    exit 1
fi

echo "Service-manager start modes passed"
