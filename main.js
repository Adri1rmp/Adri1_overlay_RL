const { app, BrowserWindow, ipcMain, dialog, shell, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const WebSocket = require('ws');

let mainWindow;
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
}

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
ipcMain.handle('select-rl-player-image', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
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
});

ipcMain.on('open-external', (event, url) => {
  shell.openExternal(url);
});

app.whenReady().then(() => {
  loadSavedSession();
  require('./server').start(__dirname); // ouvre le serveur WebSocket sur le port 3001
  createWindow();
});

app.on('window-all-closed', () => {
  saveCurrentSession();
  if (process.platform !== 'darwin') app.quit();
});

