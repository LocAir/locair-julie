// Lancé chaque lundi à 7h53 (heure de Paris, UTC+2 en été).
// Lit la météo 7 jours pour Nice, Cannes et Antibes via Open-Meteo.
// < 27 °C  → rien
// 27-28 °C → SMS gérant "Vigilance chaleur"
// ≥ 29 °C  → SMS gérant "Canicule — montez le budget Google Ads"

const crypto = require('crypto');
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

module.exports = async (req, res) => {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  if (!verifyCronAuth(req)) return res.status(401).json({ error: 'Non autorisé' });

  const tel = process.env.ADMIN_TEL;
  if (!tel) {
    console.warn('[cron-chaleur] ADMIN_TEL non défini');
    return res.status(200).json({ ok: true, skipped: 'no ADMIN_TEL' });
  }

  let previsions;
  try {
    previsions = await Promise.all(VILLES.map(fetchPrevision));
  } catch (e) {
    console.error('[cron-chaleur] Open-Meteo inaccessible', e.message);
    return res.status(200).json({ ok: true, skipped: 'meteo_unavailable', error: e.message });
  }

  // Pic le plus fort parmi les 3 villes
  const pic = previsions.reduce((a, b) => (b.max > a.max ? b : a));
  const jour = JOURS[new Date(pic.date + 'T12:00:00').getDay()];

  console.log(`[cron-chaleur] pic: ${pic.max}°C ${jour} à ${pic.ville}`);

  if (pic.max < 27) {
    return res.status(200).json({ ok: true, niveau: 'calme', pic });
  }

  let sms;
  if (pic.max >= 29) {
    sms = `🌡 Canicule : ${pic.max}°C prévu ${jour} à ${pic.ville}. Montez le budget Google Ads → locair.fr/admin`;
  } else {
    sms = `Chaleur : ${pic.max}°C prévu ${jour} à ${pic.ville}. Vérifiez le stock → locair.fr/admin`;
  }

  const r = await sendBrevoSms({ to: tel, content: sms });
  if (!r.ok) {
    console.error('[cron-chaleur] SMS échoué', r.error);
    return res.status(500).json({ ok: false, error: r.error, pic });
  }

  const niveau = pic.max >= 29 ? 'urgence' : 'vigilance';
  console.log(`[cron-chaleur] SMS ${niveau} envoyé`);
  return res.status(200).json({ ok: true, niveau, pic, sms });
};
