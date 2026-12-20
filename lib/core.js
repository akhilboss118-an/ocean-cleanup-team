/* Ocean Cleanup — Team Co-op backend core (shared by Render server.js and Vercel api/team.js).
   Speaks the JSON protocol in TEAM_BACKEND_API.md. In-memory state only. */
'use strict';

const MAX_PLAYERS = 4;
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CHAT_MAX = 200;
const NAME_MAX = 14;
const TEAM_NAME_MAX = 24;
const CHAT_RATE_MS = 1000;
const CODE_RETRY_LIMIT = 50;

/** clientId -> player {id, clientId, name, ws, teamCode, slotInTeam, ready, lastChat} */
const playersByClient = new Map();
/** playerId -> player */
const playersById = new Map();
/** code -> team {code,name,isPublic,hostId,status,max,players:[playerId...],missions:{},chat:[]} */
const teams = new Map();

const uid = (n) => Array.from({ length: n }, () => Math.random().toString(36)[2]).join('');
const sanitize = (v, max) => String(v == null ? '' : v).replace(/[<>&"'`]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
const newCode = () => {
  for (let i = 0; i < CODE_RETRY_LIMIT; i++) {
    const code = Array.from({ length: 5 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
    if (!teams.has(code)) return code;
  }
  return String(Date.now()).slice(-5);
};
const send = (player, t, data) => {
  if (player && player.ws && player.ws.readyState === 1) {
    try { player.ws.send(JSON.stringify(Object.assign({ t }, data || {}))); } catch { /* ignore */ }
  }
};
const err = (player, code, message) => send(player, 'error', { code, message });

function isAllowedOrigin(origin) {
  if (!origin) return true; // native clients / health checks
  if (origin === 'null') return true; // file:// preview pages
  return /(vercel\.app|localhost|127\.0\.0\.1|bosszone|onrender\.com)$/i.test(origin)
    || origin.includes('://localhost') || origin.includes('://127.0.0.1');
}

function lowestFreeSlot(team) {
  const used = new Set(team.players.map((pid) => playersById.get(pid)?.slotInTeam));
  for (let s = 0; s < MAX_PLAYERS; s++) if (!used.has(s)) return s;
  return -1;
}
function teamView(team) {
  const missions = {};
  for (const id in team.missions) {
    const m = team.missions[id];
    const vals = Object.values(m.by);
    const pct = /%/.test(m.unit || '');
    const total = pct
      ? Math.min(m.goal, Math.max(0, ...vals))
      : Math.min(m.goal, vals.reduce((a, b) => a + b, 0));
    missions[id] = { goal: m.goal, unit: m.unit, total, by: { ...m.by } };
  }
  return {
    code: team.code, name: team.name, isPublic: team.isPublic,
    hostId: team.hostId, status: team.status, max: MAX_PLAYERS, missions,
    players: team.players.map((pid) => {
      const p = playersById.get(pid);
      return { id: p.id, name: p.name, slot: p.slotInTeam ?? 0, ready: !!p.ready, online: !!(p.ws && p.ws.readyState === 1), pos: p.avatar || null };
    }),
  };
}
function broadcastState(team) {
  if (!team) return;
  const view = teamView(team);
  for (const pid of team.players) send(playersById.get(pid), 'team:state', { team: view });
}
function lobbyList() {
  return [...teams.values()]
    .filter((t) => t.isPublic && t.status === 'lobby')
    .map((t) => ({
      code: t.code, name: t.name, count: t.players.length, max: MAX_PLAYERS,
      host: (playersById.get(t.hostId) || {}).name || '?',
    }));
}
function broadcastList() {
  const list = lobbyList();
  for (const p of playersById.values()) if (!p.teamCode) send(p, 'team:list', { teams: list });
}
function sendListTo(player) { send(player, 'team:list', { teams: lobbyList() }); }
function addChat(team, entry) {
  team.chat.push(entry);
  if (team.chat.length > 60) team.chat = team.chat.slice(-60);
}
function broadcastChat(team, entry) {
  for (const pid of team.players) send(playersById.get(pid), 'team:chat', entry);
}
function removeFromTeam(player) {
  const team = player.teamCode && teams.get(player.teamCode);
  player.teamCode = null; player.slotInTeam = undefined; player.ready = false;
  if (!team) return;
  team.players = team.players.filter((pid) => pid !== player.id);
  for (const id in team.missions) delete team.missions[id].by[player.id];
  if (!team.players.length) { teams.delete(team.code); broadcastList(); return; }
  if (team.hostId === player.id) {
    const next = team.players.map((pid) => playersById.get(pid)).find((p) => p.ws && p.ws.readyState === 1) || playersById.get(team.players[0]);
    team.hostId = next.id;
  }
  broadcastState(team);
  broadcastList();
}
function joinTeam(player, team) {
  player.teamCode = team.code;
  player.slotInTeam = lowestFreeSlot(team);
  player.ready = false;
  team.players.push(player.id);
}

function attachTeamServer(wss) {
  wss.on('connection', (ws) => {
    let me = null; // player record bound to this socket
    const pingTimer = setInterval(() => { if (ws.readyState === 1) { try { ws.ping(); } catch { /* ignore */ } } }, 25000);

    ws.on('message', (raw) => {
      let m;
      try { m = JSON.parse(raw.toString()); } catch { return; }
      if (!m || typeof m.t !== 'string') return;

      if (m.t === 'hello') {
        const clientId = sanitize(m.clientId, 64) || uid(8);
        const name = sanitize(m.name, NAME_MAX) || 'Diver';
        let player = playersByClient.get(clientId);
        if (!player) {
          player = { id: 'p_' + uid(8), clientId, name, ws: null, teamCode: null, slotInTeam: undefined, ready: false, lastChat: 0 };
          playersByClient.set(clientId, player);
          playersById.set(player.id, player);
        } else {
          player.name = name;
          if (player.ws && player.ws !== ws) { try { const old = player.ws; player.ws = null; old.close(); } catch { /* ignore */ } }
        }
        player.ws = ws;
        me = player;
        send(player, 'welcome', { playerId: player.id });
        if (player.teamCode) {
          const team = teams.get(player.teamCode);
          if (team) { broadcastState(team); send(player, 'team:chat-log', { log: team.chat }); }
        } else {
          sendListTo(player);
        }
        return;
      }

      if (!me) return; // must say hello first
      const myTeam = () => (me.teamCode ? teams.get(me.teamCode) : null);

      switch (m.t) {
        case 'team:list':
          sendListTo(me);
          break;

        case 'team:create': {
          if (me.teamCode) return err(me, 'ALREADY_IN_TEAM', 'Leave your current team first.');
          const team = {
            code: newCode(),
            name: sanitize(m.name, TEAM_NAME_MAX) || `${me.name}'s Crew`,
            isPublic: !!m.isPublic, hostId: me.id, status: 'lobby',
            players: [], missions: {}, chat: [],
          };
          teams.set(team.code, team);
          joinTeam(me, team);
          addChat(team, { sys: 1, text: `${me.name} created the team` });
          broadcastState(team);
          send(me, 'team:chat-log', { log: team.chat });
          broadcastList();
          break;
        }

        case 'team:join': {
          if (me.teamCode) return err(me, 'ALREADY_IN_TEAM', 'Leave your current team first.');
          const code = String(m.code || '').toUpperCase().trim();
          const team = teams.get(code);
          if (!team) return err(me, 'TEAM_NOT_FOUND', 'No team with that code.');
          if (team.players.length >= MAX_PLAYERS) return err(me, 'TEAM_FULL', 'That team already has 4 players.');
          if (team.status !== 'lobby') return err(me, 'ALREADY_STARTED', 'That team has already started its mission run.');
          joinTeam(me, team);
          addChat(team, { sys: 1, text: `${me.name} joined` });
          broadcastState(team);
          send(me, 'team:chat-log', { log: team.chat });
          broadcastList();
          break;
        }

        case 'team:leave': {
          if (!myTeam()) return;
          const team = myTeam();
          removeFromTeam(me);
          send(me, 'team:left', { reason: 'left' });
          if (teams.has(team.code)) broadcastState(team);
          broadcastList();
          break;
        }

        case 'team:ready': {
          const team = myTeam(); if (!team) return;
          me.ready = !!m.ready;
          broadcastState(team);
          break;
        }

        case 'team:kick': {
          const team = myTeam(); if (!team) return;
          if (team.hostId !== me.id) return err(me, 'NOT_HOST', 'Only the host can kick players.');
          if (m.playerId === me.id) return;
          const target = playersById.get(m.playerId);
          if (!target || target.teamCode !== team.code) return;
          removeFromTeam(target);
          send(target, 'team:kicked', {});
          broadcastState(team);
          broadcastList();
          break;
        }

        case 'team:start': {
          const team = myTeam(); if (!team) return;
          if (team.hostId !== me.id) return err(me, 'NOT_HOST', 'Only the host can start.');
          const notReady = team.players.some((pid) => pid !== team.hostId && !playersById.get(pid)?.ready);
          if (notReady) return err(me, 'NOT_READY', 'Everyone must be ready.');
          team.status = 'playing';
          addChat(team, { sys: 1, text: 'Mission run started!' });
          broadcastState(team);
          for (const pid of team.players) send(playersById.get(pid), 'team:chat-log', { log: team.chat });
          broadcastList();
          break;
        }

        case 'team:end': {
          const team = myTeam(); if (!team) return;
          if (team.hostId !== me.id) return err(me, 'NOT_HOST', 'Only the host can end the run.');
          team.status = 'lobby';
          for (const pid of team.players) { const p = playersById.get(pid); if (p) p.ready = false; }
          broadcastState(team);
          broadcastList();
          break;
        }

        case 'team:chat': {
          const team = myTeam(); if (!team) return;
          const now = Date.now();
          if (now - (me.lastChat || 0) < CHAT_RATE_MS) return; // ~1 msg/s
          me.lastChat = now;
          const text = sanitize(m.text, CHAT_MAX);
          if (!text) return;
          const entry = { from: me.name, slot: me.slotInTeam ?? 0, text, ts: now };
          addChat(team, entry);
          broadcastChat(team, entry);
          break;
        }

        case 'avatar': {
          const team = myTeam(); if (!team) return;
          const now = Date.now();
          if (now - (me._avT || 0) < 50) return; // max ~20/s per player
          me._avT = now;
          const num = (v) => { const n = +v; return Number.isFinite(n) ? n : null; };
          const x = num(m.x), y = num(m.y), z = num(m.z), yaw = num(m.yaw);
          if (x === null || y === null || z === null || yaw === null) return;
          me.avatar = {
            x: Math.max(-4000, Math.min(4000, x)),
            y: Math.max(-200, Math.min(400, y)),
            z: Math.max(-4000, Math.min(4000, z)),
            yaw,
            mode: sanitize(m.mode, 12) || 'land',
          };
          for (const pid of team.players) {
            if (pid === me.id) continue;
            send(playersById.get(pid), 'avatar', { playerId: me.id, slot: me.slotInTeam ?? 0, name: me.name, ...me.avatar });
          }
          break;
        }

        case 'mission:progress': {
          const team = myTeam(); if (!team) return;
          const id = sanitize(m.missionId, 48);
          if (!id) return;
          const goal = Math.max(1, Math.round(+m.goal || 1));
          const unit = sanitize(m.unit, 24);
          const value = Math.max(0, +m.value || 0);
          const cur = team.missions[id] || (team.missions[id] = { goal, unit, by: {} });
          cur.goal = goal; cur.unit = unit;
          cur.by[me.id] = value;
          broadcastState(team);
          break;
        }

        default:
          break;
      }
    });

    ws.on('close', () => {
      clearInterval(pingTimer);
      if (!me) return;
      if (me.ws === ws) me.ws = null;
      const team = me.teamCode ? teams.get(me.teamCode) : null;
      if (team) {
        // host passes on disconnect; team stays for reconnects
        if (team.hostId === me.id && team.players.length > 1) {
          const next = team.players.map((pid) => playersById.get(pid)).find((p) => p && p !== me && p.ws && p.ws.readyState === 1);
          if (next) team.hostId = next.id;
        }
        broadcastState(team);
      }
    });
  });
  return wss;
}

function getStats() {
  return { teams: teams.size, players: playersById.size };
}

module.exports = { attachTeamServer, isAllowedOrigin, getStats };
