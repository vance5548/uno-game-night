/* Wake settings for the online connect while the free server starts. */
const WAKE_TIMEOUT_MS = 90000;
const WAKE_SHOW_DELAY_MS = 1200;
const WAKE_RETRY_MS = 1200;
const WAKE_RETRY_MAX_MS = 4000;
let wakeTimer = null;
const wakeNotice = document.querySelector('#onlineWake');

/* ============ RENDERING ============ */
function render() {
  renderSeats();
  renderTable();
  renderHand();
  renderBanner();
  renderTools();
}

function seatAssignments() {
  if (state.playerCount === 2) return [[els.seatTop, 1], [els.seatLeft, null], [els.seatRight, null]];
  if (state.playerCount === 3) return [[els.seatTop, null], [els.seatLeft, 1], [els.seatRight, 2]];
  return [[els.seatTop, 2], [els.seatLeft, 1], [els.seatRight, 3]];
}

function renderSeats() {
  for (const [el, idx] of seatAssignments()) {
    if (idx === null || !state.players[idx]) {
      el.className = 'seat is-empty';
      el.innerHTML = '';
      continue;
    }
    const p = state.players[idx];
    const count = cardCountOf(p);
    const isTurn = state.phase === 'playing' && state.current === idx;
    const offline = p.connected === false;
    const shown = Math.min(count, 7);
    const backs = Array.from({ length: shown }, () => `<span class="mini-back-wrap">${cardBackMarkup()}</span>`).join('');
    const unoBadge = count === 1 && p.unoCalled ? '<span class="uno-badge">ONE!</span>' : '';
    const awayBadge = offline ? '<span class="away-badge">offline</span>' : '';
    el.className = `seat ${el === els.seatTop ? 'seat-top' : el === els.seatLeft ? 'seat-left' : 'seat-right'}${isTurn ? ' is-turn' : ''}${offline ? ' is-offline' : ''}`;
    el.setAttribute('aria-label', `${p.name}, ${count} ${count === 1 ? 'card' : 'cards'}${isTurn ? ', their turn' : ''}${offline ? ', offline' : ''}`);
    el.innerHTML = `
      <div class="player-chip">
        <div class="avatar-wrap">
          <span class="avatar" aria-hidden="true">${p.avatar}</span>
          <span class="count-badge" aria-hidden="true">${count}</span>
        </div>
        <div class="player-name-row"><span class="player-name">${esc(p.name)}</span>${unoBadge}${awayBadge}</div>
      </div>
      <div class="mini-hand" aria-hidden="true">${backs}</div>`;
  }
}

function renderTable() {
  const top = topCard();
  const color = state.currentColor || 'red';
  els.tableCenter.dataset.activeColor = color;
  els.colorText.textContent = COLOR_NAMES[color] || 'Red';
  els.dirText.textContent = state.direction === 1 ? 'Clockwise' : 'Counter';
  els.dirChip.classList.toggle('is-reverse', state.direction === -1);
  const deckCount = state.online ? state.deckCount : state.deck.length;
  els.deckCount.textContent = String(deckCount);

  const canDraw = canHumanAct() && !state.hasDrawn;
  els.drawPile.disabled = !canDraw;
  els.drawPile.classList.toggle('is-hint', canDraw && humanPlayableIds().length === 0);
  els.drawPile.setAttribute('aria-label', `Draw a card. ${deckCount} cards left in the draw pile.`);

  const shown = state.discard.slice(-3);
  let discardHtml = '<span class="pile-tag">Discard</span>';
  shown.forEach((card, i) => {
    const isTop = i === shown.length - 1;
    if (isTop) {
      discardHtml += `<div class="discard-top${state.justPlayed ? ' drop-in' : ''}">${cardMarkup(card)}</div>`;
    } else {
      const under = shown.length - 1 - i;
      discardHtml += `<div class="discard-under under-${under}">${cardMarkup(card)}</div>`;
    }
  });
  els.discardPile.innerHTML = discardHtml;
  els.discardPile.setAttribute('aria-label', top ? `Discard pile. Top card: ${cardName(top)}. Active color: ${COLOR_NAMES[color]}.` : 'Discard pile');
}

function renderHand() {
  const me = state.players[0];
  if (!me) {
    els.hand.innerHTML = '';
    return;
  }
  const active = canHumanAct();
  const playableIds = new Set(active ? humanPlayableIds() : []);
  const animate = state.animateHand;
  els.hand.innerHTML = me.hand.map((card, i) => {
    let cls = 'is-idle';
    let isPlayable = false;
    if (active) {
      isPlayable = playableIds.has(card.id);
      cls = isPlayable ? 'is-playable' : 'is-unplayable';
    }
    const label = `${cardName(card)}${isPlayable ? ', playable' : active ? ', not playable' : ''}`;
    const style = animate ? ` style="--deal-delay:${i * 42}ms"` : '';
    return `<button type="button" class="uno-card hand-card ${cls}${animate ? ' deal-in' : ''}" data-id="${card.id}" data-color="${card.color}" data-kind="${card.kind}" aria-label="${label}" aria-disabled="${active && !isPlayable ? 'true' : 'false'}"${style}>${cardFaceMarkup(card)}</button>`;
  }).join('');
  layoutHand();
}

function layoutHand() {
  const cards = [...els.hand.querySelectorAll('.hand-card')];
  const n = cards.length;
  if (!n) return;
  const cw = cards[0].offsetWidth;
  if (!cw) return;
  const avail = Math.max(180, els.hand.clientWidth - 8);
  let stepValue = n > 1 ? Math.min(cw * 0.82, (avail - cw) / (n - 1)) : cw;
  stepValue = Math.max(stepValue, 12);
  const shift = n > 1 ? stepValue - cw : 0;
  cards.forEach((el, i) => {
    el.style.marginLeft = i === 0 ? '0px' : `${shift}px`;
    el.style.zIndex = String(i + 1);
  });
}

function renderBanner() {
  els.turnBanner.classList.remove('is-your-turn', 'is-urgent');
  if (state.phase === 'gameover') {
    els.turnText.textContent = 'Round over';
    return;
  }
  if (state.online && (!online.ws || online.ws.readyState !== 1)) {
    els.turnText.textContent = 'Reconnecting…';
    return;
  }
  if (state.pendingUno) {
    els.turnBanner.classList.add('is-urgent');
    els.turnText.textContent = 'Quick! Tap ONE!';
    return;
  }
  if (state.current === 0) {
    els.turnBanner.classList.add('is-your-turn');
    const me = state.players[0];
    if (state.pendingDraw > 0) {
      els.turnText.textContent = `Draw ${state.pendingDraw} — stack a +2 or +4, or draw`;
    } else if (state.hasDrawn) {
      els.turnText.textContent = 'You drew a playable card — play it or pass';
    } else if (cardCountOf(me) === 2 && !me.unoCalled) {
      els.turnText.textContent = 'Your turn — call ONE before your last card';
    } else {
      els.turnText.textContent = 'Your turn — play a card or draw';
    }
    return;
  }
  const other = state.players[state.current];
  if (other) {
    els.turnBanner.classList.remove('is-urgent');
    let text;
    if (state.online && other.connected === false) text = `Waiting for ${esc(other.name)} to reconnect`;
    else if (state.pendingUnoFor) text = `Catch ${esc(state.pendingUnoFor)} — no ONE yet!`;
    else text = `${esc(other.name)} is thinking`;
    els.turnText.innerHTML = `${text}<span class="thinking-dots" aria-hidden="true"><i></i><i></i><i></i></span>`;
  }
}

function renderTools() {
  const me = state.players[0];
  const active = canHumanAct();
  const drawBtn = els.drawBtn;
  const unoBtn = els.unoBtn;

  if (active && state.pendingDraw > 0) {
    drawBtn.disabled = false;
    drawBtn.textContent = `Draw ${state.pendingDraw}`;
    drawBtn.setAttribute('aria-label', `Draw ${state.pendingDraw} cards and lose your turn`);
  } else if (active && state.hasDrawn) {
    drawBtn.disabled = false;
    drawBtn.textContent = 'Pass';
    drawBtn.setAttribute('aria-label', 'Pass your turn');
  } else {
    drawBtn.disabled = !active || state.hasDrawn;
    drawBtn.textContent = 'Draw card';
    drawBtn.setAttribute('aria-label', 'Draw a card');
  }

  unoBtn.classList.remove('is-ready', 'is-called');
  unoBtn.disabled = true;
  unoBtn.removeAttribute('aria-label');

  if (state.pendingUno) {
    unoBtn.disabled = false;
    unoBtn.classList.add('is-ready');
    unoBtn.innerHTML = 'ONE!<span class="uno-timer"></span>';
    unoBtn.setAttribute('aria-label', 'Call ONE now');
  } else if (state.online && state.pendingUnoFor) {
    unoBtn.disabled = false;
    unoBtn.classList.add('is-ready');
    unoBtn.textContent = 'Catch!';
    unoBtn.setAttribute('aria-label', `Catch ${state.pendingUnoFor} before they call ONE`);
  } else if (active && me.hand.length === 2 && !me.unoCalled) {
    unoBtn.disabled = false;
    unoBtn.classList.add('is-ready');
    unoBtn.textContent = 'ONE!';
    unoBtn.setAttribute('aria-label', 'Call ONE before playing your second-to-last card');
  } else if (me.unoCalled && me.hand.length <= 2) {
    unoBtn.classList.add('is-called');
    unoBtn.textContent = 'Called!';
    unoBtn.disabled = true;
  } else {
    unoBtn.textContent = 'ONE!';
  }
}

/* ============ RULES MODAL ============ */
let rulesReturnFocus = null;
function openRules() {
  rulesReturnFocus = document.activeElement;
  els.rulesModal.hidden = false;
  els.closeRulesBtn.focus();
}
function closeRules() {
  els.rulesModal.hidden = true;
  if (rulesReturnFocus && typeof rulesReturnFocus.focus === 'function') rulesReturnFocus.focus();
  rulesReturnFocus = null;
}

/* ============ EVENTS ============ */
function bindEvents() {
  els.segOptions.forEach((btn) => {
    btn.addEventListener('click', () => {
      const count = Number(btn.dataset.count);
      state.playerCount = count;
      els.segOptions.forEach((b) => {
        const selected = b === btn;
        b.classList.toggle('is-selected', selected);
        b.setAttribute('aria-pressed', String(selected));
      });
      updatePickerHint();
      Sound.unlock();
      Sound.click();
    });
  });

  els.startBtn.addEventListener('click', () => {
    Sound.unlock();
    Sound.click();
    startGame(state.playerCount);
  });

  els.modeTabs.forEach((btn) => {
    btn.addEventListener('click', () => {
      Sound.unlock();
      Sound.click();
      switchLobbyMode(btn.dataset.mode);
    });
  });
  if (els.lobbyShareBtn) {
    const shareGameLabel = canNativeShare() ? 'Share game link' : 'Copy game link';
    els.lobbyShareBtn.setAttribute('aria-label', shareGameLabel);
    els.lobbyShareBtn.title = shareGameLabel;
    els.lobbyShareBtn.addEventListener('click', () => { Sound.unlock(); Sound.click(); shareGameLink(); });
  }
  els.createRoomBtn.addEventListener('click', () => { Sound.unlock(); onlineCreate(); });
  els.joinRoomBtn.addEventListener('click', () => { Sound.unlock(); onlineJoin(); });
  els.onlineRulesBtn.addEventListener('click', openRules);
  els.nameInput.addEventListener('input', () => setOnlineError(''));
  els.nameInput.addEventListener('change', () => {
    const value = els.nameInput.value.replace(/\s+/g, ' ').trim().slice(0, 16);
    if (value) saveName(value);
  });
  els.nameInput.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (normalizeRoomCode(els.joinCodeInput.value).length === 4) onlineJoin();
    else onlineCreate();
  });
  els.joinCodeInput.addEventListener('input', () => {
    els.joinCodeInput.value = normalizeRoomCode(els.joinCodeInput.value);
    setOnlineError('');
  });
  els.joinCodeInput.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    onlineJoin();
  });
  els.copyCodeBtn.addEventListener('click', () => { Sound.unlock(); Sound.click(); copyRoomInvite('code'); });
  els.copyLinkBtn.textContent = canNativeShare() ? 'Share invite link' : 'Copy invite link';
  els.copyLinkBtn.addEventListener('click', () => { Sound.unlock(); Sound.click(); shareRoomInvite(); });
  els.roomStartBtn.addEventListener('click', () => {
    if (els.roomStartBtn.disabled) return;
    Sound.unlock();
    Sound.click();
    if (!sendOnline({ type: 'start' })) toast('Connection lost. Reconnecting…', 'bad');
  });
  els.roomSizeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.disabled) return;
      Sound.click();
      if (!sendOnline({ type: 'setTable', maxPlayers: Number(btn.dataset.seats) })) toast('Connection lost. Reconnecting…', 'bad');
    });
  });
  els.roomLeaveBtn.addEventListener('click', () => { Sound.click(); leaveOnlineRoom(); });

  els.lobbyRulesBtn.addEventListener('click', openRules);
  els.gameRulesBtn.addEventListener('click', openRules);
  els.closeRulesBtn.addEventListener('click', closeRules);
  els.rulesDoneBtn.addEventListener('click', closeRules);
  els.rulesModal.addEventListener('click', (e) => { if (e.target === els.rulesModal) closeRules(); });

  els.homeBtn.addEventListener('click', () => {
    Sound.click();
    if (state.online || online.joined) leaveOnlineRoom();
    else goLobby();
  });
  els.restartBtn.addEventListener('click', () => { Sound.unlock(); Sound.click(); startGame(state.playerCount); });
  els.soundBtn.addEventListener('click', () => {
    const on = Sound.toggle();
    els.soundBtn.classList.toggle('is-muted', !on);
    els.soundBtn.setAttribute('aria-label', on ? 'Turn sound off' : 'Turn sound on');
    els.soundBtn.title = on ? 'Sound on' : 'Sound off';
    if (on) Sound.click();
  });

  els.hand.addEventListener('click', (e) => {
    const btn = e.target.closest('.hand-card');
    if (!btn) return;
    humanCardClick(Number(btn.dataset.id));
  });

  els.drawBtn.addEventListener('click', () => {
    if (state.hasDrawn && canHumanAct()) humanPass();
    else humanDraw();
  });
  els.drawPile.addEventListener('click', humanDraw);
  els.unoBtn.addEventListener('click', callUno);

  els.colorModal.addEventListener('click', (e) => {
    const choice = e.target.closest('.color-choice');
    if (!choice) return;
    pickColor(choice.dataset.color);
  });

  els.winModal.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-win-action]');
    if (!btn || btn.disabled) return;
    Sound.click();
    const action = btn.dataset.winAction;
    if (action === 'again') {
      if (state.online) {
        btn.disabled = true;
        btn.textContent = 'Ready — waiting…';
        if (!sendOnlineAction({ action: 'rematch' })) {
          btn.disabled = false;
          btn.textContent = 'Play again';
          toast('Connection lost. Reconnecting…', 'bad');
        }
      } else {
        startGame(state.playerCount);
      }
    } else if (action === 'leave') {
      leaveOnlineRoom();
    } else {
      goLobby();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!els.rulesModal.hidden) closeRules();
      return;
    }
    if (e.key.toLowerCase() === 'u' && els.colorModal.hidden && els.rulesModal.hidden && els.gameOverModal.hidden) {
      callUno();
    }
  });

  let resizeRaf = null;
  window.addEventListener('resize', () => {
    if (resizeRaf) cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(() => {
      resizeRaf = null;
      layoutHand();
    });
  });
}

/* ============ ONLINE MULTIPLAYER ============ */
function onlineConnected() {
  return !!(online.ws && online.ws.readyState === WebSocket.OPEN);
}

function storageGet(store, key) {
  try { return store.getItem(key); } catch (e) { return null; }
}
function storageSet(store, key, value) {
  try { store.setItem(key, value); } catch (e) { /* storage can be blocked */ }
}
function storageRemove(store, key) {
  try { store.removeItem(key); } catch (e) { /* storage can be blocked */ }
}

function readSavedName() {
  return (storageGet(localStorage, NAME_KEY) || '').trim().slice(0, 16);
}
function saveName(name) {
  storageSet(localStorage, NAME_KEY, name);
}
function readSession() {
  const raw = storageGet(sessionStorage, SESSION_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && parsed.code && parsed.token && parsed.name) return parsed;
  } catch (e) { /* ignore bad data */ }
  return null;
}
function saveSession(session) {
  storageSet(sessionStorage, SESSION_KEY, JSON.stringify(session));
}
function clearStoredSession() {
  storageRemove(sessionStorage, SESSION_KEY);
}
function setRoomUrl(code) {
  try {
    const url = new URL(location.href);
    if (code) {
      const next = `${url.pathname}?room=${encodeURIComponent(code)}${url.hash || ''}`;
      history.replaceState(null, '', next);
    } else {
      history.replaceState(null, '', `${url.pathname}${url.hash || ''}`);
    }
  } catch (e) { /* ignore */ }
}

function normalizeRoomCode(value) {
  return String(value == null ? '' : value).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
}

function updatePickerHint() {
  if (state.lobbyMode === 'online') els.pickerHint.textContent = ONLINE_HINTS[state.playerCount] || '';
  else els.pickerHint.textContent = PICKER_HINTS[state.playerCount] || '';
}

function switchLobbyMode(mode) {
  const next = mode === 'online' ? 'online' : 'bots';
  state.lobbyMode = next;
  els.modeTabs.forEach((btn) => {
    const selected = btn.dataset.mode === next;
    btn.classList.toggle('is-selected', selected);
    btn.setAttribute('aria-selected', String(selected));
  });
  els.botsPanel.hidden = next !== 'bots';
  els.onlinePanel.hidden = next !== 'online';
  els.lobbyLede.textContent = next === 'online' ? ONLINE_LEDE : BOT_LEDE;
  els.pickerLabel.textContent = next === 'online' ? 'ROOM SIZE' : 'PICK YOUR TABLE';
  updatePickerHint();
  if (next === 'bots') setOnlineError('');
}

function setOnlineError(message) {
  if (!message) {
    els.onlineError.hidden = true;
    els.onlineError.textContent = '';
    return;
  }
  els.onlineError.hidden = false;
  els.onlineError.textContent = message;
}

function setOnlineWake(show) {
  if (!wakeNotice) return;
  wakeNotice.hidden = !show;
  wakeNotice.textContent = show ? 'Waking the game server… The first start can take up to a minute.' : '';
}

function setOnlineBusy(busy) {
  online.connecting = !!busy;
  els.createRoomBtn.disabled = !!busy;
  els.joinRoomBtn.disabled = !!busy;
  els.onlinePanel.classList.toggle('is-busy', !!busy);
}

function cancelWakeAttempt() {
  const ws = online.ws;
  online.ws = null;
  online.want = null;
  if (ws && (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN)) {
    try { ws.close(); } catch (e) { /* ignore */ }
  }
}

function onlineAuthStart() {
  setOnlineBusy(true);
  clearTimeout(wakeTimer);
  wakeTimer = setTimeout(() => {
    wakeTimer = null;
    if (online.connecting) setOnlineWake(true);
  }, WAKE_SHOW_DELAY_MS);
  clearTimeout(authTimer);
  authTimer = setTimeout(() => {
    authTimer = null;
    if (!online.connecting) return;
    cancelWakeAttempt();
    onlineAuthEnd();
    setOnlineError('The game server is still waking up. Wait a moment and try again.');
  }, WAKE_TIMEOUT_MS);
}

function onlineAuthEnd() {
  clearTimeout(authTimer);
  authTimer = null;
  clearTimeout(wakeTimer);
  wakeTimer = null;
  setOnlineWake(false);
  setOnlineBusy(false);
}

function readPlayerName() {
  const name = els.nameInput.value.replace(/\s+/g, ' ').trim().slice(0, 16);
  if (!name) {
    setOnlineError('Enter your name first.');
    els.nameInput.focus();
    return null;
  }
  return name;
}

function onlineSocketUrl() {
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
}

function ensureSocket() {
  return new Promise((resolve, reject) => {
    if (online.ws && online.ws.readyState === WebSocket.OPEN) {
      resolve(online.ws);
      return;
    }
    if (online.ws && online.ws.readyState === WebSocket.CONNECTING) {
      const pending = online.ws;
      const onOpen = () => { cleanup(); resolve(pending); };
      const onError = () => { cleanup(); reject(new Error('connect failed')); };
      const onClose = () => { cleanup(); reject(new Error('connect failed')); };
      const cleanup = () => {
        pending.removeEventListener('open', onOpen);
        pending.removeEventListener('error', onError);
        pending.removeEventListener('close', onClose);
      };
      pending.addEventListener('open', onOpen);
      pending.addEventListener('error', onError);
      pending.addEventListener('close', onClose);
      return;
    }

    let ws;
    try {
      ws = new WebSocket(onlineSocketUrl());
    } catch (err) {
      reject(err);
      return;
    }
    online.ws = ws;
    let settled = false;
    ws.addEventListener('open', () => {
      settled = true;
      online.reconnectDelay = 500;
      if (online.want) {
        const payload = online.want;
        online.want = null;
        try { ws.send(JSON.stringify(payload)); } catch (e) { /* close handler will retry */ }
      }
      resolve(ws);
    }, { once: true });
    ws.addEventListener('error', () => {
      if (!settled) reject(new Error('connect failed'));
    }, { once: true });
    ws.addEventListener('close', () => {
      if (!settled) reject(new Error('connect failed'));
    }, { once: true });
    ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch (e) { return; }
      handleOnlineMessage(msg);
    });
    ws.addEventListener('close', () => handleOnlineSocketClose(ws));
  });
}

async function openWithAuth(payload) {
  online.want = payload;
  if (online.ws && online.ws.readyState === WebSocket.OPEN) {
    online.want = null;
    online.ws.send(JSON.stringify(payload));
    return;
  }
  try {
    await ensureSocket();
  } catch (err) {
    online.want = null;
    throw err;
  }
}

// Keep trying while a sleeping server wakes. The caller shows the waking message.
async function openWithWakeRetry(payload) {
  const deadline = Date.now() + WAKE_TIMEOUT_MS;
  let delay = WAKE_RETRY_MS;
  for (;;) {
    if (!online.connecting) throw new Error('server wake stopped');
    if (online.ws && online.ws.readyState === WebSocket.OPEN) {
      online.want = null;
      online.ws.send(JSON.stringify(payload));
      return;
    }
    online.want = payload;
    try {
      await ensureSocket();
      return;
    } catch (err) {
      if (online.ws) {
        const old = online.ws;
        online.ws = null;
        try { old.close(); } catch (e) { /* ignore */ }
      }
      if (!online.connecting || Date.now() >= deadline) throw err;
      await sleep(delay);
      delay = Math.min(Math.round(delay * 1.6), WAKE_RETRY_MAX_MS);
    }
  }
}

function sendOnline(payload) {
  if (!onlineConnected()) return false;
  try {
    online.ws.send(JSON.stringify(payload));
    return true;
  } catch (e) {
    return false;
  }
}

function sendOnlineAction(payload) {
  return sendOnline({ type: 'action', ...payload });
}

async function onlineCreate() {
  if (online.connecting) return;
  const name = readPlayerName();
  if (!name) return;
  Sound.unlock();
  setOnlineError('');
  onlineAuthStart();
  online.waking = true;
  try {
    await openWithWakeRetry({ type: 'create', name, maxPlayers: state.playerCount });
  } catch (err) {
    if (online.connecting) {
      onlineAuthEnd();
      setOnlineError(CONNECT_ERROR);
    }
  } finally {
    online.waking = false;
  }
}

async function onlineJoin() {
  if (online.connecting) return;
  const name = readPlayerName();
  if (!name) return;
  const code = normalizeRoomCode(els.joinCodeInput.value);
  els.joinCodeInput.value = code;
  if (code.length !== 4) {
    setOnlineError('Enter the 4-letter room code.');
    els.joinCodeInput.focus();
    return;
  }
  Sound.unlock();
  setOnlineError('');
  onlineAuthStart();
  const saved = online.session || readSession();
  const payload = { type: 'join', code, name };
  if (saved && saved.code === code && saved.token) payload.token = saved.token;
  online.waking = true;
  try {
    await openWithWakeRetry(payload);
  } catch (err) {
    if (online.connecting) {
      onlineAuthEnd();
      setOnlineError(CONNECT_ERROR);
    }
  } finally {
    online.waking = false;
  }
}

function handleJoined(msg) {
  const wasReconnect = !!online.joined;
  const name = msg.name || 'Player';
  online.joined = true;
  online.offline = false;
  online.reconnectDelay = 500;
  if (online.reconnectTimer) {
    clearTimeout(online.reconnectTimer);
    online.reconnectTimer = null;
  }
  online.session = { code: msg.code, token: msg.token, name };
  saveSession(online.session);
  saveName(name);
  els.nameInput.value = name;
  onlineAuthEnd();
  setOnlineError('');
  setRoomUrl(msg.code);
  if (wasReconnect) toast('Connected again.', 'good');
}

function handleOnlineError(msg) {
  if (!online.joined) {
    onlineAuthEnd();
    if (online.session) {
      online.session = null;
      clearStoredSession();
      setRoomUrl(null);
    }
    setOnlineError(msg.message || 'Something went wrong. Try again.');
    return;
  }
  if (msg.code === 'ROOM_CLOSED') {
    handleOnlineKicked(msg.message || 'The room has closed.');
    return;
  }
  state.busy = false;
  if (state.online && state.phase === 'playing') render();
  Sound.error();
  toast(msg.message || 'That move did not work.', 'bad');
}

function handleOnlineMessage(msg) {
  switch (msg.type) {
    case 'joined': handleJoined(msg); break;
    case 'sync': applyOnlineSync(msg); break;
    case 'error': handleOnlineError(msg); break;
    case 'left':
      if (online.joined) handleOnlineKicked('You left the room.');
      break;
    default: break;
  }
}

function handleOnlineSocketClose(ws) {
  if (ws !== online.ws) return;
  online.ws = null;
  if (online.want) online.want = null;

  if (online.joined && online.session) {
    if (!online.offline) {
      online.offline = true;
      toast('Connection lost. Reconnecting…', 'bad');
    }
    if (state.online) render();
    if (online.room && !state.online) {
      els.roomStatus.hidden = false;
      els.roomStatus.textContent = 'Connection lost. Reconnecting…';
    }
    scheduleReconnect();
    return;
  }

  if (online.connecting) {
    if (online.waking) return;
    onlineAuthEnd();
    setOnlineError(CONNECT_ERROR);
  }
}

function scheduleReconnect() {
  if (online.reconnectTimer || !online.joined || !online.session) return;
  const delay = online.reconnectDelay;
  online.reconnectDelay = Math.min(Math.round(online.reconnectDelay * 1.7), 5000);
  online.reconnectTimer = setTimeout(async () => {
    online.reconnectTimer = null;
    if (!online.joined || !online.session) return;
    if (online.ws && (online.ws.readyState === WebSocket.OPEN || online.ws.readyState === WebSocket.CONNECTING)) return;
    const saved = online.session;
    try {
      await openWithAuth({ type: 'join', code: saved.code, name: saved.name, token: saved.token });
    } catch (err) {
      scheduleReconnect();
    }
  }, delay);
}

function clearOnlineClient() {
  if (online.reconnectTimer) {
    clearTimeout(online.reconnectTimer);
    online.reconnectTimer = null;
  }
  clearTimeout(authTimer);
  authTimer = null;
  clearTimeout(wakeTimer);
  wakeTimer = null;
  setOnlineWake(false);
  online.waking = false;
  online.session = null;
  online.room = null;
  online.joined = false;
  online.round = null;
  online.reconnectDelay = 500;
  online.offline = false;
  online.want = null;
  clearStoredSession();
  setRoomUrl(null);
  winModalSig = '';
  setOnlineBusy(false);
}

function leaveOnlineRoom() {
  const wasInRoom = online.joined;
  if (wasInRoom) sendOnline({ type: 'leave' });
  clearOnlineClient();
  setOnlineError('');
  goLobby();
  switchLobbyMode('online');
  if (wasInRoom) toast('You left the room.');
}

function handleOnlineKicked(message) {
  clearOnlineClient();
  goLobby();
  switchLobbyMode('online');
  setOnlineError(message);
  toast(message, 'bad');
}

function handleOnlineEvents(events) {
  for (const ev of events) {
    if (ev.sound) {
      const fn = Sound[ev.sound];
      if (typeof fn === 'function') {
        try { fn(); } catch (e) { /* sound is optional */ }
      }
    }
    if (ev.toast) toast(ev.toast, ev.kind || '');
    if (ev.confetti) launchConfetti();
  }
}

function applyOnlineViewToState(view) {
  state.online = true;
  state.phase = view.phase;
  state.players = view.players.map((p) => ({
    id: p.id,
    name: p.name,
    avatar: p.avatar,
    isBot: !!p.isBot,
    isHuman: !p.isBot,
    connected: p.connected !== false,
    hand: p.hand || null,
    handCount: p.handCount,
    unoCalled: !!p.unoCalled,
  }));
  state.playerCount = view.players.length;
  state.current = view.current;
  state.direction = view.direction;
  state.deckCount = view.deckCount;
  state.discard = view.discard || [];
  state.currentColor = view.currentColor;
  state.busy = !!view.busy;
  state.winner = view.winner;
  state.hasDrawn = !!view.hasDrawn;
  state.drawnCardId = view.drawnCardId === undefined ? null : view.drawnCardId;
  state.justPlayed = !!view.justPlayed;
  state.pendingDraw = view.pendingDraw || 0;
  state.pendingUno = !!view.pendingUno;
  state.pendingUnoResolve = null;
  state.pendingUnoFor = view.pendingUnoFor || null;
  state.rematchReady = !!view.rematchReady;
}

function applyOnlineSync(msg) {
  if (!online.joined) return;
  onlineAuthEnd();
  setOnlineError('');
  online.room = msg.room || null;

  if (!msg.view) {
    online.round = null;
    online.offline = false;
    state.online = false;
    state.phase = 'lobby';
    winModalSig = '';
    els.restartBtn.hidden = false;
    els.homeBtn.title = 'Back to lobby';
    els.homeBtn.setAttribute('aria-label', 'Back to lobby');
    closeColorModal();
    els.gameOverModal.hidden = true;
    els.rulesModal.hidden = true;
    els.confetti.innerHTML = '';
    renderRoom();
    showScreen('room');
    if (msg.events && msg.events.length) handleOnlineEvents(msg.events);
    return;
  }

  const view = msg.view;
  const isNewRound = online.round !== view.round;
  online.round = view.round;
  online.offline = false;
  if (isNewRound) {
    winModalSig = '';
    clearTimeout(confettiTimer);
    els.gameOverModal.hidden = true;
    els.rulesModal.hidden = true;
    closeColorModal();
    els.confetti.innerHTML = '';
    state.animateHand = true;
    Sound.unlock();
  }
  applyOnlineViewToState(view);
  els.restartBtn.hidden = true;
  els.homeBtn.title = 'Leave room';
  els.homeBtn.setAttribute('aria-label', 'Leave room');
  showScreen('game');
  render();
  state.animateHand = false;
  if (view.phase === 'gameover') showWinModal(view.winner);
  else els.gameOverModal.hidden = true;
  if (msg.events && msg.events.length) handleOnlineEvents(msg.events);
}

function onlineCardClick(cardId) {
  if (!onlineConnected()) {
    toast('Connection lost. Reconnecting…', 'bad');
    return;
  }
  if (state.phase !== 'playing') return;
  const me = state.players[0];
  const card = me && me.hand ? me.hand.find((c) => c.id === cardId) : null;
  if (!card) return;

  if (!canHumanAct()) {
    if (state.current === 0 && state.pendingUno) toast('Tap ONE! first — quick!', 'bad');
    else if (state.current !== 0) toast('Hold on — it is not your turn yet.');
    return;
  }
  if (state.hasDrawn && card.id !== state.drawnCardId) {
    showCardInvalid(cardId, 'You can only play the card you just drew.');
    return;
  }
  if (!isCardPlayable(card, me.hand, state.currentColor, topCard(), state.pendingDraw || 0)) {
    if (state.pendingDraw > 0) {
      showCardInvalid(cardId, `Stack a Draw Two or Wild Draw Four, or draw ${state.pendingDraw}.`);
    } else if (card.kind === 'wild4' && me.hand.some((c) => c.id !== card.id && c.color === state.currentColor)) {
      showCardInvalid(cardId, `Wild Draw Four only works when you have no ${COLOR_NAMES[state.currentColor]} cards.`);
    } else {
      showCardInvalid(cardId, 'That card does not match the color or symbol.');
    }
    return;
  }

  if (card.kind === 'wild' || card.kind === 'wild4') {
    state.busy = true;
    render();
    askColor().then((color) => {
      if (!color) {
        if (state.online) {
          state.busy = false;
          render();
        }
        return;
      }
      Sound.click();
      if (state.online) {
        if (!sendOnlineAction({ action: 'play', cardId, color })) {
          state.busy = false;
          render();
          toast('Connection lost. Reconnecting…', 'bad');
        }
      }
    });
  } else {
    state.busy = true;
    render();
    if (!sendOnlineAction({ action: 'play', cardId })) {
      state.busy = false;
      render();
      toast('Connection lost. Reconnecting…', 'bad');
    }
  }
}

function onlineAction(action) {
  if (!onlineConnected()) {
    toast('Connection lost. Reconnecting…', 'bad');
    return;
  }
  if (!canHumanAct()) return;
  if (action === 'draw' && state.hasDrawn) return;
  if (action === 'pass' && !state.hasDrawn) return;
  state.busy = true;
  render();
  if (!sendOnlineAction({ action })) {
    state.busy = false;
    render();
    toast('Connection lost. Reconnecting…', 'bad');
  }
}

function onlineCallUno() {
  if (!onlineConnected()) {
    toast('Connection lost. Reconnecting…', 'bad');
    return;
  }
  if (state.phase !== 'playing') return;
  const me = state.players[0];
  if (!me) return;
  if (state.pendingUno) {
    sendOnlineAction({ action: 'uno' });
    return;
  }
  if (state.pendingUnoFor) {
    sendOnlineAction({ action: 'catch' });
    return;
  }
  if (canHumanAct() && cardCountOf(me) === 2 && !me.unoCalled) {
    sendOnlineAction({ action: 'uno' });
  }
}

function renderRoom() {
  const room = online.room;
  if (!room) return;
  els.roomCode.textContent = room.code;
  const hostPlayer = room.players.find((p) => p.isHost);
  const count = room.players.length;
  const openSeats = Math.max(0, room.maxPlayers - count);

  els.roomTitle.textContent = room.isHost
    ? (count < 2 ? 'Invite a friend' : openSeats > 0 ? 'Ready when you are' : 'Everyone is here!')
    : 'You are in!';
  els.roomSubtitle.textContent = room.isHost
    ? 'Share this code or the invite link. Your friend joins from their own device.'
    : `Waiting for ${hostPlayer ? hostPlayer.name : 'the host'} to start the game.`;

  let seatsHtml = '';
  for (let i = 0; i < room.maxPlayers; i++) {
    const p = room.players[i];
    if (p) {
      const tags = [];
      if (p.isYou) tags.push('<em class="tag-you">You</em>');
      if (p.isHost) tags.push('<em class="tag-host">Host</em>');
      if (!p.isBot && !p.connected) tags.push('<em class="tag-away">Offline</em>');
      seatsHtml += `<div class="room-seat is-filled${p.isYou ? ' is-you' : ''}">
        <span class="room-avatar" aria-hidden="true">${p.avatar}</span>
        <div class="room-seat-copy"><strong>${esc(p.name)}</strong><span class="room-seat-tags">${tags.join('')}</span></div>
      </div>`;
    } else {
      seatsHtml += `<div class="room-seat is-open">
        <span class="room-avatar is-open-mark" aria-hidden="true">+</span>
        <div class="room-seat-copy"><strong>Open seat</strong><span class="room-seat-tags"><em>${room.isHost ? 'A bot fills it if you start now' : 'Waiting for a player'}</em></span></div>
      </div>`;
    }
  }
  els.roomSeats.innerHTML = seatsHtml;

  els.roomHostControls.hidden = !room.isHost;
  els.roomGuestWait.hidden = !!room.isHost;
  if (!room.isHost) {
    els.roomGuestWait.innerHTML = `<span class="thinking-dots" aria-hidden="true"><i></i><i></i><i></i></span> ${hostPlayer ? esc(hostPlayer.name) : 'The host'} is getting the table ready…`;
  }

  els.roomSizeBtns.forEach((btn) => {
    const seats = Number(btn.dataset.seats);
    const selected = seats === room.maxPlayers;
    btn.classList.toggle('is-selected', selected);
    btn.setAttribute('aria-pressed', String(selected));
    const tooSmall = seats < Math.max(2, room.players.length);
    btn.disabled = tooSmall;
    btn.title = tooSmall ? 'There are already more players in this room' : `${seats} seats`;
  });

  if (room.isHost) {
    const needFriend = count < 2;
    els.roomStartBtn.disabled = needFriend;
    els.roomStartBtn.textContent = needFriend
      ? 'Waiting for a friend'
      : openSeats > 0
        ? `Start with ${openSeats} bot${openSeats === 1 ? '' : 's'}`
        : 'Start game';
    els.roomStartHint.textContent = needFriend
      ? 'A friend must join before the game can start.'
      : openSeats > 0
        ? `${openSeats} open seat${openSeats === 1 ? '' : 's'} will be filled by bot${openSeats === 1 ? '' : 's'}. The game starts by itself when every seat is full.`
        : 'All seats are full. The game starts by itself in a moment.';
  }

  if (onlineConnected() || !online.joined) {
    els.roomStatus.hidden = true;
    els.roomStatus.textContent = '';
  } else {
    els.roomStatus.hidden = false;
    els.roomStatus.textContent = 'Connection lost. Reconnecting…';
  }
}

async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (e) { /* fall through */ }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.left = '-9999px';
    area.style.top = '0';
    document.body.appendChild(area);
    area.select();
    area.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch (e) {
    return false;
  }
}

async function copyRoomInvite(kind) {
  const room = online.room;
  if (!room) return;
  const link = `${location.origin}${location.pathname}?room=${room.code}`;
  const text = kind === 'link' ? link : room.code;
  const ok = await copyText(text);
  if (ok) toast(kind === 'link' ? 'Invite link copied!' : 'Room code copied!', 'good');
  else toast(kind === 'link' ? `Could not copy. Send this link: ${link}` : `Could not copy. The room code is ${room.code}.`, 'bad');
}

function canNativeShare() {
  return typeof navigator.share === 'function' && window.isSecureContext;
}

/* Open the phone share sheet to send the game link from the start screen. */
async function shareGameLink() {
  const link = `${location.origin}${location.pathname}`;
  if (canNativeShare()) {
    try {
      await navigator.share({
        title: 'ONE — Game Night',
        text: 'Play ONE with me!',
        url: link,
      });
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
  }
  const ok = await copyText(link);
  if (ok) toast('Game link copied!', 'good');
  else toast(`Could not copy. Send this link: ${link}`, 'bad');
}

/* Open the phone share sheet to send the invite. Fall back to copying the link. */
async function shareRoomInvite() {
  const room = online.room;
  if (!room) return;
  const link = `${location.origin}${location.pathname}?room=${room.code}`;
  if (canNativeShare()) {
    try {
      await navigator.share({
        title: 'ONE — Game Night',
        text: `Play ONE with me! Room code: ${room.code}`,
        url: link,
      });
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
  }
  const ok = await copyText(link);
  if (ok) toast('Invite link copied!', 'good');
  else toast(`Could not copy. Send this link: ${link}`, 'bad');
}

function initOnlineFromUrl() {
  let code = '';
  try {
    code = normalizeRoomCode(new URLSearchParams(location.search).get('room') || '');
  } catch (e) {
    code = '';
  }
  const saved = readSession();

  if (saved && (!code || saved.code === code)) {
    els.joinCodeInput.value = saved.code;
    els.nameInput.value = saved.name;
    switchLobbyMode('online');
    online.session = saved;
    onlineAuthStart();
    online.waking = true;
    openWithWakeRetry({ type: 'join', code: saved.code, name: saved.name, token: saved.token }).catch(() => {
      if (online.connecting) {
        onlineAuthEnd();
        setOnlineError(CONNECT_ERROR);
      }
    }).finally(() => {
      online.waking = false;
    });
    return;
  }

  if (saved && code && saved.code !== code) {
    clearStoredSession();
    online.session = null;
  }
  if (code) {
    switchLobbyMode('online');
    els.joinCodeInput.value = code;
    setOnlineError('');
    if (els.nameInput.value) els.joinCodeInput.focus();
    else els.nameInput.focus();
    setTimeout(() => {
      try { els.onlinePanel.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) { /* ignore */ }
    }, 80);
  }
}

/* ============ INIT ============ */
function init() {
  renderLobbyCards();
  const savedName = readSavedName();
  if (savedName) els.nameInput.value = savedName;
  switchLobbyMode('bots');
  els.soundBtn.classList.remove('is-muted');
  bindEvents();
  showScreen('lobby');
  initOnlineFromUrl();
}

init();
