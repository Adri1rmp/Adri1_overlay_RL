// Test de connexion à la Stats API officielle de Rocket League (TCP 127.0.0.1:49123)
// Lancer depuis le dossier du projet :  node scripts/test-stats-api.js
// Pendant une partie, des messages doivent apparaître en continu.
const net = require('net');

console.log('Connexion à 127.0.0.1:49123 ...');
const sock = net.connect(49123, '127.0.0.1');
let count = 0;
sock.setEncoding('utf8');

const timeout = setTimeout(() => {
  console.log('\nConnecté mais AUCUN message reçu après 20 secondes.');
  console.log('lance une partie (la Stats API n\'envoie rien dans le menu).');
  process.exit(0);
}, 20000);

sock.on('connect', () => console.log('OK : connexion TCP établie avec la Stats API.'));

sock.on('data', (chunk) => {
  count++;
  if (count <= 2) console.log(`Paquet ${count} :`, chunk.slice(0, 300));
  else if (count === 3) console.log('... (paquets suivants masqués)');
});

sock.on('error', (e) => {
  clearTimeout(timeout);
  console.log(`ERREUR : ${e.code || e.message}`);
  if (e.code === 'ECONNREFUSED') console.log('Rien n\'écoute sur 49123 : Rocket League n\'est pas lancé ou la Stats API est désactivée.');
  process.exit(1);
});

sock.on('close', () => {
  clearTimeout(timeout);
  console.log(`Connexion fermée. Paquets reçus : ${count}`);
  process.exit(0);
});
