const { getSupabase } = require('./_lib/supabase');
const { checkAdminToken } = require('./_lib/auth');
const { confirmReservation, sendConfirmationCommunications } = require('./_lib/reservations');
const { addDays, todayParis } = require('./_lib/dates');

// Préfixe reconnaissable pour repérer et nettoyer facilement les réservations test.
const TEST_SOURCE = 'admin_test';

function genTestRef() {
  const d = new Date();
  const yy = String(d.getFullYear()).slice(-2);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `TST-${yy}${mm}${dd}-${Math.floor(1000 + Math.random() * 9000)}`;
}

module.exports = async (req, res) => {
  if (!['POST', 'DELETE'].includes(req.method)) return res.status(405).json({ error: 'Method not allowed' });

  const supabase = getSupabase();
  if (!(await checkAdminToken(req, supabase))) return res.status(401).json({ error: 'Non autorisé' });

  const body = req.body || {};

  // ── DELETE : supprime toutes les réservations de test ──────────────────────
  if (req.method === 'DELETE') {
    const { data: resas } = await supabase.from('reservations').select('id').eq('source', TEST_SOURCE);
    if (!resas || !resas.length) return res.json({ deleted: 0 });

    const ids = resas.map(r => r.id);

    // Libère les appareils avant la suppression en cascade
    const { data: ras } = await supabase.from('reservation_appareils').select('appareil_id').in('reservation_id', ids);
    if (ras && ras.length) {
      await supabase.from('appareils')
        .update({ statut: 'disponible' })
        .in('id', ras.map(r => r.appareil_id));
    }

    // Annule les livraisons
    await supabase.from('livraisons').update({ statut: 'annule' }).in('reservation_id', ids);

    // Supprime les réservations (cascade : reservation_appareils, email_log, etc.)
    const { error } = await supabase.from('reservations').delete().in('id', ids);
    if (error) return res.status(500).json({ error: error.message });

    return res.json({ deleted: ids.length });
  }

  // ── POST : crée une réservation test ───────────────────────────────────────
  const { email, tel, prenom, nom, duree, quantite, avec_transporteur } = body;

  if (!email) return res.status(400).json({ error: 'Email requis' });

  // Récupère la première ville active
  const { data: cities } = await supabase.from('cities').select('id, nom').eq('active', true).order('id').limit(1);
  const city = cities && cities[0];
  if (!city) return res.status(500).json({ error: 'Aucune ville active en base' });

  const dateDebut = addDays(todayParis(), 1); // demain
  const jours     = Math.min(90, Math.max(1, parseInt(duree) || 7));
  const qty       = Math.min(5, Math.max(1, parseInt(quantite) || 1));
  const dateFin   = addDays(dateDebut, jours);
  const ref       = genTestRef();

  const prenomTest = (prenom || '').trim() || 'Test';
  const nomTest    = (nom    || '').trim() || 'Admin';

  const { data: inserted, error: insErr } = await supabase.from('reservations').insert({
    city_id:          city.id,
    ref,
    prenom:           prenomTest,
    nom:              nomTest,
    email:            email.trim().toLowerCase(),
    tel:              (tel || '0600000000').replace(/\s/g, ''),
    adresse:          '12 rue de Test, 06000 Nice',
    etage:            '2',
    ascenseur:        'oui',
    fenetre:          'VMC ou fenêtre',
    installation:     'Autonome',
    creneau:          '14h – 18h',
    date_debut:       dateDebut,
    date_fin:         dateFin,
    quantite:         qty,
    prix_total_cents: 0, // pas de paiement Stripe, c'est un test
    statut:           'en_attente',
    type_client:      'particulier',
    source:           TEST_SOURCE,
    source_channel:   avec_transporteur ? null : 'test_sans_transport',
    cgv_accepted_at:  new Date().toISOString(),
    mkt_consent:      false,
  }).select('*').single();

  if (insErr) return res.status(500).json({ error: insErr.message });

  // Confirme la réservation : assigne appareils + crée missions livraison/récup
  // Si avec_transporteur=false, on passe source_channel=click_collect pour
  // éviter d'assigner des appareils et créer des livraisons.
  let resa = inserted;
  if (!avec_transporteur) {
    // Marque directement comme confirmée sans créer de livraisons
    await supabase.from('reservations').update({ statut: 'confirmee' }).eq('id', resa.id);
    resa = { ...resa, statut: 'confirmee', source_channel: 'click_collect' };
  } else {
    // Flux complet : appareils + transporteur + notifications
    try {
      resa = { ...resa, source_channel: null };
      resa = await confirmReservation(supabase, resa);
    } catch (e) {
      console.error('[Test resa confirmReservation]', e.message);
      // La réservation existe déjà — on continue avec les emails
    }
  }

  // Envoie les emails/SMS de confirmation au destinataire de test
  try {
    await sendConfirmationCommunications(supabase, { ...resa, email: email.trim().toLowerCase() });
  } catch (e) {
    console.error('[Test resa sendConfirmation]', e.message);
  }

  return res.json({
    ok:        true,
    ref,
    id:        inserted.id,
    city:      city.nom,
    dateDebut,
    dateFin,
    quantite:  qty,
    duree:     jours,
    email:     email.trim().toLowerCase(),
    statut:    resa ? resa.statut : 'confirmee',
  });
};
