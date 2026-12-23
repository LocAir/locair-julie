// Admin → « Clients vitres ». Deux gestes : « Signé » (les passages se placent
// tout seuls) et « Passage fait » (l'avis Google part). Le reste : _lib/vitres.js.
// POST { action: 'liste' | 'ajouter' | 'sans_reponse' | 'signer' | 'fait' |
//        'deplacer' | 'perdu' | 'stop_sms' | 'essai' | 'interrupteur' }
const { getSupabase } = require('./_lib/supabase');
const { checkAdminRole } = require('./_lib/auth');
const { roleHasAccess } = require('./_lib/permissions');
const { isValidDate, addDays, todayParis, heureParis } = require('./_lib/dates');
const { sendBrevoSms } = require('./_lib/brevo');
const V = require('./_lib/vitres');

const clip = (s, n) => (typeof s === 'string' || typeof s === 'number' ? String(s) : '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, n);
const ok = ({ error }) => { if (error) throw error; };
const heureValide = (h) => Number.isInteger(h) && h >= 7 && h <= 20;

// Les 4 textes, avec un exemple (mardi prochain, 10 h).
function exemples() {
  let d = addDays(todayParis(), 1);
  while (new Date(d + 'T12:00:00Z').getUTCDay() !== 2) d = addDays(d, 1);
  return [
    { quand: 'Pas de réponse à ton appel : le lendemain', texte: V.SMS.relance() },
    { quand: 'Quelques jours avant chaque passage', texte: V.SMS.rappel({ date_prevue: d, heure: 10 }) },
    { quand: 'Juste après le 1er passage', texte: V.SMS.avis() },
    { quand: 'Une semaine plus tard', texte: V.SMS.voisin({ code: 'EXEMPL' }) },
  ];
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const supabase = getSupabase();
  const a = await checkAdminRole(req, supabase);
  if (!a.ok) return res.status(401).json({ error: 'Non autorisé' });
  if (!roleHasAccess(a.role, 'clients')) return res.status(403).json({ error: 'Ton compte n’a pas accès à cet écran.' });
  const b = req.body || {};
  const refus = (m, code = 400) => res.status(code).json({ error: m });

  try {
    if (b.action === 'liste') {
      const [c, p, actifs] = await Promise.all([
        supabase.from('vitres_clients').select('*').neq('statut', 'perdu').order('created_at', { ascending: false }).limit(500),
        supabase.from('vitres_passages').select('*').neq('statut', 'annule').order('date_prevue').limit(2000),
        V.smsActifs(supabase),
      ]);
      ok(c); ok(p);
      const depuis = new Date(Date.now() - 30 * 86400000).toISOString();
      const n = await supabase.from('vitres_clients').select('id', { count: 'exact', head: true }).gte('created_at', depuis);
      ok(n);
      return res.status(200).json({
        clients: (c.data || []).map((x) => ({ ...x, passages: (p.data || []).filter((y) => y.client_id === x.id) })),
        demandes_30j: n.count || 0, sms_actifs: actifs, messages: exemples(), prix: V.PRIX, gerant: a.role === 'administrateur',
      });
    }
    if (b.action === 'ajouter') {
      const nom = clip(b.nom, 120), tel = clip(b.tel, 30), ville = clip(b.ville, 120);
      if (!nom) return refus('Il manque le nom.');
      if (tel.replace(/\D/g, '').length < 9) return refus('Vérifie le téléphone.');
      const r = await V.enregistrerDemande(supabase, { nom, tel, ville, forfait: 'devis', source: 'Ajouté à la main' });
      return res.status(200).json({ ok: true, id: r.id });
    }
    if (b.action === 'essai') {
      if (!process.env.ADMIN_TEL) return refus('Ton numéro n’est pas enregistré sur le site (ADMIN_TEL).');
      for (const m of exemples()) {
        const r = await sendBrevoSms({ to: process.env.ADMIN_TEL, content: m.texte });
        if (!r.ok) return refus('Le SMS n’est pas parti. Vérifie les crédits Brevo.', 502);
      }
      return res.status(200).json({ ok: true });
    }
    if (b.action === 'interrupteur') {
      if (a.role !== 'administrateur') return refus('Réservé au gérant.', 403);
      ok(await supabase.from('vitres_reglages').upsert({ id: 1, sms_actifs: b.actif === true, updated_at: new Date().toISOString() }));
      return res.status(200).json({ ok: true });
    }

    if (b.action === 'fait' || b.action === 'deplacer') {
      const { data: p, error } = await supabase.from('vitres_passages').select('*, client:vitres_clients(*)').eq('id', Number(b.id) || 0).maybeSingle();
      if (error) throw error;
      if (!p || p.statut !== 'prevu') return refus('Ce passage n’est plus prévu. Recharge la page.', 409);
      if (b.action === 'deplacer') {
        const heure = Number(b.heure);
        if (!isValidDate(b.date) || b.date < todayParis() || !heureValide(heure)) return refus('Vérifie la date et l’heure.');
        // Nouvelle date = le client est prévenu à nouveau.
        ok(await supabase.from('vitres_passages').update({ date_prevue: b.date, heure, sms_rappel_at: null }).eq('id', p.id).eq('statut', 'prevu'));
        return res.status(200).json({ ok: true });
      }
      const { data: pris, error: e2 } = await supabase.from('vitres_passages').update({ statut: 'fait', fait_at: new Date().toISOString() }).eq('id', p.id).eq('statut', 'prevu').select('id');
      if (e2) throw e2;
      let sms = false;
      const h = heureParis();
      if (pris && pris.length && h >= 8 && h < 20 && await V.smsActifs(supabase)) { // sinon : le cron du soir s'en charge
        try { sms = await V.envoyerAvis(supabase, p.client); } catch (e) { console.error('[admin-vitres] avis', e.message); }
      }
      return res.status(200).json({ ok: true, sms });
    }

    const { data: c, error } = await supabase.from('vitres_clients').select('*').eq('id', Number(b.id) || 0).maybeSingle();
    if (error) throw error;
    if (!c) return refus('Client introuvable.', 404);
    const maj = (champs) => supabase.from('vitres_clients').update(champs).eq('id', c.id);

    if (b.action === 'sans_reponse') {
      if (c.statut !== 'demande') return refus('Ce client n’est plus à rappeler.', 409);
      ok(await maj({ sans_reponse_at: new Date().toISOString() }));
    } else if (b.action === 'signer') {
      const forfait = b.forfait === 'annee' ? 'annee' : 'une';
      const prix = Number(b.prix), heure = Number(b.heure);
      if (!isValidDate(b.date) || b.date < todayParis()) return refus('Choisis une date à venir.');
      if (!heureValide(heure)) return refus('Choisis une heure entre 7h et 20h.');
      if (!Number.isInteger(prix) || prix < 1 || prix > 20000) return refus('Vérifie le prix.');
      const { count, error: e1 } = await supabase.from('vitres_passages').select('id', { count: 'exact', head: true }).eq('client_id', c.id).eq('statut', 'prevu');
      if (e1) throw e1;
      if (count) return refus('Les passages sont déjà placés.', 409);
      const dates = V.datesPassages(b.date, forfait);
      ok(await supabase.from('vitres_passages').insert(dates.map((d) => ({ client_id: c.id, date_prevue: d, heure }))));
      ok(await maj({ statut: 'signe', forfait, prix, adresse: clip(b.adresse, 200) || c.adresse, signe_at: c.signe_at || new Date().toISOString() }));
      return res.status(200).json({ ok: true, dates });
    } else if (b.action === 'perdu') {
      ok(await maj({ statut: 'perdu' }));
      ok(await supabase.from('vitres_passages').update({ statut: 'annule' }).eq('client_id', c.id).eq('statut', 'prevu'));
    } else if (b.action === 'stop_sms') {
      ok(await maj({ stop_sms: b.stop === true }));
    } else return refus('Action inconnue');
    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error('[admin-vitres]', e.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
};
