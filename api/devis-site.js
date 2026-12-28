// Sites créés pour des artisans (hors Loc'Air) : quand un visiteur touche
// « Envoyer par SMS » ou « Envoyer par e-mail », Loc'Air est prévenu ici
// (notification admin + email). L'artisan reçoit la demande par le SMS ou
// l'email du visiteur : ici, rien ne lui est envoyé. La demande est gardée dans
// demandes_site (admin → onglet Notifications).
// Nouveau site d'artisan = une ligne dans SITES.
const { getSupabase } = require('./_lib/supabase');
const { sendBrevoEmail } = require('./_lib/brevo');
const { enregistrerDemande, notifierDemande } = require('./_lib/demandes');
const { getClientIp, isRateLimited, recordFailedAttempt } = require('./_lib/ratelimit');

const SITES = {
  aqe: {
    nom: 'Artisans Qualif’ Energies',
    origines: [
      'https://artisans-qualif-energies.com',
      'https://www.artisans-qualif-energies.com',
      'https://artisans-qualif-energies.lovable.app',
    ],
  },
};

const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const clip = (s, n) => (typeof s === 'string' ? s : '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, n);
const ligne = (k, v) => `<tr><td style="padding:6px 12px 6px 0;color:#4B5873;vertical-align:top">${k}</td><td><b>${v}</b></td></tr>`;

// Le site envoie du texte simple (pas de question préalable du navigateur :
// la demande part avant que le téléphone ouvre les SMS).
function lire(body) {
  if (body && typeof body === 'object' && !Buffer.isBuffer(body)) return body;
  try {
    const o = JSON.parse(String(body || ''));
    return o && typeof o === 'object' ? o : {};
  } catch (_e) { return {}; }
}

module.exports = async (req, res) => {
  const origine = req.headers.origin || '';
  const connue = Object.values(SITES).some((s) => s.origines.includes(origine));
  res.setHeader('Vary', 'Origin');
  if (connue) {
    res.setHeader('Access-Control-Allow-Origin', origine);
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false });

  const b = lire(req.body);
  const site = Object.prototype.hasOwnProperty.call(SITES, b.site) ? SITES[b.site] : null;
  if (!site || !site.origines.includes(origine)) return res.status(403).json({ ok: false });

  const nom = clip(b.nom, 80);
  const tel = clip(b.tel, 30);
  if (!nom || tel.replace(/\D/g, '').length < 9) return res.status(400).json({ ok: false });
  const besoin = clip(b.besoin, 60) || 'Devis';
  const logement = clip(b.logement, 60) || '—';
  const quand = clip(b.quand, 60) || '—';
  const cp = clip(b.cp, 5) || '—';
  const message = clip(b.message, 1000);
  const canal = b.canal === 'email' ? 'e-mail' : 'SMS';

  const supabase = getSupabase();
  try {
    const cle = `devis-site:${getClientIp(req)}`;
    if (await isRateLimited(supabase, cle, 5, 60)) return res.status(429).json({ ok: false });
    await recordFailedAttempt(supabase, cle);
  } catch (_e) { /* ne jamais perdre une demande pour un souci de limitation */ }

  await enregistrerDemande(supabase, {
    source: `artisan-${b.site}`, titre: `Devis ${besoin} · ${site.nom}`, nom, tel,
    details: [['Logement', logement], ['Quand', quand], ['Code postal', cp], ['Détail', message], ['Envoyé à l’artisan par', canal]],
  });
  const [, mail] = await Promise.all([
    notifierDemande(supabase, {
      title: `📝 Devis ${besoin} — ${nom}`,
      body: `${site.nom} · ${quand} · ${cp} · ${tel}`,
      tag: `devis-site-${Date.now()}`,
    }),
    sendBrevoEmail({
      to: process.env.CONTACT_EMAIL || 'contact@locair.fr',
      subject: `Devis ${site.nom} — ${besoin} · ${nom} · ${cp}`,
      html: `<div style="font-family:Arial,sans-serif;color:#0E1726;max-width:560px">
<h2 style="color:#1A5EDB;margin:0 0 8px">Demande de devis · ${esc(site.nom)}</h2>
<p style="margin:0 0 8px">Le visiteur a choisi « Envoyer par ${canal} ». Vérifiez que l’artisan l’a bien reçue.</p>
<table style="font-size:15px;border-collapse:collapse;margin:12px 0">${
  ligne('Besoin', esc(besoin)) + ligne('Logement', esc(logement)) + ligne('Quand', esc(quand)) + ligne('Code postal', esc(cp))
  + ligne('Nom', esc(nom)) + ligne('Téléphone', `<a href="tel:${esc(tel.replace(/[^\d+]/g, ''))}">${esc(tel)}</a>`) + ligne('Détail', esc(message || '—'))}</table>
<p style="color:#4B5873;font-size:13px">Reçu le ${new Date().toLocaleString('fr-FR', { timeZone: 'Europe/Paris' })}</p></div>`,
      senderName: "Loc'Air Site",
    }).catch((e) => ({ ok: false, error: e.message })),
  ]);
  if (!mail || !mail.ok) console.error('[devis-site] email:', mail && mail.error);
  return res.status(200).json({ ok: true });
};
