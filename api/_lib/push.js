const webpush = require('web-push');

let configured = false;
function ensureConfigured() {
  if (configured) return true;
  if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) return false;
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT || 'mailto:contact@locair.fr',
    process.env.VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY
  );
  configured = true;
  return true;
}

// Envoie une notification push à toutes les sessions connues d'un transporteur
// (plusieurs appareils/onglets possibles). Ne fait jamais échouer l'appelant :
// une notification manquée ne doit jamais bloquer une action métier (assignation,
// annulation...). Purge automatiquement les abonnements révoqués/expirés (404/410).
async function pushToTransporteur(supabase, transporteurId, { title, body, tag, url }) {
  if (!ensureConfigured() || !transporteurId) return;
  try {
    const { data: subs } = await supabase
      .from('push_subscriptions').select('id, endpoint, p256dh, auth').eq('transporteur_id', transporteurId);
    if (!subs || !subs.length) return;

    const payload = JSON.stringify({ title, body, tag, url: url || '/transporteur/' });
    await Promise.all(subs.map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload);
      } catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) {
          await supabase.from('push_subscriptions').delete().eq('id', s.id);
        } else {
          console.error('[Push]', e.message);
        }
      }
    }));
  } catch (e) {
    console.error('[Push]', e.message);
  }
}

// Envoie une notification push à tous les appareils/onglets abonnés de
// l'espace admin (un seul compte partagé — pas de propriétaire à filtrer,
// contrairement à pushToTransporteur). Même contrat : ne fait jamais échouer
// l'appelant, purge les abonnements révoqués/expirés.
async function pushToAdmin(supabase, { title, body, tag, url }) {
  if (!ensureConfigured()) return;
  try {
    const { data: subs } = await supabase
      .from('admin_push_subscriptions').select('id, endpoint, p256dh, auth');
    if (!subs || !subs.length) return;

    const payload = JSON.stringify({ title, body, tag, url: url || '/admin/' });
    await Promise.all(subs.map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload);
      } catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) {
          await supabase.from('admin_push_subscriptions').delete().eq('id', s.id);
        } else {
          console.error('[Push admin]', e.message);
        }
      }
    }));
  } catch (e) {
    console.error('[Push admin]', e.message);
  }
}

module.exports = { pushToTransporteur, pushToAdmin };
