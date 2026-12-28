// Page /location-deshumidificateur : demande d'assèchement après un dégât
// des eaux. Rien n'est payé en ligne : Loc'Air reçoit un email + une
// notification, rappelle le client et fixe la livraison.
// Prix : CLAUDE.md « Location de déshumidificateur ».
const { getSupabase } = require('./_lib/supabase');
const { sendBrevoEmail, sendBrevoSms } = require('./_lib/brevo');
const { pushToAdmin } = require('./_lib/push');
const { enregistrerDemande, notifierDemande } = require('./_lib/demandes');
const { getClientIp, isRateLimited, recordFailedAttempt } = require('./_lib/ratelimit');

const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const clip = (s, n) => (typeof s === 'string' ? s : '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, n);

const CAUSES = ['Fuite ou dégât des eaux', 'Inondation ou cave humide', 'Chantier ou travaux'];
const SURFACES = ['Une pièce', '2 ou 3 pièces', 'Tout le logement', 'Cave ou local pro'];
const ligne = (k, v) => `<tr><td style="padding:6px 12px 6px 0;color:#4B5873;vertical-align:top">${k}</td><td><b>${v}</b></td></tr>`;

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ ok: false });
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  if (b.site_web) return res.json({ ok: true }); // piège anti-robots
  const prenom = clip(b.prenom, 80);
  const tel = clip(b.tel, 30);
  if (!prenom) return res.status(400).json({ ok: false, error: 'Indiquez votre prénom.' });
  if (tel.replace(/\D/g, '').length < 9) return res.status(400).json({ ok: false, error: 'Vérifiez votre téléphone.' });
  const cause = CAUSES.includes(b.cause) ? b.cause : '—';
  const surface = SURFACES.includes(b.surface) ? b.surface : '—';
  const ville = clip(b.ville, 80) || '—';
  const message = clip(b.message, 1000);
  const pro = b.pro === true;
  const estimation = clip(b.estimation, 120); // prix vu dans le calculateur de la page
  // D'où vient la demande : pub Google (gclid / utm) ou autre site.
  const src = b.source && typeof b.source === 'object' ? b.source : {};
  const pub = !!clip(src.gclid, 200) || /google|ads|cpc/i.test(clip(src.utm_source, 40));
  const origine = pub
    ? `Google Ads${clip(src.utm_campaign, 80) ? ` · ${clip(src.utm_campaign, 80)}` : ''}${clip(src.utm_term, 80) ? ` · mot-clé « ${clip(src.utm_term, 80)} »` : ''}`
    : (clip(src.utm_source, 40) || (clip(src.ref, 120) ? `Lien depuis ${clip(src.ref, 120)}` : 'Site (direct ou Google naturel)'));

  const supabase = getSupabase();
  try {
    const ip = getClientIp(req);
    if (await isRateLimited(supabase, `deshu:${ip}`, 5, 60)) return res.status(429).json({ ok: false, error: 'Trop d’envois.' });
    await recordFailedAttempt(supabase, `deshu:${ip}`);
  } catch (_e) { /* ne jamais perdre une demande pour un souci de limitation */ }

  const garde = await enregistrerDemande(supabase, {
    source: 'deshumidificateur', titre: `Assèchement${pro ? ' · PRO' : ''}`, nom: prenom, tel,
    details: [['Quoi', cause], ['Surface', surface], ['Ville', ville], ['Prix vu', estimation], ['Détail', message], ['Source', origine]],
  });
  const telLien = `<a href="tel:${esc(tel.replace(/[^\d+]/g, ''))}">${esc(tel)}</a>`;
  const r = await sendBrevoEmail({
    to: process.env.CONTACT_EMAIL || 'contact@locair.fr',
    subject: `Assèchement${pro ? ' · PRO' : ''}${pub ? ' · PUB' : ''} — ${prenom} · ${ville}`,
    html: `<div style="font-family:Arial,sans-serif;color:#0E1726;max-width:560px">
<h2 style="color:#1A5EDB;margin:0 0 8px">Demande d’assèchement${pro ? ' (professionnel)' : ''}</h2>
<p style="margin:0 0 8px">À rappeler pour fixer la livraison.</p>
<table style="font-size:15px;border-collapse:collapse;margin:12px 0">${
  ligne('Quoi', esc(cause)) + ligne('Surface', esc(surface)) + ligne('Ville', esc(ville))
  + ligne('Prénom', esc(prenom)) + ligne('Téléphone', telLien) + ligne('Pro', pro ? 'Oui (tarif pro)' : 'Non')
  + (estimation ? ligne('Prix vu', esc(estimation)) : '') + ligne('Détail', esc(message || '—')) + ligne('Source', esc(origine))}</table>
<p style="color:#4B5873;font-size:13px">Reçu le ${new Date().toLocaleString('fr-FR', { timeZone: 'Europe/Paris' })} · locair.fr/location-deshumidificateur</p></div>`,
    senderName: "Loc'Air Site",
  });
  notifierDemande(supabase, { title: `💧 Assèchement${pro ? ' PRO' : ''}${pub ? ' (pub)' : ''} — ${prenom}`, body: `${surface} · ${ville} · ${tel}`, tag: `deshu-${Date.now()}` }).catch(() => {});
  if (!r.ok && !garde) return res.status(502).json({ ok: false, error: 'L’envoi n’a pas marché.' });
  // SMS de confirmation tout de suite (1 seul SMS : texte court, sans
  // caractère qui le ferait couper en plusieurs morceaux payants).
  const h = Number(new Date().toLocaleString('en-GB', { timeZone: 'Europe/Paris', hour: '2-digit', hour12: false }));
  const quand = h < 8 || h >= 20 ? 'dès 8h' : 'très vite';
  const prenomSms = prenom.split(' ')[0].slice(0, 20);
  let smsOk = false;
  try {
    const s = await sendBrevoSms({ to: tel, content: `Loc'Air : Bonjour ${prenomSms}, votre demande est bien prise en compte. On vous rappelle ${quand} pour fixer la livraison. Urgent : 06 63 79 87 56` });
    smsOk = !!s.ok;
    // Plus de crédits SMS chez Brevo : prévenir Loc'Air (tous les SMS du site sont coupés).
    if (!s.ok && /not_enough_credits|402/.test(s.error || '')) {
      pushToAdmin(supabase, { title: '⚠️ SMS coupés : plus de crédits Brevo', body: 'Aucun SMS ne part (clients, confirmations). Recharger : Brevo → SMS.', tag: 'brevo-sms-credits' }).catch(() => {});
    }
  } catch (_e) { /* le SMS ne bloque jamais la demande */ }
  return res.status(200).json({ ok: true, sms: smsOk });
};
