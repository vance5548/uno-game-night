'use strict';

/* =========================================================
   ONE — Game Night
   Single-player ONE against 1–3 bots, plus online rooms
   for playing with friends from other devices.
   ========================================================= */

const COLORS = ['red', 'yellow', 'green', 'blue'];
const COLOR_NAMES = { red: 'Red', yellow: 'Yellow', green: 'Green', blue: 'Blue' };
const ACTION_NAMES = { skip: 'Skip', reverse: 'Reverse', draw2: 'Draw Two', wild: 'Wild', wild4: 'Wild Draw Four' };
const BOTS = [
  { name: 'Mia', avatar: '🦊' },
  { name: 'Leo', avatar: '🐻' },
  { name: 'Zoe', avatar: '🐼' },
];
const YOU = { name: 'You', avatar: '😎' };
const PICKER_HINTS = { 2: 'You + Mia', 3: 'You + Mia + Leo', 4: 'You + Mia + Leo + Zoe' };
const ONLINE_HINTS = { 2: '2 seats', 3: '3 seats', 4: '4 seats' };
const BOT_LEDE = 'Play classic ONE against quick-witted bots. Match colors and numbers, spring your action cards, and be the first to empty your hand.';
const ONLINE_LEDE = 'Start a room and send the code to a friend. Play from two devices, with bots ready to fill any open seats.';
const SESSION_KEY = 'uno-online-session';
const NAME_KEY = 'uno-player-name';
const CONNECT_ERROR = 'Could not reach the game server. Check your connection and try again.';
const BOT_THINK_MIN = 720;
const BOT_THINK_MAX = 1080;
const UNO_WINDOW_MS = 2800;

const ICON_SKIP = '<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="15.5" fill="none" stroke="currentColor" stroke-width="6.5"/><path d="M13 13l22 22" fill="none" stroke="currentColor" stroke-width="6.5" stroke-linecap="round"/></svg>';
const ICON_REVERSE = '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M11 17h25l-7-7M37 31H12l7 7" fill="none" stroke="currentColor" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const LOBBY_CARDS = [
  { color: 'red', kind: 'number', value: 7 },
  { color: 'blue', kind: 'skip', value: 'skip' },
  { color: 'wild', kind: 'wild4', value: 'wild4' },
  { color: 'green', kind: 'reverse', value: 'reverse' },
  { color: 'yellow', kind: 'draw2', value: 'draw2' },
];

const state = {
  phase: 'lobby',
  playerCount: 2,
  players: [],
  deck: [],
  discard: [],
  currentColor: null,
  current: 0,
  direction: 1,
  busy: true,
  winner: null,
  turnToken: 0,
  hasDrawn: false,
  drawnCardId: null,
  justPlayed: false,
  pendingDraw: 0,
  pendingUno: false,
  pendingUnoResolve: null,
  animateHand: false,
  online: false,
  lobbyMode: 'bots',
  deckCount: 0,
  pendingUnoFor: null,
  rematchReady: false,
};

let cardSeq = 0;
let unoTimer = null;
let toastTimer = null;
let colorResolve = null;
let confettiTimer = null;
let handAnimTimer = null;
let winModalSig = '';
let authTimer = null;

const online = {
  ws: null,
  want: null,
  session: null,
  room: null,
  joined: false,
  round: null,
  connecting: false,
  offline: false,
  reconnectTimer: null,
  reconnectDelay: 500,
};

const $ = (sel, root = document) => root.querySelector(sel);
const els = {
  lobby: $('#lobby'),
  game: $('#game'),
  startBtn: $('#startBtn'),
  lobbyRulesBtn: $('#lobbyRulesBtn'),
  pickerHint: $('#pickerHint'),
  segOptions: [...document.querySelectorAll('.seg-option')],
  lobbyCards: $('#lobbyCards'),
  homeBtn: $('#homeBtn'),
  soundBtn: $('#soundBtn'),
  restartBtn: $('#restartBtn'),
  gameRulesBtn: $('#gameRulesBtn'),
  table: $('#table'),
  seatTop: $('#seatTop'),
  seatLeft: $('#seatLeft'),
  seatRight: $('#seatRight'),
  tableCenter: $('#tableCenter'),
  dirChip: $('#dirChip'),
  dirText: $('#dirText'),
  colorDot: $('#colorDot'),
  colorText: $('#colorText'),
  drawPile: $('#drawPile'),
  deckCount: $('#deckCount'),
  discardPile: $('#discardPile'),
  turnBanner: $('#turnBanner'),
  turnText: $('#turnText'),
  unoBtn: $('#unoBtn'),
  drawBtn: $('#drawBtn'),
  hand: $('#hand'),
  toast: $('#toast'),
  colorModal: $('#colorModal'),
  rulesModal: $('#rulesModal'),
  closeRulesBtn: $('#closeRulesBtn'),
  rulesDoneBtn: $('#rulesDoneBtn'),
  gameOverModal: $('#gameOverModal'),
  winModal: $('#winModal'),
  confetti: $('#confetti'),
  room: $('#room'),
  modeTabs: [...document.querySelectorAll('.mode-tab')],
  lobbyShareBtn: $('#lobbyShareBtn'),
  botsPanel: $('#botsPanel'),
  onlinePanel: $('#onlinePanel'),
  lobbyLede: $('#lobbyLede'),
  pickerLabel: $('#pickerLabel'),
  nameInput: $('#nameInput'),
  joinCodeInput: $('#joinCodeInput'),
  createRoomBtn: $('#createRoomBtn'),
  joinRoomBtn: $('#joinRoomBtn'),
  onlineRulesBtn: $('#onlineRulesBtn'),
  onlineError: $('#onlineError'),
  roomCode: $('#roomCode'),
  roomTitle: $('#roomTitle'),
  roomSubtitle: $('#roomSubtitle'),
  copyCodeBtn: $('#copyCodeBtn'),
  copyLinkBtn: $('#copyLinkBtn'),
  roomSeats: $('#roomSeats'),
  roomGuestWait: $('#roomGuestWait'),
  roomHostControls: $('#roomHostControls'),
  roomSizeBtns: [...document.querySelectorAll('.room-size-btn')],
  roomStartBtn: $('#roomStartBtn'),
  roomStartHint: $('#roomStartHint'),
  roomStatus: $('#roomStatus'),
  roomLeaveBtn: $('#roomLeaveBtn'),
};

/* ============ SMALL HELPERS ============ */
function esc(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function cardCountOf(player) {
  return player.hand ? player.hand.length : (player.handCount || 0);
}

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

function makeCard(color, kind, value) {
  return { id: ++cardSeq, color, kind, value: value === undefined ? kind : value };
}

function buildDeck() {
  cardSeq = 0;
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

/* ============ SOUND (WEB AUDIO, NO FILES) ============ */
const Sound = (() => {
  let ctx = null;
  let enabled = true;

  function getCtx() {
    if (!enabled) return null;
    try {
      if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        ctx = new AC();
      }
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      return ctx;
    } catch (e) {
      return null;
    }
  }

  function tone(freq, start, duration, type = 'sine', vol = 0.05, endFreq = null) {
    const c = getCtx();
    if (!c) return;
    try {
      const t0 = c.currentTime + start;
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, t0 + duration);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
      osc.connect(gain).connect(c.destination);
      osc.start(t0);
      osc.stop(t0 + duration + 0.04);
    } catch (e) { /* audio is optional */ }
  }

  function noise(start, duration, vol = 0.05, freq = 1800, q = 0.9) {
    const c = getCtx();
    if (!c) return;
    try {
      const t0 = c.currentTime + start;
      const len = Math.max(1, Math.floor(c.sampleRate * duration));
      const buffer = c.createBuffer(1, len, c.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
      const src = c.createBufferSource();
      src.buffer = buffer;
      const filter = c.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = freq;
      filter.Q.value = q;
      const gain = c.createGain();
      gain.gain.setValueAtTime(vol, t0);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
      src.connect(filter).connect(gain).connect(c.destination);
      src.start(t0);
      src.stop(t0 + duration + 0.02);
    } catch (e) { /* audio is optional */ }
  }

  return {
    get enabled() { return enabled; },
    unlock() { getCtx(); },
    toggle() {
      enabled = !enabled;
      if (enabled) getCtx();
      return enabled;
    },
    playCard() { noise(0, 0.075, 0.07, 1600, 0.8); tone(185, 0.01, 0.09, 'triangle', 0.05, 120); },
    draw() { noise(0, 0.06, 0.045, 2300, 1.2); tone(420, 0.02, 0.08, 'sine', 0.024, 560); },
    click() { tone(680, 0, 0.045, 'sine', 0.024, 820); },
    error() { tone(170, 0, 0.11, 'square', 0.024, 130); tone(140, 0.09, 0.13, 'square', 0.02, 110); },
    uno() { tone(660, 0, 0.11, 'triangle', 0.06); tone(880, 0.1, 0.18, 'triangle', 0.065); },
    penalty() { tone(330, 0, 0.12, 'sawtooth', 0.03, 250); tone(250, 0.11, 0.2, 'sawtooth', 0.03, 170); },
    win() {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, i * 0.12, 0.34, 'triangle', 0.065));
      tone(1318.5, 0.5, 0.6, 'triangle', 0.055);
    },
    lose() { [392, 349.23, 293.66, 261.63].forEach((f, i) => tone(f, i * 0.14, 0.3, 'sine', 0.045)); },
  };
})();

/* ============ CARD MARKUP ============ */
function iconMarkup(kind) {
  return kind === 'skip' ? ICON_SKIP : ICON_REVERSE;
}

function cardFaceMarkup(card) {
  let center = '';
  let corner = '';
  if (card.kind === 'number') {
    center = `<span class="card-oval"><span class="card-value">${card.value}</span></span>`;
    corner = String(card.value);
  } else if (card.kind === 'skip' || card.kind === 'reverse') {
    center = `<span class="card-oval"><span class="card-value">${iconMarkup(card.kind)}</span></span>`;
    corner = iconMarkup(card.kind);
  } else if (card.kind === 'draw2') {
    center = '<span class="card-oval"><span class="card-value is-long">+2</span></span>';
    corner = '<span class="is-plus">+2</span>';
  } else if (card.kind === 'wild') {
    center = '<span class="wild-oval"></span>';
    corner = '<span class="corner-wild"></span>';
  } else if (card.kind === 'wild4') {
    center = '<span class="wild-grid"><i class="wg red"></i><i class="wg yellow"></i><i class="wg green"></i><i class="wg blue"></i></span>';
    corner = '<span class="is-plus">+4</span>';
  }
  return `<span class="card-inner">${center}<span class="corner tl">${corner}</span><span class="corner br">${corner}</span><span class="card-gloss"></span></span>`;
}

function cardMarkup(card, extraClass = '') {
  return `<div class="uno-card ${extraClass}" data-color="${card.color}" data-kind="${card.kind}">${cardFaceMarkup(card)}</div>`;
}

function cardBackMarkup(extraClass = '') {
  return `<span class="card-back ${extraClass}"><span class="back-inner"><span class="back-oval"><span class="back-word">ONE</span></span></span></span>`;
}

function renderLobbyCards() {
  els.lobbyCards.innerHTML = LOBBY_CARDS.map((card, i) => `<div class="fan-card fan-${i}">${cardMarkup(card)}</div>`).join('');
}

/* ============ TOAST ============ */
function toast(message, kind = '') {
  els.toast.textContent = message;
  els.toast.dataset.kind = kind;
  els.toast.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove('is-visible'), 2500);
}
/* ============ RULES ============ */
function topCard() {
  return state.discard[state.discard.length - 1] || null;
}

function step(from) {
  const n = state.players.length;
  return (from + state.direction + n) % n;
}

function isCardPlayable(card, hand, color, top, pendingDraw = 0) {
  if (!top) return false;
  // A Draw Two on the table can be answered with a Wild Draw Four, whatever color cards you hold.
  if (pendingDraw > 0) return top.kind === 'draw2' && card.kind === 'wild4';
  if (card.kind === 'wild') return true;
  if (card.kind === 'wild4') return !hand.some((c) => c.id !== card.id && c.color === color);
  if (card.color === color) return true;
  if (card.kind === 'number') return top.kind === 'number' && card.value === top.value;
  return card.kind === top.kind;
}

function humanPlayableIds() {
  const p = state.players[0];
  if (!p || !topCard()) return [];
  if (state.hasDrawn) {
    const drawn = p.hand.find((c) => c.id === state.drawnCardId);
    return drawn && isCardPlayable(drawn, p.hand, state.currentColor, topCard(), 0) ? [drawn.id] : [];
  }
  return p.hand.filter((c) => isCardPlayable(c, p.hand, state.currentColor, topCard(), state.pendingDraw || 0)).map((c) => c.id);
}

function canHumanAct() {
  if (state.online && (!online.ws || online.ws.readyState !== 1)) return false;
  return state.phase === 'playing' && state.current === 0 && !state.busy && !state.pendingUno;
}

function refillDeck() {
  if (state.discard.length <= 1) return;
  const top = state.discard.pop();
  const rest = state.discard.splice(0);
  state.deck = shuffle(rest);
  state.discard = [top];
}

function drawFromDeck() {
  if (!state.deck.length) refillDeck();
  if (!state.deck.length) return null;
  return state.deck.pop();
}

/* ============ GAME SETUP ============ */
function showScreen(name) {
  els.lobby.classList.toggle('is-active', name === 'lobby');
  els.room.classList.toggle('is-active', name === 'room');
  els.game.classList.toggle('is-active', name === 'game');
}

function startGame(playerCount = state.playerCount) {
  clearTimeout(unoTimer);
  clearTimeout(toastTimer);
  clearTimeout(handAnimTimer);
  clearTimeout(confettiTimer);
  if (state.pendingUnoResolve) {
    const resolve = state.pendingUnoResolve;
    state.pendingUnoResolve = null;
    resolve(false);
  }
  state.turnToken++;
  state.online = false;
  state.pendingUnoFor = null;
  state.deckCount = 0;
  winModalSig = '';
  els.restartBtn.hidden = false;
  els.homeBtn.title = 'Back to lobby';
  els.homeBtn.setAttribute('aria-label', 'Back to lobby');
  closeColorModal();
  els.rulesModal.hidden = true;
  els.gameOverModal.hidden = true;
  els.confetti.innerHTML = '';
  state.phase = 'playing';
  state.playerCount = Math.min(4, Math.max(2, playerCount));
  state.players = [YOU, ...BOTS.slice(0, state.playerCount - 1)].map((info, i) => ({
    id: i,
    name: info.name,
    avatar: info.avatar,
    isHuman: i === 0,
    hand: [],
    unoCalled: false,
  }));
  state.deck = buildDeck();
  state.discard = [];
  state.currentColor = null;
  state.current = 0;
  state.direction = 1;
  state.busy = true;
  state.winner = null;
  state.hasDrawn = false;
  state.drawnCardId = null;
  state.justPlayed = false;
  state.pendingDraw = 0;
  state.pendingUno = false;
  state.pendingUnoFor = null;
  state.pendingUnoResolve = null;
  state.animateHand = true;

  for (let round = 0; round < 7; round++) {
    for (const player of state.players) player.hand.push(state.deck.pop());
  }

  let starter = state.deck.pop();
  while (starter.kind !== 'number') {
    state.deck.unshift(starter);
    starter = state.deck.pop();
  }
  state.discard.push(starter);
  state.currentColor = starter.color;

  Sound.unlock();
  showScreen('game');
  startTurn();
}

function goLobby() {
  state.turnToken++;
  clearTimeout(unoTimer);
  clearTimeout(confettiTimer);
  if (state.pendingUnoResolve) {
    const resolve = state.pendingUnoResolve;
    state.pendingUnoResolve = null;
    resolve(false);
  }
  state.pendingDraw = 0;
  state.pendingUno = false;
  state.pendingUnoFor = null;
  state.online = false;
  state.phase = 'lobby';
  state.busy = true;
  winModalSig = '';
  els.restartBtn.hidden = false;
  els.homeBtn.title = 'Back to lobby';
  els.homeBtn.setAttribute('aria-label', 'Back to lobby');
  els.gameOverModal.hidden = true;
  els.rulesModal.hidden = true;
  closeColorModal();
  els.confetti.innerHTML = '';
  showScreen('lobby');
}

/* ============ TURN FLOW ============ */
function startTurn() {
  if (state.phase !== 'playing') return;
  const token = ++state.turnToken;
  state.busy = false;
  state.hasDrawn = false;
  state.drawnCardId = null;
  state.justPlayed = false;
  state.pendingUno = false;
  clearTimeout(unoTimer);

  if (state.current === 0) {
    const me = state.players[0];
    if (me.hand.length > 1) me.unoCalled = false;
    render();
    state.animateHand = false;
  } else {
    state.busy = true;
    render();
    state.animateHand = false;
    runBotTurn(token);
  }
}

async function runBotTurn(token) {
  if (token !== state.turnToken || state.phase !== 'playing') return;
  const idx = state.current;
  const player = state.players[idx];
  await sleep(BOT_THINK_MIN + Math.random() * (BOT_THINK_MAX - BOT_THINK_MIN));
  if (token !== state.turnToken || state.phase !== 'playing' || state.current !== idx) return;

  if (state.pendingDraw > 0) {
    const counters = player.hand.filter((c) => isCardPlayable(c, player.hand, state.currentColor, topCard(), state.pendingDraw));
    if (counters.length) {
      const choice = chooseBotPlay(idx, counters);
      if (choice.chosenColor) toast(`${player.name} chose ${COLOR_NAMES[choice.chosenColor]}.`);
      resolvePlay(idx, choice.card, choice.chosenColor, token);
      return;
    }
    const count = state.pendingDraw;
    state.pendingDraw = 0;
    state.busy = true;
    await applyDraw(idx, count, token, true);
    if (token !== state.turnToken || state.phase !== 'playing') return;
    toast(`${player.name} draws ${count} and loses the turn.`);
    await sleep(420);
    if (token !== state.turnToken || state.phase !== 'playing') return;
    state.current = step(idx);
    startTurn();
    return;
  }

  let options = player.hand.filter((c) => isCardPlayable(c, player.hand, state.currentColor, topCard(), 0));

  if (!options.length) {
    const drawn = drawFromDeck();
    if (drawn) {
      player.hand.push(drawn);
      if (player.hand.length > 1) player.unoCalled = false;
      Sound.draw();
    }
    state.busy = true;
    render();
    await sleep(430);
    if (token !== state.turnToken || state.phase !== 'playing') return;
    if (drawn && isCardPlayable(drawn, player.hand, state.currentColor, topCard(), 0)) {
      options = [drawn];
    } else {
      if (drawn) toast(`${player.name} drew a card.`);
      await sleep(360);
      if (token !== state.turnToken || state.phase !== 'playing') return;
      state.current = step(idx);
      startTurn();
      return;
    }
  }

  const choice = chooseBotPlay(idx, options);
  if (choice.chosenColor) toast(`${player.name} chose ${COLOR_NAMES[choice.chosenColor]}.`);
  resolvePlay(idx, choice.card, choice.chosenColor, token);
}

function pickBestColor(hand) {
  const counts = { red: 0, yellow: 0, green: 0, blue: 0 };
  for (const c of hand) if (counts[c.color] !== undefined) counts[c.color]++;
  let best = COLORS[0];
  for (const color of COLORS) if (counts[color] > counts[best]) best = color;
  const tied = COLORS.filter((c) => counts[c] === counts[best]);
  return counts[best] === 0 ? randItem(COLORS) : randItem(tied);
}

function chooseBotPlay(idx, options) {
  const player = state.players[idx];
  const next = state.players[step(idx)];
  const nextCount = next.hand.length;
  let best = null;
  let bestScore = -Infinity;

  for (const card of options) {
    let score = 0;
    const remaining = player.hand.length - 1;
    if (remaining === 0) score += 10000;
    if (card.kind === 'number') score += 40 + card.value * 2;
    if (card.kind === 'reverse') score += 92 + (state.players.length === 2 ? 35 : 0);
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

/* ============ PLAYING A CARD ============ */
function humanCardClick(cardId) {
  if (state.online) {
    onlineCardClick(cardId);
    return;
  }
  if (state.phase !== 'playing') return;
  const me = state.players[0];
  const card = me.hand.find((c) => c.id === cardId);
  if (!card) return;

  if (!canHumanAct()) {
    if (state.current === 0 && state.pendingUno) {
      toast('Tap ONE! first — quick!', 'bad');
    } else if (state.current !== 0) {
      toast('Hold on — it is not your turn yet.');
    }
    return;
  }

  if (state.hasDrawn && card.id !== state.drawnCardId) {
    showCardInvalid(cardId, 'You can only play the card you just drew.');
    return;
  }

  if (!isCardPlayable(card, me.hand, state.currentColor, topCard(), state.pendingDraw || 0)) {
    if (state.pendingDraw > 0) {
      showCardInvalid(cardId, 'Draw Two on the table. Play a Wild Draw Four or draw 2.');
    } else if (card.kind === 'wild4' && me.hand.some((c) => c.id !== card.id && c.color === state.currentColor)) {
      showCardInvalid(cardId, `Wild Draw Four only works when you have no ${COLOR_NAMES[state.currentColor]} cards.`);
    } else {
      showCardInvalid(cardId, 'That card does not match the color or symbol.');
    }
    return;
  }

  state.busy = true;
  const token = state.turnToken;

  if (card.kind === 'wild' || card.kind === 'wild4') {
    render();
    askColor().then((color) => {
      if (!color || token !== state.turnToken || state.phase !== 'playing') return;
      Sound.click();
      resolvePlay(0, card, color, token);
    });
  } else {
    render();
    resolvePlay(0, card, null, token);
  }
}

function showCardInvalid(cardId, message) {
  Sound.error();
  toast(message, 'bad');
  const btn = els.hand.querySelector(`.hand-card[data-id="${cardId}"]`);
  if (btn) {
    btn.classList.remove('shake');
    void btn.offsetWidth;
    btn.classList.add('shake');
  }
}

async function resolvePlay(playerIdx, card, chosenColor, token) {
  if (token !== state.turnToken || state.phase !== 'playing') return;
  const player = state.players[playerIdx];
  const handIndex = player.hand.findIndex((c) => c.id === card.id);
  if (handIndex === -1) return;

  player.hand.splice(handIndex, 1);
  state.discard.push(card);
  state.currentColor = chosenColor || card.color;
  state.justPlayed = true;
  state.hasDrawn = false;
  state.drawnCardId = null;
  state.pendingDraw = 0;
  state.busy = true;
  state.pendingUno = false;
  Sound.playCard();
  render();

  await sleep(320);
  if (token !== state.turnToken || state.phase !== 'playing') return;
  state.justPlayed = false;

  if (player.hand.length === 0) {
    // Even on the winning card, Draw Two / Wild Draw Four still make the next player draw.
    if (card.kind === 'draw2' || card.kind === 'wild4') {
      const count = card.kind === 'draw2' ? 2 : 4;
      await applyDraw(step(playerIdx), count, token, true);
      if (token !== state.turnToken || state.phase !== 'playing') return;
    }
    endRound(playerIdx);
    return;
  }

  if (player.hand.length > 1) player.unoCalled = false;

  if (playerIdx !== 0 && player.hand.length === 1) {
    player.unoCalled = true;
    Sound.uno();
    toast(`${player.name}: ONE!`, 'good');
    render();
  }

  if (playerIdx === 0 && player.hand.length === 1 && !player.unoCalled) {
    const called = await waitForUnoCall(token);
    if (token !== state.turnToken || state.phase !== 'playing') return;
    if (!called) {
      const catcherIndex = step(0);
      const catcher = state.players[catcherIndex];
      const before = state.players[0].hand.length;
      await applyDraw(0, 2, token, false);
      if (token !== state.turnToken || state.phase !== 'playing') return;
      if (state.players[0].hand.length > before) {
        state.players[0].unoCalled = false;
        Sound.penalty();
        toast(`${catcher.name} caught you! You forgot ONE — draw 2.`, 'bad');
        render();
        await sleep(520);
        if (token !== state.turnToken || state.phase !== 'playing') return;
      }
    }
  }

  let next = step(playerIdx);

  if (card.kind === 'skip') {
    toast(`${state.players[next].name} is skipped.`);
    next = step(next);
  } else if (card.kind === 'reverse') {
    if (state.players.length === 2) {
      toast('Reverse acts like Skip with 2 players.');
      next = step(next);
    } else {
      state.direction *= -1;
      next = step(playerIdx);
      toast('Direction reversed!');
    }
  } else if (card.kind === 'draw2') {
    // The next player gets one chance to answer with a Wild Draw Four.
    state.pendingDraw = 2;
    next = step(playerIdx);
    toast(`${state.players[next].name}: Draw Two. Play a Wild Draw Four or draw 2.`, next === 0 ? 'bad' : '');
  } else if (card.kind === 'wild4') {
    const count = 4;
    const victim = next;
    await applyDraw(victim, count, token, true);
    if (token !== state.turnToken || state.phase !== 'playing') return;
    toast(`${state.players[victim].name} draws ${count} and loses the turn.`, victim === 0 ? 'bad' : '');
    await sleep(420);
    if (token !== state.turnToken || state.phase !== 'playing') return;
    next = step(victim);
  }

  render();
  await sleep(430);
  if (token !== state.turnToken || state.phase !== 'playing') return;

  state.current = next;
  startTurn();
}

async function applyDraw(playerIdx, count, token, doSound) {
  const player = state.players[playerIdx];
  let drawn = 0;
  for (let i = 0; i < count; i++) {
    const card = drawFromDeck();
    if (!card) break;
    player.hand.push(card);
    drawn++;
  }
  if (drawn && player.hand.length > 1) player.unoCalled = false;
  if (drawn && doSound) Sound.draw();
  render();
  await sleep(340);
  return drawn;
}

/* ============ HUMAN DRAW / PASS / ONE ============ */
async function humanDraw() {
  if (state.online) {
    onlineAction('draw');
    return;
  }
  if (!canHumanAct() || state.hasDrawn) return;
  if (state.pendingDraw > 0) {
    await humanTakePendingDraw();
    return;
  }
  const token = state.turnToken;
  state.busy = true;
  render();

  const card = drawFromDeck();
  if (!card) {
    toast('The draw pile is empty. Turn passes.');
    await sleep(650);
    if (token !== state.turnToken || state.phase !== 'playing') return;
    state.current = step(0);
    startTurn();
    return;
  }

  const me = state.players[0];
  me.hand.push(card);
  if (me.hand.length > 1) me.unoCalled = false;
  state.hasDrawn = true;
  state.drawnCardId = card.id;
  Sound.draw();
  const playable = isCardPlayable(card, me.hand, state.currentColor, topCard(), 0);
  render();

  if (playable) {
    state.busy = false;
    toast(`You drew ${cardName(card)}. Play it or pass.`, 'good');
    render();
    return;
  }

  toast(`You drew ${cardName(card)} — no match, so your turn passes.`);
  render();
  await sleep(1000);
  if (token !== state.turnToken || state.phase !== 'playing') return;
  state.current = step(0);
  startTurn();
}

async function humanTakePendingDraw() {
  if (!canHumanAct() || !(state.pendingDraw > 0)) return;
  const token = state.turnToken;
  const count = state.pendingDraw;
  state.pendingDraw = 0;
  state.busy = true;
  render();
  await applyDraw(0, count, token, true);
  if (token !== state.turnToken || state.phase !== 'playing') return;
  toast(`You draw ${count} and lose your turn.`, 'bad');
  render();
  await sleep(420);
  if (token !== state.turnToken || state.phase !== 'playing') return;
  state.current = step(0);
  startTurn();
}

function humanPass() {
  if (state.online) {
    onlineAction('pass');
    return;
  }
  if (!canHumanAct() || !state.hasDrawn) return;
  state.busy = true;
  Sound.click();
  render();
  const token = state.turnToken;
  setTimeout(() => {
    if (token !== state.turnToken || state.phase !== 'playing') return;
    state.current = step(0);
    startTurn();
  }, 160);
}

function waitForUnoCall(token) {
  return new Promise((resolve) => {
    if (token !== state.turnToken || state.phase !== 'playing') {
      resolve(false);
      return;
    }
    state.pendingUno = true;
    state.pendingUnoResolve = (value) => {
      state.pendingUnoResolve = null;
      resolve(value);
    };
    render();
    clearTimeout(unoTimer);
    unoTimer = setTimeout(() => {
      if (!state.pendingUno || !state.pendingUnoResolve) return;
      const done = state.pendingUnoResolve;
      state.pendingUno = false;
      done(false);
    }, UNO_WINDOW_MS);
  });
}

function callUno() {
  if (state.online) {
    onlineCallUno();
    return;
  }
  if (state.phase !== 'playing') return;
  const me = state.players[0];

  if (state.pendingUno && state.pendingUnoResolve) {
    clearTimeout(unoTimer);
    state.pendingUno = false;
    me.unoCalled = true;
    Sound.uno();
    toast('ONE called — safe!', 'good');
    render();
    const done = state.pendingUnoResolve;
    state.pendingUnoResolve = null;
    done(true);
    return;
  }

  if (canHumanAct() && me.hand.length === 2 && !me.unoCalled) {
    me.unoCalled = true;
    Sound.uno();
    toast('ONE called! Now play one of your last two cards.', 'good');
    render();
  }
}

/* ============ END OF ROUND ============ */
function endRound(winnerIdx) {
  state.phase = 'gameover';
  state.winner = winnerIdx;
  state.turnToken++;
  state.busy = true;
  state.pendingDraw = 0;
  state.pendingUno = false;
  state.hasDrawn = false;
  state.justPlayed = false;
  clearTimeout(unoTimer);
  if (state.pendingUnoResolve) {
    const done = state.pendingUnoResolve;
    state.pendingUnoResolve = null;
    done(false);
  }
  render();
  if (winnerIdx === 0) {
    Sound.win();
    launchConfetti();
  } else {
    Sound.lose();
  }
  setTimeout(() => {
    if (state.phase !== 'gameover') return;
    showWinModal(winnerIdx);
  }, 620);
}

function showWinModal(winnerIdx) {
  const onlineMode = !!state.online;
  const winner = state.players[winnerIdx];
  if (!winner) return;
  const sig = onlineMode
    ? `${online.room ? online.room.code : ''}|${state.winner}|${state.rematchReady ? 1 : 0}|${state.players.map((p) => `${cardCountOf(p)}:${p.connected === false ? 0 : 1}`).join(',')}`
    : 'local';
  if (onlineMode && !els.gameOverModal.hidden && winModalSig === sig) return;
  winModalSig = onlineMode ? sig : '';
  const rows = state.players.map((p, i) => {
    const cards = cardCountOf(p);
    const offline = onlineMode && p.connected === false;
    const countText = i === winnerIdx ? 'Winner' : `${cards} ${cards === 1 ? 'card' : 'cards'} left${offline ? ' · offline' : ''}`;
    return `<div class="win-row ${i === winnerIdx ? 'is-winner' : ''}"><span class="mini-avatar">${p.avatar}</span><span>${esc(p.name)}</span><span class="win-cards">${countText}</span></div>`;
  }).join('');
  const actions = onlineMode
    ? `<button type="button" class="btn btn-primary" data-win-action="again"${state.rematchReady ? ' disabled' : ''}>${state.rematchReady ? 'Ready — waiting…' : 'Play again'}</button>
       <button type="button" class="btn btn-ghost" data-win-action="leave">Leave room</button>`
    : `<button type="button" class="btn btn-primary" data-win-action="again">Play again</button>
       <button type="button" class="btn btn-ghost" data-win-action="lobby">Change table</button>`;
  els.winModal.innerHTML = `
    <div class="win-avatar">${winner.avatar}</div>
    <p class="modal-kicker">${winnerIdx === 0 ? 'WINNER' : 'ROUND OVER'}</p>
    <h2 id="winTitle">${winnerIdx === 0 ? 'You win!' : `${esc(winner.name)} wins!`}</h2>
    <p class="modal-text">${winnerIdx === 0 ? 'You played your last card first. Smooth finish!' : `${esc(winner.name)} played their last card first. Ready for a rematch?`}</p>
    <div class="win-summary">${rows}</div>
    <div class="modal-actions">${actions}</div>`;
  els.gameOverModal.hidden = false;
  const primary = els.winModal.querySelector('[data-win-action="again"]');
  if (primary && !primary.disabled) primary.focus();
  else {
    const alt = els.winModal.querySelector('.modal-actions .btn');
    if (alt) alt.focus();
  }
}

function launchConfetti() {
  els.confetti.innerHTML = '';
  const colors = ['#e43c3f', '#ffd230', '#2aa956', '#2f7ee6', '#ffffff', '#ff8c42'];
  const frag = document.createDocumentFragment();
  for (let i = 0; i < 72; i++) {
    const piece = document.createElement('span');
    piece.className = 'confetti-piece';
    piece.style.left = `${Math.random() * 100}%`;
    piece.style.background = randItem(colors);
    piece.style.setProperty('--drift', `${Math.random() * 240 - 120}px`);
    piece.style.setProperty('--spin', `${Math.random() * 1080 - 540}deg`);
    piece.style.setProperty('--dur', `${2.4 + Math.random() * 2.1}s`);
    piece.style.setProperty('--delay', `${Math.random() * 0.9}s`);
    if (Math.random() > 0.6) piece.style.borderRadius = '50%';
    frag.appendChild(piece);
  }
  els.confetti.appendChild(frag);
  confettiTimer = setTimeout(() => { els.confetti.innerHTML = ''; }, 5200);
}

/* ============ COLOR PICKER ============ */
function askColor() {
  return new Promise((resolve) => {
    colorResolve = resolve;
    els.colorModal.hidden = false;
    const first = els.colorModal.querySelector('.color-choice');
    if (first) first.focus();
  });
}

function pickColor(color) {
  const resolve = colorResolve;
  if (!resolve) return;
  els.colorModal.hidden = true;
  colorResolve = null;
  resolve(color);
}

function closeColorModal() {
  els.colorModal.hidden = true;
  colorResolve = null;
}
