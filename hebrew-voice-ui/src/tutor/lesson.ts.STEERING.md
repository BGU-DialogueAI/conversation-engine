# lesson.ts steering

- Use /diagnostician for diagnosis and /ollama for teaching. The last six exchanges supply context. Prior action labels describe recommendations.
- Check failed requests, cancellation and leakage. The text filter is heuristic.
- Derive previous_actions from next_action. Send only learner and teacher strings in conversation history. Check that both models receive the applied PDF text.
- Both roles request an 8192-token context and up to 1024 generated tokens. Check the latest six turns and claims, status callback, cancellation and error responses. Large materials can exceed context.
