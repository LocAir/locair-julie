const { getSupabase } = require('./_lib/supabase');
const { checkAdminToken } = require('./_lib/auth');
const { pushToAdmin, pushToTransporteur } = require('./_lib/push');

const TEST_TRANSPORTEUR_NOM = '🧪 Test (aperçu admin)';

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const supabase = getSupabase();
  if (!(await checkAdminToken(req, supabase))) return res.status(401).json({ error: 'Non autorisé' });

  const result = { admin: null, transporteur: null };

  // ── Push admin ─────────────────────────────────────────────────────────────
  const { data: adminSubs } = await supabase.from('admin_push_subscriptions').select('id', { count: 'exact', head: false });
  const adminCount = (adminSubs || []).length;
  if (adminCount === 0) {
    result.admin = { ok: false, reason: 'Aucun appareil admin abonné — active les notifications dans l\'admin d\'abord.' };
  } else {
    await pushToAdmin(supabase, {
      title: '✅ Test push admin',
      body: 'Les notifications push admin fonctionnent.',
      tag: 'test-push-admin',
    });
    result.admin = { ok: true, appareils: adminCount };
  }

  // ── Push transporteur test ─────────────────────────────────────────────────
  const { data: transp } = await supabase.from('transporteurs').select('id').ilike('nom', TEST_TRANSPORTEUR_NOM).maybeSingle();
  if (!transp) {
    result.transporteur = { ok: false, reason: 'Aucun transporteur test — crée-le dans l\'onglet Équipe.' };
  } else {
    const { data: transpSubs } = await supabase.from('push_subscriptions').select('id').eq('transporteur_id', transp.id);
    const transpCount = (transpSubs || []).length;
    if (transpCount === 0) {
      result.transporteur = { ok: false, reason: 'Transporteur test existe mais n\'a aucun appareil abonné — connecte-toi sur /transporteur et accepte les notifications.' };
    } else {
      await pushToTransporteur(supabase, transp.id, {
        title: '✅ Test push transporteur',
        body: 'Les notifications push transporteur fonctionnent.',
        tag: 'test-push-transporteur',
        url: '/transporteur/',
      });
      result.transporteur = { ok: true, appareils: transpCount };
    }
  }

  return res.json(result);
};
