# Progress

## Ollama residency and browser-local selection

- The Development LLM selector now registers each browser's choice independently. Selected models use indefinite residency and stay loaded between responses. Switching or disabling a selection releases a model only after the active request and all browser selections have released it.
- The focused checks covered successive replies, replacement, deactivation and two-browser ownership with simulated Ollama responses. Vite served the updated App module. Rollout requires the existing Ollama, benchmark and conversation sessions to reload their startup and routing changes. STT and TTS behavior was left unmodified.

## Continuous voice in the private tutor (2026-12-16)

- Extended the existing Pipecat continuous session to the Tutor tab. Its VAD and STT send completed Hebrew utterances to the tutor without starting the ordinary conversation LLM. The tutor still runs the separate Dicta diagnostician followed by the teacher on each successful turn, shows the full diagnosis, and plays the reply through the shared TTS, echo suppression and barge-in path. A speech interruption stops pending generation or audio and updates lesson history to the heard prefix. The manual record, transcript review, typed message and replay path remains available when continuous mode is off.
- Added tutor status and response time from the end of learner speech to the first teacher audio. A failed model request is shown as an error and the voice session returns to listening. Session mode and voice ID keep tutor traffic separate from Conversation and Development; Exam Lab was not changed.
- Verified all 32 Node cases, including tutor playback and repeated interruptions, five Pipecat turn tests, targeted ESLint and the frontend production build. Vite reported its existing bundle-size warning. This sandbox denied local socket inspection (`ss: Cannot open netlink socket`), so service restart, browser microphone, live two-model turns, physical playback, Hebrew pause quality and acoustic double talk remain unverified in this run.

## Voice response latency display (2026-12-16)

- During continuous listening, the Development summary now shows elapsed time from the end of the user's speech to the start of the first reply audio. The current value freezes at first playback. Last and average use the same measure. Individual stage timers continue to show component activity.

## Current component timers in continuous listening (2026-12-16)

- The Development stage timers now receive live activity for speculative transcription, LLM generation and phrase playback. The continuous session clears each activity on completion, interruption or error and resets all timers on exit. The running total uses the same activity state.
- Frontend build and targeted ESLint passed. Two continuous voice tests and four server turn tests passed. The project backend session was restarted with prior approval. A browser session with real speech and visible timer updates remains to be verified.

## BlueTTS selector (2026-12-16)

- The Development voice selector now uses a single-line native dropdown with the same direction as the model selector.

## Continuous Hebrew conversation and shared BlueTTS voices (2026-12-16)

### Review and implementation

- Before this change, Pipecat 1.17.0 handled Protobuf WebSocket chat, shared LLM context and streaming DictaLM. Browser MediaRecorder sent complete recordings to local Zipformer or Whisper. Playback waited for full text and a complete HTTP WAV. The original text-only media manager supplied no microphone frames.
- Added opt-in listening only in Conversation and Development. The existing manual flow is available when listening is off. The browser releases its microphone on mode exit, reset, disconnect and navigation away from those two screens. Recorder and output model choices are fixed for the session.
- [VoiceTurns](hebrew-voice-server/voice_turns.py) processes 32 ms PCM blocks using Pipecat Silero VAD at 16 kHz, 128 ms start confirmation, 288 ms stop confirmation, 384 ms pre-roll and a 90-second turn bound. Speculative STT overlaps a pause. Resumed speech cancels the request. A normal boundary uses 800 ms of silence and selected Hebrew hesitation or incomplete endings use 1.75 s. The bundled Smart Turn v3.2 omits Hebrew from its [23 documented languages](https://github.com/pipecat-ai/smart-turn). The thresholds are heuristics and need human calibration.
- The voice path reuses the Pipecat Ollama service and LLMContext. Short clauses are synthesized as DictaLM streams text. [ContinuousVoice](hebrew-voice-ui/src/voice/continuous.ts) prefetches one phrase, stops output and pending synthesis on detected speech, and sends a turn-scoped acknowledgement. Only acknowledged prefixes enter the assistant history. Completed phrases are exact. Partial words are estimated from the audio clock and phrase length. Browser AEC and noise suppression are requested. A worklet checks delayed playback correlation up to 320 ms.
- The Development selector obtains 15 local BlueTTS styles from health. The current selection applies per request to conversation, development tests, Exam Lab, tutor and new benchmarks. Michael remains the default. The audio cache key includes voice. The service uses a single model, validates names against installed files and caches styles. Backend, BlueTTS and benchmark project sessions were restarted with approval.

### Verification and limitations

- Two live runs through Vite, Pipecat Protobuf, Silero, Zipformer, DictaLM and BlueTTS completed three synthetic Hebrew turns each. Noa supplied the input and Michael the output. One second of seeded noise preceded speech. A 500 ms gap in the first utterance stayed within one turn. One early transcript repeated a word near the gap. The live probe simulated partial playback reports. It did not play audio through speakers.
- First run speech onset events took 0.196, 0.229 and 0.228 seconds. End of synthetic input to first WAV took 7.319, 3.174 and 3.274 seconds. Final run onset events took 0.292, 0.262 and 0.261 seconds and first WAV took 3.618, 2.779 and 2.986 seconds. These include local inference and transport. They do not measure physical output or establish an improvement against a controlled baseline.
- Passed 31 Node cases, four server turn tests, 14 benchmark cases and one BlueTTS unit case. Checks included a simulated 1.25-second hesitation, three repeated interruptions, delayed synthetic echo suppression, late output rejection and prefix history. The health catalog and installed model tags verified all 15 styles. A simulated React navigation check exercised tab scope, manual control restoration and selection propagation with stubbed tab children. Build and targeted lint passed with the existing App purity and refs exclusions. Vite warned about bundle size.
- Still required on the university host with a human speaker and real browser: microphone permissions and resampling, natural Hebrew pauses, background conversations, double talk, acoustic echo and audible cutoff timing, word-level prefix accuracy, long multi-turn continuity, and listening comparisons across remaining voices, STT and TTS combinations. Speech onset can still be triggered by unrelated human speech. The partial phrase estimate can differ from what was audible.

## Interactive tutor and diagnostic service recovery (2026-12-16)

- Vite logged four refused connections to port 11435. Host status confirmed the diagnostic service was offline. The primary model and speech services were listening. The isolated start-diagnostician command started the missing runner and verified Dicta residency. The reason for its earlier absence is unknown.
- The first live run failed on turn two because the diagnostician quoted the teacher. Added learner-only evidence options for short messages and retained strict evidence validation. Raised tutor context from the observed 4096 to 8192 tokens. Fixed duplicate React keys, exposed empty diagnostic sections and added visible stages, explicit editable voice approval, cancellation, auto-play and long reply handling.
- A repeated live run through Vite completed two typed and two synthetic Hebrew voice turns in one lesson. Zipformer returned two transcripts. The test edited them programmatically, checked diagnosis transfer and history, and verified four BlueTTS WAV responses. Diagnosis took 10.3–28.7 seconds, teacher generation 12.3–32.7 seconds and reply audio generation 7.4–21.3 seconds. The final Markdown cleanup was checked separately with mocked responses.
- All 29 Node cases, targeted lint, Bash syntax and the frontend build passed. Vite warned about bundle size. React with simulated DOM and media exercised two typed and two edited voice turns, draft discard, autoplay calls and HTTP 503 recovery. Physical microphone, browser autoplay permissions and audible quality remain unverified. Live responses sometimes repeated explanations and inferred knowledge from limited evidence.

## Tutor diagnostics and PDF preparation (2026-12-16)

- Added per-turn developer panels and the shared Exam Lab PDF inspector to lesson setup. Diagnoses remain in memory for the current lesson. Updated the folder and file requirements and steering guides.
- All 27 Node tests passed, including a two-turn regression for diagnosis retention, history boundaries and study material. Targeted ESLint and TypeScript/Vite build passed with a bundle size warning. Static React rendering verified the multi-file input and two distinct panels.
- Live browser upload, PDF extraction, playback and interaction with both Dicta processes remain unverified.

## Private tutor and Exam Lab documentation (2026-12-16)

- Added a Hebrew tutoring tab with the supplied role prompts, structured diagnosis, learner quote checks, scoped claim replacement, editable transcription and on-demand playback. Lesson memory is held in the mounted tab. The teacher and diagnostician use separate local Ollama services on 11434 and 11435.
- Added adjacent requirements and steering guides for Exam Lab, tutoring, relevant tests, service integration and navigation. See PROJECT.md for indexes.
- TypeScript/Vite build passed with a bundle size warning. Tutor and Vite lint passed. App lint passed with the existing purity and refs exclusions. All four Node test files passed. Bash syntax and stubbed startup verified both preload targets.
- Pending host checks include two resident runners, RAM, response time, live browser speech, Hebrew teaching quality and disclosure control. Quote matching checks textual presence. It cannot validate the pedagogical interpretation. The teacher output filter catches common structured leaks only.

## Exam Evaluator treatment of unanswered questions (2026-12-14)

- Updated grading to include every question actually asked. An asked question with no student answer is shown in the report and assigned zero in application code; questions never asked are excluded. The final score is the rounded mean across asked questions, including these zeros. A topic reached without any answer is shown as having undetermined mastery.
- The evaluator prompt now lists the exact question numbers and topic indices required. Ollama receives a schema with matching array lengths, and the evaluator makes at most one corrective retry for an incomplete or invalid response. Rejected attempts remain visible in the developer panel.
- Mocked tests passed for early termination with an unanswered question, a zero-answer exam, recovery from a one-item model response, invalid JSON and scores, the existing full exam flow, and the frontend build and targeted ESLint checks.
- A report still cannot be treated as valid if the local model omits required assessments after both attempts or returns invalid scores. The application keeps the validation error instead of assigning a false zero to an answered question. Live local-model behavior and grading quality remain to be checked on the university host.

## Exam Agent question-output validation (2026-12-14)

- Diagnosed the reported `Question must be a nonempty string.` failure: the agent's Ollama request used generic `format: "json"`, which does not require a `question` property. The exact raw response from the user's browser session was unavailable, so the missing or empty question is inferred from the validator and screenshot.
- Added a JSON schema requiring `action` and `question`, clarified the prompt's allowed action values, and added one corrective retry after structurally invalid or unsafe model output. The controller still validates every response and never records a student answer or consumes an additional question when both attempts fail or transport fails.
- The completed-exam developer panel now retains rejected attempts with their prompts, raw responses, validation errors, and processing times. These details remain hidden during an active exam to avoid exposing expected answers.
- Mocked tests passed for recovery from a missing question, repeated invalid output, transport failure, budget preservation, and the structured Ollama request. Existing Planner and Evaluator tests, the frontend build, and targeted ESLint checks passed. Live local-model behavior remains unverified because model inference is resource intensive and local sockets are unavailable in this Codex environment.

## Exam Evaluator V1 (2026-12-14)

- Added a collapsible Exam Evaluator panel below the Exam Agent. The Planner and Agent already have matching arrow controls; collapsing any panel keeps its mounted data and state. After automatic or manual exam completion, the evaluator can generate a report from the original material, plan, settings, and full actual transcript.
- The evaluator requests schema-shaped JSON from the existing local `dictalm-he-chat:latest` model. It validates one 0–100 score and rationale per answered question, one mastery assessment per topic with an answer, expected answers, strengths, weaknesses, mistakes, knowledge gaps, recommendations, and separate student and instructor feedback. It computes the final score in code as the rounded mean of scored answers and overwrites any model-proposed final score. Unanswered questions and topics are not scored; an early end is marked partial. A zero-answer exam does not receive a score.
- The report displays the final score, question-by-question evidence, topic mastery, summary feedback, and recommendations. Its developer panel shows the full prompt, raw model output, parsed and processed JSON, validation errors, and processing time. The evaluator receives completed exam data through a small UI callback; planner and agent decision logic remain unchanged.
- Mocked end-to-end tests passed for a complete exam with correct, partial, and wrong answers and follow-ups, an early end with an unanswered question, and invalid output cases. Existing Exam Agent and Planner tests, the TypeScript/Vite build, and targeted ESLint checks also passed.
- Open work: run a live browser exam and inspect the local model's Hebrew grading quality, factual grounding, schema compliance, latency, and score calibration with human reviewers. Report state is kept in the current mounted tab but is not persisted across page reloads. No live model call was run in the Codex sandbox because it is resource intensive and local service sockets are unavailable.

## Exam Agent panel collapse (2026-12-14)

- Added an arrow-only expand/collapse control beside the Exam Agent title, matching the Exam Planner panel. Collapsing hides the panel content while keeping the current examination and draft answer mounted.
- Validation: TypeScript/Vite production build and targeted ESLint passed. Browser rendering has not been checked manually.

## Exam Agent speech controls (2026-12-14)

- The Exam Agent now offers on-demand playback for each examiner question and microphone recording for student answers. It uses the TTS model and STT backend selected in the Development tab, with no duplicate model selectors in the Exam Lab.
- Transcription is appended to the editable answer field; it does not submit an answer or change the question budget until the student presses Send. Stopping generation, transcription, ending the exam, or starting a new exam cancels the corresponding pending request when possible. Raw audio is not saved in the exam transcript.
- The speech integration uses the existing `/tts`, `/blue-tts`, and `/stt` endpoints and leaves the planner, agent question logic, and ordinary conversation controls unchanged.
- Validation: TypeScript/Vite production build and targeted ESLint passed. Live microphone, playback, and service cancellation still require browser verification on the university host; local service sockets are unavailable in this Codex environment.

## Planner output and GUI TTS defaults (2026-12-14)

- Exam Planner requests now pass an explicit JSON schema to Ollama instead of only requesting generic JSON. The prompt reiterates the required `title` and `topics` structure. A response that is valid JSON but not a valid exam plan triggers at most one corrective retry; final validation still enforces nonempty content and the exact topic budget sum. The developer panel retains the first rejected attempt for inspection.
- The GUI initially selects BlueTTS V3 for conversation playback and for TTS benchmark model selection. The underlying TTS service default remains MMS-TTS for requests without an explicit model. The benchmark falls back to its previous all-model selection if BlueTTS V3 is absent from the catalog.
- Validation passed: five Exam Planner tests, eight Exam Agent tests, the TypeScript/Vite production build, and targeted ESLint checks. Live model behavior and browser selection were not verified because local service sockets are unavailable in the Codex environment.

## Service startup default (2026-12-14)

- `scripts/manage.sh start` now includes the TTS service on port 7861 and BlueTTS V3 on port 7864 by default. `start --without-tts` skips both. The old `--with-tts` flag is rejected; all other service start, stop, status, and log branches remain unchanged.
- Bash syntax and a stubbed service-manager test passed for default startup, startup without TTS, and rejection of the removed flag. The BlueTTS environment and required model files are present in this workspace.
- A live `start` attempt could not verify listening services: sandbox restrictions blocked netlink and tmux access (`Operation not permitted`). No privilege escalation was attempted. Run `./scripts/manage.sh start` and `./scripts/manage.sh status` in the university server's normal shell to confirm actual service readiness.

## Exam Agent V1 status (2026-12-14)

- Added a single-agent, text-only examination flow in the Exam Lab. The Exam Planner's prompt and planning logic remain unchanged; its GUI only passes a validated plan and input snapshot to the new agent section.
- Agent state records the current topic, examined topics, questions asked per topic and overall, remaining question budget, conversation transcript, and last action. The controller asks baseline questions from the plan, uses the current local Ollama model for follow-up, clarification, or challenge questions, moves topics after each topic's planned quota, and completes after the final answer. Follow-ups consume the same question budget. Invalid model responses or transport errors leave the state and student answer available for retry.
- The GUI shows text dialogue, topic and progress indicators, a manual finish button, and a developer panel available after the examination. During an active examination the planner is hidden so its expected answers are not visible in the examination view. The transcript and state are stored in browser `sessionStorage` for the current tab, and a JSON download is available after completion or manual termination. Ending an examination aborts an in-flight model request.
- Validation passed: eight Exam Agent tests, including a full four-question, two-topic flow with follow-ups, topic transition, exact budget enforcement, and completion, plus a full request-path flow with mocked Ollama responses; three Exam Planner tests; 14 benchmark tests; the TypeScript/Vite production build; and targeted ESLint checks for the agent and planner UI files. A live Ollama/browser examination could not be run because local socket connections to ports 11434 and 5173 were blocked in the Codex environment.
- Open work: verify live Hebrew question quality, answer handling, topic coverage, latency, and browser interaction on the university host. Session storage is tab-scoped; a future evaluator can use the exported JSON, while durable automatic storage requires a separate privacy and architecture decision. The current check catches exact answer strings in questions but cannot reliably detect paraphrased answer leakage.

## Exam Planner status (2026-12-14)

- The entire Exam Planner panel can now collapse to its heading with an arrow-only button beside the title. The button has an accessible expand/collapse label. Collapsing keeps the text fields, PDF inspector, and generated plan mounted so their state is retained.
- The preset controls now have a visible "תרחישי בדיקה מוכנים" heading above them, placing the buttons slightly lower in the Exam Planner header. The frontend build and targeted ESLint check passed; browser rendering was not checked manually.
- The "Exam Lab" tab now labels its current component "Exam Planner" in the UI and code. Project terminology separates the implemented pre-examination Exam Planner from the future Exam Agent (dialogue) and Exam Evaluator (assessment and scoring).
- Added two editable Hebrew test presets in `hebrew-voice-ui/src/exam/presets.ts`: data structures (Stack, Queue, Hash Table, BST) and machine learning (supervised and unsupervised learning, overfitting, regularization, cross validation, and evaluation metrics). Preset selection fills only the study material and examination instructions; generation still requires the user to press the generate button.
- The preset and naming change passed the TypeScript/Vite production build, targeted ESLint checks, and all three existing Exam Planner tests. The LLM model, prompt, and planner logic were not changed. Live browser interaction was not verified.
- Added an Exam Lab tab with study material, examination instructions, difficulty, depth, and total question budget inputs. It sends a non-streaming JSON-format request to the local Ollama model `dictalm-he-chat:latest` through the existing Vite proxy. The voice conversation pipeline was not changed.
- Added a modular prompt and planner. Validation checks required topic content, baseline questions and expected answers, positive topic budgets, and an exact sum matching the total question budget. The GUI displays valid plans and a collapsible developer panel containing the full prompt, raw model response, parsed JSON, processing time, and validation errors.
- Added a timer next to the generate button. It updates while planning runs and retains the final duration after completion.
- A proposed GUI tab-presence counter was removed at the team's request. The resource card again shows only CPU, RAM, swap, and project disk usage.
- Validation passed: three Exam Planner tests, 14 benchmark tests, TypeScript/Vite production build, and targeted ESLint checks for the new Exam Lab files. No live browser or Ollama inference run was completed; local socket connections were blocked in the Codex environment. Model output quality, response time, and end-to-end GUI behavior remain unverified.

## Earlier status (2026-12-02)

- BlueTTS V3 was integrated as a third TTS option through a separate CPU-only ONNX service on port 7864, the frontend, benchmark model discovery and execution, and `scripts/manage.sh`. Michael is configured in one file; all 15 built-in voice files are requested by the setup script, and the model instance remains loaded while the service runs. The existing two TTS engines and MMS default remain unchanged.
- Fixed dependency resolution by using the published `blue-onnx[hebrew]==3.1.0` for BlueV3 model v3.0.1. The installer pins the model snapshot, verifies all 15 checkpoint-compatible voices, and checks the isolated Python environment for CPU ONNX Runtime and accelerator packages.
- Installation reached the published wheel metadata URL, but this environment could not resolve `files.pythonhosted.org`. Package installation, model download, service startup, and real Hebrew synthesis are pending on the server. See the [server check](scripts/manage.md#bluetts-v3-setup).
- Validation completed: 14 benchmark unit tests, one BlueTTS unit test using a fake model, Python compilation, Bash syntax checks, and the TypeScript/Vite build passed. Git ignore checks passed for the model, voice files, Python environment, and package caches.

- `.gitignore` excludes local model directories and weight formats, Python environments, Node packages, caches, logs, and generated benchmark artifacts. `git check-ignore` and the untracked-file listing confirmed these exclusions.
- A read-only Git inspection found a 2.39 GiB pack containing two large model blobs from earlier Codex turn-diff captures. Temporary `tmp_pack` files have also recurred. No pack, ref, model, or checkpoint was deleted during this work.
- HebTTS input normalization now converts digits to spoken digit names, handles Hebrew geresh and quotes, removes unsupported marks while keeping word boundaries, and passes a string through the tokenizer. Lightweight tests cover punctuation, numbers, quotes, special characters, and actual symbol-table collation.
- The frontend now sums STT, LLM, and TTS timings per conversation turn. Recorded messages trigger TTS automatically after the written response; typed messages retain optional playback. MMS-TTS is the frontend and service default.
- Frontend production build passes. TTS service import confirmed the default and availability without loading either model. Full frontend lint still reports existing React purity/ref diagnostics in `App.tsx` and other files; the changed `App.tsx` passes lint when those two existing rules are disabled.
- The resource card is fixed on the right side of wide screens while the page scrolls. A later HebTTS failure was traced to importing `infer` before the lazy loader added the HebTTS path. The import order is corrected, and the service preparation now selects CPU explicitly. Five lightweight checks pass, including a real-prompt tokenization preflight and a CPU device check; full audio generation remains unverified.

## Findings and decisions

- The HebTTS symbol table does not include digits, most punctuation, or Hebrew geresh. Earlier logs contain `KeyError('!')` and `KeyError('׳')`.
- Earlier `infer.py` passed a one-element list into a tokenizer expecting text. The old normalization therefore operated on the whole list element instead of each character; the inference call sites now pass strings.
- The service is CPU-only. The large HebTTS checkpoint and its CUDA-enabled environment were left intact. Model or dependency replacement needs a separate decision.
- Recorded speech goes through STT before the LLM. The frontend handles TTS after text generation through a local HTTP request.

## Pending verification and work

- Verify recorded-message automatic playback and per-turn timings in a live browser session with microphone and TTS service; static build and unit checks do not exercise browser autoplay policy.
- Restart the TTS service to load the latest code, then run a controlled HebTTS audio generation check only with approval for its CPU and RAM use; lightweight tests do not establish naturalness or synthesis latency.
- Before any Git cleanup, wait until captures are idle, audit refs and reflogs for object reachability, and review the exact candidate pack and temporary files. Do not delete or prune without team approval.

## Qwen 3.5 9B experiment (2026-12-21)

- Installed qwen3.5:9b-q4_K_M and added qwen3.5-9b-test:latest with 2048 context, 150 output tokens, 8 CPU threads and temperature 0.2. Existing models and DictaLM default are preserved. Dynamic model discovery exposes both in Development and benchmark selectors; Exam Lab and tutor remain unchanged.
- benchmarks/engine.py disables thinking for Qwen and uses a two-minute keep-alive. bot.py uses reasoning_effort=none for Qwen through the OpenAI-compatible endpoint. Timestamped backups were retained. Backend and benchmark services were reloaded with no active conversation connection.
- 14 benchmark unit tests and Python syntax checks passed. Six live LLM-only runs succeeded: tests/results/20261221T140903Z-74814033.json. Qwen generated 10.9-11.4 tokens/s; warm first content 4.4-4.8 seconds, total 7.1-18.6 seconds. Cold request 38.4 seconds including 23.2 seconds loading. DictaLM generated 58-60 tokens/s. Different tokenizers and answer lengths limit direct comparison.
- Hebrew was understandable but imperfect: Qwen suggested boiling tea water in a frying pan and used an incorrect noun for a train. The reasoning answer reached the 150-token cap. Three prompts with one repetition are exploratory, not a quality benchmark. Swap rose to about 3.3 GiB. Speech latency and browser interaction were not measured.

## Live synthetic voice comparison (2026-12-21)

- Added hebrew-voice-server/compare_voice_qwen.py as an isolated test. Production code and model defaults were not changed. Six fresh WebSocket sessions alternated DictaLM and Qwen with identical synthetic Hebrew input, real-time Protobuf PCM, Silero VAD, Zipformer STT and BlueTTS Michael output. All six succeeded with the same correct transcript.
- Results and WAV files: tests/results/voice-qwen-20261221T141501Z/. Time from input speech end to first WAV: first trial DictaLM 9.30 s, Qwen 23.43 s (Qwen initially not resident). Subsequent trials averaged DictaLM 3.22 s and Qwen 2.47 s. All answer WAV segments were ready after averages of 12.03 s and 5.84 s, respectively. This is audio generation readiness, not physical playback completion.
- This repeated greeting benefits from cache; Qwen's first phrase was only a greeting and its answers were shorter. These results cannot establish general speed or Hebrew quality superiority. Some answers contained odd wording. Browser playback, real microphone, echo and interruptions were not evaluated.
- Qwen's temporary residency was returned to a two-minute keep-alive after testing; no model files were removed.
