#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SESSION="conversation-engine"

export PATH="$HOME/.local/bin:$HOME/.nvm/versions/node/v24.22.3/bin:$PATH"

mkdir -p "$ROOT/logs"

is_running() {
    ss -H -ltn "sport = :$1" | grep -q .
}

start_service() {
    local name="$1"
    local port="$2"
    local directory="$3"
    local command="$4"

    if is_running "$port"; then
        echo "$name: already listening on $port"
        return
    fi

    if tmux has-session -t "$SESSION-$name" 2>/dev/null; then
        echo "$name: session already exists"
        return
    fi

    tmux new-session -d \
        -s "$SESSION-$name" \
        -c "$ROOT/$directory" \
        "set -o pipefail; $command 2>&1 | tee -a '$ROOT/logs/$name.log'"

    echo "$name: starting"
}

start_ollama() {
    start_service ollama 11434 "." \
      "OLLAMA_HOST=127.0.0.1:11434 OLLAMA_MODELS='$ROOT/hebrew-voice-models/ollama' OLLAMA_KEEP_ALIVE=-1 ollama serve"
}

start_diagnostician() {
    start_service diagnostician 11435 "." \
      "OLLAMA_HOST=127.0.0.1:11435 OLLAMA_MODELS='$ROOT/hebrew-voice-models/ollama' OLLAMA_KEEP_ALIVE=0 ollama serve"
}

restart_model_service() {
    local name="$1" port="$2" directory="$3" command="$4" probe="$5"
    tmux kill-session -t "$SESSION-$name"
    local attempt
    for attempt in {1..30}; do
        if ! is_running "$port"; then
            start_service "$name" "$port" "$directory" "$command"
            for attempt in {1..30}; do
                if curl -fsS --max-time 1 "$probe" >/dev/null; then
                    echo "$name: ready"
                    return
                fi
                sleep 1
            done
            echo "$name: health check failed; inspect the project service log" >&2
            return 1
        fi
        sleep 1
    done
    echo "$name: previous listener did not exit" >&2
    return 1
}

case "${1:-status}" in
    restart-llm-routing)
        for name in benchmark backend; do
            if ! tmux has-session -t "$SESSION-$name" 2>/dev/null; then
                echo "$name: existing project session is not available to this user" >&2
                exit 1
            fi
        done
        if ! curl -fsS --max-time 3 http://127.0.0.1:7863/benchmark/state |
            python3 -c 'import json, sys; sys.exit(0 if json.load(sys.stdin)["running"] is False else 1)'; then
            echo "Wait for the active benchmark to finish or restore the benchmark health endpoint" >&2
            exit 1
        fi
        restart_model_service benchmark 7863 "." \
          "hebrew-voice-stt/.venv/bin/python -m benchmarks.api" http://127.0.0.1:7863/benchmark/state
        restart_model_service backend 7860 hebrew-voice-server \
          ".venv/bin/python bot.py" http://127.0.0.1:7860/status
        ;;
    start-diagnostician)
        start_diagnostician
        ;;
    start)
        if [[ $# -gt 2 || ( -n "${2:-}" && "${2:-}" != "--without-tts" ) ]]; then
            echo "Usage: $0 start [--without-tts]" >&2
            exit 2
        fi
        start_ollama

	start_service pdf 7865 hebrew-voice-server \
          ".venv/bin/python pdf_service.py"

        start_service backend 7860 hebrew-voice-server \
          ".venv/bin/python bot.py"

        start_service frontend 5173 hebrew-voice-ui \
          "npm run dev -- --host 127.0.0.1 --port 5173 --strictPort"

        start_service stt 7862 hebrew-voice-stt \
          ".venv/bin/python stt_service.py"

        start_service benchmark 7863 "." \
          "hebrew-voice-stt/.venv/bin/python -m benchmarks.api"

        if [[ "${2:-}" != "--without-tts" ]]; then
            start_service tts 7861 HebTTS \
              ".venv/bin/python ../hebrew-voice-server/tts_service.py"
            if [[ -x "$ROOT/hebrew-voice-bluetts/.venv/bin/python" && \
                  -f "$ROOT/hebrew-voice-bluetts/models/bluev3-onnx/onnx/tts.json" && \
                  -f "$ROOT/hebrew-voice-bluetts/models/bluev3-onnx/voices/michael.json" ]]; then
                start_service blue-tts 7864 hebrew-voice-bluetts \
                  ".venv/bin/python tts_service.py"
            else
                echo "blue-tts: environment or model missing; run the BlueTTS setup first"
            fi
        fi
        ;;

    restart-ollama)
        if ! tmux has-session -t "$SESSION-ollama" 2>/dev/null; then
            echo "ollama: no project-managed session to restart"
            exit 1
        fi
        tmux kill-session -t "$SESSION-ollama"
        for attempt in {1..10}; do
            if ! is_running 11434; then
                break
            fi
            sleep 1
        done
        if is_running 11434; then
            echo "ollama: port 11434 is still in use; restart was not completed"
            exit 1
        fi
        start_ollama
        ;;

    stop)
	for name in frontend backend stt pdf tts blue-tts benchmark diagnostician ollama; do
            if tmux has-session -t "$SESSION-$name" 2>/dev/null; then
                tmux kill-session -t "$SESSION-$name"
                echo "$name: session stopped"
            fi
        done
        ;;

    status)
	for entry in ollama:11434 diagnostician:11435 backend:7860 frontend:5173 stt:7862 pdf:7865 tts:7861 blue-tts:7864 benchmark:7863; do
            name="${entry%:*}"
            port="${entry#*:}"

            if is_running "$port"; then
                echo "$name ($port): LISTENING"
            else
                echo "$name ($port): OFFLINE"
            fi
        done
        ;;

    logs)
        case "${2:-}" in
            ollama|diagnostician|backend|frontend|stt|pdf|tts|blue-tts|benchmark)
                tail -n 50 -f "$ROOT/logs/$2.log"
                ;;
            *)
        echo "Choose: ollama, diagnostician, backend, frontend, stt, tts, blue-tts, benchmark"
                exit 1
                ;;
        esac
        ;;

    *)
        echo "Usage: $0 {start [--without-tts]|start-diagnostician|restart-ollama|restart-llm-routing|stop|status|logs SERVICE}"
        exit 1
        ;;
esac
