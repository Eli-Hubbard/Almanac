import { defineConfig, loadEnv, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { GET as handleIcsFeed } from './api/ics-feed';
import { GET as handleGoogleStatus } from './api/google/status';
import { GET as handleGoogleAuth } from './api/google/auth';
import { GET as handleGoogleCallback } from './api/google/callback';
import { POST as handleGoogleDisconnect } from './api/google/disconnect';
import { GET as handleGmailGet, POST as handleGmailPost } from './api/google/gmail';
import { GET as handleGcalGet, POST as handleGcalPost } from './api/google/calendar';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));

type RouteHandler = (request: Request) => Promise<Response>;

async function runWebHandler(req: IncomingMessage, res: ServerResponse, handler: RouteHandler) {
  try {
    const fullUrl = new URL(req.url || '/', 'http://localhost:5173');
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (typeof v === 'string') headers.set(k, v);
      else if (Array.isArray(v)) headers.set(k, v.join(', '));
    }

    let body: Buffer | undefined;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      body = Buffer.concat(chunks);
    }

    const request = new Request(fullUrl.toString(), {
      method: req.method,
      headers,
      body: body && body.length > 0 ? body : undefined,
    });

    const response = await handler(request);
    res.statusCode = response.status;
    response.headers.forEach((v, k) => {
      if (k.toLowerCase() === 'set-cookie') return;
      res.setHeader(k, v);
    });
    const setCookies = (response.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.();
    if (setCookies && setCookies.length > 0) {
      res.setHeader('Set-Cookie', setCookies);
    } else {
      const single = response.headers.get('set-cookie');
      if (single) res.setHeader('Set-Cookie', single);
    }
    const buf = Buffer.from(await response.arrayBuffer());
    res.end(buf);
  } catch (err) {
    console.error('[local-api] error:', err);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Local API handler error.' }));
  }
}

function localApiPlugin(): Plugin {
  return {
    name: 'local-api-proxy',
    configureServer(server) {
      const routes: Record<string, Partial<Record<string, RouteHandler>>> = {
        '/api/ics-feed': { GET: handleIcsFeed },
        '/api/google/status': { GET: handleGoogleStatus },
        '/api/google/auth': { GET: handleGoogleAuth },
        '/api/google/callback': { GET: handleGoogleCallback },
        '/api/google/disconnect': { POST: handleGoogleDisconnect },
        '/api/google/gmail': { GET: handleGmailGet, POST: handleGmailPost },
        '/api/google/calendar': { GET: handleGcalGet, POST: handleGcalPost },
      };

      server.middlewares.use((req, res, next) => {
        const pathname = (req.url || '/').split('?')[0];
        const entry = routes[pathname];
        if (!entry) return next();
        const method = (req.method || 'GET').toUpperCase();
        const handler = entry[method];
        if (!handler) {
          res.statusCode = 405;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'Method not allowed.' }));
          return;
        }
        void runWebHandler(req, res, handler);
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  // Load .env / .env.local from the project root regardless of launch cwd
  const env = loadEnv(mode, ROOT_DIR, '');
  for (const [k, v] of Object.entries(env)) {
    if (!(k in process.env)) process.env[k] = v;
  }

  return {
    plugins: [react(), localApiPlugin()],
    server: {
      port: 5173,
      host: false,
    },
  };
});
