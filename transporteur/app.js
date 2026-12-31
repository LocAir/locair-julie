const API = (path) => '/api/' + path;
// Même numéro que le contact public du site (index.html) — c'est la seule
// ligne de la petite structure, déjà celle par laquelle les transporteurs
// joignent Aly en pratique (aucun autre canal n'existait dans l'app jusqu'ici :
// "Contacte Aly" en pause ou "signaler un problème" ne menaient nulle part
// pour une question générale hors mission).
// Ce numéro est aussi écrit en dur dans ~10 autres fichiers (reserver.html,
// client/index.html, api/_lib/reservations.js…) : changer de numéro, ou
// ouvrir une 2e ville avec un autre contact, demande de modifier chaque
// fichier à la main. Le régler proprement demanderait un réglage dédié
// (ex. colonne sur cities) plutôt qu'un simple remplacement de texte dans des
// e-mails/SMS clients déjà en production — à faire dans une tâche à part.
const ADMIN_CONTACT_TEL = '0663798756';
// localStorage plutôt que sessionStorage : le jeton ne périme jamais côté
// serveur tant que le PIN ne change pas, donc pas de raison de redemander le
// code à chaque fermeture de l'app.
let STATE = {
  token: localStorage.getItem('t_token') || '',
  transporteurId: localStorage.getItem('t_id') ? parseInt(localStorage.getItem('t_id')) : null,
  transporteurNom: localStorage.getItem('t_nom') || '',
  missions: [],
  en_pause: false,
  currentMission: null,
  pendingUpload: null, // {livraisonId, kind}
  lastFailedUpload: null, // {rawFile, kind, missionId} — voir retryFailedUpload()
  autoOpenChecked: false, // une seule fois par connexion, voir maybeAutoOpenMission()
  checklist: null, // état du jour, chargé avec les missions — voir checklistBlocksMission()
  returnToMission: null, // mission à rouvrir après validation checklist, voir goToChecklistFromMission()
  checklistPopupCallback: null, // callback à exécuter une fois la popup "avant de démarrer" validée, voir openChecklistPopup()
  detailArriveeSmsSentFor: null, // id de la mission dont le SMS "merci de descendre" a été envoyé (état "clignotant"), voir wizardStepBodyHtml()
  checklistItems: null, // {installation:[...], recuperation:[...]} — chargé une fois, voir fetchMissions()
  checklistItemsError: false, // le dernier chargement a échoué (réseau) — voir fetchChecklistItems()/wizardStepBodyHtml()
  notifications: [], // centre de notifications (Module 5, Partie 11), voir updateNotifBadge()
  wizardViewIdx: null, // étape du parcours affichée si différente de l'étape réelle — voir goToPreviousWizardStep()/missionWizardHtml()
  activiteMissionsCache: [], // dernière liste "terminées" reçue, voir switchMissionsFiltre()
  missionsFiltre: 'terminees', // filtre courant de l'onglet "Mes missions"
  // Tournée du jour (plus proche en voiture, api/transporteur-route.js) —
  // calculée une fois au choix du point de départ (voir startTournee()),
  // puis recalculée localement à chaque étape franchie (voir advanceTournee())
  // à partir de la matrice de distances déjà reçue, sans nouvel appel réseau.
  tourneeOrder: [],        // [missionId, ...] restant à traiter, dans l'ordre
  tourneeTotal: 0,         // nombre total de missions dans la tournée du jour
  tourneeMatrix: null,     // matrice de distances (mètres) entre tous les points
  tourneeMissionIndex: [], // tourneeMissionIndex[i-1] = id mission au point d'index i de la matrice (0 = départ)
  tourneeCurrentIdx: null, // index (dans tourneeMatrix) du point où se trouve le livreur "maintenant" — voir tourneeDistanceToMission()
  contratTexte: null,      // {missionId, ref, recap, articles} du contrat affiché à l'étape signature — voir fetchContratTexte()
  contratTexteError: false, // le dernier chargement a échoué (réseau), voir wizardStepBodyHtml()/fetchContratTexte()
  // Mode hors-ligne (Aly, 2026-09-14) — voir renderOfflineBanner()/fetchMissions()/flushOfflineQueue().
  isOffline: !navigator.onLine, // reflète l'évènement navigator online/offline, mis à jour en direct
  missionsStale: false,    // true si STATE.missions vient du cache local (dernier fetch en échec), pas du serveur
  missionsCacheSavedAt: null, // horodatage de ce cache local, affiché dans le bandeau hors-ligne
  qrConfirmed: {},         // missionId -> [numéros de climatiseur confirmés par scan QR] — voir qrStepDone()
  sortieConfirmed: {},     // missionId -> [numéros affectés par scan "sortie" libre] — voir sortieScanDone()
  scanMode: null,          // 'sortie' | 'rentree' — posé juste avant d'afficher l'étape de scan en cours, voir handleScanResult()
  chatMode: false,         // true quand le chatbot mission est actif (remplace l'écran détail pour les missions wizard)
};

function show(id){
  ['login-screen','documents-screen','dashboard-screen','checklist-screen','tournee-start-screen','missions-screen','activite-screen','calendrier-screen','detail-screen','chat-screen','map-screen'].forEach(s=>{
    const el = document.getElementById(s);
    const wasHidden = el.classList.contains('hidden');
    el.classList.toggle('hidden', s!==id);
    if(s===id && wasHidden){
      el.classList.remove('screen-fade');
      void el.offsetWidth; // relance l'animation même si la classe était déjà passée
      el.classList.add('screen-fade');
    }
  });
  // Bouton tuto accessible en permanence, sur toutes les pages sauf la
  // connexion — un seul point de bascule plutôt que de dupliquer un bouton
  // dans chacun des 8 écrans. Même principe pour le centre de notifications.
  document.getElementById('tuto-fab')?.classList.toggle('hidden', id==='login-screen');
  document.getElementById('notif-fab')?.classList.toggle('hidden', id==='login-screen');
  document.getElementById('message-fab')?.classList.toggle('hidden', id==='login-screen');
}

// Signal fiable de coupure réseau, indépendant de toute action (voir
// #offline-banner ci-dessus) — 'online'/'offline' se basent sur la
// connectivité système du téléphone, pas sur la joignabilité réelle de
// l'API, mais restent le seul repère disponible sans appel réseau
// supplémentaire, et couvrent le cas le plus fréquent sur le terrain (mode
// avion, tunnel, cave). Vérifié aussi une fois au chargement : un rechargement
// de page pendant une coupure ne déclenche ni 'online' ni 'offline' (déjà
// dans l'état constaté), donc rien à écouter pour l'avoir la 1re fois.
function updateOfflineBanner(){
  document.getElementById('offline-banner')?.classList.toggle('hidden', navigator.onLine);
  document.getElementById('login-offline-banner')?.classList.toggle('hidden', navigator.onLine);
}
window.addEventListener('online', updateOfflineBanner);
window.addEventListener('offline', updateOfflineBanner);
updateOfflineBanner();

// Retour depuis le détail d'une mission (bouton "← Retour") : contrairement
// à switchTab('missions'), ne refait pas d'appel réseau (STATE.missions est
// déjà à jour — doAction() la rafraîchit après chaque action) mais force
// quand même un renderMissions() immédiat, sans quoi l'écran réaffiche le
// HTML généré avant l'ouverture de la mission (potentiellement périmé, ex.
// une mission qui vient de passer "en_route" et n'apparaît plus au bon
// endroit tant qu'aucun rendu n'a eu lieu depuis).
function backToMissions(){
  show('missions-screen');
  renderMissions();
}
function switchTab(tab){
  if(tab==='checklist'){ show('checklist-screen'); loadChecklist(); }
  else if(tab==='activite'){ show('activite-screen'); loadActivite(); }
  else if(tab==='missions'){ show('missions-screen'); loadMissions(); }
  else if(tab==='calendrier'){ show('calendrier-screen'); loadCalendrier(); }
  else { show('dashboard-screen'); loadDashboard(); }
}

// Remplace les quelques alert() natifs qui traînaient encore (popup système
// hors charte, jamais utilisée ailleurs dans l'app) — même principe que les
// écrans "erreur" existants (.err), en flottant puisque ces cas n'ont pas
// toujours un bloc .err visible à l'écran au moment où ils se déclenchent.
function showTToast(msg){
  document.querySelectorAll('.t-toast').forEach(el => el.remove());
  const el = document.createElement('div');
  el.className = 't-toast';
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 4000);
}
function frDate(iso){
  if(!iso) return '—';
  const d = new Date(iso+'T00:00:00');
  if(isNaN(d)) return iso;
  return d.toLocaleDateString('fr-FR', {day:'numeric', month:'long', year:'numeric'});
}
// Date de la mission mise en évidence sur l'écran détail — avant, seul le
// créneau horaire (ex. "10h-12h") apparaissait sous le titre, jamais le
// jour : un livreur ouvrant la mission plusieurs jours à l'avance pouvait la
// lire comme "aujourd'hui" sans le remarquer (retour terrain, une
// récupération du 5 prise pour le jour même). "Aujourd'hui"/"Demain" reprend
// le repère déjà utilisé côté admin pour la même raison.
function missionDateBadgeText(iso){
  if(!iso) return '—';
  const todayStr = todayParisStr();
  const d = new Date(iso+'T00:00:00');
  if(isNaN(d)) return iso;
  const jourMois = d.toLocaleDateString('fr-FR', {day:'numeric', month:'long'});
  if(iso === todayStr) return `Aujourd'hui ${jourMois}`;
  if(iso === _isoAddDays(todayStr, 1)) return `Demain ${jourMois}`;
  const weekday = d.toLocaleDateString('fr-FR', {weekday:'long'});
  return `${weekday.charAt(0).toUpperCase()}${weekday.slice(1)} ${jourMois}`;
}
function escHtml(s){
  return String(s==null?'':s)
    .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}
// Date du jour en heure de Paris (pas UTC) — Intl.DateTimeFormat gère tout
// seul l'heure d'été/hiver. Sans ça, entre minuit et 1h-2h du matin heure de
// Paris, "aujourd'hui" calculé en UTC renvoyait encore la veille — ce qui
// pouvait faire refuser à tort une mission pourtant prévue "aujourd'hui".
function todayParisStr(){
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
// Un fetch qui échoue avant même d'obtenir une réponse (coupure réseau —
// "Failed to fetch", "Load failed", "NetworkError"...) ne doit jamais
// afficher son message technique brut à un livreur sur le terrain : illisible,
// et rien à en faire. On le distingue d'une vraie erreur métier renvoyée par
// le serveur (ex. "Mission déjà acceptée par quelqu'un d'autre") — celle-ci
// reste affichée telle quelle, c'est un message écrit exprès pour lui. Déjà
// le principe appliqué à sendForgotPin() (voir plus bas) ; centralisé ici
// pour couvrir aussi doAction() et les autres actions du parcours mission,
// jusqu'ici moins protégées que l'envoi de photo (putFileWithRetry) contre
// une coupure en zone de signal faible.
// Distingue un vrai échec réseau (fetch() lui-même a rejeté, avant même de
// recevoir une réponse) d'une erreur applicative (réponse reçue, serveur pas
// d'accord) — sert à la fois au message d'erreur générique ci-dessous et à
// la mise en file d'attente hors-ligne (queueOfflineSignature) : seule une
// vraie coupure réseau doit déclencher un repli hors-ligne, jamais une
// erreur métier (ex. "Démonstration requise avant la signature").
function isNetworkError(e){
  const raw = String((e && e.message) || '');
  return (e instanceof TypeError) || /failed to fetch|load failed|network ?error|network request failed/i.test(raw);
}
function friendlyErrorMessage(e){
  return isNetworkError(e) ? 'Pas de connexion — vérifie ton réseau et réessaie.' : (String((e && e.message) || '') || 'Erreur');
}

// Remplace l'ancien bloc "Prénom NOM · changer" par une salutation centrée
// ("Bonjour, Tom 👋") — le prénom suffit, pas besoin du nom de famille pour
// se reconnaître. Le bouton de déconnexion devient une icône dans la barre
// d'actions (logout-btn) plutôt qu'un lien texte "changer" à côté du nom.
function updateWhoBadge(){
  const greeting = document.getElementById('topbar-greeting');
  if(STATE.transporteurNom){
    const prenom = STATE.transporteurNom.trim().split(/\s+/)[0] || '';
    if(greeting){
      greeting.textContent = prenom ? `Bonjour, ${prenom}` : '';
      greeting.classList.toggle('hidden', !prenom);
    }
    document.getElementById('refresh-badge')?.classList.remove('hidden');
    document.getElementById('logout-btn')?.classList.remove('hidden');
  }
}

function logout(){
  localStorage.removeItem('t_token');
  localStorage.removeItem('t_id');
  localStorage.removeItem('t_nom');
  STATE = {token:'',transporteurId:null,transporteurNom:'',missions:[],en_pause:false,documentsOk:true,currentMission:null,pendingUpload:null,autoOpenChecked:false,
    tourneeOrder:[], tourneeTotal:0, tourneeMatrix:null, tourneeMissionIndex:[], tourneeCurrentIdx:null};
  stopPositionTracking();
  document.getElementById('topbar-greeting')?.classList.add('hidden');
  document.getElementById('refresh-badge')?.classList.add('hidden');
  document.getElementById('logout-btn')?.classList.add('hidden');
  show('login-screen');
}

// ── Position en direct (pendant une mission en cours) ────────────────────────
// Envoyée uniquement quand au moins une mission acceptée est démarrable
// aujourd'hui — accepter une mission plusieurs semaines à l'avance ne doit
// jamais déclencher le suivi GPS avant le jour réel du travail.
let _watchId = null;
let _lastPositionSentAt = 0;

function hasActiveTravelMission(){
  // Réutilise missionEstEnCours (défini plus bas, hissé par le hoisting des
  // déclarations de fonction) pour rester cohérent avec le badge/filtre
  // "En cours" — une mission en "problème" reste active, elle ne doit pas
  // couper le suivi de position en cours de route.
  const activeToday = STATE.missions.filter(missionEstEnCours);
  if(!activeToday.length) return false;
  // Une mission déjà entamée (client prévenu, preuve prise) garde le suivi
  // actif même si la checklist a depuis été "dé-validée" par erreur — seul
  // le tout premier départ de la journée attend la validation, même repère
  // que le verrou "démarrer" une mission (checklistBlocksMission).
  const alreadyStarted = activeToday.some(m => m.statut==='arrivee' || m.client_notifie || m.photo_installation_ok || m.photo_retour_ok || m.vidange_ok);
  if(alreadyStarted) return true;
  if(STATE.checklist && STATE.checklist.nb_missions > 0 && !STATE.checklist.validated) return false;
  return true;
}

function updatePositionTracking(){
  if(hasActiveTravelMission()) startPositionTracking();
  else stopPositionTracking();
}

function startPositionTracking(){
  // Afficher brièvement (4s) pour confirmer que le tracking est actif, puis retirer
  const _tb = document.getElementById('tracking-badge');
  if(_tb){ _tb.classList.remove('hidden'); setTimeout(()=>_tb.classList.add('hidden'), 4000); }
  if(_watchId !== null || !navigator.geolocation) return;
  _watchId = navigator.geolocation.watchPosition(onPositionUpdate, ()=>{ document.getElementById('tracking-badge')?.classList.add('hidden'); if(_watchId !== null){ navigator.geolocation.clearWatch(_watchId); _watchId = null; } }, {
    enableHighAccuracy: true, maximumAge: 10000, timeout: 20000,
  });
}

function stopPositionTracking(){
  document.getElementById('tracking-badge')?.classList.add('hidden');
  if(_watchId !== null){ navigator.geolocation.clearWatch(_watchId); _watchId = null; }
}

function onPositionUpdate(pos){
  const now = Date.now();
  if(now - _lastPositionSentAt < 8000) return; // throttle : une position toutes les ~8s max
  _lastPositionSentAt = now;
  fetch(API('transporteur-position'), {
    method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token},
    body: JSON.stringify({lat: pos.coords.latitude, lng: pos.coords.longitude}),
  }).catch(()=>{});
}

// Resynchronisation silencieuse dès qu'un push arrive pendant que l'app est
// déjà ouverte (voir transporteur/sw.js, qui poste ce message à tous les
// onglets sur réception) — sans ça, une modification faite côté admin
// (typiquement un créneau de récupération changé) ne remontait à l'écran
// que si le livreur tapait la notification lui-même, ou au prochain
// rafraîchissement automatique (2h). silentRefreshMissions() met déjà à
// jour la liste ou le détail actuellement affiché sans rien interrompre.
if('serviceWorker' in navigator){
  navigator.serviceWorker.addEventListener('message', (e) => {
    if(e.data?.type === 'locair-push' && STATE.token && !isTransporteurBusy()) silentRefreshMissions();
  });
}

// ── Notifications push (nouvelles missions, annulations) ─────────────────────
// Fonctionne même l'app fermée : le navigateur réveille le service worker sur
// réception d'un push. Un seul abonnement suffit tant qu'il n'a pas expiré —
// on retente à chaque connexion par simplicité, le serveur fait juste un upsert.
function urlBase64ToUint8Array(base64String){
  const padding = '='.repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding).replace(/-/g,'+').replace(/_/g,'/');
  const rawData = atob(base64);
  return Uint8Array.from([...rawData].map(c => c.charCodeAt(0)));
}
async function setupPush(){
  if(!('serviceWorker' in navigator) || !('PushManager' in window)) return;
  try{
    const reg = await navigator.serviceWorker.register('/transporteur/sw.js');
    const keyRes = await fetch(API('transporteur-push-vapid-key'));
    const { publicKey } = await keyRes.json();
    if(!publicKey) return; // VAPID pas encore configuré côté serveur

    // Le navigateur ne pose sa question qu'une fois ("default") — sans
    // contexte, une popup système qui tombe sans prévenir pousse souvent à un
    // refus réflexe (bloqué pour de bon ensuite). Un petit écran d'explication
    // d'abord, même pattern .overlay/.sheet que le guide de première
    // utilisation (showOnboardingStep) juste en dessous.
    if(Notification.permission === 'default'){
      promptPushPermission(reg, publicKey);
      return;
    }
    if(Notification.permission !== 'granted') return;
    await finishPushSubscription(reg, publicKey);
  }catch(e){ /* pas bloquant : l'app marche très bien sans push */ }
}
async function finishPushSubscription(reg, publicKey){
  let sub = await reg.pushManager.getSubscription();
  if(!sub){
    sub = await reg.pushManager.subscribe({ userVisibleOnly:true, applicationServerKey: urlBase64ToUint8Array(publicKey) });
  }
  await fetch(API('transporteur-push-subscribe'), {
    method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token},
    body: JSON.stringify({ subscription: sub }),
  });
}
function promptPushPermission(reg, publicKey){
  if(document.getElementById('push-permission-overlay')) return;
  // Ne jamais s'empiler par-dessus le guide de première utilisation — les
  // deux se déclenchent au login (l'un attend un aller-retour réseau, pas
  // l'autre) et pourraient sinon tomber en même temps sur le tout premier
  // login. Un seul écran à la fois : closeOnboardingGuide() prend le relais
  // une fois le guide fermé.
  if(document.getElementById('onboarding-overlay')){
    STATE._pendingPushAfterOnboarding = { reg, publicKey };
    return;
  }
  STATE._pendingPush = { reg, publicKey };
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  overlay.id = 'push-permission-overlay';
  overlay.innerHTML = `
    <div class="sheet" style="text-align:center">
      <div style="font-size:44px;margin-bottom:10px">🔔</div>
      <h1 style="margin-bottom:8px">Active les notifications</h1>
      <p class="sub" style="margin-bottom:22px">Sois prévenu dès qu'une nouvelle mission t'est attribuée, même l'app fermée.</p>
      <button class="btn btn-blue btn-block" onclick="confirmPushPermission()">🔔 Activer</button>
      <button class="btn btn-grey btn-block" style="margin-top:8px" onclick="document.getElementById('push-permission-overlay').remove()">Plus tard</button>
    </div>`;
  document.body.appendChild(overlay);
}
async function confirmPushPermission(){
  document.getElementById('push-permission-overlay')?.remove();
  const pending = STATE._pendingPush;
  STATE._pendingPush = null;
  if(!pending) return;
  try{
    const permission = await Notification.requestPermission();
    if(permission !== 'granted') return;
    await finishPushSubscription(pending.reg, pending.publicKey);
  }catch(e){ /* pas bloquant : l'app marche très bien sans push */ }
}
// Le badge indique juste "il y a du nouveau" (pas de compteur exact) — vidé
// dès que le livreur ouvre/revient sur l'app, puisqu'il est alors en train
// de regarder ce qui a changé.
function clearAppBadge(){
  if(navigator.clearAppBadge) navigator.clearAppBadge().catch(()=>{});
}
document.addEventListener('visibilitychange', () => { if(document.visibilityState==='visible') clearAppBadge(); });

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
// Un appareil a déjà activé Face ID s'il porte au moins un "t_faceid_<id>"
// à 'actif' — on ne connaît pas encore l'id avant la connexion, donc on
// regarde toutes les clés plutôt qu'une précise (un appareil appartient en
// pratique à un seul livreur).
function hasFaceIdActivated(){
  for(let i=0;i<localStorage.length;i++){
    const k = localStorage.key(i);
    if(k && k.startsWith('t_faceid_') && localStorage.getItem(k)==='actif') return true;
  }
  return false;
}
async function initWebauthnLoginButton(){
  if(!(await hasPlatformAuthenticator())) return;
  document.getElementById('webauthn-login-btn')?.classList.remove('hidden');
  // Comme une app bancaire : Face ID se déclenche tout seul à l'ouverture si
  // déjà activé sur cet appareil, pas besoin de taper sur le bouton. Le
  // bouton reste affiché en secours (échec/annulation du scan, appareil pas
  // encore reconnu).
  if(hasFaceIdActivated()) loginWithFaceId(true);
}
async function maybeOfferFaceId(){
  if(!STATE.transporteurId) return;
  if(localStorage.getItem('t_faceid_'+STATE.transporteurId)) return; // déjà activé ou refusé sur cet appareil
  if(await hasPlatformAuthenticator()) document.getElementById('faceid-offer')?.classList.remove('hidden');
}
function dismissFaceIdOffer(){
  localStorage.setItem('t_faceid_'+STATE.transporteurId, 'refuse');
  document.getElementById('faceid-offer')?.classList.add('hidden');
}
async function setupFaceId(){
  const errEl = document.getElementById('faceid-err');
  const btn = document.getElementById('faceid-setup-btn');
  errEl.style.display = 'none';
  if(btn){ btn.disabled = true; btn.textContent = 'Activation…'; }
  try{
    const optRes = await fetch(API('transporteur-webauthn-register-options'), {
      method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body:'{}',
    });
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

    const verRes = await fetch(API('transporteur-webauthn-register-verify'), {
      method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token},
      body: JSON.stringify({ response }),
    });
    const verData = await verRes.json();
    if(!verRes.ok) throw new Error(verData.error||'Erreur');

    localStorage.setItem('t_faceid_'+STATE.transporteurId, 'actif');
    document.getElementById('faceid-offer').innerHTML = '<p class="sub">✅ Face ID / empreinte activé pour cet appareil.</p>';
  }catch(e){
    errEl.textContent = "Impossible d'activer — réessaie plus tard";
    errEl.style.display = 'block';
    if(btn){ btn.disabled = false; btn.textContent = 'Activer'; }
  }
}
async function loginWithFaceId(auto){
  const errEl = document.getElementById('webauthn-login-err');
  const btn = document.getElementById('webauthn-login-btn');
  errEl.style.display = 'none';
  if(btn){ btn.disabled = true; btn.textContent = 'Connexion…'; }
  try{
    const optRes = await fetch(API('transporteur-webauthn-login-options'), {method:'POST', headers:{'Content-Type':'application/json'}, body:'{}'});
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

    const verRes = await fetch(API('transporteur-webauthn-login-verify'), {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ response })});
    const d = await verRes.json();
    if(!verRes.ok) throw new Error(d.error||'Connexion refusée.');

    STATE.token = d.token; STATE.transporteurId = d.transporteur_id; STATE.transporteurNom = d.nom;
    localStorage.setItem('t_token', d.token);
    localStorage.setItem('t_id', d.transporteur_id);
    localStorage.setItem('t_nom', d.nom);
    updateWhoBadge();
    loadDashboard();
    setupPush();
    clearAppBadge();
    maybeOfferFaceId();
    maybeShowOnboardingGuide();
    updateActiviteBadge();
    startTransporteurAutoRefresh();
  }catch(e){
    // Déclenchement automatique à l'ouverture : un échec/annulation (l'OS
    // propose Face ID, le livreur ne scanne pas) ne doit pas afficher une
    // erreur effrayante sans qu'il ait rien demandé — l'écran de connexion
    // normal (code + bouton Face ID) reste simplement là, prêt à réessayer.
    if(!auto){
      errEl.textContent = e.message || 'Connexion refusée.';
      errEl.style.display = 'block';
    }
    if(btn){ btn.disabled = false; btn.textContent = '🔓 Face ID / empreinte'; }
  }
}

async function doLogin(){
  const pin = document.getElementById('lg-code').value.trim();
  const errEl = document.getElementById('lg-err');
  const btn = document.getElementById('lg-btn');
  errEl.style.display='none';
  if(!pin) return;
  btn.disabled=true; btn.textContent='Vérification…';
  try{
    const r = await fetch(API('transporteur-login'), {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({pin})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Code incorrect');
    STATE.token = d.token;
    STATE.transporteurId = d.transporteur_id;
    STATE.transporteurNom = d.nom;
    localStorage.setItem('t_token', d.token);
    localStorage.setItem('t_id', d.transporteur_id);
    localStorage.setItem('t_nom', d.nom);
    updateWhoBadge();
    loadDashboard();
    setupPush();
    clearAppBadge();
    maybeOfferFaceId();
    maybeShowOnboardingGuide();
    updateActiviteBadge();
    startTransporteurAutoRefresh();
  }catch(e){
    errEl.textContent = friendlyErrorMessage(e) || 'Code incorrect.';
    errEl.style.display='block';
    // Vide et refocus le champ : retaper 6 chiffres par-dessus l'ancien
    // code faux (avec des gants, en extérieur) est plus pénible que de
    // repartir d'un champ propre.
    const codeEl = document.getElementById('lg-code');
    codeEl.value = '';
    codeEl.focus();
  }finally{
    btn.disabled=false; btn.textContent='Entrer →';
  }
}

async function fetchMissions(){
  try{
    // La checklist est chargée en même temps que les missions (pas seulement
    // à la visite de son écran) pour que le verrou "démarrer" (voir
    // checklistBlocksMission) soit fiable quel que soit le chemin
    // d'entrée sur une mission (carte, auto-ouverture, bouton Accueil…).
    const [r, cr] = await Promise.all([
      fetch(API('transporteur-missions'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: '{}'}),
      fetch(API('transporteur-checklist'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify({action:'get'})}),
    ]);
    const d = await r.json();
    if(!r.ok){
      // Jeton qui ne vaut plus rien (code changé par l'admin, compte
      // désactivé…) : "Réessayer" ne marchera jamais tant qu'on ne s'est pas
      // reconnecté avec le code actuel — mieux vaut ramener tout de suite à
      // l'écran de connexion que de laisser tourner en boucle sur "Impossible
      // de charger tes missions".
      if(r.status === 401){ logout(); showTToast('Ta session a expiré — reconnecte-toi avec ton code.'); return false; }
      throw new Error(d.error||'Erreur');
    }
    STATE.missions = d.missions || [];
    STATE.en_pause = d.en_pause || false;
    STATE.documentsOk = d.documents_ok !== false;
    STATE.transporteurDocuments = d.documents || STATE.transporteurDocuments || {};
    let cd = await cr.json().catch(()=>null);
    if(cr.ok && cd){
      STATE.checklist = cd;
    }else if(!STATE.checklist){
      // Échec du tout premier chargement de la checklist (pas juste un
      // rafraîchissement silencieux qui a déjà une valeur en cache) : sans
      // ce retry immédiat, une mission pouvait démarrer sans passer par le
      // verrou checklist juste parce que cet appel précis avait raté une
      // fois, sans que le livreur en sache rien (voir checklistBlocksMission
      // ci-dessous, qui traite un checklist inconnu comme "rien à bloquer").
      try{
        const cr2 = await fetch(API('transporteur-checklist'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify({action:'get'})});
        const cd2 = await cr2.json().catch(()=>null);
        if(cr2.ok && cd2) STATE.checklist = cd2;
      }catch(e){}
    }
    updatePositionTracking();
    updateMissionsBadge();
    if(!STATE.checklistItems) fetchChecklistItems(); // une seule fois, en tâche de fond
    updateNotifBadge();
    updateMessagesBadge();
    STATE.missionsStale = false;
    saveMissionsCache();
    // Une requête vient de réussir : on est forcément en ligne, même si
    // l'évènement navigator 'online' ne s'est pas déclenché de façon fiable
    // (ça arrive sur certains navigateurs mobiles) — filet de sécurité en
    // plus du listener 'online' pour ne jamais laisser une signature
    // en attente alors que le réseau est en fait bien revenu.
    if(STATE.isOffline){ STATE.isOffline = false; renderOfflineBanner(); }
    flushOfflineQueue();
    return true;
  }catch(e){
    // Hors ligne ou réseau indisponible : reprend la dernière copie connue
    // plutôt que de laisser l'écran vide — "je veux pouvoir naviguer même
    // sans réseau" (Aly, 2026-09-14). Un vrai échec (jamais eu de réseau sur
    // cet appareil, cache vide) reste un échec comme avant.
    return loadMissionsCache();
  }
}
// Dernière copie connue des missions/checklist, pour naviguer (lecture
// seule) sans réseau — clé par transporteur pour ne rien mélanger sur un
// appareil partagé entre plusieurs comptes. Volontairement limité aux
// données déjà chargées par fetchMissions() : pas de file d'attente
// séparée à maintenir en cohérence, juste un instantané régulièrement
// écrasé par la vraie réponse serveur dès qu'elle revient.
function saveMissionsCache(){
  try{
    localStorage.setItem('t_missions_cache_'+STATE.transporteurId, JSON.stringify({
      missions: STATE.missions, checklist: STATE.checklist, en_pause: STATE.en_pause, savedAt: Date.now(),
    }));
  }catch(e){} // quota localStorage plein — tant pis, pas bloquant
}
function loadMissionsCache(){
  try{
    const raw = localStorage.getItem('t_missions_cache_'+STATE.transporteurId);
    if(!raw) return false;
    const c = JSON.parse(raw);
    STATE.missions = c.missions || [];
    if(c.checklist) STATE.checklist = c.checklist;
    STATE.en_pause = c.en_pause || false;
    STATE.missionsStale = true;
    STATE.missionsCacheSavedAt = c.savedAt || null;
    return true;
  }catch(e){ return false; }
}

// ── File d'attente hors-ligne ─────────────────────────────────────────────
// Persistée en localStorage pour survivre à une fermeture de l'app avant
// reconnexion. Volontairement limitée à la signature du contrat (petit PNG,
// action autonome, voir submitClientSig) — les photos/vidéos de mission
// restent hors scope pour l'instant : fichiers bien plus lourds, upload en
// 2 temps avec URL signée à durée limitée, un vrai chantier à part si le
// besoin se confirme.
function offlineQueueKey(){ return 't_offline_queue_'+STATE.transporteurId; }
function getOfflineQueue(){
  try{ return JSON.parse(localStorage.getItem(offlineQueueKey())||'[]'); }catch(e){ return []; }
}
function saveOfflineQueue(q){
  try{ localStorage.setItem(offlineQueueKey(), JSON.stringify(q)); }catch(e){}
}
function queueOfflineSignature(livraisonId, signature){
  const q = getOfflineQueue();
  q.push({ type:'signature', livraison_id: livraisonId, signature, queued_at: Date.now() });
  saveOfflineQueue(q);
}
// Une signature mise en file d'attente n'est pas encore confirmée côté
// serveur (m.signature_client_ok, dans STATE.missions, reste tel que le
// dernier fetchMissions() l'a connu) — sans ce repère, rouvrir l'app avant
// le prochain envoi (ex. app fermée puis relancée encore hors ligne)
// remontrerait l'étape "Signature" comme si de rien n'était, au risque
// d'en faire signer une deuxième pour rien.
function pendingOfflineSignatureFor(livraisonId){
  return getOfflineQueue().some(item => item.type==='signature' && item.livraison_id===livraisonId);
}
// Envoie la file dans l'ordre, s'arrête net au premier échec RÉSEAU (le
// reste attend la prochaine tentative) — mais une erreur SERVEUR (ex. la
// démonstration liée n'a finalement jamais été confirmée) est retirée de la
// file plutôt que retentée indéfiniment, avec un avertissement explicite :
// une signature client, ça ne se perd pas en silence.
let _flushingOfflineQueue = false;
async function flushOfflineQueue(){
  if(_flushingOfflineQueue) return;
  let q = getOfflineQueue();
  if(!q.length) return;
  _flushingOfflineQueue = true;
  try{
    while(q.length){
      const item = q[0];
      let sent = false, giveUp = false;
      if(item.type === 'signature'){
        try{
          const r = await fetch(API('transporteur-action'), {
            method:'POST',
            headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token},
            body: JSON.stringify({action:'sauvegarder_signature', livraison_id:item.livraison_id, signature:item.signature}),
          });
          const d = await r.json().catch(()=>({}));
          if(r.ok){ sent = true; }
          else { giveUp = true; showTToast(`⚠️ Signature hors-ligne (mission #${item.livraison_id}) refusée : ${d.error||'erreur serveur'} — réessaie depuis la mission.`); }
        }catch(e){ break; } // toujours hors ligne — on s'arrête, le reste attend la prochaine tentative
      } else {
        giveUp = true; // type inconnu (ne devrait pas arriver) — ne bloque pas la file pour toujours
      }
      if(sent || giveUp){ q = q.slice(1); saveOfflineQueue(q); }
    }
  } finally {
    _flushingOfflineQueue = false;
    renderOfflineBanner();
    // Ne pas reconstruire le DOM si le client est en train de signer — le canvas
    // serait détruit et la signature perdue. sig-canvas n'existe qu'à l'étape signature.
    if(STATE.currentMission && !document.getElementById('sig-canvas')) renderDetail();
  }
}
// Bandeau persistant (pas un toast qui disparaît) : état hors-ligne et/ou
// file d'attente non vide, visible depuis n'importe quel écran — l'app reste
// entièrement navigable derrière (Aly, 2026-09-14).
function renderOfflineBanner(){
  const el = document.getElementById('offline-banner');
  if(!el) return;
  const queued = getOfflineQueue().length;
  if(STATE.isOffline){
    el.textContent = queued
      ? `📡 Hors ligne — ${queued} signature${queued>1?'s':''} en attente d'envoi. Continue, ça partira tout seul dès le retour du réseau.`
      : '📡 Hors ligne — tu peux continuer à naviguer, les actions repartiront dès le retour du réseau.';
    el.classList.remove('hidden');
  } else if(queued){
    el.textContent = `📶 Réseau revenu — envoi de ${queued} signature${queued>1?'s':''} en attente…`;
    el.classList.remove('hidden');
  } else {
    el.classList.add('hidden');
  }
}
window.addEventListener('online',  () => { STATE.isOffline = false; renderOfflineBanner(); flushOfflineQueue(); });
window.addEventListener('offline', () => { STATE.isOffline = true;  renderOfflineBanner(); });

// Checklists administrables "Installation terminée"/"Récupération terminée"
// (Module 5) — chargées une fois, réutilisées pour toutes les missions.
async function fetchChecklistItems(){
  STATE.checklistItemsError = false;
  try{
    const [ri, rr] = await Promise.all([
      fetch(API('transporteur-checklist-items'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify({workflow:'installation'})}),
      fetch(API('transporteur-checklist-items'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify({workflow:'recuperation'})}),
    ]);
    const [di, dr] = await Promise.all([ri.json(), rr.json()]);
    STATE.checklistItems = { installation: (ri.ok && di.items) || [], recuperation: (rr.ok && dr.items) || [] };
    if(STATE.currentMission) renderDetail(); // affiche les cases si l'étape finale était déjà ouverte
  }catch(e){
    // Le commentaire disait "pas bloquant — le serveur revalidera de toute
    // façon", mais c'était faux dans les faits : STATE.checklistItems restait
    // null indéfiniment, et le bouton final de la mission (mission-final-btn)
    // reste désactivé tant que c'est le cas (voir wizardStepBodyHtml, cas
    // 'final') — sur le terrain, un réseau qui reste faible bloquait le
    // livreur sur "Chargement de la checklist…" sans aucune action possible
    // pour terminer sa mission. Affiche maintenant un vrai bouton "Réessayer"
    // au lieu d'un chargement muet sans fin.
    STATE.checklistItemsError = true;
    if(STATE.currentMission) renderDetail();
  }
}

// Texte du contrat affiché à l'étape "Signature" du parcours livraison, juste
// au-dessus du pavé de signature — même contenu que le PDF envoyé par email
// (action 'contrat_texte', partagé côté serveur via _lib/contratContent.js).
// Chargé une fois par mission (voir wizardStepBodyHtml, cas 'signature').
async function fetchContratTexte(missionId){
  STATE.contratTexteError = false;
  try{
    const r = await fetch(API('transporteur-action'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify({action:'contrat_texte', livraison_id:missionId})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    STATE.contratTexte = { missionId, ...d };
    try{ localStorage.setItem('t_contrat_cache_'+missionId, JSON.stringify(d)); }catch(e){}
  }catch(e){
    // Hors ligne : reprend la dernière copie connue de CE contrat précis si
    // elle existe (déjà affichée une fois pendant que le réseau marchait —
    // le texte contractuel ne change pas d'une minute à l'autre) plutôt que
    // de laisser l'étape Signature bloquée sur "Chargement…" sans réseau —
    // "je veux pouvoir naviguer même sans réseau" (Aly, 2026-09-14).
    let cached = null;
    try{ const raw = localStorage.getItem('t_contrat_cache_'+missionId); if(raw) cached = JSON.parse(raw); }catch(err){}
    if(cached) STATE.contratTexte = { missionId, ...cached };
    else STATE.contratTexteError = true;
  }
  if(STATE.currentMission) renderDetail();
}

// ── Centre de notifications (Module 5, Partie 11) ────────────────────────────
const NOTIF_ICON = {
  nouvelle_mission:'📦', modification:'✏️', annulation:'🚫',
  incident:'🧯', validation:'✅', paiement:'💶',
};
async function updateNotifBadge(){
  try{
    const r = await fetch(API('transporteur-notifications'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify({action:'list'})});
    const d = await r.json();
    if(!r.ok) return;
    STATE.notifications = d.notifications || [];
    const badge = document.getElementById('notif-fab-badge');
    if(badge){
      badge.textContent = d.non_lues > 9 ? '9+' : String(d.non_lues || '');
      badge.classList.toggle('hidden', !d.non_lues);
    }
  }catch(e){ /* pas bloquant */ }
}
function closeNotifCenter(){
  const o = document.getElementById('notif-overlay');
  if(o) o.remove();
}
function openNotifCenter(){
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  overlay.id = 'notif-overlay';
  overlay.addEventListener('click', e => { if(e.target===overlay) closeNotifCenter(); });
  document.body.appendChild(overlay);
  renderNotifCenter();
  updateNotifBadge();
}
function renderNotifCenter(){
  const overlay = document.getElementById('notif-overlay');
  if(!overlay) return;
  // Une notification consultée une fois (clic dessus, ou "Tout marquer lu")
  // disparaît directement de la liste — inutile de la garder affichée une
  // fois qu'elle a été vue, contrairement au badge non lu qui, lui, a déjà
  // fait son travail d'alerte.
  const notifs = (STATE.notifications || []).filter(n => !n.lu);
  overlay.innerHTML = `
    <div class="sheet">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:4px">
        <h1 style="margin:0">🔔 Notifications</h1>
        ${notifs.length ? `<button class="btn btn-grey" style="width:auto;flex-shrink:0;padding:6px 12px;font-size:12.5px" onclick="marquerToutLu()">Tout marquer lu</button>` : ''}
      </div>
      <p class="sub" style="margin-bottom:14px">Tout ce qui te concerne arrive ici : nouvelle mission, changement, paiement validé...</p>
      ${notifs.length ? `<div class="vlist">${notifs.map(n => `
        <div class="vrow" style="align-items:flex-start" onclick="marquerNotifLu(${n.id})">
          <span>
            <span style="font-size:16px;vertical-align:-2px">${NOTIF_ICON[n.type]||'🔔'}</span>
            ${escHtml(n.message)}
            <div class="mcard-meta" style="margin-top:2px">${new Date(n.created_at).toLocaleDateString('fr-FR',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}</div>
          </span>
          <span class="vchip demande" style="flex-shrink:0" title="Marquer comme lue">✕</span>
        </div>`).join('')}</div>` : `<p class="empty">Aucune notification pour l'instant.</p>`}
      <button class="btn btn-grey btn-block" style="margin-top:14px" onclick="closeNotifCenter()">Fermer</button>
    </div>`;
}
async function marquerNotifLu(id){
  try{
    await fetch(API('transporteur-notifications'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify({action:'marquer_lu', id})});
    const n = (STATE.notifications||[]).find(x => x.id===id);
    if(n) n.lu = true;
    renderNotifCenter();
    updateNotifBadge();
  }catch(e){ /* pas bloquant */ }
}
async function marquerToutLu(){
  try{
    await fetch(API('transporteur-notifications'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify({action:'marquer_tout_lu'})});
    (STATE.notifications||[]).forEach(n => n.lu = true);
    renderNotifCenter();
    updateNotifBadge();
  }catch(e){ /* pas bloquant */ }
}

// Messages éclair avec l'admin (demande d'Aly, 2026-11-16) — un seul fil,
// toujours avec l'admin (compte partagé), pas de choix de destinataire côté
// transporteur. Même principe que le centre de notifications ci-dessus
// (badge mis à jour sur le même cycle), mais ici le transporteur peut aussi
// écrire, pas seulement lire.
async function updateMessagesBadge(){
  try{
    const r = await fetch(API('transporteur-messages'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify({action:'list'})});
    const d = await r.json();
    if(!r.ok) return;
    STATE.messages = d.messages || [];
    const badge = document.getElementById('message-fab-badge');
    if(badge){
      badge.textContent = d.non_lues > 9 ? '9+' : String(d.non_lues || '');
      badge.classList.toggle('hidden', !d.non_lues);
    }
  }catch(e){ /* pas bloquant */ }
}
function closeMessagesThread(){
  const o = document.getElementById('messages-overlay');
  if(o) o.remove();
}
async function openMessagesThread(){
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  overlay.id = 'messages-overlay';
  overlay.addEventListener('click', e => { if(e.target===overlay) closeMessagesThread(); });
  document.body.appendChild(overlay);
  renderMessagesThread();
  await updateMessagesBadge();
  renderMessagesThread();
  try{
    await fetch(API('transporteur-messages'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify({action:'marquer_lu'})});
    (STATE.messages||[]).forEach(m => { if(m.expediteur==='admin') m.lu = true; });
    const badge = document.getElementById('message-fab-badge');
    if(badge) badge.classList.add('hidden');
  }catch(e){ /* pas bloquant */ }
}
function renderMessagesThread(){
  const overlay = document.getElementById('messages-overlay');
  if(!overlay) return;
  const msgs = STATE.messages || [];
  overlay.innerHTML = `
    <div class="sheet">
      <h1 style="margin:0 0 4px">💬 Message à l'admin</h1>
      <p class="sub" style="margin-bottom:10px">Pour une question rapide — pas besoin d'appeler.</p>
      <div class="msg-thread" id="msg-thread-list">
        ${msgs.length ? msgs.map(m => `<div class="msg-bubble ${m.expediteur==='transporteur'?'self':'other'}">${escHtml(m.contenu)}<span class="msg-time">${new Date(m.created_at).toLocaleDateString('fr-FR',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}</span></div>`).join('') : '<p class="empty">Aucun message pour l\'instant.</p>'}
      </div>
      <div class="msg-send-row">
        <textarea id="msg-input" rows="1" maxlength="500" placeholder="Écrire un message..."></textarea>
        <button class="btn btn-blue" style="width:auto;flex-shrink:0;min-height:0;padding:12px 16px" onclick="envoyerMessage()">Envoyer</button>
      </div>
      <button class="btn btn-grey btn-block" style="margin-top:14px" onclick="closeMessagesThread()">Fermer</button>
    </div>`;
  const list = document.getElementById('msg-thread-list');
  if(list) list.scrollTop = list.scrollHeight;
}
async function envoyerMessage(){
  const input = document.getElementById('msg-input');
  const contenu = (input?.value || '').trim();
  if(!contenu) return;
  input.value = '';
  try{
    const r = await fetch(API('transporteur-messages'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify({action:'envoyer', contenu})});
    const d = await r.json();
    if(r.ok && d.message){
      STATE.messages = STATE.messages || [];
      STATE.messages.push(d.message);
      renderMessagesThread();
    } else if(input){ input.value = contenu; }
  }catch(e){ if(input) input.value = contenu; }
}
// Une mission acceptée pour AUJOURD'HUI ne peut être démarrée (coordonnées
// client, appel, étapes sur place) qu'une fois la checklist "avant de partir"
// validée — reflète le vrai parcours du livreur : passage au box, matériel
// vérifié, puis départ. Ne s'applique jamais à une mission déjà en cours
// (arrivee/probleme, matériel déjà pris) ni à une mission future (checklist
// = "aujourd'hui" uniquement, rien à en dire avant).
function checklistBlocksMission(m){
  if(!m || m.statut !== 'acceptee') return false;
  const todayStr = todayParisStr();
  if(m.date_prevue !== todayStr) return false;
  // Le statut reste "acceptee" pendant TOUTE l'exécution sur place (jusqu'à
  // "fait") — sans ce garde-fou, annuler la checklist en cours de route
  // (bouton "pas encore fait") reverrouillerait une mission déjà entamée.
  // Ne bloque donc que tant qu'aucun geste sur place n'a encore été fait.
  if(m.client_notifie || m.photo_installation_ok || m.photo_retour_ok || m.vidange_ok) return false;
  return Boolean(STATE.checklist) && STATE.checklist.nb_missions > 0 && !STATE.checklist.validated;
}
// Envoie vers la checklist en gardant en mémoire la mission à rouvrir une
// fois validée — sans ça, valider la checklist depuis le verrou d'une
// mission renvoie à l'Accueil au lieu de reprendre où on en était.
function goToChecklistFromMission(missionId){
  STATE.returnToMission = missionId;
  switchTab('checklist');
}
function returnFromChecklist(){
  const id = STATE.returnToMission;
  STATE.returnToMission = null;
  if(id && STATE.missions.find(m => m.id === id)) openMission(id);
  else switchTab('accueil');
}
// Composition des missions du jour — détermine quels items de la checklist
// sont pertinents : bac_vidange_* seulement s'il y a une récupération, kit
// de calfeutrage/items dynamiques seulement s'il y a une installation
// (changement compté comme installation, voir computeChecklistBox). Les
// deux à la fois -> tout s'affiche, fusionné, sans doublon (chaque item
// n'existe qu'une fois dans les objets source).
function todayMissionComposition(){
  const todayStr = todayParisStr();
  const todays = (STATE.missions || []).filter(m => m.date_prevue === todayStr && !['annule','refusee'].includes(m.statut));
  return {
    hasRecup:   todays.some(m => m.type === 'recuperation'),
    hasInstall: todays.some(m => m.type === 'livraison' || m.type === 'changement'),
  };
}
// Popup "avant de démarrer" — le transporteur ne quitte jamais son geste
// ("ouvrir la mission") : la checklist matériel s'affiche par-dessus, sans
// changer d'écran, avant que la fiche client/la carte n'apparaissent. Ne
// s'affiche que si checklistBlocksMission() est vrai (donc une seule fois
// par jour — validée, elle ne reblocke plus aucune mission de la journée).
function openChecklistPopup(onValidated){
  const d = STATE.checklist;
  if(!d || !d.fixe){ onValidated(); return; }
  STATE.checklistPopupCallback = onValidated;
  const { hasRecup } = todayMissionComposition();
  const fixeKeys = Object.keys(d.fixe).filter(k => hasRecup || !CHECKLIST_RECUP_ONLY_KEYS.includes(k));
  const climatiseurPills = (d.climatiseurs || []).map(c =>
    `<span class="pill-badge">❄️ Climatiseur n°${c.numero}${c.kit==='velux'?' 🪟':''}</span>`
  ).join('');
  const kitLabels = [];
  if(d.kits?.universel) kitLabels.push(`🧰 ${d.kits.universel} kit${d.kits.universel>1?'s':''} de calfeutrage universel`);
  if(d.kits?.velux) kitLabels.push(`🪟 ${d.kits.velux} kit${d.kits.velux>1?'s':''} de calfeutrage Vélux`);
  const dynamiqueLabels = (d.dynamique || []).map(key => `${d.install_count} × ${CHECKLIST_DYNAMIQUE_LABELS[key] || key}`);
  const checkRow = label => `
    <label style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--rule)">
      <input type="checkbox" class="checklist-popup-cb" onchange="updateChecklistPopupButton()" style="width:22px;height:22px;flex-shrink:0">
      <span>${label}</span>
    </label>`;
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  overlay.id = 'checklist-popup-overlay';
  overlay.innerHTML = `
    <div class="sheet">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px">
        <h1 style="margin-bottom:4px;display:flex;align-items:center;gap:8px"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0"><rect x="5.5" y="4.5" width="13" height="16" rx="2"/><path d="M9 4.5V4a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 4v.5"/><path d="m9 13 2 2 4-4"/></svg>Prêt à partir ?</h1>
        <button type="button" class="btn-chip" style="flex-shrink:0;white-space:nowrap;margin-top:2px" onclick="checkAllChecklistPopup()">✅ Tout cocher</button>
      </div>
      <p class="sub" style="margin-bottom:10px">Avant ta première mission de la journée — coche ce que tu as pris.</p>
      ${d.climatiseurs?.length ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">${climatiseurPills}</div>` : ''}
      <div class="card" style="margin-bottom:16px">
        ${[...kitLabels, ...dynamiqueLabels].map(checkRow).join('')}
        ${fixeKeys.map(key => checkRow(CHECKLIST_FIXE_LABELS[key] || key)).join('')}
      </div>
      <button class="btn btn-green btn-block" id="checklist-popup-btn" disabled onclick="validerChecklistPopup()">✅ Prise en charge — j'ai tout le matériel</button>
      <button class="forgot-link" onclick="closeChecklistPopup()">Annuler</button>
      <div class="err" id="checklist-popup-err"></div>
    </div>`;
  document.body.appendChild(overlay);
}
function closeChecklistPopup(){
  const overlay = document.getElementById('checklist-popup-overlay');
  if(overlay) overlay.remove();
  STATE.checklistPopupCallback = null;
}
function updateChecklistPopupButton(){
  const btn = document.getElementById('checklist-popup-btn');
  if(!btn) return;
  const boxes = document.querySelectorAll('.checklist-popup-cb');
  btn.disabled = boxes.length > 0 && Array.from(boxes).some(b => !b.checked);
}
// Aucune de ces cases n'est tracée individuellement côté serveur (voir
// validerChecklistPopup : action:'valider' sans détail par item) — ce ne
// sont que des repères visuels pour le livreur avant de partir. Cocher
// chacune une par une (jusqu'à une quinzaine certains jours : kits, items
// par climatiseur, matériel fixe) n'apporte donc rien de plus qu'un
// "tout cocher" en 1 tap pour le cas courant où tout est déjà dans le sac
// — les cases restent modifiables ensuite pour décocher ce qui manque
// vraiment.
function checkAllChecklistPopup(){
  document.querySelectorAll('.checklist-popup-cb').forEach(cb => { cb.checked = true; });
  updateChecklistPopupButton();
}
async function validerChecklistPopup(){
  const btn = document.getElementById('checklist-popup-btn');
  if(btn) btn.disabled = true;
  try{
    const r = await fetch(API('transporteur-checklist'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify({action:'valider'})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    if(STATE.checklist){ STATE.checklist.validated = true; STATE.checklist.validated_at = new Date().toISOString(); }
    const overlay = document.getElementById('checklist-popup-overlay');
    if(overlay) overlay.remove();
    const cb = STATE.checklistPopupCallback;
    STATE.checklistPopupCallback = null;
    if(cb) cb();
  }catch(e){
    if(btn) btn.disabled = false;
    const errEl = document.getElementById('checklist-popup-err');
    if(errEl){ errEl.textContent = e.message; errEl.style.display='block'; }
  }
}

// "En cours" = actif MAINTENANT, pas simplement accepté à l'avance. Une
// mission peut rester au statut "acceptee" pendant des semaines avant sa
// date prévue (accepter n'est pas démarrer, voir actionBtnsForMission) —
// sans ce filtre par date, une mission acceptée pour dans 3 semaines
// gonflait le badge "En cours" au même titre qu'une mission réellement sur
// la route aujourd'hui, ce qui n'a pas de sens pour le livreur. Sur place
// (arrivee) ou en problème compte toujours, quelle que soit la date.
function missionEstEnCours(m){
  // 'en_route' oublié ici pendant longtemps : dès que le livreur passait à
  // cette étape (bouton "Suivant →" du wizard), la mission disparaissait de
  // l'onglet "En cours" au rendu suivant, alors qu'elle est on ne peut plus
  // active — voir EN_COURS_STATUTS côté API (transporteur-action.js), qui la
  // traite déjà comme telle.
  if(m.statut === 'en_route' || m.statut === 'arrivee' || m.statut === 'probleme') return true;
  if(m.statut !== 'acceptee') return false;
  const todayStr = todayParisStr();
  return m.date_prevue <= todayStr;
}
// Deux familles de badges, jamais confondues :
//  - "à traiter" (aFaire, en_cours) : le compteur reste tant que l'action
//    réelle (accepter/refuser, livrer, récupérer) n'a pas été faite — le
//    simple fait d'ouvrir l'onglet ne les fait jamais disparaître.
//  - "informatif" (terminée) : une mission "fait" n'attend plus aucune
//    action, donc son badge ne sert qu'à signaler "il y en a une nouvelle
//    que tu n'as pas encore vue" — il disparaît dès que la liste des
//    terminées a été affichée (voir markTermineeSeen dans renderMissions).
function updateMissionsBadge(){
  const aFaire  = STATE.missions.filter(m => m.statut === 'a_faire').length;
  const enCours = STATE.missions.filter(missionEstEnCours).length;
  const terminees = STATE.missions.filter(m => m.statut === 'fait');
  const lastSeenTerminee = parseInt(localStorage.getItem('t_lastseen_terminee_'+STATE.transporteurId) || '0');
  const termineesNonVues = terminees.filter(m => m.id > lastSeenTerminee).length;

  document.querySelectorAll('.badge-missions').forEach(el => {
    if(aFaire>0){ el.textContent = aFaire; el.classList.remove('hidden'); }
    else el.classList.add('hidden');
  });
  // Pas de badge sur "À venir" : rien n'y attend de décision immédiate, un
  // badge rouge y ferait croire à une urgence qui n'existe pas.
  const sfMap = {nouvelle: aFaire, en_cours: enCours, terminee: termineesNonVues};
  Object.entries(sfMap).forEach(([key, count]) => {
    document.querySelectorAll('.badge-sf-'+key).forEach(el => {
      if(count>0){ el.textContent = count; el.classList.remove('hidden'); }
      else el.classList.add('hidden');
    });
  });
}
function markTermineeSeen(){
  const maxId = Math.max(0, ...STATE.missions.filter(m => m.statut==='fait').map(m => m.id));
  if(maxId>0) localStorage.setItem('t_lastseen_terminee_'+STATE.transporteurId, String(maxId));
  document.querySelectorAll('.badge-sf-terminee').forEach(el => el.classList.add('hidden'));
}

async function updateActiviteBadge(){
  try{
    const r = await fetch(API('transporteur-earnings'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify({action:'resume'})});
    const d = await r.json();
    if(!r.ok) return;
    const verses = (d.virements||[]).filter(v => v.statut==='verse');
    const lastSeenId = parseInt(localStorage.getItem('t_lastseen_virement_'+STATE.transporteurId) || '0');
    const unseen = verses.filter(v => v.id > lastSeenId).length;
    document.querySelectorAll('.badge-activite').forEach(el => {
      if(unseen>0){ el.textContent = unseen; el.classList.remove('hidden'); }
      else el.classList.add('hidden');
    });
  }catch(e){}
}

function markActiviteSeen(virements){
  const maxId = Math.max(0, ...(virements||[]).filter(v=>v.statut==='verse').map(v=>v.id));
  if(maxId>0) localStorage.setItem('t_lastseen_virement_'+STATE.transporteurId, String(maxId));
  document.querySelectorAll('.badge-activite').forEach(el => el.classList.add('hidden'));
}

// ── Accueil (tableau de bord) ───────────────────────────────────────────────
// Point d'entrée après connexion : une seule action prioritaire mise en avant
// plutôt qu'une liste à parcourir — "qu'est-ce que je fais maintenant" doit se
// lire sans réfléchir. Réutilise STATE.missions déjà chargé par
// fetchMissions(), aucun appel réseau supplémentaire par rapport à l'ancien
// écran Missions par défaut.
async function loadDashboard(){
  show('dashboard-screen');
  document.getElementById('dashboard-content').innerHTML = '<p class="empty">Chargement…</p>';
  const ok = await fetchMissions();
  if(!ok){ document.getElementById('dashboard-content').innerHTML = '<p class="empty">Impossible de charger tes missions.</p><button class="btn btn-blue btn-block" style="margin-top:10px" onclick="loadDashboard()">↻ Réessayer</button>'; return; }
  if(!STATE.documentsOk){ renderDocumentsScreen(); return; }
  if(maybeOpenFromNotificationLink()) return;
  maybeAutoOpenMission();
  // Si maybeAutoOpenMission() a basculé directement sur le détail d'une
  // mission (cas fréquent : une seule mission active), inutile de rendre
  // l'Accueil dans le dos de l'utilisateur.
  if(document.getElementById('dashboard-screen').classList.contains('hidden')) return;
  renderDashboard();
}
// Écran bloquant Kbis + attestation de vigilance (06/12/2026) — voir
// loadDashboard() ci-dessus et transporteur-documents.js. Chaque bouton
// envoie directement vers une URL signée (même mécanique que les preuves de
// mission, putFileWithRetry plus bas) puis confirme le chemin côté serveur ;
// dès que les deux sont reçus, l'accueil se charge normalement.
function renderDocumentsScreen(){
  show('documents-screen');
  ['kbis','attestation_vigilance'].forEach(type => {
    const done = Boolean(STATE.transporteurDocuments?.[type]);
    const statusEl = document.getElementById(`doc-${type}-status`);
    statusEl.textContent = done ? '✓' : '○';
    statusEl.style.color = done ? 'var(--green,#1a7f37)' : '';
    document.getElementById(`doc-btn-${type}`).textContent = done ? 'Remplacer' : 'Choisir';
    const input = document.getElementById(`doc-input-${type}`);
    input.onchange = () => { uploadDocumentTransporteur(type, input.files[0]); input.value=''; };
  });
}
async function uploadDocumentTransporteur(type, file){
  if(!file) return;
  const errEl = document.getElementById('doc-err');
  errEl.textContent = '';
  const btn = document.getElementById(`doc-btn-${type}`);
  btn.disabled = true; btn.textContent = 'Envoi…';
  try{
    const r1 = await fetch(API('transporteur-documents'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify({action:'demander_upload', type, content_type:file.type})});
    const d1 = await r1.json();
    if(!r1.ok) throw new Error(d1.error||'Erreur');
    const up = await putFileWithRetry(d1.signedUrl, file, file.type);
    if(!up.ok) throw new Error(`Échec de l'envoi (${up.status})`);
    const r2 = await fetch(API('transporteur-documents'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify({action:'confirmer', type, path:d1.path})});
    const d2 = await r2.json();
    if(!r2.ok) throw new Error(d2.error||'Erreur');
    STATE.transporteurDocuments = STATE.transporteurDocuments || {};
    STATE.transporteurDocuments[type] = true;
    document.getElementById(`doc-${type}-status`).textContent = '✓';
    document.getElementById(`doc-${type}-status`).style.color = 'var(--green,#1a7f37)';
    btn.textContent = 'Remplacer'; btn.disabled = false;
    if(d2.documents_ok){ STATE.documentsOk = true; showTToast('Documents reçus, merci !'); loadDashboard(); }
  }catch(e){
    errEl.textContent = e.message || 'Envoi échoué, réessaie.';
    btn.disabled = false; btn.textContent = 'Choisir';
  }
}
const WEEK_DOW = ['DIM','LUN','MAR','MER','JEU','VEN','SAM'];
const WEEK_MONTH_SHORT = ['janv.','févr.','mars','avr.','mai','juin','juil.','août','sept.','oct.','nov.','déc.'];
// Le créneau est un champ texte libre côté admin (ex. "8h–10h", "14h–16h") —
// un tri alphabétique brut classe "10h–12h" avant "8h–10h" (le caractère '1'
// est avant '8'), ce qui mélangeait l'ordre de la journée dès qu'une mission
// commençait après 9h. On trie plutôt par l'heure de début si elle est
// détectable, texte libre sans heure en dernier recours.
function creneauSortKey(creneau){
  const m = String(creneau||'').match(/^(\d{1,2})/);
  return m ? parseInt(m[1], 10) : null;
}
function compareByCreneau(a, b){
  const ka = creneauSortKey(a.creneau), kb = creneauSortKey(b.creneau);
  if(ka!=null && kb!=null && ka!==kb) return ka-kb;
  if(ka!=null && kb==null) return -1;
  if(ka==null && kb!=null) return 1;
  return (a.creneau||'').localeCompare(b.creneau||'');
}
// Vue "Ma semaine" de l'Accueil : 7 jours glissants (pas la semaine
// calendaire) — un vendredi, voir "le reste de cette semaine" (juste
// samedi/dimanche) serait presque inutile pour un livreur, alors que 7 jours
// pleins donnent toujours une vraie visibilité utile. Les flèches ◀/▶
// permettent de naviguer semaine par semaine pour voir venir plus loin (ex.
// se projeter sur le mois à venir) — jamais avant aujourd'hui : ce widget
// sert à anticiper, pas à consulter l'historique (déjà couvert par Mon
// activité).
function weekAheadHtml(allCaughtUp, heroCoversToday){
  const todayStr = todayParisStr();
  STATE.weekOffset = Math.max(0, STATE.weekOffset||0);
  // Ancré sur la date-calendrier de Paris (minuit UTC de ce jour-là), jamais
  // sur l'heure locale du téléphone — sinon les clés "iso" des jours de la
  // bande pouvaient tomber un jour différent de todayStr autour de minuit
  // heure de Paris, et "aujourd'hui" ne tombait plus sur la bonne case.
  const windowStart = new Date(todayStr + 'T00:00:00Z'); windowStart.setUTCDate(windowStart.getUTCDate() + STATE.weekOffset*7);
  const activeMissions = STATE.missions.filter(m => !['annule','refusee'].includes(m.statut));
  const days = Array.from({length:7}, (_,i) => {
    const d = new Date(windowStart); d.setUTCDate(d.getUTCDate()+i);
    const iso = d.toISOString().slice(0,10);
    const dayMissions = activeMissions.filter(m => m.date_prevue===iso);
    // Un jour avec un problème signalé n'a rien de visible qui le distingue
    // d'un jour avec une simple mission normale dans la bande — il fallait
    // taper sur chaque jour pour le découvrir. Un point rouge au lieu de bleu
    // permet de repérer d'un coup d'œil le jour qui a besoin d'attention.
    return { iso, dow: d.getUTCDay(), num: d.getUTCDate(), month: d.getUTCMonth(), count: dayMissions.length, hasProbleme: dayMissions.some(m => m.statut==='probleme'), isToday: iso===todayStr };
  });
  // La sélection doit toujours pointer sur un jour visible dans la fenêtre
  // affichée — sinon le détail resterait figé sur un jour d'une autre
  // semaine, invisible dans la bande courante.
  if(!STATE.weekSelectedDate || !days.some(d => d.iso===STATE.weekSelectedDate)){
    // La carte du dessus montre déjà le détail d'aujourd'hui (voir
    // renderDashboard) : pointer sur elle par défaut répéterait le même nom,
    // la même adresse, juste en dessous. On ouvre plutôt sur le prochain jour
    // qui a quelque chose — un tap sur "Aujourd'hui" dans la bande le
    // réaffiche à tout moment.
    const prochain = heroCoversToday ? days.slice(1).find(d => d.count) : null;
    STATE.weekSelectedDate = (prochain || days[0]).iso;
  }
  const stripHtml = days.map(day => {
    const cls = ['week-day'];
    if(day.isToday) cls.push('today');
    if(day.iso===STATE.weekSelectedDate) cls.push('active');
    if(!day.count) cls.push('empty');
    if(day.hasProbleme) cls.push('has-probleme');
    return `<button class="${cls.join(' ')}" onclick="selectWeekDay('${day.iso}')">
      <span class="week-day-dow">${WEEK_DOW[day.dow]}</span>
      <span class="week-day-num">${day.num}</span>
      <span class="week-day-dot">${day.count||''}</span>
    </button>`;
  }).join('');

  const selMissions = activeMissions
    .filter(m => m.date_prevue===STATE.weekSelectedDate)
    .sort(compareByCreneau);
  // Taper sur un jour affiche la liste ; taper sur une mission de cette liste
  // déplie une synthèse sur place (secteur, climatiseurs, accès...) plutôt que
  // de basculer directement dans le parcours de mission — pour que le livreur
  // puisse s'organiser à l'avance sans quitter l'Accueil, et refuser une
  // mission trop lointaine directement depuis là.
  // Message "tu es à jour" fusionné ici plutôt que répété dans une carte à
  // part au-dessus (voir renderDashboard) : la carte du dessus ne s'affiche
  // que pour une action réelle à faire (accepter, continuer, checklist) —
  // quand il n'y a vraiment rien, autant le dire une seule fois, à
  // l'endroit où le livreur regarde déjà pour savoir ce qui l'attend.
  const emptyTodayMsg = allCaughtUp
    ? '<p class="week-day-empty">✅ Tu es à jour — aucune mission pour l\'instant.</p>'
    : '<p class="week-day-empty">Aucune mission ce jour.</p>';
  const listHtml = selMissions.length ? selMissions.map(m => weekMissionItemHtml(m)).join('') : (STATE.weekSelectedDate===todayStr ? emptyTodayMsg : '<p class="week-day-empty">Aucune mission ce jour.</p>');

  const selLabel = STATE.weekSelectedDate===todayStr ? "Aujourd'hui" : new Date(STATE.weekSelectedDate+'T00:00:00').toLocaleDateString('fr-FR',{weekday:'long',day:'numeric',month:'long'});
  const rangeLabel = `${days[0].num} ${WEEK_MONTH_SHORT[days[0].month]} – ${days[6].num} ${WEEK_MONTH_SHORT[days[6].month]}`;
  return `
    <div class="week-card">
      <div class="week-card-head">
        <div class="week-card-title"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0"><rect x="3.5" y="4.5" width="17" height="16" rx="2"/><path d="M3.5 9.5h17M8 3v3M16 3v3"/></svg>Ma semaine</div>
        <div class="week-nav">
          <button class="week-nav-btn" ${STATE.weekOffset<=0?'disabled':''} onclick="shiftWeekAhead(-1)" aria-label="Semaine précédente">◀</button>
          <span class="week-nav-range">${rangeLabel}</span>
          <button class="week-nav-btn" onclick="shiftWeekAhead(1)" aria-label="Semaine suivante">▶</button>
        </div>
      </div>
      <div class="week-strip">${stripHtml}</div>
      <div class="week-day-list">
        <div class="eyebrow" style="margin-bottom:8px">${selLabel}</div>
        ${listHtml}
      </div>
    </div>`;
}
// Une ligne de "Ma semaine" : résumé toujours visible + synthèse dépliable
// (secteur/climatiseurs/étage/gain/accès) et les actions réelles de la
// mission (mêmes boutons Accepter/Refuser que "Mes missions", via
// missionCardActionsHtml) — pour décider et refuser une mission trop
// lointaine sans quitter l'Accueil.
function weekMissionItemHtml(m){
  const c = m.client || {};
  const isAutre = m.type==='autre';
  const nom = isAutre ? escHtml(m.titre||'Mission libre') : ((escHtml((c.prenom||'')+' '+(c.nom||'')).trim())||'Client');
  const adresse = (isAutre || m.adresse_libre) ? (m.adresse_libre||'') : (c.adresse||'');
  // Le créneau part maintenant devant la mission (badge avant l'icône, voir
  // plus bas) plutôt que noyé ici avec l'adresse.
  const metaParts = [adresse?escHtml(adresse):''].filter(Boolean);
  const expanded = STATE.weekExpandedId === m.id;
  let detailHtml = '';
  if(expanded){
    const cp = postalCode(adresse);
    const nbClim = (m.appareil_numeros&&m.appareil_numeros.length) ? m.appareil_numeros.length : (c.quantite||(isAutre?0:1));
    const climTxt = (m.appareil_numeros&&m.appareil_numeros.length) ? `n°${m.appareil_numeros.join(', ')}` : (nbClim?`${nbClim} climatiseur${nbClim>1?'s':''}`:'—');
    const mapsUrl = adresse ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(adresse)}` : '';
    detailHtml = `
      <div class="week-day-detail">
        ${!isAutre&&cp?`<div class="info-row"><span class="info-ic">📮</span><span class="info-label">Secteur</span><span class="info-val">${escHtml(cp)}</span></div>`:''}
        <div class="info-row"><span class="info-ic">${TYPE_ICON[m.type]||'📍'}</span><span class="info-label">Type</span><span class="info-val">${missionTypeLabel(m)}</span></div>
        ${!isAutre?`<div class="info-row"><span class="info-ic">❄️</span><span class="info-label">Climatiseur${nbClim>1?'s':''}</span><span class="info-val">${climTxt}</span></div>`:''}
        ${!isAutre&&c.etage&&c.etage!=='—'?`<div class="info-row"><span class="info-ic">🏢</span><span class="info-label">Étage</span><span class="info-val">${escHtml(c.etage)}${c.ascenseur&&c.ascenseur!=='—'?' · Ascenseur : '+escHtml(c.ascenseur):''}</span></div>`:''}
        ${adresse?`<div class="info-row"><span class="info-ic">📍</span><span class="info-label">Adresse</span><span class="info-val">${escHtml(adresse)}</span></div>`:''}
        ${m.montant_preview?`<div class="info-row"><span class="info-ic">💶</span><span class="info-label">Gain estimé</span><span class="info-val">${Math.round(m.montant_preview/100)}€${c.hors_zone?' · Hors zone':''}${c.express?' · 🚀 Express':''}</span></div>`:''}
        ${c.instructions_acces?`<p class="step-hint">🔑 ${escHtml(c.instructions_acces)}</p>`:''}
        ${m.acces_difficile?`<p class="step-hint">📌 ${escHtml(m.acces_difficile)}</p>`:''}
        ${missionCardActionsHtml(m, mapsUrl, c.tel)}
      </div>`;
  }
  // Un statut "Terminée" ou "Problème" change complètement la lecture de la
  // ligne (ce n'est plus vraiment "à venir") — les autres statuts restent
  // muets ici (déjà couvert par la seule présence dans la liste) pour ne pas
  // surcharger une ligne pensée pour rester compacte.
  const statusLabel = (m.statut==='fait') ? 'Terminée' : (m.statut==='probleme') ? 'Problème' : '';
  return `<div class="week-day-item">
      <div class="week-day-row st-${m.statut}${expanded?' expanded':''}" onclick="toggleWeekMission(${m.id})">
        ${m.creneau?`<span class="week-day-cren">${escHtml(m.creneau)}</span>`:''}
        <span class="ic">${typeIconSvg(m.type,18)}</span>
        <div class="tx"><div class="name">${nom}</div><div class="meta">${metaParts.join(' · ')||missionTypeLabel(m)}</div></div>
        ${statusLabel?`<span class="week-day-status st-${m.statut}">${statusLabel}</span>`:''}
        <span class="chev">›</span>
      </div>${detailHtml}
    </div>`;
}
function toggleWeekMission(id){
  STATE.weekExpandedId = STATE.weekExpandedId===id ? null : id;
  renderDashboard();
}
function selectWeekDay(iso){
  STATE.weekSelectedDate = iso;
  STATE.weekExpandedId = null;
  renderDashboard();
}
function shiftWeekAhead(delta){
  STATE.weekOffset = Math.max(0, (STATE.weekOffset||0) + delta);
  STATE.weekSelectedDate = null; // recalé sur le 1er jour de la nouvelle fenêtre par weekAheadHtml()
  STATE.weekExpandedId = null;
  renderDashboard();
}
// Glisser du doigt sur la bande de jours pour changer de semaine, au lieu de
// devoir viser les flèches ◀▶ — demande d'Aly. Le widget "Ma semaine" est
// réinjecté en entier à chaque rendu (renderDashboard réécrit son HTML), donc
// un addEventListener posé directement dessus serait perdu à chaque
// rafraîchissement ; posé une seule fois sur le document, avec délégation
// (closest('.week-strip')), il survit à tous les rendus suivants.
let _weekSwipeX = null, _weekSwipeY = null;
document.addEventListener('touchstart', e => {
  const strip = e.target.closest('.week-strip');
  if(!strip){ _weekSwipeX = null; return; }
  const t = e.touches[0];
  _weekSwipeX = t.clientX; _weekSwipeY = t.clientY;
}, {passive:true});
document.addEventListener('touchend', e => {
  if(_weekSwipeX == null) return;
  const t = e.changedTouches[0];
  const dx = t.clientX - _weekSwipeX, dy = t.clientY - _weekSwipeY;
  _weekSwipeX = null;
  // Geste net et surtout horizontal (pas un scroll vertical qui a juste
  // dérivé un peu) — 45px minimum pour ne pas confondre avec un tapotement
  // sur un jour de la bande.
  if(Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.5){
    if(dx < 0) shiftWeekAhead(1);
    else if((STATE.weekOffset||0) > 0) shiftWeekAhead(-1);
  }
}, {passive:true});
function renderDashboard(){
  const zone = document.getElementById('dashboard-content');
  const todayStr = todayParisStr();
  // Triée par créneau (même comparateur que "Ma semaine", voir
  // compareByCreneau) — sans ça, l'ordre venait tel quel de l'API (souvent
  // l'ordre de création, sans rapport avec l'heure du rendez-vous) : la carte
  // héros pouvait mettre en avant une mission de 14h et laisser celle de 8h
  // invisible tant que la 1re n'était pas traitée.
  const aFaireAujourd = STATE.missions.filter(m => m.statut==='a_faire' && m.date_prevue===todayStr).sort(compareByCreneau);
  const aFaireTotal   = STATE.missions.filter(m => m.statut==='a_faire');
  // missionEstEnCours (plus bas dans le fichier) inclut aussi "probleme" —
  // sans ça, une mission signalée en problème disparaissait de l'Accueil
  // ("tu es à jour") alors qu'elle reste active et affichée ailleurs.
  const enCours = STATE.missions.filter(missionEstEnCours)
    .sort((a,b) => missionUrgenceRang(a)-missionUrgenceRang(b));
  const countJour = STATE.missions.filter(m => m.date_prevue===todayStr && !['annule','refusee'].includes(m.statut)).length;
  const gainsJour = STATE.missions.filter(m => m.date_prevue===todayStr && !['annule','refusee'].includes(m.statut))
    .reduce((s,m) => s + (m.montant_preview||0), 0);

  const pauseHtml = STATE.en_pause
    ? `<div class="banner-warning">⏸ Tu es en pause — tu ne reçois pas de nouvelles missions. <a href="tel:${ADMIN_CONTACT_TEL}" style="color:#fff;text-decoration:underline">📞 Contacte Aly</a> pour reprendre.</div>`
    : '';

  const heroFor = (m, eyebrow, cta, ctaLabel) => {
    const c = m.client || {};
    const nom = m.type==='autre' ? (m.titre||'Mission libre') : (escHtml((c.prenom||'')+' '+(c.nom||'')).trim()||'Mission');
    const adresse = (m.type==='autre' || m.adresse_libre) ? (m.adresse_libre||'Adresse à confirmer') : (c.adresse||'Adresse à confirmer');
    return `
      <div class="dash-hero">
        <div class="eyebrow">${eyebrow}</div>
        <h2>${m.type==='autre'?escHtml(nom):nom}</h2>
        <p>${typeIconSvg(m.type,14)} ${missionTypeLabel(m)} · 📍 ${escHtml(adresse)}</p>
        ${m.statut==='a_faire'?'':renderStepper(m)}
        <button class="btn btn-blue btn-block" onclick="${cta}">${ctaLabel}</button>
      </div>`;
  };

  // La carte "Ma semaine" en dessous (voir weekAheadHtml) montre aussi le
  // détail du jour sélectionné — sans ce repère, la mission déjà mise en
  // avant ici se répétait une 2e fois juste en dessous dès qu'elle tombait
  // aujourd'hui (même nom, même adresse, deux fois sur le même écran).
  let heroHtml, heroCoversToday = false;
  if(aFaireAujourd.length){
    heroHtml = heroFor(aFaireAujourd[0], aFaireAujourd.length>1?`${aFaireAujourd.length} missions à accepter`:'À accepter maintenant', `openMission(${aFaireAujourd[0].id})`, 'Voir et accepter →');
    heroCoversToday = aFaireAujourd.length <= 1;
  } else if(enCours.length && checklistBlocksMission(enCours[0])){
    // Avant même de proposer "Continuer" sur la mission, le premier geste de
    // la journée reste la checklist — cohérent avec le vrai parcours du
    // livreur (passage au box avant de partir chez le premier client).
    heroHtml = `
      <div class="dash-hero">
        <div class="eyebrow">Avant de démarrer</div>
        <h2 style="display:flex;align-items:center;gap:8px"><svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0"><rect x="5.5" y="4.5" width="13" height="16" rx="2"/><path d="M9 4.5V4a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 4v.5"/><path d="m9 13 2 2 4-4"/></svg>Valider la checklist</h2>
        <p>${enCours.length>1?`${enCours.length} missions t'attendent`:'Une mission t\'attend'} — récupère d'abord ton matériel au box.</p>
        <button class="btn btn-blue btn-block" onclick="openMission(${enCours[0].id})">Valider la checklist →</button>
      </div>`;
    heroCoversToday = enCours.length <= 1;
  } else if(enCours.length){
    heroHtml = heroFor(enCours[0], enCours.length>1?`${enCours.length} missions en cours`:'Mission en cours', `openMission(${enCours[0].id})`, 'Continuer →');
    heroCoversToday = enCours.length <= 1;
  } else if(aFaireTotal.length){
    heroHtml = `
      <div class="dash-hero calm">
        <div class="eyebrow">À venir</div>
        <h2>✅ Rien à faire pour l'instant</h2>
        <p>${aFaireTotal.length} mission${aFaireTotal.length>1?'s':''} à accepter prochainement.</p>
        <button class="btn btn-blue btn-block" onclick="switchTab('missions')">Voir mes missions →</button>
      </div>`;
  } else {
    // Pas de carte ici : rien à faire nulle part, donc rien qui mérite sa
    // propre carte tout en haut — le message "tu es à jour" est intégré
    // directement dans "Ma semaine" ci-dessous (voir weekAheadHtml), pour ne
    // pas répéter la même information deux fois d'affilée sur la page.
    heroHtml = '';
  }
  const allCaughtUp = !aFaireAujourd.length && !enCours.length && !aFaireTotal.length;

  // Tuiles cliquables (vers Mes missions / Mes gains) : ressemblaient déjà à
  // des boutons (fond blanc, ombre) sans rien faire au tap — incohérent avec
  // le reste de l'app (ex. la carte "Checklist validée" juste en dessous).
  const statsHtml = `
    <div class="stat-row">
      <div class="stat-tile tap" onclick="switchTab('missions')"><div class="n"><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;opacity:.5"><rect x="5.5" y="4.5" width="13" height="16" rx="2"/><path d="M9 4.5V4a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 4v.5"/><path d="M9 11h6M9 14.5h6M9 18h3.5"/></svg>${countJour}</div><div class="l">Missions du jour</div></div>
      <div class="stat-tile tap" onclick="switchTab('activite')"><div class="n" style="color:var(--green)"><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;opacity:.6"><rect x="3.5" y="7" width="17" height="12.5" rx="2.2"/><path d="M3.5 10.5h17"/><circle cx="16" cy="14.7" r="1" fill="currentColor" stroke="none"/></svg>${gainsJour?Math.round(gainsJour/100)+' €':'—'}</div><div class="l">Prévu du jour</div></div>
    </div>`;

  // Un seul repère checklist sur toute la page : le "cadran bleu" ci-dessus
  // s'en charge tant qu'elle bloque une mission. Une fois validée, il ne
  // reste rien à faire — un simple badge discret suffit à confirmer, plutôt
  // qu'une carte pleine largeur qui prendrait autant de place que ce qui
  // demande vraiment une action (jamais les deux repères en même temps).
  const checklistCard = (STATE.checklist && STATE.checklist.nb_missions > 0 && STATE.checklist.validated) ? `
    <div style="text-align:center;margin-bottom:14px">
      <span class="pill-badge" style="background:var(--green-bg);color:var(--green);cursor:pointer" onclick="STATE.returnToMission=null;switchTab('checklist')">✅ Checklist validée</span>
    </div>` : '';

  zone.innerHTML = pauseHtml + heroHtml + weekAheadHtml(allCaughtUp, heroCoversToday) + statsHtml + checklistCard;
}

async function loadMissions(){
  show('missions-screen');
  document.getElementById('missions-list').innerHTML = '<p class="empty">Chargement…</p>';
  const ok = await fetchMissions();
  if(ok){ renderMissions(); maybeAutoOpenMission(); }
  else document.getElementById('missions-list').innerHTML = '<p class="empty">Impossible de charger tes missions.</p><button class="btn btn-blue btn-block" style="margin-top:10px" onclick="loadMissions()">↻ Réessayer</button>';
}
// Une seule fois par connexion : si une seule mission attend une action
// (à accepter, ou déjà acceptée/en route), on saute directement dessus au
// lieu de forcer un premier arrêt sur la liste + les filtres — pour un
// chauffeur qui n'a jamais ouvert l'app, "qu'est-ce que je fais maintenant"
// ne doit jamais dépendre de savoir quel onglet regarder. À partir de la
// 2e mission de la journée, ou avec plusieurs en attente, la liste reste la
// meilleure vue (tournée, choix), donc on ne force plus rien.
function maybeAutoOpenMission(){
  if(STATE.autoOpenChecked) return;
  STATE.autoOpenChecked = true;
  const actives = STATE.missions.filter(m => ['a_faire','acceptee','en_route','arrivee'].includes(m.statut));
  if(actives.length === 1) openMission(actives[0].id);
}
// Une notification push pointe désormais vers `?open=<id>` (voir sw.js +
// api/_lib/transporteurNotif.js) — sans ça, taper la notification ramenait
// juste l'app au premier plan sans y naviguer, laissant le livreur chercher
// lui-même la mission concernée dans la liste. Le paramètre est retiré de
// l'URL dès la lecture pour ne jamais rouvrir la même mission sur un
// rechargement ultérieur (retour arrière, refresh manuel...).
function maybeOpenFromNotificationLink(){
  const params = new URLSearchParams(location.search);
  const id  = parseInt(params.get('open'), 10);
  const tab = params.get('tab');
  if(id){
    history.replaceState(null, '', location.pathname);
    if(STATE.missions.some(m => m.id === id)){ openMission(id); return true; }
  }
  if(tab && ['activite','missions','calendrier'].includes(tab)){
    history.replaceState(null, '', location.pathname);
    switchTab(tab);
    return true;
  }
  return false;
}

// ── Actualisation automatique ─────────────────────────────────────────────────
// Sans ça, un livreur qui garde l'app ouverte (le cas normal en journée de
// travail) ne voit une mission qu'on vient de lui assigner qu'en fermant et
// rouvrant l'app — la notification push seule ne suffit pas : la toucher
// remet juste l'onglet au premier plan, elle ne recharge rien dedans (voir
// sw.js, notificationclick ne fait que .focus()).
function isTransporteurBusy(){
  if(document.getElementById('probleme-overlay') || document.getElementById('forgot-overlay') || document.getElementById('celebrate-overlay')) return true;
  const tag = (document.activeElement && document.activeElement.tagName || '').toLowerCase();
  return tag==='input' || tag==='textarea' || tag==='select';
}
async function silentRefreshMissions(){
  try{
    const r = await fetch(API('transporteur-missions'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body:'{}'});
    const d = await r.json();
    if(!r.ok) return;
    STATE.missions = d.missions || [];
    STATE.en_pause = d.en_pause || false;
    STATE.documentsOk = d.documents_ok !== false;
    STATE.transporteurDocuments = d.documents || STATE.transporteurDocuments || {};
    updatePositionTracking();
    updateMissionsBadge();
    if(!document.getElementById('missions-screen').classList.contains('hidden')){
      renderMissions();
    }else if(!document.getElementById('detail-screen').classList.contains('hidden') && STATE.currentMission){
      const m = STATE.missions.find(x => x.id === STATE.currentMission.id);
      if(m){ STATE.currentMission = m; renderDetail(); }
    }
  }catch(e){}
}
function transporteurAutoRefreshTick(){
  if(!STATE.token || isTransporteurBusy()) return;
  silentRefreshMissions();
  if(!document.getElementById('calendrier-screen').classList.contains('hidden')) silentRefreshCalendrier();
}
function startTransporteurAutoRefresh(){
  // Passé de 18s à 2h — retour terrain (2026-07-31) : rechargeait l'écran en
  // cours de lecture bien trop souvent. Le bouton "🔄 Actualiser" permanent
  // (voir #refresh-badge, topbar) couvre le besoin de rafraîchir à la demande.
  if(!window._transpAutoRefresh) window._transpAutoRefresh = setInterval(transporteurAutoRefreshTick, 2*60*60*1000);
}

// ── Grille du parc (lecture seule, repliée en bas de l'Agenda) ─────────────

// scope à la ville du transporteur côté serveur (transporteur-calendrier.js).
// Contrairement à l'admin, les barres ne sont pas cliquables (le transporteur
// n'a pas accès à l'édition d'une réservation) — la vue sert juste à voir
// d'un coup d'œil quel appareil est loué et quand.
const APPAREIL_STATUT_LABEL = {disponible:'Disponible', panne:'En panne', maintenance:'Maintenance', nettoyage:'Nettoyage', loue:'Loué', vendu:'Vendu'};
const APPAREIL_STATUT_CHIP  = {disponible:'actif', panne:'annulee', maintenance:'a_faire', nettoyage:'a_faire', loue:'en_location', vendu:'terminee'};
let RESERVATIONS_CACHE = [];
let STOCK_APPAREILS_CACHE = [];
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
  const el = document.getElementById('parc-gantt');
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
  const headerCellsHtml = dayMeta.map((m,i) => `
    <div class="gantt-cell gantt-head ${dayClass(m)}" style="grid-row:1;grid-column:${i+2}"><span class="gantt-dow">${DOW[m.dow]}</span><span class="gantt-dnum">${new Date(m.d+'T00:00:00Z').getUTCDate()}</span></div>`).join('');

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
      return `<div class="gantt-bar ${cls}" style="grid-row:${rowNum};grid-column:${startIdx+2} / ${endIdx+3}" title="${nom} — ${frDate(r.date_debut)} → ${frDate(r.date_fin)}"><span class="gantt-bar-name">${nom}</span></div>`;
    }).join('');
    return labelHtml + bgCellsHtml + barsHtml;
  }).join('');

  el.innerHTML = `
    <div class="gantt-nav">
      <button class="gantt-nav-btn" onclick="shiftGantt(-7)">◀</button>
      <span class="gantt-range">Du ${frDateShort(GANTT_START)} au ${frDateShort(windowEnd)}</span>
      <button class="gantt-nav-btn" onclick="shiftGantt(7)">▶</button>
      ${GANTT_START!==todayStr?`<button class="gantt-nav-btn" onclick="resetGantt()">Aujourd'hui</button>`:''}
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
async function fetchCalendrier(){
  try{
    const r = await fetch(API('transporteur-calendrier'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body:'{}'});
    const d = await r.json();
    if(!r.ok) return false;
    RESERVATIONS_CACHE = d.reservations || [];
    STOCK_APPAREILS_CACHE = d.appareils || [];
    return true;
  }catch(e){ return false; }
}
// ── Onglet « Agenda » (18/12/2026) ──────────────────────────────────────────
// Avant : la grille du parc copiée de l'admin (appareils × jours), illisible
// sur un téléphone et inutile pour livrer. Maintenant : MES missions des
// 14 prochains jours, jour par jour, et un bouton pour les mettre dans
// l'agenda du téléphone (iPhone / Google, abonnement relu tout seul —
// api/transporteur-agenda.js). La grille du parc reste en bas, repliée.
const AGENDA_JOURS = 14;
function agendaDayLabel(iso, todayStr){
  if(iso===todayStr) return "Aujourd'hui";
  if(iso===_isoAddDays(todayStr,1)) return 'Demain';
  const s = new Date(iso+'T12:00:00').toLocaleDateString('fr-FR',{weekday:'long', day:'numeric', month:'short'});
  return s.charAt(0).toUpperCase()+s.slice(1);
}
function renderAgenda(){
  const el = document.getElementById('calendrier-content');
  if(!el) return;
  const todayStr = todayParisStr();
  const fin = _isoAddDays(todayStr, AGENDA_JOURS-1);
  const ms = (STATE.missions||[]).filter(m => m.date_prevue && m.date_prevue>=todayStr && m.date_prevue<=fin && !['annule','refusee'].includes(m.statut));
  const jours = [...new Set(ms.map(m => m.date_prevue))].sort();
  const relie = localStorage.getItem('locair_agenda_relie')==='1';
  const lignes = jours.map(j => {
    const items = ms.filter(m => m.date_prevue===j).sort(compareByCreneau);
    const total = items.reduce((t,m)=>t+(m.montant_preview||0),0);
    return `
      <div class="ag-day">
        <div class="ag-day-h"><span>${agendaDayLabel(j, todayStr)}</span><span class="ag-day-t">${(total/100).toFixed(0)} €</span></div>
        ${items.map(m => {
          const v = muskVille(m.client?.adresse || m.adresse_libre);
          const fait = m.statut==='fait';
          return `
          <button class="ag-row${fait?' ag-fait':''}" onclick="openMissionFromHistory(${m.id})">
            <span class="ag-ic ag-${m.type}">${fait?'✓':typeIconSvg(m.type,16)}</span>
            <span class="ag-main"><b>${escHtml(m.type==='autre'&&m.titre?m.titre:(TYPE_LABEL[m.type]||m.type))}</b><small>${escHtml([m.creneau, v].filter(Boolean).join(' · '))||'&nbsp;'}</small></span>
            <span class="ag-eur">${((m.montant_preview||0)/100).toFixed(0)} €</span>
          </button>`;
        }).join('')}
      </div>`;
  }).join('');
  el.innerHTML = `
    <button class="ag-sync${relie?' ag-sync-ok':''}" onclick="ajouterAgendaTelephone()">${relie?'✓ Dans l\'agenda de ton téléphone':'📲 Ajouter à mon agenda'}</button>
    ${jours.length ? lignes : `<p class="empty">Rien de prévu pour les 2 prochaines semaines.</p>`}
    <details class="ag-parc" ontoggle="if(this.open) loadParcGantt()">
      <summary>Voir les appareils du parc</summary>
      <div id="parc-gantt"><p class="empty">Chargement…</p></div>
    </details>`;
}
async function ajouterAgendaTelephone(){
  try{
    const r = await fetch(API('transporteur-agenda'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body:'{}'});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    localStorage.setItem('locair_agenda_relie','1');
    const apple = /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent);
    // iPhone : webcal:// ouvre directement « S'abonner au calendrier ».
    // Android / ordinateur : Google Agenda s'abonne avec le même lien.
    location.href = apple ? d.webcal : 'https://calendar.google.com/calendar/r?cid='+encodeURIComponent(d.webcal);
    setTimeout(renderAgenda, 800);
  }catch(e){ showTToast(friendlyErrorMessage(e)); }
}
async function loadCalendrier(){ renderAgenda(); }
async function loadParcGantt(){
  const el = document.getElementById('parc-gantt');
  const ok = await fetchCalendrier();
  if(!document.getElementById('parc-gantt')) return;
  if(ok) renderReservationsCalendrier();
  else el.innerHTML = '<p class="empty">Impossible de charger le parc.</p>';
}
async function silentRefreshCalendrier(){
  renderAgenda();
}

const TYPE_LABEL = {livraison:'Livraison', recuperation:'Récupération', changement:'Remplacement'};
// Mêmes libellés que les boutons de l'écran "Quel est le problème ?"
// (openProbleme) — réutilisés dans "Mon activité" pour que le livreur voie
// directement ce qui s'est passé sur une mission annulée/avec incident.
const PROBLEME_TYPE_LABEL = {
  client_absent: '📵 Client absent', materiel_endommage: '🔧 Matériel endommagé',
  acces_impossible: '🚫 Accès impossible', mauvaise_adresse: '📍 Mauvaise adresse',
  probleme_technique: '⚙️ Problème technique', refus_client: '🙅 Refus client',
  retard: '⏰ Retard important', autre: '❓ Autre problème',
};
const TYPE_ICON  = {livraison:'📦', recuperation:'🔄', changement:'🔁', autre:'🧳'};
// Icônes vectorielles du type de mission — remplace TYPE_ICON (emoji, rendu
// inégal d'un téléphone à l'autre) dans les endroits les plus visibles
// (chantier structurel, demande d'Aly : "les emojis doivent être
// qualitatifs"). TYPE_ICON reste utilisé tel quel là où un simple emoji
// suffit encore (ex. libellés de select, textes d'email) — seul ce qui
// s'affiche en gros dans l'app passe au vectoriel.
const TYPE_ICON_PATHS = {
  livraison:    '<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="M3.3 7 12 12l8.7-5"/><path d="M12 22V12"/>',
  recuperation: '<polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/>',
  changement:   '<polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>',
  autre:        '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/>',
};
const TYPE_ICON_FALLBACK_PATH = '<path d="M21 10c0 7-9 13-9 13S3 17 3 10a9 9 0 0 1 18 0Z"/><circle cx="12" cy="10" r="3"/>';
function typeIconSvg(type, size){
  size = size || 16;
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;vertical-align:-3px">${TYPE_ICON_PATHS[type]||TYPE_ICON_FALLBACK_PATH}</svg>`;
}
const STATUT_LABEL = {a_faire:'Nouvelle', acceptee:'Acceptée', en_route:'En route', arrivee:'Sur place', probleme:'Problème signalé', fait:'Terminée'};
// Label précis selon type + option d'installation
function missionTypeLabel(m){
  if(m.type==='autre') return 'Mission libre';
  if(m.type==='changement') return 'Remplacement';
  if(m.type==='recuperation') return 'Récupération';
  return (m.installation||'').startsWith('Technicien') ? 'Livraison + installation' : 'Livraison';
}

function dateLabelFor(dateStr){
  const today = new Date(); today.setHours(0,0,0,0);
  const d = new Date(dateStr+'T00:00:00');
  const diffDays = Math.round((d-today)/86400000);
  if(diffDays===0) return "📍 Aujourd'hui";
  if(diffDays===1) return '📅 Demain';
  return '📅 ' + d.toLocaleDateString('fr-FR', {weekday:'long', day:'numeric', month:'long'});
}
// Pour une phrase grammaticalement correcte ("prévue demain" / "prévue le
// vendredi 25 juillet"), contrairement à dateLabelFor qui sert de titre de
// section ("📅 Demain").
function futureDateText(dateStr){
  const today = new Date(); today.setHours(0,0,0,0);
  const d = new Date(dateStr+'T00:00:00');
  const diffDays = Math.round((d-today)/86400000);
  if(diffDays===1) return 'demain';
  return 'le ' + d.toLocaleDateString('fr-FR', {weekday:'long', day:'numeric', month:'long'});
}

function missionCardHtml(m){
  const c = m.client || {};
  const isAutre = m.type === 'autre';
  // Une mission acceptée pour plus tard n'est pas "en cours" — le pill doit
  // le dire clairement même hors du filtre "En cours" (ex. vue "À venir"),
  // sinon deux missions au même statut technique ("acceptee") semblent
  // identiques alors que l'une attend son jour et l'autre est vraiment à
  // traiter maintenant.
  const todayStr = todayParisStr();
  const badge = (m.statut === 'acceptee' && m.date_prevue > todayStr) ? 'Programmée' : (STATUT_LABEL[m.statut] || m.statut);
  // Mission acceptée/sur place dont le jour prévu est déjà passé : elle se
  // fond sinon avec les missions du jour même dans "En cours" — un badge
  // d'alerte permet de la repérer d'un coup d'œil dans la liste.
  const isLate = ['acceptee','en_route','arrivee','probleme'].includes(m.statut) && m.date_prevue < todayStr;
  const lateBadge = isLate ? `<span class="mcard-late-badge">⏰ En retard</span>` : '';
  const adresse = (isAutre || m.adresse_libre) ? (m.adresse_libre||'') : (c.adresse||'');
  const mapsUrl = adresse ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(adresse)}` : '';
  // "hors zone" change le tarif payé au livreur (barème dédié, plus élevé) —
  // sans ce badge, deux missions du même type affichaient des montants
  // différents sans explication visible, ce qui pouvait passer pour une
  // erreur.
  const earn = m.montant_preview ? `<span class="mcard-earn">💶 ${Math.round(m.montant_preview/100)}€${c.hors_zone?' <span class="mcard-badge" style="background:var(--amber-bg);color:var(--amber)">Hors zone</span>':''}${c.express?' <span class="mcard-badge" style="background:var(--blue-lt);color:var(--blue)">🚀 Express</span>':''}</span>` : '';
  // La récupération est programmée le lendemain de la fin de location (jamais
  // le jour même) — on garde la vraie date de fin visible à côté, pour ne
  // jamais perdre le repère avec la date de la mission elle-même.
  const finLocationTxt = (m.type==='recuperation' && c.date_fin) ? 'Location jusqu\'au '+new Date(c.date_fin+'T12:00:00').toLocaleDateString('fr-FR',{day:'numeric',month:'short'}) : '';
  // Créneau de récupération mis en évidence à part (pill bleu, comme côté
  // admin) plutôt que noyé dans la ligne meta grise — demandé par Aly : un
  // créneau restreint ("uniquement entre 14h-17h", saisi par l'admin) doit
  // sauter aux yeux dès la liste, pas seulement une fois la mission ouverte,
  // sous peine d'un passage hors créneau chez le client. Livraison/autre
  // gardent l'ancien affichage discret (créneau choisi par le client au
  // checkout, jamais une contrainte imposée après coup) — SAUF Express : le
  // créneau y est un vrai engagement (livraison sous 2h, pas juste une
  // préférence client) et mérite la même mise en évidence, en version
  // "urgente" (pill ambre + heure limite plutôt que la plage complète).
  const creneauEnEvidence = (m.type==='recuperation' || c.express) && m.creneau;
  const expressDeadline = c.express ? String(m.creneau||'').split(/[–-]/).pop().trim() : '';
  const metaParts = [(!creneauEnEvidence && m.creneau)?escHtml(m.creneau):'', (c.etage&&c.etage!=='—')?'Étage '+escHtml(c.etage):'', finLocationTxt].filter(Boolean);
  // Numéro(s) d'unité déjà assignés en stock — pour identifier tout de suite
  // de quel(s) climatiseur(s) il s'agit, sans devoir ouvrir la mission.
  const unitsTxt = (m.appareil_numeros&&m.appareil_numeros.length) ? `n°${m.appareil_numeros.join(', ')}` : '';
  const nom = isAutre ? (m.titre || 'Mission libre') : ((escHtml((c.prenom||'')+' '+(c.nom||'')).trim())||'Client');
  return `
    <div class="mcard st-${m.statut}" onclick="openMission(${m.id})">
      <div class="mcard-name">${isAutre?escHtml(nom):nom}</div>
      <div class="mcard-top">
        <span class="mcard-icon">${typeIconSvg(m.type,15)}</span>
        <span class="mcard-type">${missionTypeLabel(m)}${unitsTxt?` · 🔢 ${unitsTxt}`:''}</span>
        <span class="mcard-badge">${badge}</span>
        ${lateBadge}
        <span style="flex:1"></span>
        ${earn}
      </div>
      <div class="mcard-addr">📍 ${escHtml(adresse||'Adresse à confirmer')}</div>
      ${creneauEnEvidence?(c.express
        ?`<div class="pill-badge pill-badge-urgent" style="margin-top:7px">🚀 À livrer avant ${escHtml(expressDeadline||m.creneau)}</div>`
        :`<div class="pill-badge" style="margin-top:7px">🕐 ${escHtml(m.creneau)}</div>`):''}
      ${metaParts.length?`<div class="mcard-meta">${metaParts.join(' · ')}</div>`:''}
      ${missionCardActionsHtml(m, mapsUrl, c.tel)}
    </div>`;
}
// Actions fusionnées en 1 seule ligne : icônes compactes carte/tél à gauche,
// bouton principal accept à droite, refus réduit à l'essentiel — économise
// une ligne complète par rapport aux 2 rangées séparées précédentes.
function missionCardActionsHtml(m, mapsUrl, tel){
  const mapBtn  = mapsUrl ? `<a class="mcard-icon-btn" href="${mapsUrl}" target="_blank" rel="noopener" onclick="event.stopPropagation()" title="Itinéraire">🗺️</a>` : '';
  if(m.statut !== 'a_faire'){
    // Verrou checklist : pas de bouton d'appel direct depuis la carte tant
    // qu'elle n'est pas validée — sans ça le numéro reste joignable en
    // contournant l'écran verrouillé de renderDetail().
    if(checklistBlocksMission(m)){
      return `<div class="mcard-actions">${mapBtn}<button class="btn btn-grey" style="flex:1;min-width:0" onclick="event.stopPropagation();openMission(${m.id})">🔒 Checklist requise</button></div>`;
    }
    const callBtn = tel ? `<a class="mcard-icon-btn" href="tel:${encodeURIComponent(tel)}" onclick="event.stopPropagation()" title="Appeler">📞</a>` : '';
    // Bouton "Démarrer" explicite seulement pour une mission acceptée
    // démarrable aujourd'hui — le geste qui compte dans la journée du
    // livreur. Les autres cas (acceptée pour plus tard, déjà en cours,
    // problème signalé) gardent la simple ligne d'icônes.
    const todayStr = todayParisStr();
    if(m.statut === 'acceptee' && m.date_prevue === todayStr){
      return `<div class="mcard-actions">${mapBtn}${callBtn}<button class="btn btn-blue" style="flex:1;min-width:0" onclick="event.stopPropagation();openMission(${m.id})">▶️ Démarrer</button></div>`;
    }
    // Mission déjà démarrée (en route ou sur place) : un bouton explicite
    // pour y revenir directement, plutôt que de compter uniquement sur le
    // clic sur la carte entière — sans ça, une mission qu'on vient de
    // quitter via "← Retour" n'a plus rien qui invite clairement à y
    // rentrer à nouveau tant qu'elle n'est pas terminée.
    if(['en_route','arrivee'].includes(m.statut)){
      return `<div class="mcard-actions">${mapBtn}${callBtn}<button class="btn btn-blue" style="flex:1;min-width:0" onclick="event.stopPropagation();openMission(${m.id})">▶️ Reprendre</button></div>`;
    }
    return (mapBtn||callBtn) ? `<div class="mcard-actions">${mapBtn}${callBtn}</div>` : '';
  }
  const callBtn = tel ? `<a class="mcard-icon-btn" href="tel:${encodeURIComponent(tel)}" onclick="event.stopPropagation()" title="Appeler">📞</a>` : '';
  const hasMissionEnCours = isAnotherMissionEnCours(m.id, m.date_prevue);
  if(hasMissionEnCours){
    return `<div class="mcard-actions">${mapBtn}${callBtn}<button class="btn btn-red" style="flex:1;min-width:0" onclick="refuseFromList(${m.id},event)">✖ Non dispo</button></div>`;
  }
  return `<div class="mcard-actions">${mapBtn}${callBtn}<button class="btn btn-green" style="flex:1;min-width:0" onclick="acceptFromList(${m.id},event)">✅ J'accepte</button><button class="btn btn-red" style="flex:0 0 52px" onclick="refuseFromList(${m.id},event)" title="Indisponible">✖</button></div>`;
}
// Une mission acceptée mais pas encore démarrable (date future) ne bloque
// jamais l'acceptation d'une autre mission — seule une mission réellement en
// cours AUJOURD'HUI (accepter n'importe quand, démarrer le jour J) compte.
// Et dans l'autre sens : accepter une mission dont la date prévue est future
// n'est lui-même jamais bloqué par une mission en cours aujourd'hui — ce
// n'est qu'au jour J que la capacité du livreur compte réellement.
function isAnotherMissionEnCours(excludeId, forDate){
  const todayStr = todayParisStr();
  if(forDate && forDate > todayStr) return false;
  return STATE.missions.some(x => x.id!==excludeId && ['acceptee','en_route','arrivee'].includes(x.statut) && x.date_prevue<=todayStr);
}
// Guide de première utilisation — 4 petites étapes qui expliquent ce que
// contient chaque partie de l'appli. Ne s'affiche qu'une seule fois par
// transporteur (flag localStorage, même principe que l'offre Face ID
// ci-dessus) : que ce soit à la 1re connexion par code ou par Face ID, ou au
// 1er retour dans l'appli avec un jeton déjà enregistré.
const ONBOARDING_STEPS = [
  { icon:'🏠', titre:'Accueil', texte:"C'est ta page d'accueil. Tu y vois en un coup d'œil ce que tu as à faire aujourd'hui, et où tu en es cette semaine." },
  { icon:'📋', titre:'Mes missions', texte:"Toutes tes livraisons et récupérations sont ici. Tu peux les accepter, les refuser, ou ouvrir une mission pour voir son détail." },
  { icon:'💶', titre:'Mes gains', texte:"Ici tu vois combien tu as gagné, ce qu'il te reste à toucher, et l'historique de toutes tes missions passées." },
  { icon:'🎓', titre:'Aide', texte:"Ce bouton reste toujours visible en bas de l'écran. Tu y trouves des vidéos courtes pour t'aider, et tu peux nous signaler un problème." },
];
function maybeShowOnboardingGuide(){
  if(!STATE.transporteurId) return;
  if(localStorage.getItem('t_onboarding_seen_'+STATE.transporteurId)) return;
  showOnboardingStep(0);
}
function showOnboardingStep(i){
  const s = ONBOARDING_STEPS[i];
  const dernier = i === ONBOARDING_STEPS.length - 1;
  let overlay = document.getElementById('onboarding-overlay');
  if(!overlay){
    overlay = document.createElement('div');
    overlay.className = 'overlay';
    overlay.id = 'onboarding-overlay';
    document.body.appendChild(overlay);
  }
  overlay.innerHTML = `
    <div class="sheet" style="text-align:center">
      <div style="font-size:44px;margin-bottom:10px">${s.icon}</div>
      <h1 style="margin-bottom:8px">${s.titre}</h1>
      <p class="sub" style="margin-bottom:22px">${s.texte}</p>
      <div style="display:flex;justify-content:center;gap:6px;margin-bottom:20px">
        ${ONBOARDING_STEPS.map((_,idx) => `<span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:${idx===i?'var(--blue)':'var(--rule)'}"></span>`).join('')}
      </div>
      <button class="btn btn-blue btn-block" onclick="${dernier ? 'closeOnboardingGuide()' : `showOnboardingStep(${i+1})`}">${dernier ? "C'est parti !" : 'Suivant →'}</button>
      ${!dernier ? `<button class="btn btn-grey btn-block" style="margin-top:8px" onclick="closeOnboardingGuide()">Passer</button>` : ''}
    </div>`;
}
function closeOnboardingGuide(){
  if(STATE.transporteurId) localStorage.setItem('t_onboarding_seen_'+STATE.transporteurId, '1');
  document.getElementById('onboarding-overlay')?.remove();
  // Le prompt notifications, reporté pour ne pas s'empiler par-dessus ce
  // guide (voir promptPushPermission), prend le relais maintenant qu'il
  // n'y a plus qu'un seul écran à la fois.
  if(STATE._pendingPushAfterOnboarding){
    const { reg, publicKey } = STATE._pendingPushAfterOnboarding;
    STATE._pendingPushAfterOnboarding = null;
    promptPushPermission(reg, publicKey);
  }
}
function acceptFromList(id, ev){ if(ev)ev.stopPropagation(); STATE.currentMission = STATE.missions.find(m=>m.id===id); doAction('accepter'); }
function refuseFromList(id, ev){ if(ev)ev.stopPropagation(); STATE.currentMission = STATE.missions.find(m=>m.id===id); confirmerIndisponible(); }
// Refuser une mission a un vrai impact (réattribution à un collègue, ou
// alerte à Aly si personne n'est disponible) — une confirmation simple
// évite un tap accidentel qui ferait perdre la mission pour rien.
function confirmerIndisponible(){
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  overlay.id = 'confirm-indispo-overlay';
  overlay.innerHTML = `
    <div class="sheet">
      <h1 style="margin-bottom:10px">Confirmer ?</h1>
      <p class="sub" style="margin-bottom:18px">Cette mission sera proposée à un autre transporteur — ou signalée à Aly si personne n'est disponible.</p>
      <button class="btn btn-red btn-block" onclick="document.getElementById('confirm-indispo-overlay').remove(); doAction('indisponible');">❌ Oui, je ne suis pas disponible</button>
      <button class="btn btn-grey btn-block" style="margin-top:8px" onclick="document.getElementById('confirm-indispo-overlay').remove()">Annuler</button>
    </div>`;
  document.body.appendChild(overlay);
}

// Capacité réaliste d'un livreur : jusqu'à 10 missions/jour — même
// Un seul bloc de statut compact (au lieu de bandeaux pleine largeur
// empilés) : la barre "Ta journée" reste la pièce maîtresse, les rappels
// "à accepter"/"en cours" deviennent de petites puces cliquables juste en
// dessous — visibles sans dominer l'écran. Capacité réaliste d'un livreur :
// jusqu'à 10 missions/jour — même référence que côté admin, pour que la
// barre affichée soit cohérente des deux côtés.
const MISSIONS_CIBLE_JOUR = 10;
// Volontairement sobre : les puces de rappel ("X à accepter", "Y en cours")
// qui existaient ici en plus faisaient doublon avec les badges déjà affichés
// sur les filtres juste en dessous (Accepter/En cours) — et l'info est déjà
// donnée sur l'Accueil avant même d'arriver sur cet écran. Ne reste que ce
// qui n'existe nulle part ailleurs : la pause et la barre de la journée.
function renderTranspBanner(){
  const zone = document.getElementById('transp-banner-zone');
  if(!zone) return;
  const todayStr = todayParisStr();
  const countJour = STATE.missions.filter(m => m.date_prevue===todayStr && !['annule','refusee'].includes(m.statut)).length;

  const pauseHtml = STATE.en_pause
    ? `<div class="banner-warning">⏸ Tu es actuellement en pause — tu ne recevras pas de nouvelles missions. <a href="tel:${ADMIN_CONTACT_TEL}" style="color:#fff;text-decoration:underline">📞 Contacte Aly</a> pour reprendre.</div>`
    : '';

  const progressHtml = countJour ? (() => {
    const pct = Math.min(100, Math.round(countJour/MISSIONS_CIBLE_JOUR*100));
    const over = countJour > MISSIONS_CIBLE_JOUR;
    return `
      <div class="dp-top"><span>Ta journée</span><span>${countJour} / ${MISSIONS_CIBLE_JOUR} missions</span></div>
      <div class="dp-bar"><div class="dp-fill ${over?'over':''}" style="width:${pct}%"></div></div>`;
  })() : '';

  zone.innerHTML = pauseHtml + (progressHtml ? `<div class="day-progress">${progressHtml}</div>` : '');
}

// Par défaut sur "En cours" — c'est la question que se pose le livreur en
// ouvrant l'app : "qu'est-ce que je dois faire maintenant". "Accepter" a son
// propre badge sur l'onglet Missions du bas pour attirer l'œil quand il y a
// une réponse à donner, pas besoin d'en faire l'écran par défaut. L'ancien
// filtre "Toutes" a été retiré : il mélangeait "à accepter" et "à venir" (une
// mission déjà acceptée mais pas encore due) dans le même tas, et un livreur
// qui cherchait une mission déjà acceptée pour dans 3 jours ne la trouvait
// nulle part ailleurs — d'où l'onglet dédié "À venir" ci-dessous.
let MISSION_FILTER = 'en_cours';
const MISSION_FILTER_STATUTS = {
  nouvelle: ['a_faire'],
  terminee: ['fait'],
};
const MISSION_FILTER_EMPTY = {
  nouvelle: 'Aucune mission à accepter pour l\'instant. 👍',
  en_cours: 'Aucune mission en cours.',
  a_venir:  'Aucune mission à venir pour l\'instant.',
  terminee: 'Aucune mission terminée récemment.',
};
function setMissionFilter(f){
  MISSION_FILTER = f;
  POSTAL_FILTER = null; // change de statut = on repart sur tous les secteurs
  document.querySelectorAll('#mission-filters button').forEach(b => b.classList.toggle('on', b.dataset.f===f));
  renderMissions();
}
// Tri par urgence — généralise le tri par gravité déjà fait sur le Stock
// (pannes/maintenance en tête) : ce qui demande une action MAINTENANT passe
// toujours avant le reste, plutôt qu'un ordre chronologique brut qui mélange
// un problème signalé aujourd'hui avec une livraison tranquille dans 3
// semaines simplement parce que la date de celle-ci tombe avant en tri texte.
function missionUrgenceRang(m){
  const todayStr = todayParisStr();
  const dueToday = m.date_prevue <= todayStr;
  if(m.statut==='probleme') return 0;
  if(m.statut==='arrivee') return 1;
  // 'en_route' oublié ici pendant longtemps (même classe de bug que
  // missionEstEnCours) : sans ce cas, une mission activement en cours de
  // trajet retombait sur le rang par défaut (6, celui de "fait") et se
  // retrouvait triée tout en bas de la liste, mélangée aux missions déjà
  // terminées — alors que c'est la plus urgente après "sur place".
  if(m.statut==='en_route') return 2;
  if(m.statut==='acceptee' && dueToday) return 3;
  if(m.statut==='a_faire' && dueToday) return 4;
  if(m.statut==='acceptee') return 5;
  if(m.statut==='a_faire') return 6;
  return 7; // fait
}
function filteredMissions(){
  let list;
  if(MISSION_FILTER === 'en_cours') list = STATE.missions.filter(missionEstEnCours);
  // "À venir" = le complément exact de "En cours" côté missions acceptées :
  // déjà dit oui, mais pas encore due aujourd'hui (voir missionEstEnCours).
  else if(MISSION_FILTER === 'a_venir') list = STATE.missions.filter(m => m.statut === 'acceptee' && !missionEstEnCours(m));
  else{
    const statuts = MISSION_FILTER_STATUTS[MISSION_FILTER];
    list = statuts ? STATE.missions.filter(m => statuts.includes(m.statut)) : STATE.missions.slice();
  }
  // Le créneau départage à égalité d'urgence/date — via compareByCreneau
  // (tri par heure de début détectée, pas alphabétique) : un simple
  // localeCompare mettait "14h-16h" avant "8h-10h" (le caractère '1' passe
  // avant '8'), exactement le bug déjà corrigé pour "Ma semaine" mais oublié
  // ici, sur l'écran le plus consulté de la journée.
  return list.sort((a,b) => missionUrgenceRang(a)-missionUrgenceRang(b)
    || a.date_prevue.localeCompare(b.date_prevue) || compareByCreneau(a,b));
}

// Filtre secondaire par code postal — pour que le livreur retrouve sa
// tournée d'un secteur en un coup d'œil sans dérouler toute la liste.
let POSTAL_FILTER = null;
function setPostalFilter(cp){
  POSTAL_FILTER = (POSTAL_FILTER === cp) ? null : cp;
  renderMissions();
}
function renderPostalFilter(missionsForStatut){
  const zone = document.getElementById('postal-filters');
  if(!zone) return;
  const codes = [...new Set(missionsForStatut.map(m => postalCode((m.client||{}).adresse)).filter(Boolean))].sort();
  if(codes.length < 2){ zone.classList.add('hidden'); zone.innerHTML=''; return; }
  zone.classList.remove('hidden');
  zone.innerHTML = `<button class="${POSTAL_FILTER?'':'on'}" onclick="setPostalFilter(null)">Tous secteurs</button>`
    + codes.map(cp => `<button class="${POSTAL_FILTER===cp?'on':''}" onclick="setPostalFilter('${cp}')">📮 ${cp}</button>`).join('');
}

function renderMissions(){
  const wrap = document.getElementById('missions-list');
  const tourZone = document.getElementById('tour-zone');
  renderTranspBanner();
  if(MISSION_FILTER==='terminee') markTermineeSeen();
  const byStatut = filteredMissions();
  // Le secteur sélectionné peut disparaître entre deux rafraîchissements (sa
  // dernière mission a changé de statut pendant que le livreur regardait
  // autre chose) — sans ce reset, le tiroir se cache dès qu'il reste moins de
  // 2 secteurs (voir renderPostalFilter), bouton "Tous secteurs" compris, et
  // le livreur se retrouve bloqué sur "Aucune mission dans ce secteur." sans
  // rien à taper pour en sortir.
  if(POSTAL_FILTER && !byStatut.some(m => postalCode((m.client||{}).adresse) === POSTAL_FILTER)){
    POSTAL_FILTER = null;
  }
  renderPostalFilter(byStatut);
  const visible = POSTAL_FILTER ? byStatut.filter(m => postalCode((m.client||{}).adresse) === POSTAL_FILTER) : byStatut;
  if(!visible.length){
    tourZone.innerHTML='';
    document.getElementById('tools-group')?.classList.add('hidden');
    wrap.innerHTML = `<p class="empty">${POSTAL_FILTER ? 'Aucune mission dans ce secteur.' : MISSION_FILTER_EMPTY[MISSION_FILTER]}</p>`;
    return;
  }

  // La tournée en itinéraire Google Maps ne porte que sur AUJOURD'HUI — des
  // missions à des dates différentes ne doivent jamais être mélangées dans
  // un même trajet. La carte elle-même (juste en dessous), en revanche,
  // porte sur TOUTES les missions actives quelle que soit leur date : le
  // livreur reste autonome sur l'organisation de sa tournée et doit pouvoir
  // repérer où se trouvent ses prochaines missions bien avant le jour J,
  // indépendamment de la checklist (qui ne bloque jamais la carte).
  const todayStr = todayParisStr();
  const todayActives = STATE.missions.filter(m => m.date_prevue===todayStr && m.client && m.client.adresse && ['a_faire','acceptee','en_route','arrivee','probleme'].includes(m.statut));
  let zoneHtml = '';
  if(todayActives.length > 1){
    // Trie par code postal avant de construire l'itinéraire : sans vraie API de
    // routage (payante), regrouper les arrêts du même secteur reste la
    // meilleure approximation gratuite d'un ordre efficace.
    const sortedActives = [...todayActives].sort((a,b) => (postalCode(a.client.adresse)||'').localeCompare(postalCode(b.client.adresse)||''));
    const stops = sortedActives.map(m => m.client.adresse);
    const last = encodeURIComponent(stops[stops.length-1]);
    const waypoints = encodeURIComponent(stops.slice(0,-1).join('|'));
    const url = `https://www.google.com/maps/dir/?api=1&destination=${last}${waypoints?('&waypoints='+waypoints):''}&travelmode=driving`;
    zoneHtml += `<a class="tour-btn" href="${url}" target="_blank" rel="noopener">🧭 Voir la tournée d'aujourd'hui (ordre suggéré, pas obligatoire)</a>`;
  }
  if(allActiveMissionsWithAddress().length > 1){
    zoneHtml += `<button class="tour-btn tour-btn-alt" onclick="openDayMap()">🗺️ Voir sur la carte</button>`;
  }
  tourZone.innerHTML = zoneHtml;

  // Le tiroir "Secteurs" range un contrôle utilisé seulement de temps en
  // temps (plusieurs secteurs actifs le même jour) — même principe que le
  // menu ☰ de l'admin qui range la navigation secondaire au lieu de tout
  // étaler à l'écran. Les boutons de tournée (#tour-zone), eux, sont hors de
  // ce tiroir : utiles presque tous les jours, ils restent toujours visibles.
  const toolsGroup = document.getElementById('tools-group');
  if(toolsGroup){
    const postalZone = document.getElementById('postal-filters');
    const hasPostal = postalZone && !postalZone.classList.contains('hidden');
    toolsGroup.classList.toggle('hidden', !hasPostal);
  }

  // Regroupées par date : une mission peut arriver la veille pour le
  // lendemain, bien à l'avance, ou de dernière minute pour aujourd'hui.
  // Le jour même, on sépare installations et récupérations — c'est ainsi
  // qu'une tournée se planifie concrètement, pas mission par mission. Et à
  // l'intérieur, par code postal (déjà dans l'adresse) pour repérer d'un
  // coup d'œil les missions dans le même secteur.
  const groups = {};
  visible.forEach(m => { (groups[m.date_prevue] = groups[m.date_prevue] || []).push(m); });
  const dates = Object.keys(groups).sort();

  wrap.innerHTML = dates.map(dateStr => {
    const items = groups[dateStr];
    if(dateStr === todayStr){
      const installs    = items.filter(m => m.type==='livraison');
      const pickups     = items.filter(m => m.type==='recuperation');
      const changements = items.filter(m => m.type==='changement');
      const autres      = items.filter(m => m.type==='autre');
      return `<div class="section-title">${dateLabelFor(dateStr)}</div>`
        + (installs.length?`<div class="section-title" style="font-size:11px;margin:14px 2px 8px">📦 Livraisons (${installs.length})</div>${missionsByPostalHtml(installs)}`:'')
        + (pickups.length?`<div class="section-title" style="font-size:11px;margin:14px 2px 8px">🔄 Récupérations (${pickups.length})</div>${missionsByPostalHtml(pickups)}`:'')
        + (changements.length?`<div class="section-title" style="font-size:11px;margin:14px 2px 8px">🔁 Remplacements (${changements.length})</div>${missionsByPostalHtml(changements)}`:'')
        + (autres.length?`<div class="section-title" style="font-size:11px;margin:14px 2px 8px">🧳 Missions libres (${autres.length})</div>${missionsByPostalHtml(autres)}`:'');
    }
    return `<div class="section-title">${dateLabelFor(dateStr)}</div>` + items.map(missionCardHtml).join('');
  }).join('');
}

function postalCode(adresse){
  const m = String(adresse||'').match(/\b(\d{5})\b/);
  return m ? m[1] : null;
}
function missionsByPostalHtml(items){
  const groups = {};
  items.forEach(m => { const cp = postalCode((m.type==='autre' || m.adresse_libre) ? m.adresse_libre : (m.client||{}).adresse) || 'Autre'; (groups[cp] = groups[cp] || []).push(m); });
  const codes = Object.keys(groups);
  // Un seul secteur dans le groupe : le sous-titre code postal n'apporte rien
  // (même seuil que renderPostalFilter, qui masque déjà son propre filtre
  // dans ce cas) — évite un empilement de 3 niveaux de titre pour 1 carte.
  if(codes.length < 2) return items.map(missionCardHtml).join('');
  // Trie les groupes par l'urgence du pire cas qu'ils contiennent (ex. un
  // problème signalé) plutôt que par ordre alphabétique du code postal —
  // sinon un secteur "06100" passe toujours avant "06200" même s'il contient
  // la mission la plus urgente de la journée.
  const rangFor = cp => Math.min(...groups[cp].map(missionUrgenceRang));
  return codes.sort((a,b) => rangFor(a)-rangFor(b) || a.localeCompare(b)).map(cp => `
    <div class="section-title" style="font-size:10px;color:var(--grey-soft);margin:8px 2px 6px;text-transform:none;letter-spacing:normal">📮 ${escHtml(cp)} (${groups[cp].length})</div>
    ${groups[cp].map(missionCardHtml).join('')}`).join('');
}

// Le geste "ouvrir une mission" (carte, bouton Démarrer/Continuer, CTA de
// l'Accueil) passe toujours par ici — le verrou checklist s'y intercepte une
// bonne fois pour toutes plutôt que d'être dupliqué à chaque point d'entrée.
// Tant qu'elle n'est pas validée ce jour-là, une popup s'affiche PAR-DESSUS
// (le transporteur ne quitte jamais son geste "ouvrir la mission") ; une
// fois cochée, on enchaîne directement sur la fiche client/la carte — jamais
// reproposée ensuite pour une autre mission de la même journée.
function openMission(id){
  STATE.currentMission = STATE.missions.find(m => m.id === id);
  if(!STATE.currentMission) return;
  STATE.wizardViewIdx = null; // toujours ouvrir sur l'étape réelle en cours, jamais celle laissée par une consultation précédente
  if(checklistBlocksMission(STATE.currentMission)){
    openChecklistPopup(() => { renderDetail(); show('detail-screen'); });
    return;
  }
  renderDetail();
  show('detail-screen');
}

function actionBtnsForMission(m){
  const c = m.client || {};
  if(m.statut === 'a_faire'){
    // Accepter une mission n'est pas la démarrer : ça peut se faire à
    // n'importe quel moment, même bien à l'avance (ex. accepter aujourd'hui
    // une mission du 25 juillet). Seul le démarrage effectif sur place (plus
    // bas) est bloqué avant le jour prévu.
    // Une mission en cours (acceptée/arrivée) doit être terminée avant d'en
    // accepter une autre — une mission mise en "problème" ne bloque plus rien,
    // le livreur peut y revenir plus tard dans la journée.
    const hasMissionEnCours = isAnotherMissionEnCours(m.id, m.date_prevue);
    if(hasMissionEnCours){
      // Mission "à faire" qui a déjà eu un incident (ex. client injoignable,
      // voir étape Arrivée) : le client a pu rappeler directement le
      // transporteur entretemps (pas de bureau intermédiaire) — proposer de
      // basculer dessus plutôt que de terminer sa mission actuelle d'abord.
      return `
        <div class="info-box"><p>🔒 Termine ta mission en cours avant d'accepter celle-ci.</p></div>
        ${m.incident_id?`<button class="btn btn-amber btn-block" style="margin-bottom:8px" onclick="handleClientDisponible(${m.id})">📞 Client a rappelé — je m'en occupe</button>`:''}
        <button class="btn btn-red" onclick="confirmerIndisponible()">❌ INDISPONIBLE</button>`;
    }
    return `
      <button class="btn btn-green" onclick="doAction('accepter')">✅ J'ACCEPTE LA MISSION</button>
      <button class="btn btn-red" onclick="confirmerIndisponible()">❌ INDISPONIBLE</button>`;
  }
  // Une mission acceptée ne peut être démarrée (photo/vidange/étapes sur
  // place) que le jour prévu, jamais en avance — le bouton "⏪ Faire plus
  // tard" (en haut de l'écran) reste la seule action possible avant ça.
  if((m.statut === 'acceptee' || m.statut === 'en_route' || m.statut === 'arrivee')){
    const todayStr = todayParisStr();
    if(m.date_prevue > todayStr){
      return `<div class="info-box"><p>📅 Tu as accepté cette mission — tu pourras la démarrer ${futureDateText(m.date_prevue)}.</p></div>`;
    }
    // Mission libre : pas d'assistant étape par étape (pas de photo/vidange à
    // faire), juste "Terminé" ou "Problème" une fois sur place le jour J.
    if(m.type === 'autre'){
      return `
        <button class="btn btn-green" onclick="doAction('autre_ok')">✅ TERMINÉ</button>
        <button class="btn btn-amber" onclick="openProbleme()">⚠️ PROBLÈME</button>`;
    }
  }
  // Une fois acceptée et le jour J arrivé, le parcours sur place passe par
  // l'assistant étape par étape (missionWizardHtml, plus bas) — une action
  // par écran, comme le tunnel de réservation du site public. Ne reste ici
  // que ce qui est en dehors de ce parcours.
  if(m.statut === 'probleme'){
    return `<div class="probleme-box"><p>⏳ Problème signalé. Aly va te recontacter — n'improvise rien avec le client.</p></div>`;
  }
  return '';
}

// ── Parcours mission étape par étape ────────────────────────────────────────
// Objectif d'Aly : le moins de réflexion possible pour le livreur sur le
// terrain — une action à la fois, une validation, puis l'écran suivant,
// jusqu'à l'écran final de fin de mission (la célébration existante,
// showCelebration). Même principe que le tunnel de réservation du site
// public (index.html) : un intitulé d'étape + une barre de progression en
// haut, un seul geste à faire par écran.
//
// L'étape courante se déduit des données réelles de la mission (statut
// en_route/arrivee, vidange faite ? preuve envoyée ?) plutôt que d'un
// compteur séparé à tenir à jour à la main — après chaque action (commencer,
// arriver, upload, vidange...) un simple renderDetail() retombe
// automatiquement sur la bonne étape.
function missionStepDefs(m){
  // Mode « 3 écrans » (décidé le 17/12/2026, maquette Figma « Mode Musk ·
  // Livreur ») : livraison = Je pars → Scanner → Signature (signer finit la
  // mission) ; récupération = Je pars → Scanner → État (un toucher finit la
  // mission). Plus d'écran « Arrivée » : le scan prouve qu'on est sur place.
  if(isMuskMission(m)){
    return m.type === 'livraison'
      ? [{key:'route', title:'Je pars'}, {key:'qr', title:'Scanner'}, {key:'signature', title:'Signature'}]
      : [{key:'route', title:'Je pars'}, {key:'qr', title:'Scanner'}, {key:'etat', title:'État'}];
  }
  const steps = [{key:'route', title:'En route'}, {key:'arrivee', title:'Arrivée'}];
  // 'qr' : scan du QR collé sur le climatiseur, pour confirmer que c'est bien
  // le bon appareil — demandé par Aly, dans cet ordre précis : scan PUIS
  // signature du client (livraison), scan dès l'arrivée côté retour (rien à
  // signer à la récupération). Voir qrStepAttendus()/qrScanStepHtml().
  if(m.type === 'livraison') steps.push({key:'qr', title:'Climatiseur'}, {key:'signature', title:'Signature'});
  else if(m.type === 'recuperation') steps.push({key:'qr', title:'Climatiseur'}, {key:'vidange', title:'Vidange'});
  else if(m.type === 'changement') steps.push({key:'ancien', title:'Ancien appareil'}, {key:'vidange', title:'Vidange'}, {key:'nouveau', title:'Nouvel appareil'});
  steps.push({key:'final', title:'Terminer'});
  return steps;
}
function missionStepDoneFlag(m, key){
  if(key==='vidange') return Boolean(m.vidange_ok);
  // 'qr' sert aux deux sens : livraison = sortie (n'importe quel appareil,
  // affecté par le scan), récupération = rentrée (vérifie l'appareil livré).
  if(key==='qr') return m.type==='livraison' ? sortieScanDone(m) : qrStepDone(m);
  if(key==='nouveau') return sortieScanDone(m);
  if(key==='signature') return Boolean(m.signature_client_ok);
  if(key==='ancien') return changementAncienStepDone(m);
  return false;
}
function missionStepIndex(m, steps){
  if(m.statut === 'acceptee') return 0;
  if(isMuskMission(m)){
    let i = 1;
    while(i < steps.length-1 && missionStepDoneFlag(m, steps[i].key)) i++;
    return i;
  }
  if(m.statut === 'en_route') return 1;
  let idx = 2;
  while(idx < steps.length-1 && missionStepDoneFlag(m, steps[idx].key)) idx++;
  return idx;
}
// "Suivant" depuis "En route"/"Arrivée" enregistre réellement l'heure de
// départ/arrivée côté serveur (statut en_route puis arrivee) — visible côté
// admin, pas juste un repère local.
function goToNextStepFromRoute(){
  doAction('commencer');
}
function goToNextStepFromArrivee(){
  doAction('arriver');
}
// `idx` : étape affichée à l'écran (peut être une étape déjà passée, voir
// goToPreviousWizardStep()). `idxReal` : étape réellement atteinte par la
// mission (missionStepIndex, dérivée de l'état persisté) — toujours >= idx.
// Le livreur garde la main pour revoir une étape passée (infos client,
// photo à refaire, SMS au numéro de secours...) sans perdre le fil de
// l'étape où il en est vraiment.
const WIZ_CHECK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" width="13" height="13"><polyline points="20 6 9 17 4 12"/></svg>';
function missionWizardProgressHtml(steps, idx, idxReal){
  // Toutes les étapes sont listées d'un coup (comme .modal-sidebar du site) :
  // done = coche bleue, en cours = pastille navy, à venir = pastille grise.
  // Les étapes déjà passées (i<=idxReal) restent cliquables pour les revoir
  // (infos client, photo à refaire...) sans jamais pouvoir sauter en avant
  // vers une étape pas encore atteinte.
  const itemsHtml = steps.map((s, i) => {
    const state = i < idx ? 'done' : (i === idx ? 'cur' : 'pnd');
    const clickable = i <= idxReal && i !== idx;
    const dotContent = state === 'done' ? WIZ_CHECK_SVG : String(i + 1);
    const connHtml = i > 0 ? `<div class="wiz-step-conn${i <= idx ? ' wsc-done' : ''}"></div>` : '';
    return `${connHtml}
      <div class="wiz-step-item wsi-${state}${clickable ? ' wsi-clickable' : ''}"${clickable ? ` onclick="goToWizardStep(${i})"` : ''}${state === 'cur' ? ' aria-current="step"' : ''}>
        <div class="wiz-step-dot wsd-${state}">${dotContent}</div>
        <span class="wiz-step-name">${escHtml(s.title)}</span>
      </div>`;
  }).join('');
  // Le bouton "← Retour" en haut de l'écran (handleDetailBack) fait déjà
  // reculer d'une étape quand on en a consulté une passée — cliquer sur
  // l'étape réelle dans la liste ci-dessus fait pareil directement, ce
  // bouton reste pour le cas où elle n'est pas visible à l'écran (liste
  // longue) sans avoir à remonter.
  const resumeBtn = idx < idxReal
    ? `<button class="btn btn-blue" style="width:100%;font-size:12.5px;padding:8px;margin-top:6px" onclick="goToCurrentWizardStep()">↻ Revenir à "${escHtml(steps[idxReal].title)}"</button>` : '';
  return `
    <div class="wiz-steps">${itemsHtml}</div>
    ${resumeBtn}`;
}
// Saute directement à une étape déjà atteinte (clic sur la liste des étapes
// ci-dessus) — jamais au-delà de idxReal, même logique de garde-fou que
// goToPreviousWizardStep/goToCurrentWizardStep.
function goToWizardStep(i){
  const m = STATE.currentMission;
  if(!m) return;
  const steps = missionStepDefs(m);
  const idxReal = missionStepIndex(m, steps);
  STATE.wizardViewIdx = Math.max(0, Math.min(i, idxReal));
  renderDetail();
}
// Navigue vers l'étape juste avant celle actuellement affichée — jamais en
// dessous de 0. Ne modifie rien côté serveur, seulement ce qui est affiché :
// missionStepIndex() (l'étape réellement atteinte) reste inchangée.
function goToPreviousWizardStep(){
  const m = STATE.currentMission;
  if(!m) return;
  const steps = missionStepDefs(m);
  const idxReal = missionStepIndex(m, steps);
  const cur = STATE.wizardViewIdx==null ? idxReal : STATE.wizardViewIdx;
  STATE.wizardViewIdx = Math.max(0, cur-1);
  renderDetail();
}
// Abandonne la consultation d'une étape passée et retombe sur l'étape
// réellement en cours.
function goToCurrentWizardStep(){
  STATE.wizardViewIdx = null;
  renderDetail();
}
// Bouton "← Retour" en haut de l'écran détail : à l'intérieur du parcours
// étape par étape, recule d'abord d'une étape (infos client, photo à
// refaire, SMS au numéro de secours... — le livreur garde la main pour
// revoir n'importe quelle étape déjà passée) ; seulement une fois revenu à
// la toute première étape, "← Retour" quitte réellement la mission vers la
// liste. Même calcul isWizard/idx que renderDetail() (dupliqué ici plutôt
// que stocké sur STATE, pour rester une pure fonction de la mission
// courante — aucun risque de désynchronisation).
function handleDetailBack(){
  const m = STATE.currentMission;
  if(m){
    const enCours = ['acceptee','en_route','arrivee'].includes(m.statut);
    const todayStr = todayParisStr();
    const isWizard = enCours && m.date_prevue<=todayStr && ['livraison','recuperation','changement'].includes(m.type);
    if(isWizard){
      const steps = missionStepDefs(m);
      const idxReal = missionStepIndex(m, steps);
      const idx = Math.min(STATE.wizardViewIdx==null ? idxReal : STATE.wizardViewIdx, idxReal);
      if(idx > 0){ goToPreviousWizardStep(); return; }
    }
  }
  backToMissions();
}
function wizardStepBodyHtml(m, infoRows, key, mapsUrl){
  if(key === 'route'){
    const numeros = m.appareil_numeros||[];
    const plural = numeros.length>1;
    // Étage affiché en tout premier, dès cette étape "En route" (donc avant
    // même d'avoir quitté le box) — demandé par Aly : le livreur doit savoir
    // à quel étage il va pour s'organiser (diable, renfort...) avant de
    // partir, pas seulement une fois arrivé chez le client. Repris plus loin
    // dans infoRows (fiche complète) : redondance volontaire, même logique
    // que le badge climatiseur déjà dupliqué à travers les étapes.
    // (Réintégré le 2026-08-03 : ce bloc avait disparu suite à un mauvais
    // merge/rebase le jour même de son ajout.)
    const cRoute = m.client || {};
    const etageHtml = (cRoute.etage && cRoute.etage!=='—') ? `
      <div class="pickup-card" style="margin-bottom:12px">
        <span class="pickup-card-ic"><svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 22V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v18"/><path d="M3 22h18"/><path d="M9 8h1M14 8h1M9 12h1M14 12h1M9 16h1M14 16h1"/></svg></span>
        <div class="pickup-card-body">
          <div class="pickup-card-label">Étage chez le client</div>
          <div class="pickup-card-nums">${escHtml(cRoute.etage)}</div>
          ${(cRoute.ascenseur && cRoute.ascenseur!=='—')?`<div class="pickup-card-extra">Ascenseur : ${escHtml(cRoute.ascenseur)}</div>`:''}
        </div>
      </div>` : '';
    // Livraison ET remplacement : dans les deux cas, il faut passer par le
    // stock avant de partir — la récupération, elle, n'a rien à choisir en
    // stock (on ramène ce qui est déjà chez le client), donc pas d'encart ici.
    const needsPickup = m.type==='livraison' || m.type==='changement';
    // Depuis le scan libre en stock (Aly, 2026-10-14), ce numéro n'est plus
    // qu'une suggestion (le dernier connu/pré-assigné) — le transporteur
    // peut prendre n'importe quel appareil disponible, seul le scan à
    // l'étape suivante fait vraiment foi (voir sortieScanStepHtml).
    const pickupHtml = needsPickup ? (numeros.length ? `
      <div class="pickup-card">
        <span class="pickup-card-ic"><svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="2" x2="12" y2="22"/><line x1="4.5" y1="7" x2="19.5" y2="17"/><line x1="19.5" y1="7" x2="4.5" y2="17"/></svg></span>
        <div class="pickup-card-body">
          <div class="pickup-card-label">${plural?'Climatiseurs suggérés':'Climatiseur suggéré'}</div>
          <div class="pickup-card-nums">${numeros.map(n=>'N°'+n).join('  ·  ')}</div>
          <div class="pickup-card-extra">N'importe quel appareil disponible en stock convient — à confirmer par scan.</div>
          ${(m.type==='livraison' && m.client && m.client.fenetre)?(()=>{
            // Même détection que côté checklist (api/_lib/checklistBox.js,
            // isVelux) : le kit universel couvre tous les types de fenêtre
            // sauf Vélux, qui a son propre kit dédié.
            const isVelux = String(m.client.fenetre).toLowerCase().includes('lux');
            const kitLabel = isVelux ? 'de calfeutrage Vélux' : 'de calfeutrage universel';
            return `<div class="pickup-card-extra">+ ${numeros.length||1} kit${plural?'s':''} ${kitLabel}</div>`;
          })():''}
        </div>
      </div>
      ` : ``) : '';
    // Le bouton "Suivant →" reste indispensable même sans le reste en
    // dessous du cadre climatiseur : c'est la seule façon d'avancer à
    // l'étape suivante du parcours.
    return `
      ${etageHtml}
      ${infoRows}
      ${pickupHtml}
      <button class="btn btn-blue btn-block" style="margin-top:6px" onclick="goToNextStepFromRoute()">Suivant →</button>`;
  }
  if(key === 'arrivee'){
    const c = m.client || {};
    const smsSent = STATE.detailArriveeSmsSentFor === m.id;
    // Redesign demandé : sur cet écran, seuls les boutons concernant le
    // client comptent (message+appel client côte à côte, "Suivant" pour
    // avancer) — "Appeler Aly" déplacé dans "Signaler un problème" (voir
    // openProbleme) pour ne pas mélanger contact client et contact interne
    // sur cette plage de boutons. "Suivant →" est gardé malgré "le reste est
    // inutile" : c'est le seul moyen de faire progresser la mission à
    // l'étape suivante (goToNextStepFromArrivee -> doAction('arriver')),
    // sans lui le livreur reste bloqué sur cet écran.
    return `
      <div style="display:flex;gap:8px;margin-bottom:8px">
        <button class="media-btn ${smsSent?'done':'pulse'}" style="flex:1;margin-bottom:0" onclick="prevenirArriveeSms()"><span class="ic">💬</span> Message client</button>
        ${c.tel?`<a class="btn btn-blue" style="flex:1" href="tel:${encodeURIComponent(c.tel)}">📞 Appeler client</a>`:''}
      </div>
      <button class="btn btn-blue btn-block" style="margin-top:8px" onclick="goToNextStepFromArrivee()">Suivant →</button>
      <button class="btn-problem-discreet" onclick="openProbleme()">⚠️ Signaler un problème</button>`;
  }
  if(key === 'vidange'){
    const label = m.type==='changement' ? "l'ancien appareil" : "l'appareil";
    return `
      <p class="step-hint">💧 Vérifie ${label} et vidange-le (~5 min).</p>
      <button class="media-btn" onclick="doAction('confirmer_vidange')"><span class="ic">💧</span> Vidange ${m.type==='changement'?"de l'ancien appareil":"de l'appareil"}</button>`;
  }
  if(key === 'qr'){
    // Livraison = "sortie" (n'importe quel appareil dispo en stock, le scan
    // AFFECTE) ; récupération = "rentrée" (vérifie que c'est bien celui
    // livré, voir qrStepAttendus/m.appareil_numeros).
    if(m.type === 'livraison'){
      STATE.scanMode = 'sortie';
      return sortieScanStepHtml(m);
    }
    STATE.scanMode = 'rentree';
    const attendus = qrStepAttendus(m);
    STATE.qrScanAttendus = attendus;
    // Rien à comparer (appareil pas encore assigné à cette réservation) —
    // n'a jamais bloqué le parcours pour un trou de données ailleurs,
    // qrStepDone() renvoie déjà true dans ce cas donc cette étape est
    // normalement sautée automatiquement ; ce texte ne s'affiche que si le
    // livreur revient volontairement dessus via le stepper.
    if(!attendus.length){
      return `<p class="step-hint">Aucun climatiseur à confirmer sur cette mission.</p>`;
    }
    return qrScanStepHtml(m, attendus);
  }
  if(key === 'signature'){
    if(m.signature_client_ok){
      return `<div style="text-align:center;padding:20px 0">
        <div style="font-size:48px;margin-bottom:10px">✅</div>
        <p style="font-weight:700;font-size:16px;color:var(--green)">Signature enregistrée</p>
        <p style="font-size:13px;color:var(--grey);margin-top:6px">Le client a signé le contrat.</p>
      </div>`;
    }
    // Signée hors ligne (queueOfflineSignature) mais pas encore confirmée par
    // le serveur (m.signature_client_ok reste tel que le dernier fetch l'a
    // connu) — sans ce repère, réouvrir l'app encore hors ligne remontrerait
    // "à signer" comme si de rien n'était, au risque d'en refaire une pour rien.
    if(pendingOfflineSignatureFor(m.id)){
      return `<div style="text-align:center;padding:20px 0">
        <div style="font-size:48px;margin-bottom:10px">🔌</div>
        <p style="font-weight:700;font-size:16px;color:var(--amber)">Signature enregistrée — envoi en attente</p>
        <p style="font-size:13px;color:var(--grey);margin-top:6px">Le client a signé. Elle partira automatiquement dès le retour du réseau.</p>
      </div>`;
    }
    // Le contrat affiché ici est chargé une fois par mission (voir
    // fetchContratTexte) — avant, cette étape se contentait de dire "montrez
    // le contrat sur votre téléphone" sans jamais rien afficher (demande
    // d'Aly, 2026-09-13) : le client n'avait donc en pratique jamais le texte
    // sous les yeux au moment de signer.
    const ct = (STATE.contratTexte && STATE.contratTexte.missionId === m.id) ? STATE.contratTexte : null;
    if(!ct && !STATE.contratTexteError) fetchContratTexte(m.id);
    const contratBoxHtml = ct
      ? `<div id="contrat-scroll" style="max-height:260px;overflow-y:auto;-webkit-overflow-scrolling:touch;background:#fff;border:1px solid var(--rule);border-radius:12px;padding:12px 14px;margin-bottom:10px;font-size:12.5px;line-height:1.5;color:var(--body)">
          <p style="font-weight:700;font-size:13.5px;margin-bottom:6px">Contrat de location — Dossier ${escHtml(ct.ref||'')}</p>
          ${ct.recap.map(row => `<p style="margin:2px 0"><strong>${escHtml(row.label)} :</strong> ${escHtml(row.value)}</p>`).join('')}
          ${ct.articles.map(a => `<p style="font-weight:700;margin-top:10px">Article ${a.num} — ${escHtml(a.titre)}</p><p style="white-space:pre-line;margin:4px 0 0">${escHtml(a.texte)}</p>`).join('')}
        </div>
        <p class="step-hint" style="margin-top:0">👆 Fais défiler et lire le contrat au client, puis fais-le signer ci-dessous (vaut mention « Lu et approuvé »).</p>`
      : STATE.contratTexteError
        ? `<p class="step-hint" style="color:var(--red)">⚠️ Impossible de charger le contrat — vérifie ta connexion.</p>
           <button class="btn btn-grey btn-block" style="margin-bottom:10px" onclick="fetchContratTexte(${m.id})">🔄 Réessayer</button>`
        : `<p class="step-hint" style="color:var(--grey)">Chargement du contrat…</p>`;
    return `
      ${contratBoxHtml}
      <div id="sig-wrap" style="position:relative;margin:14px 0;background:#fff;border:2px solid var(--blue);border-radius:12px;overflow:hidden;touch-action:none">
        <canvas id="sig-canvas" style="display:block;width:100%;height:190px"></canvas>
        <span id="sig-hint" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:14px;color:#bbb;pointer-events:none">← Signer ici →</span>
      </div>
      <div style="display:flex;gap:8px">
        <button class="btn btn-grey" style="flex:1" onclick="clearSigPad()">🗑 Effacer</button>
        <button class="btn btn-blue" style="flex:1" id="sig-submit-btn" disabled onclick="submitClientSig(${m.id})">✅ Valider</button>
      </div>`;
  }
  if(key === 'ancien'){
    // L'ancien appareil est déjà chez le client, physiquement — rien à
    // "choisir" ici, juste confirmer que c'est le bon (rentrée stricte).
    STATE.scanMode = 'rentree';
    const attendus = changementAncienAttendus(m);
    STATE.qrScanAttendus = attendus;
    if(!attendus.length){
      return `<p class="step-hint">Ancien appareil inconnu pour cette mission — passe directement à la suite.</p>`;
    }
    return qrScanStepHtml(m, attendus, attendus.length>1?'les anciens climatiseurs':"l'ancien climatiseur");
  }
  if(key === 'nouveau'){
    // Nouvel appareil = pris librement en stock (sortie), comme la livraison.
    STATE.scanMode = 'sortie';
    return sortieScanStepHtml(m, 'le nouveau climatiseur');
  }
  // 'final'
  const okAction = m.type==='livraison' ? 'livraison_ok' : m.type==='recuperation' ? 'retour_ok' : 'changement_ok';
  const okLabel = m.type==='livraison' ? '✅ LIVRAISON OK — JE PARS' : m.type==='recuperation' ? '✅ RETOUR OK — JE PARS' : '✅ REMPLACEMENT TERMINÉ — JE PARS';
  const checklistWorkflow = m.type==='livraison' ? 'installation' : m.type==='recuperation' ? 'recuperation' : null;
  const isLastRecup = isLastRecuperationOfDay(m);
  const checklistLoading = checklistWorkflow && STATE.checklistItems === null;
  // Ne relance pas tout seul si le dernier essai a déjà échoué (réseau) —
  // le livreur relance lui-même via le bouton "Réessayer" ci-dessous, sinon
  // chaque re-rendu de l'écran (fréquent) redéclenchait un appel réseau en
  // boucle sans jamais y arriver ni le montrer clairement.
  if(checklistLoading && !STATE.checklistItemsError) fetchChecklistItems().then(renderDetail);
  const hasFinalChecklist = checklistWorkflow && !checklistLoading && (STATE.checklistItems[checklistWorkflow] || []).length > 0;
  // Même souci de course que sur "Confirmer la démonstration" (voir
  // uploadMedia) : ce bouton devient cliquable dès que la coche verte de la
  // photo précédente apparaît, avant même que l'envoi réel soit confirmé
  // côté serveur — un livreur rapide pouvait donc essuyer un refus serveur
  // ("Photo requise"/"Vidéo requise") juste après avoir pris sa photo.
  const uploadPending = Boolean(m.photo_retour_pending || m.photo_installation_pending);
  // Si le chargement de la checklist échoue (réseau faible sur le terrain) et
  // ne se relance jamais, le bouton final restait désactivé pour toujours
  // sur "Chargement de la checklist…", sans aucune action possible pour
  // terminer la mission — corrigé avec un vrai bouton "Réessayer" (bug
  // remonté par Aly le 2026-08-05, même famille que le souci de course
  // ci-dessus).
  const checklistErrorHtml = (checklistLoading && STATE.checklistItemsError) ? `
    <p class="step-hint" style="color:var(--red)">⚠️ Impossible de charger la checklist — vérifie ta connexion.</p>
    <button class="btn btn-grey btn-block" style="margin-bottom:10px" onclick="fetchChecklistItems().then(renderDetail)">🔄 Réessayer</button>` : '';
  // À l'affichage initial, aucune case "état du matériel" n'est jamais
  // pré-cochée (radio) — le bouton démarre donc désactivé pour une
  // récupération, et updateMissionFinalButton() le réactive dès qu'un choix
  // est fait (voir aussi ce commentaire là-bas).
  const etatMaterielMissing = m.type === 'recuperation';
  return `
    <p class="step-hint">🎉 Tout est prêt — vérifie la checklist puis valide pour terminer la mission.</p>
    ${checklistLoading ? (STATE.checklistItemsError ? checklistErrorHtml : '<p class="step-hint" style="color:var(--grey)">Chargement de la checklist…</p>') : (checklistWorkflow ? checklistFinalHtml(checklistWorkflow) : '')}
    ${m.type==='recuperation' ? etatMaterielHtml() : ''}
    ${isLastRecup ? checklistRestockHtml() : ''}
    ${uploadPending ? '<p class="step-hint" style="color:var(--grey)">⏳ Envoi de la photo en cours…</p>' : ''}
    <button class="btn btn-green btn-block" id="mission-final-btn" ${(isLastRecup||hasFinalChecklist||checklistLoading||uploadPending||etatMaterielMissing)?'disabled':''} onclick="submitFinalMission('${okAction}')">${okLabel}</button>`;
}

// ── Scan QR du climatiseur (livraison + retour) ─────────────────────────────
// Demande d'Aly : un QR collé sur chaque climatiseur (même étiquette, même
// code, que celui déjà imprimé côté admin pour le pistolet scanner du dépôt —
// voir admin/index.html printStockLabels(), qui encode juste le numéro en
// clair) — le livreur le scanne à la livraison ET au retour pour confirmer
// que c'est bien le bon appareil, avant de pouvoir continuer le parcours.
// Pas de nouvelle colonne/table : on compare juste le numéro scanné à
// m.appareil_numeros (déjà renvoyé par transporteur-missions.js) — la mise à
// jour du stock elle-même se fait déjà automatiquement à la validation finale
// de la mission (setAppareilsStatutForReservation côté serveur), le scan est
// une vérification terrain en plus, pas un nouveau mécanisme de synchro.
// Décodage via jsQR (chargé en <script defer>, voir <head>) plutôt que
// l'API BarcodeDetector : support bien plus large (Safari iOS compris).
// STATE.qrConfirmed n'est jamais envoyé au serveur ni persisté — perdu si
// l'app recharge en cours de route, mais re-scanner prend 2 secondes.
function qrStepAttendus(m){
  return [...new Set((m.appareil_numeros||[]).map(Number).filter(n => !isNaN(n)))];
}
// Mission "changement" : l'ancien appareil n'est plus dans m.appareil_numeros
// une fois la mission créée (détaché de la réservation dès l'assignation du
// remplaçant, voir admin-livraisons.js) — son numéro est mémorisé à part
// (ancien_appareil_numero) pour que cette étape ait quand même quelque chose
// à comparer au scan.
function changementAncienAttendus(m){
  const n = Number(m.ancien_appareil_numero);
  return (m.ancien_appareil_numero != null && !isNaN(n)) ? [n] : [];
}
function scanAttendusDone(mId, attendus){
  if(!attendus.length) return true; // rien à comparer : étape non bloquante
  const confirmes = (STATE.qrConfirmed && STATE.qrConfirmed[mId]) || [];
  return attendus.every(n => confirmes.includes(n));
}
function qrStepDone(m){
  return scanAttendusDone(m.id, qrStepAttendus(m));
}
function changementAncienStepDone(m){
  return scanAttendusDone(m.id, changementAncienAttendus(m));
}
// ── Scan "à la sortie" du dépôt (livraison + nouvel appareil d'un
// remplacement) ───────────────────────────────────────────────────────────
// Le transporteur n'est plus limité à une unité pré-assignée à l'avance : il
// prend n'importe quel climatiseur disponible en stock, du moment qu'il le
// scanne à la sortie (ici) ET à la rentrée (processQrScanResult, inchangé,
// vérifie que c'est bien CE MÊME appareil qui revient) — demande d'Aly,
// 2026-10-14. Contrairement au reste du scan QR, celui-ci écrit vraiment
// côté serveur (action 'scan_appareil') : le scan EST l'affectation, pas
// juste une vérification locale, donc il doit être validé en vrai (appareil
// disponible ? pas déjà pris par une autre réservation ?).
// STATE.sortieConfirmed n'est pas persisté non plus (perdu si l'app recharge
// en cours de route) — mais l'affectation côté serveur, elle, l'est : un
// rescan du même appareil après rechargement est accepté sans compter deux
// fois (voir 'deja_affecte' còté serveur).
function sortieScanNeeded(m){
  if(m.type === 'changement') return 1; // toujours un remplacement unité pour unité
  return (m.client && m.client.quantite) || 1;
}
function sortieScanDone(m){
  const confirmes = (STATE.sortieConfirmed && STATE.sortieConfirmed[m.id]) || [];
  return confirmes.length >= sortieScanNeeded(m);
}
function sortieScanStepHtml(m, nameLabel){
  const confirmes = (STATE.sortieConfirmed && STATE.sortieConfirmed[m.id]) || [];
  const needed = sortieScanNeeded(m);
  const plural = needed > 1;
  if(confirmes.length >= needed){
    return `<div style="text-align:center;padding:20px 0">
      <div style="font-size:48px;margin-bottom:10px">✅</div>
      <p style="font-weight:700;font-size:16px;color:var(--green)">Climatiseur${plural?'s':''} confirmé${plural?'s':''}</p>
      <p style="font-size:13px;color:var(--grey);margin-top:6px">n°${confirmes.join(', ')}</p>
    </div>`;
  }
  const progressHtml = confirmes.length
    ? `<p class="step-hint" style="color:var(--green);font-weight:700">${confirmes.length}/${needed} confirmé${confirmes.length>1?'s':''} — n°${confirmes.join(', ')}</p>` : '';
  const subject = nameLabel || 'un climatiseur disponible en stock';
  return `
    <p class="step-hint">📷 Prends ${plural?'les climatiseurs qu\'il te faut':subject} et scanne ${plural?'chacun':'son QR'} pour confirmer la sortie de stock.</p>
    ${progressHtml}
    <button class="btn btn-blue btn-block" onclick="openQrScanner()">📷 Scanner le QR</button>
    <button class="btn btn-grey btn-block" style="margin-top:8px" onclick="openQrManualEntry()">✍️ Je ne peux pas scanner</button>`;
}
function qrScanStepHtml(m, attendus, nameLabel){
  const confirmes = (STATE.qrConfirmed && STATE.qrConfirmed[m.id]) || [];
  const remaining = attendus.filter(n => !confirmes.includes(n));
  const plural = attendus.length > 1;
  // Vue "déjà fait" en consultant cette étape après coup (clic sur une étape
  // passée dans le stepper, voir goToWizardStep) — même langage visuel que
  // l'étape "signature" une fois signée.
  if(!remaining.length){
    return `<div style="text-align:center;padding:20px 0">
      <div style="font-size:48px;margin-bottom:10px">✅</div>
      <p style="font-weight:700;font-size:16px;color:var(--green)">Climatiseur${plural?'s':''} confirmé${plural?'s':''}</p>
      <p style="font-size:13px;color:var(--grey);margin-top:6px">n°${attendus.join(', ')}</p>
    </div>`;
  }
  const progressHtml = confirmes.length
    ? `<p class="step-hint" style="color:var(--green);font-weight:700">${confirmes.length}/${attendus.length} confirmé${confirmes.length>1?'s':''}</p>` : '';
  const subject = nameLabel || (plural?'chaque climatiseur':'le climatiseur');
  return `
    <p class="step-hint">📷 Scanne le QR collé sur ${subject} pour confirmer que ${plural?'ce sont les bons appareils':"c'est le bon appareil"} — n°${remaining.join(', ')}.</p>
    ${progressHtml}
    <button class="btn btn-blue btn-block" onclick="openQrScanner()">📷 Scanner le QR</button>
    <button class="btn btn-grey btn-block" style="margin-top:8px" onclick="openQrManualEntry()">✍️ Je ne peux pas scanner</button>`;
}
let QR_SCAN_STREAM = null;
let QR_SCAN_RAF = null;
async function openQrScanner(){
  if(!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof window.jsQR !== 'function'){
    openQrManualEntry();
    return;
  }
  const overlay = document.createElement('div');
  overlay.className = 'qr-scan-overlay';
  overlay.id = 'qr-scan-overlay';
  overlay.innerHTML = `
    <video id="qr-scan-video" autoplay playsinline muted></video>
    <canvas id="qr-scan-canvas" class="hidden"></canvas>
    <div class="qr-scan-frame"></div>
    <div class="qr-scan-top">
      <button class="qr-scan-close" onclick="closeQrScanner()">✕</button>
      <p class="qr-scan-title">Scanne le QR du climatiseur</p>
    </div>
    <div class="qr-scan-bottom">
      <p class="qr-scan-hint">Vise l'étiquette collée sur le climatiseur</p>
      <button class="btn btn-ghost-dark btn-block" onclick="openQrManualEntry()">✍️ Je ne peux pas scanner</button>
    </div>`;
  document.body.appendChild(overlay);
  try{
    QR_SCAN_STREAM = await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'}});
  }catch(e){
    closeQrScanner();
    openQrManualEntry();
    return;
  }
  const video = document.getElementById('qr-scan-video');
  if(!video){ closeQrScanner(); return; } // overlay refermé pendant l'attente de la permission caméra
  video.srcObject = QR_SCAN_STREAM;
  qrScanLoop();
}
function closeQrScanner(){
  if(QR_SCAN_RAF) cancelAnimationFrame(QR_SCAN_RAF);
  QR_SCAN_RAF = null;
  if(QR_SCAN_STREAM){ QR_SCAN_STREAM.getTracks().forEach(t => t.stop()); QR_SCAN_STREAM = null; }
  document.getElementById('qr-scan-overlay')?.remove();
}
function qrScanLoop(){
  const video = document.getElementById('qr-scan-video');
  const canvas = document.getElementById('qr-scan-canvas');
  if(!video || !canvas) return; // overlay refermé entre deux frames
  if(video.readyState === video.HAVE_ENOUGH_DATA){
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const code = jsQR(img.data, img.width, img.height);
    if(code && code.data){ handleScanResult(code.data); return; }
  }
  QR_SCAN_RAF = requestAnimationFrame(qrScanLoop);
}
// Aiguille vers le bon traitement selon l'étape en cours — STATE.scanMode
// est posé par wizardStepBodyHtml juste avant d'afficher l'étape (comme
// STATE.qrScanAttendus) : 'sortie' pour un scan qui AFFECTE un appareil pris
// librement en stock (processSortieScanResult, aller-retour serveur),
// sinon une simple vérification locale (processQrScanResult, inchangé).
function handleScanResult(raw){
  if(STATE.scanMode === 'sortie') return processSortieScanResult(raw);
  return processQrScanResult(raw);
}
// Partagé entre le scan caméra et la saisie manuelle (même validation) —
// relance la boucle caméra seulement si elle tourne encore (pas le cas
// depuis la saisie manuelle, où l'overlay caméra n'a jamais été ouvert).
function processQrScanResult(raw){
  const m = STATE.currentMission;
  const numero = parseInt(String(raw).replace(/\D/g, ''), 10);
  const relance = () => { if(document.getElementById('qr-scan-video')) QR_SCAN_RAF = requestAnimationFrame(qrScanLoop); };
  if(!m || !numero){ relance(); return; }
  // STATE.qrScanAttendus : posé par wizardStepBodyHtml juste avant d'afficher
  // l'étape en cours — nécessaire depuis qu'une mission "changement" a DEUX
  // étapes de scan (ancien puis nouveau appareil), chacune avec son propre
  // numéro attendu, au lieu d'un seul jeu valable pour toute la mission.
  const attendus = STATE.qrScanAttendus || qrStepAttendus(m);
  if(!attendus.includes(numero)){
    showTToast(`⚠️ Ce n'est pas le bon climatiseur (n°${numero})`);
    if(navigator.vibrate) navigator.vibrate(200);
    relance();
    return;
  }
  const confirmesAvant = (STATE.qrConfirmed && STATE.qrConfirmed[m.id]) || [];
  if(confirmesAvant.includes(numero)){ relance(); return; } // déjà scanné, rien de plus à faire
  if(!STATE.qrConfirmed) STATE.qrConfirmed = {};
  STATE.qrConfirmed[m.id] = [...confirmesAvant, numero];
  if(navigator.vibrate) navigator.vibrate(60);
  renderDetail();
  if(scanAttendusDone(m.id, attendus)){
    if(isMuskMission(m)) muskPrerequis(m).catch(() => {});
    closeQrScanner();
    showTToast(attendus.length>1 ? '✅ Tous les climatiseurs confirmés' : `✅ Climatiseur n°${numero} confirmé`);
  }else{
    const restant = attendus.filter(n => !STATE.qrConfirmed[m.id].includes(n)).length;
    showTToast(`✅ n°${numero} confirmé — encore ${restant}`);
    relance();
  }
}
// Scan "sortie" : contrairement à processQrScanResult, aucun numéro connu
// à l'avance à comparer — n'importe quel appareil peut convenir, donc la
// validation (disponible ? pas déjà pris ?) se fait côté serveur, d'où
// l'aller-retour réseau avant de savoir si le scan est accepté.
async function processSortieScanResult(raw){
  const m = STATE.currentMission;
  const numero = parseInt(String(raw).replace(/\D/g, ''), 10);
  const relance = () => { if(document.getElementById('qr-scan-video')) QR_SCAN_RAF = requestAnimationFrame(qrScanLoop); };
  if(!m || !numero){ relance(); return; }
  if(!STATE.sortieConfirmed) STATE.sortieConfirmed = {};
  const confirmesAvant = STATE.sortieConfirmed[m.id] || [];
  if(confirmesAvant.includes(numero)){ relance(); return; } // déjà scanné, rien de plus à faire
  try{
    const r = await fetch(API('transporteur-action'), {
      method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token},
      body: JSON.stringify({action:'scan_appareil', livraison_id:m.id, numero}),
    });
    const d = await r.json();
    if(!r.ok) throw new Error(d.error || 'Erreur');
    STATE.sortieConfirmed[m.id] = [...confirmesAvant, numero];
    if(navigator.vibrate) navigator.vibrate(60);
    renderDetail();
    const needed = sortieScanNeeded(m);
    if(STATE.sortieConfirmed[m.id].length >= needed){
      if(isMuskMission(m)) muskPrerequis(m).catch(() => {});
      closeQrScanner();
      showTToast(needed>1 ? '✅ Tous les climatiseurs confirmés' : `✅ Climatiseur n°${numero} confirmé`);
    }else{
      showTToast(`✅ n°${numero} confirmé — encore ${needed - STATE.sortieConfirmed[m.id].length}`);
      relance();
    }
  }catch(e){
    showTToast(`⚠️ ${friendlyErrorMessage(e)}`);
    if(navigator.vibrate) navigator.vibrate(200);
    relance();
  }
}
function openQrManualEntry(photoPrise){
  closeQrScanner();
  // Mode 3 écrans : plus de numéro tapé « à l'aveugle ». Code illisible =
  // d'abord une photo de l'étiquette (gardée comme preuve sur la mission),
  // puis le numéro. Ferme la porte à la triche du « je tape un numéro ».
  const m = STATE.currentMission;
  if(!photoPrise && m && isMuskMission(m)){
    prendrePhotoEtiquette();
    return;
  }
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  overlay.id = 'qr-manual-overlay';
  overlay.innerHTML = `
    <div class="sheet">
      <h1 style="margin-bottom:10px">✍️ Numéro du climatiseur</h1>
      <p class="sub" style="margin-bottom:14px">Le numéro est écrit en grand à côté du QR, sur l'étiquette.</p>
      <input type="text" id="qr-manual-input" inputmode="numeric" autocomplete="off" placeholder="Ex. 12" style="font-size:22px;text-align:center;font-weight:700"/>
      <button class="btn btn-blue btn-block" style="margin-top:14px" onclick="submitQrManualEntry()">Valider</button>
      <button class="forgot-link" onclick="closeQrManualEntry()">Annuler</button>
    </div>`;
  document.body.appendChild(overlay);
  overlay.addEventListener('click', e => { if(e.target===overlay) closeQrManualEntry(); });
  document.getElementById('qr-manual-input')?.focus();
}
function closeQrManualEntry(){
  document.getElementById('qr-manual-overlay')?.remove();
}
function submitQrManualEntry(){
  const raw = document.getElementById('qr-manual-input')?.value || '';
  closeQrManualEntry();
  handleScanResult(raw);
}

// Dernière récupération de la journée pour ce transporteur (aucune autre
// récupération encore active aujourd'hui) : à ce moment, il doit passer par
// le box pour tout déposer et recharger son sac avant la prochaine tournée.
// Rappel avant de clôturer la mission — mêmes items que la checklist du
// matin (CHECKLIST_FIXE_LABELS), pense-bête local qui bloque le bouton final
// tant que tout n'est pas coché.
function isLastRecuperationOfDay(m){
  if(m.type !== 'recuperation') return false;
  const todayStr = todayParisStr();
  return !STATE.missions.some(x => x.id !== m.id && x.type === 'recuperation' && x.date_prevue === todayStr && !['fait','annule','refusee'].includes(x.statut));
}
function checklistRestockHtml(){
  return `
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;margin:14px 0 2px 2px">
      <div class="section-title" style="margin:0">🎒 Prêt pour la prochaine récupération ?</div>
      <button type="button" class="btn-chip" style="flex-shrink:0;white-space:nowrap;margin-top:2px" onclick="checkAllRestockChecklist()">✅ Tout cocher</button>
    </div>
    <p class="sub" style="margin:0 0 6px 2px">Dernière récupération de la journée — passe par le box pour tout déposer et recharger ton sac avant la prochaine tournée.</p>
    <div class="card" style="margin-bottom:12px">
      ${Object.keys(CHECKLIST_FIXE_LABELS).map(key => `
        <label style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--rule)">
          <input type="checkbox" class="checklist-restock-cb" onchange="updateMissionFinalButton()" style="width:22px;height:22px;flex-shrink:0">
          <span>${CHECKLIST_FIXE_LABELS[key]}</span>
        </label>`).join('')}
    </div>`;
}
// Même geste que checkAllChecklistBox()/checkAllFinalChecklist() : tout cocher
// d'un coup plutôt que case par case — même liste de matériel fixe que la
// checklist du matin, autant garder le même bouton pour un geste habituel.
function checkAllRestockChecklist(){
  document.querySelectorAll('.checklist-restock-cb').forEach(cb => { cb.checked = true; });
  updateMissionFinalButton();
}
// Bloque "Terminé" tant qu'il reste une case décochée, que ce soit la
// checklist administrable (installation/récupération) ou le rappel matériel
// de fin de journée — avant ce correctif, seule la 2e bloquait vraiment le
// bouton : la 1re se contentait de compter sur le serveur pour refuser après
// coup, un aller-retour évitable pour le livreur.
function updateMissionFinalButton(){
  const btn = document.getElementById('mission-final-btn');
  if(!btn) return;
  const boxes = document.querySelectorAll('.checklist-restock-cb, .checklist-final-cb');
  const m = STATE.currentMission;
  // Ne jamais réactiver le bouton par-dessus un envoi de photo encore en
  // cours (voir wizardStepBodyHtml, cas 'final') — sans ce garde-fou, cocher
  // une case de checklist pendant l'envoi réactivait le bouton trop tôt.
  const uploadPending = m && Boolean(m.photo_retour_pending || m.photo_installation_pending);
  // À la récupération, l'état du matériel est obligatoire côté serveur (voir
  // transporteur-action.js) mais rien ne l'imposait côté écran — le livreur
  // pouvait taper "RETOUR OK" sans avoir choisi de case, et se prendre un
  // refus serveur pour une raison pas évidente à deviner depuis le bouton.
  const etatMaterielMissing = m && m.type === 'recuperation' && !document.querySelector('input[name="etat-materiel"]:checked');
  btn.disabled = uploadPending || etatMaterielMissing || (boxes.length > 0 && Array.from(boxes).some(b => !b.checked));
}

// Prend un instantané de tout ce que le livreur a déjà rempli sur l'écran
// final (checklist cochée, état du matériel, commentaire) avant un
// renderDetail() qui reconstruit tout le HTML de zéro. Sans ça, la
// confirmation d'un envoi de photo en arrière-plan (voir uploadMedia) —
// qui arrive typiquement PENDANT que le livreur remplit cet écran, vu que
// la photo passe en optimiste et le laisse avancer tout de suite — effaçait
// silencieusement tout ce qu'il venait de cocher/écrire, sans aucun message :
// il devait tout refaire sans comprendre pourquoi (bug remonté par Aly,
// même famille que le souci de course "photo_pending", 2026-08-05).
function captureFinalFormState(){
  if(!document.getElementById('mission-final-btn')) return null;
  const state = { checklist: {}, restock: [] };
  document.querySelectorAll('.checklist-final-cb').forEach(cb => { state.checklist[cb.dataset.itemId] = cb.checked; });
  document.querySelectorAll('.checklist-restock-cb').forEach((cb, i) => { state.restock[i] = cb.checked; });
  const etatEl = document.querySelector('input[name="etat-materiel"]:checked');
  if(etatEl) state.etatMateriel = etatEl.value;
  const commentEl = document.getElementById('etat-materiel-commentaire');
  if(commentEl) state.commentaire = commentEl.value;
  return state;
}
function restoreFinalFormState(state){
  if(!state) return;
  document.querySelectorAll('.checklist-final-cb').forEach(cb => {
    if(state.checklist[cb.dataset.itemId] !== undefined) cb.checked = state.checklist[cb.dataset.itemId];
  });
  document.querySelectorAll('.checklist-restock-cb').forEach((cb, i) => {
    if(state.restock[i] !== undefined) cb.checked = state.restock[i];
  });
  if(state.etatMateriel){
    const el = document.querySelector(`input[name="etat-materiel"][value="${state.etatMateriel}"]`);
    if(el) el.checked = true;
  }
  const commentEl = document.getElementById('etat-materiel-commentaire');
  if(commentEl && state.commentaire) commentEl.value = state.commentaire;
  updateMissionFinalButton();
}

// Checklist administrable (Module 5, Parties 5/7) — cases à cocher avant de
// valider "Installation/Récupération terminée". Le bouton "Terminé" reste
// désactivé tant qu'il en manque une (voir updateMissionFinalButton) ; le
// serveur revalide quand même à la réception (submitFinalMission), au cas où.
function checklistFinalHtml(workflow){
  const items = (STATE.checklistItems && STATE.checklistItems[workflow]) || [];
  if(!items.length) return '';
  return `
    <div class="section-title" style="margin:10px 0 2px 2px">Checklist</div>
    <p class="sub" style="margin:0 0 6px 2px">Coche chaque point pour confirmer que tout est en ordre — ça protège le client et toi en cas de souci plus tard.</p>
    <div class="card" style="margin-bottom:10px">
      ${items.map(it => `
        <label style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--rule)">
          <input type="checkbox" class="checklist-final-cb" data-item-id="${it.id}" onchange="updateMissionFinalButton()" style="width:22px;height:22px;flex-shrink:0">
          <span>${escHtml(it.libelle)}</span>
        </label>`).join('')}
    </div>
    <button type="button" class="btn btn-green btn-block" style="margin-bottom:12px" onclick="checkAllFinalChecklist()">✅ Tout cocher</button>`;
}
// Bouton "Tout cocher" (checklist finale) : coche chaque case d'un coup
// plutôt qu'une par une — le livreur a de toute façon vérifié chaque point
// physiquement avant d'arriver ici, cocher reste une confirmation, pas un
// contrôle qu'il faut faire ralentir au tap par tap.
function checkAllFinalChecklist(){
  document.querySelectorAll('.checklist-final-cb').forEach(cb => { cb.checked = true; });
  updateMissionFinalButton();
}
const ETAT_MATERIEL_LABEL = {
  parfait_etat: 'Parfait état', usure_normale: 'Usure normale',
  nettoyage_necessaire: 'Nettoyage nécessaire', maintenance_necessaire: 'Maintenance nécessaire',
  hors_service: 'Hors service',
};
// États qui repartent réutilisables tels quels — seuls ces cas permettent de
// garder l'appareil dans le véhicule (un appareil à nettoyer/réparer doit de
// toute façon repasser par le local). Doit rester synchronisé avec
// ETAT_MATERIEL_TO_APPAREIL_STATUT (api/_lib/appareilSync.js) : ces 2 valeurs
// sont les seules à donner le statut 'disponible'.
const ETAT_MATERIEL_REUTILISABLE = ['parfait_etat', 'usure_normale'];
function etatMaterielHtml(){
  return `
    <div class="section-title" style="margin:10px 0 2px 2px">État du matériel récupéré</div>
    <p class="sub" style="margin:0 0 6px 2px">Dis-nous dans quel état tu récupères le climatiseur — ça permet de savoir s'il peut repartir tout de suite chez un autre client ou s'il a besoin d'un nettoyage/réparation avant.</p>
    <div class="card" style="margin-bottom:12px">
      ${Object.entries(ETAT_MATERIEL_LABEL).map(([val,lbl]) => `
        <label style="display:flex;align-items:center;gap:10px;padding:6px 0">
          <input type="radio" name="etat-materiel" value="${val}" onchange="updateMissionFinalButton()" style="width:22px;height:22px;flex-shrink:0">
          <span>${lbl}</span>
        </label>`).join('')}
      <textarea id="etat-materiel-commentaire" placeholder="Commentaire (optionnel)" style="width:100%;margin-top:8px;padding:10px;border-radius:10px;border:1px solid var(--rule);font-family:inherit;font-size:14px" rows="2"></textarea>
    </div>`;
}
// Rassemble la checklist cochée (+ état matériel si récupération) et
// déclenche la validation de mission — le serveur reste seul juge de ce qui
// est complet ou non (message d'erreur affiché normalement via doAction()).
function submitFinalMission(okAction){
  const extra = {};
  const boxes = document.querySelectorAll('.checklist-final-cb');
  if(boxes.length){
    const reponses = {};
    boxes.forEach(b => { reponses[b.dataset.itemId] = b.checked; });
    extra.checklist_reponses = reponses;
  }
  if(okAction === 'retour_ok'){
    const etatEl = document.querySelector('input[name="etat-materiel"]:checked');
    const etat = etatEl ? etatEl.value : null;
    extra.etat_materiel = etat;
    extra.etat_materiel_commentaire = (document.getElementById('etat-materiel-commentaire')||{}).value || '';
    // Un appareil qui repart réutilisable tel quel peut être gardé dans le
    // véhicule pour la prochaine livraison — on le demande avant de valider,
    // jamais pour un appareil à nettoyer/réparer (doit repasser par le local).
    if(ETAT_MATERIEL_REUTILISABLE.includes(etat)){
      confirmerDepotAppareil(okAction, extra);
      return;
    }
  }
  doAction(okAction, extra);
}
// Où passe le climatiseur qu'on vient de récupérer ? Évite un aller-retour
// inutile au local si le transporteur a une livraison qui suit. extra
// (contient etat_materiel_commentaire, texte libre) est gardé en mémoire
// plutôt que sérialisé dans l'attribut onclick — jamais de texte libre
// injecté tel quel dans du HTML.
function confirmerDepotAppareil(okAction, extra){
  STATE._pendingFinal = { okAction, extra };
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  overlay.id = 'confirm-depot-overlay';
  overlay.innerHTML = `
    <div class="sheet">
      <h1 style="margin-bottom:10px">Et ce climatiseur ?</h1>
      <p class="sub" style="margin-bottom:18px">Tu peux le garder dans ton véhicule pour ta prochaine livraison, plutôt que de repasser par le local.</p>
      <button class="btn btn-blue btn-block" onclick="finaliserApresRecuperation(true)">🚐 Je le garde avec moi</button>
      <button class="btn btn-grey btn-block" style="margin-top:8px" onclick="finaliserApresRecuperation(false)">📦 Je le dépose au local</button>
    </div>`;
  document.body.appendChild(overlay);
}
function finaliserApresRecuperation(conserve){
  document.getElementById('confirm-depot-overlay')?.remove();
  const pending = STATE._pendingFinal;
  if(!pending) return;
  STATE._pendingFinal = null;
  pending.extra.conserve_vehicule = conserve;
  doAction(pending.okAction, pending.extra);
}
// Rappel "ne pas pencher l'appareil pendant la vidange" (matériel HS sinon)
// — demandé par Aly suite à un message envoyé à la main sur WhatsApp aux
// livreurs. Affiché dès l'étape "En route" (avant même le départ, pas
// seulement au moment de vidanger — trop tard pour y penser une fois sur
// place), sur la 1re mission de récupération démarrée chaque jour,
// pendant 7 jours au total — le temps que la consigne rentre dans les
// habitudes, puis on l'enlève tout seul. Le décompte vit en localStorage
// (par transporteur, sur son appareil) plutôt que côté serveur : c'est un
// simple rappel temporaire, pas une donnée métier à conserver ni à migrer
// une fois la campagne des 7 jours terminée.
const VIDANGE_WARNING_MAX_JOURS = 7;
function vidangeWarningStorageKey(){
  return 't_vidange_warning_jours_' + (STATE.transporteurId || '0');
}
function vidangeWarningJoursDejaVus(){
  try{ return JSON.parse(localStorage.getItem(vidangeWarningStorageKey()) || '[]'); }
  catch(e){ return []; }
}
function maybeShowVidangeWarning(m){
  if(!m || m.type !== 'recuperation') return;
  if(m.statut !== 'acceptee') return;
  const todayStr = todayParisStr();
  const jours = vidangeWarningJoursDejaVus();
  if(jours.includes(todayStr)) return; // déjà montré aujourd'hui
  if(jours.length >= VIDANGE_WARNING_MAX_JOURS) return; // campagne des 7 jours terminée
  jours.push(todayStr);
  try{ localStorage.setItem(vidangeWarningStorageKey(), JSON.stringify(jours)); }catch(e){}
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  overlay.innerHTML = `
    <div class="sheet">
      <h1 style="margin-bottom:4px">⚠️ Important — vidange</h1>
      <p class="sub" style="margin-bottom:16px">Pendant la vidange, ne penche pas l'appareil : ça peut mettre l'électronique HS. Garde-le bien à la verticale pour laisser l'eau s'écouler.</p>
      <button class="btn btn-blue btn-block" onclick="this.closest('.overlay').remove()">J'ai compris</button>
    </div>`;
  document.body.appendChild(overlay);
}
function missionWizardHtml(m, infoRows, mapsUrl){
  const steps = missionStepDefs(m);
  const idxReal = missionStepIndex(m, steps);
  // L'étape affichée peut être antérieure à l'étape réelle si le livreur a
  // cliqué "← Étape précédente" (voir goToPreviousWizardStep) — jamais plus
  // avancée : on ne peut pas sauter une étape pas encore atteinte.
  const idx = Math.min(STATE.wizardViewIdx==null ? idxReal : STATE.wizardViewIdx, idxReal);
  const key = steps[idx].key;
  // Le numéro du climatiseur n'était visible qu'à l'étape "En route" (via
  // infoRows/pickupHtml) — dès l'étape suivante (Arrivée, Installation...) il
  // disparaissait complètement de l'écran, forçant le livreur à redemander
  // quel appareil il manipule. Le badge reste maintenant affiché à toutes les
  // étapes suivantes (pas à "En route", déjà couvert par le cadre existant).
  const numeros = m.appareil_numeros||[];
  const climBadgeHtml = (key!=='route' && numeros.length) ? `
    <div class="pickup-card" style="margin-bottom:12px">
      <span class="pickup-card-ic"><svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="2" x2="12" y2="22"/><line x1="4.5" y1="7" x2="19.5" y2="17"/><line x1="19.5" y1="7" x2="4.5" y2="17"/></svg></span>
      <div class="pickup-card-body">
        <div class="pickup-card-label">${m.type==='changement'&&key==='nouveau'?'Nouveau climatiseur':(numeros.length>1?'Climatiseurs':'Climatiseur')}</div>
        <div class="pickup-card-nums">${numeros.map(n=>'N°'+n).join('  ·  ')}</div>
      </div>
    </div>` : '';
  // L'étape "Arrivée" a son propre bouton Problème discret intégré au step
  // body (voir wizardStepBodyHtml, key==='arrivee') : pas besoin du gros
  // bouton amber global en plus, ça ferait doublon sur cet écran précis.
  const problemeBtnHtml = key === 'arrivee' ? '' : `<button class="btn btn-amber" style="margin-top:10px" onclick="openProbleme()">⚠️ PROBLÈME</button>`;
  return `
    ${tourneeBannerHtml(m)}
    ${missionWizardProgressHtml(steps, idx, idxReal)}
    ${climBadgeHtml}
    <div id="action-zone">${wizardStepBodyHtml(m, infoRows, key, mapsUrl)}</div>
    ${problemeBtnHtml}
    <div class="err" id="detail-err"></div>`;
}
// Affiché seulement si cette mission fait partie de la tournée calculée le
// matin (voir startTournee()) — une mission ouverte hors de ce contexte
// (ex. depuis la liste, sans être passé par le choix de départ) n'affiche
// rien de plus que d'habitude.
function tourneeBannerHtml(m){
  if(!STATE.tourneeOrder || !STATE.tourneeOrder.length || !STATE.tourneeTotal) return '';
  if(STATE.tourneeOrder.indexOf(m.id) === -1) return '';
  const num = STATE.tourneeTotal - STATE.tourneeOrder.length + 1;
  // La matrice de distances (déjà en mémoire depuis startTournee/
  // refreshTournee, aucun appel réseau ici) donne la distance directe entre
  // n'importe quelle paire de points, pas seulement l'étape suivante — on
  // l'affiche en chiffre concret plutôt que la simple mention "la plus
  // proche ensuite", qui ne dit rien de la distance réelle à parcourir.
  const distTxt = tourneeDistanceToMission(m.id);
  return `<p class="step-hint">🧭 Mission ${num}/${STATE.tourneeTotal} de ta tournée${distTxt?` — ${distTxt} d'ici`:' — la plus proche ensuite'}</p>`;
}
// À combien de km/m la mission `missionId` se trouve du point où le livreur
// se trouve "maintenant" (STATE.tourneeCurrentIdx) — voir advanceTournee()/
// startTournee()/refreshTournee() pour la mise à jour de ce repère.
function tourneeDistanceToMission(missionId){
  if(STATE.tourneeCurrentIdx==null || !STATE.tourneeMatrix) return null;
  const idx = tourneeMatrixIndex(missionId);
  if(idx === -1) return null;
  const row = STATE.tourneeMatrix[STATE.tourneeCurrentIdx];
  const meters = row && row[idx];
  return Number.isFinite(meters) ? formatTourneeDistance(meters) : null;
}
// Arrondi grossier volontaire (50m / 1 décimale de km) : c'est une distance à
// vol de matrice routière, pas un compteur kilométrique de précision — inutile
// d'afficher plus de chiffres qu'un coup d'œil en conduisant ne peut en lire.
function formatTourneeDistance(meters){
  if(meters < 950) return `${Math.round(meters/50)*50} m`;
  const km = meters/1000;
  return `${km < 10 ? km.toFixed(1).replace('.',',') : Math.round(km)} km`;
}

function renderStepper(m){
  if(!['a_faire','acceptee','en_route','arrivee','fait'].includes(m.statut)) return '';
  const labels=['Départ','Chez le client','Terminé'];
  let idx=0;
  if(m.statut==='a_faire') idx=0;
  else if(m.statut==='acceptee' || m.statut==='en_route' || m.statut==='arrivee') idx=1;
  else if(m.statut==='fait') idx=2;
  return '<div class="stepper">'+labels.map((lbl,i)=>{
    const cls = i<idx?'done':(i===idx?'active':'');
    return `<div class="step ${cls}"><div class="step-line"></div><div class="step-dot">${i<idx?'✓':(i+1)}</div><div class="step-label">${lbl}</div></div>`;
  }).join('')+'</div>';
}

// ── Signature client (étape "Signature" du wizard livraison) ────────────────
// Canvas tactile sur lequel le client signe avec son doigt.
// initSigCanvas()   : appelé après rendu du DOM (setTimeout 60ms)
// clearSigPad()     : efface la signature en cours
// submitClientSig() : encode en PNG base64 et envoie au serveur
let _sigCtx = null, _sigDrawing = false, _sigHasStroke = false;

function initSigCanvas(){
  const canvas = document.getElementById('sig-canvas');
  if(!canvas) return;
  // Résolution hi-DPI pour que la signature soit nette sur les écrans Retina
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  canvas.width  = Math.round(rect.width  * dpr);
  canvas.height = Math.round(rect.height * dpr);
  _sigCtx = canvas.getContext('2d');
  _sigCtx.scale(dpr, dpr);
  _sigCtx.strokeStyle = '#0E1726';
  _sigCtx.lineWidth   = 2.5;
  _sigCtx.lineCap     = 'round';
  _sigCtx.lineJoin    = 'round';
  _sigDrawing = false; _sigHasStroke = false;

  function xyFrom(e){
    const r = canvas.getBoundingClientRect();
    const src = e.touches ? e.touches[0] : e;
    return {x: src.clientX - r.left, y: src.clientY - r.top};
  }
  function start(e){
    e.preventDefault();
    _sigDrawing = true;
    const {x,y} = xyFrom(e);
    _sigCtx.beginPath(); _sigCtx.moveTo(x,y);
  }
  function move(e){
    e.preventDefault();
    if(!_sigDrawing) return;
    const {x,y} = xyFrom(e);
    _sigCtx.lineTo(x,y); _sigCtx.stroke();
    if(!_sigHasStroke){
      _sigHasStroke = true;
      const hint = document.getElementById('sig-hint');
      if(hint) hint.style.display = 'none';
      const btn = document.getElementById('sig-submit-btn');
      if(btn) btn.disabled = false;
    }
  }
  function stop(){ _sigDrawing = false; }

  canvas.addEventListener('mousedown',  start);
  canvas.addEventListener('mousemove',  move);
  canvas.addEventListener('mouseup',    stop);
  canvas.addEventListener('mouseleave', stop); // évite trait parasite sur tablette/stylet si sortie hors canvas sans mouseup
  canvas.addEventListener('touchstart', start, {passive:false});
  canvas.addEventListener('touchmove',  move,  {passive:false});
  canvas.addEventListener('touchend',   stop);
}

function clearSigPad(){
  if(!_sigCtx) return;
  const canvas = document.getElementById('sig-canvas');
  if(!canvas) return;
  _sigCtx.clearRect(0, 0, canvas.width, canvas.height);
  _sigHasStroke = false;
  const hint = document.getElementById('sig-hint');
  if(hint) hint.style.display = '';
  const btn = document.getElementById('sig-submit-btn');
  if(btn) btn.disabled = true;
}

async function submitClientSig(missionId){
  const canvas = document.getElementById('sig-canvas');
  if(!canvas || !_sigHasStroke){ return; }
  const btn = document.getElementById('sig-submit-btn');
  if(btn) btn.disabled = true;
  const signature = canvas.toDataURL('image/png');
  try{
    const r = await fetch(API('transporteur-action'), {
      method:'POST',
      headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token},
      body: JSON.stringify({action:'sauvegarder_signature', livraison_id:missionId, signature}),
    });
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    applySignatureSuccess(missionId);
  }catch(e){
    // Hors ligne : on ne bloque plus la signature sur une 4G capricieuse —
    // "je veux pouvoir finaliser la signature même sans réseau" (Aly,
    // 2026-09-14).
    const m = STATE.missions.find(x => x.id === missionId);
    if(isNetworkError(e) && m){
      queueOfflineSignature(missionId, signature);
      applySignatureSuccess(missionId);
      renderOfflineBanner();
      showTToast("🔌 Hors ligne — signature enregistrée sur l'appareil, elle partira automatiquement dès le retour du réseau.");
      return;
    }
    showTToast(friendlyErrorMessage(e));
    if(btn) btn.disabled = false;
  }
}
// Mise à jour locale optimiste — réinitialise wizardViewIdx pour que
// renderDetail() avance automatiquement à l'étape Final (sans ça, si le
// transporteur avait navigué en arrière avant de signer, l'écran restait
// bloqué sur "Signature enregistrée" au lieu de passer à Terminer). Utilisée
// aussi bien après un envoi réussi qu'après une mise en file hors-ligne — le
// client a bien signé dans les deux cas, seul le moment de l'envoi diffère.
function applySignatureSuccess(missionId){
  const m = STATE.missions.find(x => x.id === missionId);
  if(m){ m.signature_client_ok = true; STATE.currentMission = m; }
  STATE.wizardViewIdx = null;
  renderDetail();
}
// ────────────────────────────────────────────────────────────────────────────

// Page 1 (avant "J'accepte") : juste de quoi juger la mission — type, créneau,
// zone. Page 2 (une fois démarrée) : la fiche client complète s'ouvre, avec un
// bouton d'appel direct et toutes les actions propres à l'étape en cours.
function renderDetail(){
  const m = STATE.currentMission;
  // Verrou "démarrer" : tant que la checklist du jour n'est pas validée, on
  // ne montre ni les coordonnées client (adresse précise, téléphone) ni les
  // boutons d'appel/message — seule la checklist est accessible depuis là.
  if(checklistBlocksMission(m)){
    document.getElementById('detail-screen').innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center">
        <button class="detail-back" style="margin-bottom:14px" onclick="backToMissions()">← Retour</button>
        <button class="detail-postpone" onclick="reporterMission()">⏪ Faire plus tard</button>
      </div>
      <div class="card">
        <div class="eyebrow">Avant de démarrer</div>
        <h1>🔒 Valide ta checklist</h1>
        <p class="sub">Assure-toi d'avoir tout le matériel avant de partir — les coordonnées du client s'affichent une fois la checklist validée.</p>
        <button class="btn btn-blue btn-block" onclick="openChecklistPopup(renderDetail)">🎒 Voir la checklist</button>
      </div>`;
    return;
  }
  const c = m.client || {};
  const isAutre = m.type === 'autre';
  const mapsUrl = (isAutre || m.adresse_libre)
    ? (m.adresse_libre ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(m.adresse_libre)}` : '')
    : (c.adresse ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(c.adresse)}` : '');
  const started = m.statut !== 'a_faire';

  // Mission libre : pas de fiche client, juste le titre saisi par l'admin,
  // l'adresse libre et l'itinéraire — pas d'étage/fenêtre/quantité/téléphone
  // puisqu'il n'y a pas de client rattaché.
  const infoRows = isAutre ? `
      <div class="info-row"><span class="info-ic">📝</span><span class="info-label">Détail</span><span class="info-val">${escHtml(m.titre||'—')}</span></div>
      <div class="info-row"><span class="info-ic">📍</span><span class="info-label">Adresse</span><span class="info-val">${escHtml(m.adresse_libre||'—')}</span></div>
      ${mapsUrl?`<a class="maps-link" href="${mapsUrl}" target="_blank" rel="noopener">🗺️ Ouvrir l'itinéraire dans Google Maps</a>`:''}
    ` : started ? `
      ${(m.appareil_numeros&&m.appareil_numeros.length&&!['livraison','changement'].includes(m.type))?`<div class="info-row"><span class="info-ic">🔢</span><span class="info-label">Climatiseur${m.appareil_numeros.length>1?'s':''}</span><span class="info-val">n°${m.appareil_numeros.join(', ')}</span></div>`:''}
      <div class="info-row"><span class="info-ic">👤</span><span class="info-label">Client</span><span class="info-val">${escHtml((c.prenom||'')+' '+(c.nom||''))}${c.raison_sociale?' · 🏢 '+escHtml(c.raison_sociale):''}</span></div>
      <div class="info-row"><span class="info-ic">📍</span><span class="info-label">Adresse</span><span class="info-val">${escHtml(m.adresse_libre||c.adresse||'—')}</span></div>
      ${m.type==='recuperation'&&c.date_fin?`<div class="info-row"><span class="info-ic">📅</span><span class="info-label">Location</span><span class="info-val">jusqu'au ${new Date(c.date_fin+'T12:00:00').toLocaleDateString('fr-FR',{day:'numeric',month:'short'})}</span></div>`:''}
      <div class="info-row"><span class="info-ic">🏢</span><span class="info-label">Étage</span><span class="info-val">${escHtml(c.etage||'—')} ${c.ascenseur&&c.ascenseur!=='—'?'· Ascenseur: '+escHtml(c.ascenseur):''}</span></div>
      <div class="info-row"><span class="info-ic">🪟</span><span class="info-label">Fenêtre</span><span class="info-val">${escHtml(c.fenetre||'—')}${m.fenetre_photo_ok?` <button onclick="voirPhotoFenetre(${m.id})" class="btn-chip">📷 Voir photo</button>`:''}</span></div>
      <div class="info-row"><span class="info-ic">📞</span><span class="info-label">Téléphone</span><span class="info-val">${c.tel?`<a href="tel:${encodeURIComponent(c.tel)}" style="color:var(--blue);text-decoration:none">${escHtml(c.tel)}</a>`:'—'}</span></div>
      ${c.tel_secondaire?`<div class="info-row"><span class="info-ic">☎️</span><span class="info-label">Secours</span><span class="info-val"><a href="tel:${encodeURIComponent(c.tel_secondaire)}" style="color:var(--blue);text-decoration:none">${escHtml(c.tel_secondaire)}</a></span></div>`:''}
      <div class="info-row"><span class="info-ic">❄️</span><span class="info-label">Quantité</span><span class="info-val">${c.quantite||1} climatiseur${(c.quantite||1)>1?'s':''}</span></div>
      ${c.instructions_acces?`<p class="step-hint" style="margin-top:10px">🔑 ${escHtml(c.instructions_acces)}</p>`:''}
      ${m.acces_difficile?`<p class="step-hint" style="margin-top:10px">📌 ${escHtml(m.acces_difficile)}</p>`:''}
      ${mapsUrl?`<a class="maps-link" href="${mapsUrl}" target="_blank" rel="noopener">🗺️ Ouvrir l'itinéraire dans Google Maps</a>`:''}
      ${c.tel?`<button class="btn btn-blue${m.client_notifie?'':' detail-notify-pulse'}" style="margin-bottom:8px" onclick="ouvrirPrevenirModal('sms')">${m.client_notifie?'✔ '+escHtml(c.prenom||'Client')+' prévenu':'🔔 Prévenir '+escHtml(c.prenom||'le client')+' de mon arrivée'}</button>`:''}
      ${c.tel_secondaire?`<a class="btn btn-grey" href="tel:${encodeURIComponent(c.tel_secondaire)}" style="margin-bottom:4px;text-decoration:none">☎️ Appeler le numéro de secours</a>`:''}
      ${c.tel_secondaire?(()=>{
        // "sms:" accepte le numéro tel quel (avec ou sans +), mais "wa.me"
        // exige un format international sans "0" ni "+" — d'où waNumber()
        // ici, au lieu du numéro brut utilisé jusqu'ici (jamais valide pour
        // wa.me sur un numéro français local ou un "+" international).
        const tSms=encodeURIComponent(c.tel_secondaire.replace(/\s+/g,''));
        const wWa=waNumber(c.tel_secondaire);
        const msg=encodeURIComponent(arrivalMessageText());
        return `<div style="display:flex;gap:8px;margin-bottom:12px"><a class="media-btn" href="sms:${tSms}?body=${msg}" style="flex:1;text-decoration:none;text-align:center"><span class="ic">📲</span> SMS secours</a>${wWa?`<a class="media-btn" href="https://wa.me/${wWa}?text=${msg}" target="_blank" rel="noopener" style="flex:1;text-decoration:none;text-align:center"><span class="ic">💬</span> WA secours</a>`:''}</div>`;
      })():''}
    ` : `
      <div class="info-row"><span class="info-ic">📍</span><span class="info-label">Adresse</span><span class="info-val">${escHtml(m.adresse_libre||c.adresse||'—')}</span></div>
      ${c.etage&&c.etage!=='—'?`<div class="info-row"><span class="info-ic">🏢</span><span class="info-label">Étage</span><span class="info-val">${escHtml(c.etage)}${c.ascenseur&&c.ascenseur!=='—'?' · Ascenseur : '+escHtml(c.ascenseur):''}</span></div>`:''}
      ${m.type==='recuperation'&&c.date_fin?`<div class="info-row"><span class="info-ic">📅</span><span class="info-label">Location</span><span class="info-val">jusqu'au ${new Date(c.date_fin+'T12:00:00').toLocaleDateString('fr-FR',{day:'numeric',month:'short'})}</span></div>`:''}
      ${(c.quantite&&c.quantite>1)?`<div class="info-row"><span class="info-ic">❄️</span><span class="info-label">Quantité</span><span class="info-val">${c.quantite} climatiseur${c.quantite>1?'s':''} à ${m.type==='recuperation'?'récupérer':'livrer'}</span></div>`:''}
      ${c.fenetre&&c.fenetre!=='—'?`<div class="info-row"><span class="info-ic">🪟</span><span class="info-label">Fenêtre</span><span class="info-val">${escHtml(c.fenetre)}</span></div>`:''}
      ${c.instructions_acces?`<p class="step-hint" style="margin-top:10px">🔑 ${escHtml(c.instructions_acces)}</p>`:''}
      ${mapsUrl?`<a class="maps-link" href="${mapsUrl}" target="_blank" rel="noopener">🗺️ Ouvrir l'itinéraire dans Google Maps</a>`:''}
    `;

  const enCours = ['acceptee','en_route','arrivee'].includes(m.statut);
  // Le parcours étape par étape ne s'applique qu'une fois sur place, le jour
  // prévu (jamais en avance — voir le garde-fou déjà existant dans
  // actionBtnsForMission) et pour les 3 types de mission qui ont des étapes
  // sur place. Le reste (pas encore acceptée, en attente d'une date future,
  // problème signalé) garde l'écran simple d'avant.
  const todayStr = todayParisStr();
  const isWizard = enCours && m.date_prevue<=todayStr && ['livraison','recuperation','changement'].includes(m.type);
  // "Faire plus tard" doit rester disponible même en Problème (le
  // transporteur peut se débloquer lui-même sans attendre qu'Aly résolve
  // l'incident) — distinct de enCours, qui ne doit PAS inclure "probleme"
  // sous peine de faire apparaître le parcours étape par étape à la place
  // du message "Problème signalé".
  const canPause = ['acceptee','en_route','arrivee','probleme'].includes(m.statut);
  if(isWizard && isMuskMission(m)){
    STATE.chatMode = false;
    renderMuskMission(m, mapsUrl, canPause);
    return;
  }
  const bodyHtml = isWizard ? missionWizardHtml(m, infoRows, mapsUrl) : `${renderStepper(m)}${infoRows}<div id="action-zone" style="margin-top:18px">${actionBtnsForMission(m)}</div><div class="err" id="detail-err"></div>`;
  document.getElementById('detail-screen').innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center">
      <button class="detail-back" style="margin-bottom:14px" onclick="handleDetailBack()">← Retour</button>
      ${canPause ? `<button class="detail-postpone" onclick="reporterMission()">⏪ Faire plus tard</button>` : ''}
    </div>
    <div class="card">
      ${(['acceptee','en_route','arrivee','probleme'].includes(m.statut) && m.date_prevue<todayStr) ? `<div class="detail-late-badge">⏰ En retard</div>` : ''}
      ${((m.client||{}).express && m.creneau) ? `<div class="detail-late-badge">🚀 À livrer avant ${escHtml(String(m.creneau).split(/[–-]/).pop().trim())}</div>` : ''}
      <h1 style="display:flex;align-items:center;gap:8px">${typeIconSvg(m.type,22)}${missionTypeLabel(m)}</h1>
      <div class="detail-date-badge"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0"><rect x="3.5" y="4.5" width="17" height="16" rx="2"/><path d="M3.5 9.5h17M8 3v3M16 3v3"/></svg>${escHtml(missionDateBadgeText(m.date_prevue))}${m.creneau?`<span class="detail-date-creneau">${escHtml(m.creneau)}</span>`:''}</div>
      ${m.montant_preview?`<div class="detail-earn">💶 ${Math.round(m.montant_preview/100)} €${(m.client||{}).hors_zone?' · Hors zone':''}${(m.client||{}).express?' · 🚀 Express':''}</div>`:''}
      <p class="sub">${STATUT_LABEL[m.statut]||m.statut}</p>
      ${bodyHtml}
    </div>
  `;
  // Lance le canvas de signature si on vient d'afficher l'étape signature
  if(isWizard && m.type === 'livraison' && !m.signature_client_ok){
    const _steps = missionStepDefs(m);
    const _idx = Math.min(STATE.wizardViewIdx == null ? missionStepIndex(m, _steps) : STATE.wizardViewIdx, missionStepIndex(m, _steps));
    if(_steps[_idx]?.key === 'signature') setTimeout(initSigCanvas, 60);
  }
}

// Ouvre directement l'app SMS ou WhatsApp du livreur avec un message
// pré-rempli et son prénom — plus personnel et plus fiable qu'un email
// automatique (le client peut répondre directement au livreur). L'envoi
// effectif reste un geste du livreur (il valide dans son app) ; l'API marque
// juste la mission comme "client prévenu" pour les stats, sans bloquer
// l'ouverture de la messagerie même si cet appel réseau échoue.
// Filet de sécurité : si le nom du transporteur n'est pas encore chargé
// (session tout juste rétablie), le client reçoit quand même un message
// correct plutôt qu'un "c'est de Loc'Air" bancal sans personne derrière.
// `minutes` : temps de trajet, calculé automatiquement (voir
// ouvrirPrevenirModal/calculerEtaPrevenir) ou modifié à la main par le
// livreur — 30 min par défaut si absent (position non partagée, API en
// échec...), jamais bloquant.
function arrivalMessageText(minutes){
  const prenomLivreur = (STATE.transporteurNom||'').trim().split(' ')[0] || 'votre livreur';
  const m = Number.isFinite(minutes) && minutes > 0 ? minutes : 30;
  return `Bonjour, c'est ${prenomLivreur}, votre livreur Loc'Air — j'arrive chez vous d'ici environ ${m} minutes.`;
}
function prevenirClientMessage(minutes){
  const m = STATE.currentMission;
  const c = (m && m.client) || {};
  return { c, msg: arrivalMessageText(minutes) };
}
// Feuille de confirmation avant d'envoyer le SMS/WhatsApp "j'arrive" — calcule
// automatiquement le temps de trajet réel (Google Routes) à partir de la
// position du livreur AU MOMENT où il appuie sur le bouton (position fraîche
// demandée au navigateur, jamais la dernière position trackée en base qui
// peut dater de plusieurs secondes) jusqu'à l'adresse du client. Le livreur
// peut modifier la durée avant d'envoyer. Jamais bloquant : la feuille
// s'affiche immédiatement avec 30 min par défaut, remplacée dès que le
// calcul aboutit (position ou réseau indisponibles → reste sur 30 min,
// toujours modifiable).
function ouvrirPrevenirModal(canal){
  const m = STATE.currentMission;
  const c = (m && m.client) || {};
  if(!c.tel) return;
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  overlay.id = 'prevenir-overlay';
  overlay.innerHTML = `
    <div class="sheet">
      <h1 style="margin-bottom:4px">📲 Prévenir le client</h1>
      <p class="sub" style="margin-bottom:14px">Le temps de trajet est estimé automatiquement — ajuste-le si besoin avant d'envoyer.</p>
      <label style="display:block;font-size:13px;color:var(--grey);margin-bottom:6px" for="prevenir-minutes">Arrivée dans (minutes)</label>
      <input type="number" id="prevenir-minutes" value="30" min="1" max="180" inputmode="numeric"
        style="width:100%;padding:14px;border-radius:var(--r);border:1.5px solid var(--rule);font-size:16px;margin-bottom:6px;font-family:var(--body)"
        oninput="updatePrevenirPreview()">
      <p id="prevenir-status" style="font-size:12.5px;color:var(--grey);margin-bottom:14px">📍 Calcul du temps de trajet…</p>
      <div class="card" style="margin-bottom:18px;font-size:14px;color:var(--black);line-height:1.5" id="prevenir-preview"></div>
      <button class="btn btn-green" onclick="confirmerPrevenirClient('${canal}')">✅ Envoyer</button>
      <button class="forgot-link" onclick="closePrevenirModal()">Annuler</button>
    </div>`;
  document.body.appendChild(overlay);
  overlay.addEventListener('click', e => { if(e.target===overlay) closePrevenirModal(); });
  updatePrevenirPreview();
  calculerEtaPrevenir(m.id);
}
function closePrevenirModal(){
  const overlay = document.getElementById('prevenir-overlay');
  if(overlay) overlay.remove();
}
function updatePrevenirPreview(){
  const input = document.getElementById('prevenir-minutes');
  const preview = document.getElementById('prevenir-preview');
  if(!input || !preview) return;
  preview.textContent = arrivalMessageText(parseInt(input.value));
}
async function calculerEtaPrevenir(livraisonId){
  const setStatus = (text) => { const el = document.getElementById('prevenir-status'); if(el) el.textContent = text; };
  if(!navigator.geolocation){ setStatus('Position indisponible — durée par défaut, modifiable.'); return; }
  navigator.geolocation.getCurrentPosition(async (pos) => {
    try{
      const r = await fetch(API('transporteur-eta'), {
        method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token},
        body: JSON.stringify({ livraison_id: livraisonId, lat: pos.coords.latitude, lng: pos.coords.longitude }),
      });
      const d = await r.json();
      const input = document.getElementById('prevenir-minutes');
      if(r.ok && d && Number.isFinite(d.minutes) && input){
        input.value = d.minutes;
        updatePrevenirPreview();
        setStatus('✅ Temps de trajet calculé automatiquement.');
      }else{
        setStatus('Estimation indisponible — durée par défaut, modifiable.');
      }
    }catch(e){
      setStatus('Estimation indisponible — durée par défaut, modifiable.');
    }
  }, () => {
    setStatus('Position non partagée — durée par défaut, modifiable.');
  }, { timeout: 6000, maximumAge: 0, enableHighAccuracy: false });
}
function confirmerPrevenirClient(canal){
  const input = document.getElementById('prevenir-minutes');
  const minutes = (input && parseInt(input.value)) || 30;
  closePrevenirModal();
  if(canal === 'whatsapp') prevenirClientWhatsapp(minutes);
  else prevenirClientSms(minutes);
}
// Message de l'étape "Arrivée" (devant chez le client) — distinct du message
// "j'arrive dans 30 min" de l'étape "En route". Toujours en français : rien
// n'enregistre la langue choisie par le client à sa réservation (voir plan).
function arriveeMessageText(){
  return "Merci de descendre, votre livraison Loc'Air est arrivée.";
}
// Ouvre le SMS natif avec le message "Arrivée" — pas d'envoi automatique
// serveur (contrairement à prevenirClientSms(), ce geste n'est pas tracké
// côté stats). Marque juste un état visuel local (bouton clignotant) une
// fois revenu dans l'app.
function prevenirArriveeSms(){
  const m = STATE.currentMission;
  const c = (m && m.client) || {};
  if(c.tel) window.location.href = `sms:${c.tel.replace(/\s+/g,'')}?body=${encodeURIComponent(arriveeMessageText())}`;
  STATE.detailArriveeSmsSentFor = m.id;
  renderDetail();
}
function prevenirClientSms(minutes){
  const { c, msg } = prevenirClientMessage(minutes);
  if(c.tel) window.location.href = `sms:${c.tel.replace(/\s+/g,'')}?body=${encodeURIComponent(msg)}`;
  doAction('prevenir_client');
}
// wa.me exige un numéro international sans "0" ni "+". Depuis le sélecteur
// d'indicatif pays du site public (2026-08-03), un numéro client stocké
// commence par "+" et porte déjà le vrai indicatif (ex. "+447823558309") —
// on ne devine plus rien, on retire juste le "+". Les anciennes
// réservations (avant ce correctif, jamais de "+") retombent sur l'ancienne
// supposition française, seul comportement possible sans indicatif connu.
function waNumber(tel){
  const t = String(tel||'').trim();
  if(!t) return '';
  if(t.startsWith('+')) return t.slice(1).replace(/\D/g,'');
  const digits = t.replace(/\D/g,'');
  return digits.startsWith('0') ? '33'+digits.slice(1) : digits;
}
function prevenirClientWhatsapp(minutes){
  const { c, msg } = prevenirClientMessage(minutes);
  const w = waNumber(c.tel);
  if(w) window.open(`https://wa.me/${w}?text=${encodeURIComponent(msg)}`, '_blank');
  doAction('prevenir_client');
}
async function voirPhotoFenetre(livraisonId){
  try{
    const r = await fetch(API('transporteur-action'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body:JSON.stringify({action:'fenetre_photo_url', livraison_id:livraisonId})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    // Ouvre la photo dans l'overlay standard de l'app (fond bleu-nuit + blur
    // + fade, comme partout ailleurs) plutôt qu'un fond noir codé à la main.
    const ov = document.createElement('div');
    ov.className = 'overlay';
    ov.style.cssText = 'flex-direction:column;align-items:center;padding:16px';
    ov.innerHTML=`<img src="${escHtml(d.url)}" style="max-width:100%;max-height:80vh;border-radius:var(--r);object-fit:contain;box-shadow:var(--sh-lg)"/><button class="btn btn-grey" style="max-width:220px;margin-top:14px" onclick="this.closest('div').remove()">Fermer</button>`;
    ov.onclick = e => { if(e.target===ov) ov.remove(); };
    document.body.appendChild(ov);
  }catch(e){
    const errEl = document.getElementById('detail-err');
    if(errEl){errEl.textContent = e.message; errEl.style.display='block';}
  }
}
let _actionInProgress = false;
async function doAction(action, extra){
  if(_actionInProgress) return;
  _actionInProgress = true;
  const errEl = document.getElementById('detail-err');
  if(errEl){errEl.style.display='none';}
  // Verrou anti-double-clic : sur le terrain (4G capricieuse), un double-tap
  // sur "Livraison OK" ne doit jamais déclencher deux fois la suite du
  // parcours (notification client, calcul du gain...).
  const zone = document.getElementById('action-zone');
  if(zone) zone.querySelectorAll('button').forEach(b => b.disabled = true);
  try{
    const r = await fetch(API('transporteur-action'), {
      method:'POST',
      headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token},
      body: JSON.stringify(Object.assign({action, livraison_id: STATE.currentMission.id}, extra||{}))
    });
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');

    // Le pool de missions "à faire" vient de changer (mission reportée ou
    // acceptée) : recalcule la tournée en tâche de fond (sans attendre, pour
    // ne pas ralentir la navigation) si une tournée est active — couvre
    // report/reprise/nouvelle mission/bascule en un seul point d'ancrage.
    if(action === 'reporter' || action === 'accepter') refreshTournee();

    if(action === 'livraison_ok' || action === 'retour_ok' || action === 'changement_ok' || action === 'autre_ok'){
      showCelebration(d.montant_du_cents || 0);
      return;
    }

    // "Faire plus tard" doit ramener directement à la liste des missions du
    // jour, prête à en démarrer une autre en un tap — sans ça, la mission
    // reportée (repassée en "à faire") était retrouvée par le code générique
    // plus bas et rouverte telle quelle : le livreur retombait sur l'écran
    // "J'accepte" de la mission qu'il venait justement de mettre de côté,
    // avec un aller-retour en plus pour revenir à la liste.
    if(action === 'reporter'){
      await fetchMissions();
      show('missions-screen'); renderMissions();
      return;
    }

    // Client injoignable après SMS + appel restés sans réponse (étape
    // "Arrivée") : contrairement aux autres catégories de problème, la
    // mission ne doit pas rester bloquée en "problème" — elle repart en
    // "à faire" (le livreur pourra y repasser plus tard) tout en gardant
    // l'incident déjà créé ci-dessus intact (voir action 'reporter',
    // api/transporteur-action.js:141, qui ne touche jamais "incidents").
    if(action === 'probleme' && extra && extra.probleme_type === 'client_absent'){
      await fetch(API('transporteur-action'), {
        method:'POST',
        headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token},
        body: JSON.stringify({action:'reporter', livraison_id: STATE.currentMission.id})
      });
    }

    // Client injoignable/problème signalé pendant une tournée en cours :
    // on passe directement à la mission la plus proche suivante plutôt que
    // de rouvrir celle qu'on vient justement de ne pas pouvoir traiter (voir
    // advanceTournee, qui recalcule depuis l'adresse où le livreur vient de
    // se trouver, pas depuis le point de départ du matin).
    if(action === 'probleme' && STATE.tourneeOrder.length){
      const justId = STATE.currentMission.id;
      await fetchMissions();
      const nextId = advanceTournee(justId);
      if(nextId){ openMission(nextId); return; }
      show('missions-screen'); renderMissions();
      return;
    }
    // TODO: pas de tournée active (STATE.tourneeOrder vide) — pas de
    // recalcul Google Routes en direct ici, simple retour à la liste des
    // missions ci-dessous. À rebrancher sur api/transporteur-route.js si
    // le besoin d'un vrai "suggère la mission la plus proche" se confirme
    // pour ce cas (transporteur qui a démarré une mission hors tournée).

    await fetchMissions();
    const m = STATE.missions.find(x => x.id === STATE.currentMission.id);
    // Réinitialise wizardViewIdx pour que le wizard avance à la bonne étape
    // après une action (ex: confirmer_vidange après navigation arrière depuis
    // une étape suivante) — sans ce reset, l'étape consultée restait affichée
    // même une fois terminée.
    if(m){
      STATE.wizardViewIdx = null; STATE.currentMission = m;
      if(STATE.chatMode){ MissionChat._onActionDone(action, m); }
      else { renderDetail(); show('detail-screen'); }
    } else if(STATE.chatMode){ MissionChat._onActionDone(action, null); }
    else { show('missions-screen'); renderMissions(); }
  }catch(e){
    // Accepter/refuser peut être déclenché directement depuis une carte de la
    // liste (pas seulement depuis l'écran détail) — dans ce cas #detail-err
    // n'est pas visible à l'écran, un message écrit dedans passerait inaperçu.
    const onListScreen = !document.getElementById('missions-screen')?.classList.contains('hidden');
    const msg = friendlyErrorMessage(e);
    if(onListScreen){
      showTToast(msg);
      await fetchMissions();
      renderMissions();
    }else if(STATE.chatMode){
      MissionChat._onError(friendlyErrorMessage(e));
    }else{
      renderDetail(); // reconstruit les boutons avec les bons états disabled/actifs — retaper le même bouton relance l'action
      const errEl2 = document.getElementById('detail-err');
      if(errEl2){errEl2.textContent = msg + ' — Appuyez à nouveau sur le bouton pour réessayer.'; errEl2.style.display='block';}
    }
  } finally {
    _actionInProgress = false;
  }
}

// Retour arrière si une mission a été acceptée par erreur (mauvais tap) —
// la remet dans "À faire" (même transporteur, pas de réassignation) sans
// perdre une éventuelle progression déjà enregistrée (photo, vidange).
function reporterMission(){
  doAction('reporter');
}

// ── Célébration (gamification, façon Uber/Deliveroo) ─────────────────────────
function showCelebration(montantCents){
  const overlay = document.createElement('div');
  overlay.className = 'celebrate';
  overlay.id = 'celebrate-overlay';
  const montant = (montantCents/100).toFixed(2).replace('.',',');
  const prenom = escHtml((STATE.transporteurNom||'').split(' ')[0] || '');
  overlay.innerHTML = `
    <div class="celebrate-card">
      <div class="celebrate-emoji" aria-hidden="true">🎉</div>
      <div class="celebrate-title">Mission accomplie${prenom?', '+prenom:''} !</div>
      <p class="celebrate-sub">Bien joué, le client va être content. On passe à la suite ?</p>
      ${montantCents>0?`<div class="celebrate-amount">+${montant} €</div>`:''}
      <button class="btn btn-blue" onclick="closeCelebration()">Continuer</button>
    </div>`;
  document.body.appendChild(overlay);
}
// Enchaîne directement sur la mission suivante de la liste (déjà acceptée en
// priorité, sinon la prochaine à traiter) plutôt que de renvoyer à la liste —
// le livreur reste dans le flux au lieu de retaper sur une carte.
async function closeCelebration(){
  const o = document.getElementById('celebrate-overlay');
  if(o) o.remove();
  const justId = STATE.currentMission ? STATE.currentMission.id : null;
  await loadMissions();
  // Tournée en cours : enchaîne sur la mission la plus proche suivante
  // (recalculée depuis l'adresse qu'on vient de quitter), pas seulement la
  // prochaine de la liste brute.
  if(STATE.tourneeOrder.length && justId){
    const nextId = advanceTournee(justId);
    if(nextId){ openMission(nextId); return; }
  }
  const next = STATE.missions.find(m => ['acceptee', 'en_route', 'arrivee'].includes(m.statut))
    || STATE.missions.find(m => m.statut === 'a_faire');
  if(next) openMission(next.id);
}

// ── Capture photo (preuve de mission obligatoire) ─────────────────────────────
// "camera" force la prise en direct ; "galerie" laisse le choix dans la
// photothèque du téléphone (photo déjà existante).
function startUpload(kind, source){
  const input = document.getElementById('media-input');
  input.setAttribute('accept', 'image/*');
  if(source==='camera') input.setAttribute('capture','environment');
  else input.removeAttribute('capture');
  STATE.pendingUpload = {kind};
  input.value = '';
  input.click();
}

// Redimensionne/réencode une photo avant envoi — une photo de smartphone
// pèse souvent 3-8 Mo (bien plus que nécessaire pour une preuve consultée à
// l'écran, jamais imprimée), et c'est précisément ce qui rendait l'appli
// "lente" pour joindre une photo sur une connexion mobile chez le client
// (retour terrain, 2026-07-30) : l'upload est proportionnel au poids du
// fichier, pas à la vitesse de l'appli elle-même. Réduit le poids d'un
// facteur 5-10 sans perte visible pour cet usage.
// createImageBitmap(..., {imageOrientation:'from-image'}) applique la
// rotation EXIF (photo prise en portrait) avant de dessiner sur le canvas —
// sans ça, une photo compressée peut ressortir affichée de travers, ce qui
// serait pire que le problème de lenteur qu'on corrige ici.
async function compressImage(file, maxDim, quality){
  maxDim = maxDim || 1600;
  quality = quality || 0.82;
  let bitmap;
  try{
    bitmap = await createImageBitmap(file, {imageOrientation:'from-image'});
  }catch(e){
    bitmap = await createImageBitmap(file);
  }
  let {width, height} = bitmap;
  if(width > maxDim || height > maxDim){
    if(width > height){ height = Math.round(height * maxDim / width); width = maxDim; }
    else{ width = Math.round(width * maxDim / height); height = maxDim; }
  }
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  canvas.getContext('2d').drawImage(bitmap, 0, 0, width, height);
  bitmap.close?.();
  return await new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Compression impossible')), 'image/jpeg', quality);
  });
}
// Envoi direct vers Supabase Storage avec quelques tentatives en cas de
// coupure réseau (fetch qui échoue sans réponse) — ne réessaie jamais une
// vraie erreur HTTP (413 fichier trop lourd, etc.), seulement un échec de
// connexion.
//
// Bug réel identifié sur le terrain (capture à l'appui, iPhone/Safari,
// 2026-08-05) : "TypeError: Load failed" systématique, en wifi/4G pleine
// barre, sur les 5 tentatives, à chaque fois instantanément. Vraie cause
// trouvée après coup : la Content-Security-Policy du site (vercel.json,
// directive connect-src) n'autorisait pas les requêtes vers le domaine de
// stockage Supabase (*.supabase.co) — le navigateur bloquait donc le fetch()
// AVANT même de tenter la connexion réseau, d'où l'échec instantané et
// identique à chaque tentative, indépendant du réseau. Corrigé en ajoutant
// https://*.supabase.co à connect-src. La lecture en ArrayBuffer ci-dessous
// n'était pas la vraie cause mais reste inoffensive et est conservée par
// prudence (corps de requête entièrement en mémoire avant l'envoi).
async function putFileWithRetry(url, file, contentType, attempts){
  attempts = attempts || 5;
  let lastErr;
  let body = file;
  try{ body = await file.arrayBuffer(); }catch(e){ /* repli sur le Blob/File d'origine si arrayBuffer() indisponible */ }
  for(let i=0; i<attempts; i++){
    try{
      return await fetch(url, {method:'PUT', headers:{'Content-Type': contentType || 'application/octet-stream'}, body});
    }catch(e){
      lastErr = e;
      if(i < attempts-1) await new Promise(r => setTimeout(r, 2000));
    }
  }
  // Un fetch qui échoue avant toute réponse peut avoir plusieurs causes bien
  // distinctes (vraie coupure réseau, blocage CSP/CORS, URL signée expirée...)
  // — le message ne présume donc plus "réseau faible" (ça a induit un vrai
  // transporteur en erreur alors qu'il avait pourtant du réseau, 2026-08-05),
  // juste que l'envoi a échoué. Le détail technique réel reste affiché en
  // petit dessous (voir err.detail dans uploadMedia) pour un vrai diagnostic
  // si ça se reproduit.
  const finalErr = new Error("Envoi échoué — reprends la photo pour réessayer.");
  finalErr.detail = lastErr ? `${lastErr.name || 'Error'}: ${lastErr.message || ''}` : '';
  throw finalErr;
}
document.getElementById('media-input').addEventListener('change', async (e) => {
  const rawFile = e.target.files[0];
  if(!rawFile || !STATE.pendingUpload) return;
  const {kind, ensuite} = STATE.pendingUpload;
  const mission = STATE.currentMission;
  uploadMedia(rawFile, kind, mission);
  // Mode 3 écrans : la photo n'est qu'une preuve, la suite s'ouvre tout de
  // suite (l'envoi continue en arrière-plan, voir uploadMedia).
  if(ensuite === 'numero') openQrManualEntry(true);
  else if(ensuite === 'etat_probleme') openEtatProblemeSheet();
});
// Relance le tout dernier envoi qui a échoué (voir STATE.lastFailedUpload,
// posé dans uploadMedia ci-dessous) — sans repasser par l'appareil photo/la
// galerie. Sur le terrain, en zone blanche, redemander une photo à chaque
// tentative ratée (3 essais auto déjà faits en interne, voir
// putFileWithRetry) doublait inutilement l'attente et la frustration : le
// fichier déjà pris reste en mémoire, seul l'envoi est retenté.
function retryFailedUpload(){
  const pending = STATE.lastFailedUpload;
  if(!pending) return;
  const mission = STATE.missions.find(m => m.id === pending.missionId);
  if(!mission) return;
  STATE.lastFailedUpload = null;
  uploadMedia(pending.rawFile, pending.kind, mission);
}
async function uploadMedia(rawFile, kind, mission){
  const isVideoFile = rawFile.type.startsWith('video');
  const previewUrl = URL.createObjectURL(rawFile);

  // "Photo client absent" reste bloquante : elle déclenche ensuite un vrai
  // changement de statut de mission (doAction('probleme', ...)) qui doit
  // attendre une confirmation serveur avant de faire basculer l'écran. Les
  // autres photos passent en optimiste, façon appli de messagerie : le
  // bouton passe à "fait" tout de suite, le transporteur enchaîne sans
  // fixer un écran "Envoi en cours" — l'envoi réel (compression + upload +
  // confirmation serveur) continue en arrière-plan pendant qu'il travaille.
  // En cas d'échec réel (coupure réseau...), l'état "fait" est annulé et le
  // transporteur est prévenu pour reprendre la photo : cette preuve sert en
  // cas de litige avec le client, jamais de faux "fait" sans confirmation.
  const optimistic = kind !== 'photo_absence';
  // Distinct de `_ok` (optimiste, flippé tout de suite pour l'UI) : `_pending`
  // reste vrai tant que l'envoi réel n'est pas confirmé par le serveur.
  // Sans ça, un livreur rapide pouvait taper "Confirmer la démonstration" (ou
  // le bouton final "OK — JE PARS") entre le moment où la coche verte
  // apparaît et celui où la photo est réellement enregistrée en base — le
  // serveur refusait alors avec "Photo requise" alors que la photo était
  // bien prise, juste pas encore arrivée (bug remonté par Aly, capture à
  // l'appui, 2026-08-04).
  mission[kind + '_pending'] = true;
  if(optimistic){ mission[kind + '_ok'] = true; renderDetail(); }

  // L'aperçu (miniature de ce qui vient d'être capturé) confirme que la
  // photo/vidéo a bien pris quelque chose d'exploitable, sans bloquer la
  // suite pour les cas optimistes ci-dessus.
  const zone = document.getElementById('action-zone');
  if(zone){
    if(!optimistic) zone.querySelectorAll('button').forEach(b => b.disabled = true);
    const previewEl = document.createElement('div');
    previewEl.className = 'upload-preview';
    previewEl.innerHTML = `
      ${isVideoFile ? `<video src="${previewUrl}" muted playsinline></video>` : `<img src="${previewUrl}" alt=""/>`}
      ${optimistic ? '' : `<p class="step-hint" style="margin:10px 0 0">⏳ Envoi en cours, ne quitte pas cet écran…</p>`}`;
    zone.prepend(previewEl);
  }

  try{
    // Compression avant envoi (voir compressImage ci-dessus) — jamais pour
    // une vidéo (accept="image/*" sur ce champ, mais on ne sait jamais), et
    // repli silencieux sur le fichier d'origine si la compression échoue
    // pour une raison quelconque (format inhabituel, navigateur ancien) :
    // mieux vaut un envoi plus lent qu'un envoi qui échoue.
    let file = rawFile;
    if(rawFile.type.startsWith('image')){
      try{ file = await compressImage(rawFile); }catch(e){ file = rawFile; }
    }

    const r1 = await fetch(API('transporteur-action'), {
      method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token},
      body: JSON.stringify({action:'demander_upload', livraison_id: mission.id, kind, content_type:file.type})
    });
    const d1 = await r1.json();
    if(!r1.ok) throw new Error(d1.error||'Erreur');

    const up = await putFileWithRetry(d1.signedUrl, file, file.type);
    if(!up.ok){
      let detail = '';
      try{ detail = (await up.text()).slice(0,200); }catch(_){}
      throw new Error(`Échec de l'envoi du fichier (${up.status})${detail?' : '+detail:''}`);
    }

    const r2 = await fetch(API('transporteur-action'), {
      method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token},
      body: JSON.stringify({action:'confirmer_media', livraison_id: mission.id, kind, path:d1.path})
    });
    if(!r2.ok) throw new Error('Erreur de confirmation');

    if(kind === 'photo_absence'){
      await doAction('probleme', {probleme_type:'client_absent'});
      return;
    }

    // Mise à jour locale (déjà faite en optimiste ci-dessus) plutôt qu'un
    // fetchMissions() complet (2 requêtes réseau supplémentaires,
    // transporteur-missions + transporteur-checklist) — confirmer_media ne
    // modifie QUE ce champ côté serveur (voir MEDIA_COLUMN dans
    // transporteur-action.js), pas la peine de tout recharger juste pour
    // ça. Un second renderDetail() nettoie l'aperçu temporaire prependé
    // plus haut, seulement si le livreur regarde toujours cette mission.
    mission[kind + '_ok'] = true;
    mission[kind + '_pending'] = false;
    if(STATE.currentMission === mission){
      if(STATE.chatMode){ MissionChat._onPhotoDone(); }
      else {
        // Voir captureFinalFormState() : cette confirmation arrive typiquement
        // pendant que le livreur remplit déjà l'écran final (checklist, état du
        // matériel) — sans cette sauvegarde/restauration, renderDetail() ci-
        // dessous effacerait tout ce qu'il vient de cocher/écrire.
        const formState = captureFinalFormState();
        renderDetail();
        restoreFinalFormState(formState);
      }
    }
  }catch(err){
    // Régression du jour (commit 56f82aa, "ne plus bloquer le bouton
    // Confirmer si réseau faible") : cette condition avait été inversée en
    // `!optimistic`, ce qui faisait l'inverse de ce que le commentaire plus
    // haut promet — sur un échec réel d'upload (photo/vidéo optimiste), le
    // flag "_ok" restait à true, et le livreur pouvait valider une étape
    // sans que la preuve soit jamais arrivée côté serveur.
    if(optimistic) mission[kind + '_ok'] = false;
    mission[kind + '_pending'] = false;
    if(STATE.currentMission === mission){
      // renderDetail() reconstruit les boutons avec leurs bons états
      // disabled/actifs (ex. "Livraison OK" doit rester verrouillé tant que
      // la vidéo n'est pas confirmée) — pas un simple re-enable en bloc. Même
      // sauvegarde/restauration qu'au succès ci-dessus (captureFinalFormState) :
      // un échec d'envoi pendant que le livreur a déjà rempli l'écran final
      // ne doit pas non plus lui faire tout perdre en plus de devoir reprendre
      // sa photo.
      const formState = captureFinalFormState();
      renderDetail();
      restoreFinalFormState(formState);
      const zone2 = document.getElementById('action-zone');
      if(zone2){
        const errEl = document.createElement('div');
        errEl.className='err'; errEl.style.display='block'; errEl.textContent = err.message;
        // Détail technique réel (voir putFileWithRetry) en petit dessous —
        // discret, mais lisible sur une capture d'écran envoyée à Aly si
        // l'échec se reproduit malgré un bon réseau (diagnostic précis
        // sinon impossible à distance : "réseau faible" peut masquer autre
        // chose, ex. une URL d'envoi expirée).
        if(err.detail){
          const detailEl = document.createElement('div');
          detailEl.style.cssText='font-size:11px;opacity:.55;margin-top:2px';
          detailEl.textContent = err.detail;
          errEl.appendChild(document.createElement('br'));
          errEl.appendChild(detailEl);
        }
        zone2.appendChild(errEl);
        // Le fichier déjà capturé reste en mémoire (voir STATE.lastFailedUpload)
        // pour permettre de relancer l'envoi sans repasser par l'appareil
        // photo/la galerie — voir retryFailedUpload().
        STATE.lastFailedUpload = {rawFile, kind, missionId: mission.id};
        const retryBtn = document.createElement('button');
        retryBtn.className = 'btn btn-blue btn-block';
        retryBtn.style.marginTop = '8px';
        retryBtn.textContent = '🔄 Réessayer l\'envoi (même photo)';
        retryBtn.onclick = retryFailedUpload;
        zone2.appendChild(retryBtn);
      }
    }else{
      // Le livreur a changé de mission pendant l'envoi en arrière-plan — pas
      // d'écran à corriger, mais il doit quand même être prévenu de l'échec.
      alert(`❌ Photo "${kind}" (mission #${mission.id}) : ${err.message} — réessaie sur cette mission.`);
    }
  }finally{
    URL.revokeObjectURL(previewUrl);
  }
}


// ── Code oublié ───────────────────────────────────────────────────────────────
function openForgotPin(){
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  overlay.id = 'forgot-overlay';
  overlay.innerHTML = `
    <div class="sheet">
      <h1 style="margin-bottom:6px">Code oublié ?</h1>
      <p class="sub">Entre l'email connu par Aly, on t'envoie ton code.</p>
      <input type="email" id="forgot-email" placeholder="ton@email.fr" autocomplete="email"/>
      <button class="btn btn-blue" id="forgot-send-btn" onclick="sendForgotPin()">Envoyer</button>
      <button class="forgot-link" onclick="closeForgotPin()">Annuler</button>
      <div class="ok-msg" id="forgot-ok"></div>
    </div>`;
  document.body.appendChild(overlay);
  overlay.addEventListener('click', e => { if(e.target===overlay) closeForgotPin(); });
}
function closeForgotPin(){
  const o = document.getElementById('forgot-overlay');
  if(o) o.remove();
}
async function sendForgotPin(){
  const email = document.getElementById('forgot-email').value.trim();
  const okEl = document.getElementById('forgot-ok');
  const btn = document.getElementById('forgot-send-btn');
  if(!email) return;
  if(btn && btn.disabled) return;
  if(btn){ btn.disabled = true; btn.textContent = 'Envoi…'; }
  try{
    const r = await fetch(API('transporteur-forgot-pin'), {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({email})});
    if(!r.ok) throw new Error('Erreur serveur');
  }catch(e){
    // Une vraie erreur réseau (pas de réponse du tout) ne doit jamais
    // afficher le même message que "email envoyé" — sans ça un livreur sans
    // réseau croit avoir reçu son code alors que rien n'est parti.
    okEl.style.color = 'var(--red)';
    okEl.textContent = "Impossible d'envoyer — vérifie ta connexion et réessaie.";
    okEl.style.display='block';
    if(btn){ btn.disabled = false; btn.textContent = 'Envoyer'; }
    return;
  }
  document.getElementById('forgot-email').style.display='none';
  document.querySelectorAll('#forgot-overlay .btn').forEach(b=>b.style.display='none');
  okEl.style.color = '';
  okEl.textContent = "Si cet email est connu, ton code vient d'être envoyé. Vérifie ta boîte mail.";
  okEl.style.display='block';
}

// ── Client redevenu joignable ─────────────────────────────────────────────────
// Le transporteur est autonome : les appels du client passent directement sur
// son propre téléphone (pas de bureau intermédiaire) — c'est donc lui qui
// déclenche cet écran, depuis le bouton "Client a rappelé" d'une mission "à
// faire" ayant un incident lié (voir actionBtnsForMission). Aly est prévenue
// côté serveur (pushToAdmin) une fois la mission reprise, pour suivre
// l'avancement sans avoir à faire quoi que ce soit elle-même.
async function handleClientDisponible(missionId){
  await fetchMissions();
  const m = STATE.missions.find(x => x.id === missionId);
  if(!m || m.statut !== 'a_faire') return; // déjà repris par quelqu'un d'autre entretemps
  const enCours = STATE.missions.find(x => x.id !== missionId && missionEstEnCours(x));
  const adresse = escHtml((m.client && m.client.adresse) || m.adresse_libre || 'cette mission');
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  overlay.id = 'client-dispo-overlay';
  overlay.innerHTML = enCours ? `
    <div class="sheet">
      <h1 style="margin-bottom:14px">📞 Client de nouveau joignable</h1>
      <p class="step-hint">Le client de la mission ${adresse} a rappelé.</p>
      <button class="btn btn-blue btn-block" style="margin-top:10px" onclick="closeClientDisponible()">Continuer ma mission actuelle</button>
      <button class="btn btn-green btn-block" style="margin-top:8px" onclick="basculerVersMission(${missionId})">🔁 Basculer sur cette mission</button>
    </div>` : `
    <div class="sheet">
      <h1 style="margin-bottom:14px">📞 Client de nouveau joignable</h1>
      <p class="step-hint">Le client de la mission ${adresse} a rappelé.</p>
      <button class="btn btn-blue btn-block" style="margin-top:10px" onclick="closeClientDisponible(); openMission(${missionId})">Voir la mission</button>
    </div>`;
  document.body.appendChild(overlay);
}
function closeClientDisponible(){
  const o = document.getElementById('client-dispo-overlay');
  if(o) o.remove();
}
// Reporter la mission en cours (B) puis accepter celle redevenue joignable
// (A) — même chaînage d'actions déjà existantes que "client absent"→"reporter"
// (voir doAction), pas de nouvelle action serveur dédiée.
async function basculerVersMission(missionId){
  closeClientDisponible();
  try{
    const enCours = STATE.missions.find(x => x.id !== missionId && missionEstEnCours(x));
    if(enCours){
      await fetch(API('transporteur-action'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify({action:'reporter', livraison_id: enCours.id})});
    }
    const r = await fetch(API('transporteur-action'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify({action:'accepter', livraison_id: missionId})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error || 'Erreur');
    refreshTournee();
    await fetchMissions();
    openMission(missionId);
  }catch(e){ showTToast(friendlyErrorMessage(e)); }
}

// ── Problème (aucune saisie de texte — juste une catégorie) ──────────────────
function openProbleme(){
  if(_actionInProgress){ showTToast('Action en cours, réessaie.'); return; }
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  overlay.id = 'probleme-overlay';
  overlay.innerHTML = `
    <div class="sheet">
      <h1 style="margin-bottom:14px">⚠️ Quel est le problème ?</h1>
      <a class="btn btn-grey btn-block" style="margin-bottom:14px;text-decoration:none" href="tel:${ADMIN_CONTACT_TEL}">☎️ Appeler Aly</a>
      <div class="section-title" style="margin-top:0">Besoin d'aide tout de suite</div>
      <div class="probleme-list">
        <button class="btn btn-amber" onclick="startClientAbsent('camera')">📵 Client absent — photo</button>
        <button class="btn btn-amber" onclick="sendProbleme('materiel_endommage')">🔧 Matériel endommagé</button>
      </div>
      <div class="section-title">Signaler un souci</div>
      <div class="probleme-list">
        <button class="btn btn-grey" onclick="sendProbleme('acces_impossible')">🚫 Accès impossible</button>
        <button class="btn btn-grey" onclick="sendProbleme('mauvaise_adresse')">📍 Mauvaise adresse</button>
        <button class="btn btn-grey" onclick="sendProbleme('probleme_technique')">⚙️ Problème technique</button>
        <button class="btn btn-grey" onclick="sendProbleme('refus_client')">🙅 Refus client</button>
        <button class="btn btn-grey" onclick="sendProbleme('retard')">⏰ Retard important</button>
        <button class="btn btn-grey" onclick="sendProbleme('autre')">❓ Autre problème</button>
      </div>
      <button class="forgot-link" onclick="closeProbleme()">Annuler</button>
    </div>`;
  document.body.appendChild(overlay);
  overlay.addEventListener('click', e => { if(e.target===overlay) closeProbleme(); });
}
function closeProbleme(){
  const o = document.getElementById('probleme-overlay');
  if(o) o.remove();
}
async function sendProbleme(type){
  closeProbleme();
  await doAction('probleme', {probleme_type: type});
}
// "Client absent" exige une photo de passage avant d'envoyer le SMS
// automatique — startUpload() enchaîne ensuite sur le signalement du problème
// une fois la photo confirmée (voir le listener de #media-input).
function startClientAbsent(source){
  closeProbleme();
  startUpload('photo_absence', source);
}

// ── Tutoriel prise en main (bibliothèque vidéo) ───────────────────────────────
// Bouton accessible en permanence (voir #tuto-fab + show()). Overlay type
// "sheet", même mécanique que openProbleme()/closeProbleme() — pas de
// navigation d'écran, donc rien n'est perdu sous l'overlay.
// Catégories éditables depuis l'admin (Module 10, voir api/admin-tutoriels.js
// et api/transporteur-tutoriels.js) — chargées à l'ouverture plutôt que
// figées ici, pour qu'un nouveau sujet créé par Aly apparaisse directement,
// sans mise à jour du code. "Installation" garde ses sous-types (types
// d'ouverture) en dur côté affichage, seule catégorie à en avoir besoin.
const TUTO_SOUS_TYPES = {installation:['Porte fenêtre','Fenêtre battante','Porte coulissante','Volet']};
let TUTO_CATEGORIES = [];
let TUTO_LIST_CACHE = null;
let TUTO_PLAYER = null; // {videoId, furthestTime} — état du visionnage en cours (1er passage)

async function fetchTutoCategories(){
  const r = await fetch(API('transporteur-tutoriels'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify({action:'list_categories'})});
  const d = await r.json();
  if(!r.ok) throw new Error(d.error||'Erreur');
  TUTO_CATEGORIES = (d.categories||[]).map(c => ({...c, sousTypes: TUTO_SOUS_TYPES[c.key]}));
  return TUTO_CATEGORIES;
}
async function fetchTutoList(){
  const r = await fetch(API('transporteur-tutoriels'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify({action:'list'})});
  const d = await r.json();
  if(!r.ok) throw new Error(d.error||'Erreur');
  TUTO_LIST_CACHE = d.videos || [];
  return TUTO_LIST_CACHE;
}
function ensureTutoOverlay(){
  let overlay = document.getElementById('tuto-overlay');
  if(!overlay){
    overlay = document.createElement('div');
    overlay.className = 'overlay';
    overlay.id = 'tuto-overlay';
    overlay.innerHTML = `<div class="sheet" id="tuto-sheet"><p class="empty">Chargement…</p></div>`;
    overlay.addEventListener('click', e => { if(e.target===overlay) closeTutoLibrary(); });
    document.body.appendChild(overlay);
  }
  return overlay;
}
function closeTutoLibrary(){
  const o = document.getElementById('tuto-overlay');
  if(o) o.remove();
  TUTO_PLAYER = null;
}
async function openTutoLibrary(){
  ensureTutoOverlay();
  try{
    await Promise.all([fetchTutoCategories(), fetchTutoList()]);
    renderTutoCategoryList();
  }catch(e){
    // Bibliothèque ouverte pendant une coupure réseau (fréquent : le livreur
    // ouvre le tuto juste avant d'entrer dans un immeuble mal capté) — sans
    // bouton "Réessayer" ici, la seule issue était de fermer l'overlay et de
    // rouvrir le bouton 🎓 depuis zéro pour retenter.
    const sheet = document.getElementById('tuto-sheet');
    if(sheet) sheet.innerHTML = `<p class="empty">Impossible de charger les tutoriels — vérifie ta connexion.</p><button class="btn btn-blue btn-block" style="margin-top:10px" onclick="openTutoLibrary()">↻ Réessayer</button><button class="btn btn-grey btn-block" style="margin-top:8px" onclick="closeTutoLibrary()">Fermer</button>`;
  }
}
const TUTO_PLAY_ICON = `<svg width="44" height="44" viewBox="0 0 44 44" fill="none"><circle cx="22" cy="22" r="22" fill="rgba(255,255,255,.85)"/><polygon points="18,13 34,22 18,31" fill="#1A5EDB"/></svg>`;
function tutoCardHtml(v, featured){
  const cls = `tuto-card${featured?' featured':''}${v.deja_vu?' done':''}`;
  const thumb = v.thumbnail_url
    ? `<img src="${escHtml(v.thumbnail_url)}" alt="" loading="lazy"><div class="tuto-card-play">${TUTO_PLAY_ICON}</div>`
    : `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;background:#EFF4FD">${TUTO_PLAY_ICON}</div>`;
  const label = `${escHtml(v.titre)}${v.deja_vu?' ✔':''}`;
  if(featured){
    // Titre en superposition sur l'image pour la grande carte
    return `<div class="${cls}" onclick="openTutoPlayer(${v.id})">
      <div class="tuto-card-img">${thumb}</div>
      <div class="tuto-card-label">${label}</div>
    </div>`;
  }
  return `<div class="${cls}" onclick="openTutoPlayer(${v.id})">
    <div class="tuto-card-img">${thumb}</div>
    <div class="tuto-card-label">${label}</div>
  </div>`;
}
function renderTutoCategoryList(){
  const sheet = document.getElementById('tuto-sheet');
  if(!sheet) return;
  const all = (TUTO_LIST_CACHE||[]).filter(v=>v.disponible).sort((a,b)=>a.ordre-b.ordre);
  const sectionsHtml = TUTO_CATEGORIES.filter(cat=>cat.actif).map(cat=>{
    const catVideos = all.filter(v=>v.categorie===cat.key);
    if(!catVideos.length) return '';
    const renderGroup = (title, videos) => {
      if(!videos.length) return '';
      const [first, ...rest] = videos;
      return `<p class="tuto-section-title">${escHtml(title)}</p>
        <div class="tuto-grid">
          ${tutoCardHtml(first, true)}
          ${rest.map(v=>tutoCardHtml(v, false)).join('')}
        </div>`;
    };
    if(cat.sousTypes){
      return cat.sousTypes.map(t=>renderGroup(t, catVideos.filter(v=>v.sous_categorie===t))).join('');
    }
    return renderGroup(cat.label, catVideos);
  }).join('');
  sheet.innerHTML = `
    <h1 style="margin-bottom:14px">Guides visuels</h1>
    ${sectionsHtml||'<p class="tuto-empty">Aucun guide disponible.</p>'}
    <a class="btn btn-blue btn-block" style="margin-top:14px;text-decoration:none" href="tel:${ADMIN_CONTACT_TEL}">📞 Contacter Aly</a>
    <button class="btn btn-grey btn-block" style="margin-top:8px" onclick="closeTutoLibrary()">Fermer</button>`;
}
async function openTutoPlayer(videoId){
  const sheet = document.getElementById('tuto-sheet');
  if(!sheet) return;
  const v = (TUTO_LIST_CACHE||[]).find(x => x.id===videoId);
  if(!v) return;
  sheet.innerHTML = `<p class="empty">Chargement de la vidéo…</p>`;
  try{
    const r = await fetch(API('transporteur-tutoriels'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify({action:'video_url', video_id:videoId})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    renderTutoPlayer(v, d.url);
  }catch(e){
    sheet.innerHTML = `<p class="empty">Vidéo indisponible.</p><button class="btn btn-grey btn-block" onclick="renderTutoCategoryList()">← Retour</button>`;
  }
}
function renderTutoPlayer(v, url){
  const sheet = document.getElementById('tuto-sheet');
  if(!sheet) return;
  const dejaVu = v.deja_vu;
  TUTO_PLAYER = {videoId: v.id, furthestTime: 0};
  sheet.innerHTML = `
    <button class="detail-back" style="margin-bottom:10px" onclick="renderTutoCategoryList()">← Retour</button>
    <h1 style="margin-bottom:10px;font-size:18px">${escHtml(v.titre)}</h1>
    <div id="tuto-player-wrap">
      <video id="tuto-video" src="${escHtml(url)}" playsinline webkit-playsinline disablepictureinpicture controlslist="nodownload noplaybackrate" ${dejaVu?'controls':''}></video>
    </div>
    ${dejaVu ? '' : `
      <div id="tuto-controls-row" style="display:flex;align-items:center;gap:10px;margin-top:10px">
        <button class="btn btn-blue" id="tuto-playpause" onclick="tutoTogglePlay()">▶️ Lecture</button>
        <span style="font-size:12px;color:var(--grey2)">À voir en entier la 1ère fois — pas de retour rapide possible</span>
      </div>
      <div class="tuto-progress-track"><div class="tuto-progress-fill" id="tuto-progress-fill"></div></div>`}
  `;
  const video = document.getElementById('tuto-video');
  if(!video || dejaVu) return;
  video.addEventListener('timeupdate', () => {
    if(video.currentTime > TUTO_PLAYER.furthestTime) TUTO_PLAYER.furthestTime = video.currentTime;
    const fill = document.getElementById('tuto-progress-fill');
    if(fill && video.duration) fill.style.width = Math.round((video.currentTime/video.duration)*100) + '%';
  });
  // Anti-avance : si l'utilisateur arrive quand même à sauter en avant (geste
  // natif malgré l'absence de controls — AirPlay, plein écran forcé...), on
  // le ramène au point le plus loin réellement visionné. C'est le vrai
  // mécanisme anti-skip, pas juste l'absence de l'attribut controls.
  video.addEventListener('seeking', () => {
    if(TUTO_PLAYER && video.currentTime > TUTO_PLAYER.furthestTime + 0.5){
      video.currentTime = TUTO_PLAYER.furthestTime;
    }
  });
  video.addEventListener('ended', () => tutoMarquerVu(v.id));
}
function tutoTogglePlay(){
  const video = document.getElementById('tuto-video');
  const btn = document.getElementById('tuto-playpause');
  if(!video) return;
  if(video.paused){ video.play(); if(btn) btn.textContent = '⏸️ Pause'; }
  else{ video.pause(); if(btn) btn.textContent = '▶️ Lecture'; }
}
async function tutoMarquerVu(videoId){
  try{
    await fetch(API('transporteur-tutoriels'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify({action:'marquer_vu', video_id:videoId})});
  }catch(e){}
  const v = (TUTO_LIST_CACHE||[]).find(x => x.id===videoId);
  if(v) v.deja_vu = true;
  // Repasse en lecteur natif complet (skip autorisé dès maintenant) sans
  // recharger toute la vue.
  const video = document.getElementById('tuto-video');
  if(video) video.setAttribute('controls', 'controls');
  document.getElementById('tuto-controls-row')?.remove();
  document.querySelector('.tuto-progress-track')?.remove();
}
// Ouvre directement le lecteur sur la 1ère vidéo active d'une catégorie —
// utilisé par l'étape BOX (checklist) pour lancer "Accès/sortie box" sans
// passer par la liste de catégories, et par l'étape Installation avec un
// 2e paramètre pour filtrer sur le type d'ouverture choisi.
async function openTutoVideo(categorie, sousCategorie){
  ensureTutoOverlay();
  try{
    await fetchTutoList();
    const v = (TUTO_LIST_CACHE||[]).filter(x => x.categorie===categorie && x.disponible && (!sousCategorie || x.sous_categorie===sousCategorie)).sort((a,b)=>a.ordre-b.ordre)[0];
    const sheet = document.getElementById('tuto-sheet');
    if(!v){
      if(sheet) sheet.innerHTML = `<p class="empty">Vidéo pas encore disponible.</p><button class="btn btn-grey btn-block" onclick="closeTutoLibrary()">Fermer</button>`;
      return;
    }
    await openTutoPlayer(v.id);
  }catch(e){
    const sheet = document.getElementById('tuto-sheet');
    if(sheet) sheet.innerHTML = `<p class="empty">Impossible de charger les tutoriels — vérifie ta connexion.</p><button class="btn btn-blue btn-block" style="margin-top:10px" onclick="openTutoVideo('${categorie}'${sousCategorie?`,'${sousCategorie}'`:''})">↻ Réessayer</button><button class="btn btn-grey btn-block" style="margin-top:8px" onclick="closeTutoLibrary()">Fermer</button>`;
  }
}

// ── Mon activité (gains, façon Uber Driver) ──────────────────────────────────
const VIREMENT_LABEL = {demande:'Demandé', verse:'Versé'};
const PAIEMENT_MISSION_LABEL = {en_attente:'En attente', valide:'Validé — à verser', paye:'Versé'};

async function loadActivite(){
  const zone = document.getElementById('activite-content');
  zone.innerHTML = '<p class="empty">Chargement…</p>';
  try{
    const [r, rs, rf] = await Promise.all([
      fetch(API('transporteur-earnings'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify({action:'resume'})}),
      fetch(API('transporteur-history'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify({action:'stats'})}),
      fetch(API('transporteur-facture'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify({action:'list'})}),
    ]);
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    const ds = await rs.json().catch(()=>null);
    const df = await rf.json().catch(()=>null);
    // Factures de la semaine déjà générées (Module facture hebdomadaire) —
    // indexées par période pour que missionsHistoryHtml sache, sans nouvel
    // appel réseau, si une semaine donnée a déjà sa facture ou non.
    STATE.activiteFacturesCache = (df && df.factures) || [];
    STATE.facturesByPeriode = {};
    STATE.activiteFacturesCache.forEach(f => { STATE.facturesByPeriode[f.periode_debut+'_'+f.periode_fin] = f; });
    renderActivite(d, rs.ok ? ds : null);
    markActiviteSeen(d.virements);
  }catch(e){
    zone.innerHTML = '<p class="empty">Impossible de charger ton activité — vérifie ta connexion.</p><button class="btn btn-blue btn-block" style="margin-top:10px" onclick="loadActivite()">↻ Réessayer</button>';
  }
}

// Mes gains, version « un écran = une action » (18/12/2026) : un grand
// chiffre (ce qui reste à te verser) et son seul bouton, puis aujourd'hui /
// ce mois en deux tuiles, puis l'historique. Le reste (stats détaillées,
// factures) passe en dessous, en petit.
const euros = c => (c||0).toFixed(2).replace('.',',')+' €';
function renderActivite(d, stats){
  const zone = document.getElementById('activite-content');
  STATE.activiteMissionsCache = d.missions || [];
  const demande = (d.virements||[]).find(v => v.statut==='demande');
  const enCours = Boolean(demande);
  // Virement demandé : on montre son montant (le solde peut déjà être à 0).
  const aVerser = enCours ? Math.max(d.non_verse_euros||0, (demande.montant_cents||0)/100) : (d.non_verse_euros||0);
  const enValidation = d.en_attente_validation_euros||0;
  const nJ = d.missions_aujourdhui||0, nM = d.missions_mois||0;
  const taux = stats ? Math.round((stats.taux_incidents||0)*100) : null;
  zone.innerHTML = `
    <div class="gn-hero">
      <div class="gn-label">${enCours?'Virement demandé':'À te verser'}</div>
      <div class="gn-amount">${euros(aVerser)}</div>
      ${enCours
        ? `<div class="gn-note">✓ C'est noté. Rien d'autre à faire.</div>`
        : aVerser>0
          ? `<button class="gn-btn" id="demander-virement-btn" onclick="demanderVirement()">Demander mon virement</button>`
          : `<div class="gn-note">Fais une mission : elle s'ajoute ici une fois validée.</div>`}
      ${enValidation>0?`<div class="gn-sub">+ ${euros(enValidation)} en cours de validation</div>`:''}
    </div>
    <div class="err" id="activite-err"></div>
    <div class="gn-tiles">
      <div class="gn-tile"><div class="gn-t-l">Aujourd'hui</div><div class="gn-t-n">${euros(d.gain_aujourdhui_euros)}</div><div class="gn-t-s">${nJ} mission${nJ>1?'s':''}</div></div>
      <div class="gn-tile"><div class="gn-t-l">Ce mois</div><div class="gn-t-n">${euros(d.gain_mois_euros)}</div><div class="gn-t-s">${nM} mission${nM>1?'s':''}</div></div>
    </div>
    ${stats?`<p class="gn-line">${stats.missions_realisees||0} missions depuis le début · ${stats.livraisons||0} livraisons · ${stats.recuperations||0} récupérations · ${taux} % d'incidents</p>`:''}
    <div class="section-title">Mes missions</div>
    <div style="display:flex;gap:8px;overflow-x:auto;margin-bottom:10px" id="mes-missions-filtres">
      ${Object.entries(MISSIONS_FILTRE_LABEL).map(([key,lbl]) => `
        <button class="btn ${key==='terminees'?'btn-blue':'btn-grey'}" style="flex-shrink:0;width:auto;border-radius:999px;padding:8px 16px;font-size:12.5px" onclick="switchMissionsFiltre('${key}')">${lbl}</button>`).join('')}
    </div>
    <div id="mes-missions-content">${missionsHistoryHtml(d.missions)}</div>
    ${(d.virements&&d.virements.length)?`
      <div class="section-title">Mes virements</div>
      <div class="card vlist">${d.virements.map(v => `
        <div class="vrow"><span>${new Date(v.created_at).toLocaleDateString('fr-FR')}</span><span>${(v.montant_cents/100).toFixed(2).replace('.',',')} €</span><span class="vchip ${v.statut}">${VIREMENT_LABEL[v.statut]||v.statut}</span></div>
      `).join('')}</div>` : ''}
    <button class="btn btn-grey btn-block" style="margin-top:16px" onclick="openMesFacturesSheet()">📄 Mes factures</button>
  `;
}
// Filtres "Mes missions" (Module 5, Partie 10) — "Terminées" reste affiché
// par défaut (données déjà chargées avec l'activité) ; les autres filtres
// vont chercher une liste dédiée (api/transporteur-history.js).
const MISSIONS_FILTRE_LABEL = {
  terminees: 'Terminées', en_attente: 'En attente', annulees: 'Annulées', avec_incident: 'Avec incident',
};
async function switchMissionsFiltre(filtre){
  STATE.missionsFiltre = filtre;
  document.querySelectorAll('#mes-missions-filtres .btn').forEach((b,i) => {
    b.className = `btn ${Object.keys(MISSIONS_FILTRE_LABEL)[i]===filtre?'btn-blue':'btn-grey'}`;
  });
  const zone = document.getElementById('mes-missions-content');
  if(!zone) return;
  if(filtre === 'terminees'){
    zone.innerHTML = missionsHistoryHtml(STATE.activiteMissionsCache || []);
    return;
  }
  zone.innerHTML = '<p class="empty">Chargement…</p>';
  try{
    const r = await fetch(API('transporteur-history'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify({action:'list', filtre})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    zone.innerHTML = missionsFiltreListHtml(d.missions);
  }catch(e){
    zone.innerHTML = `<p class="empty">Impossible de charger cette liste — vérifie ta connexion.</p><button class="btn btn-blue btn-block" style="margin-top:10px" onclick="switchMissionsFiltre('${filtre}')">↻ Réessayer</button>`;
  }
}
// Statuts qu'on retrouve encore dans STATE.missions (le pool "actif" chargé
// par fetchMissions) — seuls ceux-là peuvent vraiment s'ouvrir via
// openMission ; une mission annulée/refusée n'y figure plus, on affiche
// alors directement le motif du problème au lieu d'un lien mort.
const MISSION_STATUTS_OUVRABLES = ['a_faire','acceptee','en_route','arrivee','probleme'];
function openMissionFromHistory(id){
  const m = STATE.missions.find(x => x.id === id);
  if(!m){ showTToast("Cette mission n'est plus ouvrable — elle est close."); return; }
  switchTab('missions');
  openMission(id);
}
function missionsFiltreListHtml(missions){
  if(!missions || !missions.length) return `<p class="empty">Aucune mission dans cette catégorie.</p>`;
  return `<div class="card vlist">${missions.map(m => {
    const ouvrable = MISSION_STATUTS_OUVRABLES.includes(m.statut);
    const problemeTxt = m.probleme_type ? (PROBLEME_TYPE_LABEL[m.probleme_type] || m.probleme_type) : '';
    return `
    <div class="vrow" style="align-items:flex-start${ouvrable?';cursor:pointer':''}" ${ouvrable?`onclick="openMissionFromHistory(${m.id})"`:''}>
      <span>
        <span class="mcard-icon">${typeIconSvg(m.type,14)}</span>
        ${TYPE_LABEL[m.type]||m.type}
        <div class="mcard-meta" style="margin-top:2px">${m.date_prevue?new Date(m.date_prevue+'T12:00:00').toLocaleDateString('fr-FR',{day:'numeric',month:'short'}):''}${m.client?' · '+escHtml(m.client):''}</div>
        ${problemeTxt?`<div class="mcard-meta" style="margin-top:2px">${escHtml(problemeTxt)}</div>`:''}
      </span>
      <span style="text-align:right;flex-shrink:0;font-weight:700">${((m.montant_cents||0)/100).toFixed(2).replace('.',',')} €</span>
    </div>`;
  }).join('')}</div>`;
}
// Historique mission par mission, groupé par mois PUIS par semaine (menus
// déroulants natifs imbriqués — seuls le mois et la semaine en cours sont
// ouverts par défaut) : retrouver vite un montant sur une semaine précise
// (déclarations URSSAF) sans encombrer l'écran de filtres ou de menus
// supplémentaires — juste un niveau de détail en plus au même geste (taper
// pour déplier), et chaque mission garde sa date exacte visible pour
// retrouver "un jour en particulier" sans 3e niveau de menu.
// Regroupement en heure de Paris (parisDateKey ci-dessous), cohérent avec le
// découpage jour/semaine utilisé côté serveur pour générer les factures
// (voir _lib/transporteurFacture.js) — sans ça, une mission faite tard le
// soir pourrait apparaître dans une semaine différente à l'écran et sur la
// facture PDF réellement générée.
function parisDateKey(iso){
  if(!iso) return '';
  return new Date(iso).toLocaleDateString('fr-CA', {timeZone:'Europe/Paris'}); // YYYY-MM-DD
}
function mondayOfWeek(dateKey){
  const d = new Date(dateKey+'T12:00:00'); // midi : évite qu'un changement d'heure fasse basculer le jour
  const day = d.getDay(); // 0=dimanche..6=samedi
  d.setDate(d.getDate() + (day===0 ? -6 : 1-day));
  return d.toISOString().slice(0,10);
}
function addDaysKey(dateKey, n){
  const d = new Date(dateKey+'T12:00:00');
  d.setDate(d.getDate()+n);
  return d.toISOString().slice(0,10);
}
function weekLabel(mondayKey){
  const sundayKey = addDaysKey(mondayKey, 6);
  const d1 = new Date(mondayKey+'T12:00:00');
  const d2 = new Date(sundayKey+'T12:00:00');
  const sameMonth = d1.getMonth()===d2.getMonth();
  const d1s = d1.toLocaleDateString('fr-FR', sameMonth?{day:'numeric'}:{day:'numeric',month:'short'});
  const d2s = d2.toLocaleDateString('fr-FR', {day:'numeric', month:'short'});
  return `Semaine du ${d1s} au ${d2s}`;
}
// Bouton "Générer la facture" ou badge "déjà envoyée", selon STATE.facturesByPeriode
// (chargé une fois par loadActivite, voir plus haut) — pas de nouvel appel
// réseau pour chaque semaine affichée.
function factureWeekActionHtml(periodeDebut, periodeFin){
  const f = (STATE.facturesByPeriode||{})[periodeDebut+'_'+periodeFin];
  if(f){
    return `<div style="margin-top:10px;padding-top:10px;border-top:1px solid var(--rule);display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
      <span style="font-size:12.5px;color:var(--green);font-weight:600">✅ Facture envoyée · ${escHtml(f.numero)}</span>
      <a class="btn btn-grey" style="padding:6px 12px;font-size:12px" href="${API('transporteur-facture-view')}?token=${f.access_token}&dl=1" target="_blank" rel="noopener">⬇️ Télécharger</a>
    </div>`;
  }
  return `<button class="btn btn-blue" style="margin-top:10px;padding:8px 14px;font-size:12.5px" onclick="openFactureSemaineSheet('${periodeDebut}','${periodeFin}')">🧾 Générer la facture de cette semaine</button>`;
}
function missionsHistoryHtml(missions){
  // Même message d'état vide que missionsFiltreListHtml (les 3 autres
  // filtres "Mes missions") — un simple retour vide laissait la zone sous
  // "Mes missions" complètement blanche, sans expliquer pourquoi il n'y a
  // rien à voir.
  if(!missions || !missions.length) return `<p class="empty">Aucune mission dans cette catégorie.</p>`;
  // Accès aux photos limité aux missions des 90 derniers jours (même règle
  // que api/transporteur-missions.js action 'past_photos') — pas la peine
  // d'afficher un bouton qui échouera pour une mission plus ancienne.
  const photoCutoff = new Date(); photoCutoff.setDate(photoCutoff.getDate() - 90);
  const months = {};
  missions.forEach(m => {
    const dayKey = parisDateKey(m.fait_at);
    if(!dayKey) return;
    const monthKey = dayKey.slice(0,7);
    const weekKey = mondayOfWeek(dayKey);
    const mg = (months[monthKey] = months[monthKey] || {});
    (mg[weekKey] = mg[weekKey] || []).push(m);
  });
  const monthKeys = Object.keys(months).sort().reverse();
  const monthLabel = key => {
    const [y,mo] = key.split('-').map(Number);
    return new Date(y, mo-1, 1).toLocaleDateString('fr-FR', {month:'long', year:'numeric'});
  };
  return `
    <div class="section-title">Historique des missions</div>
    ${monthKeys.map((mkey,mi) => {
      const weekKeys = Object.keys(months[mkey]).sort().reverse();
      const monthItems = weekKeys.flatMap(wk => months[mkey][wk]);
      const monthTotal = monthItems.reduce((s,m)=>s+(m.montant_cents||0),0);
      return `
      <details class="card month-details" ${mi===0?'open':''} style="margin-bottom:10px;padding:16px 18px">
        <summary style="cursor:pointer;display:flex;justify-content:space-between;align-items:center;gap:8px;font-weight:700;list-style:none">
          <span style="text-transform:capitalize">${monthLabel(mkey)}</span>
          <span style="display:flex;align-items:center;gap:8px;font-weight:600;color:var(--grey)">${monthItems.length} mission${monthItems.length>1?'s':''} · ${(monthTotal/100).toFixed(2).replace('.',',')} €<span class="month-chevron">›</span></span>
        </summary>
        <div>
          ${weekKeys.map((wk,wi) => {
            const items = months[mkey][wk];
            const weekTotal = items.reduce((s,m)=>s+(m.montant_cents||0),0);
            const sunday = addDaysKey(wk,6);
            return `
            <details class="card month-details week-details" ${(mi===0&&wi===0)?'open':''} style="margin:10px 0 0;padding:12px 14px;box-shadow:none;border:1px solid var(--rule)">
              <summary style="cursor:pointer;display:flex;justify-content:space-between;align-items:center;gap:8px;font-weight:600;font-size:13.5px;list-style:none">
                <span>${weekLabel(wk)}</span>
                <span style="display:flex;align-items:center;gap:8px;font-weight:600;color:var(--grey);font-size:12.5px">${items.length} mission${items.length>1?'s':''} · ${(weekTotal/100).toFixed(2).replace('.',',')} €<span class="month-chevron">›</span></span>
              </summary>
              <div class="vlist">
                ${items.map(m => `
                  <div class="vrow" style="align-items:flex-start">
                    <span>
                      <span class="mcard-icon">${typeIconSvg(m.type,14)}</span>
                      ${TYPE_LABEL[m.type]||m.type}
                      <div class="mcard-meta" style="margin-top:2px">${m.fait_at?new Date(m.fait_at).toLocaleDateString('fr-FR',{day:'numeric',month:'short'}):''}${m.client?' · '+escHtml(m.client):''}</div>
                      ${(m.fait_at && new Date(m.fait_at) >= photoCutoff) ? `<button class="btn btn-grey" style="margin-top:6px;padding:8px 12px;font-size:12px" onclick="openMissionMedia(${m.id})">📷 Photos</button>` : ''}
                    </span>
                    <span style="text-align:right;flex-shrink:0">
                      <div style="font-weight:700">${(m.montant_cents/100).toFixed(2).replace('.',',')} €</div>
                      <span class="vchip ${m.statut_paiement==='paye'?'verse':'demande'}" style="margin-top:4px">${PAIEMENT_MISSION_LABEL[m.statut_paiement]||'—'}</span>
                    </span>
                  </div>`).join('')}
              </div>
              ${factureWeekActionHtml(wk, sunday)}
            </details>`;
          }).join('')}
        </div>
      </details>`;
    }).join('')}
  `;
}

// ── Facture hebdomadaire (Module facture hebdomadaire, 2026-08-17) ──────────
// Sheet réutilisé pour 2 écrans : "Générer la facture de cette semaine"
// (aperçu → validation → envoi) et "Mes factures" (liste flat de tout
// l'historique) — même overlay/sheet que les tutoriels (#tuto-overlay),
// aucune nouvelle classe CSS nécessaire.
function ensureFactureOverlay(){
  let overlay = document.getElementById('facture-overlay');
  if(!overlay){
    overlay = document.createElement('div');
    overlay.className = 'overlay';
    overlay.id = 'facture-overlay';
    overlay.innerHTML = `<div class="sheet" id="facture-sheet"><p class="empty">Chargement…</p></div>`;
    overlay.addEventListener('click', e => { if(e.target===overlay) closeFactureOverlay(); });
    document.body.appendChild(overlay);
  }
  return overlay;
}
function closeFactureOverlay(){
  document.getElementById('facture-overlay')?.remove();
}
async function openFactureSemaineSheet(periodeDebut, periodeFin){
  ensureFactureOverlay();
  const sheet = document.getElementById('facture-sheet');
  sheet.innerHTML = '<p class="empty">Chargement…</p>';
  try{
    const r = await fetch(API('transporteur-facture'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify({action:'resume_semaine', periode_debut:periodeDebut, periode_fin:periodeFin})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    if(d.deja_generee){
      const f = d.facture;
      sheet.innerHTML = `
        <h2 style="margin-bottom:6px">🧾 Facture déjà envoyée</h2>
        <p class="sub" style="margin-bottom:16px">${weekLabel(periodeDebut)}</p>
        <div class="stat-tile" style="margin-bottom:16px"><div class="n">${(f.montant_total_cents/100).toFixed(2).replace('.',',')} €</div><div class="l">${escHtml(f.numero)}</div></div>
        <a class="btn btn-blue btn-block" href="${API('transporteur-facture-view')}?token=${f.access_token}&dl=1" target="_blank" rel="noopener">⬇️ Télécharger le PDF</a>
        <button class="btn btn-grey btn-block" style="margin-top:10px" onclick="closeFactureOverlay()">Fermer</button>`;
      return;
    }
    if(!d.nb_missions){
      sheet.innerHTML = `<h2 style="margin-bottom:6px">🧾 Facture de la semaine</h2><p class="empty">Aucune mission terminée sur cette semaine — rien à facturer.</p><button class="btn btn-grey btn-block" style="margin-top:10px" onclick="closeFactureOverlay()">Fermer</button>`;
      return;
    }
    // Profil incomplet (SIRET/adresse) : la facture partira quand même (pas
    // question de bloquer un revenu pour ça), mais elle ne sera pas
    // légalement complète — mieux vaut le dire ici, au moment où ça compte,
    // plutôt que de laisser un "SIRET non renseigné" silencieux sur un
    // document déjà envoyé (audit facturation, 2026-08-20).
    const profilIncomplet = !d.siret || !d.adresse_facturation;
    sheet.innerHTML = `
      <h2 style="margin-bottom:6px">🧾 Facture de la semaine</h2>
      <p class="sub" style="margin-bottom:16px">${weekLabel(periodeDebut)}</p>
      <div class="stat-tile" style="margin-bottom:8px"><div class="n">${(d.montant_total_cents/100).toFixed(2).replace('.',',')} €</div><div class="l">${d.nb_missions} mission${d.nb_missions>1?'s':''} terminée${d.nb_missions>1?'s':''}</div></div>
      ${profilIncomplet ? `<p class="sub" style="margin-bottom:12px;color:var(--red,#9b2c1a)">⚠️ ${!d.siret&&!d.adresse_facturation?'SIRET et adresse non renseignés':!d.siret?'SIRET non renseigné':'Adresse non renseignée'} — ta facture partira quand même, mais elle ne sera pas complète. <a href="#" onclick="event.preventDefault();openInfosFacturationSheet()" style="font-weight:700">Compléter avant d'envoyer →</a></p>` : ''}
      <p class="sub" style="margin-bottom:16px">Elle sera envoyée automatiquement par email à Loc'Air, et restera consultable ici et dans "Mes factures".</p>
      <div class="err" id="facture-sheet-err"></div>
      <button class="btn btn-blue btn-block" id="facture-confirm-btn" onclick="confirmerFactureSemaine('${periodeDebut}','${periodeFin}')">✅ Valider et envoyer</button>
      <button class="btn btn-grey btn-block" style="margin-top:10px" onclick="closeFactureOverlay()">Annuler</button>`;
  }catch(e){
    sheet.innerHTML = `<p class="empty">Impossible de charger — vérifie ta connexion.</p><button class="btn btn-grey btn-block" style="margin-top:10px" onclick="closeFactureOverlay()">Fermer</button>`;
  }
}
async function confirmerFactureSemaine(periodeDebut, periodeFin){
  const btn = document.getElementById('facture-confirm-btn');
  const errEl = document.getElementById('facture-sheet-err');
  if(errEl) errEl.style.display = 'none';
  if(btn){ btn.disabled = true; btn.textContent = 'Envoi…'; }
  try{
    const r = await fetch(API('transporteur-facture'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify({action:'generer', periode_debut:periodeDebut, periode_fin:periodeFin})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    showTToast("Facture envoyée à Loc'Air ✅");
    closeFactureOverlay();
    loadActivite(); // recharge la liste + le statut de la semaine (bouton → badge "envoyée")
  }catch(e){
    if(errEl){ errEl.textContent = e.message; errEl.style.display = 'block'; }
    if(btn){ btn.disabled = false; btn.textContent = '✅ Valider et envoyer'; }
  }
}
// "Mes documents — Mes factures" : liste flat de tout l'historique, déjà en
// cache (chargée par loadActivite) — pas de nouvel appel réseau à l'ouverture.
function openMesFacturesSheet(){
  ensureFactureOverlay();
  const sheet = document.getElementById('facture-sheet');
  const list = STATE.activiteFacturesCache || [];
  sheet.innerHTML = `
    <h2 style="margin-bottom:6px">📄 Mes factures</h2>
    <button class="btn btn-grey" style="margin-bottom:14px;padding:7px 12px;font-size:12.5px" onclick="openInfosFacturationSheet()">✏️ Mes informations de facturation</button>
    ${!list.length ? '<p class="empty">Aucune facture générée pour l\'instant — dépliue une semaine dans "Mes missions" pour en créer une.</p>' : `<div class="vlist">${list.map(f => `
      <div class="vrow" style="align-items:flex-start">
        <span>
          <div style="font-weight:700">${escHtml(f.numero)}</div>
          <div class="mcard-meta" style="margin-top:2px">${weekLabel(f.periode_debut)} · ${f.nb_missions} mission${f.nb_missions>1?'s':''}</div>
        </span>
        <span style="text-align:right;flex-shrink:0">
          <div style="font-weight:700">${(f.montant_total_cents/100).toFixed(2).replace('.',',')} €</div>
          <a class="btn btn-grey" style="margin-top:4px;padding:5px 10px;font-size:11.5px" href="${API('transporteur-facture-view')}?token=${f.access_token}&dl=1" target="_blank" rel="noopener">⬇️ PDF</a>
        </span>
      </div>`).join('')}</div>`}
    <button class="btn btn-grey btn-block" style="margin-top:16px" onclick="closeFactureOverlay()">Fermer</button>`;
}
// SIRET/adresse facultatifs, utilisés en en-tête de la facture PDF — jusqu'ici
// seul l'admin pouvait les saisir depuis la fiche transporteur (demande
// d'Aly, 2026-08-17 : que chacun renseigne les siennes soi-même).
async function openInfosFacturationSheet(){
  ensureFactureOverlay();
  const sheet = document.getElementById('facture-sheet');
  sheet.innerHTML = '<p class="empty">Chargement…</p>';
  try{
    const r = await fetch(API('transporteur-facture'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify({action:'get_profil'})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    sheet.innerHTML = `
      <h2 style="margin-bottom:6px">✏️ Mes informations de facturation</h2>
      <p class="sub" style="margin-bottom:16px">Nécessaires pour que tes factures soient légalement complètes (elles partent quand même sans, mais incomplètes). Laisse vide si tu ne sais pas encore, tu pourras revenir plus tard.</p>
      <label for="if-siret">SIRET</label>
      <input type="text" id="if-siret" value="${escHtml(d.siret||'')}" placeholder="123 456 789 00012"/>
      <label for="if-adresse" style="margin-top:12px">Adresse</label>
      <input type="text" id="if-adresse" value="${escHtml(d.adresse_facturation||'')}" placeholder="12 rue Exemple, 06000 Nice"/>
      <div class="err" id="if-err"></div>
      <button class="btn btn-blue btn-block" style="margin-top:16px" id="if-save-btn" onclick="saveInfosFacturation()">Enregistrer</button>
      <button class="btn btn-grey btn-block" style="margin-top:10px" onclick="openMesFacturesSheet()">← Retour à mes factures</button>`;
  }catch(e){
    sheet.innerHTML = `<p class="empty">Impossible de charger — vérifie ta connexion.</p><button class="btn btn-grey btn-block" style="margin-top:10px" onclick="openMesFacturesSheet()">← Retour</button>`;
  }
}
async function saveInfosFacturation(){
  const btn = document.getElementById('if-save-btn');
  const errEl = document.getElementById('if-err');
  if(errEl) errEl.style.display = 'none';
  if(btn){ btn.disabled = true; btn.textContent = 'Enregistrement…'; }
  try{
    const siret = document.getElementById('if-siret').value;
    const adresse_facturation = document.getElementById('if-adresse').value;
    const r = await fetch(API('transporteur-facture'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify({action:'update_profil', siret, adresse_facturation})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    showTToast('Informations enregistrées ✅');
    openMesFacturesSheet();
  }catch(e){
    if(errEl){ errEl.textContent = e.message; errEl.style.display = 'block'; }
    if(btn){ btn.disabled = false; btn.textContent = 'Enregistrer'; }
  }
}

const MISSION_PHOTO_LABEL = {
  photo_depart:       '📦 Départ / état des lieux',
  photo_installation: '🔧 Installation',
  photo_retour:       '🔄 Récupération',
  photo_absence:      '🚪 Client absent',
};
function closeMissionMedia(){
  const o = document.getElementById('mission-media-overlay');
  if(o) o.remove();
}
async function openMissionMedia(livraisonId){
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  overlay.id = 'mission-media-overlay';
  overlay.innerHTML = `<div class="sheet"><p class="empty">Chargement…</p></div>`;
  overlay.addEventListener('click', e => { if(e.target===overlay) closeMissionMedia(); });
  document.body.appendChild(overlay);
  const sheet = overlay.querySelector('.sheet');
  try{
    const r = await fetch(API('transporteur-missions'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify({action:'past_photos', livraison_id:livraisonId})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    const kinds = Object.keys(d.photos||{});
    sheet.innerHTML = `
      <h1 style="margin-bottom:14px">📷 Photos de la mission</h1>
      ${kinds.length ? kinds.map(kind => `
        <div class="upload-preview">
          <div class="section-title" style="margin-bottom:6px">${MISSION_PHOTO_LABEL[kind]||kind}</div>
          <img src="${escHtml(d.photos[kind])}"/>
        </div>`).join('') : `<p class="empty">Aucune photo pour cette mission.</p>`}
      <button class="btn btn-blue btn-block" style="margin-top:6px" onclick="closeMissionMedia(); openTutoLibrary();">🎓 Revoir le tutoriel</button>
      <button class="btn btn-grey btn-block" style="margin-top:10px" onclick="closeMissionMedia()">Fermer</button>
    `;
  }catch(e){
    sheet.innerHTML = `<p class="empty">${escHtml(e.message)}</p><button class="btn btn-grey btn-block" onclick="closeMissionMedia()">Fermer</button>`;
  }
}

async function demanderVirement(){
  const errEl = document.getElementById('activite-err');
  const btn = document.getElementById('demander-virement-btn');
  if(errEl) errEl.style.display='none';
  if(btn){ btn.disabled = true; btn.textContent = 'Envoi…'; }
  try{
    const r = await fetch(API('transporteur-earnings'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify({action:'demander_virement'})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    await loadActivite(); // reconstruit le bouton avec le bon état ("Demande en cours…")
  }catch(e){
    if(errEl){errEl.textContent = friendlyErrorMessage(e); errEl.style.display='block';}
    if(btn){ btn.disabled = false; btn.textContent = 'Demander mon virement'; }
  }
}

// ── Checklist box (matériel à prendre avant de partir en tournée) ───────────
// Synchronisée avec les missions du jour : climatiseurs à emporter (numéros
// déjà assignés en stock), kits de calfeutrage (universel, sauf Vélux/toit),
// plus le matériel fixe (diable, sacs, bacs de vidange...) qui ne bouge
// jamais avec le nombre de missions — générique, le transporteur ne part pas
// forcément du box (souvent directement de chez lui). Chaque item fixe se
// coche avant de pouvoir valider — juste un pense-bête local (pas
// administrable, pas de suivi par item côté serveur). Validée par le
// transporteur avant de partir — "↩️ Retour" annule la prise en charge si
// tapé par erreur.
const CHECKLIST_FIXE_LABELS = {
  diable:            '🛒 Diable',
  sac_transport:     '🎒 Sac de transport',
  bac_vidange_petit: '🪣 Bac de vidange (petit)',
  bac_vidange_grand: '🪣 Bac de vidange (grand)',
  velcro_secours:    '🧷 Velcro de secours',
  microfibre:        '🧽 Microfibre',
  lingette:          '🧻 Boîte de lingettes',
};
// bac_vidange_* ne concerne que les jours avec une récupération (vidange à
// la récupération, voir #31) — masqué de la popup/checklist les jours 100%
// installation.
const CHECKLIST_RECUP_ONLY_KEYS = ['bac_vidange_petit', 'bac_vidange_grand'];
// Un jeu complet par climatiseur installé aujourd'hui (voir
// ITEMS_DYNAMIQUES côté serveur, api/_lib/checklistBox.js) — le kit de
// calfeutrage est déjà compté séparément dans d.kits (par type de fenêtre).
const CHECKLIST_DYNAMIQUE_LABELS = {
  rouleau_velcro:   '🧵 Rouleau velcro',
  enveloppe_locair: "✉️ Enveloppe Loc'Air",
};
async function loadChecklist(){
  const zone = document.getElementById('checklist-content');
  zone.innerHTML = '<p class="empty">Chargement…</p>';
  // Arrivé ici depuis le verrou d'une mission (goToChecklistFromMission) : le
  // retour doit reprendre cette mission, pas renvoyer à l'Accueil.
  const backBtn = document.getElementById('checklist-back-btn');
  if(backBtn){
    if(STATE.returnToMission){ backBtn.textContent = '← Retour à la mission'; backBtn.onclick = returnFromChecklist; }
    else{ backBtn.textContent = '← Accueil'; backBtn.onclick = () => switchTab('accueil'); }
  }
  try{
    const r = await fetch(API('transporteur-checklist'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify({action:'get'})});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error||'Erreur');
    STATE.checklist = d;
    renderChecklist(d);
  }catch(e){
    // Avant ce correctif, "Réessaie." n'était qu'un texte — aucun bouton ne
    // relançait réellement l'appel : en zone blanche (fréquent juste avant
    // de partir du box), le livreur restait bloqué sur un écran mort, sans
    // savoir que retaper l'onglet Accueil rechargeait la même chose.
    zone.innerHTML = '<p class="empty">Impossible de charger la checklist — vérifie ta connexion.</p><button class="btn btn-blue btn-block" style="margin-top:10px" onclick="loadChecklist()">↻ Réessayer</button>';
  }
}
function renderChecklist(d){
  const zone = document.getElementById('checklist-content');
  if(!d || !d.nb_missions){
    zone.innerHTML = '<div class="card"><p class="empty" style="padding:0">Aucune mission aujourd\'hui — rien à préparer.</p></div>';
    return;
  }
  const climatiseurPills = d.climatiseurs.map(c =>
    `<span class="pill-badge">❄️ Climatiseur n°${c.numero}${c.kit==='velux'?' 🪟':''}</span>`
  ).join('');
  const { hasRecup } = todayMissionComposition();
  const kitItems = [];
  if(d.kits.universel) kitItems.push(`🧰 ${d.kits.universel} kit${d.kits.universel>1?'s':''} de calfeutrage universel`);
  if(d.kits.velux) kitItems.push(`🪟 ${d.kits.velux} kit${d.kits.velux>1?'s':''} de calfeutrage Vélux`);
  (d.dynamique || []).forEach(key => kitItems.push(`${d.install_count} × ${CHECKLIST_DYNAMIQUE_LABELS[key] || key}`));
  const kitItemsHtml = kitItems.map(t => `<div class="info-row" style="font-size:14.5px">${t}</div>`).join('');
  const fixeKeys = (d.fixe ? Object.keys(d.fixe) : []).filter(k => hasRecup || !CHECKLIST_RECUP_ONLY_KEYS.includes(k));
  const fixeHtml = (fixeKeys.length && !d.validated) ? `
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;margin:14px 0 2px 2px">
      <div class="section-title" style="margin:0">Checklist — coche ce que tu as pris</div>
      <button type="button" class="btn-chip" style="flex-shrink:0;white-space:nowrap;margin-top:2px" onclick="checkAllChecklistBox()">✅ Tout cocher</button>
    </div>
    ${fixeKeys.map(key => `
      <label style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--rule)">
        <input type="checkbox" class="checklist-box-cb" onchange="updateChecklistBoxButton()" style="width:22px;height:22px;flex-shrink:0">
        <span>${CHECKLIST_FIXE_LABELS[key] || key}</span>
      </label>`).join('')}` : '';
  zone.innerHTML = `
    <div class="card">
      <div class="eyebrow">Avant de partir</div>
      <h1 style="margin-bottom:4px">🧳 Prêt à partir ?</h1>
      <p class="sub" style="margin-bottom:10px">${d.nb_missions} mission${d.nb_missions>1?'s':''} aujourd'hui</p>
      <button class="btn btn-grey" style="margin-bottom:16px" onclick="openTutoVideo('acces_sortie_boxe')">🎥 Voir le tuto : Accès/sortie box</button>
      ${d.climatiseurs.length ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px">${climatiseurPills}</div>` : ''}
      ${kitItemsHtml ? `<div style="margin-bottom:${fixeHtml?'0':'16px'}">${kitItemsHtml}</div>` : ''}
      ${fixeHtml}
      ${d.validated
        ? `<div class="probleme-box" style="background:var(--green-bg);margin:16px 0 12px"><p style="color:var(--green);font-weight:700">✅ Checklist prise en charge${d.validated_at?' à '+new Date(d.validated_at).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'}):''}</p></div>
           <button class="btn btn-grey" onclick="confirmerAnnulerChecklist()">↩️ Retour — pas encore fait</button>`
        : `<button class="btn btn-green" id="checklist-valider-btn" style="margin-top:16px" disabled onclick="validerChecklist()">✅ Prise en charge — j'ai tout le matériel</button>`
      }
    </div>`;
  updateChecklistBoxButton();
}
function updateChecklistBoxButton(){
  const btn = document.getElementById('checklist-valider-btn');
  if(!btn) return;
  const boxes = document.querySelectorAll('.checklist-box-cb');
  btn.disabled = boxes.length > 0 && Array.from(boxes).some(b => !b.checked);
}
function checkAllChecklistBox(){
  document.querySelectorAll('.checklist-box-cb').forEach(cb => { cb.checked = true; });
  updateChecklistBoxButton();
}
async function validerChecklist(){
  try{
    const r = await fetch(API('transporteur-checklist'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify({action:'valider'})});
    if(!r.ok) throw new Error((await r.json()).error||'Erreur');
    // Valider fait avancer directement vers la suite (la mission qu'on
    // venait de débloquer, ou la liste des missions) plutôt que de laisser
    // le livreur sur l'écran checklist — il n'y a rien de plus à y faire.
    const r2 = await fetch(API('transporteur-checklist'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify({action:'get'})});
    const d2 = await r2.json().catch(()=>null);
    if(r2.ok && d2) STATE.checklist = d2;
    if(STATE.returnToMission) returnFromChecklist();
    else show('tournee-start-screen');
  }catch(e){ showTToast(friendlyErrorMessage(e)); }
}
// Revenir en arrière re-verrouille toutes les missions du jour
// (checklistBlocksMission) tant que la checklist n'est pas revalidée — même
// niveau de conséquence qu'un refus de mission (confirmerIndisponible), qui
// demande déjà une confirmation avant d'agir. Un tap accidentel sur "pas
// encore fait" ne doit pas reverrouiller la journée sans prévenir.
function confirmerAnnulerChecklist(){
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  overlay.id = 'confirm-annuler-checklist-overlay';
  overlay.innerHTML = `
    <div class="sheet">
      <h1 style="margin-bottom:10px">Revenir en arrière ?</h1>
      <p class="sub" style="margin-bottom:18px">Tes missions du jour seront de nouveau verrouillées tant que tu n'auras pas revalidé la checklist.</p>
      <button class="btn btn-red btn-block" onclick="document.getElementById('confirm-annuler-checklist-overlay').remove(); annulerChecklist();">↩️ Oui, pas encore fait</button>
      <button class="btn btn-grey btn-block" style="margin-top:8px" onclick="document.getElementById('confirm-annuler-checklist-overlay').remove()">Annuler</button>
    </div>`;
  document.body.appendChild(overlay);
}
async function annulerChecklist(){
  try{
    const r = await fetch(API('transporteur-checklist'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify({action:'annuler'})});
    if(!r.ok) throw new Error((await r.json()).error||'Erreur');
    await loadChecklist();
  }catch(e){ showTToast(friendlyErrorMessage(e)); }
}

// ── Tournée du jour (plus proche en voiture) ─────────────────────────────────
// mode 'box' : calcule depuis l'adresse du box (voir api/transporteur-route.js,
// qui la relit sur la ville). mode 'gps' : le livreur a déjà son matériel
// (ex. chez lui) et part directement en mission — on utilise sa position
// actuelle plutôt que le box.
async function startTournee(mode){
  const errEl = document.getElementById('tournee-start-err');
  if(errEl) errEl.style.display = 'none';
  const btns = document.querySelectorAll('#tournee-start-screen .btn');
  btns.forEach(b => b.disabled = true);
  try{
    let body = {};
    if(mode === 'gps'){
      const pos = await new Promise((resolve, reject) => {
        if(!navigator.geolocation){ reject(new Error("La géolocalisation n'est pas disponible sur cet appareil.")); return; }
        navigator.geolocation.getCurrentPosition(resolve,
          () => reject(new Error("Impossible d'obtenir ta position — vérifie que la localisation est autorisée pour cette app, ou choisis \"Je pars du box\".")),
          { enableHighAccuracy: true, timeout: 12000 });
      });
      body = { start_lat: pos.coords.latitude, start_lng: pos.coords.longitude };
    }
    const r = await fetch(API('transporteur-route'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify(body)});
    const d = await r.json();
    if(!r.ok) throw new Error(d.error || 'Erreur');
    STATE.tourneeOrder        = d.order || [];
    STATE.tourneeTotal        = STATE.tourneeOrder.length;
    STATE.tourneeMatrix       = d.matrix || null;
    STATE.tourneeMissionIndex = d.missionIndex || [];
    STATE.tourneeCurrentIdx   = 0; // point 0 de la matrice = le départ choisi à l'instant
    if(STATE.tourneeOrder.length) openMission(STATE.tourneeOrder[0]);
    else switchTab('missions');
  }catch(e){
    // Le GPS refusé/en échec ne doit jamais bloquer la journée du livreur —
    // il reste sur cet écran, peut réessayer ou basculer sur "Je pars du box".
    if(errEl){ errEl.textContent = friendlyErrorMessage(e); errEl.style.display = 'block'; }
    btns.forEach(b => b.disabled = false);
  }
}
// Recalcul silencieux de la tournée (nouvel appel réseau à l'API Google
// Routes déjà en place, PAS juste le recalcul local d'advanceTournee) —
// déclenché après un report/reprise/bascule pour que la matrice en mémoire
// tienne compte des missions qui viennent de rentrer/sortir du pool "à
// faire". Ne fait rien si le transporteur n'a pas démarré de tournée
// aujourd'hui, et ne navigue jamais nulle part (contrairement à
// startTournee) — purement un rafraîchissement de fond.
async function refreshTournee(){
  if(!STATE.tourneeMissionIndex || !STATE.tourneeMissionIndex.length) return;
  try{
    let body = {};
    try{
      // Timeout à nous en plus de l'option native (elle ne se déclenche pas
      // toujours de façon fiable si la permission reste bloquée en attente)
      // — refreshTournee est une tâche de fond, elle ne doit jamais rester
      // bloquée indéfiniment.
      const pos = await new Promise((resolve, reject) => {
        if(!navigator.geolocation){ reject(new Error('no geo')); return; }
        const timer = setTimeout(() => reject(new Error('geo timeout')), 6000);
        navigator.geolocation.getCurrentPosition(
          (p) => { clearTimeout(timer); resolve(p); },
          () => { clearTimeout(timer); reject(new Error('geo failed')); },
          { enableHighAccuracy: true, timeout: 6000 }
        );
      });
      body = { start_lat: pos.coords.latitude, start_lng: pos.coords.longitude };
    }catch(e){ /* repli silencieux sur le départ box */ }
    const r = await fetch(API('transporteur-route'), {method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token}, body: JSON.stringify(body)});
    const d = await r.json();
    if(!r.ok) return;
    STATE.tourneeOrder        = d.order || [];
    STATE.tourneeTotal        = STATE.tourneeOrder.length;
    STATE.tourneeMatrix       = d.matrix || null;
    STATE.tourneeMissionIndex = d.missionIndex || [];
    STATE.tourneeCurrentIdx   = 0; // point 0 = la position (GPS ou box) utilisée pour ce recalcul
  }catch(e){ /* échec silencieux — le recalcul local d'advanceTournee reste le repli */ }
}
function tourneeMatrixIndex(missionId){
  const i = (STATE.tourneeMissionIndex||[]).indexOf(missionId);
  return i === -1 ? -1 : i + 1; // +1 : l'index 0 de la matrice est le point de départ, pas une mission
}
function nearestNeighborLocal(matrix, current, remainingIdx){
  let best = null, bestDist = Infinity;
  remainingIdx.forEach(idx => { const d = matrix[current][idx]; if(d < bestDist){ bestDist = d; best = idx; } });
  return best;
}
// Après une mission traitée (terminée OU signalée en problème), recalcule le
// prochain arrêt depuis SON adresse plutôt que depuis le point de départ du
// matin — c'est là que le livreur se trouve réellement, y compris s'il a dû
// signaler un client injoignable (voir doAction, action 'probleme'). Utilise
// la matrice de distances déjà reçue de api/transporteur-route.js : aucun
// nouvel appel réseau à chaque étape.
function advanceTournee(justHandledMissionId){
  STATE.tourneeOrder = (STATE.tourneeOrder||[]).filter(id => id !== justHandledMissionId);
  if(!STATE.tourneeOrder.length) return null;
  if(STATE.tourneeMatrix && STATE.tourneeMissionIndex && STATE.tourneeMissionIndex.length){
    const fromIdx = tourneeMatrixIndex(justHandledMissionId);
    // Le livreur vient physiquement de traiter cette mission — son adresse
    // devient le nouveau point de référence pour la distance affichée sur la
    // prochaine (voir tourneeDistanceToMission), jusqu'au prochain vrai
    // recalcul GPS (startTournee/refreshTournee).
    if(fromIdx !== -1) STATE.tourneeCurrentIdx = fromIdx;
    const remainingIdx = STATE.tourneeOrder.map(tourneeMatrixIndex).filter(i => i !== -1);
    if(fromIdx !== -1 && remainingIdx.length){
      const nextIdx = nearestNeighborLocal(STATE.tourneeMatrix, fromIdx, remainingIdx);
      if(nextIdx != null){
        const nextId = STATE.tourneeMissionIndex[nextIdx-1];
        STATE.tourneeOrder = [nextId, ...STATE.tourneeOrder.filter(id => id !== nextId)];
      }
    }
  }
  return STATE.tourneeOrder[0];
}

// ── Carte du jour (vue d'ensemble, gratuite OpenStreetMap) ───────────────────
// Volontairement PAS affichée par défaut sur l'écran des missions : elle
// n'apporte rien quand il n'y a qu'une ou deux missions (le bouton Itinéraire
// de chaque carte suffit), et charger une carte à chaque ouverture de l'appli
// ralentirait l'écran principal pour rien. Elle n'apparaît qu'à la demande,
// un seul tap, quand il y a plusieurs missions à comparer dans l'espace.
let DAY_MAP = null;
let DAY_MAP_FILTER = 'toutes';
let DAY_MAP_MARKERS = [];
const DAY_MAP_GEOCACHE = {};

async function geocodeAddress(address){
  if(DAY_MAP_GEOCACHE[address] !== undefined) return DAY_MAP_GEOCACHE[address];
  try{
    const q = encodeURIComponent(address);
    const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=fr&q=${q}`);
    const d = await r.json();
    const point = (d && d[0]) ? {lat: parseFloat(d[0].lat), lng: parseFloat(d[0].lon)} : null;
    DAY_MAP_GEOCACHE[address] = point;
    return point;
  }catch(e){
    return null;
  }
}

// Toutes les missions actives géolocalisables, sans filtre de date — le
// livreur est autonome sur l'organisation de sa tournée (l'app suggère un
// ordre par secteur, ne l'impose jamais) et doit pouvoir repérer sur la
// carte où se trouvent ses prochaines missions, aujourd'hui comme dans
// plusieurs jours, indépendamment de la checklist (qui ne bloque que les
// coordonnées précises/l'appel d'une mission du jour, jamais la carte).
function allActiveMissionsWithAddress(){
  return STATE.missions.filter(m => m.client && m.client.adresse && ['a_faire','acceptee','en_route','arrivee','probleme'].includes(m.statut));
}

async function openDayMap(){
  show('map-screen');
  document.querySelectorAll('.map-filters button').forEach(b=>b.classList.toggle('on', b.dataset.f==='toutes'));
  DAY_MAP_FILTER = 'toutes';

  if(!DAY_MAP){
    DAY_MAP = L.map('day-map');
    L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
      attribution: '&copy; OpenStreetMap &copy; CARTO', maxZoom: 19, subdomains:'abcd',
    }).addTo(DAY_MAP);
  }
  setTimeout(() => DAY_MAP && DAY_MAP.invalidateSize(), 50);

  const missions = allActiveMissionsWithAddress();
  await Promise.all(missions.map(m => geocodeAddress(m.client.adresse)));
  renderDayMapPins();
}

function renderDayMapPins(){
  if(!DAY_MAP) return;
  DAY_MAP_MARKERS.forEach(mk => DAY_MAP.removeLayer(mk));
  DAY_MAP_MARKERS = [];

  const todayStr = todayParisStr();
  const missions = allActiveMissionsWithAddress().filter(m => DAY_MAP_FILTER==='toutes' || m.type===DAY_MAP_FILTER);
  const points = [];

  missions.forEach(m => {
    const coords = DAY_MAP_GEOCACHE[m.client.adresse];
    if(!coords) return;
    const point = [coords.lat, coords.lng];
    points.push(point);
    // Les missions d'un autre jour que le tien s'affichent en léger retrait
    // (moins opaques) — la carte reste centrée sur "où", pas "quand", mais
    // le jour même doit rester le plus lisible au premier coup d'œil.
    const isFuture = m.date_prevue !== todayStr;
    const icon = L.divIcon({className:'', html:`<div class="map-pin-teardrop ${m.type}${isFuture?' future':''}"><span>${m.type==='livraison'?'📦':'🔄'}</span></div>`, iconSize:[32,32], iconAnchor:[16,32]});
    const marker = L.marker(point, {icon}).addTo(DAY_MAP);
    const popupDiv = document.createElement('div');
    popupDiv.innerHTML = `<strong>${escHtml((m.client.prenom||'')+' '+(m.client.nom||''))}</strong><br>${escHtml(m.client.adresse)}<br>${dateLabelFor(m.date_prevue)}${m.creneau?' · '+escHtml(m.creneau):''}`;
    const btn = document.createElement('button');
    btn.className = 'map-popup-btn';
    btn.textContent = 'Voir la mission →';
    btn.onclick = () => goToMissionFromMap(m.id);
    popupDiv.appendChild(btn);
    marker.bindPopup(popupDiv);
    DAY_MAP_MARKERS.push(marker);
  });

  if(points.length){
    DAY_MAP.fitBounds(L.latLngBounds(points), {padding:[30,30], maxZoom:16});
  } else {
    DAY_MAP.setView([46.6, 2.2], 5); // pas de mission géolocalisée pour ce filtre
  }
}

function setDayMapFilter(f){
  DAY_MAP_FILTER = f;
  document.querySelectorAll('.map-filters button').forEach(b=>b.classList.toggle('on', b.dataset.f===f));
  renderDayMapPins();
}

function goToMissionFromMap(id){
  show('missions-screen');
  openMission(id);
}

function closeDayMap(){
  show('missions-screen');
}

// ── Démarrage ─────────────────────────────────────────────────────────────────
(function init(){
  // Uniquement si aucune session valide n'est déjà ouverte — sinon Face ID
  // se relançait tout seul chaque matin même en arrivant directement sur
  // l'Accueil avec un jeton encore valide, pour rien.
  if(!(STATE.token && STATE.transporteurId && STATE.transporteurNom)) initWebauthnLoginButton();
  if(STATE.token && STATE.transporteurId && STATE.transporteurNom){
    updateWhoBadge();
    loadDashboard();
    setupPush();
    clearAppBadge();
    maybeOfferFaceId();
    maybeShowOnboardingGuide();
    updateActiviteBadge();
    startTransporteurAutoRefresh();
    // App ouverte déjà hors ligne, ou file d'attente laissée par la session
    // précédente (app fermée avant le retour du réseau) — affiche/retente
    // tout de suite plutôt que d'attendre un évènement online/offline qui
    // peut ne jamais se déclencher si le réseau était déjà dans cet état à
    // l'ouverture.
    renderOfflineBanner();
    if(!STATE.isOffline) flushOfflineQueue();
  } else if(STATE.token){
    // token connu mais pas de transporteur choisi -> relogin léger
    show('login-screen');
  } else {
    show('login-screen');
  }
  document.getElementById('lg-code').addEventListener('keydown', e => { if(e.key==='Enter') doLogin(); });
  // Validation automatique dès que les 6 chiffres sont saisis — évite d'avoir
  // à taper sur "Entrer →" en plus. Le bouton reste utilisable en filet de
  // secours (ex. si l'auto-submit échoue). On ignore les fois où le champ est
  // déjà en cours de vérification (bouton désactivé) pour ne pas relancer une
  // 2e requête pendant que la 1re est en vol.
  document.getElementById('lg-code').addEventListener('input', e => {
    const btn = document.getElementById('lg-btn');
    if(e.target.value.length===6 && !btn.disabled) doLogin();
  });
})();

// ── Mode « 3 écrans » : livraison et récupération (17/12/2026) ───────────────
// Maquette validée : Figma « Mode Musk · Livreur ». Un écran = une action.
//   Livraison    : Je pars → Scanner → Le client signe (= mission finie)
//   Récupération : Je pars → Scanner (rappel vidange) → État (= mission finie)
// Ce que le serveur exige toujours (arrivée, vidange, checklist) est envoyé
// en coulisse au bon moment (muskPrerequis / muskTerminer) : le livreur n'a
// plus d'écran ni de case pour ça. Les points de la checklist restent
// affichés en rappel juste avant le geste final.
function isMuskMission(m){
  return !!m && (m.type === 'livraison' || m.type === 'recuperation');
}
async function muskAppel(action, missionId, extra){
  const r = await fetch(API('transporteur-action'), {
    method:'POST', headers:{'Content-Type':'application/json','x-transporteur-token':STATE.token},
    body: JSON.stringify(Object.assign({action, livraison_id: missionId}, extra||{})),
  });
  const d = await r.json().catch(() => ({}));
  if(!r.ok) throw new Error(d.error || 'Erreur');
  return d;
}
// Arrivée (heure gardée pour l'admin) dès que le scan est fait, et vidange
// confirmée pour une récupération (le rappel est affiché au-dessus du scan).
async function muskPrerequis(m){
  if(m.statut === 'en_route'){
    try{ await muskAppel('arriver', m.id); }catch(e){ /* déjà arrivé : sans importance */ }
    m.statut = 'arrivee';
  }
  if(m.type === 'recuperation' && !m.vidange_ok){
    await muskAppel('confirmer_vidange', m.id);
    m.vidange_ok = true;
  }
}
async function muskChecklistReponses(workflow){
  if(!STATE.checklistItems) await fetchChecklistItems();
  const items = (STATE.checklistItems && STATE.checklistItems[workflow]) || [];
  const rep = {};
  items.forEach(it => { rep[it.id] = true; });
  return rep;
}
function muskRappelChecklist(workflow){
  if(!STATE.checklistItems && !STATE.checklistItemsError && !STATE._checklistEnCours){
    STATE._checklistEnCours = true;
    fetchChecklistItems().finally(() => { STATE._checklistEnCours = false; });
  }
  const items = (STATE.checklistItems && STATE.checklistItems[workflow]) || [];
  if(!items.length) return '';
  return `<p class="mk-rappel">Avant : ${items.map(it => escHtml(it.libelle)).join(' · ')}</p>`;
}
let _muskBusy = false;
async function muskTerminer(etat, commentaire){
  const m = STATE.currentMission;
  if(!m || _muskBusy) return;
  _muskBusy = true;
  document.querySelectorAll('#detail-screen button').forEach(b => b.disabled = true);
  try{
    await muskPrerequis(m);
    const workflow = m.type === 'livraison' ? 'installation' : 'recuperation';
    const extra = { checklist_reponses: await muskChecklistReponses(workflow) };
    _muskBusy = false;
    if(m.type === 'livraison'){ doAction('livraison_ok', extra); return; }
    extra.etat_materiel = etat;
    extra.etat_materiel_commentaire = commentaire || '';
    // Appareil réutilisable tel quel : « je le garde » ou « je le dépose ».
    if(ETAT_MATERIEL_REUTILISABLE.includes(etat)){ confirmerDepotAppareil('retour_ok', extra); return; }
    doAction('retour_ok', extra);
  }catch(e){
    _muskBusy = false;
    showTToast('⚠️ ' + friendlyErrorMessage(e));
    renderDetail();
  }
}
// Code illisible : photo de l'étiquette (preuve), puis le numéro.
function prendrePhotoEtiquette(){
  const m = STATE.currentMission;
  if(!m) return;
  startUpload(m.type === 'livraison' ? 'photo_installation' : 'photo_retour', 'camera');
  STATE.pendingUpload.ensuite = 'numero';
}
// Récupération « Problème » : photo obligatoire, puis ce qui ne va pas.
function etatProblemePhoto(){
  startUpload('photo_retour', 'camera');
  STATE.pendingUpload.ensuite = 'etat_probleme';
}
function openEtatProblemeSheet(){
  document.getElementById('etat-pb-overlay')?.remove();
  const ov = document.createElement('div');
  ov.className = 'overlay';
  ov.id = 'etat-pb-overlay';
  ov.innerHTML = `
    <div class="sheet">
      <h1 style="margin-bottom:12px">Qu'est-ce qui ne va pas ?</h1>
      <textarea id="etat-pb-comment" rows="2" placeholder="En deux mots (facultatif)" style="width:100%;padding:12px;border-radius:12px;border:1px solid var(--rule);font-family:inherit;font-size:15px;margin-bottom:12px"></textarea>
      <button class="btn btn-red btn-block mk-big" onclick="choisirEtatProbleme('hors_service')">🔌 Il ne marche plus</button>
      <button class="btn btn-grey btn-block mk-big" onclick="choisirEtatProbleme('maintenance_necessaire')">🔧 Abîmé, à réparer</button>
      <button class="forgot-link" onclick="document.getElementById('etat-pb-overlay')?.remove()">Annuler</button>
    </div>`;
  document.body.appendChild(ov);
}
function choisirEtatProbleme(etat){
  const comment = (document.getElementById('etat-pb-comment') || {}).value || '';
  document.getElementById('etat-pb-overlay')?.remove();
  muskTerminer(etat, comment);
}
// Livraison : envoie la signature puis termine la mission, d'un seul geste.
async function signerEtTerminer(missionId){
  const m = STATE.currentMission;
  if(!m) return;
  if(!m.signature_client_ok){
    const canvas = document.getElementById('sig-canvas');
    if(!canvas || !_sigHasStroke){ showTToast('✍️ Le client doit d\'abord signer.'); return; }
    await submitClientSig(missionId);
    const apres = STATE.missions.find(x => x.id === missionId);
    // Hors ligne : la signature est gardée et partira au retour du réseau ;
    // la mission se termine ensuite avec le bouton qui reste affiché.
    if(!apres || !apres.signature_client_ok || pendingOfflineSignatureFor(missionId)) return;
  }
  muskTerminer();
}
function toggleContratComplet(){
  STATE.contratComplet = !STATE.contratComplet;
  const el = document.getElementById('mk-contrat-complet');
  if(el) el.style.display = STATE.contratComplet ? '' : 'none';
}
function muskVille(adresse){
  const a = String(adresse || '');
  const m = a.match(/\d{5}\s+([^,]+)/);
  return m ? m[1].trim() : '';
}
function muskStepBody(m, key, mapsUrl){
  const c = m.client || {};
  const prenom = c.prenom || c.nom || 'le client';
  if(key === 'route'){
    if(m.type === 'recuperation') maybeShowVidangeWarning(m);
    const ville = muskVille(c.adresse || m.adresse_libre);
    const numeros = m.appareil_numeros || [];
    const qte = c.quantite || 1;
    let prendre = '';
    if(m.type === 'livraison'){
      const isVelux = c.fenetre && String(c.fenetre).toLowerCase().includes('lux');
      prendre = `<div class="mk-card mk-card-soft">
        <div class="mk-label">À prendre au box</div>
        <div class="mk-strong">${qte} climatiseur${qte>1?'s':''}${numeros.length?` · ex. n°${numeros.join(', ')}`:''}</div>
        <div class="mk-sub">+ ${qte} kit${qte>1?'s':''} de calfeutrage ${isVelux?'Vélux':'universel'}</div>
      </div>`;
    }
    return `
      <h1 class="mk-title">${escHtml(prenom)}${ville?' · '+escHtml(ville):''}</h1>
      <div class="mk-card">
        <div class="mk-addr">${escHtml(m.adresse_libre || c.adresse || '—')}</div>
        ${(c.etage && c.etage!=='—')?`<div class="mk-sub">${escHtml(c.etage)}${(c.ascenseur && c.ascenseur!=='—')?' · ascenseur : '+escHtml(c.ascenseur):''}</div>`:''}
        ${c.instructions_acces?`<div class="mk-sub">🔑 ${escHtml(c.instructions_acces)}</div>`:''}
        ${m.creneau?`<div class="mk-creneau">🕘 ${escHtml(m.creneau)}</div>`:''}
      </div>
      ${prendre}
      <div class="mk-row">
        ${mapsUrl?`<a class="btn btn-grey mk-big" href="${mapsUrl}" target="_blank" rel="noopener">📍 GPS</a>`:''}
        ${c.tel?`<a class="btn btn-grey mk-big" href="tel:${encodeURIComponent(c.tel)}">📞 Appeler</a>`:''}
      </div>
      <div class="mk-spacer"></div>
      ${c.tel?`<p class="mk-hint">${escHtml(prenom)} reçoit un SMS : « Votre livreur arrive »</p>`:''}
      ${m.statut==='acceptee'?`<button class="btn btn-blue btn-block mk-big" onclick="doAction('commencer')">Je pars →</button>`:''}`;
  }
  if(key === 'qr'){
    let scanHtml;
    if(m.type === 'livraison'){
      STATE.scanMode = 'sortie';
      const confirmes = (STATE.sortieConfirmed && STATE.sortieConfirmed[m.id]) || [];
      const needed = sortieScanNeeded(m);
      scanHtml = confirmes.length ? `<p class="mk-ok">✓ ${confirmes.length}/${needed} · n°${confirmes.join(', ')}</p>` : '';
    }else{
      STATE.scanMode = 'rentree';
      const attendus = qrStepAttendus(m);
      STATE.qrScanAttendus = attendus;
      const confirmes = (STATE.qrConfirmed && STATE.qrConfirmed[m.id]) || [];
      scanHtml = `<p class="mk-hint">À scanner : n°${attendus.join(', ')}</p>`
        + (confirmes.length ? `<p class="mk-ok">✓ ${confirmes.length}/${attendus.length} confirmé${confirmes.length>1?'s':''}</p>` : '');
    }
    return `
      <h1 class="mk-title">Scanne le climatiseur</h1>
      ${m.type==='recuperation'?`<div class="mk-card mk-card-soft">
        <div class="mk-label">Avant de scanner</div>
        <div class="mk-strong">💧 Eau vidée · gaine · kit</div>
        <div class="mk-sub">Garde l'appareil droit pendant la vidange.</div>
      </div>`:''}
      <button class="mk-viseur" onclick="openQrScanner()">
        <span class="mk-viseur-cadre"></span>
        <span>📷 Toucher pour scanner</span>
      </button>
      ${scanHtml}
      <p class="mk-hint">Le scan prouve que tu es chez ${escHtml(prenom)}, avec le bon appareil.</p>
      <div class="mk-spacer"></div>
      <button class="btn btn-grey btn-block mk-big" onclick="prendrePhotoEtiquette()">Code illisible ? Photo de l'étiquette</button>`;
  }
  if(key === 'signature'){
    const offline = pendingOfflineSignatureFor(m.id);
    if(m.signature_client_ok || offline){
      return `
        <h1 class="mk-title">${escHtml(prenom)} a signé ✓</h1>
        ${offline?'<p class="mk-hint">🔌 Signature gardée dans le téléphone : elle partira dès le retour du réseau.</p>':''}
        <div class="mk-spacer"></div>
        <button class="btn btn-green btn-block mk-big" onclick="muskTerminer()">✓ Mission finie</button>`;
    }
    const ct = (STATE.contratTexte && STATE.contratTexte.missionId === m.id) ? STATE.contratTexte : null;
    if(!ct && !STATE.contratTexteError) fetchContratTexte(m.id);
    const resume = ct ? (ct.recap || []).slice(0, 4).map(r => `<div class="mk-line"><span>${escHtml(r.label)}</span><b>${escHtml(r.value)}</b></div>`).join('') : '';
    const complet = ct ? `<div id="mk-contrat-complet" class="mk-contrat" style="${STATE.contratComplet?'':'display:none'}">
        ${ct.articles.map(a => `<p class="mk-art">Article ${a.num} — ${escHtml(a.titre)}</p><p style="white-space:pre-line">${escHtml(a.texte)}</p>`).join('')}
      </div>` : '';
    const contratHtml = ct
      ? `<div class="mk-card">${resume}<button class="mk-link" onclick="toggleContratComplet()">Lire le contrat complet ›</button>${complet}</div>`
      : STATE.contratTexteError
        ? `<button class="btn btn-grey btn-block" onclick="fetchContratTexte(${m.id})">🔄 Recharger le contrat</button>`
        : `<p class="mk-hint">Chargement du contrat…</p>`;
    return `
      <h1 class="mk-title">${escHtml(prenom)} signe</h1>
      ${contratHtml}
      <div id="sig-wrap" class="mk-sig">
        <canvas id="sig-canvas" style="display:block;width:100%;height:170px"></canvas>
        <span id="sig-hint" class="mk-sig-hint">✍️ Signez ici du doigt</span>
      </div>
      <button class="mk-link" onclick="clearSigPad()">Effacer</button>
      ${muskRappelChecklist('installation')}
      <div class="mk-spacer"></div>
      <button class="btn btn-green btn-block mk-big" id="sig-submit-btn" disabled onclick="signerEtTerminer(${m.id})">✓ Signé — mission finie</button>`;
  }
  // 'etat' (récupération)
  const dernier = isLastRecuperationOfDay(m);
  return `
    <h1 class="mk-title">Dans quel état ?</h1>
    <p class="mk-hint">Un toucher = mission finie.</p>
    ${dernier?'<div class="mk-card mk-card-soft"><div class="mk-strong">🎒 Dernière récup du jour</div><div class="mk-sub">Passe au box tout déposer et recharger ton sac.</div></div>':''}
    <div class="mk-spacer"></div>
    <button class="btn btn-green btn-block mk-big" onclick="muskTerminer('parfait_etat')">✓ Parfait</button>
    <button class="btn btn-grey btn-block mk-big" onclick="muskTerminer('nettoyage_necessaire')">🧽 À nettoyer</button>
    <button class="btn btn-block mk-big mk-danger" onclick="etatProblemePhoto()">⚠️ Problème · photo</button>`;
}
function renderMuskMission(m, mapsUrl, canPause){
  const steps = missionStepDefs(m);
  const idxReal = missionStepIndex(m, steps);
  const idx = Math.min(STATE.wizardViewIdx==null ? idxReal : STATE.wizardViewIdx, idxReal);
  const key = steps[idx].key;
  const kind = m.type === 'livraison' ? 'Livraison' : 'Récupération';
  const barre = steps.map((s, i) => `<span class="mk-seg${i<=idx?' on':''}"></span>`).join('');
  const back = idx < idxReal
    ? `<button class="btn btn-blue btn-block" onclick="goToCurrentWizardStep()">↻ Revenir à « ${escHtml(steps[idxReal].title)} »</button>` : '';
  document.getElementById('detail-screen').innerHTML = `
    <div class="mk">
      <div class="mk-top">
        <button class="detail-back" onclick="handleDetailBack()">← Retour</button>
        ${canPause ? `<button class="detail-postpone" onclick="reporterMission()">⏪ Plus tard</button>` : ''}
      </div>
      <div class="mk-bar">${barre}</div>
      <div class="mk-step">${kind} · étape ${idx+1} sur ${steps.length}</div>
      ${tourneeBannerHtml(m)}
      <div id="action-zone" class="mk-body">${muskStepBody(m, key, mapsUrl)}</div>
      ${back}
      ${key!=='route' && key!=='etat' ? `<button class="btn-problem-discreet" onclick="openProbleme()">Un problème ?</button>` : ''}
      <div class="err" id="detail-err"></div>
    </div>`;
  if(key === 'signature' && !m.signature_client_ok && !pendingOfflineSignatureFor(m.id)) setTimeout(initSigCanvas, 60);
}

// ── Chatbot mission ────────────────────────────────────────────────────────────
// Parcours conversationnel guidé pour les missions actives (livraison,
// récupération, changement). Flux 100 % scripté, aucune IA — simple machine
// à états avec messages séquentiels + boutons d'action.
const MissionChat = (() => {
  let _m = null; // mission courante

  function _el(id){ return document.getElementById(id); }

  function _bot(html, delay){
    delay = delay || 0;
    setTimeout(() => {
      _removeTyping();
      const el = document.createElement('div');
      el.className = 'chat-bubble chat-bubble-bot';
      el.innerHTML = html;
      _el('chat-messages').appendChild(el);
      _scroll();
    }, delay);
  }

  function _user(text){
    const el = document.createElement('div');
    el.className = 'chat-bubble chat-bubble-user';
    el.textContent = text;
    _el('chat-messages').appendChild(el);
    _scroll();
  }

  function _typing(delay){
    setTimeout(() => {
      _removeTyping();
      const el = document.createElement('div');
      el.id = 'chat-typing';
      el.className = 'chat-typing';
      el.innerHTML = '<div class="chat-dot"></div><div class="chat-dot"></div><div class="chat-dot"></div>';
      _el('chat-messages').appendChild(el);
      _scroll();
    }, delay || 0);
  }

  function _removeTyping(){
    _el('chat-typing')?.remove();
  }

  function _actions(btns){
    const zone = _el('chat-actions');
    zone.innerHTML = '';
    btns.forEach(b => {
      const btn = document.createElement('button');
      btn.className = `chat-action-btn ${b.cls}`;
      btn.innerHTML = b.label;
      btn.onclick = b.fn;
      zone.appendChild(btn);
    });
  }

  function _clearActions(){
    _el('chat-actions').innerHTML = '';
  }

  function _scroll(){
    const el = _el('chat-messages');
    if(el) setTimeout(() => { el.scrollTop = el.scrollHeight; }, 60);
  }

  function _typeLabel(type){
    const MAP = {livraison:'Livraison', recuperation:'Récupération', changement:'Changement'};
    return MAP[type] || type;
  }

  // ── Étapes du flux ──────────────────────────────────────────────────────────

  function _stepNewMission(){
    const m = _m;
    const c = m.client || {};
    const earn = m.montant_preview ? `💶 ${Math.round(m.montant_preview / 100)} €` : '';
    _bot(`Nouvelle mission pour vous ! 📋`);
    _typing(700);
    _bot(`<b>${escHtml(_typeLabel(m.type))}</b> chez <b>${escHtml(c.prenom || c.nom || 'le client')}</b><br>📍 ${escHtml(m.adresse_libre || c.adresse || '')}${m.creneau ? `<br>🕐 ${escHtml(m.creneau)}` : ''}${earn ? `<br>${earn}` : ''}`, 1300);
    setTimeout(() => {
      _bot(`Pouvez-vous prendre cette mission ?`);
      _actions([
        { label: '✅ J\'accepte', cls: 'chat-action-primary', fn: _accept },
        { label: '❌ Je ne peux pas', cls: 'chat-action-danger', fn: _refuse },
      ]);
    }, 2000);
  }

  function _stepRoute(){
    const m = _m;
    const c = m.client || {};
    const addr = c.adresse || m.adresse_libre || '';
    const mapsUrl = addr ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(addr)}` : null;
    _bot(`Voici l'adresse 📍`);
    _typing(700);
    let details = `<b>${escHtml(addr)}</b>`;
    if(c.etage) details += `<br>Étage : ${escHtml(String(c.etage))}`;
    if(c.instructions_acces) details += `<br>🔑 ${escHtml(c.instructions_acces)}`;
    _bot(details, 1200);
    setTimeout(() => {
      const btns = [];
      if(mapsUrl) btns.push({ label: '🗺️ Ouvrir Google Maps', cls: 'chat-action-teal', fn: () => window.open(mapsUrl, '_blank') });
      btns.push({ label: '🚗 Je suis en route', cls: 'chat-action-primary', fn: _commencer });
      _actions(btns);
    }, 1800);
  }

  function _stepEnRoute(){
    _bot(`Parfait, vous êtes en route ! 🚗`);
    setTimeout(() => {
      _bot(`Prévenez le client de votre arrivée si besoin.`);
      const m = _m;
      const c = (m && m.client) || {};
      const btns = [];
      if(c.tel) btns.push({ label: '📱 Prévenir le client par SMS', cls: 'chat-action-teal', fn: () => ouvrirPrevenirModal('sms') });
      btns.push({ label: '📍 Je suis arrivé', cls: 'chat-action-primary', fn: _arriver });
      _actions(btns);
    }, 800);
  }

  function _stepArrivee(){
    const m = _m;
    const isInstall = ['livraison', 'changement'].includes(m.type);
    maybeShowVidangeWarning(m);
    _bot(`Vous êtes sur place ! 🎉`);
    if(isInstall){
      setTimeout(() => {
        _bot(`Avez-vous besoin de la vidéo d'installation ?`);
        _actions([
          { label: '🎬 Voir la vidéo d\'installation', cls: 'chat-action-teal', fn: () => openTutoLibrary() },
          { label: '👍 Non, je continue', cls: 'chat-action-secondary', fn: () => { _clearActions(); _stepPhoto(); } },
        ]);
      }, 900);
    } else {
      setTimeout(() => _stepPhoto(), 900);
    }
  }

  function _stepPhoto(){
    _bot(`Prenez une photo comme preuve de la mission 📸`);
    setTimeout(() => {
      _actions([
        { label: '📷 Prendre la photo', cls: 'chat-action-primary', fn: () => { _clearActions(); startUpload('proof', 'camera'); } },
      ]);
    }, 600);
  }

  function _stepConfirm(){
    const m = _m;
    const actionName = m.type === 'livraison' ? 'livraison_ok' : m.type === 'recuperation' ? 'retour_ok' : 'changement_ok';
    _bot(`Photo enregistrée ✅`);
    setTimeout(() => {
      _bot(`Tout est bon ? Confirmez la fin de la mission.`);
      _actions([
        { label: '✅ Mission terminée !', cls: 'chat-action-primary', fn: () => _finish(actionName) },
        { label: '⚠️ Signaler un problème', cls: 'chat-action-danger', fn: () => openProbleme() },
      ]);
    }, 700);
  }

  // ── Actions API ─────────────────────────────────────────────────────────────

  async function _accept(){
    _user('J\'accepte ✅');
    _clearActions();
    _typing(300);
    await doAction('accepter');
  }

  async function _refuse(){
    _user('Je ne peux pas ❌');
    _clearActions();
    _typing(300);
    await doAction('indisponible');
  }

  async function _commencer(){
    _user('Je suis en route 🚗');
    _clearActions();
    _typing(300);
    await doAction('commencer');
  }

  async function _arriver(){
    _user('Je suis arrivé 📍');
    _clearActions();
    _typing(300);
    await doAction('arriver');
  }

  async function _finish(actionName){
    _user('Mission terminée ! ✅');
    _clearActions();
    _typing(300);
    await doAction(actionName);
  }

  // ── Interface publique ───────────────────────────────────────────────────────

  function open(m){
    _m = m;
    const c = m.client || {};
    _el('chat-header-title').textContent = _typeLabel(m.type);
    _el('chat-header-sub').textContent = [(c.prenom || c.nom || ''), escHtml(c.adresse || m.adresse_libre || '')].filter(Boolean).join(' · ');
    _el('chat-messages').innerHTML = '';
    _el('chat-actions').innerHTML = '';
    show('chat-screen');
    const statut = m.statut;
    if(statut === 'a_faire') setTimeout(_stepNewMission, 300);
    else if(statut === 'acceptee') setTimeout(_stepRoute, 300);
    else if(statut === 'en_route') setTimeout(_stepEnRoute, 300);
    else setTimeout(_stepArrivee, 300);
  }

  function _onActionDone(action, m){
    _removeTyping();
    if(!m){ STATE.chatMode = false; show('missions-screen'); renderMissions(); return; }
    if(action === 'accepter') _stepRoute();
    else if(action === 'commencer') _stepEnRoute();
    else if(action === 'arriver') _stepArrivee();
    else if(action === 'indisponible'){ STATE.chatMode = false; show('missions-screen'); renderMissions(); }
    else { STATE.chatMode = false; renderDetail(); show('detail-screen'); }
  }

  function _onPhotoDone(){
    _stepConfirm();
  }

  function _onError(msg){
    _removeTyping();
    _bot(`⚠️ ${escHtml(msg)} — Réessayez.`);
  }

  return { open, _onActionDone, _onPhotoDone, _onError };
})();

function closeChatScreen(){
  STATE.chatMode = false;
  show('missions-screen');
  renderMissions();
}
