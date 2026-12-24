# tutor.test.mjs steering

- Mock fetch per test. Check both request bodies and ensure invalid diagnoses stop before teacher generation.
- Use different diagnoses over two calls. Assert that previous actions remain available and the conversation contains only dialogue.
- Keep HTTP 503 and teacher quote fixtures. Assert no downstream request on diagnosis failure.
