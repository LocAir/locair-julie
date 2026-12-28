// Page /nettoyage-climatiseur : demande de nettoyage d'un climatiseur fixe
// (split) chez le client, ou demande de devis d'une conciergerie.
// Rien n'est payé en ligne : Loc'Air reçoit un email + une notification,
// rappelle le client et confirme le créneau. Paiement après l'intervention.
// Les prix sont recalculés ici (jamais repris de la page) — voir CLAUDE.md,
// « Nettoyage de climatiseur ».
const { getSupabase } = require('./_lib/supabase');
const { sendBrevoEmail, sendBrevoSms } = require('./_lib/brevo');
const { enregistrerDemande, notifierDemande } = require('./_lib/demandes');
const { getClientIp, isRateLimited, recordFailedAttempt } = require('./_lib/ratelimit');

const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const clip = (s, n) => (typeof s === 'string' || typeof s === 'number' ? String(s) : '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, n);

const PARFUMS = ['Agrumes', 'Lavande', 'Mandarine', 'Sans parfum'];
const SOUCIS = ['Mauvaise odeur', 'Manque de froid ou de chaud', 'Fuite d’eau'];
const CRENEAUX = ['Matin (9h–12h)', 'Après-midi (14h–17h)', 'Fin de journée (17h–19h)'];
const SECTEURS = ['Nice', 'Saint-Laurent-du-Var / Cagnes-sur-Mer', 'Villeneuve-Loubet / Biot', 'Antibes / Juan-les-Pins', 'Cannes / Le Cannet'];
const PARCS = ['1 à 4 logements', '5 à 14 logements', '15 à 30 logements', 'Plus de 30 logements'];

// Prix (TTC) : 1 seule source côté serveur, la page affiche les mêmes.
function prix(formule, n) {
  if (formule === 'pass') return { aujourdhui: 89 + (n - 1) * 59, mois: 19 + Math.max(0, n - 2) * 7 };
  return { aujourdhui: 169 + (n - 1) * 129, mois: 0 };
}

const ligne = (k, v) => `<tr><td style="padding:6px 12px 6px 0;color:#4B5873;vertical-align:top">${k}</td><td><b>${v}</b></td></tr>`;

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ ok: false });
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  if (b.site_web) return res.json({ ok: true }); // piège anti-robots
  const pro = b.type === 'pro';
  const tel = clip(b.tel, 30);
  const email = clip(b.email, 160);
  if (tel.replace(/\D/g, '').length < 9) return res.status(400).json({ ok: false, error: 'Vérifiez votre téléphone.' });
  // E-mail facultatif (la page minimale ne le demande plus), mais vérifié s'il est donné.
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ ok: false, error: 'Vérifiez votre e-mail.' });

  const supabase = getSupabase();
  try {
    const ip = getClientIp(req);
    if (await isRateLimited(supabase, `nettoyage:${ip}`, 5, 60)) return res.status(429).json({ ok: false, error: 'Trop d’envois. Appelez le 06 63 79 87 56.' });
    await recordFailedAttempt(supabase, `nettoyage:${ip}`);
  } catch (_e) { /* ne jamais perdre une demande pour un souci de limitation */ }

  const telLien = `<a href="tel:${esc(tel.replace(/[^\d+]/g, ''))}">${esc(tel)}</a>`;
  let sujet, titre, lignes, push, demande, sms = '';

  if (pro) {
    const societe = clip(b.societe, 120);
    const parc = PARCS.includes(b.parc) ? b.parc : '';
    const zone = clip(b.zone, 80);
    if (!societe) return res.status(400).json({ ok: false, error: 'Indiquez le nom de la société.' });
    sujet = `Nettoyage clim · devis conciergerie — ${societe}`;
    titre = 'Devis nettoyage — conciergerie / gestionnaire';
    lignes = ligne('Société', esc(societe)) + ligne('Parc', esc(parc || '—')) + ligne('Zone', esc(zone || '—'))
      + ligne('Téléphone', telLien) + ligne('E-mail', esc(email));
    demande = { titre: 'Devis nettoyage · pro', nom: societe, details: [['Parc', parc], ['Zone', zone]] };
    push = { title: `🧼 Devis nettoyage — ${societe}`, body: `${parc || 'Parc ?'} · ${tel}` };
  } else {
    const formule = b.formule === 'pass' ? 'pass' : 'ponctuel';
    const n = Math.max(1, Math.min(15, parseInt(b.splits, 10) || 1));
    const parfum = PARFUMS.includes(b.parfum) ? b.parfum : 'à choisir sur place';
    const soucis = (Array.isArray(b.soucis) ? b.soucis : []).filter((s) => SOUCIS.includes(s));
    const secteur = SECTEURS.includes(b.secteur) ? b.secteur : '';
    const creneau = CRENEAUX.includes(b.creneau) ? b.creneau : '';
    const date = /^\d{4}-\d{2}-\d{2}$/.test(b.date || '') ? b.date : '';
    // Pas de jour passé (le calendrier de la page part de demain).
    if (date && date < new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' })) return res.status(400).json({ ok: false, error: 'Choisissez un jour à venir.' });
    const nom = clip(b.nom, 120);
    const adresse = clip(b.adresse, 200);
    if (!nom || !adresse) return res.status(400).json({ ok: false, error: 'Il manque une information.' });
    const p = prix(formule, n);
    // Date facultative : la page minimale la fixe au téléphone.
    const dateFr = date ? new Date(`${date}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }) : 'à fixer au téléphone';
    const nomFormule = formule === 'pass' ? 'Pass Sérénité' : 'Nettoyage ponctuel';
    const montant = formule === 'pass' ? `${p.aujourdhui} € la 1re visite, puis ${p.mois} €/mois` : `${p.aujourdhui} €`;
    sujet = `Nettoyage clim — ${nom} · ${dateFr}`;
    titre = 'Demande de nettoyage de climatiseur';
    lignes = ligne('Formule', `${nomFormule} · ${n} split${n > 1 ? 's' : ''}`) + ligne('Montant', montant)
      + ligne('Parfum', esc(parfum)) + ligne('Souci', esc(soucis.join(', ') || 'Entretien'))
      + ligne('Date', `${esc(dateFr)}${creneau ? ` · ${esc(creneau)}` : ''}`) + ligne('Adresse', `${esc(adresse)}${secteur ? `, ${esc(secteur)}` : ''}`)
      + ligne('Nom', esc(nom)) + ligne('Téléphone', telLien) + ligne('E-mail', esc(email || '—'));
    // SMS de confirmation au client (le rappel de Loc'Air confirme le créneau).
    const jourCourt = date ? new Date(`${date}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }) : '';
    const heure = creneau.replace(/^.*\((.*)\)$/, '$1');
    sms = `Loc'Air : demande de nettoyage reçue${jourCourt ? ` pour le ${jourCourt}${heure ? ` (${heure})` : ''}` : ''}. On vous appelle pour confirmer. Rien à payer avant le nettoyage. 06 63 79 87 56`;
    demande = {
      titre: 'Nettoyage de clim', nom,
      details: [['Formule', `${nomFormule} · ${n} split${n > 1 ? 's' : ''}`], ['Montant', montant], ['Date', `${dateFr}${creneau ? ` · ${creneau}` : ''}`],
        ['Adresse', `${adresse}${secteur ? `, ${secteur}` : ''}`], ['Souci', soucis.join(', ')]],
    };
    push = { title: `🧼 Nettoyage — ${nom}`, body: `${n} split${n > 1 ? 's' : ''} · ${dateFr} · ${tel}` };
  }

  // D'où vient la demande : pub Google (gclid / utm) ou autre site.
  const src = b.source && typeof b.source === 'object' ? b.source : {};
  const pub = !!clip(src.gclid, 200) || /google|ads|cpc/i.test(clip(src.utm_source, 40));
  const origine = pub
    ? `Google Ads${clip(src.utm_campaign, 80) ? ` · ${clip(src.utm_campaign, 80)}` : ''}${clip(src.utm_term, 80) ? ` · mot-clé « ${clip(src.utm_term, 80)} »` : ''}`
    : (clip(src.utm_source, 40) || (clip(src.ref, 120) ? `Lien depuis ${clip(src.ref, 120)}` : 'Site (direct ou Google naturel)'));
  lignes += ligne('Source', esc(origine));
  if (pub) sujet = sujet.replace('Nettoyage clim', 'Nettoyage clim · PUB');

  demande.details.push(['Source', origine]);
  const garde = await enregistrerDemande(supabase, { source: 'nettoyage', tel, email, ...demande });
  const r = await sendBrevoEmail({
    to: process.env.CONTACT_EMAIL || 'contact@locair.fr',
    subject: sujet,
    replyTo: email || undefined,
    html: `<div style="font-family:Arial,sans-serif;color:#0E1726;max-width:560px">
<h2 style="color:#1A5EDB;margin:0 0 8px">${titre}</h2>
<p style="margin:0 0 8px">À rappeler pour confirmer le créneau. Paiement après l’intervention.</p>
<table style="font-size:15px;border-collapse:collapse;margin:12px 0">${lignes}</table>
<p style="color:#4B5873;font-size:13px">Reçu le ${new Date().toLocaleString('fr-FR', { timeZone: 'Europe/Paris' })} · locair.fr/nettoyage-climatiseur</p></div>`,
    senderName: "Loc'Air Site",
  });
  notifierDemande(supabase, { ...push, tag: `nettoyage-${Date.now()}` }).catch(() => {});
  if (!r.ok && !garde) return res.status(502).json({ ok: false, error: 'L’envoi n’a pas marché. Appelez le 06 63 79 87 56.' });
  let smsOk = false;
  if (sms) { try { smsOk = !!(await sendBrevoSms({ to: tel, content: sms })).ok; } catch (_e) { /* le SMS ne bloque jamais la demande */ } }
  return res.status(200).json({ ok: true, sms: smsOk });
};

module.exports.prix = prix;
