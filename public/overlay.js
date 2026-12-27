const WS_URL = 'ws://localhost:3001';
let ws;
let currentState = {};
let povProfilesRef = null;
let povActiveKey = '';

const STATS = [
  ['SCORE', 'score'], ['GOALS', 'goals'], ['ASSISTS', 'assists'],
  ['SAVES', 'saves'], ['SHOTS', 'shots'], ['DEMOS', 'demos']
];

function el(id) { return document.getElementById(id); }

function setText(id, val) {
  const e = el(id);
  const text = val ?? '';
  if (e && e.textContent !== String(text)) e.textContent = text;
}

function show(id, visible) {
  const e = el(id);
  if (!e) return;
  const shouldHide = !visible;
  if (e.classList.contains('hidden') !== shouldHide) e.classList.toggle('hidden', shouldHide);
}

function formatTime(seconds) {
  if (seconds < 0) seconds = 0;
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

// Texte sombre sur fond clair (ex. #CCC9B9), blanc sur fond foncé/saturé
function textColorFor(color) {
  const m = /^#?([0-9a-f]{6})$/i.exec((color || '').trim());
  if (!m) return '#ffffff';
  const n = parseInt(m[1], 16);
  const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.65 ? '#141414' : '#ffffff';
}

function initialsOf(name) {
  return (name || '').trim().slice(0, 3);
}

function setLogo(imgId, initialsId, logo, name) {
  const img = el(imgId);
  const ini = el(initialsId);
  if (img) {
    if (logo) {
      if (img.dataset.source !== logo) { img.src = logo; img.dataset.source = logo; }
      img.classList.remove('hidden');
    } else {
      if (img.hasAttribute('src')) img.removeAttribute('src');
      delete img.dataset.source;
      img.classList.add('hidden');
    }
  }
  if (ini) {
    ini.textContent = logo ? '' : initialsOf(name);
    ini.classList.toggle('hidden', !!logo);
  }
}

function normName(n) { return String(n || '').trim().toUpperCase(); }

// Profil (photo + lien VDO.Ninja) enregistré dans le panel pour ce pseudo
function profileOf(name) {
  const key = normName(name);
  if (!key) return null;
  return (currentState.rlPlayers || []).find(p => normName(p.name) === key) || null;
}

// ── Facecam POV : une iframe par joueur (changement de POV instantané) ────
const povCams = {}; // PSEUDO EN MAJUSCULES -> iframe
const DEBUG_POV = new URLSearchParams(location.search).has('debug');

function renderPovCam() {
  const box = el('spectated-facecam-box');
  if (!box) return;

  const profiles = currentState.rlPlayers || [];
  // Profile images and links rarely change. Avoid scanning them on every game frame.
  if (profiles !== povProfilesRef) {
    povProfilesRef = profiles;
    povActiveKey = '';
    const wanted = new Set();
    profiles.forEach(p => {
      const url = (p.vdoUrl || '').trim();
      const photo = p.image || null;
      if (!url && !photo) return;
      const key = normName(p.name);
      const kind = url ? 'cam' : 'photo';
      wanted.add(key);
      let node = povCams[key];
      if (node && node.dataset.kind !== kind) { node.remove(); delete povCams[key]; node = null; }
      if (!node) {
        if (kind === 'cam') {
          node = document.createElement('iframe');
          node.className = 'facecam-iframe pov-frame';
          node.allow = 'autoplay; camera; microphone; fullscreen; picture-in-picture';
          node.addEventListener('load', () => { node.dataset.loaded = '1'; });
        } else {
          node = document.createElement('div');
          node.className = 'pov-frame pov-photo';
          node.appendChild(document.createElement('img'));
        }
        node.dataset.kind = kind;
        box.appendChild(node);
        povCams[key] = node;
      }
      const sig = url || photo;
      if (node._sig !== sig) {
        node._sig = sig;
        if (kind === 'cam') { node.src = url; node.dataset.url = url; }
        else node.firstChild.src = photo;
      }
    });
    Object.keys(povCams).forEach(key => {
      if (!wanted.has(key)) { povCams[key].remove(); delete povCams[key]; }
    });
  }

  // 2. Affiche la webcam du joueur suivi, sauf pendant un but / replay / scoreboard
  const spectated = normName(currentState.spectatedPlayer);
  const view = currentState.view || 'hud';
  const camsOn = currentState.facecamsEnabled !== false;
  const active = view === 'hud' && camsOn && !!povCams[spectated];
  const activeKey = `${spectated}|${view}|${camsOn}|${active}`;
  if (activeKey !== povActiveKey) {
    povActiveKey = activeKey;
    Object.keys(povCams).forEach(key => povCams[key].classList.toggle('pov-active', key === spectated));
    box.classList.toggle('cam-off', !active);
  }

  // Mode diagnostic : ouvrir l'overlay avec  http://localhost:3000/?debug=1
  if (DEBUG_POV) {
    let reason = 'OK : la webcam est affichée';
    if (!spectated) reason = 'AUCUN joueur suivi (la Stats API envoie Target seulement quand tu observes un joueur)';
    else if (!povCams[spectated]) reason = `"${currentState.spectatedPlayer}" n'a ni lien VDO ni photo enregistré (pseudo différent ?)`;
    else if (view !== 'hud') reason = `vue actuelle = "${view}" (la webcam est volontairement masquée)`;
    else if (!camsOn) reason = 'facecams globales désactivées';
    const frames = Object.keys(povCams).map(k => `${k}${povCams[k].dataset.kind === 'photo' ? ' (photo, fond gris)' : povCams[k].dataset.loaded ? ' (iframe chargée)' : ' (iframe en chargement)'}`);
    let dbg = el('pov-debug');
    if (!dbg) {
      dbg = document.createElement('div');
      dbg.id = 'pov-debug';
      dbg.style.cssText = 'position:absolute;top:6px;left:50%;transform:translateX(-50%);z-index:9999;' +
        'background:rgba(0,0,0,.85);color:#7CFF7C;font:14px/1.4 monospace;padding:8px 14px;white-space:pre;';
      (el('overlay-canvas') || document.body).appendChild(dbg);
    }
    dbg.textContent = `POV (joueur suivi) : ${currentState.spectatedPlayer || '—'}\n` +
      `Profils avec webcam/photo : ${frames.length ? frames.join(', ') : 'aucun'}\n` +
      `Résultat : ${reason}`;
  }
}

function make(tag, cls, text) {
  const d = document.createElement(tag);
  if (cls) d.className = cls;
  if (text !== undefined) d.textContent = text;
  return d;
}

// ── Vues Rocket League ───────────────────────────────────────────────────
function showView(view) {
  show('view-hud', view === 'hud' || view === 'goal');
  show('view-scoreboard', view === 'scoreboard');
  show('view-goal-overlay', view === 'goal');

  // En scoreboard : le bandeau affiche "GAME x / BEST OF y" à la place du chrono
  show('hud-clock-wrap', view !== 'scoreboard');
  show('sb-game-info', view === 'scoreboard');
  renderPovCam();
}

// ── Équipes (noms, logos, couleurs, facecams) ─────────────────────────────
function renderFacecam(pos, team, enabledGlobal) {
  const box = el(`${pos}-facecam-box`);
  if (!box) return;
  const on = enabledGlobal && !!team.facecamEnabled;
  box.classList.toggle('hidden', !on);

  const iframe = el(`${pos}-facecam-iframe`);
  const fb = el(`${pos}-facecam-fallback`);
  const url = on ? (team.facecamUrl || '').trim() : '';

  if (url) {
    if (iframe && iframe.dataset.url !== url) { iframe.src = url; iframe.dataset.url = url; }
    show(`${pos}-facecam-iframe`, true);
    if (fb) fb.classList.add('hidden');
  } else {
    if (iframe && iframe.dataset.url) { iframe.removeAttribute('src'); iframe.dataset.url = ''; }
    show(`${pos}-facecam-iframe`, false);
    if (fb) {
      fb.classList.remove('hidden');
      fb.style.backgroundColor = team.color || '#CCC9B9';
    }
    setLogo(`${pos}-facecam-logo`, `${pos}-facecam-initials`, team.logo, team.name);
    const ini = el(`${pos}-facecam-initials`);
    if (ini) ini.style.color = textColorFor(team.color);
  }
  setText(`${pos}-facecam-tag`, team.name || '');
}

function renderTeams(data) {
  const teams = data.teams || {};
  const blue = teams.blue || {};
  const orange = teams.orange || {};
  const root = document.documentElement.style;

  root.setProperty('--color-left', blue.color || data.theme?.blueColor || '#0066ff');
  root.setProperty('--color-left-text', textColorFor(blue.color));
  root.setProperty('--color-right', orange.color || data.theme?.orangeColor || '#ff6b2b');
  root.setProperty('--color-right-text', textColorFor(orange.color));

  if (data.theme?.blueColor && !blue.color) root.setProperty('--color-left', data.theme.blueColor);
  if (data.theme?.orangeColor && !orange.color) root.setProperty('--color-right', data.theme.orangeColor);
  document.documentElement.dataset.animation = data.theme?.animation || 'normal';
  if (data.fontFamily) {
    root.setProperty('--font-main', `'${data.fontFamily}', 'Bahnschrift', 'Rajdhani', 'Segoe UI', sans-serif`);
  }

  const ev = (data.eventName || '').trim();
  setText('event-banner', ev);
  show('event-banner', !!ev);

  setText('hud-blue-name', blue.name || '');
  setText('hud-orange-name', orange.name || '');
  setLogo('hud-blue-logo', 'hud-blue-initials', blue.logo, blue.name);
  setLogo('hud-orange-logo', 'hud-orange-initials', orange.logo, orange.name);

  const camsOn = data.facecamsEnabled !== false;
  renderFacecam('left', blue, camsOn);
  renderFacecam('right', orange, camsOn);
}

// ── Score, chrono, série ──────────────────────────────────────────────────
function renderSeriesPips(containerId, wins, bestOf, side) {
  const container = el(containerId);
  if (!container) return;
  const needed = Math.min(4, Math.ceil((Number(bestOf) || 1) / 2));
  const signature = `${needed}:${wins}:${side}`;
  if (container.dataset.signature === signature) return;
  container.dataset.signature = signature;
  container.replaceChildren();
  for (let i = 0; i < needed; i++) {
    const pip = make('div', 'pip');
    if (i < wins) pip.classList.add(side === 'blue' ? 'won-blue' : 'won-orange');
    container.appendChild(pip);
  }
}

function renderGame(data) {
  const game = data.game || {};
  setText('hud-blue-score', game.blueScore ?? 0);
  setText('hud-orange-score', game.orangeScore ?? 0);

  const clock = el('hud-clock');
  if (clock) {
    const clockText = (game.isOT ? '+' : '') + formatTime(game.time);
    if (clock.textContent !== clockText) clock.textContent = clockText;
    clock.classList.toggle('overtime-active', !!game.isOT);
  }
  show('overtime-label', !!game.isOT);

  const bo = data.bestOf || 5;
  const num = game.number ?? 1;
  setText('hud-game-subtitle', `GAME ${num} | BEST OF ${bo}`);
  setText('sb-game-num', `GAME ${num}`);
  setText('sb-bo-label', `BEST OF ${bo}`);

  const series = data.series || { blue: 0, orange: 0 };
  renderSeriesPips('blue-series-pips', series.blue, bo, 'blue');
  renderSeriesPips('orange-series-pips', series.orange, bo, 'orange');
}

// ── Joueurs : barres de boost, carte du joueur suivi, cadran ──────────────
function renderBoostPanel(panelId, players, side, spectated) {
  const panel = el(panelId);
  if (!panel) return;
  const visiblePlayers = players.slice(0, 3);
  const signature = `${side}:${visiblePlayers.map(p => p.name).join('|')}`;
  if (panel.dataset.signature !== signature) {
    panel.dataset.signature = signature;
    const fragment = document.createDocumentFragment();
    visiblePlayers.forEach(p => {
      const card = make('div', `player-boost-card ${side}-side`);
      const row = make('div', 'p-info-row' + (side === 'orange' ? ' right-panel-row' : ''));
      const nameNode = make('span', '', p.name);
      const boostNode = make('span', '', '');
      row.append(nameNode, boostNode);
      const track = make('div', 'p-boost-track');
      const fill = make('div', `p-boost-fill fill-${side}`);
      track.appendChild(fill);
      card.append(row, track);
      card._nameNode = nameNode;
      card._boostNode = boostNode;
      card._fillNode = fill;
      fragment.appendChild(card);
    });
    panel.replaceChildren(fragment);
  }
  Array.from(panel.children).forEach((card, index) => {
    const player = visiblePlayers[index];
    if (!player) return;
    const activeTarget = player.name === spectated;
    if (card.classList.contains('active-target') !== activeTarget) card.classList.toggle('active-target', activeTarget);
    const boost = Math.max(0, Math.min(100, Number(player.boost) || 0));
    const value = String(player.boost ?? 0);
    if (card._boostNode.textContent !== value) card._boostNode.textContent = value;
    const width = `${boost}%`;
    if (card._fillNode.style.width !== width) card._fillNode.style.width = width;
  });
}

function renderPlayers(data) {
  renderPovCam();
  const players = data.players || [];
  const spectated = data.spectatedPlayer;

  renderBoostPanel('left-boost-panel', players.filter(p => p.team === 0), 'blue', spectated);
  renderBoostPanel('right-boost-panel', players.filter(p => p.team === 1), 'orange', spectated);

  const p = players.find(x => x.name === spectated);
  show('spectated-player-card', !!p);
  // Le cadran doit rester visible pour le joueur suivi, même si la Stats API
  // omet la valeur de boost (ou renvoie null) lorsqu'il est à zéro.
  show('boost-dial-container', !!p);
  if (!p) return;

  const teams = data.teams || {};
  const t = p.team === 0 ? teams.blue : teams.orange;
  const color = (t && t.color) || '#CCC9B9';

  const nameBox = el('spec-name-box');
  if (nameBox) {
    nameBox.textContent = p.name;
    nameBox.style.backgroundColor = color;
    nameBox.style.color = textColorFor(color);
  }
  setText('spec-score', p.score);
  setText('spec-goals', p.goals);
  setText('spec-shots', p.shots);
  setText('spec-assists', p.assists);
  setText('spec-saves', p.saves);

  const boost = Math.max(0, Math.min(100, p.boost ?? 0));
  const arc = el('boost-arc');
  if (arc) {
    arc.style.strokeDashoffset = 527.78 * (1 - boost / 100);
    arc.style.stroke = color;
  }
  setText('boost-numeric', Math.round(boost));
}

// ── Overlay de but ────────────────────────────────────────────────────────
function renderGoal(goal) {
  if (!goal) return;
  const teams = currentState.teams || {};
  const t = (goal.team === 1 ? teams.orange : teams.blue) || {};
  const color = t.color || '#CCC9B9';

  const overlay = el('view-goal-overlay');
  if (overlay) {
    overlay.style.setProperty('--goal-color', color);
    overlay.style.setProperty('--goal-text-color', textColorFor(color));
  }

  setText('goal-team-name', t.name || '');
  // Photo du buteur si elle existe, sinon logo de l'équipe
  const prof = profileOf(goal.scorer);
  const photo = prof && prof.image ? prof.image : null;
  setLogo('goal-team-logo', 'goal-team-initials', photo || t.logo, t.name);
  const logoBox = el('goal-logo-box');
  if (logoBox) logoBox.classList.toggle('has-photo', !!photo);
  setText('goal-scorer-name', goal.scorer || '');
  setText('goal-speed-val', `${goal.speed || 0} KM/H`);

  const hasAssist = !!goal.assisterName;
  show('goal-assist-row', hasAssist);
  setText('goal-assist-val', goal.assisterName || '');
}

// ── Scoreboard ────────────────────────────────────────────────────────────
function renderScoreboard() {
  const all = Object.values(currentState.playerCache || {});
  const blue = all.filter(p => p.team === 0).slice(0, 3);
  const orange = all.filter(p => p.team === 1).slice(0, 3);
  const fillHeader = (id, list) => {
    const h = el(id);
    if (!h) return;
    h.innerHTML = '';
    for (let i = 0; i < 3; i++) {
      const p = list[i];
      const col = make('div', 'sb-player-col', p ? p.name : '');
      h.appendChild(col);
    }
  };
  fillHeader('sb-blue-names', blue);
  fillHeader('sb-orange-names', orange);

  const body = el('sb-stats-body');
  if (!body) return;
  body.innerHTML = '';

  const valuesGrid = (list, key) => {
    const g = make('div', 'sb-values-grid');
    for (let i = 0; i < 3; i++) {
      const p = list[i];
      const v = make('div', '', p ? p[key] : '');
      g.appendChild(v);
    }
    return g;
  };

  STATS.forEach(([title, key]) => {
    const totB = blue.reduce((s, p) => s + (p[key] || 0), 0);
    const totO = orange.reduce((s, p) => s + (p[key] || 0), 0);
    const total = totB + totO;
    const pctB = total === 0 ? 50 : (totB / total) * 100;

    const row = make('div', 'sb-stat-row');
    row.appendChild(valuesGrid(blue, key));

    const center = make('div', 'sb-stat-center');
    center.appendChild(make('div', 'sb-stat-title', title));
    const bar = make('div', 'sb-comp-bar');
    const bb = make('div', 'sb-bar-blue');
    const bo = make('div', 'sb-bar-orange');
    bb.style.width = `${pctB}%`;
    bo.style.width = `${100 - pctB}%`;
    bar.appendChild(bb);
    bar.appendChild(bo);
    center.appendChild(bar);
    row.appendChild(center);

    row.appendChild(valuesGrid(orange, key));
    body.appendChild(row);
  });
}


// ── Application de l'état complet ─────────────────────────────────────────
function applyFullState(data) {
  currentState = data;
  renderTeams(data);
  renderGame(data);
  renderPlayers(data);
  if (data.view === 'scoreboard') renderScoreboard();
  if (data.view === 'goal') renderGoal(data.currentGoal);
  showView(data.view || 'hud');

}

// ── WebSocket Connexion Overlay ────────────────────────────────────────────
function connect() {
  ws = new WebSocket(WS_URL);

  ws.onopen = () => {
    ws.send(JSON.stringify({ type: 'request_state' }));
  };

  ws.onmessage = ({ data }) => {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }

    switch (msg.type) {
      case 'full_state':
        applyFullState(msg.data);
        break;

      case 'state_update': {
        const d = msg.data || {};
        if (d.game) currentState.game = { ...(currentState.game || {}), ...d.game };
        if (d.players) currentState.players = d.players;
        if ('spectatedPlayer' in d) currentState.spectatedPlayer = d.spectatedPlayer;
        renderGame(currentState);
        renderPlayers(currentState);
        break;
      }

      case 'view_change': {
        const d = msg.data || {};
        if (d.playerCache) currentState.playerCache = d.playerCache;
        if (d.series) currentState.series = d.series;
        if (d.goal) currentState.currentGoal = d.goal;
        currentState.view = d.view || 'hud';
        if (currentState.view === 'scoreboard') { renderGame(currentState); renderScoreboard(); }
        if (currentState.view === 'goal') renderGoal(currentState.currentGoal);
        showView(currentState.view);
        break;
      }

      case 'game_reset':
        break;
    }
  };

  ws.onclose = () => setTimeout(connect, 3000);
  ws.onerror = () => ws.close();
}

connect();
