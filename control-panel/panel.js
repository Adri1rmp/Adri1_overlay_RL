const WS_URL = 'ws://localhost:3001';
let ws;
let currentState = {};
const pendingLogo = {}; // side -> dataURL | null (undefined = pas modifié)

let ipcRenderer = null;
try { ipcRenderer = require('electron').ipcRenderer; } catch (e) {}

function el(id) { return document.getElementById(id); }
function on(id, evt, fn) { const e = el(id); if (e) e.addEventListener(evt, fn); }
on('btn-configure-stats-api', 'click', async () => {
  if (!ipcRenderer) return;
  await ipcRenderer.invoke('configure-rl-stats-api');
});

function send(type, data) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type, data: data || {} }));
    return true;
  }
  return false;
}

// ── Navigation Rocket League ────────────────────────────────────────────
function switchTab(tabName) {
  document.querySelectorAll('.tab').forEach(btn => btn.classList.toggle('active', btn.dataset.tab === tabName));
  ['rl', 'rosters', 'preview'].forEach(name => { const view=el(`tab-${name}`); if(view)view.classList.toggle('hidden',name!==tabName); });
}
document.querySelectorAll('.tab').forEach(btn => btn.addEventListener('click', () => switchTab(btn.dataset.tab)));
on('btn-start-preview', 'click', () => ipcRenderer?.send('open-overlay-preview'));
on('btn-stop-preview', 'click', () => ipcRenderer?.send('close-overlay-preview'));
on('preview-size', 'change', function () {
  ipcRenderer?.send('set-overlay-preview-size', this.value);
});

// ── Statuts ───────────────────────────────────────────────────────────────
function setConnected(ok) {
  const dot = el('server-dot');
  if (dot) dot.className = 'dot ' + (ok ? 'green' : 'red');
  const txt = el('server-text');
  if (txt) txt.textContent = ok ? 'Connected' : 'Disconnected';
}

function setRL(ok) {
  const t = el('rl-text');
  if (t) t.textContent = ok ? 'RL: Connected' : 'RL: Disconnected';
}

function setView(view) {
  const sb = el('btn-view-scoreboard');
  const hud = el('btn-view-hud');
  if (sb) sb.classList.toggle('active-view', view === 'scoreboard');
  if (hud) hud.classList.toggle('active-view', view !== 'scoreboard');
}

function setField(id, value) {
  const e = el(id);
  const nextValue = value ?? '';
  if (e && document.activeElement !== e && e.value !== String(nextValue)) e.value = nextValue;
}

// ── Mise à jour de l'UI du Panel depuis le serveur ────────────────────────
function applyState(data) {
  currentState = data;

  // Configuration Rocket League

  setField('event-name', data.eventName || '');

  const teams = data.teams || {};
  const sides = [['blue', 'left'], ['orange', 'right']];

  sides.forEach(([side, pos]) => {
    const t = teams[side] || {};

    setField(`${side}-name`, t.name || '');
    setField(`${side}-facecam-url`, t.facecamUrl || '');
    const toggle = el(`${side}-facecam-toggle`);
    if (toggle) toggle.checked = !!t.facecamEnabled;

    const img = el(`${side}-logo-preview`);
    const empty = el(`${side}-logo-empty`);
    if (img && empty) {
      if (t.logo) {
        if (img.dataset.source !== t.logo) {
          img.src = t.logo;
          img.dataset.source = t.logo;
        }
        img.classList.remove('hidden');
        empty.classList.add('hidden');
      } else {
        if (img.hasAttribute('src')) img.removeAttribute('src');
        delete img.dataset.source;
        img.classList.add('hidden');
        empty.classList.remove('hidden');
      }
    }

    const label = (t.name || '').toUpperCase() || (pos === 'left' ? 'LEFT TEAM' : 'RIGHT TEAM');
    const banner = el(`${pos}-team-banner`);
    if (banner) {
      banner.textContent = label;
      banner.style.backgroundColor = t.color || '#CCC9B9';
      banner.style.color = (t.color || '').toLowerCase() === '#ccc9b9' ? '#141414' : '#ffffff';
    }
    const seriesLabel = el(`${pos}-series-label`);
    if (seriesLabel) {
      seriesLabel.textContent = label;
      seriesLabel.style.color = t.color || '#E9E7EA';
    }

    const sScore = el(`${side}-series-score`);
    if (sScore) sScore.textContent = data.series?.[side] ?? 0;
  });

  const game = data.game || {};
  const bg = el('blue-game-score');
  const og = el('orange-game-score');
  if (bg) bg.textContent = game.blueScore ?? 0;
  if (og) og.textContent = game.orangeScore ?? 0;

  const gn = el('current-game-num');
  if (gn) gn.textContent = game.number ?? 1;

  const ot = el('btn-toggle-ot');
  if (ot) {
    ot.classList.toggle('active', !!game.isOT);
    ot.textContent = ` Overtime: ${game.isOT ? 'ON' : 'OFF'}`;
  }

  const bo = data.bestOf || 5;
  document.querySelectorAll('input[name="bestof"]').forEach(r => {
    r.checked = parseInt(r.value) === bo;
  });

  const sel = el('opponent-color-select');
  if (sel && data.opponentColorMode) sel.value = data.opponentColorMode;

  setView(data.view || 'hud');
  setRL(!!data.rlConnected);
  renderRlPlayers(data);
  renderSavedTeams(data.savedTeams || []);
  renderRlSavedTeams(data.savedTeams || []);


}

// ── Équipes Rocket League ─────────────────────────────────────────────────
function applyTeam(side) {
  const name = (el(`${side}-name`)?.value || '').trim().toUpperCase();
  const logo = pendingLogo[side] !== undefined
    ? pendingLogo[side]
    : (currentState.teams?.[side]?.logo || null);
  send('set_team', {
    side,
    name,
    logo,
    facecamEnabled: !!el(`${side}-facecam-toggle`)?.checked,
    facecamUrl: (el(`${side}-facecam-url`)?.value || '').trim()
  });
  delete pendingLogo[side];
}

async function chooseLogo(side) {
  if (!ipcRenderer) return;
  const logo = await ipcRenderer.invoke('select-logo', side);
  if (!logo) return;
  pendingLogo[side] = logo;
  applyTeam(side);
}

function clearLogo(side) {
  pendingLogo[side] = null;
  applyTeam(side);
}

['blue', 'orange'].forEach(side => {
  on(`btn-${side}-select`, 'click', () => chooseLogo(side));
  on(`btn-${side}-clear`, 'click', () => clearLogo(side));
  on(`btn-apply-${side}`, 'click', () => applyTeam(side));
  on(`${side}-facecam-toggle`, 'change', () => applyTeam(side));
});

// ── Event ─────────────────────────────────────────────────────────────────
on('event-name', 'input', function () {
  send('set_event_name', { name: this.value });
});

// ── Couleur adversaire / Swap ─────────────────────────────────────────────
on('opponent-color-select', 'change', function () {
  send('set_opponent_color', { mode: this.value });
});
on('btn-swap', 'click', () => send('swap_teams'));

// ── Buts de la manche (data-goal="blue-minus" ...) ────────────────────────
document.querySelectorAll('[data-goal]').forEach(btn => {
  btn.addEventListener('click', () => {
    const [side, dir] = btn.dataset.goal.split('-');
    send('adjust_game_score', { side, delta: dir === 'plus' ? 1 : -1 });
  });
});

// ── Série / Game (data-action="blue-plus", "game-minus" ...) ──────────────
document.querySelectorAll('[data-action]').forEach(btn => {
  btn.addEventListener('click', () => {
    const [target, dir] = btn.dataset.action.split('-');
    const delta = dir === 'plus' ? 1 : -1;
    if (target === 'game') send('adjust_game_number', { delta });
    else send('adjust_series', { side: target, delta });
  });
});

document.querySelectorAll('input[name="bestof"]').forEach(r => {
  r.addEventListener('change', function () {
    if (this.checked) send('set_best_of', { value: parseInt(this.value) });
  });
});

// ── Victoires / Fin de game ───────────────────────────────────────────────
on('btn-win-left', 'click', () => send('game_win', { side: 'blue' }));
on('btn-win-right', 'click', () => send('game_win', { side: 'orange' }));
on('btn-win-auto', 'click', () => send('game_win', { side: 'auto' }));

on('btn-reset-game', 'click', () => send('reset_game_number'));
on('btn-toggle-ot', 'click', () => send('toggle_overtime'));

// ── Vues & simulation de but ──────────────────────────────────────────────
on('btn-view-scoreboard', 'click', () => { send('force_scoreboard'); setView('scoreboard'); });
on('btn-view-hud', 'click', () => { send('force_hud'); setView('hud'); });
on('btn-goal-left', 'click', () => send('simulate_goal', { side: 'blue' }));
on('btn-goal-right', 'click', () => send('simulate_goal', { side: 'orange' }));

// ── Reset All / liens overlay ─────────────────────────────────────────────
on('btn-reset-all', 'click', () => {
  if (confirm('Tout effacer : équipes, joueurs, photos, liens et configuration ?')) { resetRosterEditor(); send('reset_all'); }
});

on('overlay-link', 'click', e => {
  e.preventDefault();
  if (ipcRenderer) ipcRenderer.send('open-external', 'http://localhost:3000');
});

on('btn-open-main-overlay', 'click', () => {
  if (ipcRenderer) ipcRenderer.send('open-external', 'http://localhost:3000');
});


// ── JOUEURS ROCKET LEAGUE : photo de but + webcam VDO.Ninja ───────────────
let pendingRlImage;      // undefined = inchangée | null = retirer | dataURL = nouvelle photo
let rlConnectedKey = '';
let rlProfilesRef = null;
let savedTeamsRef = null;
let rlSavedTeamsRef = null;

function normName(n) { return String(n || '').trim().toUpperCase(); }

function findRlProfile(name) {
  const key = normName(name);
  if (!key) return null;
  return (currentState.rlPlayers || []).find(p => normName(p.name) === key) || null;
}

function showRlPreview(src) {
  const img = el('rl-player-preview');
  const empty = el('rl-player-empty');
  if (!img || !empty) return;
  if (src) {
    img.src = src;
    img.classList.remove('hidden');
    empty.classList.add('hidden');
  } else {
    img.removeAttribute('src');
    img.classList.add('hidden');
    empty.classList.remove('hidden');
  }
}

// Charge dans le formulaire la photo + le lien déjà enregistrés pour ce joueur
function loadRlPlayerForm(name) {
  const nameInput = el('rl-player-name');
  if (nameInput) nameInput.value = name || '';
  const prof = findRlProfile(name);
  pendingRlImage = undefined;
  showRlPreview(prof ? prof.image : null);
  const vdo = el('rl-player-vdo');
  if (vdo) vdo.value = prof ? (prof.vdoUrl || '') : '';
}

function renderRlPlayers(data) {
  const players = data.players || [];
  const profiles = data.rlPlayers || [];

  // Joueurs connectés affichés en cartes, sans menu déroulant.
  const connectedList = el('rl-connected-player-list');
  const teams = data.teams || {};
  const connectedKey = players.map(p => `${p.team}:${p.name}`).join('|') + '#' +
    `${teams.blue?.name || ''}:${teams.orange?.name || ''}`;
  if (connectedList && connectedKey !== rlConnectedKey) {
    rlConnectedKey = connectedKey;
    connectedList.innerHTML = '';
    if (!players.length) {
      const empty = document.createElement('p');
      empty.className = 'rl-connected-empty';
      empty.textContent = 'Aucun joueur détecté. Lance une game pour les afficher ici.';
      connectedList.appendChild(empty);
    } else {
      players.forEach(player => {
        const side = player.team === 1 ? 'orange' : 'blue';
        const teamName = teams[side]?.name || (side === 'blue' ? 'Équipe gauche' : 'Équipe droite');
        const card = document.createElement('button');
        card.type = 'button';
        card.className = `rl-connected-player-card ${side}`;
        card.dataset.playerName = player.name;
        card.setAttribute('aria-pressed', String(normName(el('rl-player-name')?.value) === normName(player.name)));
        card.innerHTML = `<span class="rl-connected-player-name"></span><span class="rl-connected-player-team"></span>`;
        card.querySelector('.rl-connected-player-name').textContent = player.name;
        card.querySelector('.rl-connected-player-team').textContent = teamName;
        card.addEventListener('click', () => {
          loadRlPlayerForm(player.name);
          connectedList.querySelectorAll('.rl-connected-player-card').forEach(item => {
            item.setAttribute('aria-pressed', String(item === card));
          });
        });
        connectedList.appendChild(card);
      });
    }
  }

  // 2. Cartes des joueurs enregistrés
  const listEl = el('rl-player-list');
  if (!listEl) return;
  if (profiles === rlProfilesRef) return;
  rlProfilesRef = profiles;
  listEl.innerHTML = '';

  if (profiles.length === 0) {
    listEl.innerHTML = '<div class="status-muted">Aucun joueur enregistré pour le moment.</div>';
    return;
  }

  profiles.forEach(p => {
    const card = document.createElement('div');
    card.className = 'fn-roster-card';

    const info = document.createElement('div');
    info.className = 'fn-roster-card-info';
    info.title = 'Cliquer pour modifier ce joueur';
    info.addEventListener('click', () => loadRlPlayerForm(p.name));

    const avatar = document.createElement('div');
    avatar.className = 'fn-roster-avatar';
    if (p.image) {
      const img = document.createElement('img');
      img.src = p.image;
      avatar.appendChild(img);
    } else {
      avatar.textContent = 'RL';
    }

    const txt = document.createElement('div');
    const nameSpan = document.createElement('span');
    nameSpan.className = 'fn-roster-name';
    nameSpan.textContent = p.name;
    const tag = document.createElement('span');
    tag.className = 'rl-player-tag';
    tag.textContent = `${p.image ? 'Photo joueur' : 'Logo équipe'}${p.vdoUrl ? ' · Webcam' : ''}`;
    txt.appendChild(nameSpan);
    txt.appendChild(tag);

    info.appendChild(avatar);
    info.appendChild(txt);

    const delBtn = document.createElement('button');
    delBtn.className = 'btn-roster-del';
    delBtn.textContent = 'Supprimer';
    delBtn.title = 'Supprimer ce joueur';
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      send('delete_rl_player', { name: p.name });
    });

    card.appendChild(info);
    card.appendChild(delBtn);
    listEl.appendChild(card);
  });
}

on('rl-player-name', 'change', function () {
  const prof = findRlProfile(this.value);
  if (prof) loadRlPlayerForm(prof.name);
});

on('btn-rl-player-img-select', 'click', async () => {
  if (!ipcRenderer) return;
  const imgData = await ipcRenderer.invoke('select-rl-player-image');
  if (imgData) {
    pendingRlImage = imgData;
    showRlPreview(imgData);
    const status = el('rl-player-save-status');
    if (status) { status.textContent = 'Photo choisie. Clique sur « Enregistrer / Affecter au joueur ». '; status.classList.remove('save-error'); }
  }
});

on('btn-rl-player-img-clear', 'click', () => {
  pendingRlImage = null;
  showRlPreview(null);
  const status = el('rl-player-save-status');
  if (status) { status.textContent = 'Retrait de la photo en attente d’enregistrement.'; status.classList.remove('save-error'); }
});

on('btn-rl-player-save', 'click', () => {
  const nameInput = el('rl-player-name');
  const name = (nameInput?.value || '').trim();
  if (!name) {
    alert('Choisis un joueur dans la liste (ou entre son pseudo exact) avant d\'enregistrer.');
    if (nameInput) nameInput.focus();
    return;
  }
  const payload = { name, vdoUrl: (el('rl-player-vdo')?.value || '').trim() };
  if (pendingRlImage !== undefined) payload.image = pendingRlImage;
  const status = el('rl-player-save-status');
  if (send('save_rl_player', payload)) {
    if (status) { status.textContent = 'Enregistrement en cours…'; status.classList.remove('save-error'); }
  } else if (status) {
    status.textContent = 'Panneau déconnecté : la photo est gardée en attente. Réessaie quand la connexion revient.';
  }
});


let rosterLogo = null;
let rosterPlayerImages = [null, null, null];
let editingRosterName = null;
function setImagePreview(imgId, image) { const img=el(imgId); if (!img) return; img.src=image||''; img.classList.toggle('hidden',!image); }
function loadRosterEditor(team) {
  editingRosterName = team.name; setField('roster-team-name',team.name||''); setField('roster-team-color',team.color||'#0066ff'); setField('roster-team-color-hex',(team.color||'#0066ff').toUpperCase());
  rosterLogo=team.logo||null; const logoImg=el('roster-logo-preview'); const empty=el('roster-logo-empty');
  if (logoImg && empty) { logoImg.src=rosterLogo||''; logoImg.classList.toggle('hidden',!rosterLogo); empty.classList.toggle('hidden',!!rosterLogo); }
  rosterPlayerImages=[0,1,2].map(i=>team.players?.[i]?.image||null);
  [0,1,2].forEach(i=>{const player=team.players?.[i];const name=player?.name||'';setField(`roster-player-name-${i}`,name);setField(`roster-player-vdo-${i}`,player?.vdoUrl||findRlProfile(name)?.vdoUrl||'');setImagePreview(`roster-player-preview-${i}`,rosterPlayerImages[i]);});
  el('btn-roster-cancel')?.classList.remove('hidden'); el('btn-roster-save').textContent='Mettre à jour l’équipe';
  el('tab-rosters')?.scrollTo({top:0,behavior:'smooth'});
}
function resetRosterEditor() {
  editingRosterName=null; rosterLogo=null; rosterPlayerImages=[null,null,null];
  setField('roster-team-name',''); setField('roster-team-color','#0066ff'); setField('roster-team-color-hex','#0066FF');
  [0,1,2].forEach(i=>{setField(`roster-player-name-${i}`,'');setField(`roster-player-vdo-${i}`,'');setImagePreview(`roster-player-preview-${i}`,null);});
  const img=el('roster-logo-preview'),empty=el('roster-logo-empty'); if(img&&empty){img.removeAttribute('src');img.classList.add('hidden');empty.classList.remove('hidden');}
  el('btn-roster-cancel')?.classList.add('hidden'); if(el('btn-roster-save')) el('btn-roster-save').textContent='Enregistrer l’équipe';
}
function renderSavedTeams(list) {
  const root=el('saved-teams-list'); if(!root || list === savedTeamsRef)return; savedTeamsRef=list; root.innerHTML='';
  if(!list.length){root.textContent='Aucune équipe enregistrée.';return;}
  list.forEach(team=>{const row=document.createElement('div');row.className='saved-team-card';
    if(team.logo){const im=document.createElement('img');im.src=team.logo;im.alt='';row.appendChild(im);}
    const info=document.createElement('div');info.className='saved-team-info';info.style.borderLeft=`5px solid ${team.color||'#0066ff'}`;info.style.paddingLeft='10px';
    const title=document.createElement('strong');title.textContent=team.name;const sub=document.createElement('small');sub.textContent=(team.players||[]).map(p=>p.name).join(' · ')||'Aucun joueur';info.append(title,sub);row.appendChild(info);
    const edit=document.createElement('button');edit.className='btn-small';edit.textContent='Modifier';edit.onclick=()=>loadRosterEditor(team);
    const del=document.createElement('button');del.className='btn-roster-del';del.textContent='Supprimer';del.title='Supprimer cette équipe';del.onclick=()=>send('delete_roster_team',{name:team.name});
    const actions=document.createElement('div');actions.className='saved-team-actions';actions.append(edit,del);row.appendChild(actions);root.appendChild(row);});
}
function renderRlSavedTeams(list) {
  const root=el('rl-saved-teams-list'); if(!root || list === rlSavedTeamsRef)return; rlSavedTeamsRef=list; root.innerHTML='';
  if(!list.length){root.textContent='Aucune équipe enregistrée. Utilise l’onglet ÉQUIPES & JOUEURS pour en créer une.';return;}
  list.forEach(team=>{const row=document.createElement('div');row.className='saved-team-card rl-load-team';
    if(team.logo){const im=document.createElement('img');im.src=team.logo;im.alt='';row.appendChild(im);}
    const label=document.createElement('span');label.textContent=`${team.name} · ${(team.players||[]).length} joueurs`;label.style.borderLeft=`5px solid ${team.color||'#0066ff'}`;label.style.paddingLeft='10px';row.appendChild(label);
    ['blue','orange'].forEach((side,i)=>{const b=document.createElement('button');b.className='btn-small';b.textContent=i===0?'Charger à gauche':'Charger à droite';b.onclick=()=>send('set_team',{side,name:team.name,logo:team.logo,color:team.color});row.appendChild(b);});root.appendChild(row);});
}
on('btn-roster-logo-select','click',async()=>{if(!ipcRenderer)return;const image=await ipcRenderer.invoke('select-logo','roster');if(!image)return;rosterLogo=image;setImagePreview('roster-logo-preview',image);el('roster-logo-empty')?.classList.add('hidden');});
on('btn-roster-logo-clear','click',()=>{rosterLogo=null;setImagePreview('roster-logo-preview',null);el('roster-logo-empty')?.classList.remove('hidden');});
document.querySelectorAll('[data-roster-photo]').forEach(btn=>btn.addEventListener('click',async()=>{if(!ipcRenderer)return;const i=Number(btn.dataset.rosterPhoto);const image=await ipcRenderer.invoke('select-rl-player-image');if(image){rosterPlayerImages[i]=image;setImagePreview(`roster-player-preview-${i}`,image);}}));
document.querySelectorAll('[data-roster-photo-clear]').forEach(btn=>btn.addEventListener('click',()=>{const i=Number(btn.dataset.rosterPhotoClear);rosterPlayerImages[i]=null;setImagePreview(`roster-player-preview-${i}`,null);}));
on('btn-roster-cancel','click',resetRosterEditor);
on('btn-roster-save','click',()=>{const name=(el('roster-team-name')?.value||'').trim();if(!name){alert('Entre un nom d’équipe.');el('roster-team-name')?.focus();return;}
 const players=[0,1,2].map(i=>({name:(el(`roster-player-name-${i}`)?.value||'').trim(),image:rosterPlayerImages[i],vdoUrl:(el(`roster-player-vdo-${i}`)?.value||'').trim()})).filter(p=>p.name);
 const color=el('roster-team-color-hex').value.trim();if(!/^#[0-9a-f]{6}$/i.test(color)){alert('Entre une couleur au format #XXXXXX.');el('roster-team-color-hex').focus();return;}send('save_roster_team',{name,replaceName:editingRosterName,color:color.toUpperCase(),logo:rosterLogo,players});resetRosterEditor();});
function syncTeamHexFromPicker(){
  on('roster-team-color','input',()=>{
    const hex=el('roster-team-color-hex');
    setField('roster-team-color-hex',el('roster-team-color').value.toUpperCase());
    if(hex){hex.classList.remove('invalid');hex.removeAttribute('aria-invalid');}
  });
}
function syncTeamPickerFromHex(){
  const hex=el('roster-team-color-hex');
  if(!hex)return;
  const validate=()=>{
    const value=hex.value.trim();
    const valid=/^#[0-9a-f]{6}$/i.test(value);
    hex.classList.toggle('invalid',!valid);
    hex.setAttribute('aria-invalid',String(!valid));
    if(valid){el('roster-team-color').value=value;hex.value=value.toUpperCase();}
  };
  // Garde la saisie invalide visible et modifiable jusqu'à sa correction.
  hex.addEventListener('input',()=>{
    const valid=/^#[0-9a-f]{6}$/i.test(hex.value.trim());
    hex.classList.toggle('invalid',!valid);
    hex.setAttribute('aria-invalid',String(!valid));
  });
  hex.addEventListener('change',validate);
}
syncTeamHexFromPicker();syncTeamPickerFromHex();

// ── Connexion WebSocket Control Panel ─────────────────────────────────────
function connect() {
  ws = new WebSocket(WS_URL);

  ws.onopen = () => {
    setConnected(true);
    send('request_state');
  };

  ws.onmessage = ({ data }) => {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }

    if (msg.type === 'full_state') {
      applyState(msg.data);
    } else if (msg.type === 'state_update') {
      // mise à jour partielle (jeu en cours) : on fusionne sans écraser le reste
      if (msg.data && msg.data.game) {
        currentState.game = { ...(currentState.game || {}), ...msg.data.game };
        if (msg.data.players) currentState.players = msg.data.players;
        applyState(currentState);
      }
    } else if (msg.type === 'view_change') {
      currentState.view = msg.data.view;
      setView(msg.data.view);
    } else if (msg.type === 'rl_status') {
      setRL(!!msg.data.connected);
    } else if (msg.type === 'save_rl_player_result') {
      const status = el('rl-player-save-status');
      if (status) {
        status.textContent = msg.data?.message || (msg.data?.ok ? 'Profil enregistré.' : 'Échec de l’enregistrement.');
        status.classList.toggle('save-error', !msg.data?.ok);
      }
      if (msg.data?.ok) pendingRlImage = undefined;
    }
  };

  ws.onclose = () => {
    setConnected(false);
    setRL(false);
    setTimeout(connect, 3000);
  };
  ws.onerror = () => ws.close();
}

connect();
