const { getSupabase } = require('./_lib/supabase');
const { verifyTransporteurToken, signAgendaKey, verifyAgendaKey } = require('./_lib/auth');

// Agenda du livreur dans son téléphone (iPhone Calendrier, Google Agenda).
// - POST (jeton de session) → { url } : le lien d'abonnement à donner au
//   téléphone (webcal://…). Bouton « Ajouter à mon agenda » de l'appli.
// - GET ?k=<clé agenda> → fichier .ics de ses missions (7 jours passés →
//   60 jours à venir), relu tout seul par le téléphone.
// On ne met dans l'agenda que le strict utile : type, ville, adresse (pour le
// GPS) et un lien vers la mission. Jamais le téléphone ni le nom du client :
// l'agenda est copié sur les serveurs d'Apple / Google.
const TYPE = { livraison: 'Livraison', recuperation: 'Récupération', changement: 'Remplacement', autre: 'Mission' };

function icsEsc(s) {
  return String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}
function fold(line) {
  // Lignes de 75 octets max (règle du format .ics).
  const out = [];
  let cur = '';
  for (const ch of line) {
    if (Buffer.byteLength(cur + ch) > 73) { out.push(cur); cur = ' ' + ch; } else cur += ch;
  }
  out.push(cur);
  return out.join('\r\n');
}
// « 8h–12h », « 10h - 12h », « 9h30-11h », « 13-14h » → [début, fin] en minutes.
function parseCreneau(c) {
  const m = String(c || '').match(/(\d{1,2})\s*(?:h\s*(\d{2})?)?\s*(?:-|–|—|à|a)\s*(\d{1,2})\s*h?\s*(\d{2})?/i);
  if (!m) return null;
  const a = parseInt(m[1], 10) * 60 + parseInt(m[2] || '0', 10);
  const b = parseInt(m[3], 10) * 60 + parseInt(m[4] || '0', 10);
  if (a >= b || b > 24 * 60) return null;
  return [a, b];
}
const hhmm = (min) => String(Math.floor(min / 60)).padStart(2, '0') + String(min % 60).padStart(2, '0') + '00';
function ville(adresse) {
  const m = String(adresse || '').match(/\d{5}\s+([^,]+)/);
  return m ? m[1].trim() : '';
}

module.exports = async (req, res) => {
  const supabase = getSupabase();

  if (req.method === 'POST') {
    const id = await verifyTransporteurToken(req, supabase);
    if (!id) return res.status(401).json({ error: 'Session invalide' });
    const { data: t } = await supabase.from('transporteurs').select('pin').eq('id', id).maybeSingle();
    if (!t) return res.status(404).json({ error: 'Introuvable' });
    const host = req.headers['x-forwarded-host'] || req.headers.host || 'locair.fr';
    const path = `${host}/api/transporteur-agenda?k=${signAgendaKey(id, t.pin)}`;
    return res.status(200).json({ webcal: `webcal://${path}`, https: `https://${path}` });
  }

  if (req.method !== 'GET') return res.status(405).send('Method not allowed');
  const id = await verifyAgendaKey(req.query.k, supabase);
  if (!id) return res.status(404).send('Lien expiré');

  const from = new Date(); from.setDate(from.getDate() - 7);
  const to = new Date(); to.setDate(to.getDate() + 60);
  const { data, error } = await supabase
    .from('livraisons')
    .select('id, type, statut, date_prevue, creneau, titre, adresse_libre, reservation:reservations ( adresse )')
    .eq('transporteur_id', id)
    .eq('masquee', false)
    .not('statut', 'in', '(annule,refusee)')
    .gte('date_prevue', from.toISOString().slice(0, 10))
    .lte('date_prevue', to.toISOString().slice(0, 10))
    .order('date_prevue', { ascending: true });
  if (error) { console.error('[transporteur-agenda]', error.message); return res.status(500).send('Erreur'); }

  const host = req.headers['x-forwarded-host'] || req.headers.host || 'locair.fr';
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Loc\'Air//Livreur//FR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'X-WR-CALNAME:Loc\'Air · Mes missions', 'X-WR-TIMEZONE:Europe/Paris',
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H',
    'BEGIN:VTIMEZONE', 'TZID:Europe/Paris',
    'BEGIN:DAYLIGHT', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'TZNAME:CEST', 'DTSTART:19700329T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'END:DAYLIGHT',
    'BEGIN:STANDARD', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'TZNAME:CET', 'DTSTART:19701025T030000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'END:STANDARD',
    'END:VTIMEZONE',
  ];
  for (const m of data || []) {
    if (!m.date_prevue) continue;
    const adresse = m.reservation?.adresse || m.adresse_libre || '';
    const v = ville(adresse);
    const label = m.type === 'autre' && m.titre ? m.titre : (TYPE[m.type] || 'Mission');
    const day = m.date_prevue.replace(/-/g, '');
    const cr = parseCreneau(m.creneau);
    const lien = `https://${host}/transporteur?open=${m.id}`;
    lines.push('BEGIN:VEVENT', `UID:mission-${m.id}@locair.fr`, `DTSTAMP:${stamp}`);
    if (cr) {
      lines.push(`DTSTART;TZID=Europe/Paris:${day}T${hhmm(cr[0])}`, `DTEND;TZID=Europe/Paris:${day}T${hhmm(cr[1])}`);
    } else {
      const next = new Date(m.date_prevue + 'T12:00:00Z'); next.setUTCDate(next.getUTCDate() + 1);
      lines.push(`DTSTART;VALUE=DATE:${day}`, `DTEND;VALUE=DATE:${next.toISOString().slice(0, 10).replace(/-/g, '')}`);
    }
    lines.push(
      `SUMMARY:${icsEsc(`${m.statut === 'fait' ? '✓ ' : ''}${label}${v ? ' · ' + v : ''}`)}`,
      ...(adresse ? [`LOCATION:${icsEsc(adresse)}`] : []),
      `DESCRIPTION:${icsEsc((m.creneau && !cr ? 'Créneau : ' + m.creneau + '\n' : '') + 'Ouvrir la mission : ' + lien)}`,
      `URL:${lien}`,
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');

  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader('Content-Disposition', 'inline; filename="locair-missions.ics"');
  res.setHeader('Cache-Control', 'private, max-age=900');
  return res.status(200).send(lines.map(fold).join('\r\n') + '\r\n');
};
