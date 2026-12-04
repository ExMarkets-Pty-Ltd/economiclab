export function jsonResponse(statusCode, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status: statusCode,
    headers: {
      "Content-Type": "application/json",
      ...headers,
    },
  });
}

export async function readJsonBody(request) {
  const body = await request.text();
  return body ? JSON.parse(body) : {};
}

export function getFetchImplementation(dependencies = {}) {
  return dependencies.fetchImpl || globalThis.fetch.bind(globalThis);
}

export async function fetchWithTimeout(
  fetchImpl,
  input,
  init = {},
  timeoutMs = 8000,
) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}
