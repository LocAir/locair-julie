// Page /nettoyage-vitres-villa : demande de devis (rien n'est payé en ligne).
// Loc'Air reçoit un email + une notification, le client un SMS.
// Prix par passage, maison jusqu'à 20 vitres : les mêmes que sur la page.
const { getSupabase } = require('./_lib/supabase');
const { sendBrevoEmail, sendBrevoSms } = require('./_lib/brevo');
const { pushToAdmin } = require('./_lib/push');
const { enregistrerDemande } = require('./_lib/vitres');
const { getClientIp, isRateLimited, recordFailedAttempt } = require('./_lib/ratelimit');

const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const clip = (s, n) => (typeof s === 'string' || typeof s === 'number' ? String(s) : '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, n);
const ligne = (k, v) => `<tr><td style="padding:6px 12px 6px 0;color:#4B5873;vertical-align:top">${k}</td><td><b>${v}</b></td></tr>`;

const FORFAITS = {
  annee: { nom: 'Toute l’année (4 passages par an)', prix: 320 },
  une: { nom: 'Une fois', prix: 390 },
  devis: { nom: 'Plus de 20 vitres', prix: 0 },
};

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ ok: false });
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  if (b.site_web) return res.json({ ok: true }); // piège anti-robots
  const nom = clip(b.nom, 120);
  const ville = clip(b.ville, 120);
  const tel = clip(b.tel, 30);
  const forfait = Object.hasOwn(FORFAITS, b.forfait) ? FORFAITS[b.forfait] : FORFAITS.devis;
  const prix = forfait.prix ? `${forfait.prix} € le passage` : 'Sur devis';
  if (!nom || !ville) return res.status(400).json({ ok: false, error: 'Il manque une information.' });
  if (tel.replace(/\D/g, '').length < 9) return res.status(400).json({ ok: false, error: 'Vérifiez votre téléphone.' });

  const supabase = getSupabase();
  try {
    const cle = `vitres:${getClientIp(req)}`;
    if (await isRateLimited(supabase, cle, 5, 60)) return res.status(429).json({ ok: false, error: 'Trop d’envois. Appelez le 06 63 79 87 56.' });
    await recordFailedAttempt(supabase, cle);
  } catch (_e) { /* ne jamais perdre une demande pour un souci de limitation */ }

  const src = b.source && typeof b.source === 'object' ? b.source : {};
  const pub = !!clip(src.gclid, 200) || /google|ads|cpc/i.test(clip(src.utm_source, 40));
  const origine = pub
    ? ['Google Ads', clip(src.utm_campaign, 80), clip(src.utm_term, 80)].filter(Boolean).join(' · ')
    : clip(src.utm_source, 40) || 'Site (direct ou Google naturel)';

  // Fiche dans l'admin (« Clients vitres »). Une panne ici ne perd jamais la demande.
  let voisin = '';
  try {
    const f = await enregistrerDemande(supabase, { nom, tel, ville, forfait: Object.hasOwn(FORFAITS, b.forfait) ? b.forfait : 'devis', source: origine, codeVoisin: clip(b.voisin, 6).toUpperCase() });
    if (f.parrain) voisin = f.parrain.nom;
  } catch (e) { console.error('[vitres] fiche', e.message); }

  const r = await sendBrevoEmail({
    to: process.env.CONTACT_EMAIL || 'contact@locair.fr',
    subject: `Vitres maison${pub ? ' · PUB' : ''} — ${nom} · ${ville}`,
    html: `<div style="font-family:Arial,sans-serif;color:#0E1726;max-width:560px">
<h2 style="color:#1A5EDB;margin:0 0 8px">Demande : vitres de maison</h2>
<p style="margin:0 0 8px">À rappeler pour confirmer le prix et le jour.</p>
<table style="font-size:15px;border-collapse:collapse;margin:12px 0">${
  ligne('Nom', esc(nom))
  + ligne('Téléphone', `<a href="tel:${esc(tel.replace(/[^\d+]/g, ''))}">${esc(tel)}</a>`)
  + ligne('Ville', esc(ville))
  + ligne('Forfait', esc(forfait.nom))
  + ligne('Prix vu', esc(prix) + (forfait.prix ? ' (jusqu’à 20 vitres, à vérifier au téléphone)' : ''))
  + ligne('Source', esc(voisin ? `Voisin de ${voisin}` : origine))}</table>
<p style="color:#4B5873;font-size:13px">Reçu le ${new Date().toLocaleString('fr-FR', { timeZone: 'Europe/Paris' })} · locair.fr/nettoyage-vitres-villa</p></div>`,
    senderName: "Loc'Air Site",
  });
  pushToAdmin(supabase, { title: `🪟 Vitres maison — ${nom}`, body: `${ville} · ${forfait.nom} · ${prix} · ${tel}`, tag: `vitres-${Date.now()}` }).catch(() => {});
  if (!r.ok) return res.status(502).json({ ok: false, error: 'L’envoi n’a pas marché. Appelez le 06 63 79 87 56.' });

  let sms = false;
  try {
    sms = !!(await sendBrevoSms({ to: tel, content: "Loc'Air : demande recue pour vos vitres. On vous appelle pour confirmer le prix et le jour (7j/7, 8h-20h). 06 63 79 87 56" })).ok;
  } catch (_e) { /* le SMS ne bloque jamais la demande */ }
  return res.status(200).json({ ok: true, sms });
};
