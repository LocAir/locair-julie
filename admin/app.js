const API = (p) => '/api/' + p;
// localStorage plutôt que sessionStorage : le mot de passe admin ne périme
// jamais côté serveur (comparé tel quel à ADMIN_PASSWORD à chaque requête),
// donc pas de raison de le redemander à chaque fermeture de l'onglet/app.
let TOKEN = localStorage.getItem('a_token') || '';
// Rôle du compte connecté (Module 7, Partie 31) — 'administrateur' par
// défaut : c'est toujours le rôle du mot de passe historique partagé, donc
// une session déjà ouverte avant l'ajout des comptes équipe reste correcte
// sans avoir à se reconnecter.
let ROLE = localStorage.getItem('a_role') || 'administrateur';
let NOM_COMPTE = localStorage.getItem('a_nom') || '';

function authHeaders(){ return {'Content-Type':'application/json','x-admin-token':TOKEN}; }
function setSession(token, role, nom){
  TOKEN = token; ROLE = role || 'administrateur'; NOM_COMPTE = nom || '';
  localStorage.setItem('a_token', TOKEN);
  localStorage.setItem('a_role', ROLE);
  localStorage.setItem('a_nom', NOM_COMPTE);
}
function applyRoleVisibility(){
  document.querySelectorAll('[data-tab="equipe"]').forEach(b => b.classList.toggle('hidden', ROLE !== 'administrateur'));
}
// Pour les champs de recherche (réservations, livraisons, clients) : sans
// ça, chaque lettre tapée relançait tout de suite le rendu de la liste
// complète, ce qui ralentit la frappe sur une longue liste.
function debounce(fn, wait){
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), wait); };
}
const renderReservationsDebounced = debounce(() => renderReservations(), 220);
const renderLivraisonsDebounced = debounce(() => renderLivraisons(), 220);
const renderClientsDebounced = debounce(() => renderClients(), 220);

// ── Ville/zone sélectionnée (multi-ville) ─────────────────────────────────
// Plutôt que de retoucher chaque site d'appel fetch(API('admin-...'), ...)
// un par un (des dizaines), un seul point d'interception : city_id est
// injecté automatiquement dans le corps de toute requête POST vers un
// endpoint admin-* qui ne le précise pas déjà explicitement. 'all' (vue
// agrégée) n'est compris que par admin-dashboard.js — les autres endpoints
// le traitent comme absent et retombent sur la première ville active
// (resolveAdminCity), donc aucun risque à l'envoyer partout.
// Vide par défaut (jamais 'all') : tant qu'aucune préférence n'est connue,
// le corps de requête n'est pas touché et chaque endpoint retombe sur son
// comportement pré-multi-ville (resolveAdminCity → première ville active) —
// donc zéro changement pour une exploitation à une seule ville tant que
// l'admin n'a jamais vu/touché le sélecteur (ex. premier chargement jamais
// fait sur cet appareil). 'all' n'est choisi explicitement que s'il y a
// réellement plusieurs villes actives (voir loadCitySwitcher).
let CITY_ID = localStorage.getItem('a_city_id') || '';
let CITIES_CACHE = [];
const _rawFetch = window.fetch.bind(window);
window.fetch = function(url, opts){
  if(CITY_ID && opts && opts.method === 'POST' && typeof url === 'string' && url.indexOf('/api/admin-') !== -1 && typeof opts.body === 'string'){
    try{
      const parsed = JSON.parse(opts.body);
      if(parsed.city_id === undefined){
        parsed.city_id = CITY_ID;
        opts = Object.assign({}, opts, { body: JSON.stringify(parsed) });
      }
    }catch(e){}
  }
  return _rawFetch(url, opts);
};
function setSelectedCityId(id){
  CITY_ID = id;
  localStorage.setItem('a_city_id', id);
  renderCityQuickMenu();
  document.querySelectorAll('details.more-actions[open]').forEach(el => { el.open = false; });
  // Toutes les données déjà en mémoire (les autres onglets, non visibles en
  // ce moment) sont désormais celles de l'ancienne ville — sans ça, revenir
  // sur un onglet déjà visité afficherait un instant les chiffres de
  // l'ancienne ville avant leur remplacement silencieux (voir switchAdminTab
  // / _TAB_LOADED). Le cache local par onglet (_tabCacheGet/Set) est déjà
  // scindé par ville (voir _tabCacheKey), mais autant le vider aussi : pas
  // besoin de garder en mémoire le contenu d'une ville qu'on vient de
  // quitter. Seul l'onglet courant est rechargé tout de suite ; les autres
  // repartent simplement d'un premier chargement à leur prochaine ouverture.
  _TAB_LOADED.clear();
  _tabCacheClearAll();
  if(CURRENT_TAB) switchAdminTab(CURRENT_TAB);
}
// Construit la liste des choix du menu déroulant "🌍 Ville" de l'en-tête —
// "Toutes les villes" est toujours proposée (même avec une seule ville
// active pour l'instant) : c'est le raccourci lui-même, pas la peine
// d'attendre qu'une 2e ville existe pour le rendre accessible.
function renderCityQuickMenu(){
  const menu = document.getElementById('a-city-quick-menu');
  const lbl  = document.getElementById('a-city-quick-label');
  if(!menu || !lbl) return;
  // Chaque ville a son propre bouton "🚫 Bloquer le stock" à côté du nom
  // (pas seulement la ville actuellement affichée) — bloquer Cannes en
  // regardant le tableau de bord de Nice doit être possible sans changer
  // de vue. Force sold_out_mode='manuel' en même temps que sold_out dans
  // le même appel (voir quickToggleSoldOut) : un vrai geste en 1 clic,
  // jamais besoin de d'abord passer la ville en mode manuel séparément.
  menu.innerHTML = `
    <button class="city-quick-item${CITY_ID==='all'?' current':''}" onclick="setSelectedCityId('all')">
      <span>🌍 Toutes les villes</span><span class="chk">✓</span>
    </button>` + CITIES_CACHE.map(c => {
      const id = String(c.id);
      const blocked = !!c.sold_out;
      return `
    <div class="city-quick-row">
      <button class="city-quick-item${String(CITY_ID)===id?' current':''}" onclick="setSelectedCityId('${id}')">
        <span>${countryFlag(c.country_code)} ${escHtml(c.name)}</span><span class="chk">✓</span>
      </button>
      <button class="city-quick-block${blocked?' is-blocked':''}" onclick="quickToggleSoldOut(${c.id}, ${!blocked})" title="${blocked?'Rouvrir aux réservations':'Bloquer le stock — passer en complet'}">${blocked?'🔓':'🚫'}</button>
    </div>`;
    }).join('');
  const currentCity = CITIES_CACHE.find(c => String(c.id)===String(CITY_ID));
  lbl.textContent = CITY_ID==='all' ? 'Toutes' : (currentCity ? `${countryFlag(currentCity.country_code)} ${currentCity.name}` : 'Ville');
}
// Bloque/débloque le stock d'une ville en un clic, depuis le menu "🌍" de
// l'en-tête — sans passer par l'onglet Villes. Force le mode manuel en
// même temps que sold_out (voir garde-fou côté serveur, admin-cities.js) :
// sinon le prochain mouvement de stock écraserait silencieusement ce choix.
async function quickToggleSoldOut(id, sold_out){
  try{
    const r = await fetch(API('admin-cities'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'update', id, sold_out_mode:'manuel', sold_out, city_id:'all'})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    const c = CITIES_CACHE.find(c => c.id === id);
    if(c){ c.sold_out = sold_out; c.sold_out_mode = 'manuel'; }
    renderCityQuickMenu();
    showToast(sold_out ? '🔒 Ville passée en mode complet' : '🔓 Ville rouverte aux réservations', sold_out ? 'error' : 'success');
    // L'onglet Villes (s'il a déjà été ouvert) affiche aussi ce statut —
    // sans ça il resterait périmé jusqu'au prochain rechargement complet.
    _tabCacheClearAll();
    if(CURRENT_TAB === 'villes') loadVilles();
  }catch(e){ showToast(e.message, 'error'); }
}
async function loadCitySwitcher(){
  try{
    const r = await fetch(API('admin-cities'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list', city_id:'all'})});
    const d = await r.json();
    if(!r.ok) return;
    CITIES_CACHE = (d.cities||[]).filter(c => c.actif);
    const showAll = CITIES_CACHE.length > 1;
    const knownIds = new Set(CITIES_CACHE.map(c => String(c.id)));
    const storedValid = CITY_ID === 'all' ? true : knownIds.has(CITY_ID);
    if(!storedValid){
      // Pas de préférence connue/valide : une seule ville → la sélectionner
      // silencieusement (comportement inchangé) ; plusieurs → vue agrégée.
      CITY_ID = showAll ? 'all' : (CITIES_CACHE[0] ? String(CITIES_CACHE[0].id) : '');
    }
    localStorage.setItem('a_city_id', CITY_ID);
    document.getElementById('a-city-quick').classList.toggle('hidden', CITIES_CACHE.length < 1);
    renderCityQuickMenu();
    // La ville n'était pas encore connue au moment du premier chargement de
    // l'onglet (ce fetch est asynchrone, lancé en parallèle) — on rejoue le
    // chargement maintenant qu'elle l'est, seulement si elle a changé.
    if(showAll && CURRENT_TAB){ _TAB_LOADED.clear(); _tabCacheClearAll(); switchAdminTab(CURRENT_TAB); }
  }catch(e){}
}

// ── Recherche globale (Module 7, Partie 4) : une seule barre pour retrouver
// un client/une commande/un climatiseur/un transporteur/un partenaire, sans
// naviguer d'onglet en onglet. "Récentes" gardées en local (pas de nouvelle
// table pour un simple confort de navigation).
let SEARCH_DEBOUNCE = null;
function adminSearchFocus(){
  if(!document.getElementById('a-search-input').value.trim()) renderSearchRecent();
}
function adminSearchInput(val){
  clearTimeout(SEARCH_DEBOUNCE);
  const q = val.trim();
  if(q.length < 2){ renderSearchRecent(); return; }
  SEARCH_DEBOUNCE = setTimeout(() => runAdminSearch(q), 250);
}
function getRecentSearches(){
  try{ return JSON.parse(localStorage.getItem('a_search_recent') || '[]'); }catch(e){ return []; }
}
function saveRecentSearch(q){
  const recent = [q, ...getRecentSearches().filter(x => x!==q)].slice(0, 5);
  localStorage.setItem('a_search_recent', JSON.stringify(recent));
}
function renderSearchRecent(){
  const box = document.getElementById('a-search-results');
  const recent = getRecentSearches();
  if(!recent.length){ box.classList.add('hidden'); return; }
  box.innerHTML = `<div class="a-search-group-title">Dernières recherches</div>
    <div class="a-search-recent">${recent.map(q => `<button data-search-query="${escHtml(q)}">${escHtml(q)}</button>`).join('')}</div>`;
  box.classList.remove('hidden');
}
// Listener centralisé pour les boutons de recherche récente (data-search-query)
// — évite d'interpoler la valeur directement dans un onclick (XSS potentiel).
document.getElementById('a-search-results').addEventListener('click', function(e){
  const btn = e.target.closest('[data-search-query]');
  if(!btn) return;
  const q = btn.dataset.searchQuery;
  document.getElementById('a-search-input').value = q;
  runAdminSearch(q);
});
async function runAdminSearch(q){
  try{
    const r = await fetch(API('admin-search'), {method:'POST', headers:authHeaders(), body:JSON.stringify({q})});
    const d = await r.json();
    if(!r.ok) return;
    renderSearchResults(d, q);
    saveRecentSearch(q);
  }catch(e){}
}
// Icônes inlinées ici (plutôt que les constantes IC_* déclarées plus bas
// dans ce fichier) : ce tableau est évalué immédiatement au chargement du
// script, avant que ces constantes n'existent — les y référencer lèverait
// une ReferenceError ("temporal dead zone").
const SEARCH_GROUPS = [
  {key:'commandes', title:'Commandes', icon:'<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><path d="M4 2h16v20l-3-2-3 2-3-2-3 2-3-2-1 1V2Z"/><line x1="8" y1="7" x2="16" y2="7"/><line x1="8" y1="11" x2="16" y2="11"/></svg>'},
  {key:'clients', title:'Clients', icon:'<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-1px;flex-shrink:0;opacity:.6"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>'},
  {key:'climatiseurs', title:'Climatiseurs', icon:'<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="M3.3 7 12 12l8.7-5"/><path d="M12 22V12"/></svg>'},
  {key:'transporteurs', title:'Transporteurs', icon:'<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0;opacity:.8"><rect x="1" y="6" width="14" height="11" rx="1"/><path d="M15 9h4l3 3v5h-7z"/><circle cx="6" cy="19" r="2"/><circle cx="17.5" cy="19" r="2"/></svg>'},
  {key:'partenaires', title:'Ambassadeurs', icon:'<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>'},
];
function renderSearchResults(d, q){
  const box = document.getElementById('a-search-results');
  let html = '', total = 0;
  for(const g of SEARCH_GROUPS){
    const items = d[g.key]||[];
    if(!items.length) continue;
    total += items.length;
    html += `<div class="a-search-group-title">${g.icon} ${g.title}</div>` + items.map(it => searchRowHtml(g.key, it)).join('');
  }
  box.innerHTML = total ? html : `<div class="a-search-empty">Aucun résultat pour "${escHtml(q)}".</div>`;
  box.classList.remove('hidden');
}
function searchRowHtml(type, it){
  if(type==='commandes'){
    const prolongBtn = it.statut==='confirmee' && it.email
      ? `<button class="btn btn-grey" style="font-size:11px;padding:4px 9px;flex-shrink:0" onclick="event.stopPropagation();prolongerDepuisRecherche(${escAttr(JSON.stringify({id:it.id,email:it.email,ref:it.ref,prenom:it.prenom,nom:it.nom}))})">${IC_CAL} Prolonger</button>`
      : '';
    return `<div class="a-search-row" data-ref="${escHtml(it.ref||'')}" onclick="goToSearchResult('commandes', ${it.id}, ${it.city_id}, null, this.dataset.ref)" style="gap:8px">
    <span style="flex:1;min-width:0"><span class="a-search-row-main">${escHtml((it.prenom||'')+' '+(it.nom||''))}</span><br><span class="a-search-row-sub">${isInternalRef(it.ref)?'':escHtml(it.ref)+' · '}${frDate(it.date_debut)} → ${frDate(it.date_fin)}</span></span>
    <span class="chip ${it.statut}" style="flex-shrink:0">${(typeof RESA_LABEL!=='undefined'&&RESA_LABEL[it.statut])||it.statut}</span>
    ${prolongBtn}</div>`;
  }
  if(type==='clients') return `<div class="a-search-row" onclick="goToSearchResult('clients', ${it.id}, ${it.city_id})">
    <span><span class="a-search-row-main">${escHtml((it.prenom||'')+' '+(it.nom||''))}</span><br><span class="a-search-row-sub">${escHtml(it.tel||it.email||'')}</span></span></div>`;
  if(type==='climatiseurs') return `<div class="a-search-row" onclick="goToSearchResult('climatiseurs', ${it.id}, ${it.city_id}, ${it.numero})">
    <span><span class="a-search-row-main">Climatiseur n°${it.numero}</span><br><span class="a-search-row-sub">${escHtml(it.reference||'')}</span></span>
    <span class="chip ${APPAREIL_STATUT_CHIP[it.statut]||''}">${APPAREIL_STATUT_LABEL[it.statut]||it.statut}</span></div>`;
  if(type==='transporteurs') return `<div class="a-search-row" onclick="goToSearchResult('transporteurs', ${it.id}, ${it.city_id})">
    <span><span class="a-search-row-main">${escHtml(it.nom)}</span><br><span class="a-search-row-sub">${escHtml(it.telephone||'')}</span></span>
    <span class="chip ${it.actif?'actif':'inactif'}">${it.actif?(it.en_pause?'en pause':'actif'):'désactivé'}</span></div>`;
  if(type==='partenaires') return `<div class="a-search-row" onclick="goToSearchResult('partenaires', ${it.id})">
    <span><span class="a-search-row-main">${escHtml(it.nom)}</span></span>
    <span class="chip ${it.actif?'actif':'inactif'}">${it.actif?'actif':'désactivé'}</span></div>`;
  return '';
}
// Navigation depuis un résultat — vers l'onglet concerné, en filtrant sur le
// résultat exact quand un filtre texte existe déjà (Réservations, Clients).
// Pas encore de fiche unique par commande/client (voir Module 7, fiches 360°
// à venir) : on amène l'admin au bon endroit, filtré, plutôt qu'une fiche
// dédiée pour l'instant.
function goToSearchResult(type, id, cityId, numero, ref){
  document.getElementById('a-search-results').classList.add('hidden');
  document.getElementById('a-search-input').value = '';
  if(cityId && String(cityId) !== String(CITY_ID)) setSelectedCityId(String(cityId));
  const tabByType = {commandes:'reservations', clients:'clients', climatiseurs:'stock', transporteurs:'transporteurs', partenaires:'partenaires'};
  switchAdminTab(tabByType[type]);
  setTimeout(() => {
    if(type==='commandes' && ref){
      const el = document.getElementById('resa-search');
      if(el){ el.value = ref; renderReservations(); }
    }
    if(type==='climatiseurs' && numero) voirFicheAppareil(id, numero);
    // Cliquer un client/transporteur depuis la recherche globale devait
    // jusqu'ici retaper son nom une 2e fois dans la liste qui vient de
    // s'ouvrir — ouvre directement sa fiche, comme pour un climatiseur.
    if(type==='clients') openClientFiche(id);
    if(type==='transporteurs') editFiche(id);
  }, 350);
}
document.addEventListener('click', e => {
  const wrap = document.getElementById('a-search-wrap');
  if(wrap && !wrap.contains(e.target)) document.getElementById('a-search-results')?.classList.add('hidden');
});
// Même comportement pour la recherche client de "Nouvelle réservation"
// (nr-client-search) — pas de conteneur .a-search-wrap dédié ici, on
// compare directement au champ + au menu de résultats.
document.addEventListener('click', e => {
  const input = document.getElementById('nr-client-search');
  const results = document.getElementById('nr-client-results');
  if(!input || !results) return;
  if(e.target !== input && !results.contains(e.target)) results.classList.add('hidden');
});
// Ouvre la réservation liée à une référence — utilisé depuis Incidents pour
// remonter au détail complet (dates, adresse, statut) sans devoir retaper la
// référence à la main dans Réservations (audit organisation du 2026-07-27).
function voirReservationRef(ref){
  if(!ref) return;
  if(CLIENT_FICHE_ID) closeClientFiche();
  switchAdminTab('reservations');
  setTimeout(() => {
    const el = document.getElementById('resa-search');
    if(el){ el.value = ref; renderReservations(); }
  }, 350);
}

// ── Notifications push + badge d'app ──────────────────────────────────────
// Règle générale de l'app (voulue pour tous les espaces, actuels et à venir) :
// app fermée + événement important → notification sur le téléphone ET badge
// sur l'icône de l'app. Le transporteur avait déjà les notifications, ni lui
// ni l'admin n'avaient le badge — les deux sont complétés ici. Un seul
// abonnement suffit tant qu'il n'a pas expiré — on retente à chaque
// connexion par simplicité, le serveur fait juste un upsert.
function urlBase64ToUint8Array(base64String){
  const padding = '='.repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding).replace(/-/g,'+').replace(/_/g,'/');
  const rawData = atob(base64);
  return Uint8Array.from([...rawData].map(c => c.charCodeAt(0)));
}
async function setupAdminPush(){
  if(!('serviceWorker' in navigator) || !('PushManager' in window)) return;
  try{
    const reg = await navigator.serviceWorker.register('/admin/sw.js');
    const keyRes = await fetch(API('admin-push-vapid-key'));
    const { publicKey } = await keyRes.json();
    if(!publicKey) return; // VAPID pas encore configuré côté serveur

    const permission = await Notification.requestPermission();
    if(permission !== 'granted') return;

    let sub = await reg.pushManager.getSubscription();
    if(!sub){
      sub = await reg.pushManager.subscribe({ userVisibleOnly:true, applicationServerKey: urlBase64ToUint8Array(publicKey) });
    }
    await fetch(API('admin-push-subscribe'), {
      method:'POST', headers:authHeaders(),
      body: JSON.stringify({ subscription: sub }),
    });
  }catch(e){ /* pas bloquant : l'app marche très bien sans push */ }
}
// Recharge automatique quand un push arrive pendant que la page est ouverte
// (déclenché par admin/sw.js → postMessage locair-push, même mécanique que
// transporteur/sw.js + transporteur/index.html).
if('serviceWorker' in navigator){
  navigator.serviceWorker.addEventListener('message', (ev) => {
    if(ev.data && ev.data.type === 'locair-push' && !isUserBusy()) autoRefreshTick();
  });
}
// Le badge indique juste "il y a du nouveau" (pas de compteur exact) — vidé
// dès que l'admin ouvre/revient sur l'app, puisqu'il est alors en train de
// regarder ce qui a changé.
function clearAppBadge(){
  if(navigator.clearAppBadge) navigator.clearAppBadge().catch(()=>{});
}
document.addEventListener('visibilitychange', () => { if(document.visibilityState==='visible') clearAppBadge(); });

// Nécessaire maintenant que la session est permanente (localStorage) : sans
// ce bouton, la seule façon de sortir du compte sur un appareil serait de
// vider manuellement les données du navigateur.
function adminLogout(){
  confirmAction('Se déconnecter de l\'espace admin sur cet appareil ?', () => {
    localStorage.removeItem('a_token');
    localStorage.removeItem('a_role');
    localStorage.removeItem('a_nom');
    TOKEN = ''; ROLE = 'administrateur'; NOM_COMPTE = '';
    if(window._alertsInterval){ clearInterval(window._alertsInterval); window._alertsInterval = null; }
    if(window._autoRefreshInterval){ clearInterval(window._autoRefreshInterval); window._autoRefreshInterval = null; }
    if(STOCK_SUMMARY_POLL){ clearInterval(STOCK_SUMMARY_POLL); STOCK_SUMMARY_POLL = null; }
    document.getElementById('a-app').classList.add('hidden');
    document.getElementById('a-logout-btn').classList.add('hidden');
    document.getElementById('a-refresh-btn').classList.add('hidden');
    document.getElementById('a-messages-btn').classList.add('hidden');
    document.getElementById('a-login').classList.remove('hidden');
    document.getElementById('a-pwd').value = '';
  });
}

function toggleTeamLogin(){
  document.getElementById('a-team-login').classList.toggle('hidden');
}
async function adminTeamLogin(){
  const pin = document.getElementById('a-team-pin').value.trim();
  const errEl = document.getElementById('a-team-login-err');
  const btn = document.getElementById('a-team-login-btn');
  errEl.style.display='none';
  if(!pin) return;
  if(btn && btn.disabled) return;
  if(btn){ btn.disabled = true; btn.textContent = 'Connexion…'; }
  try{
    const r = await fetch(API('admin-user-login'), {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({pin})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Code incorrect');
    // Compte « prospecteur » : il n'ouvre que l'appli terrain, pas l'admin.
    if(d.role === 'prospecteur'){ try{ localStorage.setItem('prosp_token', d.token); }catch(e){} location.href = '/prospection'; return; }
    onAdminLoginSuccess(d.token, d.role, d.nom);
  }catch(e){
    errEl.textContent = e.message;
    errEl.style.display='block';
  }finally{
    if(btn){ btn.disabled = false; btn.textContent = 'Se connecter →'; }
  }
}
// Suite commune à connexion mot de passe / code personnel / Face ID —
// affiche l'app et démarre les rafraîchissements périodiques.
function onAdminLoginSuccess(token, role, nom){
  setSession(token, role, nom);
  document.getElementById('a-login').classList.add('hidden');
  document.getElementById('a-app').classList.remove('hidden');
  document.getElementById('a-logout-btn').classList.remove('hidden');
  document.getElementById('a-refresh-btn').classList.remove('hidden');
  document.getElementById('a-messages-btn').classList.remove('hidden');
  applyRoleVisibility();
  // Un autre compte a pu se connecter entre-temps sur le même appareil
  // (déconnexion ne recharge jamais la page) — sans ce nettoyage, revenir
  // sur un onglet déjà ouvert par le compte précédent afficherait un instant
  // ses données à lui avant leur remplacement silencieux (voir switchAdminTab
  // / _TAB_LOADED). Le cache local par onglet (_tabCacheGet/Set) n'est pas
  // scindé par compte — un compte différent verrait sinon, un instant, le
  // dernier contenu affiché par le compte précédent.
  _TAB_LOADED.clear();
  _tabCacheClearAll();
  switchAdminTab('accueil');
  // Panneau Assistant permanent (plus un onglet) : rendu une fois ici, pas
  // via _TAB_LOADERS — ASSISTANT_MESSAGES n'est jamais vidé entre deux
  // rendus (conversation en cours préservée tant que la page n'est pas
  // rechargée), seul un nouveau login la remet à zéro (nouveau compte).
  ASSISTANT_MESSAGES = []; ASSISTANT_PENDING = null; ASSISTANT_BUSY = false;
  renderAssistant();
  loadAlerts();
  loadCitySwitcher();
  setupAdminPush();
  clearAppBadge();
  // Charge la grille tarifaire en tâche de fond dès la connexion — sans ça,
  // prCalcBase() (aperçu de prix dans Nouvelle réservation/Prolonger/Devis)
  // ne connaissait la vraie grille que si l'onglet Tarifs avait déjà été
  // visité cette session, et restait sinon bloqué sur des valeurs figées en
  // dur dans le code. Contredisait littéralement ce que dit l'onglet Tarifs
  // lui-même ("déjà visibles partout" dès l'enregistrement) — audit du
  // 2026-09-16. Fire-and-forget : le pire cas (fetch pas encore fini au tout
  // premier aperçu de prix affiché) retombe sur ces mêmes valeurs par défaut,
  // sans jamais bloquer ni faire planter l'écran.
  ensurePricingConfigLoaded();
  if(!window._alertsInterval) window._alertsInterval = setInterval(loadAlerts, 45000);
  // Le rafraîchissement automatique de l'onglet affiché est passé à 1h
  // (au lieu de 18s, puis 2h) — retour terrain (2026-07-31) : rechargeait
  // la page en cours de lecture bien trop souvent. Un bouton "🔄 Actualiser"
  // permanent (voir #a-refresh-btn ci-dessus) couvre le besoin de rafraîchir
  // à la demande ; les badges de notification (_alertsInterval, 45s) restent
  // inchangés — eux ne redessinent jamais le contenu affiché, juste les
  // compteurs. Remonté à 1h (2026-08-03) : sur l'onglet Accueil, les gros
  // chiffres (ex. "Incidents ouverts") pouvaient rester visiblement faux
  // pendant 2h alors que le badge correspondant était déjà à jour depuis 45s.
  if(!window._autoRefreshInterval) window._autoRefreshInterval = setInterval(autoRefreshTick, 60*60*1000);
}
async function adminLogin(){
  const pwd = document.getElementById('a-pwd').value.trim();
  const errEl = document.getElementById('a-login-err');
  const btn = document.getElementById('a-login-btn');
  errEl.style.display='none';
  if(!pwd) return;
  if(btn && btn.disabled) return;
  if(btn){ btn.disabled = true; btn.textContent = 'Connexion…'; }
  try{
    const r = await fetch(API('admin-login'), {method:'POST', headers:{'Content-Type':'application/json','x-admin-token':pwd}, body:'{}'});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    onAdminLoginSuccess(pwd, d.role, d.nom);
    maybeOfferAdminFaceId();
  }catch(e){
    errEl.textContent = e.message;
    errEl.style.display='block';
    if(btn){ btn.disabled = false; btn.textContent = 'Se connecter →'; }
  }
}

// ── Face ID / empreinte (WebAuthn) ────────────────────────────────────────────
function bufToBase64url(buf){
  const bytes = new Uint8Array(buf);
  let str = '';
  for(const b of bytes) str += String.fromCharCode(b);
  return btoa(str).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
function base64urlToBuf(b64url){
  const pad = '='.repeat((4 - b64url.length % 4) % 4);
  const base64 = (b64url + pad).replace(/-/g,'+').replace(/_/g,'/');
  const raw = atob(base64);
  const buf = new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++) buf[i] = raw.charCodeAt(i);
  return buf.buffer;
}
async function hasPlatformAuthenticator(){
  if(!window.PublicKeyCredential || !PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable) return false;
  try{ return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(); }catch(e){ return false; }
}
async function initAdminWebauthnLoginButton(){
  if(!(await hasPlatformAuthenticator())) return;
  document.getElementById('a-webauthn-login-btn')?.classList.remove('hidden');
  // Comme une app bancaire : Face ID se déclenche tout seul à l'ouverture si
  // déjà activé sur cet appareil, pas besoin de taper sur le bouton.
  if(localStorage.getItem('a_faceid')==='actif') loginWithAdminFaceId(true);
}
async function maybeOfferAdminFaceId(){
  if(localStorage.getItem('a_faceid')) return; // déjà activé ou refusé sur cet appareil
  // Réservé au rôle administrateur pour le moment : les empreintes Face ID
  // ne sont pas encore liées à un compte précis côté serveur, donc n'importe
  // qui l'activant obtiendrait l'accès complet à la prochaine connexion.
  if(ROLE !== 'administrateur') return;
  if(await hasPlatformAuthenticator()) document.getElementById('a-faceid-offer')?.classList.remove('hidden');
}
function dismissAdminFaceIdOffer(){
  localStorage.setItem('a_faceid', 'refuse');
  document.getElementById('a-faceid-offer')?.classList.add('hidden');
}
async function setupAdminFaceId(){
  const errEl = document.getElementById('a-faceid-err');
  const btn = document.getElementById('a-faceid-setup-btn');
  errEl.style.display = 'none';
  if(btn){ btn.disabled = true; btn.textContent = 'Activation…'; }
  try{
    const optRes = await fetch(API('admin-webauthn-register-options'), {method:'POST', headers:authHeaders(), body:'{}'});
    const options = await optRes.json();
    if(!optRes.ok) throw new Error(options.error||'Erreur');

    const publicKey = {
      ...options,
      challenge: base64urlToBuf(options.challenge),
      user: { ...options.user, id: base64urlToBuf(options.user.id) },
      excludeCredentials: (options.excludeCredentials||[]).map(c => ({...c, id: base64urlToBuf(c.id)})),
    };
    const cred = await navigator.credentials.create({ publicKey });
    const response = {
      id: cred.id, rawId: bufToBase64url(cred.rawId), type: cred.type,
      response: {
        clientDataJSON: bufToBase64url(cred.response.clientDataJSON),
        attestationObject: bufToBase64url(cred.response.attestationObject),
        transports: cred.response.getTransports ? cred.response.getTransports() : undefined,
      },
      clientExtensionResults: cred.getClientExtensionResults ? cred.getClientExtensionResults() : {},
    };

    const verRes = await fetch(API('admin-webauthn-register-verify'), {method:'POST', headers:authHeaders(), body: JSON.stringify({ response })});
    const verData = await verRes.json();
    if(!verRes.ok) throw new Error(verData.error||'Erreur');

    localStorage.setItem('a_faceid', 'actif');
    document.getElementById('a-faceid-offer').innerHTML = '<p class="sub">✅ Face ID / empreinte activé pour cet appareil.</p>';
  }catch(e){
    errEl.textContent = "Impossible d'activer — réessaie plus tard";
    errEl.style.display = 'block';
    if(btn){ btn.disabled = false; btn.textContent = 'Activer'; }
  }
}
async function loginWithAdminFaceId(auto){
  const errEl = document.getElementById('a-webauthn-login-err');
  const btn = document.getElementById('a-webauthn-login-btn');
  errEl.style.display = 'none';
  if(btn){ btn.disabled = true; btn.textContent = 'Connexion…'; }
  try{
    const optRes = await fetch(API('admin-webauthn-login-options'), {method:'POST', headers:{'Content-Type':'application/json'}, body:'{}'});
    const options = await optRes.json();
    if(!optRes.ok) throw new Error(options.error||'Erreur');

    const publicKey = {
      ...options,
      challenge: base64urlToBuf(options.challenge),
      allowCredentials: (options.allowCredentials||[]).map(c => ({...c, id: base64urlToBuf(c.id)})),
    };
    const assertion = await navigator.credentials.get({ publicKey });
    const response = {
      id: assertion.id, rawId: bufToBase64url(assertion.rawId), type: assertion.type,
      response: {
        clientDataJSON: bufToBase64url(assertion.response.clientDataJSON),
        authenticatorData: bufToBase64url(assertion.response.authenticatorData),
        signature: bufToBase64url(assertion.response.signature),
        userHandle: assertion.response.userHandle ? bufToBase64url(assertion.response.userHandle) : undefined,
      },
      clientExtensionResults: assertion.getClientExtensionResults ? assertion.getClientExtensionResults() : {},
    };

    const verRes = await fetch(API('admin-webauthn-login-verify'), {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ response })});
    const d = await verRes.json();
    if(!verRes.ok) throw new Error(d.error||'Connexion refusée.');

    // La biométrie ne redonne toujours que le mot de passe historique (voir
    // admin-webauthn-login-verify.js) — pas encore de Face ID par membre de
    // l'équipe, donc toujours le rôle "administrateur" ici.
    onAdminLoginSuccess(d.token, 'administrateur', '');
    maybeOfferAdminFaceId();
  }catch(e){
    // Déclenchement automatique à l'ouverture : un échec/annulation ne doit
    // pas afficher une erreur sans qu'un tap explicite ait eu lieu — l'écran
    // de connexion normal reste simplement affiché, prêt à réessayer.
    if(!auto){
      errEl.textContent = e.message || 'Connexion refusée.';
      errEl.style.display = 'block';
    }
  }finally{
    if(btn){ btn.disabled = false; btn.textContent = '🔓 Face ID / empreinte'; }
  }
}
document.getElementById('a-pwd').addEventListener('keydown', e=>{ if(e.key==='Enter') adminLogin(); });

function euros(cents){ return ((cents||0)/100).toFixed(2).replace('.',',') + ' €'; }
// Séparateur de milliers (128000 -> "128 000 €") — sans ça un gros total
// (CA cumulé depuis le début, CA sur 30 jours...) se lit chiffre par
// chiffre au lieu d'un coup d'œil.
function eurosMilliers(n){ return Math.round(n||0).toLocaleString('fr-FR') + ' €'; }
function addDay(isoDate){
  if(!isoDate) return isoDate;
  const d = new Date(isoDate+'T00:00:00Z');
  d.setUTCDate(d.getUTCDate()+1);
  return d.toISOString().slice(0,10);
}
function frDate(iso){
  if(!iso) return '—';
  const d = new Date(iso+'T00:00:00');
  if(isNaN(d)) return iso;
  return d.toLocaleDateString('fr-FR', {day:'numeric', month:'long', year:'numeric'});
}
// Même chose avec le jour de la semaine devant (ex. "jeudi 13 août 2026") —
// utilisée pour les en-têtes de regroupement par date des missions
// (Livraisons), pour repérer d'un coup d'œil lundi/mardi/etc. sans avoir à
// ouvrir un calendrier à côté (demande d'Aly, 2026-08-10).
function frDateAvecJour(iso){
  if(!iso) return '—';
  const d = new Date(iso+'T00:00:00');
  if(isNaN(d)) return iso;
  return d.toLocaleDateString('fr-FR', {weekday:'long', day:'numeric', month:'long', year:'numeric'});
}
// Format compact jj/mm/aa — pour les colonnes de tableau où frDate() (ex.
// "5 août 2026") prend trop de largeur et force les lignes à passer sur
// plusieurs lignes.
function frDateCourt(iso){
  if(!iso) return '—';
  const d = new Date(iso+'T00:00:00');
  if(isNaN(d)) return iso;
  return d.toLocaleDateString('fr-FR', {day:'2-digit', month:'2-digit', year:'2-digit'});
}
function frDateHeure(iso){
  if(!iso) return '—';
  const d = new Date(iso);
  if(isNaN(d)) return iso;
  return d.toLocaleDateString('fr-FR', {day:'numeric', month:'short', hour:'2-digit', minute:'2-digit'});
}
function loading(){ return '<div class="spinner-wrap"><div class="spinner"></div></div>'; }
function escHtml(s){
  return String(s==null?'':s)
    .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}
// Échappe une valeur pour injection dans du HTML (attribut ou texte).
// JSON.stringify gère déjà les antislashes avant d'arriver ici.
function escAttr(s){ return escHtml(String(s==null?'':s)); }
function safeHref(url) {
  if (!url) return '#';
  const u = String(url).trim();
  if (/^https?:\/\//i.test(u) || /^tel:/i.test(u) || /^mailto:/i.test(u)) return escHtml(u);
  return '#';
}
// Date du jour en heure de Paris (pas UTC) — Intl.DateTimeFormat gère tout
// seul l'heure d'été/hiver. Sans ça, entre minuit et 1h-2h du matin heure de
// Paris, "aujourd'hui" calculé en UTC renvoyait encore la veille (missions du
// jour manquantes, statistiques "aujourd'hui" faussées, etc.).
function todayParisStr(){
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
// Jour de la semaine à Paris (0=dimanche .. 6=samedi), sans jamais repasser par
// l'heure locale du navigateur — construit sur la date-calendrier de
// todayParisStr() (minuit UTC de ce jour-là) puis lu avec getUTCDay().
function parisWeekday(){
  return new Date(todayParisStr() + 'T00:00:00Z').getUTCDay();
}
// Heure de Paris (h/m) — même logique que _parisNow() du site (index.html),
// nécessaire pour calculer le créneau d'une réservation Express créée à la
// main (voir nrToggleExpress ci-dessous).
function parisNowHM(){
  const p={};
  new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris',hour:'2-digit',minute:'2-digit',hour12:false})
    .formatToParts(new Date()).forEach(({type,value})=>{p[type]=value;});
  return {h:+p.hour, m:+p.minute};
}
// Créneau Express = heure de la commande + 2h (livraison "sous 2h"), même
// calcul que sur le site (index.html _expressCreneauStr) — sinon une
// réservation Express prise par téléphone à 16h partait encore avec un
// créneau vide (ni "8h-12h" ni l'heure réelle), aussi bien pour le client
// que pour le transporteur qui reçoit la mission.
// Toujours arrondi à l'heure pile (demande d'Aly, 2026-08-17, même correctif
// que _expressCreneauStr côté site) — "00h" pour minuit plutôt que "0h".
function nrExpressCreneauStr(sep){
  const {h}=parisNowHM();
  const fmt=hh=>(hh===0?'00':hh)+'h';
  let h2=h+2; if(h2>=24)h2-=24;
  return fmt(h)+sep+fmt(h2);
}

// wa.me exige un numéro international sans "0" ni "+". Depuis le
// sélecteur d'indicatif pays du site public (2026-08-03), un numéro client
// stocké commence par "+" et porte déjà le vrai indicatif (ex.
// "+447823558309") — on ne devine plus rien, on retire juste le "+". Les
// anciennes réservations (avant ce correctif, jamais de "+") retombent sur
// l'ancienne supposition française, seul comportement possible sans
// indicatif connu.
function waNumber(tel){
  const t = String(tel||'').trim();
  if(!t) return '';
  if(t.startsWith('+')) return t.slice(1).replace(/\D/g,'');
  const digits = t.replace(/\D/g,'');
  return digits.startsWith('0') ? '33'+digits.slice(1) : digits;
}
// Icônes vectorielles — remplacent les emoji décoratifs sur l'écran Missions
// (toolbar, filtres, badges, bandeau d'alertes) et les boutons de contact,
// même esprit que BOARD_IC_* plus bas (chantier UX admin, vectoriser les
// emoji sans rien changer au fonctionnement).
const IC_PHONE   = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92Z"/></svg>';
const IC_CHAT    = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z"/></svg>';
const IC_SEARCH  = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>';
const IC_CAL     = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0;opacity:.8"><rect x="3.5" y="4.5" width="17" height="16" rx="2"/><path d="M3.5 9.5h17M8 3v3M16 3v3"/></svg>';
const IC_WARN    = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>';
const IC_SIREN   = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><circle cx="12" cy="12" r="9.5"/><line x1="12" y1="8" x2="12" y2="13"/><line x1="12" y1="16.5" x2="12.01" y2="16.5"/></svg>';
const IC_LIST    = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>';
const IC_BOARD   = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><rect x="3" y="4" width="7.5" height="16" rx="1.5"/><rect x="13.5" y="4" width="7.5" height="10" rx="1.5"/></svg>';
const IC_PLUS    = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" style="vertical-align:-2px;flex-shrink:0"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>';
const IC_BOX     = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="M3.3 7 12 12l8.7-5"/><path d="M12 22V12"/></svg>';
const IC_CYCLE   = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg>';
const IC_SWAP    = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>';
const IC_BAG     = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>';
const IC_BELL    = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>';
const IC_ZAP     = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>';
const IC_WINDOW  = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0;opacity:.8"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="12" y1="3" x2="12" y2="21"/></svg>';
const IC_TAG     = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0;opacity:.8"><path d="M20.59 13.41 11 3.83A2 2 0 0 0 9.59 3.24L4 3a1 1 0 0 0-1 1l.24 5.59a2 2 0 0 0 .59 1.41l9.58 9.58a2 2 0 0 0 2.83 0l4.35-4.35a2 2 0 0 0 0-2.82Z"/><circle cx="8" cy="8.5" r="1.5" fill="currentColor" stroke="none"/></svg>';
const IC_CHECK   = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0;opacity:.9"><circle cx="12" cy="12" r="9.5"/><polyline points="8 12.5 10.8 15.3 16 9.5"/></svg>';
const IC_PIN     = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0;opacity:.8"><path d="M21 10c0 7-9 13-9 13S3 17 3 10a9 9 0 0 1 18 0Z"/><circle cx="12" cy="10" r="3"/></svg>';
const IC_FLOOR   = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0;opacity:.8"><path d="M3 21h18M5 21V7l8-4v18M13 21V9l6 3v9"/></svg>';
const IC_ELEVATOR = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0;opacity:.8"><rect x="5" y="2" width="14" height="20" rx="2"/><polyline points="10 8 12 6 14 8"/><polyline points="10 16 12 18 14 16"/></svg>';
const IC_ROUTE   = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0;opacity:.8"><circle cx="6" cy="19" r="2"/><circle cx="18" cy="5" r="2"/><path d="M8.5 19H15a4 4 0 0 0 4-4v-.5a2.5 2.5 0 0 0-2.5-2.5H9.5A2.5 2.5 0 0 1 7 9.5V9a4 4 0 0 1 4-4h4.5"/></svg>';
const IC_CLOCK   = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0;opacity:.8"><circle cx="12" cy="12" r="9.5"/><polyline points="12 7 12 12 15.5 14"/></svg>';
const IC_TOOL    = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76Z"/></svg>';
const IC_SLIDERS = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/></svg>';
const IC_RECEIPT = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><path d="M4 2h16v20l-3-2-3 2-3-2-3 2-3-2-1 1V2Z"/><line x1="8" y1="7" x2="16" y2="7"/><line x1="8" y1="11" x2="16" y2="11"/></svg>';
const IC_EURO    = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><path d="M19 5a8.5 8.5 0 1 0 0 14"/><line x1="4" y1="10" x2="15" y2="10"/><line x1="4" y1="14" x2="13" y2="14"/></svg>';
const IC_OFFICE  = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0;opacity:.85"><rect x="4" y="2" width="16" height="20" rx="1"/><line x1="9" y1="22" x2="9" y2="18"/><line x1="15" y1="22" x2="15" y2="18"/><line x1="4" y1="9" x2="20" y2="9"/><line x1="4" y1="14" x2="20" y2="14"/></svg>';
const IC_CAMERA  = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2Z"/><circle cx="12" cy="13" r="4"/></svg>';
const IC_MEGAPHONE = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>';
const IC_DOWNLOAD = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>';
const IC_TRASH   = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>';
const IC_EDIT    = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5Z"/></svg>';
const IC_MAIL    = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 6-10 7L2 6"/></svg>';
const IC_DOC     = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2Z"/><polyline points="14 2 14 8 20 8"/></svg>';
const IC_TRUCK   = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0;opacity:.8"><rect x="1" y="6" width="14" height="11" rx="1"/><path d="M15 9h4l3 3v5h-7z"/><circle cx="6" cy="19" r="2"/><circle cx="17.5" cy="19" r="2"/></svg>';
const IC_LIVE    = '<svg width="9" height="9" viewBox="0 0 24 24" style="vertical-align:1px;flex-shrink:0" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="var(--red)"/></svg>';
const IC_EYE     = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8Z"/><circle cx="12" cy="12" r="3"/></svg>';
const IC_PLAY    = '<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" stroke="none" style="vertical-align:-1px;flex-shrink:0"><polygon points="6 3 20 12 6 21 6 3"/></svg>';
const IC_PAUSE   = '<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" stroke="none" style="vertical-align:-1px;flex-shrink:0"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>';
const IC_ARCHIVE = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><rect x="2" y="4" width="20" height="5" rx="1"/><path d="M4 9v9a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9"/><line x1="10" y1="13" x2="14" y2="13"/></svg>';
const IC_SHIELD  = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/></svg>';
const IC_HANDSHAKE = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>';
const IC_HOME    = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0;opacity:.85"><path d="M4 11.5 12 4l8 7.5"/><path d="M6 10v9.5a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V10"/></svg>';
const IC_STAR    = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>';
const IC_COPY    = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
const IC_CARD    = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><rect x="1" y="4" width="22" height="16" rx="2"/><line x1="1" y1="10" x2="23" y2="10"/></svg>';
const IC_FLASK   = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><path d="M9 2v6.5L4 18a2 2 0 0 0 1.8 3h12.4a2 2 0 0 0 1.8-3l-5-9.5V2"/><line x1="8" y1="2" x2="16" y2="2"/><line x1="7" y1="14" x2="17" y2="14"/></svg>';
const IC_GLOBE   = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0;opacity:.8"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 0 20 15.3 15.3 0 0 1 0-20Z"/></svg>';
const IC_CHART   = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>';
const IC_TROPHY  = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4Z"/><path d="M17 5h3a2 2 0 0 1-2 4h-1M7 5H4a2 2 0 0 0 2 4h1"/></svg>';
const IC_LINK    = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0;opacity:.8"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>';
const IC_BLOCK   = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-1px;flex-shrink:0"><circle cx="12" cy="12" r="9.5"/><line x1="5.5" y1="5.5" x2="18.5" y2="18.5"/></svg>';
const IC_GEAR    = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/></svg>';
const IC_HAND    = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><path d="M18 11V6a2 2 0 0 0-4 0v5"/><path d="M14 10V4a2 2 0 0 0-4 0v6"/><path d="M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M6 14v-2a2 2 0 0 0-4 0v3a8 8 0 0 0 8 8h1a8 8 0 0 0 8-8v-3"/></svg>';
const IC_UNLOCK  = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg>';
const IC_ROBOT   = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-3px;flex-shrink:0"><rect x="3" y="9" width="18" height="12" rx="2"/><circle cx="8.5" cy="15" r="1.5" fill="currentColor" stroke="none"/><circle cx="15.5" cy="15" r="1.5" fill="currentColor" stroke="none"/><path d="M12 9V5"/><circle cx="12" cy="3.5" r="1.5"/></svg>';
const IC_TOOLBOX = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><rect x="2" y="7" width="20" height="13" rx="2"/><path d="M17 7V5a2 2 0 0 0-2-2h-6a2 2 0 0 0-2 2v2"/><line x1="2" y1="13" x2="22" y2="13"/><line x1="10" y1="13" x2="14" y2="13"/></svg>';
// Grandes icônes des 6 cartes chiffres de l'accueil (.stat-tile .ic, 20px) et
// leur filigrane décoratif (.stat-tile .deco, 44px) — mêmes tracés que les
// IC_* ci-dessus, juste agrandis, pour remplacer les emoji de ces tuiles.
const IC_EURO_LG    = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M19 5a8.5 8.5 0 1 0 0 14"/><line x1="4" y1="10" x2="15" y2="10"/><line x1="4" y1="14" x2="13" y2="14"/></svg>';
const IC_EURO_DECO   = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" style="width:1em;height:1em;display:block"><path d="M19 5a8.5 8.5 0 1 0 0 14"/><line x1="4" y1="10" x2="15" y2="10"/><line x1="4" y1="14" x2="13" y2="14"/></svg>';
const IC_RECEIPT_LG  = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 2h16v20l-3-2-3 2-3-2-3 2-3-2-1 1V2Z"/><line x1="8" y1="7" x2="16" y2="7"/><line x1="8" y1="11" x2="16" y2="11"/></svg>';
const IC_CART_LG     = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>';
const IC_CHART_LG    = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>';
const IC_CHART_DECO  = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" style="width:1em;height:1em;display:block"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>';
const IC_WARN_LG     = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>';
// Ampoule des encarts "affect-hint" (conseils/astuces) — une seule icône
// réutilisée partout où un emoji 💡 servait avant.
const IC_IDEA = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/></svg>';

// Boutons Appeler/WhatsApp réutilisés partout où un numéro client est affiché
// côté admin (Réservations, Livraisons, Clients) — jusqu'ici seul le
// transporteur avait ces raccourcis, l'admin devait recopier le numéro à la
// main pour joindre un client.
function contactButtonsHtml(tel){
  if(!tel) return '';
  const w = waNumber(tel);
  return `<a class="btn btn-grey" style="text-decoration:none" href="tel:${encodeURIComponent(tel)}" title="Appeler" aria-label="Appeler">${IC_PHONE}</a>`
    + (w ? `<a class="btn btn-grey" style="text-decoration:none" href="https://wa.me/${w}" target="_blank" rel="noopener" title="WhatsApp" aria-label="WhatsApp">${IC_CHAT}</a>` : '');
}
// Génère et télécharge un CSV côté navigateur (aucun appel serveur) à partir
// d'un tableau d'objets déjà en cache — évite d'ajouter un endpoint juste
// pour une extraction ponctuelle vers Excel/compta.
function downloadCsv(filename, rows, columns){
  const esc = v => {
    const s = v==null ? '' : String(v);
    return /[",\n;]/.test(s) ? '"'+s.replace(/"/g,'""')+'"' : s;
  };
  const header = columns.map(c=>c.label).join(';');
  const lines = rows.map(r => columns.map(c=>esc(typeof c.value==='function'?c.value(r):r[c.value])).join(';'));
  const csv = '﻿'+[header, ...lines].join('\n');
  const blob = new Blob([csv], {type:'text/csv;charset=utf-8'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}

// Export comptable (Module 8) — CA net par réservation sur une période
// choisie, pour l'expert-comptable. Calcul fait côté serveur
// (api/admin-dashboard.js, action 'export_comptable') pour rester cohérent
// avec ce que le dashboard affiche déjà (mêmes statuts pris en compte).
// Anticipation de la demande (Module 8) — une barre par semaine à venir,
// hauteur = taux d'occupation prévu, couleur selon le niveau (vert/ambre/
// rouge, mêmes seuils que le reste de l'app). Permet de voir d'un coup
// d'œil "dans 3 semaines je suis presque complet" plutôt que de découvrir
// une rupture de stock le jour même.
function previsionsHtml(semaines){
  if(!semaines || !semaines.length) return '';
  const bars = semaines.map(s => {
    const occ = s.flotte_totale > 0 ? Math.max(0, Math.min(1, 1 - (s.dispo / s.flotte_totale))) : 0;
    const pct = Math.round(occ*100);
    const color = occ >= 0.9 ? 'var(--red)' : occ >= 0.7 ? 'var(--amber)' : 'var(--green)';
    const d = new Date(s.semaine_debut+'T00:00:00');
    const lbl = isNaN(d) ? s.semaine_debut : d.toLocaleDateString('fr-FR', {day:'numeric', month:'short'});
    return `<div class="previsions-bar" title="${pct}% occupé, semaine du ${escHtml(lbl)}">
      <div class="previsions-bar-track"><div class="previsions-bar-fill" style="height:${Math.max(4,pct)}%;background:${color}"></div></div>
      <div class="previsions-bar-lbl">${escHtml(lbl)}</div>
    </div>`;
  }).join('');
  return `<div class="card">
    <div class="section-title" style="margin-top:0"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg> Occupation prévue (8 prochaines semaines)</div>
    <div class="previsions-row">${bars}</div>
  </div>`;
}
async function loadPrevisions(){
  const zone = document.getElementById('previsions-zone');
  if(!zone) return;
  try{
    const r = await fetch(API('admin-dashboard'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'previsions'})});
    const d = await r.json();
    if(r.ok) zone.innerHTML = previsionsHtml(d.semaines);
  }catch(e){}
}
function openExportComptable(){
  closeModal();
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'modal-overlay-el';
  const today = todayParisStr();
  const debutMois = today.slice(0,8) + '01';
  overlay.innerHTML = `<div class="modal-box" style="max-width:420px">
    <h2><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-3px;flex-shrink:0"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg> Export comptable</h2>
    <label>Du</label>
    <input type="date" id="ec-debut" value="${debutMois}">
    <label>Au</label>
    <input type="date" id="ec-fin" value="${today}">
    <div class="err" id="ec-err"></div>
    <div class="modal-actions">
      <button class="btn btn-grey" onclick="closeModal()">Annuler</button>
      <button class="btn btn-blue" id="ec-btn" onclick="lancerExportComptable()">Télécharger le CSV</button>
    </div>
  </div>`;
  document.body.appendChild(overlay);
}
async function lancerExportComptable(){
  const dateDebut = document.getElementById('ec-debut').value;
  const dateFin = document.getElementById('ec-fin').value;
  const errEl = document.getElementById('ec-err');
  const btn = document.getElementById('ec-btn');
  errEl.style.display = 'none';
  if(!dateDebut || !dateFin || dateDebut > dateFin){
    errEl.textContent = 'Période invalide.'; errEl.style.display = 'block'; return;
  }
  btn.disabled = true;
  try{
    const r = await fetch(API('admin-dashboard'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'export_comptable', date_debut:dateDebut, date_fin:dateFin})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    if(!d.lignes.length){
      errEl.textContent = 'Aucune réservation confirmée sur cette période.'; errEl.style.display = 'block'; return;
    }
    const lignes = d.lignes.concat([{ref:'', date:'', client:'TOTAL', montant_ttc_euros:d.totaux.montant_ttc_euros, rembourse_euros:d.totaux.rembourse_euros, commission_partenaire_euros:d.totaux.commission_partenaire_euros, net_euros:d.totaux.net_euros}]);
    downloadCsv(`export-comptable_${dateDebut}_${dateFin}.csv`, lignes, [
      {label:'Référence', value:'ref'},
      {label:'Date', value:'date'},
      {label:'Client', value:'client'},
      {label:'Montant TTC (€)', value:'montant_ttc_euros'},
      {label:'Remboursé (€)', value:'rembourse_euros'},
      {label:'Commission partenaire (€)', value:'commission_partenaire_euros'},
      {label:'Net (€)', value:'net_euros'},
    ]);
    closeModal();
    showToast('Export téléchargé', 'success');
  }catch(e){
    errEl.textContent = e.message; errEl.style.display = 'block';
  }finally{
    btn.disabled = false;
  }
}

// ── Modales maison (remplacent confirm()/prompt()/alert() du navigateur) ─────
function closeModal(){
  const o = document.getElementById('modal-overlay-el');
  if(o) o.remove();
}

function confirmAction(message, onYes, opts={}){
  closeModal();
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'modal-overlay-el';
  overlay.innerHTML = `
    <div class="modal-box">
      <p class="modal-msg">${escHtml(message)}</p>
      <div class="modal-actions">
        <button class="btn btn-grey">Annuler</button>
        <button class="btn ${opts.danger?'btn-red':'btn-blue'}">${escHtml(opts.yesLabel||'Confirmer')}</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const cancel = () => { document.removeEventListener('keydown', onKey); closeModal(); if(opts.onCancel) opts.onCancel(); };
  const confirm = () => { document.removeEventListener('keydown', onKey); closeModal(); onYes(); };
  overlay.addEventListener('click', e => { if(e.target===overlay) cancel(); });
  const [cancelBtn, yesBtn] = overlay.querySelectorAll('.btn');
  cancelBtn.onclick = cancel;
  yesBtn.onclick = confirm;
  // Entrée = confirmer, Échap = annuler — ces fenêtres apparaissent des
  // dizaines de fois par jour (confirmAction est appelée à ~29 endroits du
  // fichier) ; sans ça il faut systématiquement attraper la souris/le doigt.
  function onKey(e){
    if(e.key==='Enter'){ e.preventDefault(); confirm(); }
    else if(e.key==='Escape'){ e.preventDefault(); cancel(); }
  }
  document.addEventListener('keydown', onKey);
}

function promptAction({title, label, value='', placeholder='', type='text'}, onSubmit){
  closeModal();
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'modal-overlay-el';
  overlay.innerHTML = `
    <div class="modal-box">
      ${title?`<h2>${escHtml(title)}</h2>`:''}
      ${label?`<label>${escHtml(label)}</label>`:''}
      <input type="${type==='number'?'text':type}" inputmode="${type==='number'?'decimal':'text'}" id="modal-input-el" value="${escHtml(value)}" placeholder="${escHtml(placeholder)}"/>
      <div class="modal-actions">
        <button class="btn btn-grey">Annuler</button>
        <button class="btn btn-blue">Valider</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const input = overlay.querySelector('#modal-input-el');
  const [cancelBtn, okBtn] = overlay.querySelectorAll('.btn');
  input.focus(); input.select();
  const submit = () => { const v = input.value.trim(); closeModal(); onSubmit(v); };
  cancelBtn.onclick = closeModal;
  okBtn.onclick = submit;
  input.addEventListener('keydown', e => { if(e.key==='Enter') submit(); });
}

function showInfo(title, message, onClose){
  closeModal();
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'modal-overlay-el';
  overlay.innerHTML = `
    <div class="modal-box">
      <h2>${escHtml(title)}</h2>
      <p class="modal-msg" style="white-space:pre-line;margin-top:10px">${escHtml(message)}</p>
      <div class="modal-actions"><button class="btn btn-blue">C'est noté</button></div>
    </div>`;
  document.body.appendChild(overlay);
  overlay.querySelector('.btn').onclick = () => { closeModal(); if(onClose) onClose(); };
}

function showToast(message, type='info'){
  let wrap = document.getElementById('toast-wrap-el');
  if(!wrap){
    wrap = document.createElement('div');
    wrap.id = 'toast-wrap-el';
    wrap.className = 'toast-wrap';
    document.body.appendChild(wrap);
  }
  const toast = document.createElement('div');
  toast.className = 'toast' + (type!=='info' ? ' toast-'+type : '');
  toast.textContent = message;
  wrap.appendChild(toast);
  requestAnimationFrame(() => toast.classList.add('show'));
  setTimeout(() => { toast.classList.remove('show'); setTimeout(() => toast.remove(), 300); }, 3800);
}

const RESA_LABEL = {en_attente:'En attente', confirmee:'Confirmée', annulee:'Annulée', terminee:'Terminée', remboursee:'Remboursée'};
const STATUT_COMMANDE_LABEL = {
  paiement_en_attente:'Paiement en attente', confirmee:'Confirmée', a_preparer:'À préparer',
  en_livraison:'En livraison', installee:'Installée', en_location:'En location',
  a_recuperer:'À récupérer', terminee:'Terminée', annulee:'Annulée', remboursee:'Remboursée', incident:'Incident',
};
const STATUT_COMMANDE_CSS = {
  paiement_en_attente:'en_attente', confirmee:'confirmee', a_preparer:'a_faire',
  en_livraison:'en_route', installee:'confirmee', en_location:'en_location',
  a_recuperer:'a_faire', terminee:'terminee', annulee:'annulee', remboursee:'annulee', incident:'probleme',
};
const LIV_LABEL  = {a_faire:'Nouvelle', acceptee:'Acceptée', en_route:'En route', refusee:'Refusée', arrivee:'Sur place', fait:'Terminée', probleme:'Problème', annule:'Annulée'};
// Badge type de mission — bien plus visible qu'un simple emoji dans le titre
// (confondu entre livraison et récupération sinon, notamment sur deux missions
// de la même réservation qui n'ont que la date pour les distinguer).
const TYPE_BADGE = {
  livraison:    `<span class="chip type-livraison">${IC_BOX} Livraison</span>`,
  recuperation: `<span class="chip type-recuperation">${IC_CYCLE} Récupération</span>`,
  changement:   `<span class="chip type-changement">${IC_SWAP} Remplacement</span>`,
  autre:        `<span class="chip type-changement">${IC_BAG} Mission libre</span>`,
};
function missionTypeBadge(type){
  return TYPE_BADGE[type] || TYPE_BADGE.recuperation;
}
// Dérive une seule fois les infos calculées d'une mission (nom/adresse
// affichés, verrous, libellés de montant…) — partagé par la carte
// (mobile/tablette) et la ligne de tableau (grand écran) pour ne pas
// recalculer/dupliquer la même logique 2 fois.
function missionRowData(m){
  const res = m.reservation || {};
  const isAutre = m.type === 'autre';
  const mediaBtns = [];
  if(m.photo_depart_path) mediaBtns.push(`<button onclick="viewMedia(${m.id},'photo_depart')">📷 Voir — Départ</button>`);
  if(m.photo_installation_path) mediaBtns.push(`<button onclick="viewMedia(${m.id},'photo_installation')">📷 Voir — Installation</button>`);
  if(m.photo_retour_path) mediaBtns.push(`<button onclick="viewMedia(${m.id},'photo_retour')">📷 Voir — Retour</button>`);
  if(m.photo_absence_path) mediaBtns.push(`<button onclick="viewMedia(${m.id},'photo_absence')">📵 Voir — Preuve passage</button>`);
  const todayStr = todayParisStr();
  return {
    res, isAutre,
    displayName: isAutre ? (m.titre || 'Mission libre') : ((res.prenom||'')+' '+(res.nom||'')),
    displayAddr: isAutre ? (m.adresse_libre || '—') : (res.adresse||'—'),
    mediaBtns,
    enRoute: !!(m.transporteur && ['acceptee','en_route','arrivee'].includes(m.statut)),
    nonAssignee: m.statut==='a_faire' && !m.transporteur,
    reassignLocked: ['fait','annule'].includes(m.statut),
    isOverdueMission: m.date_prevue < todayStr && !['fait','annule'].includes(m.statut),
    montantLabel: isAutre ? ' (tarif fixé)' : (m.montant_manuel ? ' (tarif fixé manuellement)' : ((res.hors_zone ? ' (barème hors zone)' : '') + ((m.type==='livraison' && res.express) ? ' + 30€ express' : ''))),
    montantEstime: m.statut !== 'fait' && !m.montant_manuel && !isAutre,
  };
}
function missionTransporteurSelectHtml(m, d){
  const options = ['<option value="">Non assigné</option>'].concat(
    TRANSPORTEURS_CACHE.map(t => `<option value="${t.id}" ${m.transporteur&&m.transporteur.id===t.id?'selected':''}>${escHtml(t.nom)}</option>`)
  ).join('');
  return `<select onchange="assignTransporteur(${m.id}, this.value, this)" ${d.reassignLocked?'disabled title="Mission terminée/annulée : transporteur figé (paiement déjà rattaché)"':''} style="${d.nonAssignee?'border-color:var(--red);border-width:1.5px':''}">${options}</select>`;
}
function missionMoreActionsHtml(m, d, compact){
  return `<details class="more-actions${compact?' compact':''}"${compact?'':' style="margin-left:auto"'}>
          <summary title="Plus d'actions">⋯</summary>
          <div class="more-actions-menu">
            ${!d.reassignLocked?`<button onclick="openEditMissionModal(${m.id})">${IC_EDIT} Modifier</button>`:''}
            ${(!d.isAutre && !d.reassignLocked)?`<button onclick="openChangeAppareilModal(${m.id})">🔄 Changer le climatiseur</button>`:''}
            ${(!d.isAutre && !d.reassignLocked)?`<button onclick="fixerTarifTransporteur(${m.id},${m.montant_du_cents||0})">💰 Fixer le tarif transporteur</button>`:''}
            ${(!d.isAutre && m.type==='recuperation' && d.res.tel)?`<button onclick="envoyerRappelRecuperation(${d.res.id},${escAttr(JSON.stringify(m.creneau||''))},${escAttr(JSON.stringify(m.date_prevue||''))},this)">📱 Envoyer le rappel de récupération</button>`:''}
            ${(!d.isAutre && !d.reassignLocked && m.type==='recuperation')?`<button onclick="openProlongFromMissionModal(${m.id})">📅 Prolonger la location</button>`:''}
            ${(!d.isAutre && m.type==='livraison' && !m.signature_client_ok)?`<button onclick="openSignatureModal(${m.id})">✍️ Faire signer le contrat</button>`:''}
            ${['acceptee','en_route','arrivee','probleme'].includes(m.statut)?`<button onclick="remettreAFaire(${m.id})">↩️ Remettre en attente d'acceptation</button>`:''}
            ${!d.reassignLocked?`<button onclick="openForceCompleteModal(${m.id})">✅ Forcer terminé</button>`:''}
            ${d.mediaBtns.join('')}
            <button class="danger" onclick="maskLivraison(${m.id})">${IC_TRASH} Supprimer de l'écran</button>
          </div>
        </details>`;
}
// Doit couvrir les mêmes clés que PROBLEME_LABEL (api/transporteur-action.js)
// — sinon un problème signalé s'affiche en code brut ('acces_impossible') au
// lieu d'un libellé lisible sur la carte mission.
const PROBLEME_LABEL = {client_absent:'Client absent', acces_impossible:'Accès impossible', mauvaise_adresse:'Mauvaise adresse', materiel_endommage:'Matériel endommagé', probleme_technique:'Problème technique', refus_client:'Refus client', retard:'Retard important', autre:'Autre problème'};

let CURRENT_TAB = 'accueil';
// Onglets déjà ouverts cette session, avec la date du dernier chargement.
// Deux niveaux de fluidité, combinés dans switchAdminTab ci-dessous :
//  1. En dessous de _TAB_FRESH_MS depuis le dernier chargement : AUCUN appel
//     réseau, l'écran garde tel quel ce qui y était déjà — un aller-retour
//     rapide entre 2 onglets (ex. Réservations → Livraisons → retour sur
//     Réservations quelques secondes après) devient sans le moindre temps de
//     latence. Seuil aligné sur les 45s du polling des alertes (loadAlerts).
//  2. Au-delà (ou 1er passage cette session), la donnée est encore rechargée,
//     mais en silence dès qu'un contenu (même périmé) est déjà affiché — le
//     contenu précédent reste visible pendant qu'une version à jour se
//     charge derrière, jamais de "Chargement…" qui efface tout.
// Retour "encore de la latence" d'Aly, 2026-08-09 (2 passes de correctif).
const _TAB_FRESH_MS = 45000;
const _TAB_LOADED = new Map();
// Mémoire locale (localStorage) du dernier contenu affiché par onglet+ville
// — pour que même le TOUT PREMIER clic sur un onglet, sur une page tout
// juste rechargée (donc absent de _TAB_LOADED), affiche quelque chose
// instantanément au lieu d'un écran vide + roue qui tourne, pendant qu'une
// vraie version à jour se charge en silence derrière. Les données peuvent
// être légèrement périmées le temps du rafraîchissement silencieux (en
// général une fraction de seconde) — jamais plus de 15 minutes, passé ce
// délai on préfère un vrai chargement plutôt qu'un contenu trop vieux.
// Jamais bloquant : une erreur d'écriture (quota localStorage plein,
// navigation privée) ne doit jamais empêcher l'onglet de fonctionner
// normalement.
const _TAB_CACHE_MAX_AGE_MS = 15*60*1000;
function _tabCacheKey(tab){ return 'a_tabcache_'+tab+'_'+(CITY_ID||'all'); }
function _tabCacheGet(tab){
  try{
    const raw = localStorage.getItem(_tabCacheKey(tab));
    if(!raw) return null;
    const {html, at} = JSON.parse(raw);
    if(!html || Date.now()-at > _TAB_CACHE_MAX_AGE_MS) return null;
    return html;
  }catch(e){ return null; }
}
function _tabCacheSet(tab, html){
  try{
    // Ne met jamais en cache un état d'erreur ("Erreur de chargement…",
    // accès refusé) — sinon un souci réseau ponctuel s'afficherait à
    // nouveau au prochain chargement de page, avant même d'avoir réessayé.
    if(!html || /^\s*<p class="empty">(Erreur|Cette page est réservée)/.test(html)) return;
    // Un onglet dont le contenu dépasse ~200 Ko (ex. une très longue liste)
    // n'est pas mis en cache — évite de saturer le quota localStorage
    // (partagé avec le reste du site) pour un gain marginal sur un onglet
    // déjà volumineux à afficher de toute façon.
    if(html.length > 200000) return;
    localStorage.setItem(_tabCacheKey(tab), JSON.stringify({html, at: Date.now()}));
  }catch(e){ /* quota dépassé ou navigation privée — jamais bloquant */ }
}
// Appelé aux mêmes moments que _TAB_LOADED.clear() (changement de ville,
// nouvelle connexion) — sans ça, revenir sur un onglet après un changement
// de contexte afficherait un instant les données de l'ancien contexte.
function _tabCacheClearAll(){
  try{
    Object.keys(localStorage).filter(k=>k.startsWith('a_tabcache_')).forEach(k=>localStorage.removeItem(k));
  }catch(e){}
}
// Un chargeur par onglet — reçoit `silent` (true dès le 2e passage sur cet
// onglet, voir _TAB_LOADED) : les fonctions loadXxx gardent alors le contenu
// déjà affiché à l'écran pendant qu'elles vont chercher une version à jour,
// au lieu de tout effacer d'abord (voir "if(!silent) zone.innerHTML=…" dans
// chacune). Le changement d'onglet lui-même (classes .hidden ci-dessous) est
// déjà instantané ; c'était le rechargement systématique à chaque clic, avec
// écran vidé le temps de la requête, qui donnait l'impression d'un
// rafraîchissement de page (retour signalé par Aly, 2026-08-09).
const _TAB_LOADERS = {
  accueil:        silent => loadDashboard(CURRENT_DASHBOARD_PERIODE, silent),
  stock:          silent => loadStock(silent),
  reservations:   silent => loadReservations(silent),
  communications: () => loadCommunications(),
  devis:          silent => loadDevis(silent),
  checklist:      silent => loadChecklistBox(silent),
  livraisons:     silent => loadLivraisons(silent),
  virements:      silent => loadVirementsTab(silent),
  transporteurs:  silent => loadTransporteursTab(silent),
  partenaires:    silent => loadPartenairesTab(silent),
  incidents:      silent => loadIncidents(silent),
  clients:        silent => loadClients(silent),
  villes:         silent => loadVilles(silent),
  pointsretrait:  silent => loadPointsRetrait(silent),
  vitres:         silent => loadVitres(silent),
  tarifs:         silent => loadTarifs(silent),
  vente:          silent => loadVente(silent),
  promotions:     silent => loadPromotions(silent),
  equipe:         silent => loadEquipe(silent),
  tutoriels:      silent => loadTutoriels(silent),
  emails:         silent => loadEmails(silent),
  espaceclient:   silent => loadEspaceClient(silent),
  checklistitems: silent => loadChecklistItemsAdmin(silent),
  julie:          () => loadJulie(),
};
function switchAdminTab(tab){
  CURRENT_TAB = tab;
  // Affiche/masque la bannière d'alertes persistante selon qu'on quitte ou
  // qu'on arrive sur l'accueil — voir le commentaire dans renderAlertsBanner.
  renderAlertsBanner(LAST_ALERTS_DATA || {});
  document.querySelectorAll('.tabs button').forEach(b=>b.classList.toggle('on', b.dataset.tab===tab));
  // Barre du bas (mobile) : 4 destinations directes + "Plus" (sans data-tab)
  // qui reste allumé pour tout le reste — jamais les deux à vide en même
  // temps, sinon on perd le repère "où je suis" en changeant d'onglet.
  const bnDirect = ['accueil','livraisons','reservations','stock'];
  document.querySelectorAll('.bottom-nav .bn-item').forEach(b => {
    b.classList.toggle('on', b.dataset.tab ? b.dataset.tab===tab : !bnDirect.includes(tab));
  });
  ['accueil','stock','reservations','pointsretrait','vitres','communications','devis','checklist','livraisons','virements','transporteurs','partenaires','incidents','clients','villes','tarifs','vente','promotions','equipe','tutoriels','emails','espaceclient','checklistitems'].forEach(t=>{
    document.getElementById('tab-'+t).classList.toggle('hidden', t!==tab);
  });
  const zone = document.getElementById('tab-'+tab);
  const lastLoad = _TAB_LOADED.get(tab);
  const now = Date.now();
  if(lastLoad == null || (now - lastLoad) > _TAB_FRESH_MS){
    // Rien chargé cette session (page tout juste ouverte/rechargée) ? Affiche
    // tout de suite la dernière version connue de cet onglet (voir
    // _tabCacheGet ci-dessus) au lieu d'un écran vide — le vrai chargement,
    // lancé juste en dessous, la remplace dès qu'il est prêt.
    let usedCache = false;
    if(zone && lastLoad == null){
      const cached = _tabCacheGet(tab);
      if(cached){ zone.innerHTML = cached; usedCache = true; }
    }
    // Jamais chargé, ou chargé il y a plus de _TAB_FRESH_MS : on relance —
    // en silence (contenu déjà affiché conservé, qu'il vienne d'un
    // chargement précédent ou du cache local ci-dessus) si ce n'est pas la
    // toute 1re fois sans rien à montrer.
    const loader = _TAB_LOADERS[tab];
    if(loader){
      Promise.resolve(loader(lastLoad != null || usedCache))
        .then(() => { if(zone) _tabCacheSet(tab, zone.innerHTML); })
        .catch(() => {});
    }
    _TAB_LOADED.set(tab, now);
  }
  // Sinon (moins de _TAB_FRESH_MS depuis le dernier chargement) : rien à
  // faire, l'écran affiche déjà une version assez récente — aucun appel
  // réseau, changement d'onglet instantané.
  _dismissTabBadges(tab);
  toggleMobileMenu(false);
  // Tableau des chiffres clés du Stock (stockSummaryHtml) en quasi temps
  // réel tant que cet onglet reste ouvert — coupé dès qu'on le quitte pour
  // ne jamais laisser un poll tourner en fond sur un onglet qu'on ne
  // regarde plus.
  if(tab==='stock'){
    if(!STOCK_SUMMARY_POLL) STOCK_SUMMARY_POLL = setInterval(refreshStockSummary, 8000);
  }else if(STOCK_SUMMARY_POLL){
    clearInterval(STOCK_SUMMARY_POLL); STOCK_SUMMARY_POLL = null;
  }
}
// Tiroir latéral mobile (voir .mobile-menu-btn / .tabs.mobile-open en CSS) —
// n'a aucun effet visuel sur desktop, où .tabs reste la barre latérale fixe.
function toggleMobileMenu(force){
  const tabsEl = document.querySelector('.tabs');
  const backdrop = document.getElementById('mobile-menu-backdrop');
  if(!tabsEl || !backdrop) return;
  const open = force != null ? force : !tabsEl.classList.contains('mobile-open');
  tabsEl.classList.toggle('mobile-open', open);
  backdrop.classList.toggle('show', open);
}

// ── Badges "à regarder" sur les onglets (virements demandés, missions en
// problème) — rafraîchis périodiquement pour rester à jour même si l'admin
// reste sur le même onglet pendant qu'un livreur signale un souci ailleurs.
async function loadAlerts(){
  try{
    const r = await fetch(API('admin-alerts'), {method:'POST', headers:authHeaders(), body:'{}'});
    const d = await r.json();
    if(!r.ok) return;
    updateTabBadge('reservations', d.reservations);
    updateTabBadge('livraisons', d.livraisons);
    updateTabBadge('virements', d.virements);
    updateTabBadge('partenaire_virements', d.partenaire_virements);
    updateTabBadge('virements_total', (d.virements||0) + (d.partenaire_virements||0) + (d.partenaire_litiges||0));
    updateTabBadge('incidents', d.incidents);
    updateTabBadge('communications', d.communications);
    // Les groupes Piloter/Gérer/Suivre sont des accordéons repliés par
    // défaut (gain de place) — sans ça une alerte cachée dans un groupe
    // fermé passerait inaperçue. On déplie automatiquement le groupe
    // concerné et on pose un point rouge sur son titre, même logique que
    // le point sur le bouton ☰ juste en dessous.
    ['jour', 'argent', 'equipe'].forEach(g => updateGroupAlert(g, _groupTotal(g, d)));
    renderAlertsBanner(d);
    renderVirementMondayBanner();
    // Point rouge sur le bouton ☰ (mobile) : sur la barre horizontale
    // scrollable, les badges des onglets cachés passaient inaperçus — ce
    // point signale qu'il y a quelque chose à traiter dans le menu sans
    // avoir à l'ouvrir pour le découvrir.
    const anyAlert = (d.reservations||0) + (d.livraisons||0) + (d.virements||0) + (d.partenaire_virements||0) + (d.partenaire_litiges||0) + (d.incidents||0) + (d.communications||0) > 0;
    document.getElementById('bn-plus-dot')?.classList.toggle('hidden', !anyAlert);
  }catch(e){}
  updateAdminMessagesBadge();
}

// Messages éclair des transporteurs (demande d'Aly, 2026-11-16) — même
// cycle de 45s que loadAlerts() ci-dessus, pas de minuteur dédié. Un
// "toast" (showToast) n'apparaît que si le total de non-lus a AUGMENTÉ
// depuis le dernier passage, pas à chaque sondage — sinon le même message
// non lu réapparaîtrait en pop toutes les 45 secondes tant qu'il n'est pas
// ouvert.
let _lastMessagesUnreadTotal = 0;
async function updateAdminMessagesBadge(){
  try{
    const r = await fetch(API('admin-messages'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list_conversations'})});
    const d = await r.json();
    if(!r.ok) return;
    const conversations = d.conversations || [];
    const total = conversations.reduce((s,c) => s + (c.non_lues||0), 0);
    const badge = document.getElementById('a-messages-badge');
    if(badge){
      badge.textContent = total > 9 ? '9+' : String(total || '');
      badge.classList.toggle('hidden', !total);
    }
    if(total > _lastMessagesUnreadTotal){
      const nouveau = conversations.find(c => c.non_lues > 0 && c.dernier?.expediteur === 'transporteur');
      if(nouveau) showToast(`💬 ${nouveau.transporteur.nom} : ${nouveau.dernier.contenu}`.slice(0,120));
    }
    _lastMessagesUnreadTotal = total;
  }catch(e){}
}
function closeMessagesModal(){ closeModal(); }
function openMessagesInbox(){
  closeModal();
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'modal-overlay-el';
  overlay.innerHTML = `<div class="modal-box" style="max-width:460px;max-height:80vh;overflow-y:auto">
    <h2 style="margin-bottom:14px">${IC_CHAT} Messages transporteurs</h2>
    <div id="messages-inbox-list"><p class="empty">Chargement...</p></div>
    <button class="btn btn-grey btn-block" style="margin-top:14px" onclick="closeMessagesModal()">Fermer</button>
  </div>`;
  document.body.appendChild(overlay);
  loadMessagesInbox();
}
async function loadMessagesInbox(){
  const zone = document.getElementById('messages-inbox-list');
  if(!zone) return;
  try{
    const r = await fetch(API('admin-messages'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list_conversations'})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    const conversations = d.conversations || [];
    zone.innerHTML = conversations.length ? conversations.map(c => `
      <div class="row-item" style="cursor:pointer" onclick="openMessageThread(${c.transporteur.id}, ${JSON.stringify(c.transporteur.nom)})">
        <div class="row-top">
          <span class="row-title">${escHtml(c.transporteur.nom)}</span>
          ${c.non_lues ? `<span class="tab-badge">${c.non_lues}</span>` : ''}
        </div>
        <div class="row-meta">${c.dernier.expediteur==='admin'?'Toi : ':''}${escHtml(c.dernier.contenu)}</div>
      </div>`).join('') : '<p class="empty">Aucun message pour l\'instant.</p>';
  }catch(e){
    zone.innerHTML = `<p class="empty">Erreur de chargement.</p>`;
  }
}
async function openMessageThread(transporteurId, nom){
  closeModal();
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'modal-overlay-el';
  overlay.innerHTML = `<div class="modal-box" style="max-width:460px;max-height:85vh;display:flex;flex-direction:column">
    <h2 style="margin-bottom:10px">${IC_CHAT} ${escHtml(nom)}</h2>
    <div id="msg-thread-list" style="display:flex;flex-direction:column;gap:10px;overflow-y:auto;flex:1;margin-bottom:12px"><p class="empty">Chargement...</p></div>
    <div style="display:flex;gap:8px;align-items:flex-end">
      <textarea id="admin-msg-input" rows="1" maxlength="500" style="flex:1;margin-bottom:0;resize:none;max-height:90px" placeholder="Écrire un message..."></textarea>
      <button class="btn btn-blue" style="width:auto;flex-shrink:0;padding:10px 16px" onclick="envoyerMessageAdmin(${transporteurId})">Envoyer</button>
    </div>
    <button class="btn btn-grey btn-block" style="margin-top:12px" onclick="closeMessagesModal()">Fermer</button>
  </div>`;
  document.body.appendChild(overlay);
  await loadMessageThread(transporteurId);
  fetch(API('admin-messages'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'marquer_lu', transporteur_id:transporteurId})}).then(()=>updateAdminMessagesBadge());
}
async function loadMessageThread(transporteurId){
  const zone = document.getElementById('msg-thread-list');
  if(!zone) return;
  try{
    const r = await fetch(API('admin-messages'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list_thread', transporteur_id:transporteurId})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    const msgs = d.messages || [];
    zone.innerHTML = msgs.length ? msgs.map(m => `
      <div class="assist-msg ${m.expediteur==='admin'?'user':'bot'}">${escHtml(m.contenu)}</div>
    `).join('') : '<p class="empty">Aucun message pour l\'instant.</p>';
    zone.scrollTop = zone.scrollHeight;
  }catch(e){
    zone.innerHTML = `<p class="empty">Erreur de chargement.</p>`;
  }
}
async function envoyerMessageAdmin(transporteurId){
  const input = document.getElementById('admin-msg-input');
  const contenu = (input?.value || '').trim();
  if(!contenu) return;
  input.value = '';
  try{
    const r = await fetch(API('admin-messages'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'envoyer', transporteur_id:transporteurId, contenu})});
    const d = await r.json();
    if(r.ok) await loadMessageThread(transporteurId);
    else input.value = contenu;
  }catch(e){ input.value = contenu; }
}
const _BADGE_SEEN_KEY = 'a_badge_seen';
const _badgeCounts = {};
function _getBadgeSeen(){ try{ return JSON.parse(localStorage.getItem(_BADGE_SEEN_KEY)||'{}'); }catch(e){ return {}; } }
function updateTabBadge(tab, count){
  const el = document.getElementById('badge-'+tab);
  if(!el) return;
  _badgeCounts[tab] = count;
  const seen = _getBadgeSeen()[tab] || 0;
  if(count > 0 && count > seen){ el.textContent = count; el.classList.remove('hidden'); }
  else{ el.classList.add('hidden'); }
}
// Onglet → badges à masquer quand l'onglet est ouvert
const _TAB_BADGE_MAP = {
  reservations: ['reservations'],
  livraisons: ['livraisons'],
  virements: ['virements_total', 'virements', 'partenaire_virements'],
  transporteurs: ['virements'],
  partenaires: ['partenaire_virements'],
  incidents: ['incidents'],
  communications: ['communications'],
};
// Onglet → groupe (accordéon par sujet) auquel il appartient —
// ouvrir un onglet doit aussi faire disparaître le point rouge du groupe
// parent (ex. ouvrir "Virements" efface le point sur "Gérer"), qui jusqu'ici
// restait affiché même après avoir consulté tout ce qu'il y avait à voir
// à l'intérieur.
const _TAB_GROUP_MAP = {
  livraisons: 'jour', reservations: 'jour', incidents: 'jour', communications: 'jour',
  pointsretrait: 'cc',
  clients: 'clients', vitres: 'clients', devis: 'clients', promotions: 'clients', vente: 'clients', julie: 'clients',
  virements: 'argent', tarifs: 'argent',
  transporteurs: 'equipe', partenaires: 'equipe', equipe: 'equipe', tutoriels: 'equipe',
  stock: 'materiel', checklist: 'materiel', checklistitems: 'materiel',
  villes: 'reglages', emails: 'reglages', espaceclient: 'reglages',
};
function _groupTotal(group, d){
  if(group==='jour')   return (d.reservations||0) + (d.livraisons||0) + (d.communications||0) + (d.incidents||0);
  if(group==='argent') return (d.virements||0) + (d.partenaire_virements||0) + (d.partenaire_litiges||0);
  if(group==='equipe') return (d.virements||0) + (d.partenaire_virements||0);
  return 0;
}
function _dismissTabBadges(tab){
  const keys = _TAB_BADGE_MAP[tab];
  const group = _TAB_GROUP_MAP[tab];
  if(!keys && !group) return;
  const s = _getBadgeSeen();
  (keys||[]).forEach(b => {
    s[b] = _badgeCounts[b] || 0;
    document.getElementById('badge-'+b)?.classList.add('hidden');
  });
  if(group){
    s['group_'+group] = _groupTotal(group, LAST_ALERTS_DATA || {});
    document.getElementById('group-dot-'+group)?.classList.add('hidden');
  }
  localStorage.setItem(_BADGE_SEEN_KEY, JSON.stringify(s));
}
function updateGroupAlert(group, total){
  const dot = document.getElementById('group-dot-'+group);
  const seen = _getBadgeSeen()['group_'+group] || 0;
  const hasAlert = total > 0 && total > seen;
  dot?.classList.toggle('hidden', !hasAlert);
  if(hasAlert){
    const details = document.querySelector(`.tabs-group[data-group="${group}"]`);
    if(details) details.open = true;
  }
}

// Mémorise, par clé d'alerte, le dernier compte "consulté" (clic sur le
// bandeau, ou sur sa croix) — tant que le compte réel ne dépasse pas cette
// valeur, le bandeau reste caché. Dès qu'un NOUVEAU cas s'ajoute (le compte
// augmente), le bandeau réapparaît : consulter une alerte une fois ne doit
// jamais faire disparaître pour toujours un vrai problème qui continue de
// grossir, seulement celle déjà vue.
const ALERTS_DISMISSED_KEY = 'a_alerts_dismissed';
function getAlertsDismissed(){
  try{ return JSON.parse(localStorage.getItem(ALERTS_DISMISSED_KEY) || '{}'); }catch(e){ return {}; }
}
function dismissAlert(key, count){
  const dismissed = getAlertsDismissed();
  dismissed[key] = count;
  localStorage.setItem(ALERTS_DISMISSED_KEY, JSON.stringify(dismissed));
  renderAlertsBanner(LAST_ALERTS_DATA || {});
}

// Bandeau permanent multi-alertes — visible sur tous les onglets, se met à jour
// automatiquement. Chaque alerte est cliquable et redirige vers l'onglet concerné.
let LAST_ALERTS_DATA = null;
function renderAlertsBanner(d){
  LAST_ALERTS_DATA = d;
  const zone = document.getElementById('alerts-banner-zone');
  if(!zone) return;
  // Sur l'accueil (mode simple comme mode complet), ces mêmes alertes sont
  // déjà reprises dans les cartes de la page — avec plus de détail et un
  // bouton d'action — juste en dessous. Les répéter ici, en double, juste
  // au-dessus, n'ajoutait rien (demande d'Aly : enlever l'info inutile).
  // Repris sur tous les autres onglets, où c'est le seul repère.
  if(CURRENT_TAB === 'accueil'){ zone.innerHTML = ''; return; }
  // Deux paliers seulement, alignés sur le code couleur déjà utilisé ailleurs
  // dans l'admin (chip.probleme/annulee = rouge, chip.en_attente/demande =
  // ambre) plutôt que 4 couleurs inventées à la volée — et triés du plus
  // urgent au moins urgent pour donner une vraie hiérarchie à la pile.
  const alerts = [];
  if(d.retards > 0)       alerts.push({key:'retards', count:d.retards, sev:1, msg:`${IC_SIREN} ${d.retards} mission${d.retards>1?'s':''} en retard`, fn:"goToRetards()"});
  if(d.non_assignees > 0) alerts.push({key:'non_assignees', count:d.non_assignees, sev:1, msg:`${IC_WARN} ${d.non_assignees} mission${d.non_assignees>1?'s':''} non assignée${d.non_assignees>1?'s':''} sous 72h`, fn:"goToUnassigned()"});
  if(d.incidents > 0)     alerts.push({key:'incidents', count:d.incidents, sev:1, msg:`${IC_TOOL} ${d.incidents} incident${d.incidents>1?'s':''} ouvert${d.incidents>1?'s':''}`, fn:"switchAdminTab('incidents')"});
  if(d.communications > 0) alerts.push({key:'communications', count:d.communications, sev:2, msg:`${IC_SLIDERS} ${d.communications} anomalie${d.communications>1?'s':''} de communication client`, fn:"switchAdminTab('communications')"});
  if(d.reservations > 0)  alerts.push({key:'reservations', count:d.reservations, sev:2, msg:`${IC_RECEIPT} ${d.reservations} réservation${d.reservations>1?'s':''} à traiter`, fn:"switchAdminTab('reservations')"});
  const totalVirementsDemandes = (d.virements||0) + (d.partenaire_virements||0);
  if(totalVirementsDemandes > 0) alerts.push({key:'virements', count:totalVirementsDemandes, sev:2, msg:`${IC_EURO} ${totalVirementsDemandes} virement${totalVirementsDemandes>1?'s':''} demandé${totalVirementsDemandes>1?'s':''}`, fn:"switchAdminTab('virements')"});
  if(d.partenaire_litiges > 0) alerts.push({key:'partenaire_litiges', count:d.partenaire_litiges, sev:1, msg:`${IC_WARN} ${d.partenaire_litiges} commission${d.partenaire_litiges>1?'s':''} ambassadeur versée${d.partenaire_litiges>1?'s':''} pour une résa annulée/remboursée`, fn:"switchAdminTab('virements')"});
  if(d.stock_indisponible > 0) alerts.push({key:'stock_indisponible', count:d.stock_indisponible, sev:2, msg:`${IC_BOX} ${d.stock_indisponible} climatiseur${d.stock_indisponible>1?'s':''} en panne ou en maintenance`, fn:"switchAdminTab('stock')"});
  const dismissed = getAlertsDismissed();
  const visible = alerts.filter(a => a.count > (dismissed[a.key] || 0));
  visible.sort((a,b) => a.sev-b.sev);
  zone.innerHTML = visible.map(a =>
    `<div style="background:${a.sev===1?'var(--red)':'var(--amber)'};color:#fff;padding:10px 16px;border-radius:var(--r);font-weight:700;font-size:13px;margin-bottom:8px;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:10px">
      <span onclick="dismissAlert('${a.key}',${a.count});${a.fn}" style="flex:1">${a.msg}</span>
      <span onclick="dismissAlert('${a.key}',${a.count});${a.fn}" style="font-size:11px;flex-shrink:0">Voir →</span>
      <span onclick="event.stopPropagation();dismissAlert('${a.key}',${a.count})" title="Marquer comme vu" style="flex-shrink:0;opacity:.7;padding:2px 4px;cursor:pointer">✕</span>
    </div>`
  ).join('');
}
function goToUnassigned(){ LIVRAISONS_FILTER = 'non_assignees'; LIVRAISONS_NON_ASSIGNEES_ALERT_ONLY = true; switchAdminTab('livraisons'); }
function goToRetards(){ LIVRAISONS_FILTER = 'en_retard'; switchAdminTab('livraisons'); }
// Bouton "🆕 Nouvelle réservation" de l'accueil — même raccourci que le bouton
// "🆕 Créer" déjà présent dans l'onglet Réservations, accessible directement
// depuis le tableau de bord pour une réservation prise par téléphone.
function goToNouvelleReservation(){ RESERVATIONS_VIEW = 'creer'; switchAdminTab('reservations'); }
function toggleQuickMenu(e){ e.stopPropagation(); document.getElementById('a-quick-menu')?.classList.toggle('open'); }
function closeQuickMenu(){ document.getElementById('a-quick-menu')?.classList.remove('open'); }
// Accès rapide prolongation depuis l'accueil — ouvre l'onglet Réservations
// directement sur le formulaire de lookup prolongation (même parcours que
// l'onglet Réservations → bouton "Prolonger", mais en 1 tap depuis l'accueil).
function goToProlongation(){ PROLONG_ORIG = null; RESERVATIONS_VIEW = 'prolonger'; switchAdminTab('reservations'); }
// Prolongation directe depuis un résultat de recherche globale — l'admin a
// déjà le dossier du client sous les yeux, inutile de lui faire ressaisir
// (ou recopier) son email : on va chercher directement par id (voir
// lookupProlongationById). Corrige au passage un vrai bug : recopier la
// référence affichée ici pouvait être celle d'une prolongation déjà
// confirmée (ex. LOC-…-P1234) plutôt que celle de la réservation
// d'origine — la recherche par email+référence ne la trouvait alors
// jamais ("Aucune réservation active trouvée"), alors que le dossier
// existe bel et bien (audit du 2026-09-12, cas réel signalé par Aly).
async function prolongerDepuisRecherche(data){
  document.getElementById('a-search-results')?.classList.add('hidden');
  document.getElementById('a-search-input').value = '';
  PROLONG_ORIG = null; RESERVATIONS_VIEW = 'prolonger';
  switchAdminTab('reservations');
  await lookupProlongationById(data.id);
}
// Recherche d'une prolongation directement par id — saute entièrement
// l'étape "rechercher par email" du formulaire (réservée aux appels
// téléphoniques où l'admin n'a pas encore le dossier ouvert, voir
// lookupProlongation ci-dessous). Le backend (action lookup_prolongation
// avec un id) accepte n'importe quel maillon de la chaîne de prolongations
// et résout toujours vers la vraie date de fin actuelle.
async function lookupProlongationById(id){
  if(!id) return;
  try{
    const r = await fetch(API('admin-reservations'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'lookup_prolongation', id})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    PROLONG_ORIG = d;
    renderReservationsToolbar();
  }catch(e){
    showToast(e.message, 'error');
  }
}

// ── Actualisation automatique de l'onglet ouvert ──────────────────────────────
// Ce que voit l'admin ne doit pas se figer pendant qu'un livreur avance sur le
// terrain ou qu'une autre personne modifie quelque chose ailleurs. Réservations
// et Livraisons se rafraîchissent "en silence" (juste la liste, pas tout
// l'écran) pour ne jamais couper une recherche ou un formulaire en cours ; les
// autres onglets se rechargent normalement, mais seulement si l'admin n'est pas
// en train de taper ou de répondre à une confirmation.
async function silentRefreshReservations(){
  if(window._refreshInProgress) return;
  window._refreshInProgress = true;
  try{
    // La 3e requête (appareils) n'alimente que la vue Calendrier (une ligne
    // par appareil) — inutile de la réveiller toutes les 18s si l'admin est
    // sur la vue Liste, mais indispensable pour que les numéros/statuts du
    // planning ne restent pas figés si l'admin reste dessus un moment.
    const fetches = [
      fetch(API('admin-reservations'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list'})}),
      fetch(API('admin-livraisons'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list'})}),
    ];
    if(RESERVATIONS_VIEW==='calendrier') fetches.push(fetch(API('admin-stock'), {method:'POST', headers:authHeaders(), body:JSON.stringify({})}));
    const [r, lr, sr] = await Promise.all(fetches);
    if(!r.ok) return;
    const d = await r.json();
    RESERVATIONS_CACHE = d.reservations || [];
    if(lr.ok){ const ld = await lr.json().catch(()=>null); if(ld) LIVRAISONS_CACHE = ld.livraisons || []; }
    if(sr && sr.ok){ const sd = await sr.json().catch(()=>null); if(sd) STOCK_APPAREILS_CACHE = sd.appareils || STOCK_APPAREILS_CACHE; }
    if(RESERVATIONS_VIEW==='liste') renderReservations(); else renderReservationsCalendrier();
  }catch(e){
  }finally{ window._refreshInProgress = false; }
}
async function silentRefreshLivraisons(){
  if(window._refreshInProgress) return;
  window._refreshInProgress = true;
  try{
    const [lr, tr] = await Promise.all([
      fetch(API('admin-livraisons'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list'})}),
      fetch(API('admin-transporteurs'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list'})}),
    ]);
    if(!lr.ok) return;
    const ld = await lr.json();
    const td = await tr.json().catch(()=>null);
    LIVRAISONS_CACHE = ld.livraisons || [];
    if(td) TRANSPORTEURS_CACHE = td.transporteurs || TRANSPORTEURS_CACHE;
    renderLivraisons();
  }catch(e){
  }finally{ window._refreshInProgress = false; }
}
const TAB_AUTO_REFRESH = {
  accueil:       () => loadDashboard(CURRENT_DASHBOARD_PERIODE, true),
  stock:         () => loadStock(true),
  reservations:  silentRefreshReservations,
  livraisons:    silentRefreshLivraisons,
  communications: loadCommunications,
  virements:     () => loadVirementsTab(true),
  transporteurs: () => TRANSPORTEURS_VIEW==='equipe' ? loadTransporteursEquipe(true) : loadTransporteursRevenus(true),
  partenaires:   () => PARTENAIRES_VIEW==='equipe' ? loadPartenairesEquipe(true) : loadPartenairesRevenus(true),
  incidents:     () => loadIncidents(true),
  clients:       () => loadClients(true),
  vitres:        () => loadVitres(true),
};
function isUserBusy(){
  if(document.getElementById('modal-overlay-el')) return true; // confirmation/prompt en cours
  if(document.querySelector('#tab-transporteurs details[open]')) return true; // détail des missions ouvert
  if(document.querySelector('#tab-partenaires details[open]')) return true; // détail des réservations ouvert
  if(document.querySelector('#tab-virements details[open]')) return true; // détail ouvert dans la vue consolidée
  if(document.querySelector('#tab-livraisons details[open]')) return true; // détail ouvert dans la vue Livraisons
  const tag = (document.activeElement && document.activeElement.tagName || '').toLowerCase();
  return tag==='input' || tag==='textarea' || tag==='select';
}
async function autoRefreshTick(){
  if(document.getElementById('a-app').classList.contains('hidden')) return; // pas connecté
  if(isUserBusy() || document.getElementById('vt-date')) return; // formulaire vitres ouvert
  const fn = TAB_AUTO_REFRESH[CURRENT_TAB];
  if(fn){ try{ await fn(); }catch(e){} }
}

// ── ACCUEIL / CHIFFRES ────────────────────────────────────────────────────────
let CURRENT_DASHBOARD_PERIODE = '7j';
// ── Cockpit du jour (accueil) — maquette Figma « Loc'Air — Admin, maquettes »
// validée par le propriétaire le 25/11/2026 : bonjour + « À faire
// aujourd'hui » (4 cartes, la plus urgente d'abord, une action chacune),
// 4 gros chiffres, le réseau Click & Collect. Le programme du jour (board)
// et le détail restent en dessous.
function cockpitHtml(d, al, pr){
  al = al || {};
  const items = [];
  const ajoute = (n, t, s, bouton, action) => items.push({n, t, s, b: `<button type="button" class="ck-btn${n==='urgent'?'':' cl'}" onclick="${action}">${bouton}</button>`});
  if(al.incidents) ajoute('urgent', `${al.incidents} incident${al.incidents>1?'s':''} ouvert${al.incidents>1?'s':''}`, 'Pannes, casse ou réclamations à traiter', 'Traiter', "switchAdminTab('incidents')");
  if(al.reservations) ajoute('urgent', `${al.reservations} réservation${al.reservations>1?'s':''} à traiter`, 'À confirmer ou à compléter', 'Voir', "switchAdminTab('reservations')");
  if(al.vitres) ajoute('jour', `Vitres : ${al.vitres} à faire`, 'Client à rappeler ou passage du jour', 'Voir', "switchAdminTab('vitres')");
  if(al.livraisons) ajoute('jour', `${al.livraisons} mission${al.livraisons>1?'s':''} à organiser`, 'Transporteur ou créneau à fixer', 'Organiser', "switchAdminTab('livraisons')");
  if(al.communications) ajoute('jour', `${al.communications} message${al.communications>1?'s':''} de clients`, 'Réponses en attente', 'Lire', "switchAdminTab('communications')");
  const vir = (al.virements||0) + (al.partenaire_virements||0);
  if(vir) ajoute('jour', `${vir} virement${vir>1?'s':''} à faire`, 'Transporteurs et partenaires', 'Virer', "switchAdminTab('virements')");
  if(pr && pr.points && typeof prAFaireListe === 'function'){
    // Les urgences du Click & Collect (stock dépassé, passage agent, 20 % à virer…)
    prAFaireListe(pr).forEach(x => items.push({n: x.n, t: x.t, s: x.s, b: x.b ? x.b.split('<button type="button"').join('<button type="button" class="ck-btn cl"') : ''}));
  }
  const ordre = {urgent:0, jour:1, info:2};
  // À urgence égale, une panne ou un signalement passe avant le reste.
  const critique = (x) => /^(Panne|Signalement|Stock dépassé)/.test(x.t) || /incident/.test(x.t);
  const poids = (x) => critique(x) ? 0 : ordre[x.n] * 10 + 1;
  items.sort((a, b) => poids(a) - poids(b));
  const top = items.slice(0, 4);
  top.forEach(x => { if(critique(x)){ x.n = 'urgent'; x.b = (x.b||'').split('class="ck-btn cl"').join('class="ck-btn"'); } });
  const couleur = {urgent:'ck-rouge', jour:'ck-orange', info:'ck-bleu'};
  const jour = new Date().toLocaleDateString('fr-FR', {weekday:'long', day:'numeric', month:'long', timeZone:'Europe/Paris'});
  const prenom = (NOM_COMPTE || '').split(/\s+/)[0];
  const r = pr && pr.resume ? pr.resume : null;
  const cel = pr && pr.cellules && pr.cellules[0] ? pr.cellules[0] : null;
  const rem = pr && (pr.remplissage||[]).length ? Math.round(pr.remplissage.reduce((s, v) => s + v.pct * v.points, 0) / pr.remplissage.reduce((s, v) => s + v.points, 0)) : null;
  const phase = pr && typeof prPhase === 'function' ? prPhase(pr.date, pr.cellule || cel) : '';
  // « / 10 » n'est qu'un objectif écrit en dur pour la Cellule 1 (8 à 10 points,
  // playbook), pas une vraie donnée — n'a plus de sens dès qu'une 2e cellule
  // existe (voir CELLULES, _lib/pointsRetrait.js) : il disparaît plutôt que
  // d'afficher un total faux.
  return `
  <div class="ck">
    <div class="ck-tete"><div><h2>Bonjour${prenom ? ' ' + escHtml(prenom) : ''} 👋</h2>
      <p>${escHtml(jour.charAt(0).toUpperCase() + jour.slice(1))} · ${items.length ? items.length + ' chose' + (items.length>1?'s':'') + ' à faire, la plus urgente en premier' : 'rien d’urgent ✓'}</p></div>
      ${phase ? `<span class="ck-puce">${phase}</span>` : ''}</div>
    ${top.length ? `<p class="ck-titre">À faire aujourd’hui</p>
    <div class="ck-afaire">${top.map(x => `<div class="ck-act ${couleur[x.n]||''}"><b>${x.t}</b><small>${x.s}</small>${x.b||''}</div>`).join('')}</div>
    ${items.length > 4 ? `<button type="button" class="ck-plus" onclick="PR_ONGLET='afaire';switchAdminTab('pointsretrait')">Voir les ${items.length} choses à faire →</button>` : ''}` : ''}
    <div class="ck-envoi">
      <p class="ck-titre" style="margin:0">✉️ Envoi rapide</p>
      <div class="ck-envoi-l">
        <input id="ck-env-commerce" placeholder="Commerce" autocomplete="off" aria-label="Commerce">
        <input id="ck-env-prenom" placeholder="Prénom" autocomplete="off" aria-label="Prénom">
        <input id="ck-env-nom" placeholder="Nom" autocomplete="off" aria-label="Nom">
        <input id="ck-env-email" type="email" inputmode="email" placeholder="E-mail" autocomplete="off" aria-label="E-mail">
        <button type="button" id="ck-env-ok" onclick="ckEnvoiRapide(this)">Envoyer</button>
      </div>
      <button type="button" class="ck-env-qr" onclick="location.href='/prospection?visite=1'">📱 Faire scanner le QR code — il tape son e-mail lui-même</button>
      <small id="ck-env-info">« Merci pour votre intérêt pour Loc’Air » + présentation + convention + bouton « Signer en ligne ».</small>
      <small id="ck-outlook"></small>
    </div>
    <div class="ck-kpis">
      <div class="ck-kpi"><b>${eurosMilliers(d.ca_euros)}</b><span>Chiffre · ${({jour:'aujourd’hui','7j':'7 jours','30j':'30 jours',mois:'ce mois'})[CURRENT_DASHBOARD_PERIODE]||'période'}</span></div>
      <div class="ck-kpi"><b>${(d.unites_occupees||0) + (r ? r.dehors||0 : 0)}</b><span>Climatiseurs chez des clients</span></div>
      <div class="ck-kpi"><b>${rem == null ? Math.round((d.taux_occupation||0)*100) : rem} %</b><span>${rem == null ? 'Occupation de la flotte' : 'Remplissage Click & Collect · 7 jours'}</span></div>
      <div class="ck-kpi"><b>${r ? r.ouverts : '—'}${(pr && pr.cellules && pr.cellules.length === 1) ? ' / 10' : ''}</b><span>Points de retrait ouverts</span></div>
    </div>
    ${cel ? `<div class="ck-reseau" onclick="switchAdminTab('pointsretrait')">
      <div class="ck-r1"><p class="ck-titre" style="margin:0">Le réseau · ${escHtml(cel.nom.replace(/^Cellule 1 · /, ''))}</p><b>${cel.en_points} / ${cel.flotte}</b></div>
      <div class="ck-jauge"><div style="width:${Math.min(100, Math.round(cel.en_points / Math.max(1, cel.flotte) * 100))}%"></div></div>
      <small>${cel.points_ouverts} point${cel.points_ouverts>1?'s':''} ouvert${cel.points_ouverts>1?'s':''} · ${cel.micro_box} en micro-box${cel.pub ? ' · pub ' + ({normale:'normale', baisser:'à baisser', pause:'en pause'})[cel.pub] : ''}</small>
    </div>` : ''}
  </div>`;
}
// Boîte Outlook partenaires (25/11/2026) : les e-mails aux commerçants
// partent de partenaires.locair@outlook.com quand elle est reliée
// (api/outlook.js). Sinon, ils partent quand même, par Brevo.
async function ckOutlookEtat(){
  const el = document.getElementById('ck-outlook'); if(!el) return;
  try{
    const r = await fetch(API('outlook'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'etat'})});
    const e = await r.json();
    if(!r.ok) return;
    if(!e.envoi_outlook){ el.innerHTML = '✓ Envoyé depuis <b>partenaires@locair.fr</b> · réponses dans ta boîte Outlook'; return; }
    // Bloqué = la dernière erreur est plus récente que le dernier envoi réussi.
    const tErr = e.derniere_erreur ? Date.parse(String(e.derniere_erreur).slice(0, 16) + ':00Z') : 0;
    // Safari ne lit pas « 2026-11-25 15:47:49+00 » : on le remet au format ISO.
    const tEnv = e.dernier_envoi_at ? Date.parse(String(e.dernier_envoi_at).replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00')) : 0;
    const bloque = e.relie && tErr && (!tEnv || tErr > tEnv);
    if(bloque){
      el.innerHTML = '<span style="color:#B42318;font-weight:700">⚠️ Outlook bloqué' + (/abuse|suspend/i.test(e.derniere_erreur) ? ' par Microsoft (compte à vérifier sur account.microsoft.com)' : '') + '.</span> Les e-mails partent de contact@locair.fr. <a href="#" onclick="ckOutlookRelier();return false"><b>Relier Outlook</b></a> · <a href="#" onclick="ckOutlookTest();return false">Essai</a>';
    } else if(e.relie){
      el.innerHTML = '✓ Envoyé depuis <b>' + escHtml(e.boite) + '</b> · <a href="#" onclick="ckOutlookTest();return false">Essai</a> · <a href="#" onclick="ckOutlookRelier();return false">Relier à nouveau</a>';
    } else if(e.table_manquante){
      el.textContent = 'Outlook : il manque la table outlook_connexion (SQL à coller dans Supabase).';
    } else if(!e.configure){
      el.textContent = 'Envoyé par le site (contact@locair.fr). Outlook pas encore réglé dans Vercel.';
    } else {
      el.innerHTML = 'Envoyé par le site (contact@locair.fr). <a href="#" onclick="ckOutlookRelier();return false"><b>Relier Outlook</b></a>';
    }
  }catch(_){}
}
async function ckOutlookRelier(){
  try{
    const r = await fetch(API('outlook'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'lien'})});
    const e = await r.json();
    if(!r.ok) throw new Error(e.error || 'Erreur');
    location.href = e.url;
  }catch(err){ showToast(err.message, 'error'); }
}
async function ckOutlookTest(){
  try{
    const r = await fetch(API('outlook'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'test'})});
    const e = await r.json();
    if(!r.ok) throw new Error(e.error || 'Erreur');
    showToast('E-mail d’essai envoyé depuis Outlook ✓', 'success');
  }catch(err){ showToast(err.message, 'error'); }
  ckOutlookEtat();
}
(function(){
  const q = new URLSearchParams(location.search), o = q.get('outlook');
  if(!o) return;
  setTimeout(() => showToast(o === 'ok' ? 'Outlook relié ✓ Les e-mails partenaires partent de ta boîte.' : 'Outlook : ' + (q.get('msg') || 'échec'), o === 'ok' ? 'success' : 'error'), 800);
  history.replaceState(null, '', location.pathname);
})();
// Envoi rapide (accueil) : quelqu'un rencontré par hasard reçoit tous les
// supports d'un coup. La fiche apparaît dans Points de retrait → Terrain.
async function ckEnvoiRapide(btn){
  const email = document.getElementById('ck-env-email').value.trim();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){ showToast('Tape un e-mail valide.', 'error'); document.getElementById('ck-env-email').focus(); return; }
  btn.disabled = true; btn.textContent = 'Envoi…';
  try{
    await ptApi({action:'envoi_rapide', email, prenom:document.getElementById('ck-env-prenom').value, nom:document.getElementById('ck-env-nom').value, enseigne:document.getElementById('ck-env-commerce').value});
    showToast('Envoyé à ' + email + ' ✓', 'success');
    ['ck-env-email','ck-env-prenom','ck-env-nom','ck-env-commerce'].forEach(i => { document.getElementById(i).value = ''; });
    document.getElementById('ck-env-info').textContent = 'Dernier envoi : ' + email + ' ✓ · suivi dans Points de retrait → Terrain.';
  }catch(e){ showToast(e.message, 'error'); }
  btn.disabled = false; btn.textContent = 'Envoyer';
}
// ── Mode simple (« McDo ») — maquette Canva validée le 25/11/2026 ──────────
// N'importe qui dans l'équipe sait quoi faire : 4 cartes, un chiffre géant,
// un clic = la liste, un bouton = l'action. Le mode complet reste à un clic.
let MC = {livrer:[], recup:[], pb:[]};
const MC_TITRES = {};
function modeSimple(){ try{ return localStorage.getItem('a_mode') !== 'complet'; }catch(_){ return true; } }
function changerMode(simple){
  try{ localStorage.setItem('a_mode', simple ? 'simple' : 'complet'); }catch(_){}
  document.querySelectorAll('[data-mode="simple"]').forEach(e => e.classList.toggle('hidden', !simple));
  document.querySelectorAll('[data-mode="complet"]').forEach(e => e.classList.toggle('hidden', simple));
  window.scrollTo(0, 0);
}
const MC_IC = {
  livrer:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="1" y="6" width="14" height="11" rx="1"/><path d="M15 9h4l3 3v5h-7z"/><circle cx="6" cy="19" r="2"/><circle cx="17.5" cy="19" r="2"/></svg>',
  recup:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 3h2l3 13h10"/><rect x="10" y="6" width="9" height="7" rx="1"/><circle cx="10" cy="19" r="2"/><circle cx="18" cy="19" r="2"/></svg>',
  pb:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"/><path d="M12 9v4M12 17h.01"/></svg>',
  points:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13S3 17 3 10a9 9 0 0 1 18 0Z"/><circle cx="12" cy="10" r="3"/></svg>',
};
function dateFrCourte(iso){ const d = new Date(iso + 'T12:00:00'); return isNaN(d) ? iso : d.toLocaleDateString('fr-FR', {weekday:'short', day:'numeric', month:'short'}); }
// Missions en mode simple : 4 cartes, un clic = la liste.
function missionsSimpleHtml(liste){
  const auj = todayParisStr();
  const dem = new Date(Date.parse(auj + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10);
  const actives = (liste||[]).filter(m => !m.masquee && ['a_faire','acceptee','en_route','arrivee','probleme'].includes(m.statut));
  MC.m_auj = actives.filter(m => m.date_prevue === auj);
  // Mêmes statuts que le filtre "En retard" du mode complet et que l'alerte
  // du bandeau (api/admin-alerts.js) : une mission déjà en route/sur place
  // n'est pas "en retard", elle est en cours — sinon ce chiffre changeait
  // selon qu'on regarde le mode simple ou le mode complet, pour les mêmes
  // missions.
  MC.m_retard = actives.filter(m => ['a_faire','acceptee'].includes(m.statut) && m.date_prevue < auj);
  MC.m_sans = actives.filter(m => m.date_prevue >= auj && !m.transporteur);
  MC.m_demain = actives.filter(m => m.date_prevue === dem);
  Object.assign(MC_TITRES, {m_auj:['Aujourd’hui', '#1A5EDB'], m_retard:['En retard', '#D92D20'], m_sans:['Sans livreur', '#0E1726'], m_demain:['Demain', '#12B76A']});
  const tuile = (cls, k, label, ic, urgent) => { const n = MC[k].length; return `<button type="button" class="mc-tuile ${n ? cls : cls + ' mc-zero'}" onclick="mcOuvrir('${k}')"><b>${n}</b><span>${label}${urgent && n ? '<small>URGENT</small>' : ''}</span>${MC_IC[ic]}</button>`; };
  return `<div class="mc">
    <h2>Missions</h2>
    <div class="mc-grille">
      ${tuile('mc-bleu', 'm_auj', 'Aujourd’hui', 'livrer')}
      ${tuile('mc-rouge', 'm_retard', 'En retard', 'pb', true)}
      ${tuile('mc-encre', 'm_sans', 'Sans livreur', 'recup')}
      ${tuile('mc-vert', 'm_demain', 'Demain', 'points')}
    </div>
    <button type="button" class="mc-nouv" onclick="openCreateMissionModal()"><span style="font-size:26px;line-height:0">+</span> Créer une mission</button>
    ${testParcoursHtml()}
    <button type="button" class="mc-mode" onclick="changerMode(false)">Tout voir (mode complet)</button>
  </div>`;
}
function mcHeure(c){ const m = String(c||'').match(/(\d{1,2})\s*h\s*(\d{0,2})/); return m ? Number(m[1]) * 60 + Number(m[2]||0) : 9999; }
function mcVille(adr){ const m = String(adr||'').match(/\b\d{5}\s+(.+)$/); return m ? m[1].trim() : ''; }
function simpleHtml(al, pr, livraisons){
  al = al || {};
  const auj = todayParisStr();
  const jour = (livraisons||[]).filter(m => m.date_prevue === auj && !['annule','refusee'].includes(m.statut));
  MC.livrer = jour.filter(m => m.type !== 'recuperation');
  MC.recup = jour.filter(m => m.type === 'recuperation');
  const pbs = [];
  if(al.incidents) pbs.push({t:`${al.incidents} incident${al.incidents>1?'s':''} ouvert${al.incidents>1?'s':''}`, s:'Panne, casse ou réclamation', go:"switchAdminTab('incidents')", l:'Traiter'});
  jour.filter(m => m.statut === 'probleme').forEach(m => { const r = m.reservation||{}; pbs.push({t:`Mission bloquée · ${escHtml(r.prenom||m.titre||'')}`, s:escHtml(m.probleme_description||m.probleme_type||'Le livreur a signalé un problème'), go:"switchAdminTab('livraisons')", l:'Voir'}); });
  if(pr && pr.points && typeof prAFaireListe === 'function'){
    prAFaireListe(pr).filter(x => x.n === 'urgent' || /^(Panne|Signalement|Retard|Stock dépassé)/.test(x.t)).forEach(x => pbs.push({t:x.t, s:x.s, html:x.b}));
  }
  const poidsPb = (x) => /^(Panne|Signalement|Mission bloquée|\d+ incident)/.test(x.t) ? 0 : /^Retard/.test(x.t) ? 1 : 2;
  pbs.sort((a, b) => poidsPb(a) - poidsPb(b));
  MC.pb = pbs;
  const reste = (l) => l.filter(m => m.statut !== 'fait').length;
  const nL = reste(MC.livrer), nR = reste(MC.recup), nP = pbs.length;
  const nPts = pr && pr.resume ? pr.resume.ouverts : 0;
  const prenom = (NOM_COMPTE || '').split(/\s+/)[0];
  const tuile = (cls, n, label, ic, go, urgent) => `<button type="button" class="mc-tuile ${n ? cls : cls + ' mc-zero'}" onclick="${go}"><b>${n}</b><span>${label}${urgent && n ? '<small>URGENT</small>' : ''}</span>${MC_IC[ic]}</button>`;
  return `
  <div class="mc">
    <h2>Bonjour${prenom ? ' ' + escHtml(prenom) : ''}</h2>
    <div class="mc-grille">
      ${tuile('mc-bleu', nL, 'À livrer aujourd’hui', 'livrer', "mcOuvrir('livrer')")}
      ${tuile('mc-encre', nR, 'À récupérer', 'recup', "mcOuvrir('recup')")}
      ${tuile('mc-rouge', nP, nP > 1 ? 'Problèmes à régler' : 'Problème à régler', 'pb', "mcOuvrir('pb')", true)}
      ${tuile('mc-vert', nPts, 'Points de retrait', 'points', "switchAdminTab('pointsretrait')")}
    </div>
    <button type="button" class="mc-nouv" onclick="goToNouvelleReservation()"><span style="font-size:26px;line-height:0">+</span> Nouvelle réservation</button>
    <button type="button" class="mc-nouv mc-qr" onclick="location.href='/prospection?visite=1'"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3M21 14v.01M14 21h3M21 18v3"/></svg> QR code · envoyer la présentation</button>
    <button type="button" class="mc-nouv mc-qr" onclick="switchAdminTab('vitres')">Clients vitres${al.vitres ? ` · ${al.vitres} à faire` : ''}</button>
    <button type="button" class="mc-mode" onclick="changerMode(false)">Tout voir (mode complet)</button>
  </div>`;
}
// Bouton « Tester le parcours » (13/12/2026) : fausse réservation + fausse
// mission donnée au livreur test (api/admin-test-resa.js, mode parcours).
function testParcoursHtml(){
  return `<div class="tp-test" style="display:flex;gap:8px;margin:10px 0 14px">
    <button type="button" class="btn btn-grey" style="flex:1" onclick="lancerTestParcours(this)">🧪 Tester le parcours</button>
    <button type="button" class="btn btn-grey" style="width:auto;padding:0 14px" title="Effacer les tests" onclick="effacerTestsParcours(this)">🗑</button>
  </div>`;
}
async function lancerTestParcours(btn){
  btn.disabled = true; const t = btn.textContent; btn.textContent = 'Création…';
  try{
    const r = await fetch(API('admin-test-resa'), {method:'POST', headers:authHeaders(), body:JSON.stringify({mode:'parcours'})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    showInfo('🧪 Fausse mission créée',
      `Réservation ${d.ref} · livraison aujourd’hui, donnée au livreur test.\n\n`+
      `1. Ouvre locair.fr/transporteur\n2. Code du livreur test : ${d.pin}\n3. Fais la mission jusqu’au bout.\n\n`+
      `Aucun client, aucun vrai livreur, aucun SMS. Le 🗑 efface tout à la fin.`);
    loadDashboard(CURRENT_DASHBOARD_PERIODE || 'jour', true);
  }catch(e){ showToast(e.message, 'error'); }
  finally{ btn.disabled = false; btn.textContent = t; }
}
async function effacerTestsParcours(btn){
  if(!confirm('Effacer toutes les réservations et missions de test ?')) return;
  btn.disabled = true;
  try{
    const r = await fetch(API('admin-test-resa'), {method:'DELETE', headers:authHeaders()});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    showToast(d.deleted ? `${d.deleted} test${d.deleted>1?'s':''} effacé${d.deleted>1?'s':''}` : 'Aucun test à effacer', 'success');
    loadDashboard(CURRENT_DASHBOARD_PERIODE || 'jour', true);
  }catch(e){ showToast(e.message, 'error'); }
  finally{ btn.disabled = false; }
}
function mcFermer(){ const f = document.getElementById('mc-feuille'); if(f) f.remove(); document.body.style.overflow = ''; }
function mcOuvrir(quoi){
  mcFermer();
  const titres = Object.assign({livrer:['À livrer', '#1A5EDB'], recup:['À récupérer', '#0E1726'], pb:['À régler', '#D92D20']}, MC_TITRES);
  const [titre, coul] = titres[quoi];
  const liste = MC[quoi] || [];
  let corps;
  if(quoi === 'pb'){
    corps = liste.map(x => `<div class="mc-carte"><p class="t" style="font-size:20px">${x.t}</p><p class="s">${x.s}</p>
      <div class="mc-btns">${x.go ? `<button type="button" class="bl" onclick="mcFermer();${x.go}">${x.l}</button>` : (x.html||'').split('<button type="button"').join('<button type="button" class="bl"')}</div></div>`).join('');
  }else{
    const tri = liste.slice().sort((a, b) => (a.statut === 'fait') - (b.statut === 'fait') || String(a.date_prevue||'').localeCompare(String(b.date_prevue||'')) || mcHeure(a.creneau) - mcHeure(b.creneau));
    corps = tri.map(m => {
      const r = m.reservation || {}, autre = m.type === 'autre';
      const nom = autre ? (m.titre || 'Mission') : (r.prenom || r.nom || 'Client');
      const adr = autre ? m.adresse_libre : r.adresse;
      const ville = mcVille(adr);
      const tel = String(r.tel||'').replace(/[^\d+]/g, '');
      const fait = m.statut === 'fait';
      const qui = m.transporteur ? m.transporteur.nom : 'Personne n’y va encore';
      return `<div class="mc-carte${fait ? ' ok' : ''}">
        <p class="h">🕘 ${m.date_prevue && m.date_prevue !== todayParisStr() ? escHtml(dateFrCourte(m.date_prevue)) + ' · ' : ''}${escHtml(m.creneau || 'Aujourd’hui')}${fait ? ' · ✓ Fait' : ''}</p>
        <p class="t">${escHtml(nom)}${ville ? ' <span style="color:#1A5EDB">·</span> ' + escHtml(ville) : ''}</p>
        <p class="s">${({livraison:'Livraison', recuperation:'Récupération', changement:'Remplacement', autre:'Mission libre'})[m.type] || ''} · ${escHtml(qui)}</p>
        ${fait ? '' : `<div class="mc-btns">
          ${tel ? `<a href="tel:${escHtml(tel)}">📞 Appeler</a>` : ''}
          ${adr ? `<a class="bl" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(adr)}">➤ Y aller</a>` : ''}
          ${m.transporteur ? '' : `<button type="button" class="cl" onclick="mcFermer();switchAdminTab('livraisons')">Choisir</button>`}
        </div>`}
      </div>`;
    }).join('');
  }
  const reste = quoi === 'pb' ? liste.length : liste.filter(m => m.statut !== 'fait').length;
  const f = document.createElement('div');
  f.id = 'mc-feuille'; f.className = 'mc-feuille';
  f.innerHTML = `<div class="mc-feuille-in" style="--mc:${coul}">
    <button type="button" class="mc-retour" onclick="mcFermer()">← Retour</button>
    <h3><i></i>${titre} · ${reste}</h3>
    ${corps || `<p class="mc-vide">✓ Rien à faire</p>`}
  </div>`;
  document.body.appendChild(f);
  document.body.style.overflow = 'hidden';
}
document.addEventListener('keydown', e => { if(e.key === 'Escape') mcFermer(); });
async function loadDashboard(periode, silent){
  CURRENT_DASHBOARD_PERIODE = periode;
  const zone = document.getElementById('tab-accueil');
  if(!silent) zone.innerHTML = loading();
  try{
    const [dr, lr, tr, ar, pr] = await Promise.all([
      fetch(API('admin-dashboard'), {method:'POST', headers:authHeaders(), body:JSON.stringify({periode})}),
      fetch(API('admin-livraisons'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list'})}),
      fetch(API('admin-transporteurs'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list'})}),
      // Cockpit du jour (maquette Figma validée le 25/11/2026) : alertes + points de retrait.
      fetch(API('admin-alerts'), {method:'POST', headers:authHeaders(), body:'{}'}).catch(() => null),
      fetch(API('admin-points-retrait'), {method:'POST', headers:authHeaders(), body:'{}'}).catch(() => null),
    ]);
    const alertes = ar && ar.ok ? await ar.json().catch(() => ({})) : {};
    const prData = pr && pr.ok ? await pr.json().catch(() => null) : null;
    if(prData && prData.points) PR_DATA = prData;
    const d = await dr.json();
    if(!dr.ok) throw new Error(d.error||'Erreur serveur');
    const ld = await lr.json().catch(()=>({livraisons:[]}));
    // Nécessaire pour pouvoir assigner un transporteur directement depuis le
    // board "Aujourd'hui" (voir boardRowHtml) sans changer d'onglet.
    const td = await tr.json().catch(()=>null);
    if(td) TRANSPORTEURS_CACHE = td.transporteurs || TRANSPORTEURS_CACHE;
    const pct = Math.round((d.taux_occupation||0)*100);
    // En vue agrégée ("Toutes les villes"), le board du jour et l'occupation
    // par ville n'ont de sens que ville par ville — remplacés par le tableau
    // de répartition par_ville plutôt que d'afficher les chiffres d'une
    // seule zone sous une étiquette "toutes villes" trompeuse.
    // Ce qui se passe AUJOURD'HUI (board opérationnel, actionnable) passe
    // avant le rétroviseur d'hier — un centre de pilotage montre d'abord ce
    // qu'il y a à faire maintenant, les chiffres de la veille viennent après.
    const simple = modeSimple();
    zone.innerHTML = `
      <div id="acc-simple" data-mode="simple" class="${simple ? '' : 'hidden'}">${simpleHtml(alertes, prData, ld.livraisons||[])}</div>
      <div id="acc-complet" data-mode="complet" class="${simple ? 'hidden' : ''}">
      <button type="button" class="mc-mode" style="margin:0 0 12px auto;text-align:right" onclick="changerMode(true)">← Mode simple</button>
      ${cockpitHtml(d, alertes, prData)}
      <div style="display:flex;gap:10px;margin-bottom:16px;align-items:stretch">
        <button class="btn btn-blue a-cta-tile" onclick="goToNouvelleReservation()" style="flex:1">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="5.5" y="4.5" width="13" height="16" rx="2"/><path d="M9 4.5V4a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 4v.5"/><path d="M9 13h6M12 10v6"/></svg>
          <span>Nouvelle réservation</span>
        </button>
        <div class="a-quick-wrap">
          <button class="a-quick-btn" onclick="toggleQuickMenu(event)" title="Mission · Prolongation">
            <span class="a-quick-plus">+</span>
            <span style="font-size:11px;opacity:.8">Actions</span>
          </button>
          <div class="a-quick-menu" id="a-quick-menu">
            <button onclick="closeQuickMenu();openCreateMissionModal()">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="1" y="6" width="14" height="11" rx="1"/><path d="M15 9h4l3 3v5h-7z"/><circle cx="6" cy="19" r="2"/><circle cx="17.5" cy="19" r="2"/></svg>
              Créer une mission
            </button>
            <button onclick="closeQuickMenu();goToProlongation()">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/><path d="M12 14v4M10 16h4"/></svg>
              Prolonger une location
            </button>
          </div>
        </div>
      </div>
      ${testParcoursHtml()}
      ${d.agregat ? '' : boardHtml(ld.livraisons||[])}
      ${morningBannerHtml(d.hier)}
      <div class="periods">
        <button class="${periode==='jour'?'on':''}" onclick="loadDashboard('jour')">Jour</button>
        <button class="${periode==='7j'?'on':''}" onclick="loadDashboard('7j')">7 jours</button>
        <button class="${periode==='30j'?'on':''}" onclick="loadDashboard('30j')">30 jours</button>
        <button class="${periode==='mois'?'on':''}" onclick="loadDashboard('mois')">Ce mois</button>
      </div>
      <div class="stat-grid">
        <div class="stat-tile feat" style="grid-column:span 2"><div class="ic">${IC_EURO_LG}</div><div class="n">${eurosMilliers(d.ca_euros)}</div><div class="l">Chiffre d'affaires</div><span class="deco" aria-hidden="true">${IC_EURO_DECO}</span></div>
        <div class="stat-tile"><div class="ic">${IC_RECEIPT_LG}</div><div class="n">${d.nb_reservations||0}</div><div class="l">Réservations</div></div>
        <div class="stat-tile"><div class="ic">${IC_CART_LG}</div><div class="n">${eurosMilliers(d.panier_moyen_euros)}</div><div class="l">Panier moyen</div></div>
        <div class="stat-tile"><div class="ic">${IC_CHART_LG}</div><div class="n">${pct}%</div><div class="l">Occupation (${d.unites_occupees}/${d.flotte_totale}${d.agregat?' · toutes villes':' à '+escHtml(d.ville||'')})</div></div>
        <div class="stat-tile ${d.incidents_ouverts>0?'warn':''}"><div class="ic">${IC_WARN_LG}</div><div class="n">${d.incidents_ouverts||0}</div><div class="l">Incidents ouverts</div></div>
        <div class="stat-tile gold" style="grid-column:1/-1"><div class="ic">${IC_CHART_LG}</div><div class="n">${eurosMilliers(d.ca_total_euros)}</div><div class="l">CA total généré (depuis le début)</div><span class="deco" aria-hidden="true">${IC_CHART_DECO}</span></div>
      </div>
      <div style="text-align:right;margin-top:-6px"><button class="btn btn-grey" onclick="openExportComptable()">${IC_CHART} Export comptable</button></div>
      <div id="previsions-zone"></div>
      ${dashboardParcHtml(d.parc)}
      ${dashboardLogistiqueHtml(d.logistique)}
      ${dashboardPartenairesHtml(d.partenaires)}
      ${d.agregat ? parVilleTableHtml(d.par_ville||[]) : ''}
      </div>
    `;
    ckOutlookEtat();
    // Chargée à part (pas dans le Promise.all principal) : c'est un
    // complément, pas une donnée critique — inutile de retarder l'affichage
    // du reste du tableau de bord si elle est lente.
    loadPrevisions();
  }catch(e){
    zone.innerHTML = `<p class="empty">Erreur de chargement.</p><p class="empty" style="font-size:11px;opacity:.6;word-break:break-word">${escHtml(e.message||'')}</p><button class="btn btn-blue btn-block" style="margin-top:10px" onclick="loadDashboard(CURRENT_DASHBOARD_PERIODE)">↻ Réessayer</button>`;
  }
}
// Blocs 3/5/6 du Module 7 — état du parc, logistique, partenaires. Un simple
// clic sur le titre amène directement à l'onglet concerné (Stock/Livraisons/
// Partenaires), même logique que le reste du tableau de bord.
function dashboardParcHtml(parc){
  if(!parc) return '';
  return `
    <div class="card">
      <h2 style="cursor:pointer" onclick="switchAdminTab('stock')">📦 État du parc →</h2>
      <div class="stat-grid" style="margin-top:10px">
        <div class="stat-tile"><div class="n" style="color:var(--green)">${parc.disponibles}</div><div class="l">Disponibles</div></div>
        <div class="stat-tile"><div class="n" style="color:var(--blue)">${parc.en_location}</div><div class="l">En location</div></div>
        <div class="stat-tile"><div class="n" style="color:var(--amber)">${parc.en_preparation}</div><div class="l">En préparation</div></div>
        <div class="stat-tile"><div class="n" style="color:var(--amber)">${parc.en_maintenance}</div><div class="l">En maintenance</div></div>
        <div class="stat-tile ${parc.hors_service>0?'warn':''}"><div class="n">${parc.hors_service}</div><div class="l">Indisponibles</div></div>
      </div>
    </div>`;
}
function dashboardLogistiqueHtml(logistique){
  if(!logistique) return '';
  const tiles = [
    {n:logistique.missions_en_cours, l:'Missions en cours', ic:IC_TRUCK, cls:'', fn:"switchAdminTab('livraisons')"},
    {n:logistique.missions_terminees_periode, l:'Terminées (période)', ic:IC_CHECK, cls:'', fn:"switchAdminTab('livraisons')"},
    {n:logistique.missions_en_retard, l:'En retard', ic:IC_SIREN, cls:logistique.missions_en_retard>0?'warn':'ok', fn:'goToRetards()'},
    {n:logistique.problemes_signales, l:'Problèmes signalés', ic:IC_SHIELD, cls:logistique.problemes_signales>0?'warn':'ok', fn:"switchAdminTab('livraisons')"},
  ];
  if(logistique.missions_fait_total!=null) tiles.push({n:logistique.missions_fait_total, l:'Missions total (site)', ic:IC_CHART, cls:'', fn:"switchAdminTab('livraisons')", title:"Chiffre à utiliser pour '+ X clients livrés' sur le site public"});
  return `
    <div class="card">
      <h2 style="cursor:pointer" onclick="switchAdminTab('livraisons')">🚚 Logistique →</h2>
      <div class="dsh-stats">
        ${tiles.map(t => `
          <div class="dsh-stat ${t.cls}" ${t.title?`title="${t.title}"`:''} onclick="${t.fn}">
            <span class="dsh-ic">${t.ic}</span>
            <div class="n">${t.n}</div>
            <div class="l">${t.l}</div>
          </div>`).join('')}
      </div>
    </div>`;
}
function dashboardPartenairesHtml(partenaires){
  if(!partenaires) return '';
  const cells = [
    {n:partenaires.partenaires_actifs, l:'Ambassadeurs actifs'},
    {n:partenaires.commandes_periode, l:'Commandes (période)'},
    {n:partenaires.commissions_a_valider, l:'Commissions à valider', warn:partenaires.commissions_a_valider>0},
    {n:partenaires.commissions_payees_periode, l:'Commissions payées (période)'},
  ];
  return `
    <div class="dsh-amb">
      <div class="dsh-amb-head" onclick="switchAdminTab('partenaires')">
        <span class="dsh-ic">${IC_HANDSHAKE}</span>
        <h2 class="dsh-amb-title">Ambassadeurs</h2>
      </div>
      <div class="dsh-amb-grid">
        ${cells.map(c => `
          <div>
            <div class="n ${c.warn?'warn':''}">${c.n}</div>
            <div class="l">${c.l}</div>
          </div>`).join('')}
      </div>
    </div>`;
}
function parVilleTableHtml(parVille){
  if(!parVille.length) return '';
  return `
    <div class="card">
      <h2>Répartition par ville</h2>
      ${parVille.map(v => `
        <div class="row-item">
          <div class="row-top">
            <span class="row-title">${countryFlag(v.country_code)} ${escHtml(v.ville)}</span>
            <span class="chip ${v.incidents_ouverts>0?'probleme':'actif'}">${Math.round((v.taux_occupation||0)*100)}% occ.</span>
          </div>
          <div class="row-meta">${eurosMilliers(v.ca_euros)} · ${v.nb_reservations||0} réservation${v.nb_reservations>1?'s':''} · ${v.unites_occupees}/${v.flotte_totale} climatiseurs</div>
          ${v.incidents_ouverts>0?`<div class="row-meta" style="color:var(--red);font-weight:700">🧯 ${v.incidents_ouverts} incident${v.incidents_ouverts>1?'s':''} ouvert${v.incidents_ouverts>1?'s':''}</div>`:''}
        </div>`).join('')}
    </div>`;
}

// ── Board du jour (installations / récupérations) ────────────────────────────
// Vue opérationnelle "coup d'œil" — seulement ce qui sert à exécuter la
// journée (créneau, client, adresse, unité, livreur assigné, statut). Pas la
// durée de location, pas l'email, pas le prix : ça, c'est le rôle de l'onglet
// Réservations, pas celui d'un board logistique du jour.
// Petites icônes vectorielles réutilisées pour les métadonnées de plusieurs
// écrans (board du jour, fiches réservation...) — remplace les emojis
// (📍❄️👤📅) au fil du chantier UX, demande d'Aly. Un seul point de réglage
// par icône plutôt qu'un SVG dupliqué à chaque endroit.
const BOARD_IC_PIN = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-1px;flex-shrink:0;opacity:.6"><path d="M21 10c0 7-9 13-9 13S3 17 3 10a9 9 0 0 1 18 0Z"/><circle cx="12" cy="10" r="3"/></svg>';
const BOARD_IC_SNOW = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-1px;flex-shrink:0;opacity:.6"><line x1="12" y1="2" x2="12" y2="22"/><line x1="4.5" y1="7" x2="19.5" y2="17"/><line x1="19.5" y1="7" x2="4.5" y2="17"/></svg>';
const BOARD_IC_PERSON = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-1px;flex-shrink:0;opacity:.6"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>';
const BOARD_IC_CAL = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0;opacity:.7"><rect x="3.5" y="4.5" width="17" height="16" rx="2"/><path d="M3.5 9.5h17M8 3v3M16 3v3"/></svg>';
function boardRowHtml(m){
  const res = m.reservation || {};
  const isAutre = m.type === 'autre';
  const nom = isAutre ? (m.titre || 'Mission libre') : ((res.prenom||'')+' '+(res.nom||''));
  const adresse = isAutre ? (m.adresse_libre||'—') : (res.adresse||'—');
  const numeros = (m.appareil_numeros||[]).join(', ');
  // Le board du matin affichait "Non assigné" en texte figé — vu en premier
  // chaque jour, c'était pourtant l'écran le plus mal placé pour agir : il
  // fallait mémoriser la mission, aller dans Livraisons, la retrouver dans
  // une liste plus longue, puis assigner. Select direct ici, même pattern
  // que Réservations (agentLineHtml) et Livraisons (renderLivraisons).
  const transpBit = m.transporteur ? escHtml(m.transporteur.nom) : `<select onchange="assignTransporteur(${m.id}, this.value, this)" style="border-color:var(--red);border-width:1.5px;width:auto;min-width:130px;margin-bottom:0;padding:6px 9px;font-size:12.5px">${['<option value="">Non assigné</option>'].concat((typeof TRANSPORTEURS_CACHE!=='undefined'?TRANSPORTEURS_CACHE:[]).map(t=>`<option value="${t.id}">${escHtml(t.nom)}</option>`)).join('')}</select>`;
  return `
    <div class="row-item" style="padding:12px 14px;margin-bottom:8px">
      <div class="row-top">
        <span class="row-title">${escHtml(m.creneau||'—')} · ${escHtml(nom)}</span>
        <span class="chip ${m.statut}">${LIV_LABEL[m.statut]||m.statut}</span>
      </div>
      <div class="row-meta">${BOARD_IC_PIN} ${escHtml(adresse)}</div>
      <div class="row-meta" style="display:flex;flex-wrap:wrap;align-items:center;gap:12px;margin-top:2px">
        ${numeros?`<span>${BOARD_IC_SNOW} N°${escHtml(numeros)}</span>`:''}
        <span style="display:flex;align-items:center;gap:4px">${BOARD_IC_PERSON} ${transpBit}</span>
      </div>
    </div>`;
}
// Le code postal est déjà présent dans l'adresse (le site utilise l'autocomplete
// officiel BAN, qui renvoie "12 Rue de la Paix 06000 Nice") — pas besoin d'un
// champ séparé. Grouper par code postal aide à visualiser les missions qui se
// trouvent dans la même zone, sans dépendre d'une API de routage payante.
function postalCode(adresse){
  const m = String(adresse||'').match(/\b(\d{5})\b/);
  return m ? m[1] : null;
}
function groupByPostal(items, getAdresse){
  const groups = {};
  items.forEach(m => {
    const cp = postalCode(getAdresse(m)) || 'Autre';
    (groups[cp] = groups[cp] || []).push(m);
  });
  return Object.keys(groups).sort().map(cp => ({cp, items: groups[cp]}));
}
function boardSectionHtml(items){
  return groupByPostal(items, m => m.type==='autre' ? m.adresse_libre : (m.reservation||{}).adresse).map(g => `
    <div class="row-meta" style="font-size:11px;color:var(--grey-soft);font-weight:700;margin:10px 0 6px 2px">📮 ${escHtml(g.cp)} (${g.items.length})</div>
    ${g.items.map(boardRowHtml).join('')}`).join('');
}
function boardHtml(livraisons){
  const todayStr = todayParisStr();
  const today = (livraisons||[]).filter(m => m.date_prevue===todayStr && m.statut!=='annule' && m.statut!=='refusee');
  const installs   = today.filter(m => m.type==='livraison');
  const pickups    = today.filter(m => m.type==='recuperation');
  const changements = today.filter(m => m.type==='changement');
  const autres     = today.filter(m => m.type==='autre');
  if(!installs.length && !pickups.length && !changements.length && !autres.length) return '';
  return `
    <div class="card">
      <h2>📋 Aujourd'hui</h2>
      ${installs.length?`<div class="row-meta" style="font-weight:700;text-transform:uppercase;font-size:11px;letter-spacing:.05em;margin-bottom:4px">🏠 Installations (${installs.length})</div>${boardSectionHtml(installs)}`:''}
      ${pickups.length?`<div class="row-meta" style="font-weight:700;text-transform:uppercase;font-size:11px;letter-spacing:.05em;margin:${installs.length?'16px':'0'} 0 4px">🔄 Récupérations (${pickups.length})</div>${boardSectionHtml(pickups)}`:''}
      ${changements.length?`<div class="row-meta" style="font-weight:700;text-transform:uppercase;font-size:11px;letter-spacing:.05em;margin:${(installs.length||pickups.length)?'16px':'0'} 0 4px">${IC_CYCLE} Remplacements (${changements.length})</div>${boardSectionHtml(changements)}`:''}
      ${autres.length?`<div class="row-meta" style="font-weight:700;text-transform:uppercase;font-size:11px;letter-spacing:.05em;margin:${(installs.length||pickups.length||changements.length)?'16px':'0'} 0 4px">🧳 Missions libres (${autres.length})</div>${boardSectionHtml(autres)}`:''}
    </div>`;
}

// ── Bandeau matinal (performances de la veille) ──────────────────────────────
// Message provisoire — Aly précisera le texte définitif plus tard. Affiché une
// seule fois par jour (marqueur localStorage daté), pas à chaque rechargement.
function morningBannerHtml(hier){
  if(!hier) return '';
  const todayStr = todayParisStr();
  if(localStorage.getItem('a_morning_seen') === todayStr) return '';
  const incidentsTxt = hier.incidents>0 ? `, ${hier.incidents} incident${hier.incidents>1?'s':''}` : '';
  return `
    <div class="morning-banner" id="morning-banner-el">
      <button class="mb-close" onclick="dismissMorningBanner()">✕</button>
      <div class="mb-title">Bonjour ${escHtml(NOM_COMPTE || "l'équipe")}</div>
      <div class="mb-text">Hier : ${(hier.ca_euros||0).toFixed(0)} € de CA, ${hier.nb_reservations||0} réservation${(hier.nb_reservations||0)>1?'s':''}, ${hier.missions_terminees||0} mission${(hier.missions_terminees||0)>1?'s':''} terminée${(hier.missions_terminees||0)>1?'s':''}${incidentsTxt}.</div>
    </div>`;
}
function dismissMorningBanner(){
  localStorage.setItem('a_morning_seen', todayParisStr());
  const el = document.getElementById('morning-banner-el');
  if(el) el.remove();
}

// ── Rappel virements du lundi ─────────────────────────────────────────────────
// Purement côté client (pas d'appel serveur) : chaque lundi à partir de 8h,
// tant qu'il n'a pas été vu ou traité CE lundi précis (marqueur localStorage
// daté sur le lundi courant, pas juste "aujourd'hui" — sinon il réapparaîtrait
// les autres jours de la même semaine après un rechargement). Complète
// l'alerte réactive existante ("virement demandé par le livreur") par un
// rappel proactif hebdomadaire, même si personne n'a rien demandé.
function currentMondayKey(){
  // Date-calendrier de Paris (minuit UTC de ce jour-là), jamais l'heure locale
  // du navigateur — sinon cette clé (et donc le lundi détecté) pouvait se
  // décaler d'un jour pour un admin hors du fuseau de Paris.
  const d = new Date(todayParisStr() + 'T00:00:00Z');
  const day = d.getUTCDay(); // 0=dimanche .. 6=samedi
  const diffToMonday = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + diffToMonday);
  return d.toISOString().slice(0, 10);
}
function renderVirementMondayBanner(){
  const zone = document.getElementById('virement-monday-banner-zone');
  if(!zone) return;
  const isMondayMorningOrLater = parisWeekday() === 1 && parisNowHM().h >= 8;
  const mondayKey = currentMondayKey();
  if(!isMondayMorningOrLater || localStorage.getItem('a_virement_monday_seen') === mondayKey){
    zone.innerHTML = '';
    return;
  }
  zone.innerHTML = `
    <div class="morning-banner" id="virement-monday-banner-el" style="background:linear-gradient(150deg,var(--blue) 0%,var(--blue-d) 60%,var(--navy) 100%)">
      <button class="mb-close" onclick="dismissVirementMondayBanner()">✕</button>
      <div class="mb-title">${IC_EURO} C'est lundi</div>
      <div class="mb-text">Pense aux virements de la semaine (transporteurs et ambassadeurs).</div>
      <button class="btn btn-blue btn-block" style="margin-top:14px" onclick="goToVirements()">Voir les virements à faire →</button>
    </div>`;
}
function dismissVirementMondayBanner(){
  localStorage.setItem('a_virement_monday_seen', currentMondayKey());
  document.getElementById('virement-monday-banner-el')?.remove();
}
function goToVirements(){
  dismissVirementMondayBanner();
  switchAdminTab('virements');
}

// ── CHECKLIST BOX ────────────────────────────────────────────────────────────
// Vue journalière, par transporteur, du matériel à récupérer au box avant de
// partir en tournée — même calcul que côté transporteur (api/_lib/checklistBox.js),
// synchronisé avec les missions du jour sélectionné. Lecture seule ici : la
// prise en charge (validation) reste un geste du transporteur lui-même.
let CHECKLIST_DATE = todayParisStr();
async function loadChecklistBox(silent){
  const zone = document.getElementById('tab-checklist');
  if(!silent) zone.innerHTML = loading();
  try{
    const r = await fetch(API('admin-checklist'), {method:'POST', headers:authHeaders(), body:JSON.stringify({date:CHECKLIST_DATE})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    CHECKLIST_DATE = d.date;
    renderChecklistBox(d);
  }catch(e){
    zone.innerHTML = `<p class="empty">Erreur : ${escHtml(e.message)}</p><button class="btn btn-blue btn-block" style="margin-top:10px" onclick="loadChecklistBox()">↻ Réessayer</button>`;
  }
}
function changeChecklistDate(delta){
  const d = new Date(CHECKLIST_DATE+'T00:00:00');
  d.setDate(d.getDate()+delta);
  CHECKLIST_DATE = d.toISOString().slice(0,10);
  loadChecklistBox();
}
function renderChecklistBox(d){
  const zone = document.getElementById('tab-checklist');
  const dateLabel = new Date(d.date+'T00:00:00').toLocaleDateString('fr-FR', {weekday:'long', day:'numeric', month:'long'});
  const header = `
    <div class="card" style="margin-bottom:16px">
      <div style="display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:10px">
        <button class="btn btn-grey" style="min-height:44px" onclick="changeChecklistDate(-1)">← Veille</button>
        <h2 style="text-transform:capitalize;margin:0;text-align:center">${BOARD_IC_CAL} ${escHtml(dateLabel)}</h2>
        <button class="btn btn-grey" style="min-height:44px" onclick="changeChecklistDate(1)">Lendemain →</button>
      </div>
    </div>`;
  if(!d.checklists.length){
    zone.innerHTML = header + '<p class="empty">Aucune mission ce jour-là.</p>';
    return;
  }
  // Les transporteurs pas encore passés au box (rien à vérifier de leur côté)
  // remontent en premier — c'est sur eux qu'il faut garder l'œil avant leur
  // départ, pas sur ceux déjà pris en charge et donc déjà réglés pour la
  // journée.
  const sorted = [...d.checklists].sort((a,b) => (a.validated?1:0)-(b.validated?1:0));
  zone.innerHTML = header + sorted.map(c => {
    const climatiseurPills = c.climatiseurs.map(x =>
      `<span class="chip en_location">${BOARD_IC_SNOW} n°${x.numero}${x.kit==='velux'?' '+IC_WINDOW:''}</span>`).join('');
    // Emoji conservés ici volontairement (pas vectorisés) : ce sont de vrais
    // pictogrammes d'objets physiques dans un sac de transport (calfeutrage,
    // vidange, microfibre…), pas des icônes d'action décoratives — même
    // logique que les drapeaux pays (COUNTRY_META) laissés tels quels.
    const items = [];
    if(c.kits.universel) items.push(`🧰 ${c.kits.universel} kit${c.kits.universel>1?'s':''} calfeutrage universel`);
    if(c.kits.velux) items.push(`🪟 ${c.kits.velux} kit${c.kits.velux>1?'s':''} calfeutrage Vélux`);
    if(c.install_count){
      items.push(`🧵 ${c.install_count} rouleau${c.install_count>1?'x':''} velcro`);
      items.push(`✉️ ${c.install_count} enveloppe${c.install_count>1?'s':''} Loc'Air`);
    }
    if(c.fixe){
      items.push(`🛒 ${c.fixe.diable} diable`);
      items.push(`🎒 ${c.fixe.sac_transport} sac de transport`);
      items.push(`🪣 ${c.fixe.bac_vidange_petit} bac vidange (petit)`);
      items.push(`🪣 ${c.fixe.bac_vidange_grand} bac vidange (grand)`);
      items.push(`🧷 ${c.fixe.velcro_secours} velcro de secours`);
      items.push(`🧽 ${c.fixe.microfibre} microfibre`);
      items.push(`🧻 ${c.fixe.lingette} boîte de lingettes`);
    }
    return `
      <div class="card" style="margin-bottom:14px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;flex-wrap:wrap;gap:8px">
          <span style="font-family:var(--disp);font-weight:600;font-size:17px">${BOARD_IC_PERSON} ${escHtml(c.nom)}</span>
          <span class="chip ${c.validated?'actif':'a_faire'}">${c.validated?IC_CHECK+' Prise en charge':IC_CLOCK+' Pas encore prise en charge'}</span>
        </div>
        <div class="row-meta" style="margin-bottom:10px">${c.nb_missions} mission${c.nb_missions>1?'s':''}</div>
        ${climatiseurPills?`<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px">${climatiseurPills}</div>`:''}
        ${items.length?`<div class="mission-meta-grid" style="border-top:none;padding-top:0;margin-top:0">${items.map(it=>`<div class="mission-meta-item">${it}</div>`).join('')}</div>`:''}
      </div>`;
  }).join('');
}

// ── STOCK ─────────────────────────────────────────────────────────────────────
const APPAREIL_STATUT_LABEL = {disponible:'Disponible', panne:'En panne', maintenance:'Maintenance', nettoyage:'Nettoyage', loue:'Loué', vendu:'Vendu'};
const APPAREIL_STATUT_CHIP  = {disponible:'actif', panne:'annulee', maintenance:'a_faire', nettoyage:'a_faire', loue:'en_location', vendu:'terminee'};
// Texte pur (pas d'icône ici) : réutilisé tel quel dans l'export CSV du
// Stock (exportStockCsv) — y injecter du HTML casserait le fichier exporté.
// Les icônes sont ajoutées séparément à l'affichage via LOCALISATION_ICON.
const LOCALISATION_LABEL = {stock_principal:'Stock principal', vehicule_transporteur:'Véhicule transporteur', chez_client:'Chez le client', maintenance:'Maintenance', autre:'Autre'};
const LOCALISATION_ICON = {stock_principal:BOARD_IC_PIN, vehicule_transporteur:IC_TRUCK, chez_client:IC_HOME, maintenance:IC_TOOL};
const MOUVEMENT_TYPE_LABEL = {
  entree_parc:'Entrée dans le parc', attribution_reservation:'Attribution réservation',
  preparation_livraison:'Préparation livraison', depart_entrepot:'Départ entrepôt',
  livraison_client:'Livraison client', installation:'Installation', recuperation:'Récupération',
  retour_stockage:'Retour stockage', passage_maintenance:'Passage maintenance',
  remise_disponibilite:'Remise en disponibilité', autre:'Autre',
};

let STOCK_FILTRES = {};
let STOCK_SELECTION_MODE = false;
let STOCK_SELECTION = new Set();
// ── Offre Privilège (Step 2) : l'admin fixe le prix d'une offre déjà
// détectée par le cron quotidien — tant qu'aucun prix n'est fixé, le client
// ne voit rien. Réservé aux rôles finances, comme les virements.
let OFFRES_PRIVILEGE_CACHE = [];
let STOCK_APPAREILS_CACHE = [];
function offresPrivilegeHtml(){
  if(!OFFRES_PRIVILEGE_CACHE.length) return '';
  return `
    <div class="card">
      <h2>${IC_STAR} Offres Privilège</h2>
      <p class="sub" style="margin-bottom:12px">Ces climatiseurs ont été très loués et sont actuellement chez un client — tu peux leur proposer de les garder au lieu de les rendre.</p>
      ${OFFRES_PRIVILEGE_CACHE.map(o => `
        <div class="row-item">
          <div class="row-top">
            <span class="row-title">Climatiseur n°${o.appareil?.numero ?? '—'}</span>
            <span class="chip ${o.statut==='acceptee'?'terminee':(o.statut==='proposee'?'en_location':'a_faire')}">${o.statut==='acceptee'?'Achetée par le client':(o.statut==='proposee'?'Proposée au client':'En attente de prix')}</span>
          </div>
          <div class="row-meta">${o.nb_locations} locations effectuées${o.reservation?' · '+escHtml((o.reservation.prenom||'')+' '+(o.reservation.nom||''))+' ('+escHtml(o.reservation.ref||'')+')':''}</div>
          ${o.statut==='proposee'||o.statut==='acceptee'?`<div class="row-meta">Prix ${o.statut==='acceptee'?'payé':'proposé'} : ${euros(o.prix_vente_cents)}</div>`:''}
          <div class="row-actions">
            ${o.statut==='eligible'?`<button class="btn btn-blue" onclick="genererOffrePrivilege(${o.id}, ${o.appareil?.numero ?? 0})">Fixer un prix et proposer</button>`:''}
            ${o.statut==='eligible'||o.statut==='proposee'?`<button class="btn btn-grey" onclick="annulerOffrePrivilege(${o.id})">Retirer l'offre</button>`:''}
            ${o.statut==='acceptee'?`<button class="btn btn-red" onclick="rembourserOffrePrivilege(${o.id}, ${o.appareil?.numero ?? 0}, ${o.prix_vente_cents})">${IC_CARD} Rembourser l'achat</button>`:''}
          </div>
        </div>`).join('')}
    </div>`;
}
// Tarif standard de l'Offre Privilège, le même pour tous les climatiseurs —
// pré-rempli pour ne pas avoir à le ressaisir à chaque fois, mais reste
// modifiable si un cas particulier le justifie.
const OFFRE_PRIVILEGE_PRIX_DEFAUT_EUROS = 350;
function genererOffrePrivilege(id, numero){
  promptAction({title:`Climatiseur n°${numero} — Offre Privilège`, label:'Prix de vente (€)', value:String(OFFRE_PRIVILEGE_PRIX_DEFAUT_EUROS)}, async (value) => {
    const prix = parseFloat((value||'').replace(',','.'));
    if(!prix || prix<=0) return showToast('Prix invalide', 'error');
    try{
      const r = await fetch(API('admin-offres-privilege'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'proposer', id, prix_vente_cents:Math.round(prix*100)})});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      loadStock();
      showToast('Offre proposée au client', 'success');
    }catch(e){ showToast(e.message, 'error'); }
  });
}
function annulerOffrePrivilege(id){
  confirmAction("Retirer cette offre ? Le client ne la verra plus (ou plus du tout, si elle n'a jamais été proposée).", async () => {
    try{
      const r = await fetch(API('admin-offres-privilege'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'annuler', id})});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      loadStock();
      showToast('Offre retirée', 'success');
    }catch(e){ showToast(e.message, 'error'); }
  });
}
// Rembourse un achat Offre Privilège déjà payé (le client change d'avis).
// Même logique que rembourserReservation : ne fait que déclencher Stripe +
// l'historiser ici — c'est le webhook charge.refunded qui remet ensuite le
// climatiseur "disponible" et l'offre "refusee" une fois confirmé par Stripe.
function rembourserOffrePrivilege(id, numero, prixCents){
  closeModal();
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'modal-overlay-el';
  overlay.innerHTML = `
    <div class="modal-box" style="max-width:400px">
      <h2 style="margin-bottom:6px">${IC_CARD} Rembourser l'achat</h2>
      <p class="sub" style="margin-bottom:16px">Climatiseur n°${numero} — l'argent repart vraiment vers le client via Stripe. Une fois confirmé, l'appareil redevient disponible dans le parc.</p>
      <label for="remb-op-montant">Montant à rembourser (€)</label>
      <input type="text" inputmode="decimal" id="remb-op-montant" value="${(prixCents/100).toFixed(2)}"/>
      <label for="remb-op-raison" style="margin-top:14px">Raison (obligatoire)</label>
      <textarea id="remb-op-raison" rows="3" placeholder="Ex. le client a changé d'avis…"></textarea>
      <div class="modal-actions" style="margin-top:14px">
        <button class="btn btn-grey">Annuler</button>
        <button class="btn btn-red">Rembourser</button>
      </div>
      <div class="err" id="remb-op-err"></div>
    </div>`;
  document.body.appendChild(overlay);
  const [cancelBtn, okBtn] = overlay.querySelectorAll('.modal-actions .btn');
  cancelBtn.onclick = closeModal;
  okBtn.onclick = async () => {
    const montant = parseFloat(document.getElementById('remb-op-montant').value.replace(',','.'));
    const raison = document.getElementById('remb-op-raison').value.trim();
    const errEl = document.getElementById('remb-op-err');
    errEl.style.display = 'none';
    if(!montant || montant <= 0){ errEl.textContent = 'Montant invalide'; errEl.style.display='block'; return; }
    if(!raison){ errEl.textContent = 'Indique la raison du remboursement'; errEl.style.display='block'; return; }
    okBtn.disabled = true;
    try{
      const resp = await fetch(API('admin-offres-privilege'), {method:'POST', headers:authHeaders(), body:JSON.stringify({
        action:'rembourser', id, montant_cents: Math.round(montant*100), raison,
      })});
      const d = await resp.json();
      if(!resp.ok) throw new Error(d.error||'Erreur');
      closeModal();
      loadStock();
      showToast('Remboursement envoyé', 'success');
    }catch(e){
      okBtn.disabled = false;
      showToast(e.message, 'error');
    }
  };
}
async function forceSyncStock(){
  const btn=document.getElementById('sync-btn');
  const res=document.getElementById('sync-result');
  btn.disabled=true; btn.textContent='⏳ Synchronisation…';
  res.style.display='none';
  try{
    const r=await fetch(API('admin-stock'),{method:'POST',headers:authHeaders(),body:JSON.stringify({action:'force_sync'})});
    const d=await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    const txt=d.disponibles>0
      ?`✅ Site à jour — ${d.disponibles} appareil${d.disponibles>1?'s':''} disponible${d.disponibles>1?'s':''}`
      :'✅ Site à jour — aucun appareil disponible (complet)';
    res.textContent=txt; res.style.color='var(--green)'; res.style.display='inline';
    loadStock(true);
  }catch(e){
    res.textContent='❌ '+e.message; res.style.color='var(--red)'; res.style.display='inline';
  }finally{
    btn.disabled=false; btn.textContent='🔄 Forcer la synchronisation avec le site';
  }
}
// ── Scanner (pistolet code-barres/QR au dépôt, Module 9) — demande d'Aly,
// 2026-08-10 : "au lieu de tout cette gestion de stock [à la main], je peux
// utiliser un pistolet scan stock et gérer sur mon app ?". Un pistolet
// scanner (Bluetooth/USB) se comporte comme un clavier (norme HID) : il
// "tape" le code scanné suivi d'Entrée dans le champ ci-dessous — rien à
// configurer côté app, il suffit d'écouter la touche Entrée sur ce champ.
// 3 usages choisis par Aly : recherche instantanée, changement de statut en
// série, inventaire physique du parc (voir api/admin-stock.js pour la
// logique serveur — scan_lookup/scan_set_statut/scan_inventaire).
const SCAN_STATUT_OPTIONS = [
  { key: 'disponible', label: '✅ Disponible' },
  { key: 'nettoyage',  label: '🧽 Nettoyage' },
  { key: 'maintenance', label: '🔧 Maintenance' },
  { key: 'panne',      label: '❌ En panne' },
];
let SCAN_MODE = 'recherche';
let SCAN_STATUT_CIBLE = null;
let SCAN_LOG = [];
let SCAN_LAST_RESULT = null;
let SCAN_MOUVEMENT_SENS = null;
let SCAN_MOUVEMENT_LOG = [];
let SCAN_INVENTAIRE_ACTIVE = false;
let SCAN_INVENTAIRE_SET = new Set();
let SCAN_INVENTAIRE_RESULT = null;

function openScannerModal(){
  closeModal();
  SCAN_MODE = 'recherche'; SCAN_STATUT_CIBLE = null; SCAN_LOG = []; SCAN_LAST_RESULT = null;
  SCAN_MOUVEMENT_SENS = null; SCAN_MOUVEMENT_LOG = [];
  SCAN_INVENTAIRE_ACTIVE = false; SCAN_INVENTAIRE_SET = new Set(); SCAN_INVENTAIRE_RESULT = null;
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'modal-overlay-el';
  overlay.innerHTML = `
    <div class="modal-box" style="max-width:520px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:6px">
        <h2 style="margin:0">🔫 Scanner le stock</h2>
        <button class="btn btn-grey" style="padding:6px 12px" onclick="printStockLabels()">🏷️ Étiquettes à imprimer</button>
      </div>
      <p class="sub" style="margin-bottom:14px">Branche ton pistolet scanner (ou tape le numéro à la main puis Entrée) — il se comporte comme un clavier, rien à configurer.</p>
      <div class="periods" id="scan-mode-tabs" style="margin-bottom:14px"></div>
      <input type="text" id="scan-input" inputmode="numeric" autocomplete="off" placeholder="Scanne ou tape un numéro…" style="font-size:20px;text-align:center;font-weight:700;letter-spacing:.02em"/>
      <div id="scan-body" style="margin-top:14px"></div>
      <div class="modal-actions" style="margin-top:16px">
        <button class="btn btn-grey">Fermer</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  overlay.addEventListener('click', e => { if(e.target===overlay) closeScannerModal(); });
  overlay.querySelector('.modal-actions .btn').onclick = closeScannerModal;
  document.getElementById('scan-input').addEventListener('keydown', handleScanKeydown);
  renderScannerModal();
  document.getElementById('scan-input').focus();
}
function closeScannerModal(){
  // Un inventaire en cours contient des scans jamais envoyés au serveur —
  // fermer sans prévenir les ferait disparaître silencieusement.
  if(SCAN_INVENTAIRE_ACTIVE && SCAN_INVENTAIRE_SET.size){
    confirmAction(`Un inventaire est en cours (${SCAN_INVENTAIRE_SET.size} scan${SCAN_INVENTAIRE_SET.size>1?'s':''}) — fermer maintenant abandonne ces scans, rien n'est enregistré. Continuer ?`, () => closeModal(), {danger:true, yesLabel:'Fermer quand même'});
    return;
  }
  closeModal();
}
// Ne remplace QUE les onglets + le corps, jamais le champ #scan-input lui-
// même (entre les deux dans le DOM) — sans ça, il perdrait le focus à
// chaque scan et le pistolet suivant taperait dans le vide.
function renderScannerModal(){
  const tabs = document.getElementById('scan-mode-tabs');
  if(!tabs) return; // modale déjà fermée
  const modes = [
    {key:'recherche', label:`${IC_SEARCH} Rechercher`},
    {key:'mouvement', label:`${IC_BOX} Entrée/Sortie`},
    {key:'statut', label:`${IC_CYCLE} Statut`},
    {key:'inventaire', label:`${IC_LIST} Inventaire`},
  ];
  tabs.innerHTML = modes.map(m => `<button class="${SCAN_MODE===m.key?'on':''}" onclick="setScanMode('${m.key}')">${m.label}</button>`).join('');
  const body = document.getElementById('scan-body');
  body.innerHTML = SCAN_MODE==='recherche' ? scanRechercheHtml() : SCAN_MODE==='mouvement' ? scanMouvementHtml() : SCAN_MODE==='statut' ? scanStatutHtml() : scanInventaireHtml();
}
function setScanMode(mode){
  SCAN_MODE = mode;
  renderScannerModal();
  document.getElementById('scan-input')?.focus();
}
function handleScanKeydown(e){
  if(e.key !== 'Enter') return;
  e.preventDefault();
  const raw = e.target.value.trim();
  e.target.value = '';
  if(raw) processScan(raw);
}
async function processScan(raw){
  // Un pistolet peut encoder/préfixer le code différemment selon le modèle —
  // un numéro d'appareil Loc'Air est toujours un entier simple, on ne garde
  // que les chiffres reçus.
  const numero = parseInt(String(raw).replace(/\D/g, ''), 10);
  if(!numero){ showToast('Code non reconnu : ' + raw, 'error'); return; }

  if(SCAN_MODE === 'recherche'){
    try{
      const r = await fetch(API('admin-stock'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'scan_lookup', numero})});
      const d = await r.json();
      SCAN_LAST_RESULT = r.ok ? d : { error: d.error || 'Erreur' };
    }catch(e){ SCAN_LAST_RESULT = { error: e.message }; }
    renderScannerModal();
  }else if(SCAN_MODE === 'mouvement'){
    if(!SCAN_MOUVEMENT_SENS){ showToast("Choisis d'abord Sortie ou Entrée ci-dessus", 'error'); }
    else{
      try{
        const r = await fetch(API('admin-stock'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'scan_mouvement', numero, sens:SCAN_MOUVEMENT_SENS})});
        const d = await r.json();
        if(!r.ok) SCAN_MOUVEMENT_LOG.unshift({ok:false, numero, message:d.error || 'Erreur'});
        else SCAN_MOUVEMENT_LOG.unshift({ok:true, numero:d.numero, sens:SCAN_MOUVEMENT_SENS});
      }catch(e){ SCAN_MOUVEMENT_LOG.unshift({ok:false, numero, message:e.message}); }
      renderScannerModal();
    }
  }else if(SCAN_MODE === 'statut'){
    if(!SCAN_STATUT_CIBLE){ showToast("Choisis d'abord un statut ci-dessus", 'error'); }
    else{
      try{
        const r = await fetch(API('admin-stock'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'scan_set_statut', numero, statut:SCAN_STATUT_CIBLE})});
        const d = await r.json();
        if(!r.ok) SCAN_LOG.unshift({ok:false, numero, message:d.error || 'Erreur'});
        else{ SCAN_LOG.unshift({ok:true, numero:d.numero, ancien:d.ancien_statut, nouveau:d.nouveau_statut}); STOCK_APPAREILS_CACHE = STOCK_APPAREILS_CACHE.map(a => a.numero===d.numero ? {...a, statut:d.nouveau_statut} : a); }
      }catch(e){ SCAN_LOG.unshift({ok:false, numero, message:e.message}); }
      renderScannerModal();
    }
  }else{ // inventaire
    if(!SCAN_INVENTAIRE_ACTIVE) showToast('Clique sur "Démarrer l\'inventaire" d\'abord', 'error');
    else{ SCAN_INVENTAIRE_SET.add(numero); renderScannerModal(); }
  }
  document.getElementById('scan-input')?.focus();
}
function scanRechercheHtml(){
  if(!SCAN_LAST_RESULT) return `<p class="empty">Scanne un appareil pour voir sa fiche.</p>`;
  if(SCAN_LAST_RESULT.error) return `<div class="row-meta" style="color:var(--red);font-weight:700">⚠️ ${escHtml(SCAN_LAST_RESULT.error)}</div>`;
  const a = SCAN_LAST_RESULT.appareil;
  const dm = SCAN_LAST_RESULT.dernier_mouvement;
  return `
    <div class="row-item">
      <div class="row-top">
        <span class="row-title">Climatiseur n°${a.numero}</span>
        <span class="chip ${APPAREIL_STATUT_CHIP[a.statut]||''}">${APPAREIL_STATUT_LABEL[a.statut]||a.statut}</span>
      </div>
      <div class="row-meta">${LOCALISATION_ICON[a.localisation]||''} ${LOCALISATION_LABEL[a.localisation]||a.localisation||'—'}${a.reference?' · '+escHtml(a.reference):''}</div>
      ${dm?`<div class="row-meta">Dernier mouvement : ${MOUVEMENT_TYPE_LABEL[dm.type_evenement]||dm.type_evenement} (${frDateCourt(dm.created_at.slice(0,10))})</div>`:''}
      <div class="row-actions">
        <button class="btn btn-blue" onclick="closeScannerModal();voirFicheAppareil(${a.id}, ${a.numero})">Voir la fiche complète</button>
      </div>
    </div>`;
}
// "Entrée/Sortie" — distinct de "Statut" ci-dessous : ici on ne bouge que
// l'EMPLACEMENT physique de l'appareil (dépôt <-> véhicule), jamais son
// statut (un appareil chargé dans une camionnette pour la tournée du jour
// reste "disponible" tant qu'il n'est pas affecté à une réservation précise
// — voir scan_mouvement dans api/admin-stock.js).
function scanMouvementHtml(){
  const sortieBtn = `<button class="btn ${SCAN_MOUVEMENT_SENS==='sortie'?'btn-blue':'btn-grey'}" onclick="setScanMouvementSens('sortie')" style="margin:0 6px 6px 0">📤 Sortie du dépôt</button>`;
  const entreeBtn = `<button class="btn ${SCAN_MOUVEMENT_SENS==='entree'?'btn-blue':'btn-grey'}" onclick="setScanMouvementSens('entree')" style="margin:0 6px 6px 0">📥 Retour au dépôt</button>`;
  const logHtml = SCAN_MOUVEMENT_LOG.length ? SCAN_MOUVEMENT_LOG.slice(0,10).map(l => l.ok
    ? `<div class="row-meta">✅ n°${l.numero} : ${l.sens==='sortie'?'sorti du dépôt (véhicule)':'de retour au dépôt'}</div>`
    : `<div class="row-meta" style="color:var(--red)">⚠️ n°${l.numero} — ${escHtml(l.message)}</div>`
  ).join('') : `<p class="empty" style="margin-top:10px">Aucun scan pour l'instant.</p>`;
  return `
    <p class="sub" style="margin-bottom:8px">1. L'appareil quitte le dépôt, ou y revient ?</p>
    <div>${sortieBtn}${entreeBtn}</div>
    <p class="sub" style="margin:14px 0 4px">2. ${SCAN_MOUVEMENT_SENS ? 'Scanne chaque appareil, un par un — son emplacement est mis à jour immédiatement, son statut ne change pas.' : 'Choisis d\'abord un sens ci-dessus.'}</p>
    <div style="margin-top:10px">${logHtml}</div>`;
}
function setScanMouvementSens(sens){
  SCAN_MOUVEMENT_SENS = sens;
  renderScannerModal();
  document.getElementById('scan-input')?.focus();
}
function scanStatutHtml(){
  const chips = SCAN_STATUT_OPTIONS.map(o =>
    `<button class="btn ${SCAN_STATUT_CIBLE===o.key?'btn-blue':'btn-grey'}" onclick="setScanStatutCible('${o.key}')" style="margin:0 6px 6px 0">${o.label}</button>`
  ).join('');
  const logHtml = SCAN_LOG.length ? SCAN_LOG.slice(0,10).map(l => l.ok
    ? `<div class="row-meta">✅ n°${l.numero} : ${APPAREIL_STATUT_LABEL[l.ancien]||l.ancien} → ${APPAREIL_STATUT_LABEL[l.nouveau]||l.nouveau}</div>`
    : `<div class="row-meta" style="color:var(--red)">⚠️ n°${l.numero} — ${escHtml(l.message)}</div>`
  ).join('') : `<p class="empty" style="margin-top:10px">Aucun scan pour l'instant.</p>`;
  return `
    <p class="sub" style="margin-bottom:8px">1. Choisis le statut à appliquer :</p>
    <div>${chips}</div>
    <p class="sub" style="margin:14px 0 4px">2. ${SCAN_STATUT_CIBLE ? 'Scanne chaque appareil, un par un — le statut ci-dessus lui est appliqué immédiatement.' : "Choisis d'abord un statut ci-dessus."}</p>
    <div style="margin-top:10px">${logHtml}</div>`;
}
function setScanStatutCible(statut){
  SCAN_STATUT_CIBLE = statut;
  renderScannerModal();
  document.getElementById('scan-input')?.focus();
}
function scanInventaireHtml(){
  if(SCAN_INVENTAIRE_RESULT) return scanInventaireResultHtml(SCAN_INVENTAIRE_RESULT);
  if(!SCAN_INVENTAIRE_ACTIVE){
    return `
      <p class="sub" style="margin-bottom:10px">Scanne tous les climatiseurs présents au dépôt, les uns après les autres, puis termine l'inventaire — l'app te dira ce qui manque et ce qui est incohérent.</p>
      <button class="btn btn-blue btn-block" onclick="startScanInventaire()">▶️ Démarrer l'inventaire</button>`;
  }
  const recents = [...SCAN_INVENTAIRE_SET].slice(-8).reverse();
  return `
    <div class="stat-tile" style="margin-bottom:10px"><div class="n">${SCAN_INVENTAIRE_SET.size}</div><div class="l">scanné${SCAN_INVENTAIRE_SET.size>1?'s':''}</div></div>
    <div class="row-meta">Derniers scans : ${recents.length?recents.map(n=>'n°'+n).join(', '):'—'}</div>
    <button class="btn btn-blue btn-block" style="margin-top:14px" onclick="finishScanInventaire()">✅ Terminer l'inventaire (${SCAN_INVENTAIRE_SET.size})</button>`;
}
function scanInventaireResultHtml(r){
  const liste = items => items.length ? items.map(i => `<div class="row-meta">n°${i.numero}${i.statut?' — '+(APPAREIL_STATUT_LABEL[i.statut]||i.statut):''}</div>`).join('') : '';
  return `
    <div class="stat-grid" style="margin-bottom:14px">
      <div class="stat-tile"><div class="n">${r.conformes.length}</div><div class="l">Conformes</div></div>
      <div class="stat-tile ${r.manquants.length?'warn':''}"><div class="n">${r.manquants.length}</div><div class="l">Manquants</div></div>
      <div class="stat-tile ${r.incoherents.length?'warn':''}"><div class="n">${r.incoherents.length}</div><div class="l">Retour non enregistré</div></div>
      <div class="stat-tile ${r.inconnus.length?'warn':''}"><div class="n">${r.inconnus.length}</div><div class="l">Codes inconnus</div></div>
    </div>
    ${r.manquants.length?`<h3 style="margin:10px 0 4px;font-size:14px">⚠️ Manquants (jamais scannés, censés être au dépôt)</h3>${liste(r.manquants)}`:''}
    ${r.incoherents.length?`<h3 style="margin:14px 0 4px;font-size:14px">⚠️ Marqués "loué" mais scannés au dépôt</h3>${liste(r.incoherents)}<p class="sub" style="margin-top:4px">Probablement revenus sans que ça ait été enregistré — pense à corriger leur statut (onglet "Statut" ci-dessus).</p>`:''}
    ${r.inconnus.length?`<h3 style="margin:14px 0 4px;font-size:14px">❓ Codes scannés inconnus</h3><div class="row-meta">${r.inconnus.join(', ')}</div>`:''}
    ${(!r.manquants.length && !r.incoherents.length && !r.inconnus.length)?`<p class="row-meta" style="color:var(--green)">✅ Tout correspond, rien à signaler.</p>`:''}
    <button class="btn btn-grey btn-block" style="margin-top:16px" onclick="SCAN_INVENTAIRE_RESULT=null;renderScannerModal()">Recommencer un inventaire</button>`;
}
async function startScanInventaire(){
  SCAN_INVENTAIRE_ACTIVE = true;
  SCAN_INVENTAIRE_SET = new Set();
  SCAN_INVENTAIRE_RESULT = null;
  renderScannerModal();
  document.getElementById('scan-input')?.focus();
}
async function finishScanInventaire(){
  try{
    const r = await fetch(API('admin-stock'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'scan_inventaire', numeros:[...SCAN_INVENTAIRE_SET]})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error || 'Erreur');
    SCAN_INVENTAIRE_ACTIVE = false;
    SCAN_INVENTAIRE_RESULT = d;
    renderScannerModal();
  }catch(e){ showToast(e.message, 'error'); }
}
// Étiquettes imprimables (QR + numéro géant) pour coller sur chaque
// climatiseur — pas de nouvelle bibliothèque : réutilise api.qrserver.com,
// déjà utilisé (et déjà autorisé par la CSP) pour le QR de parrainage côté
// partenaire/index.html. Imprimé via une zone dédiée + @media print (voir
// <style>), plutôt qu'une popup séparée qui aurait pu se heurter à la CSP.
function printStockLabels(){
  const appareils = STOCK_APPAREILS_CACHE || [];
  if(!appareils.length){ showToast('Aucun appareil à imprimer pour cette ville', 'error'); return; }
  let area = document.getElementById('print-labels-area');
  if(!area){ area = document.createElement('div'); area.id = 'print-labels-area'; document.body.appendChild(area); }
  // Le numéro d'appareil n'est unique QUE dans sa ville — une étiquette
  // imprimée pour Nice n°12 et une pour Paris n°12 porteraient le même code.
  // Rappel visible sur la feuille plutôt qu'un encodage plus complexe (qui
  // casserait la saisie manuelle "au clavier", explicitement demandée).
  const ville = (document.querySelector('#tab-stock h2')?.textContent || '').replace('Flotte — ', '');
  area.innerHTML = `<div class="print-label-note">Étiquettes valables uniquement pour : ${escHtml(ville)}</div>`
    + appareils.map(a => `
      <div class="print-label">
        <img src="https://api.qrserver.com/v1/create-qr-code/?data=${a.numero}&size=140x140&margin=0" alt="QR n°${a.numero}"/>
        <div class="print-label-num">N° ${a.numero}</div>
        <div class="print-label-brand">Loc'Air</div>
      </div>`).join('');
  window.print();
}
// Tableau des chiffres clés du parc — tout en haut de l'onglet Stock
// (demande d'Aly, 2026-08-31 : "les chiffres importants tel que le nombre
// de machine", "sans besoin de rafraîchissement de la page"). Fonction à
// part (au lieu d'inline dans loadStock) pour pouvoir la regénérer seule
// depuis refreshStockSummary() ci-dessous, sans reconstruire tout l'onglet
// (filtres en cours, position de défilement, menus ouverts... resteraient
// sinon perturbés toutes les 8 secondes).
function stockSummaryHtml(dd){
  if(!dd) return '';
  return `
    <div class="card" id="stock-summary">
      <h2>Tableau de bord du parc</h2>
      <div class="stat-grid">
        <div class="stat-tile"><div class="n">${dd.total}</div><div class="l">Total</div></div>
        <div class="stat-tile" style="cursor:pointer" onclick="filterStockRapide('disponible')"><div class="n" style="color:var(--green)">${dd.disponibles}</div><div class="l">Disponibles</div></div>
        <div class="stat-tile"><div class="n" style="color:var(--blue)">${dd.en_location}</div><div class="l">En location</div></div>
        <div class="stat-tile"><div class="n" style="color:var(--amber)">${dd.en_preparation}</div><div class="l">En préparation</div></div>
        <div class="stat-tile"><div class="n" style="color:var(--amber)">${dd.en_maintenance}</div><div class="l">Maintenance / nettoyage</div></div>
        <div class="stat-tile" style="cursor:pointer" onclick="filterStockRapide('panne')"><div class="n" style="color:var(--red)">${dd.hors_service}</div><div class="l">Hors service</div></div>
      </div>
    </div>`;
}
// Rafraîchit UNIQUEMENT ce tableau (pas tout l'onglet Stock) — un seul petit
// appel API toutes les 8s tant que l'onglet Stock est ouvert, voir
// STOCK_SUMMARY_POLL dans switchAdminTab(). Échec silencieux volontaire :
// un simple rafraîchissement de fond ne doit jamais afficher d'erreur ni
// interrompre ce que l'admin est en train de faire, le prochain tick
// réessaiera de lui-même.
async function refreshStockSummary(){
  if(!document.getElementById('stock-summary')) return; // onglet quitté entre-temps
  try{
    const r = await fetch(API('admin-stock'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'dashboard'})});
    if(!r.ok) return;
    const dd = await r.json();
    const el = document.getElementById('stock-summary'); // re-vérifié : peut avoir disparu pendant l'attente réseau
    if(el) el.outerHTML = stockSummaryHtml(dd);
  }catch(e){}
}
let STOCK_SUMMARY_POLL = null;
async function loadStock(silent){
  const zone = document.getElementById('tab-stock');
  if(!silent) zone.innerHTML = loading();
  try{
    const [r, rd, ro] = await Promise.all([
      fetch(API('admin-stock'), {method:'POST', headers:authHeaders(), body:JSON.stringify(Object.assign({}, STOCK_FILTRES))}),
      fetch(API('admin-stock'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'dashboard'})}),
      fetch(API('admin-offres-privilege'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list'})}),
    ]);
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    const dd = await rd.json().catch(()=>null);
    const od = await ro.json().catch(()=>null);
    OFFRES_PRIVILEGE_CACHE = (ro.ok && od) ? (od.offres||[]) : [];
    // Disponibles/en location de cette barre venaient d'un calcul différent
    // de celui du "Tableau de bord du parc" juste en dessous (l'un se basait
    // sur la disponibilité de réservation des prochains jours, l'autre sur
    // le statut réel de chaque appareil, y compris "Loué hors système"
    // marqué à la main) — les deux pouvaient afficher des chiffres
    // différents pour le même parc. Réutilise maintenant le même calcul
    // (dd, déjà chargé pour le tableau du dessous) comme source unique ;
    // repli sur l'ancien calcul seulement si ce second appel a échoué.
    const rd2 = (rd.ok && dd) ? dd : { disponibles: d.disponibles, en_location: d.en_location, total: d.actifs };
    const pctOccupe = rd2.total>0 ? Math.round((rd2.en_location/rd2.total)*100) : 0;
    const appareils = d.appareils || [];
    STOCK_APPAREILS_CACHE = appareils;
    zone.innerHTML = `
      ${rd.ok && dd ? stockSummaryHtml(dd) : ''}
      <div class="card">
        <h2>Flotte — ${escHtml(d.ville)}</h2>
        <div class="stock-gauge"><div class="stock-gauge-fill" style="width:${pctOccupe}%"></div></div>
        <div class="stock-legend">
          <span><i class="dot dot-green"></i> ${rd2.disponibles} disponible${rd2.disponibles>1?'s':''}</span>
          <span><i class="dot dot-blue"></i> ${rd2.en_location} en location</span>
        </div>
        <p class="sub" style="margin-top:14px">Se met à jour automatiquement à chaque réservation et à chaque retour confirmé par un transporteur. Chaque appareil a son numéro — le livreur sait exactement lequel récupérer.</p>
        <button id="sync-btn" class="btn btn-blue" onclick="forceSyncStock()" style="margin-top:12px"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-3px;margin-right:6px"><path d="M21 12a9 9 0 1 1-3-6.7"/><polyline points="21 3 21 9 15 9"/></svg>Forcer la synchronisation avec le site</button>
        <span id="sync-result" style="margin-left:10px;font-size:13px;display:none"></span>
        <button class="btn btn-grey" style="margin-top:12px;margin-left:8px" onclick="openScannerModal()"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-3px;margin-right:6px"><path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><line x1="7" y1="12" x2="17" y2="12"/></svg>Scanner le stock</button>
      </div>
      ${offresPrivilegeHtml()}
      <div id="entretien-zone"></div>
      <div id="commandes-fournisseur-zone"></div>
      <div class="card">
        <h2 style="margin-bottom:10px">Filtrer</h2>
        <input type="text" id="stock-f-numero" placeholder="🔎 N° de climatiseur ou référence" value="${escHtml(STOCK_FILTRES.filtre_numero||'')}" onchange="applyStockFiltres()" style="margin-bottom:8px"/>
        <div class="inline-form">
          <div><label for="stock-f-statut">Statut</label><select id="stock-f-statut" onchange="applyStockFiltres()">
            <option value="">Tous</option>
            <option value="disponible" ${STOCK_FILTRES.filtre_statut==='disponible'?'selected':''}>Disponible${dd?` (${dd.disponibles})`:''}</option>
            <option value="loue" ${STOCK_FILTRES.filtre_statut==='loue'?'selected':''}>Loué</option>
            <option value="nettoyage" ${STOCK_FILTRES.filtre_statut==='nettoyage'?'selected':''}>Nettoyage</option>
            <option value="panne" ${STOCK_FILTRES.filtre_statut==='panne'?'selected':''}>En panne${dd&&dd.hors_service?` (${dd.hors_service})`:''}</option>
            <option value="maintenance" ${STOCK_FILTRES.filtre_statut==='maintenance'?'selected':''}>Maintenance</option>
          </select></div>
          <div><label for="stock-f-localisation">Localisation</label><select id="stock-f-localisation" onchange="applyStockFiltres()">
            <option value="">Toutes</option>
            ${Object.entries(LOCALISATION_LABEL).map(([k,l])=>`<option value="${k}" ${STOCK_FILTRES.filtre_localisation===k?'selected':''}>${l}</option>`).join('')}
          </select></div>
        </div>
        <div class="inline-form" style="margin-top:8px">
          <div><label for="stock-f-client">Client (nom/tél/email)</label><input type="text" id="stock-f-client" value="${escHtml(STOCK_FILTRES.filtre_client||'')}" onchange="applyStockFiltres()"/></div>
          <div><label for="stock-f-periode-debut">Période — du</label><input type="date" id="stock-f-periode-debut" value="${STOCK_FILTRES.filtre_periode_debut||''}" onchange="applyStockFiltres()"/></div>
        </div>
        ${Object.keys(STOCK_FILTRES).length ? `<button class="btn btn-grey" style="margin-top:8px" onclick="resetStockFiltres()">✕ Réinitialiser les filtres</button>` : ''}
      </div>
      <div class="card">
        <div style="display:flex;align-items:center;gap:10px;margin-bottom:14px;flex-wrap:wrap">
          <h2 style="margin:0;flex:1">Appareils (${appareils.length})</h2>
          <button class="btn ${STOCK_SELECTION_MODE?'btn-blue':'btn-grey'}" style="padding:7px 14px;font-size:13px" onclick="toggleStockSelectMode()">${STOCK_SELECTION_MODE?'✓ Sélection activée':'☑ Sélectionner'}</button>
          <button class="list-toolbar-export" style="height:auto;padding:7px 14px;font-size:13px" onclick="exportStockCsv()" title="Exporter la liste en CSV">${IC_DOWNLOAD} CSV</button>
        </div>
        <div id="appareils-list">${appareils.map(a => {
          // "En location" (badge bleu) n'est jamais choisi à la main : déduit
          // automatiquement de la réservation confirmée qui couvre aujourd'hui
          // (voir admin-stock.js) — prioritaire sur le badge pour ne jamais
          // afficher "Disponible" sur un appareil en réalité chez un client.
          // "Loué" (option du menu) est le contrôle manuel séparé pour une
          // location hors système (accord de gré à gré, non passée par une
          // réservation) — exclu du calcul de disponibilité comme panne/maintenance.
          const chipClass = a.en_location ? 'en_location' : (APPAREIL_STATUT_CHIP[a.statut]||'');
          const chipLabel = a.en_location
            ? (a.statut==='disponible' ? 'En location' : `En location · ${APPAREIL_STATUT_LABEL[a.statut]||a.statut}`)
            : (APPAREIL_STATUT_LABEL[a.statut]||a.statut);
          const isSelected = STOCK_SELECTION.has(a.id);
          return `
          <div class="row-item${isSelected?' bulk-selected':''}" id="stock-card-${a.id}">
            <div class="row-top">
              ${STOCK_SELECTION_MODE?`<input type="checkbox" class="bulk-select-cb" ${isSelected?'checked':''} onchange="toggleStockItem(${a.id}, this.checked)">`:''}
              <span class="row-title">Climatiseur n°${a.numero}</span>
              <span style="display:flex;gap:6px;align-items:center">
                ${a.en_preparation?`<span class="chip a_faire">En préparation</span>`:''}
                <span class="chip ${chipClass}">${chipLabel}</span>
              </span>
            </div>
            <div class="row-meta">${a.reference?escHtml(a.reference)+' · ':''}${a.en_location?'Actuellement chez un client (réservation confirmée)':a.statut==='loue'?'Loué hors système — marqué manuellement':(a.statut==='disponible'?(a.localisation==='vehicule_transporteur'?'Disponible, gardé dans un véhicule pour la prochaine livraison':'Au dépôt'):'—')}</div>
            <div class="row-meta">${LOCALISATION_ICON[a.localisation]||''} ${LOCALISATION_LABEL[a.localisation]||a.localisation||'—'}</div>
            ${a.notes?`<div class="row-meta" style="font-style:italic">📝 ${escHtml(a.notes)}</div>`:''}
            <div class="row-actions">
              ${a.statut==='vendu' ? `<div class="row-meta" style="width:100%">🎉 Vendu au client via l'Offre Privilège — ne fait plus partie du parc de location.</div>` : `
              <select onchange="updateAppareilStatut(${a.id}, this.value)">
                <option value="disponible" ${a.statut==='disponible'?'selected':''}>Disponible</option>
                <option value="loue" ${a.statut==='loue'?'selected':''}>Loué</option>
                <option value="nettoyage" ${a.statut==='nettoyage'?'selected':''}>Nettoyage</option>
                <option value="panne" ${a.statut==='panne'?'selected':''}>En panne</option>
                <option value="maintenance" ${a.statut==='maintenance'?'selected':''}>Maintenance</option>
              </select>
              ${a.en_location?`<div class="row-meta" style="width:100%">ℹ️ Statut manuel affiché ci-dessus, indépendant de la location en cours — repasse à "Disponible" tout seul au retour.</div>`:''}`}
              <details class="more-actions" style="margin-left:auto">
                <summary title="Plus d'actions">⋯</summary>
                <div class="more-actions-menu">
                  <button onclick="editAppareilReference(${a.id}, '${escHtml((a.reference||'').replace(/'/g,"\\'"))}')">${a.reference?'Modifier':'Ajouter'} la référence</button>
                  <button onclick="editAppareilNote(${a.id}, '${escHtml((a.notes||'').replace(/'/g,"\\'"))}')">${a.notes?'Modifier':'Ajouter'} une note</button>
                  <button onclick="voirFicheAppareil(${a.id}, ${a.numero})">📋 Fiche complète</button>
                  <button class="danger" onclick="deleteAppareil(${a.id}, ${a.numero})">${IC_TRASH} Supprimer</button>
                </div>
              </details>
            </div>
          </div>`;
        }).join('') || '<p class="empty">Aucun appareil enregistré.</p>'}
        </div>
        <button class="btn btn-blue btn-block" onclick="addAppareil()" style="margin-top:14px">+ Ajouter des appareils (nouvel achat)</button>
        <div class="err" id="stock-err"></div>
      </div>
      <div class="bulk-select-bar ${STOCK_SELECTION_MODE && STOCK_SELECTION.size>0?'':'hidden'}" id="stock-select-bar">
        <span>${STOCK_SELECTION.size} appareil${STOCK_SELECTION.size>1?'s':''} sélectionné${STOCK_SELECTION.size>1?'s':''}</span>
        <button style="background:#fff2;border:1px solid rgba(255,255,255,.25);color:#fff;border-radius:100px;padding:6px 16px;font-size:13px;font-weight:600;cursor:pointer" onclick="cancelStockSelection()">Annuler</button>
        <button style="background:var(--red);border:none;color:#fff;border-radius:100px;padding:6px 16px;font-size:13px;font-weight:700;cursor:pointer" onclick="deleteSelectedAppareils()">${IC_TRASH} Supprimer (${STOCK_SELECTION.size})</button>
      </div>
      <div id="revenus-parc-zone"></div>`;
    // Chargée à part : complément, pas une donnée critique pour l'écran
    // Stock — inutile de retarder le reste si elle est lente.
    loadEntretienPreventif();
    loadCommandesFournisseur();
    loadRevenusParc();
  }catch(e){
    if(!silent) zone.innerHTML = '<p class="empty">Erreur de chargement.</p><button class="btn btn-blue btn-block" style="margin-top:10px" onclick="loadStock()">↻ Réessayer</button>';
  }
}
// Entretien préventif (Module 8) — liste des appareils à vérifier (usage ou
// date), avec un bouton pour noter qu'un contrôle a été fait sans rien
// signaler (ne change pas le statut, juste une trace datée côté serveur).
async function loadEntretienPreventif(){
  const zone = document.getElementById('entretien-zone');
  if(!zone) return;
  try{
    const r = await fetch(API('admin-stock'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'entretien_liste'})});
    const d = await r.json();
    if(!r.ok || !d.items || !d.items.length){ zone.innerHTML = ''; return; }
    zone.innerHTML = `<div class="card">
      <div class="section-title" style="margin-top:0">${IC_TOOL} Entretien à prévoir (${d.items.length})</div>
      ${d.items.map(it => `
        <div class="row-item">
          <div class="row-top">
            <span class="row-title">Climatiseur n°${it.numero}</span>
            <button class="btn btn-grey" style="padding:6px 12px;font-size:12px" onclick="logControleAppareil(${it.appareil_id}, this)">✓ Contrôle effectué</button>
          </div>
          <div class="row-meta">${it.raison==='usage' ? `${it.nombre_locations} locations effectuées` : (it.dernier_controle ? `Dernier contrôle : ${frDate(it.dernier_controle.slice(0,10))}` : 'Jamais contrôlé')}</div>
        </div>`).join('')}
    </div>`;
  }catch(e){}
}
// Commandes fournisseurs (Module 8) — simple suivi d'achat/budget : la
// prévision de demande (onglet Accueil) dit "il faut racheter du stock",
// ceci suit si la commande est passée et quand elle arrive. Ne crée jamais
// d'appareils automatiquement — l'admin les ajoute via addAppareil() une
// fois physiquement reçus.
let COMMANDES_FOURNISSEUR_CACHE = [];
const COMMANDE_STATUT_LABEL = {commande:'Commandée', en_transit:'En transit', livree:'Livrée', annulee:'Annulée'};
async function loadCommandesFournisseur(){
  const zone = document.getElementById('commandes-fournisseur-zone');
  if(!zone) return;
  try{
    const r = await fetch(API('admin-commandes-fournisseur'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list'})});
    const d = await r.json();
    if(!r.ok) return;
    COMMANDES_FOURNISSEUR_CACHE = d.commandes || [];
    renderCommandesFournisseur();
  }catch(e){}
}
function renderCommandesFournisseur(){
  const zone = document.getElementById('commandes-fournisseur-zone');
  if(!zone) return;
  const enCours = COMMANDES_FOURNISSEUR_CACHE.filter(c => !['livree','annulee'].includes(c.statut));
  zone.innerHTML = `<div class="card">
    <div class="section-title" style="margin-top:0">${IC_BOX} Commandes fournisseurs${enCours.length?' en cours ('+enCours.length+')':''}</div>
    ${enCours.length ? enCours.map(c => `
      <div class="row-item">
        <div class="row-top">
          <span class="row-title">${escHtml(c.fournisseur)} · ${c.quantite} appareil${c.quantite>1?'s':''}</span>
          <span class="chip ${c.statut==='commande'?'a_faire':c.statut==='en_transit'?'en_attente':''}">${COMMANDE_STATUT_LABEL[c.statut]||c.statut}</span>
        </div>
        <div class="row-meta">${c.montant_cents?euros(c.montant_cents)+' · ':''}Commandée le ${frDate(c.date_commande)}${c.date_livraison_prevue?' · livraison prévue le '+frDate(c.date_livraison_prevue):''}${c.notes?' · '+escHtml(c.notes):''}</div>
        <div class="row-actions">
          ${c.statut==='commande'?`<button class="btn btn-grey" onclick="updateCommandeFournisseurStatut(${c.id},'en_transit',this)">${IC_TRUCK} En transit</button>`:''}
          ${c.statut!=='livree'?`<button class="btn btn-green" onclick="updateCommandeFournisseurStatut(${c.id},'livree',this)">${IC_CHECK} Marquer livrée</button>`:''}
          <button class="btn btn-red" onclick="confirmAction('Annuler cette commande fournisseur ?', () => updateCommandeFournisseurStatut(${c.id}, 'annulee'), {danger:true, yesLabel:'Annuler la commande'})">✕ Annuler</button>
        </div>
      </div>`).join('') : '<p class="empty">Aucune commande en cours.</p>'}
    <div style="margin-top:12px">
      <label>Fournisseur</label>
      <input type="text" id="cf-fournisseur" placeholder="Nom du fournisseur">
      <div class="inline-form" style="margin-top:8px">
        <div><label for="cf-quantite">Quantité</label><input type="number" id="cf-quantite" min="1" value="1"></div>
        <div><label for="cf-montant">Montant (€)</label><input type="number" id="cf-montant" min="0" step="0.01"></div>
      </div>
      <label>Livraison prévue le</label>
      <input type="date" id="cf-date-prevue">
      <label>Notes (optionnel)</label>
      <input type="text" id="cf-notes">
      <div class="err" id="cf-err"></div>
      <button class="btn btn-blue btn-block" style="margin-top:8px" onclick="createCommandeFournisseur()">+ Ajouter la commande</button>
    </div>
  </div>`;
}
async function createCommandeFournisseur(){
  const fournisseur = document.getElementById('cf-fournisseur').value.trim();
  const quantite = parseInt(document.getElementById('cf-quantite').value);
  const errEl = document.getElementById('cf-err');
  errEl.style.display = 'none';
  if(!fournisseur){ errEl.textContent = 'Fournisseur requis.'; errEl.style.display = 'block'; return; }
  if(!Number.isFinite(quantite) || quantite <= 0){ errEl.textContent = 'Quantité invalide.'; errEl.style.display = 'block'; return; }
  const montantEuros = parseFloat(document.getElementById('cf-montant').value);
  try{
    const r = await fetch(API('admin-commandes-fournisseur'), {method:'POST', headers:authHeaders(), body:JSON.stringify({
      action:'create', fournisseur, quantite,
      montant_cents: Number.isFinite(montantEuros) ? Math.round(montantEuros*100) : 0,
      date_livraison_prevue: document.getElementById('cf-date-prevue').value || null,
      notes: document.getElementById('cf-notes').value,
    })});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    showToast('Commande ajoutée', 'success');
    loadCommandesFournisseur();
  }catch(e){
    errEl.textContent = e.message; errEl.style.display = 'block';
  }
}
async function updateCommandeFournisseurStatut(id, statut, btn){
  if(btn) btn.disabled = true;
  try{
    const r = await fetch(API('admin-commandes-fournisseur'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'update_statut', id, statut})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    loadCommandesFournisseur();
    showToast(statut==='livree'?'Commande marquée livrée — pense à ajouter les appareils au stock':'Commande mise à jour', 'success');
  }catch(e){
    showToast(e.message, 'error');
    if(btn) btn.disabled = false;
  }
}
async function logControleAppareil(appareilId, btn){
  btn.disabled = true;
  try{
    const r = await fetch(API('admin-stock'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'log_controle', appareil_id:appareilId})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    showToast('Contrôle enregistré', 'success');
    loadEntretienPreventif();
  }catch(e){
    showToast(e.message, 'error');
    btn.disabled = false;
  }
}
// CA par climatiseur (Module 6, Partie 10) — demandé par Aly pour voir d'un
// coup d'œil quels produits/appareils rapportent le plus. Deux tableaux :
// regroupé par référence (produit), puis le détail appareil par appareil.
// Même méthode de calcul que la fiche appareil (voirFicheAppareil → "CA
// généré") : réservations confirmée/terminée uniquement, CA proraté quand
// une réservation couvre plusieurs appareils.
let REVENUS_PARC_CACHE = [];
async function loadRevenusParc(){
  const zone = document.getElementById('revenus-parc-zone');
  if(!zone) return;
  try{
    const r = await fetch(API('admin-stock'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'revenus_parc'})});
    const d = await r.json();
    if(!r.ok || !d.appareils || !d.appareils.length){ zone.innerHTML = ''; return; }
    REVENUS_PARC_CACHE = d.appareils;
    renderRevenusParc();
  }catch(e){}
}
function renderRevenusParc(){
  const zone = document.getElementById('revenus-parc-zone');
  if(!zone) return;
  const appareils = REVENUS_PARC_CACHE;
  const parRef = new Map();
  appareils.forEach(a => {
    const key = a.reference || 'Sans référence';
    const cur = parRef.get(key) || { ca_euros:0, nb_locations:0, nb_appareils:0 };
    cur.ca_euros += a.ca_euros;
    cur.nb_locations += a.nb_locations;
    cur.nb_appareils += 1;
    parRef.set(key, cur);
  });
  const parRefRows = [...parRef.entries()].sort((a,b) => b[1].ca_euros - a[1].ca_euros);
  const parAppareilRows = [...appareils].sort((a,b) => b.ca_euros - a.ca_euros);
  zone.innerHTML = `<div class="card">
    <div class="section-title" style="margin-top:0">${IC_EURO} CA par climatiseur</div>
    <p style="font-size:12.5px;color:var(--grey);margin:-6px 0 14px">Réservations confirmées ou terminées uniquement. Quand une réservation couvre plusieurs appareils, le CA est réparti entre eux.</p>
    <div style="font-size:12.5px;font-weight:700;color:var(--grey);text-transform:uppercase;letter-spacing:.06em;margin-bottom:8px">Par produit</div>
    <div class="admin-table-wrap" style="display:block">
      <table class="admin-table">
        <thead><tr><th>Produit</th><th>Appareils</th><th>Locations</th><th>CA généré</th></tr></thead>
        <tbody>
          ${parRefRows.map(([ref, v]) => `<tr>
            <td>${escHtml(ref)}</td>
            <td class="num">${v.nb_appareils}</td>
            <td class="num">${v.nb_locations}</td>
            <td class="num">${eurosMilliers(v.ca_euros)}</td>
          </tr>`).join('')}
        </tbody>
      </table>
    </div>
    <div style="font-size:12.5px;font-weight:700;color:var(--grey);text-transform:uppercase;letter-spacing:.06em;margin:18px 0 8px">Par appareil</div>
    <div class="admin-table-wrap" style="display:block">
      <table class="admin-table">
        <thead><tr><th>N°</th><th>Produit</th><th>Locations</th><th>CA généré</th></tr></thead>
        <tbody>
          ${parAppareilRows.map(a => `<tr>
            <td>${escHtml(a.numero)}</td>
            <td>${escHtml(a.reference || 'Sans référence')}</td>
            <td class="num">${a.nb_locations}</td>
            <td class="num">${eurosMilliers(a.ca_euros)}</td>
          </tr>`).join('')}
        </tbody>
      </table>
    </div>
  </div>`;
}
// Devis entreprises (Module 8) — reservations.type_client='entreprise' existe
// déjà, mais rien ne permet de chiffrer une demande avant qu'elle s'engage.
// "Accepté" ne crée jamais de réservation automatiquement : le bouton
// "convertir" pré-remplit juste le formulaire de création manuelle existant
// (nr-*), l'admin vérifie et valide lui-même — pas de duplication de la
// logique de création de réservation ici.
let DEVIS_CACHE = [];
// Devis clos (refusés, ou expirés automatiquement — voir cron-daily.js)
// cachés par défaut, comme les réservations supprimées — repliés hors de la
// vue principale pour ne pas noyer les devis qui demandent encore une
// action, mais consultables d'un clic plutôt que perdus (audit du 2026-09-16 :
// avant ce bouton, un devis "expire"/"refuse" disparaissait purement et
// simplement de l'écran, aucun moyen de le retrouver depuis l'admin).
let DEVIS_SHOW_CLOS = false;
const DEVIS_STATUT_LABEL = {brouillon:'Brouillon', envoye:'Envoyé', accepte:'Accepté', refuse:'Refusé', expire:'Expiré'};
function toggleDevisClos(){ DEVIS_SHOW_CLOS = !DEVIS_SHOW_CLOS; renderDevis(); }
async function loadDevis(silent){
  const zone = document.getElementById('tab-devis');
  if(!silent) zone.innerHTML = '<div class="card"><p class="sub">Chargement…</p></div>';
  try{
    const r = await fetch(API('admin-devis'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list'})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    DEVIS_CACHE = d.devis || [];
    renderDevis();
  }catch(e){
    zone.innerHTML = `<div class="card"><p class="err" style="display:block">${escHtml(e.message)}</p></div>`;
  }
}
// Un devis "Envoyé" sans réponse au bout de plusieurs jours est une vente
// qui risque de se perdre en silence — sans relance, l'entreprise part
// souvent voir un concurrent. Compte depuis envoye_at (date d'envoi réelle,
// pas created_at — corrigé le 2026-09-16 : un devis resté un moment en
// brouillon avant d'être envoyé affichait déjà un délai écoulé dès l'envoi).
// Repli sur created_at pour un devis envoyé avant cette date (envoye_at pas
// encore comblé pour lui) — voir la migration correspondante.
function devisAgeHtml(x){
  if(x.statut !== 'envoye') return '';
  const days = Math.floor((Date.now() - new Date(x.envoye_at||x.created_at).getTime()) / 86400000);
  if(days < 1) return '';
  const stale = days >= 5;
  const txt = `en attente de réponse depuis ${days} j`;
  return stale ? ` · <span style="color:var(--red);font-weight:700">⏳ ${txt}</span>` : ` · <span style="color:var(--grey-soft)">${txt}</span>`;
}
function renderDevis(){
  const zone = document.getElementById('tab-devis');
  if(!zone) return;
  // Les devis en attente de réponse depuis le plus longtemps remontent en
  // tête — ce sont ceux qu'il faut relancer en priorité, plutôt que de les
  // laisser se noyer sous les demandes du jour (même logique que la file
  // d'attente Incidents).
  const enCours = DEVIS_CACHE.filter(x => !['refuse','expire'].includes(x.statut))
    .sort((a,b) => new Date(a.created_at) - new Date(b.created_at));
  const clos = DEVIS_CACHE.filter(x => ['refuse','expire'].includes(x.statut))
    .sort((a,b) => new Date(b.created_at) - new Date(a.created_at));
  const devisClosCount = clos.length;
  zone.innerHTML = `
    <div class="card">
      <h2>📝 Devis entreprises</h2>
      <p class="sub" style="margin-bottom:16px">Chiffrage envoyé à une entreprise avant engagement — n'affecte ni le stock ni le paiement.</p>
      ${enCours.length ? enCours.map(x => `
        <div class="row-item">
          <div class="row-top">
            <span class="row-title">${escHtml(x.raison_sociale)} · ${x.quantite} appareil${x.quantite>1?'s':''}</span>
            <span class="chip ${x.statut==='accepte'?'ok':x.statut==='envoye'?'en_attente':'a_faire'}">${DEVIS_STATUT_LABEL[x.statut]||x.statut}</span>
          </div>
          <div class="row-meta">${escHtml(x.email)}${x.date_debut&&x.date_fin?' · du '+frDate(x.date_debut)+' au '+frDate(x.date_fin):''} · ${euros(x.prix_propose_cents)}${x.notes?' · '+escHtml(x.notes):''}${devisAgeHtml(x)}</div>
          ${x.adresse?`<div class="row-meta">${BOARD_IC_PIN} ${escHtml(x.adresse)}</div>`:''}
          <div class="row-actions">
            ${x.statut==='brouillon'?`<button class="btn btn-blue" onclick="sendDevis(${x.id},this)">📧 Envoyer</button>`:''}
            ${x.statut==='envoye'?`<button class="btn btn-green" onclick="updateDevisStatut(${x.id},'accepte',this)">✅ Accepté</button>`:''}
            ${['brouillon','envoye'].includes(x.statut)?`<button class="btn btn-red" onclick="updateDevisStatut(${x.id},'refuse',this)">✕ Refusé</button>`:''}
            ${x.statut==='accepte'?`<button class="btn btn-green" onclick="convertirDevisEnReservation(${x.id})">✅ Convertir en réservation</button>`:''}
          </div>
        </div>`).join('') : '<p class="empty">Aucun devis en cours.</p>'}
      ${devisClosCount ? `<button class="btn btn-grey btn-block" style="margin-top:14px" onclick="toggleDevisClos()">${DEVIS_SHOW_CLOS?'← Revenir aux devis en cours':`🙈 Voir les devis clos — refusés/expirés (${devisClosCount})`}</button>` : ''}
      ${DEVIS_SHOW_CLOS ? clos.map(x => `
        <div class="row-item" style="opacity:.6;margin-top:10px">
          <div class="row-top">
            <span class="row-title">${escHtml(x.raison_sociale)} · ${x.quantite} appareil${x.quantite>1?'s':''}</span>
            <span class="chip a_faire">${DEVIS_STATUT_LABEL[x.statut]||x.statut}</span>
          </div>
          <div class="row-meta">${escHtml(x.email)}${x.date_debut&&x.date_fin?' · du '+frDate(x.date_debut)+' au '+frDate(x.date_fin):''} · ${euros(x.prix_propose_cents)}</div>
          <div class="row-actions"><button class="btn btn-grey" onclick="updateDevisStatut(${x.id},'envoye',this)">↩️ Rouvrir (remet en Envoyé)</button></div>
        </div>`).join('') : ''}
      <div style="margin-top:16px">
        <div class="section-title" style="margin-top:0">Nouveau devis</div>
        <label>Raison sociale *</label>
        <input type="text" id="dv-raison"/>
        <div class="inline-form" style="margin-top:8px">
          <div><label for="dv-prenom">Prénom du contact</label><input type="text" id="dv-prenom"/></div>
          <div><label for="dv-nom">Nom du contact</label><input type="text" id="dv-nom"/></div>
        </div>
        <div class="inline-form" style="margin-top:8px">
          <div><label for="dv-email">Email *</label><input type="email" id="dv-email"/></div>
          <div><label for="dv-tel">Téléphone</label><input type="tel" id="dv-tel"/></div>
        </div>
        <label style="margin-top:8px">SIRET (optionnel)</label>
        <input type="text" id="dv-siret"/>
        <label style="margin-top:8px">Adresse de livraison</label>
        <input type="text" id="dv-adresse"/>
        <p class="sub" style="font-size:12px;margin-top:2px">Pas obligatoire pour chiffrer, mais reprise telle quelle si le devis est accepté (voir "Convertir en réservation").</p>
        <div class="inline-form" style="margin-top:8px">
          <div><label for="dv-debut">Date début</label><input type="date" id="dv-debut" oninput="dvRecalcPrice()"/></div>
          <div><label for="dv-fin">Date fin</label><input type="date" id="dv-fin" oninput="dvRecalcPrice()"/></div>
        </div>
        <div class="inline-form" style="margin-top:8px">
          <div><label for="dv-qte">Quantité</label><input type="number" id="dv-qte" min="1" value="1" oninput="dvRecalcPrice()"/></div>
          <div><label for="dv-prix">Prix proposé (€)</label><input type="number" id="dv-prix" min="0" step="0.5"/></div>
        </div>
        <p id="dv-price-preview" class="sub" style="display:none;margin:-6px 0 10px;font-size:12px"></p>
        <label>Installation</label>
        <select id="dv-installation">${INSTALLATION_OPTIONS.map(o=>`<option value="${o}">${o}</option>`).join('')}</select>
        <label style="margin-top:8px">Notes (optionnel)</label>
        <input type="text" id="dv-notes"/>
        <div class="err" id="dv-err"></div>
        <button class="btn btn-blue btn-block" style="margin-top:8px" onclick="createDevis()">+ Créer le devis</button>
      </div>
    </div>`;
}
function dvRecalcPrice(){
  const debut = document.getElementById('dv-debut')?.value;
  const fin   = document.getElementById('dv-fin')?.value;
  const preview = document.getElementById('dv-price-preview');
  const prixEl = document.getElementById('dv-prix');
  if(!debut || !fin){ if(preview) preview.style.display = 'none'; return; }
  const days = Math.round((new Date(fin+'T00:00:00Z') - new Date(debut+'T00:00:00Z')) / 86400000);
  if(days < 1){ if(preview) preview.style.display = 'none'; return; }
  const qte = Math.max(1, parseInt(document.getElementById('dv-qte')?.value) || 1);
  const baseCents = Math.round(prCalcBase(days) * qte * 100);
  if(preview){
    preview.style.display = 'block';
    preview.textContent = `Base location (${days} j${qte>1?' × '+qte:''}) : ${euros(baseCents)} — ajuste le prix proposé pour une remise entreprise.`;
  }
  if(prixEl && !prixEl.value) prixEl.value = (baseCents/100).toFixed(2);
}
async function createDevis(){
  const errEl = document.getElementById('dv-err');
  errEl.style.display = 'none';
  const raison_sociale = document.getElementById('dv-raison').value.trim();
  const email = document.getElementById('dv-email').value.trim();
  if(!raison_sociale || !email){
    errEl.textContent = 'Raison sociale et email sont obligatoires.';
    errEl.style.display = 'block';
    return;
  }
  try{
    const r = await fetch(API('admin-devis'), {method:'POST', headers:authHeaders(), body:JSON.stringify({
      action:'create', raison_sociale, email,
      prenom: document.getElementById('dv-prenom').value.trim(),
      nom: document.getElementById('dv-nom').value.trim(),
      tel: document.getElementById('dv-tel').value.trim(),
      siret: document.getElementById('dv-siret').value.trim(),
      adresse: document.getElementById('dv-adresse').value.trim(),
      date_debut: document.getElementById('dv-debut').value || null,
      date_fin: document.getElementById('dv-fin').value || null,
      quantite: document.getElementById('dv-qte').value,
      installation: document.getElementById('dv-installation').value,
      prix_propose_cents: Math.round((parseFloat(document.getElementById('dv-prix').value)||0)*100),
      notes: document.getElementById('dv-notes').value,
    })});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    showToast('Devis créé', 'success');
    loadDevis();
  }catch(e){
    errEl.textContent = e.message; errEl.style.display = 'block';
  }
}
async function sendDevis(id, btn){
  btn.disabled = true;
  try{
    const r = await fetch(API('admin-devis'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'send', id})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    showToast('Devis envoyé par email', 'success');
    loadDevis();
  }catch(e){
    showToast(e.message, 'error');
    btn.disabled = false;
  }
}
async function updateDevisStatut(id, statut, btn){
  btn.disabled = true;
  try{
    const r = await fetch(API('admin-devis'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'update_statut', id, statut})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    loadDevis();
    showToast('Devis mis à jour', 'success');
  }catch(e){
    showToast(e.message, 'error');
    btn.disabled = false;
  }
}
// Pré-remplit le formulaire de création manuelle existant plutôt que de
// dupliquer la logique de création de réservation — l'admin garde la main
// pour vérifier/compléter avant de valider.
async function convertirDevisEnReservation(id){
  const x = DEVIS_CACHE.find(v => v.id === id);
  if(!x) return;
  switchAdminTab('reservations');
  // switchAdminTab a déjà déclenché loadReservations() sans l'attendre — on
  // l'attend nous-même ici pour être sûr que le formulaire (reservationCreerHtml)
  // est bien dans le DOM avant de le pré-remplir, sinon le second rendu de
  // loadReservations() écraserait nos valeurs juste après.
  await loadReservations();
  setReservationsView('creer');
  const set = (elId, val) => { const el = document.getElementById(elId); if(el) el.value = val || ''; };
  set('nr-prenom', x.prenom); set('nr-nom', x.nom);
  set('nr-tel', x.tel); set('nr-email', x.email);
  // Adresse de livraison — champ ajouté au devis le 2026-09-16 (audit) :
  // avant, "Convertir en réservation" laissait ce champ pourtant obligatoire
  // entièrement vide, il fallait le retaper de zéro à chaque conversion.
  set('nr-adresse', x.adresse);
  set('nr-debut', x.date_debut); set('nr-fin', x.date_fin);
  set('nr-qte', x.quantite);
  set('nr-prix', ((x.prix_propose_cents||0)/100).toFixed(2));
  const typeSel = document.getElementById('nr-type');
  if(typeSel){ typeSel.value = 'entreprise'; typeSel.dispatchEvent(new Event('change')); }
  set('nr-raison', x.raison_sociale); set('nr-siret', x.siret);
  // Le type d'installation choisi sur le devis (Autonome/Technicien) doit
  // suivre jusqu'à la réservation — sans ça le formulaire retombe sur
  // "Autonome" par défaut, et le transporteur est payé au tarif autonome
  // (30€) même si le devis promettait une installation technicien (40€).
  if(x.installation) set('nr-installation', x.installation);
  showToast('Formulaire pré-rempli depuis le devis — vérifie puis valide', 'success');
}
function exportStockCsv(){
  if(!STOCK_APPAREILS_CACHE.length){ showToast('Aucun appareil à exporter', 'error'); return; }
  downloadCsv(`stock-${new Date().toISOString().slice(0,10)}.csv`, STOCK_APPAREILS_CACHE, [
    {label:'N°', value:'numero'},
    {label:'Statut', value: a => a.en_location ? 'En location' : (APPAREIL_STATUT_LABEL[a.statut]||a.statut)},
    {label:'Localisation', value: a => LOCALISATION_LABEL[a.localisation]||a.localisation||''},
    {label:'Référence', value:'reference'},
    {label:'Note', value:'notes'},
  ]);
}
function addAppareil(){
  promptAction({title:'Ajouter des appareils', label:'Combien de climatiseurs veux-tu ajouter d\'un coup ?', value:'1', type:'number'}, async (v) => {
    const quantite = parseInt(v);
    if(!quantite || quantite < 1){ showToast('Indique un nombre valide', 'error'); return; }
    if(quantite > 500){ showToast('Maximum 500 à la fois', 'error'); return; }
    try{
      const r = await fetch(API('admin-stock'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'add', quantite})});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      loadStock();
      showToast(quantite > 1 ? `${quantite} climatiseurs ajoutés (n°${d.appareils[0].numero} à n°${d.appareils[d.appareils.length-1].numero})` : `Climatiseur n°${d.appareils[0].numero} ajouté`, 'success');
    }catch(e){ showToast(e.message, 'error'); }
  });
}
function deleteAppareil(id, numero){
  confirmAction(`Supprimer le climatiseur n°${numero} ? Impossible s'il a un historique de missions — marque-le "En panne" dans ce cas.`, async () => {
    try{
      const r = await fetch(API('admin-stock'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'delete', id})});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      loadStock();
      showToast(`Climatiseur n°${numero} supprimé`, 'success');
    }catch(e){ showToast(e.message, 'error'); }
  }, {danger:true, yesLabel:'Supprimer'});
}
function toggleStockSelectMode(){
  STOCK_SELECTION_MODE = !STOCK_SELECTION_MODE;
  if(!STOCK_SELECTION_MODE) STOCK_SELECTION.clear();
  loadStock(true);
}
function toggleStockItem(id, checked){
  if(checked) STOCK_SELECTION.add(id); else STOCK_SELECTION.delete(id);
  const card = document.getElementById('stock-card-'+id);
  if(card) card.classList.toggle('bulk-selected', checked);
  const bar = document.getElementById('stock-select-bar');
  if(bar){
    bar.classList.toggle('hidden', STOCK_SELECTION.size===0);
    const count = STOCK_SELECTION.size;
    bar.querySelector('span').textContent = `${count} appareil${count>1?'s':''} sélectionné${count>1?'s':''}`;
    const delBtn = bar.querySelector('button:last-child');
    if(delBtn) delBtn.innerHTML = `${IC_TRASH} Supprimer (${count})`;
  }
}
function cancelStockSelection(){ STOCK_SELECTION.clear(); STOCK_SELECTION_MODE = false; loadStock(true); }
async function deleteSelectedAppareils(){
  const ids = [...STOCK_SELECTION];
  if(!ids.length) return;
  confirmAction(`Supprimer ${ids.length} appareil${ids.length>1?'s':''} ? Impossible si l'un d'eux a un historique — marque-le "En panne" dans ce cas.`, async () => {
    const failedIds = [];
    for(const id of ids){
      try{
        const r = await fetch(API('admin-stock'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'delete', id})});
        const d = await r.json();
        if(!r.ok) failedIds.push(id);
      }catch(e){ failedIds.push(id); }
    }
    if(failedIds.length < ids.length){ STOCK_SELECTION.clear(); STOCK_SELECTION_MODE = false; }
    loadStock();
    if(failedIds.length) showToast(`Erreur sur les appareils : ${failedIds.join(', ')}`, 'error');
    else showToast(`${ids.length} appareil${ids.length>1?'s':''} supprimé${ids.length>1?'s':''}`, 'success');
  }, {danger:true, yesLabel:`Supprimer (${ids.length})`});
}
// Historique des mouvements d'un appareil (Module 6, Partie 5).
// Fiche administrateur complète d'un climatiseur (Module 6, Partie 9-10) :
// historique, réservations/clients associés, missions, incidents, entretien,
// et statistiques de rentabilité — un seul overlay, deux appels en parallèle.
async function voirFicheAppareil(id, numero){
  closeModal();
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'modal-overlay-el';
  overlay.innerHTML = `<div class="modal-box" style="max-width:520px"><h2>📋 Climatiseur n°${numero}</h2><p class="empty">Chargement…</p></div>`;
  document.body.appendChild(overlay);
  overlay.addEventListener('click', e => { if(e.target===overlay) closeModal(); });
  const box = overlay.querySelector('.modal-box');
  try{
    const [rDetail, rStats] = await Promise.all([
      fetch(API('admin-stock'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'detail', appareil_id:id})}),
      fetch(API('admin-stock'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'stats', appareil_id:id})}),
    ]);
    const d = await rDetail.json();
    if(!rDetail.ok) throw new Error(d.error||'Erreur');
    const s = await rStats.json().catch(()=>null);

    const statsHtml = (rStats.ok && s) ? `
      <div class="stat-grid" style="margin-bottom:16px">
        <div class="stat-tile"><div class="n">${s.nombre_locations}</div><div class="l">Locations</div></div>
        <div class="stat-tile"><div class="n">${s.jours_loues}</div><div class="l">Jours loués</div></div>
        <div class="stat-tile"><div class="n">${Math.round(s.taux_utilisation*100)}%</div><div class="l">Taux d'utilisation</div></div>
        <div class="stat-tile"><div class="n">${eurosMilliers(s.ca_genere_euros)}</div><div class="l">CA généré</div></div>
        <div class="stat-tile"><div class="n">${eurosMilliers(s.cout_maintenance_euros)}</div><div class="l">Coût maintenance</div></div>
        <div class="stat-tile"><div class="n" style="${s.rentabilite_estimee_euros<0?'color:var(--red)':'color:var(--green)'}">${eurosMilliers(s.rentabilite_estimee_euros)}</div><div class="l">Rentabilité estimée</div></div>
      </div>` : '';

    const reservationsHtml = (d.reservations||[]).slice(0,10).map(r => `
      <div class="row-item" style="padding:8px 10px">
        <div class="row-top"><span class="row-title" style="font-size:12.5px">${escHtml((r.prenom||'')+' '+(r.nom||''))}</span><span class="chip ${r.statut}">${RESA_LABEL[r.statut]||r.statut}</span></div>
        <div class="row-meta">${frDate(r.date_debut)} → ${frDate(r.date_fin)}${(r.ref && !isInternalRef(r.ref))?' · '+escHtml(r.ref):''}</div>
      </div>`).join('') || '<p class="empty">Aucune réservation.</p>';

    const missionsHtml = (d.missions||[]).slice(0,10).map(m => `
      <div class="row-item" style="padding:8px 10px">
        <div class="row-top"><span class="row-title" style="font-size:12.5px">${m.type==='livraison'?'📦 Livraison':'🔄 Récupération'}</span><span class="chip ${m.statut}">${LIV_LABEL[m.statut]||m.statut}</span></div>
        <div class="row-meta">${frDate(m.date_prevue)}${m.transporteur?.nom?' · 🚚 '+escHtml(m.transporteur.nom):''}</div>
      </div>`).join('') || '<p class="empty">Aucune mission.</p>';

    const incidentsHtml = (d.incidents||[]).slice(0,10).map(i => `
      <div class="row-item" style="padding:8px 10px">
        <div class="row-top"><span class="row-title" style="font-size:12.5px">${INCIDENT_TYPE_LABEL[i.type]||i.type}</span><span class="chip ${INCIDENT_CHIP[i.statut]||''}">${INCIDENT_STATUT_LABEL[i.statut]||i.statut}</span></div>
        <div class="row-meta">${new Date(i.created_at).toLocaleDateString('fr-FR')}${i.transporteur?.nom?' · 🚚 '+escHtml(i.transporteur.nom):''}</div>
      </div>`).join('') || '<p class="empty">Aucun incident.</p>';

    const mouvementsHtml = (d.mouvements||[]).slice(0,15).map(m => `
      <div class="row-item" style="padding:8px 10px">
        <div class="row-top"><span class="row-title" style="font-size:12.5px">${MOUVEMENT_TYPE_LABEL[m.type_evenement]||m.type_evenement}</span></div>
        <div class="row-meta">${new Date(m.created_at).toLocaleString('fr-FR',{dateStyle:'medium',timeStyle:'short'})}${m.utilisateur?' · '+escHtml(m.utilisateur):''}</div>
        ${m.commentaire?`<div class="row-meta" style="font-style:italic">📝 ${escHtml(m.commentaire)}${m.cout_cents?' · '+euros(m.cout_cents):''}</div>`:''}
      </div>`).join('') || '<p class="empty">Aucun mouvement enregistré.</p>';

    box.innerHTML = `
      <h2>${IC_BOX} Climatiseur n°${numero}</h2>
      <p class="sub" style="margin-bottom:14px">${escHtml(d.appareil.reference||'Sans référence')} · ${APPAREIL_STATUT_LABEL[d.appareil.statut]||d.appareil.statut} · ${LOCALISATION_LABEL[d.appareil.localisation]||d.appareil.localisation}</p>
      ${statsHtml}
      <div class="section-title" style="margin-top:0">Réservations (${(d.reservations||[]).length})</div>
      <div class="vlist" style="max-height:180px;overflow-y:auto;margin-bottom:14px">${reservationsHtml}</div>
      <div class="section-title">Missions transporteur (${(d.missions||[]).length})</div>
      <div class="vlist" style="max-height:180px;overflow-y:auto;margin-bottom:14px">${missionsHtml}</div>
      <div class="section-title">Incidents (${(d.incidents||[]).length})</div>
      <div class="vlist" style="max-height:150px;overflow-y:auto;margin-bottom:14px">${incidentsHtml}</div>
      <div class="section-title">Historique des mouvements</div>
      <div class="vlist" style="max-height:220px;overflow-y:auto">${mouvementsHtml}</div>
      <div class="modal-actions" style="margin-top:14px"><button class="btn btn-grey btn-block" onclick="closeModal()">Fermer</button></div>`;
  }catch(e){
    box.innerHTML = `<h2>📋 Climatiseur n°${numero}</h2><p class="empty">Impossible de charger la fiche.</p><div class="modal-actions"><button class="btn btn-grey btn-block" onclick="closeModal()">Fermer</button></div>`;
  }
}
// Clic direct depuis une tuile du "Tableau de bord du parc" (ex. "Hors
// service") vers la liste filtrée correspondante — évite de redescendre à
// la main jusqu'au formulaire de filtres pour reproduire le même chiffre.
function filterStockRapide(statut){
  STOCK_FILTRES = { filtre_statut: statut };
  loadStock();
}
function applyStockFiltres(){
  const numero = document.getElementById('stock-f-numero')?.value.trim();
  const statut = document.getElementById('stock-f-statut')?.value;
  const localisation = document.getElementById('stock-f-localisation')?.value;
  const client = document.getElementById('stock-f-client')?.value.trim();
  const periodeDebut = document.getElementById('stock-f-periode-debut')?.value;
  STOCK_FILTRES = {};
  if(numero) STOCK_FILTRES.filtre_numero = numero;
  if(statut) STOCK_FILTRES.filtre_statut = statut;
  if(localisation) STOCK_FILTRES.filtre_localisation = localisation;
  if(client) STOCK_FILTRES.filtre_client = client;
  if(periodeDebut) STOCK_FILTRES.filtre_periode_debut = periodeDebut;
  loadStock();
}
function resetStockFiltres(){
  STOCK_FILTRES = {};
  loadStock();
}
async function sendAppareilStatutUpdate(id, statut, justification, coutCents){
  try{
    const r = await fetch(API('admin-stock'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'update', id, statut, justification, cout_cents:coutCents})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    loadStock();
    showToast('Statut mis à jour', 'success');
  }catch(e){
    showToast(e.message, 'error');
    // Sans ça, le menu déroulant reste affiché sur la valeur choisie même si
    // l'enregistrement a échoué — l'admin croit le changement fait alors que
    // l'appareil garde son vrai statut côté serveur (ex. contrainte SQL du
    // statut "loué" pas encore appliquée en prod).
    loadStock();
  }
}
// Panne/maintenance (Partie 9) : justification demandée, gardée dans
// l'historique du mouvement — utile pour comprendre plus tard "pourquoi".
function updateAppareilStatut(id, statut){
  if(['panne','maintenance'].includes(statut)){
    promptAction({title:'Pourquoi ce changement ?', label:'Justification (optionnelle)', placeholder:'Ex. climatiseur ne refroidit plus'}, (justification) => {
      sendAppareilStatutUpdate(id, statut, justification, null);
    });
    return;
  }
  sendAppareilStatutUpdate(id, statut, '', null);
}
function editAppareilReference(id, current){
  promptAction({title:'Référence produit', label:'Ex. RWAC10KA+ ou numéro de série', value:current, placeholder:'RWAC10KA+'}, async (reference) => {
    try{
      const r = await fetch(API('admin-stock'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'update', id, reference})});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      loadStock();
      showToast('Référence mise à jour', 'success');
    }catch(e){ showToast(e.message, 'error'); }
  });
}
function editAppareilNote(id, current){
  promptAction({title:'Note', label:'Bruit anormal, à réviser, rayure…', value:current, placeholder:'Ex : bruit anormal en marche'}, async (notes) => {
    try{
      const r = await fetch(API('admin-stock'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'update', id, notes})});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      loadStock();
      showToast('Note mise à jour', 'success');
    }catch(e){ showToast(e.message, 'error'); }
  });
}

// ── RÉSERVATIONS ──────────────────────────────────────────────────────────────
const STATUTS_RESA = ['en_attente','confirmee','annulee','terminee'];
let RESERVATIONS_CACHE = [];
let RESERVATIONS_FILTER = 'toutes';
let RESERVATIONS_SHOW_MASQUEES = false;
let RESERVATIONS_VIEW = 'liste'; // 'liste' | 'calendrier' — le calendrier vit ici plutôt que dans un onglet séparé (même données, juste groupées par semaine)
// Sélection multiple + suppression en masse (demande d'Aly, 2026-09-16) —
// même mécanique que Stock (toggleStockSelectMode/toggleStockItem), voir
// aussi la barre .bulk-select-bar partagée. Marche sur les 2 vues rendues en
// parallèle par renderReservations() (cartes mobile + tableau grand écran) et
// sur tous les filtres (Actives/Hors zone/En attente/Confirmées/
// Prolongations/Annulées/Terminées) — RESA_SELECTION garde les ids cochés
// même en changeant de filtre, pour cocher des réservations réparties sur
// plusieurs onglets avant de les supprimer d'un coup si besoin.
let RESA_SELECTION_MODE = false;
let RESA_SELECTION = new Set();

// Nombre de nuits + urgence relative à côté des dates — évite le calcul mental
// pour prioriser d'un coup d'œil parmi une longue liste.
function nightsLabel(dateDebut, dateFin){
  const nights = Math.round((new Date(dateFin+'T00:00:00') - new Date(dateDebut+'T00:00:00')) / 86400000);
  return nights>0 ? `${nights} jour${nights>1?'s':''}` : '';
}
function relLabel(dateDebut){
  const today = new Date(); today.setHours(0,0,0,0);
  const diffDays = Math.round((new Date(dateDebut+'T00:00:00') - today) / 86400000);
  if(diffDays===0) return "aujourd'hui";
  if(diffDays===1) return 'demain';
  if(diffDays===-1) return 'hier';
  if(diffDays>1 && diffDays<=13) return `dans ${diffDays} j`;
  if(diffDays>13) return `dans ${Math.round(diffDays/7)} sem.`;
  if(diffDays<-1) return `il y a ${Math.abs(diffDays)} j`;
  return "aujourd'hui";
}
// Livraison aujourd'hui ou demain = à traiter en priorité, mérite d'être en rouge
// plutôt que dans le même or discret que le reste des dates à venir.
function isUrgent(dateDebut){
  const today = new Date(); today.setHours(0,0,0,0);
  const diffDays = Math.round((new Date(dateDebut+'T00:00:00') - today) / 86400000);
  return diffDays>=0 && diffDays<=1;
}
// MANUEL-xxx/PROLONG-xxx sont des identifiants techniques générés en interne,
// jamais vus par le client — aucun intérêt à les afficher. LOC-xxx est le vrai
// numéro de commande envoyé au client dans son email de confirmation, utile si
// un client rappelle en le citant.
function isInternalRef(ref){
  return !ref || /^(MANUEL|PROLONG)-/.test(ref);
}
// Numéro de commande cliquable → copié dans le presse-papiers (voir
// copyText()), au lieu de forcer une sélection manuelle du texte pour le
// copier. '—' si la référence est un identifiant technique interne (voir
// isInternalRef) : rien d'utile à copier dans ce cas.
function refCopyHtml(ref){
  if(isInternalRef(ref)) return '—';
  const safe = escHtml(ref).replace(/'/g, "\\'");
  return `<span class="ref-copy" title="Copier le numéro de commande" onclick="copyText('Référence','${safe}')">${escHtml(ref)}</span>`;
}
// Badge "code promo" sur une réservation — affiché dès que parrain_code est
// rempli, quelle que soit son origine (ancien système "PRENOM10/20/30" ou
// nouveau panneau Offres, voir admin-promotions.js). Corrige un bug trouvé à
// l'audit : l'ancienne version devinait le pourcentage par une regex sur le
// code (ex. "ETE2026" → lu à tort comme "2026%"), donc n'affichait le badge
// que pour les codes historiques et jamais pour un code créé dans l'onglet
// Offres. On affiche maintenant juste le code, sans deviner de pourcentage —
// le montant réellement facturé reste de toute façon visible juste à côté.
// Badges "extra" de la fiche réservation (forfait/promo/partenaire) — pas de
// séparateur " · " en dur ici : ils sont posés côte à côte dans une rangée à
// eux (.resa-badges-row, flex-wrap) plutôt que concaténés dans une seule
// phrase, pour ne jamais déborder de la carte quand plusieurs badges
// s'appliquent en même temps (amélioration UX, demande d'Aly).
function resaPromoBadgeHtml(res){
  if(!res.parrain_code)return '';
  return '<span class="resa-badge" style="background:var(--gold-lt);color:var(--gold-d);border-color:var(--gold)">Code promo : '+escHtml(res.parrain_code)+'</span>';
}
// Badge "pack à prix fixe" — affiché si la réservation vient d'un Pack
// Sérénité (voir admin-forfaits.js). res.forfait vient de la jointure
// forfait:forfaits(nom) côté serveur (admin-reservations.js) ; si le pack a
// depuis été supprimé (jointure vide), on retombe sur "Pack (supprimé)"
// plutôt que de ne rien afficher — la réservation reste marquée comme telle.
function resaForfaitBadgeHtml(res){
  if(!res.forfait_id)return '';
  const nom=res.forfait?.nom||'Pack (supprimé)';
  return '<span class="resa-badge" style="background:var(--blue-lt);color:var(--blue);border-color:var(--blue)">🎁 '+escHtml(nom)+'</span>';
}
function resaPartenaireBadgeHtml(res){
  if(!res.partenaire)return '';
  return '<span class="resa-badge" style="background:var(--blue-lt);color:var(--blue);border-color:var(--blue)">🤝 '+escHtml(res.partenaire.nom)+' ('+euros(res.partenaire_commission_cents)+')</span>';
}
// Qui s'occupe de la livraison / récupération d'une réservation — lit le
// cache Livraisons déjà chargé (LIVRAISONS_CACHE), quelle que soit la
// dernière page qui l'a alimenté (Livraisons, Réservations ou Calendrier
// le rafraîchissent tous désormais). Vide tant que rien n'a encore chargé
// de missions dans cette session.
function agentLineHtml(resId){
  const missions = (typeof LIVRAISONS_CACHE!=='undefined' ? LIVRAISONS_CACHE : [])
    .filter(m => m.reservation && m.reservation.id===resId && m.statut!=='annule' && !m.masquee);
  if(!missions.length) return '';
  const liv = missions.find(m => m.type==='livraison');
  const rec = missions.find(m => m.type==='recuperation');
  const nomOf = m => m.transporteur ? escHtml(m.transporteur.nom) : '<span style="color:var(--red);font-weight:700">Non assigné</span>';
  // Une mission non assignée affichait juste "Non assigné" en texte figé —
  // pour dispatcher il fallait changer d'onglet vers Livraisons, retrouver la
  // même mission dans une liste plus longue, puis assigner. Un select direct
  // ici (même pattern que renderLivraisons) évite ce détour pour l'action la
  // plus courante sur une réservation qui vient d'être confirmée.
  const assignSelect = m => {
    const options = ['<option value="">Non assigné</option>'].concat(
      (typeof TRANSPORTEURS_CACHE!=='undefined' ? TRANSPORTEURS_CACHE : []).map(t => `<option value="${t.id}">${escHtml(t.nom)}</option>`)
    ).join('');
    return `<select onchange="assignTransporteur(${m.id}, this.value, this)" style="border-color:var(--red);border-width:1.5px;font-size:12px;padding:1px 4px">${options}</select>`;
  };
  // Le même livreur fait très souvent les deux — une seule ligne au lieu de
  // répéter son nom deux fois (utile surtout sur mobile où chaque ligne compte).
  const parts = [];
  if(liv && rec && liv.transporteur && rec.transporteur && liv.transporteur.id === rec.transporteur.id){
    parts.push(`<span>🚚 Livraison + récupération : ${nomOf(liv)}</span>`);
  }else{
    if(liv) parts.push(`<span>📦 Livraison : ${liv.transporteur ? nomOf(liv) : assignSelect(liv)}</span>`);
    if(rec) parts.push(`<span>🔄 Récupération : ${rec.transporteur ? nomOf(rec) : assignSelect(rec)}</span>`);
  }
  return parts.length ? `<div class="row-meta" style="margin-top:4px;display:flex;gap:10px;align-items:center;flex-wrap:wrap">${parts.join('')}</div>` : '';
}
// Sélecteur de statut + menu "⋯" — partagés par la carte (mobile/tablette)
// et la ligne de tableau (grand écran) pour ne pas maintenir 2 fois la
// même liste d'actions.
function reservationStatutSelectHtml(res){
  return `<select aria-label="Changer le statut" onchange="updateReservationStatut(${res.id}, this.value, this)">
        <option value="">Changer statut…</option>
        ${STATUTS_RESA.map(s=>`<option value="${s}" ${s===res.statut?'selected':''}>${RESA_LABEL[s]}</option>`).join('')}
      </select>`;
}
function reservationMoreActionsHtml(res, compact){
  return `<details class="more-actions${compact?' compact':''}"${compact?'':' style="margin-left:auto"'}>
          <summary title="Plus d'actions">⋯</summary>
          <div class="more-actions-menu">
            <button onclick="openEditReservationModal(${res.id})">${IC_EDIT} Modifier</button>
            <button onclick="duplicateReservation(${res.id})">${IC_COPY} Réservation similaire (même client)</button>
            ${res.statut==='en_attente' && res.source==='manuel' && (res.email || res.tel) ? `<button onclick="renvoyerLienPaiement(${res.id}, ${res.tel?'true':'false'})">${IC_CYCLE} Renvoyer le lien de paiement</button>` : ''}
            ${res.appareils_en_attente_validation?`<button onclick="validerAppareilsReservation(${res.id})">${IC_SEARCH} Valider l'appareil attribué</button>`:''}
            ${res.statut==='confirmee'?`<button onclick="reaffecterAppareilReservation(${res.id})">${IC_SWAP} Réaffecter l'appareil</button>`:''}
            ${res.statut==='confirmee'?`<button onclick="proposerOffrePrivilegeManuelle(${res.id})">${IC_STAR} Proposer l'Offre Privilège</button>`:''}
            ${res.statut!=='remboursee' && res.statut!=='en_attente' && res.stripe_payment_intent_id ? `<button onclick="rembourserReservation(${res.id})">${IC_CARD} Rembourser</button>` : ''}
            ${res.statut!=='annulee'?`<button class="danger" onclick="cancelReservation(${res.id})">Annuler la réservation</button>`:''}
            <button class="danger" onclick="deleteReservation(${res.id}, '${res.statut}')">${IC_TRASH} Supprimer de l'écran</button>
          </div>
        </details>`;
}
function reservationRowHtml(res, readOnly){
  const nom = escHtml((res.prenom||'')+' '+(res.nom||''))||'—';
  // Texte libre (raison sociale saisie par le client), pas un mot-clé fixe :
  // dans une pastille .chip (nowrap), un nom d'entreprise un peu long fait
  // déborder la carte hors de l'écran au lieu de rétrécir/passer à la ligne
  // (même bug que sur les fiches client, corrigé juste avant). Affiché en
  // texte normal sur sa propre ligne à la place.
  const entrepriseTag = res.type_client==='entreprise' ? `<div class="row-meta">${IC_OFFICE} ${escHtml(res.raison_sociale||'Entreprise')}</div>` : '';
  if(res.masquee){
    return `
      <div class="row-item" style="opacity:.6">
        <div class="row-top">
          <span class="row-title">${nom}</span>
          <span class="chip ${res.statut}">${RESA_LABEL[res.statut]||res.statut}</span>
        </div>
        <div class="resa-addr">${BOARD_IC_PIN} <span class="resa-addr-txt">${escHtml(res.adresse||'—')}</span></div>
        <div class="resa-dates"><span class="resa-date-range">${frDate(res.date_debut)} → ${frDate(res.date_fin)}</span></div>
        <div class="resa-bottom"><span class="resa-price">${euros(res.prix_total_cents)}</span>${isInternalRef(res.ref)?'':`<span class="resa-sub">${refCopyHtml(res.ref)}</span>`}</div>
        ${readOnly ? '' : `<div class="row-actions"><button class="btn btn-grey" onclick="restoreReservation(${res.id})">Restaurer</button></div>`}
      </div>`;
  }
  const isSelected = RESA_SELECTION.has(res.id);
  return `
    <div class="row-item${isSelected?' bulk-selected':''}" id="resa-card-${res.id}">
      <div class="row-top">
        ${RESA_SELECTION_MODE?`<input type="checkbox" class="bulk-select-cb" ${isSelected?'checked':''} onchange="toggleResaItem(${res.id}, this.checked)">`:''}
        <span class="row-title">${nom}</span>
        <span style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;justify-content:flex-end">
          ${res.hors_zone?`<span class="chip probleme" title="Affectation manuelle requise">${IC_WARN} Hors zone</span>`:''}
          ${res.source==='site_prolongation'?`<span class="chip en_location">${IC_CYCLE} Prolongée</span>`:''}
          ${res.appareils_en_attente_validation?`<span class="chip a_faire" title="Appareil(s) pas encore validé(s) par l'administration">${IC_SEARCH} Appareil à valider</span>`:''}
          <span class="chip ${STATUT_COMMANDE_CSS[res.statut_commande]||res.statut}">${STATUT_COMMANDE_LABEL[res.statut_commande]||RESA_LABEL[res.statut]||res.statut}</span>
        </span>
      </div>
      ${entrepriseTag}
      <div class="resa-addr">${BOARD_IC_PIN} <span class="resa-addr-txt">${escHtml(res.adresse||'—')}</span></div>
      ${res.source_channel==='click_collect'?`
      <button onclick="openIdentite(${res.id})" title="Click & Collect : pièce d'identité envoyée par le client (supprimée 30 jours après la fin de la location)"
        style="display:flex;align-items:center;gap:6px;margin-top:6px;padding:5px 10px;border:1px solid var(--blue);border-radius:100px;background:var(--blue-lt);color:var(--blue);font-size:12px;font-weight:600;cursor:pointer">
        ${IC_CAMERA} Pièce d'identité (Click & Collect)
      </button>`:''}
      ${res.fenetre_photo_path?`
      <button onclick="openFenetrePhoto(${res.id})" title="Le client ne connaissait pas son type de fenêtre — il a envoyé une photo à la place"
        style="display:flex;align-items:center;gap:6px;margin-top:6px;padding:5px 10px;border:1px solid var(--blue);border-radius:100px;background:var(--blue-lt);color:var(--blue);font-size:12px;font-weight:600;cursor:pointer">
        ${IC_CAMERA} Photo de la fenêtre envoyée par le client
      </button>`:''}
      ${(res.instructions_acces||res.etage||res.ascenseur||res.fenetre||(res.type_client==='entreprise'&&res.siret))?`
      <details class="resa-details">
        <summary>${IC_PIN} Détails d'accès</summary>
        <div class="resa-details-body">
          ${res.instructions_acces?`<div class="resa-sub" style="color:var(--amber);font-weight:700">${IC_PIN} ${escHtml(res.instructions_acces)}</div>`:''}
          ${(res.etage||res.ascenseur||res.fenetre||(res.type_client==='entreprise'&&res.siret))?`<div class="mission-meta-grid" style="border-top:none;padding-top:0;margin-top:6px">${[res.etage?IC_FLOOR+' Étage '+escHtml(res.etage):'',res.ascenseur&&res.ascenseur!=='—'?IC_ELEVATOR+' Ascenseur : '+escHtml(res.ascenseur):'',res.fenetre?IC_WINDOW+' '+escHtml(res.fenetre):'',(res.type_client==='entreprise'&&res.siret)?IC_OFFICE+' SIRET : '+escHtml(res.siret):''].filter(Boolean).map(b=>`<div class="mission-meta-item">${b}</div>`).join('')}</div>`:''}
        </div>
      </details>`:''}
      <div class="resa-dates">
        <span class="resa-date-range">${BOARD_IC_CAL} ${frDate(res.date_debut)} → ${frDate(res.date_fin)}</span>
        <span class="resa-rel ${isUrgent(res.date_debut)||isUrgent(res.date_fin)?'urgent':''}">${nightsLabel(res.date_debut,res.date_fin)} · ${relLabel(res.date_debut)}</span>
      </div>
      ${res.date_recuperation_souhaitee?`<div class="resa-sub" style="color:var(--grey);margin-top:2px">${IC_CYCLE} Récup. souhaitée le ${frDate(res.date_recuperation_souhaitee)}${res.creneau_recuperation?' · '+escHtml(res.creneau_recuperation):''}</div>`:''}
      <div class="resa-bottom">
        <span class="resa-price">${euros(res.prix_total_cents)}${res.express?` <span style="background:var(--amber-bg);color:var(--amber);font-size:11px;font-weight:700;padding:1px 7px;border-radius:100px;border:1px solid rgba(180,83,9,.4);vertical-align:middle;margin-left:4px">${IC_ZAP} Express</span>`:''}</span>
        <span class="resa-sub">${res.quantite||1} climatiseur${(res.quantite||1)>1?'s':''}${isInternalRef(res.ref)?'':' · '+refCopyHtml(res.ref)}${res.creneau?' · Créneau : '+escHtml(res.creneau):''}</span>
      </div>
      ${(res.forfait_id||res.parrain_code||res.partenaire)?`<div class="resa-badges-row">${resaForfaitBadgeHtml(res)}${resaPromoBadgeHtml(res)}${resaPartenaireBadgeHtml(res)}</div>`:''}
      ${res.statut==='confirmee' ? agentLineHtml(res.id) : ''}
      ${res.dernier_envoi_lien ? `<div class="resa-sub" style="color:${res.dernier_envoi_lien.statut==='envoye'?'var(--green)':'var(--red)'}">${res.dernier_envoi_lien.statut==='envoye'?IC_CHECK:IC_WARN} Lien de paiement par ${res.dernier_envoi_lien.canal==='sms'?'SMS':'email'} le ${frDateHeure(res.dernier_envoi_lien.quand)}${res.dernier_envoi_lien.statut==='envoye'?'':' (échec)'}</div>` : ''}
      ${readOnly ? '' : `
      <div class="row-actions">
        ${contactButtonsHtml(res.tel)}
        ${reservationStatutSelectHtml(res)}
        ${reservationMoreActionsHtml(res)}
      </div>`}
    </div>`;
}
const MOTIFS_OPTIONS = ['Chaleur','Bébé / Santé','Airbnb / Location','Événement'];
// ── Modifier une réservation (tous les champs, sauf les dates de location) ──
// Les dates pilotent le calcul du stock disponible et la date des missions
// livraison/récupération déjà créées — les changer à la main ici les
// désynchroniserait silencieusement. Pour changer les dates d'une location,
// annule et recrée la réservation (le stock et les missions restent cohérents).
function openEditReservationModal(id){
  const r = RESERVATIONS_CACHE.find(x => x.id === id);
  if(!r) return;
  closeModal();
  const motifsList = (r.motifs||'').split(',').map(m=>m.trim()).filter(Boolean);
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'modal-overlay-el';
  overlay.innerHTML = `
    <div class="modal-box" style="max-width:420px;max-height:85vh;overflow-y:auto">
      <h2 style="margin-bottom:14px">${IC_EDIT} Modifier la réservation</h2>
      <label for="er-prenom">Prénom</label>
      <input type="text" id="er-prenom" value="${escHtml(r.prenom||'')}"/>
      <label for="er-nom" style="margin-top:8px">Nom</label>
      <input type="text" id="er-nom" value="${escHtml(r.nom||'')}"/>
      <label for="er-tel" style="margin-top:8px">Téléphone</label>
      <input type="tel" id="er-tel" value="${escHtml(r.tel||'')}"/>
      <label for="er-tel2" style="margin-top:8px">Téléphone secondaire (secours)</label>
      <input type="tel" id="er-tel2" value="${escHtml(r.tel_secondaire||'')}"/>
      <label for="er-email" style="margin-top:8px">Email</label>
      <input type="text" id="er-email" value="${escHtml(r.email||'')}"/>
      <div style="margin-top:8px">${typeClientFieldsHtml('er', r)}</div>
      <label for="er-adresse" style="margin-top:14px">Adresse</label>
      <input type="text" id="er-adresse" value="${escHtml(r.adresse||'')}"/>
      <div class="inline-form" style="margin-top:8px">
        <div><label for="er-qte">Quantité</label><input type="number" id="er-qte" min="1" max="20" value="${r.quantite||1}"/></div>
        <div><label for="er-prix">Prix total (€)</label><input type="number" id="er-prix" min="0" step="0.5" value="${((r.prix_total_cents||0)/100)}"/></div>
      </div>
      ${logisticsFieldsHtml('er', r)}
      <label for="er-logement" style="margin-top:8px">Surface à climatiser</label>
      <select id="er-logement">
        <option value="" ${!r.logement?'selected':''}>—</option>
        ${['Studio','T2','T3/T4','Maison'].map(o=>`<option ${r.logement===o?'selected':''}>${o}</option>`).join('')}
      </select>
      <label for="er-parrain" style="margin-top:8px">Code parrain (optionnel)</label>
      <input type="text" id="er-parrain" value="${escHtml(r.parrain_code||'')}"/>
      <label style="margin-top:8px">Motif de location (optionnel)</label>
      <div class="periods" id="er-motifs" style="margin:0;flex-wrap:wrap;height:auto">
        ${MOTIFS_OPTIONS.map(m => `<button type="button" data-motif="${m}" class="${motifsList.includes(m)?'on':''}" onclick="this.classList.toggle('on')" style="flex:none;padding:8px 14px">${m}</button>`).join('')}
      </div>
      <label for="er-date-recup" style="margin-top:10px">Date de récupération souhaitée (optionnelle)</label>
      <input type="date" id="er-date-recup" value="${escHtml(r.date_recuperation_souhaitee||'')}"/>
      <label for="er-cren-recup" style="margin-top:6px">Créneau de récupération</label>
      <select id="er-cren-recup">
        <option value="" ${!r.creneau_recuperation?'selected':''}>—</option>
        <option value="8h – 10h" ${r.creneau_recuperation==='8h – 10h'?'selected':''}>8h – 10h</option>
        <option value="10h – 12h" ${r.creneau_recuperation==='10h – 12h'?'selected':''}>10h – 12h</option>
      </select>
      <label style="margin-top:14px;display:flex;align-items:center;gap:8px;text-transform:none;font-weight:500;font-size:13.5px;color:var(--black)">
        <input type="checkbox" id="er-mkt" style="width:auto" ${r.mkt_consent?'checked':''}/> Le client accepte de recevoir les offres et actualités par email
      </label>
      <p class="sub" style="margin-top:12px;font-size:12px">Les dates de location ne se modifient pas ici (ça toucherait le stock et les missions déjà créées) — pour ça, annule cette réservation et recrées-en une avec les bonnes dates.</p>
      <div class="modal-actions" style="margin-top:10px">
        <button class="btn btn-grey">Annuler</button>
        <button class="btn btn-blue">Enregistrer</button>
      </div>
      <div class="err" id="er-err"></div>
    </div>`;
  document.body.appendChild(overlay);
  const [cancelBtn, okBtn] = overlay.querySelectorAll('.modal-actions .btn');
  cancelBtn.onclick = closeModal;
  okBtn.onclick = async () => {
    const errEl = document.getElementById('er-err');
    errEl.style.display = 'none';
    ['er-prenom','er-nom','er-adresse'].forEach(id => document.getElementById(id)?.classList.remove('field-err'));
    const body = {
      action: 'update', id,
      prenom: document.getElementById('er-prenom').value.trim(),
      nom: document.getElementById('er-nom').value.trim(),
      tel: document.getElementById('er-tel').value.trim(),
      tel_secondaire: document.getElementById('er-tel2').value.trim(),
      email: document.getElementById('er-email').value.trim(),
      adresse: document.getElementById('er-adresse').value.trim(),
      quantite: document.getElementById('er-qte').value,
      prix_total_cents: Math.round((parseFloat(document.getElementById('er-prix').value)||0)*100),
      logement: document.getElementById('er-logement').value,
      parrain_code: document.getElementById('er-parrain').value.trim(),
      motifs: [...document.querySelectorAll('#er-motifs button.on')].map(b => b.dataset.motif).join(', '),
      mkt_consent: document.getElementById('er-mkt').checked,
      creneau_recuperation: document.getElementById('er-cren-recup').value || null,
      date_recuperation_souhaitee: document.getElementById('er-date-recup').value || null,
      ...typeClientPayload('er'),
      ...logisticsPayload('er'),
    };
    delete body.creneau_livraison; // pas de champ créneau ici, ne rien écraser par erreur
    // Même garde-fou que la création d'une réservation (nr-prenom/nr-nom/nr-adresse) :
    // sans ça, cette fenêtre pouvait enregistrer un nom ou une adresse vides.
    const missing = [
      ['er-prenom', !body.prenom], ['er-nom', !body.nom], ['er-adresse', !body.adresse],
    ].filter(([,bad]) => bad).map(([id]) => id);
    if(missing.length){
      missing.forEach(id => document.getElementById(id)?.classList.add('field-err'));
      errEl.textContent = 'Prénom, nom et adresse sont obligatoires — les champs en rouge sont à compléter.';
      errEl.style.display = 'block';
      const first = document.getElementById(missing[0]);
      first?.scrollIntoView({behavior:'smooth', block:'center'});
      first?.focus();
      return;
    }
    okBtn.disabled = true;
    try{
      const r2 = await fetch(API('admin-reservations'), {method:'POST', headers:authHeaders(), body:JSON.stringify(body)});
      const d = await r2.json();
      if(!r2.ok) throw new Error(d.error||'Erreur');
      Object.assign(r, body);
      closeModal();
      renderReservations();
      showToast('Réservation mise à jour', 'success');
    }catch(e){
      okBtn.disabled = false;
      errEl.textContent = e.message; errEl.style.display = 'block';
    }
  };
}
async function loadReservations(silent){
  const zone = document.getElementById('tab-reservations');
  if(!silent) zone.innerHTML = loading();
  try{
    const [r, lr, tr, sr] = await Promise.all([
      fetch(API('admin-reservations'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list'})}),
      fetch(API('admin-livraisons'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list'})}),
      fetch(API('admin-transporteurs'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list'})}),
      fetch(API('admin-stock'), {method:'POST', headers:authHeaders(), body:JSON.stringify({})}),
    ]);
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    RESERVATIONS_CACHE = d.reservations || [];
    // Alimente aussi LIVRAISONS_CACHE (partagé avec l'onglet Livraisons) pour
    // pouvoir afficher qui est assigné à chaque réservation ici.
    const ld = await lr.json().catch(()=>null);
    if(ld) LIVRAISONS_CACHE = ld.livraisons || [];
    // Et TRANSPORTEURS_CACHE, nécessaire pour le select d'assignation directe
    // dans agentLineHtml (assigner sans changer d'onglet).
    const td = await tr.json().catch(()=>null);
    if(td) TRANSPORTEURS_CACHE = td.transporteurs || TRANSPORTEURS_CACHE;
    // Et STOCK_APPAREILS_CACHE — le calendrier (vue Gantt) affiche une ligne
    // par appareil du parc, indépendamment de si l'onglet Stock a déjà été
    // ouvert ou non cette session.
    const sd = await sr.json().catch(()=>null);
    if(sr.ok && sd) STOCK_APPAREILS_CACHE = sd.appareils || STOCK_APPAREILS_CACHE;
    // Un rafraîchissement silencieux (auto-refresh toutes les heures, voir
    // window._alertsInterval — pas celui-ci, mais le même principe
    // s'applique à tout rechargement en arrière-plan de cet onglet) ne doit
    // JAMAIS effacer le formulaire "Créer" en cours de saisie —
    // renderReservationsToolbar() reconstruit reservationCreerHtml() de
    // zéro, un formulaire vierge. Un admin au téléphone en train de saisir
    // une réservation perdrait tout ce qu'il a déjà tapé sans même s'en
    // rendre compte. Le formulaire ne dépend d'aucune donnée rafraîchie ici
    // (RESERVATIONS_CACHE etc. ne servent qu'aux vues Liste/Calendrier) —
    // rien à resynchroniser pour lui, sans risque à sauter ce rendu.
    if(!(silent && RESERVATIONS_VIEW === 'creer')) renderReservationsToolbar();
    renderReservations();
  }catch(e){
    zone.innerHTML = '<p class="empty">Erreur de chargement.</p><button class="btn btn-blue btn-block" style="margin-top:10px" onclick="loadReservations()">↻ Réessayer</button>';
  }
}
function renderReservationsToolbar(){
  const zone = document.getElementById('tab-reservations');
  const masqueesCount = RESERVATIONS_CACHE.filter(r => r.masquee).length;
  const horsZoneCount = RESERVATIONS_CACHE.filter(r => r.hors_zone && !r.masquee).length;
  const filters = [
    {key:'toutes', label:'Actives'},
    {key:'hors_zone', label:`${IC_WARN} Hors zone${horsZoneCount?' ('+horsZoneCount+')':''}`},
    {key:'en_attente', label:'En attente'},
    {key:'confirmee', label:'Confirmées'},
    {key:'prolongation', label:`${IC_CYCLE} Prolongations`},
    {key:'annulee', label:'Annulées'},
    {key:'terminee', label:'Terminées'},
  ];
  zone.innerHTML = `
    <div class="periods" style="margin-bottom:16px;overflow-x:auto;-webkit-overflow-scrolling:touch">
      <button class="${RESERVATIONS_VIEW==='liste'?'on':''}" style="flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;gap:5px;white-space:nowrap" onclick="setReservationsView('liste')">${IC_LIST} Liste</button>
      <button class="${RESERVATIONS_VIEW==='calendrier'?'on':''}" style="flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;gap:5px;white-space:nowrap" onclick="setReservationsView('calendrier')">${IC_CAL} Calendrier</button>
      <button class="${RESERVATIONS_VIEW==='creer'?'on':''}" style="flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;gap:5px;white-space:nowrap" onclick="setReservationsView('creer')">${IC_PLUS} Créer</button>
      <button class="${RESERVATIONS_VIEW==='prolonger'?'on':''}" style="flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;gap:5px;white-space:nowrap" onclick="PROLONG_ORIG=null;setReservationsView('prolonger')">${IC_CYCLE} Prolonger</button>
      <button class="${RESERVATIONS_VIEW==='prolongation_masse'?'on':''}" style="flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;gap:5px;white-space:nowrap" onclick="setReservationsView('prolongation_masse')">${IC_MEGAPHONE} Offre en masse</button>
    </div>
    <div id="resa-creer-view" class="${RESERVATIONS_VIEW==='creer'?'':'hidden'}">${reservationCreerHtml()}</div>
    <div id="resa-prolonger-view" class="${RESERVATIONS_VIEW==='prolonger'?'':'hidden'}">${reservationProlongerHtml()}</div>
    <div id="resa-prolongation-masse-view" class="${RESERVATIONS_VIEW==='prolongation_masse'?'':'hidden'}">${reservationProlongationMasseHtml()}</div>
    <div id="resa-liste-view" class="${RESERVATIONS_VIEW==='liste'?'':'hidden'}">
      <div class="list-toolbar">
        <div style="position:relative;flex:1;min-width:160px">
          <span style="position:absolute;left:13px;top:50%;transform:translateY(-50%);color:var(--grey-soft);display:flex;pointer-events:none" aria-hidden="true">${IC_SEARCH}</span>
          <input type="text" id="resa-search" placeholder="Client, adresse, référence…" style="padding-left:36px;margin-bottom:0" oninput="renderReservationsDebounced()"/>
        </div>
        ${!RESERVATIONS_SHOW_MASQUEES ? `<button class="btn ${RESA_SELECTION_MODE?'btn-blue':'btn-grey'}" style="padding:7px 14px;font-size:13px" onclick="toggleResaSelectMode()">${RESA_SELECTION_MODE?'✓ Sélection activée':'☑ Sélectionner'}</button>` : ''}
        <button class="list-toolbar-export" onclick="exportReservationsCsv()" title="Exporter la liste en CSV">${IC_DOWNLOAD} CSV</button>
      </div>
      <div class="filter-scroll" style="margin-bottom:16px">
        ${filters.map(f => `<button class="${!RESERVATIONS_SHOW_MASQUEES && RESERVATIONS_FILTER===f.key?'on':''}" onclick="setReservationsFilter('${f.key}')">${f.label}</button>`).join('')}
      </div>
      ${RESERVATIONS_FILTER==='hors_zone'?`<div class="affect-hint">${IC_IDEA} Le code postal du client ne correspond à aucune ville configurée — aucun livreur n'est assigné automatiquement, choisis-en un toi-même sur chaque réservation.</div>`:''}
      <div id="resa-list" class="table-toggle-zone"></div>
      ${masqueesCount ? `<button class="btn btn-grey btn-block" style="margin-top:14px" onclick="toggleMasquees()">${RESERVATIONS_SHOW_MASQUEES?'← Revenir aux réservations':`🙈 Afficher les réservations supprimées (${masqueesCount})`}</button>` : ''}
      <div class="bulk-select-bar ${RESA_SELECTION_MODE && RESA_SELECTION.size>0?'':'hidden'}" id="resa-select-bar">
        <span>${RESA_SELECTION.size} réservation${RESA_SELECTION.size>1?'s':''} sélectionnée${RESA_SELECTION.size>1?'s':''}</span>
        <button style="background:#fff2;border:1px solid rgba(255,255,255,.25);color:#fff;border-radius:100px;padding:6px 16px;font-size:13px;font-weight:600;cursor:pointer" onclick="cancelResaSelection()">Annuler</button>
        <button style="background:var(--red);border:none;color:#fff;border-radius:100px;padding:6px 16px;font-size:13px;font-weight:700;cursor:pointer;display:inline-flex;align-items:center;gap:5px" onclick="deleteSelectedReservations()">${IC_TRASH} Supprimer (${RESA_SELECTION.size})</button>
      </div>
    </div>
    <div id="resa-calendrier-view" class="${RESERVATIONS_VIEW==='calendrier'?'':'hidden'}">
      <div id="resa-calendrier-content"></div>
    </div>
  `;
  if(RESERVATIONS_VIEW==='liste') renderReservations();
  else if(RESERVATIONS_VIEW==='calendrier') renderReservationsCalendrier();
  // L'aperçu de prix se recalcule tout seul dès l'affichage (dates/quantité
  // déjà saisies via "Réservation similaire", ou juste pour repartir d'un
  // état propre) — le select Installation a son propre onchange="nrRecalcPrice()"
  // posé par logisticsFieldsHtml (voir son paramètre onInstallChange).
  nrRecalcPrice();
  nrUpdateCpZone();
  // Le formulaire "Créer" vient d'être (re)affiché avec un champ vide en
  // premier : focus tout de suite dessus pour pouvoir taper sans un clic
  // de plus — c'est le champ par lequel commence un devis au téléphone.
  if(RESERVATIONS_VIEW==='creer') document.getElementById('nr-cp')?.focus();
}
// Formulaire complet de création manuelle — reprend tous les champs du tunnel
// public (index.html), pour qu'Aly puisse saisir intégralement une réservation
// prise par téléphone (ex. personne âgée peu à l'aise avec le site) sans rien
// perdre par rapport à ce qu'un client aurait rempli lui-même.
// Mêmes codes/montants que le site public (index.html _PROMO_FIXED,
// api/checkout.js PROMO_CODES) — à tenir synchronisé si un code est ajouté.
const NR_PROMO_CODES = {'LOCAIR10':10, 'LOCA10':10};
let _nrPromoDiscount = 0;
// % du prix de location (baseCents) quand le code promo est un code
// personnel "PRENOM10/20/30" plutôt qu'un montant fixe — 0 sinon. Sert à
// recalculer _nrPromoDiscount en euros à chaque changement de durée/
// quantité (nrRecalcPrice), le pourcentage portant sur le prix de
// location, pas sur le total (même règle que côté site).
let _nrPromoPct = 0;
// Code personnel "PRENOM10/20/30" (ex. FLORIAN30) — chaque client reçoit ce
// genre de code à la fin de sa location (parrainage/relance), valable aussi
// pour un ami. Même règle que le site (api/_lib/promo.js matchPromoPct,
// utilisée par checkout.js) : valable seulement si le prénom tapé sur CETTE
// réservation correspond au préfixe du code, une fois normalisé (majuscules,
// accents retirés, lettres uniquement) — sans vérification en base, comme
// côté site. Manquait ici jusqu'ici : le devis rapide de l'admin ne
// reconnaissait que les 2 codes fixes de NR_PROMO_CODES, pas ce système.
function nrNormalizePrenom(p){
  return (p||'').normalize('NFD').replace(new RegExp('[\\u0300-\\u036f]','g'),'').replace(/[^A-Za-z]/g,'').toUpperCase();
}
function nrMatchPromoPct(code, prenom){
  code = (code||'').trim().toUpperCase();
  const norm = nrNormalizePrenom(prenom);
  if(!code || !norm || !code.startsWith(norm)) return 0;
  const suffix = parseInt(code.slice(norm.length), 10);
  return [10,20,30].includes(suffix) ? suffix : 0;
}
// Livraison Express (+60€, aujourd'hui sous 2h) — même bascule que la carte
// "⚡ Express" du site (index.html selectExpress/EXPRESS_FEE), reprise ici
// pour qu'une demande express prise par téléphone soit possible sans passer
// par le site. Transmis à admin-reservations.js (action 'create') qui
// l'enregistre dans reservations.express, colonne déjà utilisée partout
// ailleurs dans l'admin (badges, barème transporteur, contrat PDF) — aucune
// migration nécessaire, seule la création manuelle ne la renseignait pas.
let _nrExpress = false;
// Créneau calculé (heure de la commande + 2h) quand _nrExpress est actif —
// null sinon (aucune valeur transmise à la création, comportement inchangé
// pour une réservation normale). Voir nrToggleExpress().
let _nrCreneauLivraison = null;
// "Réservation similaire" (même client) : pré-remplit le formulaire avec les
// infos qui décrivent le CLIENT/le LOGEMENT (identité, adresse, contraintes
// d'accès) d'une réservation passée, sans jamais recopier ce qui est propre
// à CETTE réservation-là (dates, quantité, prix, code parrain/partenaire,
// motif, consentements) — un client récurrent loue rarement les mêmes
// dates/quantité, et CGV/marketing doivent être redemandés à chaque
// nouvelle commande, même à un habitué. Lu une seule fois par
// reservationCreerHtml() puis remis à null (usage unique).
let NR_DUPLICATE_SOURCE = null;
function duplicateReservation(id){
  const res = RESERVATIONS_CACHE.find(r => r.id === id);
  if(!res) return;
  NR_DUPLICATE_SOURCE = res;
  setReservationsView('creer');
}
// Recherche client existant depuis "Nouvelle réservation" (demande d'Aly,
// 2026-08-17) : évite de tout retaper à la main pour un client qui rappelle.
// Cherche dans RESERVATIONS_CACHE (déjà en mémoire, pas de nouvel appel
// réseau) par nom ou téléphone, dédoublonné par téléphone (garde la
// réservation la plus récente de chaque client) — puis réutilise
// duplicateReservation() pour pré-remplir, exactement comme "Réservation
// similaire".
function nrSearchClient(query){
  const box = document.getElementById('nr-client-results');
  if(!box) return;
  const q = query.trim().toLowerCase();
  if(q.length < 2){ box.classList.add('hidden'); box.innerHTML = ''; return; }
  const seenTel = new Set();
  const matches = [];
  // RESERVATIONS_CACHE est déjà trié le plus récent en premier (voir
  // loadReservations/admin-reservations.js) — garder la 1re occurrence par
  // téléphone suffit à obtenir la plus récente.
  for(const r of RESERVATIONS_CACHE){
    const nom = ((r.prenom||'')+' '+(r.nom||'')).trim().toLowerCase();
    const tel = (r.tel||'').replace(/\s/g,'');
    const telNorm = tel.replace(/\D/g,'');
    // qDigits vide (recherche par nom, aucun chiffre tapé) : ne jamais tenter
    // le match téléphone dans ce cas — sinon telNorm.includes('') est
    // toujours vrai (une chaîne "contient" toujours la chaîne vide) et fait
    // remonter TOUS les clients dès qu'on tape juste un nom.
    const qDigits = q.replace(/\D/g,'');
    const matchNom = nom.includes(q);
    const matchTel = qDigits.length >= 2 && telNorm.includes(qDigits);
    if(!matchNom && !matchTel) continue;
    const dedupeKey = telNorm || nom;
    if(!dedupeKey || seenTel.has(dedupeKey)) continue;
    seenTel.add(dedupeKey);
    matches.push(r);
    if(matches.length >= 8) break;
  }
  if(!matches.length){
    box.innerHTML = '<div class="a-search-empty">Aucun client trouvé.</div>';
    box.classList.remove('hidden');
    return;
  }
  box.innerHTML = matches.map(r => `
    <div class="a-search-row" onclick="nrPickClient(${r.id})">
      <div>
        <div class="a-search-row-main">${escHtml((r.prenom||'')+' '+(r.nom||''))}</div>
        <div class="a-search-row-sub">${escHtml(r.tel||'—')}${r.adresse?' · '+escHtml(r.adresse):''}</div>
      </div>
    </div>`).join('');
  box.classList.remove('hidden');
}
function nrPickClient(id){
  document.getElementById('nr-client-results')?.classList.add('hidden');
  duplicateReservation(id);
}
// Applique/retire la remise sur le prix déjà saisi plutôt que de reconstruire
// tout le calcul à partir de zéro — un prix négocié à la main pour d'autres
// raisons (geste commercial, tarif spécial) n'est jamais écrasé.
// Reconnaît 2 familles de codes, comme le site : un montant fixe
// (NR_PROMO_CODES, ex. LOCAIR10) ou un code personnel "PRENOM10/20/30" (ex.
// FLORIAN30, voir nrMatchPromoPct) valable seulement si le prénom du client
// correspond — d'où l'appel aussi depuis le champ Prénom plus bas (voir sa
// définition), au cas où le code soit tapé avant le prénom.
function onNrParrainInput(){
  const inp = document.getElementById('nr-parrain');
  const prixEl = document.getElementById('nr-prix');
  const totalEl = document.getElementById('nr-total-display');
  const fb = document.getElementById('nr-parrain-fb');
  if(!inp || !prixEl || !fb) return;
  const val = inp.value.trim().toUpperCase();
  const prevDiscount = _nrPromoDiscount;
  let newDiscount = 0, newPct = 0;
  if(val && NR_PROMO_CODES[val] != null){
    newDiscount = NR_PROMO_CODES[val];
  } else if(val){
    const prenom = document.getElementById('nr-prenom')?.value || '';
    newPct = nrMatchPromoPct(val, prenom);
    if(newPct > 0){
      const r = nrCalcTotal();
      newDiscount = r ? Math.round(r.baseCents * newPct / 100) / 100 : 0;
    }
  }
  _nrPromoPct = newPct;
  if(newDiscount !== prevDiscount){
    const restored = (parseFloat(prixEl.value)||0) + prevDiscount;
    const applied  = Math.max(0, restored - newDiscount);
    prixEl.value = applied ? (Math.round(applied*100)/100) : '';
    _nrPromoDiscount = newDiscount;
    // Le gros total du devis (en haut du formulaire) doit refléter la même
    // remise que ce champ — sinon deux montants différents restent affichés
    // en même temps à l'écran (le prix modifiable ici, l'ancien total en haut).
    if(totalEl) totalEl.textContent = (Math.round(applied*100)/100).toFixed(2).replace('.', ',') + ' €';
    // Idem pour la ligne "Remise" du récap façon panier, juste en dessous —
    // sans ça le code promo changeait le total affiché sans jamais faire
    // apparaître la ligne qui l'explique.
    const discountRow = document.getElementById('nr-sum-discount-row');
    const discountEl = document.getElementById('nr-sum-discount');
    if(discountRow && discountEl){
      if(_nrPromoDiscount > 0){
        discountRow.classList.remove('hidden');
        discountEl.textContent = `−${_nrPromoDiscount.toFixed(2).replace('.', ',')} €`;
      } else {
        discountRow.classList.add('hidden');
      }
    }
  }
  if(!val){
    fb.style.display = 'none';
  } else if(newDiscount > 0){
    fb.textContent = `✓ Code valide — ${_nrPromoDiscount.toFixed(2).replace('.', ',')} € déduits${newPct?' ('+newPct+'%)':''}`;
    fb.style.color = 'var(--green)'; fb.style.display = 'block';
  } else {
    // "FLORIAN30" ressemble à un code personnel (PRENOM+10/20/30) mais ne
    // correspond à aucun prénom pour l'instant — message différent d'un
    // code invalide, pour ne pas faire chercher le problème ailleurs alors
    // qu'il suffit de vérifier/compléter le prénom du client ci-dessous.
    const looksPersonal = /^[A-Z]{2,}(10|20|30)$/.test(val);
    fb.textContent = looksPersonal
      ? 'Code personnel — vérifie que le prénom du client (ci-dessous) correspond'
      : 'Code non reconnu';
    fb.style.color = 'var(--red)'; fb.style.display = 'block';
  }
}
// Un code personnel type FLORIAN30 peut être tapé avant même que le prénom
// du client soit rempli plus bas dans le formulaire (l'ordre naturel d'un
// appel n'est pas toujours devis d'abord, identité ensuite) — revalide dès
// que le prénom change, mais seulement si un code est déjà présent, pour ne
// pas recalculer à chaque frappe du nom pour rien.
function nrRevalidatePromoOnPrenomChange(){
  if(document.getElementById('nr-parrain')?.value.trim()) onNrParrainInput();
}
// Aperçu de prix + pré-remplissage de "Prix total" à partir du même barème
// que le site (prCalcBase = calcTieredPrice côté serveur) — sans ça, un
// prix saisi au pif ne matchait pas forcément le tarif affiché ensuite dans
// l'email/la page de paiement Stripe (voir computeManualBreakdown côté
// serveur, admin-reservations.js), qui retombait alors sur un simple
// "montant total" sans détail. Recalculé à chaque changement, comme le
// récapitulatif du site (qui n'a lui non plus pas de "surcharge manuelle") —
// modifiable ensuite si besoin (remise commerciale, tarif spécial).
function nrSetDuration(days){
  const debutEl = document.getElementById('nr-debut');
  const finEl   = document.getElementById('nr-fin');
  if(!debutEl.value){
    // Aucune date de départ : proposer aujourd'hui par défaut
    debutEl.value = todayParisStr();
  }
  const d = new Date(debutEl.value + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  finEl.value = d.toISOString().slice(0,10);
  // Mettre en valeur le bouton actif — même classe .on que le reste de
  // l'admin (voir .periods button.on), plutôt que de recalculer les 3
  // couleurs à la main ici.
  document.querySelectorAll('.nr-dur-btn[data-days]').forEach(b => b.classList.toggle('on', parseInt(b.dataset.days) === days));
  nrRecalcPrice();
}
function nrOnDebutChange(){
  // Si une durée est déjà sélectionnée (bouton actif), recalculer la fin
  const activeBtn = document.querySelector('.nr-dur-btn.on');
  if(activeBtn) nrSetDuration(parseInt(activeBtn.dataset.days));
  else nrRecalcPrice();
}
// Livraison Express (+60€) : même comportement que selectExpress() côté site
// — l'activer force la date de livraison à aujourd'hui (une livraison
// "sous 2h" n'a de sens que pour aujourd'hui), en gardant la durée déjà
// choisie pour recalculer la date de récupération. La désactiver ne touche
// pas aux dates : contrairement au site (un seul chip de date "recommandé"
// à réappliquer), ici les dates sont des champs libres qu'on ne veut pas
// réécrire à l'aveugle par-dessus une saisie déjà faite au téléphone.
function nrToggleExpress(){
  _nrExpress = !_nrExpress;
  document.getElementById('nr-express-btn')?.classList.toggle('on', _nrExpress);
  document.getElementById('nr-express-btn')?.setAttribute('aria-pressed', String(_nrExpress));
  nrUpdateExpressCreneauDisplay();
  if(_nrExpress){
    const debutEl = document.getElementById('nr-debut');
    if(debutEl){ debutEl.value = todayParisStr(); nrOnDebutChange(); return; }
  }
  nrRecalcPrice();
}
// Affiche (et mémorise dans _nrCreneauLivraison, transmis à la création) le
// créneau réel du client/transporteur en Express — sans ça la réservation
// partait sans aucun créneau de livraison, contrairement au site (corrigé
// juste avant, voir index.html _applyCreneauLivDisplay).
function nrUpdateExpressCreneauDisplay(){
  const el = document.getElementById('nr-express-creneau');
  if(!el) return;
  if(_nrExpress){
    _nrCreneauLivraison = nrExpressCreneauStr('–');
    el.textContent = 'Créneau annoncé au client (et au transporteur) : ' + nrExpressCreneauStr(' – ');
    el.classList.remove('hidden');
  }else{
    _nrCreneauLivraison = null;
    el.classList.add('hidden');
  }
}
// Raccourci "Installation" dans le bloc Devis rapide (nr-install-btn) : un
// devis se compose au téléphone, et le type d'installation change le prix de
// 80 € — l'avoir seulement dans "Logement & accès", plus bas dans le
// formulaire, obligeait à faire l'aller-retour pour vérifier/corriger le
// total. Le <select id="nr-installation"> plus bas reste la seule source
// réellement soumise (logisticsPayload) — ce raccourci ne fait que le piloter,
// dans les deux sens.
function nrSetInstall(val){
  const sel = document.getElementById('nr-installation');
  if(sel) sel.value = val;
  nrSyncInstallQuick(val);
  nrRecalcPrice();
}
function nrSyncInstallQuick(val){
  val = val || document.getElementById('nr-installation')?.value;
  document.querySelectorAll('.nr-install-btn').forEach(b => b.classList.toggle('on', b.dataset.val === val));
}
function nrOnInstallChange(){
  nrSyncInstallQuick();
  nrRecalcPrice();
}
function nrLivraisonCents(){
  const cp = (document.getElementById('nr-cp')?.value || '').trim();
  if(!cp) return { cents: 6000, label: '60 € (zone standard)', horsZone: false, zoneKnown: false };
  const cityId = parseInt(CITY_ID);
  // CITIES_CACHE (pas VILLES_CACHE) : celle-ci n'est peuplée qu'en visitant
  // l'onglet Villes, donc vide la plupart du temps ici — le hors zone
  // retombait alors toujours sur "zone standard" (60 €) au lieu de 120 €,
  // avec le prix total pré-rempli en conséquence, trop bas pour un client
  // hors zone. CITIES_CACHE, elle, est chargée dès l'ouverture de l'admin
  // (sélecteur de ville) et porte les mêmes postal_codes.
  const city = CITIES_CACHE.find(c => c.id === cityId);
  if(city && Array.isArray(city.postal_codes)){
    const enZone = city.postal_codes.includes(cp);
    return enZone
      ? { cents: 6000,  label: '60 € (en zone)',   horsZone: false, zoneKnown: true }
      : { cents: 12000, label: '120 € (hors zone)', horsZone: true,  zoneKnown: true };
  }
  return { cents: 6000, label: '60 € (zone standard)', horsZone: false, zoneKnown: false };
}
// Retour visuel immédiat sur le code postal, indépendant des dates : avant,
// il fallait aussi remplir les dates pour voir "hors zone" apparaître (caché
// dans le détail du prix) — risque de l'annoncer au client avant de s'en
// rendre compte. Ici dès que le code postal a ses 5 chiffres.
function nrUpdateCpZone(){
  const el = document.getElementById('nr-cp-zone');
  if(!el) return;
  const cp = (document.getElementById('nr-cp')?.value || '').trim();
  if(cp.length !== 5){ el.style.display = 'none'; return; }
  const { label, horsZone, zoneKnown } = nrLivraisonCents();
  const montant = label.replace(/\s*\(.*\)$/, '');
  if(!zoneKnown){
    el.textContent = `Livraison : ${montant} (zone non reconnue pour cette ville — à vérifier)`;
    el.style.color = 'var(--grey)'; el.style.fontWeight = '400';
  } else if(horsZone){
    el.textContent = `⚠️ Hors zone — livraison ${montant}`;
    el.style.color = 'var(--amber)'; el.style.fontWeight = '600';
  } else {
    el.textContent = `✅ En zone — livraison ${montant}`;
    el.style.color = 'var(--green)'; el.style.fontWeight = '600';
  }
  el.style.display = 'block';
}
// Le serveur plafonne toujours la quantité à 5 à l'enregistrement
// (admin-reservations.js : Math.min(5, Math.max(1, ...))), mais sans ce
// garde-fou ici, taper "10" par erreur (mal barré derrière "1") faisait
// calculer et afficher un devis pour 10 appareils — alors que la
// réservation, elle, serait bien créée pour 5. Le client se serait vu
// annoncer/facturer un prix qui ne correspond à aucune réservation réelle.
// Même limite des deux côtés, pour que le devis affiché soit toujours celui
// qui sera vraiment créé.
function nrClampQte(){
  const el = document.getElementById('nr-qte');
  if(!el) return;
  const v = parseInt(el.value);
  if(Number.isFinite(v)){
    const clamped = Math.min(20, Math.max(1, v));
    if(clamped !== v) el.value = clamped;
  }
  const disp = document.getElementById('nr-qte-val');
  if(disp) disp.textContent = el.value;
}
// Compteur +/- (chantier structurel, maquette Aly) : pilote le même champ
// #nr-qte que toujours (nrClampQte/nrCalcTotal/createReservation
// inchangés), juste un habillage visuel différent du <input type=number>
// natif — un seul appareil "de moins" que le max n'a jamais de sens
// négatif, donc bornes 1/20 déjà appliquées par nrClampQte.
function nrQtyStep(delta){
  const el = document.getElementById('nr-qte');
  if(!el) return;
  el.value = Math.max(1, Math.min(20, (parseInt(el.value)||1) + delta));
  nrClampQte();
  nrRecalcPrice();
}
function nrCalcTotal(){
  const debut = document.getElementById('nr-debut')?.value;
  const fin   = document.getElementById('nr-fin')?.value;
  if(!debut || !fin) return null;
  const days = Math.round((new Date(fin+'T00:00:00Z') - new Date(debut+'T00:00:00Z')) / 86400000);
  if(days < 1) return null;
  const qte = Math.max(1, parseInt(document.getElementById('nr-qte')?.value) || 1);
  const isTech = (document.getElementById('nr-installation')?.value || '').startsWith('Technicien');
  const baseCents = Math.round(prCalcBase(days) * qte * 100);
  // Remise pro selon la quantité (offre B2B, même barème que le site :
  // _lib/pricing.js remiseQuantitePct) : entreprise + SIRET valide, sur la
  // location seule. 10 appareils et plus (commande par téléphone) : −20 %.
  const estPro = document.getElementById('nr-type')?.value === 'entreprise' && nrSiretValide(document.getElementById('nr-siret')?.value);
  const remisePct = estPro ? (qte >= 10 ? 20 : qte >= 5 ? 15 : qte >= 3 ? 10 : 0) : 0;
  const remiseProCents = Math.round(baseCents * remisePct / 100);
  const installCents = isTech ? 8000 : 0;
  const { cents: livraisonCents, label: livraisonLabel, horsZone } = nrLivraisonCents();
  // +60€, même montant que EXPRESS_FEE côté site (index.html) et api/checkout.js.
  const expressCents = _nrExpress ? 6000 : 0;
  return { days, qte, isTech, baseCents, remisePct, remiseProCents, installCents, livraisonCents, livraisonLabel, horsZone, expressCents, totalCents: baseCents - remiseProCents + installCents + livraisonCents + expressCents };
}
// SIRET valide (14 chiffres, clé de Luhn ; exception La Poste) — même règle
// que isSiretValide dans api/_lib/pricing.js.
function nrSiretValide(v){
  const s = String(v||'').replace(/\s/g,'');
  if(!/^\d{14}$/.test(s)) return false;
  if(s.startsWith('356000000')) return s.split('').reduce((a,c)=>a+Number(c),0) % 5 === 0;
  let sum = 0;
  for(let i=0;i<14;i++){ let d = Number(s[13-i]); if(i%2===1){ d*=2; if(d>9) d-=9; } sum += d; }
  return sum % 10 === 0;
}
// La remise pro dépend du type de client et du SIRET : recalcul quand ils changent.
document.addEventListener('input', e => { if(e.target && (e.target.id==='nr-siret' || e.target.id==='nr-type')) nrRecalcPrice(); });
document.addEventListener('change', e => { if(e.target && e.target.id==='nr-type') nrRecalcPrice(); });
function nrRecalcPrice(){
  const r = nrCalcTotal();
  const summary = document.getElementById('nr-cart-summary');
  const prixEl = document.getElementById('nr-prix');
  const totalEl = document.getElementById('nr-total-display');
  const hint = document.getElementById('nr-prix-manual-hint');
  if(!r){
    if(summary) summary.style.display = 'none';
    if(totalEl) totalEl.textContent = '—';
    if(hint) hint.style.display = 'none';
    return;
  }
  // Un code personnel "PRENOM10/20/30" porte sur un %, pas un montant fixe
  // — si la durée ou la quantité change après coup, la remise en euros doit
  // suivre le nouveau prix de location plutôt que de rester figée au
  // montant calculé la première fois.
  if(_nrPromoPct > 0) _nrPromoDiscount = Math.round(r.baseCents * _nrPromoPct / 100) / 100;
  // Devis façon "panier" : une ligne par poste (Location/Installation/
  // Livraison/Remise) puis le total — même logique de calcul que l'ancien
  // paragraphe, juste présentée en liste au lieu d'une phrase compacte.
  if(summary){
    summary.style.display = 'flex';
    const locEl = document.getElementById('nr-sum-location');
    if(locEl) locEl.textContent = `${(r.baseCents/100).toFixed(2).replace('.', ',')} € (${r.days} j${r.qte>1?' × '+r.qte:''})` + (r.remisePct ? ` − ${r.remisePct} % pro = ${((r.baseCents - r.remiseProCents)/100).toFixed(2).replace('.', ',')} €` : '');
    const installEl = document.getElementById('nr-sum-install');
    if(installEl) installEl.textContent = r.isTech ? `${(r.installCents/100).toFixed(2).replace('.', ',')} €` : 'Incluse';
    const livrEl = document.getElementById('nr-sum-livraison');
    if(livrEl){
      livrEl.textContent = r.livraisonLabel;
      livrEl.style.color = r.horsZone ? 'var(--amber)' : '';
    }
    const expressRow = document.getElementById('nr-sum-express-row');
    const expressEl = document.getElementById('nr-sum-express');
    if(expressRow && expressEl){
      if(r.expressCents > 0){
        expressRow.classList.remove('hidden');
        expressEl.textContent = `${(r.expressCents/100).toFixed(2).replace('.', ',')} €`;
      } else {
        expressRow.classList.add('hidden');
      }
    }
    const discountRow = document.getElementById('nr-sum-discount-row');
    const discountEl = document.getElementById('nr-sum-discount');
    if(discountRow && discountEl){
      if(_nrPromoDiscount > 0){
        discountRow.classList.remove('hidden');
        discountEl.textContent = `−${_nrPromoDiscount.toFixed(2).replace('.', ',')} €`;
      } else {
        discountRow.classList.add('hidden');
      }
    }
  }
  const total = Math.max(0, Math.round(r.totalCents - _nrPromoDiscount*100)) / 100;
  if(prixEl) prixEl.value = total;
  // Gros chiffre au-dessus du champ éditable — voir .cart-summary-total (le
  // devis doit se lire d'un coup d'œil pendant un appel, pas seulement dans
  // un petit champ de saisie).
  if(totalEl) totalEl.textContent = total.toFixed(2).replace('.', ',') + ' €';
  // Ce recalcul vient d'écraser toute modification manuelle du prix (dates,
  // quantité, CP ou installation qui viennent de changer) — l'avertissement
  // n'a plus lieu d'être tant qu'on n'a pas retapé le prix à la main.
  if(hint) hint.style.display = 'none';
}
// Avertit quand le prix est modifié à la main (ex. geste commercial) : ce
// champ est entièrement réécrit par nrRecalcPrice() au moindre changement de
// dates/quantité/code postal/installation, sans confirmation — sans cet
// avertissement, une remise négociée au téléphone pouvait disparaître en
// silence dès qu'on touchait un autre champ du devis.
function nrOnPrixInput(){
  const prixEl = document.getElementById('nr-prix');
  const hint = document.getElementById('nr-prix-manual-hint');
  if(!prixEl || !hint) return;
  const r = nrCalcTotal();
  if(!r){ hint.style.display = 'none'; return; }
  const autoTotal = Math.max(0, Math.round(r.totalCents - _nrPromoDiscount*100)) / 100;
  const current = parseFloat(prixEl.value);
  hint.style.display = (Number.isFinite(current) && Math.abs(current - autoTotal) > 0.01) ? 'block' : 'none';
}
// Réorganisé (audit ergonomie 2026-08-11, demande d'Aly : "un devis en 15
// secondes") — même formulaire, mêmes champs, mêmes id (createReservation/
// typeClientPayload/logisticsPayload n'ont pas changé), mais réordonné en
// 4 blocs au lieu d'une longue liste séquentielle :
//   1. Devis rapide (zone, dates, quantité) — ce qu'on demande en premier
//      au téléphone, avec un gros total qui se met à jour en direct.
//   2. Client (identité + coordonnées + adresse).
//   3. Logement & accès (étage, fenêtre, installation, instructions).
//   4. Options avancées, repliées par défaut (tél. secours, entreprise,
//      parrainage, motif, marketing) — utilisées occasionnellement, pas à
//      chaque appel, inutile de les imposer entre le devis et la validation.
// Les CGV restent hors du repli : jamais optionnelles, jamais à chercher.
function reservationCreerHtml(){
  _nrPromoDiscount = 0;
  _nrPromoPct = 0;
  _nrExpress = false;
  _nrCreneauLivraison = null;
  // Usage unique : lu ici puis remis à null, pour qu'un simple retour sur
  // l'onglet "Créer" (sans repasser par "Réservation similaire") reparte
  // d'un formulaire vierge comme avant.
  const d = NR_DUPLICATE_SOURCE;
  NR_DUPLICATE_SOURCE = null;
  const cpGuess = d ? (String(d.adresse||'').match(/\b(\d{5})\b/) || [])[1] || '' : '';
  const installVal = d?.installation || INSTALLATION_OPTIONS[0];
  return `
    <div class="card">
      <h2>Nouvelle réservation</h2>
      <p class="sub" style="margin-bottom:16px">Reprend tous les champs du formulaire du site — pour saisir toi-même une réservation prise par téléphone.</p>
      <!-- Recherche client existant (demande d'Aly, 2026-08-17) : pour un
           client qui rappelle, retrouver ses coordonnées/adresse au lieu de
           tout retaper à la main. Cherche dans RESERVATIONS_CACHE (déjà
           chargé par l'onglet Réservations) et réutilise exactement le même
           mécanisme de pré-remplissage que "Réservation similaire"
           (duplicateReservation) — un seul système à maintenir, déjà testé. -->
      <label for="nr-client-search">Client déjà connu ? <span style="text-transform:none;font-weight:400;color:var(--grey-soft)">(optionnel)</span></label>
      <div style="position:relative">
        <input type="text" id="nr-client-search" placeholder="Nom ou téléphone…" autocomplete="off" oninput="nrSearchClient(this.value)" onfocus="nrSearchClient(this.value)"/>
        <div id="nr-client-results" class="a-search-results hidden"></div>
      </div>
      ${d ? `<div style="background:var(--blue-lt);border-radius:12px;padding:12px 14px;margin:12px 0 16px;font-size:13px;line-height:1.5"><strong>${IC_CYCLE} Infos reprises de ${escHtml(d.ref||'')}</strong> (${escHtml(d.prenom||'')} ${escHtml(d.nom||'')})<br>Dates, quantité, prix et CGV sont à ressaisir — <strong>vérifie que l'adresse et le logement sont toujours d'actualité.</strong></div>` : '<div style="margin-bottom:16px"></div>'}

      <div class="section-title">${IC_EURO} Devis rapide</div>
      <div class="devis-box">
        <label for="nr-cp">Code postal</label>
        <input type="text" id="nr-cp" placeholder="ex. 06000" maxlength="5" oninput="nrRecalcPrice();nrUpdateCpZone()" style="max-width:130px" value="${escHtml(cpGuess)}"/>
        <p id="nr-cp-zone" class="sub" style="margin:4px 0 0;font-size:12px;display:none"></p>
        <div class="inline-form" style="margin-top:8px">
          <div>
            <label for="nr-debut">Date livraison *</label>
            <input type="date" id="nr-debut" oninput="this.classList.remove('field-err');nrOnDebutChange()"/>
          </div>
          <div>
            <label for="nr-fin">Date récupération *</label>
            <input type="date" id="nr-fin" oninput="this.classList.remove('field-err');nrRecalcPrice()"/>
          </div>
        </div>
        <button type="button" class="nr-express-card" id="nr-express-btn" onclick="nrToggleExpress()" aria-pressed="false">
          <span class="nr-express-left">
            <span class="nr-express-badge">⚡ Express</span>
            <span class="nr-express-title">Livraison aujourd'hui · sous 2h</span>
          </span>
          <span class="nr-express-price">+60 €</span>
        </button>
        <div class="sub hidden" id="nr-express-creneau" style="margin:-4px 0 10px;font-weight:600;color:var(--gold-d)"></div>
        <div class="periods" style="margin:8px 0 2px;flex-wrap:wrap;height:auto;background:transparent;padding:0">
          ${[7,14,21,28].map(days=>`<button type="button" class="nr-dur-btn" data-days="${days}" onclick="nrSetDuration(${days})" style="flex:none;padding:7px 16px">${days} j</button>`).join('')}
        </div>
        <p class="sub" style="margin:4px 0 10px;font-size:11.5px">Durée rapide — ou modifie directement la date de récupération ci-dessus.</p>
        <label style="margin-top:0">Quantité de climatiseurs <span style="text-transform:none;font-weight:400;color:var(--grey-soft)">(max 5)</span></label>
        <div class="qty-stepper">
          <button type="button" class="qty-btn qty-btn-minus" onclick="nrQtyStep(-1)" aria-label="Retirer un climatiseur">−</button>
          <span class="qty-val" id="nr-qte-val">1</span>
          <button type="button" class="qty-btn qty-btn-plus" onclick="nrQtyStep(1)" aria-label="Ajouter un climatiseur">+</button>
        </div>
        <input type="number" id="nr-qte" min="1" max="20" value="1" class="hidden" oninput="nrClampQte();nrRecalcPrice()"/>
        <label style="margin-top:8px">Installation<span style="text-transform:none;font-weight:400;color:var(--grey-soft)"> — impacte le prix</span></label>
        <div class="periods" style="margin:0 0 2px;flex-wrap:wrap;height:auto;background:transparent;padding:0">
          <button type="button" class="nr-install-btn${installVal===INSTALLATION_OPTIONS[0]?' on':''}" data-val="${escHtml(INSTALLATION_OPTIONS[0])}" onclick="nrSetInstall('${INSTALLATION_OPTIONS[0]}')" style="flex:none;padding:7px 16px">Autonome</button>
          <button type="button" class="nr-install-btn${installVal===INSTALLATION_OPTIONS[1]?' on':''}" data-val="${escHtml(INSTALLATION_OPTIONS[1])}" onclick="nrSetInstall('${INSTALLATION_OPTIONS[1]}')" style="flex:none;padding:7px 16px">Technicien +80€</button>
        </div>
        <!-- Code promo remonté ici (chantier structurel, demande d'Aly :
             visible directement dans le devis, plus caché dans "Options
             avancées") — même champ/id/logique qu'avant (nr-parrain,
             onNrParrainInput, NR_PROMO_CODES), juste déplacé et relabellisé
             "Code promo" pour matcher ce que voit le client sur le site
             (index.html #f-parrain — même id interne "parrain" en base,
             mais le champ accepte aussi bien un vrai code promo qu'un code
             de parrainage type "PRENOM10", voir checkout.js). -->
        <label for="nr-parrain" style="margin-top:8px">Code promo <span style="text-transform:none;font-weight:400;color:var(--grey-soft)">(optionnel)</span></label>
        <div class="promo-row">
          <input type="text" id="nr-parrain" oninput="onNrParrainInput()" placeholder="ex. LOCAIR10"/>
          <button type="button" class="btn btn-blue" onclick="onNrParrainInput()">Appliquer</button>
        </div>
        <p id="nr-parrain-fb" style="display:none;font-size:12px;font-weight:600;margin:4px 0 0"></p>
        <!-- Récap façon ticket de panier (chantier structurel, maquette Aly) :
             lignes Location/Installation/Livraison/Remise, puis Total —
             remplace l'ancienne phrase de détail à parser + le bloc total
             séparé, même données (nrCalcTotal), juste réparties en lignes. -->
        <div class="cart-summary" id="nr-cart-summary" style="display:none">
          <div class="cart-summary-row"><span>Location</span><span id="nr-sum-location">—</span></div>
          <div class="cart-summary-row"><span>Installation</span><span id="nr-sum-install">—</span></div>
          <div class="cart-summary-row"><span>Livraison</span><span id="nr-sum-livraison">—</span></div>
          <div class="cart-summary-row hidden" id="nr-sum-express-row"><span>⚡ Livraison express</span><span id="nr-sum-express">—</span></div>
          <div class="cart-summary-row cart-summary-discount hidden" id="nr-sum-discount-row"><span>Remise</span><span id="nr-sum-discount">—</span></div>
          <div class="cart-summary-row cart-summary-total"><span>Total</span><span id="nr-total-display">—</span></div>
        </div>
        <div style="margin-top:12px;display:flex;justify-content:flex-end">
          <div style="text-align:right">
            <label for="nr-prix" style="margin:0 0 4px">Prix (modifiable)</label>
            <input type="number" id="nr-prix" min="0" step="0.5" oninput="nrOnPrixInput()" placeholder="—" style="max-width:140px"/>
          </div>
        </div>
        <p id="nr-prix-manual-hint" style="display:none;margin:0 0 6px;font-size:11px;color:var(--amber);text-align:right;line-height:1.4">⚠️ Prix modifié à la main — sera remplacé si tu retouches les dates, la quantité, le code postal ou l'installation ci-dessus.</p>
      </div>

      <div class="section-title"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg> Client</div>
      <div class="inline-form">
        <div><label for="nr-prenom">Prénom *</label><input type="text" id="nr-prenom" oninput="this.classList.remove('field-err');nrRevalidatePromoOnPrenomChange()" value="${escHtml(d?.prenom||'')}"/></div>
        <div><label for="nr-nom">Nom *</label><input type="text" id="nr-nom" oninput="this.classList.remove('field-err')" value="${escHtml(d?.nom||'')}"/></div>
      </div>
      <div class="inline-form" style="margin-top:8px">
        <div><label for="nr-tel">Téléphone</label><input type="tel" id="nr-tel" placeholder="06... ou +49... si étranger" value="${escHtml(d?.tel||'')}"/></div>
        <div><label for="nr-email">Email</label><input type="text" id="nr-email" oninput="this.classList.remove('field-err')" value="${escHtml(d?.email||'')}"/></div>
      </div>
      <p class="sub" style="margin:2px 0 0;font-size:11.5px">Numéro étranger : commence par + et l'indicatif du pays (ex. +49 Allemagne, +44 Royaume-Uni, +41 Suisse) — sinon le SMS ne pourra jamais lui être envoyé.</p>
      <label for="nr-tel2" style="margin-top:8px">Téléphone secondaire <span style="text-transform:none;font-weight:400;color:var(--grey-soft)">(secours, optionnel)</span></label>
      <input type="tel" id="nr-tel2" placeholder="06... ou +49... si étranger" value="${escHtml(d?.tel_secondaire||'')}"/>
      <label for="nr-adresse" style="margin-top:8px">Adresse *${d?' <span style="color:var(--amber);font-weight:700">— à vérifier</span>':''}</label>
      <input type="text" id="nr-adresse" oninput="this.classList.remove('field-err')" value="${escHtml(d?.adresse||'')}"/>

      <div class="section-title">${IC_PIN} Logement &amp; accès</div>
      ${logisticsFieldsHtml('nr', d, 'nrOnInstallChange()')}
      <label for="nr-logement" style="margin-top:8px">Surface à climatiser${d?' <span style="color:var(--amber);font-weight:700">— à vérifier</span>':''}</label>
      <select id="nr-logement">
        <option value="" ${!d?.logement?'selected':''}>—</option>
        ${['Studio','T2','T3/T4','Maison'].map(o=>`<option ${d?.logement===o?'selected':''}>${o}</option>`).join('')}
      </select>

      <details class="nr-advanced">
        <summary><span style="white-space:nowrap">Options avancées</span> <span style="font-weight:400;color:var(--grey-soft);text-transform:none;letter-spacing:0">(optionnel)</span></summary>
        <div class="nr-advanced-body">
          ${typeClientFieldsHtml('nr', d, `
            <button type="button" class="btn btn-grey btn-block" style="margin-top:12px" id="nr-devis-btn" onclick="nrEnvoyerDevis()">📨 Envoyer un devis par email</button>
            <p class="sub" style="margin-top:4px;font-size:11.5px">Utilise le client, les dates, la quantité et le prix déjà saisis ci-dessus — part immédiatement par email (Brevo), sans créer de réservation.</p>
          `)}
          <button type="button" class="btn btn-grey btn-block" style="margin-top:12px" id="nr-apercu-btn" onclick="nrApercuFacture()">📄 Aperçu de facture</button>
          <p class="sub" style="margin:4px 0 0;font-size:11.5px">Ouvre un PDF avec le détail des montants tel qu'il apparaîtrait sur la vraie facture — pour vérifier avant de créer la réservation.</p>
          <div class="err" id="nr-devis-err"></div>
          <div class="inline-form" style="margin-top:8px">
            <div>
              <label for="nr-date-recup">Date récup. souhaitée (optionnelle)</label>
              <input type="date" id="nr-date-recup"/>
            </div>
            <div>
              <label for="nr-cren-recup">Créneau récup.</label>
              <select id="nr-cren-recup">
                <option value="">—</option>
                <option value="8h – 10h">8h – 10h</option>
                <option value="10h – 12h">10h – 12h</option>
              </select>
            </div>
          </div>
          <label for="nr-partenaire" style="margin-top:8px">Code ambassadeur / partenaire (optionnel)</label>
          <input type="text" id="nr-partenaire" placeholder="ex : dupont" autocapitalize="none" spellcheck="false"/>
          <p style="font-size:11.5px;color:var(--grey);margin-top:3px">Si cette réservation a été apportée par une conciergerie ou un ambassadeur, entre son code pour lui attribuer la commission automatiquement.</p>
          <label style="margin-top:8px">Motif de location (optionnel)</label>
          <div class="periods" id="nr-motifs" style="margin:0;flex-wrap:wrap;height:auto">
            ${['Chaleur','Bébé / Santé','Airbnb / Location','Événement'].map(m => `<button type="button" data-motif="${m}" onclick="this.classList.toggle('on')" style="flex:none;padding:8px 14px">${m}</button>`).join('')}
          </div>
          <label style="margin-top:14px;display:flex;align-items:flex-start;gap:8px;text-transform:none;font-weight:500;font-size:13.5px;color:var(--black);line-height:1.5">
            <input type="checkbox" id="nr-mkt" style="width:auto;flex-shrink:0;margin-top:3px"/> <span>Le client accepte de recevoir les offres et actualités par email</span>
          </label>
        </div>
      </details>

      <label style="margin-top:16px;display:flex;align-items:flex-start;gap:8px;text-transform:none;font-weight:500;font-size:13.5px;color:var(--black);line-height:1.5">
        <input type="checkbox" id="nr-cgv" style="width:auto;flex-shrink:0;margin-top:3px"/>
        <span>Le client a été informé et accepte les <a href="/cgv" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()">CGV</a> ainsi que les <a href="/cgv#obligations" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()">conditions d'utilisation du climatiseur</a> (comme sur le site)</span>
      </label>
      <button class="btn btn-blue btn-block" style="margin-top:16px" id="nr-submit-attente" onclick="createReservation(false)">📧 Créer — paiement à finaliser par le client</button>
      <button class="btn btn-grey btn-block" style="margin-top:8px" id="nr-submit-confirme" onclick="createReservation(true)">✅ Créer et confirmer (paiement déjà reçu)</button>
      <p class="sub" style="margin-top:10px;font-size:12px">"Paiement à finaliser" envoie immédiatement au client son numéro de dossier et son lien de paiement Stripe sécurisé, par SMS et par email.</p>
      <div class="err" id="new-resa-err"></div>
    </div>`;
}
// Formulaire "Créer une prolongation" — reprend le formulaire du site
// (/prolongation, api/prolong-lookup.js + api/prolong-pay.js) : retrouver la
// réservation d'origine par email (+ référence), puis choisir la nouvelle
// date de fin. Même grille tarifaire que /prolongation — à tenir
// synchronisé si la grille change là-bas. Pas de code promo ici : réservé
// aux nouvelles réservations passées sur le site (voir _lib/promo.js).
let PROLONG_ORIG = null;
// Grille par défaut (api/_lib/pricing.js DEFAULT_PRICING_CONFIG) — sert de
// repli tant que TARIFS_CACHE (la VRAIE grille, éditable dans l'onglet
// Tarifs) n'est pas encore chargée. Avant l'audit du 2026-09-16, prCalcBase
// utilisait TOUJOURS ces valeurs figées, jamais la grille réellement
// configurée — l'onglet Tarifs annonce pourtant "déjà visibles partout" dès
// l'enregistrement. Le prix réellement facturé (calcTieredPrice, backend)
// n'a jamais été concerné (toujours calculé server-side sur la vraie
// grille) — seul l'APERÇU affiché ici (Nouvelle réservation/Prolonger/
// Devis) pouvait rester périmé après un changement de tarif.
const PR_DEFAULT_PRICING = { palier1_max_jours:7, palier1_tarif_cents:1200, palier2_max_jours:14, palier2_tarif_cents:1000, palier3_max_jours:21, palier3_tarif_cents:900, palier4_tarif_cents:800 };
// Chargée une fois à la connexion (voir onAdminLoginSuccess) — pas besoin de
// la recharger ici si l'onglet Tarifs a déjà tourné cette session (loadTarifs
// alimente la même variable).
async function ensurePricingConfigLoaded(){
  if(TARIFS_CACHE) return;
  try{
    const r = await fetch(API('admin-pricing'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'get'})});
    const d = await r.json();
    if(r.ok && d.pricing) TARIFS_CACHE = d.pricing;
  }catch(e){} // pas grave : prCalcBase retombe sur PR_DEFAULT_PRICING
}
// Staircase par paliers (1 → j1 → j2 → j3 → au-delà), en centimes — seule
// implémentation du calcul, réutilisée par prCalcBase (aperçu
// réservation/prolongation/devis) et tarifsPreviewCalc (aperçu de l'onglet
// Tarifs) : avant l'audit du 2026-09-16, ce calcul était écrit deux fois en
// parallèle et l'une des deux copies avait fini par tourner sur une grille
// périmée sans que l'autre ne bouge.
function tieredPriceCents(c, jours){
  jours = Math.max(1, jours);
  const j1 = c.palier1_max_jours, j2 = c.palier2_max_jours, j3 = c.palier3_max_jours;
  const p1 = c.palier1_tarif_cents, p2 = c.palier2_tarif_cents, p3 = c.palier3_tarif_cents, p4 = c.palier4_tarif_cents;
  if(jours<=j1) return jours*p1;
  if(jours<=j2) return j1*p1+(jours-j1)*p2;
  if(jours<=j3) return j1*p1+(j2-j1)*p2+(jours-j2)*p3;
  return j1*p1+(j2-j1)*p2+(j3-j2)*p3+(jours-j3)*p4;
}
// Durée minimale de location : 7 jours par défaut (le palier 3-6 jours
// n'existe plus) — pas de plancher forcé ici pour laisser l'admin composer
// une durée plus courte à la main si besoin (ex. geste commercial), au tarif
// du premier palier.
function prCalcBase(d){
  return tieredPriceCents(TARIFS_CACHE || PR_DEFAULT_PRICING, d) / 100;
}
function prDiffDays(a,b){ return Math.round((new Date(b+'T00:00:00Z')-new Date(a+'T00:00:00Z'))/86400000); }
function prAddDay(iso){ const d=new Date(iso+'T00:00:00Z'); d.setUTCDate(d.getUTCDate()+1); return d.toISOString().slice(0,10); }
function reservationProlongerHtml(){
  if(!PROLONG_ORIG){
    return `
    <div class="card">
      <h2>Prolonger une location</h2>
      <p class="sub" style="margin-bottom:16px">Reprend le formulaire de prolongation du site (/prolongation) — retrouve la réservation du client par email, pour saisir toi-même une prolongation demandée par téléphone.</p>
      <label for="pr-email">Email du client *</label>
      <input type="email" id="pr-email"/>
      <label for="pr-ref" style="margin-top:8px">Numéro de commande (optionnel, si plusieurs réservations pour cet email)</label>
      <input type="text" id="pr-ref" style="text-transform:uppercase" placeholder="LOC-260710-8129"/>
      <button class="btn btn-blue btn-block" style="margin-top:16px" id="pr-lookup-btn" onclick="lookupProlongation()">🔎 Rechercher la réservation</button>
      <div class="err" id="pr-lookup-err"></div>
    </div>`;
  }
  const o = PROLONG_ORIG;
  return `
    <div class="card">
      <h2>Prolonger une location</h2>
      <div style="background:var(--blue-lt);border-radius:12px;padding:14px 16px;margin-bottom:16px">
        <p style="font-weight:700">${escHtml(o.prenom)} ${escHtml(o.nom)} · ${escHtml(o.ref)}</p>
        <p class="sub" style="margin-top:2px">Du ${frDate(o.date_debut)} au ${frDate(o.date_fin)} (${o.orig_days} j) · ${o.quantite}x</p>
      </div>
      <button class="btn btn-grey" style="margin-bottom:16px" onclick="resetProlongLookup()">← Modifier l'email / la référence</button>
      <label for="pr-newdate">Nouvelle date de fin *</label>
      <input type="date" id="pr-newdate" min="${prAddDay(o.date_fin)}" oninput="onProlongInputChange()"/>
      <p id="pr-price-note" class="sub" style="margin-top:8px;display:none"></p>
      <label for="pr-prix" style="margin-top:8px">Prix de la prolongation (€)</label>
      <input type="number" id="pr-prix" min="0" step="0.5"/>
      <p class="sub" style="font-size:12px">Calculé automatiquement selon la grille tarifaire du site — modifiable si besoin.</p>
      <button class="btn btn-blue btn-block" style="margin-top:16px" id="pr-submit-attente" onclick="createProlongation(false)">📧 Créer — paiement à finaliser par le client</button>
      <button class="btn btn-grey btn-block" style="margin-top:8px" id="pr-submit-confirme" onclick="createProlongation(true)">✅ Créer et confirmer (paiement déjà reçu)</button>
      <p class="sub" style="margin-top:10px;font-size:12px">"Paiement à finaliser" envoie immédiatement au client un SMS avec son lien de paiement Stripe sécurisé (repli sur email si pas de téléphone).</p>
      <div class="err" id="new-prolong-err"></div>
    </div>`;
}
async function lookupProlongation(){
  const btn = document.getElementById('pr-lookup-btn');
  const errEl = document.getElementById('pr-lookup-err');
  // Garde : si l'onglet Réservations n'est pas encore rendu (chargement lent),
  // les éléments DOM n'existent pas. On sort proprement — le formulaire est
  // déjà pré-rempli par prolongerDepuisRecherche, l'admin peut cliquer
  // "Rechercher" manuellement.
  if(!errEl) return;
  errEl.style.display = 'none';
  const email = document.getElementById('pr-email').value.trim();
  const ref = document.getElementById('pr-ref').value.trim();
  if(!email){ errEl.textContent = 'Email requis.'; errEl.style.display = 'block'; return; }
  btn.disabled = true;
  try{
    const r = await fetch(API('admin-reservations'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'lookup_prolongation', email, ref})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    PROLONG_ORIG = d;
    renderReservationsToolbar();
  }catch(e){
    errEl.textContent = e.message; errEl.style.display = 'block';
  }finally{
    btn.disabled = false;
  }
}
function resetProlongLookup(){ PROLONG_ORIG = null; renderReservationsToolbar(); }
function onProlongInputChange(){
  const o = PROLONG_ORIG;
  const newDate = document.getElementById('pr-newdate')?.value;
  const note = document.getElementById('pr-price-note');
  const prixEl = document.getElementById('pr-prix');
  if(!o || !newDate || newDate <= o.date_fin){ if(note) note.style.display = 'none'; return; }
  const ext = prDiffDays(o.date_fin, newDate);
  const totalDays = o.orig_days + ext;
  const price = (prCalcBase(totalDays) - prCalcBase(o.orig_days)) * (o.quantite || 1);
  if(prixEl) prixEl.value = price;
  if(note){ note.textContent = `+ ${ext} jour${ext>1?'s':''} → ${price} €`; note.style.display = 'block'; }
}
async function createProlongation(confirmer){
  const submitBtn = document.getElementById(confirmer ? 'pr-submit-confirme' : 'pr-submit-attente');
  if(submitBtn && submitBtn.disabled) return;
  const errEl = document.getElementById('new-prolong-err');
  errEl.style.display = 'none';
  const newDateFin = document.getElementById('pr-newdate').value;
  if(!PROLONG_ORIG || !newDateFin){
    errEl.textContent = 'Choisis une nouvelle date de fin.'; errEl.style.display = 'block'; return;
  }
  const body = {
    action: 'create_prolongation',
    confirmer,
    orig_id: PROLONG_ORIG.id,
    new_date_fin: newDateFin,
    prix_total_cents: Math.round((parseFloat(document.getElementById('pr-prix').value)||0)*100),
  };
  document.querySelectorAll('#pr-submit-attente, #pr-submit-confirme').forEach(b => b.disabled = true);
  try{
    const r = await fetch(API('admin-reservations'), {method:'POST', headers:authHeaders(), body:JSON.stringify(body)});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    if(d.reservation) RESERVATIONS_CACHE.unshift(d.reservation);
    PROLONG_ORIG = null;
    setReservationsView('liste');
    if(d.en_attente){
      if(d.lien_envoye) showToast(`Prolongation ${d.ref} créée — lien de paiement envoyé au client par ${lienPaiementCanalTxt(d)}`, 'success');
      else showToast(`Prolongation ${d.ref} créée, mais le lien de paiement n'a pas pu partir (${d.lien_erreur || 'erreur'}) — renvoie-le depuis la fiche`, 'error');
    } else {
      showToast(`Prolongation ${d.ref} créée et confirmée`, 'success');
    }
  }catch(e){
    errEl.textContent = e.message; errEl.style.display = 'block';
  }finally{
    document.querySelectorAll('#pr-submit-attente, #pr-submit-confirme').forEach(b => b.disabled = false);
  }
}
// Offre de prolongation en masse (SMS+lien Stripe personnel à tous les
// clients actifs qui ont accepté les offres) — deux temps volontairement
// séparés : un aperçu qui ne touche à rien (juste un compte + une liste),
// puis un envoi réel confirmé explicitement, jamais l'inverse.
let BULK_PROLONG_PREVIEW = null;
function reservationProlongationMasseHtml(){
  return `
    <div class="card">
      <h2>📢 Offre de prolongation en masse</h2>
      <p class="sub" style="margin-bottom:16px">Envoie un SMS (+ email si le client en a un) avec un lien de paiement Stripe personnel à tous les clients qui ont une location active en ce moment, qui ont coché "j'accepte de recevoir des offres" à leur réservation, et pour qui cette nouvelle date apporte vraiment quelque chose. Jamais 2 fois pour la même personne, jamais à quelqu'un déjà prolongé.</p>
      <label for="bpm-date">Nouvelle date de fin *</label>
      <input type="date" id="bpm-date" oninput="bulkProlongReset()"/>
      <label for="bpm-prix" style="margin-top:8px">Prix de l'offre (€, identique pour tous) *</label>
      <input type="number" id="bpm-prix" min="0" step="0.01" placeholder="ex. 149.99" oninput="bulkProlongReset()"/>
      <button class="btn btn-blue btn-block" style="margin-top:16px" id="bpm-preview-btn" onclick="bulkProlongPreview()">👀 Voir qui est concerné</button>
      <div id="bpm-preview-result"></div>
      <div class="err" id="bpm-err"></div>
    </div>`;
}
function bulkProlongReset(){
  BULK_PROLONG_PREVIEW = null;
  const r = document.getElementById('bpm-preview-result');
  if(r) r.innerHTML = '';
}
async function bulkProlongPreview(){
  const errEl = document.getElementById('bpm-err');
  errEl.style.display = 'none';
  const newDateFin = document.getElementById('bpm-date').value;
  const prix = parseFloat(document.getElementById('bpm-prix').value) || 0;
  if(!newDateFin || !prix){ errEl.textContent = 'Date et prix requis.'; errEl.style.display = 'block'; return; }
  const btn = document.getElementById('bpm-preview-btn');
  btn.disabled = true;
  try{
    const r = await fetch(API('admin-reservations'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'bulk_prolongation_preview', new_date_fin:newDateFin})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    BULK_PROLONG_PREVIEW = { new_date_fin: newDateFin, prix_total_cents: Math.round(prix*100) };
    const listHtml = d.clients.slice(0,20).map(c => `<li>${escHtml(c.prenom||'')} ${escHtml(c.nom||'')} — fin actuelle ${frDate(c.date_fin)} (${c.canal})</li>`).join('');
    document.getElementById('bpm-preview-result').innerHTML = `
      <div style="background:var(--blue-lt);border-radius:12px;padding:14px 16px;margin-top:16px">
        <p style="font-weight:700">${d.count} client${d.count>1?'s':''} concerné${d.count>1?'s':''}</p>
        ${d.count ? `<ul style="margin:8px 0 0;padding-left:18px;font-size:13px">${listHtml}</ul>${d.count>20?`<p class="sub" style="margin-top:6px">+ ${d.count-20} autre${d.count-20>1?'s':''}…</p>`:''}` : `<p class="sub" style="margin-top:4px">Personne ne correspond à ces critères pour l'instant.</p>`}
      </div>
      ${d.count ? `<button class="btn btn-red btn-block" style="margin-top:12px" id="bpm-send-btn" onclick="bulkProlongSend()">🚀 Envoyer à ces ${d.count} client${d.count>1?'s':''}</button>` : ''}
    `;
  }catch(e){
    errEl.textContent = e.message; errEl.style.display = 'block';
  }finally{
    btn.disabled = false;
  }
}
function bulkProlongSend(){
  if(!BULK_PROLONG_PREVIEW) return;
  confirmAction(
    `Cette action envoie un vrai SMS (et email) à chaque client concerné, avec un lien de paiement réel de ${(BULK_PROLONG_PREVIEW.prix_total_cents/100).toFixed(2)} €. Impossible à annuler une fois parti. Envoyer maintenant ?`,
    async () => {
      const btn = document.getElementById('bpm-send-btn');
      if(btn) btn.disabled = true;
      const errEl = document.getElementById('bpm-err');
      errEl.style.display = 'none';
      try{
        const r = await fetch(API('admin-reservations'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'bulk_prolongation_send', ...BULK_PROLONG_PREVIEW})});
        const d = await r.json();
        if(!r.ok) throw new Error(d.error||'Erreur');
        showToast(`${d.envoyes}/${d.total} offre${d.total>1?'s':''} envoyée${d.envoyes>1?'s':''}${d.echecs.length?` — ${d.echecs.length} échec(s)`:''}`, d.echecs.length ? 'error' : 'success');
        BULK_PROLONG_PREVIEW = null;
        document.getElementById('bpm-preview-result').innerHTML = d.echecs.length
          ? `<p class="err" style="display:block">Échecs : ${d.echecs.map(e => escHtml(`${e.prenom||''} ${e.nom||''} (${e.ref}) : ${e.erreur}`)).join(' · ')}</p>`
          : '';
      }catch(e){
        errEl.textContent = e.message; errEl.style.display = 'block';
      }finally{
        if(btn) btn.disabled = false;
      }
    },
    { danger: true, yesLabel: 'Oui, envoyer' }
  );
}
function exportReservationsCsv(){
  const rows = RESERVATIONS_CACHE.filter(r => !r.masquee);
  if(!rows.length){ showToast('Aucune réservation à exporter', 'error'); return; }
  downloadCsv(`reservations-${new Date().toISOString().slice(0,10)}.csv`, rows, [
    {label:'Référence', value:'ref'},
    {label:'Prénom', value:'prenom'},
    {label:'Nom', value:'nom'},
    {label:'Entreprise', value: r => r.type_client==='entreprise' ? (r.raison_sociale||'Oui') : ''},
    {label:'SIRET', value:'siret'},
    {label:'Téléphone', value:'tel'},
    {label:'Téléphone secours', value:'tel_secondaire'},
    {label:'Email', value:'email'},
    {label:'Adresse', value:'adresse'},
    {label:'Date début', value:'date_debut'},
    {label:'Date fin', value:'date_fin'},
    {label:'Date récup. souhaitée', value:'date_recuperation_souhaitee'},
    {label:'Créneau récup.', value:'creneau_recuperation'},
    {label:'Quantité', value:'quantite'},
    {label:'Prix total (€)', value: r => ((r.prix_total_cents||0)/100).toFixed(2)},
    {label:'Statut', value: r => RESA_LABEL[r.statut]||r.statut},
    {label:'Source', value:'source'},
    {label:'Créée le', value: r => frDateHeure(r.created_at)},
  ]);
}
function setReservationsView(view){ RESERVATIONS_VIEW = view; renderReservationsToolbar(); }
function setReservationsFilter(key){
  const searchVal = document.getElementById('resa-search')?.value || '';
  RESERVATIONS_FILTER = key;
  renderReservationsToolbar();
  const searchEl = document.getElementById('resa-search');
  if(searchEl) searchEl.value = searchVal;
  renderReservations();
}
function toggleMasquees(){ RESERVATIONS_SHOW_MASQUEES = !RESERVATIONS_SHOW_MASQUEES; renderReservationsToolbar(); }
// Vue calendrier — planning en barres horizontales, une ligne PAR APPAREIL du
// parc (numéro fixé dans une colonne à gauche qui ne défile pas), une barre
// par location active/à venir sur la période où cet appareil précis est
// loué. Vue d'ensemble "quel climatiseur est loué ou disponible, et quand"
// en un coup d'œil, plutôt qu'une liste à parcourir pour reconstituer
// soi-même qui a quel appareil.
const GANTT_DAYS = 21; // 3 semaines visibles à la fois
let GANTT_START = null; // ISO date — calculé au premier rendu (= aujourd'hui), ajusté par la nav ◀ ▶
function _isoAddDays(iso, n){
  const d = new Date(iso+'T00:00:00Z');
  d.setUTCDate(d.getUTCDate()+n);
  return d.toISOString().slice(0,10);
}
function _isoDiffDays(a, b){
  return Math.round((new Date(b+'T00:00:00Z') - new Date(a+'T00:00:00Z')) / 86400000);
}
function frDateShort(iso){
  const d = new Date(iso+'T00:00:00Z');
  return String(d.getUTCDate()).padStart(2,'0')+'/'+String(d.getUTCMonth()+1).padStart(2,'0');
}
function shiftGantt(deltaDays){
  GANTT_START = _isoAddDays(GANTT_START, deltaDays);
  renderReservationsCalendrier();
}
function resetGantt(){
  GANTT_START = null;
  renderReservationsCalendrier();
}
function renderReservationsCalendrier(){
  const el = document.getElementById('resa-calendrier-content');
  if(!el) return;
  const todayStr = todayParisStr();
  if(!GANTT_START) GANTT_START = todayStr;
  const windowEnd = _isoAddDays(GANTT_START, GANTT_DAYS-1);
  const DOW = ['D','L','M','M','J','V','S'];
  const dayMeta = Array.from({length:GANTT_DAYS}, (_,i) => {
    const d = _isoAddDays(GANTT_START, i);
    const dow = new Date(d+'T00:00:00Z').getUTCDay();
    return {d, dow, isToday: d===todayStr, isWeekend: dow===0||dow===6};
  });
  const dayClass = m => m.isToday ? 'gantt-today' : (m.isWeekend ? 'gantt-weekend' : '');
  // Grille CSS unique (en-tête collé en haut + colonne n° collée à gauche,
  // .gantt-wrap est le seul conteneur qui scrolle réellement) : la ligne 1
  // est l'en-tête des jours, les lignes 2+ sont les appareils. La colonne 1
  // est la colonne des n°, les colonnes 2+ sont les jours.
  const headerCellsHtml = dayMeta.map((m,i) => `
    <div class="gantt-cell gantt-head ${dayClass(m)}" style="grid-row:1;grid-column:${i+2}"><span class="gantt-dow">${DOW[m.dow]}</span><span class="gantt-dnum">${new Date(m.d+'T00:00:00Z').getUTCDate()}</span></div>`).join('');

  // Regroupe les réservations actives/à venir par numéro d'appareil (et non
  // par réservation) : c'est la clé pour afficher une ligne par unité
  // physique du parc plutôt qu'une ligne par client.
  const resas = RESERVATIONS_CACHE.filter(r => !r.masquee && !['annulee','remboursee'].includes(r.statut) && r.date_fin >= GANTT_START && r.date_debut <= windowEnd);
  const barsByNumero = new Map();
  resas.forEach(r => (r.appareil_numeros||[]).forEach(numero => {
    if(!barsByNumero.has(numero)) barsByNumero.set(numero, []);
    barsByNumero.get(numero).push(r);
  }));

  const appareils = [...STOCK_APPAREILS_CACHE].sort((a,b) => a.numero-b.numero);
  if(!appareils.length){
    el.innerHTML = '<p class="empty">📅 Aucun appareil dans le parc.</p>';
    return;
  }

  const rowsHtml = appareils.map((a,idx) => {
    const rowNum = idx+2;
    const dotCls = APPAREIL_STATUT_CHIP[a.statut] || '';
    const showDot = a.statut!=='disponible' && a.statut!=='loue';
    const labelHtml = `
      <div class="gantt-label-row" style="grid-row:${rowNum}" title="Climatiseur n°${a.numero} — ${APPAREIL_STATUT_LABEL[a.statut]||a.statut}">
        n°${a.numero}${showDot?`<span class="gantt-status-dot gantt-status-dot-${dotCls}"></span>`:''}
      </div>`;
    const bgCellsHtml = dayMeta.map((m,i) => `<div class="gantt-cell ${dayClass(m)}" style="grid-row:${rowNum};grid-column:${i+2}"></div>`).join('');
    const bars = (barsByNumero.get(a.numero)||[]).sort((x,y) => x.date_debut.localeCompare(y.date_debut));
    const barsHtml = bars.map(r => {
      const startIdx = Math.max(0, Math.min(GANTT_DAYS-1, _isoDiffDays(GANTT_START, r.date_debut)));
      const endIdx   = Math.max(0, Math.min(GANTT_DAYS-1, _isoDiffDays(GANTT_START, r.date_fin)));
      const nom = escHtml((r.prenom||'')+' '+(r.nom||''))||'—';
      const cls = r.statut==='en_attente' ? 'gantt-bar-attente' : 'gantt-bar-confirmee';
      return `<div class="gantt-bar ${cls}" style="grid-row:${rowNum};grid-column:${startIdx+2} / ${endIdx+3}" onclick="openEditReservationModal(${r.id})" title="${nom} — ${frDate(r.date_debut)} → ${frDate(r.date_fin)}"><span class="gantt-bar-name">${nom}</span></div>`;
    }).join('');
    return labelHtml + bgCellsHtml + barsHtml;
  }).join('');

  el.innerHTML = `
    <div class="gantt-nav">
      <button class="btn btn-grey" style="padding:6px 12px" onclick="shiftGantt(-7)">◀</button>
      <span class="gantt-range">Du ${frDateShort(GANTT_START)} au ${frDateShort(windowEnd)}</span>
      <button class="btn btn-grey" style="padding:6px 12px" onclick="shiftGantt(7)">▶</button>
      ${GANTT_START!==todayStr?`<button class="btn btn-grey" style="padding:6px 12px" onclick="resetGantt()">Aujourd'hui</button>`:''}
    </div>
    <div class="gantt-wrap">
      <div class="gantt-table" style="--gantt-days:${GANTT_DAYS}">
        <div class="gantt-corner">N°</div>
        ${headerCellsHtml}
        ${rowsHtml}
      </div>
    </div>
    <div class="gantt-legend">
      <span><i class="gantt-dot gantt-dot-attente"></i>En attente</span>
      <span><i class="gantt-dot gantt-dot-confirmee"></i>Confirmée</span>
      <span><i class="gantt-status-dot gantt-status-dot-annulee"></i>En panne</span>
      <span><i class="gantt-status-dot gantt-status-dot-a_faire"></i>Maintenance / nettoyage</span>
      <span><i class="gantt-status-dot gantt-status-dot-terminee"></i>Vendu</span>
    </div>`;
}
// Date qui détermine l'urgence d'une réservation : tant que la livraison n'a
// pas encore eu lieu (date_debut pas encore passée), c'est elle qui presse ;
// une fois la période démarrée, c'est la date de récupération (date_fin) qui
// devient l'échéance à surveiller. Un filtre comme "Actives" mélange les deux
// cas (livraisons à venir et récupérations à venir) — calculer la bonne date
// au cas par cas évite de trier la moitié de la liste sur le mauvais champ.
function resaUrgencyDate(r){
  const todayStr = todayParisStr();
  return (r.date_debut && r.date_debut >= todayStr) ? r.date_debut : (r.date_fin || r.date_debut || '');
}
function renderReservations(){
  const list = document.getElementById('resa-list');
  if(!list) return;
  const q = (document.getElementById('resa-search')?.value || '').trim().toLowerCase();
  let items = RESERVATIONS_CACHE.filter(r => RESERVATIONS_SHOW_MASQUEES ? r.masquee : !r.masquee);
  if(!RESERVATIONS_SHOW_MASQUEES && RESERVATIONS_FILTER === 'prolongation') items = items.filter(r => r.source === 'site_prolongation');
  else if(!RESERVATIONS_SHOW_MASQUEES && RESERVATIONS_FILTER === 'hors_zone') items = items.filter(r => r.hors_zone);
  // "Toutes" = réservations actives (en attente + confirmées) — une fois
  // annulée ou terminée, une réservation n'attend plus rien de l'admin au
  // jour le jour, elle se range dans son propre filtre (déjà présent en
  // dessous) plutôt que de noyer celles qui restent à suivre.
  else if(!RESERVATIONS_SHOW_MASQUEES && RESERVATIONS_FILTER === 'toutes') items = items.filter(r => !['annulee','terminee'].includes(r.statut));
  else if(!RESERVATIONS_SHOW_MASQUEES && RESERVATIONS_FILTER !== 'toutes') items = items.filter(r => r.statut === RESERVATIONS_FILTER);
  if(q){
    items = items.filter(r => [r.ref, r.prenom, r.nom, r.adresse, r.tel].filter(Boolean).join(' ').toLowerCase().includes(q));
  }
  // Les plus urgentes (date la plus proche/la plus en retard) en premier —
  // sur les filtres où l'urgence compte : "Actives" et les filtres par statut
  // qui restent à traiter (en attente, confirmées, hors zone, prolongations).
  // "Annulées"/"Terminées" gardent l'ordre par défaut de l'API (création la
  // plus récente en premier) : une fois close, une réservation n'a plus
  // d'échéance à surveiller, seul "la dernière en date" est utile à retrouver.
  const RESA_URGENCY_FILTERS = ['toutes', 'hors_zone', 'prolongation', 'en_attente', 'confirmee'];
  if(!RESERVATIONS_SHOW_MASQUEES && RESA_URGENCY_FILTERS.includes(RESERVATIONS_FILTER)){
    items = [...items].sort((a,b) => resaUrgencyDate(a).localeCompare(resaUrgencyDate(b)));
  }
  if(!items.length){
    list.innerHTML = `<p class="empty">${IC_RECEIPT} ${RESERVATIONS_SHOW_MASQUEES?'Aucune réservation supprimée.':'Aucune réservation pour l\'instant.'}</p>`;
    return;
  }
  list.innerHTML = `<div class="row-grid">${items.map(r => reservationRowHtml(r)).join('')}</div>${reservationsTableHtml(items)}`;
}
// ── Tableau (grand écran) — mêmes données que les cartes ci-dessus, tri au
// clic sur l'en-tête. RESA_SORT est repartagé par les 2 vues (liste/calendrier
// n'y touchent pas), il ne persiste pas entre 2 rechargements de l'onglet.
let RESA_SORT = {col:null, dir:1};
function sortReservationsTable(col){
  RESA_SORT = RESA_SORT.col===col ? {col, dir:RESA_SORT.dir*-1} : {col, dir:1};
  renderReservations();
}
const RESA_SORT_GETTERS = {
  ref:     r => isInternalRef(r.ref)?'':(r.ref||''),
  client:  r => ((r.prenom||'')+' '+(r.nom||'')).trim(),
  adresse: r => r.adresse||'',
  dates:   r => r.date_debut||'',
  statut:  r => STATUT_COMMANDE_LABEL[r.statut_commande]||RESA_LABEL[r.statut]||r.statut||'',
  montant: r => r.prix_total_cents||0,
};
function reservationsTableHtml(items){
  let rows = items;
  const getter = RESA_SORT.col && RESA_SORT_GETTERS[RESA_SORT.col];
  if(getter){
    rows = [...items].sort((a,b) => {
      const va = getter(a), vb = getter(b);
      const cmp = typeof va==='number' ? va-vb : String(va).localeCompare(String(vb), 'fr');
      return cmp * RESA_SORT.dir;
    });
  }
  const cols = [
    {key:'ref', label:'Réf'}, {key:'client', label:'Client'}, {key:'adresse', label:'Adresse'},
    {key:'dates', label:'Dates'}, {key:'statut', label:'Statut'}, {key:'montant', label:'Montant'},
  ];
  const thHtml = c => `<th onclick="sortReservationsTable('${c.key}')" class="${RESA_SORT.col===c.key?'sorted':''}">${c.label}<span class="sort-arrow">${RESA_SORT.col===c.key?(RESA_SORT.dir===1?'▲':'▼'):'▲'}</span></th>`;
  return `
    <div class="admin-table-wrap"><table class="admin-table">
      <thead><tr>${RESA_SELECTION_MODE?'<th></th>':''}${cols.map(thHtml).join('')}<th>Actions</th></tr></thead>
      <tbody>${rows.map(reservationTableRowHtml).join('')}</tbody>
    </table></div>`;
}
function reservationTableRowHtml(res){
  const nom = escHtml((res.prenom||'')+' '+(res.nom||''))||'—';
  if(res.masquee){
    return `<tr style="opacity:.6">
      <td>${refCopyHtml(res.ref)}</td>
      <td>${nom}</td>
      <td class="ellipsis">${escHtml(res.adresse||'—')}</td>
      <td style="white-space:nowrap">${frDateCourt(res.date_debut)} → ${frDateCourt(res.date_fin)}</td>
      <td><span class="chip ${res.statut}">${RESA_LABEL[res.statut]||res.statut}</span></td>
      <td class="num">${euros(res.prix_total_cents)}</td>
      <td><button class="btn btn-grey" onclick="restoreReservation(${res.id})">Restaurer</button></td>
    </tr>`;
  }
  const isSelected = RESA_SELECTION.has(res.id);
  return `<tr id="resa-row-${res.id}" class="${isSelected?'bulk-selected':''}">
    ${RESA_SELECTION_MODE?`<td><input type="checkbox" class="bulk-select-cb" ${isSelected?'checked':''} onchange="toggleResaItem(${res.id}, this.checked)"></td>`:''}
    <td style="white-space:nowrap">${refCopyHtml(res.ref)}</td>
    <td style="white-space:nowrap">${nom}${res.type_client==='entreprise'?' '+IC_OFFICE:''}</td>
    <td class="ellipsis" title="${escHtml(res.adresse||'')}">${escHtml(res.adresse||'—')}</td>
    <td style="white-space:nowrap">${frDateCourt(res.date_debut)} → ${frDateCourt(res.date_fin)}</td>
    <td>${res.hors_zone?IC_WARN+' ':''}${res.source==='site_prolongation'?IC_CYCLE+' ':''}${res.appareils_en_attente_validation?IC_SEARCH+' ':''}<span class="chip ${STATUT_COMMANDE_CSS[res.statut_commande]||res.statut}" title="${res.source==='site_prolongation'?'Prolongée · ':''}${res.appareils_en_attente_validation?'Appareil à valider · ':''}${res.hors_zone?'Hors zone':''}">${STATUT_COMMANDE_LABEL[res.statut_commande]||RESA_LABEL[res.statut]||res.statut}</span></td>
    <td class="num">${euros(res.prix_total_cents)}</td>
    <td><div class="table-actions">${contactButtonsHtml(res.tel)}${reservationStatutSelectHtml(res)}${reservationMoreActionsHtml(res, true)}</div></td>
  </tr>`;
}
// Champs "type de client" (particulier/entreprise) réutilisés dans les 2
// formulaires de création manuelle (Réservations + "Créer une mission").
// `extraHtml` (optionnel) : contenu additionnel affiché uniquement en mode
// Entreprise, sous les champs facturation — utilisé par "Nouvelle
// réservation" pour le bouton "Envoyer un devis" (voir reservationCreerHtml),
// jamais par "Créer une mission" qui n'en a pas besoin.
function typeClientFieldsHtml(prefix, v, extraHtml){
  v = v || {};
  const isEnt = v.type_client === 'entreprise';
  return `
      <label for="${prefix}-type">Type de client</label>
      <select id="${prefix}-type" onchange="document.getElementById('${prefix}-entreprise-wrap').classList.toggle('hidden', this.value!=='entreprise')">
        <option value="particulier" ${!isEnt?'selected':''}>Particulier</option>
        <option value="entreprise" ${isEnt?'selected':''}>Entreprise</option>
      </select>
      <div id="${prefix}-entreprise-wrap" class="${isEnt?'':'hidden'}" style="margin-top:8px">
        <label for="${prefix}-raison">Raison sociale</label>
        <input type="text" id="${prefix}-raison" value="${escHtml(v.raison_sociale||'')}"/>
        <label for="${prefix}-siret" style="margin-top:8px">SIRET (optionnel)</label>
        <input type="text" id="${prefix}-siret" value="${escHtml(v.siret||'')}"/>
        ${extraHtml||''}
      </div>`;
}
function typeClientPayload(prefix){
  const type_client = document.getElementById(`${prefix}-type`)?.value === 'entreprise' ? 'entreprise' : 'particulier';
  return {
    type_client,
    raison_sociale: type_client==='entreprise' ? (document.getElementById(`${prefix}-raison`)?.value.trim()||'') : '',
    siret:          type_client==='entreprise' ? (document.getElementById(`${prefix}-siret`)?.value.trim()||'') : '',
  };
}
// Champs communs à "Aperçu de facture" et "Envoyer un devis" — lus
// directement depuis le formulaire "Nouvelle réservation" tel qu'il est
// rempli à cet instant, jamais recalculés indépendamment (même prix que
// celui affiché à l'admin dans le récap panier ci-dessus).
function nrCollectDevisFields(){
  return {
    prenom: document.getElementById('nr-prenom').value.trim(),
    nom: document.getElementById('nr-nom').value.trim(),
    email: document.getElementById('nr-email').value.trim(),
    tel: document.getElementById('nr-tel').value.trim(),
    adresse: document.getElementById('nr-adresse').value.trim(),
    code_postal: (document.getElementById('nr-cp').value||'').trim(),
    date_debut: document.getElementById('nr-debut').value,
    date_fin: document.getElementById('nr-fin').value,
    quantite: parseInt(document.getElementById('nr-qte').value)||1,
    installation: document.getElementById('nr-installation')?.value || '',
    express: _nrExpress,
    prix_total_cents: Math.round((parseFloat(document.getElementById('nr-prix').value)||0)*100),
    ...typeClientPayload('nr'),
  };
}
// "Aperçu de facture" (demande d'Aly, 2026-08-17) : génère le PDF tel qu'il
// sortirait réellement, sans rien créer ni sauvegarder — pour vérifier le
// détail des montants avant de créer la réservation pour de vrai.
async function nrApercuFacture(){
  const btn = document.getElementById('nr-apercu-btn');
  const errEl = document.getElementById('nr-devis-err');
  if(errEl) errEl.style.display = 'none';
  const f = nrCollectDevisFields();
  if(!f.date_debut || !f.date_fin){
    if(errEl){ errEl.textContent = "Renseigne les dates de livraison et de récupération avant l'aperçu."; errEl.style.display = 'block'; }
    return;
  }
  if(btn){ btn.disabled = true; btn.textContent = 'Génération…'; }
  try{
    const r = await fetch(API('admin-facture-preview'), {method:'POST', headers:authHeaders(), body:JSON.stringify(f)});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    const bin = atob(d.pdf_base64);
    const bytes = new Uint8Array(bin.length);
    for(let i=0;i<bin.length;i++) bytes[i] = bin.charCodeAt(i);
    window.open(URL.createObjectURL(new Blob([bytes], {type:'application/pdf'})), '_blank');
  }catch(e){
    if(errEl){ errEl.textContent = e.message; errEl.style.display = 'block'; }
  }finally{
    if(btn){ btn.disabled = false; btn.textContent = '📄 Aperçu de facture'; }
  }
}
// "Envoyer un devis par email" (demande d'Aly, 2026-08-17) : réutilise le
// module Devis déjà existant (onglet 📝 Devis, api/admin-devis.js) plutôt
// que d'inventer un 2e circuit d'envoi — crée un devis à partir des
// informations déjà saisies ici, puis l'envoie immédiatement. Le devis
// reste ensuite consultable/relançable comme n'importe quel autre depuis
// l'onglet Devis (aucune double gestion).
async function nrEnvoyerDevis(){
  const btn = document.getElementById('nr-devis-btn');
  const errEl = document.getElementById('nr-devis-err');
  if(errEl) errEl.style.display = 'none';
  const f = nrCollectDevisFields();
  if(!f.raison_sociale){
    if(errEl){ errEl.textContent = 'Raison sociale requise pour envoyer un devis (mode Entreprise).'; errEl.style.display = 'block'; }
    return;
  }
  if(!f.email){
    document.getElementById('nr-email')?.classList.add('field-err');
    if(errEl){ errEl.textContent = 'Email du client requis pour envoyer un devis.'; errEl.style.display = 'block'; }
    return;
  }
  if(btn){ btn.disabled = true; btn.textContent = 'Envoi…'; }
  try{
    const createR = await fetch(API('admin-devis'), {method:'POST', headers:authHeaders(), body:JSON.stringify({
      action: 'create', prenom: f.prenom, nom: f.nom, raison_sociale: f.raison_sociale, siret: f.siret,
      email: f.email, tel: f.tel, date_debut: f.date_debut, date_fin: f.date_fin,
      quantite: f.quantite, installation: f.installation, prix_propose_cents: f.prix_total_cents,
    })});
    const createD = await createR.json();
    if(!createR.ok) throw new Error(createD.error||'Erreur');
    const sendR = await fetch(API('admin-devis'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'send', id:createD.devis.id})});
    const sendD = await sendR.json();
    if(!sendR.ok) throw new Error(sendD.error||"Échec de l'envoi");
    showToast(`Devis envoyé par email à ${f.email} ✅`, 'success');
  }catch(e){
    if(errEl){ errEl.textContent = e.message; errEl.style.display = 'block'; }
  }finally{
    if(btn){ btn.disabled = false; btn.textContent = '📨 Envoyer un devis par email'; }
  }
}
// Champs logistiques (étage/ascenseur/fenêtre/installation/instructions
// d'accès/créneau) — sans eux une mission créée à la main dans l'admin arrive
// chez le transporteur avec des "—" partout, alors que ces infos sont
// systématiquement collectées sur le site public.
// "80€" — doit rester synchronisé avec INSTALL_FEE (checkout.js/
// index.html) : c'est ce tarif que sendReservationPaymentLink (admin-
// reservations.js) facture réellement pour une installation technicien.
const INSTALLATION_OPTIONS = ['Autonome (kit fourni)', 'Technicien (80€)'];
const FENETRE_OPTIONS = ['À confirmer', 'Fenêtre coulissante', 'Fenêtre à battant', 'Oscillo-battant', 'Porte-fenêtre', 'Vélux / toit'];
// `onInstallChange` (optionnel) : expression JS à déclencher quand
// l'installation change (ex. 'nrRecalcPrice()') — l'installation technicien
// ajoute 80€ au prix, un formulaire avec un devis en direct doit s'actualiser
// tout de suite, sans attendre qu'un autre champ (dates/quantité) le fasse à
// sa place. Vide par défaut : aucun changement pour les formulaires sans
// calcul de prix en direct (fiche réservation, "Créer une mission").
// Choix simple plutôt qu'un texte libre à taper de zéro (demande d'Aly :
// "créer une mission doit être très simple") — mêmes créneaux que ceux déjà
// utilisés ailleurs dans l'app (créneau de récupération du formulaire de
// réservation, créneau standard du site). "14h – 17h" gardé pour les rares
// cas où le client n'est disponible que sur une plage restreinte.
function creneauSelectHtml(id, label){
  return `<label for="${id}">${label}</label>
  <select id="${id}">
    <option value="">— Non précisé —</option>
    <option value="8h – 12h">8h – 12h (matin)</option>
    <option value="8h – 10h">8h – 10h</option>
    <option value="10h – 12h">10h – 12h</option>
    <option value="14h – 17h">14h – 17h</option>
  </select>`;
}
function logisticsFieldsHtml(prefix, v, onInstallChange){
  v = v || {};
  return `
      <div class="inline-form" style="margin-top:8px">
        <div><label for="${prefix}-etage">Étage</label><input type="text" id="${prefix}-etage" placeholder="Ex. 3e" value="${escHtml(v.etage||'')}"/></div>
        <div><label for="${prefix}-asc">Ascenseur</label><select id="${prefix}-asc"><option value="Oui" ${v.ascenseur!=='Non'?'selected':''}>Oui</option><option value="Non" ${v.ascenseur==='Non'?'selected':''}>Non</option></select></div>
      </div>
      <div class="inline-form" style="margin-top:8px">
        <div><label for="${prefix}-fenetre">Type de fenêtre</label><select id="${prefix}-fenetre">${FENETRE_OPTIONS.map(f=>`<option value="${f}" ${v.fenetre===f?'selected':''}>${f}</option>`).join('')}</select></div>
        <div><label for="${prefix}-installation">Installation</label><select id="${prefix}-installation" ${onInstallChange?`onchange="${onInstallChange}"`:''}>${INSTALLATION_OPTIONS.map(o=>`<option value="${o}" ${v.installation===o?'selected':''}>${o}</option>`).join('')}</select></div>
      </div>
      <label for="${prefix}-instructions" style="margin-top:8px">Instructions d'accès (digicode…)</label>
      <input type="text" id="${prefix}-instructions" value="${escHtml(v.instructions_acces||'')}"/>`;
}
function logisticsPayload(prefix){
  return {
    etage:               document.getElementById(`${prefix}-etage`)?.value.trim() || '',
    ascenseur:           document.getElementById(`${prefix}-asc`)?.value || 'Oui',
    fenetre:             document.getElementById(`${prefix}-fenetre`)?.value || 'À confirmer',
    installation:        document.getElementById(`${prefix}-installation`)?.value || INSTALLATION_OPTIONS[0],
    instructions_acces:  document.getElementById(`${prefix}-instructions`)?.value.trim() || '',
    creneau_livraison:   '8h–12h',
  };
}
function resetTypeClientFields(prefix){
  const sel = document.getElementById(`${prefix}-type`); if(sel) sel.value = 'particulier';
  const raison = document.getElementById(`${prefix}-raison`); if(raison) raison.value = '';
  const siret = document.getElementById(`${prefix}-siret`); if(siret) siret.value = '';
  document.getElementById(`${prefix}-entreprise-wrap`)?.classList.add('hidden');
}
async function createReservation(confirmer){
  const submitBtn = document.getElementById(confirmer ? 'nr-submit-confirme' : 'nr-submit-attente');
  if(submitBtn && submitBtn.disabled) return;
  const errEl = document.getElementById('new-resa-err');
  errEl.style.display = 'none';
  const motifs = [...document.querySelectorAll('#nr-motifs button.on')].map(b => b.dataset.motif).join(', ');
  const body = {
    action: 'create',
    confirmer,
    prenom: document.getElementById('nr-prenom').value.trim(),
    nom: document.getElementById('nr-nom').value.trim(),
    tel: document.getElementById('nr-tel').value.trim(),
    tel_secondaire: document.getElementById('nr-tel2').value.trim(),
    email: document.getElementById('nr-email').value.trim(),
    adresse: document.getElementById('nr-adresse').value.trim(),
    code_postal: (document.getElementById('nr-cp').value || '').trim(),
    date_debut: document.getElementById('nr-debut').value,
    date_fin: document.getElementById('nr-fin').value,
    express: _nrExpress,
    quantite: document.getElementById('nr-qte').value,
    prix_total_cents: Math.round((parseFloat(document.getElementById('nr-prix').value)||0)*100),
    logement: document.getElementById('nr-logement').value,
    parrain_code: document.getElementById('nr-parrain').value.trim(),
    partenaire_code: (document.getElementById('nr-partenaire')?.value || '').trim().toLowerCase(),
    motifs,
    mkt_consent: document.getElementById('nr-mkt').checked,
    creneau_recuperation: document.getElementById('nr-cren-recup')?.value || null,
    date_recuperation_souhaitee: document.getElementById('nr-date-recup')?.value || null,
    cgv_accepted: document.getElementById('nr-cgv').checked,
    ...typeClientPayload('nr'),
    ...logisticsPayload('nr'),
    // Doit rester APRÈS le spread de logisticsPayload('nr') ci-dessus : ce
    // dernier renvoie un creneau_livraison fixe ('8h–12h') qui écraserait
    // silencieusement le créneau Express calculé (ex. "16h30–18h30") si ce
    // champ passait avant lui dans l'objet — même piège déjà connu et
    // contourné pour la modification d'une réservation (voir "delete
    // body.creneau_livraison" plus haut dans ce fichier). Sans lui, une
    // réservation Express créée à la main partait avec le mauvais créneau,
    // pour le client comme pour le transporteur. Hors Express, on garde le
    // même repli fixe '8h–12h' que logisticsPayload() renvoyait déjà avant
    // ce correctif — seul le cas Express change de comportement ici.
    creneau_livraison: _nrCreneauLivraison || '8h–12h',
  };
  // Champs manquants pointés directement en rouge + focus sur le premier —
  // sur un formulaire de cette longueur, un message générique en bas de page
  // oblige à tout relire soi-même pour deviner ce qui a été oublié.
  ['nr-prenom','nr-nom','nr-adresse','nr-debut','nr-fin','nr-email'].forEach(id => document.getElementById(id)?.classList.remove('field-err'));
  const missing = [
    ['nr-prenom', !body.prenom], ['nr-nom', !body.nom], ['nr-adresse', !body.adresse],
    ['nr-debut', !body.date_debut], ['nr-fin', !body.date_fin],
  ].filter(([,bad]) => bad).map(([id]) => id);
  if(missing.length){
    missing.forEach(id => document.getElementById(id)?.classList.add('field-err'));
    errEl.textContent = 'Prénom, nom, adresse et dates sont obligatoires — les champs en rouge sont à compléter.';
    errEl.style.display = 'block';
    const first = document.getElementById(missing[0]);
    first?.scrollIntoView({behavior:'smooth', block:'center'});
    first?.focus();
    return;
  }
  // Même exigence que le site (case CGV/CGL cochée avant paiement) — ici
  // recueillie verbalement par l'admin au téléphone, mais tracée pareil
  // (cgv_acceptations) pour garder le même dossier légal qu'une commande web.
  if(!body.cgv_accepted){
    errEl.textContent = "Confirme que le client accepte les CGV et les conditions d'utilisation avant de créer la réservation.";
    errEl.style.display = 'block';
    return;
  }
  // "Paiement à finaliser" envoie tout de suite un lien de paiement Stripe
  // par email — sans email, personne ne peut payer la réservation créée.
  if(!confirmer && !body.email){
    document.getElementById('nr-email')?.classList.add('field-err');
    errEl.textContent = 'Email obligatoire pour envoyer le lien de paiement au client.';
    errEl.style.display = 'block';
    const emailEl = document.getElementById('nr-email');
    emailEl?.scrollIntoView({behavior:'smooth', block:'center'});
    emailEl?.focus();
    return;
  }
  await submitReservation(body, submitBtn, errEl);
}
// Le lien de paiement part maintenant par SMS ET par email dès que les deux
// coordonnées sont disponibles (plus seulement l'un ou l'autre — voir
// _lib/paymentLink.js) — reflète ici quel(s) canal/canaux est/sont réellement
// parti(s), à partir des champs renvoyés par admin-reservations.js.
function lienPaiementCanalTxt(d){
  if(d.lien_sms_envoye && d.lien_email_envoye) return 'SMS et email';
  if(d.lien_sms_envoye) return 'SMS';
  if(d.lien_email_envoye) return 'email';
  return 'SMS/email'; // repli si l'info détaillée manque (ne devrait pas arriver quand lien_envoye est vrai)
}
async function submitReservation(body, submitBtn, errEl){
  // Verrou anti-double-clic : une réservation manuelle engage un vrai paiement
  // et un vrai appareil — un double-clic (ou un clic pendant que la requête
  // précédente est encore en cours) ne doit jamais créer deux réservations.
  document.querySelectorAll('#nr-submit-attente, #nr-submit-confirme').forEach(b => b.disabled = true);
  try{
    const r = await fetch(API('admin-reservations'), {method:'POST', headers:authHeaders(), body:JSON.stringify(body)});
    const d = await r.json();
    if(!r.ok){
      if(d.duplicate){
        confirmAction(d.error, () => { body.force = true; submitReservation(body, submitBtn, errEl); }, {danger:true, yesLabel:'Créer quand même'});
        return;
      }
      throw new Error(d.error||'Erreur');
    }
    if(d.reservation){
      RESERVATIONS_CACHE.unshift(d.reservation);
    }
    setReservationsView('liste');
    if(d.en_attente){
      if(d.lien_envoye) showToast(`Réservation ${d.ref} créée — lien de paiement envoyé au client par ${lienPaiementCanalTxt(d)}`, 'success');
      else showToast(`Réservation ${d.ref} créée, mais le lien de paiement n'a pas pu partir (${d.lien_erreur || 'erreur'}) — renvoie-le depuis la fiche`, 'error');
    } else {
      showToast(`Réservation ${d.ref} créée et confirmée`, 'success');
    }
  }catch(e){
    errEl.textContent = e.message; errEl.style.display = 'block';
  }finally{
    document.querySelectorAll('#nr-submit-attente, #nr-submit-confirme').forEach(b => b.disabled = false);
  }
}
function cancelReservation(id){
  confirmAction('Annuler cette réservation ? Cette action libère le stock associé et annule ses missions non terminées.', async () => {
    const res = RESERVATIONS_CACHE.find(r => r.id===id);
    const prev = res?.statut;
    if(res){ res.statut = 'annulee'; renderReservations(); }
    try{
      const r = await fetch(API('admin-reservations'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'update', id, statut:'annulee'})});
      if(!r.ok) throw new Error((await r.json()).error||'Erreur');
      loadAlerts();
      showToast('Réservation annulée', 'success');
    }catch(e){
      if(res){ res.statut = prev; renderReservations(); }
      showToast(e.message, 'error');
    }
  }, {danger:true, yesLabel:'Annuler la réservation'});
}
// Renvoyer le lien de paiement Stripe (email perdu, SMS pas parti, lien
// expiré après 24h) — recrée une session à chaque fois côté serveur, voir
// admin-reservations.js. Même canal que l'envoi initial : SMS si la
// réservation a un téléphone, email sinon.
function renvoyerLienPaiement(id, parSms){
  // parSms ne sert plus qu'à formuler la question de confirmation avant
  // l'envoi (le client a-t-il un téléphone ?) — le message de succès, lui,
  // reflète les canaux réellement partis (SMS et email dès que les deux
  // coordonnées sont disponibles, voir _lib/paymentLink.js), pas une
  // simple devinette.
  confirmAction(`Renvoyer le lien de paiement au client par ${parSms?'SMS':'email'} ?`, async () => {
    try{
      const r = await fetch(API('admin-reservations'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'renvoyer_lien_paiement', id})});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      const canalTxt = {sms:'SMS', email:'email', 'sms+email':'SMS et email'}[d.canal] || (parSms?'SMS':'email');
      showToast(`Lien de paiement renvoyé par ${canalTxt}`, 'success');
    }catch(e){ showToast(e.message, 'error'); }
  }, {yesLabel:'Renvoyer'});
}
// Validation administrative de l'attribution d'un appareil (Module 6, Partie 6).
// Pas de confirmation ici : simple contrôle administratif qui ne change rien
// d'autre — une fenêtre qui l'admettrait elle-même dans son propre texte
// n'apporte aucune sécurité, juste un clic en plus (audit UX du 2026-07-27).
async function validerAppareilsReservation(id){
  try{
    const r = await fetch(API('admin-reservations'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'valider_appareils', id})});
    if(!r.ok) throw new Error((await r.json()).error||'Erreur');
    const res = RESERVATIONS_CACHE.find(r => r.id===id);
    if(res) res.appareils_en_attente_validation = false;
    renderReservations();
    showToast('Appareil validé', 'success');
  }catch(e){ showToast(e.message, 'error'); }
}
// Réaffectation manuelle d'un appareil précis (Module 6, Partie 9) — reprend
// le même parcours que "Changer le climatiseur" côté Livraisons (liste
// déroulante des appareils dispo + numéro actuellement affecté + proposition
// d'échange en cas de conflit) au lieu de demander un numéro à taper à
// l'aveugle sans aucun repère (audit organisation du 2026-07-27).
async function reaffecterAppareilReservation(id){
  const res = RESERVATIONS_CACHE.find(x => x.id === id);
  if(!res) return;
  closeModal();
  let appareilsDispo = [];
  try{
    const r = await fetch(API('admin-stock'), {method:'POST', headers:authHeaders(), body:'{}'});
    const d = await r.json();
    appareilsDispo = (d.appareils||[]).filter(a => a.statut==='disponible' && !a.en_location);
  }catch(e){}
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'modal-overlay-el';
  const currentNumeros = (res.appareil_numeros||[]).join(', ') || '—';
  const appareilOptions = appareilsDispo.map(a =>
    `<option value="${a.numero}">n°${a.numero}${a.reference?' · '+escHtml(a.reference):''}</option>`
  ).join('');
  overlay.innerHTML = `
    <div class="modal-box">
      <h2 style="margin-bottom:4px">🔄 Réaffecter l'appareil</h2>
      <p class="row-meta" style="margin-bottom:14px">Actuellement n°${escHtml(currentNumeros)} — ${escHtml((res.prenom||'')+' '+(res.nom||''))}</p>
      <label for="ra-appareil">Nouveau climatiseur (disponible en stock)</label>
      <select id="ra-appareil" ${appareilOptions?'':'disabled'}>${appareilOptions || '<option value="">Aucun climatiseur disponible</option>'}</select>
      <div class="modal-actions" style="margin-top:18px">
        <button class="btn btn-grey">Annuler</button>
        <button class="btn btn-blue" ${appareilOptions?'':'disabled'}>Changer</button>
      </div>
      <div class="err" id="ra-err"></div>
    </div>`;
  document.body.appendChild(overlay);
  const [cancelBtn, okBtn] = overlay.querySelectorAll('.modal-actions .btn');
  cancelBtn.onclick = closeModal;
  async function submitReassign(numero, swap){
    const r = await fetch(API('admin-stock'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'reassign', reservation_id:id, appareil_numero:numero, swap:swap||undefined})});
    const d = await r.json();
    if(!r.ok){ const err = new Error(d.error||'Erreur'); err.conflit = d.conflit; throw err; }
    return d;
  }
  okBtn.onclick = async () => {
    const errEl = document.getElementById('ra-err');
    errEl.style.display = 'none';
    const numero = parseInt(document.getElementById('ra-appareil').value);
    if(!numero){ errEl.textContent = 'Choisis un climatiseur.'; errEl.style.display = 'block'; return; }
    okBtn.disabled = true;
    try{
      await submitReassign(numero, false);
      closeModal();
      loadReservations();
      showToast(`Climatiseur n°${numero} affecté`, 'success');
    }catch(e){
      if(e.conflit){
        closeModal();
        confirmAction(
          `Le climatiseur n°${numero} est actuellement affecté à ${e.conflit.client||'une autre réservation'} (${e.conflit.ref||'sans réf.'}). Veux-tu échanger les deux climatiseurs ?`,
          async () => {
            try{
              await submitReassign(numero, true);
              loadReservations();
              showToast(`Climatiseurs échangés — n°${numero} affecté`, 'success');
            }catch(e2){ showToast(e2.message, 'error'); }
          },
          { yesLabel: 'Échanger', onCancel: () => reaffecterAppareilReservation(id) }
        );
        return;
      }
      okBtn.disabled = false;
      errEl.textContent = e.message; errEl.style.display = 'block';
    }
  };
}
// Remboursement direct (Module 7, Partie 21) — appelle vraiment Stripe,
// avec confirmation et raison obligatoires. Le statut "remboursée" se met à
// jour tout seul juste après (même mécanisme que si le remboursement avait
// été fait à la main dans Stripe), pas besoin de recharger manuellement ici.
function rembourserReservation(id){
  const r = RESERVATIONS_CACHE.find(x => x.id === id);
  if(!r) return;
  closeModal();
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'modal-overlay-el';
  overlay.innerHTML = `
    <div class="modal-box" style="max-width:400px">
      <h2 style="margin-bottom:6px">${IC_CARD} Rembourser</h2>
      <p class="sub" style="margin-bottom:16px">L'argent repart vraiment vers le client via Stripe — vérifie le montant avant de valider.</p>
      <label for="remb-montant">Montant à rembourser (€)</label>
      <input type="text" inputmode="decimal" id="remb-montant" value="${(r.prix_total_cents/100).toFixed(2)}"/>
      <label for="remb-raison" style="margin-top:14px">Raison (obligatoire)</label>
      <textarea id="remb-raison" rows="3" placeholder="Ex. climatiseur en panne, geste commercial…"></textarea>
      <div class="modal-actions" style="margin-top:14px">
        <button class="btn btn-grey">Annuler</button>
        <button class="btn btn-red">Rembourser</button>
      </div>
      <div class="err" id="remb-err"></div>
    </div>`;
  document.body.appendChild(overlay);
  const [cancelBtn, okBtn] = overlay.querySelectorAll('.modal-actions .btn');
  cancelBtn.onclick = closeModal;
  okBtn.onclick = async () => {
    const montant = parseFloat(document.getElementById('remb-montant').value.replace(',','.'));
    const raison = document.getElementById('remb-raison').value.trim();
    const errEl = document.getElementById('remb-err');
    errEl.style.display = 'none';
    if(!montant || montant <= 0){ errEl.textContent = 'Montant invalide'; errEl.style.display='block'; return; }
    if(!raison){ errEl.textContent = 'Indique la raison du remboursement'; errEl.style.display='block'; return; }
    okBtn.disabled = true;
    try{
      const resp = await fetch(API('admin-reservations'), {method:'POST', headers:authHeaders(), body:JSON.stringify({
        action:'rembourser', id, montant_cents: Math.round(montant*100), raison,
      })});
      const d = await resp.json();
      if(!resp.ok) throw new Error(d.error||'Erreur');
      closeModal();
      loadReservations();
      loadAlerts();
      showToast('Remboursement envoyé', 'success');
    }catch(e){
      okBtn.disabled = false;
      showToast(e.message, 'error');
    }
  };
}
// Crée l'offre manuellement pour une réservation précise (un client, un
// climatiseur en particulier) — sans attendre la détection automatique du
// cron (seuil de locations, milieu de séjour). Utile quand un client
// demande lui-même à garder son climatiseur, ou pour un cas particulier.
// L'offre est directement visible côté client (statut "proposee"), pas
// besoin de repasser par "Fixer un prix" ensuite.
// Sur une réservation à plusieurs climatiseurs, l'admin choisit lui-même
// lesquels proposer (un seul, plusieurs, ou tous) — jamais deviné
// automatiquement. On récupère d'abord la liste des climatiseurs de cette
// réservation (ceux qui n'ont pas déjà une offre), puis on affiche une
// case à cocher par unité.
async function proposerOffrePrivilegeManuelle(reservationId){
  let appareils;
  try{
    const r = await fetch(API('admin-offres-privilege'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'appareils_reservation', reservation_id: reservationId})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    appareils = d.appareils||[];
  }catch(e){ return showToast(e.message, 'error'); }
  if(!appareils.length) return showToast('Aucun climatiseur disponible pour une Offre Privilège sur cette réservation', 'error');

  closeModal();
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'modal-overlay-el';
  overlay.innerHTML = `
    <div class="modal-box" style="max-width:420px">
      <h2 style="margin-bottom:6px">${IC_STAR} Offre Privilège manuelle</h2>
      <p class="sub" style="margin-bottom:12px">Choisis le ou les climatiseurs concernés — chacun recevra sa propre offre, visible séparément dans l'espace client.</p>
      ${appareils.map(a => `
        <label style="display:flex;align-items:center;gap:8px;padding:6px 0">
          <input type="checkbox" class="op-appareil-check" value="${a.id}"/>
          <span>Climatiseur n°${a.numero ?? '—'}${a.reference?' — '+escHtml(a.reference):''}</span>
        </label>`).join('')}
      <label for="op-manuel-prix" style="margin-top:10px">Prix de vente par climatiseur (€)</label>
      <input type="text" inputmode="decimal" id="op-manuel-prix" value="${OFFRE_PRIVILEGE_PRIX_DEFAUT_EUROS}"/>
      <div class="modal-actions" style="margin-top:14px">
        <button class="btn btn-grey">Annuler</button>
        <button class="btn btn-blue">Proposer</button>
      </div>
      <div class="err" id="op-manuel-err"></div>
    </div>`;
  document.body.appendChild(overlay);
  const [cancelBtn, okBtn] = overlay.querySelectorAll('.modal-actions .btn');
  cancelBtn.onclick = closeModal;
  okBtn.onclick = async () => {
    const ids = [...overlay.querySelectorAll('.op-appareil-check:checked')].map(c => parseInt(c.value));
    const prix = parseFloat(document.getElementById('op-manuel-prix').value.replace(',','.'));
    const errEl = document.getElementById('op-manuel-err');
    errEl.style.display = 'none';
    if(!ids.length){ errEl.textContent = 'Choisis au moins un climatiseur'; errEl.style.display='block'; return; }
    if(!prix || prix<=0){ errEl.textContent = 'Prix invalide'; errEl.style.display='block'; return; }
    okBtn.disabled = true;
    try{
      const r = await fetch(API('admin-offres-privilege'), {method:'POST', headers:authHeaders(), body:JSON.stringify({
        action:'creer_manuelle', reservation_id: reservationId, appareil_ids: ids, prix_vente_cents: Math.round(prix*100),
      })});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      closeModal();
      showToast(ids.length>1 ? 'Offres Privilège proposées au client' : 'Offre Privilège proposée au client', 'success');
    }catch(e){
      okBtn.disabled = false;
      showToast(e.message, 'error');
    }
  };
}
function updateReservationStatut(id, statut, selectEl){
  if(!statut) return;
  confirmAction(
    `Passer cette réservation au statut "${RESA_LABEL[statut]||statut}" ?`,
    () => doUpdateReservationStatut(id, statut),
    { onCancel: () => { if(selectEl) selectEl.value = ''; } }
  );
}
async function doUpdateReservationStatut(id, statut){
  const res = RESERVATIONS_CACHE.find(r => r.id===id);
  const prev = res?.statut;
  if(res){ res.statut = statut; renderReservations(); }
  try{
    const r = await fetch(API('admin-reservations'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'update', id, statut})});
    if(!r.ok) throw new Error((await r.json()).error||'Erreur');
    loadAlerts();
    showToast('Statut mis à jour', 'success');
  }catch(e){
    if(res){ res.statut = prev; renderReservations(); }
    showToast(e.message, 'error');
  }
}
function deleteReservation(id, statut){
  const warn = (statut==='confirmee'||statut==='en_attente')
    ? " Cette réservation est encore active — la retirer de l'écran ne l'annule pas et ne libère pas le stock, elle disparaît juste de cette liste (et de l'onglet Livraisons)."
    : " Elle disparaît de cette liste (et de l'onglet Livraisons) — récupérable via \"Afficher les réservations supprimées\" en bas de page.";
  confirmAction(`Masquer cette réservation de l'écran ?${warn}`, async () => {
    try{
      const r = await fetch(API('admin-reservations'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'update', id, masquee:true})});
      if(!r.ok) throw new Error((await r.json()).error||'Erreur');
      const res = RESERVATIONS_CACHE.find(x => x.id===id);
      if(res) res.masquee = true;
      renderReservationsToolbar();
      showToast('Réservation masquée', 'success');
    }catch(e){ showToast(e.message, 'error'); }
  }, {danger:true, yesLabel:'Supprimer de l\'écran'});
}
async function restoreReservation(id){
  try{
    const r = await fetch(API('admin-reservations'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'update', id, masquee:false})});
    if(!r.ok) throw new Error((await r.json()).error||'Erreur');
    const res = RESERVATIONS_CACHE.find(x => x.id===id);
    if(res) res.masquee = false;
    renderReservationsToolbar();
    showToast('Réservation restaurée', 'success');
  }catch(e){ showToast(e.message, 'error'); }
}
// Sélection multiple sur la liste des réservations — même mécanique que
// Stock (toggleStockSelectMode/toggleStockItem plus haut), "Supprimer" ayant
// ici exactement le même sens que le bouton un par un (deleteReservation) :
// un masquage (masquee=true), jamais une suppression réelle en base — voir
// son commentaire pour le pourquoi (dossier encore actif, appareils liés…).
function toggleResaSelectMode(){
  RESA_SELECTION_MODE = !RESA_SELECTION_MODE;
  if(!RESA_SELECTION_MODE) RESA_SELECTION.clear();
  renderReservationsToolbar();
}
function toggleResaItem(id, checked){
  if(checked) RESA_SELECTION.add(id); else RESA_SELECTION.delete(id);
  document.getElementById('resa-card-'+id)?.classList.toggle('bulk-selected', checked);
  document.getElementById('resa-row-'+id)?.classList.toggle('bulk-selected', checked);
  const bar = document.getElementById('resa-select-bar');
  if(bar){
    const count = RESA_SELECTION.size;
    bar.classList.toggle('hidden', count===0);
    bar.querySelector('span').textContent = `${count} réservation${count>1?'s':''} sélectionnée${count>1?'s':''}`;
    const delBtn = bar.querySelector('button:last-child');
    if(delBtn) delBtn.innerHTML = `${IC_TRASH} Supprimer (${count})`;
  }
}
function cancelResaSelection(){ RESA_SELECTION.clear(); RESA_SELECTION_MODE = false; renderReservationsToolbar(); }
async function deleteSelectedReservations(){
  const ids = [...RESA_SELECTION];
  if(!ids.length) return;
  confirmAction(`Masquer ${ids.length} réservation${ids.length>1?'s':''} de l'écran ? Les réservations encore actives (en attente/confirmées) ne sont ni annulées ni remboursées — elles disparaissent juste de cette liste (et de l'onglet Livraisons), récupérables via "Afficher les réservations supprimées".`, async () => {
    const failedIds = [];
    for(const id of ids){
      try{
        const r = await fetch(API('admin-reservations'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'update', id, masquee:true})});
        if(!r.ok) failedIds.push(id);
        else {
          const res = RESERVATIONS_CACHE.find(x => x.id===id); if(res) res.masquee = true;
          RESA_SELECTION.delete(id); // succès : sort de la sélection, seuls les échecs y restent pour un nouvel essai
        }
      }catch(e){ failedIds.push(id); }
    }
    if(!failedIds.length) RESA_SELECTION_MODE = false; // tout est parti : on referme le mode sélection
    renderReservationsToolbar();
    if(failedIds.length) showToast(`Erreur sur ${failedIds.length} réservation${failedIds.length>1?'s':''} — le reste a bien été masqué.`, 'error');
    else showToast(`${ids.length} réservation${ids.length>1?'s':''} masquée${ids.length>1?'s':''}`, 'success');
  }, {danger:true, yesLabel:`Supprimer (${ids.length})`});
}

// ── LIVRAISONS ────────────────────────────────────────────────────────────────
// Historique complet (pas seulement les missions en cours) pour qu'un manager
// puisse retrouver n'importe quelle mission passée et revoir ses preuves.
let TRANSPORTEURS_CACHE = [];
let FACTURES_TRANSPORTEUR_CACHE = [];
let LIVRAISONS_CACHE = [];
let LIVRAISONS_FILTER = 'toutes';
let LIVRAISONS_SHOW_MASQUEES = false;
let LIVRAISONS_VIEW = 'liste';
// Vrai uniquement juste après un clic sur l'alerte "non assignées" du bandeau
// (voir goToUnassigned) — restreint la liste aux missions dues sous 72h pour
// coller exactement au chiffre compté par api/admin-alerts.js. Un clic manuel
// sur le bouton de filtre "Non assignées" repart à zéro et montre tout,
// comme avant (voir setLivraisonsFilter).
let LIVRAISONS_NON_ASSIGNEES_ALERT_ONLY = false;

async function loadLivraisons(silent){
  const zone = document.getElementById('tab-livraisons');
  if(!silent) zone.innerHTML = loading();
  AFFECT_STAGED = null; // données fraîches à chaque ouverture de l'onglet -> brouillon d'affectation repart de zéro
  try{
    const [lr, tr] = await Promise.all([
      fetch(API('admin-livraisons'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list'})}),
      fetch(API('admin-transporteurs'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list'})}),
    ]);
    const ld = await lr.json(); const td = await tr.json();
    if(!lr.ok) throw new Error(ld.error||'Erreur');
    TRANSPORTEURS_CACHE = td.transporteurs || [];
    LIVRAISONS_CACHE = ld.livraisons || [];
    renderLivraisonsToolbar();
    renderLivraisons();
  }catch(e){
    zone.innerHTML = '<p class="empty">Erreur de chargement.</p><button class="btn btn-blue btn-block" style="margin-top:10px" onclick="loadLivraisons()">↻ Réessayer</button>';
  }
}
function setLivraisonsView(view){ LIVRAISONS_VIEW = view; renderLivraisonsToolbar(); }

// Moyenne du temps passé sur place (arrivée → terminé), à partir des horodatages
// posés automatiquement pendant le parcours du livreur — aucune saisie manuelle.
// Sert à objectiver des hypothèses comme "20-30 min d'installation" avec de la
// vraie donnée plutôt qu'une estimation.
function avgDureeSurPlace(type){
  const vals = LIVRAISONS_CACHE
    .filter(m => m.type===type && m.statut==='fait' && m.duree_sur_place_min!=null)
    .map(m => m.duree_sur_place_min);
  if(!vals.length) return null;
  return Math.round(vals.reduce((s,v)=>s+v,0) / vals.length);
}
// Même moyenne, mais isolée pour un livreur précis — affichée à côté de la
// carte en temps réel pour donner du contexte pendant qu'on suit sa mission.
function avgDureeSurPlaceForTransporteur(transporteurId, type){
  const vals = LIVRAISONS_CACHE
    .filter(m => m.type===type && m.statut==='fait' && m.duree_sur_place_min!=null && m.transporteur?.id===transporteurId)
    .map(m => m.duree_sur_place_min);
  if(!vals.length) return null;
  return { avg: Math.round(vals.reduce((s,v)=>s+v,0) / vals.length), n: vals.length };
}
function renderLivraisonsToolbar(){
  const zone = document.getElementById('tab-livraisons');
  const visibles = LIVRAISONS_CACHE.filter(m => !m.masquee);
  const nonAssigneesCount = visibles.filter(m => m.statut==='a_faire' && !m.transporteur).length;
  const masqueesCount = LIVRAISONS_CACHE.filter(m => m.masquee).length;
  const filters = [
    {key:'toutes', label:'Actives'},
    {key:'a_venir', label:`${IC_CAL} À venir`},
    {key:'non_assignees', label:`${IC_WARN} Non assignées${nonAssigneesCount?' ('+nonAssigneesCount+')':''}`},
    {key:'en_retard', label:`${IC_SIREN} En retard`},
    {key:'en_cours', label:'En cours'},
    {key:'fait', label:'Terminées'},
    {key:'probleme', label:'Problèmes'},
    {key:'annule', label:'Annulées'},
  ];
  const avgLiv = avgDureeSurPlace('livraison');
  const avgRec = avgDureeSurPlace('recuperation');
  const today = todayParisStr();
  const EN_COURS_STATUTS = ['a_faire','acceptee','en_route','arrivee','probleme'];
  const missionsAujourdhui = visibles.filter(m => m.date_prevue===today && EN_COURS_STATUTS.includes(m.statut)).length;
  // Mêmes statuts que le filtre "En retard" ci-dessous et que l'alerte du
  // bandeau (api/admin-alerts.js) — sinon cette pastille afficherait un
  // chiffre que l'onglet "En retard" ne retrouve pas une fois cliqué.
  const missionsEnRetard = visibles.filter(m => m.date_prevue<today && ['a_faire','acceptee'].includes(m.statut)).length;
  // 2 colonnes sur mobile (voir .liv-stats-row) : forcées sur une seule ligne,
  // ces 4 pastilles n'avaient pas la place d'écrire leur libellé en entier
  // ("Aujourd'hui" tronqué en "AUJOUR…") — repéré en agrandissant les
  // pastilles pour le chantier structurel (même trait. que .stat-tile).
  const statsHtml = (missionsAujourdhui||missionsEnRetard||avgLiv!=null||avgRec!=null) ? `
    <div class="liv-stats-row">
      <div class="liv-stat-pill"><div class="n">${missionsAujourdhui}</div><div class="l">Aujourd'hui</div></div>
      ${missionsEnRetard?`<div class="liv-stat-pill warn"><div class="n">${missionsEnRetard}</div><div class="l">En retard</div></div>`:''}
      ${avgLiv!=null?`<div class="liv-stat-pill"><div class="n">${avgLiv}<small> min</small></div><div class="l">Tps moy. liv.</div></div>`:''}
      ${avgRec!=null?`<div class="liv-stat-pill"><div class="n">${avgRec}<small> min</small></div><div class="l">Tps moy. récup.</div></div>`:''}
    </div>` : '';
  const simple = modeSimple();
  zone.innerHTML = `
    <div data-mode="simple" class="${simple ? '' : 'hidden'}">${missionsSimpleHtml(LIVRAISONS_CACHE)}</div>
    <div data-mode="complet" class="${simple ? 'hidden' : ''}">
    <button type="button" class="mc-mode" style="margin:0 0 12px auto" onclick="changerMode(true)">← Mode simple</button>
    ${statsHtml}
    <div class="liv-toolbar-top">
      <button class="btn btn-blue" style="flex:1;display:inline-flex;align-items:center;justify-content:center;gap:6px" onclick="openCreateMissionModal()">${IC_PLUS} Créer une mission</button>
      <button class="btn-resa-rapide" title="Ouvrir le formulaire de réservation — pour une commande prise par téléphone" onclick="RESERVATIONS_VIEW='creer';switchAdminTab('reservations')">${IC_PHONE} Résa rapide</button>
      <div class="periods" style="margin:0;flex:1 1 100%">
        <button class="${LIVRAISONS_VIEW==='liste'?'on':''}" style="display:inline-flex;align-items:center;justify-content:center;gap:5px;white-space:nowrap" onclick="setLivraisonsView('liste')">${IC_LIST} Liste</button>
        <button class="${LIVRAISONS_VIEW==='affectation'?'on':''}" style="display:inline-flex;align-items:center;justify-content:center;gap:5px;white-space:nowrap" onclick="setLivraisonsView('affectation')">${IC_BOARD} Affectation</button>
      </div>
    </div>
    <div id="liv-liste-view" class="${LIVRAISONS_VIEW!=='liste'?'hidden':''}">
      <div style="position:relative">
        <span style="position:absolute;left:13px;top:50%;transform:translateY(-50%);color:var(--grey-soft);display:flex;pointer-events:none" aria-hidden="true">${IC_SEARCH}</span>
        <input type="text" id="liv-search" placeholder="Client, adresse, référence…" style="padding-left:36px" oninput="renderLivraisonsDebounced()"/>
      </div>
      <div class="filter-scroll" style="margin:16px 0">
        ${filters.map(f => `<button class="${!LIVRAISONS_SHOW_MASQUEES && LIVRAISONS_FILTER===f.key?'on':''}" onclick="setLivraisonsFilter('${f.key}')">${f.label}</button>`).join('')}
      </div>
      ${LIVRAISONS_FILTER==='non_assignees'?(LIVRAISONS_NON_ASSIGNEES_ALERT_ONLY?`<div class="affect-hint">${IC_IDEA} Vue filtrée depuis l'alerte du bandeau : uniquement les missions non assignées dues sous 72h (ou déjà en retard) — exactement ce qui a été compté. <a href="#" onclick="event.preventDefault();setLivraisonsFilter('non_assignees')">Voir toutes les non assignées →</a></div>`:`<div class="affect-hint">${IC_IDEA} Les nouvelles missions sont assignées automatiquement selon la zone et la disponibilité du livreur (regroupées par code postal quand possible). Le badge rouge en haut ne compte que ce qui est dû sous 72h — cette liste montre tout, y compris ce qui peut attendre.</div>`):''}
      <div id="liv-list" class="table-toggle-zone"></div>
      ${masqueesCount ? `<button class="btn btn-grey btn-block" style="margin-top:14px" onclick="toggleLivraisonsMasquees()">${LIVRAISONS_SHOW_MASQUEES?'← Revenir aux missions':`🙈 Afficher les missions supprimées (${masqueesCount})`}</button>` : ''}
    </div>
    <div id="liv-affect-view" class="${LIVRAISONS_VIEW!=='affectation'?'hidden':''}">
      <div id="liv-affect-board"></div>
      <div class="affect-confirm-bar hidden" id="affect-confirm-bar">
        <span id="affect-confirm-count"></span>
        <button class="btn btn-grey" onclick="cancelAffectChanges()">Annuler</button>
        <button class="btn btn-blue" id="affect-confirm-btn" onclick="applyAffectChanges()">Mettre à jour</button>
      </div>
    </div>
    <div id="liv-recup-cal-view" class="${LIVRAISONS_VIEW!=='recup_calendrier'?'hidden':''}">
      <div id="liv-recup-cal-content"></div>
    </div>
    </div>`;
  if(LIVRAISONS_VIEW==='liste') renderLivraisons();
  else if(LIVRAISONS_VIEW==='affectation') renderAffectBoard();
  else renderRecupCalendrier();
}
// ── Créer une mission manuellement ─────────────────────────────────────────
// admin-livraisons.js avait déjà l'action 'create' (type/réservation/
// transporteur/date/créneau) mais aucune UI ne l'appelait — utile pour une
// mission hors cycle normal (changement d'appareil, mission ajoutée après
// coup, correction d'un oubli de dispatch).
const MISSION_TYPE_LABEL = { livraison: '📦 Livraison', recuperation: '🔄 Récupération', changement: '🔁 Remplacement', autre: '🧳 Mission libre' };
function toggleCreateMissionMode(value){
  const isAutre = value === '__autre__';
  document.getElementById('cm-existing-resa')?.classList.toggle('hidden', isAutre);
  document.getElementById('cm-autre')?.classList.toggle('hidden', !isAutre);
}
async function openCreateMissionModal(){
  closeModal();
  // Les deux appels sont indépendants (réservations, puis stock) — lancés en
  // même temps au lieu de l'un après l'autre, sinon l'ouverture de la fenêtre
  // attendait deux fois la durée nécessaire.
  const [resas, appareilsDispo] = await Promise.all([
    fetch(API('admin-reservations'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list'})})
      .then(r => r.json()).then(d => (d.reservations||[]).filter(res => res.statut==='confirmee' && !res.masquee)).catch(() => []),
    fetch(API('admin-stock'), {method:'POST', headers:authHeaders(), body:'{}'})
      .then(r => r.json()).then(d => (d.appareils||[]).filter(a => a.statut==='disponible' && !a.en_location)).catch(() => []),
  ]);
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'modal-overlay-el';
  const resaOptions = resas.map(res =>
    `<option value="${res.id}">${res.type_client==='entreprise'?'🏢 ':''}${escHtml((res.prenom||'')+' '+(res.nom||''))} · ${escHtml(res.adresse||'')} · ${frDate(res.date_debut)}</option>`
  ).join('');
  const appareilOptions = appareilsDispo.map(a =>
    `<option value="${a.id}">n°${a.numero}${a.reference?' · '+escHtml(a.reference):''}</option>`
  ).join('');
  const transpOptions = TRANSPORTEURS_CACHE.filter(t => t.actif && !isTestTransporteur(t))
    .map(t => `<option value="${t.id}">${escHtml(t.nom)}</option>`).join('');
  const today = todayParisStr();
  overlay.innerHTML = `
    <div class="modal-box" style="max-width:420px;max-height:85vh;overflow-y:auto">
      <h2 style="margin-bottom:14px">➕ Créer une mission</h2>
      <label for="cm-resa">Réservation</label>
      <select id="cm-resa" onchange="toggleCreateMissionMode(this.value)">
        ${resaOptions}
        <option value="__autre__">🧳 Mission libre (hors réservation)</option>
      </select>
      <!-- Raccourci "+ Nouveau client…" supprimé (demande d'Aly, 2026-08-17) :
           ce mini-formulaire dupliquait la création de réservation de l'onglet
           "Nouvelle réservation", mais sans son calcul automatique du prix
           (code postal, durée, express...) — le prix devait être tapé à la
           main ici, un vrai risque d'erreur. Un seul chemin maintenant :
           l'onglet "Nouvelle réservation", qui génère déjà les missions
           livraison/récupération automatiquement à la confirmation. -->
      <p class="sub" style="margin-top:6px;font-size:12px">Le client n'est pas dans la liste ? Crée d'abord sa réservation depuis l'onglet <strong>Réservations → Nouvelle réservation</strong> — les missions de livraison/récupération sont générées automatiquement.</p>
      <div id="cm-autre" class="hidden" style="margin-top:10px;padding:12px;background:var(--bg);border-radius:var(--r-sm)">
        <p class="sub" style="margin:0 0 10px">Pour une tâche qui ne concerne pas un client (ex. aller chercher du matériel livré par un fournisseur et le ramener au box). Pas de barème ici — tu fixes le tarif toi-même. Aucun champ n'est obligatoire ici : remplis juste ce que tu sais, tu pourras compléter plus tard.</p>
        <label for="cm-a-titre">Instructions (optionnel)</label>
        <input type="text" id="cm-a-titre" placeholder="Ex. Récupérer livraison fournisseur"/>
        <label for="cm-a-adresse" style="margin-top:8px">Adresse (optionnel)</label>
        <input type="text" id="cm-a-adresse" placeholder="Ex. adresse du fournisseur"/>
        <label for="cm-a-transp" style="margin-top:8px">Transporteur</label>
        <select id="cm-a-transp">
          <option value="">Non assigné</option>
          ${transpOptions}
        </select>
        <div class="inline-form" style="margin-top:8px">
          <div><label for="cm-a-date">Date</label><input type="date" id="cm-a-date" value="${today}"/></div>
          <div>${creneauSelectHtml('cm-a-creneau','Créneau')}</div>
        </div>
        <label for="cm-a-tarif" style="margin-top:8px">Tarif payé au transporteur (€)</label>
        <input type="number" id="cm-a-tarif" min="0" step="0.5" placeholder="0"/>
      </div>
      <div id="cm-existing-resa" class="hidden">
        <label for="cm-type">Type</label>
        <select id="cm-type">
          ${Object.entries(MISSION_TYPE_LABEL).map(([v,l]) => `<option value="${v}">${l}</option>`).join('')}
        </select>
        <label for="cm-transp" style="margin-top:12px">Transporteur (optionnel)</label>
        <select id="cm-transp">
          <option value="">Non assigné</option>
          ${transpOptions}
        </select>
        <div class="inline-form" style="margin-top:12px">
          <div><label for="cm-date">Date</label><input type="date" id="cm-date" value="${today}"/></div>
          <div>${creneauSelectHtml('cm-creneau','Créneau')}</div>
        </div>
        <label for="cm-appareil" style="margin-top:12px">Climatiseur (optionnel)</label>
        <select id="cm-appareil">
          <option value="">— Ne pas assigner —</option>
          ${appareilOptions}
        </select>
        <p class="sub" style="margin-top:4px">Pour un remplacement, choisis le nouveau climatiseur — l'ancien redevient automatiquement disponible au stock.</p>
      </div>
      <div class="modal-actions" style="margin-top:18px">
        <button class="btn btn-grey">Annuler</button>
        <button class="btn btn-blue">Créer</button>
      </div>
      <div class="err" id="cm-err"></div>
    </div>`;
  document.body.appendChild(overlay);
  // Sélection par défaut du menu (1re réservation confirmée s'il y en a,
  // sinon "Mission libre") — reflète l'état réel affiché par le <select>.
  toggleCreateMissionMode(document.getElementById('cm-resa')?.value || '__autre__');
  const [cancelBtn, okBtn] = overlay.querySelectorAll('.modal-actions .btn');
  cancelBtn.onclick = closeModal;
  okBtn.onclick = async () => {
    const errEl = document.getElementById('cm-err');
    errEl.style.display = 'none';
    okBtn.disabled = true;
    try{
      if(document.getElementById('cm-resa').value === '__autre__'){
        // Aucun champ obligatoire ici non plus — un tarif vide part à 0€,
        // à corriger plus tard depuis la liste si besoin.
        const titre = document.getElementById('cm-a-titre').value.trim();
        const tarif = document.getElementById('cm-a-tarif').value;
        const body = {
          action: 'create', type: 'autre', titre,
          adresse_libre: document.getElementById('cm-a-adresse').value.trim(),
          transporteur_id: document.getElementById('cm-a-transp').value || null,
          date_prevue: document.getElementById('cm-a-date').value,
          creneau: document.getElementById('cm-a-creneau').value.trim(),
          montant_du_cents: Math.round((parseFloat(tarif)||0)*100),
        };
        const r = await fetch(API('admin-livraisons'), {method:'POST', headers:authHeaders(), body:JSON.stringify(body)});
        const d = await r.json();
        if(!r.ok) throw new Error(d.error||'Erreur');
        closeModal();
        loadLivraisons();
        showToast('Mission créée', 'success');
        return;
      }
      const reservation_id = parseInt(document.getElementById('cm-resa').value);
      if(!reservation_id){ throw new Error('Aucune réservation sélectionnée'); }
      const body = {
        action: 'create',
        type: document.getElementById('cm-type').value,
        reservation_id,
        transporteur_id: document.getElementById('cm-transp').value || null,
        date_prevue: document.getElementById('cm-date').value,
        creneau: document.getElementById('cm-creneau').value.trim(),
        appareil_id: document.getElementById('cm-appareil').value || null,
      };
      const r = await fetch(API('admin-livraisons'), {method:'POST', headers:authHeaders(), body:JSON.stringify(body)});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      closeModal();
      loadLivraisons();
      loadStock(true);
      showToast('Mission créée', 'success');
    }catch(e){
      okBtn.disabled = false;
      errEl.textContent = e.message; errEl.style.display = 'block';
    }
  };
}
function setLivraisonsFilter(key){ LIVRAISONS_SHOW_MASQUEES = false; LIVRAISONS_FILTER = key; LIVRAISONS_NON_ASSIGNEES_ALERT_ONLY = false; renderLivraisonsToolbar(); renderLivraisons(); }
function toggleLivraisonsMasquees(){ LIVRAISONS_SHOW_MASQUEES = !LIVRAISONS_SHOW_MASQUEES; renderLivraisonsToolbar(); renderLivraisons(); }

function renderLivraisons(){
  const list = document.getElementById('liv-list');
  if(!list) return;
  const q = (document.getElementById('liv-search')?.value || '').trim().toLowerCase();

  let items = LIVRAISONS_CACHE.filter(m => LIVRAISONS_SHOW_MASQUEES ? m.masquee : !m.masquee);
  if(!LIVRAISONS_SHOW_MASQUEES){
    // "À venir" = actives dont la date prévue n'est pas encore arrivée —
    // isole les missions déjà acceptées à l'avance (voir date-gate côté
    // transporteur) de ce qui reste réellement à traiter aujourd'hui.
    if(LIVRAISONS_FILTER === 'a_venir') items = items.filter(m => m.date_prevue > todayParisStr() && !['fait','annule'].includes(m.statut));
    else if(LIVRAISONS_FILTER === 'non_assignees'){
      items = items.filter(m => m.statut==='a_faire' && !m.transporteur);
      // Venue du bandeau d'alerte : le compteur ne compte que ce qui est dû
      // sous 72h (voir api/admin-alerts.js) — sans ce filtre en plus ici, le
      // clic sur "3 non assignées" atterrirait sur une liste qui en montre
      // plus, et le chiffre du bandeau perdrait toute crédibilité.
      if(LIVRAISONS_NON_ASSIGNEES_ALERT_ONLY){
        const horizon = new Date(); horizon.setDate(horizon.getDate()+3);
        const horizonStr = horizon.toISOString().slice(0,10);
        items = items.filter(m => m.date_prevue <= horizonStr);
      }
    }
    // "En retard" : mêmes critères que l'alerte 🚨 du bandeau (api/admin-alerts.js)
    // — tous types de mission confondus (une livraison ou un remplacement en
    // retard est au moins aussi urgent qu'une récupération), statut pas
    // encore commencé/terminé, date prévue dépassée.
    else if(LIVRAISONS_FILTER === 'en_retard'){
      const todayStr = todayParisStr();
      items = items.filter(m => ['a_faire','acceptee'].includes(m.statut) && m.date_prevue < todayStr);
    }
    // "En cours" = réellement actif maintenant, pas juste accepté à
    // l'avance (voir "À venir" ci-dessus) ni "Nouvelle"/non démarrée
    // (a_faire) — même logique que côté transporteur (missionEstEnCours).
    else if(LIVRAISONS_FILTER === 'en_cours'){
      const todayStr = todayParisStr();
      items = items.filter(m => ['arrivee','en_route'].includes(m.statut) || (m.statut==='acceptee' && m.date_prevue<=todayStr));
    }
    else if(LIVRAISONS_FILTER === 'fait') items = items.filter(m => m.statut === 'fait');
    else if(LIVRAISONS_FILTER === 'probleme') items = items.filter(m => m.statut === 'probleme');
    else if(LIVRAISONS_FILTER === 'annule') items = items.filter(m => m.statut === 'annule');
    // "Actives" = tout ce qui attend encore quelque chose du transporteur ou
    // de l'admin — une fois "fait" ou "annule", une mission n'a plus rien à
    // demander, elle se range dans son propre filtre plutôt que de rester
    // mélangée à ce qui reste réellement à traiter.
    else if(LIVRAISONS_FILTER === 'toutes') items = items.filter(m => !['fait','annule'].includes(m.statut));
  }

  if(q){
    items = items.filter(m => {
      const res = m.reservation || {};
      const haystack = [res.ref, res.prenom, res.nom, res.adresse, m.titre, m.adresse_libre].filter(Boolean).join(' ').toLowerCase();
      return haystack.includes(q);
    });
  }

  // Urgence d'abord : la date prévue la plus ancienne (donc la plus en
  // retard) en tête, sur les filtres où ça compte vraiment pour Aly — ce
  // qu'il reste à traiter. Le tri par défaut de l'API (date la plus future
  // en premier) reste tel quel pour "À venir", "Terminées" et "Annulées" :
  // pour "Terminées"/"Annulées" c'est le plus récent d'abord qui est utile
  // (retrouver une mission qui vient de se terminer), et "À venir" n'a rien
  // d'urgent par définition. Le Calendrier a sa propre logique, pas concerné.
  const LIVRAISONS_URGENCY_FILTERS = ['toutes', 'non_assignees', 'en_retard', 'en_cours', 'probleme'];
  if(!LIVRAISONS_SHOW_MASQUEES && LIVRAISONS_URGENCY_FILTERS.includes(LIVRAISONS_FILTER)){
    items = [...items].sort((a,b) => (a.date_prevue||'').localeCompare(b.date_prevue||''));
  }

  if(!items.length){ list.innerHTML = '<p class="empty">🚚 Aucune mission ne correspond.</p>'; return; }

  const todayStr = todayParisStr();
  const tomorrowStr = _isoAddDays(todayStr, 1);

  // Groupement par date pour les vues opérationnelles
  const SHOW_GROUPS = !LIVRAISONS_SHOW_MASQUEES && ['toutes','a_venir','non_assignees','en_retard','en_cours'].includes(LIVRAISONS_FILTER);
  const byDate = {}; const dateOrder = [];
  if(SHOW_GROUPS){ items.forEach(m => { const d=m.date_prevue||'__'; if(!byDate[d]){byDate[d]=[];dateOrder.push(d);} byDate[d].push(m); }); }

  const renderCard = m => {
    const d = missionRowData(m);
    const { res, isAutre, displayName, displayAddr, mediaBtns, enRoute, nonAssignee, reassignLocked, montantLabel, montantEstime } = d;
    if(m.masquee){
      return `
        <div class="row-item" style="opacity:.6">
          <div class="row-top">
            <span class="row-title">${escHtml(displayName)}</span>
            <span class="chip ${m.statut}">${LIV_LABEL[m.statut]||m.statut}</span>
          </div>
          <div style="margin-bottom:6px">${missionTypeBadge(m.type)}</div>
          <div class="row-meta">${!isInternalRef(res.ref)?escHtml(res.ref)+' · ':''}${escHtml(displayAddr)}<br/>${frDate(m.date_prevue)} · ${escHtml(m.creneau||'')}</div>
          <div class="row-actions"><button class="btn btn-grey" onclick="restoreLivraison(${m.id})">Restaurer</button></div>
        </div>`;
    }
    // Détails secondaires fusionnés en une seule ligne grise (étage, ascenseur,
    // fenêtre, unité assignée, durées, confirmation client) — aucun n'a besoin
    // de sa propre ligne colorée, seuls les éléments qui appellent une action
    // (instructions d'accès, problème, vidange non confirmée) gardent un
    // traitement visuel distinct ci-dessous.
    const detailBits = [];
    // La récupération est programmée le lendemain de la fin de location
    // (jamais le jour même) — on garde toujours la vraie date de fin sous les
    // yeux à côté de la date de mission, pour ne jamais perdre le repère.
    if(m.type==='recuperation' && res.date_fin) detailBits.push(IC_CAL+' Location jusqu\'au '+frDate(res.date_fin));
    if(m.type==='recuperation' && res.date_recuperation_souhaitee) detailBits.push(IC_PIN+' Souhaité le '+frDate(res.date_recuperation_souhaitee)+(res.creneau_recuperation?' · '+escHtml(res.creneau_recuperation):''));
    if(res.etage) detailBits.push(IC_FLOOR+' Étage '+escHtml(res.etage));
    if(res.ascenseur && res.ascenseur!=='—') detailBits.push(IC_ELEVATOR+' Ascenseur : '+escHtml(res.ascenseur));
    if(res.fenetre) detailBits.push(IC_WINDOW+' '+escHtml(res.fenetre));
    if(m.appareil_numeros && m.appareil_numeros.length) detailBits.push(`${IC_TAG} n°${m.appareil_numeros.join(', ')}${(m.appareil_references&&m.appareil_references.length)?' · '+m.appareil_references.map(escHtml).join(', '):''}`);
    if(m.duree_trajet_min!=null) detailBits.push(IC_ROUTE+' '+m.duree_trajet_min+' min trajet');
    if(m.duree_sur_place_min!=null) detailBits.push(IC_CLOCK+' '+m.duree_sur_place_min+' min sur place');
    if(m.client_notifie_at) detailBits.push(IC_CHECK+' Client notifié '+frDateHeure(m.client_notifie_at));
    // Urgence : retard (rouge) > aujourd'hui (ambre) > à venir (neutre)
    const isTodayMission = m.date_prevue === todayStr;
    const urgencyBorder = (nonAssignee || d.isOverdueMission) ? 'border-left:3px solid var(--red)' : isTodayMission ? 'border-left:3px solid var(--amber)' : '';
    return `
      <div class="row-item" ${urgencyBorder?`style="${urgencyBorder}"`:''}>
        <div class="row-top" style="margin-bottom:4px">
          <span style="display:flex;gap:5px;align-items:center;flex-wrap:wrap">
            ${missionTypeBadge(m.type)}
            ${nonAssignee?`<span class="chip probleme">${IC_BELL} Non assignée</span>`:''}
            ${res.hors_zone?`<span class="chip probleme">${IC_WARN} Hors zone</span>`:''}
            ${(m.type==='livraison' && res.express)?`<span class="chip probleme">${IC_ZAP} Express</span>`:''}
          </span>
          <span class="chip ${m.statut}">${LIV_LABEL[m.statut]||m.statut}</span>
        </div>
        <div class="mission-datetime">
          ${escHtml(frDate(m.date_prevue))}${m.creneau?` <span class="creneau">${escHtml(m.creneau)}</span>`:''}
        </div>
        <div style="margin-bottom:3px"><span class="row-title">${escHtml(displayName)}</span></div>
        <div class="row-meta">${!isInternalRef(res.ref)?escHtml(res.ref)+' · ':''}${escHtml(displayAddr)}</div>
        ${detailBits.length?`<div class="mission-meta-grid">${detailBits.map(b=>`<div class="mission-meta-item">${b}</div>`).join('')}</div>`:''}
        ${res.instructions_acces?`<div class="instructions-block">${IC_PIN} ${escHtml(res.instructions_acces)}</div>`:''}
        ${m.statut==='probleme'?`<div class="row-meta" style="color:var(--red);font-weight:700;margin-top:6px">${IC_WARN} ${PROBLEME_LABEL[m.probleme_type]||escHtml(m.probleme_type||'')}${m.probleme_description?' — '+escHtml(m.probleme_description):''}</div>`:''}
        ${m.statut==='a_faire' && m.incident_id?`<div class="row-meta" style="color:var(--amber);font-weight:700;margin-top:6px">${IC_PHONE} A eu un incident — client peut-être de nouveau joignable</div>`:''}
        ${(['recuperation','changement'].includes(m.type) && m.statut==='fait' && !m.vidange_confirmee)?`<div class="row-meta" style="color:var(--amber)">${IC_WARN} Vidange non confirmée</div>`:''}
        <div class="row-actions">
          ${contactButtonsHtml(res.tel)}
          ${nonAssignee?`<div style="width:100%;font-size:11.5px;font-weight:800;text-transform:uppercase;letter-spacing:.04em;color:var(--red);margin-bottom:-2px">Assigner un transporteur →</div>`:''}
          ${missionTransporteurSelectHtml(m, d)}
          <div style="width:100%;background:var(--green-bg);color:var(--green);padding:8px 12px;border-radius:var(--r);font-weight:700;font-size:13px">${IC_EURO} Le transporteur gagne : ${euros(m.montant_transporteur_cents)}${montantLabel}${montantEstime?' <span style="font-weight:600;opacity:.75">(estimation)</span>':''}</div>
          ${enRoute?`<button class="btn btn-blue" onclick="openLiveMap(${m.transporteur.id}, '${escHtml(m.transporteur.nom.replace(/'/g,"\\'"))}', '${escHtml((res.adresse||'').replace(/'/g,"\\'"))}')">${IC_LIVE} Suivre en direct</button>`:''}
          ${m.statut==='probleme'?`<button class="btn btn-green" onclick="resolveProbleme(${m.id})">${IC_CHECK} Problème résolu</button>`:''}
          ${mediaBtns.length===0 && m.statut==='fait' ? '<span class="row-meta" style="align-self:center">Aucune preuve enregistrée</span>' : ''}
          ${missionMoreActionsHtml(m, d)}
        </div>
      </div>`;
  };

  const cardsHtml = (SHOW_GROUPS && dateOrder.length > 1) ? dateOrder.map(dateStr => {
      const missions = byDate[dateStr];
      const isOvd = dateStr !== '__' && dateStr < todayStr;
      const isToday = dateStr === todayStr;
      const isTomorrow = dateStr === tomorrowStr;
      const dateLabel = dateStr==='__' ? 'Sans date'
        : isToday ? `Aujourd'hui · ${frDateAvecJour(dateStr)}`
        : isTomorrow ? `Demain · ${frDateAvecJour(dateStr)}`
        : isOvd ? `En retard · ${frDateAvecJour(dateStr)}`
        : frDateAvecJour(dateStr);
      const hCls = isToday ? 'missions-date-header today' : isOvd ? 'missions-date-header overdue' : 'missions-date-header';
      return `<div class="${hCls}">${escHtml(dateLabel)} <span class="count">${missions.length} mission${missions.length>1?'s':''}</span></div>`
        + missions.map(renderCard).join('');
    }).join('') : items.map(renderCard).join('');
  list.innerHTML = `<div class="row-grid">${cardsHtml}</div>${livraisonsTableHtml(items)}`;
}
// ── Tableau (grand écran) — mêmes missions que les cartes ci-dessus, tri au
// clic sur l'en-tête ; regroupement visuel par date tant que l'ordre affiché
// reste par date (voir livraisonsTableHtml) — sans ça, la simple colonne
// Date ne suffisait pas à repérer d'un coup d'œil les missions d'un même
// jour au milieu d'une longue liste.
let LIV_SORT = {col:null, dir:1};
function sortLivraisonsTable(col){
  LIV_SORT = LIV_SORT.col===col ? {col, dir:LIV_SORT.dir*-1} : {col, dir:1};
  renderLivraisons();
}
const LIV_SORT_GETTERS = {
  type:         m => MISSION_TYPE_LABEL[m.type]||m.type||'',
  client:       m => missionRowData(m).displayName,
  adresse:      m => missionRowData(m).displayAddr,
  date:         m => m.date_prevue||'',
  transporteur: m => (m.transporteur?.nom)||'',
  statut:       m => LIV_LABEL[m.statut]||m.statut||'',
  montant:      m => m.montant_transporteur_cents||0,
};
function livraisonsTableHtml(items){
  let rows = items;
  const getter = LIV_SORT.col && LIV_SORT_GETTERS[LIV_SORT.col];
  if(getter){
    rows = [...items].sort((a,b) => {
      const va = getter(a), vb = getter(b);
      const cmp = typeof va==='number' ? va-vb : String(va).localeCompare(String(vb), 'fr');
      return cmp * LIV_SORT.dir;
    });
  }
  const cols = [
    {key:'type', label:'Type'}, {key:'client', label:'Client'}, {key:'adresse', label:'Adresse'},
    {key:'date', label:'Date'}, {key:'transporteur', label:'Transporteur'}, {key:'statut', label:'Statut'}, {key:'montant', label:'Montant'},
  ];
  const thHtml = c => `<th onclick="sortLivraisonsTable('${c.key}')" class="${LIV_SORT.col===c.key?'sorted':''}">${c.label}<span class="sort-arrow">${LIV_SORT.col===c.key?(LIV_SORT.dir===1?'▲':'▼'):'▲'}</span></th>`;

  // Séparateur par date — demandé par Aly : sur le tableau desktop, toutes les
  // missions se suivaient sans repère visuel, impossible de voir d'un coup
  // d'œil celles d'un même jour. Uniquement quand l'ordre affiché est déjà
  // par date (tri par défaut, ou tri explicite sur la colonne Date) — sur un
  // autre tri (client, statut...) les dates ne sont plus contiguës et un
  // en-tête de groupe induirait en erreur.
  const groupByDate = !LIV_SORT.col || LIV_SORT.col === 'date';
  let bodyHtml;
  if(groupByDate){
    const todayStr = todayParisStr();
    const tomorrowStr = _isoAddDays(todayStr, 1);
    // Même garde que SHOW_GROUPS (vue mobile, ligne ~4543) : une date passée
    // n'est un vrai "retard" que sur les filtres où les missions affichées
    // sont encore à traiter. Sur Terminées/Problèmes/Annulées, une mission
    // d'il y a 3 jours est simplement... d'il y a 3 jours, pas "en retard" —
    // sans cette garde, ce tableau desktop étiquetait ces dates passées en
    // rouge "En retard" même pour des missions déjà closes.
    const showOverdueLabel = ['toutes','a_venir','non_assignees','en_retard','en_cours'].includes(LIVRAISONS_FILTER);
    const byDate = {}; const dateOrder = [];
    rows.forEach(m => { const d = m.date_prevue || '__'; if(!byDate[d]){byDate[d]=[]; dateOrder.push(d);} byDate[d].push(m); });
    bodyHtml = dateOrder.map(dateStr => {
      const missions = byDate[dateStr];
      const isToday = dateStr === todayStr;
      const isTomorrow = dateStr === tomorrowStr;
      const isOvd = showOverdueLabel && dateStr !== '__' && dateStr < todayStr;
      const label = dateStr==='__' ? 'Sans date'
        : isToday ? `Aujourd'hui · ${frDateAvecJour(dateStr)}`
        : isTomorrow ? `Demain · ${frDateAvecJour(dateStr)}`
        : isOvd ? `En retard · ${frDateAvecJour(dateStr)}`
        : frDateAvecJour(dateStr);
      const cls = isToday ? 'date-group-row today' : isOvd ? 'date-group-row overdue' : 'date-group-row';
      const groupRow = `<tr class="${cls}"><td colspan="${cols.length+1}">${escHtml(label)} <span class="count">${missions.length} mission${missions.length>1?'s':''}</span></td></tr>`;
      return groupRow + missions.map(livraisonTableRowHtml).join('');
    }).join('');
  }else{
    bodyHtml = rows.map(livraisonTableRowHtml).join('');
  }

  return `
    <div class="admin-table-wrap"><table class="admin-table">
      <thead><tr>${cols.map(thHtml).join('')}<th>Actions</th></tr></thead>
      <tbody>${bodyHtml}</tbody>
    </table></div>`;
}
function livraisonTableRowHtml(m){
  const d = missionRowData(m);
  const { res, displayName, displayAddr } = d;
  if(m.masquee){
    return `<tr style="opacity:.6">
      <td>${missionTypeBadge(m.type)}</td>
      <td style="white-space:nowrap">${escHtml(displayName)}</td>
      <td class="ellipsis">${escHtml(displayAddr)}</td>
      <td style="white-space:nowrap">${frDateCourt(m.date_prevue)}</td>
      <td>—</td>
      <td><span class="chip ${m.statut}">${LIV_LABEL[m.statut]||m.statut}</span></td>
      <td class="num">—</td>
      <td><button class="btn btn-grey" onclick="restoreLivraison(${m.id})">Restaurer</button></td>
    </tr>`;
  }
  return `<tr>
    <td>${missionTypeBadge(m.type)}</td>
    <td style="white-space:nowrap">${escHtml(displayName)}${!isInternalRef(res.ref)?` <span class="resa-sub">${escHtml(res.ref)}</span>`:''}</td>
    <td class="ellipsis" title="${escHtml(displayAddr)}">${escHtml(displayAddr)}</td>
    <td style="white-space:nowrap;${d.isOverdueMission?'color:var(--red);font-weight:700':''}">${frDateCourt(m.date_prevue)}${m.creneau?` <span class="creneau">${escHtml(m.creneau)}</span>`:''}</td>
    <td>${missionTransporteurSelectHtml(m, d)}</td>
    <td>${d.nonAssignee?IC_BELL+' ':''}${res.hors_zone?IC_WARN+' ':''}${(m.type==='livraison' && res.express)?IC_ZAP+' ':''}<span class="chip ${m.statut}">${LIV_LABEL[m.statut]||m.statut}</span></td>
    <td class="num">${euros(m.montant_transporteur_cents)}${d.montantEstime?' <span style="font-weight:400;opacity:.6">(est.)</span>':''}</td>
    <td><div class="table-actions">
      ${contactButtonsHtml(res.tel)}
      ${d.enRoute?`<button class="btn btn-blue" onclick="openLiveMap(${m.transporteur.id}, '${escHtml(m.transporteur.nom.replace(/'/g,"\\'"))}', '${escHtml((res.adresse||'').replace(/'/g,"\\'"))}')" title="Suivre en direct">${IC_LIVE}</button>`:''}
      ${m.statut==='probleme'?`<button class="btn btn-green" onclick="resolveProbleme(${m.id})" title="Problème résolu">${IC_CHECK}</button>`:''}
      ${missionMoreActionsHtml(m, d, true)}
    </div></td>
  </tr>`;
}

// ── Calendrier des récupérations (Livraisons > 📅 Récupérations) ────────────
// Un calendrier dédié aux missions de type "récupération" (climatiseur repris
// chez le client en fin de location), une ligne par transporteur — pour voir
// d'un coup d'œil qui récupère quoi et quand, sans ouvrir chaque mission une
// à une dans la liste. Réutilise _isoAddDays/frDateShort déjà définis pour le
// calendrier Gantt de l'onglet Réservations (même fichier, mêmes helpers).
const RECUP_CAL_DAYS = 14; // 2 semaines visibles, un vrai planning plutôt qu'un seul jour
let RECUP_CAL_START = null; // ISO date — calculé au premier rendu (aujourd'hui), ajusté par la nav ◀ ▶
function shiftRecupCal(deltaDays){
  RECUP_CAL_START = _isoAddDays(RECUP_CAL_START, deltaDays);
  renderRecupCalendrier();
}
function resetRecupCal(){
  RECUP_CAL_START = null;
  renderRecupCalendrier();
}
// Pas de fiche détail séparée pour une mission dans cet onglet — la carte de
// la vue Liste EST le détail. Un clic sur un chip du calendrier bascule donc
// vers la Liste avec la recherche pré-remplie sur cette mission précise.
function openRecupFromCalendrier(missionId){
  const m = LIVRAISONS_CACHE.find(x => x.id === missionId);
  if(!m) return;
  LIVRAISONS_VIEW = 'liste';
  LIVRAISONS_FILTER = 'toutes';
  LIVRAISONS_SHOW_MASQUEES = false;
  renderLivraisonsToolbar();
  requestAnimationFrame(() => {
    const searchEl = document.getElementById('liv-search');
    if(!searchEl) return;
    const res = m.reservation || {};
    searchEl.value = (res.ref && !isInternalRef(res.ref)) ? res.ref : `${res.prenom||''} ${res.nom||''}`.trim();
    renderLivraisons();
    searchEl.scrollIntoView({block:'start', behavior:'smooth'});
  });
}
function renderRecupCalendrier(){
  const el = document.getElementById('liv-recup-cal-content');
  if(!el) return;
  const todayStr = todayParisStr();
  if(!RECUP_CAL_START) RECUP_CAL_START = todayStr;
  const windowEnd = _isoAddDays(RECUP_CAL_START, RECUP_CAL_DAYS-1);
  const DOW = ['D','L','M','M','J','V','S'];
  const dayMeta = Array.from({length:RECUP_CAL_DAYS}, (_,i) => {
    const d = _isoAddDays(RECUP_CAL_START, i);
    const dow = new Date(d+'T00:00:00Z').getUTCDay();
    return {d, dow, isToday: d===todayStr, isWeekend: dow===0||dow===6};
  });
  const dayClass = dm => dm.isToday ? 'recup-cal-today' : (dm.isWeekend ? 'recup-cal-weekend' : '');
  const headerCellsHtml = dayMeta.map((dm,i) => `
    <div class="recup-cal-head ${dayClass(dm)}" style="grid-row:1;grid-column:${i+2}"><span class="gantt-dow">${DOW[dm.dow]}</span><span class="gantt-dnum">${new Date(dm.d+'T00:00:00Z').getUTCDate()}</span></div>`).join('');

  const recups = LIVRAISONS_CACHE.filter(m => m.type==='recuperation' && !m.masquee && m.statut!=='annule' && m.date_prevue>=RECUP_CAL_START && m.date_prevue<=windowEnd);

  // Une ligne par transporteur, + une ligne "Non assigné" seulement si au
  // moins une récupération de la fenêtre affichée n'a personne — sinon elle
  // resterait vide en permanence et prendrait de la place pour rien.
  const transporteurs = [...TRANSPORTEURS_CACHE].sort((a,b) => (a.nom||'').localeCompare(b.nom||''));
  const rowsDef = transporteurs.map(t => ({ id: t.id, nom: t.nom }));
  if(recups.some(m => !m.transporteur)) rowsDef.push({ id: null, nom: 'Non assigné' });

  if(!rowsDef.length){
    el.innerHTML = '<p class="empty">📅 Aucun transporteur configuré.</p>';
    return;
  }

  const byRow = new Map();
  recups.forEach(m => {
    const key = m.transporteur ? m.transporteur.id : null;
    if(!byRow.has(key)) byRow.set(key, []);
    byRow.get(key).push(m);
  });

  const statutClass = m => {
    if(m.statut==='fait') return 'recup-chip-fait';
    if(m.statut==='probleme') return 'recup-chip-probleme';
    if(['acceptee','en_route','arrivee'].includes(m.statut)) return 'recup-chip-encours';
    return 'recup-chip-a_faire';
  };

  const rowsHtml = rowsDef.map((row, idx) => {
    const rowNum = idx+2;
    const labelHtml = `<div class="recup-cal-label${row.id==null?' out':''}" style="grid-row:${rowNum}">${escHtml(row.nom)}</div>`;
    const cellsHtml = dayMeta.map((dm, i) => {
      const items = (byRow.get(row.id)||[]).filter(m => m.date_prevue===dm.d);
      const chips = items.map(m => {
        const res = m.reservation || {};
        const nom = escHtml(((res.prenom||'')+' '+(res.nom||'')).trim() || '—');
        return `<button type="button" class="recup-chip ${statutClass(m)}" onclick="openRecupFromCalendrier(${m.id})" title="${nom}${m.creneau?' · '+escHtml(m.creneau):''}">
          <span class="recup-chip-name">${nom}</span>
          ${m.creneau?`<span class="recup-chip-sub">${escHtml(m.creneau)}</span>`:''}
        </button>`;
      }).join('');
      return `<div class="recup-cal-cell ${dayClass(dm)}" style="grid-row:${rowNum};grid-column:${i+2}">${chips}</div>`;
    }).join('');
    return labelHtml + cellsHtml;
  }).join('');

  el.innerHTML = `
    <div class="gantt-nav">
      <button class="btn btn-grey" style="padding:6px 12px" onclick="shiftRecupCal(-7)">◀</button>
      <span class="gantt-range">Du ${frDateShort(RECUP_CAL_START)} au ${frDateShort(windowEnd)}</span>
      <button class="btn btn-grey" style="padding:6px 12px" onclick="shiftRecupCal(7)">▶</button>
      ${RECUP_CAL_START!==todayStr?`<button class="btn btn-grey" style="padding:6px 12px" onclick="resetRecupCal()">Aujourd'hui</button>`:''}
    </div>
    ${!recups.length?'<p class="empty" style="margin-bottom:12px">📅 Aucune récupération prévue sur cette période.</p>':''}
    <div class="recup-cal-wrap">
      <div class="recup-cal-table" style="--recup-cal-days:${RECUP_CAL_DAYS}">
        <div class="recup-cal-corner">Transporteur</div>
        ${headerCellsHtml}
        ${rowsHtml}
      </div>
    </div>
    <div class="recup-cal-legend">
      <span><i class="gantt-dot" style="background:var(--amber)"></i>À faire</span>
      <span><i class="gantt-dot" style="background:var(--blue)"></i>En cours</span>
      <span><i class="gantt-dot" style="background:var(--green)"></i>Terminée</span>
      <span><i class="gantt-dot" style="background:var(--red)"></i>Problème</span>
    </div>`;
}

// ── Modifier une mission ────────────────────────────────────────────────────
// Pour une mission "autre" : titre/adresse/tarif/date/créneau lui appartiennent
// en propre. Pour une mission normale, seuls date/créneau sont à elle — le
// reste (nom, téléphone, adresse, étage...) vit sur la réservation liée, donc
// corrigé via une 2e requête (admin-reservations action 'update').
function openEditMissionModal(livraisonId){
  const m = LIVRAISONS_CACHE.find(x => x.id === livraisonId);
  if(!m) return;
  closeModal();
  const isAutre = m.type === 'autre';
  const res = m.reservation || {};
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'modal-overlay-el';
  overlay.innerHTML = `
    <div class="modal-box" style="max-width:420px;max-height:85vh;overflow-y:auto">
      <h2 style="margin-bottom:14px">${IC_EDIT} Modifier la mission</h2>
      ${isAutre ? `
        <label for="em-titre">Instructions</label>
        <input type="text" id="em-titre" value="${escHtml(m.titre||'')}"/>
        <label for="em-adresse" style="margin-top:8px">Adresse</label>
        <input type="text" id="em-adresse" value="${escHtml(m.adresse_libre||'')}"/>
        <label for="em-tarif" style="margin-top:8px">Tarif payé au transporteur (€)</label>
        <input type="number" id="em-tarif" min="0" step="0.5" value="${((m.montant_du_cents||0)/100)}"/>
      ` : `
        <label for="em-prenom">Prénom</label>
        <input type="text" id="em-prenom" value="${escHtml(res.prenom||'')}"/>
        <label for="em-nom" style="margin-top:8px">Nom</label>
        <input type="text" id="em-nom" value="${escHtml(res.nom||'')}"/>
        <label for="em-tel" style="margin-top:8px">Téléphone</label>
        <input type="tel" id="em-tel" value="${escHtml(res.tel||'')}"/>
        <label for="em-adresse-r" style="margin-top:8px">Adresse</label>
        <input type="text" id="em-adresse-r" value="${escHtml(res.adresse||'')}"/>
        <div class="inline-form" style="margin-top:8px">
          <div><label for="em-etage">Étage</label><input type="text" id="em-etage" value="${escHtml(res.etage||'')}"/></div>
          <div><label for="em-ascenseur">Ascenseur</label><input type="text" id="em-ascenseur" value="${escHtml(res.ascenseur||'')}"/></div>
        </div>
        <label for="em-instructions" style="margin-top:8px">Instructions d'accès</label>
        <input type="text" id="em-instructions" value="${escHtml(res.instructions_acces||'')}"/>
      `}
      <div class="inline-form" style="margin-top:8px">
        <div><label for="em-date">Date</label><input type="date" id="em-date" value="${m.date_prevue||''}"/></div>
        <div><label for="em-creneau">Créneau</label><input type="text" id="em-creneau" value="${escHtml(m.creneau||'')}" placeholder="8h–10h"/></div>
      </div>
      ${(m.type==='livraison' && res.express) ? `
        <div style="margin-top:12px;background:var(--amber-bg);color:var(--amber);border-radius:var(--r);padding:8px 12px;font-size:12.5px;font-weight:600">🚀 Livraison Express choisie par le client — +30€ pour le transporteur, calculé automatiquement.</div>
      ` : ''}
      <div class="modal-actions" style="margin-top:18px">
        <button class="btn btn-grey">Annuler</button>
        <button class="btn btn-blue">Enregistrer</button>
      </div>
      <div class="err" id="em-err"></div>
    </div>`;
  document.body.appendChild(overlay);
  const [cancelBtn, okBtn] = overlay.querySelectorAll('.modal-actions .btn');
  cancelBtn.onclick = closeModal;
  okBtn.onclick = async () => {
    const errEl = document.getElementById('em-err');
    errEl.style.display = 'none';
    okBtn.disabled = true;
    try{
      const missionPatch = {
        action: 'update', livraison_id: livraisonId,
        date_prevue: document.getElementById('em-date').value,
        creneau: document.getElementById('em-creneau').value.trim(),
      };
      if(isAutre){
        missionPatch.titre = document.getElementById('em-titre').value.trim();
        missionPatch.adresse_libre = document.getElementById('em-adresse').value.trim();
        missionPatch.montant_du_cents = Math.round((parseFloat(document.getElementById('em-tarif').value)||0)*100);
      }
      const r = await fetch(API('admin-livraisons'), {method:'POST', headers:authHeaders(), body:JSON.stringify(missionPatch)});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');

      if(!isAutre && res.id){
        const rr = await fetch(API('admin-reservations'), {method:'POST', headers:authHeaders(), body:JSON.stringify({
          action: 'update', id: res.id,
          prenom: document.getElementById('em-prenom').value.trim(),
          nom: document.getElementById('em-nom').value.trim(),
          tel: document.getElementById('em-tel').value.trim(),
          adresse: document.getElementById('em-adresse-r').value.trim(),
          etage: document.getElementById('em-etage').value.trim(),
          ascenseur: document.getElementById('em-ascenseur').value.trim(),
          instructions_acces: document.getElementById('em-instructions').value.trim(),
        })});
        const rd = await rr.json();
        if(!rr.ok) throw new Error(rd.error||'Erreur lors de la mise à jour du client');
      }

      closeModal();
      loadLivraisons();
      showToast('Mission mise à jour', 'success');
    }catch(e){
      okBtn.disabled = false;
      errEl.textContent = e.message; errEl.style.display = 'block';
    }
  };
}

// Changer le climatiseur d'une mission — l'admin choisit dans le stock
// disponible plutôt que de taper un numéro au hasard (reaffecterAppareilReservation
// existant, plus rapide mais à l'aveugle, reste accessible depuis Réservations).
// Réaffecte au niveau de la réservation (même mécanisme que admin-stock
// action 'reassign') — une réservation n'a en pratique qu'un seul appareil
// dans l'immense majorité des cas.
async function openChangeAppareilModal(livraisonId){
  const m = LIVRAISONS_CACHE.find(x => x.id === livraisonId);
  if(!m || !m.reservation || !m.reservation.id) return;
  closeModal();
  let appareilsDispo = [];
  try{
    const r = await fetch(API('admin-stock'), {method:'POST', headers:authHeaders(), body:'{}'});
    const d = await r.json();
    appareilsDispo = (d.appareils||[]).filter(a => a.statut==='disponible' && !a.en_location);
  }catch(e){}
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'modal-overlay-el';
  const currentNumeros = (m.appareil_numeros||[]).join(', ') || '—';
  const appareilOptions = appareilsDispo.map(a =>
    `<option value="${a.numero}">n°${a.numero}${a.reference?' · '+escHtml(a.reference):''}</option>`
  ).join('');
  overlay.innerHTML = `
    <div class="modal-box">
      <h2 style="margin-bottom:4px">🔄 Changer le climatiseur</h2>
      <p class="row-meta" style="margin-bottom:14px">Actuellement n°${escHtml(currentNumeros)} — ${escHtml((m.reservation.prenom||'')+' '+(m.reservation.nom||''))}</p>
      <label for="ca-appareil">Nouveau climatiseur (disponible en stock)</label>
      <select id="ca-appareil" ${appareilOptions?'':'disabled'}>${appareilOptions || '<option value="">Aucun climatiseur disponible</option>'}</select>
      <div class="modal-actions" style="margin-top:18px">
        <button class="btn btn-grey">Annuler</button>
        <button class="btn btn-blue" ${appareilOptions?'':'disabled'}>Changer</button>
      </div>
      <div class="err" id="ca-err"></div>
    </div>`;
  document.body.appendChild(overlay);
  const [cancelBtn, okBtn] = overlay.querySelectorAll('.modal-actions .btn');
  cancelBtn.onclick = closeModal;
  // Si l'appareil demandé est déjà retenu par une autre réservation, l'API
  // renvoie 409 + les infos du conflit au lieu de bloquer — on repropose
  // alors un échange (swap:true) après confirmation explicite, plutôt que
  // de forcer l'admin à repasser par la fiche de l'autre client.
  async function submitReassign(numero, swap){
    const r = await fetch(API('admin-stock'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'reassign', reservation_id:m.reservation.id, appareil_numero:numero, swap:swap||undefined})});
    const d = await r.json();
    if(!r.ok){ const err = new Error(d.error||'Erreur'); err.conflit = d.conflit; throw err; }
    return d;
  }
  okBtn.onclick = async () => {
    const errEl = document.getElementById('ca-err');
    errEl.style.display = 'none';
    const numero = parseInt(document.getElementById('ca-appareil').value);
    if(!numero){ errEl.textContent = 'Choisis un climatiseur.'; errEl.style.display = 'block'; return; }
    okBtn.disabled = true;
    try{
      await submitReassign(numero, false);
      closeModal();
      loadLivraisons();
      showToast(`Climatiseur n°${numero} affecté`, 'success');
    }catch(e){
      if(e.conflit){
        closeModal();
        confirmAction(
          `Le climatiseur n°${numero} est actuellement affecté à ${e.conflit.client||'une autre réservation'} (${e.conflit.ref||'sans réf.'}). Veux-tu échanger les deux climatiseurs ?`,
          async () => {
            try{
              await submitReassign(numero, true);
              loadLivraisons();
              showToast(`Climatiseurs échangés — n°${numero} affecté`, 'success');
            }catch(e2){ showToast(e2.message, 'error'); }
          },
          { yesLabel: 'Échanger', onCancel: () => openChangeAppareilModal(livraisonId) }
        );
        return;
      }
      okBtn.disabled = false;
      errEl.textContent = e.message; errEl.style.display = 'block';
    }
  };
}

// Clôture forcée (Module 9) : la mission a été faite sur le terrain mais le
// transporteur n'a pas (pu) la clôturer lui-même dans son appli — l'admin
// choisit qui l'a réellement faite et force le passage à "Terminée", avec le
// même calcul de paiement que si le transporteur avait validé normalement.
const ETAT_MATERIEL_LABEL_ADMIN = {
  parfait_etat: 'Parfait état', usure_normale: 'Usure normale',
  nettoyage_necessaire: 'Nettoyage nécessaire', maintenance_necessaire: 'Maintenance nécessaire',
  hors_service: 'Hors service',
};
function openForceCompleteModal(livraisonId){
  const m = LIVRAISONS_CACHE.find(x => x.id === livraisonId);
  if(!m) return;
  closeModal();
  const isRecuperation = m.type === 'recuperation';
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'modal-overlay-el';
  const transpOptions = TRANSPORTEURS_CACHE.map(t =>
    `<option value="${t.id}" ${m.transporteur&&m.transporteur.id===t.id?'selected':''}>${escHtml(t.nom)}</option>`
  ).join('');
  const etatOptions = Object.entries(ETAT_MATERIEL_LABEL_ADMIN).map(([k,l]) => `<option value="${k}">${l}</option>`).join('');
  overlay.innerHTML = `
    <div class="modal-box">
      <h2 style="margin-bottom:4px">✅ Forcer terminé</h2>
      <p class="row-meta" style="margin-bottom:14px">Mission déjà faite sur le terrain mais pas clôturée dans l'appli — choisis qui l'a faite, ça calcule son paiement normalement.</p>
      <label for="fc-transporteur">Transporteur qui a fait la mission</label>
      <select id="fc-transporteur" ${transpOptions?'':'disabled'}>${transpOptions || '<option value="">Aucun transporteur</option>'}</select>
      ${isRecuperation ? `
        <label for="fc-etat" style="margin-top:10px">État du climatiseur récupéré</label>
        <select id="fc-etat">${etatOptions}</select>
        <label for="fc-etat-commentaire" style="margin-top:10px">Commentaire (optionnel)</label>
        <input type="text" id="fc-etat-commentaire" placeholder="Ex. petite rayure côté droit"/>
      ` : ''}
      <div class="modal-actions" style="margin-top:18px">
        <button class="btn btn-grey">Annuler</button>
        <button class="btn btn-blue" ${transpOptions?'':'disabled'}>Forcer terminé</button>
      </div>
      <div class="err" id="fc-err"></div>
    </div>`;
  document.body.appendChild(overlay);
  const [cancelBtn, okBtn] = overlay.querySelectorAll('.modal-actions .btn');
  cancelBtn.onclick = closeModal;
  okBtn.onclick = async () => {
    const errEl = document.getElementById('fc-err');
    errEl.style.display = 'none';
    const transporteurId = parseInt(document.getElementById('fc-transporteur').value);
    if(!transporteurId){ errEl.textContent = 'Choisis un transporteur.'; errEl.style.display = 'block'; return; }
    const payload = {action:'force_complete', livraison_id:livraisonId, transporteur_id:transporteurId};
    if(isRecuperation){
      payload.etat_materiel = document.getElementById('fc-etat').value;
      payload.etat_materiel_commentaire = document.getElementById('fc-etat-commentaire').value.trim();
    }
    okBtn.disabled = true;
    try{
      const r = await fetch(API('admin-livraisons'), {method:'POST', headers:authHeaders(), body:JSON.stringify(payload)});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      closeModal();
      loadLivraisons();
      loadAlerts();
      showToast(`Mission clôturée — ${euros(d.montant_du_cents||0)} pour ${escHtml(TRANSPORTEURS_CACHE.find(t=>t.id===transporteurId)?.nom||'le transporteur')}`, 'success');
    }catch(e){
      okBtn.disabled = false;
      errEl.textContent = e.message; errEl.style.display = 'block';
    }
  };
}

// Prolongation manuelle depuis la carte mission (menu ⋯ › 📅 Prolonger).
// Conçue pour être utilisée en 20 secondes pendant un appel téléphonique :
// l'admin choisit la nouvelle date, le prix se calcule seul, et le client
// reçoit un SMS avec son lien de paiement Stripe sécurisé. Option "Déjà
// payé" si le règlement est immédiat (CB par téléphone, virement, espèces).
function openProlongFromMissionModal(livraisonId){
  const m = LIVRAISONS_CACHE.find(x => x.id === livraisonId);
  if(!m || !m.reservation){ return showToast('Mission introuvable', 'error'); }
  const res = m.reservation;
  // orig_id = réservation d'origine (pas une prolongation intermédiaire)
  const origId = res.reservation_origine_id || res.id;
  const dateFin = res.date_fin;
  const qte = res.quantite || 1;
  // date_debut peut être null sur des données migrées — sans garde, prDiffDays
  // renvoie NaN et le prix affiché serait "NaN €". On prend 0 (prix plein
  // calculé sur la durée totale) comme fallback conservateur.
  const origDays = res.date_debut ? prDiffDays(res.date_debut, dateFin) : 0;

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  // id 'modal-overlay-el' indispensable : c'est ce que closeModal() cherche
  // pour retirer la modale. Sans lui (bug corrigé ici), le clic sur
  // "Confirmer" réussissait bel et bien côté serveur (prolongation créée)
  // mais closeModal() ne trouvait rien à retirer — l'écran restait figé
  // avec tous les boutons grisés pour toujours (ils ne sont réactivés que
  // dans le bloc catch, jamais après un succès), exactement comme rapporté.
  overlay.id = 'modal-overlay-el';
  overlay.innerHTML = `
    <div class="modal-box">
      <h2 style="margin-bottom:4px">📅 Prolonger la location</h2>
      <div style="background:var(--blue-lt);border-radius:10px;padding:12px 14px;margin-bottom:14px">
        <p style="font-weight:700;margin:0">${escHtml((res.prenom||'')+' '+(res.nom||''))}</p>
        <p class="sub" style="margin:2px 0 0">Fin actuelle : ${frDate(dateFin)} · ${qte} clim${qte>1?'s':''}</p>
      </div>
      <label for="pm-newdate">Nouvelle date de fin *</label>
      <input type="date" id="pm-newdate" min="${prAddDay(dateFin)}" style="margin-bottom:6px"/>
      <p id="pm-price-note" class="sub" style="margin-bottom:6px;display:none;color:var(--blue)"></p>
      <label for="pm-prix">Prix de la prolongation (€)</label>
      <input type="number" id="pm-prix" min="0" step="0.5" placeholder="Calculé auto"/>
      <p class="sub" style="font-size:12px;margin-top:4px">Grille tarifaire automatique — modifiable si arrangement téléphonique différent.</p>
      <div class="modal-actions" style="margin-top:16px;flex-direction:column;gap:8px">
        <button class="btn btn-blue" id="pm-btn-sms">📱 Envoyer lien de paiement par SMS</button>
        <button class="btn btn-grey" id="pm-btn-confirme">✅ Confirmer (paiement déjà reçu)</button>
        <button class="btn btn-grey">Annuler</button>
      </div>
      <div class="err" id="pm-err"></div>
    </div>`;
  document.body.appendChild(overlay);

  const dateInput = overlay.querySelector('#pm-newdate');
  const prixInput = overlay.querySelector('#pm-prix');
  const priceNote = overlay.querySelector('#pm-price-note');
  const errEl     = overlay.querySelector('#pm-err');

  dateInput.oninput = () => {
    const nd = dateInput.value;
    if(!nd || nd <= dateFin){ priceNote.style.display='none'; return; }
    const ext = prDiffDays(dateFin, nd);
    const totalDays = origDays + ext;
    const price = (prCalcBase(totalDays) - prCalcBase(origDays)) * qte;
    prixInput.value = price;
    priceNote.textContent = `+ ${ext} jour${ext>1?'s':''} → ${price} €`;
    priceNote.style.display = 'block';
  };

  async function submitProlong(confirmer){
    errEl.style.display = 'none';
    const newDateFin = dateInput.value;
    if(!newDateFin || newDateFin <= dateFin){
      errEl.textContent = 'Choisis une date postérieure à la fin actuelle.';
      errEl.style.display = 'block'; return;
    }
    const prixCents = Math.round((parseFloat(prixInput.value)||0)*100);
    overlay.querySelectorAll('.btn').forEach(b => b.disabled = true);
    try{
      const r = await fetch(API('admin-reservations'), {method:'POST', headers:authHeaders(), body:JSON.stringify({
        action:'create_prolongation', orig_id:origId, new_date_fin:newDateFin,
        prix_total_cents:prixCents, confirmer,
      })});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      closeModal();
      if(d.reservation) RESERVATIONS_CACHE.unshift(d.reservation);
      if(confirmer){
        showToast(`✅ Prolongation confirmée — fin repoussée`, 'success');
      } else {
        const via = d.lien_sms_envoye ? 'SMS' : (d.lien_email_envoye ? 'email' : null);
        showToast(via ? `📱 Lien de paiement envoyé par ${via} à ${escHtml(res.prenom||'le client')}` : `Prolongation créée — lien à envoyer manuellement`, d.lien_envoye?'success':'warning');
      }
      loadLivraisons();
    }catch(e){
      overlay.querySelectorAll('.btn').forEach(b => b.disabled = false);
      errEl.textContent = e.message; errEl.style.display = 'block';
    }
  }

  const [smsBtn, confirmeBtn, cancelBtn] = overlay.querySelectorAll('.btn');
  smsBtn.onclick      = () => submitProlong(false);
  confirmeBtn.onclick = () => submitProlong(true);
  cancelBtn.onclick   = closeModal;
  overlay.addEventListener('click', e => { if(e.target===overlay) closeModal(); });
}

// ── Signature du contrat depuis l'admin (menu ⋯ › ✍️ Faire signer le
// contrat) ───────────────────────────────────────────────────────────────
// Pour les livraisons qu'Aly fait elle-même (pas de transporteur) : mêmes
// contrat + pavé de signature tactile que l'étape "Signature" du parcours
// livreur (transporteur/index.html), mais déclenchés à la demande depuis
// une carte mission plutôt qu'imposés par un parcours pas-à-pas. Contenu du
// contrat identique au PDF envoyé par email (buildContratContent,
// _lib/contratContent.js) — le client signe sur l'écran exactement ce qu'il
// recevra ensuite en pièce jointe.
let _admSigCtx = null, _admSigDrawing = false, _admSigHasStroke = false;

async function openSignatureModal(livraisonId){
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'modal-overlay-el';
  overlay.innerHTML = `
    <div class="modal-box">
      <h2 style="margin-bottom:10px">✍️ Faire signer le contrat</h2>
      <div id="adm-sig-contrat" style="max-height:260px;overflow-y:auto;-webkit-overflow-scrolling:touch;background:#fff;border:1px solid var(--rule);border-radius:12px;padding:12px 14px;margin-bottom:10px;font-size:12.5px;line-height:1.5">
        <p class="sub">Chargement du contrat…</p>
      </div>
      <div id="adm-sig-wrap" style="position:relative;margin:10px 0;background:#fff;border:2px solid var(--blue);border-radius:12px;overflow:hidden;touch-action:none">
        <canvas id="adm-sig-canvas" style="display:block;width:100%;height:190px"></canvas>
        <span id="adm-sig-hint" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:14px;color:#bbb;pointer-events:none">← Signer ici →</span>
      </div>
      <div class="modal-actions" style="margin-top:0;flex-direction:column;gap:8px">
        <div style="display:flex;gap:8px">
          <button class="btn btn-grey" style="flex:1" onclick="clearAdmSigPad()">🗑 Effacer</button>
          <button class="btn btn-blue" style="flex:1" id="adm-sig-submit-btn" disabled onclick="submitAdmClientSig(${livraisonId})">✅ Valider</button>
        </div>
        <button class="btn btn-grey" onclick="closeModal()">Annuler</button>
      </div>
      <div class="err" id="adm-sig-err"></div>
    </div>`;
  document.body.appendChild(overlay);
  overlay.addEventListener('click', e => { if(e.target===overlay) closeModal(); });
  setTimeout(initAdmSigCanvas, 60);

  try{
    const r = await fetch(API('admin-livraisons'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'contrat_texte', livraison_id:livraisonId})});
    const d = await r.json();
    const box = document.getElementById('adm-sig-contrat');
    if(!box) return; // modale déjà refermée entre-temps
    if(!r.ok) throw new Error(d.error||'Erreur');
    box.innerHTML = `
      <p style="font-weight:700;font-size:13.5px;margin-bottom:6px">Contrat de location — Dossier ${escHtml(d.ref||'')}</p>
      ${d.recap.map(row => `<p style="margin:2px 0"><strong>${escHtml(row.label)} :</strong> ${escHtml(row.value)}</p>`).join('')}
      ${d.articles.map(a => `<p style="font-weight:700;margin-top:10px">Article ${a.num} — ${escHtml(a.titre)}</p><p style="white-space:pre-line;margin:4px 0 0">${escHtml(a.texte)}</p>`).join('')}`;
  }catch(e){
    const box = document.getElementById('adm-sig-contrat');
    if(box) box.innerHTML = `<p class="sub" style="color:var(--red)">⚠️ ${escHtml(e.message)}</p>`;
  }
}

// Canvas tactile — même logique que initSigCanvas/clearSigPad/submitClientSig
// dans transporteur/index.html (fichier séparé, donc dupliqué ici plutôt que
// partagé ; le contenu du CONTRAT, lui, l'est bel et bien côté serveur).
function initAdmSigCanvas(){
  const canvas = document.getElementById('adm-sig-canvas');
  if(!canvas) return;
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  canvas.width  = Math.round(rect.width  * dpr);
  canvas.height = Math.round(rect.height * dpr);
  _admSigCtx = canvas.getContext('2d');
  _admSigCtx.scale(dpr, dpr);
  _admSigCtx.strokeStyle = '#0E1726';
  _admSigCtx.lineWidth   = 2.5;
  _admSigCtx.lineCap     = 'round';
  _admSigCtx.lineJoin    = 'round';
  _admSigDrawing = false; _admSigHasStroke = false;

  function xyFrom(e){
    const r = canvas.getBoundingClientRect();
    const src = e.touches ? e.touches[0] : e;
    return {x: src.clientX - r.left, y: src.clientY - r.top};
  }
  function start(e){ e.preventDefault(); _admSigDrawing = true; const {x,y} = xyFrom(e); _admSigCtx.beginPath(); _admSigCtx.moveTo(x,y); }
  function move(e){
    e.preventDefault();
    if(!_admSigDrawing) return;
    const {x,y} = xyFrom(e);
    _admSigCtx.lineTo(x,y); _admSigCtx.stroke();
    if(!_admSigHasStroke){
      _admSigHasStroke = true;
      const hint = document.getElementById('adm-sig-hint');
      if(hint) hint.style.display = 'none';
      const btn = document.getElementById('adm-sig-submit-btn');
      if(btn) btn.disabled = false;
    }
  }
  function stop(){ _admSigDrawing = false; }

  canvas.addEventListener('mousedown',  start);
  canvas.addEventListener('mousemove',  move);
  canvas.addEventListener('mouseup',    stop);
  canvas.addEventListener('mouseleave', stop);
  canvas.addEventListener('touchstart', start, {passive:false});
  canvas.addEventListener('touchmove',  move,  {passive:false});
  canvas.addEventListener('touchend',   stop);
}

function clearAdmSigPad(){
  if(!_admSigCtx) return;
  const canvas = document.getElementById('adm-sig-canvas');
  if(!canvas) return;
  _admSigCtx.clearRect(0, 0, canvas.width, canvas.height);
  _admSigHasStroke = false;
  const hint = document.getElementById('adm-sig-hint');
  if(hint) hint.style.display = '';
  const btn = document.getElementById('adm-sig-submit-btn');
  if(btn) btn.disabled = true;
}

async function submitAdmClientSig(livraisonId){
  const canvas = document.getElementById('adm-sig-canvas');
  if(!canvas || !_admSigHasStroke) return;
  const btn   = document.getElementById('adm-sig-submit-btn');
  const errEl = document.getElementById('adm-sig-err');
  if(errEl) errEl.style.display = 'none';
  if(btn) btn.disabled = true;
  try{
    const signature = canvas.toDataURL('image/png');
    const r = await fetch(API('admin-livraisons'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'sauvegarder_signature', livraison_id:livraisonId, signature})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    closeModal();
    showToast('✅ Contrat signé', 'success');
    const m = LIVRAISONS_CACHE.find(x => x.id === livraisonId);
    if(m) m.signature_client_ok = true;
    loadLivraisons();
  }catch(e){
    if(btn) btn.disabled = false;
    if(errEl){ errEl.textContent = e.message; errEl.style.display = 'block'; }
  }
}

// Fixe manuellement le montant payé au transporteur pour cette mission
// précise (ex. mission hors zone à 95€ au lieu du barème standard de la
// ville) — empêche le recalcul automatique au passage à "fait" côté
// transporteur (voir montant_manuel, api/transporteur-action.js).
function fixerTarifTransporteur(livraisonId, currentCents){
  promptAction({
    title: '💰 Tarif transporteur pour cette mission',
    label: 'Montant payé au transporteur (€) — remplace le barème standard',
    value: currentCents ? String(currentCents/100) : '',
    placeholder: 'Ex. 95', type: 'number',
  }, async (val) => {
    const cents = Math.round((parseFloat(val)||0)*100);
    if(!cents) return showToast('Montant invalide', 'error');
    try{
      const r = await fetch(API('admin-livraisons'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'update', livraison_id:livraisonId, montant_du_cents:cents})});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      loadLivraisons();
      showToast(`Tarif transporteur fixé à ${euros(cents)}`, 'success');
    }catch(e){ showToast(e.message, 'error'); }
  });
}

async function assignTransporteur(livraisonId, transporteurId, selectEl){
  // Verrou anti-double-clic : bloque le select le temps de la requête pour
  // éviter deux assignations qui se chevauchent sur la même mission.
  if(selectEl) selectEl.disabled = true;
  try{
  const r = await fetch(API('admin-livraisons'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'assign', livraison_id:livraisonId, transporteur_id: transporteurId||null})});
  const d = await r.json().catch(()=>({}));
  if(!r.ok){ if(selectEl) selectEl.disabled = false; showToast(d.error || 'Erreur lors de l\'affectation', 'error'); return; }
  if(d.reset){
    showToast('Mission remise à "à faire" pour le nouveau livreur', 'success');
    loadLivraisons();
    return;
  }
  const m = LIVRAISONS_CACHE.find(x => x.id === livraisonId);
  if(m) m.transporteur = TRANSPORTEURS_CACHE.find(t => t.id == transporteurId) || null;
  // Rafraîchit le badge "non assignées" et le filtre courant (sinon la mission
  // qu'on vient d'assigner reste affichée dans "⚠️ Non assignées" jusqu'au
  // prochain rechargement complet de l'onglet). On garde la recherche en cours
  // pour ne pas l'effacer sous les pieds de l'admin qui vient de l'écrire.
  const searchVal = document.getElementById('liv-search')?.value || '';
  renderLivraisonsToolbar();
  const searchEl = document.getElementById('liv-search');
  if(searchEl) searchEl.value = searchVal;
  renderLivraisons();
  // Le select d'assignation existe aussi sur l'écran Réservations
  // (agentLineHtml) — le réafficher là aussi s'il est visible, sinon
  // l'assignation qu'on vient de faire resterait affichée comme "Non
  // assigné" jusqu'au prochain chargement complet de l'onglet.
  if(document.getElementById('resa-list')) renderReservations();
  // Et sur le board "Aujourd'hui" de l'Accueil (boardRowHtml) — pas de
  // fonction de rendu isolée pour ce bloc, un rechargement complet du
  // dashboard est la façon dont cet onglet se rafraîchit déjà ailleurs
  // (voir TAB_AUTO_REFRESH.accueil).
  if(CURRENT_TAB === 'accueil') loadDashboard(CURRENT_DASHBOARD_PERIODE);
  loadAlerts();
  }catch(e){ if(selectEl) selectEl.disabled = false; showToast('Erreur réseau lors de l\'affectation', 'error'); }
}
function maskLivraison(livraisonId){
  confirmAction('Supprimer cette mission de l\'écran ? Ça ne touche ni son statut ni les données réelles — juste le fait qu\'elle s\'affiche ici. Récupérable via "Afficher les missions supprimées" en bas de page.', async () => {
    try{
      const r = await fetch(API('admin-livraisons'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'mask', livraison_id:livraisonId, masquee:true})});
      if(!r.ok) throw new Error((await r.json()).error||'Erreur');
      const m = LIVRAISONS_CACHE.find(x => x.id===livraisonId);
      if(m) m.masquee = true;
      renderLivraisonsToolbar();
      loadAlerts();
      showToast('Mission supprimée de l\'écran', 'success');
    }catch(e){ showToast(e.message, 'error'); }
  }, {danger:true, yesLabel:'Supprimer de l\'écran'});
}
async function restoreLivraison(livraisonId){
  try{
    const r = await fetch(API('admin-livraisons'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'mask', livraison_id:livraisonId, masquee:false})});
    if(!r.ok) throw new Error((await r.json()).error||'Erreur');
    const m = LIVRAISONS_CACHE.find(x => x.id===livraisonId);
    if(m) m.masquee = false;
    renderLivraisonsToolbar();
    loadAlerts();
    showToast('Mission restaurée', 'success');
  }catch(e){ showToast(e.message, 'error'); }
}
function resolveProbleme(livraisonId){
  confirmAction('Confirmer que le problème est réglé ? Le livreur pourra reprendre la mission (il repassera par l\'étape "arrivé").', async () => {
    try{
      const r = await fetch(API('admin-livraisons'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'resolve_probleme', livraison_id:livraisonId})});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      loadLivraisons();
      loadAlerts();
      showToast('Mission réactivée', 'success');
    }catch(e){ showToast(e.message, 'error'); }
  });
}
// Équivalent admin du bouton "⏪ Faire plus tard" côté transporteur — utile
// quand une mission a été acceptée par erreur (ou trop en avance pour être
// démarrée) et qu'on ne veut pas dépendre du téléphone du livreur pour la
// remettre en attente d'acceptation.
function remettreAFaire(livraisonId){
  confirmAction('Remettre cette mission en attente d\'acceptation ? Le livreur devra la ré-accepter avant de pouvoir la démarrer.', async () => {
    try{
      const r = await fetch(API('admin-livraisons'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'remettre_a_faire', livraison_id:livraisonId})});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      loadLivraisons();
      loadAlerts();
      showToast('Mission remise à faire', 'success');
    }catch(e){ showToast(e.message, 'error'); }
  });
}
// ── Affectation par glisser-déposer ───────────────────────────────────────
// Deux colonnes : missions du jour à affecter / transporteurs du jour avec
// leurs missions déjà affectées. Le glisser-déposer ne touche qu'un état
// local en brouillon (AFFECT_STAGED) — rien n'est écrit en base tant qu'Aly
// n'a pas cliqué "Mettre à jour", pour pouvoir se tromper sans risque pendant
// la manipulation. Réutilise l'action 'assign' déjà existante et déjà testée
// (gère la remise à "à faire" d'une mission en cours réaffectée, et les
// notifications push aux deux transporteurs concernés) plutôt que de créer un
// nouvel endpoint : "Mettre à jour" l'appelle une fois par mission modifiée.
let AFFECT_STAGED = null;   // livraison_id -> transporteur_id|null (état en cours d'édition)
let AFFECT_ORIGINAL = null; // livraison_id -> transporteur_id|null (état réel, pour savoir ce qui a changé)

function affectMissionsToday(){
  const todayStr = todayParisStr();
  return LIVRAISONS_CACHE.filter(m => !m.masquee && m.date_prevue===todayStr && ['a_faire','acceptee','en_route','arrivee','probleme'].includes(m.statut));
}
function initAffectStaged(){
  AFFECT_STAGED = {}; AFFECT_ORIGINAL = {};
  affectMissionsToday().forEach(m => {
    const tId = m.transporteur ? m.transporteur.id : null;
    AFFECT_STAGED[m.id] = tId; AFFECT_ORIGINAL[m.id] = tId;
  });
}
function affectDirtyIds(){
  return Object.keys(AFFECT_STAGED).filter(id => AFFECT_STAGED[id] !== AFFECT_ORIGINAL[id]);
}
function renderAffectBoard(){
  const zone = document.getElementById('liv-affect-board');
  if(!zone) return;
  if(!AFFECT_STAGED) initAffectStaged();
  const missions = affectMissionsToday();
  const byId = new Map(missions.map(m => [String(m.id), m]));
  const transporteurs = TRANSPORTEURS_CACHE.filter(t => t.actif && !isTestTransporteur(t));

  const sortIds = ids => ids.map(id => byId.get(id)).filter(Boolean)
    .sort((a,b) => (a.creneau||'').localeCompare(b.creneau||'') || a.id-b.id);
  const cardHtml = m => {
    const res = m.reservation || {};
    const isAutre = m.type === 'autre';
    const nom = isAutre ? (m.titre || 'Mission libre') : ((res.prenom||'')+' '+(res.nom||''));
    const adresse = isAutre ? (m.adresse_libre||'—') : (res.adresse||'—');
    const dirty = AFFECT_STAGED[m.id] !== AFFECT_ORIGINAL[m.id];
    return `
      <div class="affect-card ${dirty?'dirty':''}" data-id="${m.id}">
        <div class="affect-card-top"><span>${MISSION_TYPE_LABEL[m.type]||m.type}</span>${m.creneau?`<span class="affect-card-cren">${escHtml(m.creneau)}</span>`:''}</div>
        <div class="affect-card-name">${escHtml(nom)}</div>
        <div class="affect-card-addr">📍 ${escHtml(adresse)}</div>
      </div>`;
  };

  if(!missions.length){
    zone.innerHTML = '<p class="empty">🚚 Aucune mission active aujourd\'hui.</p>';
    updateAffectConfirmBar();
    return;
  }

  const unassignedIds = Object.keys(AFFECT_STAGED).filter(id => AFFECT_STAGED[id]==null);
  const unassignedHtml = sortIds(unassignedIds).map(cardHtml).join('') || '<p class="affect-empty-hint">Tout est affecté 👍</p>';

  const transpColHtml = transporteurs.map(t => {
    const idsForT = Object.keys(AFFECT_STAGED).filter(id => AFFECT_STAGED[id]===t.id);
    const cards = sortIds(idsForT).map(cardHtml).join('');
    return `
      <div class="affect-transp-zone" data-transp-id="${t.id}">
        <div class="affect-transp-head">${escHtml(t.nom)}<span class="affect-transp-count">${idsForT.length}</span></div>
        <div class="affect-transp-body">${cards || '<p class="affect-empty-hint">Glisse une mission ici</p>'}</div>
      </div>`;
  }).join('') || '<p class="empty">Aucun transporteur actif.</p>';

  zone.innerHTML = `
    <p class="affect-hint">🖐️ Glisse une mission d'une colonne à l'autre pour l'affecter. Rien n'est appliqué avant "Mettre à jour". Seules les missions d'aujourd'hui apparaissent ici — pour une autre date, utilise la Liste.</p>
    <div class="affect-cols">
      <div class="affect-col">
        <div class="affect-col-title">À affecter</div>
        <div class="affect-unassigned-zone">${unassignedHtml}</div>
      </div>
      <div class="affect-col">
        <div class="affect-col-title">Transporteurs</div>
        ${transpColHtml}
      </div>
    </div>`;
  updateAffectConfirmBar();
  bindAffectDrag();
}
function updateAffectConfirmBar(){
  const bar = document.getElementById('affect-confirm-bar');
  if(!bar || !AFFECT_STAGED) return;
  const n = affectDirtyIds().length;
  bar.classList.toggle('hidden', n===0);
  const countEl = document.getElementById('affect-confirm-count');
  if(countEl) countEl.textContent = `${n} changement${n>1?'s':''} en attente`;
}
function cancelAffectChanges(){
  initAffectStaged();
  renderAffectBoard();
}
async function applyAffectChanges(){
  const dirtyIds = affectDirtyIds();
  if(!dirtyIds.length) return;
  const btn = document.getElementById('affect-confirm-btn');
  if(btn){ btn.disabled = true; btn.textContent = 'Mise à jour…'; }
  let ok = 0, fail = 0;
  for(const id of dirtyIds){
    try{
      const r = await fetch(API('admin-livraisons'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'assign', livraison_id:Number(id), transporteur_id: AFFECT_STAGED[id]||null})});
      if(!r.ok) throw new Error();
      ok++;
    }catch(e){ fail++; }
  }
  showToast(fail ? `${ok} affectation${ok>1?'s':''} mise${ok>1?'s':''} à jour, ${fail} échec${fail>1?'s':''}` : `${ok} affectation${ok>1?'s':''} mise${ok>1?'s':''} à jour`, fail?'error':'success');
  await loadLivraisons();
  loadAlerts();
}

// Glisser-déposer tactile : le drag-and-drop natif HTML5 ne fonctionne pas au
// doigt sur mobile Safari/Chrome, donc geste codé à la main via Pointer Events
// (unifie souris/tactile/stylet). Une carte "flotte" (ghost) au-dessus du
// doigt pendant le geste ; la carte d'origine reste en place, estompée.
let AFFECT_DRAG = null;
function bindAffectDrag(){
  document.querySelectorAll('#liv-affect-board .affect-card').forEach(card => {
    card.addEventListener('pointerdown', onAffectDragStart);
  });
}
function onAffectDragStart(e){
  if(e.button != null && e.button !== 0) return;
  const card = e.currentTarget;
  const rect = card.getBoundingClientRect();
  AFFECT_DRAG = {
    id: card.dataset.id, startX: e.clientX, startY: e.clientY, moved: false,
    offsetX: e.clientX - rect.left, offsetY: e.clientY - rect.top, w: rect.width,
  };
  try{ card.setPointerCapture(e.pointerId); }catch(err){}
  card.addEventListener('pointermove', onAffectDragMove);
  card.addEventListener('pointerup', onAffectDragEnd);
  card.addEventListener('pointercancel', onAffectDragEnd);
}
function onAffectDragMove(e){
  if(!AFFECT_DRAG) return;
  const dx = e.clientX - AFFECT_DRAG.startX, dy = e.clientY - AFFECT_DRAG.startY;
  if(!AFFECT_DRAG.moved && Math.hypot(dx,dy) < 6) return;
  if(!AFFECT_DRAG.moved){
    AFFECT_DRAG.moved = true;
    const original = document.querySelector(`#liv-affect-board .affect-card[data-id="${AFFECT_DRAG.id}"]`);
    if(original){
      original.style.opacity = '.35';
      const ghost = original.cloneNode(true);
      ghost.classList.add('affect-ghost');
      ghost.style.width = AFFECT_DRAG.w+'px';
      document.body.appendChild(ghost);
      AFFECT_DRAG.ghost = ghost;
    }
  }
  if(AFFECT_DRAG.ghost){
    AFFECT_DRAG.ghost.style.left = (e.clientX - AFFECT_DRAG.offsetX)+'px';
    AFFECT_DRAG.ghost.style.top = (e.clientY - AFFECT_DRAG.offsetY)+'px';
  }
  document.querySelectorAll('.affect-drop-hover').forEach(z => z.classList.remove('affect-drop-hover'));
  const target = document.elementFromPoint(e.clientX, e.clientY);
  const zone = target && target.closest('.affect-transp-zone, .affect-unassigned-zone');
  if(zone) zone.classList.add('affect-drop-hover');
}
function onAffectDragEnd(e){
  if(!AFFECT_DRAG) return;
  const card = e.currentTarget;
  try{ card.releasePointerCapture(e.pointerId); }catch(err){}
  card.removeEventListener('pointermove', onAffectDragMove);
  card.removeEventListener('pointerup', onAffectDragEnd);
  card.removeEventListener('pointercancel', onAffectDragEnd);
  if(AFFECT_DRAG.ghost) AFFECT_DRAG.ghost.remove();
  document.querySelectorAll('.affect-drop-hover').forEach(z => z.classList.remove('affect-drop-hover'));

  if(AFFECT_DRAG.moved){
    const target = document.elementFromPoint(e.clientX, e.clientY);
    const transpZone = target && target.closest('.affect-transp-zone');
    const unassignedZone = target && target.closest('.affect-unassigned-zone');
    if(transpZone) AFFECT_STAGED[AFFECT_DRAG.id] = Number(transpZone.dataset.transpId);
    else if(unassignedZone) AFFECT_STAGED[AFFECT_DRAG.id] = null;
    renderAffectBoard();
  }
  AFFECT_DRAG = null;
}

const MEDIA_KIND_LABEL = {
  photo_depart: 'Photo — départ dépôt', photo_installation: 'Photo — installation',
  photo_retour: 'Photo — appareil récupéré', photo_absence: 'Photo — preuve de passage',
  fenetre_photo: 'Photo — fenêtre (client)',
};
async function viewMedia(livraisonId, kind){
  try{
    const r = await fetch(API('admin-livraisons'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'media_url', livraison_id:livraisonId, kind})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    openMediaViewer(d.url, kind);
  }catch(e){ showToast(e.message, 'error'); }
}
async function openFenetrePhoto(resaId){
  try{
    const r = await fetch(API('admin-reservations'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'window_photo_url', id:resaId})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    openMediaViewer(d.url, 'fenetre_photo');
  }catch(e){ showToast(e.message, 'error'); }
}
// Aperçu directement dans l'app plutôt que d'ouvrir le fichier brut dans un
// nouvel onglet — plus rapide à consulter (surtout plusieurs preuves de
// suite) et visuellement cohérent avec le reste de l'admin.
function openMediaViewer(url, kind){
  closeMediaViewer();
  // Détection par extension plutôt que par kind : une preuve "installation"
  // capturée avant ce changement (vidéo, ancien format) doit rester lisible
  // correctement même si le type attendu aujourd'hui est une photo.
  const isVideo = /\.(mp4|webm|mov)(\?|$)/i.test(url);
  const safeUrl = safeHref(url);
  const overlay = document.createElement('div');
  overlay.className = 'map-overlay';
  overlay.id = 'media-overlay-el';
  overlay.innerHTML = `
    <div class="map-modal">
      <div class="map-modal-head">
        <h2>${escHtml(MEDIA_KIND_LABEL[kind]||'Preuve')}</h2>
        <button onclick="closeMediaViewer()">✕</button>
      </div>
      <div class="media-modal-body">
        ${isVideo ? `<video src="${safeUrl}" controls autoplay playsinline></video>` : `<img src="${safeUrl}" alt="${escHtml(MEDIA_KIND_LABEL[kind]||'Preuve')}"/>`}
      </div>
      <div class="media-modal-foot">
        <a href="${safeUrl}" target="_blank" rel="noopener">Ouvrir dans un nouvel onglet ↗</a>
      </div>
    </div>`;
  overlay.addEventListener('click', e => { if(e.target===overlay) closeMediaViewer(); });
  document.body.appendChild(overlay);
}
// Pièce d'identité Click & Collect : recto + verso (ou passeport) dans la
// même fenêtre — liens signés valables 1 heure (admin-reservations.js).
async function openIdentite(resaId){
  try{
    const r = await fetch(API('admin-reservations'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'identite_urls', id:resaId})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    closeMediaViewer();
    const LIB = {recto:'Recto', verso:'Verso', passeport:'Passeport'};
    const overlay = document.createElement('div');
    overlay.className = 'map-overlay'; overlay.id = 'media-overlay-el';
    overlay.innerHTML = `<div class="map-modal"><div class="map-modal-head"><h2>Pièce d'identité</h2><button onclick="closeMediaViewer()">✕</button></div>
      <div class="media-modal-body" style="display:grid;gap:12px">${d.urls.map(u => {
        const href = safeHref(u.url);
        return /\.pdf(\?|$)/i.test(u.url)
          ? `<a href="${href}" target="_blank" rel="noopener">${escHtml(LIB[u.face]||u.face)} (PDF) ↗</a>`
          : `<figure style="margin:0"><figcaption style="font-weight:700;margin-bottom:4px">${escHtml(LIB[u.face]||u.face)}</figcaption><img src="${href}" alt="${escHtml(LIB[u.face]||u.face)}"/></figure>`;
      }).join('')}</div>
      <div class="media-modal-foot">Liens valables 1 heure · pièce supprimée 30 jours après la fin de la location</div></div>`;
    overlay.addEventListener('click', e => { if(e.target===overlay) closeMediaViewer(); });
    document.body.appendChild(overlay);
  }catch(e){ showToast(e.message, 'error'); }
}
function closeMediaViewer(){
  const o = document.getElementById('media-overlay-el');
  if(o) o.remove();
}

// ── TRANSPORTEURS ─────────────────────────────────────────────────────────────
// "Revenus" (ex-onglet Virements) vit ici plutôt que dans son propre onglet :
// "combien je dois à qui" n'a de sens qu'à côté des transporteurs eux-mêmes.
let TRANSPORTEURS_VIEW = 'equipe'; // 'equipe' | 'revenus'
// Capacité réaliste d'un livreur : jusqu'à 10 missions/jour. Sert de
// référence pour la barre de charge du jour, affichée ici et côté livreur.
const MISSIONS_CIBLE_JOUR = 10;
function chargeJourHtml(transporteurId, livraisons){
  const todayStr = todayParisStr();
  const count = (livraisons||[]).filter(m =>
    m.date_prevue===todayStr && m.transporteur?.id===transporteurId &&
    !['annule','refusee'].includes(m.statut)
  ).length;
  const pct = Math.min(100, Math.round(count/MISSIONS_CIBLE_JOUR*100));
  const over = count > MISSIONS_CIBLE_JOUR;
  return `
    <div class="dp-top"><span>Aujourd'hui</span><span>${count} / ${MISSIONS_CIBLE_JOUR} missions</span></div>
    <div class="dp-bar"><div class="dp-fill ${over?'over':''}" style="width:${pct}%"></div></div>`;
}
// Compte transporteur factice pour que l'admin puisse ouvrir /transporteur et
// voir/tester l'espace livreur lui-même (aucune colonne dédiée en base — juste
// un transporteur normal reconnu par ce nom réservé, taux à 0€ pour qu'aucun
// virement réel ne puisse s'accumuler dessus même si une mission lui est
// assignée par erreur pendant un test).
const TEST_TRANSPORTEUR_NOM = '🧪 Test (aperçu admin)';
// Seul point de comparaison (6 sites avant ce correctif) : si le nom réservé
// change un jour, il n'y a plus qu'ici à le mettre à jour au lieu de risquer
// d'en oublier un et de voir le transporteur de test réapparaître dans de
// vraies listes de répartition.
function isTestTransporteur(t){ return t?.nom === TEST_TRANSPORTEUR_NOM; }
async function createTestTransporteur(){
  try{
    const r = await fetch(API('admin-transporteurs'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'create', nom: TEST_TRANSPORTEUR_NOM, taux_livraison_cents:0, taux_recuperation_cents:0})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    await loadTransporteursEquipe();
    showInfo('Environnement de test créé', `Code : ${d.pin}\n\nOuvre /transporteur dans un nouvel onglet et connecte-toi avec ce code pour voir/tester l'espace livreur comme un vrai transporteur.`);
  }catch(e){ showToast(e.message, 'error'); }
}
function loadTransporteursTab(silent){
  const zone = document.getElementById('tab-transporteurs');
  // silent (retour sur l'onglet déjà visité) : le sous-contenu existe déjà
  // (transp-view-content) — inutile de reconstruire la coquille (barre de
  // vue + placeholder), seul le rechargement du sous-contenu suffit.
  if(!silent || !document.getElementById('transp-view-content')){
    zone.innerHTML = `
      <div class="periods" style="margin-bottom:16px">
        <button class="${TRANSPORTEURS_VIEW==='equipe'?'on':''}" onclick="setTransporteursView('equipe')">${BOARD_IC_PERSON} Équipe</button>
        <button class="${TRANSPORTEURS_VIEW==='revenus'?'on':''}" onclick="setTransporteursView('revenus')">${IC_EURO} Revenus</button>
      </div>
      <div id="transp-view-content">${loading()}</div>`;
  }
  if(TRANSPORTEURS_VIEW==='equipe') loadTransporteursEquipe(silent); else loadTransporteursRevenus(silent);
}
function setTransporteursView(view){ TRANSPORTEURS_VIEW = view; loadTransporteursTab(); }
// ── Zones d'intervention + disponibilité (multi-ville) ────────────────────
// Distinct de transporteurs.city_id (ville de rattachement, équipe/paie) :
// transporteur_villes couvre plusieurs zones possibles pour la répartition
// automatique des missions ; transporteur_disponibilites précise jour ×
// moment. Aucune ligne de dispo = disponible tous les jours, tous moments
// (comportement historique inchangé pour un transporteur jamais restreint).
const JOURS_LABELS = ['Dimanche','Lundi','Mardi','Mercredi','Jeudi','Vendredi','Samedi'];
const MISSION_TYPES_DEF = [
  {key:'livraison',            label:IC_BOX+' Livraison',               tarif:'30€'},
  {key:'livraison_technicien', label:IC_BOX+' Livraison + installation', tarif:'40€'},
  {key:'recuperation',         label:IC_CYCLE+' Récupération',            tarif:'30€'},
  {key:'changement',           label:IC_SWAP+' Remplacement',            tarif:'40€'},
];
// Disponibilités par défaut : Lundi–Samedi, toute la journée
const DEFAULT_DISPOS = [1,2,3,4,5,6].map(j => ({jour: j, moment: 'journee'}));

function missionTypesHtml(prefix, activeKeys){
  const active = activeKeys == null ? null : new Set(activeKeys);
  return MISSION_TYPES_DEF.map(mt => `
    <label style="display:flex;align-items:center;gap:8px;padding:6px 0;cursor:pointer">
      <input type="checkbox" id="${prefix}-type-${mt.key}" ${!active||active.has(mt.key)?'checked':''}/>
      <span style="flex:1">${mt.label}</span>
      <span style="font-size:12px;font-weight:700;color:var(--green);background:var(--green-bg);padding:2px 8px;border-radius:100px">${mt.tarif}</span>
    </label>`).join('');
}
function collectMissionTypes(prefix){
  return MISSION_TYPES_DEF.map(mt => mt.key).filter(k => document.getElementById(`${prefix}-type-${k}`)?.checked);
}
function villesCheckboxesHtml(prefix, selectedIds){
  const sel = new Set((selectedIds||[]).map(String));
  if(!CITIES_CACHE.length) return '<p class="sub" style="margin:0">Aucune ville configurée.</p>';
  return `<div class="ville-checks">${CITIES_CACHE.map(c => `
    <label><input type="checkbox" id="${prefix}-ville-${c.id}" ${sel.has(String(c.id))?'checked':''}/> ${escHtml(c.name)}</label>
  `).join('')}</div>`;
}
function collectVillesForm(prefix){
  return CITIES_CACHE.map(c => c.id).filter(id => document.getElementById(`${prefix}-ville-${id}`)?.checked);
}
function dispoFormHtml(prefix, dispoRows){
  const byJour = {};
  (dispoRows||[]).forEach(d => { byJour[d.jour] = d.moment; });
  const rows = [0,1,2,3,4,5,6].map(j => {
    const val = byJour[j] || '';
    return `<div class="dispo-row">
      <span class="dispo-day">${JOURS_LABELS[j]}</span>
      <select id="${prefix}-jour-${j}">
        <option value="" ${val===''?'selected':''}>Indisponible</option>
        <option value="matin" ${val==='matin'?'selected':''}>Matin</option>
        <option value="apres_midi" ${val==='apres_midi'?'selected':''}>Après-midi</option>
        <option value="journee" ${val==='journee'?'selected':''}>Toute la journée</option>
      </select>
    </div>`;
  }).join('');
  return `
    <div class="dispo-grid" id="${prefix}-dispo-grid">${rows}</div>
    <div class="periods" style="margin-top:8px">
      <button type="button" onclick="applyDispoPreset('${prefix}','semaine')">Semaine</button>
      <button type="button" onclick="applyDispoPreset('${prefix}','weekend')">Week-end</button>
      <button type="button" onclick="applyDispoPreset('${prefix}','tous')">Tous les jours</button>
    </div>`;
}
function applyDispoPreset(prefix, preset){
  for(let j=0;j<=6;j++){
    const sel = document.getElementById(`${prefix}-jour-${j}`);
    if(!sel) continue;
    if(preset==='semaine') sel.value = (j>=1 && j<=5) ? 'journee' : '';
    else if(preset==='weekend') sel.value = (j===0 || j===6) ? 'journee' : '';
    else sel.value = ''; // 'tous' — vide toutes les lignes = disponible tous les jours
  }
}
function collectDispoForm(prefix){
  const rows = [];
  for(let j=0;j<=6;j++){
    const sel = document.getElementById(`${prefix}-jour-${j}`);
    if(sel && sel.value) rows.push({jour:j, moment:sel.value});
  }
  return rows;
}
async function voirDocumentTransporteur(id, type){
  try{
    const r = await fetch(API('admin-transporteurs'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'document_url', id, type})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    window.open(d.url, '_blank', 'noopener');
  }catch(e){ showToast(e.message, 'error'); }
}
function editFiche(id){
  const t = TRANSPORTEURS_CACHE.find(x => x.id === id);
  if(!t) return;
  closeModal();
  const activeKeys = (t.types_autorises && t.types_autorises.length) ? t.types_autorises : null;
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'modal-overlay-el';
  overlay.innerHTML = `
    <div class="modal-box" style="max-width:420px;max-height:90vh;overflow-y:auto">
      <h2 style="margin-bottom:14px">${IC_EDIT} Fiche — ${escHtml(t.nom)}</h2>
      <label for="fiche-nom">Nom</label>
      <input type="text" id="fiche-nom" value="${escHtml(t.nom||'')}"/>
      <label for="fiche-tel" style="margin-top:12px">Téléphone</label>
      <input type="tel" id="fiche-tel" value="${escHtml(t.telephone||'')}" placeholder="06…"/>
      <label for="fiche-email" style="margin-top:12px">Email (pour "code oublié")</label>
      <input type="text" id="fiche-email" value="${escHtml(t.email||'')}" placeholder="osama@email.fr"/>
      <label for="fiche-notes" style="margin-top:12px">Informations supplémentaires</label>
      <textarea id="fiche-notes" placeholder="Véhicule, remarques, préférences…">${escHtml(t.notes||'')}</textarea>
      <label for="fiche-siret" style="margin-top:12px">SIRET (pour sa facture hebdomadaire)</label>
      <input type="text" id="fiche-siret" value="${escHtml(t.siret||'')}" placeholder="123 456 789 00012"/>
      <label for="fiche-adresse-fact" style="margin-top:12px">Adresse de facturation</label>
      <input type="text" id="fiche-adresse-fact" value="${escHtml(t.adresse_facturation||'')}" placeholder="12 rue Exemple, 06000 Nice"/>
      <p class="sub" style="margin-top:2px">Facultatif — utilisé sur la facture PDF qu'il envoie à Loc'Air (bouton "Facture de la semaine", onglet Mes gains).</p>
      <label style="margin-top:16px">Types de mission autorisés</label>
      <p class="sub" style="margin:4px 0 10px;font-size:12px">Cocher tout = aucune restriction</p>
      ${missionTypesHtml('fiche', activeKeys)}
      <label style="margin-top:16px">Villes d'intervention</label>
      ${villesCheckboxesHtml('fiche', t.villes)}
      <label style="margin-top:16px">Disponibilité</label>
      ${dispoFormHtml('fiche', t.disponibilites && t.disponibilites.length ? t.disponibilites : DEFAULT_DISPOS)}
      <div class="modal-actions" style="margin-top:18px">
        <button class="btn btn-grey">Annuler</button>
        <button class="btn btn-blue">Enregistrer</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const [cancelBtn, okBtn] = overlay.querySelectorAll('.modal-actions .btn');
  cancelBtn.onclick = closeModal;
  okBtn.onclick = async () => {
    const nom = document.getElementById('fiche-nom').value.trim();
    if(!nom){ showToast('Le nom ne peut pas être vide', 'error'); return; }
    const telephone = document.getElementById('fiche-tel').value.trim();
    const email = document.getElementById('fiche-email').value.trim();
    const notes = document.getElementById('fiche-notes').value.trim();
    const siret = document.getElementById('fiche-siret').value.trim();
    const adresse_facturation = document.getElementById('fiche-adresse-fact').value.trim();
    const types = collectMissionTypes('fiche');
    const allChecked = types.length === MISSION_TYPES_DEF.length;
    const villes = collectVillesForm('fiche');
    const disponibilites = collectDispoForm('fiche');
    okBtn.disabled = true;
    try{
      const r = await fetch(API('admin-transporteurs'), {method:'POST', headers:authHeaders(), body:JSON.stringify({
        action:'update', id:t.id,
        nom, telephone, email, notes, siret, adresse_facturation,
        types_autorises: allChecked ? [] : types,
        villes, disponibilites,
      })});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      closeModal();
      loadTransporteursEquipe();
      showToast('Fiche mise à jour', 'success');
    }catch(e){
      okBtn.disabled = false;
      showToast(`Non enregistré : ${e.message}`, 'error');
    }
  };
}

async function loadTransporteursEquipe(silent){
  const zone = document.getElementById('transp-view-content');
  if(!zone) return;
  if(!silent) zone.innerHTML = loading();
  try{
    const [tr, lr, sr] = await Promise.all([
      fetch(API('admin-transporteurs'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list'})}),
      fetch(API('admin-livraisons'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list'})}),
      fetch(API('admin-transporteur-stats'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list'})}).catch(()=>null),
    ]);
    const d = await tr.json();
    if(!tr.ok) throw new Error(d.error||'Erreur');
    TRANSPORTEURS_CACHE = d.transporteurs || [];
    const ld = await lr.json().catch(()=>({livraisons:[]}));
    const sd = sr ? await sr.json().catch(()=>({})) : {};
    const statsByT = {};
    (sd.transporteurs||[]).forEach(s => { statsByT[s.id] = s; });

    const testTransp = (d.transporteurs||[]).find(t => isTestTransporteur(t));
    const testCardHtml = `
      <div class="card" style="border-color:var(--blue)">
        <h2>${IC_FLASK} Environnement de test</h2>
        <p class="sub">Compte factice pour ouvrir /transporteur et voir/déboguer l'espace livreur toi-même, comme un vrai transporteur — sans jamais générer de vrai virement (taux à 0 €).</p>
        ${testTransp ? `
          <div class="row-meta" style="margin-bottom:14px">Code : <strong style="font-size:16px">${escHtml(testTransp.pin)}</strong></div>
          <button class="btn btn-blue btn-block" onclick="window.open('/transporteur','_blank','noopener')">Ouvrir l'espace transporteur ↗</button>
          <button class="btn btn-grey btn-block" style="margin-top:8px" onclick="resetPin(${testTransp.id})">Régénérer le code</button>
        ` : `<button class="btn btn-blue btn-block" onclick="createTestTransporteur()">Créer mon compte de test</button>`}
      </div>`;
    // Actifs et disponibles d'abord (ceux à qui on peut réellement confier
    // une mission maintenant), en pause ensuite, inactifs en dernier — sans
    // ça, un transporteur qui a quitté l'équipe se noyait au tri alphabétique
    // au milieu de ceux encore opérationnels.
    const transpTries = [...(d.transporteurs||[]).filter(t => !isTestTransporteur(t))]
      .sort((a,b) => {
        const rang = t => !t.actif ? 2 : (t.en_pause ? 1 : 0);
        return rang(a) - rang(b);
      });
    const list = transpTries.map(t => {
      const st = statsByT[t.id] || {};
      const score = st.perf_score != null ? st.perf_score : null;
      const scoreChip = score == null ? 'inactif' : score >= 80 ? 'actif' : score >= 60 ? 'en_attente' : 'probleme';
      const scoreLabel = score == null ? '—' : score + ' pts';
      const missions30 = st.missions_30j != null ? st.missions_30j : null;
      const enPause = t.en_pause || false;
      const rowStyle = !t.actif ? 'opacity:.6' : enPause ? 'opacity:.8;border-left:3px solid var(--amber)' : '';
      return `
      <div class="row-item" style="${rowStyle}">
        <div class="row-top">
          <span class="row-title">${escHtml(t.nom)}</span>
          <span style="display:flex;gap:6px;align-items:center">
            ${enPause?`<span class="chip en_attente">${IC_PAUSE} En pause</span>`:''}
            <span class="chip ${t.actif?'actif':'inactif'}">${t.actif?'actif':'inactif'}</span>
          </span>
        </div>
        <div class="row-meta" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
          <span>${escHtml(t.telephone||'—')}${t.email?' · '+escHtml(t.email):''} · Code : <strong>${escHtml(t.pin||'—')}</strong></span>
          ${contactButtonsHtml(t.telephone)}
        </div>
        <div class="row-meta">
          <span class="chip ${t.notifications_actives?'actif':'inactif'}" title="${t.notifications_actives?'Un abonnement notifications est enregistré pour ce transporteur.':"Aucun abonnement notifications enregistré — l'app le redemande automatiquement à sa prochaine connexion, sauf s'il a déjà bloqué la permission sur son téléphone."}">${IC_BELL} ${t.notifications_actives?'Notifications activées':'Notifications pas activées'}</span>
        </div>
        ${CITIES_CACHE.length>1?`<div class="row-meta">${IC_GLOBE} ${(t.villes&&t.villes.length) ? t.villes.map(id => escHtml((CITIES_CACHE.find(c=>c.id===id)||{}).name||'?')).join(', ') : 'Aucune zone'}</div>`:''}
        ${t.notes?`<div class="row-meta" style="font-style:italic">📝 ${escHtml(t.notes)}</div>`:''}
        <div class="row-meta" style="display:flex;gap:6px;flex-wrap:wrap">
          <span class="chip ${t.kbis_path?'actif':'inactif'}" ${t.kbis_path?`style="cursor:pointer" onclick="voirDocumentTransporteur(${t.id},'kbis')"`:''}>${IC_DOC} Kbis ${t.kbis_path?'✓':'manquant'}</span>
          <span class="chip ${t.attestation_vigilance_path?'actif':'inactif'}" ${t.attestation_vigilance_path?`style="cursor:pointer" onclick="voirDocumentTransporteur(${t.id},'attestation_vigilance')"`:''}>${IC_DOC} Attestation de vigilance ${t.attestation_vigilance_path?'✓':'manquante'}</span>
        </div>
        <div class="row-meta" style="display:flex;flex-wrap:wrap;gap:4px;margin-top:4px">
          ${[{key:'livraison',label:'Livraison',tarif:'30€'},{key:'livraison_technicien',label:'Livr.+install.',tarif:'40€'},{key:'recuperation',label:'Récupération',tarif:'30€'},{key:'changement',label:'Remplacement',tarif:'40€'}].filter(mt=>!(t.types_autorises&&t.types_autorises.length)||t.types_autorises.includes(mt.key)).map(mt=>`<span style="display:inline-flex;align-items:center;gap:3px;padding:2px 8px;border-radius:100px;font-size:11px;font-weight:700;background:var(--green-bg);color:var(--green)">${mt.label} · ${mt.tarif}</span>`).join('')}
        </div>
        <div class="day-progress" style="margin:10px 0 0">
          ${chargeJourHtml(t.id, ld.livraisons)}
          <div style="display:flex;align-items:center;gap:8px;margin-top:10px;padding-top:10px;border-top:1px solid var(--rule)">
            <span style="font-size:12px;color:var(--grey)">30 jours</span>
            <span class="chip ${scoreChip}" style="font-size:10.5px">${scoreLabel}</span>
            ${missions30!=null?`<span style="font-size:12px;color:var(--grey)">${missions30} mission${missions30>1?'s':''}</span>`:score==null?`<span style="font-size:12px;color:var(--grey)">Pas encore assez de missions</span>`:''}
            <button class="btn btn-grey" style="padding:3px 10px;font-size:12px;margin-left:auto" onclick="openTransporteurStats(${t.id})">${IC_CHART} Détail</button>
          </div>
        </div>
        <div class="row-actions">
          ${enPause
            ? `<button class="btn btn-green" onclick="pauseTransporteur(${t.id}, false, this)">${IC_PLAY} Reprendre</button>`
            : `<button class="btn btn-grey" onclick="pauseTransporteur(${t.id}, true, this)">${IC_PAUSE} Mettre en pause</button>`}
          ${!t.actif?`<button class="btn btn-green" onclick="toggleTransporteur(${t.id}, true, this)">${IC_CHECK} Réactiver</button>`:''}
          <button class="btn btn-blue" onclick="editFiche(${t.id})">${IC_EDIT} Modifier la fiche</button>
          <details class="more-actions" style="margin-left:auto">
            <summary title="Plus d'actions">⋯</summary>
            <div class="more-actions-menu">
              ${t.actif?`<button onclick="toggleTransporteur(${t.id}, false, this)">Désactiver</button>`:''}
              <button onclick="resetPin(${t.id})">Changer le code</button>
              <button class="danger" onclick="deleteTransporteur(${t.id}, '${escHtml(t.nom).replace(/'/g,"\\'")}')">${IC_TRASH} Supprimer</button>
            </div>
          </details>
        </div>
      </div>`;
    }).join('') || '<p class="empty">Aucun transporteur.</p>';

    zone.innerHTML = list + testCardHtml + `
      <div class="card">
        <h2>Ajouter un transporteur</h2>
        <label for="t-nom">Nom</label>
        <input type="text" id="t-nom" placeholder="Osama"/>
        <label for="t-tel">Téléphone</label>
        <input type="tel" id="t-tel" placeholder="06…"/>
        <label for="t-email">Email (pour "code oublié")</label>
        <input type="text" id="t-email" placeholder="osama@email.fr"/>
        <p class="sub" style="margin-top:2px">${IC_EURO} Le montant payé par mission est le même pour toute l'équipe — réglable dans l'onglet Villes (barème).</p>
        <label style="margin-top:14px">Types de mission autorisés</label>
        <p class="sub" style="margin:4px 0 10px;font-size:12px">Cocher tout = aucune restriction</p>
        ${missionTypesHtml('t-new', null)}
        ${CITIES_CACHE.length>1?`
        <label style="margin-top:14px">Villes d'intervention</label>
        ${villesCheckboxesHtml('t-new', CITY_ID!=='all'?[parseInt(CITY_ID)]:[])}
        `:''}
        <label style="margin-top:14px">Disponibilité</label>
        ${dispoFormHtml('t-new', DEFAULT_DISPOS)}
        <button class="btn btn-blue btn-block" style="margin-top:16px" onclick="addTransporteur()">Ajouter</button>
        <div class="err" id="transp-err"></div>
      </div>`;
  }catch(e){
    zone.innerHTML = '<p class="empty">Erreur de chargement.</p><button class="btn btn-blue btn-block" style="margin-top:10px" onclick="loadTransporteursEquipe()">↻ Réessayer</button>';
  }
}
async function addTransporteur(){
  const nom = document.getElementById('t-nom').value.trim();
  const telephone = document.getElementById('t-tel').value.trim();
  const email = document.getElementById('t-email').value.trim();
  const errEl = document.getElementById('transp-err');
  errEl.style.display='none';
  if(!nom){ errEl.textContent='Nom requis'; errEl.style.display='block'; return; }
  const types = collectMissionTypes('t-new');
  const allChecked = types.length === MISSION_TYPES_DEF.length;
  const types_autorises = allChecked ? [] : types;
  const extra = {
    types_autorises,
    disponibilites: collectDispoForm('t-new'),
    ...(CITIES_CACHE.length>1 ? { villes: collectVillesForm('t-new') } : {}),
  };
  try{
    const r = await fetch(API('admin-transporteurs'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'create', nom, telephone, email, ...extra})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    loadTransporteursEquipe();
    showInfo('Transporteur ajouté', `Code personnel à lui communiquer :\n\n${d.pin}\n\nCe code lui permet de se connecter sur /transporteur.`);
  }catch(e){
    errEl.textContent = e.message; errEl.style.display='block';
  }
}
function deleteTransporteur(id, nom){
  confirmAction(`Supprimer définitivement ${nom} ? S'il a des missions ou virements liés, il sera désactivé à la place (pour garder l'historique).`, async () => {
    try{
      const r = await fetch(API('admin-transporteurs'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'delete', id})});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      loadTransporteursEquipe();
      showToast(d.deactivated ? d.error : 'Transporteur supprimé', d.deactivated ? 'info' : 'success');
    }catch(e){
      showToast(e.message, 'error');
    }
  }, {danger:true, yesLabel:'Supprimer'});
}
async function toggleTransporteur(id, actif, btnEl){
  if(btnEl) btnEl.disabled = true;
  try{
    const r = await fetch(API('admin-transporteurs'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'update', id, actif})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    loadTransporteursEquipe();
  }catch(e){
    if(btnEl) btnEl.disabled = false;
    showToast(e.message, 'error');
  }
}
async function pauseTransporteur(id, pause, btnEl){
  if(btnEl) btnEl.disabled = true;
  try{
    const action = pause ? 'pause' : 'resume';
    const r = await fetch(API('admin-transporteur-stats'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action, transporteur_id:id})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    loadTransporteursEquipe();
    showToast(pause ? 'Transporteur mis en pause' : 'Transporteur repris', 'success');
  }catch(e){
    if(btnEl) btnEl.disabled = false;
    showToast(e.message, 'error');
  }
}
async function openTransporteurStats(id){
  const t = TRANSPORTEURS_CACHE.find(x => x.id === id);
  if(!t) return;
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'modal-overlay-el';
  overlay.innerHTML = `<div class="modal-box" style="max-width:440px;max-height:90vh;overflow-y:auto">
    <h2 style="margin-bottom:4px">${IC_CHART} Stats — ${escHtml(t.nom)}</h2>
    <div class="sub" style="margin-bottom:16px">30 derniers jours</div>
    <div id="stats-modal-body">${loading()}</div>
    <div class="modal-actions" style="margin-top:18px"><button class="btn btn-grey">Fermer</button></div>
  </div>`;
  document.body.appendChild(overlay);
  overlay.addEventListener('click', e => { if(e.target===overlay) closeModal(); });
  overlay.querySelector('.modal-actions .btn').onclick = closeModal;
  try{
    const r = await fetch(API('admin-transporteur-stats'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'stats', transporteur_id:id, period:'month'})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    const p = d.perf || {};
    const scoreColor = p.score >= 80 ? 'var(--green)' : p.score >= 60 ? 'var(--amber)' : 'var(--red)';
    const bar = (pct) => `<div style="height:6px;border-radius:100px;background:var(--bg);overflow:hidden;margin-top:3px"><div style="height:100%;width:${pct}%;background:var(--blue);border-radius:100px"></div></div>`;
    const row = (label, pct) => `<div style="margin:8px 0"><div style="display:flex;justify-content:space-between;font-size:12px"><span>${label}</span><span style="font-weight:700">${pct}%</span></div>${bar(pct)}</div>`;
    const el = overlay.querySelector('#stats-modal-body');
    el.innerHTML = `
      <div style="text-align:center;margin-bottom:20px">
        <div style="font-size:40px;font-weight:900;color:${scoreColor}">${p.score != null ? p.score : '—'}</div>
        <div style="font-size:12px;color:var(--grey)">Score de performance</div>
      </div>
      <div class="affect-hint">${IC_IDEA} Le score pondère surtout la complétion (30%) et l'acceptation (25%) — les preuves terrain et l'absence d'incident comptent moins mais s'additionnent.</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:16px">
        <div class="card" style="padding:12px;text-align:center">
          <div style="font-size:22px;font-weight:800">${d.total||0}</div>
          <div style="font-size:11px;color:var(--grey)">missions</div>
        </div>
        <div class="card" style="padding:12px;text-align:center">
          <div style="font-size:22px;font-weight:800">${d.lph||'—'}</div>
          <div style="font-size:11px;color:var(--grey)">missions/h</div>
        </div>
      </div>
      ${row('Taux d\'acceptation', p.acceptance??100)}
      ${row('Taux de complétion', p.completion??100)}
      ${row('Notification client', p.notification??100)}
      ${row('Preuves terrain', p.proof??100)}
      ${row('Sans incident', p.no_incident??100)}
      ${d.growth!=null?`<div style="margin-top:12px;font-size:12px;text-align:right;color:${d.growth>=0?'var(--green)':'var(--red)'}">vs période précédente : ${d.growth>=0?'+':''}${d.growth}%</div>`:''}`;
  }catch(e){
    const el = overlay.querySelector('#stats-modal-body');
    if(el) el.innerHTML = `<p class="empty">Erreur : ${escHtml(e.message)}</p>`;
  }
}
function resetPin(id){
  const _arr0 = new Uint32Array(1); crypto.getRandomValues(_arr0); const suggestion = String(100000 + (_arr0[0] % 900000));
  promptAction({title:'Nouveau code', label:'Code personnel (6 chiffres)', value:suggestion}, async (pin) => {
    if(!pin) return;
    try{
      const r = await fetch(API('admin-transporteurs'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'update', id, pin})});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      loadTransporteursEquipe();
      showToast('Code mis à jour', 'success');
    }catch(e){ showToast(`Code non mis à jour : ${e.message}`, 'error'); }
  });
}
// ── REVENUS (ex-onglet Virements, fusionné dans Transporteurs) ────────────────
// Jusqu'ici l'admin ne voyait un transporteur ici que s'il avait lui-même
// demandé un virement — aucune visibilité sur ce qui est dû avant ça. Montre
// désormais chaque transporteur avec ce qu'il lui est dû, ce qu'il a déjà
// touché, et le détail mission par mission derrière un menu déroulant natif.
// Extrait pour être réutilisé tel quel dans l'onglet général 💶 Virements
// (voir loadVirementsTab) — un seul rendu, jamais deux versions qui pourraient diverger.
const PAIEMENT_MISSION_CHIP  = {en_attente:'en_attente', valide:'a_faire', paye:'actif'};
const PAIEMENT_MISSION_LABEL = {en_attente:'À valider', valide:'Validé — à verser', paye:'Versé'};
// Sans ça, les cartes transporteurs/ambassadeurs s'affichent dans un ordre
// arbitraire (ordre base) — celui qui a demandé un virement ou qu'on doit
// payer se retrouve mélangé avec ceux qui n'ont rien à toucher. Priorité :
// demande explicite du transporteur > litige à récupérer > à verser > reste.
function sortParUrgenceVirement(list){
  const score = x => (x.demande_en_cours?3:0) + ((x.a_recuperer_cents||0)>0?2:0) + ((x.non_verse_cents||0)>0?1:0);
  return [...list].sort((a,b) => {
    const sa = score(a), sb = score(b);
    if(sa !== sb) return sb - sa;
    return (b.non_verse_cents||0) - (a.non_verse_cents||0);
  });
}
function transporteurRevenusCardHtml(t){
  const missionsHtml = t.missions.length ? t.missions.map(m => `
    <div class="row-item" style="padding:12px 14px;margin-bottom:8px">
      <div class="row-top">
        <span class="row-title" style="font-size:13px">${m.type==='livraison'?IC_BOX+' Livraison':IC_CYCLE+' Récupération'} — ${escHtml(m.client||'—')}</span>
        <span class="chip ${PAIEMENT_MISSION_CHIP[m.statut_paiement]||''}">${PAIEMENT_MISSION_LABEL[m.statut_paiement]||m.statut_paiement}</span>
      </div>
      <div class="row-meta" style="margin-top:2px;font-weight:600;color:var(--black)">${m.fait_at?frDateAvecJour(m.fait_at.slice(0,10)):'—'}</div>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-top:8px">
        <span style="font-family:var(--disp);font-size:18px;font-weight:600;color:var(--black)">${euros(m.montant_cents)}</span>
        <button class="btn btn-grey" style="padding:5px 11px;font-size:11.5px" onclick="modifierMontantMission(${m.id},${m.montant_cents},${m.statut_paiement==='paye'})">${IC_EDIT} Modifier</button>
      </div>
    </div>`).join('') : '';
  // Validation humaine obligatoire avant paiement (Partie 9) : ce qui est "à
  // valider" n'est pas encore payable, ce qui est "validé" l'est.
  return `
    <div class="card">
      <div class="row-top" style="margin-bottom:14px">
        <h2 style="margin:0">${escHtml(t.nom)}</h2>
        <span class="chip ${t.actif?'actif':'annulee'}">${t.actif?'actif':'inactif'}</span>
      </div>
      <div class="resa-bottom" style="margin-bottom:14px">
        <span class="resa-price" style="${t.non_verse_cents>0?'color:var(--red)':''}">${euros(t.non_verse_cents)}<span style="font-family:var(--body);font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.03em;color:var(--grey-soft);display:block;margin-top:2px">Validé, à verser</span></span>
        <span class="resa-sub">${t.en_attente_validation_cents>0?euros(t.en_attente_validation_cents)+' à valider · ':''}${euros(t.verse_cents)} déjà versés</span>
      </div>
      ${t.demande_en_cours?`<div class="row-meta" style="color:var(--amber);font-weight:700;margin-bottom:10px">${IC_BELL} Virement demandé par le livreur</div>`:''}
      ${t.profil_incomplet?`<div class="row-meta" style="color:var(--red);font-weight:700;margin-bottom:10px">${IC_WARN} SIRET/adresse non renseignés — ses factures ne sont pas légalement complètes</div>`:''}
      ${t.en_attente_validation_cents>0?`<button class="btn btn-grey btn-block" style="margin-bottom:8px" onclick="validerRemuneration(${t.id}, '${escHtml(t.nom).replace(/'/g,"\\'")}', ${t.en_attente_validation_cents})">${IC_SEARCH} Valider les missions (${euros(t.en_attente_validation_cents)})</button>`:''}
      ${t.non_verse_cents>0
        ?`<button class="btn btn-green btn-block" onclick="verserMaintenant(${t.id}, '${escHtml(t.nom).replace(/'/g,"\\'")}', ${t.non_verse_cents})">${IC_CHECK} Marquer comme versé (${euros(t.non_verse_cents)})</button>`
        :(t.demande_en_cours?`<button class="btn btn-grey btn-block" onclick="verserMaintenant(${t.id}, '${escHtml(t.nom).replace(/'/g,"\\'")}', 0)">Marquer la demande comme réglée (rien à verser)</button>`:'')}
      <button class="btn btn-block" style="margin-top:8px;background:var(--gold-lt);color:var(--gold-d);border:1.5px solid var(--gold)" onclick="openPrimeModal(${t.id}, '${escHtml(t.nom).replace(/'/g,"\\'")}')">${IC_TROPHY} Prime de fin de saison</button>
      <button class="btn btn-grey btn-block" style="margin-top:8px" onclick="openFacturesTransporteursModal(${t.id})">${IC_RECEIPT} Voir ses factures</button>
      ${t.missions.length?`
      <details style="margin-top:12px">
        <summary style="cursor:pointer;font-weight:700;font-size:13px;color:var(--blue)">Voir le détail (${t.missions.length} mission${t.missions.length>1?'s':''})</summary>
        <div style="margin-top:12px">${missionsHtml}</div>
      </details>`:'<p class="row-meta" style="margin-top:8px">Aucune mission terminée pour l\'instant.</p>'}
    </div>`;
}
function modifierMontantMission(livraisonId, currentCents, dejaVerse){
  promptAction({
    title: 'Modifier le montant de cette mission',
    label: dejaVerse
      ? 'Montant payé au transporteur (€) — déjà versé : ça ne change pas le virement bancaire déjà fait, juste ce que l\'app affiche.'
      : 'Montant payé au transporteur (€)',
    value: currentCents ? String(currentCents/100) : '',
    placeholder: 'Ex. 30', type: 'number',
  }, async (val) => {
    if(val === '' || val == null) return;
    const cents = Math.round((parseFloat(val)||0)*100);
    if(!(cents >= 0)) return showToast('Montant invalide', 'error');
    try{
      const r = await fetch(API('admin-virements'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'modifier_montant', livraison_id:livraisonId, montant_cents:cents})});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      TAB_AUTO_REFRESH[CURRENT_TAB]?.();
      showToast(`Montant mis à jour : ${euros(cents)}`, 'success');
    }catch(e){ showToast(e.message, 'error'); }
  });
}
function validerRemuneration(id, nom, montantCents){
  confirmAction(`Valider ${euros(montantCents)} de missions pour ${nom} ? Elles deviendront payables (versement séparé).`, async () => {
    try{
      const r = await fetch(API('admin-virements'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'valider', transporteur_id:id})});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      TAB_AUTO_REFRESH[CURRENT_TAB]?.();
      showToast(`${d.missions_validees} mission(s) validée(s)`, 'success');
    }catch(e){ showToast(e.message, 'error'); }
  }, {yesLabel:'Valider'});
}
async function loadTransporteursRevenus(silent){
  const zone = document.getElementById('transp-view-content');
  if(!zone) return;
  if(!silent) zone.innerHTML = loading();
  try{
    const r = await fetch(API('admin-virements'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'summary'})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    const transporteurs = (d.transporteurs||[]).filter(t => !isTestTransporteur(t));
    if(!transporteurs.length){ zone.innerHTML = '<p class="empty">Aucun transporteur.</p>'; return; }
    zone.innerHTML = sortParUrgenceVirement(transporteurs).map(transporteurRevenusCardHtml).join('');
  }catch(e){
    zone.innerHTML = '<p class="empty">Erreur de chargement. Réessaie.</p>';
  }
}
function verserMaintenant(id, nom, montantCents){
  const message = montantCents > 0
    ? `Confirmer que ${euros(montantCents)} ont bien été versés à ${nom} ? Cette action est irréversible.`
    : `${nom} a demandé un virement, mais il n'y a plus rien à lui verser (missions déjà réglées entre-temps ?). Marquer sa demande comme réglée pour faire disparaître l'alerte ?`;
  confirmAction(message, async () => {
    try{
      const r = await fetch(API('admin-virements'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'verser_maintenant', transporteur_id:id})});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      TAB_AUTO_REFRESH[CURRENT_TAB]?.(); // rafraîchit la vue courante, qu'on soit dans Transporteurs ou dans Virements
      loadAlerts();
      showToast(d.montant_cents>0 ? `${euros(d.montant_cents)} marqués comme versés` : 'Demande de virement réglée', 'success');
    }catch(e){ showToast(e.message, 'error'); }
  }, {danger:true, yesLabel: montantCents>0 ? 'Confirmer le virement' : 'Marquer comme réglée'});
}
// Prime de fin de saison (demande d'Aly, 2026-08-17) : bonus ponctuel pour un
// mois donné, distinct de la rémunération au barème par mission — s'ajoute
// simplement au montant "à verser" (même mécanique que "Mission libre",
// voir admin-virements.js action 'creer_prime'). Envoie automatiquement un
// email de félicitations au transporteur avec ses stats du mois, s'il a une
// adresse email enregistrée sur sa fiche.
function openPrimeModal(transporteurId, transporteurNom){
  closeModal();
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'modal-overlay-el';
  const now = new Date();
  const defaultMois = now.getFullYear() + '-' + String(now.getMonth()+1).padStart(2,'0');
  overlay.innerHTML = `
    <div class="modal-box" style="max-width:420px">
      <h2 style="margin-bottom:6px">${IC_TROPHY} Prime de fin de saison</h2>
      <p class="sub" style="margin-bottom:16px">Pour ${escHtml(transporteurNom)}. S'ajoute automatiquement à son solde à verser. Un email de félicitations avec ses statistiques du mois lui est envoyé s'il a une adresse email enregistrée.</p>
      <label for="prime-mois">Mois concerné</label>
      <input type="month" id="prime-mois" value="${defaultMois}"/>
      <label for="prime-montant" style="margin-top:10px">Montant de la prime (€)</label>
      <input type="number" id="prime-montant" min="0" step="1" placeholder="ex. 150"/>
      <div class="err" id="prime-err"></div>
      <div class="modal-actions" style="margin-top:16px">
        <button class="btn btn-grey">Annuler</button>
        <button class="btn btn-blue">Créditer la prime</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  overlay.addEventListener('click', e => { if(e.target===overlay) closeModal(); });
  const [cancelBtn, okBtn] = overlay.querySelectorAll('.modal-actions .btn');
  cancelBtn.onclick = closeModal;
  okBtn.onclick = async () => {
    const errEl = document.getElementById('prime-err');
    errEl.style.display = 'none';
    const mois = document.getElementById('prime-mois').value;
    const montant = parseFloat(document.getElementById('prime-montant').value);
    if(!mois){ errEl.textContent = 'Choisis le mois concerné.'; errEl.style.display = 'block'; return; }
    if(!Number.isFinite(montant) || montant <= 0){ errEl.textContent = 'Montant invalide.'; errEl.style.display = 'block'; return; }
    okBtn.disabled = true;
    try{
      const r = await fetch(API('admin-virements'), {method:'POST', headers:authHeaders(), body:JSON.stringify({
        action: 'creer_prime', transporteur_id: transporteurId, mois, montant_cents: Math.round(montant*100),
      })});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      closeModal();
      TAB_AUTO_REFRESH[CURRENT_TAB]?.();
      const emailTxt = !d.a_email
        ? " — ce transporteur n'a pas d'adresse email enregistrée, aucun mail envoyé."
        : (d.email_envoye ? ' — email de félicitations envoyé.' : ' — le mail de félicitations n\'a pas pu partir, vérifie son adresse email.');
      showToast(`Prime de ${euros(Math.round(montant*100))} créditée pour ${d.mois_label}${emailTxt}`, (d.a_email && !d.email_envoye) ? 'error' : 'success');
    }catch(e){
      errEl.textContent = e.message; errEl.style.display = 'block';
      okBtn.disabled = false;
    }
  };
}

// ── PARTENAIRES (conciergeries, apporteurs d'affaires) ───────────────────────
// Même principe que l'onglet Transporteurs ci-dessus (équipe + revenus), mais
// pour les partenaires qui apportent des clients via leur lien d'affiliation
// et touchent une commission (voir api/admin-partenaires.js, migration_partenaires.sql).
let PARTENAIRES_VIEW = 'equipe';
let PARTENAIRES_CACHE = [];
function loadPartenairesTab(silent){
  const zone = document.getElementById('tab-partenaires');
  // silent (retour sur l'onglet déjà visité) : même principe que
  // loadTransporteursTab ci-dessus — la coquille existe déjà.
  if(!silent || !document.getElementById('part-view-content')){
    zone.innerHTML = `
      <div class="periods" style="margin-bottom:16px">
        <button class="${PARTENAIRES_VIEW==='equipe'?'on':''}" onclick="setPartenairesView('equipe')">${IC_HANDSHAKE} Ambassadeurs</button>
        <button class="${PARTENAIRES_VIEW==='revenus'?'on':''}" onclick="setPartenairesView('revenus')">${IC_EURO} Revenus</button>
      </div>
      <div id="part-view-content">${loading()}</div>`;
  }
  if(PARTENAIRES_VIEW==='equipe') loadPartenairesEquipe(silent); else loadPartenairesRevenus(silent);
}
function setPartenairesView(view){ PARTENAIRES_VIEW = view; loadPartenairesTab(); }

function partenaireLinkFor(code){ return location.origin + '/?p=' + encodeURIComponent(code); }
function copyText(label, text){
  if(navigator.clipboard){
    navigator.clipboard.writeText(text).then(()=>showToast(label+' copié', 'success')).catch(()=>showInfo(label, text));
  }else{
    showInfo(label, text);
  }
}
function copyPartenaireLink(code){ copyText('Lien', partenaireLinkFor(code)); }
// Espaces tous les 4 caractères — juste pour l'affichage, jamais stocké ainsi
// (l'API garde l'IBAN compact, plus simple à réutiliser plus tard avec une
// vraie API de virement).
function formatIban(iban){ return (iban||'').replace(/(.{4})/g,'$1 ').trim(); }

// Un partenaire qui a des réservations aujourd'hui/ce mois — recalculé à
// chaque chargement à partir de l'historique réel, jamais un compteur stocké
// à part : le total ne peut donc jamais désynchroniser de la réalité.
function partenaireKpi(reservations){
  const todayStr = todayParisStr();
  const monthStr = todayStr.slice(0,7);
  let ajd = 0, mois = 0, ajdN = 0, moisN = 0;
  (reservations||[]).forEach(r => {
    const day = (r.created_at||'').slice(0,10);
    if(day === todayStr){ ajd += r.commission_cents||0; ajdN++; }
    if(day.slice(0,7) === monthStr){ mois += r.commission_cents||0; moisN++; }
  });
  return {ajd, mois, ajdN, moisN};
}
// Bloc RIB réutilisé dans le dossier partenaire (onglet Partenaires) et dans
// l'onglet général Virements — un partenaire sans RIB enregistré affiche une
// invite à le compléter plutôt qu'un bloc vide.
function ribBlockHtml(p){
  if(!p.iban && !p.bic && !p.titulaire_compte){
    return `<div class="row-meta" style="margin:10px 0;color:var(--amber)">${IC_WARN} Aucun RIB enregistré — ajoute-le depuis l'onglet Équipe (${IC_EDIT} Modifier) pour préparer le virement.</div>`;
  }
  return `
    <div class="card" style="padding:14px 16px;margin:10px 0;background:var(--bg);box-shadow:none">
      <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--grey-soft);margin-bottom:8px">${IC_CARD} RIB — pour le virement</div>
      ${p.titulaire_compte?`<div class="row-meta">Titulaire : <strong>${escHtml(p.titulaire_compte)}</strong></div>`:''}
      ${p.iban?`<div class="row-meta" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">IBAN : <strong style="font-family:monospace">${escHtml(formatIban(p.iban))}</strong> <button class="btn btn-grey" style="padding:2px 10px;font-size:11px;width:auto;min-height:auto" onclick="copyText('IBAN','${escHtml(p.iban)}')">Copier</button></div>`:''}
      ${p.bic?`<div class="row-meta" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">BIC : <strong style="font-family:monospace">${escHtml(p.bic)}</strong> <button class="btn btn-grey" style="padding:2px 10px;font-size:11px;width:auto;min-height:auto" onclick="copyText('BIC','${escHtml(p.bic)}')">Copier</button></div>`:''}
    </div>`;
}

async function loadPartenairesEquipe(silent){
  const zone = document.getElementById('part-view-content');
  if(!zone) return;
  if(!silent) zone.innerHTML = loading();
  try{
    const r = await fetch(API('admin-partenaires'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list'})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    PARTENAIRES_CACHE = d.partenaires || [];

    // Actifs d'abord — même logique que l'onglet Transporteurs (Équipe) :
    // un ambassadeur désactivé se noyait sinon au milieu de ceux encore
    // apporteurs d'affaires.
    const partenairesTries = [...PARTENAIRES_CACHE].sort((a,b) => (a.actif===b.actif) ? 0 : (a.actif ? -1 : 1));
    const list = partenairesTries.map(p => `
      <div class="row-item" style="${p.actif?'':'opacity:.6'}">
        <div class="row-top">
          <span class="row-title">${escHtml(p.nom)}</span>
          <span class="chip ${p.actif?'actif':'inactif'}">${p.actif?'actif':'inactif'}</span>
        </div>
        <div class="row-meta">${escHtml(p.contact_nom||'—')}${p.telephone?' · '+escHtml(p.telephone):''}${p.email?' · '+escHtml(p.email):''}</div>
        <div class="row-meta">Code personnel : <strong>${escHtml(p.pin)}</strong> · Commission : <strong>${p.taux_commission_pct}%</strong> · ${p.iban?IC_CHECK+' RIB enregistré':IC_WARN+' Pas de RIB'}</div>
        <div class="row-meta" style="word-break:break-all">${IC_LINK} ${escHtml(partenaireLinkFor(p.code))}</div>
        <div class="row-actions">
          <button class="btn btn-blue" onclick="copyPartenaireLink('${escHtml(p.code)}')">Copier le lien</button>
          <button class="btn ${p.actif?'btn-grey':'btn-green'}" onclick="togglePartenaire(${p.id}, ${!p.actif}, this)">${p.actif?'Désactiver':IC_CHECK+' Réactiver'}</button>
          <button class="btn btn-blue" onclick="editPartenaireFiche(${p.id})">${IC_EDIT} Modifier</button>
          <details class="more-actions" style="margin-left:auto">
            <summary title="Plus d'actions">⋯</summary>
            <div class="more-actions-menu">
              <button onclick="resetPartenairePin(${p.id})">Changer le code personnel</button>
              <button class="danger" onclick="deletePartenaire(${p.id}, '${escHtml(p.nom).replace(/'/g,"\\'")}')">${IC_TRASH} Supprimer</button>
            </div>
          </details>
        </div>
      </div>`).join('') || '<p class="empty">Aucun ambassadeur.</p>';

    zone.innerHTML = list + `
      <div class="card">
        <h2>Ajouter un ambassadeur</h2>
        <p class="sub" style="margin-top:2px">Une conciergerie ou toute entreprise qui t'apporte des clients — elle touche une commission sur chaque réservation faite depuis son lien.</p>
        <label for="p-nom">Nom (conciergerie/entreprise)</label>
        <input type="text" id="p-nom" placeholder="Conciergerie Azur"/>
        <label for="p-contact">Personne de contact</label>
        <input type="text" id="p-contact" placeholder="Julie"/>
        <label for="p-tel">Téléphone</label>
        <input type="tel" id="p-tel" placeholder="06…"/>
        <label for="p-email">Email</label>
        <input type="text" id="p-email" placeholder="contact@conciergerie.fr"/>
        <label for="p-taux">Commission (%)</label>
        <input type="text" id="p-taux" inputmode="numeric" value="10"/>
        <p class="sub" style="margin:14px 0 0;font-size:12px">RIB (facultatif — tu peux l'ajouter plus tard) : pour préparer le virement du moment venu.</p>
        <label for="p-titulaire" style="margin-top:10px">Titulaire du compte</label>
        <input type="text" id="p-titulaire" placeholder="Nom sur le compte bancaire"/>
        <label for="p-iban" style="margin-top:12px">IBAN</label>
        <input type="text" id="p-iban" placeholder="FR76 XXXX XXXX XXXX XXXX XXXX XXX"/>
        <label for="p-bic" style="margin-top:12px">BIC</label>
        <input type="text" id="p-bic" placeholder="XXXXXXXX"/>
        <button class="btn btn-blue btn-block" style="margin-top:16px" onclick="addPartenaire()">Ajouter</button>
        <div class="err" id="part-err"></div>
      </div>`;
  }catch(e){
    zone.innerHTML = '<p class="empty">Erreur de chargement. Réessaie.</p>';
  }
}
async function addPartenaire(){
  const nom = document.getElementById('p-nom').value.trim();
  const errEl = document.getElementById('part-err');
  errEl.style.display='none';
  if(!nom){ errEl.textContent='Nom requis'; errEl.style.display='block'; return; }
  const contact_nom = document.getElementById('p-contact').value.trim();
  const telephone = document.getElementById('p-tel').value.trim();
  const email = document.getElementById('p-email').value.trim();
  const taux_commission_pct = parseInt(document.getElementById('p-taux').value) || 10;
  const titulaire_compte = document.getElementById('p-titulaire').value.trim();
  const iban = document.getElementById('p-iban').value.trim();
  const bic = document.getElementById('p-bic').value.trim();
  try{
    const r = await fetch(API('admin-partenaires'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'create', nom, contact_nom, telephone, email, taux_commission_pct, titulaire_compte, iban, bic})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    loadPartenairesEquipe();
    const emailNote = email ? `Un email avec ces infos vient de lui être envoyé automatiquement à ${email}.\n\n` : "Pas d'email enregistré — transmets-lui ces infos toi-même :\n\n";
    showInfo('Ambassadeur ajouté', `${emailNote}Lien à mettre sur son site :\n${partenaireLinkFor(d.code)}\n\nCode personnel pour se connecter sur /partenaire :\n${d.pin}`, () => popupParrainage(d.parrainage, nom));
  }catch(e){
    errEl.textContent = e.message; errEl.style.display='block';
  }
}
/* Fiche créée ou activée : le serveur a reconnu un parrainage en attente
   (même téléphone ou même commerce) et l'a passé à « signé ». */
function popupParrainage(p, nom){
  if(!p) return;
  showInfo('🎁 Parrainage détecté', `${nom || p.commerce} a été parrainé par ${p.parrain_nom || '—'}.\n\nParrainage activé. Le parrain est prévenu.\n\nÀ sa 1re location, tu recevras une notification « À verser » :\n50 € au parrain\n+ 50 € à ${nom || p.commerce}.`);
}
function deletePartenaire(id, nom){
  confirmAction(`Supprimer définitivement ${nom} ? S'il a des réservations ou virements liés, il sera désactivé à la place (pour garder l'historique).`, async () => {
    try{
      const r = await fetch(API('admin-partenaires'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'delete', id})});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      loadPartenairesEquipe();
      showToast(d.deactivated ? d.error : 'Ambassadeur supprimé', d.deactivated ? 'info' : 'success');
    }catch(e){ showToast(e.message, 'error'); }
  }, {danger:true});
}
async function togglePartenaire(id, actif, btnEl){
  if(btnEl) btnEl.disabled = true;
  try{
    const r = await fetch(API('admin-partenaires'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'update', id, actif})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    loadPartenairesEquipe();
    popupParrainage(d.parrainage, (PARTENAIRES_CACHE.find(x => x.id === id) || {}).nom);
  }catch(e){
    if(btnEl) btnEl.disabled = false;
    showToast(e.message, 'error');
  }
}
function resetPartenairePin(id){
  const p = PARTENAIRES_CACHE.find(x => x.id === id);
  confirmAction('Régénérer le code personnel de connexion ? L\'ancien code cessera de fonctionner immédiatement.', async () => {
    try{
      const _arr1 = new Uint32Array(1); crypto.getRandomValues(_arr1); const newPin = String(100000 + (_arr1[0] % 900000));
      const r = await fetch(API('admin-partenaires'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'update', id, pin:newPin})});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      loadPartenairesEquipe();
      const emailNote = p&&p.email ? `Un email vient de lui être envoyé automatiquement à ${p.email}.\n\n` : "Pas d'email enregistré — communique-le-lui toi-même.\n\n";
      showInfo('Code personnel changé', `${emailNote}Nouveau code :\n\n${newPin}`);
    }catch(e){ showToast(e.message, 'error'); }
  });
}
function editPartenaireFiche(id){
  const p = PARTENAIRES_CACHE.find(x => x.id === id);
  if(!p) return;
  closeModal();
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'modal-overlay-el';
  overlay.innerHTML = `
    <div class="modal-box" style="max-width:420px;max-height:90vh;overflow-y:auto">
      <h2 style="margin-bottom:14px">${IC_EDIT} Fiche — ${escHtml(p.nom)}</h2>
      <label for="fp-nom">Nom</label>
      <input type="text" id="fp-nom" value="${escHtml(p.nom||'')}"/>
      <label for="fp-contact" style="margin-top:12px">Personne de contact</label>
      <input type="text" id="fp-contact" value="${escHtml(p.contact_nom||'')}"/>
      <label for="fp-tel" style="margin-top:12px">Téléphone</label>
      <input type="tel" id="fp-tel" value="${escHtml(p.telephone||'')}"/>
      <label for="fp-email" style="margin-top:12px">Email</label>
      <input type="text" id="fp-email" value="${escHtml(p.email||'')}"/>
      <label for="fp-taux" style="margin-top:12px">Commission (%)</label>
      <input type="text" id="fp-taux" inputmode="numeric" value="${p.taux_commission_pct}"/>
      <p class="sub" style="margin:14px 0 0;font-size:12px">RIB — pour préparer le virement du moment venu.</p>
      <label for="fp-titulaire" style="margin-top:10px">Titulaire du compte</label>
      <input type="text" id="fp-titulaire" value="${escHtml(p.titulaire_compte||'')}" placeholder="Nom sur le compte bancaire"/>
      <label for="fp-iban" style="margin-top:12px">IBAN</label>
      <input type="text" id="fp-iban" value="${escHtml(p.iban||'')}" placeholder="FR76 XXXX XXXX XXXX XXXX XXXX XXX"/>
      <label for="fp-bic" style="margin-top:12px">BIC</label>
      <input type="text" id="fp-bic" value="${escHtml(p.bic||'')}" placeholder="XXXXXXXX"/>
      <div class="modal-actions" style="margin-top:18px">
        <button class="btn btn-grey">Annuler</button>
        <button class="btn btn-blue">Enregistrer</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const [cancelBtn, okBtn] = overlay.querySelectorAll('.modal-actions .btn');
  cancelBtn.onclick = closeModal;
  okBtn.onclick = async () => {
    const nom = document.getElementById('fp-nom').value.trim();
    if(!nom){ showToast('Le nom ne peut pas être vide', 'error'); return; }
    okBtn.disabled = true;
    try{
      const r = await fetch(API('admin-partenaires'), {method:'POST', headers:authHeaders(), body:JSON.stringify({
        action:'update', id:p.id,
        nom,
        contact_nom: document.getElementById('fp-contact').value.trim(),
        telephone:   document.getElementById('fp-tel').value.trim(),
        email:       document.getElementById('fp-email').value.trim(),
        taux_commission_pct: parseInt(document.getElementById('fp-taux').value)||0,
        titulaire_compte: document.getElementById('fp-titulaire').value.trim(),
        iban: document.getElementById('fp-iban').value.trim(),
        bic:  document.getElementById('fp-bic').value.trim(),
      })});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      closeModal();
      loadPartenairesEquipe();
      showToast('Fiche mise à jour', 'success');
      popupParrainage(d.parrainage, nom);
    }catch(e){
      okBtn.disabled = false;
      showToast(`Non enregistré : ${e.message}`, 'error');
    }
  };
}

// Extrait pour être réutilisé tel quel dans l'onglet général 💶 Virements
// (voir loadVirementsTab) — un seul rendu, jamais deux versions qui pourraient diverger.
function partenaireRevenusCardHtml(p){
  const resasHtml = p.reservations.length ? p.reservations.map(r => `
    <div class="row-item" style="padding:12px 14px;margin-bottom:8px">
      <div class="row-top">
        <span class="row-title" style="font-size:13px">${escHtml(r.client||'—')}${(r.ref && !isInternalRef(r.ref))?' · '+escHtml(r.ref):''}</span>
        <span class="chip ${r.payee?'actif':'en_attente'}">${r.payee?'Versé':'À verser'}</span>
      </div>
      <div class="row-meta">${r.created_at?frDate(r.created_at.slice(0,10)):'—'} · ${euros(r.montant_cents)} réservés → ${euros(r.commission_cents)} de commission</div>
    </div>`).join('') : '';
  // Rappel qu'un virement à un partenaire est une prestation entre deux
  // entreprises — une facture de sa part est normalement attendue en face.
  const virementsHtml = (p.virements||[]).length ? (p.virements||[]).map(v => `
    <div class="row-item" style="padding:12px 14px;margin-bottom:8px">
      <div class="row-top">
        <span class="row-title" style="font-size:13px">${v.verse_at?frDate(v.verse_at.slice(0,10)):'—'} · ${euros(v.montant_cents)}</span>
        <button class="btn ${v.facture_recue?'btn-green':'btn-grey'}" style="padding:3px 10px;font-size:11px;width:auto;min-height:auto" onclick="toggleFactureRecue(${v.id}, this)">${v.facture_recue?IC_CHECK+' Facture reçue':IC_WARN+' Facture à demander'}</button>
      </div>
    </div>`).join('') : '';
  // Réconciliation : commission déjà versée pour une réservation ensuite
  // annulée/remboursée — l'argent est sorti pour un service qui n'a
  // finalement pas eu lieu, à régler manuellement (voir migration_partenaires_litiges.sql).
  const litigesHtml = (p.litiges||[]).length ? `
    <div class="row-meta" style="background:var(--red-bg);color:var(--red);border-radius:8px;padding:10px 12px;margin-bottom:14px;font-weight:700">
      ${IC_WARN} ${p.litiges.length} réservation${p.litiges.length>1?'s':''} annulée${p.litiges.length>1?'s':''}/remboursée${p.litiges.length>1?'s':''} après paiement de la commission — ${euros(p.a_recuperer_cents)} à récupérer ou déduire du prochain virement
      <div style="margin-top:8px;font-weight:400">
        ${p.litiges.map(l => `
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 0;border-top:1px solid rgba(14,31,53,.08)">
            <span>${escHtml(l.client||'—')}${(l.ref && !isInternalRef(l.ref))?' · '+escHtml(l.ref):''} · ${euros(l.commission_cents)}</span>
            <button class="btn btn-grey" style="padding:3px 10px;font-size:11px;width:auto;min-height:auto" onclick="resoudreLitige(${l.id}, this)">Marquer réglé</button>
          </div>`).join('')}
      </div>
    </div>` : '';
  const kpi = partenaireKpi(p.reservations);
  const totalGenere = p.non_verse_cents + p.verse_cents;
  return `
    <div class="card">
      <div class="row-top" style="margin-bottom:14px">
        <h2 style="margin:0">${IC_HANDSHAKE} ${escHtml(p.nom)}</h2>
        <span class="chip ${p.actif?'actif':'annulee'}">${p.actif?'actif':'inactif'}</span>
      </div>
      <div class="stat-grid" style="margin-bottom:14px">
        <div class="stat-tile"><div class="n" style="color:var(--green)">${euros(kpi.ajd)}</div><div class="l">Commission aujourd'hui · ${kpi.ajdN} résa.</div></div>
        <div class="stat-tile"><div class="n" style="color:var(--green)">${euros(kpi.mois)}</div><div class="l">Commission ce mois · ${kpi.moisN} résa.</div></div>
        <div class="stat-tile" style="grid-column:1/-1"><div class="n">${euros(totalGenere)}</div><div class="l">Commission générée au total (${p.reservations.length} réservation${p.reservations.length>1?'s':''})</div></div>
      </div>
      <div class="resa-bottom" style="margin-bottom:14px">
        <span class="resa-price" style="${p.non_verse_cents>0?'color:var(--red)':''}">${euros(p.non_verse_cents)}<span style="font-family:var(--body);font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.03em;color:var(--grey-soft);display:block;margin-top:2px">À verser</span>${p.mois_en_cours_cents>0?`<span style="font-family:var(--body);font-size:10.5px;color:var(--grey-soft);display:block;margin-top:2px">+ ${euros(p.mois_en_cours_cents)} ce mois-ci · versés entre le 1er et le 5 du mois prochain</span>`:''}</span>
        <span class="resa-sub">${euros(p.verse_cents)} déjà versés</span>
      </div>
      ${p.demande_en_cours?`<div class="row-meta" style="color:var(--amber);font-weight:700;margin-bottom:10px">${IC_BELL} Virement demandé par l'ambassadeur</div>`:''}
      ${litigesHtml}
      ${ribBlockHtml(p)}
      ${p.non_verse_cents>0
        ?`<button class="btn btn-green btn-block" onclick="verserPartenaireMaintenant(${p.id}, '${escHtml(p.nom).replace(/'/g,"\\'")}', ${p.non_verse_cents})">${IC_CHECK} Marquer comme versé (${euros(p.non_verse_cents)})</button>`
        :(p.demande_en_cours?`<button class="btn btn-grey btn-block" onclick="verserPartenaireMaintenant(${p.id}, '${escHtml(p.nom).replace(/'/g,"\\'")}', 0)">Marquer la demande comme réglée (rien à verser)</button>`:'')}
      ${p.reservations.length?`
      <details style="margin-top:12px">
        <summary style="cursor:pointer;font-weight:700;font-size:13px;color:var(--blue)">Historique complet (${p.reservations.length} réservation${p.reservations.length>1?'s':''})</summary>
        <div style="margin-top:12px">${resasHtml}</div>
      </details>`:'<p class="row-meta" style="margin-top:8px">Aucune réservation confirmée pour l\'instant.</p>'}
      ${(p.virements||[]).length?`
      <details style="margin-top:8px">
        <summary style="cursor:pointer;font-weight:700;font-size:13px;color:var(--blue)">Virements déjà versés (${p.virements.length}) — factures</summary>
        <div style="margin-top:12px">${virementsHtml}</div>
      </details>`:''}
    </div>`;
}
async function toggleFactureRecue(id, btnEl){
  if(btnEl) btnEl.disabled = true;
  try{
    const r = await fetch(API('admin-partenaire-virements'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'toggle_facture', id})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    TAB_AUTO_REFRESH[CURRENT_TAB]?.();
  }catch(e){
    if(btnEl) btnEl.disabled = false;
    showToast(e.message, 'error');
  }
}
// Pas de confirmation : simple repère administratif qui ne modifie ni la
// réservation ni l'argent déjà versé — le disabled sur btnEl protège déjà
// contre un double-clic (audit UX du 2026-07-27).
async function resoudreLitige(id, btnEl){
  if(btnEl) btnEl.disabled = true;
  try{
    const r = await fetch(API('admin-partenaire-virements'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'resoudre_litige', id})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    TAB_AUTO_REFRESH[CURRENT_TAB]?.();
    loadAlerts();
    showToast('Litige marqué comme réglé', 'success');
  }catch(e){
    if(btnEl) btnEl.disabled = false;
    showToast(e.message, 'error');
  }
}
async function loadPartenairesRevenus(silent){
  const zone = document.getElementById('part-view-content');
  if(!zone) return;
  if(!silent) zone.innerHTML = loading();
  try{
    const r = await fetch(API('admin-partenaire-virements'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'summary'})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    const partenaires = d.partenaires || [];
    if(!partenaires.length){ zone.innerHTML = '<p class="empty">Aucun ambassadeur.</p>'; return; }
    zone.innerHTML = sortParUrgenceVirement(partenaires).map(partenaireRevenusCardHtml).join('');
  }catch(e){
    zone.innerHTML = '<p class="empty">Erreur de chargement. Réessaie.</p>';
  }
}
function verserPartenaireMaintenant(id, nom, montantCents){
  const message = montantCents > 0
    ? `Confirmer que ${euros(montantCents)} ont bien été versés à ${nom} ? Cette action est irréversible. Pense à lui demander une facture correspondant à ce montant (tu pourras cocher "Facture reçue" une fois arrivée).`
    : `${nom} a demandé un virement, mais il n'y a plus rien à lui verser (commissions déjà réglées entre-temps ?). Marquer sa demande comme réglée pour faire disparaître l'alerte ?`;
  confirmAction(message, async () => {
    try{
      const r = await fetch(API('admin-partenaire-virements'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'verser_maintenant', partenaire_id:id})});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      TAB_AUTO_REFRESH[CURRENT_TAB]?.(); // rafraîchit la vue courante, qu'on soit dans Partenaires ou dans Virements
      loadAlerts();
      showToast(d.montant_cents>0 ? `${euros(d.montant_cents)} marqués comme versés` : 'Demande de virement réglée', 'success');
    }catch(e){ showToast(e.message, 'error'); }
  }, {danger:true, yesLabel: montantCents>0 ? 'Confirmer le virement' : 'Marquer comme réglée'});
}

// ── VIREMENTS (vue consolidée) ────────────────────────────────────────────────
// Un seul endroit pour voir tout ce qu'il y a à payer — transporteurs ET
// partenaires — plutôt que de devoir passer par deux onglets séparés.
// Réutilise exactement les mêmes cartes que Transporteurs→Revenus et
// Partenaires→Revenus (transporteurRevenusCardHtml / partenaireRevenusCardHtml)
// pour ne jamais afficher deux versions différentes du même chiffre.
async function loadVirementsTab(silent){
  const zone = document.getElementById('tab-virements');
  if(!silent) zone.innerHTML = loading();
  try{
    const [tr, pr] = await Promise.all([
      fetch(API('admin-virements'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'summary'})}),
      fetch(API('admin-partenaire-virements'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'summary'})}),
    ]);
    const td = await tr.json();
    const pd = await pr.json();
    if(!tr.ok) throw new Error(td.error||'Erreur');
    if(!pr.ok) throw new Error(pd.error||'Erreur');

    const transporteurs = (td.transporteurs||[]).filter(t => !isTestTransporteur(t));
    const partenaires   = pd.partenaires || [];
    const aVerserTransp = transporteurs.reduce((s,t)=>s+(t.non_verse_cents||0),0);
    const aVerserPart   = partenaires.reduce((s,p)=>s+(p.non_verse_cents||0),0);
    const aRecuperer    = partenaires.reduce((s,p)=>s+(p.a_recuperer_cents||0),0);

    const sommaireHtml = `
      <div class="stat-grid" style="margin-bottom:20px">
        <div class="stat-tile"><div class="n" style="${aVerserTransp>0?'color:var(--red)':''}">${euros(aVerserTransp)}</div><div class="l">À verser · transporteurs</div></div>
        <div class="stat-tile"><div class="n" style="${aVerserPart>0?'color:var(--red)':''}">${euros(aVerserPart)}</div><div class="l">À verser · ambassadeurs</div></div>
        ${aRecuperer>0?`<div class="stat-tile" style="grid-column:1/-1"><div class="n" style="color:var(--red)">${euros(aRecuperer)}</div><div class="l">${IC_WARN} Commissions versées à récupérer (résas annulées/remboursées)</div></div>`:''}
      </div>
      <button class="btn btn-grey" style="margin-bottom:20px" onclick="openFacturesTransporteursModal()">${IC_RECEIPT} Factures transporteurs</button>`;

    const transpSection = `
      <div class="section-title" style="margin-top:0"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0;opacity:.8"><rect x="1" y="6" width="14" height="11" rx="1"/><path d="M15 9h4l3 3v5h-7z"/><circle cx="6" cy="19" r="2"/><circle cx="17.5" cy="19" r="2"/></svg> Transporteurs</div>
      ${transporteurs.length ? sortParUrgenceVirement(transporteurs).map(transporteurRevenusCardHtml).join('') : '<p class="empty">Aucun transporteur.</p>'}`;

    const partSection = `
      <div class="section-title">${IC_HANDSHAKE} Ambassadeurs</div>
      ${partenaires.length ? sortParUrgenceVirement(partenaires).map(partenaireRevenusCardHtml).join('') : '<p class="empty">Aucun ambassadeur.</p>'}`;

    zone.innerHTML = sommaireHtml + transpSection + partSection;
  }catch(e){
    zone.innerHTML = '<p class="empty">Erreur de chargement. Réessaie.</p>';
  }
}

// ── Factures transporteurs (Module facture hebdomadaire, 2026-08-17) ──────────
// Espace dédié où l'admin retrouve chaque facture qu'un transporteur a
// générée depuis son propre espace ("Facture de la semaine") — en PDF
// téléchargeable instantanément, filtrable par transporteur. Ouvrable soit
// globalement (bouton en haut de l'onglet Virements), soit pré-filtré depuis
// la carte d'un transporteur précis ("🧾 Voir ses factures").
async function openFacturesTransporteursModal(preselectTransporteurId){
  closeModal();
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'modal-overlay-el';
  overlay.innerHTML = `<div class="modal-box" style="max-width:580px;max-height:90vh;overflow-y:auto">
    <h2 style="margin-bottom:4px">${IC_RECEIPT} Factures transporteurs</h2>
    <p class="sub" style="margin-bottom:14px">Générées automatiquement par les transporteurs, une par semaine.</p>
    <div style="display:flex;gap:8px;margin-bottom:14px">
      <select id="factt-vue" style="flex:1"><option value="liste">Par facture</option><option value="recap">Récap par période</option></select>
      <select id="factt-filtre" style="flex:1"></select>
      <select id="factt-periode" class="hidden" style="flex:1">
        <option value="mois_actuel">Ce mois-ci</option>
        <option value="mois_dernier">Mois dernier</option>
        <option value="trimestre_actuel">Ce trimestre</option>
        <option value="trimestre_dernier">Trimestre dernier</option>
      </select>
    </div>
    <div id="factt-body">${loading()}</div>
    <div class="modal-actions" style="margin-top:18px"><button class="btn btn-grey">Fermer</button></div>
  </div>`;
  document.body.appendChild(overlay);
  overlay.addEventListener('click', e => { if(e.target===overlay) closeModal(); });
  overlay.querySelector('.modal-actions .btn').onclick = closeModal;
  try{
    const r = await fetch(API('admin-virements'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list_factures_transporteur'})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    FACTURES_TRANSPORTEUR_CACHE = d.factures || [];
    // Par id, jamais par nom (deux transporteurs peuvent porter le même
    // prénom/nom — filtrer par chaîne mélangerait alors leurs factures,
    // trouvé en revue de code du 2026-08-17).
    const transpById = new Map();
    FACTURES_TRANSPORTEUR_CACHE.forEach(f => { if(f.transporteur_id!=null) transpById.set(f.transporteur_id, f.transporteur?.nom||'—'); });
    const filtreSel = document.getElementById('factt-filtre');
    const vueSel = document.getElementById('factt-vue');
    const periodeSel = document.getElementById('factt-periode');
    if(filtreSel){
      const entries = [...transpById.entries()].sort((a,b) => a[1].localeCompare(b[1]));
      filtreSel.innerHTML = `<option value="">Tous les transporteurs</option>` +
        entries.map(([id,nom]) => `<option value="${id}" ${id===preselectTransporteurId?'selected':''}>${escHtml(nom)}</option>`).join('');
    }
    const renderCurrent = () => {
      if(vueSel.value === 'recap') renderFacturesRecap(periodeSel.value);
      else renderFacturesTransporteurList(filtreSel.value);
    };
    vueSel.onchange = () => {
      const isRecap = vueSel.value === 'recap';
      filtreSel.classList.toggle('hidden', isRecap);
      periodeSel.classList.toggle('hidden', !isRecap);
      renderCurrent();
    };
    filtreSel.onchange = renderCurrent;
    periodeSel.onchange = renderCurrent;
    renderCurrent();
  }catch(e){
    const body = document.getElementById('factt-body');
    if(body) body.innerHTML = `<p class="empty">Erreur : ${escHtml(e.message)}</p>`;
  }
}
function renderFacturesTransporteurList(filtreId){
  const zone = document.getElementById('factt-body');
  if(!zone) return;
  const filtreIdNum = filtreId ? parseInt(filtreId) : null;
  const list = FACTURES_TRANSPORTEUR_CACHE.filter(f => !filtreIdNum || f.transporteur_id === filtreIdNum);
  if(!list.length){ zone.innerHTML = '<p class="empty">Aucune facture pour l\'instant.</p>'; return; }
  const frDateCourte = iso => new Date(iso+'T12:00:00').toLocaleDateString('fr-FR', {day:'numeric', month:'short'});
  zone.innerHTML = `<div class="card vlist">${list.map(f => `
    <div class="vrow" style="align-items:flex-start">
      <span>
        <div style="font-weight:700">${escHtml(f.transporteur?.nom||'—')} · ${escHtml(f.numero)}</div>
        <div class="row-meta" style="margin-top:2px">Semaine du ${frDateCourte(f.periode_debut)} au ${frDateCourte(f.periode_fin)} · ${f.nb_missions} mission${f.nb_missions>1?'s':''}</div>
        ${!f.envoyee_admin?'<div class="row-meta" style="color:var(--red)">⚠️ Email non envoyé — PDF quand même disponible ci-contre</div>':''}
        ${(!f.transporteur?.siret||!f.transporteur?.adresse_facturation)?`<div class="row-meta" style="color:var(--red)">⚠️ ${!f.transporteur?.siret&&!f.transporteur?.adresse_facturation?'SIRET et adresse':!f.transporteur?.siret?'SIRET':'Adresse'} non renseigné${!f.transporteur?.siret&&!f.transporteur?.adresse_facturation?'s':''} — facture pas légalement complète, à relancer</div>`:''}
      </span>
      <span style="text-align:right;flex-shrink:0">
        <div style="font-weight:700">${euros(f.montant_total_cents)}</div>
        <a class="btn btn-grey" style="margin-top:4px;padding:5px 10px;font-size:11.5px" href="${API('transporteur-facture-view')}?token=${f.access_token}&dl=1" target="_blank" rel="noopener">${IC_DOWNLOAD} PDF</a>
      </span>
    </div>`).join('')}</div>`;
}
// Bornes [debut, fin] (inclusives, format YYYY-MM-DD — comparables
// directement en chaîne avec periode_debut) pour chaque période du récap.
function periodeBoundsRecap(key){
  const now = new Date();
  const y = now.getFullYear(), m = now.getMonth();
  const isoD = d => d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
  if(key === 'mois_dernier'){
    const debut = new Date(y,m-1,1), fin = new Date(y,m,0);
    return { debut: isoD(debut), fin: isoD(fin), label: debut.toLocaleDateString('fr-FR',{month:'long',year:'numeric'}) };
  }
  const q = Math.floor(m/3);
  if(key === 'trimestre_actuel'){
    const debut = new Date(y,q*3,1), fin = new Date(y,q*3+3,0);
    return { debut: isoD(debut), fin: isoD(fin), label: `T${q+1} ${y}` };
  }
  if(key === 'trimestre_dernier'){
    const debut = new Date(y,q*3-3,1), fin = new Date(y,q*3,0);
    return { debut: isoD(debut), fin: isoD(fin), label: `T${Math.floor(debut.getMonth()/3)+1} ${debut.getFullYear()}` };
  }
  // 'mois_actuel' par défaut
  const debut = new Date(y,m,1), fin = new Date(y,m+1,0);
  return { debut: isoD(debut), fin: isoD(fin), label: now.toLocaleDateString('fr-FR',{month:'long',year:'numeric'}) };
}
// Récap : le TOTAL d'abord (demande d'Aly), le détail par transporteur
// ensuite — jamais l'inverse. Calculé côté client depuis FACTURES_TRANSPORTEUR_CACHE
// déjà chargé (pas de nouvel appel réseau par changement de période).
function renderFacturesRecap(periodeKey){
  const zone = document.getElementById('factt-body');
  if(!zone) return;
  const {debut, fin, label} = periodeBoundsRecap(periodeKey);
  const list = FACTURES_TRANSPORTEUR_CACHE.filter(f => f.periode_debut >= debut && f.periode_debut <= fin);
  if(!list.length){ zone.innerHTML = `<p class="empty">Aucune facture sur ${escHtml(label)}.</p>`; return; }
  const total = list.reduce((s,f)=>s+(f.montant_total_cents||0),0);
  // Regroupé par transporteur_id, jamais par nom (voir openFacturesTransporteursModal).
  const parTransp = {};
  list.forEach(f => {
    const id = f.transporteur_id;
    const g = (parTransp[id] = parTransp[id] || {nom: f.transporteur?.nom||'—', cents:0, nb:0});
    g.cents += f.montant_total_cents||0;
    g.nb += 1;
  });
  const rows = Object.values(parTransp).sort((a,b) => b.cents-a.cents);
  zone.innerHTML = `
    <div class="stat-tile" style="margin-bottom:16px;text-align:center">
      <div class="n">${euros(total)}</div>
      <div class="l">Total facturé — ${escHtml(label)} · ${list.length} facture${list.length>1?'s':''}</div>
    </div>
    <div class="card vlist">${rows.map(g => `
      <div class="vrow">
        <span>${escHtml(g.nom)}</span>
        <span style="text-align:right">
          <div style="font-weight:700">${euros(g.cents)}</div>
          <div class="row-meta">${g.nb} facture${g.nb>1?'s':''}</div>
        </span>
      </div>`).join('')}</div>`;
}

// ── INCIDENTS ─────────────────────────────────────────────────────────────────
// Historique consultable des problèmes signalés terrain — jusqu'ici alimenté
// en base mais invisible pour l'admin (juste un compteur "ouverts" sur le
// dashboard). Sert à repérer un motif récurrent (ex. une adresse où le
// digicode pose systématiquement problème).
const INCIDENT_CHIP = {nouveau:'probleme', en_analyse:'a_faire', retard_a_facturer:'a_faire', resolu:'fait', clos:'inactif'};
const INCIDENT_STATUT_LABEL = {nouveau:'Nouveau', en_analyse:'En analyse', retard_a_facturer:'Retard à facturer', resolu:'Résolu', clos:'Clos'};
const INCIDENT_TYPE_LABEL = {
  client_absent:'Client absent', acces_impossible:'Accès impossible', mauvaise_adresse:'Mauvaise adresse',
  materiel_endommage:'Matériel endommagé', probleme_technique:'Problème technique', refus_client:'Refus client',
  retard:'Retard', autre:'Autre',
};
// Suivi assurance (Module 8) — indépendant du statut de traitement de
// l'incident, surtout utile pour "Matériel endommagé" mais accessible sur
// tous les types (un incident "Autre" peut aussi donner lieu à une
// déclaration).
const ASSURANCE_STATUT_LABEL = {
  declare:'Déclaré', en_attente_reponse:'En attente de réponse', remboursee:'Remboursée', refusee:'Refusée',
};
function incidentActionsHtml(i){
  const btns = [];
  if(i.statut==='nouveau') btns.push(`<button class="btn btn-grey" onclick="updateIncidentStatut(${i.id},'en_analyse',this)">${IC_SEARCH} En analyse</button>`);
  if(!['resolu','clos'].includes(i.statut)) btns.push(`<button class="btn btn-green" onclick="updateIncidentStatut(${i.id},'resolu',this)">${IC_CHECK} Marquer résolu</button>`);
  if(i.statut==='resolu') btns.push(`<button class="btn btn-grey" onclick="updateIncidentStatut(${i.id},'clos',this)">${IC_ARCHIVE} Clore</button>`);
  btns.push(`<button class="btn btn-grey" onclick="openAssuranceModal(${i.id})">${IC_SHIELD} Assurance</button>`);
  return btns.length ? `<div class="row-actions">${btns.join('')}</div>` : '';
}
function assuranceMetaHtml(i){
  if(!i.assurance_statut || i.assurance_statut==='non_declare') return '';
  const parts = [`${IC_SHIELD} ${ASSURANCE_STATUT_LABEL[i.assurance_statut]||i.assurance_statut}`];
  if(i.assurance_montant_reclame_cents) parts.push(`réclamé ${euros(i.assurance_montant_reclame_cents)}`);
  if(i.assurance_montant_rembourse_cents) parts.push(`remboursé ${euros(i.assurance_montant_rembourse_cents)}`);
  return `<div class="row-meta">${parts.join(' · ')}</div>`;
}
function openAssuranceModal(id){
  const i = INCIDENTS_CACHE.find(x => x.id === id);
  if(!i) return;
  closeModal();
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'modal-overlay-el';
  overlay.innerHTML = `<div class="modal-box" style="max-width:420px">
    <h2>${IC_SHIELD} Dossier assurance</h2>
    <label>Statut</label>
    <select id="as-statut">
      <option value="" ${!i.assurance_statut?'selected':''}>Non déclaré</option>
      ${Object.entries(ASSURANCE_STATUT_LABEL).map(([v,l])=>`<option value="${v}" ${i.assurance_statut===v?'selected':''}>${l}</option>`).join('')}
    </select>
    <label>Montant réclamé (€)</label>
    <input type="number" id="as-reclame" min="0" step="0.01" value="${i.assurance_montant_reclame_cents?(i.assurance_montant_reclame_cents/100).toFixed(2):''}">
    <label>Montant remboursé (€)</label>
    <input type="number" id="as-rembourse" min="0" step="0.01" value="${i.assurance_montant_rembourse_cents?(i.assurance_montant_rembourse_cents/100).toFixed(2):''}">
    <label>Date de déclaration</label>
    <input type="date" id="as-date" value="${i.assurance_date_declaration||''}">
    <label>Notes</label>
    <textarea id="as-notes" rows="2">${escHtml(i.assurance_notes||'')}</textarea>
    <div class="err" id="as-err"></div>
    <div class="modal-actions">
      <button class="btn btn-grey" onclick="closeModal()">Annuler</button>
      <button class="btn btn-blue" id="as-btn" onclick="saveAssurance(${i.id})">Enregistrer</button>
    </div>
  </div>`;
  document.body.appendChild(overlay);
}
async function saveAssurance(id){
  const errEl = document.getElementById('as-err');
  const btn = document.getElementById('as-btn');
  errEl.style.display = 'none';
  const toCents = (v) => { const n = parseFloat(v); return Number.isFinite(n) && n >= 0 ? Math.round(n*100) : null; };
  btn.disabled = true;
  try{
    const r = await fetch(API('admin-incidents'), {method:'POST', headers:authHeaders(), body:JSON.stringify({
      action:'update_assurance', id,
      assurance_statut: document.getElementById('as-statut').value,
      assurance_montant_reclame_cents: toCents(document.getElementById('as-reclame').value),
      assurance_montant_rembourse_cents: toCents(document.getElementById('as-rembourse').value),
      assurance_date_declaration: document.getElementById('as-date').value || null,
      assurance_notes: document.getElementById('as-notes').value,
    })});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    closeModal();
    showToast('Dossier assurance mis à jour', 'success');
    // Le bouton peut avoir été ouvert depuis l'onglet Incidents ou depuis la
    // fiche client — on rafraîchit les deux, l'un des deux est un no-op
    // silencieux si son écran n'est pas affiché.
    if(document.getElementById('tab-incidents')) loadIncidents();
    if(CLIENT_FICHE_ID) loadClientFiche();
  }catch(e){
    errEl.textContent = e.message; errEl.style.display = 'block';
    btn.disabled = false;
  }
}
let INCIDENTS_CACHE = [];
let INCIDENTS_STATS_30J = {};
let INCIDENTS_FILTER = 'actifs';
let INCIDENTS_TYPE_FILTER = null;
// "Actifs" = pas encore réglés — un incident résolu/clos n'a plus besoin
// d'attention au jour le jour, il se range dans son propre filtre plutôt que
// de rester mélangé avec ce qui reste vraiment à traiter (même principe que
// "Actives" sur Réservations/Livraisons).
const INCIDENTS_ACTIFS_STATUTS = ['nouveau', 'en_analyse', 'retard_a_facturer'];
async function loadIncidents(silent){
  const zone = document.getElementById('tab-incidents');
  if(!silent) zone.innerHTML = loading();
  try{
    const r = await fetch(API('admin-incidents'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list'})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    INCIDENTS_CACHE = d.incidents || [];
    INCIDENTS_STATS_30J = d.par_type_30j || {};
    renderIncidents();
  }catch(e){
    zone.innerHTML = '<p class="empty">Erreur de chargement. Réessaie.</p>';
  }
}
function setIncidentsFilter(f){ INCIDENTS_FILTER = f; renderIncidents(); }
// Clic sur une tuile "Matériel endommagé (30j)" / "Retards (30j)" → filtre
// direct sur ce type d'incident (parmi les actifs) — même logique que les
// tuiles cliquables du tableau de bord Stock. Un second clic sur la même
// tuile retire le filtre plutôt que de forcer à cliquer "Tous" pour sortir.
function setIncidentsTypeFilter(type){
  INCIDENTS_FILTER = 'actifs';
  INCIDENTS_TYPE_FILTER = (INCIDENTS_TYPE_FILTER === type) ? null : type;
  renderIncidents();
}
// Âge du ticket depuis sa création — un incident "Nouveau"/"En analyse" qui
// traîne depuis plus de 48h est un vrai risque (client qui attend une
// réponse, transporteur bloqué) : sur une file d'attente comme celle-ci
// (esprit Zendesk/Intercom), l'ancienneté doit sauter aux yeux, pas juste la
// date de création brute qu'il faut soi-même comparer à aujourd'hui.
function incidentAgeHtml(i){
  const ms = Date.now() - new Date(i.created_at).getTime();
  const hours = ms / 3600000;
  const stale = INCIDENTS_ACTIFS_STATUTS.includes(i.statut) && hours >= 48;
  let txt;
  if(hours < 1) txt = "il y a moins d'1h";
  else if(hours < 24) txt = `il y a ${Math.floor(hours)}h`;
  else txt = `il y a ${Math.floor(hours/24)} j`;
  return stale ? `<span style="color:var(--red);font-weight:700">${IC_CLOCK} ${txt}</span>` : `<span style="color:var(--grey-soft)">${txt}</span>`;
}
function renderIncidents(){
  const zone = document.getElementById('tab-incidents');
  const pt = INCIDENTS_STATS_30J;
  const total30j = Object.values(pt).reduce((s,v)=>s+(v||0),0);
  const statHtml = `
    <div class="stat-grid" style="margin-bottom:16px">
      <div class="stat-tile"><div class="n" style="${total30j?'color:var(--amber)':''}">${total30j}</div><div class="l">Incidents (30j)</div></div>
      <div class="stat-tile" style="cursor:pointer" onclick="setIncidentsTypeFilter('materiel_endommage')"><div class="n" style="${pt.materiel_endommage?'color:var(--red)':''}">${pt.materiel_endommage||0}</div><div class="l">Matériel endommagé (30j)</div></div>
      <div class="stat-tile" style="grid-column:1/-1;cursor:pointer" onclick="setIncidentsTypeFilter('retard')"><div class="n" style="${pt.retard?'color:var(--amber)':''}">${pt.retard||0}</div><div class="l">Retards (30j)</div></div>
    </div>`;
  const actifsCount = INCIDENTS_CACHE.filter(i => INCIDENTS_ACTIFS_STATUTS.includes(i.statut)).length;
  const filters = [
    {key:'actifs', label:`À traiter${actifsCount?' ('+actifsCount+')':''}`},
    {key:'resolu', label:'Résolus'},
    {key:'clos', label:'Clos'},
    {key:'tous', label:'Tous'},
  ];
  const filterHtml = `<div class="filter-scroll" style="margin-bottom:16px">${filters.map(f => `<button class="${INCIDENTS_FILTER===f.key && !INCIDENTS_TYPE_FILTER?'on':''}" onclick="INCIDENTS_TYPE_FILTER=null;setIncidentsFilter('${f.key}')">${f.label}</button>`).join('')}${INCIDENTS_TYPE_FILTER?`<button class="on" onclick="setIncidentsTypeFilter('${INCIDENTS_TYPE_FILTER}')">${INCIDENT_TYPE_LABEL[INCIDENTS_TYPE_FILTER]||INCIDENTS_TYPE_FILTER} ✕</button>`:''}</div>`;
  let items = INCIDENTS_CACHE;
  if(INCIDENTS_FILTER==='actifs') items = items.filter(i => INCIDENTS_ACTIFS_STATUTS.includes(i.statut));
  else if(INCIDENTS_FILTER!=='tous') items = items.filter(i => i.statut===INCIDENTS_FILTER);
  if(INCIDENTS_TYPE_FILTER) items = items.filter(i => i.type===INCIDENTS_TYPE_FILTER);
  // Sur la file "à traiter", les tickets les plus anciens passent en premier
  // (comme une vraie file d'attente support) — sinon un incident oublié
  // depuis des jours reste noyé tout en bas derrière les signalements du
  // jour, alors que c'est justement celui qui mérite l'attention en premier.
  if(INCIDENTS_FILTER==='actifs') items = [...items].sort((a,b) => new Date(a.created_at) - new Date(b.created_at));
  if(!items.length){ zone.innerHTML = statHtml + filterHtml + '<p class="empty">🧯 Aucun incident dans ce filtre.</p>'; return; }
  const list = items.map(i => {
    const res = i.reservation || {};
    return `
      <div class="row-item">
        <div class="row-top">
          <span class="row-title">${INCIDENT_TYPE_LABEL[i.type]||i.type}${(res.ref && !isInternalRef(res.ref))?` · <a href="#" style="color:var(--blue)" onclick="event.preventDefault();voirReservationRef('${escHtml((res.ref||'').replace(/'/g,"\\'"))}')">${escHtml(res.ref)}</a>`:''}</span>
          <span class="chip ${INCIDENT_CHIP[i.statut]||''}">${INCIDENT_STATUT_LABEL[i.statut]||i.statut}</span>
        </div>
        <div class="row-meta">${escHtml((res.prenom||'')+' '+(res.nom||''))}${res.adresse?' · '+escHtml(res.adresse):''}${i.transporteur?.nom?' · 🚚 '+escHtml(i.transporteur.nom):''}<br/>${incidentAgeHtml(i)} · ${new Date(i.created_at).toLocaleString('fr-FR',{dateStyle:'medium',timeStyle:'short'})}${i.description?' · '+escHtml(i.description):''}${i.montant_facture_cents?' · '+euros(i.montant_facture_cents):''}</div>
        ${(i.photos_urls||[]).length?`<div style="display:flex;gap:8px;margin:8px 0">${i.photos_urls.map(u=>`<a href="${escHtml(u)}" target="_blank" rel="noopener"><img src="${escHtml(u)}" alt="Photo jointe" style="width:72px;height:72px;object-fit:cover;border-radius:10px;border:1px solid var(--line,#e3e9f4)"></a>`).join('')}</div>`:''}
        ${assuranceMetaHtml(i)}
        ${incidentActionsHtml(i)}
      </div>`;
  }).join('');
  zone.innerHTML = statHtml + filterHtml + list;
}
async function updateIncidentStatut(id, statut, btnEl){
  if(btnEl) btnEl.disabled = true;
  try{
    const r = await fetch(API('admin-incidents'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'update', id, statut})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    loadIncidents();
    loadAlerts();
    showToast('Incident mis à jour', 'success');
  }catch(e){
    if(btnEl) btnEl.disabled = false;
    showToast(e.message, 'error');
  }
}

// ── CHECKLISTS MISSION (Module 5, Parties 5/7) ────────────────────────────────
// Checklists administrables faites CHEZ LE CLIENT avant "Installation
// terminée"/"Récupération terminée" — distinctes de "Checklist box" (matériel
// à prendre au box avant de partir), qui reste inchangée.
const CHECKLIST_WORKFLOW_LABEL = {preparation:IC_TOOLBOX+' Préparation logistique', installation:IC_BOX+' Installation', recuperation:IC_CYCLE+' Récupération'};
async function loadChecklistItemsAdmin(silent){
  const zone = document.getElementById('tab-checklistitems');
  if(!silent) zone.innerHTML = loading();
  try{
    const r = await fetch(API('admin-checklist-items'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list'})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    CHECKLIST_ITEMS_CACHE = d.items || [];
    renderChecklistItemsAdmin();
  }catch(e){
    zone.innerHTML = '<p class="empty">Erreur de chargement. Réessaie.</p>';
  }
}
let CHECKLIST_ITEMS_CACHE = [];
function renderChecklistItemsAdmin(){
  const zone = document.getElementById('tab-checklistitems');
  const sections = Object.keys(CHECKLIST_WORKFLOW_LABEL).map(wf => {
    const items = CHECKLIST_ITEMS_CACHE.filter(i => i.workflow===wf).sort((a,b)=>a.ordre-b.ordre);
    return `
      <div class="section-title" style="${wf==='installation'?'margin-top:0':''}">${CHECKLIST_WORKFLOW_LABEL[wf]}</div>
      ${items.length ? items.map(i => `
        <div class="row-item">
          <div class="row-top">
            <span class="row-title" style="${i.actif?'':'text-decoration:line-through;color:var(--grey)'}">${escHtml(i.libelle)}</span>
            <span class="chip ${i.actif?'actif':'inactif'}">${i.actif?'Actif':'Désactivé'}</span>
          </div>
          <div class="row-actions">
            <button class="btn btn-grey" onclick="toggleChecklistItemActif(${i.id}, ${!i.actif})">${i.actif?IC_PAUSE+' Désactiver':IC_PLAY+' Réactiver'}</button>
            <button class="btn btn-red" onclick="deleteChecklistItem(${i.id})">${IC_TRASH} Supprimer</button>
          </div>
        </div>`).join('') : '<p class="empty">Aucun item.</p>'}
      <div class="card" style="margin-top:8px;margin-bottom:20px">
        <div style="display:flex;gap:8px">
          <input type="text" id="new-item-${wf}" placeholder="Nouvel item…" style="flex:1;padding:10px;border-radius:10px;border:1px solid var(--rule)">
          <button class="btn btn-blue" onclick="createChecklistItem('${wf}')">+ Ajouter</button>
        </div>
      </div>`;
  }).join('');
  zone.innerHTML = sections;
}
async function createChecklistItem(workflow){
  const input = document.getElementById('new-item-'+workflow);
  const libelle = (input?.value||'').trim();
  if(!libelle) return;
  try{
    const r = await fetch(API('admin-checklist-items'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'create', workflow, libelle})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    loadChecklistItemsAdmin();
    showToast('Item ajouté', 'success');
  }catch(e){ showToast(e.message, 'error'); }
}
async function toggleChecklistItemActif(id, actif){
  try{
    const r = await fetch(API('admin-checklist-items'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'update', id, actif})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    loadChecklistItemsAdmin();
  }catch(e){ showToast(e.message, 'error'); }
}
function deleteChecklistItem(id){
  confirmAction('Supprimer définitivement cet item de checklist ?', async () => {
    try{
      const r = await fetch(API('admin-checklist-items'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'delete', id})});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      loadChecklistItemsAdmin();
      showToast('Item supprimé', 'success');
    }catch(e){ showToast(e.message, 'error'); }
  }, {danger:true, yesLabel:'Supprimer'});
}

// ── EMAILS (moteur central de scénarios client, Module 3) ─────────────────────
let EMAIL_SCENARIOS_CACHE = [];
let EMAILS_LOG_CACHE = [];
let EMAIL_SIG_CACHE = {};
let EMAILS_BOARD_CACHE = [];
let EMAILS_FILTER = 'tous';
let EMAILS_BOARD_OPEN = false;
async function loadEmails(silent){
  const zone = document.getElementById('tab-emails');
  if(!silent) zone.innerHTML = loading();
  try{
    const [rLog, rScen, rSig, rBoard] = await Promise.all([
      fetch(API('admin-emails'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list'})}),
      fetch(API('admin-emails'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'scenarios'})}),
      fetch(API('admin-email-signature'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'get'})}),
      fetch(API('admin-emails'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'board'})}),
    ]);
    const dLog = await rLog.json(), dScen = await rScen.json(), dSig = await rSig.json(), dBoard = await rBoard.json();
    if(!rLog.ok) throw new Error(dLog.error||'Erreur');
    EMAIL_SCENARIOS_CACHE = dScen.scenarios || [];
    EMAILS_LOG_CACHE = dLog.emails || [];
    EMAIL_SIG_CACHE = dSig.signature || {};
    EMAILS_BOARD_CACHE = rBoard.ok ? (dBoard.items || []) : [];
    renderEmails();
  }catch(e){
    zone.innerHTML = '<p class="empty">Erreur de chargement. Réessaie.</p>';
  }
}
function setEmailsFilter(f){ EMAILS_FILTER = f; renderEmails(); }
function toggleEmailsBoard(){ EMAILS_BOARD_OPEN = !EMAILS_BOARD_OPEN; renderEmails(); }

function scenarioLibelle(id){
  return EMAIL_SCENARIOS_CACHE.find(s=>s.id===id)?.libelle || id;
}

function renderEmails(){
  const zone = document.getElementById('tab-emails');
  const emails = EMAILS_LOG_CACHE;
  const sig = EMAIL_SIG_CACHE;
  const nbEnvoyes = emails.filter(e=>e.statut==='envoye').length;
  const nbErreurs = emails.filter(e=>e.statut==='erreur').length;
  // Sur 200 envois, retrouver les quelques erreurs à traiter noyées dans les
  // succès obligeait à tout parcourir — même friction que sur Incidents.
  const filteredEmails = EMAILS_FILTER==='erreur' ? emails.filter(e=>e.statut==='erreur') : emails;
  const filterHtml = `<div class="filter-scroll" style="margin-bottom:12px">
    <button class="${EMAILS_FILTER==='tous'?'on':''}" onclick="setEmailsFilter('tous')">Tous</button>
    <button class="${EMAILS_FILTER==='erreur'?'on':''}" onclick="setEmailsFilter('erreur')">${IC_WARN} Erreurs${nbErreurs?' ('+nbErreurs+')':''}</button>
  </div>`;

  // Board "emails et SMS actifs" — une ligne par TYPE d'envoi (moteur des 8
  // scénarios + tous les envois ponctuels ad hoc : devis, factures
  // transporteur, rappels de paiement…), avec statut actif/inactif
  // (désactivable seulement pour les 14 lignes du moteur/ad-hoc "verrouillé",
  // les autres sont déclenchées par le code et toujours "automatique"),
  // dernière modification, et volume/erreurs des 30 derniers jours.
  const board = EMAILS_BOARD_CACHE;
  const boardActifs = board.filter(b=>b.togglable && b.actif).length;
  const boardInactifs = board.filter(b=>b.togglable && !b.actif).length;
  const boardErreurs = board.filter(b=>b.erreurs_30j>0).length;
  const boardRows = (EMAILS_BOARD_OPEN ? board : board.slice(0, 8));
  const boardHtml = !board.length ? `<p class="empty">Board indisponible pour l'instant.</p>` : `
    <div class="stat-grid" style="margin-bottom:12px">
      <div class="stat-tile"><div class="n">${boardActifs}</div><div class="l">Actifs</div></div>
      <div class="stat-tile"><div class="n">${boardInactifs}</div><div class="l">Désactivés</div></div>
      <div class="stat-tile"><div class="n" style="${boardErreurs?'color:var(--red)':''}">${boardErreurs}</div><div class="l">En erreur (30j)</div></div>
    </div>
    ${boardRows.map(b => {
      const canalIcone = b.canal.includes('sms') && b.canal.includes('email') ? IC_MAIL+IC_CHAT : b.canal.includes('sms') ? IC_CHAT : IC_MAIL;
      const statutChip = b.togglable
        ? `<label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px;color:var(--grey-soft)">
             <span class="chip ${b.actif?'actif':'inactif'}">${b.actif?'Actif':'Désactivé'}</span>
             <input type="checkbox" ${b.actif?'checked':''} onchange="toggleEmailScenario('${b.id}',this.checked)"/>
           </label>`
        : `<span class="chip" style="opacity:.7">Automatique</span>`;
      const modifLigne = b.updated_at
        ? `Modifié le ${new Date(b.updated_at).toLocaleString('fr-FR',{dateStyle:'medium',timeStyle:'short'})}${b.updated_by?' par '+escHtml(b.updated_by):''}<br/>`
        : '';
      const volLigne = b.volume_30j || b.erreurs_30j
        ? `30j : ${b.volume_30j} envoyé${b.volume_30j>1?'s':''}${b.erreurs_30j?` · <span style="color:var(--red)">${b.erreurs_30j} erreur${b.erreurs_30j>1?'s':''}</span>`:''}${b.dernier_envoi?' · dernier '+new Date(b.dernier_envoi).toLocaleString('fr-FR',{dateStyle:'medium',timeStyle:'short'}):''}`
        : `Aucun envoi sur les 30 derniers jours`;
      return `
      <div class="row-item">
        <div class="row-top">
          <span class="row-title">${canalIcone} ${escHtml(b.libelle)}</span>
          ${statutChip}
        </div>
        <div class="row-meta">${modifLigne}${volLigne}</div>
      </div>`;
    }).join('')}
    ${board.length>8 ? `<button class="btn btn-grey" style="width:100%;margin-top:8px" onclick="toggleEmailsBoard()">${EMAILS_BOARD_OPEN?'Voir moins':'Voir les '+board.length+' types'}</button>` : ''}
  `;

  const sigHtml = `
    <div style="display:grid;gap:8px;max-width:420px">
      <input type="text" id="sig-nom" placeholder="Nom expéditeur" value="${escHtml(sig.nom_expediteur||'')}"/>
      <input type="text" id="sig-fonction" placeholder="Fonction (ex. Service client)" value="${escHtml(sig.fonction||'')}"/>
      <input type="text" id="sig-logo" placeholder="URL du logo (optionnel)" value="${escHtml(sig.logo_url||'')}"/>
      <input type="text" id="sig-tel" placeholder="Téléphone" value="${escHtml(sig.telephone||'')}"/>
      <input type="text" id="sig-email" placeholder="Email" value="${escHtml(sig.email||'')}"/>
      <input type="text" id="sig-site" placeholder="Site web" value="${escHtml(sig.site_web||'')}"/>
      <button class="btn btn-blue" onclick="saveEmailSignature()" style="width:fit-content">Enregistrer la signature</button>
    </div>`;

  const logHtml = filteredEmails.length ? filteredEmails.map(e => {
    const r = e.reservation || {};
    return `
      <div class="row-item">
        <div class="row-top">
          <span class="row-title">${escHtml(scenarioLibelle(e.scenario))}${(r.ref && !isInternalRef(r.ref))?' · '+escHtml(r.ref):''}</span>
          <span class="chip ${e.statut==='envoye'?'fait':'probleme'}">${e.statut==='envoye'?'Envoyé':'Erreur'}</span>
        </div>
        <div class="row-meta">${escHtml((r.prenom||'')+' '+(r.nom||''))}${e.destinataire?' · '+escHtml(e.destinataire):''}<br/>${new Date(e.created_at).toLocaleString('fr-FR',{dateStyle:'medium',timeStyle:'short'})}${e.erreur?' · '+escHtml(e.erreur):''}</div>
        <div class="row-actions">
          <button class="btn btn-grey" onclick="viewCommunicationContent(${e.id},this)">${IC_EYE} Aperçu</button>
          ${e.reservation_id?`<button class="btn btn-grey" onclick="resendEmail(${e.reservation_id},'${e.scenario}',this)">${IC_CYCLE} Renvoyer</button>`:''}
        </div>
      </div>`;
  }).join('') : `<p class="empty">${EMAILS_FILTER==='erreur'?IC_CHECK+' Aucune erreur.':'Aucun email envoyé pour l\'instant.'}</p>`;

  zone.innerHTML = `
    <div class="stat-grid" style="margin-bottom:16px">
      <div class="stat-tile"><div class="n">${nbEnvoyes}</div><div class="l">Envoyés</div></div>
      <div class="stat-tile" style="${nbErreurs?'cursor:pointer':''}" ${nbErreurs?`onclick="setEmailsFilter('erreur')"`:''}><div class="n" style="${nbErreurs?'color:var(--red)':''}">${nbErreurs}</div><div class="l">Erreurs</div></div>
    </div>
    <div class="section-title" style="margin-top:0">Historique</div>
    ${filterHtml}
    ${logHtml}
    <div class="section-title">Board — emails et SMS actifs</div>
    <p class="sub" style="margin:4px 2px 10px">Tous les types d'email/SMS que Loc'Air envoie automatiquement : actif ou non, dernière modification, et combien sont partis (ou en erreur) sur les 30 derniers jours.</p>
    ${boardHtml}
    <div class="section-title">Signature email</div>
    ${sigHtml}
    <div class="section-title">Tester les modèles</div>
    <p class="sub" style="margin:4px 2px 10px">Envoie tous les emails du site (contenu fictif, dossier "TEST-0001") à une adresse pour vérifier leur présentation — n'écrit rien en base, ne touche aucune réservation réelle.</p>
    <div style="display:flex;gap:8px;max-width:420px">
      <input type="text" id="test-email-addr" placeholder="ton@email.fr" style="flex:1"/>
      <button class="btn btn-blue" id="test-email-btn" style="width:auto;padding:0 20px" onclick="sendTestEmails()">Envoyer</button>
    </div>
    <div class="err" id="test-email-err"></div>
    <p id="test-email-ok" style="display:none;color:var(--green);font-size:13px;margin-top:10px;line-height:1.5"></p>
    <div class="section-title">Tester les SMS</div>
    <p class="sub" style="margin:4px 2px 10px">Envoie les 6 SMS du site (contenu fictif, préfixé "[TEST]") à un numéro pour vérifier que le canal SMS Brevo fonctionne réellement.</p>
    <div style="display:flex;gap:8px;max-width:420px">
      <input type="tel" id="test-sms-tel" placeholder="06 12 34 56 78" style="flex:1"/>
      <button class="btn btn-blue" id="test-sms-btn" style="width:auto;padding:0 20px" onclick="sendTestSms()">Envoyer</button>
    </div>
    <div class="err" id="test-sms-err"></div>
    <p id="test-sms-ok" style="display:none;color:var(--green);font-size:13px;margin-top:10px;line-height:1.5"></p>
    <div class="section-title">Tester les notifications push</div>
    <p class="sub" style="margin:4px 2px 10px">Envoie une push de test à tous les appareils admin abonnés ET au transporteur test — pour vérifier que le canal push fonctionne avant d'avoir besoin d'une vraie alerte.</p>
    <button class="btn btn-blue" id="tp-btn" onclick="sendTestPush()" style="width:auto;padding:0 20px">Envoyer les pushs de test</button>
    <div id="tp-result" style="display:none;margin-top:12px;max-width:420px;display:grid;gap:8px"></div>
    <div class="section-title">Réservation test complète</div>
    <p class="sub" style="margin:4px 2px 10px">Crée une vraie réservation en base (marquée <code>admin_test</code>), déclenche la confirmation, assigne un transporteur si disponible, et envoie les emails/SMS comme une vraie résa — sans paiement Stripe. À supprimer après les tests.</p>
    <div style="display:grid;gap:8px;max-width:420px">
      <div style="display:flex;gap:8px">
        <input type="text" id="tr-prenom" placeholder="Prénom" style="flex:1"/>
        <input type="text" id="tr-nom" placeholder="Nom" style="flex:1"/>
      </div>
      <input type="email" id="tr-email" placeholder="email@test.fr" style="width:100%"/>
      <div style="display:flex;gap:8px">
        <input type="tel" id="tr-tel" placeholder="06 00 00 00 00" style="flex:1"/>
        <input type="number" id="tr-duree" placeholder="Durée (j)" value="7" min="1" max="90" style="flex:0 0 100px"/>
      </div>
      <label style="display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer">
        <input type="checkbox" id="tr-transp" checked style="width:16px;height:16px"/>
        Assigner un transporteur + créer missions livraison/récup
      </label>
      <button class="btn btn-blue" id="tr-create-btn" onclick="createTestResa()">Créer la réservation test</button>
    </div>
    <div class="err" id="tr-err"></div>
    <div id="tr-ok" style="display:none;background:var(--green-l,#ECFDF3);border:1px solid var(--green,#0E9F5A);border-radius:12px;padding:14px 16px;margin-top:12px;max-width:420px"></div>
    <div style="margin-top:12px;max-width:420px">
      <button class="btn btn-grey" id="tr-delete-btn" onclick="deleteTestResas()" style="font-size:12px;padding:7px 14px">🗑 Supprimer toutes les réservations test</button>
      <p id="tr-delete-ok" style="display:none;color:var(--green);font-size:13px;margin-top:8px"></p>
    </div>`;
}
async function sendTestSms(){
  const tel = document.getElementById('test-sms-tel').value.trim();
  const errEl = document.getElementById('test-sms-err');
  const okEl  = document.getElementById('test-sms-ok');
  const btn   = document.getElementById('test-sms-btn');
  errEl.style.display = 'none'; okEl.style.display = 'none';
  if(!tel){ errEl.textContent = 'Numéro de téléphone requis'; errEl.style.display = 'block'; return; }
  btn.disabled = true; btn.textContent = 'Envoi…';
  try{
    const r = await fetch(API('admin-test-sms'), {method:'POST', headers:authHeaders(), body:JSON.stringify({tel})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    okEl.textContent = `${d.envoyes} SMS envoyé${d.envoyes>1?'s':''} à ${tel}${d.errors&&d.errors.length?` (${d.errors.length} en erreur : ${d.errors.map(e=>e.error).join(' · ')})`:''}`;
    okEl.style.display = 'block';
    if(d.errors && d.errors.length) console.error('[Test SMS] erreurs', d.errors);
  }catch(e){
    errEl.textContent = e.message; errEl.style.display = 'block';
  }finally{
    btn.disabled = false; btn.textContent = 'Envoyer';
  }
}
async function sendTestEmails(){
  const email = document.getElementById('test-email-addr').value.trim();
  const errEl = document.getElementById('test-email-err');
  const okEl  = document.getElementById('test-email-ok');
  const btn   = document.getElementById('test-email-btn');
  errEl.style.display = 'none'; okEl.style.display = 'none';
  if(!email){ errEl.textContent = 'Adresse email requise'; errEl.style.display = 'block'; return; }
  btn.disabled = true; btn.textContent = 'Envoi…';
  try{
    const r = await fetch(API('admin-test-emails'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'send_all', email})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    okEl.textContent = `${d.envoyes} email${d.envoyes>1?'s':''} envoyé${d.envoyes>1?'s':''} à ${email}${d.errors&&d.errors.length?` (${d.errors.length} en erreur — voir la console)`:''}`;
    okEl.style.display = 'block';
    if(d.errors && d.errors.length) console.error('[Test emails] erreurs', d.errors);
  }catch(e){
    errEl.textContent = e.message; errEl.style.display = 'block';
  }finally{
    btn.disabled = false; btn.textContent = 'Envoyer';
  }
}

async function sendTestPush(){
  const btn = document.getElementById('tp-btn');
  const res = document.getElementById('tp-result');
  btn.disabled = true; btn.textContent = 'Envoi…';
  res.innerHTML = ''; res.style.display = 'none';
  try{
    const r = await fetch(API('admin-test-push'), {method:'POST', headers:authHeaders()});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    function row(label, info){
      const ok = info.ok;
      return `<div style="background:${ok?'var(--green-l,#ECFDF3)':'var(--bg)'};border:1px solid ${ok?'var(--green,#0E9F5A)':'var(--rule)'};border-radius:10px;padding:12px 14px;font-size:13px">
        <span style="font-weight:700">${ok?'✓':'✗'} ${label}</span><br>
        <span style="color:var(--grey)">${ok?`${info.appareils} appareil${info.appareils>1?'s':''} notifié${info.appareils>1?'s':''}`:info.reason}</span>
      </div>`;
    }
    res.innerHTML = row('Push admin', d.admin) + row('Push transporteur test', d.transporteur);
    res.style.display = 'grid';
  }catch(e){
    res.innerHTML = `<div class="err" style="display:block">${e.message}</div>`;
    res.style.display = 'grid';
  }finally{
    btn.disabled = false; btn.textContent = 'Envoyer les pushs de test';
  }
}
async function createTestResa(){
  const btn    = document.getElementById('tr-create-btn');
  const errEl  = document.getElementById('tr-err');
  const okEl   = document.getElementById('tr-ok');
  errEl.style.display = 'none'; okEl.style.display = 'none';
  const email = document.getElementById('tr-email').value.trim();
  if(!email){ errEl.textContent = 'Email requis'; errEl.style.display = 'block'; return; }
  btn.disabled = true; btn.textContent = 'Création…';
  try{
    const r = await fetch(API('admin-test-resa'), {method:'POST', headers:authHeaders(), body:JSON.stringify({
      email,
      prenom:          document.getElementById('tr-prenom').value.trim(),
      nom:             document.getElementById('tr-nom').value.trim(),
      tel:             document.getElementById('tr-tel').value.trim(),
      duree:           parseInt(document.getElementById('tr-duree').value)||7,
      avec_transporteur: document.getElementById('tr-transp').checked,
    })});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    okEl.innerHTML = `
      <div style="font-weight:700;font-size:15px;margin-bottom:6px">✓ Réservation créée — <code>${d.ref}</code></div>
      <div style="font-size:13px;line-height:1.6;color:var(--ink)">
        Ville : <b>${d.city}</b><br>
        Dates : <b>${d.dateDebut}</b> → <b>${d.dateFin}</b> (${d.duree} j, ${d.quantite} app.)<br>
        Statut : <b>${d.statut}</b><br>
        Emails envoyés à : <b>${d.email}</b>
      </div>
      <a href="#" onclick="switchAdminTab('reservations');loadReservations();return false" style="display:inline-block;margin-top:8px;font-size:13px;color:var(--blue);font-weight:600">→ Voir dans Réservations</a>
    `;
    okEl.style.display = 'block';
  }catch(e){
    errEl.textContent = e.message; errEl.style.display = 'block';
  }finally{
    btn.disabled = false; btn.textContent = 'Créer la réservation test';
  }
}
async function deleteTestResas(){
  const btn   = document.getElementById('tr-delete-btn');
  const okEl  = document.getElementById('tr-delete-ok');
  btn.disabled = true; btn.textContent = 'Suppression…'; okEl.style.display = 'none';
  try{
    const r = await fetch(API('admin-test-resa'), {method:'DELETE', headers:authHeaders()});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    okEl.textContent = d.deleted ? `${d.deleted} réservation(s) test supprimée(s).` : 'Aucune réservation test à supprimer.';
    okEl.style.display = 'block';
  }catch(e){
    okEl.textContent = e.message; okEl.style.color = 'var(--red)'; okEl.style.display = 'block';
  }finally{
    btn.disabled = false; btn.textContent = '🗑 Supprimer toutes les réservations test';
  }
}

async function toggleEmailScenario(id, actif){
  try{
    const r = await fetch(API('admin-emails'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'toggle_scenario', id, actif})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    showToast(actif?'Scénario activé':'Scénario désactivé', 'success');
    loadEmails();
  }catch(e){
    showToast(e.message, 'error');
    loadEmails();
  }
}

async function resendEmail(reservationId, scenario, btnEl){
  if(btnEl) btnEl.disabled = true;
  try{
    const r = await fetch(API('admin-emails'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'resend', reservation_id:reservationId, scenario})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    showToast('Email renvoyé', 'success');
    loadEmails();
  }catch(e){
    if(btnEl) btnEl.disabled = false;
    showToast(e.message, 'error');
  }
}

async function saveEmailSignature(){
  try{
    const r = await fetch(API('admin-email-signature'), {method:'POST', headers:authHeaders(), body:JSON.stringify({
      action: 'update',
      nom_expediteur: document.getElementById('sig-nom')?.value||'',
      fonction:       document.getElementById('sig-fonction')?.value||'',
      logo_url:       document.getElementById('sig-logo')?.value||'',
      telephone:      document.getElementById('sig-tel')?.value||'',
      email:          document.getElementById('sig-email')?.value||'',
      site_web:       document.getElementById('sig-site')?.value||'',
    })});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    showToast('Signature enregistrée', 'success');
  }catch(e){
    showToast(e.message, 'error');
  }
}

// ── ASSISTANT IA (demande d'Aly, 2026-08-20) ────────────────────────────────
// "Une interface IA qui a la main sur tout, peut modifier n'importe quoi" —
// voir api/_lib/assistantTools.js pour l'explication complète des
// garde-fous choisis par Aly lui-même avant qu'on ne code quoi que ce soit :
// l'IA n'utilise que les actions déjà existantes de l'admin (rien de neuf
// n'est possible), et toute action qui modifie quelque chose s'arrête pour
// validation avant de s'exécuter réellement (ASSISTANT_PENDING ci-dessous).
//
// L'historique de conversation (ASSISTANT_MESSAGES) suit le format des
// messages de l'API Claude (Anthropic) tel quel — chaque tour peut contenir
// du texte et/ou des blocs tool_use/tool_result — pour pouvoir le renvoyer
// sans transformation à chaque appel à admin-assistant.js. Il vit uniquement
// en mémoire (perdu si la page est rechargée) : pas de conversation stockée
// en base pour l'instant, un choix volontaire pour rester simple au départ.
let ASSISTANT_MESSAGES = [];
let ASSISTANT_PENDING  = null;  // { tool_use_id, tool_name, label, endpoint, http_action, input } ou null
let ASSISTANT_BUSY     = false;

// Suggestions affichées tant qu'aucun message n'a encore été envoyé — un
// nouveau collaborateur qui découvre l'écran n'a pas à deviner quoi taper
// ni à connaître le vocabulaire interne : il clique, et l'assistant
// explique ce qu'il fait en le faisant (voir system prompt,
// api/admin-assistant.js). Le texte entre guillemets est envoyé tel quel,
// comme si l'administrateur l'avait tapé.
const ASSISTANT_SUGGESTIONS = [
  { ic: IC_LIVE,  label: 'Missions du jour',     text: "Quelles sont les missions prévues aujourd'hui ?" },
  { ic: IC_EURO,  label: 'Faire un devis',       text: 'Je veux faire un devis pour un client.' },
  { ic: IC_BOX,   label: 'Créer une réservation', text: 'Je veux créer une réservation prise par téléphone.' },
  { ic: IC_CHART, label: 'Chiffres du jour',      text: "Quels sont les chiffres d'aujourd'hui ?" },
];

// Ouvre/ferme le panneau sur mobile (tiroir plein écran, voir CSS
// .assist-panel/.assist-fab) — sans effet sur desktop où le panneau reste
// toujours visible. Même mécanique que toggleMobileMenu() pour la nav.
function toggleAssistPanel(force){
  const panel = document.getElementById('assist-panel');
  if(!panel) return;
  const open = force != null ? force : !panel.classList.contains('mobile-open');
  panel.classList.toggle('mobile-open', open);
}

// N'affiche que les blocs de TEXTE d'un message — jamais les blocs
// tool_use/tool_result (mécanique interne, pas destinée à l'admin). Un
// message qui n'a que ça (ex. le résultat brut d'un outil) reste donc muet
// à l'écran, ce qui est voulu : seule la réaction en texte de l'IA compte.
function assistantTextOf(content){
  if(typeof content === 'string') return content;
  return (content||[]).filter(b=>b.type==='text').map(b=>b.text).join('\n');
}

function renderAssistant(){
  const zone = document.getElementById('assist-panel');
  if(!zone) return;
  const locked = ASSISTANT_BUSY || !!ASSISTANT_PENDING;
  const bubbles = ASSISTANT_MESSAGES.map(m => {
    const text = assistantTextOf(m.content);
    if(!text) return '';
    return `<div class="assist-msg ${m.role==='user'?'user':'bot'}">${escHtml(text).replace(/\n/g,'<br>')}</div>`;
  }).join('');
  const pendingHtml = ASSISTANT_PENDING ? `
    <div class="assist-confirm">
      <div class="assist-confirm-label">${IC_WARN} ${escHtml(ASSISTANT_PENDING.label)}</div>
      <div class="assist-confirm-actions">
        <button class="btn btn-grey" ${ASSISTANT_BUSY?'disabled':''} onclick="assistantCancel()">Annuler</button>
        <button class="btn btn-blue" ${ASSISTANT_BUSY?'disabled':''} onclick="assistantConfirm()">Confirmer</button>
      </div>
    </div>` : '';
  const typingHtml = (ASSISTANT_BUSY && !ASSISTANT_PENDING) ? `<div class="assist-msg bot assist-typing">…</div>` : '';
  // Les suggestions ne s'affichent qu'au tout début (écran vide) — une fois
  // la conversation lancée, elles encombreraient plus qu'elles n'aideraient.
  const quickHtml = !ASSISTANT_MESSAGES.length ? `
    <div class="assist-quick">
      <p class="sub" style="margin:0 0 2px">Pour commencer, par exemple :</p>
      ${ASSISTANT_SUGGESTIONS.map(s => `<button class="assist-quick-btn" ${locked?'disabled':''} onclick="sendAssistantSuggestion(${escHtml(JSON.stringify(s.text))})">${s.ic} ${escHtml(s.label)}</button>`).join('')}
    </div>` : '';
  zone.innerHTML = `
    <div class="assist-panel-head">
      <div>
        <div class="assist-panel-title">${IC_ROBOT} Assistant</div>
        <div class="assist-panel-status"><span class="dot"></span>Opérateur — prêt</div>
      </div>
      <button class="assist-panel-close" onclick="toggleAssistPanel(false)" aria-label="Fermer l'assistant">✕</button>
    </div>
    <div class="assist-messages" id="assist-messages">
      ${bubbles || `<p class="empty">Pose une question ou demande une action — pour tout ce qui modifie quelque chose (devis, réservation, statut...), il te fait valider avant de l'exécuter réellement.</p>`}
      ${quickHtml}
      ${pendingHtml}
      ${typingHtml}
    </div>
    <div style="padding:12px 14px;border-top:1px solid var(--rule);display:flex;gap:8px;flex-shrink:0">
      <input type="text" id="assist-input" placeholder="Écris ta demande..." style="flex:1;margin:0" ${locked?'disabled':''} onkeydown="if(event.key==='Enter'){event.preventDefault();sendAssistantMessage();}"/>
      <button class="btn btn-blue" style="width:auto;padding:0 18px" ${locked?'disabled':''} onclick="sendAssistantMessage()">Envoyer</button>
    </div>`;
  const msgsEl = document.getElementById('assist-messages');
  if(msgsEl) msgsEl.scrollTop = msgsEl.scrollHeight;
}
function sendAssistantSuggestion(text){
  const input = document.getElementById('assist-input');
  if(input) input.value = text;
  sendAssistantMessage();
}

async function sendAssistantMessage(){
  const input = document.getElementById('assist-input');
  const text = (input?.value||'').trim();
  if(!text || ASSISTANT_BUSY || ASSISTANT_PENDING) return;
  input.value = '';
  ASSISTANT_MESSAGES.push({role:'user', content:text});
  renderAssistant();
  await assistantChat();
}

// Boucle d'un seul aller-retour HTTP (admin-assistant.js gère lui-même la
// boucle avec Claude pour les outils de lecture, voir ce fichier) — ne
// s'arrête ici que sur une réponse finale ou une action à confirmer.
async function assistantChat(){
  ASSISTANT_BUSY = true; renderAssistant();
  try{
    const r = await fetch(API('admin-assistant'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'chat', messages:ASSISTANT_MESSAGES})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    ASSISTANT_MESSAGES.push(...(d.new_messages||[]));
    if(d.type==='pending_confirmation'){
      ASSISTANT_PENDING = { tool_use_id:d.tool_use_id, tool_name:d.tool_name, label:d.label, endpoint:d.endpoint, http_action:d.http_action, input:d.input };
    }
  }catch(e){
    ASSISTANT_MESSAGES.push({role:'assistant', content:[{type:'text', text:`⚠️ ${e.message}`}]});
  }finally{
    ASSISTANT_BUSY = false; renderAssistant();
  }
}

// Exécute réellement l'action en attente — en appelant directement le VRAI
// point d'entrée de l'admin (même fetch que n'importe quel autre bouton de
// cette page), donc avec exactement les mêmes vérifications de rôle et la
// même logique métier qu'un clic humain. admin-assistant.js n'exécute lui-
// même jamais aucune écriture (voir _lib/assistantTools.js).
async function assistantConfirm(){
  if(!ASSISTANT_PENDING || ASSISTANT_BUSY) return;
  const p = ASSISTANT_PENDING;
  ASSISTANT_BUSY = true; renderAssistant();
  try{
    const r = await fetch(API(p.endpoint), {method:'POST', headers:authHeaders(), body:JSON.stringify({...p.input, action:p.http_action})});
    const d = await r.json();
    const resultText = r.ok ? JSON.stringify(d).slice(0,4000) : `Erreur : ${d.error||'échec'}`;
    ASSISTANT_MESSAGES.push({role:'user', content:[{type:'tool_result', tool_use_id:p.tool_use_id, content:resultText, is_error: !r.ok}]});
  }catch(e){
    ASSISTANT_MESSAGES.push({role:'user', content:[{type:'tool_result', tool_use_id:p.tool_use_id, content:`Erreur réseau : ${e.message}`, is_error:true}]});
  }
  ASSISTANT_PENDING = null;
  ASSISTANT_BUSY = false;
  // L'action confirmée peut avoir changé des données affichées ailleurs
  // (stock, réservations...) — force un vrai rechargement au prochain
  // passage sur ces onglets, même geste que taper F5 après un clic normal.
  _TAB_LOADED.clear();
  await assistantChat();
}

function assistantCancel(){
  if(!ASSISTANT_PENDING || ASSISTANT_BUSY) return;
  const p = ASSISTANT_PENDING;
  ASSISTANT_MESSAGES.push({role:'user', content:[{type:'tool_result', tool_use_id:p.tool_use_id, content:"Action annulée par l'administrateur — non exécutée.", is_error:true}]});
  ASSISTANT_PENDING = null;
  assistantChat();
}

// ── ESPACE CLIENT (Module 4) — catalogue climatiseurs, centre d'aide, assistance ──
let ESPACECLIENT_MODELES = [], ESPACECLIENT_AIDE = [];

async function loadEspaceClient(silent){
  const zone = document.getElementById('tab-espaceclient');
  if(!silent) zone.innerHTML = loading();
  try{
    const [rMod, rAide, rAssist] = await Promise.all([
      fetch(API('admin-stock'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'modeles_list'})}),
      fetch(API('admin-aide'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list'})}),
      fetch(API('admin-assistance'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'get'})}),
    ]);
    const dMod = await rMod.json(), dAide = await rAide.json(), dAssist = await rAssist.json();
    if(!rMod.ok) throw new Error(dMod.error||'Erreur');
    ESPACECLIENT_MODELES = dMod.modeles || [];
    ESPACECLIENT_AIDE = dAide.articles || [];
    renderEspaceClient(dAssist.assistance || {});
  }catch(e){
    zone.innerHTML = '<p class="empty">Erreur de chargement. Réessaie.</p>';
  }
}

function renderEspaceClient(assistance){
  const zone = document.getElementById('tab-espaceclient');

  const modelesHtml = ESPACECLIENT_MODELES.map(m => `
    <div class="row-item">
      <div class="row-top"><span class="row-title">${escHtml(m.marque)} ${escHtml(m.modele)}</span><span class="chip ${m.actif?'actif':'inactif'}">${m.actif?'Actif':'Inactif'}</span></div>
      <div class="row-meta">${escHtml(m.puissance_btu||'—')}${m.surface_max_m2?' · '+escHtml(m.surface_max_m2):''}${m.niveau_sonore_db?' · '+escHtml(m.niveau_sonore_db):''}</div>
      <div class="row-actions"><button class="btn btn-grey" onclick="editModele(${m.id})">${IC_EDIT} Modifier</button></div>
    </div>`).join('') || '<p class="empty">Aucun modèle enregistré.</p>';

  const aideHtml = ESPACECLIENT_AIDE.map(a => `
    <div class="row-item">
      <div class="row-top"><span class="row-title">${escHtml(a.titre)}</span><span class="chip ${a.actif?'actif':'inactif'}">${a.actif?'Actif':'Inactif'}</span></div>
      <div class="row-meta">${escHtml((a.contenu||'').slice(0,120))}${(a.contenu||'').length>120?'…':''}</div>
      <div class="row-actions">
        <button class="btn btn-grey" onclick="editAideArticle('${a.slug}')">${IC_EDIT} Modifier</button>
        <button class="btn btn-red" onclick="deleteAideArticle(${a.id})">${IC_TRASH} Supprimer</button>
      </div>
    </div>`).join('') || '<p class="empty">Aucun article pour l\'instant.</p>';

  zone.innerHTML = `
    <div class="section-title" style="margin-top:0">Modèles de climatiseur</div>
    <div id="modele-form" style="display:grid;gap:8px;max-width:480px;margin-bottom:12px">
      <input type="hidden" id="modele-id"/>
      <input type="text" id="modele-marque" placeholder="Marque (ex. Rowenta)"/>
      <input type="text" id="modele-modele" placeholder="Modèle (ex. RWAC10KA+)"/>
      <input type="text" id="modele-puissance" placeholder="Puissance (ex. 9 000–12 000 BTU)"/>
      <input type="text" id="modele-surface" placeholder="Surface max (ex. 15 m²)"/>
      <input type="text" id="modele-db" placeholder="Niveau sonore (ex. 52 dB minimum)"/>
      <input type="text" id="modele-classe" placeholder="Classe énergie (ex. A)"/>
      <input type="text" id="modele-photo" placeholder="URL photo"/>
      <textarea id="modele-conseils" placeholder="Conseils d'utilisation" rows="3"></textarea>
      <input type="text" id="modele-video" placeholder="URL vidéo tutoriel"/>
      <input type="text" id="modele-doc" placeholder="URL documentation / guide PDF"/>
      <div style="display:flex;gap:8px">
        <button class="btn btn-blue" onclick="saveModele()">Enregistrer</button>
        <button class="btn btn-grey" onclick="resetModeleForm()">Nouveau modèle</button>
      </div>
    </div>
    ${modelesHtml}

    <div class="section-title">Centre d'aide client</div>
    <div id="aide-form" style="display:grid;gap:8px;max-width:480px;margin-bottom:12px">
      <input type="hidden" id="aide-id"/>
      <input type="text" id="aide-slug" placeholder="Identifiant unique (ex. vidange-bac-eau)"/>
      <input type="text" id="aide-categorie" placeholder="Catégorie (optionnel)"/>
      <input type="text" id="aide-titre" placeholder="Titre (ex. Vidange du bac à eau)"/>
      <textarea id="aide-contenu" placeholder="Contenu" rows="4"></textarea>
      <div style="display:flex;gap:8px">
        <button class="btn btn-blue" onclick="saveAideArticle()">Enregistrer</button>
        <button class="btn btn-grey" onclick="resetAideForm()">Nouvel article</button>
      </div>
    </div>
    ${aideHtml}

    <div class="section-title">Assistance (espace client)</div>
    <div style="display:grid;gap:8px;max-width:480px">
      <input type="text" id="assist-horaires" placeholder="Horaires" value="${escHtml(assistance.horaires||'')}"/>
      <input type="text" id="assist-tel" placeholder="Téléphone" value="${escHtml(assistance.telephone||'')}"/>
      <input type="text" id="assist-email" placeholder="Email" value="${escHtml(assistance.email||'')}"/>
      <textarea id="assist-urgence" placeholder="Message urgence" rows="2">${escHtml(assistance.urgence||'')}</textarea>
      <button class="btn btn-blue" onclick="saveAssistance()" style="width:fit-content">Enregistrer</button>
    </div>`;
}

function resetModeleForm(){
  ['modele-id','modele-marque','modele-modele','modele-puissance','modele-surface','modele-db','modele-classe','modele-photo','modele-conseils','modele-video','modele-doc']
    .forEach(id=>{const el=document.getElementById(id);if(el)el.value='';});
}
function editModele(id){
  const m = ESPACECLIENT_MODELES.find(x=>x.id===id);
  if(!m) return;
  document.getElementById('modele-id').value = m.id;
  document.getElementById('modele-marque').value = m.marque||'';
  document.getElementById('modele-modele').value = m.modele||'';
  document.getElementById('modele-puissance').value = m.puissance_btu||'';
  document.getElementById('modele-surface').value = m.surface_max_m2||'';
  document.getElementById('modele-db').value = m.niveau_sonore_db||'';
  document.getElementById('modele-classe').value = m.classe_energie||'';
  document.getElementById('modele-photo').value = m.photo_url||'';
  document.getElementById('modele-conseils').value = m.conseils_utilisation||'';
  document.getElementById('modele-video').value = m.video_tutoriel_url||'';
  document.getElementById('modele-doc').value = m.documentation_url||'';
  document.getElementById('modele-form').scrollIntoView({behavior:'smooth'});
}
async function saveModele(){
  try{
    const r = await fetch(API('admin-stock'), {method:'POST', headers:authHeaders(), body:JSON.stringify({
      action:'modele_upsert',
      id: document.getElementById('modele-id').value||null,
      marque: document.getElementById('modele-marque').value,
      modele: document.getElementById('modele-modele').value,
      puissance_btu: document.getElementById('modele-puissance').value,
      surface_max_m2: document.getElementById('modele-surface').value,
      niveau_sonore_db: document.getElementById('modele-db').value,
      classe_energie: document.getElementById('modele-classe').value,
      photo_url: document.getElementById('modele-photo').value,
      conseils_utilisation: document.getElementById('modele-conseils').value,
      video_tutoriel_url: document.getElementById('modele-video').value,
      documentation_url: document.getElementById('modele-doc').value,
    })});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    showToast('Modèle enregistré', 'success');
    loadEspaceClient();
  }catch(e){ showToast(e.message, 'error'); }
}

function resetAideForm(){
  ['aide-id','aide-slug','aide-categorie','aide-titre','aide-contenu'].forEach(id=>{const el=document.getElementById(id);if(el)el.value='';});
}
function editAideArticle(slug){
  const a = ESPACECLIENT_AIDE.find(x=>x.slug===slug);
  if(!a) return;
  document.getElementById('aide-id').value = a.id;
  document.getElementById('aide-slug').value = a.slug;
  document.getElementById('aide-categorie').value = a.categorie||'';
  document.getElementById('aide-titre').value = a.titre||'';
  document.getElementById('aide-contenu').value = a.contenu||'';
  document.getElementById('aide-form').scrollIntoView({behavior:'smooth'});
}
async function saveAideArticle(){
  try{
    const r = await fetch(API('admin-aide'), {method:'POST', headers:authHeaders(), body:JSON.stringify({
      action:'upsert',
      id: document.getElementById('aide-id').value||null,
      slug: document.getElementById('aide-slug').value,
      categorie: document.getElementById('aide-categorie').value,
      titre: document.getElementById('aide-titre').value,
      contenu: document.getElementById('aide-contenu').value,
    })});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    showToast('Article enregistré', 'success');
    loadEspaceClient();
  }catch(e){ showToast(e.message, 'error'); }
}
function deleteAideArticle(id){
  confirmAction('Supprimer cet article ?', async () => {
    try{
      const r = await fetch(API('admin-aide'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'delete', id})});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      showToast('Article supprimé', 'success');
      loadEspaceClient();
    }catch(e){ showToast(e.message, 'error'); }
  }, {danger:true, yesLabel:'Supprimer'});
}

async function saveAssistance(){
  try{
    const r = await fetch(API('admin-assistance'), {method:'POST', headers:authHeaders(), body:JSON.stringify({
      action:'update',
      horaires: document.getElementById('assist-horaires').value,
      telephone: document.getElementById('assist-tel').value,
      email: document.getElementById('assist-email').value,
      urgence: document.getElementById('assist-urgence').value,
    })});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    showToast('Assistance mise à jour', 'success');
  }catch(e){ showToast(e.message, 'error'); }
}

// ── CLIENTS ───────────────────────────────────────────────────────────────────
// Fiche persistante par client (déduplication par téléphone) — jusqu'ici
// chaque réservation était une île isolée, aucune mémoire d'une fois sur
// l'autre. La note "accès difficile" (digicode, étage, parking...) est
// rattachée au client, pas à une réservation ni à un appareil, pour profiter
// à toute visite future — jamais un blocage, juste une info.
let CLIENTS_CACHE = [];
async function loadClients(silent){
  const zone = document.getElementById('tab-clients');
  if(!silent) zone.innerHTML = loading();
  try{
    const r = await fetch(API('admin-clients'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list'})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    CLIENTS_CACHE = d.clients || [];
    renderClients();
  }catch(e){
    zone.innerHTML = '<p class="empty">Erreur de chargement. Réessaie.</p>';
  }
}
function clientCardHtml(c){
  // La raison sociale n'a plus sa place dans une pastille .chip (pensée pour
  // un mot-clé court et fixe genre "Confirmée") : un nom d'entreprise long
  // ("Société Immobilière et Commerciale de la Côte d'Azur — Établissements
  // Réunis SARL...") avec le nowrap hérité des pastilles ne pouvait ni
  // rétrécir ni passer à la ligne — la carte débordait de 300px+ hors de
  // l'écran sur mobile. Affichée en texte normal dans .row-meta comme le
  // reste des coordonnées, elle passe à la ligne comme n'importe quel texte.
  return `
    <div class="row-item">
      <div class="row-top">
        <span class="row-title">${escHtml((c.prenom||'')+' '+(c.nom||''))}</span>
        <span class="chip inactif">${c.nb_reservations} réservation${c.nb_reservations>1?'s':''}</span>
      </div>
      ${c.raison_sociale?`<div class="row-meta">${IC_OFFICE} ${escHtml(c.raison_sociale)}</div>`:''}
      <div class="row-meta">${escHtml(c.tel||'—')}${c.email?' · '+escHtml(c.email):''}${c.tel_secondaire?' · '+IC_PHONE+' Secours : '+escHtml(c.tel_secondaire):''}${c.siret?' · SIRET : '+escHtml(c.siret):''}${c.derniere_adresse?'<br/>Dernière adresse : '+escHtml(c.derniere_adresse):''}</div>
      ${c.acces_difficile?`<div class="row-meta" style="color:var(--blue);font-weight:700;margin-top:6px">${IC_PIN} ${escHtml(c.acces_difficile)}</div>`:''}
      <div class="row-actions">
        ${contactButtonsHtml(c.tel)}
        <button class="btn btn-grey" onclick="editAccesDifficile(${c.id}, '${(c.acces_difficile||'').replace(/'/g,"\\'")}')">${c.acces_difficile?'Modifier':'Ajouter'} une note d'accès</button>
        <button class="btn btn-blue" onclick="openClientFiche(${c.id})">${BOARD_IC_PERSON} Fiche client</button>
      </div>
    </div>`;
}
let CLI_SORT = {col:null, dir:1};
function sortClientsTable(col){
  CLI_SORT = CLI_SORT.col===col ? {col, dir:CLI_SORT.dir*-1} : {col, dir:1};
  renderClients();
}
const CLI_SORT_GETTERS = {
  nom:         c => ((c.prenom||'')+' '+(c.nom||'')).trim(),
  tel:         c => c.tel||'',
  email:       c => c.email||'',
  derniere:    c => c.derniere_date_debut||'',
  reservations: c => c.nb_reservations||0,
};
// Un clic sur la ligne ouvre la fiche client (comportement identique à
// l'ancien bouton "👤 Fiche client" de la carte) — sauf clic sur un bouton
// d'action de la cellule Actions, qui garde son propre comportement.
function clientsTableHtml(items){
  let rows = items;
  const getter = CLI_SORT.col && CLI_SORT_GETTERS[CLI_SORT.col];
  if(getter){
    rows = [...items].sort((a,b) => {
      const va = getter(a), vb = getter(b);
      const cmp = typeof va==='number' ? va-vb : String(va).localeCompare(String(vb), 'fr');
      return cmp * CLI_SORT.dir;
    });
  }
  const cols = [
    {key:'nom', label:'Nom'}, {key:'tel', label:'Téléphone'}, {key:'email', label:'Email'},
    {key:'derniere', label:'Dernière réservation'}, {key:'reservations', label:'Nb résas'},
  ];
  const thHtml = c => `<th onclick="sortClientsTable('${c.key}')" class="${CLI_SORT.col===c.key?'sorted':''}">${c.label}<span class="sort-arrow">${CLI_SORT.col===c.key?(CLI_SORT.dir===1?'▲':'▼'):'▲'}</span></th>`;
  const rowHtml = c => `<tr onclick="openClientFiche(${c.id})" style="cursor:pointer">
    <td style="white-space:nowrap">${c.acces_difficile?`<span title="${escHtml(c.acces_difficile)}">${IC_PIN} </span>`:''}${escHtml((c.prenom||'')+' '+(c.nom||''))}${c.raison_sociale?' '+IC_OFFICE:''}</td>
    <td style="white-space:nowrap">${escHtml(c.tel||'—')}</td>
    <td class="ellipsis">${escHtml(c.email||'—')}</td>
    <td style="white-space:nowrap">${c.derniere_date_debut?frDateCourt(c.derniere_date_debut):'—'}</td>
    <td class="num">${c.nb_reservations}</td>
    <td onclick="event.stopPropagation()"><div class="table-actions">${contactButtonsHtml(c.tel)}<button class="btn btn-grey" onclick="editAccesDifficile(${c.id}, '${(c.acces_difficile||'').replace(/'/g,"\\'")}')" title="${c.acces_difficile?'Modifier':'Ajouter'} une note d'accès">${IC_PIN}</button></div></td>
  </tr>`;
  return `
    <div class="admin-table-wrap"><table class="admin-table">
      <thead><tr>${cols.map(thHtml).join('')}<th>Actions</th></tr></thead>
      <tbody>${rows.map(rowHtml).join('')}</tbody>
    </table></div>`;
}
function renderClients(){
  const zone = document.getElementById('tab-clients');
  const oldSearch = document.getElementById('cli-search');
  const q = (oldSearch?.value || '').trim().toLowerCase();
  let items = CLIENTS_CACHE;
  if(q){
    items = items.filter(c => [c.prenom,c.nom,c.tel,c.email].filter(Boolean).join(' ').toLowerCase().includes(q));
  }
  const listHtml = items.length
    ? `<div class="table-toggle-zone"><div class="row-grid">${items.map(clientCardHtml).join('')}</div>${clientsTableHtml(items)}</div>`
    : '<p class="empty">👤 Aucun client pour l\'instant.</p>';
  // Le champ de recherche est recréé à chaque rendu (il fait partie du HTML
  // regénéré) — sans ça, il perdait le focus et la position du curseur
  // pendant la frappe.
  const hadFocus = document.activeElement === oldSearch;
  const caret = oldSearch?.selectionStart;
  zone.innerHTML = `
    <div class="list-toolbar">
      <input type="text" id="cli-search" placeholder="🔎 Rechercher un client, un téléphone…" oninput="renderClientsDebounced()" value="${escHtml(oldSearch?.value||'')}"/>
      <button class="list-toolbar-export" onclick="exportClientsCsv()" title="Exporter la liste en CSV">${IC_DOWNLOAD} CSV</button>
    </div>
    ${listHtml}`;
  if(hadFocus){
    const newSearch = document.getElementById('cli-search');
    newSearch?.focus();
    if(caret!=null) newSearch?.setSelectionRange(caret, caret);
  }
}
function exportClientsCsv(){
  if(!CLIENTS_CACHE.length){ showToast('Aucun client à exporter', 'error'); return; }
  downloadCsv(`clients-${new Date().toISOString().slice(0,10)}.csv`, CLIENTS_CACHE, [
    {label:'Prénom', value:'prenom'},
    {label:'Nom', value:'nom'},
    {label:'Entreprise', value:'raison_sociale'},
    {label:'SIRET', value:'siret'},
    {label:'Téléphone', value:'tel'},
    {label:'Téléphone secours', value:'tel_secondaire'},
    {label:'Email', value:'email'},
    {label:'Réservations', value:'nb_reservations'},
    {label:'Dernière adresse', value:'derniere_adresse'},
    {label:'Note d\'accès', value:'acces_difficile'},
  ]);
}
function editAccesDifficile(id, current){
  promptAction({
    title: "Note d'accès",
    label: 'Digicode, étage sans ascenseur, parking impossible… (visible par l\'admin et le livreur, jamais bloquant)',
    value: current, placeholder: 'Ex : digicode 4B12, sonner fort',
  }, async (value) => {
    try{
      const r = await fetch(API('admin-clients'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'update', id, acces_difficile:value})});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      loadClients();
      showToast('Note mise à jour', 'success');
    }catch(e){ showToast(`Note non enregistrée : ${e.message}`, 'error'); }
  });
}
// ── FICHE CLIENT (suivi en direct + édition) ────────────────────────────────
// Vue détaillée d'un client : avancement en direct de sa mission active
// (étape par étape), photos au fur et à mesure, incidents liés — sécurité et
// traçabilité en cas de litige. L'admin reste un observateur passif (pas de
// bureau, le transporteur est autonome) : cette vue affiche, elle n'agit
// jamais sur le transporteur. Polling 8s sur le modèle de openLiveMap/
// refreshLivePosition (admin/index.html) — overlay indépendant de
// #modal-overlay-el pour que isUserBusy() ne mette pas en pause le suivi
// juste quand la fiche est ouverte.
let CLIENT_FICHE_ID = null;
let CLIENT_FICHE_POLL = null;
let CLIENT_FICHE_DATA = null;
let CLIENT_COMMS_DATA = null;
const CANAL_ICON = { email: IC_MAIL, sms: IC_CHAT };

const MISSION_STEP_LABEL = {
  accepted_at: 'Acceptée', depart_at: 'En route', client_notifie_at: 'Client notifié', arrivee_at: 'Arrivée sur place',
  signature_client_at: 'Signature client', vidange_at: 'Vidange vérifiée', fait_at: 'Terminée',
};

function closeClientFiche(){
  if(CLIENT_FICHE_POLL) clearInterval(CLIENT_FICHE_POLL);
  CLIENT_FICHE_POLL = null;
  CLIENT_FICHE_ID = null;
  CLIENT_FICHE_DATA = null;
  CLIENT_COMMS_DATA = null;
  const o = document.getElementById('client-fiche-overlay');
  if(o) o.remove();
}

async function openClientFiche(clientId){
  closeClientFiche();
  CLIENT_FICHE_ID = clientId;
  const overlay = document.createElement('div');
  overlay.className = 'map-overlay';
  overlay.id = 'client-fiche-overlay';
  overlay.innerHTML = `
    <div class="map-modal" style="max-width:640px;max-height:88vh;overflow-y:auto">
      <div class="map-modal-head"><h2>Fiche client</h2><button onclick="closeClientFiche()">✕</button></div>
      <div id="client-fiche-body" style="padding:0 20px 20px"><p class="empty">Chargement…</p></div>
      <div id="client-comms-body" style="padding:0 20px 20px"><p class="empty">Chargement…</p></div>
    </div>`;
  overlay.addEventListener('click', e => { if(e.target===overlay) closeClientFiche(); });
  document.body.appendChild(overlay);
  // Communications chargées une fois à l'ouverture, pas dans le polling 8s
  // de la mission en cours — l'historique/le planning email ne change pas
  // assez vite pour justifier un rafraîchissement automatique.
  await Promise.all([loadClientFiche(), loadClientCommunications()]);
  CLIENT_FICHE_POLL = setInterval(loadClientFiche, 8000);
}

async function loadClientFiche(){
  const body = document.getElementById('client-fiche-body');
  if(!body || !CLIENT_FICHE_ID) return; // fiche fermée entre-temps
  try{
    const r = await fetch(API('admin-clients'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'fiche', id:CLIENT_FICHE_ID})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    CLIENT_FICHE_DATA = d;
    // Fusionnés dans INCIDENTS_CACHE (pas juste gardés en local à la fiche) :
    // openAssuranceModal() y cherche l'incident par id quel que soit l'écran
    // d'où le bouton "🛡️ Assurance" a été cliqué.
    (d.incidents||[]).forEach(inc => {
      const idx = INCIDENTS_CACHE.findIndex(x => x.id === inc.id);
      if(idx >= 0) INCIDENTS_CACHE[idx] = inc; else INCIDENTS_CACHE.push(inc);
    });
    renderClientFiche(d);
  }catch(e){
    body.innerHTML = `<p class="empty">${escHtml(e.message)}</p>`;
  }
}

function missionStepsHtml(m){
  const steps = [
    ['accepted_at', m.accepted_at], ['depart_at', m.depart_at], ['client_notifie_at', m.client_notifie_at], ['arrivee_at', m.arrivee_at],
    (m.type==='livraison' ? ['signature_client_at', m.signature_client_at] : ['vidange_at', m.vidange_at]),
    ['fait_at', m.fait_at],
  ];
  return `<div style="margin-top:8px;font-size:13px">
    ${steps.map(([key, at]) => `<div style="display:flex;justify-content:space-between;gap:8px;padding:3px 0;color:${at?'var(--black)':'var(--grey-soft)'}">
      <span>${at?IC_CHECK:'<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0;opacity:.5"><rect x="3" y="3" width="18" height="18" rx="3"/></svg>'} ${MISSION_STEP_LABEL[key]}</span>${at?`<span style="color:var(--grey)">${frDateHeure(at)}</span>`:''}
    </div>`).join('')}
  </div>`;
}

function missionPhotosHtml(m){
  const KINDS = [['photo_depart_ok','photo_depart'],['photo_installation_ok','photo_installation'],['photo_retour_ok','photo_retour'],['photo_absence_ok','photo_absence']];
  const buttons = KINDS.filter(([flag]) => m[flag]).map(([,kind]) => `<button class="btn btn-grey" onclick="viewMedia(${m.id},'${kind}')">${MEDIA_KIND_LABEL[kind]||kind}</button>`).join('');
  return buttons ? `<div class="row-actions" style="margin-top:8px">${buttons}</div>` : '';
}

function renderClientFiche(d){
  const body = document.getElementById('client-fiche-body');
  if(!body) return;
  const c = d.client;
  const head = document.querySelector('#client-fiche-overlay .map-modal-head h2');
  if(head) head.innerHTML = `${BOARD_IC_PERSON} ${escHtml(((c.prenom||'')+' '+(c.nom||'')).trim() || 'Client')}`;

  const missionsHtml = (d.missions_actives||[]).length
    ? d.missions_actives.map(m => `
      <div class="card" style="margin-bottom:12px;padding:14px 16px">
        <div class="row-top">
          <span class="row-title">${m.type==='livraison'?IC_BOX+' Livraison':m.type==='recuperation'?IC_CYCLE+' Récupération':BOARD_IC_PIN+' '+escHtml(m.type||'Mission')}</span>
          <span class="chip ${m.statut}">${LIV_LABEL[m.statut]||m.statut}</span>
        </div>
        <div class="row-meta">${frDate(m.date_prevue)}${m.creneau?' · '+escHtml(m.creneau):''}</div>
        ${missionStepsHtml(m)}
        ${m.statut==='probleme' ? `<div class="row-meta" style="color:var(--red);font-weight:700;margin-top:8px">${IC_WARN} Problème : ${escHtml(m.probleme_description||m.probleme_type||'')}</div>` : ''}
        ${missionPhotosHtml(m)}
      </div>`).join('')
    : '<p class="empty">Aucune mission en cours actuellement.</p>';

  const incidentsHtml = (d.incidents||[]).length
    ? d.incidents.map(i => `
      <div class="row-item">
        <div class="row-top">
          <span class="row-title">${INCIDENT_TYPE_LABEL[i.type]||i.type}</span>
          <span class="chip ${INCIDENT_CHIP[i.statut]||''}">${INCIDENT_STATUT_LABEL[i.statut]||i.statut}</span>
        </div>
        <div class="row-meta">${new Date(i.created_at).toLocaleString('fr-FR',{dateStyle:'medium',timeStyle:'short'})}${i.transporteur?.nom?' · '+IC_TRUCK+' '+escHtml(i.transporteur.nom):''}${i.description?' · '+escHtml(i.description):''}${i.montant_facture_cents?' · '+euros(i.montant_facture_cents):''}</div>
        ${assuranceMetaHtml(i)}
        ${incidentActionsHtml(i).replace(/updateIncidentStatut\(/g,'updateIncidentStatutInFiche(')}
      </div>`).join('')
    : '<p class="empty">Aucun incident enregistré pour ce client.</p>';

  const latestResa = (d.reservations||[])[0] || null;

  const resaOptionsHtml = (d.reservations||[])
    .map(r => `<option value="${r.id}">${escHtml(r.ref)} — ${frDate(r.date_debut)}</option>`).join('');
  const docsHtml = (d.reservations||[]).length ? `
    <select id="doc-gen-resa" onchange="loadDocsForResa(this.value)">${resaOptionsHtml}</select>
    <div id="docs-list" style="margin-top:12px"><p class="empty" style="font-size:13px">Chargement…</p></div>
    <details id="doc-gen-form" style="margin-top:12px">
      <summary style="cursor:pointer;font-size:13px;font-weight:600;color:var(--blue)">${IC_PLUS} Générer de nouveaux documents</summary>
      <div style="margin-top:10px">
        <label style="display:flex;align-items:center;gap:8px;margin-top:6px;cursor:pointer;font-size:13.5px">
          <input type="checkbox" id="doc-gen-location" checked/> Contrat + facture de location
        </label>
        <label style="display:flex;align-items:center;gap:8px;margin-top:6px;cursor:pointer;font-size:13.5px">
          <input type="checkbox" id="doc-gen-vente"/> Facture d'achat (Offre Privilège)
        </label>
        <button class="btn btn-blue" style="margin-top:12px" onclick="genererDocumentsClient(this)">Générer et envoyer</button>
      </div>
    </details>
  ` : '<p class="empty">Aucune réservation.</p>';

  body.innerHTML = `
    <div class="row-meta" style="margin-top:4px;display:flex;align-items:center;gap:6px;flex-wrap:wrap">
      <span>${escHtml(c.tel||'—')}${c.email?' · '+escHtml(c.email):''}</span>
      ${contactButtonsHtml(c.tel)}
    </div>
    <div class="row-meta">
      ${latestResa?.adresse?escHtml(latestResa.adresse):''}
      ${latestResa?.instructions_acces?'<br/>'+IC_PIN+' '+escHtml(latestResa.instructions_acces):''}
    </div>
    ${c.acces_difficile?`<div class="row-meta" style="color:var(--blue);font-weight:700;margin-top:6px">${IC_PIN} ${escHtml(c.acces_difficile)}</div>`:''}
    <div class="row-actions" style="margin-top:10px">
      <button class="btn btn-grey" onclick="openEditClientFicheModal()">${IC_EDIT} Modifier la fiche</button>
    </div>

    <div class="section-title" style="margin-top:18px">${IC_LIVE} Mission en cours (mise à jour toutes les 8s)</div>
    ${missionsHtml}

    <div class="section-title" style="margin-top:18px">${IC_LIST} Réservations</div>
    ${(d.reservations||[]).length ? (d.reservations||[]).map(r => `
      <div class="row-item" style="cursor:pointer" onclick="voirReservationRef('${escHtml((r.ref||'').replace(/'/g,"\\'"))}')">
        <div class="row-top">
          <span class="row-title">${isInternalRef(r.ref)?'Réservation':escHtml(r.ref)}</span>
          <span class="chip ${r.statut}">${RESA_LABEL[r.statut]||r.statut}</span>
        </div>
        <div class="row-meta">${frDate(r.date_debut)}${r.adresse?' · '+escHtml(r.adresse):''}</div>
      </div>`).join('') : '<p class="empty">Aucune réservation.</p>'}

    <div class="section-title" style="margin-top:18px">${IC_DOC} Documents</div>
    <div class="card" style="padding:14px 16px">${docsHtml}</div>

    <div class="section-title" style="margin-top:18px">${IC_TOOL} Incidents</div>
    ${incidentsHtml}
  `;
  // Charge automatiquement les documents de la première réservation dès l'ouverture
  const firstResaId = (d.reservations||[])[0]?.id;
  if(firstResaId) setTimeout(() => loadDocsForResa(firstResaId), 0);
}
// Charge et affiche la liste des documents d'une réservation dans la fiche client.
// Appelé automatiquement quand on change la réservation dans le select.
async function loadDocsForResa(resaId){
  resaId = parseInt(resaId);
  const zone = document.getElementById('docs-list');
  if(!zone || !resaId) return;
  zone.innerHTML = '<p class="empty" style="font-size:13px">Chargement…</p>';
  try{
    const r = await fetch(API('admin-documents'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list', reservation_id:resaId})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    const docs = d.documents || [];
    if(!docs.length){
      zone.innerHTML = '<p class="empty" style="font-size:13px">Aucun document généré pour cette réservation.</p>';
      return;
    }
    const DOC_LABEL = {contrat:'Contrat de location', facture:'Facture', facture_vente:'Facture d\'achat', avenant:'Avenant de prolongation'};
    const STATUT_CHIP = {genere:'chip inactif', envoye:'chip a_faire', consulte:'chip fait'};
    const STATUT_LABEL = {genere:'Généré', envoye:'Envoyé', consulte:'Consulté'};
    zone.innerHTML = docs.map(doc => `
      <div class="row-item" style="padding:10px 12px;margin-bottom:6px;display:flex;align-items:center;gap:10px">
        <span style="color:var(--grey-soft);display:flex">${doc.type==='facture'||doc.type==='facture_vente'?IC_RECEIPT:IC_DOC}</span>
        <div style="flex:1;min-width:0">
          <div style="font-weight:600;font-size:13.5px">${DOC_LABEL[doc.type]||doc.type}${doc.numero?' · <span style="font-size:12px;color:var(--grey)">'+escHtml(doc.numero)+'</span>':''}</div>
          <div style="font-size:12px;color:var(--grey)">${new Date(doc.genere_at).toLocaleString('fr-FR',{dateStyle:'short',timeStyle:'short'})}</div>
        </div>
        <span class="${STATUT_CHIP[doc.statut]||'chip inactif'}" style="font-size:11px">${STATUT_LABEL[doc.statut]||doc.statut}</span>
        <button class="btn btn-grey" style="padding:3px 10px;font-size:11px;width:auto;min-height:auto" onclick="voirDocumentAdmin(${doc.id},this)">Voir</button>
      </div>`).join('');
  }catch(e){
    zone.innerHTML = `<p class="empty" style="font-size:13px">${escHtml(e.message)}</p>`;
  }
}

// Ouvre un document dans un nouvel onglet via une URL signée (valide 1h).
async function voirDocumentAdmin(docId, btn){
  if(btn) btn.disabled = true;
  try{
    const r = await fetch(API('admin-documents'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'view_url', id:docId})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    window.open(d.url, '_blank');
  }catch(e){
    showToast(e.message, 'error');
  }finally{
    if(btn) btn.disabled = false;
  }
}

async function genererDocumentsClient(btn){
  const resaId = parseInt(document.getElementById('doc-gen-resa')?.value);
  const contratFacture = document.getElementById('doc-gen-location')?.checked;
  const factureVente = document.getElementById('doc-gen-vente')?.checked;
  if(!resaId || (!contratFacture && !factureVente)){ showToast('Choisis au moins un document', 'error'); return; }
  btn.disabled = true;
  try{
    const r = await fetch(API('admin-clients'), {method:'POST', headers:authHeaders(), body:JSON.stringify({
      action:'generer_documents', reservation_id:resaId, contrat_facture:contratFacture, facture_vente:factureVente,
    })});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    const messages = [];
    if(contratFacture) messages.push(d.resultats.contrat_facture==='genere' ? 'Contrat + facture générés et envoyés' : 'Contrat + facture déjà existants');
    if(factureVente){
      if(d.resultats.facture_vente==='genere') messages.push('Facture d\'achat générée et envoyée');
      else if(d.resultats.facture_vente==='deja_genere') messages.push('Facture d\'achat déjà existante');
      else messages.push('Pas d\'Offre Privilège acceptée pour cette réservation');
    }
    showToast(messages.join(' · '), 'success');
    loadClientCommunications();
    loadDocsForResa(resaId); // rafraîchit la liste après génération
  }catch(e){
    showToast(e.message, 'error');
  }finally{
    btn.disabled = false;
  }
}

async function updateIncidentStatutInFiche(id, statut, btnEl){
  if(btnEl) btnEl.disabled = true;
  try{
    const r = await fetch(API('admin-incidents'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'update', id, statut})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    loadClientFiche();
    showToast('Incident mis à jour', 'success');
  }catch(e){
    if(btnEl) btnEl.disabled = false;
    showToast(e.message, 'error');
  }
}

// ── Communications (panneau emails/SMS de la fiche client) ──────────────────
async function loadClientCommunications(){
  const zone = document.getElementById('client-comms-body');
  if(!zone || !CLIENT_FICHE_ID) return; // fiche fermée entre-temps
  try{
    const r = await fetch(API('admin-emails'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'client_timeline', client_id:CLIENT_FICHE_ID})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    CLIENT_COMMS_DATA = d;
    renderClientCommunications(d);
  }catch(e){
    zone.innerHTML = `<p class="empty">${escHtml(e.message)}</p>`;
  }
}

function renderClientCommunications(d){
  const zone = document.getElementById('client-comms-body');
  if(!zone) return;

  const upcomingHtml = (d.upcoming||[]).length
    ? d.upcoming.map(u => {
        const statutChip = !u.actif_globalement
          ? `<span class="chip inactif">Désactivé pour tous les clients</span>`
          : u.skip
            ? `<span class="chip ${u.skip==='pause'?'en_attente':'annulee'}">${u.skip==='pause'?'En pause':'Supprimé'}</span>`
            : `<span class="chip a_faire">Prévu</span>`;
        const actionsHtml = !u.actif_globalement ? '' : u.skip
          ? `<div class="row-actions"><button class="btn btn-green" onclick="unskipClientEmail(${u.reservation_id},'${u.scenario}',this)">${IC_PLAY} Reprendre</button></div>`
          : `<div class="row-actions">
               <button class="btn btn-blue" onclick="sendClientEmailNow(${u.reservation_id},'${u.scenario}',this)">${IC_MAIL} Envoyer maintenant</button>
               <button class="btn btn-grey" onclick="skipClientEmail(${u.reservation_id},'${u.scenario}','pause',this)">${IC_PAUSE} Mettre en pause</button>
               <button class="btn btn-red" onclick="skipClientEmail(${u.reservation_id},'${u.scenario}','suppression',this)">${IC_TRASH} Supprimer</button>
             </div>`;
        return `
        <div class="row-item">
          <div class="row-top">
            <span class="row-title">${IC_MAIL} ${escHtml(u.libelle)}</span>
            ${statutChip}
          </div>
          <div class="row-meta">${frDate(u.date)}${(u.ref && !isInternalRef(u.ref))?' · '+escHtml(u.ref):''}</div>
          ${actionsHtml}
        </div>`;
      }).join('')
    : '<p class="empty">Aucun envoi programmé à venir.</p>';

  const sentHtml = (d.sent||[]).length
    ? d.sent.map(e => `
      <div class="row-item">
        <div class="row-top">
          <span class="row-title">${CANAL_ICON[e.canal]||IC_MAIL} ${escHtml(e.libelle)}</span>
          <span class="chip ${e.statut==='envoye'?'fait':'probleme'}">${e.statut==='envoye'?'Envoyé':'Erreur'}</span>
        </div>
        <div class="row-meta">${new Date(e.created_at).toLocaleString('fr-FR',{dateStyle:'medium',timeStyle:'short'})}${(e.ref && !isInternalRef(e.ref))?' · '+escHtml(e.ref):''}${e.erreur?' · '+escHtml(e.erreur):''}</div>
        <div class="row-actions">
          <button class="btn btn-grey" onclick="viewCommunicationContent(${e.id},this)">${IC_EYE} Aperçu</button>
          ${e.reservation_id?`<button class="btn btn-blue" onclick="sendClientEmailNow(${e.reservation_id},'${e.scenario}',this)">${IC_MAIL} Renvoyer</button>`:''}
        </div>
      </div>`).join('')
    : '<p class="empty">Aucun envoi enregistré pour l\'instant.</p>';

  // Emails "événementiels" (confirmation, post-installation, fin de
  // location) : déclenchés par le code métier, pas par une date — n'existent
  // ni dans "à venir" ni dans "envoyées" tant qu'ils n'ont jamais réellement
  // été tentés. Ex. : mail de confirmation jamais parti (email manquant au
  // moment du paiement, erreur avalée) — sans cette section, rien ne permet
  // de le voir ni de le rattraper depuis la fiche.
  const evenementielsHtml = (d.evenementiels||[]).length
    ? d.evenementiels.map(u => {
        const statutChip = !u.actif_globalement
          ? `<span class="chip inactif">Désactivé pour tous les clients</span>`
          : u.skip
            ? `<span class="chip ${u.skip==='pause'?'en_attente':'annulee'}">${u.skip==='pause'?'En pause':'Supprimé'}</span>`
            : `<span class="chip a_faire">Jamais envoyé</span>`;
        const actionsHtml = !u.actif_globalement ? '' : u.skip
          ? `<button class="btn btn-green" onclick="unskipClientEmail(${u.reservation_id},'${u.scenario}',this)">${IC_PLAY} Reprendre</button>`
          : `<button class="btn btn-blue" onclick="sendClientEmailNow(${u.reservation_id},'${u.scenario}',this)">${IC_MAIL} Envoyer maintenant</button>`;
        return `
        <div class="row-item">
          <div class="row-top">
            <span class="row-title">${IC_MAIL} ${escHtml(u.libelle)}</span>
            ${statutChip}
          </div>
          <div class="row-meta">${(u.ref && !isInternalRef(u.ref))?escHtml(u.ref):''}</div>
          <div class="row-actions">${actionsHtml}</div>
        </div>`;
      }).join('')
    : '';

  zone.innerHTML = `
    <div class="section-title">${IC_MAIL} Communications — à venir</div>
    ${upcomingHtml}
    ${evenementielsHtml ? `<div class="section-title" style="margin-top:18px">${IC_MAIL} Emails ponctuels (confirmation, installation, fin de location)</div>${evenementielsHtml}` : ''}
    <div class="section-title" style="margin-top:18px">${IC_MAIL} Communications — envoyées</div>
    ${sentHtml}
  `;
}
// Envoi manuel immédiat d'un scénario (bypass "jamais deux fois", voir
// action 'resend' de admin-emails.js) — utilisé pour rattraper un envoi
// événementiel jamais parti (ex. confirmation) ou renvoyer un email déjà
// envoyé (client qui l'a perdu). Respecte toujours le scénario
// désactivé/mis en pause pour ce client.
// Bouton "Envoyer le rappel de récupération" sur une mission (onglet
// Missions, demande d'Aly 2026-08-25 : "je veux pouvoir l'envoyer à tout
// moment si besoin"). Même circuit que sendClientEmailNow ci-dessous
// (action 'resend', déjà forcé côté serveur — "déjà envoyé aujourd'hui"
// n'est jamais bloquant), avec une différence : si ce SMS a été mis en
// pause pour cette réservation précise (bouton "Mettre en pause" de la
// fiche client), on le reprend automatiquement avant de renvoyer plutôt
// que de laisser l'admin chercher où le débloquer — "à tout moment"
// doit marcher en un clic, pas deux écrans.
async function envoyerRappelRecuperation(reservationId, creneau, datePrevue, btnEl){
  if(btnEl) btnEl.disabled = true;
  const scenario = 'sms_rappel_recuperation';
  // creneau/date_prevue : ceux de LA mission sur laquelle le bouton a été
  // cliqué — transmis tels quels pour que le SMS annonce exactement ce
  // créneau-là, jamais un recalcul indépendant côté serveur (voir
  // sendRappelRecuperationSms, _lib/reservations.js).
  const body = {action:'resend', reservation_id:reservationId, scenario, creneau, date_prevue:datePrevue};
  try{
    const r = await fetch(API('admin-emails'), {method:'POST', headers:authHeaders(), body:JSON.stringify(body)});
    const d = await r.json();
    if(r.ok){ showToast('SMS de rappel envoyé', 'success'); return; }
    if(d.reason !== 'skipped_by_admin') throw new Error(d.error||'Erreur');
    // En pause : on reprend puis on renvoie, en un seul clic pour l'admin.
    const ru = await fetch(API('admin-emails'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'unskip', reservation_id:reservationId, scenario})});
    const du = await ru.json();
    if(!ru.ok) throw new Error(du.error||'Erreur');
    const r2 = await fetch(API('admin-emails'), {method:'POST', headers:authHeaders(), body:JSON.stringify(body)});
    const d2 = await r2.json();
    if(!r2.ok) throw new Error(d2.error||'Erreur');
    showToast('Reprise + SMS de rappel envoyé', 'success');
  }catch(e){
    showToast(e.message, 'error');
  }finally{
    if(btnEl) btnEl.disabled = false;
  }
}
async function sendClientEmailNow(reservationId, scenario, btnEl){
  if(btnEl) btnEl.disabled = true;
  try{
    const r = await fetch(API('admin-emails'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'resend', reservation_id:reservationId, scenario})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    loadClientCommunications();
    showToast('Email envoyé', 'success');
  }catch(e){
    if(btnEl) btnEl.disabled = false;
    showToast(e.message, 'error');
  }
}

// action: 'pause' (réversible, l'envoi reste visible avec un bouton
// Reprendre) ou 'suppression' (même mécanisme de blocage, juste présenté
// comme définitif) — voir email_skip et wasScenarioSkipped() dans
// api/_lib/emailEngine.js. Ne touche jamais aux autres scénarios/réservations.
async function skipClientEmail(reservationId, scenario, skipAction, btnEl){
  if(btnEl) btnEl.disabled = true;
  try{
    const r = await fetch(API('admin-emails'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'skip', reservation_id:reservationId, scenario, skip_action:skipAction})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    loadClientCommunications();
    showToast(skipAction==='pause' ? 'Envoi mis en pause' : 'Envoi supprimé', 'success');
  }catch(e){
    if(btnEl) btnEl.disabled = false;
    showToast(e.message, 'error');
  }
}
async function unskipClientEmail(reservationId, scenario, btnEl){
  if(btnEl) btnEl.disabled = true;
  try{
    const r = await fetch(API('admin-emails'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'unskip', reservation_id:reservationId, scenario})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    loadClientCommunications();
    showToast('Envoi repris', 'success');
  }catch(e){
    if(btnEl) btnEl.disabled = false;
    showToast(e.message, 'error');
  }
}

// Ouvre le contenu exact envoyé (email ou SMS) dans un vrai nouvel onglet —
// pas une pop-up in-page — via un Blob, pour un aperçu fidèle même si le
// modèle a changé depuis (voir contenu sauvegardé dans email_log).
async function viewCommunicationContent(id, btnEl){
  if(btnEl) btnEl.disabled = true;
  try{
    const r = await fetch(API('admin-emails'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'content', id})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    const isHtml = d.canal !== 'sms';
    const blob = new Blob([isHtml ? d.contenu : `<!DOCTYPE html><html><head><meta charset="utf-8"><title>SMS</title></head><body style="font-family:Arial,sans-serif;white-space:pre-wrap;max-width:480px;margin:40px auto;padding:0 16px">${escHtml(d.contenu)}</body></html>`], {type:'text/html'});
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }catch(e){
    showToast(e.message, 'error');
  }finally{
    if(btnEl) btnEl.disabled = false;
  }
}

// ── Onglet Communications (cockpit) ──────────────────────────────────────────
// Vue d'ensemble de TOUS les canaux de communication client (les 8 emails/SMS
// du moteur de scénarios, les envois ponctuels, et la notification d'arrivée
// auto-déclarée par le transporteur) pour toutes les réservations actives —
// façon "tableau de bord cockpit" : un coup d'œil sur tout le monde, avec les
// anomalies remontées en premier, et un détail dépliable client par client
// pour agir (renvoyer/pauser/reprendre/voir) sans avoir à ouvrir sa fiche.
let COMMUNICATIONS_CACHE = [];
let COMMUNICATIONS_ANOMALIES = 0;
let COMMUNICATIONS_FILTER = 'anomalies'; // 'anomalies' | 'toutes'
let COMMUNICATIONS_SEARCH = '';
let COMMUNICATIONS_OPEN = new Set(); // reservation_id des fiches dépliées
let COMMUNICATIONS_JOUR = { items: [], summary: { total: 0, email: 0, sms: 0, erreurs: 0 } };
let COMMUNICATIONS_JOUR_OPEN = false;

// Libellés courts pour les pastilles (coup d'œil) — le libellé complet reste
// disponible au survol (title) et dans le détail déplié.
const COMM_SHORT_LABEL = {
  confirmation:        'Confirm.',
  suivi_j14:           'J-14',
  preparation_j3:      'J-3',
  rappel_j1:           'J-1',
  post_installation:   'Install.',
  avant_fin_location:  'Avant fin',
  rappel_recuperation: 'Récup.',
  fin_location:        'Fin loc.',
  notif_arrivee:       'Arrivée',
  sms_confirmation:    'SMS conf.',
  email_contrat_facture: 'Contrat',
  email_prolongation:  'Prolong.',
  sms_mission_confirmee: 'SMS mission',
  sms_client_absent:   'SMS absent',
  email_facture_vente: 'Facture vente',
};
const COMM_ETAT_CHIP = {
  envoye:    { cls: 'fait',      icon: '✓', label: 'Envoyé' },
  erreur:    { cls: 'probleme',  icon: '✕', label: 'Erreur' },
  retard:    { cls: 'probleme',  icon: '!', label: 'En retard' },
  pause:     { cls: 'en_attente',icon: '⏸', label: 'En pause' },
  a_venir:   { cls: 'inactif',   icon: '…', label: 'À venir' },
  desactive: { cls: 'inactif',   icon: '—', label: 'Désactivé' },
};

async function loadCommunications(){
  const zone = document.getElementById('tab-communications');
  if(!zone) return;
  try{
    const [r, rJour] = await Promise.all([
      fetch(API('admin-emails'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'cockpit'})}),
      fetch(API('admin-emails'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'jour'})}),
    ]);
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    COMMUNICATIONS_CACHE = d.clients || [];
    COMMUNICATIONS_ANOMALIES = d.anomalies || 0;
    updateTabBadge('communications', COMMUNICATIONS_ANOMALIES);
    const dJour = await rJour.json();
    if(rJour.ok) COMMUNICATIONS_JOUR = dJour;
    renderCommunications();
  }catch(e){
    zone.innerHTML = `<p class="empty">${escHtml(e.message)}</p>`;
  }
}
function setCommFilter(f){ COMMUNICATIONS_FILTER = f; renderCommunications(); }
function setCommSearch(v){ COMMUNICATIONS_SEARCH = v; renderCommunications(); }
function toggleCommDetail(reservationId){
  if(COMMUNICATIONS_OPEN.has(reservationId)) COMMUNICATIONS_OPEN.delete(reservationId);
  else COMMUNICATIONS_OPEN.add(reservationId);
  renderCommunications();
}
function toggleCommJour(){ COMMUNICATIONS_JOUR_OPEN = !COMMUNICATIONS_JOUR_OPEN; renderCommunications(); }
function commJourBoxHtml(){
  const s = COMMUNICATIONS_JOUR.summary || { total: 0, email: 0, sms: 0, erreurs: 0 };
  const resume = s.total
    ? `${s.total} envoi${s.total>1?'s':''} (${s.email} email${s.email>1?'s':''}, ${s.sms} SMS)${s.erreurs?` · ${s.erreurs} échec${s.erreurs>1?'s':''}`:''}`
    : "Aucun envoi pour l'instant aujourd'hui";
  const liste = (COMMUNICATIONS_JOUR.items||[]).map(it => {
    const heure = it.created_at ? new Date(it.created_at).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'}) : '';
    const client = escHtml((it.reservation?.prenom||'')+' '+(it.reservation?.nom||'')) || 'Client';
    const chip = it.statut==='erreur' ? '<span class="chip probleme">✕ Erreur</span>' : '<span class="chip fait">✓ Envoyé</span>';
    return `<div class="row-item" style="background:var(--bg);margin-bottom:6px">
      <div class="row-top">
        <span class="row-title">${CANAL_ICON[it.canal]||IC_MAIL} ${escHtml(it.libelle||it.scenario)} — ${client}</span>
        ${chip}
      </div>
      <div class="row-meta">${heure}${it.erreur?' · '+escHtml(it.erreur):''}</div>
    </div>`;
  }).join('');
  return `
    <div class="row-item" style="margin-bottom:14px">
      <div class="row-top" style="cursor:pointer" onclick="toggleCommJour()">
        <span class="row-title">📅 Communications du jour</span>
        <span style="font-size:13px;color:var(--grey)">${COMMUNICATIONS_JOUR_OPEN?'▾':'▸'}</span>
      </div>
      <div class="row-meta" style="cursor:pointer" onclick="toggleCommJour()">${resume}</div>
      ${COMMUNICATIONS_JOUR_OPEN ? `<div style="margin-top:10px;padding-top:10px;border-top:1px solid var(--rule)">${liste || '<p class="empty">Rien à afficher.</p>'}</div>` : ''}
    </div>`;
}

function renderCommunications(){
  const zone = document.getElementById('tab-communications');
  if(!zone) return;

  let items = COMMUNICATIONS_CACHE;
  if(COMMUNICATIONS_FILTER === 'anomalies') items = items.filter(c => c.anomalies > 0);
  const q = COMMUNICATIONS_SEARCH.trim().toLowerCase();
  if(q) items = items.filter(c => [(c.prenom||'')+' '+(c.nom||''), c.ref].join(' ').toLowerCase().includes(q));

  const banner = COMMUNICATIONS_ANOMALIES > 0
    ? `<div style="background:var(--red);color:#fff;padding:12px 16px;border-radius:var(--r);font-weight:700;margin-bottom:14px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
        <span>🔴 ${COMMUNICATIONS_ANOMALIES} anomalie${COMMUNICATIONS_ANOMALIES>1?'s':''} de communication à traiter</span>
        <button class="btn btn-red" onclick="openBulkResendModal()">${IC_CYCLE} Tout renvoyer...</button>
      </div>`
    : `<div style="background:var(--green-bg);color:var(--green);padding:12px 16px;border-radius:var(--r);font-weight:700;margin-bottom:14px">✅ Toutes les communications sont à jour</div>`;

  zone.innerHTML = `
    ${commJourBoxHtml()}
    ${banner}
    <div style="display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap;align-items:center">
      <button class="btn ${COMMUNICATIONS_FILTER==='anomalies'?'btn-blue':'btn-grey'}" onclick="setCommFilter('anomalies')">⚠️ Anomalies</button>
      <button class="btn ${COMMUNICATIONS_FILTER==='toutes'?'btn-blue':'btn-grey'}" onclick="setCommFilter('toutes')">Tous les clients</button>
      <input type="text" placeholder="🔎 Chercher un client ou une réf..." value="${escHtml(COMMUNICATIONS_SEARCH)}" oninput="setCommSearch(this.value)" style="flex:1;min-width:180px">
    </div>
    ${items.length ? items.map(c => commRowHtml(c)).join('') : `<p class="empty">${COMMUNICATIONS_FILTER==='anomalies' ? '✅ Aucune anomalie — tout est à jour.' : 'Aucun client actif ne correspond.'}</p>`}
  `;
}

function commRowHtml(c){
  const open = COMMUNICATIONS_OPEN.has(c.reservation_id);
  const pct = c.progress.total ? Math.round(100 * c.progress.done / c.progress.total) : 0;
  const pillsHtml = c.channels.map(ch => {
    const chip = COMM_ETAT_CHIP[ch.etat] || { cls: 'inactif', icon: '', label: ch.etat };
    return `<span class="chip ${chip.cls}" title="${escHtml(ch.libelle)} — ${chip.label}">${chip.icon} ${escHtml(COMM_SHORT_LABEL[ch.scenario] || ch.libelle)}</span>`;
  }).join('');
  return `
    <div class="row-item" ${c.anomalies>0?'style="border-left:3px solid var(--red)"':''}>
      <div class="row-top" style="cursor:pointer" onclick="toggleCommDetail(${c.reservation_id})">
        <span class="row-title">${c.anomalies>0?'🔴 ':''}${escHtml((c.prenom||'')+' '+(c.nom||'')) || 'Client'}</span>
        <span style="display:flex;align-items:center;gap:8px">
          ${c.anomalies>0?`<span class="chip probleme">${c.anomalies} anomalie${c.anomalies>1?'s':''}</span>`:''}
          <span style="font-size:13px;color:var(--grey)">${open?'▾':'▸'}</span>
        </span>
      </div>
      <div class="row-meta">${!isInternalRef(c.ref)?escHtml(c.ref)+' · ':''}${frDate(c.date_debut)} → ${frDate(c.date_fin)} · ${c.progress.done}/${c.progress.total} étapes</div>
      <div style="background:var(--bg);border-radius:100px;height:5px;margin:6px 0 10px;overflow:hidden"><div style="width:${pct}%;height:100%;background:var(--green)"></div></div>
      <div style="display:flex;flex-wrap:wrap;gap:6px" onclick="toggleCommDetail(${c.reservation_id})">${pillsHtml}</div>
      ${open ? commDetailHtml(c) : ''}
    </div>`;
}

function commDetailHtml(c){
  return `
    <div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--rule)">
      ${c.channels.map(ch => commChannelDetailHtml(c, ch)).join('')}
    </div>`;
}
function commChannelDetailHtml(c, ch){
  const chip = COMM_ETAT_CHIP[ch.etat] || { cls: 'inactif', icon: '', label: ch.etat };
  const atTxt = ch.at ? new Date(ch.at).toLocaleString('fr-FR',{dateStyle:'medium',timeStyle:'short'}) : '';
  const actions = [];
  if(!ch.ad_hoc){
    if(ch.etat === 'pause'){
      actions.push(`<button class="btn btn-green" onclick="commUnskip(${c.reservation_id},'${ch.scenario}',this)">▶️ Reprendre</button>`);
    } else if(ch.etat !== 'desactive'){
      actions.push(`<button class="btn btn-blue" onclick="commResend(${c.reservation_id},'${ch.scenario}',this)">✉️ ${ch.etat==='envoye'?'Renvoyer':'Envoyer maintenant'}</button>`);
      if(ch.etat !== 'envoye'){
        actions.push(`<button class="btn btn-grey" onclick="commSkip(${c.reservation_id},'${ch.scenario}','pause',this)">⏸️ Mettre en pause</button>`);
      }
    }
  }
  if(ch.log_id) actions.push(`<button class="btn btn-grey" onclick="viewCommunicationContent(${ch.log_id},this)">👁️ Aperçu</button>`);
  // Notification d'arrivée en retard : pas d'email/SMS à renvoyer (c'est le
  // transporteur qui l'envoie depuis son propre téléphone) — juste un accès
  // rapide pour appeler le client soi-même si besoin.
  if(ch.scenario === 'notif_arrivee' && ch.etat === 'retard' && c.tel){
    actions.push(`<a class="btn btn-blue" href="tel:${encodeURIComponent(c.tel)}" style="text-decoration:none">📞 Appeler le client</a>`);
  }
  return `
    <div class="row-item" style="background:var(--bg);margin-bottom:8px">
      <div class="row-top">
        <span class="row-title">${CANAL_ICON[ch.canal]||IC_MAIL} ${escHtml(ch.libelle)}</span>
        <span class="chip ${chip.cls}">${chip.label}</span>
      </div>
      ${(atTxt || ch.erreur) ? `<div class="row-meta">${atTxt}${ch.erreur?' · '+escHtml(ch.erreur):''}</div>` : ''}
      ${actions.length ? `<div class="row-actions">${actions.join('')}</div>` : ''}
    </div>`;
}

async function commResend(reservationId, scenario, btnEl){
  if(btnEl) btnEl.disabled = true;
  try{
    const r = await fetch(API('admin-emails'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'resend', reservation_id:reservationId, scenario})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    showToast('Email envoyé', 'success');
    loadCommunications();
  }catch(e){
    if(btnEl) btnEl.disabled = false;
    showToast(e.message, 'error');
  }
}
async function commSkip(reservationId, scenario, skipAction, btnEl){
  if(btnEl) btnEl.disabled = true;
  try{
    const r = await fetch(API('admin-emails'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'skip', reservation_id:reservationId, scenario, skip_action:skipAction})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    showToast(skipAction==='pause' ? 'Envoi mis en pause' : 'Envoi supprimé', 'success');
    loadCommunications();
  }catch(e){
    if(btnEl) btnEl.disabled = false;
    showToast(e.message, 'error');
  }
}
async function commUnskip(reservationId, scenario, btnEl){
  if(btnEl) btnEl.disabled = true;
  try{
    const r = await fetch(API('admin-emails'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'unskip', reservation_id:reservationId, scenario})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    showToast('Envoi repris', 'success');
    loadCommunications();
  }catch(e){
    if(btnEl) btnEl.disabled = false;
    showToast(e.message, 'error');
  }
}

// Renvoi groupé de toutes les anomalies — mais jamais à l'aveugle : la liste
// exacte de ce qui va partir est affichée avant tout envoi, avec une case à
// décocher par ligne, pour pouvoir en exclure une avant de confirmer. Cible
// toujours l'ensemble complet des anomalies (pas seulement ce que le filtre
// "Anomalies"/la recherche affichent à l'écran à cet instant). Ne concerne
// que les 8 scénarios du moteur (retard/erreur) — les envois ponctuels et la
// notification d'arrivée n'ont pas de bouton "renvoyer".
let BULK_RESEND_ITEMS = [];
function openBulkResendModal(){
  const items = [];
  for(const c of COMMUNICATIONS_CACHE){
    for(const ch of c.channels){
      if((ch.etat==='retard' || ch.etat==='erreur') && !ch.ad_hoc){
        items.push({ reservation_id: c.reservation_id, nom: ((c.prenom||'')+' '+(c.nom||'')).trim()||'Client', ref: c.ref, scenario: ch.scenario, libelle: ch.libelle, etat: ch.etat });
      }
    }
  }
  if(!items.length){ showToast('Aucun envoi à renvoyer', 'success'); return; }
  BULK_RESEND_ITEMS = items;

  closeModal();
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'modal-overlay-el';
  overlay.innerHTML = `
    <div class="modal-box" style="max-width:540px">
      <h2>${IC_CYCLE} Renvoyer les emails en anomalie</h2>
      <p class="modal-msg">Vérifie la liste avant de confirmer — décoche ce que tu ne veux pas renvoyer maintenant.</p>
      <div style="max-height:320px;overflow-y:auto;margin:12px 0;border:1px solid var(--rule);border-radius:var(--r);padding:4px 10px">
        ${items.map((it,i) => `
          <label style="display:flex;align-items:flex-start;gap:8px;padding:7px 4px;font-size:13px;border-bottom:1px solid var(--bg)">
            <input type="checkbox" class="bulk-resend-item" data-idx="${i}" checked style="margin-top:3px">
            <span>${it.etat==='erreur'?'✕':'!'} <strong>${escHtml(it.nom)}</strong>${!isInternalRef(it.ref)?' · '+escHtml(it.ref):''}<br/><span style="color:var(--grey)">${escHtml(it.libelle)}</span></span>
          </label>`).join('')}
      </div>
      <div class="modal-actions">
        <button class="btn btn-grey" onclick="closeModal()">Annuler</button>
        <button class="btn btn-blue" onclick="confirmBulkResend()">✉️ Renvoyer la sélection</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
}
async function confirmBulkResend(){
  const checked = [...document.querySelectorAll('.bulk-resend-item:checked')].map(el => BULK_RESEND_ITEMS[parseInt(el.dataset.idx)]);
  closeModal();
  if(!checked.length) return;
  showToast(`Envoi de ${checked.length} communication${checked.length>1?'s':''}...`, 'success');
  let okCount = 0, failCount = 0;
  // Séquentiel, pas en parallèle : évite de bombarder Brevo d'un coup si
  // beaucoup d'anomalies s'accumulent (ex. panne de plusieurs heures).
  for(const it of checked){
    try{
      const r = await fetch(API('admin-emails'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'resend', reservation_id:it.reservation_id, scenario:it.scenario})});
      if(r.ok) okCount++; else failCount++;
    }catch(e){ failCount++; }
  }
  showToast(`${okCount} envoyé${okCount>1?'s':''}${failCount?` · ${failCount} échec${failCount>1?'s':''}`:''}`, failCount ? 'error' : 'success');
  loadCommunications();
}

// Édition complète de la fiche : les champs client (prenom/nom/tel/email)
// vivent sur `clients`, mais adresse/instructions de livraison n'existent
// que par réservation (un client peut en avoir plusieurs dans le temps) —
// l'édition cible donc la réservation la plus récente, comme la dérivation
// en lecture seule "dernière adresse" déjà utilisée dans la liste Clients.
function openEditClientFicheModal(){
  if(!CLIENT_FICHE_DATA) return;
  const c = CLIENT_FICHE_DATA.client;
  const latestResa = (CLIENT_FICHE_DATA.reservations||[])[0] || null;
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'modal-overlay-el';
  overlay.innerHTML = `
    <div class="modal-box" style="max-width:420px;max-height:85vh;overflow-y:auto">
      <h2 style="margin-bottom:14px">${IC_EDIT} Modifier la fiche client</h2>
      <label for="ecf-prenom">Prénom</label>
      <input type="text" id="ecf-prenom" value="${escHtml(c.prenom||'')}"/>
      <label for="ecf-nom" style="margin-top:8px">Nom</label>
      <input type="text" id="ecf-nom" value="${escHtml(c.nom||'')}"/>
      <label for="ecf-tel" style="margin-top:8px">Téléphone</label>
      <input type="tel" id="ecf-tel" value="${escHtml(c.tel||'')}"/>
      <label for="ecf-email" style="margin-top:8px">Email</label>
      <input type="email" id="ecf-email" value="${escHtml(c.email||'')}"/>
      ${latestResa ? `
        <label for="ecf-adresse" style="margin-top:8px">Adresse (dernière réservation)</label>
        <input type="text" id="ecf-adresse" value="${escHtml(latestResa.adresse||'')}"/>
        <div class="inline-form" style="margin-top:8px">
          <div><label for="ecf-etage">Étage</label><input type="text" id="ecf-etage" value="${escHtml(latestResa.etage||'')}"/></div>
          <div><label for="ecf-ascenseur">Ascenseur</label><input type="text" id="ecf-ascenseur" value="${escHtml(latestResa.ascenseur||'')}"/></div>
        </div>
        <label for="ecf-instructions" style="margin-top:8px">Instructions d'accès</label>
        <input type="text" id="ecf-instructions" value="${escHtml(latestResa.instructions_acces||'')}"/>
        <label for="ecf-tel-secours" style="margin-top:8px">Téléphone secours</label>
        <input type="tel" id="ecf-tel-secours" value="${escHtml(latestResa.tel_secondaire||'')}"/>
      ` : '<p class="step-hint" style="margin-top:8px">Aucune réservation pour ce client — pas d\'adresse à modifier pour l\'instant.</p>'}
      <div class="modal-actions" style="margin-top:18px">
        <button class="btn btn-grey">Annuler</button>
        <button class="btn btn-blue">Enregistrer</button>
      </div>
      <div class="err" id="ecf-err"></div>
    </div>`;
  document.body.appendChild(overlay);
  const [cancelBtn, okBtn] = overlay.querySelectorAll('.modal-actions .btn');
  cancelBtn.onclick = closeModal;
  okBtn.onclick = async () => {
    const errEl = document.getElementById('ecf-err');
    errEl.style.display = 'none';
    okBtn.disabled = true;
    try{
      const r = await fetch(API('admin-clients'), {method:'POST', headers:authHeaders(), body:JSON.stringify({
        action: 'update', id: c.id,
        prenom: document.getElementById('ecf-prenom').value.trim(),
        nom: document.getElementById('ecf-nom').value.trim(),
        tel: document.getElementById('ecf-tel').value.trim(),
        email: document.getElementById('ecf-email').value.trim(),
      })});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');

      if(latestResa){
        // L'email n'est utile que sur la réservation (c'est elle, pas la fiche
        // client, qui pilote la connexion espace client, la prolongation et
        // l'envoi des emails) — sans ça, "corriger" l'email ici ne change
        // que l'affichage de la fiche et laisse le client bloqué avec
        // l'ancienne adresse partout où ça compte réellement.
        const rr = await fetch(API('admin-reservations'), {method:'POST', headers:authHeaders(), body:JSON.stringify({
          action: 'update', id: latestResa.id,
          email: document.getElementById('ecf-email').value.trim(),
          adresse: document.getElementById('ecf-adresse').value.trim(),
          etage: document.getElementById('ecf-etage').value.trim(),
          ascenseur: document.getElementById('ecf-ascenseur').value.trim(),
          instructions_acces: document.getElementById('ecf-instructions').value.trim(),
          tel_secondaire: document.getElementById('ecf-tel-secours').value.trim(),
        })});
        const rd = await rr.json();
        if(!rr.ok) throw new Error(rd.error||"Erreur lors de la mise à jour de l'adresse");
      }

      closeModal();
      loadClients();
      loadClientFiche();
      showToast('Fiche client mise à jour', 'success');
    }catch(e){
      okBtn.disabled = false;
      errEl.textContent = e.message; errEl.style.display = 'block';
    }
  };
}

// ── VILLES / ZONES (multi-ville, multi-pays) ──────────────────────────────
// Une "ville" ici est une zone opérationnelle pouvant couvrir plusieurs
// communes (ex. Nice + Saint-Laurent-du-Var + Cagnes-sur-Mer), routée par
// code postal — voir api/_lib/city.js (resolveCityByAddress). Depuis
// l'ouverture à d'autres capitales (Madrid, Rome..., 2026-09-10), chaque
// ville porte aussi un code pays (country_code, ISO 3166-1 alpha-2) —
// source unique du drapeau/libellé affiché partout dans l'admin. Liste
// volontairement courte au départ : ajouter une entrée ici suffit à
// ouvrir un nouveau pays à la création de ville, sans toucher au reste.
const COUNTRY_META = {
  FR: { flag: '🇫🇷', name: 'France' },
  ES: { flag: '🇪🇸', name: 'Espagne' },
  IT: { flag: '🇮🇹', name: 'Italie' },
  DE: { flag: '🇩🇪', name: 'Allemagne' },
  PT: { flag: '🇵🇹', name: 'Portugal' },
  BE: { flag: '🇧🇪', name: 'Belgique' },
  CH: { flag: '🇨🇭', name: 'Suisse' },
  GB: { flag: '🇬🇧', name: 'Royaume-Uni' },
};
function countryFlag(code){ return (COUNTRY_META[code]||COUNTRY_META.FR).flag; }
function countryName(code){ return (COUNTRY_META[code]||COUNTRY_META.FR).name; }
let VILLES_CACHE = [];

// Base de référence : communes françaises avec codes postaux.
// Sélection des communes les plus pertinentes (PACA + grandes villes).
const FR_VILLES = [
  // Alpes-Maritimes (06) — zone opérationnelle principale
  {nom:'Nice',dep:'06',cps:['06000','06100','06200','06300']},
  {nom:'Cannes',dep:'06',cps:['06400']},
  {nom:'Cannes La Bocca',dep:'06',cps:['06150']},
  {nom:'Le Cannet',dep:'06',cps:['06110']},
  {nom:'Grasse',dep:'06',cps:['06130']},
  {nom:'Antibes',dep:'06',cps:['06600']},
  {nom:'Juan-les-Pins',dep:'06',cps:['06160']},
  {nom:'Sophia Antipolis / Valbonne',dep:'06',cps:['06560']},
  {nom:'Biot',dep:'06',cps:['06410']},
  {nom:'Mougins',dep:'06',cps:['06250']},
  {nom:'Mouans-Sartoux',dep:'06',cps:['06370']},
  {nom:'Vallauris / Golfe-Juan',dep:'06',cps:['06220']},
  {nom:'Mandelieu-la-Napoule',dep:'06',cps:['06210']},
  {nom:'Théoule-sur-Mer',dep:'06',cps:['06590']},
  {nom:'La Roquette-sur-Siagne',dep:'06',cps:['06550']},
  {nom:'Pégomas',dep:'06',cps:['06580']},
  {nom:'Auribeau-sur-Siagne',dep:'06',cps:['06810']},
  {nom:'Peymeinade',dep:'06',cps:['06530']},
  {nom:'Cabris',dep:'06',cps:['06530']},
  {nom:'Villeneuve-Loubet',dep:'06',cps:['06270']},
  {nom:'Cagnes-sur-Mer',dep:'06',cps:['06800']},
  {nom:'Saint-Laurent-du-Var',dep:'06',cps:['06700']},
  {nom:'Carros',dep:'06',cps:['06510']},
  {nom:'Le Broc',dep:'06',cps:['06510']},
  {nom:'Gattières',dep:'06',cps:['06510']},
  {nom:'La Colle-sur-Loup',dep:'06',cps:['06480']},
  {nom:'Saint-Paul-de-Vence',dep:'06',cps:['06570']},
  {nom:'Vence',dep:'06',cps:['06140']},
  {nom:'Tourrettes-sur-Loup',dep:'06',cps:['06140']},
  {nom:'La Gaude',dep:'06',cps:['06610']},
  {nom:'Saint-Jeannet',dep:'06',cps:['06640']},
  {nom:'Roquefort-les-Pins',dep:'06',cps:['06330']},
  {nom:'Châteauneuf-Grasse',dep:'06',cps:['06740']},
  {nom:'Opio',dep:'06',cps:['06650']},
  {nom:'Le Bar-sur-Loup',dep:'06',cps:['06620']},
  {nom:'Gourdon',dep:'06',cps:['06620']},
  {nom:'Menton',dep:'06',cps:['06500']},
  {nom:'Roquebrune-Cap-Martin',dep:'06',cps:['06190']},
  {nom:'Beausoleil',dep:'06',cps:['06240']},
  {nom:'Cap-d\'Ail',dep:'06',cps:['06320']},
  {nom:'La Turbie',dep:'06',cps:['06320']},
  {nom:'Èze',dep:'06',cps:['06360']},
  {nom:'Beaulieu-sur-Mer',dep:'06',cps:['06310']},
  {nom:'Villefranche-sur-Mer',dep:'06',cps:['06230']},
  {nom:'Saint-Jean-Cap-Ferrat',dep:'06',cps:['06230']},
  {nom:'La Trinité',dep:'06',cps:['06340']},
  {nom:'Drap',dep:'06',cps:['06340']},
  {nom:'Contes',dep:'06',cps:['06390']},
  {nom:'Berre-les-Alpes',dep:'06',cps:['06390']},
  {nom:'L\'Escarène',dep:'06',cps:['06440']},
  {nom:'Levens',dep:'06',cps:['06670']},
  {nom:'Saint-Martin-du-Var',dep:'06',cps:['06670']},
  {nom:'Aspremont',dep:'06',cps:['06790']},
  {nom:'Tourrette-Levens',dep:'06',cps:['06690']},
  {nom:'Gilette',dep:'06',cps:['06830']},
  {nom:'Puget-Théniers',dep:'06',cps:['06260']},
  {nom:'Villars-sur-Var',dep:'06',cps:['06710']},
  {nom:'Guillaumes',dep:'06',cps:['06470']},
  {nom:'Beuil / Valberg',dep:'06',cps:['06470']},
  {nom:'Saint-Étienne-de-Tinée / Auron',dep:'06',cps:['06660']},
  {nom:'Saint-Sauveur-sur-Tinée',dep:'06',cps:['06420']},
  {nom:'Isola 2000',dep:'06',cps:['06420']},
  {nom:'Valdeblore',dep:'06',cps:['06420']},
  {nom:'Saint-Martin-Vésubie',dep:'06',cps:['06450']},
  {nom:'Roquebillière',dep:'06',cps:['06450']},
  {nom:'Lantosque',dep:'06',cps:['06450']},
  {nom:'Sospel',dep:'06',cps:['06380']},
  {nom:'Breil-sur-Roya',dep:'06',cps:['06540']},
  {nom:'Fontan',dep:'06',cps:['06540']},
  {nom:'Saorge',dep:'06',cps:['06540']},
  {nom:'Tende',dep:'06',cps:['06430']},
  {nom:'La Brigue',dep:'06',cps:['06430']},
  {nom:'Saint-Vallier-de-Thiey',dep:'06',cps:['06460']},
  // Var (83)
  {nom:'Toulon',dep:'83',cps:['83000','83100','83200']},
  {nom:'Hyères',dep:'83',cps:['83400']},
  {nom:'La Seyne-sur-Mer',dep:'83',cps:['83500']},
  {nom:'Six-Fours-les-Plages',dep:'83',cps:['83140']},
  {nom:'Ollioules',dep:'83',cps:['83190']},
  {nom:'Bandol',dep:'83',cps:['83150']},
  {nom:'Sanary-sur-Mer',dep:'83',cps:['83110']},
  {nom:'La Valette-du-Var',dep:'83',cps:['83160']},
  {nom:'La Garde',dep:'83',cps:['83130']},
  {nom:'Le Pradet',dep:'83',cps:['83220']},
  {nom:'Carqueiranne',dep:'83',cps:['83320']},
  {nom:'La Crau',dep:'83',cps:['83260']},
  {nom:'Cuers',dep:'83',cps:['83390']},
  {nom:'Solliès-Pont',dep:'83',cps:['83210']},
  {nom:'Saint-Raphaël',dep:'83',cps:['83700']},
  {nom:'Fréjus',dep:'83',cps:['83600']},
  {nom:'Roquebrune-sur-Argens',dep:'83',cps:['83520']},
  {nom:'Draguignan',dep:'83',cps:['83300']},
  {nom:'Les Arcs-sur-Argens',dep:'83',cps:['83460']},
  {nom:'Brignoles',dep:'83',cps:['83170']},
  {nom:'Lorgues',dep:'83',cps:['83510']},
  {nom:'Vidauban',dep:'83',cps:['83550']},
  {nom:'Aups',dep:'83',cps:['83630']},
  {nom:'Le Lavandou',dep:'83',cps:['83980']},
  {nom:'Bormes-les-Mimosas',dep:'83',cps:['83230']},
  {nom:'Cogolin',dep:'83',cps:['83310']},
  {nom:'Grimaud',dep:'83',cps:['83310']},
  {nom:'Sainte-Maxime',dep:'83',cps:['83120']},
  {nom:'Saint-Tropez',dep:'83',cps:['83990']},
  {nom:'Ramatuelle',dep:'83',cps:['83350']},
  {nom:'Cavalaire-sur-Mer',dep:'83',cps:['83240']},
  // Bouches-du-Rhône (13)
  {nom:'Marseille 1er–2e',dep:'13',cps:['13001','13002']},
  {nom:'Marseille 3e–4e',dep:'13',cps:['13003','13004']},
  {nom:'Marseille 5e–6e',dep:'13',cps:['13005','13006']},
  {nom:'Marseille 7e–8e',dep:'13',cps:['13007','13008']},
  {nom:'Marseille 9e–10e',dep:'13',cps:['13009','13010']},
  {nom:'Marseille 11e–12e',dep:'13',cps:['13011','13012']},
  {nom:'Marseille 13e–14e',dep:'13',cps:['13013','13014']},
  {nom:'Marseille 15e–16e',dep:'13',cps:['13015','13016']},
  {nom:'Aix-en-Provence',dep:'13',cps:['13100']},
  {nom:'Arles',dep:'13',cps:['13200']},
  {nom:'Martigues',dep:'13',cps:['13500']},
  {nom:'Salon-de-Provence',dep:'13',cps:['13300']},
  {nom:'Istres',dep:'13',cps:['13800']},
  {nom:'Vitrolles',dep:'13',cps:['13127']},
  {nom:'Gardanne',dep:'13',cps:['13120']},
  {nom:'Aubagne',dep:'13',cps:['13400']},
  {nom:'La Ciotat',dep:'13',cps:['13600']},
  {nom:'Cassis',dep:'13',cps:['13260']},
  {nom:'Fos-sur-Mer',dep:'13',cps:['13270']},
  {nom:'Port-de-Bouc',dep:'13',cps:['13110']},
  {nom:'Berre-l\'Étang',dep:'13',cps:['13130']},
  {nom:'Rognac',dep:'13',cps:['13340']},
  {nom:'Allauch',dep:'13',cps:['13190']},
  {nom:'Plan-de-Cuques',dep:'13',cps:['13380']},
  {nom:'Saint-Rémy-de-Provence',dep:'13',cps:['13210']},
  {nom:'Les Baux-de-Provence',dep:'13',cps:['13520']},
  // Alpes-de-Haute-Provence (04)
  {nom:'Digne-les-Bains',dep:'04',cps:['04000']},
  {nom:'Manosque',dep:'04',cps:['04100']},
  {nom:'Barcelonnette',dep:'04',cps:['04400']},
  {nom:'Forcalquier',dep:'04',cps:['04300']},
  {nom:'Sisteron',dep:'04',cps:['04200']},
  {nom:'Castellane',dep:'04',cps:['04120']},
  {nom:'Entrevaux',dep:'04',cps:['04320']},
  {nom:'Annot',dep:'04',cps:['04240']},
  // Vaucluse (84)
  {nom:'Avignon',dep:'84',cps:['84000']},
  {nom:'Orange',dep:'84',cps:['84100']},
  {nom:'Carpentras',dep:'84',cps:['84200']},
  {nom:'Apt',dep:'84',cps:['84400']},
  {nom:'Cavaillon',dep:'84',cps:['84300']},
  {nom:'Sorgues',dep:'84',cps:['84700']},
  {nom:'Le Pontet',dep:'84',cps:['84130']},
  {nom:'Pertuis',dep:'84',cps:['84120']},
  // Gard (30)
  {nom:'Nîmes',dep:'30',cps:['30000','30900']},
  {nom:'Alès',dep:'30',cps:['30100']},
  {nom:'Le Grau-du-Roi',dep:'30',cps:['30240']},
  {nom:'Aigues-Mortes',dep:'30',cps:['30220']},
  // Hérault (34)
  {nom:'Montpellier',dep:'34',cps:['34000','34070','34080','34090']},
  {nom:'Béziers',dep:'34',cps:['34500']},
  {nom:'Sète',dep:'34',cps:['34200']},
  {nom:'Palavas-les-Flots',dep:'34',cps:['34250']},
  {nom:'La Grande-Motte',dep:'34',cps:['34280']},
  {nom:'Lunel',dep:'34',cps:['34400']},
  // Haute-Garonne (31)
  {nom:'Toulouse',dep:'31',cps:['31000','31100','31200','31300','31400','31500']},
  {nom:'Blagnac',dep:'31',cps:['31700']},
  {nom:'Colomiers',dep:'31',cps:['31770']},
  {nom:'Tournefeuille',dep:'31',cps:['31170']},
  {nom:'Muret',dep:'31',cps:['31600']},
  // Gironde (33)
  {nom:'Bordeaux',dep:'33',cps:['33000','33100','33200','33300','33800']},
  {nom:'Mérignac',dep:'33',cps:['33700']},
  {nom:'Pessac',dep:'33',cps:['33600']},
  {nom:'Talence',dep:'33',cps:['33400']},
  {nom:'Bègles',dep:'33',cps:['33130']},
  {nom:'Libourne',dep:'33',cps:['33500']},
  {nom:'Arcachon',dep:'33',cps:['33120']},
  // Rhône (69)
  {nom:'Lyon 1er–2e',dep:'69',cps:['69001','69002']},
  {nom:'Lyon 3e–4e',dep:'69',cps:['69003','69004']},
  {nom:'Lyon 5e–6e',dep:'69',cps:['69005','69006']},
  {nom:'Lyon 7e–8e',dep:'69',cps:['69007','69008']},
  {nom:'Lyon 9e',dep:'69',cps:['69009']},
  {nom:'Villeurbanne',dep:'69',cps:['69100']},
  {nom:'Vénissieux',dep:'69',cps:['69200']},
  {nom:'Bron',dep:'69',cps:['69500']},
  {nom:'Caluire-et-Cuire',dep:'69',cps:['69300']},
  {nom:'Décines-Charpieu',dep:'69',cps:['69150']},
  {nom:'Saint-Priest',dep:'69',cps:['69800']},
  {nom:'Vaulx-en-Velin',dep:'69',cps:['69120']},
  // Isère (38)
  {nom:'Grenoble',dep:'38',cps:['38000','38100']},
  {nom:'Échirolles',dep:'38',cps:['38130']},
  {nom:'Vienne',dep:'38',cps:['38200']},
  {nom:'Bourgoin-Jallieu',dep:'38',cps:['38300']},
  // Haute-Savoie (74)
  {nom:'Annecy',dep:'74',cps:['74000']},
  {nom:'Annemasse',dep:'74',cps:['74100']},
  {nom:'Thonon-les-Bains',dep:'74',cps:['74200']},
  {nom:'Cluses',dep:'74',cps:['74300']},
  {nom:'Annecy-le-Vieux',dep:'74',cps:['74940']},
  {nom:'Chamonix-Mont-Blanc',dep:'74',cps:['74400']},
  // Savoie (73)
  {nom:'Chambéry',dep:'73',cps:['73000']},
  {nom:'Aix-les-Bains',dep:'73',cps:['73100']},
  {nom:'Albertville',dep:'73',cps:['73200']},
  {nom:'Modane',dep:'73',cps:['73500']},
  // Nord (59)
  {nom:'Lille',dep:'59',cps:['59000','59800']},
  {nom:'Roubaix',dep:'59',cps:['59100']},
  {nom:'Tourcoing',dep:'59',cps:['59200']},
  {nom:'Dunkerque',dep:'59',cps:['59140','59240']},
  {nom:'Valenciennes',dep:'59',cps:['59300']},
  // Bas-Rhin (67)
  {nom:'Strasbourg',dep:'67',cps:['67000','67100','67200']},
  {nom:'Schiltigheim',dep:'67',cps:['67300']},
  {nom:'Illkirch-Graffenstaden',dep:'67',cps:['67400']},
  {nom:'Haguenau',dep:'67',cps:['67500']},
  // Loire-Atlantique (44)
  {nom:'Nantes',dep:'44',cps:['44000','44100','44200','44300']},
  {nom:'Saint-Nazaire',dep:'44',cps:['44600']},
  {nom:'Saint-Herblain',dep:'44',cps:['44800']},
  // Ille-et-Vilaine (35)
  {nom:'Rennes',dep:'35',cps:['35000','35200','35700']},
  {nom:'Saint-Malo',dep:'35',cps:['35400']},
  // Finistère (29)
  {nom:'Brest',dep:'29',cps:['29200']},
  {nom:'Quimper',dep:'29',cps:['29000']},
  // Morbihan (56)
  {nom:'Lorient',dep:'56',cps:['56100']},
  {nom:'Vannes',dep:'56',cps:['56000']},
  // Calvados (14)
  {nom:'Caen',dep:'14',cps:['14000']},
  // Seine-Maritime (76)
  {nom:'Rouen',dep:'76',cps:['76000','76100']},
  {nom:'Le Havre',dep:'76',cps:['76600']},
  // Paris (75)
  {nom:'Paris 1er–4e',dep:'75',cps:['75001','75002','75003','75004']},
  {nom:'Paris 5e–8e',dep:'75',cps:['75005','75006','75007','75008']},
  {nom:'Paris 9e–12e',dep:'75',cps:['75009','75010','75011','75012']},
  {nom:'Paris 13e–16e',dep:'75',cps:['75013','75014','75015','75016','75116']},
  {nom:'Paris 17e–20e',dep:'75',cps:['75017','75018','75019','75020']},
  // Hauts-de-Seine (92)
  {nom:'Boulogne-Billancourt',dep:'92',cps:['92100']},
  {nom:'Nanterre',dep:'92',cps:['92000']},
  {nom:'Courbevoie',dep:'92',cps:['92400']},
  {nom:'Levallois-Perret',dep:'92',cps:['92300']},
  {nom:'Neuilly-sur-Seine',dep:'92',cps:['92200']},
  {nom:'Asnières-sur-Seine',dep:'92',cps:['92600']},
  {nom:'Clichy',dep:'92',cps:['92110']},
  {nom:'Colombes',dep:'92',cps:['92700']},
  {nom:'Issy-les-Moulineaux',dep:'92',cps:['92130']},
  {nom:'Rueil-Malmaison',dep:'92',cps:['92500']},
  {nom:'Saint-Cloud',dep:'92',cps:['92210']},
  {nom:'Montrouge',dep:'92',cps:['92120']},
  {nom:'Antony',dep:'92',cps:['92160']},
  // Seine-Saint-Denis (93)
  {nom:'Saint-Denis',dep:'93',cps:['93200']},
  {nom:'Montreuil',dep:'93',cps:['93100']},
  {nom:'Aubervilliers',dep:'93',cps:['93300']},
  {nom:'Aulnay-sous-Bois',dep:'93',cps:['93600']},
  {nom:'Noisy-le-Grand',dep:'93',cps:['93160']},
  // Val-de-Marne (94)
  {nom:'Créteil',dep:'94',cps:['94000']},
  {nom:'Vitry-sur-Seine',dep:'94',cps:['94400']},
  {nom:'Saint-Maur-des-Fossés',dep:'94',cps:['94100']},
  {nom:'Vincennes',dep:'94',cps:['94300']},
  {nom:'Champigny-sur-Marne',dep:'94',cps:['94500']},
  // Yvelines (78)
  {nom:'Versailles',dep:'78',cps:['78000']},
  {nom:'Saint-Germain-en-Laye',dep:'78',cps:['78100']},
  {nom:'Mantes-la-Jolie',dep:'78',cps:['78200']},
  {nom:'Poissy',dep:'78',cps:['78300']},
  // Val-d\'Oise (95)
  {nom:'Cergy',dep:'95',cps:['95000']},
  {nom:'Argenteuil',dep:'95',cps:['95100']},
  {nom:'Sarcelles',dep:'95',cps:['95200']},
  // Essonne (91)
  {nom:'Évry-Courcouronnes',dep:'91',cps:['91000']},
  {nom:'Corbeil-Essonnes',dep:'91',cps:['91100']},
  {nom:'Massy',dep:'91',cps:['91300']},
  // Seine-et-Marne (77)
  {nom:'Meaux',dep:'77',cps:['77100']},
  {nom:'Melun',dep:'77',cps:['77000']},
  {nom:'Chelles',dep:'77',cps:['77500']},
];
/* ── POINTS DE RETRAIT : un écran pour piloter les points Click & Collect ── */
let PR_DATA = null, PR_FILTRE = 'tous', PR_CELLULE = 'toutes';
async function loadPointsRetrait(silent){
  const zone = document.getElementById('tab-pointsretrait');
  if(!silent) zone.innerHTML = loading();
  try{
    const [r, rp] = await Promise.all([
      fetch(API('admin-points-retrait'), {method:'POST', headers:authHeaders(), body:'{}'}),
      fetch(API('admin-parrainages'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'liste'})}).catch(() => null),
    ]);
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    try{ const jp = rp && rp.ok ? await rp.json() : null; d.parrainages = jp ? jp.parrainages : null; d.parrainages_table = !(jp && jp.manque_table); }catch(e){ d.parrainages = null; }
    PR_DATA = d; renderPointsRetrait();
  }catch(e){ zone.innerHTML = '<p class="empty">Erreur de chargement. Réessaie.</p>'; }
}
function prListe(titre, icone, cls, lignes, vide){
  const li = lignes.map(l => `<li><span><b>${escHtml(l.client)}${l.quantite>1?' × '+l.quantite:''}</b><small>${escHtml(l.point)} · n° ${escHtml(l.numero)}${l.jours_retard!=null&&cls==='rouge'?' · '+l.jours_retard+' j de retard'+(l.rembourse?' · remboursé':''):''}</small></span>${l.tel?`<a href="tel:${escHtml(String(l.tel).replace(/\s/g,''))}">Appeler</a>`:''}${cls==='rouge'?`<button type="button" onclick="prRenduManuel(${Number(l.id)}, ${escAttr(JSON.stringify(l.client))}, this)">Débloquer</button>`:''}</li>`).join('');
  return `<div class="pr-col ${cls}"><h3><i aria-hidden="true">${icone}</i>${titre}<em>${lignes.length}</em></h3>${lignes.length?`<ul>${li}</ul>`:`<p class="pr-rien">${vide}</p>`}</div>`;
}
function prCarte(p){
  const etat = p.test ? ['test','Test'] : p.exemple ? ['exemple','Exemple'] : p.ferme_aujourdhui ? ['ferme','Fermé aujourd’hui'] : ['ouvert','Ouvert'];
  const pris = Math.max(0, p.stock - p.libres);
  const pts = Array.from({length:p.stock}, (_, k) => `<i class="${k < p.libres ? '' : 'pris'}"></i>`).join('');
  const c = p.commercant;
  return `<div class="pr-carte${p.exemple?' exemple':''}">
    <div class="pr-c-haut"><div><b>${escHtml(p.nom)}</b><small>${escHtml(p.adresse)}<br>${escHtml(p.horaires||'')}</small></div><span class="pr-etat ${etat[0]}">${etat[1]}</span></div>
    <div class="pr-stock"><span class="pr-pts" aria-hidden="true">${pts}</span><span>${p.libres} libre${p.libres>1?'s':''} <small>sur ${p.stock}${p.stock_modifie?' (changé, au départ '+p.stock_code+')':''}${p.dehors?' · '+p.dehors+' chez des clients':''}${p.abimes?' · '+p.abimes+' abîmé'+(p.abimes>1?'s':'')+' en attente de reprise':''}${p.a_venir?' · '+p.a_venir+' réservé'+(p.a_venir>1?'s':''):''}${p.surbooke?' · <b style="color:var(--red,#B42318)">'+p.pic_60j+' loués en même temps à venir</b>':''}</small></span></div>
    <dl class="pr-infos">
      <div><dt>Commerçant</dt><dd class="${c?'':'manque'}">${c ? escHtml(c.nom) + (c.rib_ok?'':' · RIB manquant') : 'Aucun relié'}</dd></div>
      ${p.mois.locations?`<div><dt>Ce mois</dt><dd>${p.mois.locations} location${p.mois.locations>1?'s':''}${p.mois.commission_cents==null?'':' · '+euros(p.mois.commission_cents)+' pour lui ('+p.commission_pct+' %)'}</dd></div>`:''}
      <div><dt>Code retour</dt><dd>${p.code_retour ? `<button class="pr-code" type="button" onclick="this.textContent=this.textContent==='••••'?this.dataset.c:'••••'" data-c="${escHtml(p.code_retour)}">••••</button>` : '<span class="manque">—</span>'}</dd></div>
      ${!p.test && !p.exemple && PR_DATA.passages_table ? `<div><dt>Passage agent</dt><dd class="${p.jours_sans_passage==null||p.jours_sans_passage>PR_DATA.entretien_jours?'manque':''}">${p.jours_sans_passage==null?'Jamais':p.jours_sans_passage===0?'Aujourd’hui':'Il y a '+p.jours_sans_passage+' j'}</dd></div>` : ''}
      ${p.a_reconditionner?`<div><dt>À reconditionner</dt><dd class="manque">${p.a_reconditionner}</dd></div>`:''}
    </dl>
    <div class="pr-actions">
      <a href="/affiche-retrait?p=${encodeURIComponent(p.id)}" target="_blank" rel="noopener">Affiche</a>
      <a href="/admin/flyers-commercants?p=${encodeURIComponent(p.id)}" target="_blank" rel="noopener">Flyer</a>
      <a href="/retrait?p=${encodeURIComponent(p.id)}" target="_blank" rel="noopener">Comptoir</a>
      ${!p.exemple && PR_DATA.passages_table ? `<button type="button" onclick="prPassage('${escHtml(p.id)}', this)">Passage fait</button>` : ''}
      ${!p.exemple && PR_DATA.stock_table ? `<button type="button" onclick="prStock(${escAttr(JSON.stringify(p.id))}, ${p.stock}, ${escAttr(JSON.stringify(p.nom))})">Stock</button>` : ''}
      ${!p.test && ROLE === 'administrateur' ? `<button type="button" onclick="prFiche(${escAttr(JSON.stringify(p.id))})">Modifier</button>` : ''}
    </div>
  </div>`;
}
/* Retour pas validé au comptoir : l'appareil en retard bloque sa place au
   point. Le gérant le note rendu à la main (raison obligatoire). */
async function prRenduManuel(id, client, bt){
  const raison = prompt(`Débloquer la place : l’appareil de ${client} est-il bien revenu au point ?\nÉcris la raison (ex. rapporté, retour oublié au comptoir) :`, '');
  if(raison === null) return;
  bt.disabled = true;
  try{
    const r = await fetch(API('admin-points-retrait'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'rendu_manuel', reservation_id:id, raison})});
    const j = await r.json().catch(() => ({}));
    if(!r.ok) throw new Error(j.error || 'Échec');
    showToast('Retour noté · place débloquée ✓', 'success');
    loadPointsRetrait(true);
  }catch(e){ bt.disabled = false; showToast(e.message || 'Échec. Réessaie.', 'error'); }
}
async function prPassage(id, bt){
  bt.disabled = true;
  try{
    const r = await fetch(API('admin-points-retrait'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'passage', point_id:id})});
    const j = await r.json().catch(() => ({}));
    if(!r.ok) throw new Error(j.error || 'Échec');
    loadPointsRetrait(true);
  }catch(e){ bt.disabled = false; alert(e.message || 'Échec. Réessaie.'); }
}
/* Phase de la saison (playbook Cellule 1) : dépose 10–15 mai, pub 20 €/jour
   dès la dépose, saison fin mai → 30 septembre, puis reprise des climatiseurs. */
function prPhaseCle(dateIso, c){
  const [y, m, j] = dateIso.split('-').map(Number), md = m*100 + j;
  const n = (mmjj) => Number(mmjj.replace('-', ''));
  const dep = (c && c.depose) || ['05-10','05-15'], fin = (c && c.fin_saison) || '09-30';
  if(md < n(dep[0])) return 'avant';
  if(md <= n(dep[1])) return 'depose';
  if(md <= n(fin)) return 'saison';
  if(md <= n(fin) + 15) return 'reprise';
  return 'hors';
}
function prPhase(dateIso, c){
  const y = dateIso.slice(0, 4), jours = (iso) => Math.round((Date.parse(iso) - Date.parse(dateIso)) / 864e5);
  const dep = (c && c.depose) || ['05-10','05-15'], fin = (c && c.fin_saison) || '09-30', pub = (c && c.pub_jour) || 20;
  const jm = (mmjj) => new Date(y + '-' + mmjj + 'T12:00:00').toLocaleDateString('fr-FR', {day:'numeric', month:'long'});
  const k = prPhaseCle(dateIso, c);
  if(k === 'avant') return `<b>Avant la saison</b> · dépose des climatiseurs du ${jm(dep[0])} au ${jm(dep[1])} (J-${jours(y+'-'+dep[0])}) · pub à lancer dès la dépose (${pub} €/jour)`;
  if(k === 'depose') return `<b>Dépose des climatiseurs</b> · le nombre convenu par point, sous housse bleue · pub lancée (${pub} €/jour)`;
  if(k === 'saison') return `<b>Saison en cours</b> · fin le ${jm(fin)} (J-${jours(y+'-'+fin)}) · agent tous les 10 jours`;
  if(k === 'reprise') return `<b>Reprise des climatiseurs</b> · passer chez chaque commerçant · couper la pub`;
  return `<b>Hors saison</b> · signer les points pour mai (dépose du ${jm(dep[0])} au ${jm(dep[1])})`;
}
/* Vue d'une cellule : mêmes données, filtrées sur ses points. */
function prVue(d, id){
  const cel = (d.cellules||[]).find(c => c.id === id);
  if(!cel) return d;
  const f = x => x.cellule === id, points = d.points.filter(f);
  const aj = {retraits:d.aujourdhui.retraits.filter(f), retours:d.aujourdhui.retours.filter(f), retards:d.aujourdhui.retards.filter(f)};
  return Object.assign({}, d, {points, aujourdhui:aj, cellule:cel,
    signalements:(d.signalements||[]).filter(f), remplissage:(d.remplissage||[]).filter(f),
    resume:Object.assign({}, d.resume, {ouverts:points.filter(p => !p.test && !p.exemple).length, exemples:points.filter(p => !p.test && p.exemple).length,
      dehors:points.filter(p => !p.test).reduce((s, p) => s + (p.dehors||0), 0), retards:aj.retards.length,
      a_reconditionner:points.filter(p => !p.test).reduce((s, p) => s + (p.a_reconditionner||0), 0)}),
    saison:{jours_machine:cel.jours_machine, point_mort:cel.point_mort}, micro_box:{flotte:cel.flotte, en_points:cel.en_points}});
}
function setPrCellule(id){ PR_CELLULE = id; renderPointsRetrait(); window.scrollTo({top:0, behavior:'smooth'}); }
/* Tableau global : une carte par cellule (playbook : blueprint reproductible). */
function prCellules(d){
  const L = d.cellules || [];
  if(!L.length) return '';
  const pc = (v) => String(v).replace('.', ',');
  const carte = (c) => {
    const v = prVue(d, c.id), nb = prAFaireListe(v).length, cap = c.capacite || 1;
    const pmMin = c.point_mort.min / cap * 100, pmMax = c.point_mort.max / cap * 100;
    const ok = c.jours_machine >= c.point_mort.max, presque = c.jours_machine >= c.point_mort.min;
    const larg = Math.min(100, c.jours_machine / Math.max(1, c.point_mort.max) * 100);
    const urg = prAFaireListe(v).some(x => x.n === 'urgent');
    return `<button type="button" class="pr-cel${PR_CELLULE===c.id?' on':''}" onclick="setPrCellule('${escHtml(c.id)}')">
      <span class="pr-cel-h"><b>${escHtml(c.nom)}</b><span class="pr-etat ${prPhaseCle(d.date, c)==='saison'?'ouvert':'exemple'}">${{avant:'Avant saison',depose:'Dépose',saison:'En saison',reprise:'Reprise',hors:'Hors saison'}[prPhaseCle(d.date, c)]}</span></span>
      <span class="pr-cel-n"><b>${pc(c.occupation_pct)} %</b><small>occupation · point mort ${pc(pmMin.toFixed(1))}–${pc(pmMax.toFixed(1))} %</small></span>
      <span class="stock-gauge"><span class="stock-gauge-fill" style="display:block;width:${larg}%;${ok?'background:var(--green)':presque?'background:var(--amber)':''}"></span></span>
      <span class="pr-cel-g">
        <span><b>${c.remplissage_pct == null ? '—' : c.remplissage_pct + ' %'}</b><small>${c.pub==null?'7 jours':c.pub==='normale'?'7 j · pub normale':c.pub==='baisser'?'7 j · baisser la pub':'7 j · pub en pause'}</small></span>
        <span class="${nb ? (urg ? 'rouge' : 'ambre') : 'vert'}"><b>${nb || '✓'}</b><small>${nb ? 'à faire' : 'à jour'}</small></span>
        ${c.ca_saison_cents==null ? '' : `<span><b>${eurosMilliers(c.ca_saison_cents/100)}</b><small>saison · ${eurosMilliers(c.commissions_saison_cents/100)} aux commerçants</small></span>`}
      </span>
      <span class="pr-cel-p">${c.points_ouverts} point${c.points_ouverts>1?'s':''} · ${c.en_points}/${c.flotte} déposés · micro-box ${c.micro_box} · ${c.charges_mois.toLocaleString('fr-FR')} €/mois</span>
    </button>`;
  };
  const tous = L.length > 1 ? `<button type="button" class="pr-cel pr-cel-tous${PR_CELLULE==='toutes'?' on':''}" onclick="setPrCellule('toutes')"><b>Tout le réseau</b><small>${L.length} cellules · ${L.reduce((s, c) => s + c.flotte, 0)} climatiseurs</small></button>` : '';
  return `<p class="section-title">Cellules</p><div class="pr-cels">${L.map(carte).join('')}${tous}</div>`;
}
/* « À faire aujourd'hui » : une ligne = une action, la plus urgente en haut. */
function prAFaire(d){
  const L = prAFaireListe(d);
  return `<p class="section-title">À faire aujourd’hui${L.length?' · '+L.length:''}${d.cellule?' · '+escHtml(d.cellule.nom):''}</p>
    <div class="pr-col pr-faire">${L.length ? `<ul>${L.map(x => `<li class="n-${x.n}"><i aria-hidden="true">${x.i}</i><span><b>${x.t}</b><small>${x.s}</small></span>${x.b}</li>`).join('')}</ul>` : '<p class="pr-rien">✓ Tout est à jour.</p>'}</div>`;
}
function prAFaireListe(d){
  const L = [], reels = d.points.filter(p => !p.test && !p.exemple), r = d.resume;
  const mbReseau = d.micro_box ? Math.max(0, d.micro_box.flotte - d.micro_box.en_points) : 0;
  const jour = Number(d.date.slice(8, 10));
  (d.signalements||[]).forEach(x => {
    const panne = x.type === 'probleme_technique';
    const cx = (d.cellules||[]).find(c => c.id === x.cellule), mb = cx ? cx.micro_box : mbReseau;
    L.push({n: x.jours >= 1 ? 'urgent' : 'jour', i:'!', t:`${panne?'Panne':'Signalement'} · ${escHtml(x.point)}`,
      s:`${escHtml(x.client)} · ${escHtml(x.description||'')}${panne?' · remplacer avec la micro-box ('+mb+' dispo)':''}${x.jours?' · depuis '+x.jours+' j':''}`,
      b:`<button type="button" onclick="switchAdminTab('incidents')">Traiter</button>`});
  });
  (d.aujourdhui.retards||[]).forEach(l => L.push({n:'urgent', i:'!', t:`Retard · ${escHtml(l.client)}`, s:`${escHtml(l.point)} · ${l.jours_retard} j de retard${l.rembourse?' · remboursé':''} · bloque sa place`,
    b: (l.tel ? `<button type="button" onclick="location.href='tel:${escHtml(String(l.tel).replace(/\s/g,''))}'">Appeler</button> ` : '') + `<button type="button" onclick="prRenduManuel(${Number(l.id)}, ${escAttr(JSON.stringify(l.client))}, this)">Débloquer</button>`}));
  (d.aujourdhui.non_retires||[]).forEach(l => L.push({n:'jour', i:'?', t:`Jamais venu · ${escHtml(l.client)}`, s:`${escHtml(l.point)} · location finie le ${escHtml(String(l.date_fin||'').split('-').reverse().join('/'))}, appareil jamais retiré`,
    b: l.tel ? `<button type="button" onclick="location.href='tel:${escHtml(String(l.tel).replace(/\s/g,''))}'">Appeler</button>` : ''}));
  reels.filter(p => p.a_virer_cents > 0).forEach(p => L.push({n: jour > 5 ? 'urgent' : 'jour', i:'€',
    t:`Virer ${euros(p.a_virer_cents)} · ${escHtml(p.commercant ? p.commercant.nom : p.nom)}`,
    s:`20 % du mois dernier · ${jour > 5 ? 'en retard (à virer entre le 1er et le 5)' : 'avant le 5'}${p.commercant && !p.commercant.rib_ok ? ' · RIB manquant' : ''}`,
    b:`<button type="button" onclick="switchAdminTab('partenaires')">Virer</button>`}));
  if(d.passages_table) reels.filter(p => p.jours_sans_passage == null || p.jours_sans_passage > d.entretien_jours).forEach(p => L.push({n:'jour', i:'🔧',
    t:`Passage agent · ${escHtml(p.nom)}`, s: p.jours_sans_passage == null ? 'Jamais passé' : `Dernier passage il y a ${p.jours_sans_passage} j`,
    b:`<button type="button" onclick="prPassage('${escHtml(p.id)}', this)">Passage fait</button>`}));
  (d.remplissage||[]).filter(v => v.pub !== 'normale').forEach(v => L.push({n:'jour', i:'📣', t:`Pub · ${escHtml(v.ville)} à ${v.pct} %`,
    s: v.pub === 'pause' ? 'Mettre la pub de la zone en pause' : 'Baisser la pub de la zone', b:''}));
  if(r.a_reconditionner) L.push({n:'jour', i:'↩', t:`${r.a_reconditionner} appareil${r.a_reconditionner>1?'s':''} à reconditionner`, s:'Au prochain passage de l’agent · restent disponibles à la location',
    b:`<button type="button" onclick="window.open('/admin/cc-retours','_blank')">Voir</button>`});
  reels.filter(p => p.surbooke).forEach(p => L.push({n:'urgent', i:'!', t:`Stock dépassé · ${escHtml(p.nom)}`,
    s:`${p.pic_60j} climatiseurs loués en même temps à venir pour ${p.stock} au point : ajouter un appareil (accord du gérant) ou déplacer des clients`,
    b:`<button type="button" onclick="prStock(${escAttr(JSON.stringify(p.id))}, ${p.stock}, ${escAttr(JSON.stringify(p.nom))})">Stock</button>`}));
  (d.cellules||[]).filter(c => c.flotte_depassee).forEach(c => L.push({n:'urgent', i:'!', t:`Flotte dépassée · ${escHtml(c.nom)}`,
    s:`${c.en_points} climatiseurs annoncés dans les points pour ${c.flotte} dans la flotte : baisser un stock ou ajouter des appareils à la flotte`, b:''}));
  reels.filter(p => !p.commercant).forEach(p => L.push({n:'info', i:'i', t:`Relier le commerçant · ${escHtml(p.nom)}`, s:'Sans fiche reliée, pas de commission ni d’espace partenaire',
    b:`<button type="button" onclick="switchAdminTab('partenaires')">Ouvrir</button>`}));
  reels.filter(p => p.commercant && !p.commercant.rib_ok && !(p.a_virer_cents > 0)).forEach(p => L.push({n:'info', i:'i', t:`RIB manquant · ${escHtml(p.commercant.nom)}`, s:'À demander avant le 1er virement', b:''}));
  const ordre = {urgent:0, jour:1, info:2};
  L.sort((a, b) => ordre[a.n] - ordre[b.n]);
  return L;
}
async function prTransfert(etape){
  const z = document.getElementById('tr-apercu');
  const body = {action:'transfert', etape, denomination:document.getElementById('tr-nom').value, siret:document.getElementById('tr-siret').value, date_effet:document.getElementById('tr-date').value};
  if(etape === 'envoyer' && !confirm('Envoyer le message de transfert à tous les commerçants ? (email + SMS)')) return;
  z.innerHTML = '<p class="sub">…</p>';
  try{
    const r = await fetch(API('admin-points-retrait'), {method:'POST', headers:authHeaders(), body:JSON.stringify(body)});
    const j = await r.json();
    if(!r.ok) throw new Error(j.error || 'Erreur');
    if(j.apercu){
      z.innerHTML = `<div class="pr-col" style="margin-top:12px;padding:14px 16px"><p style="margin:0 0 6px;font-weight:700">${j.destinataires.length} commerçant${j.destinataires.length>1?'s':''} : ${escHtml(j.destinataires.join(', ') || 'aucun point ouvert')}</p>
        <p style="margin:0 0 10px;font-size:13px;color:var(--grey)">SMS : ${escHtml(j.sms)}</p>
        ${j.destinataires.length ? `<button class="btn" type="button" onclick="prTransfert('envoyer')">Envoyer à ${j.destinataires.length} commerçant${j.destinataires.length>1?'s':''}</button>` : ''}</div>`;
    } else z.innerHTML = `<p class="pr-rien" style="padding:12px 0">✓ Envoyé à ${j.envoyes} commerçant${j.envoyes>1?'s':''} sur ${j.total}.</p>`;
  }catch(e){ z.innerHTML = `<p class="empty" style="padding:12px 0">${escHtml(e.message)}</p>`; }
}
function setPrFiltre(f){ PR_FILTRE = f; renderPointsRetrait(); }
/* Parrainages : demandes de rappel venues d'un lien de parrainage. « Signé » active
   le parrainage (50 € au parrain et 50 € au nouveau, versés à la main avec le 1er virement). */
function prParrainages(d){
  if(d.parrainages_table === false) return '<p class="section-title">Parrainages</p><p class="empty" style="padding:16px">Table à créer dans Supabase (supabase/migration_2026-11-22_parrainages.sql).</p>';
  const l = d.parrainages || [];
  if(!l.length) return '';
  const etat = {en_attente:['En attente','pr-etat exemple'], signe:['Signé · activé','pr-etat ouvert'], refuse:['Refusé','pr-etat ferme']};
  return '<p class="section-title">Parrainages</p><div class="pr-col" style="margin-bottom:8px"><ul>' + l.map(x => {
    const e = x.premiere_resa_id ? ['1re location · à verser','pr-etat exemple'] : (etat[x.statut] || etat.en_attente);
    return `<li><span><b>${escHtml(x.commerce)}</b><small>${escHtml(x.contact_nom||'')} · parrain : ${escHtml(x.parrain_nom||'—')}</small></span><span style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;justify-content:flex-end">${x.tel?`<a href="tel:${escHtml(String(x.tel).replace(/\s/g,''))}">Appeler</a>`:''}<span class="${e[1]}">${e[0]}</span>${x.statut==='en_attente'?`<button class="btn btn-grey" style="padding:6px 12px;font-size:12px" onclick="setParrainage(${x.id},'signe')">Signé</button><button class="btn btn-grey" style="padding:6px 12px;font-size:12px" onclick="setParrainage(${x.id},'refuse')">Refusé</button>`:''}</span></li>`;
  }).join('') + '</ul></div>';
}
async function setParrainage(id, statut){
  if(statut === 'signe' && !confirm('Parrainage signé ? Pensez à verser 50 € au parrain ET 50 € au nouveau commerçant.')) return;
  try{
    const r = await fetch(API('admin-parrainages'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'statut', id, statut})});
    if(!r.ok) throw new Error();
    loadPointsRetrait(true);
  }catch(e){ alert('Échec. Réessaie.'); }
}
/* Écran « Points de retrait » : 1 écran = 1 pensée. Il s'ouvre sur « À faire » ;
   le reste est rangé dans 4 onglets (Aujourd'hui, Points, Pilotage, Outils). */
let PR_ONGLET = (() => { try{ return localStorage.getItem('pr_onglet') || 'afaire'; }catch(e){ return 'afaire'; } })();
function setPrOnglet(o){ PR_ONGLET = o; try{ localStorage.setItem('pr_onglet', o); }catch(e){} renderPointsRetrait(); }
function renderPointsRetrait(){
  const D = PR_DATA, zone = document.getElementById('tab-pointsretrait'); if(!D) return;
  if(PR_CELLULE !== 'toutes' && !(D.cellules||[]).some(c => c.id === PR_CELLULE)) PR_CELLULE = 'toutes';
  // une seule cellule : sa vue est celle du réseau ; sinon, la cellule choisie
  const d = (D.cellules||[]).length === 1 ? prVue(D, D.cellules[0].id) : PR_CELLULE === 'toutes' ? D : prVue(D, PR_CELLULE);
  const r = d.resume, j = d.aujourdhui;
  const badge = document.getElementById('badge-pointsretrait');
  const urg = (D.resume.retards||0) + (D.signalements||[]).length; if(badge){ badge.textContent = urg || ''; badge.classList.toggle('hidden', !urg); }
  const filtres = {tous:p => !p.test, ouverts:p => !p.test && !p.exemple, exemples:p => !p.test && p.exemple, test:p => p.test};
  const liste = d.points.filter(filtres[PR_FILTRE] || filtres.tous);
  const jour = new Date(d.date+'T12:00:00').toLocaleDateString('fr-FR',{weekday:'long',day:'numeric',month:'long'});
  const nbAFaire = prAFaireListe(d).length;
  const ONGLETS = [['afaire', 'À faire' + (nbAFaire ? ' · ' + nbAFaire : '')], ['jour', 'Aujourd’hui'], ['points', 'Points'], ['terrain', 'Terrain'], ['pilotage', 'Pilotage'], ['outils', 'Outils']];
  if(!ONGLETS.some(o => o[0] === PR_ONGLET)) PR_ONGLET = 'afaire';
  const cels = D.cellules || [];
  const choixCellule = cels.length > 1 ? `<div class="pr-filtres" style="margin-bottom:12px">${[['toutes','Tout le réseau']].concat(cels.map(c => [c.id, c.nom])).map(([k,t]) => `<button type="button" class="${PR_CELLULE===k?'on':''}" onclick="setPrCellule('${escHtml(k)}')">${escHtml(t)}</button>`).join('')}</div>` : '';
  let corps = '';
  if(PR_ONGLET === 'afaire') corps = prAFaire(d);
  else if(PR_ONGLET === 'jour') corps = `
    <div class="pr-tuiles">
      <div class="pr-tuile"><b>${r.ouverts}</b><span>point${r.ouverts>1?'s':''} ouvert${r.ouverts>1?'s':''}${r.exemples?' · '+r.exemples+' en exemple':''}</span></div>
      <div class="pr-tuile"><b>${r.dehors}</b><span>appareil${r.dehors>1?'s':''} chez des clients</span></div>
      <div class="pr-tuile${r.retards?' alerte':''}"><b>${r.retards}</b><span>retard${r.retards>1?'s':''}</span></div>
      <div class="pr-tuile${r.a_reconditionner?' a-faire':''}"><b>${r.a_reconditionner}</b><span>à reconditionner</span></div>
    </div>
    <p class="section-title">Aujourd’hui</p>
    <div class="pr-jour">
      ${prListe('Retraits','✓','vert',j.retraits,'Aucun retrait prévu.')}
      ${prListe('Retours','↩','bleu',j.retours,'Aucun retour prévu.')}
      ${prListe('Retards','!','rouge',j.retards,'Aucun retard.')}
    </div>
`;
  else if(PR_ONGLET === 'points') corps = `
    <div class="pr-tete" style="margin:0 0 12px"><p class="section-title" style="margin:0">Les points</p>
      <div class="pr-filtres">${[['tous','Tous'],['ouverts','Ouverts'],['exemples','Exemples'],['test','Test']].map(([k,t]) => `<button type="button" class="${PR_FILTRE===k?'on':''}" onclick="setPrFiltre('${k}')">${t}</button>`).join('')}</div>
    </div>
    ${ROLE === 'administrateur' ? `<button type="button" class="mc-nouv" style="margin:0 0 16px" onclick="prFiche()"><span style="font-size:26px;line-height:0">+</span> Nouveau point de retrait</button>` : ''}
    ${liste.length ? `<div class="pr-grille">${liste.map(prCarte).join('')}</div>` : '<p class="empty">Aucun point ici.</p>'}
    ${d.passages_table===false?'<p class="empty" style="padding:12px 16px;margin-bottom:12px">Passages de l’agent : table à créer dans Supabase (supabase/migration_2026-11-24_passages_agent.sql).</p>':''}
    ${(PR_DATA.stock_historique||[]).length ? `<p class="section-title">Changements de stock</p><div class="pr-col" style="margin-bottom:8px"><ul>${PR_DATA.stock_historique.map(h => `<li><span><b>${escHtml(h.point)} · ${h.ancien ?? '—'} → ${h.nouveau}</b><small>${escHtml(h.raison||'')} · ${h.accord_gerant?'gérant d’accord':''} · ${escHtml(h.par||'')} · ${new Date(h.created_at).toLocaleDateString('fr-FR')}</small></span></li>`).join('')}</ul></div>` : ''}
    ${PR_DATA.stock_table===false?'<p class="empty" style="padding:12px 16px;margin-bottom:12px">Stock modifiable : table à créer dans Supabase (SQL du 25/11).</p>':''}
`;
  else if(PR_ONGLET === 'terrain') corps = '<div id="pr-terrain"><p class="empty">Chargement…</p></div>';
  else if(PR_ONGLET === 'pilotage') corps = `
    ${prCellules(D)}
    ${r.ouverts && d.saison ? (() => { const s = d.saison, pm = s.point_mort, pct = Math.min(100, Math.round(s.jours_machine / pm.max * 100)), ok = s.jours_machine >= pm.max, presque = s.jours_machine >= pm.min;
      return `<p class="section-title">Pilotage · point mort de la saison</p><div class="pr-col" style="margin-bottom:8px;padding:16px 18px"><b style="font:900 26px var(--disp)">${s.jours_machine} <small style="font-size:14px;font-weight:600;color:var(--grey)">jours-machine loués · ${(s.jours_machine / ((d.micro_box?d.micro_box.flotte:40) * 120) * 100).toFixed(1).replace('.', ',')} % d’occupation (sur ${(d.micro_box?d.micro_box.flotte:40) * 120} possibles ; point mort ≈ ${(pm.min / ((d.micro_box?d.micro_box.flotte:40) * 120) * 100).toFixed(1).replace('.', ',')}–${(pm.max / ((d.micro_box?d.micro_box.flotte:40) * 120) * 100).toFixed(1).replace('.', ',')} %)</small></b>
      <div class="stock-gauge" style="margin:10px 0 8px"><div class="stock-gauge-fill" style="width:${pct}%;${ok?'background:var(--green)':''}"></div></div>
      <small style="color:var(--grey);font-weight:600">${ok?'Charges de la saison couvertes ✓':presque?'Presque : charges couvertes si le prix moyen reste haut':'Charges couvertes entre '+pm.min+' et '+pm.max+' jours-machine'} · charges ${d.cellule ? d.cellule.charges_mois.toLocaleString('fr-FR') : '1 465'} €/mois (box, agent, pub)</small></div>`; })() : ''}
    ${(d.remplissage||[]).length ? `<p class="section-title">Remplissage · 7 prochains jours</p>
    <div class="pr-col" style="margin-bottom:8px"><ul>${d.remplissage.map(v => `<li><span><b>${escHtml(v.ville)} · ${v.pct} %</b><small>${v.points} point${v.points>1?'s':''}</small></span><span class="pr-etat ${v.pub==='normale'?'ouvert':v.pub==='baisser'?'exemple':'ferme'}">${v.pub==='normale'?'Pub normale':v.pub==='baisser'?'Baisser la pub':'Pub en pause'}</span></li>`).join('')}</ul></div>` : ''}
    ${!r.ouverts ? '<p class="empty">Les chiffres de la saison apparaissent dès qu’un vrai point est ouvert.</p>' : ''}`;
  else corps = `
    ${prParrainages(d)}
    <p class="section-title">Outils</p>
    <div class="pr-outils">
      <a class="pr-outil" href="/admin/cc-retours" target="_blank" rel="noopener"><b>À reconditionner${r.a_reconditionner?' · '+r.a_reconditionner:''}</b><span>Appareils rendus, avec leur photo</span></a>
      <a class="pr-outil" href="/admin/cc-stats" target="_blank" rel="noopener"><b>Parcours des visiteurs</b><span>Où ils s’arrêtent avant de payer</span></a>
      <a class="pr-outil" href="/admin/flyers-commercants" target="_blank" rel="noopener"><b>Tous les flyers</b><span>Code retour + espace partenaire</span></a>
      <a class="pr-outil" href="/affiche-retrait" target="_blank" rel="noopener"><b>Toutes les affiches</b><span>QR code du comptoir</span></a>
    </div>
    <details class="pr-ouvrir"><summary>Transfert à la société d’exploitation</summary>
      <p style="margin:10px 0;font-size:13.5px;color:var(--grey)">Convention, article 7 : prévenir chaque commerçant par écrit (email + SMS) du nom, du SIRET et de la date d’effet. Rien ne part avant « Envoyer ».</p>
      <div style="display:grid;gap:8px;max-width:420px">
        <input id="tr-nom" placeholder="Dénomination (ex. Loc’Air SAS)" maxlength="120">
        <input id="tr-siret" placeholder="SIRET ou SIREN" inputmode="numeric" maxlength="17">
        <label style="font-size:12.5px;color:var(--grey)">Date d’effet<input id="tr-date" type="date" style="display:block;width:100%"></label>
        <button class="btn btn-grey" type="button" onclick="prTransfert('apercu')">Voir le message</button>
      </div>
      <div id="tr-apercu"></div>
    </details>
    <details class="pr-ouvrir"><summary>Ouvrir un nouveau point</summary><ol>
      <li>Démo (QR code, numéro 0000), puis la signature : sur l’écran avec l’appli terrain (onglet Terrain), ou sur papier en 2 exemplaires. Prévoir SIRET, RIB, horaires. Axe Nice–Cannes, un seul point par quartier.</li>
      <li>Ajouter le point dans <code>api/_lib/pointsRetrait.js</code> : adresse, horaires, téléphone, code partenaire, <code>exemple: false</code>.</li>
      <li>Créer le commerçant dans l’onglet Ambassadeurs, avec le même code partenaire.</li>
      <li>Imprimer l’affiche du comptoir (bouton « Affiche » de sa carte).</li>
      <li>Imprimer le flyer et le remettre en main propre (bouton « Flyer »).</li>
      <li>Déposer 3 à 5 climatiseurs, le nombre signé (du 10 au 15 mai), sous housse bleue, gaine au-dessus.</li>
      <li>Faire un essai complet : un retrait, puis un retour. Puis « Passage fait ».</li>
    </ol></details>`;
  zone.innerHTML = `
    <div class="pr-tete"><div><h2>Points de retrait</h2><p>Click &amp; Collect · ${escHtml(jour)}</p></div></div>
    ${choixCellule}
    <div class="pr-phase">${d.cellule && cels.length > 1 ? '<b>'+escHtml(d.cellule.nom)+'</b> · ' : ''}${prPhase(d.date, d.cellule)}${d.micro_box && r.ouverts ? ` · <b>Micro-box : ${Math.max(0, d.micro_box.flotte - d.micro_box.en_points)}</b>` : ''}</div>
    <div class="pr-onglets" role="tablist">${ONGLETS.map(([k,t]) => `<button type="button" role="tab" aria-selected="${PR_ONGLET===k}" class="${PR_ONGLET===k?'on':''}${k==='afaire'&&nbAFaire?' alerte':''}" onclick="setPrOnglet('${k}')">${t}</button>`).join('')}</div>
    ${corps}`;
  if(PR_ONGLET === 'terrain') prTerrain();
}

// ── Terrain : prospection des points de retrait (appli /prospection,
// page commerçant /partenaires, api/prospection.js). Objectif Cellule 1 :
// 8 à 10 points signés, 40 climatiseurs, sur Nice / Antibes-JLP / Cannes.
const PT_LIB = {signe:'Signé', en_attente_signature:'À signer', a_repasser:'À repasser', refuse:'Pas cette fois'};
const PT_CLASSE = {signe:'ouvert', en_attente_signature:'exemple', a_repasser:'exemple', refuse:'ferme'};
async function ptApi(body){
  const r = await fetch(API('prospection'), {method:'POST', headers:authHeaders(), body:JSON.stringify(body)});
  const j = await r.json().catch(() => ({}));
  if(!r.ok) throw new Error(j.error || 'Erreur');
  return j;
}
async function prTerrain(){
  const el = document.getElementById('pr-terrain'); if(!el) return;
  let j, m;
  try{ [j, m] = await Promise.all([ptApi({action:'liste'}), ptApi({action:'modeles'})]); }
  catch(e){ el.innerHTML = `<p class="empty">${escHtml(e.message)}</p>`; return; }
  const o = j.objectif, pz = j.par_zone;
  const fiche = f => `<li><span><b>${escHtml(f.enseigne || 'Boutique sans nom')}</b><small>${escHtml([f.zone, f.capacite ? f.capacite + ' clims' : '', f.gerant || f.signataire, f.tel ? 'gérant ' + f.tel : '', f.tel_commerce ? 'boutique ' + f.tel_commerce : '', f.email].filter(Boolean).join(' · '))}<br>${escHtml(f.prospecteur || '')} · ${new Date(f.updated_at).toLocaleDateString('fr-FR')}${f.docs_envoyes_at ? ' · documents envoyés' : ''}${f.relance_at ? ' · relancé' : ''}${f.notes ? ' · ' + escHtml(f.notes) : ''}</small>
      <span class="pr-actions" style="margin-top:8px">
        ${f.photo_url ? `<a href="${escAttr(f.photo_url)}" target="_blank" rel="noopener">Photo</a>` : ''}
        ${f.lat != null ? `<a href="https://www.google.com/maps?q=${f.lat},${f.lng}" target="_blank" rel="noopener">GPS</a>` : ''}
        ${f.statut !== 'refuse' ? `<button type="button" onclick="ptEnvoyer(${f.id}, ${escAttr(JSON.stringify(f.email || ''))})">${f.statut === 'signe' ? 'Renvoyer la convention' : 'Envoyer présentation + convention'}</button>` : ''}
        ${f.statut !== 'signe' ? `<button type="button" onclick="ptCopier(${escAttr(JSON.stringify(f.lien))})">Lien pour signer</button><button type="button" onclick="ptStatut(${f.id}, 'signe', ${f.capacite || 0})">Signé sur papier</button>` : ''}
        ${f.statut !== 'refuse' && f.statut !== 'signe' ? `<button type="button" onclick="ptStatut(${f.id}, 'refuse')">Pas cette fois</button>` : ''}
        ${f.statut === 'refuse' ? `<button type="button" onclick="ptStatut(${f.id}, 'a_repasser')">À repasser</button>` : ''}
      </span></span><span class="pr-etat ${PT_CLASSE[f.statut] || ''}">${PT_LIB[f.statut] || escHtml(f.statut)}</span></li>`;
  const groupes = ['en_attente_signature', 'a_repasser', 'signe', 'refuse'].map(st => ({st, l: j.fiches.filter(f => f.statut === st)})).filter(g => g.l.length);
  el.innerHTML = `
    <div class="pr-tuiles">
      <div class="pr-tuile${j.total.signes >= o.points_min ? ' ' : ' a-faire'}"><b>${j.total.signes} / ${o.points_min}–${o.points_max}</b><span>points signés</span></div>
      <div class="pr-tuile"><b>${j.total.climatiseurs} / ${o.climatiseurs}</b><span>climatiseurs placés (${Math.round(j.total.climatiseurs / o.climatiseurs * 100)} % du parc)</span></div>
      ${j.zones.map(z => `<div class="pr-tuile"><b>${pz[z].signes}</b><span>${escHtml(z)} · ${pz[z].climatiseurs} clims · ${pz[z].en_attente} à signer · ${pz[z].a_repasser} à repasser</span></div>`).join('')}
    </div>
    <div class="pr-outils" style="margin:12px 0">
      <a class="pr-outil" href="/prospection" target="_blank" rel="noopener"><b>Appli terrain</b><span>QR de visite, photo + GPS, signature</span></a>
      <a class="pr-outil" href="/guide-prospecteur" target="_blank" rel="noopener"><b>Guide du prospecteur</b><span>Le tutoriel des recrues</span></a>
      <a class="pr-outil" href="/documents/locair-devenez-point-de-retrait.pdf" target="_blank" rel="noopener"><b>Présentation (PDF)</b><span>Pièce jointe des e-mails</span></a>
      <a class="pr-outil" href="/partenaires" target="_blank" rel="noopener"><b>Page /partenaires</b><span>QR de la fiche mémo</span></a>
    </div>
    ${groupes.length ? groupes.map(g => `<p class="section-title">${PT_LIB[g.st]} · ${g.l.length}</p><div class="pr-col" style="margin-bottom:8px"><ul>${g.l.map(fiche).join('')}</ul></div>`).join('') : '<p class="empty">Aucune visite pour l’instant. Les fiches de l’appli terrain arrivent ici.</p>'}
    <details class="pr-ouvrir"><summary>Messages types</summary>
      <p style="margin:10px 0 4px;font-weight:800">1 · Avant passage (premier contact)</p>
      <p style="margin:0 0 6px;font-size:13px;color:var(--grey)">À envoyer à la main depuis partenaires.locair@outlook.com — jamais depuis le site (règle prospection).</p>
      <b style="font-size:13.5px">Objet : ${escHtml(m.avant_passage.objet)}</b>
      <pre style="white-space:pre-wrap;font:500 13.5px/1.5 var(--body,inherit);background:var(--bg-soft,#F4F7FC);border-radius:12px;padding:12px">${escHtml(m.avant_passage.texte)}</pre>
      <button type="button" onclick="ptCopier(${escAttr(JSON.stringify('Objet : ' + m.avant_passage.objet + '\n\n' + m.avant_passage.texte))})">Copier</button>
      <p style="margin:14px 0 4px;font-weight:800">2 · Après la visite ou l’appel (automatique)</p>
      <p style="margin:0;font-size:13.5px;color:var(--grey)">Bouton « Envoyer présentation + convention » : e-mail avec les 2 pièces jointes (présentation + convention pré-remplie) et le bouton « Signer en ligne ». Réponses vers partenaires.locair@outlook.com.</p>
      <p style="margin:14px 0 4px;font-weight:800">3 · Relance du lendemain (automatique, une seule fois)</p>
      <p style="margin:0;font-size:13.5px;color:var(--grey)">Fiche « À repasser » ou « À signer » de la veille, avec e-mail ou téléphone, sans documents envoyés : le lendemain vers 8 h 30, l’e-mail (2 pièces jointes) et/ou un SMS avec le lien pour signer.</p>
      <p style="margin:14px 0 4px;font-weight:800">4 · Après la signature (automatique)</p>
      <p style="margin:0;font-size:13.5px;color:var(--grey)">« Merci ! » + la convention signée en pièce jointe + la prochaine étape (dépose du 10 au 15 mai). Copie à contact@locair.fr.</p>
    </details>`;
}
// Stock d'un point : modifiable avec l'accord du gérant (trace + e-mail au commerçant).
// ── Créer / modifier un point de retrait (26/11/2026) ─────────────────────
// Sans toucher au code : table points_retrait. L'adresse est choisie dans la
// Base Adresse Nationale (position et ville remplies d'office).
let PR_FICHE = null;
async function prFiche(id){
  // La fiche partenaire du commerçant se choisit dans la liste (onglet Partenaires).
  if(!PARTENAIRES_CACHE.length){
    try{ const r = await fetch(API('admin-partenaires'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list'})}); const d = await r.json(); if(r.ok) PARTENAIRES_CACHE = d.partenaires || []; }catch(e){}
  }
  const p = id ? (PR_DATA.points||[]).find(x => x.id === id) : null;
  const f = p ? (p.fiche||{}) : {};
  PR_FICHE = {id: p ? p.id : '', lat: f.lat ?? null, lng: f.lng ?? null, ville: p ? p.ville : '', stock: 4,
    fermes: p ? (f.fermes||[]) : [0], ouverture: p ? (f.ouverture||[9,19]) : [9,19]};
  mcFermer();
  const heures = (sel) => Array.from({length:25}, (_, h) => `<option value="${h}"${h===sel?' selected':''}>${h}h</option>`).join('');
  const J = [[1,'L'],[2,'M'],[3,'M'],[4,'J'],[5,'V'],[6,'S'],[0,'D']];
  const el = document.createElement('div');
  el.id = 'mc-feuille'; el.className = 'mc-feuille';
  el.innerHTML = `<div class="mc-feuille-in pf">
    <button type="button" class="mc-retour" onclick="mcFermer()">← Retour</button>
    <h3>${p ? 'Modifier le point' : 'Nouveau point'}</h3>
    <label>Nom du point<input id="pf-nom" value="${escAttr(p ? p.nom : '')}" placeholder="Ex. Tabac du Port" autocomplete="off"></label>
    <label>Adresse<input id="pf-adr" value="${escAttr(p && !/^Adresse à venir/.test(p.adresse) ? p.adresse : '')}" placeholder="Numéro, rue, ville" autocomplete="off" oninput="pfAdresse(this.value)"></label>
    <div id="pf-sugg" class="pf-sugg"></div>
    <small id="pf-pos" class="pf-ok">${p && f.lat ? '📍 ' + escHtml(p.ville) : ''}</small>
    <label>Téléphone de la boutique<input id="pf-tel" type="tel" inputmode="tel" value="${escAttr(f.tel||'')}" placeholder="04 93 00 00 00"></label>
    ${p ? '' : `<p class="pf-t">Climatiseurs</p><div class="pf-choix" id="pf-stock">${[3,4,5].map(n => `<button type="button" class="${n===4?'on':''}" onclick="pfStock(${n},this)">${n}</button>`).join('')}<input type="number" min="1" max="20" placeholder="Autre" oninput="pfStock(Number(this.value))"></div>`}
    <p class="pf-t">Ouvert de</p>
    <div class="pf-h"><select id="pf-o1">${heures(PR_FICHE.ouverture[0])}</select><span>à</span><select id="pf-o2">${heures(PR_FICHE.ouverture[1])}</select></div>
    <p class="pf-t">Fermé le</p>
    <div class="pf-choix pf-jours">${J.map(([j,t]) => `<button type="button" class="${PR_FICHE.fermes.includes(j)?'on':''}" onclick="pfJour(${j},this)">${t}</button>`).join('')}</div>
    <label>Fiche partenaire du commerçant<select id="pf-code">${pfPartenaires(p)}</select></label>
    <div class="pf-liens"><button type="button" class="pf-lien" onclick="pfModifierFiche()">Modifier sa fiche</button><button type="button" class="pf-lien" onclick="mcFermer();switchAdminTab('partenaires')">+ Créer une fiche</button></div>
    <label class="pf-case"><input type="checkbox" id="pf-ouvert" ${!p || !p.exemple ? 'checked' : ''}> Ouvert aux réservations <small>(décoché : visible, paiement refusé)</small></label>
    <button type="button" class="mc-nouv" id="pf-ok" onclick="pfEnregistrer()">${p ? 'Enregistrer' : 'Créer le point'}</button>
    ${p && f.cree_admin && !f.du_code ? `<button type="button" class="mc-mode" style="color:#D92D20" onclick="pfRetirer()">Retirer ce point</button>` : ''}
  </div>`;
  document.body.appendChild(el); document.body.style.overflow = 'hidden';
  setTimeout(() => { const n = document.getElementById('pf-nom'); if(n && !p) n.focus(); }, 50);
}
function pfPartenaires(p){
  const actuel = p && p.partenaire_code ? String(p.partenaire_code).toLowerCase() : '';
  const pris = {}; (PR_DATA.points||[]).forEach(x => { if(x.partenaire_code && (!p || x.id !== p.id)) pris[String(x.partenaire_code).toLowerCase()] = x.nom; });
  const liste = [...PARTENAIRES_CACHE].filter(x => x.actif !== false || String(x.code).toLowerCase() === actuel).sort((a, b) => String(a.nom||'').localeCompare(String(b.nom||''), 'fr'));
  const opts = liste.map(x => { const c = String(x.code||'').toLowerCase(), autre = pris[c];
    return `<option value="${escAttr(c)}"${c === actuel ? ' selected' : ''}${autre ? ' disabled' : ''}>${escHtml(x.nom || c)}${x.telephone ? ' · ' + escHtml(x.telephone) : ''}${autre ? ' — déjà à ' + escHtml(autre) : ''}</option>`; }).join('');
  const inconnu = actuel && !liste.some(x => String(x.code||'').toLowerCase() === actuel) ? `<option value="${escAttr(actuel)}" selected>${escHtml(actuel)} (fiche introuvable)</option>` : '';
  return `<option value="">— Pas encore de fiche —</option>${inconnu}${opts}`;
}
// Ouvre la fiche partenaire choisie par-dessus le formulaire du point.
function pfModifierFiche(){
  const c = document.getElementById('pf-code').value;
  const part = PARTENAIRES_CACHE.find(x => String(x.code||'').toLowerCase() === c);
  if(!part){ showToast('Choisis d’abord une fiche dans la liste.', 'error'); return; }
  editPartenaireFiche(part.id);
  // Fiche fermée : on relit les fiches et la liste du point se met à jour.
  const iv = setInterval(async () => {
    if(document.getElementById('modal-overlay-el')) return;
    clearInterval(iv);
    try{ const r = await fetch(API('admin-partenaires'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list'})}); const d = await r.json(); if(r.ok) PARTENAIRES_CACHE = d.partenaires || []; }catch(e){ return; }
    const sel = document.getElementById('pf-code'); if(!sel) return;
    const maj = PARTENAIRES_CACHE.find(x => x.id === part.id);
    const pt = PR_FICHE.id ? (PR_DATA.points||[]).find(x => x.id === PR_FICHE.id) : null;
    sel.innerHTML = pfPartenaires(pt);
    if(maj) sel.value = String(maj.code||'').toLowerCase();
  }, 400);
}
function pfStock(n, b){ PR_FICHE.stock = n; document.querySelectorAll('#pf-stock button').forEach(x => x.classList.toggle('on', x === b)); }
function pfJour(j, b){ const f = PR_FICHE.fermes, i = f.indexOf(j); if(i < 0) f.push(j); else f.splice(i, 1); b.classList.toggle('on', i < 0); }
let _pfT = null;
function pfAdresse(q){
  PR_FICHE.lat = PR_FICHE.lng = null; document.getElementById('pf-pos').textContent = '';
  clearTimeout(_pfT);
  const box = document.getElementById('pf-sugg');
  if(q.trim().length < 4){ box.innerHTML = ''; return; }
  _pfT = setTimeout(() => {
    fetch('https://api-adresse.data.gouv.fr/search/?limit=5&autocomplete=1&lat=43.65&lon=7.15&q=' + encodeURIComponent(q))
      .then(r => r.json()).then(j => {
        box.innerHTML = (j.features||[]).map((x, i) => `<button type="button" data-i="${i}">${escHtml(x.properties.label)}</button>`).join('');
        box.querySelectorAll('button').forEach(b => b.onclick = () => {
          const x = j.features[Number(b.dataset.i)];
          document.getElementById('pf-adr').value = x.properties.label;
          PR_FICHE.lat = x.geometry.coordinates[1]; PR_FICHE.lng = x.geometry.coordinates[0]; PR_FICHE.ville = x.properties.city;
          document.getElementById('pf-pos').textContent = '📍 ' + x.properties.city;
          box.innerHTML = '';
        });
      }).catch(() => {});
  }, 250);
}
async function pfEnregistrer(){
  const v = (id) => document.getElementById(id).value.trim();
  if(PR_FICHE.lat == null){ showToast('Choisis l’adresse dans la liste.', 'error'); document.getElementById('pf-adr').focus(); return; }
  const bt = document.getElementById('pf-ok'); bt.disabled = true;
  try{
    const r = await fetch(API('admin-points-retrait'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'point_enregistrer',
      id: PR_FICHE.id, nom: v('pf-nom'), adresse: v('pf-adr'), ville: PR_FICHE.ville, lat: PR_FICHE.lat, lng: PR_FICHE.lng, tel: v('pf-tel'),
      stock: PR_FICHE.stock, ouverture: [Number(v('pf-o1')), Number(v('pf-o2'))], fermes: PR_FICHE.fermes,
      partenaire_code: v('pf-code'), exemple: !document.getElementById('pf-ouvert').checked})});
    const j = await r.json().catch(() => ({}));
    if(!r.ok) throw new Error(j.error || 'Erreur');
    mcFermer();
    showToast(j.nouveau ? 'Point créé ✓ Pense à imprimer l’affiche et le flyer.' : 'Point enregistré ✓', 'success');
    PR_ONGLET = 'points'; PR_FILTRE = 'tous';
    loadPointsRetrait(true);
  }catch(e){ showToast(e.message, 'error'); bt.disabled = false; }
}
async function pfRetirer(){
  if(!confirm('Retirer ce point ? Il disparaît du site.')) return;
  try{
    const r = await fetch(API('admin-points-retrait'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'point_retirer', id: PR_FICHE.id})});
    const j = await r.json().catch(() => ({}));
    if(!r.ok) throw new Error(j.error || 'Erreur');
    mcFermer(); showToast('Point retiré', 'success'); loadPointsRetrait(true);
  }catch(e){ showToast(e.message, 'error'); }
}
async function prStock(id, actuel, nom){
  const v = prompt(`Stock de ${nom} : combien de climatiseurs ? (actuellement ${actuel})`, String(actuel));
  if(v === null) return;
  const stock = Number(String(v).trim());
  if(!Number.isInteger(stock) || stock < 0 || stock > 30){ showToast('Un nombre entre 0 et 30.', 'error'); return; }
  const raison = prompt('Pourquoi ? (ex. place en plus dans la réserve)', '');
  if(raison === null) return;
  if(!confirm(`Le gérant de ${nom} est d’accord pour passer de ${actuel} à ${stock} climatiseurs ?`)) return;
  const envoyer = async (forcer) => {
    const r = await fetch(API('admin-points-retrait'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'stock', point_id:id, stock, raison, accord:true, forcer})});
    const j = await r.json().catch(() => ({}));
    if(r.status === 409 && j.confirmer && !forcer){
      if(confirm(j.error + '\n\nChanger quand même ? (il faudra déplacer ces clients)')) return envoyer(true);
      return;
    }
    if(!r.ok) throw new Error(j.error || 'Erreur');
    showToast(`Stock : ${j.ancien} → ${j.nouveau} ✓${j.commercant_prevenu ? ' · commerçant prévenu par e-mail' : ''}`, 'success');
    loadPointsRetrait(true);
  };
  try{ await envoyer(false); }catch(e){ showToast(e.message, 'error'); }
}
async function ptEnvoyer(id, email){
  const e = prompt('E-mail du commerçant :', email || '');
  if(e === null) return;
  try{ await ptApi({action:'envoyer', id, email:e}); showToast('Présentation + convention envoyées ✓', 'success'); prTerrain(); }
  catch(x){ showToast(x.message, 'error'); }
}
async function ptStatut(id, statut, capaActuelle){
  let signataire = '', capacite = capaActuelle || null;
  if(statut === 'signe'){
    signataire = prompt('Signée sur papier par (nom & qualité) :', ''); if(signataire === null) return;
    if(!capacite){ const c = prompt('Combien de climatiseurs ?', '4'); if(c === null) return; capacite = Number(c); }
  }
  try{ await ptApi({action:'statut', id, statut, signataire, capacite}); showToast('Fiche mise à jour ✓', 'success'); prTerrain(); }
  catch(x){ showToast(x.message, 'error'); }
}
function ptCopier(t){
  (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => showToast('Copié ✓', 'success')).catch(() => prompt('Copiez :', t));
}
async function loadVilles(silent){
  const zone = document.getElementById('tab-villes');
  if(!silent) zone.innerHTML = loading();
  try{
    const r = await fetch(API('admin-cities'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list', city_id:'all'})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    VILLES_CACHE = d.cities || [];
    renderVilles();
  }catch(e){
    zone.innerHTML = '<p class="empty">Erreur de chargement. Réessaie.</p>';
  }
}
// Une ville par carte, regroupées par pays (drapeau + nom en en-tête) —
// épuré : dès qu'un 2e pays existe, le regroupement rend l'écran lisible
// d'un coup d'œil au lieu d'une liste plate mélangeant toutes les villes.
// Avec un seul pays actif (aujourd'hui : uniquement la France), l'en-tête
// reste discret plutôt que d'ajouter du bruit visuel pour rien.
function villeCardHtml(c){
  return `
    <div class="row-item">
      <div class="row-top">
        <span class="row-title"><span class="ville-flag-badge">${countryFlag(c.country_code)}</span>${escHtml(c.name)}</span>
        <span style="display:flex;gap:6px;align-items:center">
          ${c.sold_out?`<span class="chip" style="background:var(--red-bg);color:var(--red);border:1px solid var(--red)">${IC_BLOCK} Complet</span>`:''}
          <span class="chip ${c.actif?'actif':'inactif'}">${c.actif?'active':'inactive'}</span>
        </span>
      </div>
      <div class="row-meta">${c.dep?escHtml(c.dep)+' · ':''}${(c.postal_codes&&c.postal_codes.length) ? escHtml(c.postal_codes.join(', ')) : 'Aucun code postal'}</div>
      <div class="row-meta">${IC_EURO} ${baremeSummaryHtml(c)}</div>
      <div class="row-meta">${IC_OFFICE} ${c.depot_adresse ? escHtml(c.depot_adresse) : 'Adresse du box non renseignée — nécessaire pour le calcul de tournée du transporteur'}</div>
      <div class="row-meta" style="margin-top:10px;font-size:11.5px;font-weight:700;color:var(--grey);text-transform:uppercase;letter-spacing:.03em">Qui décide si le site affiche "Complet" ?</div>
      <div class="row-meta" style="margin-top:4px;display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        <span class="periods" style="margin:0;width:auto;display:inline-flex">
          <button class="${(c.sold_out_mode||'auto')==='auto'?'on':''}" style="display:inline-flex;align-items:center;justify-content:center;gap:5px;white-space:nowrap" onclick="setVilleSoldOutMode(${c.id}, 'auto')">${IC_GEAR} Auto</button>
          <button class="${c.sold_out_mode==='manuel'?'on':''}" style="display:inline-flex;align-items:center;justify-content:center;gap:5px;white-space:nowrap" onclick="setVilleSoldOutMode(${c.id}, 'manuel')">${IC_HAND} Manuel</button>
        </span>
        <span style="font-size:11.5px;color:${c.sold_out_mode==='manuel'?'var(--amber)':'var(--grey)'};font-weight:600">${c.sold_out_mode==='manuel' ? '= c\'est toi qui décides, avec le bouton ci-dessous' : '= calculé tout seul selon le stock réel'}</span>
      </div>
      <div class="row-actions">
        ${c.sold_out_mode==='manuel'?`<button class="btn ${c.sold_out?'btn-green':'btn-grey'}" onclick="toggleVilleSoldOut(${c.id}, ${!c.sold_out})">${c.sold_out?IC_UNLOCK+' Rouvrir':IC_BLOCK+' Passer en complet'}</button>`:''}
        <button class="btn ${c.actif?'btn-grey':'btn-green'}" onclick="toggleVilleActif(${c.id}, ${!c.actif})">${c.actif?'Désactiver':IC_CHECK+' Réactiver'}</button>
        <details class="more-actions" style="margin-left:auto">
          <summary title="Plus d'actions">⋯</summary>
          <div class="more-actions-menu">
            <button onclick="editVillePays(${c.id}, '${c.country_code||'FR'}')">Modifier le pays</button>
            <button onclick="editVillePostaux(${c.id}, '${((c.postal_codes||[]).join(', ')).replace(/'/g,"\\'")}')">Modifier les codes postaux</button>
            <button onclick="editVilleBareme(${c.id})">Modifier le barème</button>
            <button onclick="editVilleDepot(${c.id}, '${(c.depot_adresse||'').replace(/'/g,"\\'")}')">Modifier l'adresse du box</button>
          </div>
        </details>
      </div>
    </div>`;
}
function renderVilles(){
  const zone = document.getElementById('tab-villes');
  // Regroupement par pays, dans l'ordre d'apparition (France en tête tant
  // qu'elle reste la seule/première — pas de tri alphabétique qui ferait
  // sauter les villes historiques en bas de l'écran sans raison).
  const byCountry = new Map();
  VILLES_CACHE.forEach(c => {
    const code = c.country_code || 'FR';
    if(!byCountry.has(code)) byCountry.set(code, []);
    byCountry.get(code).push(c);
  });
  const list = !VILLES_CACHE.length ? `<p class="empty">${IC_GLOBE} Aucune ville configurée.</p>`
    : Array.from(byCountry.entries()).map(([code, villes]) => `
        ${byCountry.size > 1 ? `<div class="country-group-title"><span class="country-group-flag">${countryFlag(code)}</span><span>${escHtml(countryName(code))}</span><span class="country-group-count">${villes.length} ville${villes.length>1?'s':''}</span></div>` : ''}
        ${villes.map(villeCardHtml).join('')}
      `).join('');
  const soldOutHint = `
    <div class="affect-hint">${IC_IDEA} Plus de stock ? Le site affiche "Complet" tout seul, sans rien à faire. Passez une ville en "Manuel" seulement pour garder la main vous-même (incident, fermeture volontaire).</div>`;
  const countryOptionsHtml = Object.entries(COUNTRY_META).map(([code, m]) => `<option value="${code}">${m.flag} ${escHtml(m.name)}</option>`).join('');
  zone.innerHTML = soldOutHint + list + `
    <div class="card">
      <h2>Ouvrir une nouvelle ville</h2>
      <p class="sub" style="margin-bottom:16px">Les commandes du site sont automatiquement affectées à la ville dont les codes postaux couvrent l'adresse de livraison.</p>
      <label for="v-pays">Pays</label>
      <select id="v-pays" onchange="villeAutocompleteReset()">${countryOptionsHtml}</select>
      <label for="v-nom" style="margin-top:14px">Nom de la ville ou zone</label>
      <div style="position:relative">
        <input type="text" id="v-nom" placeholder="Cannes, Grasse, Madrid, Roma…" oninput="villeAutocomplete(this.value)" autocomplete="off" onfocus="villeAutocomplete(this.value)"/>
        <div id="v-nom-dd" style="display:none;position:absolute;top:100%;left:0;right:0;background:var(--bg);border:1.5px solid var(--rule);border-radius:10px;margin-top:3px;max-height:220px;overflow-y:auto;z-index:200;box-shadow:0 6px 24px rgba(14,31,53,.12)"></div>
      </div>
      <label for="v-dep" style="margin-top:14px">Département / région <span style="font-weight:400;color:var(--grey-soft)">(optionnel)</span></label>
      <input type="text" id="v-dep" placeholder="06, Communauté de Madrid, Latium…"/>
      <p class="sub" style="margin-top:-8px;font-size:12px">Sert uniquement à l'affichage, pas au routage des commandes.</p>
      <label for="v-cp" style="margin-top:14px">Codes postaux couverts (séparés par une virgule)</label>
      <input type="text" id="v-cp" placeholder="06400, 06110, 06150" oninput="cpSearch(this.value)" autocomplete="off"/>
      <div id="v-cp-suggest" style="display:none;margin-top:6px;margin-bottom:4px"></div>
      <button class="btn btn-blue btn-block" style="margin-top:14px" onclick="addVille()">Créer la ville</button>
      <div class="err" id="ville-err"></div>
    </div>`;
}
// Change de pays dans le formulaire de création : la suggestion en cours
// (France ou internationale) ne correspond plus, on la referme plutôt que
// de laisser affiché un résultat pour le mauvais pays.
function villeAutocompleteReset(){
  const dd = document.getElementById('v-nom-dd');
  if(dd) dd.style.display = 'none';
  const nomEl = document.getElementById('v-nom');
  if(nomEl) villeAutocomplete(nomEl.value);
}

// ── Tarifs (panneau de contrôle du prix de location) ─────────────────────
// Un seul écran pour changer le prix journalier dégressif — jusqu'ici
// écrit en dur dans le code, recopié à la main à ~37 endroits (site,
// contrat, CGV, page retard). Ce que tu changes ici se répercute
// automatiquement partout, sans redéploiement. Lecture ouverte à tout
// compte connecté (comme l'onglet Villes), modification réservée aux
// comptes administrateur — le serveur refuse de toute façon aux autres
// rôles (admin-pricing.js), ce formulaire se contente de rester
// modifiable pour tout le monde et de relayer l'éventuel refus serveur.
let TARIFS_CACHE = null;
let FORFAITS_CACHE = [];
let FORFAIT_EDIT_ID = null; // null = formulaire en mode création
/* ══ ONGLET VENTE ═════════════════════════════════════════════════════════
   Vendre des climatiseurs NEUFS. Rien à voir avec l'Offre Privilège, qui
   vend d'occasion, au cas par cas, la machine que le client loue déjà.

   On ne crée aucun produit ici : les modèles viennent du catalogue qui
   existe déjà (modeles_climatiseur) — celui qui alimente « Mon climatiseur »
   dans l'espace client, avec la marque, la puissance, la photo et la notice.
   Cet écran ne décide que trois choses : est-ce à vendre, à quel prix, et
   combien il en reste.

   Ce qu'on remplit ici s'affiche directement sur /acheter-climatiseur. Tant
   qu'aucun modèle n'est en vente, cette page reste en « demander le prix ». */
let VENTE_CACHE = [];
let VENTE_MIGRATION = true;

async function loadVente(silent){
  const zone = document.getElementById('tab-vente');
  if(!silent) zone.innerHTML = loading();
  try{
    const r = await fetch(API('admin-produits-vente'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list'})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    VENTE_CACHE = d.modeles || [];
    VENTE_MIGRATION = d.migration !== false;
    renderVente();
  }catch(e){
    zone.innerHTML = '<p class="empty">Erreur de chargement. Réessaie.</p>';
  }
}

function venteEuros(cents){
  if(!Number.isFinite(cents)) return '';
  return (cents/100).toLocaleString('fr-FR', {minimumFractionDigits:0, maximumFractionDigits:2});
}

function renderVente(){
  const zone = document.getElementById('tab-vente');

  /* Le SQL n'a pas encore été collé dans Supabase. On le dit en clair, avec
     le nom exact du fichier — sinon l'écran serait vide sans qu'on sache
     pourquoi. */
  if(!VENTE_MIGRATION){
    zone.innerHTML = `
      <div class="card">
        <div class="section-title">🏷️ Vente de climatiseurs neufs</div>
        <p class="empty" style="text-align:left">
          Les colonnes de vente n'existent pas encore dans la base.<br><br>
          Ouvre <b>Supabase → SQL Editor</b> et colle le contenu du fichier
          <code>supabase/migration_vente_catalogue.sql</code>, puis recharge cet onglet.<br><br>
          Tant que ce n'est pas fait, rien n'est cassé&nbsp;: la page
          <code>/acheter-climatiseur</code> continue simplement de demander un devis.
        </p>
      </div>`;
    return;
  }

  if(!VENTE_CACHE.length){
    zone.innerHTML = `
      <div class="card">
        <div class="section-title">🏷️ Vente de climatiseurs neufs</div>
        <p class="empty">Aucun modèle dans le catalogue. Crée d'abord une fiche modèle dans l'onglet <b>Espace client</b> (section « Modèles de climatiseur ») — c'est la même fiche qui sert à « Mon climatiseur » côté client.</p>
      </div>`;
    return;
  }

  const enVente = VENTE_CACHE.filter(m => m.vente_active && m.prix_vente_cents > 0 && m.stock_vente > 0).length;

  const lignes = VENTE_CACHE.map(m => {
    const pret = m.prix_vente_cents > 0 && m.stock_vente > 0;
    const etat = !m.vente_active ? {txt:'Pas en vente', cls:'inactif'}
               : !pret            ? {txt:'Incomplet',   cls:'inactif'}
               :                    {txt:'En vente',    cls:'actif'};
    return `
    <div class="row-item">
      <div class="row-top">
        <span class="row-title">${escHtml(m.marque||'')} ${escHtml(m.modele||'')}</span>
        <span class="chip ${etat.cls}">${etat.txt}</span>
      </div>
      <div class="row-meta">${[
        m.puissance_btu ? escHtml(m.puissance_btu)+' BTU' : null,
        m.surface_max_m2 ? 'jusqu\'à '+escHtml(m.surface_max_m2)+' m²' : null,
        m.classe_energie ? 'classe '+escHtml(m.classe_energie) : null,
      ].filter(Boolean).join(' · ') || 'Aucune caractéristique renseignée'}</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin-top:12px">
        <label class="l">Prix de vente TTC (€)
          <input class="n" type="number" step="0.01" min="0" id="v-prix-${m.id}" value="${venteEuros(m.prix_vente_cents)}" placeholder="ex. 499">
        </label>
        <label class="l">Stock neuf
          <input class="n" type="number" step="1" min="0" max="999" id="v-stock-${m.id}" value="${Number.isFinite(m.stock_vente)?m.stock_vente:0}">
        </label>
        <label class="l">Délai (jours)
          <input class="n" type="number" step="1" min="0" max="365" id="v-delai-${m.id}" value="${Number.isFinite(m.delai_vente_jours)?m.delai_vente_jours:''}" placeholder="ex. 5">
        </label>
        <label class="l">Garantie fabricant (mois)
          <input class="n" type="number" step="1" min="0" max="240" id="v-gar-${m.id}" value="${Number.isFinite(m.garantie_fabricant_mois)?m.garantie_fabricant_mois:''}" placeholder="ex. 24">
        </label>
        <label class="l">Installation (€, 0 = comprise)
          <input class="n" type="number" step="0.01" min="0" id="v-inst-${m.id}" value="${venteEuros(m.installation_vente_cents)}" placeholder="vide = 80 €">
        </label>
      </div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:12px">
        <button class="btn btn-blue" onclick="venteSave(${m.id}, null)">Enregistrer</button>
        <button class="btn btn-grey" onclick="venteSave(${m.id}, ${m.vente_active ? 'false' : 'true'})">
          ${m.vente_active ? 'Retirer de la vente' : 'Mettre en vente'}
        </button>
      </div>
    </div>`;
  }).join('');

  zone.innerHTML = `
    <div class="card">
      <div class="section-title">🏷️ Vente de climatiseurs neufs</div>
      <p class="sub">
        Ce que tu remplis ici s'affiche sur <b>/acheter-climatiseur</b>, la page de la campagne d'annonces.
        Un modèle n'apparaît que s'il a un prix, du stock, et le bouton « Mettre en vente ».
        ${enVente ? `<b>${enVente} modèle${enVente>1?'s':''} en vente aujourd'hui.</b>` : `<b>Aucun modèle en vente&nbsp;: la page demande un devis.</b>`}
      </p>
      <p class="sub">
        Le stock de vente n'a rien à voir avec le parc de location&nbsp;: ce sont des machines neuves
        commandées pour être revendues, elles n'entrent jamais dans le calcul de disponibilité.
      </p>
    </div>
    <div style="margin-top:14px">${lignes}</div>`;
}

/* bascule = true/false pour changer l'état « en vente », null pour juste
   enregistrer les champs. Dans les deux cas on envoie tout : le serveur
   refuse de mettre en vente un modèle sans prix ou sans stock, et on veut
   qu'il juge sur les valeurs que l'écran affiche, pas sur les anciennes. */
async function venteSave(id, bascule){
  const val = (p) => {
    const el = document.getElementById('v-'+p+'-'+id);
    return el ? el.value : undefined;
  };
  const corps = {
    action:'update', id,
    prix: val('prix'), stock: val('stock'), delai: val('delai'),
    garantie: val('gar'), installation: val('inst'),
  };
  if(bascule !== null) corps.vente_active = bascule;
  try{
    const r = await fetch(API('admin-produits-vente'), {method:'POST', headers:authHeaders(), body:JSON.stringify(corps)});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    showToast(bascule === true ? 'Modèle mis en vente' : bascule === false ? 'Modèle retiré de la vente' : 'Enregistré', 'success');
    loadVente(true);
  }catch(e){
    showToast(e.message || 'Erreur', 'error');
  }
}

async function loadTarifs(silent){
  const zone = document.getElementById('tab-tarifs');
  if(!silent) zone.innerHTML = loading();
  try{
    const [rPricing, rForfaits] = await Promise.all([
      fetch(API('admin-pricing'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'get'})}),
      fetch(API('admin-forfaits'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list'})}),
    ]);
    const d = await rPricing.json();
    if(!rPricing.ok) throw new Error(d.error||'Erreur');
    TARIFS_CACHE = d.pricing;
    const dForfaits = await rForfaits.json().catch(()=>({}));
    FORFAITS_CACHE = (rForfaits.ok && dForfaits.forfaits) || [];
    FORFAIT_EDIT_ID = null;
    renderTarifs();
  }catch(e){
    zone.innerHTML = '<p class="empty">Erreur de chargement. Réessaie.</p>';
  }
}
// Simule le prix final pour quelques durées repères, à partir des valeurs
// actuellement dans le formulaire (pas encore enregistrées) — pour qu'Aly
// voie tout de suite l'effet concret d'un changement avant de valider,
// plutôt que de deviner le résultat d'un calcul par palier dans sa tête.
function tarifsPreviewCalc(c, jours){
  return tieredPriceCents(c, jours);
}
function readTarifsForm(){
  const num = (id) => parseFloat(document.getElementById(id).value);
  return {
    duree_min_jours:     Math.round(num('t-duree-min')),
    palier1_max_jours:   Math.round(num('t-p1-max')),
    palier1_tarif_cents: Math.round(num('t-p1-tarif')*100),
    palier2_max_jours:   Math.round(num('t-p2-max')),
    palier2_tarif_cents: Math.round(num('t-p2-tarif')*100),
    palier3_max_jours:   Math.round(num('t-p3-max')),
    palier3_tarif_cents: Math.round(num('t-p3-tarif')*100),
    palier4_tarif_cents: Math.round(num('t-p4-tarif')*100),
  };
}
function updateTarifsPreview(){
  const errEl = document.getElementById('tarifs-err');
  if(errEl) errEl.style.display='none';
  let c;
  try{ c = readTarifsForm(); }catch(e){ return; }
  if(Object.values(c).some(v => !Number.isFinite(v) || v < 0)) return;
  const prevEl = document.getElementById('tarifs-preview');
  if(!prevEl) return;
  const exemples = [c.palier1_max_jours, c.palier2_max_jours, c.palier3_max_jours, c.palier3_max_jours + 7];
  prevEl.innerHTML = exemples.map(j => `
    <div class="stat-tile"><div class="n">${(tarifsPreviewCalc(c,j)/100).toFixed(0)}€</div><div class="l">${j} jours</div></div>`).join('');
}
function renderTarifs(){
  const zone = document.getElementById('tab-tarifs');
  const c = TARIFS_CACHE;
  const euros = (cents) => (cents/100).toFixed(2);
  zone.innerHTML = `
    <div class="affect-hint">${IC_IDEA} 3 outils différents, à ne pas confondre : <strong>ci-dessous</strong> le tarif de base (automatique, pour toute réservation) · <strong>plus bas sur cette page</strong> les packs à prix fixe (une formule toute faite, comme "Pack Sérénité") · <strong>onglet Offres</strong> les codes promo (une réduction en plus, activée par un code que le client tape).</div>
    <p class="sub" style="margin:-4px 0 14px">Le prix de location est dégressif par palier de durée. Change les valeurs ci-dessous, vérifie l'aperçu, puis enregistre — ça change le vrai prix affiché sur le site, dans le contrat, la facture, les CGV et la page retard, immédiatement, partout.</p>
    <div class="card">
      <h2 style="margin-bottom:2px">Durée minimale</h2>
      <p class="sub" style="margin-bottom:10px">En dessous, une réservation n'est pas acceptée.</p>
      <div style="display:flex;align-items:center;gap:8px">
        <input type="number" id="t-duree-min" value="${c.duree_min_jours}" min="1" style="max-width:100px" oninput="updateTarifsPreview()"/>
        <span class="sub" style="margin:0">jours</span>
      </div>
    </div>
    <div class="card">
      <h2 style="margin-bottom:10px">Paliers de tarif journalier</h2>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px 16px">
        <div>
          <label>Jusqu'à quel jour (palier 1)</label>
          <input type="number" id="t-p1-max" value="${c.palier1_max_jours}" min="1" oninput="updateTarifsPreview()"/>
        </div>
        <div>
          <label>Tarif palier 1 (€/jour)</label>
          <input type="number" id="t-p1-tarif" value="${euros(c.palier1_tarif_cents)}" min="0" step="0.5" oninput="updateTarifsPreview()"/>
        </div>
        <div>
          <label>Jusqu'à quel jour (palier 2)</label>
          <input type="number" id="t-p2-max" value="${c.palier2_max_jours}" min="1" oninput="updateTarifsPreview()"/>
        </div>
        <div>
          <label>Tarif palier 2 (€/jour)</label>
          <input type="number" id="t-p2-tarif" value="${euros(c.palier2_tarif_cents)}" min="0" step="0.5" oninput="updateTarifsPreview()"/>
        </div>
        <div>
          <label>Jusqu'à quel jour (palier 3)</label>
          <input type="number" id="t-p3-max" value="${c.palier3_max_jours}" min="1" oninput="updateTarifsPreview()"/>
        </div>
        <div>
          <label>Tarif palier 3 (€/jour)</label>
          <input type="number" id="t-p3-tarif" value="${euros(c.palier3_tarif_cents)}" min="0" step="0.5" oninput="updateTarifsPreview()"/>
        </div>
        <div>
          <label>Au-delà (palier 4)</label>
          <p class="sub" style="margin:8px 0 0;font-size:12.5px">Sans limite de durée</p>
        </div>
        <div>
          <label>Tarif palier 4 (€/jour)</label>
          <input type="number" id="t-p4-tarif" value="${euros(c.palier4_tarif_cents)}" min="0" step="0.5" oninput="updateTarifsPreview()"/>
        </div>
      </div>
    </div>
    <div class="card">
      <h2 style="margin-bottom:2px">Aperçu du prix final</h2>
      <p class="sub" style="margin-bottom:10px">Pour une location d'un seul climatiseur, avant frais de livraison/installation.</p>
      <div class="stat-grid" id="tarifs-preview"></div>
    </div>
    <button class="btn btn-blue btn-block" onclick="saveTarifs()">Enregistrer les tarifs</button>
    <div class="err" id="tarifs-err" style="display:none"></div>
    <h2 style="margin:32px 0 2px">Packs à prix fixe</h2>
    <p class="sub" style="margin-bottom:14px">Un forfait a un prix TOTAL figé (ex. "Pack Sérénité Solo" à 249€ pour 1 climatiseur sur 30 jours) — contrairement au tarif dégressif ci-dessus, il ne bouge jamais même si tu changes les paliers. Visible sur le site comme une carte à choisir, en plus des durées normales.</p>
    ${renderForfaitsHtml()}
  `;
  updateTarifsPreview();
}
function renderForfaitsHtml(){
  const list = FORFAITS_CACHE.map(f=>`
    <div class="row-item">
      <div class="row-top">
        <span class="row-title">${escHtml(f.nom)}</span>
        <span style="display:flex;gap:6px;align-items:center">
          <span class="chip">${(f.prix_cents/100).toFixed(2)}€</span>
          <span class="chip ${f.actif?'actif':'inactif'}">${f.actif?'active':'inactive'}</span>
        </span>
      </div>
      <div class="row-meta">${f.quantite} climatiseur${f.quantite>1?'s':''} · ${f.duree_jours} jours</div>
      <div class="row-meta">${f.nb_reservations ? `${IC_BOX} ${f.nb_reservations} réservation${f.nb_reservations>1?'s':''} avec ce pack` : 'Pas encore utilisé'}</div>
      <div class="row-actions">
        <button class="btn btn-grey" onclick="editForfait(${f.id})">${IC_EDIT} Modifier</button>
        <button class="btn ${f.actif?'btn-grey':'btn-green'}" onclick="toggleForfaitActif(${f.id}, ${!f.actif})">${f.actif?'Désactiver':IC_CHECK+' Réactiver'}</button>
        <button class="btn btn-red" onclick="deleteForfait(${f.id})" style="margin-left:auto">${IC_TRASH}</button>
      </div>
    </div>`).join('') || '<p class="empty">Aucun pack créé pour l\'instant.</p>';

  const editing = FORFAIT_EDIT_ID != null ? FORFAITS_CACHE.find(f=>f.id===FORFAIT_EDIT_ID) : null;
  const v = editing || {};
  return `
    ${list}
    <div class="card" id="forfait-form-card">
      <h2 style="margin-bottom:2px">${editing?'Modifier le pack':'Créer un nouveau pack'}</h2>
      <label for="f-forfait-nom" style="margin-top:10px">Nom (visible du client)</label>
      <input type="text" id="f-forfait-nom" value="${escHtml(v.nom||'')}" placeholder="Pack Sérénité Solo"/>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px 16px;margin-top:14px">
        <div>
          <label for="f-forfait-qty">Nombre de climatiseurs</label>
          <input type="number" id="f-forfait-qty" value="${v.quantite??1}" min="1" max="5"/>
        </div>
        <div>
          <label for="f-forfait-duree">Durée (jours)</label>
          <input type="number" id="f-forfait-duree" value="${v.duree_jours??30}" min="1" max="90"/>
        </div>
      </div>
      <label for="f-forfait-prix" style="margin-top:14px">Prix total fixe (€)</label>
      <input type="number" id="f-forfait-prix" value="${v.prix_cents!=null?(v.prix_cents/100).toFixed(2):''}" min="0" step="0.5" placeholder="249.00"/>
      <p class="sub" style="margin-top:4px;font-size:12px">Hors frais de livraison/installation, ajoutés en plus comme d'habitude.</p>
      <div style="display:flex;gap:10px;margin-top:16px">
        <button class="btn btn-blue" style="flex:1" onclick="saveForfait()">${editing?'Enregistrer les changements':'Créer le pack'}</button>
        ${editing?`<button class="btn btn-grey" onclick="cancelEditForfait()">Annuler</button>`:''}
      </div>
      <div class="err" id="forfait-err" style="display:none"></div>
    </div>`;
}
function editForfait(id){
  FORFAIT_EDIT_ID = id;
  renderTarifs();
  document.getElementById('forfait-form-card')?.scrollIntoView({behavior:'smooth', block:'center'});
}
function cancelEditForfait(){
  FORFAIT_EDIT_ID = null;
  renderTarifs();
}
async function saveForfait(){
  const errEl = document.getElementById('forfait-err');
  errEl.style.display='none';
  const body = {
    action: FORFAIT_EDIT_ID!=null ? 'update' : 'create',
    id: FORFAIT_EDIT_ID!=null ? FORFAIT_EDIT_ID : undefined,
    nom: document.getElementById('f-forfait-nom').value.trim(),
    quantite: parseInt(document.getElementById('f-forfait-qty').value, 10),
    duree_jours: parseInt(document.getElementById('f-forfait-duree').value, 10),
    prix: parseFloat(document.getElementById('f-forfait-prix').value),
    actif: true,
  };
  if(!body.nom){ errEl.textContent='Le nom est requis.'; errEl.style.display='block'; return; }
  if(!Number.isFinite(body.prix) || body.prix<=0){ errEl.textContent='Le prix doit être un nombre positif.'; errEl.style.display='block'; return; }
  try{
    const r = await fetch(API('admin-forfaits'), {method:'POST', headers:authHeaders(), body:JSON.stringify(body)});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    showToast(FORFAIT_EDIT_ID!=null ? 'Pack mis à jour' : 'Pack créé — déjà visible sur le site', 'success');
    loadTarifs();
  }catch(e){ errEl.textContent=e.message; errEl.style.display='block'; }
}
async function toggleForfaitActif(id, actif){
  try{
    const r = await fetch(API('admin-forfaits'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'toggle', id, actif})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    showToast(actif ? '✅ Pack réactivé' : 'Pack désactivé', 'success');
    loadTarifs();
  }catch(e){ showToast(e.message, 'error'); }
}
function deleteForfait(id){
  const f = FORFAITS_CACHE.find(x=>x.id===id);
  confirmAction(`Supprimer définitivement le pack "${f?f.nom:''}" ? Préfère "Désactiver" si tu veux juste l'arrêter.`, async () => {
    try{
      const r = await fetch(API('admin-forfaits'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'delete', id})});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      showToast('Pack supprimé', 'success');
      loadTarifs();
    }catch(e){ showToast(e.message, 'error'); }
  });
}
async function saveTarifs(){
  const errEl = document.getElementById('tarifs-err');
  errEl.style.display='none';
  let c;
  try{ c = readTarifsForm(); }catch(e){ errEl.textContent='Valeurs invalides'; errEl.style.display='block'; return; }
  if(Object.values(c).some(v => !Number.isFinite(v) || v < 0)){
    errEl.textContent='Toutes les valeurs doivent être des nombres positifs.'; errEl.style.display='block'; return;
  }
  if(!(c.palier1_max_jours < c.palier2_max_jours && c.palier2_max_jours < c.palier3_max_jours)){
    errEl.textContent='Les paliers doivent être croissants (ex. 7 puis 14 puis 21 jours).'; errEl.style.display='block'; return;
  }
  try{
    const r = await fetch(API('admin-pricing'), {method:'POST', headers:authHeaders(), body:JSON.stringify({
      action: 'update',
      duree_min_jours: c.duree_min_jours,
      palier1_max_jours: c.palier1_max_jours, palier1_tarif: c.palier1_tarif_cents/100,
      palier2_max_jours: c.palier2_max_jours, palier2_tarif: c.palier2_tarif_cents/100,
      palier3_max_jours: c.palier3_max_jours, palier3_tarif: c.palier3_tarif_cents/100,
      palier4_tarif: c.palier4_tarif_cents/100,
    })});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    showToast('Tarifs mis à jour — déjà visibles partout', 'success');
    loadTarifs();
  }catch(e){ errEl.textContent=e.message; errEl.style.display='block'; }
}

// ── Offres & Promotions (cockpit marketing) ───────────────────────────────
// Un seul écran pour créer/modifier/couper n'importe quel code promo, sans
// jamais avoir à modifier le code ni redéployer. Remplace les codes qui
// étaient écrits en dur (LOCAIR10, LOCA10, et le système "PRENOM10/20/30"
// utilisé pour le parrainage et la relance des clients dormants — ce
// dernier continue de fonctionner tel quel tant qu'aucun code équivalent
// n'est créé ici, voir api/_lib/promotions.js). Lecture ouverte à tout
// compte connecté, création/modification réservées aux comptes
// administrateur — même règle que Tarifs et Villes.
const PROMO_CATEGORIES = {
  bienvenue:  '👋 Bienvenue',
  parrainage: '🤝 Parrainage',
  fidelite:   '⭐ Fidélité',
  dormant:    '💤 Relance client',
  saisonnier: '☀️ Saisonnier',
  flash:      '⚡ Vente flash',
  partenaire: '🏢 Partenaire',
  cadeau:     '🎁 Carte cadeau',
  groupe:     '👥 Groupe / entreprise',
  autre:      '🏷️ Autre',
};
let PROMOTIONS_CACHE = [];
let PROMO_VILLES_CACHE = [];
let PROMO_EDIT_ID = null; // null = formulaire en mode création, sinon id de l'offre en cours de modification
async function loadPromotions(silent){
  const zone = document.getElementById('tab-promotions');
  if(!silent) zone.innerHTML = loading();
  try{
    const [rPromos, rVilles] = await Promise.all([
      fetch(API('admin-promotions'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list'})}),
      fetch(API('admin-cities'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list', city_id:'all'})}),
    ]);
    const dPromos = await rPromos.json();
    if(!rPromos.ok) throw new Error(dPromos.error||'Erreur');
    PROMOTIONS_CACHE = dPromos.promotions || [];
    const dVilles = await rVilles.json().catch(()=>({}));
    PROMO_VILLES_CACHE = (rVilles.ok && dVilles.cities) || [];
    PROMO_EDIT_ID = null;
    renderPromotions();
  }catch(e){
    zone.innerHTML = '<p class="empty">Erreur de chargement. Réessaie.</p>';
  }
}
function promoVilleName(id){
  return PROMO_VILLES_CACHE.find(v=>v.id===id)?.name || ('#'+id);
}
function promoStatusLabel(p){
  const today = todayParisStr();
  if(!p.actif) return {txt:'Désactivée', cls:'inactif'};
  if(p.date_fin && today > p.date_fin) return {txt:'Expirée', cls:'inactif'};
  if(p.date_debut && today < p.date_debut) return {txt:'Pas encore active', cls:'inactif'};
  if(p.max_utilisations!=null && p.nb_utilisations>=p.max_utilisations) return {txt:'Quota atteint', cls:'inactif'};
  return {txt:'Active', cls:'actif'};
}
function renderPromotions(){
  const zone = document.getElementById('tab-promotions');
  const list = PROMOTIONS_CACHE.map(p=>{
    const statut = promoStatusLabel(p);
    const valeurTxt = p.type_remise==='pourcentage' ? `${p.valeur}%` : `${Number(p.valeur).toFixed(2)}€`;
    const conditions = [
      p.date_debut || p.date_fin ? `${IC_CAL} ${p.date_debut?escHtml(p.date_debut):'…'} → ${p.date_fin?escHtml(p.date_fin):'…'}` : null,
      (p.duree_min_jours!=null || p.duree_max_jours!=null) ? `${IC_CLOCK} ${p.duree_min_jours??'…'}–${p.duree_max_jours??'…'} jours` : null,
      p.premiere_resa_only ? `${IC_PLUS} 1ère réservation uniquement` : null,
      p.max_utilisations!=null ? `${IC_TAG} ${p.nb_utilisations||0}/${p.max_utilisations} utilisations` : (p.nb_utilisations ? `${IC_TAG} ${p.nb_utilisations} utilisation${p.nb_utilisations>1?'s':''}` : null),
      p.max_utilisations_client!=null ? `${BOARD_IC_PERSON} max ${p.max_utilisations_client}/client` : null,
      (Array.isArray(p.villes_ids) && p.villes_ids.length) ? `${BOARD_IC_PIN} ${p.villes_ids.map(promoVilleName).join(', ')}` : null,
    ].filter(Boolean);
    const conditionsHtml = conditions.length
      ? `<div class="mission-meta-grid" style="border-top:none;padding-top:0">${conditions.map(c=>`<div class="mission-meta-item">${c}</div>`).join('')}</div>`
      : `<div class="row-meta">Aucune condition — s'applique à toute réservation</div>`;
    return `
    <div class="row-item">
      <div class="row-top">
        <span class="row-title">${escHtml(p.nom)} <code style="font-weight:700;color:var(--blue)">${escHtml(p.code)}</code></span>
        <span style="display:flex;gap:6px;align-items:center">
          <span class="chip">${valeurTxt}</span>
          <span class="chip ${statut.cls}">${statut.txt}</span>
        </span>
      </div>
      <div class="row-meta">${PROMO_CATEGORIES[p.categorie]||p.categorie}</div>
      ${conditionsHtml}
      <div class="row-actions">
        <button class="btn btn-grey" onclick="editPromotion(${p.id})">${IC_EDIT} Modifier</button>
        <button class="btn ${p.actif?'btn-grey':'btn-green'}" onclick="togglePromotionActif(${p.id}, ${!p.actif})">${p.actif?'Désactiver':IC_CHECK+' Réactiver'}</button>
        <button class="btn btn-red" onclick="deletePromotion(${p.id})" style="margin-left:auto">${IC_TRASH}</button>
      </div>
    </div>`;
  }).join('') || '<p class="empty">Aucune offre créée pour l\'instant.</p>';

  const editing = PROMO_EDIT_ID != null ? PROMOTIONS_CACHE.find(p=>p.id===PROMO_EDIT_ID) : null;
  const v = editing || {};
  const villesOptions = PROMO_VILLES_CACHE.map(c=>`
    <label style="display:flex;align-items:center;gap:6px;font-weight:400;text-transform:none;letter-spacing:0;font-size:13.5px;margin:4px 0">
      <input type="checkbox" class="promo-ville-cb" value="${c.id}" ${(v.villes_ids||[]).includes(c.id)?'checked':''}/> ${escHtml(c.name)}
    </label>`).join('') || '<p class="sub">Aucune ville configurée.</p>';

  zone.innerHTML = `
    <div class="affect-hint">${IC_IDEA} Une remise en plus du tarif normal, activée par un code que le client tape à la réservation. Pour un vrai prix figé sans code (ex. "Pack Sérénité"), c'est plutôt dans l'onglet Tarifs, tout en bas.</div>
    <p class="sub" style="margin:-4px 0 14px">Crée un code promo, une réduction saisonnière, une offre de bienvenue… tout ce que tu enregistres ici s'applique immédiatement au paiement, sans redéploiement. Un client entre le code au moment de payer.</p>
    ${list}
    <div class="card" id="promo-form-card">
      <h2 style="margin-bottom:2px">${editing?'Modifier l\'offre':'Créer une nouvelle offre'}</h2>
      <p class="sub" style="margin-bottom:10px">${editing?'Enregistre pour appliquer les changements — les utilisations déjà comptées restent inchangées.':'Un code est obligatoire : le client le saisit lui-même au paiement.'}</p>
      <label for="p-nom">Nom interne (pour t'y retrouver, pas visible du client)</label>
      <input type="text" id="p-nom" value="${escHtml(v.nom||'')}" placeholder="Ex. Réduction été 2026"/>
      <label for="p-categorie" style="margin-top:14px">Catégorie</label>
      <select id="p-categorie">
        ${Object.entries(PROMO_CATEGORIES).map(([k,label])=>`<option value="${k}" ${v.categorie===k?'selected':''}>${label}</option>`).join('')}
      </select>
      <label for="p-code" style="margin-top:14px">Code promo (le client le saisit à la réservation)</label>
      <input type="text" id="p-code" value="${escHtml(v.code||'')}" placeholder="ETE2026" style="text-transform:uppercase"/>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px 16px;margin-top:14px">
        <div>
          <label for="p-type">Type de remise</label>
          <select id="p-type">
            <option value="pourcentage" ${(v.type_remise||'pourcentage')==='pourcentage'?'selected':''}>Pourcentage (%)</option>
            <option value="montant_fixe" ${v.type_remise==='montant_fixe'?'selected':''}>Montant fixe (€)</option>
          </select>
        </div>
        <div>
          <label for="p-valeur">Valeur</label>
          <input type="number" id="p-valeur" value="${v.valeur??''}" min="0" step="0.5"/>
        </div>
        <div>
          <label for="p-date-debut">Valable à partir du (optionnel)</label>
          <input type="date" id="p-date-debut" value="${v.date_debut||''}"/>
        </div>
        <div>
          <label for="p-date-fin">Valable jusqu'au (optionnel)</label>
          <input type="date" id="p-date-fin" value="${v.date_fin||''}"/>
        </div>
        <div>
          <label for="p-duree-min">Durée min. de location (optionnel)</label>
          <input type="number" id="p-duree-min" value="${v.duree_min_jours??''}" min="1" placeholder="Aucun minimum"/>
        </div>
        <div>
          <label for="p-duree-max">Durée max. de location (optionnel)</label>
          <input type="number" id="p-duree-max" value="${v.duree_max_jours??''}" min="1" placeholder="Aucun maximum"/>
        </div>
        <div>
          <label for="p-max-total">Nombre d'utilisations max (optionnel)</label>
          <input type="number" id="p-max-total" value="${v.max_utilisations??''}" min="1" placeholder="Illimité"/>
        </div>
        <div>
          <label for="p-max-client">Max par client (optionnel)</label>
          <input type="number" id="p-max-client" value="${v.max_utilisations_client??''}" min="1" placeholder="Illimité"/>
        </div>
      </div>
      <label style="display:flex;align-items:center;gap:8px;margin-top:14px;font-weight:400;text-transform:none;letter-spacing:0">
        <input type="checkbox" id="p-premiere-resa" ${v.premiere_resa_only?'checked':''}/> Réservée aux clients qui n'ont jamais réservé chez Loc'Air
      </label>
      <label style="margin-top:14px">Villes concernées (aucune case cochée = toutes les villes)</label>
      <div style="border:1.5px solid var(--rule);border-radius:10px;padding:10px 14px;max-height:160px;overflow-y:auto">${villesOptions}</div>
      <div style="display:flex;gap:10px;margin-top:16px">
        <button class="btn btn-blue" style="flex:1" onclick="savePromotion()">${editing?'Enregistrer les changements':'Créer l\'offre'}</button>
        ${editing?`<button class="btn btn-grey" onclick="cancelEditPromotion()">Annuler</button>`:''}
      </div>
      <div class="err" id="promo-err" style="display:none"></div>
    </div>`;
}
function editPromotion(id){
  PROMO_EDIT_ID = id;
  renderPromotions();
  document.getElementById('promo-form-card')?.scrollIntoView({behavior:'smooth', block:'center'});
}
function cancelEditPromotion(){
  PROMO_EDIT_ID = null;
  renderPromotions();
}
async function savePromotion(){
  const errEl = document.getElementById('promo-err');
  errEl.style.display='none';
  const villesIds = [...document.querySelectorAll('.promo-ville-cb:checked')].map(cb=>parseInt(cb.value,10));
  const body = {
    action: PROMO_EDIT_ID!=null ? 'update' : 'create',
    id: PROMO_EDIT_ID!=null ? PROMO_EDIT_ID : undefined,
    nom: document.getElementById('p-nom').value.trim(),
    categorie: document.getElementById('p-categorie').value,
    code: document.getElementById('p-code').value.trim(),
    type_remise: document.getElementById('p-type').value,
    valeur: parseFloat(document.getElementById('p-valeur').value),
    date_debut: document.getElementById('p-date-debut').value || null,
    date_fin: document.getElementById('p-date-fin').value || null,
    duree_min_jours: document.getElementById('p-duree-min').value || null,
    duree_max_jours: document.getElementById('p-duree-max').value || null,
    max_utilisations: document.getElementById('p-max-total').value || null,
    max_utilisations_client: document.getElementById('p-max-client').value || null,
    premiere_resa_only: document.getElementById('p-premiere-resa').checked,
    villes_ids: villesIds,
    actif: true,
  };
  if(!body.nom){ errEl.textContent='Le nom interne est requis.'; errEl.style.display='block'; return; }
  if(!body.code){ errEl.textContent='Le code promo est requis.'; errEl.style.display='block'; return; }
  if(!Number.isFinite(body.valeur) || body.valeur<=0){ errEl.textContent='La valeur de la remise doit être un nombre positif.'; errEl.style.display='block'; return; }
  try{
    const r = await fetch(API('admin-promotions'), {method:'POST', headers:authHeaders(), body:JSON.stringify(body)});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    showToast(PROMO_EDIT_ID!=null ? 'Offre mise à jour' : 'Offre créée — déjà utilisable au paiement', 'success');
    loadPromotions();
  }catch(e){ errEl.textContent=e.message; errEl.style.display='block'; }
}
async function togglePromotionActif(id, actif){
  try{
    const r = await fetch(API('admin-promotions'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'toggle', id, actif})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    showToast(actif ? '✅ Offre réactivée' : 'Offre désactivée', 'success');
    loadPromotions();
  }catch(e){ showToast(e.message, 'error'); }
}
function deletePromotion(id){
  const p = PROMOTIONS_CACHE.find(x=>x.id===id);
  confirmAction(`Supprimer définitivement l'offre "${p?p.nom:''}" ? Préfère "Désactiver" si tu veux juste l'arrêter tout en gardant l'historique.`, async () => {
    try{
      const r = await fetch(API('admin-promotions'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'delete', id})});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      showToast('Offre supprimée', 'success');
      loadPromotions();
    }catch(e){ showToast(e.message, 'error'); }
  });
}

// ── Équipe (Module 7, Partie 31) : comptes nominatifs à côté du mot de passe
// historique partagé — chaque rôle voit uniquement ce dont il a besoin. Onglet
// réservé au rôle "administrateur" (voir applyRoleVisibility) ; le serveur
// refuse de toute façon l'accès aux autres rôles, cette page ne fait que ne
// pas leur proposer un bouton qui échouerait.
const ROLE_LABEL = {
  administrateur: '🔑 Administrateur — accès complet',
  operateur:      '📋 Opérateur — commandes, missions, clients',
  comptabilite:   '💶 Comptabilité — paiements, commissions',
  support_client: '🛟 Support client — clients, demandes',
  prospecteur:    '🚶 Prospecteur — appli terrain seulement (/prospection)',
};
let EQUIPE_CACHE = [];
async function loadEquipe(silent){
  const zone = document.getElementById('tab-equipe');
  if(!silent) zone.innerHTML = loading();
  try{
    const r = await fetch(API('admin-team'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list'})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    EQUIPE_CACHE = d.membres || [];
    renderEquipe();
  }catch(e){
    zone.innerHTML = `<p class="empty">${e.message==='Non autorisé'?'Cette page est réservée au compte administrateur.':'Erreur de chargement. Réessaie.'}</p>`;
  }
}
function renderEquipe(){
  const zone = document.getElementById('tab-equipe');
  // Même logique déjà appliquée à Virements/Transporteurs/Ambassadeurs : les
  // comptes désactivés n'ont plus besoin d'être vus au quotidien — les
  // remonter au milieu d'une liste triée par date de création forçait à
  // chercher parmi eux pour retrouver les comptes actifs.
  const sorted = [...EQUIPE_CACHE].sort((a,b) => (b.actif?1:0)-(a.actif?1:0) || String(a.nom||'').localeCompare(String(b.nom||''),'fr'));
  const list = sorted.map(u => `
    <div class="row-item" style="${u.actif?'':'opacity:.6'}">
      <div class="row-top">
        <span class="row-title">${escHtml(u.nom)}</span>
        <span class="chip ${u.actif?'actif':'inactif'}">${u.actif?'actif':'désactivé'}</span>
      </div>
      <div class="row-meta">${ROLE_LABEL[u.role]||u.role}</div>
      <div class="row-meta">${u.last_login_at ? 'Dernière connexion : '+new Date(u.last_login_at).toLocaleString('fr-FR') : 'Jamais connecté'}</div>
      <div class="row-actions">
        <button class="btn btn-grey" onclick="editEquipeRole(${u.id})">Changer le rôle</button>
        <button class="btn btn-grey" onclick="resetEquipePin(${u.id})">Réinitialiser le code</button>
        <button class="btn ${u.actif?'btn-grey':'btn-green'}" onclick="toggleEquipeActif(${u.id}, ${!u.actif})">${u.actif?'Désactiver':'Réactiver'}</button>
        <button class="btn btn-red" onclick="deleteEquipeMembre(${u.id})">Supprimer</button>
      </div>
    </div>`).join('') || `<p class="empty">${BOARD_IC_PERSON} Personne dans l'équipe pour l'instant — le mot de passe partagé reste utilisable en plus.</p>`;
  zone.innerHTML = `
    <p class="sub" style="margin-bottom:16px">Donne à chaque personne de ton équipe son propre code — elle ne verra que ce dont elle a besoin pour son rôle.</p>
    ${list}
    <div class="card">
      <h2>Ajouter un membre</h2>
      <label for="eq-nom">Nom</label>
      <input type="text" id="eq-nom" placeholder="Prénom Nom"/>
      <label for="eq-role" style="margin-top:14px">Rôle</label>
      <select id="eq-role">
        ${Object.entries(ROLE_LABEL).filter(([k])=>k!=='administrateur').map(([k,label])=>`<option value="${k}">${label}</option>`).join('')}
      </select>
      <button class="btn btn-blue btn-block" style="margin-top:14px" onclick="addEquipeMembre()">Créer le compte</button>
      <div class="err" id="equipe-err"></div>
    </div>`;
}
async function addEquipeMembre(){
  const nom = document.getElementById('eq-nom').value.trim();
  const role = document.getElementById('eq-role').value;
  const errEl = document.getElementById('equipe-err');
  errEl.style.display='none';
  if(!nom){ errEl.textContent='Nom requis'; errEl.style.display='block'; return; }
  try{
    const r = await fetch(API('admin-team'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'create', nom, role})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    loadEquipe();
    confirmAction(`Compte créé pour ${nom}. Son code personnel est : ${d.pin}\n\nNote-le maintenant, il ne sera plus jamais affiché en entier.`, ()=>{}, {yesLabel:'Compris'});
  }catch(e){
    errEl.textContent = e.message; errEl.style.display='block';
  }
}
function editEquipeRole(id){
  const u = EQUIPE_CACHE.find(x => x.id === id);
  if(!u) return;
  closeModal();
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'modal-overlay-el';
  overlay.innerHTML = `
    <div class="modal-box" style="max-width:380px">
      <h2 style="margin-bottom:6px">Rôle de ${escHtml(u.nom)}</h2>
      <select id="eq-role-edit">
        ${Object.entries(ROLE_LABEL).map(([k,label])=>`<option value="${k}" ${k===u.role?'selected':''}>${label}</option>`).join('')}
      </select>
      <div class="modal-actions" style="margin-top:14px">
        <button class="btn btn-grey">Annuler</button>
        <button class="btn btn-blue">Enregistrer</button>
      </div>
      <div class="err" id="equipe-role-err"></div>
    </div>`;
  document.body.appendChild(overlay);
  const [cancelBtn, okBtn] = overlay.querySelectorAll('.modal-actions .btn');
  cancelBtn.onclick = closeModal;
  okBtn.onclick = async () => {
    const role = document.getElementById('eq-role-edit').value;
    try{
      const r = await fetch(API('admin-team'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'update', id, role})});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      closeModal();
      loadEquipe();
      showToast('Rôle mis à jour', 'success');
    }catch(e){
      const errEl = document.getElementById('equipe-role-err');
      errEl.textContent = e.message; errEl.style.display='block';
    }
  };
}
function resetEquipePin(id){
  const u = EQUIPE_CACHE.find(x => x.id === id);
  if(!u) return;
  confirmAction(`Réinitialiser le code personnel de ${u.nom} ? Son ancien code cessera immédiatement de fonctionner.`, async () => {
    // Contrairement à la création, l'action "update" ne génère pas de code
    // toute seule si on ne lui en envoie pas — on en tire un ici et on
    // l'impose au serveur.
    const _arr2 = new Uint32Array(1); crypto.getRandomValues(_arr2); const pin = String(100000 + (_arr2[0] % 900000));
    try{
      const r = await fetch(API('admin-team'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'update', id, pin})});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      confirmAction(`Nouveau code pour ${u.nom} : ${pin}\n\nNote-le maintenant, il ne sera plus jamais affiché en entier.`, ()=>{}, {yesLabel:'Compris'});
    }catch(e){ showToast(`Non enregistré : ${e.message}`, 'error'); }
  });
}
async function toggleEquipeActif(id, actif){
  try{
    const r = await fetch(API('admin-team'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'update', id, actif})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    loadEquipe();
    showToast(actif?'Compte réactivé':'Compte désactivé', 'success');
  }catch(e){ showToast(`Non enregistré : ${e.message}`, 'error'); }
}
function deleteEquipeMembre(id){
  const u = EQUIPE_CACHE.find(x => x.id === id);
  if(!u) return;
  confirmAction(`Supprimer définitivement le compte de ${u.nom} ?`, async () => {
    try{
      const r = await fetch(API('admin-team'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'delete', id})});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      loadEquipe();
      showToast('Compte supprimé', 'success');
    }catch(e){ showToast(`Non supprimé : ${e.message}`, 'error'); }
  }, {danger:true, yesLabel:'Supprimer'});
}

// ── Tutoriels vidéo (prise en main transporteur) ─────────────────────────────
// Bibliothèque unique pour toutes les villes — catégories éditables depuis
// cet onglet (table tuto_categories), plus 3 emplacements vides/désactivés
// livrés d'origine (chargement/déchargement/installation, contenu pas encore
// déterminé au départ). "Installation" a des sous-types fixes (types
// d'ouverture) : gardés ici côté affichage, pas en base, une seule catégorie
// en a besoin.
const TUTO_SOUS_TYPES = {installation:['Porte fenêtre','Fenêtre battante','Porte coulissante','Volet']};
let TUTO_CATEGORIES = [];
let TUTO_VIDEOS_CACHE = [];
let TUTO_PENDING_UPLOAD = null;
async function loadTutoriels(silent){
  const zone = document.getElementById('tab-tutoriels');
  if(!silent) zone.innerHTML = loading();
  try{
    const [rCat, rVid] = await Promise.all([
      fetch(API('admin-tutoriels'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list_categories'})}),
      fetch(API('admin-tutoriels'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list'})}),
    ]);
    const dCat = await rCat.json(), dVid = await rVid.json();
    if(!rCat.ok) throw new Error(dCat.error||'Erreur');
    if(!rVid.ok) throw new Error(dVid.error||'Erreur');
    TUTO_CATEGORIES = (dCat.categories||[]).map(c => ({...c, sousTypes: TUTO_SOUS_TYPES[c.key]}));
    TUTO_VIDEOS_CACHE = dVid.videos || [];
    renderTutoriels();
  }catch(e){
    zone.innerHTML = '<p class="empty">Erreur de chargement. Réessaie.</p>';
  }
}
function tutoVideoRowHtml(v){
  // Fichier manquant = seul état qui demande une action tout de suite — un
  // chip ambre (même code couleur que le reste de l'admin pour "à faire")
  // au lieu d'une simple ligne de texte discrète, pour que ça saute aux yeux
  // dans une liste qui peut vite s'allonger.
  const manque = !v.storage_path;
  return `
    <div class="row-item"${manque?' style="border-left:3px solid var(--amber)"':''}>
      <div class="row-top">
        <span class="row-title">${escHtml(v.titre)}${v.sous_categorie?' · '+escHtml(v.sous_categorie):''}</span>
        <span style="display:flex;gap:6px;align-items:center">
          ${manque?'<span class="chip" style="background:var(--amber-bg);color:var(--amber)">⏳ Fichier à envoyer</span>':''}
          <span class="chip ${v.actif?'actif':'inactif'}">${v.actif?'active':'désactivée'}</span>
        </span>
      </div>
      <div class="row-actions">
        ${v.storage_path?`<button class="btn btn-grey" onclick="viewTutoVideo(${v.id})">▶️ Voir</button>`:''}
        <button class="btn btn-blue" id="tuto-upload-btn-${v.id}" onclick="startTutoUpload(${v.id})">${v.storage_path?'🔄 Remplacer le fichier':'📤 Envoyer le fichier'}</button>
        <details class="more-actions" style="margin-left:auto">
          <summary title="Plus d'actions">⋯</summary>
          <div class="more-actions-menu">
            <button onclick="editTutoTitre(${v.id}, '${escHtml(v.titre).replace(/'/g,"\\'")}')">Modifier le titre</button>
            <button onclick="toggleTutoActif(${v.id}, ${!v.actif})">${v.actif?'Désactiver':'Réactiver'}</button>
            <button class="danger" onclick="deleteTutoVideo(${v.id})">${IC_TRASH} Supprimer</button>
          </div>
        </details>
      </div>
    </div>`;
}
function renderTutoriels(){
  const zone = document.getElementById('tab-tutoriels');
  // Sujets actifs d'abord, désactivés relégués en bas et grisés (même logique
  // que partout ailleurs dans l'admin — Équipe, Ambassadeurs...) : ce qui est
  // exploitable aujourd'hui doit sauter aux yeux avant ce qui ne l'est pas.
  const catsTriees = [...TUTO_CATEGORIES].sort((a,b) => (a.actif===b.actif) ? 0 : (a.actif ? -1 : 1));
  const nbSujetsActifs = TUTO_CATEGORIES.filter(c => c.actif).length;
  const nbEnvoyees = TUTO_VIDEOS_CACHE.filter(v => v.storage_path).length;
  const nbAEnvoyer = TUTO_VIDEOS_CACHE.filter(v => !v.storage_path).length;
  zone.innerHTML = `
    <div class="pr-outils" style="margin:0 0 16px">
      <a class="pr-outil" href="/guide-prospecteur" target="_blank" rel="noopener"><b>📘 Guide du prospecteur</b><span>Une visite en 5 étapes : QR code, 3/4/5 + OK, photo + GPS, signature — pour les jeunes recrutés</span></a>
      <a class="pr-outil" href="/prospection" target="_blank" rel="noopener"><b>📱 Appli Terrain</b><span>À ouvrir sur le téléphone du prospecteur (rôle « Prospecteur » dans Équipe)</span></a>
      <a class="pr-outil" href="/guide-transporteur" target="_blank" rel="noopener"><b>🚐 Guide du transporteur</b><span>Code, missions, barème, facture — envoyé automatiquement à l'accueil d'un nouveau transporteur</span></a>
    </div>
    <p class="sub" style="margin:-4px 0 14px">Les vidéos ci-dessous s'affichent aux transporteurs dans leur appli, pour leur expliquer chaque étape (accès au box, installation, chargement...). Une seule bibliothèque, partagée par toutes les villes — pas besoin de les envoyer plusieurs fois.</p>
    <div class="stat-grid">
      <div class="stat-tile"><div class="n">${nbSujetsActifs}</div><div class="l">Sujets actifs</div></div>
      <div class="stat-tile"><div class="n" style="color:var(--green)">${nbEnvoyees}</div><div class="l">Vidéos envoyées</div></div>
      <div class="stat-tile"><div class="n" style="color:${nbAEnvoyer?'var(--amber)':'var(--grey)'}">${nbAEnvoyer}</div><div class="l">À envoyer</div></div>
    </div>
    ${catsTriees.map(cat => {
      const videos = TUTO_VIDEOS_CACHE.filter(v => v.categorie === cat.key);
      if(!cat.actif){
        const sousTypesHtml = cat.sousTypes ? `<div class="row-meta">${cat.sousTypes.join(' · ')}</div>` : '';
        return `
          <div class="card" style="opacity:.55">
            <div class="row-top">
              <h2 style="margin:0">${escHtml(cat.label)}</h2>
              ${tutoCatMenuHtml(cat)}
            </div>
            <p class="sub">Pas encore disponible — structure prête, contenu à venir.</p>
            ${sousTypesHtml}
          </div>`;
      }
      // Catégorie avec sous-types (Installation) : une sous-section par type
      // d'ouverture plutôt qu'un listing plat, avec son propre bouton
      // d'ajout pré-rempli — les autres catégories actives sont inchangées.
      if(cat.sousTypes){
        return `
          <div class="card">
            <div class="row-top">
              <h2 style="margin:0">${escHtml(cat.label)}</h2>
              ${tutoCatMenuHtml(cat)}
            </div>
            ${cat.sousTypes.map(t => {
              const sousVideos = videos.filter(v => v.sous_categorie === t);
              return `
                <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:var(--grey);margin:14px 0 6px 2px">${t}</div>
                ${sousVideos.map(tutoVideoRowHtml).join('') || '<p class="empty">Aucune vidéo pour l\'instant.</p>'}
                <button class="btn btn-grey btn-block" style="margin-top:6px" onclick="addTutoVideo('${cat.key}', '${t}')">+ Ajouter une vidéo — ${t}</button>`;
            }).join('')}
          </div>`;
      }
      return `
        <div class="card">
          <div class="row-top">
            <h2 style="margin:0">${escHtml(cat.label)}</h2>
            ${tutoCatMenuHtml(cat)}
          </div>
          ${videos.map(tutoVideoRowHtml).join('') || '<p class="empty">Aucune vidéo pour l\'instant.</p>'}
          <button class="btn btn-grey btn-block" style="margin-top:10px" onclick="addTutoVideo('${cat.key}')">+ Ajouter une vidéo</button>
        </div>`;
    }).join('')}
    <button class="btn btn-blue btn-block" style="margin-top:4px" onclick="addTutoCategorie()">+ Nouveau sujet</button>`;
}
// Menu ⋯ par catégorie : renommer ou activer/désactiver — pour ne jamais
// avoir à me redemander d'ajouter/retirer un sujet de tutoriel (Module 10).
function tutoCatMenuHtml(cat){
  return `
    <details class="more-actions" style="margin-left:auto">
      <summary title="Plus d'actions">⋯</summary>
      <div class="more-actions-menu">
        <button onclick="renameTutoCategorie(${cat.id}, '${escHtml(cat.label).replace(/'/g,"\\'")}')">${IC_EDIT} Renommer</button>
        <button onclick="toggleTutoCategorieActif(${cat.id}, ${!cat.actif})">${cat.actif?'Désactiver':'Réactiver'}</button>
      </div>
    </details>`;
}
function addTutoCategorie(){
  promptAction({title:'Nouveau sujet de tutoriel', label:'Nom du sujet', placeholder:'Ex. 🔑 Clé de secours'}, async (label) => {
    if(!label) return;
    try{
      const r = await fetch(API('admin-tutoriels'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'create_categorie', label})});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      loadTutoriels();
      showToast('Sujet créé — ajoute-lui maintenant une vidéo', 'success');
    }catch(e){ showToast(e.message, 'error'); }
  });
}
function renameTutoCategorie(id, current){
  promptAction({title:'Renommer le sujet', label:'Nom du sujet', value:current}, async (label) => {
    if(!label) return;
    try{
      const r = await fetch(API('admin-tutoriels'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'update_categorie', id, label})});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      loadTutoriels();
      showToast('Sujet renommé', 'success');
    }catch(e){ showToast(e.message, 'error'); }
  });
}
async function toggleTutoCategorieActif(id, actif){
  try{
    const r = await fetch(API('admin-tutoriels'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'update_categorie', id, actif})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    loadTutoriels();
  }catch(e){ showToast(e.message, 'error'); }
}
function addTutoVideo(categorie, sousCategorie){
  promptAction({title:'Nouvelle vidéo', label:'Titre', placeholder:'Ex. Ouvrir le portail du centre'}, async (titre) => {
    if(!titre) return;
    try{
      const r = await fetch(API('admin-tutoriels'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'upsert_meta', categorie, sous_categorie:sousCategorie, titre})});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      loadTutoriels();
      showToast('Vidéo créée — envoie maintenant le fichier', 'success');
    }catch(e){ showToast(e.message, 'error'); }
  });
}
function editTutoTitre(id, current){
  promptAction({title:'Modifier le titre', label:'Titre', value:current}, async (titre) => {
    if(!titre) return;
    const v = TUTO_VIDEOS_CACHE.find(x => x.id===id);
    try{
      const r = await fetch(API('admin-tutoriels'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'upsert_meta', id, categorie:v.categorie, sous_categorie:v.sous_categorie, ordre:v.ordre, actif:v.actif, titre})});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      loadTutoriels();
      showToast('Titre mis à jour', 'success');
    }catch(e){ showToast(e.message, 'error'); }
  });
}
async function toggleTutoActif(id, actif){
  const v = TUTO_VIDEOS_CACHE.find(x => x.id===id);
  try{
    const r = await fetch(API('admin-tutoriels'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'upsert_meta', id, categorie:v.categorie, sous_categorie:v.sous_categorie, ordre:v.ordre, titre:v.titre, actif})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    loadTutoriels();
  }catch(e){ showToast(e.message, 'error'); }
}
function deleteTutoVideo(id){
  confirmAction('Supprimer cette vidéo ? Le fichier ne sera plus accessible aux transporteurs, et leur historique "vu" pour cette vidéo disparaît.', async () => {
    try{
      const r = await fetch(API('admin-tutoriels'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'delete', id})});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      loadTutoriels();
      showToast('Vidéo supprimée', 'success');
    }catch(e){ showToast(e.message, 'error'); }
  }, {danger:true, yesLabel:'Supprimer'});
}
function startTutoUpload(videoId){
  TUTO_PENDING_UPLOAD = videoId;
  const input = document.getElementById('tuto-media-input');
  input.value = '';
  input.click();
}
// Envoi direct vers Supabase Storage avec quelques tentatives en cas de
// coupure réseau (fetch qui échoue sans réponse, ex. "Load failed" — fréquent
// sur mobile pour un gros fichier) — ne réessaie jamais une vraie erreur HTTP
// (413 fichier trop lourd, etc.), seulement un échec de connexion.
async function putFileWithRetry(url, file, contentType, attempts){
  attempts = attempts || 3;
  let lastErr;
  for(let i=0; i<attempts; i++){
    try{
      return await fetch(url, {method:'PUT', headers:{'Content-Type': contentType || 'application/octet-stream'}, body: file});
    }catch(e){
      lastErr = e;
      if(i < attempts-1) await new Promise(r => setTimeout(r, 1500));
    }
  }
  throw new Error(`Connexion instable, l'envoi a échoué ${attempts} fois (${lastErr.message}) — réessaie avec un wifi stable si possible.`);
}
// Même flux 2 temps que côté transporteur (demander_upload → PUT direct vers
// Supabase Storage → confirmer_upload) : les octets du fichier ne passent
// jamais par la fonction Vercel.
document.getElementById('tuto-media-input').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  const videoId = TUTO_PENDING_UPLOAD;
  if(!file || !videoId) return;
  // Un toast disparaît après ~4s (voir showToast) — trop court pour l'envoi
  // d'une vidéo, qui peut prendre plusieurs minutes sur une connexion
  // mobile. Sans indicateur persistant, l'admin croit que "rien ne se
  // passe" alors que l'envoi est peut-être toujours en cours (ou a
  // échoué en silence). Le bouton reste donc désactivé et affiche l'état
  // jusqu'à la fin réelle de l'envoi.
  const btn = document.getElementById(`tuto-upload-btn-${videoId}`);
  const originalLabel = btn ? btn.textContent : '';
  if(btn){ btn.disabled = true; btn.textContent = '⏳ Envoi en cours…'; }
  showToast('Envoi de la vidéo en cours…', 'success');
  try{
    const r1 = await fetch(API('admin-tutoriels'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'demander_upload', video_id:videoId, content_type:file.type})});
    const d1 = await r1.json();
    if(!r1.ok) throw new Error(d1.error||'Erreur');

    const up = await putFileWithRetry(d1.signedUrl, file, file.type);
    if(!up.ok){
      let detail = '';
      try{ detail = (await up.text()).slice(0,200); }catch(_){}
      throw new Error(`Échec de l'envoi du fichier (${up.status})${detail?' : '+detail:''}`);
    }

    const r2 = await fetch(API('admin-tutoriels'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'confirmer_upload', video_id:videoId, path:d1.path})});
    const d2 = await r2.json();
    if(!r2.ok) throw new Error(d2.error||'Erreur');

    loadTutoriels();
    showToast('Vidéo envoyée', 'success');
  }catch(err){
    if(btn){ btn.disabled = false; btn.textContent = originalLabel; }
    showToast(`Envoi échoué : ${err.message}`, 'error');
  }finally{
    TUTO_PENDING_UPLOAD = null;
  }
});
async function viewTutoVideo(id){
  try{
    const v = TUTO_VIDEOS_CACHE.find(x => x.id===id);
    const rr = await fetch(API('admin-tutoriels'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'video_url', video_id:id})});
    const rd = await rr.json();
    if(!rr.ok) throw new Error(rd.error||'Erreur');
    // Même structure visuelle que openMediaViewer (preuves de mission), avec
    // le titre de la vidéo au lieu d'un libellé de type de preuve.
    closeMediaViewer();
    const overlay = document.createElement('div');
    overlay.className = 'map-overlay';
    overlay.id = 'media-overlay-el';
    overlay.innerHTML = `
      <div class="map-modal">
        <div class="map-modal-head">
          <h2>${escHtml(v?.titre||'Tutoriel')}</h2>
          <button onclick="closeMediaViewer()">✕</button>
        </div>
        <div class="media-modal-body">
          <video src="${escHtml(rd.url)}" controls autoplay playsinline></video>
        </div>
      </div>`;
    overlay.addEventListener('click', e => { if(e.target===overlay) closeMediaViewer(); });
    document.body.appendChild(overlay);
  }catch(e){ showToast(e.message, 'error'); }
}
function parsePostalCodesInput(raw){
  return (raw||'').split(/[,\s]+/).map(s => s.trim()).filter(Boolean);
}
function normVilleStr(s){ return (s||'').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,''); }
// France : recherche instantanée dans la liste FR_VILLES connue (comme
// avant). Autre pays : recherche live sur Nominatim (couverture mondiale,
// voir villeAutocompleteIntl) — même champ, même liste déroulante, juste
// une source différente selon le pays choisi juste au-dessus dans le
// formulaire (v-pays).
let VILLE_INTL_DEBOUNCE = null;
function villeAutocomplete(q){
  const dd = document.getElementById('v-nom-dd');
  if(!dd) return;
  if(!q || q.length < 2){ dd.style.display='none'; return; }
  const country = document.getElementById('v-pays')?.value || 'FR';
  if(country !== 'FR'){
    clearTimeout(VILLE_INTL_DEBOUNCE);
    dd.innerHTML = '<div style="padding:10px 14px;color:var(--grey-soft);font-size:13px">Recherche…</div>';
    dd.style.display = 'block';
    VILLE_INTL_DEBOUNCE = setTimeout(() => villeAutocompleteIntl(q, country), 400);
    return;
  }
  const low = normVilleStr(q);
  // Recherche par nom ET par code postal si la saisie ressemble à un nombre
  const isNum = /^\d/.test(q);
  const matches = FR_VILLES.filter(v =>
    isNum ? v.cps.some(cp => cp.startsWith(q)) : normVilleStr(v.nom).includes(low)
  ).slice(0, 12);
  if(!matches.length){ dd.style.display='none'; return; }
  dd.innerHTML = matches.map(v => {
    const cpPreview = v.cps.slice(0,4).join(', ')+(v.cps.length>4?'…':'');
    // onclick='...' en quotes SIMPLES ici, pas doubles — JSON.stringify()
    // produit toujours des guillemets DOUBLES autour de sa sortie ; avec un
    // attribut onclick="...", ce premier guillemet double refermait
    // l'attribut immédiatement, laissant tout le reste (le vrai JSON) hors
    // de l'attribut comme texte brut — le clic ne déclenchait donc RIEN
    // (bug trouvé le 2026-09-10, jamais visible car la ville créée avait
    // déjà le bon nom tapé au clavier avant le clic sur la suggestion).
    return `<div onclick='selectVilleRef(${JSON.stringify(JSON.stringify(v))})' style="padding:10px 14px;cursor:pointer;border-bottom:1px solid var(--rule)" onmousedown="event.preventDefault()">
      <strong>${escHtml(v.nom)}</strong> <span style="color:var(--grey-soft);font-size:11.5px">— Dép. ${escHtml(v.dep)}</span><br>
      <span style="font-size:12px;color:var(--grey)">${escHtml(cpPreview)}</span>
    </div>`;
  }).join('');
  dd.style.display='block';
}
// Recherche de ville hors France — aide seulement à remplir le nom et la
// région/l'équivalent du département (affichage uniquement). Les codes
// postaux couverts restent à saisir à la main (v-cp) : c'est une décision
// métier (quelle zone Loc'Air dessert vraiment), pas quelque chose qu'une
// API de géocodage peut deviner à notre place.
async function villeAutocompleteIntl(q, country){
  const dd = document.getElementById('v-nom-dd');
  if(!dd) return;
  try{
    const url = `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=8&countrycodes=${encodeURIComponent(country.toLowerCase())}&q=${encodeURIComponent(q)}`;
    const r = await fetch(url);
    const results = await r.json();
    // La saisie a pu changer pendant l'attente réseau (frappe rapide) — une
    // réponse devenue périmée ne doit jamais écraser ce qui est affiché.
    if(document.getElementById('v-nom')?.value !== q) return;
    if(!Array.isArray(results) || !results.length){ dd.innerHTML = '<div style="padding:10px 14px;color:var(--grey-soft);font-size:13px">Aucun résultat — tu peux quand même taper le nom directement</div>'; dd.style.display='block'; return; }
    dd.innerHTML = results.map(place => {
      const a = place.address || {};
      const nom = a.city || a.town || a.village || a.municipality || (place.display_name||'').split(',')[0] || '';
      const region = a.state || a.region || a.county || '';
      if(!nom) return '';
      return `<div onclick='selectVilleRefIntl(${JSON.stringify(JSON.stringify({nom, region}))})' style="padding:10px 14px;cursor:pointer;border-bottom:1px solid var(--rule)" onmousedown="event.preventDefault()">
        <strong>${escHtml(nom)}</strong>${region?` <span style="color:var(--grey-soft);font-size:11.5px">— ${escHtml(region)}</span>`:''}
      </div>`;
    }).join('');
    dd.style.display = 'block';
  }catch(e){
    dd.innerHTML = '<div style="padding:10px 14px;color:var(--grey-soft);font-size:13px">Recherche indisponible — tape le nom directement</div>';
    dd.style.display = 'block';
  }
}
function selectVilleRefIntl(jsonStr){
  const v = JSON.parse(jsonStr);
  const nomEl = document.getElementById('v-nom');
  const depEl = document.getElementById('v-dep');
  if(nomEl) nomEl.value = v.nom;
  if(depEl && v.region) depEl.value = v.region;
  const dd = document.getElementById('v-nom-dd');
  if(dd) dd.style.display = 'none';
}
function selectVilleRef(jsonStr){
  const v = JSON.parse(jsonStr);
  const nomEl = document.getElementById('v-nom');
  const depEl = document.getElementById('v-dep');
  const cpEl  = document.getElementById('v-cp');
  if(nomEl) nomEl.value = v.nom;
  if(depEl) depEl.value = v.dep;
  if(cpEl)  cpEl.value  = v.cps.join(', ');
  const dd = document.getElementById('v-nom-dd');
  if(dd) dd.style.display='none';
  const sug = document.getElementById('v-cp-suggest');
  if(sug) sug.style.display='none';
}
document.addEventListener('click', e => {
  const dd = document.getElementById('v-nom-dd');
  if(dd && !dd.contains(e.target) && e.target.id!=='v-nom') dd.style.display='none';
  document.querySelectorAll('details.more-actions[open]').forEach(el => {
    if(!el.contains(e.target)) el.open = false;
  });
  // Ferme le menu "+ Actions" de l'accueil si clic en dehors
  const qm = document.getElementById('a-quick-menu');
  if(qm && !qm.closest('.a-quick-wrap')?.contains(e.target)) qm.classList.remove('open');
});
function cpSearch(q){
  const sug = document.getElementById('v-cp-suggest');
  if(!sug) return;
  const parts = q.split(',').map(s=>s.trim());
  const last = parts[parts.length-1];
  if(!last || last.length < 2){ sug.style.display='none'; return; }
  const matches = FR_VILLES.filter(v => v.cps.some(cp => cp.startsWith(last))).slice(0, 8);
  if(!matches.length){ sug.style.display='none'; return; }
  sug.innerHTML = '<span style="font-size:11.5px;color:var(--grey-soft);display:block;margin-bottom:5px">Communes correspondantes :</span>'
    + matches.map(v => `<button type="button" class="btn btn-grey" style="margin:2px 2px 2px 0;padding:4px 10px;font-size:12px;border-radius:100px" onclick='addCpsFromVille(${JSON.stringify(JSON.stringify(v.cps))})'>${escHtml(v.nom)} (${v.cps.join(', ')})</button>`).join('');
  sug.style.display='block';
}
function addCpsFromVille(jsonStr){
  const cps = JSON.parse(jsonStr);
  const input = document.getElementById('v-cp');
  if(!input) return;
  const existing = parsePostalCodesInput(input.value);
  const merged = [...new Set([...existing, ...cps])];
  input.value = merged.join(', ');
  const sug = document.getElementById('v-cp-suggest');
  if(sug) sug.style.display='none';
}
// Le barème payé au transporteur par mission (remplace l'ancien taux fixé par
// transporteur, désormais sans effet — voir api/_lib/bareme.js) : éditable
// ici par ville, null = valeur par défaut du barème Loc'Air.
const BAREME_DEFAULTS = { tarif_livraison_autonome: 30, tarif_livraison_technicien: 40, tarif_recuperation: 30, tarif_changement: 40 };
const BAREME_FIELDS = [
  ['tarif_livraison_autonome_cents',   'tarif_livraison_autonome',   'Livraison autonome'],
  ['tarif_livraison_technicien_cents', 'tarif_livraison_technicien', 'Livraison + installation'],
  ['tarif_recuperation_cents',         'tarif_recuperation',         'Récupération'],
  ['tarif_changement_cents',           'tarif_changement',           'Remplacement'],
];
function baremeSummaryHtml(c){
  return BAREME_FIELDS.map(([col, key, label]) => {
    const euros = c[col] != null ? (c[col]/100) : BAREME_DEFAULTS[key];
    return `${label} ${euros}€`;
  }).join(' · ');
}
function editVilleBareme(id){
  const c = VILLES_CACHE.find(x => x.id === id);
  if(!c) return;
  closeModal();
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'modal-overlay-el';
  overlay.innerHTML = `
    <div class="modal-box" style="max-width:380px">
      <h2 style="margin-bottom:6px">💶 Barème — ${escHtml(c.name)}</h2>
      <p class="sub" style="margin-bottom:16px">Montant payé au transporteur par mission terminée. Laisser vide = valeur par défaut Loc'Air.</p>
      ${BAREME_FIELDS.map(([col, key, label]) => `
        <label for="bar-${key}">${label} (€)</label>
        <input type="text" inputmode="decimal" id="bar-${key}" placeholder="${BAREME_DEFAULTS[key]}" value="${c[col]!=null ? (c[col]/100) : ''}"/>
      `).join('')}
      <div class="modal-actions" style="margin-top:14px">
        <button class="btn btn-grey">Annuler</button>
        <button class="btn btn-blue">Enregistrer</button>
      </div>
      <div class="err" id="bareme-err"></div>
    </div>`;
  document.body.appendChild(overlay);
  const [cancelBtn, okBtn] = overlay.querySelectorAll('.modal-actions .btn');
  cancelBtn.onclick = closeModal;
  okBtn.onclick = async () => {
    const body = { action:'update', id, city_id:'all' };
    BAREME_FIELDS.forEach(([, key]) => { body[key] = document.getElementById(`bar-${key}`).value.trim(); });
    okBtn.disabled = true;
    try{
      const r = await fetch(API('admin-cities'), {method:'POST', headers:authHeaders(), body:JSON.stringify(body)});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      closeModal();
      loadVilles();
      showToast('Barème mis à jour', 'success');
    }catch(e){
      okBtn.disabled = false;
      const errEl = document.getElementById('bareme-err');
      if(errEl){ errEl.textContent = e.message; errEl.style.display='block'; }
    }
  };
}
async function addVille(){
  const name = document.getElementById('v-nom').value.trim();
  const dep = document.getElementById('v-dep').value.trim();
  const country_code = document.getElementById('v-pays')?.value || 'FR';
  const postal_codes = parsePostalCodesInput(document.getElementById('v-cp').value);
  const errEl = document.getElementById('ville-err');
  errEl.style.display='none';
  if(!name){ errEl.textContent='Nom requis'; errEl.style.display='block'; return; }
  try{
    const r = await fetch(API('admin-cities'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'create', name, dep, country_code, postal_codes, city_id:'all'})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    loadVilles();
    loadCitySwitcher();
    showToast('Ville créée', 'success');
  }catch(e){
    errEl.textContent = e.message; errEl.style.display='block';
  }
}
// Changer le pays d'une ville déjà créée (rare — surtout utile pour
// corriger une erreur de saisie) : simple sélecteur en modale plutôt qu'un
// promptAction texte libre, pour ne jamais taper un code pays à la main.
function editVillePays(id, current){
  closeModal();
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'modal-overlay-el';
  const options = Object.entries(COUNTRY_META).map(([code, m]) => `<option value="${code}" ${code===current?'selected':''}>${m.flag} ${escHtml(m.name)}</option>`).join('');
  overlay.innerHTML = `
    <div class="modal-box" style="max-width:340px">
      <h2 style="margin-bottom:14px">Pays de cette ville</h2>
      <select id="pays-edit-select">${options}</select>
      <div class="modal-actions" style="margin-top:16px">
        <button class="btn btn-grey">Annuler</button>
        <button class="btn btn-blue">Enregistrer</button>
      </div>
      <div class="err" id="pays-edit-err"></div>
    </div>`;
  document.body.appendChild(overlay);
  overlay.addEventListener('click', e => { if(e.target===overlay) closeModal(); });
  const [cancelBtn, okBtn] = overlay.querySelectorAll('.modal-actions .btn');
  cancelBtn.onclick = closeModal;
  okBtn.onclick = async () => {
    const country_code = document.getElementById('pays-edit-select').value;
    okBtn.disabled = true;
    try{
      const r = await fetch(API('admin-cities'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'update', id, country_code, city_id:'all'})});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      closeModal();
      loadVilles();
      loadCitySwitcher();
      showToast('Pays mis à jour', 'success');
    }catch(e){
      document.getElementById('pays-edit-err').textContent = e.message;
      okBtn.disabled = false;
    }
  };
}
function editVillePostaux(id, current){
  promptAction({title:'Codes postaux couverts', label:'Séparés par une virgule', value:current, placeholder:'06400, 06110'}, async (value) => {
    try{
      const r = await fetch(API('admin-cities'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'update', id, postal_codes:parsePostalCodesInput(value), city_id:'all'})});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      loadVilles();
      showToast('Codes postaux mis à jour', 'success');
    }catch(e){ showToast(`Non enregistré : ${e.message}`, 'error'); }
  });
}
// Adresse du dépôt matériel (box) de la ville — sert de point de départ au
// calcul de tournée du transporteur quand il choisit "Je pars du box" en
// début de journée (voir transporteur/index.html, écran de démarrage).
// Géocodée côté serveur à l'enregistrement (api/admin-cities.js).
function editVilleDepot(id, current){
  promptAction({title:'Adresse du box (dépôt matériel)', label:'Adresse complète', value:current, placeholder:'48 bd René Cassin, 06200 Nice'}, async (value) => {
    try{
      const r = await fetch(API('admin-cities'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'update', id, depot_adresse:value, city_id:'all'})});
      const d = await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur');
      loadVilles();
      showToast('Adresse du box mise à jour', 'success');
    }catch(e){ showToast(`Non enregistré : ${e.message}`, 'error'); }
  });
}
async function setVilleSoldOutMode(id, mode){
  try{
    const r = await fetch(API('admin-cities'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'update', id, sold_out_mode:mode, city_id:'all'})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    loadVilles();
    showToast(mode==='manuel' ? '🖐️ Mode manuel activé — c\'est toi qui décides désormais' : '⚙️ Mode automatique réactivé', 'success');
  }catch(e){ showToast(e.message, 'error'); }
}
async function toggleVilleSoldOut(id, sold_out){
  try{
    const r = await fetch(API('admin-cities'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'update', id, sold_out, city_id:'all'})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    loadVilles();
    showToast(sold_out ? '🔒 Ville passée en mode complet' : '🔓 Ville rouverte aux réservations', sold_out ? 'error' : 'success');
  }catch(e){ showToast(e.message, 'error'); }
}
async function toggleVilleActif(id, actif){
  try{
    const r = await fetch(API('admin-cities'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'update', id, actif, city_id:'all'})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    loadVilles();
    loadCitySwitcher();
  }catch(e){ showToast(e.message, 'error'); }
}
// ── Suivi en direct (carte gratuite OpenStreetMap) ───────────────────────────
// Trajet affiché en ligne droite (pas d'itinéraire routier) et ETA estimé à
// vitesse moyenne — pas de clé API, pas de coût. Voir supabase/README.md pour
// upgrade éventuel vers un vrai itinéraire (Google/Mapbox) plus tard.
let LIVE_MAP = null, LIVE_MARKER = null, LIVE_DEST_MARKER = null, LIVE_LINE = null, LIVE_POLL = null, LIVE_DEST_COORDS = null;

function haversineKm(lat1, lng1, lat2, lng2){
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLng = (lng2 - lng1) * Math.PI / 180;
  const a = Math.sin(dLat/2)**2 + Math.cos(lat1*Math.PI/180)*Math.cos(lat2*Math.PI/180)*Math.sin(dLng/2)**2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
}

async function geocodeAddress(address){
  try{
    const q = encodeURIComponent(address);
    const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=fr&q=${q}`);
    const d = await r.json();
    if(d && d[0]) return {lat: parseFloat(d[0].lat), lng: parseFloat(d[0].lon)};
  }catch(e){}
  return null;
}

async function openLiveMap(transporteurId, transporteurNom, adresse){
  // Ferme toute carte déjà ouverte avant d'en ouvrir une nouvelle — sinon le
  // setInterval et l'instance Leaflet de l'ouverture précédente restaient en
  // vie en arrière-plan, et s'accumulaient à chaque réouverture.
  closeLiveMap();
  const overlay = document.createElement('div');
  overlay.className = 'map-overlay';
  overlay.id = 'map-overlay';
  const avgLiv = avgDureeSurPlaceForTransporteur(transporteurId, 'livraison');
  const avgRec = avgDureeSurPlaceForTransporteur(transporteurId, 'recuperation');
  const statsLines = [
    avgLiv ? `📦 Livraison : ${avgLiv.avg} min en moyenne sur place (${avgLiv.n} mission${avgLiv.n>1?'s':''})` : '',
    avgRec ? `🔄 Récupération : ${avgRec.avg} min en moyenne sur place (${avgRec.n} mission${avgRec.n>1?'s':''})` : '',
  ].filter(Boolean);
  overlay.innerHTML = `
    <div class="map-modal">
      <div class="map-modal-head"><h2>${IC_LIVE} ${escHtml(transporteurNom)} en direct</h2><button onclick="closeLiveMap()">✕</button></div>
      ${statsLines.length?`<div class="map-stats">${statsLines.join('<br/>')}</div>`:''}
      <div id="live-map"></div>
      <div class="map-eta" id="map-eta">Chargement…</div>
    </div>`;
  document.body.appendChild(overlay);

  try { await chargerLeaflet(); } catch (e) { const eta = document.getElementById('map-eta'); if (eta) eta.textContent = 'Carte indisponible. Réessayez.'; return; }
  LIVE_DEST_COORDS = await geocodeAddress(adresse + ', France');

  setTimeout(() => {
    LIVE_MAP = L.map('live-map', {zoomControl:true, attributionControl:true});
    L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
      attribution: '&copy; OpenStreetMap &copy; CARTO',
      maxZoom: 19, subdomains:'abcd',
    }).addTo(LIVE_MAP);

    if(LIVE_DEST_COORDS){
      LIVE_DEST_MARKER = L.marker([LIVE_DEST_COORDS.lat, LIVE_DEST_COORDS.lng], {
        icon: L.divIcon({className:'', html:'<div class="map-pin-teardrop"><span>🏠</span></div>', iconSize:[32,32], iconAnchor:[16,32]}),
      }).addTo(LIVE_MAP);
    }

    refreshLivePosition(transporteurId);
    LIVE_POLL = setInterval(() => refreshLivePosition(transporteurId), 8000);
  }, 50);
}

async function refreshLivePosition(transporteurId){
  const etaEl = document.getElementById('map-eta');
  if(!etaEl) return; // la modale a été fermée entre-temps
  try{
    const r = await fetch(API('admin-livraisons'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'position', transporteur_id: transporteurId})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error || 'Position indisponible pour le moment');

    const point = [d.lat, d.lng];
    if(!LIVE_MARKER){
      LIVE_MARKER = L.marker(point, {
        icon: L.divIcon({className:'', html:'<div class="map-pin-live">🛵</div>', iconSize:[34,34], iconAnchor:[17,17]}),
      }).addTo(LIVE_MAP);
    } else {
      LIVE_MARKER.setLatLng(point);
    }

    const bounds = LIVE_DEST_COORDS ? L.latLngBounds([point, [LIVE_DEST_COORDS.lat, LIVE_DEST_COORDS.lng]]) : L.latLngBounds([point, point]);
    LIVE_MAP.fitBounds(bounds, {padding: [40,40], maxZoom: 16});

    if(LIVE_DEST_COORDS){
      if(LIVE_LINE) LIVE_MAP.removeLayer(LIVE_LINE);
      LIVE_LINE = L.polyline([point, [LIVE_DEST_COORDS.lat, LIVE_DEST_COORDS.lng]], {color:'#0E1726', weight:3, dashArray:'6,8'}).addTo(LIVE_MAP);
    }

    const ageSec = Math.round((Date.now() - new Date(d.position_at).getTime()) / 1000);
    const stale = ageSec > 90;
    let etaTxt = '';
    if(LIVE_DEST_COORDS){
      const km = haversineKm(point[0], point[1], LIVE_DEST_COORDS.lat, LIVE_DEST_COORDS.lng);
      const minutes = Math.max(1, Math.round(km / 22 * 60)); // ~22 km/h en ville — estimation, pas de trafic réel
      etaTxt = `<strong>~${minutes} min</strong> (${km.toFixed(1)} km, estimation)`;
    }
    etaEl.innerHTML = `<span class="${stale?'map-stale':''}">${stale ? '⚠️ Signal perdu — dernière position il y a '+Math.round(ageSec/60)+' min' : 'Mis à jour il y a '+ageSec+'s'}</span><span>${etaTxt}</span>`;
  }catch(e){
    etaEl.innerHTML = `<span class="map-stale">⚠️ ${escHtml(e.message)}</span>`;
  }
}

function closeLiveMap(){
  if(LIVE_POLL) clearInterval(LIVE_POLL);
  LIVE_POLL = null;
  if(LIVE_MAP){ LIVE_MAP.remove(); LIVE_MAP = null; }
  LIVE_MARKER = null; LIVE_DEST_MARKER = null; LIVE_LINE = null; LIVE_DEST_COORDS = null;
  const o = document.getElementById('map-overlay');
  if(o) o.remove();
}

// ── Démarrage ─────────────────────────────────────────────────────────────────
(function init(){
  initAdminWebauthnLoginButton();
  if(TOKEN){
    document.getElementById('a-login').classList.add('hidden');
    document.getElementById('a-app').classList.remove('hidden');
    document.getElementById('a-logout-btn').classList.remove('hidden');
    document.getElementById('a-refresh-btn').classList.remove('hidden');
    document.getElementById('a-messages-btn').classList.remove('hidden');
    applyRoleVisibility();
    switchAdminTab('accueil');
    // Panneau Assistant permanent (plus un onglet, voir onAdminLoginSuccess)
    // — sans cet appel ici aussi, le panneau restait vide après un simple
    // rechargement de page avec une session déjà active (seule la vraie
    // connexion par mot de passe passait par onAdminLoginSuccess).
    renderAssistant();
    // Sans ça, les badges (missions non assignées, virements) et le bandeau
    // permanent ne se remettaient à jour qu'après une saisie de mot de passe —
    // donc jamais après un simple rechargement de page avec une session déjà
    // active (l'écran ne bouge plus jusqu'à une déconnexion/reconnexion).
    loadAlerts();
    loadCitySwitcher();
    setupAdminPush();
    clearAppBadge();
    if(!window._alertsInterval) window._alertsInterval = setInterval(loadAlerts, 45000);
    if(!window._autoRefreshInterval) window._autoRefreshInterval = setInterval(autoRefreshTick, 60*60*1000);
    maybeOfferAdminFaceId();
  }
})();

// ── Onglet Julie — messenger WhatsApp IA ──────────────────────────────────
let JULIE_CACHE = [];
let JULIE_OPEN  = null;

async function loadJulie(){
  const zone = document.getElementById('tab-julie');
  // Squelette messenger dès le premier chargement
  if(!JULIE_CACHE.length){
    zone.innerHTML = julieMsgrShell();
  }
  // Charger la liste
  try{
    const r = await fetch(API('admin-julie'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'list'})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    JULIE_CACHE = d.conversations || [];
    renderJulieList();
    // Si une conv était ouverte, la recharger
    if(JULIE_OPEN) openJulieConv(JULIE_OPEN);
  }catch(e){
    const sidebar = document.getElementById('julie-sidebar');
    if(sidebar) sidebar.innerHTML = '<p class="empty" style="padding:20px">Erreur de chargement.</p>';
  }
}

function julieTimeShort(iso){
  if(!iso) return '';
  const d   = new Date(iso);
  const now = new Date();
  const diffH = (now - d) / 3600000;
  if(diffH < 24){
    return d.toLocaleTimeString('fr-FR', {hour:'2-digit', minute:'2-digit'});
  }
  if(diffH < 48) return 'hier';
  return d.toLocaleDateString('fr-FR', {day:'2-digit', month:'2-digit'});
}

function julieFormatPhone(phone){
  if(!phone) return phone;
  if(phone.startsWith('sms:')) return 'SMS ' + phone.slice(4);
  const p = phone.replace(/\D/g,'');
  if(p.startsWith('33') && p.length === 11)
    return '+33 ' + p.slice(2).replace(/(.{1})(.{2})(.{2})(.{2})(.{2})/, '$1 $2 $3 $4 $5');
  return '+' + p;
}

function julieAvatar(phone){
  // Lettre d'avatar à partir du numéro
  const p = (phone||'').replace(/\D/g,'');
  const letter = p ? p.slice(-2,-1) || '?' : '?';
  // Couleur déterministe selon le numéro
  const colors = ['#1A5EDB','#2563eb','#7c3aed','#db2777','#d97706','#0891b2'];
  const idx    = parseInt(p.slice(-1)||'0') % colors.length;
  return `<div style="width:46px;height:46px;border-radius:50%;background:${colors[idx]};color:#fff;font-size:17px;font-weight:700;display:flex;align-items:center;justify-content:center;flex-shrink:0">${letter}</div>`;
}

function julieMsgrShell(){
  return `<div id="julie-msgr" style="display:flex;height:calc(100vh - 64px - 48px);min-height:400px;overflow:hidden">
    <!-- Sidebar liste -->
    <div id="julie-sidebar" style="width:320px;min-width:220px;border-right:1px solid var(--rule);display:flex;flex-direction:column;flex-shrink:0;overflow:hidden">
      <div style="padding:16px 16px 12px;border-bottom:1px solid var(--rule);flex-shrink:0">
        <div style="font-weight:800;font-size:16px;margin-bottom:2px">💬 Julie</div>
        <div style="font-size:12px;color:var(--grey-soft)">Agent WhatsApp IA</div>
      </div>
      <div id="julie-list" style="flex:1;overflow-y:auto">${loading()}</div>
    </div>
    <!-- Zone chat -->
    <div id="julie-chat" style="flex:1;display:flex;flex-direction:column;overflow:hidden">
      <div id="julie-empty-state" style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;color:var(--grey-soft);gap:12px;padding:32px">
        <div style="font-size:48px">💬</div>
        <div style="font-weight:600;font-size:15px">Sélectionne une conversation</div>
        <div style="font-size:13px;text-align:center;max-width:240px">Clique sur un contact à gauche pour voir l'échange complet avec Julie</div>
      </div>
      <div id="julie-chat-inner" class="hidden" style="flex:1;display:flex;flex-direction:column;overflow:hidden">
        <!-- Header conversation -->
        <div id="julie-chat-head" style="padding:12px 20px;border-bottom:1px solid var(--rule);display:flex;align-items:center;gap:12px;flex-shrink:0;background:var(--white)">
          <div id="julie-head-avatar"></div>
          <div style="flex:1;min-width:0">
            <div id="julie-head-name" style="font-weight:700;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"></div>
            <div id="julie-head-sub" style="font-size:12px;color:var(--grey-soft)"></div>
          </div>
          <div style="display:flex;gap:6px;flex-shrink:0">
            <button id="julie-opt-btn" onclick="julieToggleOpt()" style="font-size:12px;font-weight:600;padding:5px 12px;border-radius:20px;border:1.5px solid;background:none;cursor:pointer;white-space:nowrap"></button>
            <button onclick="julieClearConv()" title="Effacer l'historique" style="width:32px;height:32px;border-radius:50%;border:1.5px solid var(--rule);background:none;cursor:pointer;display:flex;align-items:center;justify-content:center;color:var(--grey-soft)" >${IC_TRASH}</button>
          </div>
        </div>
        <!-- Bulles -->
        <div id="julie-msgs" style="flex:1;overflow-y:auto;padding:20px 24px;display:flex;flex-direction:column;gap:6px;background:#f0f2f5"></div>
      </div>
    </div>
  </div>`;
}

function renderJulieList(){
  const el   = document.getElementById('julie-list');
  if(!el) return;
  const list = JULIE_CACHE;
  if(!list.length){
    el.innerHTML = '<p class="empty" style="padding:20px;font-size:13px">Aucune conversation pour l\'instant.</p>';
    return;
  }
  el.innerHTML = list.map(c => {
    const isActive  = c.phone === JULIE_OPEN;
    const isOptOut  = c.opted_out;
    const lastIsBot = c.last_role === 'assistant';
    return `<div onclick="openJulieConv('${c.phone}')" style="display:flex;align-items:center;gap:12px;padding:12px 16px;cursor:pointer;border-bottom:1px solid var(--rule);background:${isActive?'var(--blue-lt)':'transparent'};transition:background .15s" onmouseover="if('${c.phone}'!==JULIE_OPEN)this.style.background='var(--bg)'" onmouseout="this.style.background='${isActive?'var(--blue-lt)':'transparent'}'">
      ${julieAvatar(c.phone)}
      <div style="flex:1;min-width:0">
        <div style="display:flex;justify-content:space-between;align-items:baseline;gap:6px">
          <span style="font-weight:600;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:${isActive?'var(--blue)':'var(--black)'}">${julieFormatPhone(c.phone)}</span>
          <span style="font-size:11px;color:var(--grey-soft);flex-shrink:0">${julieTimeShort(c.updated_at)}</span>
        </div>
        <div style="font-size:12px;color:var(--grey-soft);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:2px">${lastIsBot?'Julie : ':''} ${escHtml(c.last_msg||'…')}</div>
        ${isOptOut?'<span style="font-size:10px;font-weight:700;background:var(--red-bg);color:var(--red);padding:1px 6px;border-radius:10px">STOP</span>':''}
      </div>
    </div>`;
  }).join('');
}

async function openJulieConv(phone){
  JULIE_OPEN = phone;
  renderJulieList(); // surligner la ligne active

  const empty  = document.getElementById('julie-empty-state');
  const inner  = document.getElementById('julie-chat-inner');
  const msgs   = document.getElementById('julie-msgs');
  const name   = document.getElementById('julie-head-name');
  const sub    = document.getElementById('julie-head-sub');
  const avatar = document.getElementById('julie-head-avatar');
  const optBtn = document.getElementById('julie-opt-btn');

  if(empty)  empty.classList.add('hidden');
  if(inner){ inner.classList.remove('hidden'); inner.style.display='flex'; }

  name.textContent   = julieFormatPhone(phone);
  avatar.innerHTML   = julieAvatar(phone);
  msgs.innerHTML     = loading();

  const r = await fetch(API('admin-julie'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'get', phone})});
  const d = await r.json();

  const isOptOut = !!d.opted_out;
  const conv     = JULIE_CACHE.find(c => c.phone === phone) || {};
  sub.textContent = `${conv.nb_messages||0} messages · ${isOptOut?'Bloqué':'Actif'}`;
  optBtn.textContent     = isOptOut ? '✓ Réactiver' : '🚫 Bloquer';
  optBtn.style.color     = isOptOut ? 'var(--green)' : 'var(--red)';
  optBtn.style.borderColor = isOptOut ? 'var(--green)' : 'var(--red-bg)';

  const messages = d.messages || [];
  if(!messages.length){
    msgs.innerHTML = '<div style="text-align:center;color:var(--grey-soft);font-size:13px;padding:24px">Aucun message dans cet historique.</div>';
    return;
  }

  msgs.innerHTML = messages.map((m, i) => {
    const isBot    = m.role === 'assistant';
    const prevRole = i > 0 ? messages[i-1].role : null;
    const showName = prevRole !== m.role; // afficher le nom si changement de locuteur
    return `<div style="display:flex;flex-direction:column;align-items:${isBot?'flex-start':'flex-end'};gap:2px;margin-top:${showName?'10px':'2px'}">
      ${showName ? `<div style="font-size:11px;font-weight:600;color:var(--grey-soft);padding:0 14px">${isBot?'Julie 🤖':'Client 👤'}</div>` : ''}
      <div style="max-width:72%;background:${isBot?'#fff':'#dcf8c6'};padding:9px 14px;border-radius:${isBot?'3px 18px 18px 18px':'18px 3px 18px 18px'};font-size:13.5px;line-height:1.55;white-space:pre-wrap;word-break:break-word;box-shadow:0 1px 2px rgba(0,0,0,.08)">${escHtml(m.content)}</div>
    </div>`;
  }).join('');
  msgs.scrollTop = msgs.scrollHeight;
}

async function julieToggleOpt(){
  if(!JULIE_OPEN) return;
  const conv   = JULIE_CACHE.find(c => c.phone === JULIE_OPEN);
  const action = conv?.opted_out ? 'opt_in' : 'opt_out';
  await fetch(API('admin-julie'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action, phone:JULIE_OPEN})});
  await loadJulie();
}

async function julieClearConv(){
  if(!JULIE_OPEN) return;
  if(!confirm('Effacer tout l\'historique de cette conversation ?')) return;
  await fetch(API('admin-julie'), {method:'POST', headers:authHeaders(), body:JSON.stringify({action:'clear', phone:JULIE_OPEN})});
  JULIE_OPEN = null;
  await loadJulie();
}

// ── CLIENTS VITRES (23/12/2026) ───────────────────────────────────────────────
// Nettoyage de vitres de villa. Deux gestes : « Signé » (les passages se placent
// tout seuls) et « Passage fait ». Les SMS partent du serveur (api/_lib/vitres.js).
let VT = null;
const VT_FORFAIT = {annee:'Toute l’année', une:'Une fois', devis:'Sur devis'};
async function vtAppel(corps){
  const r = await fetch(API('admin-vitres'), {method:'POST', headers:authHeaders(), body:JSON.stringify(corps)});
  const d = await r.json().catch(() => ({}));
  if(!r.ok) throw new Error(d.error || 'Ça n’a pas marché. Réessaie.');
  return d;
}
async function loadVitres(silent){
  const zone = document.getElementById('tab-vitres');
  if(!silent) zone.innerHTML = loading();
  try{ VT = await vtAppel({action:'liste'}); renderVitres(); }
  catch(e){ if(!silent) zone.innerHTML = `<p class="empty">Erreur de chargement. ${escHtml(e.message)}</p>`; }
}
// Une action, puis la liste se met à jour.
async function vtFaire(corps, message){
  try{ const d = await vtAppel(corps); mcFermer(); showToast(typeof message === 'function' ? message(d) : message, 'success'); await loadVitres(true); loadAlerts(); }
  catch(e){ showToast(e.message, 'error'); }
}
const vtJour = (iso) => { const t = new Date(iso + 'T12:00:00').toLocaleDateString('fr-FR', {weekday:'long', day:'numeric', month:'long'}); return t.charAt(0).toUpperCase() + t.slice(1); };
const vtClient = (id) => VT.clients.find(c => c.id === id);
const vtTel = (c) => `<a class="cl" href="tel:${escAttr(String(c.tel).replace(/[^\d+]/g,''))}">Appeler</a>`;
const vtLien = (texte, action, gris) => `<button type="button" class="pf-lien"${gris ? ' style="color:#4B5873"' : ''} onclick="${action}">${texte}</button>`;
function vtCarteDemande(c){
  const absent = c.sans_reponse_at ? `Pas de réponse le ${new Date(c.sans_reponse_at).toLocaleDateString('fr-FR', {day:'numeric', month:'long'})}${c.sms_relance_at ? ' · SMS envoyé' : ''}` : '';
  return `<div class="mc-carte">
    ${absent ? `<p class="h" style="color:#4B5873">${absent}</p>` : ''}
    <p class="t">${escHtml(c.nom)}</p>
    <p class="s">${[c.ville, VT_FORFAIT[c.forfait], /^(Site|Ajouté)/.test(c.source||'') ? '' : c.source].filter(Boolean).map(escHtml).join(' · ')}</p>
    <div class="mc-btns">${vtTel(c)}<button type="button" class="bl" onclick="vtSigner(${c.id})">Signé</button></div>
    <div class="pf-liens" style="margin:14px 4px 0">
      ${vtLien('Pas de réponse', `vtFaire({action:'sans_reponse',id:${c.id}},'Noté')`)}${vtLien('Pas intéressé', `vtArreter(${c.id})`, true)}</div></div>`;
}
function vtCarteSigne(c){
  const auj = todayParisStr(), p = c.prochain, echu = p && p.date_prevue <= auj;
  // Le numéro du passage dans l'année en cours (4 par an), même après plusieurs années.
  const faits = c.passages.filter(x => x.statut === 'fait').length, serie = c.forfait === 'annee' ? `passage ${faits % 4 + 1} sur 4` : '';
  const quand = p ? `${p.date_prevue === auj ? 'Aujourd’hui' : vtJour(p.date_prevue)} · ${p.heure}h` : 'Plus de passage prévu';
  const bouger = p ? `vtDeplacer(${p.id},${c.id})` : '';
  const bouton = !p ? `<button type="button" class="bl" onclick="vtSigner(${c.id})">Replacer</button>`
    : echu ? `<button type="button" class="bl" onclick="vtFait(${p.id},${c.id})">Passage fait</button>`
    : `<button type="button" class="cl" onclick="${bouger}">Déplacer</button>`;
  return `<div class="mc-carte">
    <p class="h"${p && p.date_prevue < auj ? ' style="color:#D92D20"' : ''}>${quand}</p>
    <p class="t">${escHtml(c.nom)}</p>
    <p class="s">${[c.adresse || c.ville, c.prix ? c.prix + ' €' : '', p ? serie : '', c.stop_sms ? 'sans SMS' : ''].filter(Boolean).map(escHtml).join(' · ')}</p>
    <div class="mc-btns">${vtTel(c)}${bouton}</div>
    <div class="pf-liens" style="margin:14px 4px 0">
      ${echu ? vtLien('Déplacer', bouger) : vtLien(c.stop_sms ? 'Remettre les SMS' : 'Plus de SMS', `vtFaire({action:'stop_sms',id:${c.id},stop:${!c.stop_sms}},'Noté')`)}${vtLien('Arrêter', `vtArreter(${c.id})`, true)}</div></div>`;
}
function renderVitres(){
  const zone = document.getElementById('tab-vitres'); if(!zone || !VT) return;
  const signes = VT.clients.filter(c => c.statut === 'signe').map(c => ({...c, prochain: c.passages.find(p => p.statut === 'prevu')}));
  const bloc = (titre, liste, carte) => liste.length ? `<p class="ck-titre" style="margin-top:22px">${titre}</p>${liste.map(carte).join('')}` : '';
  const s = (n) => n > 1 ? 's' : '';
  zone.innerHTML = `<div style="max-width:560px;margin:0 auto">
    <div class="pr-tete"><div><h2>Clients vitres</h2>
      <p>${VT.demandes_30j} demande${s(VT.demandes_30j)} en 30 jours · ${signes.length} client${s(signes.length)} signé${s(signes.length)}</p></div>
      <button type="button" class="ck-btn cl" style="align-self:center" onclick="vtAjouter()">+ Ajouter</button></div>
    ${VT.sms_actifs ? '' : `<div class="mc-carte"><p class="t" style="font-size:20px">Les SMS sont éteints</p><p class="s">Lis les 4 messages, puis allume.</p>
      <div class="mc-btns"><button type="button" class="bl" onclick="vtMessages()">Voir les 4 messages</button></div></div>`}
    ${bloc('À rappeler', VT.clients.filter(c => c.statut === 'demande'), vtCarteDemande)}
    ${bloc('Passages', signes.filter(c => c.prochain).sort((a, b) => a.prochain.date_prevue.localeCompare(b.prochain.date_prevue) || a.prochain.heure - b.prochain.heure), vtCarteSigne)}
    ${bloc('À replacer', signes.filter(c => !c.prochain), vtCarteSigne)}
    ${VT.clients.length ? '' : '<p class="empty">Aucune demande pour l’instant.<br>Elles arrivent ici toutes seules.</p>'}
    ${VT.sms_actifs ? '<button type="button" class="mc-mode" onclick="vtMessages()">SMS automatiques allumés · voir</button>' : ''}
  </div>`;
}
function vtFeuille(html){
  mcFermer();
  const el = document.createElement('div');
  el.id = 'mc-feuille'; el.className = 'mc-feuille';
  el.innerHTML = `<div class="mc-feuille-in pf"><button type="button" class="mc-retour" onclick="mcFermer()">← Retour</button>${html}</div>`;
  document.body.appendChild(el); document.body.style.overflow = 'hidden';
}
const vtVal = (id) => document.getElementById(id).value.trim();
const vtHeures = (h) => Array.from({length:12}, (_, i) => i + 8).map(x => `<option value="${x}"${x === h ? ' selected' : ''}>${x}h</option>`).join('');
// Un seul envoi par toucher : le bouton se bloque pendant la réponse.
async function vtValider(btn, corps, message){ btn.disabled = true; await vtFaire(corps, message); btn.disabled = false; }
function vtAjouter(){
  vtFeuille(`<h3>Nouveau client</h3>
    <label>Nom<input id="vt-nom" autocomplete="off"></label>
    <label>Téléphone<input id="vt-tel" type="tel" inputmode="tel" autocomplete="off"></label>
    <label>Ville<input id="vt-ville" autocomplete="off"></label>
    <button type="button" class="mc-nouv" onclick="vtValider(this,{action:'ajouter',nom:vtVal('vt-nom'),tel:vtVal('vt-tel'),ville:vtVal('vt-ville')},'Client ajouté')">Ajouter</button>`);
}
function vtSigner(id){
  const c = vtClient(id), f = c.forfait === 'une' ? 'une' : 'annee';
  vtFeuille(`<h3>${escHtml(c.nom)}</h3>
    <div class="pf-choix" id="vt-forfait" data-f="${f}">
      <button type="button" class="${f === 'annee' ? 'on' : ''}" onclick="vtForfait('annee',this)" style="font-size:16px">4 fois par an</button>
      <button type="button" class="${f === 'une' ? 'on' : ''}" onclick="vtForfait('une',this)" style="font-size:16px">Une fois</button></div>
    <label>Prix du passage (€)<input id="vt-prix" type="number" inputmode="numeric" min="1" value="${c.prix || (c.forfait === 'devis' ? '' : VT.prix[f])}"></label>
    <label>Adresse<input id="vt-adr" value="${escAttr(c.adresse || '')}" autocomplete="off"></label>
    <label>1er passage<input id="vt-date" type="date" min="${todayParisStr()}"></label>
    <label>Heure<select id="vt-heure">${vtHeures(10)}</select></label>
    <button type="button" class="mc-nouv" onclick="vtEnvoyerSigne(this,${id})">Signé</button>`);
}
function vtEnvoyerSigne(btn, id){
  return vtValider(btn, {action:'signer', id, forfait:document.getElementById('vt-forfait').dataset.f, prix:Number(vtVal('vt-prix')), adresse:vtVal('vt-adr'), date:vtVal('vt-date'), heure:Number(vtVal('vt-heure'))},
    d => d.dates.length > 1 ? 'Signé. Les 4 passages sont placés.' : 'Signé. Le passage est placé.');
}
function vtForfait(f, btn){
  const z = document.getElementById('vt-forfait'), prix = document.getElementById('vt-prix');
  if(Number(prix.value) === VT.prix[z.dataset.f]) prix.value = VT.prix[f]; // un prix tapé à la main reste
  z.dataset.f = f; z.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === btn));
}
function vtDeplacer(pid, cid){
  const c = vtClient(cid), p = c.passages.find(x => x.id === pid);
  vtFeuille(`<h3>Déplacer</h3>
    <p style="margin:-8px 0 18px;color:#4B5873">${escHtml(c.nom)}</p>
    <label>Date<input id="vt-date" type="date" min="${todayParisStr()}" value="${p.date_prevue}"></label>
    <label>Heure<select id="vt-heure">${vtHeures(p.heure)}</select></label>
    <button type="button" class="mc-nouv" onclick="vtValider(this,{action:'deplacer',id:${pid},date:vtVal('vt-date'),heure:Number(vtVal('vt-heure'))},'Passage déplacé')">Déplacer</button>`);
}
function vtFait(pid, cid){
  confirmAction(`Vitres faites chez ${vtClient(cid).nom} ?`, () => vtFaire({action:'fait', id:pid}, d => d.sms ? 'Passage noté. La demande d’avis est partie.' : 'Passage noté.'), {yesLabel:'Passage fait'});
}
function vtArreter(id){
  const c = vtClient(id);
  confirmAction(c.statut === 'signe' ? `Arrêter avec ${c.nom} ? Ses prochains passages sont annulés.` : `${c.nom} n’est pas intéressé ?`, () => vtFaire({action:'perdu', id}, 'Noté'), {danger:true, yesLabel:'Oui'});
}
function vtMessages(){
  vtFeuille(`<h3>Les 4 SMS</h3>
    ${VT.messages.map(m => `<div class="mc-carte"><p class="h">${escHtml(m.quand)}</p><p class="s" style="font-size:16px;line-height:1.45;color:#0E1726;overflow-wrap:anywhere">${escHtml(m.texte)}</p></div>`).join('')}
    ${VT.gerant ? `<button type="button" class="mc-nouv mc-qr" style="margin-top:18px" onclick="vtEssai(this)">Les recevoir sur mon téléphone</button>
      ${VT.sms_actifs ? `<button type="button" class="mc-mode" style="color:#D92D20" onclick="vtFaire({action:'interrupteur',actif:false},'SMS éteints')">Éteindre les SMS</button>`
        : `<button type="button" class="mc-nouv" style="margin-top:10px" onclick="vtValider(this,{action:'interrupteur',actif:true},'SMS allumés')">Allumer les SMS</button>`}` : ''}`);
}
async function vtEssai(btn){
  btn.disabled = true;
  try{ await vtAppel({action:'essai'}); showToast('4 SMS envoyés sur ton téléphone', 'success'); }
  catch(e){ showToast(e.message, 'error'); }
  btn.disabled = false;
}
