// Lancé chaque lundi à 7h53 (heure de Paris, UTC+2 en été).
// Lit la météo 7 jours pour Nice, Cannes et Antibes via Open-Meteo.
// N'envoie un SMS que lorsque le niveau change :
//   calme → vigilance/urgence : "montez le budget Google Ads"
//   vigilance/urgence → calme  : "baissez le budget Google Ads"
// < 27 °C  → calme
// 27-28 °C → vigilance
// ≥ 29 °C  → urgence

const crypto = require('crypto');
const { getSupabase } = require('./_lib/supabase');
const { sendBrevoSms } = require('./_lib/brevo');

const VILLES = [
  { nom: 'Nice',    lat: 43.70, lon: 7.26 },
  { nom: 'Cannes',  lat: 43.55, lon: 7.02 },
  { nom: 'Antibes', lat: 43.58, lon: 7.12 },
];

const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];

function verifyCronAuth(req) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const provided = req.headers['authorization'] || '';
  const expected = `Bearer ${secret}`;
  if (provided.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
}

async function fetchPrevision(ville) {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${ville.lat}&longitude=${ville.lon}&daily=temperature_2m_max&forecast_days=7&timezone=Europe%2FParis`;
  const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`Open-Meteo ${r.status}`);
  const j = await r.json();
  const temps = j.daily.temperature_2m_max || [];
  const dates = j.daily.time || [];
  let max = -Infinity, idx = 0;
  for (let i = 0; i < temps.length; i++) {
    if (temps[i] > max) { max = temps[i]; idx = i; }
  }
  return { ville: ville.nom, max: Math.round(max), date: dates[idx] };
}

function niveauPour(tempMax) {
  if (tempMax >= 29) return 'urgence';
  if (tempMax >= 27) return 'vigilance';
  return 'calme';
}

module.exports = async (req, res) => {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  if (!verifyCronAuth(req)) return res.status(401).json({ error: 'Non autorisé' });

  const tel = process.env.ADMIN_TEL;
  if (!tel) {
    console.warn('[cron-chaleur] ADMIN_TEL non défini');
    return res.status(200).json({ ok: true, skipped: 'no ADMIN_TEL' });
  }

  // Lire la météo
  let previsions;
  try {
    previsions = await Promise.all(VILLES.map(fetchPrevision));
  } catch (e) {
    console.error('[cron-chaleur] Open-Meteo inaccessible', e.message);
    return res.status(200).json({ ok: true, skipped: 'meteo_unavailable', error: e.message });
  }

  const pic = previsions.reduce((a, b) => (b.max > a.max ? b : a));
  const jour = JOURS[new Date(pic.date + 'T12:00:00').getDay()];
  const niveau = niveauPour(pic.max);

  console.log(`[cron-chaleur] pic: ${pic.max}°C ${jour} à ${pic.ville} → ${niveau}`);

  // Lire le niveau précédent
  const supabase = getSupabase();
  const { data: row } = await supabase
    .from('cron_etat')
    .select('valeur')
    .eq('cle', 'chaleur_niveau')
    .maybeSingle();

  const precedent = row ? row.valeur : 'calme';

  // Sauvegarder le nouveau niveau
  await supabase.from('cron_etat').upsert({
    cle: 'chaleur_niveau',
    valeur: niveau,
    updated_at: new Date().toISOString(),
  });

  // SMS seulement si changement de niveau
  const montee  = precedent === 'calme' && niveau !== 'calme';
  const descente = precedent !== 'calme' && niveau === 'calme';

  if (!montee && !descente) {
    console.log(`[cron-chaleur] niveau inchangé (${niveau}), pas de SMS`);
    return res.status(200).json({ ok: true, niveau, precedent, pic, sms: null });
  }

  let sms;
  if (montee) {
    if (niveau === 'urgence') {
      sms = `🌡 Canicule : ${pic.max}°C prévu ${jour} à ${pic.ville}. Montez le budget Google Ads → locair.fr/admin`;
    } else {
      sms = `Chaleur : ${pic.max}°C prévu ${jour} à ${pic.ville}. Vérifiez le stock → locair.fr/admin`;
    }
  } else {
    sms = `Temps frais : ${pic.max}°C max cette semaine. Baissez le budget Google Ads → locair.fr/admin`;
  }

  const r = await sendBrevoSms({ to: tel, content: sms });
  if (!r.ok) {
    console.error('[cron-chaleur] SMS échoué', r.error);
    return res.status(500).json({ ok: false, error: r.error, pic });
  }

  console.log(`[cron-chaleur] SMS envoyé (${precedent} → ${niveau})`);
  return res.status(200).json({ ok: true, niveau, precedent, pic, sms });
};
