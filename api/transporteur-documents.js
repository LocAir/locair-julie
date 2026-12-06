// Kbis + attestation de vigilance (06/12/2026, demandé par Aly) — déposés par
// le transporteur à sa première connexion, requis avant d'accéder au reste de
// l'appli (voir le blocage "documents-screen" dans transporteur/index.html).
// Même mécanique que les preuves de mission (transporteur-action.js,
// demander_upload/confirmer_media) : URL d'envoi signée vers le bucket PRIVÉ
// « missions », sous transporteur-docs/<id>/, jamais de lien public.
const { getSupabase } = require('./_lib/supabase');
const { verifyTransporteurToken } = require('./_lib/auth');
const { EXT_BY_TYPE } = require('./_lib/media');

const COLUMN = { kbis: 'kbis_path', attestation_vigilance: 'attestation_vigilance_path' };

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const supabase = getSupabase();
  const transporteurId = await verifyTransporteurToken(req, supabase);
  if (!transporteurId) return res.status(401).json({ error: 'Session invalide' });

  const body   = req.body || {};
  const action = body.action;

  try {
    if (action === 'demander_upload') {
      const column = COLUMN[body.type];
      if (!column) return res.status(400).json({ error: 'Type de document invalide' });
      const ext = EXT_BY_TYPE[body.content_type || ''] || 'jpg';
      const path = `transporteur-docs/${transporteurId}/${body.type}-${Date.now()}.${ext}`;
      const { data, error } = await supabase.storage.from('missions').createSignedUploadUrl(path, { upsert: true });
      if (error) throw error;
      return res.status(200).json({ ok: true, path: data.path, signedUrl: data.signedUrl });
    }

    if (action === 'confirmer') {
      const column = COLUMN[body.type];
      const path = (body.path || '').trim();
      if (!column) return res.status(400).json({ error: 'Type de document invalide' });
      if (!path || path.includes('..') || !path.startsWith(`transporteur-docs/${transporteurId}/`)) {
        return res.status(400).json({ error: 'Fichier invalide' });
      }
      await supabase.from('transporteurs').update({ [column]: path }).eq('id', transporteurId);
      const { data: t } = await supabase.from('transporteurs')
        .select('kbis_path, attestation_vigilance_path, documents_fournis_at').eq('id', transporteurId).maybeSingle();
      const complet = Boolean(t?.kbis_path && t?.attestation_vigilance_path);
      if (complet && !t.documents_fournis_at) {
        await supabase.from('transporteurs').update({ documents_fournis_at: new Date().toISOString() }).eq('id', transporteurId);
      }
      return res.status(200).json({ ok: true, documents_ok: complet });
    }

    return res.status(400).json({ error: 'Action inconnue' });
  } catch (err) {
    console.error('[transporteur-documents]', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
};
