// dashboard — Service Worker · moteur hors connexion Ghost
// Le même fichier sert à toutes les plateformes : seules les lignes de réglage changent.
// Page modifiée : rien à faire. Page ajoutée ou supprimée : mettre FICHIERS à jour et augmenter VERSION.

// ── Réglages ─────────────────────────────────────────────
const PREFIXE = 'dashboard-';
const VERSION = 'v1';
const ATTENTE = 3000; // ms avant d'afficher la version enregistrée si le réseau est lent
const FICHIERS = [
  './',
  'config-loader.js',
  'config.json',
  'favicon.png',
  'index.html',
  'logo-192.png',
  'logo.png'
];
const POLICES = [
  'https://fonts.googleapis.com/css2?family=Cinzel:wght@400;600;900&family=Crimson+Text:ital,wght@0,400;0,600;1,400&family=Montserrat:wght@300;400;500&display=swap'
];

// ── Moteur ───────────────────────────────────────────────
const CACHE = PREFIXE + VERSION;
const CACHE_POLICES = PREFIXE + 'polices';
const HOTES_POLICES = ['https://fonts.googleapis.com', 'https://fonts.gstatic.com'];

const sansParametres = url => { const u = new URL(url); return u.origin + u.pathname; };
const lire = (nom, cle) => caches.open(nom).then(c => c.match(cle, { ignoreVary: true }));
const ranger = (nom, cle, rep) => caches.open(nom).then(c => c.put(cle, rep)).catch(() => {});

async function enregistrerFichiers() {
  const cache = await caches.open(CACHE);
  await Promise.allSettled(FICHIERS.map(f => cache.add(new Request(f, { cache: 'reload' }))));
}

async function enregistrerPolices() {
  for (const css of POLICES) {
    try {
      if (await lire(CACHE_POLICES, css)) continue;
      const rep = await fetch(css);
      if (!rep.ok) continue;
      const texte = await rep.clone().text();
      const latin = texte.split('/*').filter(b => b.trim().startsWith('latin */'));
      const urls = latin.map(b => (b.match(/url\((.*?)\)/) || [])[1]).filter(Boolean);
      const cache = await caches.open(CACHE_POLICES);
      await Promise.allSettled([...new Set(urls)].map(u => cache.add(u)));
      await cache.put(css, rep);
    } catch (e) { /* les polices sont un plus, jamais un blocage */ }
  }
}

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(enregistrerFichiers().then(enregistrerPolices));
});

// Ne supprime que les anciens caches de CETTE plateforme, jamais ceux des autres.
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(noms => Promise.all(noms
        .filter(n => n.startsWith(PREFIXE) && n !== CACHE && n !== CACHE_POLICES)
        .map(n => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

function depuisReseau(e, cle) {
  // « no-cache » : demande toujours au serveur si le fichier a changé
  const demande = e.request.mode === 'navigate' ? fetch(e.request) : fetch(e.request, { cache: 'no-cache' });
  const reseau = demande.then(rep => {
    if (rep.ok && !rep.redirected) e.waitUntil(ranger(CACHE, cle, rep.clone()));
    return rep;
  });
  e.waitUntil(reseau.catch(() => {}));
  return reseau;
}

// Pages et réglages : le réseau d'abord, la version enregistrée s'il tarde ou manque.
async function reseauDabord(e, cle) {
  const reseau = depuisReseau(e, cle);
  const enregistre = await lire(CACHE, cle);
  if (enregistre) {
    const delai = new Promise(ok => setTimeout(ok, ATTENTE, enregistre));
    return Promise.race([reseau.catch(() => enregistre), delai]);
  }
  try { return await reseau; }
  catch (err) {
    const accueil = e.request.mode === 'navigate' && await lire(CACHE, self.registration.scope);
    return accueil || Response.error();
  }
}

// Styles, scripts, images : affichage immédiat, mise à jour en arrière-plan.
async function enregistreDabord(e, cle) {
  const enregistre = await lire(CACHE, cle);
  const reseau = depuisReseau(e, cle);
  return enregistre || reseau;
}

async function police(e) {
  const enregistre = await lire(CACHE_POLICES, e.request.url);
  if (enregistre) return enregistre;
  const rep = await fetch(e.request);
  if (rep.ok || rep.type === 'opaque') e.waitUntil(ranger(CACHE_POLICES, e.request.url, rep.clone()));
  return rep;
}

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (HOTES_POLICES.includes(url.origin)) return e.respondWith(police(e));
  if (url.origin !== self.location.origin) return; // YouTube et autres sites : accès direct
  const cle = sansParametres(url);
  const fraicheur = e.request.mode === 'navigate' || /\.(html|json)$/.test(url.pathname);
  e.respondWith(fraicheur ? reseauDabord(e, cle) : enregistreDabord(e, cle));
});
