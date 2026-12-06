const crypto = require('crypto');
const { getSupabase } = require('./_lib/supabase');
const { resolveAdminCity, listCities } = require('./_lib/city');
const { checkAdminRole } = require('./_lib/auth');
const { roleHasAccess } = require('./_lib/permissions');
const { hashPin } = require('./_lib/pinHash');
const { sendBrevoEmail } = require('./_lib/brevo');
const { tplBienvenueTransporteur } = require('./_lib/emailTemplates');
const { getSignature, withSignature } = require('./_lib/emailEngine');

// Remplace entièrement les zones d'intervention et/ou les disponibilités
// d'un transporteur (delete + insert) — plus simple et plus sûr qu'un diff
// fin vu le faible volume de lignes concernées (quelques zones, quelques
// jours). `villes`/`disponibilites` restent inchangées si non fournies
// (undefined), pour ne pas écraser l'existant sur un update partiel.
async function replaceVilles(supabase, transporteurId, villes) {
  if (villes === undefined) return;
  await supabase.from('transporteur_villes').delete().eq('transporteur_id', transporteurId);
  const ids = [...new Set((villes || []).map(v => parseInt(v)).filter(Boolean))];
  if (ids.length) {
    await supabase.from('transporteur_villes')
      .insert(ids.map(city_id => ({ transporteur_id: transporteurId, city_id })));
  }
}
async function replaceDisponibilites(supabase, transporteurId, disponibilites) {
  if (disponibilites === undefined) return;
  await supabase.from('transporteur_disponibilites').delete().eq('transporteur_id', transporteurId);
  const rows = (disponibilites || [])
    .filter(d => d && Number.isInteger(d.jour) && d.jour >= 0 && d.jour <= 6 && ['matin', 'apres_midi', 'journee'].includes(d.moment))
    .map(d => ({ transporteur_id: transporteurId, jour: d.jour, moment: d.moment }));
  if (rows.length) {
    await supabase.from('transporteur_disponibilites').insert(rows);
  }
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const supabase = getSupabase();
  const admin = await checkAdminRole(req, supabase);
  if (!admin.ok) return res.status(401).json({ error: 'Non autorisé' });
  // Gère les comptes transporteurs (code personnel, taux de rémunération) —
  // même rubrique 'transporteurs' que admin-transporteur-stats.js (Module 7,
  // Partie 31), réservée à l'administrateur et à la comptabilité. Ce contrôle
  // manquait jusqu'ici (seul checkAdminToken était vérifié) : n'importe quel
  // compte équipe, y compris support_client, pouvait créer/supprimer des
  // transporteurs, réinitialiser leur code personnel et changer leur taux de
  // rémunération.
  if (!roleHasAccess(admin.role, 'transporteurs')) return res.status(403).json({ error: "Ton compte n'a pas accès aux transporteurs." });

  const body   = req.body || {};
  const action = body.action || 'list';

  try {
    const city = await resolveAdminCity(supabase, body);
    if (!city) return res.status(404).json({ error: 'Aucune ville configurée' });
    // Voir admin-clients.js : city_id:'all' ne doit pas retomber sur une
    // seule ville pour la liste/lecture — cityIds couvre alors toutes les
    // villes actives, sinon l'équipe des autres villes disparaît de l'écran
    // "Équipe" sans que rien ne le signale.
    const cityIds = body.city_id === 'all' ? (await listCities(supabase)).map(c => c.id) : [city.id];

    if (action === 'list') {
      const { data, error } = await supabase.from('transporteurs').select('*').in('city_id', cityIds).order('nom');
      if (error) throw error;
      const transporteurs = data || [];
      const ids = transporteurs.map(t => t.id);

      // Zones d'intervention + disponibilités — chargées à part et recollées
      // ici plutôt que via un join imbriqué, pour rester lisible côté client.
      // push_subscriptions : sert uniquement à afficher si un transporteur a
      // un abonnement notifications enregistré — ne garantit pas que
      // l'autorisation est toujours valide côté téléphone (seul un envoi
      // réel raté le révèlerait, voir pushToTransporteur dans _lib/push.js).
      const [{ data: villesRows }, { data: dispoRows }, { data: pushRows }] = ids.length
        ? await Promise.all([
            supabase.from('transporteur_villes').select('transporteur_id, city_id').in('transporteur_id', ids),
            supabase.from('transporteur_disponibilites').select('transporteur_id, jour, moment').in('transporteur_id', ids),
            supabase.from('push_subscriptions').select('transporteur_id').in('transporteur_id', ids),
          ])
        : [{ data: [] }, { data: [] }, { data: [] }];

      const villesByT = {}; (villesRows || []).forEach(v => (villesByT[v.transporteur_id] = villesByT[v.transporteur_id] || []).push(v.city_id));
      const dispoByT   = {}; (dispoRows   || []).forEach(d => (dispoByT[d.transporteur_id]  = dispoByT[d.transporteur_id]  || []).push({ jour: d.jour, moment: d.moment }));
      const pushSet    = new Set((pushRows || []).map(p => p.transporteur_id));

      return res.status(200).json({
        transporteurs: transporteurs.map(t => {
          const { pin: _pin, ...safeT } = t;
          return {
            ...safeT,
            villes:              villesByT[t.id] || [],
            disponibilites:      dispoByT[t.id]  || [],
            notifications_actives: pushSet.has(t.id),
          };
        }),
      });
    }

    if (action === 'create') {
      const nom = (body.nom || '').trim();
      if (!nom) return res.status(400).json({ error: 'Nom requis' });

      // Zones d'intervention par défaut : la ville actuellement sélectionnée
      // dans l'admin, sauf sélection explicite d'une ou plusieurs zones.
      const villes = Array.isArray(body.villes) && body.villes.length ? body.villes : [city.id];

      // Code personnel à 6 chiffres — généré automatiquement si non fourni.
      let pin = (body.pin || '').trim();
      for (let attempt = 0; attempt < 5; attempt++) {
        const candidate = pin || String(crypto.randomInt(100000, 1000000));
        const typesAutorises = Array.isArray(body.types_autorises) ? body.types_autorises : [];
        const { data: created, error } = await supabase.from('transporteurs').insert({
          city_id:                 city.id,
          nom,
          telephone:               (body.telephone || '').trim() || null,
          email:                   (body.email || '').trim().toLowerCase() || null,
          pin:                     hashPin(candidate),
          pin_hashed:              true,
          taux_livraison_cents:    Math.max(0, parseInt(body.taux_livraison_cents)    || 0),
          taux_recuperation_cents: Math.max(0, parseInt(body.taux_recuperation_cents) || 0),
          types_autorises:         typesAutorises,
        }).select('id').single();
        if (!error) {
          await replaceVilles(supabase, created.id, villes);
          await replaceDisponibilites(supabase, created.id, body.disponibilites);
          const email = (body.email || '').trim().toLowerCase();
          if (email) {
            // E-mail de bienvenue (06/12/2026) — une erreur d'envoi ne doit
            // jamais faire échouer la création de la fiche : le code reste de
            // toute façon affiché/transmis par l'admin.
            try {
              const sig  = await getSignature(supabase);
              const html = withSignature(tplBienvenueTransporteur({ nom, pin: candidate }), sig);
              const result = await sendBrevoEmail({ to: email, subject: "Bienvenue chez Loc'Air 👋", html, senderName: sig.nom_expediteur });
              await supabase.from('email_log').insert({
                reservation_id: null, scenario: 'email_bienvenue_transporteur', canal: 'email',
                destinataire: email, modele: 'email_bienvenue_transporteur',
                statut: result.ok ? 'envoye' : 'erreur',
                erreur: result.ok ? null : String(result.error || '').slice(0, 500),
                contenu: html,
              });
            } catch (e) { console.error('[Email bienvenue transporteur]', e); }
          }
          return res.status(200).json({ ok: true, pin: candidate });
        }
        if (pin || error.code !== '23505') throw error; // pin fourni par l'admin ou autre erreur : ne pas boucler
      }
      return res.status(500).json({ error: 'Impossible de générer un code unique, réessaie' });
    }

    if (action === 'update') {
      const id = parseInt(body.id);
      if (!id) return res.status(400).json({ error: 'id manquant' });
      const patch = {};
      if (body.nom != null)       patch.nom       = body.nom.trim();
      if (body.telephone != null) patch.telephone = body.telephone.trim() || null;
      if (body.email != null)     patch.email     = body.email.trim().toLowerCase() || null;
      if (body.notes != null)     patch.notes     = body.notes.trim().slice(0, 2000) || null;
      // SIRET/adresse de facturation (Module facture hebdomadaire, 2026-08-17)
      // — facultatifs, utilisés uniquement pour l'en-tête de la facture PDF
      // que le transporteur envoie à Loc'Air (voir _lib/transporteurFacture.js).
      if (body.siret != null)                patch.siret                = body.siret.trim() || null;
      if (body.adresse_facturation != null)  patch.adresse_facturation  = body.adresse_facturation.trim() || null;
      if (body.actif != null)     patch.actif     = Boolean(body.actif);
      if (body.en_pause != null)  patch.en_pause  = Boolean(body.en_pause);
      if (body.pin != null && body.pin.trim())  { patch.pin = hashPin(body.pin.trim()); patch.pin_hashed = true; }
      if (body.taux_livraison_cents != null)    patch.taux_livraison_cents    = Math.max(0, parseInt(body.taux_livraison_cents)    || 0);
      if (body.taux_recuperation_cents != null) patch.taux_recuperation_cents = Math.max(0, parseInt(body.taux_recuperation_cents) || 0);
      if (body.types_autorises !== undefined)   patch.types_autorises = Array.isArray(body.types_autorises) ? body.types_autorises : [];
      const hasFieldPatch = Object.keys(patch).length > 0;
      const hasVillesPatch = body.villes !== undefined || body.disponibilites !== undefined;
      if (!hasFieldPatch && !hasVillesPatch) return res.status(400).json({ error: 'Rien à modifier' });

      // Vérifie l'appartenance à la ville AVANT toute écriture. Avant ce
      // correctif, cette vérification n'existait que dans la branche "aucun
      // champ direct modifié" : dès qu'un champ direct (nom, actif, taux...)
      // était envoyé EN MÊME TEMPS que villes/disponibilites, le patch de
      // champs était bien filtré par ville (donc silencieusement sans effet
      // sur un transporteur d'une autre ville), mais replaceVilles/
      // replaceDisponibilites ci-dessous s'exécutaient quand même sans
      // aucune vérification de ville — un admin connecté sur la ville A
      // pouvait donc écraser les zones/disponibilités d'un transporteur de
      // la ville B.
      const { data: owned } = await supabase.from('transporteurs').select('id').eq('id', id).in('city_id', cityIds).maybeSingle();
      if (!owned) return res.status(404).json({ error: 'Transporteur introuvable' });

      if (hasFieldPatch) {
        const { error } = await supabase.from('transporteurs').update(patch).eq('id', id).in('city_id', cityIds);
        if (error) {
          if (error.code === '23505') return res.status(409).json({ error: 'Ce code est déjà utilisé par un autre transporteur, réessaie' });
          throw error;
        }
      }
      // Changer le code déconnecte aussi tout accès biométrique déjà enregistré
      // (même logique que pour les jetons de session) — le transporteur devra le
      // réactiver avec son nouveau code.
      if (patch.pin) {
        await supabase.from('webauthn_credentials').delete().eq('transporteur_id', id);
      }
      await replaceVilles(supabase, id, body.villes);
      await replaceDisponibilites(supabase, id, body.disponibilites);
      return res.status(200).json({ ok: true });
    }

    if (action === 'delete') {
      const id = parseInt(body.id);
      if (!id) return res.status(400).json({ error: 'id manquant' });
      const { data: owned } = await supabase.from('transporteurs').select('id').eq('id', id).in('city_id', cityIds).maybeSingle();
      if (!owned) return res.status(404).json({ error: 'Transporteur introuvable' });

      const { error } = await supabase.from('transporteurs').delete().eq('id', id);
      if (error) {
        // Contrainte de clé étrangère (missions/virements liés) : un transporteur
        // avec un historique réel ne doit jamais disparaître silencieusement
        // (perte de traçabilité des paiements) — on le désactive à la place.
        if (error.code === '23503') {
          await supabase.from('transporteurs').update({ actif: false }).eq('id', id);
          return res.status(200).json({ ok: true, deactivated: true, error: 'Ce transporteur a des missions ou virements liés — il a été désactivé plutôt que supprimé, pour garder l\'historique.' });
        }
        throw error;
      }
      return res.status(200).json({ ok: true });
    }

    // Lien signé pour consulter le Kbis ou l'attestation de vigilance déposés
    // par le transporteur (06/12/2026) — même mécanique que admin-documents.js
    // pour les autres pièces jointes privées (bucket "missions", jamais de
    // lien public, URL valable 1h).
    if (action === 'document_url') {
      const id = parseInt(body.id);
      const column = { kbis: 'kbis_path', attestation_vigilance: 'attestation_vigilance_path' }[body.type];
      if (!id || !column) return res.status(400).json({ error: 'Paramètres invalides' });
      const { data: t } = await supabase.from('transporteurs').select(column).eq('id', id).in('city_id', cityIds).maybeSingle();
      const path = t && t[column];
      if (!path) return res.status(404).json({ error: 'Document non fourni' });
      const { data, error } = await supabase.storage.from('missions').createSignedUrl(path, 3600);
      if (error) throw error;
      return res.status(200).json({ ok: true, url: data.signedUrl });
    }

    return res.status(400).json({ error: 'Action inconnue' });
  } catch (err) {
    console.error('[Admin transporteurs]', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
};
