// Lancé toutes les heures par Vercel cron.
// Envoie un SMS aux personnes qui ont commencé une réservation
// il y a entre 1h et 20h sans payer.

const crypto = require('crypto');
const { getSupabase } = require('./_lib/supabase');
const { sendBrevoSms } = require('./_lib/brevo');

function verifyCronAuth(req) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const provided = req.headers['authorization'] || '';
  const expected = `Bearer ${secret}`;
  if (provided.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
}

module.exports = async (req, res) => {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  if (!verifyCronAuth(req)) return res.status(401).json({ error: 'Non autorisé' });

  const supabase = getSupabase();
  const now = new Date();
  const oneHourAgo    = new Date(now - 60 * 60 * 1000).toISOString();
  const twentyHrsAgo  = new Date(now - 20 * 60 * 60 * 1000).toISOString();

  const { data: paniers, error } = await supabase
    .from('paniers_abandonnes')
    .select('*')
    .eq('converti', false)
    .is('sms_envoye_at', null)
    .lte('created_at', oneHourAgo)
    .gte('created_at', twentyHrsAgo)
    .limit(50);

  if (error) {
    console.error('[cron-panier-abandonne]', error.message);
    return res.status(500).json({ error: error.message });
  }

  let sent = 0;
  let errors = 0;

  for (const p of paniers || []) {
    const prenom = p.prenom ? ` ${p.prenom}` : '';
    const content = `Bonjour${prenom} ! Votre climatiseur est encore disponible. On vous le garde ? → locair.fr/reserver`;

    const r = await sendBrevoSms({ to: p.telephone, content });
    if (r.ok) {
      await supabase.from('paniers_abandonnes')
        .update({ sms_envoye_at: new Date().toISOString() })
        .eq('id', p.id);
      sent++;
    } else {
      console.error('[cron-panier-abandonne] SMS échoué', p.id, r.error);
      errors++;
    }
  }

  console.log(`[cron-panier-abandonne] ${sent} SMS envoyés, ${errors} erreurs, ${(paniers || []).length} paniers traités`);
  return res.status(200).json({ ok: true, sent, errors, total: (paniers || []).length });
};
