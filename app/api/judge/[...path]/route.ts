const FALLBACK_JUDGE_URL = 'http://127.0.0.1:8789';
const ALLOWED_PATHS = new Set(['health', 'questions', 'help', 'judge']);

type RouteContext = { params: Promise<{ path: string[] }> };

async function forward(request: Request, context: RouteContext) {
  const { path } = await context.params;
  const endpoint = path.join('/');
  if (!ALLOWED_PATHS.has(endpoint)) {
    return Response.json({ error: 'Not found' }, { status: 404 });
  }

  const incoming = new URL(request.url);
  const base = (process.env.PYSPROUT_JUDGE_URL || FALLBACK_JUDGE_URL).replace(
    /\/$/,
    '',
  );
  const target = `${base}/${endpoint}${incoming.search}`;
  const headers = new Headers();
  const contentType = request.headers.get('content-type');
  if (contentType) headers.set('content-type', contentType);

  try {
    const response = await fetch(target, {
      method: request.method,
      headers,
      body:
        request.method === 'GET' || request.method === 'HEAD'
          ? undefined
          : await request.arrayBuffer(),
      signal: AbortSignal.timeout(25_000),
      cache: 'no-store',
    });
    const responseHeaders = new Headers({
      'content-type': response.headers.get('content-type') || 'application/json',
      'cache-control': 'no-store',
    });
    return new Response(response.body, {
      status: response.status,
      headers: responseHeaders,
    });
  } catch {
    return Response.json(
      { error: 'The Python judge is unavailable. Please ask your teacher to restart the app.' },
      { status: 503 },
    );
  }
}

export const GET = forward;
export const POST = forward;
