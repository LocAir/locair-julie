const { getSupabase } = require('./_lib/supabase');
const { verifyTransporteurToken } = require('./_lib/auth');
const { sendBrevoSms } = require('./_lib/brevo');
const { computeBareme, getBaremeForCity } = require('./_lib/bareme');
const { pushToAdmin } = require('./_lib/push');
const { notifyTransporteur } = require('./_lib/transporteurNotif');
const { pickTransporteurForMission } = require('./_lib/reservations');
const { EXT_BY_TYPE } = require('./_lib/media');
const { sendScenarioEmail } = require('./_lib/emailEngine');
const { INCIDENT_OPEN_STATUSES } = require('./_lib/incidentStatus');
const { getActiveChecklistItems, validateChecklistReponses } = require('./_lib/checklistItems');
const { setAppareilsStatutForReservation, moveAppareilsForReservation, releaseAppareilFromReservation, ETAT_MATERIEL_TO_APPAREIL_STATUT } = require('./_lib/appareilSync');
const { recordMouvement } = require('./_lib/stockMouvements');
const { todayParis } = require('./_lib/dates');
const { getPricingConfig } = require('./_lib/pricing');
const { getForfaitById } = require('./_lib/forfaits');
const { buildContratContent } = require('./_lib/contratContent');
const { CGV_VERSION } = require('./_lib/legal');

const PROBLEME_LABEL = {
  client_absent:       'Client absent',
  acces_impossible:    'Accès impossible',
  mauvaise_adresse:    'Mauvaise adresse',
  materiel_endommage:  'Matériel endommagé',
  probleme_technique:  'Problème technique',
  refus_client:        'Refus client',
  retard:              'Retard',
  autre:               'Problème',
};
const PROBLEME_TYPES = Object.keys(PROBLEME_LABEL);

const MEDIA_COLUMN = {
  photo_depart:        'photo_depart_path',
  photo_installation:  'photo_installation_path',
  photo_retour:        'photo_retour_path',
  photo_absence:       'photo_absence_path',
};
// À quelle(s) étape(s) chaque preuve peut être prise. "arrivee" reste accepté
// en plus de "acceptee" par compatibilité avec une mission déjà à cette étape
// au moment du déploiement — le statut n'est plus jamais réémis depuis.
// "en_route" (étape "Commencer la mission") ouvre les mêmes droits.
const STAGE_FOR_KIND = {
  photo_depart:       ['acceptee', 'en_route'],
  photo_installation: ['acceptee', 'en_route', 'arrivee'],
  photo_retour:       ['acceptee', 'en_route', 'arrivee'],
};
// Étapes considérées "mission en cours" pour toutes les actions terrain.
const EN_COURS_STATUTS = ['acceptee', 'en_route', 'arrivee'];

// Accepter une mission n'est pas la démarrer : ça peut se faire n'importe
// quand, même en avance. Seules les étapes de terrain (photo/vidéo, vidange,
// validation finale, signalement) exigent que le jour prévu soit arrivé —
// vérifié ici, source de vérité serveur, en plus du gate côté client.
function missionStartDateError(liv) {
  const todayStr = todayParis();
  if (liv.date_prevue > todayStr) {
    const dateLabel = new Date(liv.date_prevue + 'T12:00:00Z').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
    return `Cette mission ne peut être démarrée que le ${dateLabel}.`;
  }
  return null;
}

function checkMediaAllowed(liv, kind) {
  const column = MEDIA_COLUMN[kind];
  if (!column) return 'Type de média invalide';
  const dateErr = missionStartDateError(liv);
  if (dateErr) return dateErr;
  // La preuve de passage "client absent" peut être prise en route (déjà
  // prévenu, personne ne répond) ou une fois sur place — pas d'étape unique.
  if (kind === 'photo_absence') {
    if (!EN_COURS_STATUTS.includes(liv.statut)) return 'Cette étape n\'est pas encore accessible';
    return null;
  }
    const expectsLivraison = kind === 'photo_depart' || kind === 'photo_installation';
  if (expectsLivraison && !['livraison', 'changement'].includes(liv.type)) return 'Média non attendu pour cette mission';
  if (kind === 'photo_retour' && !['recuperation', 'changement'].includes(liv.type)) return 'Média non attendu pour cette mission';
  if (!STAGE_FOR_KIND[kind].includes(liv.statut)) return 'Cette étape n\'est pas encore accessible';
  return null;
}

async function loadLivraison(supabase, id) {
  const { data, error } = await supabase
    .from('livraisons')
    .select('*, reservation:reservations(installation, city_id, hors_zone, express, prenom, nom, tel, email, ref, adresse, creneau, lang, quantite, date_debut, date_fin, source_channel, point_retrait_id)')
    .eq('id', id).maybeSingle();
  if (error || !data) return null;
  return data;
}

// Si cette mission avait déclenché un incident (client absent, retard...) et
// qu'elle se termine normalement, referme cet incident précis — sans toucher
// à un incident déjà facturé ou déjà résolu par ailleurs.
async function closeMissionIncident(supabase, liv) {
  if (!liv.incident_id) return;
  await supabase.from('incidents').update({ statut: 'resolu' }).eq('id', liv.incident_id).in('statut', INCIDENT_OPEN_STATUSES);
}

module.exports = async (req, res) => {
  await require('./_lib/pointsRetrait').chargerPoints(); // points créés dans l'admin
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const supabase = getSupabase();
  const transporteurId = await verifyTransporteurToken(req, supabase);
  if (!transporteurId) return res.status(401).json({ error: 'Session invalide' });

  const body        = req.body || {};
  const action      = body.action;
  const livraisonId = parseInt(body.livraison_id);
  if (!action || !livraisonId) {
    return res.status(400).json({ error: 'Paramètres manquants' });
  }

  try {
    const liv = await loadLivraison(supabase, livraisonId);
    if (!liv) return res.status(404).json({ error: 'Mission introuvable' });
    if (liv.transporteur_id !== transporteurId) {
      return res.status(403).json({ error: 'Cette mission ne vous est pas assignée' });
    }

    if (action === 'accepter') {
      if (liv.statut !== 'a_faire') return res.status(409).json({ error: 'Mission déjà traitée' });
      // Accepter n'est pas démarrer : possible n'importe quand, même en
      // avance — c'est le démarrage effectif sur place (plus bas dans ce
      // fichier) qui est réservé au jour prévu.
      // Une mission commencée doit être terminée avant d'en accepter une autre.
      // Une mission mise en "problème" (ex. client injoignable pour une
      // récupération) ne compte plus comme en cours : le livreur peut passer
      // à la suivante et y revenir plus tard dans la journée. Une mission
      // acceptée à l'avance pour une date future ne compte pas non plus —
      // elle n'est pas encore "en cours", juste réservée. Et dans l'autre
      // sens : accepter une mission dont la date prévue est future n'est lui-
      // même jamais bloqué par une mission en cours aujourd'hui, seule la
      // capacité du jour J compte réellement.
      const todayStr = todayParis();
      if (liv.date_prevue <= todayStr) {
        const { count } = await supabase
          .from('livraisons').select('id', { count: 'exact', head: true })
          .eq('transporteur_id', transporteurId)
          .in('statut', EN_COURS_STATUTS)
          .lte('date_prevue', todayStr)
          .neq('id', liv.id);
        if (count > 0) {
          return res.status(409).json({ error: 'Termine ta mission en cours avant d\'en accepter une nouvelle.' });
        }
      }
      const { data: accepted } = await supabase.from('livraisons')
        .update({ statut: 'acceptee', accepted_at: new Date().toISOString() })
        .eq('id', liv.id).eq('statut', 'a_faire').select('id').maybeSingle();
      if (!accepted) return res.status(409).json({ error: 'Mission déjà acceptée par quelqu\'un d\'autre' });

      // Le transporteur est autonome (les appels client passent directement
      // sur son propre téléphone, pas de bureau intermédiaire) — s'il reprend
      // une mission qui avait un incident lié (ex. client injoignable), Aly
      // n'a rien à faire, juste à être notifiée pour suivre l'avancement.
      if (liv.incident_id) {
        const { data: t } = await supabase.from('transporteurs').select('nom').eq('id', transporteurId).maybeSingle();
        await pushToAdmin(supabase, {
          title: '🔁 Mission injoignable reprise',
          body: `${t?.nom || 'Un transporteur'} reprend la mission ${liv.reservation?.adresse || ''} — le client était injoignable, il est de nouveau joignable.`,
          tag: `client-disponible-${liv.id}`,
        });
      }

      return res.status(200).json({ ok: true, statut: 'acceptee' });
    }

    // Étape 2 (Partie 4/7) : "Commencer la mission/récupération" — enregistre
    // l'heure de départ et passe la mission en "En route". Réservé au jour
    // prévu, comme toute étape de terrain.
    if (action === 'commencer') {
      if (liv.statut !== 'acceptee') return res.status(409).json({ error: 'Mission pas encore acceptée' });
      const dateErr = missionStartDateError(liv);
      if (dateErr) return res.status(409).json({ error: dateErr });
      const { data: commencerClaimed, error: commencerErr } = await supabase.from('livraisons').update({ statut: 'en_route', depart_at: new Date().toISOString() }).eq('id', liv.id).eq('statut', 'acceptee').select('id');
      if (commencerErr) throw commencerErr;
      if (!commencerClaimed || !commencerClaimed.length) return res.status(409).json({ error: 'Mission déjà démarrée (double envoi ?)' });
      await pushToAdmin(supabase, {
        title: '🚚 Transporteur en route',
        body:  `${liv.reservation?.adresse || 'Une mission'} — le transporteur vient de partir.`,
        tag:   `en-route-${liv.id}`,
      });
      // SMS « votre livreur arrive » envoyé tout seul au départ (appli livreur
      // en 3 écrans, 17/12/2026) : le livreur n'a plus rien à taper. Une
      // seule fois par mission (client_notifie_at), jamais pour le Click &
      // Collect, et il ne bloque jamais le départ.
      const resaSms = liv.reservation || {};
      if (resaSms.tel && !liv.client_notifie_at && resaSms.source_channel !== 'click_collect' && ['livraison', 'recuperation'].includes(liv.type)) {
        try {
          const { data: tr } = await supabase.from('transporteurs').select('nom').eq('id', transporteurId).maybeSingle();
          const prenomLivreur = String(tr?.nom || '').trim().split(/\s+/)[0] || '';
          const lang = resaSms.lang || 'fr';
          const content = lang === 'en'
            ? `Loc'Air: hello${resaSms.prenom ? ' ' + resaSms.prenom : ''}, your driver${prenomLivreur ? ' ' + prenomLivreur : ''} is on the way.`
            : `Loc'Air : Bonjour${resaSms.prenom ? ' ' + resaSms.prenom : ''}, votre livreur${prenomLivreur ? ' ' + prenomLivreur : ''} est en route. Il arrive bientôt.`;
          const smsRes = await sendBrevoSms({ to: resaSms.tel, content });
          if (smsRes && smsRes.ok) {
            await supabase.from('livraisons').update({ client_notifie_at: new Date().toISOString() }).eq('id', liv.id);
          }
        } catch (smsErr) {
          console.error('[commencer sms]', smsErr.message);
        }
      }
      // Mouvement de stock (Module 6, Partie 5) : le climatiseur quitte
      // l'entrepôt dans le véhicule du transporteur — livraison uniquement,
      // une récupération part du client, pas du dépôt.
      // Audit 2026-08-06 C7 : le mouvement était fait APRÈS le statut en_route.
      // Si moveAppareilsForReservation échouait, la mission était bloquée
      // en_route sans mouvement de stock. On tente le mouvement en best-effort
      // (ne doit jamais bloquer le transporteur sur le terrain) et on log.
      if (liv.type === 'livraison') {
        try {
          const { data: t } = await supabase.from('transporteurs').select('nom').eq('id', transporteurId).maybeSingle();
          await moveAppareilsForReservation(supabase, liv.reservation_id, 'vehicule_transporteur', {
            typeEvenement: 'depart_entrepot', livraisonId: liv.id, utilisateur: t?.nom || null,
          });
        } catch (stockErr) {
          console.error('[commencer stock]', stockErr.message);
          // Le transporteur est déjà "en route" — on ne bloque pas son
          // application pour un problème de stock ; l'admin devra corriger
          // manuellement via l'onglet Stock.
        }
      }
      return res.status(200).json({ ok: true, statut: 'en_route' });
    }

    // Étape 3 : "Arrivé sur place" — enregistre l'heure d'arrivée et débloque
    // les étapes suivantes (checklist, photos, validation).
    if (action === 'arriver') {
      if (liv.statut !== 'en_route') return res.status(409).json({ error: 'Mission pas encore en route' });
      const dateErr = missionStartDateError(liv);
      if (dateErr) return res.status(409).json({ error: dateErr });
      const { data: arriverClaimed, error: arriverErr } = await supabase.from('livraisons').update({ statut: 'arrivee', arrivee_at: new Date().toISOString() }).eq('id', liv.id).eq('statut', 'en_route').select('id');
      if (arriverErr) throw arriverErr;
      if (!arriverClaimed || !arriverClaimed.length) return res.status(409).json({ error: 'Mission pas encore en route' });
      return res.status(200).json({ ok: true, statut: 'arrivee' });
    }

    // Retour arrière si le livreur a accepté une mission par erreur (mauvais
    // tap) — remise en "à faire" pour lui-même (pas de réassignation à un
    // autre transporteur), sans effacer une éventuelle progression déjà
    // enregistrée (photo, vidange) qui resterait valable au retour dessus.
    // Autorisé aussi depuis "probleme" : le transporteur peut se débloquer
    // lui-même (ex. client absent, il repassera plus tard) sans attendre
    // qu'Aly résolve l'incident — la ligne "incidents" créée reste intacte,
    // seuls les champs de statut courant de la mission sont effacés.
    if (action === 'reporter') {
      if (![...EN_COURS_STATUTS, 'probleme'].includes(liv.statut)) {
        return res.status(409).json({ error: 'Cette mission n\'est pas en cours' });
      }
      const { data: reporterClaimed, error: reporterErr } = await supabase.from('livraisons').update({
        statut: 'a_faire', accepted_at: null, depart_at: null, arrivee_at: null,
        probleme_type: null, probleme_description: null, probleme_at: null,
      }).eq('id', liv.id).not('statut', 'in', '(a_faire,fait,annule)').select('id');
      if (reporterErr) throw reporterErr;
      if (!reporterClaimed || !reporterClaimed.length) return res.status(409).json({ error: 'Cette mission n\'est pas en cours' });
      if (liv.type === 'livraison' && ['en_route', 'arrivee', 'probleme'].includes(liv.statut)) {
        const { data: t } = await supabase.from('transporteurs').select('nom').eq('id', transporteurId).maybeSingle();
        await moveAppareilsForReservation(supabase, liv.reservation_id, 'stock_principal', {
          typeEvenement: 'autre', livraisonId: liv.id, utilisateur: t?.nom || null,
          commentaire: 'Mission reportée — appareil remis au dépôt',
        }).catch(e => console.error('[Reporter stock rollback]', e.message));
      }
      const { data: tRep } = await supabase.from('transporteurs').select('nom').eq('id', transporteurId).maybeSingle();
      await pushToAdmin(supabase, {
        title: 'Mission remise "à faire"',
        body:  `${tRep?.nom || 'Un transporteur'} a remis une mission déjà acceptée "à faire" — vérifie qu'elle est bien reprise.`,
        tag:   `mission-reportee-${liv.id}`,
      });
      return res.status(200).json({ ok: true, statut: 'a_faire' });
    }

    if (action === 'indisponible') {
      if (liv.statut !== 'a_faire') return res.status(409).json({ error: 'Mission déjà traitée' });

      // Tenter une réassignation automatique avant de marquer refusée
      let reassigned = false;
      if (liv.reservation) {
        const newTid = await pickTransporteurForMission(supabase, {
          cityId:      liv.reservation.city_id,
          dateISO:     liv.date_prevue,
          creneau:     liv.creneau || liv.reservation.creneau,
          adresse:     liv.reservation.adresse,
          usedInBatch: new Set([transporteurId]),
          type:        liv.type,
          installation: liv.reservation.installation,
        });
        if (newTid && newTid !== transporteurId) {
          await supabase.from('livraisons').update({ transporteur_id: newTid, statut: 'a_faire' }).eq('id', liv.id).eq('statut', 'a_faire').eq('transporteur_id', transporteurId);
          await notifyTransporteur(supabase, newTid, {
            type: 'nouvelle_mission',
            message: "Une mission vous a été réassignée — ouvre l'app pour l'accepter.",
            livraisonId: liv.id, tag: 'nouvelle-mission',
          });
          reassigned = true;
          // Un refus absorbé par une réassignation automatique ne remontait
          // jusqu'ici nulle part — un transporteur qui refuse ses missions à
          // la chaîne pouvait passer inaperçu tant qu'il y a toujours
          // quelqu'un d'autre de disponible pour le remplacer (audit
          // automatisations, 2026-08-02). Tag distinct de 'mission-non-
          // couverte' ci-dessous, qui lui ne se déclenche que si personne
          // n'a pu prendre le relais.
          const { data: t } = await supabase.from('transporteurs').select('nom').eq('id', transporteurId).maybeSingle();
          await pushToAdmin(supabase, {
            title: 'Mission réassignée',
            body:  `${t?.nom || 'Un transporteur'} a refusé une mission — réassignée automatiquement à quelqu'un d'autre.`,
            tag:   `mission-refusee-${liv.id}`,
          });
        }
      }

      if (!reassigned) {
        // Audit 2026-08-06 C6 : l'update manquait de garde sur transporteur_id
        // et statut — n'importe qui pouvait marquer refusée une mission qui ne
        // lui appartenait pas ou qui avait déjà changé de statut.
        await supabase.from('livraisons').update({ statut: 'refusee' })
          .eq('id', liv.id).eq('transporteur_id', transporteurId).eq('statut', 'a_faire');
        await pushToAdmin(supabase, {
          title: '⚠️ Mission sans transporteur',
          body:  'Un transporteur a refusé une mission et aucun remplaçant disponible — assigne manuellement.',
          tag:   `mission-non-couverte-${liv.id}`,
        });
      }

      return res.status(200).json({ ok: true, statut: reassigned ? 'reassigne' : 'refusee' });
    }

    // Le livreur prévient désormais lui-même par SMS depuis son propre
    // téléphone (bouton côté client, ouvre l'app SMS) — cette action se
    // contente d'horodater "client prévenu" pour les stats de performance.
    if (action === 'prevenir_client') {
      if (!EN_COURS_STATUTS.includes(liv.statut)) return res.status(409).json({ error: 'Mission pas encore acceptée' });
      if (liv.client_notifie_at) return res.status(200).json({ ok: true });
      await supabase.from('livraisons').update({ client_notifie_at: new Date().toISOString() }).eq('id', liv.id);
      return res.status(200).json({ ok: true });
    }

    if (action === 'demander_upload') {
      const kind = body.kind;
      const mediaErr = checkMediaAllowed(liv, kind);
      if (mediaErr) return res.status(400).json({ error: mediaErr });

      // Repli par type large (image/vidéo) avant le repli fixe sur 'mp4' —
      // sans ça, une photo dont la compression a échoué côté transporteur
      // (repli sur le fichier d'origine, ex. HEIC iOS non reconnu par
      // EXT_BY_TYPE) recevait une extension .mp4 en stockage, cohérence
      // trompeuse même si l'upload en lui-même ne plante pas pour ça.
      const contentType = body.content_type || '';
      const ext = EXT_BY_TYPE[contentType] || (contentType.startsWith('image/') ? 'jpg' : 'mp4');
      const path = `${liv.id}/${kind}-${Date.now()}.${ext}`;
      const { data, error } = await supabase.storage.from('missions').createSignedUploadUrl(path, { upsert: true });
      if (error) throw error;
      return res.status(200).json({ ok: true, path: data.path, token: data.token, signedUrl: data.signedUrl });
    }

    if (action === 'confirmer_media') {
      const kind = body.kind;
      const path = (body.path || '').trim();
      const mediaErr = checkMediaAllowed(liv, kind);
      if (mediaErr) return res.status(400).json({ error: mediaErr });
      if (!path || path.includes('..') || !path.startsWith(`${liv.id}/`)) {
        return res.status(400).json({ error: 'Média invalide' });
      }
      await supabase.from('livraisons').update({ [MEDIA_COLUMN[kind]]: path }).eq('id', liv.id);
      return res.status(200).json({ ok: true });
    }

    if (action === 'confirmer_vidange') {
      // Bug pré-existant corrigé au passage : la vidange est aussi une étape
      // du wizard "changement" (vidange de l'ancien appareil avant de le
      // charger, voir missionStepDefs) mais était rejetée ici faute d'avoir
      // jamais ajouté ce type — un remplacement ne pouvait donc jamais
      // valider sa vidange, ni (changement_ok l'exige) se terminer.
      if (!['recuperation', 'changement'].includes(liv.type) || !EN_COURS_STATUTS.includes(liv.statut)) return res.status(409).json({ error: 'Étape non disponible' });
      const dateErr = missionStartDateError(liv);
      if (dateErr) return res.status(409).json({ error: dateErr });
      const { error: vidangeErr } = await supabase.from('livraisons').update({ vidange_confirmee: true, vidange_at: new Date().toISOString() }).eq('id', liv.id);
      if (vidangeErr) throw vidangeErr;
      return res.status(200).json({ ok: true });
    }

    // Scan "à la sortie" du dépôt (livraison, ou nouvel appareil d'un
    // remplacement) : demande d'Aly, 2026-10-14 — le transporteur n'est plus
    // limité à une unité pré-assignée à l'avance, il prend n'importe quel
    // climatiseur disponible en stock, et LE SCAN EST L'AFFECTATION (pas
    // juste une vérification côté client comme les autres scans). D'où un
    // vrai aller-retour serveur ici, contrairement au reste du scan QR qui
    // reste purement local. Jamais pour la récupération/l'ancien appareil
    // d'un remplacement : ceux-là sont déjà physiquement chez le client, il
    // n'y a rien à "choisir" — le scan y reste une simple vérification
    // (processQrScanResult côté client, inchangé).
    if (action === 'scan_appareil') {
      if (!['livraison', 'changement'].includes(liv.type) || !EN_COURS_STATUTS.includes(liv.statut)) {
        return res.status(409).json({ error: 'Étape non disponible' });
      }
      const dateErr = missionStartDateError(liv);
      if (dateErr) return res.status(409).json({ error: dateErr });

      const numero = parseInt(body.numero);
      if (!numero) return res.status(400).json({ error: 'Numéro invalide' });

      const cityId = liv.reservation?.city_id;
      const { data: appareil } = await supabase
        .from('appareils').select('id, statut').eq('city_id', cityId).eq('numero', numero).maybeSingle();
      if (!appareil) return res.status(404).json({ error: `Aucun climatiseur n°${numero} dans le stock` });
      // Même exclusion que l'affectation manuelle admin (admin-livraisons.js)
      // et assign_appareils() : un appareil "en nettoyage" reste assignable
      // (il sera prêt avant le départ), seuls panne/maintenance/déjà loué
      // sont bloquants.
      if (['panne', 'maintenance', 'loue'].includes(appareil.statut)) {
        return res.status(409).json({ error: `Climatiseur n°${numero} indisponible (${appareil.statut})` });
      }

      const resaId = liv.reservation_id;
      const resa = liv.reservation;
      if (!resa) return res.status(404).json({ error: 'Réservation introuvable' });

      // Déjà affecté à une AUTRE réservation confirmée sur une période qui
      // chevauche — même garde-fou que l'affectation manuelle admin.
      const { data: liens } = await supabase
        .from('reservation_appareils')
        .select('reservation_id, reservation:reservations(statut, date_debut, date_fin)')
        .eq('appareil_id', appareil.id).neq('reservation_id', resaId);
      const busy = (liens || []).some(l => l.reservation?.statut === 'confirmee'
        && l.reservation.date_debut < resa.date_fin && l.reservation.date_fin > resa.date_debut);
      if (busy) return res.status(409).json({ error: `Climatiseur n°${numero} déjà affecté à une autre réservation sur cette période` });

      if (liv.type === 'changement') {
        // Remplacement = toujours une unité pour une autre : détache
        // l'éventuelle unité encore liée (pré-assignée par l'admin à la
        // création de la mission, ou pas encore libérée) avant d'attacher
        // celle que le transporteur vient réellement de prendre — le
        // terrain prime toujours sur ce qui était planifié.
        const { data: existingOld } = await supabase
          .from('reservation_appareils').select('appareil_id').eq('reservation_id', resaId).neq('appareil_id', appareil.id).limit(1);
        if (existingOld && existingOld.length) {
          await releaseAppareilFromReservation(supabase, {
            appareilId: existingOld[0].appareil_id, reservationId: resaId, cityId,
            motif: 'remplacée par le scan du transporteur (nouvel appareil)',
          });
        }
        const { error: raErr } = await supabase
          .from('reservation_appareils').upsert({ reservation_id: resaId, appareil_id: appareil.id }, { onConflict: 'reservation_id,appareil_id' });
        if (raErr) throw raErr;
        return res.status(200).json({ ok: true, numero });
      }

      // Livraison : peut demander plusieurs appareils (resa.quantite > 1) —
      // chaque scan valide en ajoute un, jusqu'à la quantité réservée. Un
      // rescan du même appareil ne compte pas deux fois (idempotent).
      const { data: existingLink } = await supabase
        .from('reservation_appareils').select('appareil_id').eq('reservation_id', resaId).eq('appareil_id', appareil.id).maybeSingle();
      if (existingLink) return res.status(200).json({ ok: true, numero, deja_affecte: true });

      const { count: dejaAffectes } = await supabase
        .from('reservation_appareils').select('appareil_id', { count: 'exact', head: true }).eq('reservation_id', resaId);
      if ((dejaAffectes || 0) >= (resa.quantite || 1)) {
        return res.status(409).json({ error: `Déjà ${resa.quantite || 1} climatiseur${(resa.quantite || 1) > 1 ? 's' : ''} affecté${(resa.quantite || 1) > 1 ? 's' : ''} à cette réservation` });
      }

      const { error: raErr } = await supabase
        .from('reservation_appareils').upsert({ reservation_id: resaId, appareil_id: appareil.id }, { onConflict: 'reservation_id,appareil_id' });
      if (raErr) throw raErr;
      return res.status(200).json({ ok: true, numero });
    }

    // Signature client : reçoit un PNG en base64, stocke dans le bucket
    // "missions", enregistre le chemin dans livraisons. Appelé depuis l'étape
    // "Signature" du wizard transporteur (juste après le scan du climatiseur).
    if (action === 'sauvegarder_signature') {
      if (liv.type !== 'livraison' || !EN_COURS_STATUTS.includes(liv.statut)) return res.status(409).json({ error: 'Étape non disponible' });
      const dateErr = missionStartDateError(liv);
      if (dateErr) return res.status(409).json({ error: dateErr });

      const sig = String(body.signature || '');
      if (!sig.startsWith('data:image/png;base64,')) return res.status(400).json({ error: 'Signature invalide' });
      const buffer = Buffer.from(sig.replace('data:image/png;base64,', ''), 'base64');
      if (buffer.length > 2 * 1024 * 1024) return res.status(400).json({ error: 'Signature trop grande (max 2 Mo)' });

      const ref = liv.reservation?.ref || String(liv.id);
      const sigPath = `documents/signatures/${ref}-${Date.now()}.png`;
      const { error: upErr } = await supabase.storage.from('missions').upload(sigPath, buffer, { contentType: 'image/png', upsert: true });
      if (upErr) throw upErr;

      const { error: updErr } = await supabase.from('livraisons').update({
        signature_client_path: sigPath,
        signature_client_at:   new Date().toISOString(),
      }).eq('id', liv.id);
      if (updErr) throw updErr;

      return res.status(200).json({ ok: true });
    }

    // Contenu du contrat à afficher sur l'écran du livreur, juste au-dessus
    // du pavé de signature — jusqu'ici l'étape se contentait de dire "Montrez
    // le contrat sur votre téléphone" sans jamais rien afficher (demande
    // d'Aly, 2026-09-13). Même texte que le PDF envoyé par email
    // (buildContratContent, _lib/contratContent.js) : le client signe sur
    // l'écran exactement ce qu'il recevra ensuite en pièce jointe.
    if (action === 'contrat_texte') {
      if (liv.type !== 'livraison') return res.status(400).json({ error: 'Non applicable à cette mission' });

      const { data: resa, error: resaErr } = await supabase
        .from('reservations')
        .select('ref, prenom, nom, email, adresse, date_debut, date_fin, installation, type_client, raison_sociale, siret, stripe_payment_intent_id, forfait_id, cgv_accepted_at')
        .eq('id', liv.reservation_id).maybeSingle();
      if (resaErr) throw resaErr;
      if (!resa) return res.status(404).json({ error: 'Réservation introuvable' });

      const [{ data: reservAppareils }, pricing, forfait] = await Promise.all([
        supabase.from('reservation_appareils').select('appareil:appareils(numero, modele:modeles_climatiseur(marque, modele))').eq('reservation_id', liv.reservation_id),
        getPricingConfig(supabase),
        getForfaitById(supabase, resa.forfait_id),
      ]);
      const appareils = (reservAppareils || []).map(r => r.appareil).filter(Boolean);

      const content = buildContratContent({ reservation: resa, appareils, pricing, forfait });
      return res.status(200).json({ ok: true, ref: resa.ref, version: CGV_VERSION, ...content });
    }

    if (action === 'livraison_ok' || action === 'retour_ok') {
      const expectedType = action === 'livraison_ok' ? 'livraison' : 'recuperation';
      if (liv.type !== expectedType || !EN_COURS_STATUTS.includes(liv.statut)) return res.status(409).json({ error: 'Étape non disponible' });
      const dateErr = missionStartDateError(liv);
      if (dateErr) return res.status(409).json({ error: dateErr });
      if (expectedType === 'livraison' && !liv.signature_client_path) {
        return res.status(400).json({ error: 'Signature du client requise avant de valider' });
      }
      if (expectedType === 'recuperation' && !liv.vidange_confirmee) {
        return res.status(400).json({ error: 'Vérification et vidange requises avant de valider' });
      }

      // Checklist administrable (Parties 5/7) — tous les items actifs doivent
      // être cochés avant de pouvoir valider la mission.
      const checklistWorkflow = expectedType === 'livraison' ? 'installation' : 'recuperation';
      const checklistItems = await getActiveChecklistItems(supabase, checklistWorkflow);
      const checklistCheck = validateChecklistReponses(checklistItems, body.checklist_reponses);
      if (checklistCheck.error) return res.status(400).json({ error: checklistCheck.error });

      // Contrôle d'état du matériel (Partie 7), obligatoire à la récupération.
      const ETAT_MATERIEL_VALUES = Object.keys(ETAT_MATERIEL_TO_APPAREIL_STATUT);
      if (expectedType === 'recuperation' && !ETAT_MATERIEL_VALUES.includes(body.etat_materiel)) {
        return res.status(400).json({ error: 'État du matériel requis avant de valider' });
      }

      // Un tarif fixé à la main par l'admin (voir admin-livraisons.js action
      // 'update') ne doit jamais être écrasé par le barème standard au moment
      // où le transporteur valide la mission. Une mission hors zone applique
      // automatiquement la grille hors zone (voir _lib/bareme.js), sans
      // intervention de l'admin.
      let montantDu = liv.montant_du_cents;
      if (!liv.montant_manuel) {
        const tarifs = await getBaremeForCity(supabase, liv.reservation?.city_id);
        montantDu = computeBareme(liv.type, liv.reservation?.installation, tarifs, liv.reservation?.hors_zone, liv.reservation?.express);
      }

      const update = {
        statut: 'fait', fait_at: new Date().toISOString(), montant_du_cents: montantDu,
      };
      if (expectedType === 'livraison') {
        update.checklist_installation_reponses = checklistCheck.snapshot;
      } else {
        update.checklist_recuperation_reponses = checklistCheck.snapshot;
        update.etat_materiel = body.etat_materiel;
        update.etat_materiel_commentaire = (body.etat_materiel_commentaire || '').slice(0, 1000);
      }

      // Condition + vérification du nombre de lignes modifiées (même
      // principe que les autres corrections de course de cette session,
      // voir admin-virements.js/_lib/reservations.js) : un double-tap sur
      // "LIVRAISON/RETOUR OK" (réseau lent chez le client, tap impatient)
      // peut envoyer deux requêtes qui liraient toutes les deux `liv` avant
      // que l'une des deux n'écrive — sans ce garde-fou, le mouvement de
      // stock et l'appareil étaient synchronisés deux fois pour la même
      // étape.
      const { data: claimed, error: livUpdErr } = await supabase
        .from('livraisons').update(update).eq('id', liv.id).in('statut', EN_COURS_STATUTS).select('id');
      if (livUpdErr) throw livUpdErr;
      if (!claimed || !claimed.length) return res.status(409).json({ error: 'Étape déjà validée (double envoi ?)' });
      await closeMissionIncident(supabase, liv);

      // Parc matériel (Module 5 Partie 8, Module 6 Partie 5) : synchronisation
      // automatique du statut + localisation, historisée (recordMouvement).
      const { data: transp } = await supabase.from('transporteurs').select('nom').eq('id', transporteurId).maybeSingle();
      if (expectedType === 'livraison') {
        await setAppareilsStatutForReservation(supabase, liv.reservation_id, 'loue', {
          typeEvenement: 'installation', livraisonId: liv.id, utilisateur: transp?.nom || null,
        });
      } else {
        const statutResultant = ETAT_MATERIEL_TO_APPAREIL_STATUT[body.etat_materiel];
        // Le transporteur peut garder l'appareil dans son véhicule pour sa
        // prochaine livraison plutôt que de repasser par le dépôt — proposé
        // côté app seulement quand l'appareil repart réutilisable tel quel
        // (statut 'disponible'), donc revalidé ici avant d'appliquer.
        const conserveVehicule = body.conserve_vehicule === true && statutResultant === 'disponible';
        await setAppareilsStatutForReservation(supabase, liv.reservation_id, statutResultant, {
          typeEvenement: 'recuperation', livraisonId: liv.id, utilisateur: transp?.nom || null,
          commentaire: (body.etat_materiel_commentaire || '').slice(0, 1000) || null,
          nouvelleLocalisation: conserveVehicule ? 'vehicule_transporteur' : null,
        });
      }

      // Emails de scénario (moteur central _lib/emailEngine.js) — jamais
      // envoyés deux fois, historisés dans email_log. Ne doit jamais faire
      // échouer la validation de la mission si Brevo est indisponible.
      // Click & Collect : pas de livraison ni de récupération chez le client
      // (il vient chercher et rapporte l'appareil au point). Si une mission
      // traîne quand même (ancienne réservation), on n'envoie aucun email
      // « installation » / « fin de location » : ils parleraient d'un
      // technicien qui n'est jamais venu.
      const estCC = liv.reservation?.source_channel === 'click_collect';
      if (expectedType === 'livraison' && !estCC) {
        try {
          await sendScenarioEmail(supabase, { reservationId: liv.reservation_id, scenario: 'post_installation' });
        } catch (e) {
          console.error('[Email post_installation]', e.message);
        }
      }

      if (expectedType === 'recuperation') {
        await supabase.from('reservations').update({ statut: 'terminee' }).eq('id', liv.reservation_id).eq('statut', 'confirmee');
        if (!estCC) {
          try {
            await sendScenarioEmail(supabase, { reservationId: liv.reservation_id, scenario: 'fin_location' });
          } catch (e) {
            console.error('[Email fin_location]', e.message);
          }
        }
      }

      return res.status(200).json({ ok: true, statut: 'fait', montant_du_cents: montantDu });
    }

    // Mission "autre" (hors réservation, ex. récupérer du matériel livré et le
    // ramener au box) : pas de photo/vidange à valider, pas de barème — le
    // tarif a déjà été fixé par l'admin à la création, on ne le touche pas.
    if (action === 'autre_ok') {
      if (liv.type !== 'autre' || !EN_COURS_STATUTS.includes(liv.statut)) return res.status(409).json({ error: 'Étape non disponible' });
      const dateErr = missionStartDateError(liv);
      if (dateErr) return res.status(409).json({ error: dateErr });

      const { data: autreClaimed, error: autreUpdErr } = await supabase.from('livraisons').update({
        statut: 'fait', fait_at: new Date().toISOString(),
      }).eq('id', liv.id).in('statut', EN_COURS_STATUTS).select('id');
      if (autreUpdErr) throw autreUpdErr;
      if (!autreClaimed || !autreClaimed.length) return res.status(409).json({ error: 'Mission déjà validée' });
      await closeMissionIncident(supabase, liv);

      return res.status(200).json({ ok: true, statut: 'fait', montant_du_cents: liv.montant_du_cents });
    }

    if (action === 'changement_ok') {
      if (liv.type !== 'changement' || !EN_COURS_STATUTS.includes(liv.statut)) return res.status(409).json({ error: 'Étape non disponible' });
      const dateErr = missionStartDateError(liv);
      if (dateErr) return res.status(409).json({ error: dateErr });
      if (!liv.vidange_confirmee) return res.status(400).json({ error: 'Vidange de l\'ancien appareil requise avant de valider' });
      const checklistItems = await getActiveChecklistItems(supabase, 'changement');
      const checklistCheck = validateChecklistReponses(checklistItems, body.checklist_reponses);
      if (checklistCheck.error) return res.status(400).json({ error: checklistCheck.error });

      let montantDu = liv.montant_du_cents;
      if (!liv.montant_manuel) {
        const tarifs = await getBaremeForCity(supabase, liv.reservation?.city_id);
        montantDu = computeBareme('changement', null, tarifs, liv.reservation?.hors_zone);
      }

      // Même garde-fou que livraison_ok/retour_ok plus haut (double-tap sur
      // le bouton) : condition + vérification du nombre de lignes modifiées
      // avant de synchroniser le parc matériel.
      const { data: changementClaimed, error: changementUpdErr } = await supabase.from('livraisons').update({
        statut: 'fait', fait_at: new Date().toISOString(), montant_du_cents: montantDu,
      }).eq('id', liv.id).in('statut', EN_COURS_STATUTS).select('id');
      if (changementUpdErr) throw changementUpdErr;
      if (!changementClaimed || !changementClaimed.length) return res.status(409).json({ error: 'Étape déjà validée (double envoi ?)' });
      await closeMissionIncident(supabase, liv);
      // Panne, remplacement URGENT (plus d'appareil au point, voir
      // _lib/panne.js) : le client est prévenu qu'un appareil l'attend au point.
      // (missions de panne au point : adresse_libre = « nom — adresse » du point)
      if (liv.adresse_libre && String(liv.creneau || '').startsWith('URGENT') && liv.reservation?.tel) {
        const l = liv.reservation.lang;
        const nom = String(liv.adresse_libre).split(' — ')[0];
        const content = l === 'en' ? `Loc'Air: a replacement air conditioner is waiting for you at ${nom}. Scan the QR code at the counter and enter your order number ${liv.reservation.ref || ''}.`
          : l === 'es' ? `Loc'Air: un aire acondicionado de sustitución te espera en ${nom}. Escanea el código QR del mostrador y escribe tu número de pedido ${liv.reservation.ref || ''}.`
          : `Loc'Air : un climatiseur de remplacement vous attend au point ${nom}. Scannez le QR code du comptoir et tapez votre numéro de commande ${liv.reservation.ref || ''}.`;
        await sendBrevoSms({ to: liv.reservation.tel, content }).catch((e) => console.error('[changement_ok sms cc]', e.message));
      }
      await setAppareilsStatutForReservation(supabase, liv.reservation_id, 'loue', {
        typeEvenement: 'changement', livraisonId: liv.id, utilisateur: 'transporteur',
      }).catch(e => console.error('[changement_ok appareilSync]', e.message));

      return res.status(200).json({ ok: true, statut: 'fait', montant_du_cents: montantDu });
    }

    if (action === 'probleme') {
      if (['fait', 'annule'].includes(liv.statut)) {
        return res.status(409).json({ error: 'Mission terminée — impossible de signaler un problème' });
      }
      if (liv.statut === 'probleme') {
        return res.status(409).json({ error: 'Un problème est déjà signalé sur cette mission' });
      }
      const problemeType = PROBLEME_TYPES.includes(body.probleme_type) ? body.probleme_type : 'autre';
      const description  = (body.probleme_description || '').slice(0, 1000);

      if (EN_COURS_STATUTS.includes(liv.statut)) {
        const dateErr = missionStartDateError(liv);
        if (dateErr) return res.status(409).json({ error: dateErr });
      }

      // "Client absent" exige la preuve de passage (vidéo prise juste avant) —
      // sans quoi le SMS automatique pourrait partir sans rien qui le justifie.
      if (problemeType === 'client_absent' && !liv.photo_absence_path) {
        return res.status(400).json({ error: 'Vidéo de passage requise avant de signaler un client absent' });
      }

      // Condition + vérification du nombre de lignes modifiées (même
      // principe que livraison_ok/retour_ok/changement_ok) : un double-tap
      // sur "Signaler un problème" lisait tous les deux liv.statut avant
      // qu'aucun n'écrive, et créait deux incidents pour le même signalement.
      const { data: problemeClaimed, error: problemeErr } = await supabase.from('livraisons').update({
        statut:               'probleme',
        probleme_type:        problemeType,
        probleme_description: description,
        probleme_at:          new Date().toISOString(),
      }).eq('id', liv.id).not('statut', 'in', '(fait,annule,probleme)').select('id');
      if (problemeErr) throw problemeErr;
      if (!problemeClaimed || !problemeClaimed.length) {
        return res.status(409).json({ error: 'Un problème est déjà signalé sur cette mission' });
      }

      // Une mission normale a toujours une réservation d'origine — sa city_id
      // est la source de vérité, jamais une ville devinée (voir
      // charge-retard.js). Une mission "autre" (hors réservation) porte sa
      // ville directement sur la ligne livraisons.
      let incidentCityId = liv.city_id || null;
      if (liv.reservation_id) {
        const { data: resaCity } = await supabase
          .from('reservations').select('city_id').eq('id', liv.reservation_id).maybeSingle();
        incidentCityId = resaCity?.city_id || null;
      }
      const { data: incident } = await supabase.from('incidents').insert({
        city_id:         incidentCityId,
        reservation_id:  liv.reservation_id,
        transporteur_id: transporteurId,
        livraison_id:    liv.id,
        type:            problemeType,
        description:     `[${liv.type}] ${description || problemeType}`,
        statut:          'nouveau',
      }).select('id').single();
      // Lien précis mission -> incident, pour le refermer automatiquement
      // dès que CETTE mission se termine normalement (voir closeMissionIncident).
      if (incident) {
        await supabase.from('livraisons').update({ incident_id: incident.id }).eq('id', liv.id);
      }

      // "Matériel endommagé" ne changeait jusqu'ici jamais le statut de
      // l'appareil au stock — le climatiseur abîmé continuait d'apparaître
      // "disponible"/"loué" comme si de rien n'était, et pouvait être
      // reproposé à un prochain client (audit automatisations, 2026-08-02).
      // Bascule automatique en "maintenance" seulement si un SEUL appareil
      // est engagé sur cette réservation (aucune ambiguïté possible sans
      // lien précis incident -> appareil) ; sinon l'admin est prévenue de
      // vérifier elle-même laquelle des unités est concernée.
      let materielAmbigu = false;
      if (problemeType === 'materiel_endommage' && liv.reservation_id) {
        const { data: appareilsResa } = await supabase
          .from('reservation_appareils').select('appareil_id').eq('reservation_id', liv.reservation_id);
        if ((appareilsResa || []).length === 1) {
          const appareilId = appareilsResa[0].appareil_id;
          // Seul le statut passe en "maintenance" — la localisation reste
          // celle où l'appareil se trouve réellement (chez le client, dans
          // le véhicule...) tant qu'il n'a pas physiquement été récupéré.
          const { data: appareilAvant } = await supabase
            .from('appareils').select('localisation').eq('id', appareilId).maybeSingle();
          await recordMouvement(supabase, {
            appareilId, typeEvenement: 'autre', nouveauStatut: 'maintenance',
            nouvelleLocalisation: appareilAvant?.localisation || 'chez_client',
            livraisonId: liv.id, reservationId: liv.reservation_id, utilisateur: 'transporteur',
            commentaire: `Signalé endommagé par le transporteur${description ? ' : ' + description : ''}.`,
          });
        } else if ((appareilsResa || []).length > 1) {
          materielAmbigu = true;
        }
      }

      await pushToAdmin(supabase, {
        title: `🧯 ${PROBLEME_LABEL[problemeType] || 'Problème'} signalé`,
        body:  (description || 'Un livreur a signalé un problème sur une mission — ouvre l\'app pour voir le détail.')
          + (materielAmbigu ? ' Plusieurs appareils sur cette réservation — vérifie toi-même lequel est abîmé et passe-le en maintenance.' : ''),
        // Tag unique par mission — un tag fixe faisait disparaître le
        // signalement d'un livreur derrière celui d'un autre le même jour
        // (audit automatisations, 2026-08-02).
        tag:   `incident-${liv.id}`,
      });

      // Click & Collect : personne ne passe chez le client, donc jamais de
      // SMS « nous sommes passés, vous étiez absent ».
      if (problemeType === 'client_absent' && liv.reservation?.source_channel !== 'click_collect') {
        const { data: resa } = await supabase
          .from('reservations').select('prenom, tel, lang').eq('id', liv.reservation_id).maybeSingle();
        if (resa?.tel) {
          const lang = resa.lang || 'fr';
          let smsAbsentContent;
          if (lang === 'en') {
            const verbe = liv.type === 'livraison' ? 'deliver' : 'collect';
            smsAbsentContent = `Loc'Air - Our technician came to ${verbe} your AC, but no one answered. Please call us back at +33 6 63 79 87 56 to reschedule.`;
          } else if (lang === 'zh') {
            const verbe = liv.type === 'livraison' ? '配送' : '取回';
            smsAbsentContent = `Loc'Air - 技术员已前来为您${verbe}空调，但无人应答。请致电 +33 6 63 79 87 56 重新安排时间。`;
          } else if (lang === 'ru') {
            const verbe = liv.type === 'livraison' ? 'доставить' : 'забрать';
            smsAbsentContent = `Loc'Air - Наш мастер приезжал, чтобы ${verbe} ваш кондиционер, но никто не ответил. Пожалуйста, перезвоните нам по номеру +33 6 63 79 87 56, чтобы перенести встречу.`;
          } else {
            const verbe = liv.type === 'livraison' ? 'livrer' : 'récupérer';
            smsAbsentContent = `Loc'Air - Notre technicien s'est présenté pour ${verbe} votre climatiseur, mais personne n'a répondu. Merci de nous rappeler au 06 63 79 87 56 pour reprogrammer.`;
          }
          const smsAbsentResult = await sendBrevoSms({ to: resa.tel, content: smsAbsentContent });
          // Best-effort : trace pour l'historique de la fiche client admin.
          supabase.from('email_log').insert({
            reservation_id: liv.reservation_id, scenario: 'sms_client_absent', canal: 'sms',
            destinataire: resa.tel, modele: 'sms_client_absent',
            statut: smsAbsentResult.ok ? 'envoye' : 'erreur',
            erreur: smsAbsentResult.ok ? null : String(smsAbsentResult.error || '').slice(0, 500),
            contenu: smsAbsentContent,
          }).then(() => {}, () => {});
        }
      }

      return res.status(200).json({ ok: true, statut: 'probleme' });
    }

    if (action === 'fenetre_photo_url') {
      const { data: liv2 } = await supabase
        .from('livraisons')
        .select('reservation:reservations(fenetre_photo_path)')
        .eq('id', livraisonId).eq('transporteur_id', transporteurId).maybeSingle();
      if (!liv2?.reservation?.fenetre_photo_path) return res.status(404).json({ error: 'Photo introuvable' });
      const { data: urlData, error: urlErr } = await supabase.storage
        .from('missions').createSignedUrl(liv2.reservation.fenetre_photo_path, 3600);
      if (urlErr) throw urlErr;
      return res.status(200).json({ url: urlData.signedUrl });
    }

    return res.status(400).json({ error: 'Action inconnue' });
  } catch (err) {
    console.error('[Transporteur action]', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
};
