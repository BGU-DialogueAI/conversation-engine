export async function generateWithManagedOllama(
  request: RequestInit,
  legacyPath = "/ollama/api/generate",
): Promise<Response> {
  const response = await fetch("/benchmark/ollama/api/generate", request);
  if (response.status !== 404 || response.headers.has("X-Conversation-Ollama")) return response;

  // Keep the existing browser routes usable until the running backend is reloaded.
  await response.body?.cancel();
  const payload = JSON.parse(String(request.body));
  return fetch(legacyPath, { ...request, body: JSON.stringify({ ...payload, keep_alive: 0 }) });
}
