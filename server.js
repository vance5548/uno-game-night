'use strict';

/* =========================================================
   ONE — Game Night server
   Serves the static game and runs online rooms over WebSocket.
   Online games are server-authoritative; bot-only games run
   entirely in the browser and do not need a room.
   ========================================================= */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname;

const COLORS = ['red', 'yellow', 'green', 'blue'];
const COLOR_NAMES = { red: 'Red', yellow: 'Yellow', green: 'Green', blue: 'Blue' };
const ACTION_NAMES = { skip: 'Skip', reverse: 'Reverse', draw2: 'Draw Two', wild: 'Wild', wild4: 'Wild Draw Four' };
const HUMAN_AVATARS = ['😎', '🐯', '🐸', '🦄', '🐨', '🦁'];
const BOTS = [
  { name: 'Mia', avatar: '🦊' },
  { name: 'Leo', avatar: '🐻' },
  { name: 'Zoe', avatar: '🐼' },
];
const UNO_WINDOW_MS = 2800;
const BOT_THINK_MIN = 720;
const BOT_THINK_MAX = 1080;
const RECONNECT_GRACE_MS = 45000;
const AUTO_START_DELAY_MS = 650;
const BOT_CATCH_MIN = 1200;
const BOT_CATCH_MAX = 2300;
const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const STATIC_FILES = new Map([
  ['/', 'index.html'],
  ['/index.html', 'index.html'],
  ['/styles.css', 'styles.css'],
  ['/styles-2.css', 'styles-2.css'],
  ['/styles-3.css', 'styles-3.css'],
  ['/game.js', 'game.js'],
  ['/game-2.js', 'game-2.js'],
  ['/manifest.webmanifest', 'manifest.webmanifest'],
  ['/sw.js', 'sw.js'],
  ['/icons/icon-192.png', 'icons/icon-192.png'],
  ['/icons/icon-512.png', 'icons/icon-512.png'],
  ['/icons/icon-maskable-512.png', 'icons/icon-maskable-512.png'],
  ['/icons/apple-touch-icon.png', 'icons/apple-touch-icon.png'],
]);
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
};

/* ============ HTTP ============ */
const server = http.createServer((req, res) => {
  let pathname = '/';
  try {
    pathname = new URL(req.url, 'http://localhost').pathname;
  } catch (e) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad request');
    return;
  }

  if (pathname === '/healthz') {
    const body = JSON.stringify({ ok: true, rooms: [...rooms.values()].filter((r) => !r.closed).length });
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(body);
    return;
  }

  const file = STATIC_FILES.get(pathname);
  if (!file) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }

  fs.readFile(path.join(ROOT, file), (err, data) => {
    if (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Could not load the game files.');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    if (req.method === 'HEAD') res.end();
    else res.end(data);
  });
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });

/* ============ SMALL HELPERS ============ */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const randInt = (n) => Math.floor(Math.random() * n);
const randItem = (arr) => arr[randInt(arr.length)];

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randInt(i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function cleanName(raw) {
  const name = String(raw == null ? '' : raw)
    .replace(/[\u0000-\u001f\u007f<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 16);
  return name || 'Player';
}

function makeRoomCode() {
  let code = '';
  for (let i = 0; i < 4; i++) code += ROOM_CODE_CHARS[crypto.randomInt(ROOM_CODE_CHARS.length)];
  return code;
}

function send(ws, payload) {
  if (!ws || ws.readyState !== 1) return;
  try {
    ws.send(JSON.stringify(payload));
  } catch (e) { /* client went away */ }
}

function sendError(ws, code, message) {
  send(ws, { type: 'error', code, message });
}

/* ============ CARDS & RULES ============ */
function makeCard(color, kind, value) {
  return { id: ++cardSeq, color, kind, value: value === undefined ? kind : value };
}

let cardSeq = 0;
let botSeq = 0;

function buildDeck() {
  const deck = [];
  for (const color of COLORS) {
    deck.push(makeCard(color, 'number', 0));
    for (let v = 1; v <= 9; v++) {
      deck.push(makeCard(color, 'number', v));
      deck.push(makeCard(color, 'number', v));
    }
    for (const kind of ['skip', 'reverse', 'draw2']) {
      deck.push(makeCard(color, kind));
      deck.push(makeCard(color, kind));
    }
  }
  for (let i = 0; i < 4; i++) {
    deck.push(makeCard('wild', 'wild'));
    deck.push(makeCard('wild', 'wild4'));
  }
  return shuffle(deck);
}

function cardName(card) {
  if (card.kind === 'number') return `${COLOR_NAMES[card.color]} ${card.value}`;
  if (card.kind === 'wild') return 'Wild';
  if (card.kind === 'wild4') return 'Wild Draw Four';
  return `${COLOR_NAMES[card.color]} ${ACTION_NAMES[card.kind]}`;
}

function topCard(eng) {
  return eng.discard[eng.discard.length - 1] || null;
}

function nextIndex(eng, from, n) {
  return (from + eng.direction + n) % n;
}

function isCardPlayable(card, hand, color, top, pendingDraw = 0) {
  if (!top) return false;
  // A Draw Two on the table can be answered with a Wild Draw Four, whatever color cards the player holds.
  if (pendingDraw > 0) return top.kind === 'draw2' && card.kind === 'wild4';
  if (card.kind === 'wild') return true;
  if (card.kind === 'wild4') return !hand.some((c) => c.id !== card.id && c.color === color);
  if (card.color === color) return true;
  if (card.kind === 'number') return top.kind === 'number' && card.value === top.value;
  return card.kind === top.kind;
}

function refillDeck(eng) {
  if (eng.discard.length <= 1) return;
  const top = eng.discard.pop();
  const rest = eng.discard.splice(0);
  eng.deck = shuffle(rest);
  eng.discard = [top];
}

function drawFromDeck(eng) {
  if (!eng.deck.length) refillDeck(eng);
  if (!eng.deck.length) return null;
  return eng.deck.pop();
}

function pickBestColor(hand) {
  const counts = { red: 0, yellow: 0, green: 0, blue: 0 };
  for (const c of hand) if (counts[c.color] !== undefined) counts[c.color]++;
  let best = COLORS[0];
  for (const color of COLORS) if (counts[color] > counts[best]) best = color;
  const tied = COLORS.filter((c) => counts[c] === counts[best]);
  return counts[best] === 0 ? randItem(COLORS) : randItem(tied);
}

function chooseBotPlay(eng, room, idx, options) {
  const player = room.players[idx];
  const n = room.players.length;
  const next = room.players[nextIndex(eng, idx, n)];
  const nextCount = next.hand.length;
  let best = null;
  let bestScore = -Infinity;

  for (const card of options) {
    let score = 0;
    const remaining = player.hand.length - 1;
    if (remaining === 0) score += 10000;
    if (card.kind === 'number') score += 40 + card.value * 2;
    if (card.kind === 'reverse') score += 92 + (n === 2 ? 35 : 0);
    if (card.kind === 'skip') score += 120;
    if (card.kind === 'draw2') score += 160;
    if (card.kind === 'wild') score += 110;
    if (card.kind === 'wild4') score += 190;
    if (nextCount <= 2) {
      if (card.kind === 'draw2') score += 190;
      if (card.kind === 'skip') score += 150;
      if (card.kind === 'wild4') score += 260;
    }
    if (nextCount === 1 && (card.kind === 'wild4' || card.kind === 'draw2' || card.kind === 'skip')) score += 120;
    score += player.hand.filter((c) => c.id !== card.id && c.color === card.color).length * 9;
    if ((card.kind === 'wild' || card.kind === 'wild4') && remaining > 1) score -= 70;
    if (remaining === 1 && (card.kind === 'wild' || card.kind === 'wild4')) score -= 40;
    score += Math.random() * 10;
    if (score > bestScore) {
      bestScore = score;
      best = card;
    }
  }

  let chosenColor = null;
  if (best.kind === 'wild' || best.kind === 'wild4') {
    chosenColor = pickBestColor(player.hand.filter((c) => c.id !== best.id));
  }
  return { card: best, chosenColor };
}

/* ============ ROOMS ============ */
/** @type {Map<string, any>} */
const rooms = new Map();

function createHuman(room, name) {
  const humanCount = room.players.filter((p) => !p.isBot).length;
  return {
    id: 'p_' + crypto.randomBytes(6).toString('hex'),
    name: cleanName(name),
    avatar: HUMAN_AVATARS[humanCount % HUMAN_AVATARS.length],
    isBot: false,
    connected: true,
    token: crypto.randomBytes(18).toString('hex'),
    ws: null,
    disconnectTimer: null,
    hand: [],
    unoCalled: false,
  };
}

function createBot() {
  const b = BOTS[botSeq % BOTS.length];
  botSeq++;
  return {
    id: 'b_' + botSeq + '_' + crypto.randomBytes(3).toString('hex'),
    name: b.name,
    avatar: b.avatar,
    isBot: true,
    connected: true,
    token: null,
    ws: null,
    disconnectTimer: null,
    hand: [],
    unoCalled: false,
  };
}

function attachSocket(room, player, ws) {
  player.ws = ws;
  player.connected = true;
  ws.meta = { code: room.code, playerId: player.id };
}

function getMember(ws) {
  if (!ws || !ws.meta) return null;
  const room = rooms.get(ws.meta.code);
  if (!room || room.closed) return null;
  const player = room.players.find((p) => p.id === ws.meta.playerId && p.ws === ws && !p.isBot);
  if (!player) return null;
  return { room, player };
}

function makeRoomView(room, viewer) {
  return {
    code: room.code,
    maxPlayers: room.maxPlayers,
    phase: room.phase,
    isHost: room.hostId === viewer.id,
    players: room.players.map((p) => ({
      name: p.name,
      avatar: p.avatar,
      isBot: !!p.isBot,
      connected: p.isBot ? true : !!p.connected,
      isHost: p.id === room.hostId,
      isYou: p.id === viewer.id,
    })),
  };
}

function makeGameView(room, viewer) {
  const eng = room.engine;
  const n = room.players.length;
  const vi = Math.max(0, room.players.findIndex((p) => p.id === viewer.id));
  const order = Array.from({ length: n }, (_, k) => (vi + k) % n);
  const players = order.map((ci, k) => {
    const p = room.players[ci];
    return {
      id: k,
      name: p.name,
      avatar: p.avatar,
      isBot: !!p.isBot,
      connected: p.isBot ? true : !!p.connected,
      handCount: p.hand ? p.hand.length : 0,
      hand: k === 0 ? (p.hand || []) : null,
      unoCalled: !!p.unoCalled,
    };
  });
  const myTurn = eng.current === vi;
  const pendingPlayer = eng.pendingUnoIdx !== null ? room.players[eng.pendingUnoIdx] : null;
  return {
    round: room.round,
    phase: eng.phase,
    players,
    current: (eng.current - vi + n) % n,
    direction: eng.direction,
    deckCount: eng.deck.length,
    discard: eng.discard.slice(-3),
    currentColor: eng.currentColor,
    winner: eng.winner === null ? null : (eng.winner - vi + n) % n,
    hasDrawn: myTurn && eng.hasDrawn,
    drawnCardId: myTurn ? eng.drawnCardId : null,
    pendingDraw: myTurn ? (eng.pendingDraw || 0) : 0,
    busy: eng.busy,
    justPlayed: eng.justPlayed,
    pendingUno: eng.pendingUnoIdx === vi,
    pendingUnoFor: pendingPlayer ? pendingPlayer.name : null,
    rematchReady: room.rematchReady.has(viewer.id),
  };
}

function personalizeEvents(events, viewerId) {
  const out = [];
  for (const ev of events) {
    if (ev.for && ev.for !== viewerId) continue;
    if (ev.except && ev.except === viewerId) continue;
    if (ev.roundEnd) {
      const won = ev.winnerId === viewerId;
      out.push({ sound: won ? 'win' : 'lose' });
      if (won) out.push({ confetti: true });
      continue;
    }
    const copy = { ...ev };
    delete copy.for;
    delete copy.except;
    out.push(copy);
  }
  return out;
}

function syncRoom(room, events = []) {
  if (!room || room.closed) return;
  for (const p of room.players) {
    if (p.isBot || !p.ws || p.ws.readyState !== 1) continue;
    send(p.ws, {
      type: 'sync',
      room: makeRoomView(room, p),
      view: room.phase === 'lobby' ? null : makeGameView(room, p),
      events: personalizeEvents(events, p.id),
    });
  }
}

function closeRoom(room) {
  if (!room || room.closed) return;
  room.closed = true;
  clearTimeout(room.autoStartTimer);
  room.autoStartTimer = null;
  const eng = room.engine;
  if (eng) {
    clearTimeout(eng.pendingUnoTimer);
    clearTimeout(eng.pendingBotTimer);
    eng.pendingUnoTimer = null;
    eng.pendingBotTimer = null;
    const done = eng.pendingUnoResolve;
    eng.pendingUnoResolve = null;
    eng.pendingUnoIdx = null;
    if (done) done('expired');
  }
  for (const p of room.players) {
    clearTimeout(p.disconnectTimer);
    p.disconnectTimer = null;
    if (p.ws) {
      const ws = p.ws;
      p.ws = null;
      if (ws.meta) ws.meta = null;
      send(ws, { type: 'error', code: 'ROOM_CLOSED', message: 'The room has closed.' });
    }
  }
  rooms.delete(room.code);
}

/* ============ LOBBY / ROOM MANAGEMENT ============ */
function transferHost(room, leavingPlayer) {
  if (room.hostId !== leavingPlayer.id) return;
  const next = room.players.find((p) => p.id !== leavingPlayer.id && !p.isBot && p.connected)
    || room.players.find((p) => p.id !== leavingPlayer.id && !p.isBot)
    || null;
  room.hostId = next ? next.id : null;
}

function removeLobbyPlayer(room, player) {
  clearTimeout(room.autoStartTimer);
  room.autoStartTimer = null;
  const idx = room.players.indexOf(player);
  if (idx !== -1) room.players.splice(idx, 1);
  transferHost(room, player);
  player.ws = null;
  clearTimeout(player.disconnectTimer);
  player.disconnectTimer = null;
  if (!room.players.length) {
    closeRoom(room);
    return { closed: true };
  }
  syncRoom(room, [{ toast: `${player.name} left the room.` }]);
  return { closed: false };
}

/**
 * Turn a human seat into a bot seat in a running or finished round.
 * Keeps all player indexes stable so the cards already dealt stay valid.
 */
function convertToBot(room, player) {
  const idx = room.players.indexOf(player);
  if (idx === -1) return { closed: true, needsBotTurn: false };
  clearTimeout(player.disconnectTimer);
  player.disconnectTimer = null;
  player.ws = null;
  player.isBot = true;
  player.token = null;
  player.connected = true;
  room.rematchReady.delete(player.id);
  transferHost(room, player);

  const eng = room.engine;
  let needsBotTurn = false;
  if (eng) {
    if (eng.pendingUnoIdx === idx) {
      player.unoCalled = true;
      eng.pendingUnoIdx = null;
      const done = eng.pendingUnoResolve;
      if (done) done('called');
    }
    if (room.phase === 'playing' && eng.phase === 'playing' && eng.current === idx && !eng.busy) {
      needsBotTurn = true;
    }
  }
  room.lastActivity = Date.now();

  if (!room.players.some((p) => !p.isBot)) {
    closeRoom(room);
    return { closed: true, needsBotTurn: false };
  }
  return { closed: false, needsBotTurn };
}

function takeOverWithBot(room, player, message) {
  const res = convertToBot(room, player);
  if (res.closed) return res;
  syncRoom(room, [{ toast: message }]);
  if (res.needsBotTurn) startTurn(room);
  maybeStartRematch(room);
  return res;
}

function detachSocketQuietly(ws) {
  const member = getMember(ws);
  if (!member) return;
  const { room, player } = member;
  ws.meta = null;
  player.ws = null;
  if (room.phase === 'lobby') {
    removeLobbyPlayer(room, player);
  } else {
    takeOverWithBot(room, player, `${player.name} left. A bot takes over.`);
  }
}

function maybeAutoStart(room) {
  if (room.closed || room.phase !== 'lobby') return;
  if (room.players.length !== room.maxPlayers) return;
  clearTimeout(room.autoStartTimer);
  room.autoStartTimer = setTimeout(() => {
    room.autoStartTimer = null;
    if (room.closed || room.phase !== 'lobby') return;
    if (room.players.length === room.maxPlayers) startGame(room);
  }, AUTO_START_DELAY_MS);
}

function maybeStartRematch(room) {
  if (!room || room.closed || room.phase !== 'gameover') return;
  const humans = room.players.filter((p) => !p.isBot && p.connected);
  if (!humans.length) return;
  if (humans.every((p) => room.rematchReady.has(p.id))) {
    startGame(room);
  } else {
    syncRoom(room, []);
  }
}

/* ============ GAME FLOW ============ */
function active(room, token) {
  return !room.closed
    && room.phase === 'playing'
    && room.engine
    && room.engine.phase === 'playing'
    && room.engine.turnToken === token;
}

function startGame(room) {
  if (!room || room.closed) return;
  clearTimeout(room.autoStartTimer);
  room.autoStartTimer = null;

  // Before a rematch, any player who did not come back is run by a bot.
  if (room.round > 0) {
    for (const p of room.players) {
      if (!p.isBot && !p.connected) {
        clearTimeout(p.disconnectTimer);
        p.disconnectTimer = null;
        p.isBot = true;
        p.token = null;
        p.connected = true;
        p.ws = null;
        room.rematchReady.delete(p.id);
        if (room.hostId === p.id) room.hostId = null;
      }
    }
  }

  const host = room.players.find((p) => p.id === room.hostId && !p.isBot && p.connected)
    || room.players.find((p) => !p.isBot && p.connected);
  if (!host) {
    closeRoom(room);
    return;
  }
  room.hostId = host.id;

  while (room.players.length < room.maxPlayers) {
    room.players.push(createBot());
  }

  room.round += 1;
  room.phase = 'playing';
  room.rematchReady.clear();

  const eng = {
    phase: 'playing',
    current: 0,
    direction: 1,
    currentColor: null,
    deck: buildDeck(),
    discard: [],
    busy: true,
    winner: null,
    hasDrawn: false,
    drawnCardId: null,
    justPlayed: false,
    pendingDraw: 0,
    pendingUnoIdx: null,
    pendingUnoResolve: null,
    pendingUnoTimer: null,
    pendingBotTimer: null,
    turnToken: 0,
  };
  room.engine = eng;

  for (const p of room.players) {
    p.hand = [];
    p.unoCalled = false;
  }
  for (let round = 0; round < 7; round++) {
    for (const p of room.players) p.hand.push(eng.deck.pop());
  }
  let starter = eng.deck.pop();
  while (starter.kind !== 'number') {
    eng.deck.unshift(starter);
    starter = eng.deck.pop();
  }
  eng.discard.push(starter);
  eng.currentColor = starter.color;
  eng.current = (room.round - 1) % room.players.length;
  room.lastActivity = Date.now();
  startTurn(room);
}

function startTurn(room) {
  if (room.closed) return;
  const eng = room.engine;
  if (!eng || eng.phase !== 'playing') return;
  const token = ++eng.turnToken;
  eng.busy = false;
  eng.hasDrawn = false;
  eng.drawnCardId = null;
  eng.justPlayed = false;
  eng.pendingUnoIdx = null;

  const cur = room.players[eng.current];
  if (!cur) return;
  if (cur.isBot) {
    eng.busy = true;
    syncRoom(room, []);
    runBotTurn(room, token).catch((err) => console.error('Bot turn failed:', err));
  } else {
    if (cur.hand.length > 1) cur.unoCalled = false;
    syncRoom(room, []);
  }
}

async function runBotTurn(room, token) {
  const eng = room.engine;
  if (!active(room, token)) return;
  const idx = eng.current;
  const player = room.players[idx];
  await sleep(BOT_THINK_MIN + Math.random() * (BOT_THINK_MAX - BOT_THINK_MIN));
  if (!active(room, token) || eng.current !== idx) return;

  if (eng.pendingDraw > 0) {
    const counters = player.hand.filter((c) => isCardPlayable(c, player.hand, eng.currentColor, topCard(eng), eng.pendingDraw));
    if (counters.length) {
      const choice = chooseBotPlay(eng, room, idx, counters);
      await resolvePlay(room, idx, choice.card, choice.chosenColor, token);
      return;
    }
    const count = eng.pendingDraw;
    eng.pendingDraw = 0;
    await applyDraw(room, idx, count, true);
    if (!active(room, token)) return;
    syncRoom(room, [{ toast: `${player.name} draws ${count} and loses the turn.` }]);
    await sleep(420);
    if (!active(room, token)) return;
    eng.current = nextIndex(eng, idx, room.players.length);
    startTurn(room);
    return;
  }

  let options = player.hand.filter((c) => isCardPlayable(c, player.hand, eng.currentColor, topCard(eng), 0));

  if (!options.length) {
    const drawn = drawFromDeck(eng);
    if (drawn) {
      player.hand.push(drawn);
      if (player.hand.length > 1) player.unoCalled = false;
    }
    syncRoom(room, drawn ? [{ sound: 'draw' }] : []);
    await sleep(430);
    if (!active(room, token)) return;
    if (drawn && isCardPlayable(drawn, player.hand, eng.currentColor, topCard(eng), 0)) {
      options = [drawn];
    } else {
      if (drawn) {
        syncRoom(room, [{ toast: `${player.name} drew a card.` }]);
        await sleep(360);
        if (!active(room, token)) return;
      }
      eng.current = nextIndex(eng, idx, room.players.length);
      startTurn(room);
      return;
    }
  }

  const choice = chooseBotPlay(eng, room, idx, options);
  await resolvePlay(room, idx, choice.card, choice.chosenColor, token);
}

async function resolvePlay(room, playerIdx, card, chosenColor, token) {
  if (!active(room, token)) return;
  const eng = room.engine;
  const player = room.players[playerIdx];
  const handIndex = player.hand.findIndex((c) => c.id === card.id);
  if (handIndex === -1) return;

  player.hand.splice(handIndex, 1);
  eng.discard.push(card);
  eng.currentColor = chosenColor || card.color;
  eng.justPlayed = true;
  eng.hasDrawn = false;
  eng.drawnCardId = null;
  eng.pendingDraw = 0;
  eng.busy = true;
  eng.pendingUnoIdx = null;

  const events = [{ sound: 'playCard' }];
  if (chosenColor) events.push({ toast: `${player.name} chose ${COLOR_NAMES[chosenColor]}.` });
  syncRoom(room, events);

  await sleep(320);
  if (!active(room, token)) return;
  eng.justPlayed = false;

  if (player.hand.length === 0) {
    // Even on the winning card, Draw Two / Wild Draw Four still make the next player draw.
    if (card.kind === 'draw2' || card.kind === 'wild4') {
      const count = card.kind === 'draw2' ? 2 : 4;
      const victim = nextIndex(eng, playerIdx, room.players.length);
      await applyDraw(room, victim, count, true);
      if (!active(room, token)) return;
    }
    endRound(room, playerIdx);
    return;
  }
  if (player.hand.length > 1) player.unoCalled = false;

  if (player.isBot && player.hand.length === 1) {
    player.unoCalled = true;
    syncRoom(room, [{ sound: 'uno' }, { toast: `${player.name}: ONE!`, kind: 'good' }]);
  }

  if (!player.isBot && player.hand.length === 1 && !player.unoCalled) {
    eng.pendingUnoIdx = playerIdx;
    syncRoom(room, []);
    const result = await waitForUnoWindow(room);
    if (!active(room, token)) return;

    if (result.type === 'caught') {
      const fallback = room.players[nextIndex(eng, playerIdx, room.players.length)];
      const catcher = room.players.find((p) => p.id === result.caughtById) || fallback;
      const before = player.hand.length;
      await applyDraw(room, playerIdx, 2, true);
      if (!active(room, token)) return;
      if (player.hand.length > before) {
        player.unoCalled = false;
        syncRoom(room, [
          { sound: 'penalty' },
          { toast: `You forgot ONE — ${catcher.name} caught you. Draw 2.`, kind: 'bad', for: player.id },
          { toast: `${catcher.name} caught ${player.name} without ONE — draw 2.`, except: player.id },
        ]);
        await sleep(520);
        if (!active(room, token)) return;
      }
    } else if (result.type === 'expired') {
      player.unoCalled = true;
    }
  }

  let next = nextIndex(eng, playerIdx, room.players.length);

  if (card.kind === 'skip') {
    syncRoom(room, [{ toast: `${room.players[next].name} is skipped.` }]);
    next = nextIndex(eng, next, room.players.length);
  } else if (card.kind === 'reverse') {
    if (room.players.length === 2) {
      next = nextIndex(eng, next, room.players.length);
      syncRoom(room, [{ toast: 'Reverse acts like Skip with 2 players.' }]);
    } else {
      eng.direction *= -1;
      next = nextIndex(eng, playerIdx, room.players.length);
      syncRoom(room, [{ toast: 'Direction reversed!' }]);
    }
  } else if (card.kind === 'draw2') {
    // The next player gets one chance to answer with a Wild Draw Four.
    eng.pendingDraw = 2;
    const victimPlayer = room.players[next];
    syncRoom(room, [
      { toast: 'Draw Two! Play a Wild Draw Four or draw 2.', kind: 'bad', for: victimPlayer.id },
      { toast: `${victimPlayer.name} must answer the Draw Two.`, except: victimPlayer.id },
    ]);
  } else if (card.kind === 'wild4') {
    const count = 4;
    const victim = next;
    const victimPlayer = room.players[victim];
    await applyDraw(room, victim, count, true);
    if (!active(room, token)) return;
    syncRoom(room, [
      { toast: `You draw ${count} and lose your turn.`, kind: 'bad', for: victimPlayer.id },
      { toast: `${victimPlayer.name} draws ${count} and loses the turn.`, except: victimPlayer.id },
    ]);
    await sleep(420);
    if (!active(room, token)) return;
    next = nextIndex(eng, victim, room.players.length);
  }

  syncRoom(room, []);
  await sleep(430);
  if (!active(room, token)) return;
  eng.current = next;
  startTurn(room);
}

async function applyDraw(room, playerIdx, count, doSound) {
  const eng = room.engine;
  if (!eng) return 0;
  const player = room.players[playerIdx];
  let drawn = 0;
  for (let i = 0; i < count; i++) {
    const card = drawFromDeck(eng);
    if (!card) break;
    player.hand.push(card);
    drawn++;
  }
  if (drawn && player.hand.length > 1) player.unoCalled = false;
  syncRoom(room, drawn && doSound ? [{ sound: 'draw' }] : []);
  await sleep(340);
  return drawn;
}

function waitForUnoWindow(room) {
  const eng = room.engine;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (type, caughtById = null) => {
      if (settled) return;
      settled = true;
      clearTimeout(eng.pendingUnoTimer);
      clearTimeout(eng.pendingBotTimer);
      eng.pendingUnoTimer = null;
      eng.pendingBotTimer = null;
      eng.pendingUnoResolve = null;
      if (eng.pendingUnoIdx !== null) eng.pendingUnoIdx = null;
      resolve({ type, caughtById });
    };
    eng.pendingUnoResolve = finish;
    const offenderIdx = eng.pendingUnoIdx;
    const botCatcher = room.players.find((p, i) => i !== offenderIdx && p.isBot);
    if (botCatcher) {
      eng.pendingBotTimer = setTimeout(() => {
        finish('caught', botCatcher.id);
      }, BOT_CATCH_MIN + Math.random() * (BOT_CATCH_MAX - BOT_CATCH_MIN));
    }
    eng.pendingUnoTimer = setTimeout(() => finish('expired'), UNO_WINDOW_MS);
  });
}

function endRound(room, winnerIdx) {
  const eng = room.engine;
  eng.phase = 'gameover';
  eng.winner = winnerIdx;
  eng.turnToken++;
  eng.busy = true;
  eng.pendingDraw = 0;
  eng.hasDrawn = false;
  eng.drawnCardId = null;
  eng.justPlayed = false;
  clearTimeout(eng.pendingUnoTimer);
  clearTimeout(eng.pendingBotTimer);
  eng.pendingUnoTimer = null;
  eng.pendingBotTimer = null;
  const pending = eng.pendingUnoResolve;
  eng.pendingUnoResolve = null;
  eng.pendingUnoIdx = null;
  if (pending) pending('expired');

  room.phase = 'gameover';
  room.rematchReady.clear();
  room.lastActivity = Date.now();
  const winner = room.players[winnerIdx];
  syncRoom(room, [{ roundEnd: true, winnerId: winner ? winner.id : null }]);
}

/* ============ HUMAN ACTIONS ============ */
function handlePlay(ws, room, player, msg) {
  const eng = room.engine;
  if (room.phase !== 'playing' || !eng || eng.phase !== 'playing') {
    sendError(ws, 'GAME_OVER', 'This round is already over.');
    return;
  }
  const idx = room.players.indexOf(player);
  if (idx !== eng.current) {
    sendError(ws, 'NOT_YOUR_TURN', 'Hold on — it is not your turn yet.');
    return;
  }
  if (eng.pendingUnoIdx === idx) {
    sendError(ws, 'CALL_UNO', 'Tap ONE! first — quick!');
    return;
  }
  if (eng.busy) {
    sendError(ws, 'BUSY', 'Hold on — wait for the last move to finish.');
    return;
  }
  const card = player.hand.find((c) => c.id === Number(msg.cardId));
  if (!card) {
    sendError(ws, 'CARD_MISSING', 'That card is no longer in your hand.');
    return;
  }
  if (eng.hasDrawn && card.id !== eng.drawnCardId) {
    sendError(ws, 'DRAWN_ONLY', 'You can only play the card you just drew.');
    return;
  }
  if (!isCardPlayable(card, player.hand, eng.currentColor, topCard(eng), eng.pendingDraw || 0)) {
    if (eng.pendingDraw > 0) {
      sendError(ws, 'DRAW_TWO', 'Draw Two on the table. Play a Wild Draw Four or draw 2.');
    } else if (card.kind === 'wild4' && player.hand.some((c) => c.id !== card.id && c.color === eng.currentColor)) {
      sendError(ws, 'BAD_WILD4', `Wild Draw Four only works when you have no ${COLOR_NAMES[eng.currentColor]} cards.`);
    } else {
      sendError(ws, 'BAD_PLAY', 'That card does not match the color or symbol.');
    }
    return;
  }
  let chosenColor = null;
  if (card.kind === 'wild' || card.kind === 'wild4') {
    if (!COLORS.includes(msg.color)) {
      sendError(ws, 'PICK_COLOR', 'Pick a color first.');
      return;
    }
    chosenColor = msg.color;
  }
  eng.busy = true;
  const token = eng.turnToken;
  resolvePlay(room, idx, card, chosenColor, token).catch((err) => console.error('resolvePlay failed:', err));
}

function handleDraw(ws, room, player) {
  const eng = room.engine;
  if (room.phase !== 'playing' || !eng || eng.phase !== 'playing') {
    sendError(ws, 'GAME_OVER', 'This round is already over.');
    return;
  }
  const idx = room.players.indexOf(player);
  if (idx !== eng.current) {
    sendError(ws, 'NOT_YOUR_TURN', 'Hold on — it is not your turn yet.');
    return;
  }
  if (eng.pendingUnoIdx === idx) {
    sendError(ws, 'CALL_UNO', 'Tap ONE! first — quick!');
    return;
  }
  if (eng.busy) {
    sendError(ws, 'BUSY', 'Hold on — wait for the last move to finish.');
    return;
  }
  if (eng.pendingDraw > 0) {
    eng.busy = true;
    drawForPenalty(room, idx, eng.turnToken).catch((err) => console.error('draw failed:', err));
    return;
  }
  if (eng.hasDrawn) {
    sendError(ws, 'ALREADY_DREW', 'You already drew a card. Play it or pass.');
    return;
  }
  eng.busy = true;
  drawForHuman(room, idx, eng.turnToken).catch((err) => console.error('draw failed:', err));
}

async function drawForPenalty(room, idx, token) {
  if (!active(room, token)) return;
  const eng = room.engine;
  const player = room.players[idx];
  const count = eng.pendingDraw;
  eng.pendingDraw = 0;
  await applyDraw(room, idx, count, true);
  if (!active(room, token)) return;
  syncRoom(room, [
    { toast: `You draw ${count} and lose your turn.`, kind: 'bad', for: player.id },
    { toast: `${player.name} draws ${count} and loses the turn.`, except: player.id },
  ]);
  await sleep(420);
  if (!active(room, token)) return;
  eng.current = nextIndex(eng, idx, room.players.length);
  startTurn(room);
}

async function drawForHuman(room, idx, token) {
  if (!active(room, token)) return;
  const eng = room.engine;
  const player = room.players[idx];
  const card = drawFromDeck(eng);

  if (!card) {
    syncRoom(room, [{ toast: 'The draw pile is empty. Turn passes.' }]);
    await sleep(650);
    if (!active(room, token)) return;
    eng.current = nextIndex(eng, idx, room.players.length);
    startTurn(room);
    return;
  }

  player.hand.push(card);
  if (player.hand.length > 1) player.unoCalled = false;
  eng.hasDrawn = true;
  eng.drawnCardId = card.id;
  const playable = isCardPlayable(card, player.hand, eng.currentColor, topCard(eng));

  if (playable) {
    eng.busy = false;
    syncRoom(room, [
      { sound: 'draw' },
      { toast: `You drew ${cardName(card)}. Play it or pass.`, kind: 'good', for: player.id },
      { toast: `${player.name} drew a card.`, except: player.id },
    ]);
    return;
  }

  syncRoom(room, [
    { sound: 'draw' },
    { toast: `You drew ${cardName(card)} — no match, so your turn passes.`, for: player.id },
    { toast: `${player.name} drew a card.`, except: player.id },
  ]);
  await sleep(1000);
  if (!active(room, token)) return;
  eng.current = nextIndex(eng, idx, room.players.length);
  startTurn(room);
}

function handlePass(ws, room, player) {
  const eng = room.engine;
  if (room.phase !== 'playing' || !eng || eng.phase !== 'playing') {
    sendError(ws, 'GAME_OVER', 'This round is already over.');
    return;
  }
  const idx = room.players.indexOf(player);
  if (idx !== eng.current) {
    sendError(ws, 'NOT_YOUR_TURN', 'Hold on — it is not your turn yet.');
    return;
  }
  if (eng.busy) {
    sendError(ws, 'BUSY', 'Hold on — wait for the last move to finish.');
    return;
  }
  if (!eng.hasDrawn) {
    sendError(ws, 'NOT_DRAWN', 'Draw a card first if you cannot play.');
    return;
  }
  eng.busy = true;
  const token = eng.turnToken;
  syncRoom(room, [{ sound: 'click' }]);
  sleep(160).then(() => {
    if (!active(room, token)) return;
    eng.current = nextIndex(eng, idx, room.players.length);
    startTurn(room);
  }).catch((err) => console.error('pass failed:', err));
}

function handleUno(ws, room, player) {
  const eng = room.engine;
  if (room.phase !== 'playing' || !eng || eng.phase !== 'playing') return;
  const idx = room.players.indexOf(player);

  if (eng.pendingUnoIdx === idx && eng.pendingUnoResolve) {
    player.unoCalled = true;
    eng.pendingUnoIdx = null;
    const done = eng.pendingUnoResolve;
    syncRoom(room, [
      { sound: 'uno' },
      { toast: 'ONE called — safe!', kind: 'good', for: player.id },
      { toast: `${player.name}: ONE!`, kind: 'good', except: player.id },
    ]);
    if (done) done('called');
    return;
  }

  if (idx === eng.current && !eng.busy && eng.pendingUnoIdx === null && player.hand.length === 2 && !player.unoCalled) {
    player.unoCalled = true;
    syncRoom(room, [
      { sound: 'uno' },
      { toast: 'ONE called! Now play one of your last two cards.', kind: 'good', for: player.id },
      { toast: `${player.name} called ONE!`, kind: 'good', except: player.id },
    ]);
  }
}

function handleCatch(room, player) {
  const eng = room.engine;
  if (room.phase !== 'playing' || !eng || eng.phase !== 'playing') return;
  if (eng.pendingUnoIdx === null || !eng.pendingUnoResolve) return;
  const idx = room.players.indexOf(player);
  if (idx === -1 || idx === eng.pendingUnoIdx) return;
  const done = eng.pendingUnoResolve;
  done('caught', player.id);
}

function handleRematch(room, player) {
  if (room.phase !== 'gameover') return;
  if (!room.rematchReady.has(player.id)) room.rematchReady.add(player.id);
  maybeStartRematch(room);
}

/* ============ WEBSOCKET MESSAGES ============ */
function handleCreate(ws, msg) {
  detachSocketQuietly(ws);
  const maxPlayers = [2, 3, 4].includes(Number(msg.maxPlayers)) ? Number(msg.maxPlayers) : 2;
  const name = cleanName(msg.name);
  let code;
  do {
    code = makeRoomCode();
  } while (rooms.has(code));

  const room = {
    code,
    lastActivity: Date.now(),
    hostId: null,
    maxPlayers,
    phase: 'lobby',
    players: [],
    engine: null,
    rematchReady: new Set(),
    round: 0,
    autoStartTimer: null,
    closed: false,
  };
  const player = createHuman(room, name);
  room.players.push(player);
  room.hostId = player.id;
  rooms.set(code, room);
  attachSocket(room, player, ws);
  send(ws, { type: 'joined', code, token: player.token, name: player.name, resumed: false });
  syncRoom(room, []);
}

function handleJoin(ws, msg) {
  const code = String(msg.code || '').trim().toUpperCase().slice(0, 8);
  if (!code) {
    sendError(ws, 'BAD_CODE', 'Enter the 4-letter room code.');
    return;
  }

  // Reconnect with a saved seat token.
  const token = typeof msg.token === 'string' ? msg.token : '';
  const resumeRoom = token ? rooms.get(code) : null;
  if (resumeRoom && !resumeRoom.closed) {
    const existing = resumeRoom.players.find((p) => !p.isBot && p.token && p.token === token);
    if (existing) {
      detachSocketQuietly(ws);
      const old = existing.ws;
      if (old && old !== ws) {
        if (old.meta) old.meta = null;
        try { old.close(4001, 'Replaced by new connection'); } catch (e) { /* ignore */ }
      }
      clearTimeout(existing.disconnectTimer);
      existing.disconnectTimer = null;
      attachSocket(resumeRoom, existing, ws);
      resumeRoom.lastActivity = Date.now();
      send(ws, { type: 'joined', code: resumeRoom.code, token: existing.token, name: existing.name, resumed: true });
      if (resumeRoom.phase === 'gameover') {
        const humans = resumeRoom.players.filter((p) => !p.isBot && p.connected);
        if (humans.length && humans.every((p) => resumeRoom.rematchReady.has(p.id))) maybeStartRematch(resumeRoom);
        else syncRoom(resumeRoom, []);
      } else {
        syncRoom(resumeRoom, []);
      }
      return;
    }
  }

  const room = rooms.get(code);
  if (!room || room.closed) {
    sendError(ws, 'ROOM_NOT_FOUND', 'No room with that code. Check the code and try again.');
    return;
  }
  if (room.phase !== 'lobby') {
    sendError(ws, 'ROOM_IN_GAME', 'That room is already playing. Ask your friend for a new invite.');
    return;
  }
  if (room.players.length >= room.maxPlayers) {
    sendError(ws, 'ROOM_FULL', 'That room is full. Ask your friend to make a new room.');
    return;
  }

  detachSocketQuietly(ws);
  // The room may have changed while detaching; look it up again.
  const target = rooms.get(code);
  if (!target || target.closed) {
    sendError(ws, 'ROOM_NOT_FOUND', 'No room with that code. Check the code and try again.');
    return;
  }
  if (target.phase !== 'lobby' || target.players.length >= target.maxPlayers) {
    sendError(ws, 'ROOM_FULL', 'That room just filled up. Try another room.');
    return;
  }

  const player = createHuman(target, msg.name);
  target.players.push(player);
  attachSocket(target, player, ws);
  target.lastActivity = Date.now();
  send(ws, { type: 'joined', code: target.code, token: player.token, name: player.name, resumed: false });
  syncRoom(target, []);
  maybeAutoStart(target);
}

function handleSetTable(ws, msg) {
  const member = getMember(ws);
  if (!member) {
    sendError(ws, 'NOT_IN_ROOM', 'You are not in a room.');
    return;
  }
  const { room, player } = member;
  if (room.phase !== 'lobby') {
    sendError(ws, 'IN_GAME', 'You can only change seats in the waiting room.');
    return;
  }
  if (room.hostId !== player.id) {
    sendError(ws, 'NOT_HOST', 'Only the host can change the table size.');
    return;
  }
  const value = Number(msg.maxPlayers);
  if (![2, 3, 4].includes(value)) {
    sendError(ws, 'BAD_SEATS', 'Pick 2, 3, or 4 seats.');
    return;
  }
  if (value < room.players.length) {
    sendError(ws, 'TOO_MANY', `There are already ${room.players.length} players in the room.`);
    return;
  }
  room.maxPlayers = value;
  room.lastActivity = Date.now();
  syncRoom(room, []);
  maybeAutoStart(room);
}

function handleStart(ws) {
  const member = getMember(ws);
  if (!member) {
    sendError(ws, 'NOT_IN_ROOM', 'You are not in a room.');
    return;
  }
  const { room, player } = member;
  if (room.phase !== 'lobby') return;
  if (room.hostId !== player.id) {
    sendError(ws, 'NOT_HOST', 'Only the host can start the game.');
    return;
  }
  if (room.players.length < 2) {
    sendError(ws, 'NEED_PLAYER', 'Wait for a friend to join before you start.');
    return;
  }
  startGame(room);
}

function handleAction(ws, msg) {
  const member = getMember(ws);
  if (!member) {
    sendError(ws, 'NOT_IN_ROOM', 'You are not in a room.');
    return;
  }
  const { room, player } = member;
  room.lastActivity = Date.now();
  switch (msg.action) {
    case 'play': handlePlay(ws, room, player, msg); break;
    case 'draw': handleDraw(ws, room, player); break;
    case 'pass': handlePass(ws, room, player); break;
    case 'uno': handleUno(ws, room, player); break;
    case 'catch': handleCatch(room, player); break;
    case 'rematch': handleRematch(room, player); break;
    default: break;
  }
}

function handleLeave(ws) {
  const member = getMember(ws);
  if (!member) {
    send(ws, { type: 'left' });
    return;
  }
  const { room, player } = member;
  ws.meta = null;
  player.ws = null;

  if (room.phase === 'lobby') {
    removeLobbyPlayer(room, player);
  } else {
    takeOverWithBot(room, player, `${player.name} left. A bot takes over.`);
  }
  send(ws, { type: 'left' });
}

function handleSocketClose(ws) {
  const member = getMember(ws);
  if (ws.meta) ws.meta = null;
  if (!member) return;
  const { room, player } = member;
  player.ws = null;

  if (room.phase === 'lobby') {
    removeLobbyPlayer(room, player);
    return;
  }

  // During a round or at the results screen, keep the seat for a short while.
  player.connected = false;
  syncRoom(room, []);
  clearTimeout(player.disconnectTimer);
  player.disconnectTimer = setTimeout(() => {
    player.disconnectTimer = null;
    if (room.closed || player.isBot || player.ws || player.connected) return;
    takeOverWithBot(room, player, `${player.name} lost connection. A bot takes over.`);
  }, RECONNECT_GRACE_MS);
}

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.meta = null;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('error', () => {});
  ws.on('message', (data, isBinary) => {
    if (isBinary) return;
    let msg;
    try {
      msg = JSON.parse(data.toString());
    } catch (e) {
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;
    try {
      switch (msg.type) {
        case 'create': handleCreate(ws, msg); break;
        case 'join': handleJoin(ws, msg); break;
        case 'setTable': handleSetTable(ws, msg); break;
        case 'start': handleStart(ws); break;
        case 'action': handleAction(ws, msg); break;
        case 'leave': handleLeave(ws); break;
        case 'ping': send(ws, { type: 'pong' }); break;
        default: break;
      }
    } catch (err) {
      console.error('WebSocket message failed:', err);
      sendError(ws, 'SERVER', 'Something went wrong. Try again.');
    }
  });
  ws.on('close', () => handleSocketClose(ws));
});

/* ============ HEARTBEAT & CLEANUP ============ */
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      try { ws.terminate(); } catch (e) { /* ignore */ }
      continue;
    }
    ws.isAlive = false;
    try { ws.ping(); } catch (e) { /* ignore */ }
  }
}, 25000);
heartbeat.unref?.();

const cleanup = setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    if (room.closed) continue;
    if (!room.players.some((p) => !p.isBot)) {
      closeRoom(room);
      continue;
    }
    if (room.phase === 'lobby' && now - room.lastActivity > 2 * 60 * 60 * 1000) {
      closeRoom(room);
    }
  }
}, 10 * 60 * 1000);
cleanup.unref?.();

server.listen(PORT, '0.0.0.0', () => {
  console.log(`ONE Game Night is running at http://localhost:${PORT}`);
});
