// Admin → onglet Notifications : les demandes reçues par le site
// (table demandes_site, remplie par api/_lib/demandes.js).
const { getSupabase } = require('./_lib/supabase');
const { checkAdminRole } = require('./_lib/auth');
const { roleHasAccess } = require('./_lib/permissions');

const STATUTS = ['nouveau', 'en_cours', 'gagne', 'perdu'];

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const supabase = getSupabase();
  const admin = await checkAdminRole(req, supabase);
  if (!admin.ok) return res.status(401).json({ error: 'Non autorisé' });
  if (!roleHasAccess(admin.role, 'commandes') && !roleHasAccess(admin.role, 'support')) {
    return res.status(403).json({ error: "Ton compte n'a pas accès aux demandes." });
  }
  const body = req.body || {};
  const action = body.action || 'list';
  try {
    if (action === 'list') {
      const cols = 'id, source, titre, nom, tel, email, details, statut, note, traite_par, created_at, updated_at';
      // Deux lectures : une demande ouverte ne disparaît jamais derrière 200 anciennes.
      const [ouvertes, finies] = await Promise.all([
        supabase.from('demandes_site').select(cols).in('statut', ['nouveau', 'en_cours']).order('created_at', { ascending: false }).limit(500),
        supabase.from('demandes_site').select(cols).in('statut', ['gagne', 'perdu']).order('updated_at', { ascending: false }).limit(100),
      ]);
      if (ouvertes.error) throw ouvertes.error;
      if (finies.error) throw finies.error;
      return res.status(200).json({ demandes: [...ouvertes.data, ...finies.data] });
    }
    if (action === 'update') {
      const id = parseInt(body.id, 10);
      if (!(id > 0)) return res.status(400).json({ error: 'Demande inconnue' });
      const maj = { updated_at: new Date().toISOString(), traite_par: admin.nom || 'Gérant' };
      if (body.statut !== undefined) {
        if (!STATUTS.includes(body.statut)) return res.status(400).json({ error: 'Statut invalide' });
        maj.statut = body.statut;
      }
      if (body.note !== undefined) maj.note = String(body.note || '').trim().slice(0, 1000) || null;
      const { data, error } = await supabase.from('demandes_site').update(maj).eq('id', id).select('id, statut, note, traite_par, updated_at').maybeSingle();
      if (error) throw error;
      if (!data) return res.status(404).json({ error: 'Demande introuvable' });
      return res.status(200).json({ ok: true, demande: data });
    }
    return res.status(400).json({ error: 'Action inconnue' });
  } catch (err) {
    console.error('[Admin demandes]', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
};
