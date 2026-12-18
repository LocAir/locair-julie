// POST  → enregistre l'intention de paiement (fire-and-forget côté client)
// PATCH → marque comme converti quand le paiement aboutit

const { getSupabase } = require('./_lib/supabase');

module.exports = async (req, res) => {
  const supabase = getSupabase();

  // POST : sauvegarder ou mettre à jour l'intention
  if (req.method === 'POST') {
    const { telephone, prenom, type = 'livraison', code_postal, date_debut, duree, nb_appareils } = req.body || {};
    if (!telephone) return res.status(400).json({ error: 'telephone requis' });

    // Si un panier non converti existe pour ce numéro dans les 2 dernières heures, on le met à jour
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    const { data: existing } = await supabase
      .from('paniers_abandonnes')
      .select('id')
      .eq('telephone', telephone)
      .eq('type', type)
      .eq('converti', false)
      .gte('created_at', twoHoursAgo)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existing) {
      await supabase.from('paniers_abandonnes')
        .update({ date_debut: date_debut || null, duree: duree || null, nb_appareils: nb_appareils || 1, prenom: prenom || null, code_postal: code_postal || null })
        .eq('id', existing.id);
    } else {
      await supabase.from('paniers_abandonnes')
        .insert({ telephone, prenom: prenom || null, type, code_postal: code_postal || null, date_debut: date_debut || null, duree: duree || null, nb_appareils: nb_appareils || 1 });
    }

    return res.status(200).json({ ok: true });
  }

  // PATCH : marquer comme converti (paiement réussi)
  if (req.method === 'PATCH') {
    const { telephone } = req.body || {};
    if (!telephone) return res.status(400).json({ error: 'telephone requis' });

    await supabase.from('paniers_abandonnes')
      .update({ converti: true, converti_at: new Date().toISOString() })
      .eq('telephone', telephone)
      .eq('converti', false);

    return res.status(200).json({ ok: true });
  }

  return res.status(405).json({ error: 'Méthode non autorisée' });
};
