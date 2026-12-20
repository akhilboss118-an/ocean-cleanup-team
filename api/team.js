/* Ocean Cleanup — Team Co-op backend (Vercel Function entry).
   WebSocket endpoint: wss://<deployment>/api/team  ·  health: GET /api/team */
'use strict';
const { WebSocketServer } = require('ws');
const { attachTeamServer, isAllowedOrigin, getStats } = require('../lib/core');

const wss = new WebSocketServer({ noServer: true });
attachTeamServer(wss);

module.exports = (req, res) => {
  if (String(req.headers.upgrade || '').toLowerCase() === 'websocket') {
    if (!isAllowedOrigin(req.headers.origin || '')) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'forbidden origin' }));
      return;
    }
    wss.handleUpgrade(req, req.socket, Buffer.alloc(0), (ws) => wss.emit('connection', ws, req));
    return;
  }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: true, service: 'ocean-cleanup-team', ...getStats(), uptime: Math.round(process.uptime()) }));
};
