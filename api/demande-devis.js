// Formulaires « devis rafraîchisseur » (/reservation-rafraichisseur) et
// « être rappelé » (/portasplit) : la demande est gardée (admin → onglet
// Notifications), Loc'Air reçoit une notification + un e-mail.
const { getSupabase } = require('./_lib/supabase');
const { sendBrevoEmail } = require('./_lib/brevo');
const { enregistrerDemande, notifierDemande } = require('./_lib/demandes');
const { getClientIp, isRateLimited, recordFailedAttempt } = require('./_lib/ratelimit');

const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const clip = (s, n) => (typeof s === 'string' ? s : '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, n);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ ok: false });
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  if (b.site_web) return res.json({ ok: true }); // piège anti-robots
  const tel = clip(b.tel, 30);
  if (tel.replace(/\D/g, '').length < 9) return res.status(400).json({ ok: false, error: 'Vérifiez votre téléphone.' });

  let d;
  if (b.type === 'portasplit') {
    const nom = clip(b.nom, 120);
    if (!nom) return res.status(400).json({ ok: false, error: 'Indiquez votre prénom.' });
    d = { source: 'portasplit', titre: 'Rappel PortaSplit', emoji: '📞', nom, tel, details: [] };
  } else if (b.type === 'rafraichisseur') {
    const nom = `${clip(b.prenom, 80)} ${clip(b.nom, 80)}`.trim();
    const email = clip(b.email, 160);
    const ville = clip(b.ville, 80);
    if (!nom || !EMAIL.test(email) || !ville) return res.status(400).json({ ok: false, error: 'Il manque une information.' });
    const date = /^\d{4}-\d{2}-\d{2}$/.test(b.date_debut || '') && !isNaN(new Date(`${b.date_debut}T12:00:00`)) ? b.date_debut : '';
    d = {
      source: 'rafraichisseur', titre: 'Devis rafraîchisseur', emoji: '📝', nom, tel, email,
      details: [
        ['Pour', clip(b.usage, 80)],
        ['Début', date ? new Date(`${date}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : ''],
        ['Durée', clip(b.duree, 40)],
        ['Surface', clip(b.surface, 40)],
        ['Appareils', clip(b.quantite, 20)],
        ['Lieu', `${clip(b.adresse, 200)}, ${clip(b.cp, 5)} ${ville}`],
        ['Précisions', clip(b.note, 1000)],
      ],
    };
  } else return res.status(400).json({ ok: false, error: 'Demande inconnue.' });

  const supabase = getSupabase();
  try {
    const cle = `demande-devis:${getClientIp(req)}`;
    if (await isRateLimited(supabase, cle, 5, 60)) return res.status(429).json({ ok: false, error: 'Trop d’envois. Appelez le 06 63 79 87 56.' });
    await recordFailedAttempt(supabase, cle);
  } catch (_e) { /* ne jamais perdre une demande pour un souci de limitation */ }

  const garde = await enregistrerDemande(supabase, d);
  const resume = d.details.filter(([k, v]) => v && ['Pour', 'Début', 'Appareils'].includes(k)).map(([, v]) => v).join(' · ');
  const lignes = [['Nom', d.nom], ['Téléphone', tel], ['E-mail', d.email], ...d.details].filter(([, v]) => v)
    .map(([k, v]) => `<tr><td style="padding:6px 12px 6px 0;color:#4B5873;vertical-align:top">${esc(k)}</td><td><b>${esc(v)}</b></td></tr>`).join('');
  const [, mail] = await Promise.all([
    notifierDemande(supabase, { title: `${d.emoji} ${d.titre} — ${d.nom}`, body: [resume, tel].filter(Boolean).join(' · '), tag: `demande-${Date.now()}` }).catch(() => {}),
    sendBrevoEmail({
      to: process.env.CONTACT_EMAIL || 'contact@locair.fr',
      subject: `${d.titre} — ${d.nom}`,
      replyTo: d.email || undefined,
      html: `<div style="font-family:Arial,sans-serif;color:#0E1726;max-width:560px">
<h2 style="color:#1A5EDB;margin:0 0 8px">${esc(d.titre)}</h2>
<table style="font-size:15px;border-collapse:collapse;margin:12px 0">${lignes}</table>
<p><a href="https://locair.fr/admin/?onglet=notifications" style="color:#1A5EDB;font-weight:bold">Traiter la demande dans l’admin</a></p></div>`,
      senderName: "Loc'Air Site",
    }).catch((e) => ({ ok: false, error: e.message })),
  ]);
  if (!mail || !mail.ok) console.error('[demande-devis] email:', mail && mail.error);
  // « Envoyé » seulement si la demande est vraiment arrivée quelque part.
  if (!garde && !(mail && mail.ok)) return res.status(502).json({ ok: false, error: 'L’envoi n’a pas marché. Appelez le 06 63 79 87 56.' });
  return res.status(200).json({ ok: true });
};
