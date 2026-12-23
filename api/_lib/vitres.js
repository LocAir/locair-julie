// Suivi des clients « vitres de villa » : textes des SMS, dates des passages
// et envois automatiques. Utilisé par vitres.js (demande du site),
// admin-vitres.js (écran « Clients vitres ») et cron-sms-avis.js (le soir).
const crypto = require('crypto');
const { sendBrevoSms } = require('./brevo');
const { pushToAdmin } = require('./push');
const { addDays, todayParis, dateInParis, debutJourParisISO } = require('./dates');

const TEL = '06 63 79 87 56';
const AVIS = 'https://g.page/r/CeJQrt2gLNNrEAE/review';
const PRIX = { annee: 320, une: 390 };
const JOURS_RAPPEL = 5; // le client est prévenu au plus 5 jours avant (il a le temps de déplacer)

const jourSemaine = (ymd) => new Date(ymd + 'T12:00:00Z').getUTCDay();
const jourFr = (ymd) => new Date(ymd + 'T12:00:00Z').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', timeZone: 'UTC' }).replace(/ 1$/, ' 1er');

// Pas d'accent circonflexe ici : un seul « ê » fait payer le SMS deux fois.
const SMS = {
  relance: () => `Loc'Air : on a essayé de vous joindre pour vos vitres. Rappelez-nous quand vous voulez : ${TEL} (7j/7, 8h-20h)`,
  rappel: (p) => `Loc'Air : on vient ${jourFr(p.date_prevue)} à ${p.heure}h pour vos vitres. Un autre jour vous arrange ? ${TEL}`,
  avis: () => `Loc'Air : merci, vos vitres sont faites. Un avis Google nous aide beaucoup : ${AVIS}`,
  voisin: (c) => `Loc'Air : un voisin aimerait aussi retrouver la vue ? Votre lien : locair.fr/vitres?v=${c.code} - Plus de SMS ? ${TEL}`,
};

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function nouveauCode() {
  return Array.from({ length: 6 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
}
const chiffres = (tel) => String(tel || '').replace(/\D/g, '').replace(/^(00)?33/, '').replace(/^0/, '');

function plusMois(ymd, n) {
  const [a, m, j] = ymd.split('-').map(Number);
  const dernier = new Date(Date.UTC(a, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(a, m - 1 + n, Math.min(j, dernier))).toISOString().slice(0, 10);
}
// Toute l'année = 4 passages, un tous les 3 mois. Un dimanche passe au lundi.
function datesPassages(premiere, forfait) {
  if (forfait !== 'annee') return [premiere];
  return [0, 3, 6, 9].map((n) => {
    const d = plusMois(premiere, n);
    return n && jourSemaine(d) === 0 ? addDays(d, 1) : d;
  });
}

// Demande du site ou ajout à la main. Même téléphone déjà « à rappeler » = même fiche.
async function enregistrerDemande(supabase, { nom, tel, ville, forfait, source, codeVoisin }) {
  const { data: ouvertes, error: e0 } = await supabase.from('vitres_clients').select('id, tel').eq('statut', 'demande').limit(500);
  if (e0) throw e0;
  const deja = (ouvertes || []).find((c) => chiffres(c.tel) === chiffres(tel));
  if (deja) {
    const { error } = await supabase.from('vitres_clients').update({ nom, ville, forfait, sans_reponse_at: null }).eq('id', deja.id);
    if (error) throw error;
    return { id: deja.id };
  }
  let parrain = null;
  if (/^[A-Z0-9]{6}$/.test(codeVoisin || '')) {
    const { data } = await supabase.from('vitres_clients').select('id, nom').eq('code', codeVoisin).maybeSingle();
    parrain = data || null;
  }
  const { data, error } = await supabase.from('vitres_clients')
    .insert({ nom, tel, ville, forfait, source: parrain ? `Voisin de ${parrain.nom}` : source, parrain_id: parrain ? parrain.id : null, code: nouveauCode() })
    .select('id').single();
  if (error) throw error;
  return { id: data.id, parrain };
}

async function smsActifs(supabase) {
  const { data, error } = await supabase.from('vitres_reglages').select('sms_actifs').eq('id', 1).maybeSingle();
  if (error) throw error;
  return !!(data && data.sms_actifs);
}

// Envoie une seule fois : la date est posée AVANT l'envoi. Elle n'est retirée
// que si Brevo a clairement refusé (le SMS repartira le lendemain).
async function envoyerUneFois(supabase, table, id, colonne, tel, content) {
  const { data: pris, error } = await supabase.from(table).update({ [colonne]: new Date().toISOString() }).eq('id', id).is(colonne, null).select('id');
  if (error) throw error;
  if (!pris || !pris.length) return false;
  const r = await sendBrevoSms({ to: tel, content });
  if (r.ok) return true;
  if (/^Brevo \d/.test(r.error || '')) await supabase.from(table).update({ [colonne]: null }).eq('id', id);
  throw new Error(r.error || 'SMS refusé');
}

const joignable = (c) => c && c.statut !== 'perdu' && !c.stop_sms;

// Demande d'avis : juste après le 1er passage, une seule fois par client.
async function envoyerAvis(supabase, client) {
  if (!joignable(client) || client.sms_avis_at) return false;
  return envoyerUneFois(supabase, 'vitres_clients', client.id, 'sms_avis_at', client.tel, SMS.avis());
}

// Chaque soir (cron-sms-avis.js). Chaque envoi a une date limite : rallumer les
// SMS après une pause n'envoie jamais de vieux messages.
async function envoisDuSoir(supabase, aujourdhui = todayParis()) {
  if (!(await smsActifs(supabase))) return 'éteint';
  const bilan = { relance: 0, rappel: 0, avis: 0, voisin: 0, echecs: 0 };
  const essai = async (quoi, f) => {
    try { if (await f()) bilan[quoi]++; } catch (e) { bilan.echecs++; console.error('[vitres]', quoi, e.message); }
  };
  const lire = async (q) => { const { data, error } = await q; if (error) throw error; return data || []; };

  // 1. Pas de réponse à notre appel : un SMS le lendemain.
  for (const c of await lire(supabase.from('vitres_clients').select('*').eq('statut', 'demande').is('sms_relance_at', null)
    .lt('sans_reponse_at', debutJourParisISO(aujourdhui)).gte('sans_reponse_at', debutJourParisISO(addDays(aujourdhui, -3))))) {
    if (joignable(c)) await essai('relance', () => envoyerUneFois(supabase, 'vitres_clients', c.id, 'sms_relance_at', c.tel, SMS.relance()));
  }
  // 2. Passage dans les 5 jours : « On vient mardi… ».
  for (const p of await lire(supabase.from('vitres_passages').select('*, client:vitres_clients(*)').eq('statut', 'prevu').is('sms_rappel_at', null)
    .gt('date_prevue', aujourdhui).lte('date_prevue', addDays(aujourdhui, JOURS_RAPPEL)))) {
    if (joignable(p.client)) await essai('rappel', () => envoyerUneFois(supabase, 'vitres_passages', p.id, 'sms_rappel_at', p.client.tel, SMS.rappel(p)));
  }
  // 3 et 4. Après un passage : l'avis (s'il n'est pas déjà parti), puis le voisin 7 jours après.
  const vus = new Set();
  const dimanche = jourSemaine(aujourdhui) === 0; // pas de message commercial le dimanche
  for (const p of await lire(supabase.from('vitres_passages').select('*, client:vitres_clients(*)').eq('statut', 'fait')
    .gte('fait_at', debutJourParisISO(addDays(aujourdhui, -21))).order('fait_at', { ascending: false }))) {
    const c = p.client;
    if (!joignable(c)) continue;
    const jours = Math.round((new Date(aujourdhui) - new Date(dateInParis(p.fait_at))) / 86400000);
    if (jours <= 3 && !vus.has('a' + c.id)) { vus.add('a' + c.id); await essai('avis', () => envoyerAvis(supabase, c)); }
    if (jours >= 7 && !dimanche && !c.sms_voisin_at && !vus.has('v' + c.id)) {
      vus.add('v' + c.id);
      await essai('voisin', () => envoyerUneFois(supabase, 'vitres_clients', c.id, 'sms_voisin_at', c.tel, SMS.voisin(c)));
    }
  }
  if (bilan.echecs) {
    await pushToAdmin(supabase, { title: '⚠️ Vitres : SMS pas partis', body: `${bilan.echecs} SMS refusé${bilan.echecs > 1 ? 's' : ''}. Vérifie les crédits Brevo.`, tag: 'vitres-sms' }).catch(() => {});
  }
  return bilan;
}

module.exports = { SMS, PRIX, datesPassages, enregistrerDemande, smsActifs, envoyerAvis, envoisDuSoir };
