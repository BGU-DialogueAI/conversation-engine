# exam steering

- Trace ExamPlanner → App → ExamAgent → ExamEvaluator. The snapshot freezes inputs for an exam.
- Run node --test tests/exam*.mjs from hebrew-voice-ui. Check live Hebrew quality separately.
- Consult each source file’s adjacent REQUIREMENTS and STEERING documents before changing it.
- The tutor shares the inspector component. Verify both screens when changing import behavior.
- Check on-demand exam playback and automatic tutor playback together when updating useExamSpeech.
- Keep exam and tutor recording confirmation separate from continuous listening.

## File guides

- [ExamAgent.tsx](ExamAgent.tsx) · [Requirements](ExamAgent.tsx.REQUIREMENTS.md) · [Steering](ExamAgent.tsx.STEERING.md)
- [ExamEvaluator.tsx](ExamEvaluator.tsx) · [Requirements](ExamEvaluator.tsx.REQUIREMENTS.md) · [Steering](ExamEvaluator.tsx.STEERING.md)
- [ExamPlanner.tsx](ExamPlanner.tsx) · [Requirements](ExamPlanner.tsx.REQUIREMENTS.md) · [Steering](ExamPlanner.tsx.STEERING.md)
- [PdfUploadInspector.tsx](PdfUploadInspector.tsx) · [Requirements](PdfUploadInspector.tsx.REQUIREMENTS.md) · [Steering](PdfUploadInspector.tsx.STEERING.md)
- [agent.ts](agent.ts) · [Requirements](agent.ts.REQUIREMENTS.md) · [Steering](agent.ts.STEERING.md)
- [agentDecisionSchema.ts](agentDecisionSchema.ts) · [Requirements](agentDecisionSchema.ts.REQUIREMENTS.md) · [Steering](agentDecisionSchema.ts.STEERING.md)
- [agentOllama.ts](agentOllama.ts) · [Requirements](agentOllama.ts.REQUIREMENTS.md) · [Steering](agentOllama.ts.STEERING.md)
- [agentPrompts.ts](agentPrompts.ts) · [Requirements](agentPrompts.ts.REQUIREMENTS.md) · [Steering](agentPrompts.ts.STEERING.md)
- [agentTypes.ts](agentTypes.ts) · [Requirements](agentTypes.ts.REQUIREMENTS.md) · [Steering](agentTypes.ts.STEERING.md)
- [evaluator.ts](evaluator.ts) · [Requirements](evaluator.ts.REQUIREMENTS.md) · [Steering](evaluator.ts.STEERING.md)
- [evaluatorPrompts.ts](evaluatorPrompts.ts) · [Requirements](evaluatorPrompts.ts.REQUIREMENTS.md) · [Steering](evaluatorPrompts.ts.STEERING.md)
- [evaluatorSchema.ts](evaluatorSchema.ts) · [Requirements](evaluatorSchema.ts.REQUIREMENTS.md) · [Steering](evaluatorSchema.ts.STEERING.md)
- [examPlanSchema.ts](examPlanSchema.ts) · [Requirements](examPlanSchema.ts.REQUIREMENTS.md) · [Steering](examPlanSchema.ts.STEERING.md)
- [pdf.ts](pdf.ts) · [Requirements](pdf.ts.REQUIREMENTS.md) · [Steering](pdf.ts.STEERING.md)
- [planner.ts](planner.ts) · [Requirements](planner.ts.REQUIREMENTS.md) · [Steering](planner.ts.STEERING.md)
- [presets.ts](presets.ts) · [Requirements](presets.ts.REQUIREMENTS.md) · [Steering](presets.ts.STEERING.md)
- [prompts.ts](prompts.ts) · [Requirements](prompts.ts.REQUIREMENTS.md) · [Steering](prompts.ts.STEERING.md)
- [useExamSpeech.ts](useExamSpeech.ts) · [Requirements](useExamSpeech.ts.REQUIREMENTS.md) · [Steering](useExamSpeech.ts.STEERING.md)
