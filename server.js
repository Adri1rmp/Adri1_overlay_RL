const express = require('express');
const WebSocket = require('ws');
const http = require('http');
const path = require('path');
const fs = require('fs');
const fsp = require('fs/promises');
const { dialog } = require('electron');

const HTTP_PORT = 3000;
const WS_PORT = 3001;
const RL_RECONNECT_INTERVAL = 3000;

let appDir = __dirname;
let dataDir;
let teamsFile;
let stateFile;
let facecamsFile;
let rlPlayersFile; // Photos + liens VDO.Ninja des joueurs Rocket League

let appVersion = '4.0.0';
try {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
  appVersion = pkg.version;
} catch (e) { console.error('Error reading package.json version:', e); }

// Palette par défaut de l’overlay
const COLOR_CLOUD = '#0066ff';
const COLOR_BLUE = '#0066ff';
const COLOR_ORANGE = '#ff6b2b';

// ─── État global du panel overlay ─────
let state = {
  version: appVersion,
  view: 'hud',              // 'hud' | 'scoreboard' | 'goal'
  eventName: '',
  fontFamily: 'Bourgeois',
  theme: { blueColor: '#0066ff', orangeColor: '#ff6b2b', animation: 'normal' },
  facecamsEnabled: true,
  cloudSide: 'blue',         // 'blue' (gauche) ou 'orange' (droite)
  opponentColorMode: 'orange', // 'orange' ou 'blue'
  banner: { visible: false, images: [], interval: 10 },
  bestOf: 5,
  teams: {
    blue:   { name: '', logo: null, color: COLOR_CLOUD, facecamEnabled: false },
    orange: { name: '', logo: null, color: COLOR_ORANGE, facecamEnabled: false }
  },
  series:  { blue: 0, orange: 0 },
  game:    { blueScore: 0, orangeScore: 0, time: 300, isOT: false, number: 1 },
  gameTeams: { blue: '', orange: '' },
  players: [],
  playerCache: {},
  currentGoal: null,
  spectatedPlayer: null,
  rlConnected: false,
  updateAvailable: null,
  updateChecksEnabled: true,

};

let savedTeams = [];
let savedFacecams = [];
let savedRlPlayers = []; // [{ name, image, vdoUrl }]

// Les couleurs appartiennent aux équipes. Ne pas les écraser lors d'une synchro d'état.
function syncTeamColors() {
  if (!state.teams.blue.color) state.teams.blue.color = COLOR_BLUE;
  if (!state.teams.orange.color) state.teams.orange.color = COLOR_ORANGE;
}

function savedTeamColor(team) {
  const name = String(team?.name || '').trim().toLocaleUpperCase();
  if (!name) return null;
  const saved = savedTeams.find(item => String(item.name || '').trim().toLocaleUpperCase() === name);
  return saved && /^#[0-9a-f]{6}$/i.test(saved.color || '') ? saved.color : null;
}

// ─── Joueurs Rocket League : photo (affichée au but) + lien VDO.Ninja (webcam POV) ───
function loadRlPlayers() {
  try {
    if (fs.existsSync(rlPlayersFile)) {
      savedRlPlayers = JSON.parse(fs.readFileSync(rlPlayersFile, 'utf8'));
    }
  } catch (e) { savedRlPlayers = []; }
}

function saveRlPlayers() {
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(rlPlayersFile, JSON.stringify(savedRlPlayers, null, 2));
    return true;
  } catch (e) { console.error('Error saving RL players:', e); }
  return false;
}



// ─── Helpers ─────────────────────────────────────────────────────────────────
function loadTeams() {
  try {
    if (fs.existsSync(teamsFile)) {
      savedTeams = JSON.parse(fs.readFileSync(teamsFile, 'utf8'));
    }
  } catch (e) { savedTeams = []; }
}

function saveTeams() {
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(teamsFile, JSON.stringify(savedTeams, null, 2));
  } catch (e) { console.error('Error saving teams:', e); }
}

function loadFacecams() {
  try {
    if (fs.existsSync(facecamsFile)) {
      savedFacecams = JSON.parse(fs.readFileSync(facecamsFile, 'utf8'));
    }
  } catch (e) { savedFacecams = []; }
}

function saveFacecams() {
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(facecamsFile, JSON.stringify(savedFacecams, null, 2));
  } catch (e) { console.error('Error saving facecams:', e); }
}

function loadState() {
  try {
    if (fs.existsSync(stateFile)) {
      const saved = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      if (saved.activeModule) state.activeModule = saved.activeModule;
      if (saved.eventName) state.eventName = saved.eventName;
      if (saved.fontFamily) state.fontFamily = saved.fontFamily;
      if (saved.theme) state.theme = { ...state.theme, ...saved.theme };
      if (saved.facecamsEnabled !== undefined) state.facecamsEnabled = saved.facecamsEnabled;
      if (saved.cloudSide) state.cloudSide = saved.cloudSide;
      if (saved.opponentColorMode) state.opponentColorMode = saved.opponentColorMode;
      if (saved.banner) state.banner = saved.banner;
      if (saved.bestOf) state.bestOf = saved.bestOf;
      if (saved.teams) state.teams = saved.teams;
      if (saved.series) state.series = saved.series;
      if (saved.game && typeof saved.game.number === 'number') {
        state.game.number = saved.game.number;
      }
    }
  } catch (e) { console.error('Error loading state:', e); }
  syncTeamColors();
}

function saveAppState() {
  try {
    const toSave = {
      activeModule: state.activeModule,
      eventName: state.eventName,
      fontFamily: state.fontFamily,
      theme: state.theme,
      facecamsEnabled: state.facecamsEnabled,
      cloudSide: state.cloudSide,
      opponentColorMode: state.opponentColorMode,
      banner: state.banner,
      bestOf: state.bestOf,
      teams: state.teams,
      series: state.series,
      game: { number: state.game.number },
    };
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(stateFile, JSON.stringify(toSave, null, 2));
  } catch (e) { console.error('Error saving state:', e); }
}

function broadcast(clients, msg) {
  const str = JSON.stringify(msg);
  clients.forEach(ws => {
    if (ws.readyState === WebSocket.OPEN) ws.send(str);
  });
}

function formatTime(seconds) {
  if (seconds < 0) seconds = 0;
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function getSavedRlProfiles() {
  const profiles = new Map();
  for (const team of savedTeams) {
    for (const player of team.players || []) {
      const key = String(player.name || '').trim().toLocaleUpperCase();
      if (!key) continue;
      if (!profiles.has(key)) profiles.set(key, { name: player.name, image: player.image || null, vdoUrl: player.vdoUrl || '' });
    }
  }
  // Explicit Rocket League profiles override the roster defaults by pseudo.
  for (const player of savedRlPlayers) {
    const key = String(player.name || '').trim().toLocaleUpperCase();
    if (key) {
      const rosterProfile = profiles.get(key) || {};
      profiles.set(key, { ...rosterProfile, ...player, vdoUrl: player.vdoUrl || rosterProfile.vdoUrl || '', name: player.name });
    }
  }
  return [...profiles.values()];
}

function getFullState() {
  syncTeamColors();
  return {
    type: 'full_state',
    data: {
      ...state,
      savedTeams,
      facecams: savedFacecams,
      rlPlayers: getSavedRlProfiles(),
      formattedTime: formatTime(state.game.time)
    }
  };
}

// ─── Client Stats API Rocket League (officielle) ─────────────────────────────
// Le jeu ouvre DEUX sockets locaux dès que PacketSendRate > 0 :
//   • TCP        127.0.0.1:49123  (Port)
//   • WebSocket  127.0.0.1:49124  (WebPort)
// On essaie le TCP puis le WebSocket en alternance jusqu'à ce que l'un des deux réponde.
const net = require('net');
const RL_HOST = '127.0.0.1';
const RL_TCP_PORT = 49123;
const RL_WS_PORT = 49124;
let rlMode = 'tcp';            // 'tcp' | 'ws' : transport essayé à la prochaine tentative
let rlSocket = null;           // socket TCP actif
let rlWsClient = null;         // WebSocket actif
let rlReconnectTimer = null;
let rlNoDataTimer = null;
let rlFirstMsgLogged = false;
let rlGotData = false;
let rlFailStreak = 0;
let rlBuffer = '';
let bridgeClients = new Set();
let liveUpdateTimer = null;
let lastLiveUpdateAt = 0;
const LIVE_UPDATE_INTERVAL_MS = 1000 / 30;

function broadcastLiveState() {
  broadcast(bridgeClients, {
    type: 'state_update',
    data: {
      game: { ...state.game, formattedTime: formatTime(state.game.time) },
      players: state.players,
      spectatedPlayer: state.spectatedPlayer,
      facecams: savedFacecams
    }
  });
}

function scheduleLiveStateBroadcast() {
  if (liveUpdateTimer) return;
  const delay = Math.max(0, LIVE_UPDATE_INTERVAL_MS - (Date.now() - lastLiveUpdateAt));
  liveUpdateTimer = setTimeout(() => {
    liveUpdateTimer = null;
    lastLiveUpdateAt = Date.now();
    broadcastLiveState();
  }, delay);
}

// Découpe un flux où les objets JSON sont collés ou séparés par des retours à la ligne.
// Retourne les objets complets et le morceau incomplet à garder pour le prochain paquet.
function extractJsonObjects(buf) {
  const objects = [];
  let depth = 0, start = -1, inStr = false, esc = false;
  for (let i = 0; i < buf.length; i++) {
    const c = buf[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') { if (depth === 0) start = i; depth++; }
    else if (c === '}' && depth > 0) {
      depth--;
      if (depth === 0) { objects.push(buf.slice(start, i + 1)); start = -1; }
    }
  }
  const rest = depth > 0 && start >= 0 ? buf.slice(start) : '';
  return { objects, rest };
}

function setRLConnected(value) {
  if (state.rlConnected === value) return;
  state.rlConnected = value;
  broadcast(bridgeClients, { type: 'rl_status', data: { connected: value } });
}

function processRLObjects(objects) {
  for (const txt of objects) {
    if (!rlGotData) {
      rlGotData = true;
      clearTimeout(rlNoDataTimer);
    }
    if (!rlFirstMsgLogged) {
      rlFirstMsgLogged = true;
      console.log('[RL] Premier message reçu :', txt.slice(0, 300));
    }
    try { handleRLEvent(JSON.parse(txt)); }
    catch (e) { console.error('[RL] Erreur événement:', e.message); }
  }
}

// Appelé quand un des deux transports est réellement connecté
function onRLOpen(label) {
  console.log(`[RL] Connecté à la Stats API de Rocket League (${label})`);
  rlFailStreak = 0;
  rlGotData = false;
  rlBuffer = '';
  setRLConnected(true);
  clearTimeout(rlNoDataTimer);
  rlNoDataTimer = setTimeout(() => {
    if (!rlGotData) {
      console.log('[RL] Connecté mais aucun paquet après 10 s. Lance une partie (rien n\'est envoyé dans les menus)');
      console.log('[RL] et vérifie PacketSendRate > 0 dans TAStatsAPI.ini (prioritaire) ou DefaultStatsAPI.ini.');
    }
  }, 10000);
}

// Appelé à la fermeture d'un transport. wasOpen = la connexion avait bien été établie.
function onRLClose(wasOpen) {
  clearTimeout(rlNoDataTimer);
  rlBuffer = '';
  rlGotData = false;
  setRLConnected(false);
  if (!wasOpen) {
    rlFailStreak++;
    if (rlFailStreak === 1 || rlFailStreak % 10 === 0) {
      console.log(`[RL] Stats API injoignable (essai ${rlFailStreak}, TCP ${RL_TCP_PORT} / WebSocket ${RL_WS_PORT}).`);
      console.log('[RL] Rocket League doit être lancé APRÈS avoir mis PacketSendRate > 0 dans TAStatsAPI.ini (ou DefaultStatsAPI.ini).');
    }
    rlMode = rlMode === 'tcp' ? 'ws' : 'tcp';   // on essaie l'autre transport au prochain tour
  }
  scheduleRLReconnect();
}

function connectRLTcp() {
  const sock = net.connect({ host: RL_HOST, port: RL_TCP_PORT });
  rlSocket = sock;
  let opened = false;
  sock.setEncoding('utf8');
  sock.setNoDelay(true);
  sock.setKeepAlive(true, 5000);

  sock.on('connect', () => { opened = true; onRLOpen(`TCP ${RL_TCP_PORT}`); });

  sock.on('data', (chunk) => {
    rlBuffer += chunk;
    if (rlBuffer.length > 5 * 1024 * 1024) rlBuffer = '';   // garde-fou : flux illisible
    const { objects, rest } = extractJsonObjects(rlBuffer);
    rlBuffer = rest;
    processRLObjects(objects);
  });

  sock.on('error', (e) => {
    if (!opened) console.log(`[RL] TCP ${RL_HOST}:${RL_TCP_PORT} : ${e.code || e.message}`);
  });

  sock.on('close', () => {
    if (rlSocket !== sock) return;
    rlSocket = null;
    onRLClose(opened);
  });
}

function connectRLWebSocket() {
  const client = new WebSocket(`ws://${RL_HOST}:${RL_WS_PORT}`);
  rlWsClient = client;
  let opened = false;

  client.on('open', () => { opened = true; onRLOpen(`WebSocket ${RL_WS_PORT}`); });

  client.on('message', (raw) => {
    // 1 trame WebSocket = 1 message JSON complet
    processRLObjects(extractJsonObjects(raw.toString()).objects);
  });

  client.on('error', (e) => {
    if (!opened) console.log(`[RL] WebSocket ${RL_HOST}:${RL_WS_PORT} : ${e.code || e.message}`);
  });

  client.on('close', () => {
    if (rlWsClient !== client) return;
    rlWsClient = null;
    onRLClose(opened);
  });
}

function connectToRL() {
  if (rlSocket || rlWsClient) return;
  if (rlMode === 'tcp') connectRLTcp();
  else connectRLWebSocket();
}

function scheduleRLReconnect() {
  if (rlReconnectTimer) return;
  rlReconnectTimer = setTimeout(() => {
    rlReconnectTimer = null;
    connectToRL();
  }, RL_RECONNECT_INTERVAL);
}

function handleRLEvent(msg) {
  // La Stats API officielle et certains wrappers SOS utilisent des casses différentes.
  const event = String(msg.event || msg.Event || msg.type || msg.Type || '').trim().toLocaleLowerCase();
  let data = msg.data || msg.Data || {};

  if (typeof data === 'string') {
    try { data = JSON.parse(data); } catch (e) { }
  }

  switch (event) {
    case 'updatestate':
    case 'game:update_state':
      handleUpdateState(data);
      break;
    case 'goalscored':
    case 'game:goal_scored':
      handleGoalScored(data);
      break;
    case 'clockupdatedseconds':
    case 'game:clock_updated_seconds':
      handleClock(data);
      break;
    case 'goalreplaystart':
    case 'replaystart':
    case 'game:replay_start':
      handleGoalReplayStart();
      break;
    case 'goalreplayend':
    case 'replayend':
    case 'game:replay_end':
      handleGoalReplayEnd();
      break;
    case 'matchended':
    case 'game:match_ended':
    case 'game:podium_start':
    case 'podiumstart':
      handleMatchEnded(data);
      break;
    case 'matchcreated':
    case 'game:match_created':
      handleMatchCreated(data);
      break;
    default:
      break;
  }
}

function handleClock(data) {
  if ('time_seconds' in data) state.game.time = data.time_seconds;
  else if ('TimeSeconds' in data) state.game.time = data.TimeSeconds;

  if ('isOT' in data) state.game.isOT = !!data.isOT;
  else if ('bOvertime' in data) state.game.isOT = !!data.bOvertime;

  broadcast(bridgeClients, {
    type: 'state_update',
    data: {
      game: { ...state.game, formattedTime: formatTime(state.game.time) },
      players: state.players,
      spectatedPlayer: state.spectatedPlayer,
      facecams: savedFacecams
    }
  });
}

function handleUpdateState(data) {
  const game = data.game || data.Game || {};

  // SOS envoie les joueurs sous forme d'objet { id: {...} } ; l'API officielle, un tableau
  // La Stats API varie selon sa version : joueurs à la racine ou dans game,
  // et noms de champs parfois en camelCase ou en PascalCase.
  const rawPlayers = data.players || data.Players || game.players || game.Players || {};
  const isArray = Array.isArray(rawPlayers);
  const playerList = isArray ? rawPlayers : Object.values(rawPlayers);

  if ('time_seconds' in game) state.game.time = game.time_seconds;
  else if ('TimeSeconds' in game) state.game.time = game.TimeSeconds;
  else if ('SecondsRemaining' in game) state.game.time = game.SecondsRemaining;

  if ('isOT' in game) state.game.isOT = !!game.isOT;
  else if ('bOvertime' in game) state.game.isOT = !!game.bOvertime;
  else if ('IsOT' in game) state.game.isOT = !!game.IsOT;

  const teams = game.teams || game.Teams || [];
  if (teams.length >= 2) {
    teams.forEach((t, i) => {
      const num = t.num ?? t.TeamNum ?? t.teamNum ?? i;
      if (num === 0) {
        state.game.blueScore = t.score ?? t.Score ?? 0;
        state.gameTeams.blue = t.name || t.Name || 'BLUE';
      } else if (num === 1) {
        state.game.orangeScore = t.score ?? t.Score ?? 0;
        state.gameTeams.orange = t.name || t.Name || 'ORANGE';
      }
    });
  } else {
    if ('BlueScore' in game) state.game.blueScore = game.BlueScore;
    if ('OrangeScore' in game) state.game.orangeScore = game.OrangeScore;
  }

  const normalised = playerList.map(p => ({
    name:    p.name    ?? p.Name    ?? '?',
    primaryid: p.id ?? p.PrimaryId ?? p.primaryId ?? null,
    team:    Number(p.team ?? p.TeamNum ?? p.teamNum ?? p.teamnum ?? 0),
    score:   p.score   ?? p.Score   ?? 0,
    goals:   p.goals   ?? p.Goals   ?? 0,
    assists: p.assists ?? p.Assists ?? 0,
    saves:   p.saves   ?? p.Saves   ?? 0,
    shots:   p.shots   ?? p.Shots   ?? 0,
    demos:   p.demos   ?? p.Demos   ?? 0,
    boost:   p.boost   ?? p.Boost   ?? null,
    isPrimary: p.isPrimary ?? p.IsPrimary ?? false,
    isDemolished: p.bDemolished ?? p.isDemolished ?? false
  }));

  // Match detected players against saved team rosters (case-insensitive).
  const teamMatches = { blue: [], orange: [] };
  for (const player of normalised) {
    const side = player.team === 1 ? 'orange' : 'blue';
    const profile = savedRlPlayers.find(p => String(p.name).trim().toLocaleUpperCase() === String(player.name).trim().toLocaleUpperCase());
    if (profile?.image) player.image = profile.image;
    const roster = savedTeams.find(t => (t.players || []).some(r => String(r.name).trim().toLocaleUpperCase() === String(player.name).trim().toLocaleUpperCase()));
    if (roster) { teamMatches[side].push(roster); const rp = roster.players.find(r => String(r.name).trim().toLocaleUpperCase() === String(player.name).trim().toLocaleUpperCase()); if (rp?.image) player.image = rp.image; }
  }
  for (const side of ['blue', 'orange']) {
    const matched = teamMatches[side];
    const roster = matched.length ? matched.sort((a,b) => matched.filter(x=>x.name===b.name).length - matched.filter(x=>x.name===a.name).length)[0] : null;
    if (roster) state.teams[side] = { ...state.teams[side], name: roster.name, logo: roster.logo || null, color: roster.color };
  }
  state.players = normalised;
  normalised.forEach(p => { state.playerCache[p.name] = { ...p }; });

  // Joueur suivi : SOS donne un id (game.target) qu'on retrouve dans l'objet players
  let spec = null;
  const targetId = game.target;
  if ((typeof targetId === 'string' || typeof targetId === 'number') && rawPlayers[targetId]) {
    spec = rawPlayers[targetId].name || null;
  } else if (game.Target) {
    spec = game.Target.Name || game.Target.name || null;
  }

  if (spec) {
    state.spectatedPlayer = spec;
  } else {
    const primary = normalised.find(p => p.isPrimary);
    state.spectatedPlayer = primary ? primary.name : null;
  }

  if (game.bReplay === true && !state.inReplay && state.currentGoal && state.view !== 'goal') {
    handleGoalReplayStart();
  }

  if (game.bReplay === true) {
    state.inReplay = true;
  } else if (game.bReplay === false && state.inReplay) {
    state.inReplay = false;
    if (state.view === 'goal') {
      handleGoalReplayEnd();
    }
  }

  // Envoie au plus 30 mises à jour/s et garde toujours l'état le plus récent.
  scheduleLiveStateBroadcast();
}

function handleGoalScored(data) {
  const scorer   = data.scorer   || data.Scorer   || {};
  const assister = data.assister || data.Assister || null;
  let speed = data.goalspeed ?? data.GoalSpeedKPH ?? data.goalSpeedKPH ?? data.goalSpeed;
  if (speed === undefined) speed = (data.GoalSpeed ?? 0) * 0.036; // API officielle : uu/s -> km/h
  const team     = scorer.teamnum ?? scorer.TeamNum ?? scorer.teamNum ?? scorer.team ?? data.teamnum ?? 0;

  state.currentGoal = {
    scorer:   scorer.name   || scorer.Name   || '',
    assisterName: assister ? (assister.name || assister.Name || '') : null,
    speed:    Math.round(speed),
    team:     team
  };
}

function handleGoalReplayStart() {
  if (state.currentGoal) {
    state.view = 'goal';
    broadcast(bridgeClients, { type: 'view_change', data: { view: 'goal', goal: state.currentGoal } });
  }
}

function handleGoalReplayEnd() {
  state.view = 'hud';
  state.currentGoal = null;
  broadcast(bridgeClients, { type: 'view_change', data: { view: 'hud' } });
}

function handleMatchEnded(data) {
  if (state.matchEndedProcessed) return;
  state.matchEndedProcessed = true;
  if (state.game.blueScore > state.game.orangeScore) {
    state.series.blue++;
  } else if (state.game.orangeScore > state.game.blueScore) {
    state.series.orange++;
  }

  saveAppState();
  broadcastFullState();

  setTimeout(() => {
    state.view = 'scoreboard';
    broadcast(bridgeClients, {
      type: 'view_change',
      data: {
        view: 'scoreboard',
        series: state.series,
        playerCache: state.playerCache
      }
    });
  }, 3000);
}

function handleMatchCreated(data) {
  state.matchEndedProcessed = false;
  state.game.blueScore   = 0;
  state.game.orangeScore = 0;
  state.game.time        = 300;
  state.game.isOT        = false;
  if (state.series.blue !== 0 || state.series.orange !== 0) {
    state.game.number++;
  }
  state.players    = [];
  state.playerCache = {};
  state.view       = 'hud';
  saveAppState();
  broadcastFullState();
  broadcast(bridgeClients, { type: 'game_reset', data: { gameNumber: state.game.number } });
}

// ─── WS Bridge Server (port 3001) ────────────────────────────────────────────
function startBridgeServer() {
  const wss = new WebSocket.Server({ port: WS_PORT });
  wss.on('error', (err) => console.error(`[Bridge] Erreur WS :${WS_PORT}`, err.message));

  wss.on('connection', (ws) => {
    bridgeClients.add(ws);
    ws.send(JSON.stringify(getFullState()));

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        handleControlMessage(msg, ws);
      } catch (e) {}
    });

    ws.on('close', () => bridgeClients.delete(ws));
    ws.on('error', () => bridgeClients.delete(ws));
  });

  console.log(`[Bridge] WS server on :${WS_PORT}`);
}

function handleControlMessage(msg, ws) {
  switch (msg.type) {
    // ─── COMMANDES ROCKET LEAGUE (100% CONSERVÉES) ───
    case 'set_overlay_theme':
      state.fontFamily = String(msg.data?.fontFamily || state.fontFamily);
      state.theme = { ...state.theme, ...(msg.data?.theme || {}) };
      state.teams.blue.color = state.theme.blueColor || COLOR_BLUE;
      state.teams.orange.color = state.theme.orangeColor || COLOR_ORANGE;
      saveAppState(); broadcastFullState(); break;

    case 'save_roster_team': {
      const team = msg.data || {};
      const name = String(team.name || '').trim();
      if (!name) break;
      const key = name.toLocaleUpperCase();
      const entry = { name, color: /^#[0-9a-f]{6}$/i.test(team.color) ? team.color : COLOR_BLUE, logo: team.logo || null,
        players: (Array.isArray(team.players) ? team.players : []).map(p => ({ name: String(p.name || '').trim(), image: p.image || null, vdoUrl: String(p.vdoUrl || '').trim() })).filter(p => p.name) };
      const oldKey = String(team.replaceName || name).toLocaleUpperCase();
      savedTeams = savedTeams.filter(t => { const teamKey = String(t.name).toLocaleUpperCase(); return teamKey !== oldKey && teamKey !== key; });
      savedTeams.push(entry);
      saveTeams(); broadcastFullState(); break;
    }
    case 'delete_roster_team':
      savedTeams = savedTeams.filter(t => t.name !== msg.data?.name); saveTeams(); broadcastFullState(); break;
    case 'set_event_name':
      state.eventName = msg.data.name || '';
      saveAppState();
      broadcastFullState();
      break;

    case 'set_font_family':
      state.fontFamily = msg.data.fontFamily || 'Bourgeois';
      saveAppState();
      broadcastFullState();
      break;

    case 'set_banner_visibility':
      state.banner.visible = !!msg.data.visible;
      saveAppState();
      broadcastFullState();
      break;

    case 'set_team':
      if (msg.data.side === 'blue' || msg.data.side === 'orange') {
        state.teams[msg.data.side] = {
          ...state.teams[msg.data.side],
          name: msg.data.name || '',
          logo: msg.data.logo || null,
          color: msg.data.color || state.teams[msg.data.side].color,
          facecamEnabled: msg.data.facecamEnabled !== undefined ? !!msg.data.facecamEnabled : !!state.teams[msg.data.side].facecamEnabled,
          facecamUrl: msg.data.facecamUrl !== undefined ? msg.data.facecamUrl : (state.teams[msg.data.side].facecamUrl || '')
        };
        saveAppState();
        broadcastFullState();
      }
      break;

    case 'swap_teams': {
      const tempTeams = { ...state.teams.blue };
      state.teams.blue = { ...state.teams.orange };
      state.teams.orange = tempTeams;

      // Les couleurs enregistrées dans le roster suivent leur équipe.
      // Sinon, la couleur suit le côté après le swap : bleu à gauche, orange à droite.
      state.teams.blue.color = savedTeamColor(state.teams.blue) || COLOR_BLUE;
      state.teams.orange.color = savedTeamColor(state.teams.orange) || COLOR_ORANGE;

      const tempSeries = state.series.blue;
      state.series.blue = state.series.orange;
      state.series.orange = tempSeries;

      state.cloudSide = state.cloudSide === 'blue' ? 'orange' : 'blue';
      state.opponentColorMode = state.opponentColorMode === 'orange' ? 'blue' : 'orange';

      syncTeamColors();
      saveAppState();
      broadcastFullState();
      break;
    }

    case 'set_opponent_color':
      if (msg.data.mode === 'blue' || msg.data.mode === 'orange') {
        state.opponentColorMode = msg.data.mode;
        syncTeamColors();
        saveAppState();
        broadcastFullState();
      }
      break;

    case 'adjust_series':
      if (msg.data.side === 'blue' || msg.data.side === 'orange') {
        state.series[msg.data.side] = Math.max(0, Math.min(Math.ceil(state.bestOf / 2), state.series[msg.data.side] + (msg.data.delta || 0)));
        saveAppState();
        broadcastFullState();
      }
      break;

    case 'set_best_of':
      state.bestOf = msg.data.value || 5;
      state.game.number = Math.min(state.game.number, state.bestOf);
      state.series.blue = Math.min(state.series.blue, Math.ceil(state.bestOf / 2));
      state.series.orange = Math.min(state.series.orange, Math.ceil(state.bestOf / 2));
      saveAppState();
      broadcastFullState();
      break;

    case 'adjust_game_number':
      state.game.number = Math.max(1, Math.min(state.bestOf, state.game.number + (msg.data.delta || 0)));
      saveAppState();
      broadcastFullState();
      break;

    case 'force_scoreboard':
      state.view = 'scoreboard';
      broadcast(bridgeClients, { type: 'view_change', data: { view: 'scoreboard', playerCache: state.playerCache } });
      break;

    case 'force_hud':
      state.view = 'hud';
      broadcast(bridgeClients, { type: 'view_change', data: { view: 'hud' } });
      break;

    case 'set_facecams_enabled':
      state.facecamsEnabled = !!msg.data.enabled;
      saveAppState();
      broadcastFullState();
      break;

    case 'save_facecam': {
      const { name, platform, platformId, link, nickname } = msg.data;
      const idx = savedFacecams.findIndex(fc => fc.name === name);
      const entry = { name, platform, platformId, link, nickname: nickname || name };
      if (idx >= 0) savedFacecams[idx] = entry;
      else savedFacecams.push(entry);
      saveFacecams();
      broadcastFullState();
      break;
    }

    case 'delete_facecam': {
      savedFacecams = savedFacecams.filter(fc => fc.name !== msg.data.name);
      saveFacecams();
      broadcastFullState();
      break;
    }

    case 'adjust_game_score':
      if (msg.data.side === 'blue' || msg.data.side === 'orange') {
        const key = msg.data.side === 'blue' ? 'blueScore' : 'orangeScore';
        state.game[key] = Math.max(0, state.game[key] + (msg.data.delta || 0));
        broadcastFullState();
      }
      break;

    case 'game_win': {
      let side = msg.data.side;
      const isAuto = side === 'auto';
      if (isAuto) {
        if (state.game.blueScore > state.game.orangeScore) side = 'blue';
        else if (state.game.orangeScore > state.game.blueScore) side = 'orange';
        else break; // égalité : rien à faire
      }
      if (side === 'blue' || side === 'orange') {
        state.series[side] = Math.min(Math.ceil(state.bestOf / 2), state.series[side] + 1);
      }
      if (isAuto) state.view = 'scoreboard';
      saveAppState();
      broadcastFullState();
      if (isAuto) {
        broadcast(bridgeClients, {
          type: 'view_change',
          data: { view: 'scoreboard', series: state.series, playerCache: state.playerCache }
        });
      }
      break;
    }

    case 'reset_game_number':
      state.game.number = 1;
      saveAppState();
      broadcastFullState();
      break;

    case 'toggle_overtime':
      state.game.isOT = !state.game.isOT;
      broadcastFullState();
      break;

    case 'simulate_goal': {
      const side = msg.data.side === 'orange' ? 'orange' : 'blue';
      const key = side === 'blue' ? 'blueScore' : 'orangeScore';
      const teamNum = side === 'blue' ? 0 : 1;
      state.game[key]++;
      const roster = state.players.filter(p => p.team === teamNum);
      const scorer = roster[Math.floor(Math.random() * roster.length)];
      const assister = scorer ? roster.find(p => p.name !== scorer.name) : null;
      state.currentGoal = {
        scorer: scorer ? scorer.name : 'PLAYER',
        assisterName: assister && Math.random() > 0.35 ? assister.name : null,
        speed: Math.floor(Math.random() * 45) + 90,
        team: teamNum
      };
      broadcastFullState();
      handleGoalReplayStart();
      setTimeout(() => { if (state.view === 'goal') handleGoalReplayEnd(); }, 7500);
      break;
    }

    case 'reset_all':
      state.eventName = '';
      savedTeams = [];
      savedRlPlayers = [];
      savedFacecams = [];
      saveTeams(); saveRlPlayers(); saveFacecams();
      state.playerCache = {}; state.players = []; state.spectatedPlayer = null;
      state.bestOf = 5; state.cloudSide = 'blue'; state.opponentColorMode = 'orange';
      state.theme = { blueColor: '#0066ff', orangeColor: '#ff6b2b', animation: 'normal' };
      state.fontFamily = 'Bourgeois'; state.facecamsEnabled = false;
      state.banner = { visible: false, images: [], interval: 10 };
      ['blue', 'orange'].forEach(side => {
        state.teams[side] = { name: '', logo: null, color: side === 'blue' ? COLOR_BLUE : COLOR_ORANGE, facecamEnabled: false, facecamUrl: '' };
      });
      state.series = { blue: 0, orange: 0 };
      state.game = { ...state.game, blueScore: 0, orangeScore: 0, time: 300, isOT: false, number: 1 };
      state.view = 'hud';
      state.currentGoal = null;
      saveAppState();
      broadcastFullState();
      broadcast(bridgeClients, { type: 'view_change', data: { view: 'hud' } });
      break;

    // ─── JOUEURS ROCKET LEAGUE (photo de but + webcam VDO.Ninja) ───
    case 'save_rl_player': {
      const name = String(msg.data?.name || '').trim();
      if (!name) break;
      const key = name.toUpperCase();
      const idx = savedRlPlayers.findIndex(p => String(p.name).trim().toLocaleUpperCase() === key);
      const prev = idx >= 0 ? savedRlPlayers[idx] : null;
      const rosterProfile = savedTeams.flatMap(t => t.players || [])
        .find(p => String(p.name || '').trim().toLocaleUpperCase() === key);
      const entry = {
        name,
        // Missing image keeps the existing image; explicit null removes it.
        image: ('image' in (msg.data || {})) ? (msg.data.image || null) : (prev ? (prev.image || null) : (rosterProfile?.image || null)),
        vdoUrl: (msg.data && msg.data.vdoUrl !== undefined) ? String(msg.data.vdoUrl).trim() : (prev?.vdoUrl || '')
      };
      // Collapse any legacy duplicate records while updating the canonical profile.
      const previousProfiles = savedRlPlayers;
      savedRlPlayers = savedRlPlayers.filter(p => String(p.name).trim().toLocaleUpperCase() !== key);
      savedRlPlayers.push(entry);
      const saved = saveRlPlayers();
      if (!saved) savedRlPlayers = previousProfiles;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'save_rl_player_result', data: { ok: saved, name, message: saved ? 'Photo et profil enregistrés.' : 'Impossible d’enregistrer le profil.' } }));
      }
      if (saved) broadcastFullState();
      break;
    }

    case 'delete_rl_player': {
      const target = String(msg.data?.name || '').trim().toUpperCase();
      savedRlPlayers = savedRlPlayers.filter(p => String(p.name).toUpperCase() !== target);
      saveRlPlayers();
      broadcastFullState();
      break;
    }

    case 'request_state':
      ws.send(JSON.stringify(getFullState()));
      break;


    default:
      break;
  }
}

function broadcastFullState() {
  broadcast(bridgeClients, getFullState());
}

// ─── HTTP Server (port 3000) ────────────────────────────────────────────────
function startHttpServer(baseDir) {
  const app = express();
  app.use(express.static(path.join(baseDir, 'public')));
  app.use('/assets', express.static(path.join(baseDir, 'assets')));
  app.use('/data', express.static(dataDir));

  app.listen(HTTP_PORT, '127.0.0.1', () => {
    console.log(`[HTTP] Overlay at http://localhost:${HTTP_PORT}`);
  });
}

// ─── Start ───────────────────────────────────────────────────────────────────
module.exports.start = function(baseDir) {
  appDir = baseDir || __dirname;

  const { app: electronApp } = require('electron');
  const userData = electronApp.getPath('userData');
  dataDir      = path.join(userData, 'data');
  teamsFile    = path.join(dataDir, 'teams.json');
  stateFile    = path.join(dataDir, 'state.json');
  facecamsFile = path.join(dataDir, 'facecams.json');
  rlPlayersFile = path.join(dataDir, 'rl_players.json');

  fs.mkdirSync(dataDir, { recursive: true });
  loadTeams();
  loadState();
  loadFacecams();
  loadRlPlayers();

  // startHttpServer(appDir); // désactivé : main.js sert déjà le port 3000
  startBridgeServer(); // <--- OBLIGATOIRE pour ouvrir le port 3001
  connectToRL();
};
