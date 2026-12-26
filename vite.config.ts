import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { GET as handleIcsFeed } from './api/ics-feed';

function localIcsProxy(): Plugin {
  return {
    name: 'local-ics-proxy',
    configureServer(server) {
      server.middlewares.use('/api/ics-feed', async (req, res) => {
        try {
          const fullUrl = new URL(req.url || '/', 'http://127.0.0.1:5173');
          const response = await handleIcsFeed(new Request(fullUrl.toString()));
          res.statusCode = response.status;
          response.headers.forEach((v, k) => res.setHeader(k, v));
          res.end(await response.text());
        } catch {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'Local calendar proxy error.' }));
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), localIcsProxy()],
  server: {
    port: 5173,
    host: false,
  },
});
