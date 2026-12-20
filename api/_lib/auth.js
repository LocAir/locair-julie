const crypto = require('crypto');
const { getClientIp, isRateLimited, recordFailedAttempt } = require('./ratelimit');

function safeEqual(a, b) {
  try { return crypto.timingSafeEqual(Buffer.from(String(a)), Buffer.from(String(b))); } catch { return false; }
}

// Empreinte d'un code PIN (jamais le PIN en clair) — utilisée pour les
// transporteurs, les partenaires, et depuis le Module 7 pour les comptes
// équipe admin. Voir plus bas.
function pinFingerprint(pin) {
  return crypto.createHmac('sha256', process.env.TRANSPORTEUR_SECRET || '').update(String(pin || '')).digest('hex').slice(0, 16);
}

// Deux façons de s'authentifier en admin, toutes les deux acceptées par le
// même jeton `x-admin-token` :
// 1. Le mot de passe historique partagé (ADMIN_PASSWORD) — vaut toujours le
//    rôle "administrateur" (accès complet). Ne jamais retirer ce chemin : la
//    session n'a pas accès à Supabase en prod, donc si on cassait cet accès
//    il n'y aurait plus aucun moyen de se reconnecter tant que le SQL
//    ci-dessous n'a pas été collé par le propriétaire.
// 2. Un jeton de compte équipe signé `adminuser:<id>.<empreinte pin>.<signature>`
//    (même principe que signTransporteurToken plus bas) — résolu en base pour
//    connaître le rôle et vérifier que le compte est toujours actif.
// Renvoie { auth, signatureValid }. `signatureValid: true` signifie que le
// jeton `adminuser:...` porte une signature HMAC correcte pour son
// id+empreinte PIN — la preuve cryptographique qu'il a réellement été émis
// par ce serveur à un moment donné (impossible à forger sans
// TRANSPORTEUR_SECRET). Un tel jeton peut quand même échouer à
// s'authentifier si le compte a depuis été désactivé ou son PIN changé
// (auth=null) : ce n'est jamais une tentative de devinette, juste une
// session côté client devenue périmée — l'appelant ne doit pas le compter
// dans le blocage anti-bruteforce (voir checkAdminToken/checkAdminRole),
// sans quoi un simple changement de PIN/désactivation de compte peut
// bloquer toute l'équipe derrière la même IP si un onglet oublié continue
// d'interroger l'API avec l'ancien jeton.
async function resolveAdminAuth(token, supabase) {
  if (Boolean(process.env.ADMIN_PASSWORD) && safeEqual(token, process.env.ADMIN_PASSWORD)) {
    return { auth: { adminUserId: null, role: 'administrateur', nom: null }, signatureValid: true };
  }
  const parts = token.split('.');
  if (parts.length === 3 && parts[0].startsWith('adminuser:')) {
    const id = parseInt(parts[0].slice('adminuser:'.length), 10);
    if (Number.isFinite(id) && id > 0 && process.env.TRANSPORTEUR_SECRET) {
      const secret = process.env.TRANSPORTEUR_SECRET;
      const payload = `${parts[0]}.${parts[1]}`;
      const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex');
      if (safeEqual(parts[2], expected)) {
        const { data: u } = await supabase.from('admin_users').select('role, nom, pin, actif').eq('id', id).maybeSingle();
        if (u && u.actif && safeEqual(parts[1], pinFingerprint(u.pin))) {
          return { auth: { adminUserId: id, role: u.role, nom: u.nom }, signatureValid: true };
        }
        return { auth: null, signatureValid: true };
      }
    }
  }
  return { auth: null, signatureValid: false };
}

// Rate-limité ici plutôt que dans le seul endpoint admin-login.js : comme
// chaque route /api/admin-*.js revalide le jeton à chaque appel (pas de
// session serveur), le blocage doit s'appliquer partout où ce jeton est
// vérifié, pas uniquement à l'écran de connexion.
async function checkAdminToken(req, supabase) {
  const rateKey = `admin:${getClientIp(req)}`;
  if (await isRateLimited(supabase, rateKey)) return false;

  const token = String((req.body || {}).token || req.headers['x-admin-token'] || '').trim();
  const { auth, signatureValid } = await resolveAdminAuth(token, supabase);
  // Ne compte dans le blocage anti-bruteforce que les jetons qui ne prouvent
  // rien (mot de passe faux/deviné, jeton malformé/forgé) — jamais un jeton
  // valablement signé mais simplement périmé (voir resolveAdminAuth).
  if (!auth && !signatureValid) await recordFailedAttempt(supabase, rateKey);
  // Un compte « prospecteur » n'ouvre que l'appli terrain (checkProspecteur) :
  // jamais les réservations, clients ou autres écrans de l'admin.
  return Boolean(auth) && auth.role !== 'prospecteur';
}

// Même vérification que checkAdminToken, mais renvoie aussi le rôle — pour
// les quelques rubriques sensibles (finances, réglages, équipe) qui doivent
// rester fermées à certains rôles. Le compte historique vaut toujours
// "administrateur" (accès complet), donc jamais bloqué par ce contrôle.
async function checkAdminRole(req, supabase, opts) {
  const rateKey = `admin:${getClientIp(req)}`;
  if (await isRateLimited(supabase, rateKey)) return { ok: false };

  const token = String((req.body || {}).token || req.headers['x-admin-token'] || '').trim();
  const { auth, signatureValid } = await resolveAdminAuth(token, supabase);
  if (!auth) {
    if (!signatureValid) await recordFailedAttempt(supabase, rateKey);
    return { ok: false };
  }
  if (auth.role === 'prospecteur' && !(opts && opts.prospecteur)) return { ok: false };
  return { ok: true, role: auth.role, adminUserId: auth.adminUserId, nom: auth.nom };
}

// Appli terrain (/prospection) : tout compte d'équipe, y compris « prospecteur ».
function checkProspecteur(req, supabase) {
  return checkAdminRole(req, supabase, { prospecteur: true });
}

function signAdminUserToken(adminUserId, pin) {
  const secret  = process.env.TRANSPORTEUR_SECRET || '';
  const payload = `adminuser:${adminUserId}.${pinFingerprint(pin)}`;
  const sig     = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

// Un transporteur s'identifie par son PIN personnel (voir transporteur-login.js),
// qui lui renvoie un jeton signé `<id>.<empreinte du PIN>.<signature>`. L'empreinte
// du PIN (pas le PIN lui-même) est incluse pour que le jeton devienne invalide
// automatiquement dès que le PIN change (reset "code oublié", ou changé par
// l'admin) — sans ça, un ancien jeton resterait valable indéfiniment même après
// un changement de code. L'id est toujours lu DANS le jeton vérifié, jamais un
// transporteur_id fourni tel quel par le client, ce qui empêche un livreur
// d'agir avec l'identité d'un collègue.
function signTransporteurToken(transporteurId, pin) {
  const secret  = process.env.TRANSPORTEUR_SECRET;
  if (!secret) throw new Error('TRANSPORTEUR_SECRET non configuré');
  const payload = `${transporteurId}.${pinFingerprint(pin)}`;
  const sig     = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

// Vérifie la signature ET que le PIN n'a pas changé depuis l'émission du jeton
// (nécessite une lecture en base — appelé une fois par requête, coût négligeable
// à cette échelle). Renvoie l'id transporteur authentifié, ou null.
async function verifyTransporteurToken(req, supabase) {
  const secret = process.env.TRANSPORTEUR_SECRET;
  if (!secret) return null;
  const token = String((req.body || {}).token || req.headers['x-transporteur-token'] || '').trim();
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [idStr, fingerprint, sig] = parts;
  const payload  = `${idStr}.${fingerprint}`;
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  if (!safeEqual(sig, expected)) return null;

  const id = parseInt(idStr, 10);
  if (!Number.isFinite(id) || id <= 0) return null;

  const { data: t } = await supabase.from('transporteurs').select('pin, actif').eq('id', id).maybeSingle();
  if (!t || !t.actif || !safeEqual(fingerprint, pinFingerprint(t.pin))) return null;

  return id;
}

// Même mécanisme que signTransporteurToken/verifyTransporteurToken ci-dessus,
// pour l'espace partenaire (conciergeries...). Réutilise TRANSPORTEUR_SECRET
// (déjà configuré en prod) plutôt qu'un nouveau secret dédié — le préfixe
// "partenaire:" dans le payload signé empêche tout chevauchement avec un
// jeton transporteur qui aurait par hasard le même id/empreinte de PIN.
function signPartenaireToken(partenaireId, pin) {
  const secret  = process.env.TRANSPORTEUR_SECRET;
  if (!secret) throw new Error('TRANSPORTEUR_SECRET non configuré');
  const payload = `partenaire:${partenaireId}.${pinFingerprint(pin)}`;
  const sig     = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

async function verifyPartenaireToken(req, supabase) {
  const secret = process.env.TRANSPORTEUR_SECRET;
  if (!secret) return null;
  const token = String((req.body || {}).token || req.headers['x-partenaire-token'] || '').trim();
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [prefixedId, fingerprint, sig] = parts;
  if (!prefixedId.startsWith('partenaire:')) return null;
  const payload  = `${prefixedId}.${fingerprint}`;
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  if (!safeEqual(sig, expected)) return null;

  const id = parseInt(prefixedId.slice('partenaire:'.length), 10);
  if (!Number.isFinite(id) || id <= 0) return null;

  const { data: p } = await supabase.from('partenaires').select('pin, actif').eq('id', id).maybeSingle();
  if (!p || !p.actif || !safeEqual(fingerprint, pinFingerprint(p.pin))) return null;

  return id;
}

// Espace client (Module 4) : pas de compte, pas de mot de passe — le client
// s'identifie une fois par email + numéro de commande (voir
// api/client-login.js), qui lui renvoie ce jeton pour éviter de ressaisir
// ses informations à chaque visite. Même mécanisme que
// signPartenaireToken/verifyPartenaireToken ci-dessus (réutilise
// TRANSPORTEUR_SECRET, préfixe "client:" pour éviter tout chevauchement),
// mais l'empreinte porte sur le numéro de commande (ref) plutôt qu'un PIN —
// il n'y a rien d'autre à invalider ce jeton, hormis la suppression de la
// réservation elle-même, revérifiée en base à chaque appel.
function refFingerprint(ref) {
  // HMAC plutôt que hash simple : avec createHash, l'empreinte d'une ref
  // LOC-YYMMDD-XXXX (9000 valeurs/jour) est trouvable par brute-force sans
  // accès serveur si le token client est volé. TRANSPORTEUR_SECRET déjà
  // utilisé par tous les autres HMAC de ce fichier.
  const secret = process.env.TRANSPORTEUR_SECRET || '';
  return crypto.createHmac('sha256', secret).update(String(ref || '')).digest('hex').slice(0, 16);
}

function signClientToken(reservationId, ref) {
  const secret  = process.env.TRANSPORTEUR_SECRET;
  if (!secret) throw new Error('TRANSPORTEUR_SECRET non configuré');
  const payload = `client:${reservationId}.${refFingerprint(ref)}`;
  const sig     = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

async function verifyClientToken(req, supabase) {
  const secret = process.env.TRANSPORTEUR_SECRET;
  if (!secret) return null;
  const token = String((req.body || {}).token || req.headers['x-client-token'] || '').trim();
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [prefixedId, fingerprint, sig] = parts;
  if (!prefixedId.startsWith('client:')) return null;
  const payload  = `${prefixedId}.${fingerprint}`;
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  if (!safeEqual(sig, expected)) return null;

  const id = parseInt(prefixedId.slice('client:'.length), 10);
  if (!Number.isFinite(id) || id <= 0) return null;

  const { data: r } = await supabase.from('reservations').select('ref').eq('id', id).maybeSingle();
  if (!r || !safeEqual(fingerprint, refFingerprint(r.ref))) return null;

  return id;
}

// Clé du flux d'agenda d'un livreur (iPhone / Google Agenda s'y abonnent).
// Clé à part, en lecture seule : elle ne donne accès qu'aux missions à venir,
// jamais aux actions de l'appli (le jeton de session ne quitte pas le
// téléphone). Comme le jeton de session, elle meurt si le PIN change.
function signAgendaKey(transporteurId, pin) {
  const secret = process.env.TRANSPORTEUR_SECRET;
  if (!secret) throw new Error('TRANSPORTEUR_SECRET non configuré');
  const payload = `${transporteurId}.${pinFingerprint(pin)}`;
  const sig = crypto.createHmac('sha256', secret).update('agenda:' + payload).digest('hex').slice(0, 32);
  return `${payload}.${sig}`;
}
async function verifyAgendaKey(key, supabase) {
  const secret = process.env.TRANSPORTEUR_SECRET;
  if (!secret) return null;
  const parts = String(key || '').trim().split('.');
  if (parts.length !== 3) return null;
  const [idStr, fingerprint, sig] = parts;
  const payload = `${idStr}.${fingerprint}`;
  const expected = crypto.createHmac('sha256', secret).update('agenda:' + payload).digest('hex').slice(0, 32);
  if (!safeEqual(sig, expected)) return null;
  const id = parseInt(idStr, 10);
  if (!Number.isFinite(id) || id <= 0) return null;
  const { data: t } = await supabase.from('transporteurs').select('pin, actif').eq('id', id).maybeSingle();
  if (!t || !t.actif || !safeEqual(fingerprint, pinFingerprint(t.pin))) return null;
  return id;
}

module.exports = {
  checkProspecteur,
  safeEqual, checkAdminToken, checkAdminRole, signAdminUserToken,
  signTransporteurToken, verifyTransporteurToken,
  signAgendaKey, verifyAgendaKey,
  signPartenaireToken, verifyPartenaireToken,
  signClientToken, verifyClientToken,
};
