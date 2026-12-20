/* Ocean Cleanup — Team Co-op backend (Render Web Service entry).
   Logic lives in lib/core.js, shared with the Vercel function in api/team.js. */
'use strict';
const http = require('node:http');
const { WebSocketServer } = require('ws');
const { attachTeamServer, isAllowedOrigin, getStats } = require('./lib/core');

const PORT = process.env.PORT || 8080;
const HOST = '0.0.0.0';

const httpServer = http.createServer((req, res) => {
  if (req.url === '/health' || req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, service: 'ocean-cleanup-team', ...getStats(), uptime: Math.round(process.uptime()) }));
    return;
  }
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: false, error: 'not found' }));
});

const wss = new WebSocketServer({
  server: httpServer,
  verifyClient: (info, cb) => {
    if (isAllowedOrigin(info.req.headers.origin || '')) return cb(true);
    return cb(false, 403, 'Forbidden origin');
  },
});
attachTeamServer(wss);

httpServer.listen(PORT, HOST, () => {
  console.log(`ocean-cleanup-team listening on ${HOST}:${PORT}`);
});
