// Pages /menage (client) et /menage-equipe (intervenant).
// Loc'Air trouve le client, un professionnel indépendant fait le ménage.
// Rien n'est payé en ligne : email + notification, puis Loc'Air rappelle.
// Les prix sont recalculés ici (jamais repris de la page) — voir CLAUDE.md, « Ménage ».
const { getSupabase } = require('./_lib/supabase');
const { sendBrevoEmail, sendBrevoSms } = require('./_lib/brevo');
const { pushToAdmin } = require('./_lib/push');
const { getClientIp, isRateLimited, recordFailedAttempt } = require('./_lib/ratelimit');

const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const clip = (s, n) => (typeof s === 'string' || typeof s === 'number' ? String(s) : '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, n);
const parmi = (liste, v, defaut = '') => (liste.includes(v) ? v : defaut);
const ligne = (k, v) => `<tr><td style="padding:6px 12px 6px 0;color:#4B5873;vertical-align:top">${k}</td><td><b>${v}</b></td></tr>`;

// Prix TTC. Mêmes chiffres dans menage.html (const PRIX).
const PRIX = {
  studio: { visite: 49, fond: 119 },
  t2: { visite: 69, fond: 169 },
  t3: { visite: 89, fond: 219 },
  t4: { visite: 119, fond: 299 },
};
const NOMS = { studio: 'Studio', t2: '2 pièces', t3: '3 pièces', t4: '4 pièces' };
const TYPES = { airbnb: 'Entre deux voyageurs', regulier: 'Chez vous, régulier', fond: 'À fond, une fois' };
const TVA = 0.20;
const PART_INTERVENANT = 0.5; // 50 % du prix hors taxes

function prix(type, taille) {
  const p = Object.prototype.hasOwnProperty.call(PRIX, taille) ? PRIX[taille] : null;
  if (!p || !Object.prototype.hasOwnProperty.call(TYPES, type)) return null;
  // Régulier : la 1re visite est un ménage à fond, ensuite le prix baisse.
  return { premiere: type === 'airbnb' ? p.visite : p.fond, ensuite: type === 'regulier' ? p.visite : 0 };
}
const part = (ttc) => `${((ttc / (1 + TVA)) * PART_INTERVENANT).toFixed(2).replace('.', ',')} €`;

const ETATS = ['Propre', 'Normal', 'Très sale ou encombré'];
const RYTHMES = ['Chaque semaine', 'Toutes les 2 semaines'];
const MOMENTS = ['Matin', 'Après-midi'];
const STATUTS = ['Oui', 'En cours', 'Non'];
const VILLES = ['Nice', 'Saint-Laurent / Cagnes', 'Antibes / Juan-les-Pins', 'Cannes / Le Cannet'];

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ ok: false });
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  if (b.site_web) return res.json({ ok: true }); // piège anti-robots
  const nom = clip(b.nom, 80);
  const tel = clip(b.tel, 30);
  if (!nom) return res.status(400).json({ ok: false, error: 'Indiquez votre prénom.' });
  if (tel.replace(/\D/g, '').length < 9) return res.status(400).json({ ok: false, error: 'Vérifiez votre téléphone.' });

  let sujet, titre, consigne, lignes, push, sms;
  if (b.qui === 'intervenant') {
    const ville = parmi(VILLES, b.ville);
    const statut = parmi(STATUTS, b.statut);
    if (!ville || !statut) return res.status(400).json({ ok: false, error: 'Il manque une réponse.' });
    sujet = `Ménage · candidature — ${nom} · ${ville}`;
    titre = 'Un intervenant veut rejoindre l’équipe';
    consigne = 'À rappeler. Avant un vrai client : numéro SIRET, assurance, ses produits, puis un ménage d’essai.';
    lignes = ligne('Prénom', esc(nom)) + ligne('Ville', esc(ville)) + ligne('Auto-entrepreneur', esc(statut));
    push = { title: `🧹 Candidature ménage — ${nom}`, body: `${ville} · statut : ${statut} · ${tel}` };
    sms = 'Loc\'Air : bien reçu ! On vous appelle pour faire connaissance. 06 63 79 87 56';
  } else {
    const p = prix(b.type, b.taille);
    const etat = parmi(ETATS, b.etat);
    const moment = parmi(MOMENTS, b.moment);
    const rythme = b.type === 'regulier' ? parmi(RYTHMES, b.rythme) : '';
    const adresse = clip(b.adresse, 200);
    const date = /^\d{4}-\d{2}-\d{2}$/.test(b.date || '') && !Number.isNaN(Date.parse(`${b.date}T12:00:00Z`)) ? b.date : '';
    if (!p || !etat || !moment || !adresse || !date || (b.type === 'regulier' && !rythme)) return res.status(400).json({ ok: false, error: 'Il manque une information.' });
    if (date <= new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' })) return res.status(400).json({ ok: false, error: 'Choisissez un jour à partir de demain.' });
    const jour = new Date(`${date}T12:00:00Z`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Paris' });
    const aFixer = etat === ETATS[2];
    const montant = `${p.premiere} €${p.ensuite ? ` la 1re visite, puis ${p.ensuite} € par visite` : ''}`;
    sujet = `Ménage — ${nom} · ${jour}`;
    titre = 'Demande de ménage';
    consigne = aFixer ? 'Logement très sale ou encombré : demander des photos et fixer le prix AVANT de confirmer.' : 'À rappeler pour confirmer. Paiement après le ménage.';
    lignes = ligne('Ménage', `${TYPES[b.type]} · ${NOMS[b.taille]}${rythme ? ` · ${rythme.toLowerCase()}` : ''}`)
      + ligne('État', esc(etat)) + ligne(aFixer ? 'Prix de départ' : 'Prix', montant)
      + ligne('Part intervenant', `${part(p.premiere)}${p.ensuite ? `, puis ${part(p.ensuite)}` : ''} (50 % du prix HT)`)
      + ligne('Quand', `${jour} · ${moment.toLowerCase()}`) + ligne('Adresse', esc(adresse)) + ligne('Prénom', esc(nom));
    push = { title: `🧹 Ménage — ${nom}`, body: `${NOMS[b.taille]} · ${jour} · ${tel}` };
    sms = `Loc'Air : demande de ménage reçue pour le ${jour}. On vous appelle pour confirmer. Rien à payer avant le ménage. 06 63 79 87 56`;
  }
  lignes += ligne('Téléphone', `<a href="tel:${esc(tel.replace(/[^\d+]/g, ''))}">${esc(tel)}</a>`);

  const src = b.source && typeof b.source === 'object' ? b.source : {};
  const pub = !!clip(src.gclid, 200) || /google|ads|cpc/i.test(clip(src.utm_source, 40));
  lignes += ligne('Source', esc(pub ? `Google Ads · ${clip(src.utm_campaign, 80) || 'campagne inconnue'}` : (clip(src.utm_source, 40) || 'Site')));
  if (pub) sujet = `PUB · ${sujet}`;

  const supabase = getSupabase();
  try {
    const cle = `menage:${getClientIp(req)}`;
    if (await isRateLimited(supabase, cle, 5, 60)) return res.status(429).json({ ok: false, error: 'Trop d’envois. Appelez le 06 63 79 87 56.' });
    await recordFailedAttempt(supabase, cle);
  } catch (_e) { /* ne jamais perdre une demande pour un souci de limitation */ }

  const [r] = await Promise.all([
    sendBrevoEmail({
      to: process.env.CONTACT_EMAIL || 'contact@locair.fr',
      subject: sujet,
      html: `<div style="font-family:Arial,sans-serif;color:#0E1726;max-width:560px">
<h2 style="color:#1A5EDB;margin:0 0 8px">${titre}</h2>
<p style="margin:0 0 8px">${consigne}</p>
<table style="font-size:15px;border-collapse:collapse;margin:12px 0">${lignes}</table></div>`,
      senderName: "Loc'Air Site",
    }).catch((e) => ({ ok: false, error: e.message })),
    Promise.resolve(pushToAdmin(supabase, { ...push, tag: `menage-${Date.now()}` })).catch(() => {}),
  ]);
  if (!r || !r.ok) return res.status(502).json({ ok: false, error: 'L’envoi n’a pas marché. Appelez le 06 63 79 87 56.' });
  let smsOk = false;
  try { smsOk = !!(await sendBrevoSms({ to: tel, content: sms })).ok; } catch (_e) { /* le SMS ne bloque jamais la demande */ }
  return res.status(200).json({ ok: true, sms: smsOk });
};

module.exports.prix = prix;
