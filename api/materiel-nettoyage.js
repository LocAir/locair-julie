// Page /location-materiel-nettoyage : demande de location d'une machine de
// nettoyage. Rien n'est payé en ligne : Loc'Air reçoit un email + une
// notification, rappelle le client, donne le prix et fixe le retrait.
const { getSupabase } = require('./_lib/supabase');
const { sendBrevoEmail } = require('./_lib/brevo');
const { pushToAdmin } = require('./_lib/push');
const { getClientIp, isRateLimited, recordFailedAttempt } = require('./_lib/ratelimit');

const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const clip = (s, n) => (typeof s === 'string' ? s : '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, n);

// Mêmes textes que les boutons de la page.
const MACHINES = ['Injecteur-extracteur', 'Monobrosse ou autolaveuse', 'Nettoyeur vapeur', 'Canon à ozone', 'Je ne sais pas'];
const QUAND = ['Au plus vite', 'Cette semaine', 'Plus tard'];
const ligne = (k, v) => `<tr><td style="padding:6px 12px 6px 0;color:#4B5873;vertical-align:top">${k}</td><td><b>${v}</b></td></tr>`;

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ ok: false });
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  if (b.site_web) return res.json({ ok: true }); // piège anti-robots
  const prenom = clip(b.prenom, 80);
  const tel = clip(b.tel, 30);
  if (!prenom) return res.status(400).json({ ok: false, error: 'Indiquez votre prénom.' });
  if (tel.replace(/\D/g, '').length < 9) return res.status(400).json({ ok: false, error: 'Vérifiez votre téléphone.' });
  const machine = MACHINES.includes(b.machine) ? b.machine : 'Je ne sais pas';
  const quand = QUAND.includes(b.quand) ? b.quand : '—';

  const supabase = getSupabase();
  try {
    const ip = getClientIp(req);
    if (await isRateLimited(supabase, `materiel:${ip}`, 5, 60)) return res.status(429).json({ ok: false, error: 'Trop d’envois.' });
    await recordFailedAttempt(supabase, `materiel:${ip}`);
  } catch (_e) { /* ne jamais perdre une demande pour un souci de limitation */ }

  const r = await sendBrevoEmail({
    to: process.env.CONTACT_EMAIL || 'contact@locair.fr',
    subject: `Machine de nettoyage — ${prenom} · ${machine}`,
    html: `<div style="font-family:Arial,sans-serif;color:#0E1726;max-width:560px">
<h2 style="color:#1A5EDB;margin:0 0 8px">Demande de machine de nettoyage</h2>
<p style="margin:0 0 8px">À rappeler pour donner le prix et fixer le retrait.</p>
<table style="font-size:15px;border-collapse:collapse;margin:12px 0">${
  ligne('Machine', esc(machine)) + ligne('Quand', esc(quand)) + ligne('Prénom', esc(prenom))
  + ligne('Téléphone', `<a href="tel:${esc(tel.replace(/[^\d+]/g, ''))}">${esc(tel)}</a>`)}</table>
<p style="color:#4B5873;font-size:13px">Reçu le ${new Date().toLocaleString('fr-FR', { timeZone: 'Europe/Paris' })} · locair.fr/location-materiel-nettoyage</p></div>`,
    senderName: "Loc'Air Site",
  });
  await pushToAdmin(supabase, { title: `🧹 Machine de nettoyage — ${prenom}`, body: `${machine} · ${quand} · ${tel}`, tag: `materiel-${Date.now()}` }).catch(() => {});
  if (!r.ok) return res.status(502).json({ ok: false, error: 'L’envoi n’a pas marché.' });
  return res.status(200).json({ ok: true });
};
