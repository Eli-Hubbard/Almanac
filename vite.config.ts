import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function localIcsProxy(): Plugin {
  return {
    name: 'local-ics-proxy',
    configureServer(server) {
      server.middlewares.use('/api/ics-feed', async (req, res) => {
        try {
          const parsedReq = new URL(req.url || '/', 'http://localhost');
          const rawUrl = (parsedReq.searchParams.get('url') || '').trim().replace(/^webcals?:\/\//i, 'https://');
          let target: URL;
          try {
            target = new URL(rawUrl);
          } catch {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'Enter a valid https:// or webcal:// calendar feed URL.' }));
            return;
          }
          if (target.protocol !== 'https:' && target.protocol !== 'http:') {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'Only http(s) and webcal calendar URLs are supported.' }));
            return;
          }
          const h = target.hostname.toLowerCase();
          if (h === 'localhost' || h === '127.0.0.1' || h.endsWith('.local') || h.startsWith('192.168.') || h.startsWith('10.')) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'Local/private calendar URLs are blocked.' }));
            return;
          }

          const upstream = await fetch(target.toString(), {
            headers: {
              Accept: 'text/calendar, text/plain;q=0.9, */*;q=0.1',
              'User-Agent': 'Almanac-Calendar-Sync/1.0',
            },
          });
          if (!upstream.ok) {
            res.statusCode = 502;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: `Calendar provider returned HTTP ${upstream.status}.` }));
            return;
          }
          const text = await upstream.text();
          if (!text.includes('BEGIN:VCALENDAR')) {
            res.statusCode = 422;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'That URL did not return a valid .ics calendar file.' }));
            return;
          }
          res.statusCode = 200;
          res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
          res.end(text);
        } catch {
          res.statusCode = 504;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'Could not reach that calendar feed right now.' }));
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), localIcsProxy()],
  server: {
    port: 5173,
    host: true,
  },
});
