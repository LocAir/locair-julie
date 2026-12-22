// Page /jardin (site de mise en relation, nom provisoire « Bêche ») :
// demande d'un client OU inscription d'un jardinier. Rien n'est payé en
// ligne : la demande arrive par email + notification admin, et la mise en
// relation se fait à la main.
const { getSupabase } = require('./_lib/supabase');
const { sendBrevoEmail } = require('./_lib/brevo');
const { pushToAdmin } = require('./_lib/push');
const { getClientIp, isRateLimited, recordFailedAttempt } = require('./_lib/ratelimit');

const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const clip = (s, n) => (typeof s === 'string' ? s : '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, n);

// Même liste que TRAVAUX dans jardin.html.
const TRAVAUX = {
  tailler: 'Tailler la haie', elaguer: 'Élaguer un arbre', amenager: 'Aménager une terrasse',
  tondre: 'Tondre la pelouse', planter: 'Planter un massif', debroussailler: 'Débroussailler',
};
const QUAND = ['Dès que possible', 'Dans le mois', 'Plus tard'];
const ligne = (k, v) => `<tr><td style="padding:6px 12px 6px 0;color:#4B5873;vertical-align:top">${k}</td><td><b>${v}</b></td></tr>`;

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ ok: false });
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  if (b.site_web) return res.json({ ok: true }); // piège anti-robots
  const pro = b.type === 'jardinier';
  const nom = clip(b.nom, 80);
  const tel = clip(b.tel, 30);
  const ville = clip(b.ville, 80);
  const travaux = (Array.isArray(b.travaux) ? b.travaux : []).filter((t) => Object.hasOwn(TRAVAUX, t)).slice(0, 6).map((t) => TRAVAUX[t]).join(', ') || '—';
  if (!nom) return res.status(400).json({ ok: false, error: 'Indiquez votre nom.' });
  if (tel.replace(/\D/g, '').length < 9) return res.status(400).json({ ok: false, error: 'Vérifiez votre numéro de téléphone.' });
  if (!ville) return res.status(400).json({ ok: false, error: 'Indiquez la ville.' });

  let supabase = null;
  try {
    supabase = getSupabase();
    const cle = `jardin:${getClientIp(req)}`;
    if (await isRateLimited(supabase, cle, 5, 60)) return res.status(429).json({ ok: false, error: 'Trop d’envois. Réessayez dans une heure.' });
    await recordFailedAttempt(supabase, cle);
  } catch (_e) { /* ne jamais perdre une demande pour un souci de limitation */ }

  const titre = pro ? 'Nouveau jardinier' : 'Demande de jardinier';
  const r = await sendBrevoEmail({
    to: process.env.CONTACT_EMAIL || 'contact@locair.fr',
    subject: `Jardin · ${titre} — ${nom} · ${ville}`,
    html: `<div style="font-family:Arial,sans-serif;color:#17351c;max-width:560px">
<h2 style="margin:0 0 8px">${titre}</h2>
<p style="margin:0 0 8px">${pro ? 'À appeler pour faire connaissance.' : 'Trouver un jardinier dans sa ville, puis appeler le client.'}</p>
<table style="font-size:15px;border-collapse:collapse;margin:12px 0">${
  ligne('Nom', esc(nom)) + (pro ? ligne('Entreprise', esc(clip(b.entreprise, 120) || '—')) : '')
  + ligne('Téléphone', `<a href="tel:${esc(tel.replace(/[^\d+]/g, ''))}">${esc(tel)}</a>`)
  + ligne('Ville', esc(ville)) + ligne('Travaux', esc(travaux))
  + (pro ? '' : ligne('Quand', QUAND.includes(b.quand) ? b.quand : '—') + ligne('Détail', esc(clip(b.detail, 1000) || '—')))}</table>
<p style="color:#4B5873;font-size:13px">Reçu le ${new Date().toLocaleString('fr-FR', { timeZone: 'Europe/Paris' })} · locair.fr/jardin</p></div>`,
    senderName: 'Site Jardin',
  });
  if (supabase) pushToAdmin(supabase, { title: `🌿 ${titre} — ${nom}`, body: `${travaux} · ${ville} · ${tel}`, tag: `jardin-${Date.now()}` }).catch(() => {});
  if (!r || !r.ok) return res.status(502).json({ ok: false, error: 'La demande n’est pas partie. Réessayez dans un instant.' });
  return res.status(200).json({ ok: true });
};
