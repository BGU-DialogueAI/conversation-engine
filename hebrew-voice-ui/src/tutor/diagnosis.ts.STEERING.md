# diagnosis.ts steering

- Keep buildDiagnosisSchema, matches and the supplied prompt synchronized. Test invented quotations and cross-concept replacements. Exact quote matching verifies presence only.
- Keep the exported Diagnosis shape aligned with the runtime schema and the fields rendered by DiagnosisPanel.
- buildDiagnosisSchema uses exact learner options when every message fits 120 characters. Longer inputs allow substrings. Always verify quotes against learner messages after parsing.
