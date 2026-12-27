const { app, BrowserWindow, ipcMain, dialog, shell, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const WebSocket = require('ws');

let mainWindow;
let previewWindow;
let previewSize = { width: 1920, height: 1080 };
const PORT = 3000;

const COLOR_CLOUD = '#CCC9B9';
const COLOR_BLUE = '#0066ff';
const COLOR_ORANGE = '#ff6b2b';

let goalOverlayTimeout = null;

const getSaveFilePath = () => path.join(app.getPath('userData'), 'adri1-overlay-last-session.json');

function createBlankState() {
  return {
    view: 'hud', // 'hud' ou 'scoreboard'
    rlConnected: false,
    mockMode: false,
    event: '',
    cloudSide: 'blue',
    opponentColorMode: 'orange',
    series: {
      bestOf: 5,
      currentGame: 1,
      blueSeriesScore: 0,
      orangeSeriesScore: 0
    },
    teams: {
      blue: {
        name: '',
        logo: '',
        gameScore: 0,
        color: COLOR_CLOUD,
        facecamEnabled: false,
        facecamUrl: ''
      },
      orange: {
        name: '',
        logo: '',
        gameScore: 0,
        color: COLOR_ORANGE,
        facecamEnabled: false,
        facecamUrl: ''
      }
    },
    goalOverlay: {
      active: false,
      isReplay: false,
      scoringSide: 'blue',
      teamName: '',
      teamLogo: '',
      teamColor: COLOR_CLOUD,
      scorer: '',
      assister: '',
      speedKph: 0
    },
    game: {
      timeRemaining: 300,
      isOvertime: false,
      matchEndedProcessed: false,
      targetPlayer: '',
      players: {
        blue: [],
        orange: []
      }
    }
  };
}

let appState = createBlankState();

function syncTeamColors() {
  const oppColor = appState.opponentColorMode === 'blue' ? COLOR_BLUE : COLOR_ORANGE;
  if (appState.cloudSide === 'blue') {
    appState.teams.blue.color = COLOR_CLOUD;
    appState.teams.orange.color = oppColor;
  } else {
    appState.teams.orange.color = COLOR_CLOUD;
    appState.teams.blue.color = oppColor;
  }
}

function loadSavedSession() {
  try {
    const filePath = getSaveFilePath();
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, 'utf-8');
      const saved = JSON.parse(raw);

      appState.event = saved.event ?? '';
      appState.cloudSide = saved.cloudSide ?? 'blue';
      appState.opponentColorMode = saved.opponentColorMode ?? 'orange';
      appState.view = saved.view ?? 'hud';

      if (saved.series) {
        appState.series = {
          bestOf: Number(saved.series.bestOf) || 5,
          currentGame: Number(saved.series.currentGame) ?? 1,
          blueSeriesScore: Number(saved.series.blueSeriesScore) || 0,
          orangeSeriesScore: Number(saved.series.orangeSeriesScore) || 0
        };
      }

      if (saved.teams) {
        ['blue', 'orange'].forEach((side) => {
          if (saved.teams[side]) {
            appState.teams[side].name = saved.teams[side].name ?? '';
            appState.teams[side].logo = saved.teams[side].logo ?? '';
            appState.teams[side].gameScore = Number(saved.teams[side].gameScore) || 0;
            appState.teams[side].facecamEnabled = Boolean(saved.teams[side].facecamEnabled);
            appState.teams[side].facecamUrl = saved.teams[side].facecamUrl ?? '';
          }
        });
      }
    }
  } catch (err) {
    console.error('Erreur chargement session :', err);
  }
  syncTeamColors();
}

function saveCurrentSession() {
  try {
    const filePath = getSaveFilePath();
    const dataToSave = {
      event: appState.event,
      cloudSide: appState.cloudSide,
      opponentColorMode: appState.opponentColorMode,
      view: appState.view,
      series: appState.series,
      teams: {
        blue: {
          name: appState.teams.blue.name,
          logo: appState.teams.blue.logo,
          gameScore: appState.teams.blue.gameScore,
          facecamEnabled: appState.teams.blue.facecamEnabled,
          facecamUrl: appState.teams.blue.facecamUrl
        },
        orange: {
          name: appState.teams.orange.name,
          logo: appState.teams.orange.logo,
          gameScore: appState.teams.orange.gameScore,
          facecamEnabled: appState.teams.orange.facecamEnabled,
          facecamUrl: appState.teams.orange.facecamUrl
        }
      }
    };
    fs.writeFileSync(filePath, JSON.stringify(dataToSave, null, 2), 'utf-8');
  } catch (err) {
    console.error('Erreur sauvegarde session :', err);
  }
}

function registerGameWin(winnerSide) {
  const maxWins = Math.ceil(appState.series.bestOf / 2);

  if (winnerSide === 'blue' && appState.series.blueSeriesScore < maxWins) {
    appState.series.blueSeriesScore += 1;
  } else if (winnerSide === 'orange' && appState.series.orangeSeriesScore < maxWins) {
    appState.series.orangeSeriesScore += 1;
  }

  const seriesFinished =
    appState.series.blueSeriesScore >= maxWins ||
    appState.series.orangeSeriesScore >= maxWins;

  if (!seriesFinished && appState.series.currentGame < appState.series.bestOf) {
    appState.series.currentGame += 1;
  }

  saveCurrentSession();
}

function triggerGoalOverlay({ side, scorer, assister, speedKph }) {
  if (goalOverlayTimeout) clearTimeout(goalOverlayTimeout);

  const team = appState.teams[side];
  appState.goalOverlay = {
    active: true,
    isReplay: true,
    scoringSide: side,
    teamName: team.name || (side === appState.cloudSide ? 'ADRI1 OVERLAY' : 'OPPONENT'),
    teamLogo: team.logo || '',
    teamColor: team.color,
    scorer: (scorer || 'GOAL').toUpperCase(),
    assister: assister ? assister.toUpperCase() : '',
    speedKph: Math.round(speedKph || 100)
  };

  io.emit('state_update', appState);

  goalOverlayTimeout = setTimeout(() => {
    appState.goalOverlay.active = false;
    appState.goalOverlay.isReplay = false;
    io.emit('state_update', appState);
  }, 7500);
}

// --- SERVEUR EXPRESS & SOCKET.IO ---
const expressApp = express();
const server = http.createServer(expressApp);
const io = new Server(server, { cors: { origin: '*' } });

expressApp.use(express.static(path.join(__dirname, 'public')));
expressApp.use('/assets', express.static(path.join(__dirname, 'assets')));

expressApp.get('/scoreboard', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});


io.on('connection', (socket) => {
  syncTeamColors();
  socket.emit('state_update', appState);

  socket.on('update_config', (newConfig) => {
    if (newConfig.cloudSide) appState.cloudSide = newConfig.cloudSide;
    if (newConfig.opponentColorMode) appState.opponentColorMode = newConfig.opponentColorMode;

    appState = {
      ...appState,
      ...newConfig,
      game: { ...appState.game, ...(newConfig.game || {}) },
      series: { ...appState.series, ...(newConfig.series || {}) },
      teams: {
        blue: { ...appState.teams.blue, ...(newConfig.teams?.blue || {}) },
        orange: { ...appState.teams.orange, ...(newConfig.teams?.orange || {}) }
      }
    };

    const maxWins = Math.ceil(appState.series.bestOf / 2);
    appState.series.blueSeriesScore = Math.min(appState.series.blueSeriesScore, maxWins);
    appState.series.orangeSeriesScore = Math.min(appState.series.orangeSeriesScore, maxWins);

    syncTeamColors();
    saveCurrentSession();
    io.emit('state_update', appState);
  });

  // Swap Sides : inverse aussi les Facecams (URL + état d'activation)
  socket.on('swap_sides', () => {
    const tempTeam = { ...appState.teams.blue };
    appState.teams.blue = { ...appState.teams.orange };
    appState.teams.orange = tempTeam;

    const tempScore = appState.series.blueSeriesScore;
    appState.series.blueSeriesScore = appState.series.orangeSeriesScore;
    appState.series.orangeSeriesScore = tempScore;

    const tempPlayers = [...appState.game.players.blue];
    appState.game.players.blue = [...appState.game.players.orange];
    appState.game.players.orange = tempPlayers;

    appState.cloudSide = appState.cloudSide === 'blue' ? 'orange' : 'blue';
    appState.opponentColorMode = appState.opponentColorMode === 'orange' ? 'blue' : 'orange';

    syncTeamColors();
    saveCurrentSession();
    io.emit('state_update', appState);
  });

  socket.on('simulate_goal', (side) => {
    const targetSide = side === 'orange' ? 'orange' : 'blue';
    appState.teams[targetSide].gameScore += 1;

    const roster = appState.game.players[targetSide];
    const scorerPlayer = roster[Math.floor(Math.random() * roster.length)] || { name: 'PLAYER 1' };
    const assisterPlayer = roster.find((p) => p.name !== scorerPlayer.name);
    if (scorerPlayer.goals !== undefined) scorerPlayer.goals += 1;

    saveCurrentSession();
    triggerGoalOverlay({
      side: targetSide,
      scorer: scorerPlayer.name,
      assister: Math.random() > 0.35 && assisterPlayer ? assisterPlayer.name : '',
      speedKph: Math.floor(Math.random() * 45) + 90
    });
  });

  socket.on('declare_game_winner', (winnerSide) => {
    let side = winnerSide;
    if (side === 'auto') {
      if (appState.teams.blue.gameScore > appState.teams.orange.gameScore) side = 'blue';
      else if (appState.teams.orange.gameScore > appState.teams.blue.gameScore) side = 'orange';
      else return;
    }
    registerGameWin(side);
    appState.view = 'scoreboard';
    io.emit('state_update', appState);
  });

  socket.on('reset_all', () => {
    stopMockSimulation();
    if (goalOverlayTimeout) clearTimeout(goalOverlayTimeout);
    appState = createBlankState();
    syncTeamColors();
    saveCurrentSession();
    io.emit('state_update', appState);
  });

  socket.on('toggle_mock', (enable) => {
    if (enable) startMockSimulation();
    else stopMockSimulation();
  });
});

server.listen(PORT, () => {
  console.log(`[Adri1 overlay] Serveur actif sur http://localhost:${PORT}`);
});

// --- CONNEXION WEBSOCKET BAKKESMOD (ws://localhost:49122) ---
let rlWs = null;

function connectToRocketLeague() {
  rlWs = new WebSocket('ws://localhost:49122');

  rlWs.on('open', () => {
    appState.rlConnected = true;
    io.emit('state_update', appState);
  });

  rlWs.on('message', (rawData) => {
    if (appState.mockMode) return;
    try {
      const payload = JSON.parse(rawData.toString());
      const { event, data } = payload;

      // Début d'un nouveau match : retour automatique au HUD sans cliquer
      if (event === 'game:initialized' || event === 'game:pre_countdown_begin' || event === 'game:match_created') {
        appState.game.matchEndedProcessed = false;
        appState.goalOverlay.active = false;
        appState.view = 'hud';
        saveCurrentSession();
        io.emit('state_update', appState);
      }

      if (event === 'game:update_state' && data) {
        if (data.game) {
          appState.game.timeRemaining = Math.max(0, Math.round(data.game.time_seconds || 0));
          appState.game.isOvertime = Boolean(data.game.isOT);
          appState.game.targetPlayer = data.game.target ? (data.players?.[data.game.target]?.name || '') : '';

          if (data.game.teams) {
            appState.teams.blue.gameScore = data.game.teams[0]?.score ?? appState.teams.blue.gameScore;
            appState.teams.orange.gameScore = data.game.teams[1]?.score ?? appState.teams.orange.gameScore;
          }
        }

        if (data.players) {
          const bluePlayers = [];
          const orangePlayers = [];

          Object.values(data.players).forEach((p) => {
            const formattedPlayer = {
              name: (p.name || 'PLAYER').toUpperCase(),
              score: p.score || 0,
              goals: p.goals || 0,
              assists: p.assists || 0,
              shots: p.shots || 0,
              saves: p.saves || 0,
              demos: p.demos || 0,
              boost: p.boost || 0
            };
            if (p.team === 0) bluePlayers.push(formattedPlayer);
            else if (p.team === 1) orangePlayers.push(formattedPlayer);
          });

          appState.game.players.blue = bluePlayers.slice(0, 3);
          appState.game.players.orange = orangePlayers.slice(0, 3);
        }

        io.emit('state_update', appState);
      }

      if (event === 'game:goal_scored' && data) {
        const teamNum = data.scorer?.teamnum ?? data.scorer?.team ?? 0;
        const scoringSide = teamNum === 1 ? 'orange' : 'blue';

        triggerGoalOverlay({
          side: scoringSide,
          scorer: data.scorer?.name || 'PLAYER',
          assister: data.assister?.name || '',
          speedKph: data.goalspeed || 100
        });
      }

      if (event === 'game:replay_start') {
        appState.goalOverlay.active = true;
        appState.goalOverlay.isReplay = true;
        io.emit('state_update', appState);
      }

      if (event === 'game:replay_end') {
        if (goalOverlayTimeout) clearTimeout(goalOverlayTimeout);
        appState.goalOverlay.active = false;
        appState.goalOverlay.isReplay = false;
        io.emit('state_update', appState);
      }

      // Fin de la game : passage AUTOMATIQUE du HUD au Scoreboard + ajout de +1 au BO
      if (
        (event === 'game:match_ended' || event === 'game:podium_start' || event === 'game:statfeed_event' && data?.type === 'Win') &&
        !appState.game.matchEndedProcessed
      ) {
        appState.game.matchEndedProcessed = true;
        appState.goalOverlay.active = false;

        let winnerSide = null;
        if (data && typeof data.winner_team_num === 'number') {
          winnerSide = data.winner_team_num === 0 ? 'blue' : 'orange';
        } else if (appState.teams.blue.gameScore !== appState.teams.orange.gameScore) {
          winnerSide = appState.teams.blue.gameScore > appState.teams.orange.gameScore ? 'blue' : 'orange';
        }

        if (winnerSide) {
          registerGameWin(winnerSide);
        }

        appState.view = 'scoreboard';
        saveCurrentSession();
        io.emit('state_update', appState);
      }
    } catch (err) {
      // Ignorer les trames malformées
    }
  });

  rlWs.on('close', () => {
    appState.rlConnected = false;
    io.emit('state_update', appState);
    setTimeout(connectToRocketLeague, 3000);
  });

  rlWs.on('error', () => {
    rlWs.close();
  });
}

// connectToRocketLeague(); // désactivé : la connexion RL est gérée dans server.js

// --- MODE TEST (SIMULATEUR DE MATCH) ---
let mockInterval = null;

function startMockSimulation() {
  if (mockInterval) clearInterval(mockInterval);
  appState.mockMode = true;

  if (appState.game.players.blue.length === 0) {
    appState.game.players.blue = [
      { name: 'CLOUD 1', score: 310, goals: 1, assists: 1, shots: 3, saves: 1, demos: 0, boost: 45 },
      { name: 'CLOUD 2', score: 240, goals: 1, assists: 0, shots: 2, saves: 2, demos: 1, boost: 80 },
      { name: 'CLOUD 3', score: 195, goals: 0, assists: 1, shots: 1, saves: 1, demos: 0, boost: 12 }
    ];
  }
  if (appState.game.players.orange.length === 0) {
    appState.game.players.orange = [
      { name: 'ALPHA', score: 280, goals: 1, assists: 0, shots: 4, saves: 0, demos: 1, boost: 34 },
      { name: 'BRAVO', score: 210, goals: 0, assists: 1, shots: 2, saves: 1, demos: 0, boost: 64 },
      { name: 'CHARLIE', score: 150, goals: 0, assists: 0, shots: 1, saves: 2, demos: 0, boost: 0 }
    ];
  }
  appState.game.targetPlayer = appState.game.players.blue[0].name;

  io.emit('state_update', appState);

  mockInterval = setInterval(() => {
    if (appState.game.isOvertime) {
      appState.game.timeRemaining += 1;
    } else if (appState.game.timeRemaining > 0) {
      appState.game.timeRemaining -= 1;
    } else {
      // Si égalité à 0:00 -> passe automatiquement en Overtime
      if (appState.teams.blue.gameScore === appState.teams.orange.gameScore) {
        appState.game.isOvertime = true;
        appState.game.timeRemaining = 0;
      } else {
        // Sinon fin du match -> bascule automatiquement sur le Scoreboard et ajoute +1 au BO
        const winner = appState.teams.blue.gameScore > appState.teams.orange.gameScore ? 'blue' : 'orange';
        registerGameWin(winner);
        appState.view = 'scoreboard';
        appState.game.timeRemaining = 300;
      }
    }

    ['blue', 'orange'].forEach((side) => {
      appState.game.players[side].forEach((p) => {
        const delta = Math.floor(Math.random() * 25) - 12;
        p.boost = Math.max(0, Math.min(100, p.boost + delta));
        if (Math.random() < 0.08) p.score += Math.floor(Math.random() * 15);
      });
    });

    io.emit('state_update', appState);
  }, 1000);
}

function stopMockSimulation() {
  if (mockInterval) {
    clearInterval(mockInterval);
    mockInterval = null;
  }
  appState.mockMode = false;
  io.emit('state_update', appState);
}

const RL_STATS_SECTION = '[TAGame.MatchStatsExporter_TA]';
const RL_STATS_PROMPT_MARKER = 'rl-stats-api-setup-deferred';

function getRocketLeagueRoots() {
  const roots = new Set([
    'C:\\Program Files\\Epic Games\\rocketleague',
    'C:\\Program Files (x86)\\Steam\\steamapps\\common\\rocketleague',
    'C:\\Program Files\\Steam\\steamapps\\common\\rocketleague'
  ]);
  const steamRoots = new Set(['C:\\Program Files (x86)\\Steam', 'C:\\Program Files\\Steam']);
  if (process.env['ProgramFiles(x86)']) steamRoots.add(path.join(process.env['ProgramFiles(x86)'], 'Steam'));
  if (process.env.ProgramFiles) steamRoots.add(path.join(process.env.ProgramFiles, 'Steam'));

  for (const steamRoot of steamRoots) {
    const librariesFile = path.join(steamRoot, 'steamapps', 'libraryfolders.vdf');
    try {
      const data = fs.readFileSync(librariesFile, 'utf8');
      for (const match of data.matchAll(/"path"\s+"([^"]+)"/gi)) {
        roots.add(path.join(match[1].replace(/\\\\/g, '\\'), 'steamapps', 'common', 'rocketleague'));
      }
    } catch (error) { /* Steam n'est pas installé dans ce dossier. */ }
  }

  const manifestsDir = path.join(process.env.ProgramData || 'C:\\ProgramData', 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests');
  try {
    for (const filename of fs.readdirSync(manifestsDir).filter((name) => name.toLowerCase().endsWith('.item'))) {
      try {
        const manifest = JSON.parse(fs.readFileSync(path.join(manifestsDir, filename), 'utf8'));
        if (/rocket league/i.test(String(manifest.DisplayName || '')) || manifest.AppName === 'Sugar') {
          if (manifest.InstallLocation) roots.add(manifest.InstallLocation);
        }
      } catch (error) { /* Ignore les manifestes invalides. */ }
    }
  } catch (error) { /* Epic Games Launcher n'est pas installé. */ }
  return Array.from(roots);
}

function findRocketLeagueStatsApiFiles() {
  const files = new Set();
  for (const root of getRocketLeagueRoots()) {
    const configDir = path.join(root, 'TAGame', 'Config');
    const preferred = path.join(configDir, 'TAStatsAPI.ini');
    const fallback = path.join(configDir, 'DefaultStatsAPI.ini');
    if (fs.existsSync(preferred)) files.add(preferred);
    else if (fs.existsSync(fallback)) files.add(fallback);
  }
  return Array.from(files);
}

function isRocketLeagueStatsApiConfigured(targetPath) {
  try {
    const lines = fs.readFileSync(targetPath, 'utf8').split(/\r\n|\n|\r/);
    let inSection = false;
    const values = {};
    for (const line of lines) {
      if (/^\s*\[[^\]]+\]\s*$/.test(line)) {
        inSection = line.trim().toLowerCase() === RL_STATS_SECTION.toLowerCase();
        continue;
      }
      if (!inSection) continue;
      const match = line.match(/^\s*(Port|WebPort|PacketSendRate)\s*=\s*(\S+)/i);
      if (match) values[match[1].toLowerCase()] = match[2];
    }
    return values.port === '49123' && values.webport === '49124' && values.packetsendrate === '30';
  } catch (error) {
    return false;
  }
}

function findStatsApiFileInFolder(folder) {
  const folderName = path.basename(folder).toLowerCase();
  const configDir = folderName === 'config' ? folder : folderName === 'tagame' ? path.join(folder, 'Config') : path.join(folder, 'TAGame', 'Config');
  const preferred = path.join(configDir, 'TAStatsAPI.ini');
  const fallback = path.join(configDir, 'DefaultStatsAPI.ini');
  if (fs.existsSync(preferred)) return preferred;
  if (fs.existsSync(fallback)) return fallback;
  return null;
}

async function chooseStatsApiFile() {
  const selection = await dialog.showOpenDialog(mainWindow, {
    title: 'Choisis le dossier d’installation de Rocket League',
    buttonLabel: 'Choisir ce dossier',
    properties: ['openDirectory']
  });
  if (selection.canceled || !selection.filePaths.length) return null;
  return findStatsApiFileInFolder(selection.filePaths[0]);
}

function runElevatedStatsApiConfigurator(targetPath) {
  return new Promise((resolve, reject) => {
    const scriptPath = app.isPackaged
      ? path.join(process.resourcesPath, 'configure-stats-api.ps1')
      : path.join(__dirname, 'scripts', 'configure-stats-api.ps1');
    if (!fs.existsSync(scriptPath)) {
      reject(new Error('Le script de configuration est introuvable.'));
      return;
    }
    const resultPath = path.join(app.getPath('userData'), 'rl-stats-api-config-result-' + Date.now() + '.json');
    const payload = Buffer.from(JSON.stringify([scriptPath, targetPath, resultPath]), 'utf16le').toString('base64');
    const command = "$p = [Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('" + payload + "')) | ConvertFrom-Json; $args = '-NoProfile -ExecutionPolicy Bypass -File \"' + $p[0] + '\" -TargetPath \"' + $p[1] + '\" -ResultPath \"' + $p[2] + '\"'; $child = Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList $args -Wait -PassThru; exit $child.ExitCode";
    execFile('powershell.exe', ['-NoProfile', '-Command', command], { windowsHide: true }, (error) => {
      if (error) {
        reject(new Error('La configuration a été annulée ou refusée dans la fenêtre de sécurité Windows.'));
        return;
      }
      try {
        const result = JSON.parse(fs.readFileSync(resultPath, 'utf8'));
        fs.unlinkSync(resultPath);
        if (!isRocketLeagueStatsApiConfigured(targetPath)) {
          reject(new Error('Le fichier n’a pas été configuré correctement.'));
          return;
        }
        resolve(result);
      } catch (readError) {
        reject(new Error('Windows n’a pas confirmé la configuration. Tu peux réessayer avec le bouton « Configurer Stats API ».'));
      }
    });
  });
}

async function configureRocketLeagueStatsApi(targetPath, { confirmed = false } = {}) {
  if (!targetPath) {
    const detected = findRocketLeagueStatsApiFiles();
    targetPath = detected.length === 1 ? detected[0] : await chooseStatsApiFile();
  }
  if (!targetPath) {
    await dialog.showMessageBox(mainWindow, {
      type: 'info',
      title: 'Rocket League introuvable',
      message: 'Je n’ai pas trouvé le fichier TAStatsAPI.ini ou DefaultStatsAPI.ini.',
      detail: 'Choisis le dossier d’installation de Rocket League avec le bouton « Configurer Stats API ». Le jeu doit être fermé pendant la modification.'
    });
    return { success: false, status: 'not-found' };
  }
  if (!fs.existsSync(targetPath)) {
    await dialog.showMessageBox(mainWindow, { type: 'error', title: 'Fichier introuvable', message: 'Le fichier de configuration Rocket League n’existe plus à cet emplacement.', detail: targetPath });
    return { success: false, status: 'not-found' };
  }
  if (isRocketLeagueStatsApiConfigured(targetPath)) {
    if (!confirmed) await dialog.showMessageBox(mainWindow, { type: 'info', title: 'Stats API déjà configurée', message: 'Rocket League est déjà configuré pour l’overlay.', detail: targetPath });
    return { success: true, status: 'already-configured' };
  }
  if (!confirmed) {
    const confirmation = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      title: 'Configurer la Stats API',
      message: 'L’application va activer l’envoi des statistiques Rocket League.',
      detail: 'Elle règlera Port=49123, WebPort=49124 et PacketSendRate=30. Une copie de sauvegarde sera créée à côté du fichier. Ferme Rocket League maintenant; Windows pourra demander une autorisation administrateur.\n\n' + targetPath,
      buttons: ['Configurer maintenant', 'Plus tard'],
      defaultId: 0,
      cancelId: 1,
      noLink: true
    });
    if (confirmation.response !== 0) return { success: false, status: 'cancelled' };
  }
  try {
    const result = await runElevatedStatsApiConfigurator(targetPath);
    await dialog.showMessageBox(mainWindow, {
      type: 'info',
      title: 'Configuration terminée',
      message: 'La Stats API de Rocket League est prête pour l’overlay.',
      detail: 'Sauvegarde créée : ' + result.backupPath + '\nRedémarre Rocket League pour appliquer la configuration.'
    });
    return { success: true, status: 'configured' };
  } catch (error) {
    await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      title: 'Configuration non terminée',
      message: error.message,
      detail: 'Tu peux réessayer avec le bouton « Configurer Stats API ».'
    });
    return { success: false, status: 'failed', message: error.message };
  }
}

async function offerAutomaticStatsApiSetup() {
  const marker = path.join(app.getPath('userData'), RL_STATS_PROMPT_MARKER);
  if (fs.existsSync(marker)) return;
  const targets = findRocketLeagueStatsApiFiles();
  if (targets.length !== 1 || isRocketLeagueStatsApiConfigured(targets[0])) return;
  const answer = await dialog.showMessageBox(mainWindow, {
    type: 'info',
    title: 'Terminer la configuration Rocket League',
    message: 'Rocket League peut être configuré automatiquement pour envoyer ses statistiques à l’overlay.',
    detail: 'Une sauvegarde sera créée avant la modification. Ferme le jeu; Windows pourra afficher une demande d’autorisation administrateur.',
    buttons: ['Configurer maintenant', 'Plus tard'],
    defaultId: 0,
    cancelId: 1,
    noLink: true
  });
  if (answer.response !== 0) {
    fs.writeFileSync(marker, new Date().toISOString(), 'utf8');
    return;
  }
  await configureRocketLeagueStatsApi(targets[0], { confirmed: true });
}

// --- FENÊTRE ELECTRON ---
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1050,         // <-- Fenêtre beaucoup plus large
    height: 850,         // <-- Hauteur confortable pour la plupart des écrans
    title: 'Adri1 overlay — Panel',
    icon: path.join(__dirname, 'assets', 'logo.ico'),
    resizable: true,
    backgroundColor: '#070707', // <-- Couleur de fond raccord avec le nouveau style
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'control-panel', 'panel.html'));
  mainWindow.on('closed', closeOverlayPreview);
}

function openOverlayPreview() {
  if (previewWindow && !previewWindow.isDestroyed()) {
    previewWindow.show();
    return;
  }

  const { screen } = require('electron');
  const display = screen.getPrimaryDisplay();
  previewWindow = new BrowserWindow({
    x: display.bounds.x,
    y: display.bounds.y,
    width: display.bounds.width,
    height: display.bounds.height,
    title: 'Adri1 Overlay — Preview',
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true }
  });

  previewWindow.setMenuBarVisibility(false);
  previewWindow.setAlwaysOnTop(true, 'screen-saver');
  previewWindow.setIgnoreMouseEvents(true, { forward: true });
  previewWindow.loadURL(`http://localhost:${PORT}/?preview=1`);
  previewWindow.webContents.on('did-finish-load', () => {
    previewWindow.webContents.executeJavaScript(`
      document.documentElement.style.width = '100vw';
      document.documentElement.style.height = '100vh';
      document.body.style.width = '100vw';
      document.body.style.height = '100vh';
      const canvas = document.getElementById('overlay-canvas');
      window.__previewTargetSize = { width: ${previewSize.width}, height: ${previewSize.height} };
      const fit = () => {
        const target = window.__previewTargetSize;
        const scale = Math.min(innerWidth / 1920, innerHeight / 1080, target.width / 1920, target.height / 1080);
        canvas.style.position = 'absolute';
        canvas.style.left = ((innerWidth - 1920 * scale) / 2) + 'px';
        canvas.style.top = ((innerHeight - 1080 * scale) / 2) + 'px';
        canvas.style.transformOrigin = 'top left';
        canvas.style.transform = 'scale(' + scale + ')';
      };
      fit();
      window.__previewFit = fit;
      addEventListener('resize', fit);
    `).catch((error) => console.error('[Preview] Ajustement écran:', error.message));
  });
  previewWindow.on('closed', () => { previewWindow = null; });
}

function closeOverlayPreview() {
  if (previewWindow && !previewWindow.isDestroyed()) previewWindow.close();
  previewWindow = null;
}

function setOverlayPreviewSize(width) {
  const allowedSizes = {
    '1920x1080': { width: 1920, height: 1080 },
    '1600x900': { width: 1600, height: 900 },
    '1280x720': { width: 1280, height: 720 },
    '960x540': { width: 960, height: 540 },
    '2560x1440': { width: 2560, height: 1440 }
  };
  previewSize = allowedSizes[String(width)] || allowedSizes['1920x1080'];
  if (previewWindow && !previewWindow.isDestroyed()) {
    previewWindow.webContents.executeJavaScript(`
      window.__previewTargetSize = { width: ${previewSize.width}, height: ${previewSize.height} };
      if (window.__previewFit) window.__previewFit();
    `).catch((error) => console.error('[Preview] Taille écran:', error.message));
  }
}

ipcMain.on('open-overlay-preview', openOverlayPreview);
ipcMain.on('close-overlay-preview', closeOverlayPreview);
ipcMain.on('set-overlay-preview-size', (event, width) => setOverlayPreviewSize(width));

ipcMain.handle('configure-rl-stats-api', async () => configureRocketLeagueStatsApi());
ipcMain.handle('select-logo', async (event, teamSide) => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: `Sélectionner le logo (${teamSide === 'blue' ? 'Équipe Gauche' : 'Équipe Droite'})`,
    filters: [{ name: 'Images', extensions: ['png', 'webp', 'svg', 'jpg', 'jpeg'] }],
    properties: ['openFile']
  });

  if (!result.canceled && result.filePaths.length > 0) {
    const filePath = result.filePaths[0];
    const ext = path.extname(filePath).toLowerCase().replace('.', '');
    const mimeType = ext === 'svg' ? 'image/svg+xml' : `image/${ext === 'jpg' ? 'jpeg' : ext}`;
    const fileBuffer = fs.readFileSync(filePath);
    return `data:${mimeType};base64,${fileBuffer.toString('base64')}`;
  }
  return null;
});

// Sélection de la photo d'un joueur Rocket League (redimensionnée pour rester légère)
ipcMain.handle('select-rl-player-image', async (event) => {
  const owner = BrowserWindow.fromWebContents(event.sender) || mainWindow;
  const wasPreviewVisible = previewWindow && !previewWindow.isDestroyed() && previewWindow.isVisible();
  if (wasPreviewVisible) previewWindow.hide();
  if (owner && !owner.isDestroyed()) {
    if (owner.isMinimized()) owner.restore();
    owner.show();
    owner.focus();
  }

  try {
    const result = await dialog.showOpenDialog(owner, {
      title: 'Sélectionner la photo du joueur',
      filters: [{ name: 'Images', extensions: ['png', 'webp', 'jpg', 'jpeg'] }],
      properties: ['openFile']
    });
    if (result.canceled || result.filePaths.length === 0) return null;

    const filePath = result.filePaths[0];
    const ext = path.extname(filePath).toLowerCase().replace('.', '');
    try {
      const img = nativeImage.createFromPath(filePath);
      if (!img.isEmpty()) {
        const out = img.getSize().height > 600 ? img.resize({ height: 600, quality: 'good' }) : img;
        if (ext === 'jpg' || ext === 'jpeg') {
          return `data:image/jpeg;base64,${out.toJPEG(90).toString('base64')}`;
        }
        return `data:image/png;base64,${out.toPNG().toString('base64')}`;
      }
    } catch (e) { /* on retombe sur le fichier brut */ }

    const mimeType = `image/${ext === 'jpg' ? 'jpeg' : ext}`;
    return `data:${mimeType};base64,${fs.readFileSync(filePath).toString('base64')}`;
  } finally {
    if (wasPreviewVisible && previewWindow && !previewWindow.isDestroyed()) previewWindow.showInactive();
  }
});

ipcMain.on('open-external', (event, url) => {
  shell.openExternal(url);
});

app.whenReady().then(() => {
  loadSavedSession();
  require('./server').start(__dirname); // ouvre le serveur WebSocket sur le port 3001
  createWindow();
  mainWindow.webContents.once('did-finish-load', () => {
    offerAutomaticStatsApiSetup().catch((error) => console.error('[RL] Configuration automatique:', error.message));
  });
});

app.on('window-all-closed', () => {
  saveCurrentSession();
  if (process.platform !== 'darwin') app.quit();
});

