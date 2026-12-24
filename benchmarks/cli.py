"""Command-line entry point for local conversation benchmarks."""

import argparse
import json
import sys

from benchmarks.engine import MODES, TTS_MODELS, discover_files, discover_models, execute, make_plan


def main(argv=None):
    parser = argparse.ArgumentParser(description="Run local conversation benchmarks sequentially")
    parser.add_argument("--mode", choices=MODES, default="all")
    parser.add_argument("--stt-model", action="append", default=[])
    parser.add_argument("--llm-model", action="append", default=[])
    parser.add_argument("--tts-model", action="append", choices=TTS_MODELS, default=[],
                        help="Select a TTS model (repeat for both, default: HebTTS)")
    parser.add_argument("--audio-file", action="append", default=[])
    parser.add_argument("--llm-file", action="append", default=[])
    parser.add_argument("--tts-file", action="append", default=[])
    parser.add_argument("--repetitions", type=int, default=1)
    parser.add_argument("--sample-percent", type=int, default=100,
                        help="Randomly use this percentage of available input files (1-100)")
    parser.add_argument("--sample-seed", help="Repeat a previous random input selection")
    parser.add_argument("--list", action="store_true", help="Show dynamically available models and files")
    parser.add_argument("--plan", action="store_true", help="Show the execution count without running")
    args = parser.parse_args(argv)
    files = discover_files()
    models = discover_models()
    if args.list:
        print(json.dumps({"files": files, "models": models}, ensure_ascii=False, indent=2))
        return 0
    config = {"mode": args.mode, "repetitions": args.repetitions,
              "sample_percent": args.sample_percent, "sample_seed": args.sample_seed,
              "models": {"stt": args.stt_model, "llm": args.llm_model, "tts": args.tts_model},
              "files": {"stt": args.audio_file, "llm": args.llm_file, "tts": args.tts_file}}
    try:
        count = len(make_plan(config, files, models))
        if not count:
            raise ValueError("No available test executions for this selection")
        print(f"Planned executions: {count}")
        if args.plan:
            return 0
        run = execute(config, lambda current: print(
            f"Completed {len(current['results'])}/{current['planned']}: "
            f"{current['results'][-1]['status']}" if current["results"] else "Starting benchmark", flush=True))
        print(json.dumps({"run_id": run["run_id"], "status": run["status"], "summary": run["summary"]}, indent=2))
        return 0 if run["summary"]["failed"] == 0 else 1
    except (ValueError, OSError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
