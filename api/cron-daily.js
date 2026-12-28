const crypto = require('crypto');
const { numeroComptoir: numComptoir } = require('./_lib/clickCollect');
const Stripe = require('stripe');
const { getSupabase }          = require('./_lib/supabase');
const { sendBrevoSms, sendBrevoEmail } = require('./_lib/brevo');
const { pushToAdmin, pushToTransporteur } = require('./_lib/push');
const { getAvailability }      = require('./_lib/stock');
const { notifyIfSoldOut }      = require('./_lib/city');
const { runWeeklyReport }      = require('./cron-weekly');
const { runFactureTransporteurHebdo } = require('./_lib/transporteurFacture');
const { runMonthlyRecap, runDormantClientsWinback, runRecapPartenaires, runReleveCommercants } = require('./cron-monthly');
const { dailyRate, getPricingConfig } = require('./_lib/pricing');
const { todayParis, dateInParis }     = require('./_lib/dates');
const { scenariosDueToday, isSupersededReservation } = require('./_lib/emailSchedule');
const { sendScenarioEmail, getSignature, withSignature } = require('./_lib/emailEngine');
const { tplOffrePrivilege } = require('./_lib/emailTemplates');
const { buildCommunicationsCockpit } = require('./_lib/communicationsCockpit');
const { recordMouvement } = require('./_lib/stockMouvements');
const { sendReservationPaymentLink } = require('./_lib/paymentLink');
const { sendRappelRecuperationSms, sendSuiviInstallationSms, getEffectiveDateFin } = require('./_lib/reservations');
const { getActiveRecuperationMission } = require('./_lib/dateFin');
const { INCIDENT_OPEN_STATUSES } = require('./_lib/incidentStatus');

function verifyCronAuth(req) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const provided = req.headers['authorization'] || '';
  const expected = `Bearer ${secret}`;
  if (provided.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
}

module.exports = async (req, res) => {
  await require('./_lib/pointsRetrait').chargerPoints(); // points créés dans l'admin
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  if (!verifyCronAuth(req)) return res.status(401).json({ error: 'Non autorisé' });

  const supabase    = getSupabase();
  // Tarifs (panneau de contrôle admin, voir admin-pricing.js) chargés une
  // seule fois pour toute la tâche, jamais recalculés en dur.
  const pricing     = await getPricingConfig(supabase).catch(e => { console.error('[Cron] getPricingConfig failed:', e.message); return {}; });
  const today       = new Date();
  const todayStr    = todayParis();
  const tomorrowStr = dateInParis(new Date(today.getTime() + 86400000));
  const in7dStr     = dateInParis(new Date(today.getTime() + 7 * 86400000));
  const in8dStr     = dateInParis(new Date(today.getTime() + 8 * 86400000));

  const report = {};

  // ── 1. Rappel J-1 transporteurs (push, une notif par transporteur même
  // avec plusieurs missions demain — voir aussi 'acceptee', un transporteur
  // qui a déjà accepté sa mission de demain mérite le rappel tout autant) ──
  try {
    const { data: demain } = await supabase
      .from('livraisons')
      .select('transporteur_id')
      .eq('date_prevue', tomorrowStr)
      .in('statut', ['a_faire', 'acceptee'])
      .not('transporteur_id', 'is', null);

    const byTransp = {};
    for (const m of demain || []) {
      byTransp[m.transporteur_id] = (byTransp[m.transporteur_id] || 0) + 1;
    }
    const tids = Object.keys(byTransp).map(Number);

    if (tids.length) {
      await Promise.all(tids.map(tid =>
        pushToTransporteur(supabase, tid, {
          title: '📋 Missions demain',
          body:  `${byTransp[tid]} mission${byTransp[tid] > 1 ? 's' : ''} prévue${byTransp[tid] > 1 ? 's' : ''} demain — ouvre l'app pour voir les détails.`,
          tag:   'rappel-missions-demain',
        })
      ));
      report.transporteurReminders = tids.length;
    }
  } catch (e) {
    console.error('[Cron J-1 transporteur]', e.message);
  }

  // ── 2. Escalade missions non assignées pour demain ───────────────────────────
  // Missions a_faire sans transporteur dans les prochaines 48h → push + SMS admin.
  try {
    const { data: nonAssignees } = await supabase
      .from('livraisons')
      .select('id, date_prevue, type')
      .eq('statut', 'a_faire')
      .is('transporteur_id', null)
      .gte('date_prevue', todayStr)
      .lte('date_prevue', tomorrowStr);

    if (nonAssignees && nonAssignees.length) {
      const nb = nonAssignees.length;
      await pushToAdmin(supabase, {
        title: `⚠️ ${nb} mission${nb > 1 ? 's' : ''} sans transporteur demain`,
        body:  'Des missions pour demain sont encore sans transporteur — assigne maintenant.',
        tag:   'escalade-non-assignees',
      });
      if (process.env.ADMIN_TEL) {
        await sendBrevoSms({
          to:      process.env.ADMIN_TEL,
          content: `Loc'Air admin : ${nb} mission${nb > 1 ? 's' : ''} non assignée${nb > 1 ? 's' : ''} pour demain. Assigne dans l'admin.`,
        }).catch(() => {});
      }
      report.escalade = nb;
    }
  } catch (e) {
    console.error('[Cron escalade]', e.message);
  }

  // ── 2bis. Mission assignée à un transporteur, mais jamais acceptée par lui ──
  // Le bloc 2 ci-dessus ne détecte que l'absence de transporteur. Si Aly a
  // bien assigné quelqu'un mais que ce transporteur n'ouvre jamais l'app
  // (mission restée a_faire, jamais acceptée), rien ne le signalait
  // jusqu'ici — Aly ne l'apprenait que le jour même, parfois trop tard.
  // Même horizon que le bloc 2 (aujourd'hui/demain) pour ne jamais faire
  // doublon avec l'alerte "retard" ci-dessous, qui couvre déjà le cas où la
  // date prévue est passée.
  try {
    const { data: nonAcceptees } = await supabase
      .from('livraisons')
      .select('id, date_prevue, type, transporteur:transporteurs(nom)')
      .eq('statut', 'a_faire')
      .not('transporteur_id', 'is', null)
      .is('accepted_at', null)
      .gte('date_prevue', todayStr)
      .lte('date_prevue', tomorrowStr);

    let nonAccepteeCount = 0;
    for (const liv of nonAcceptees || []) {
      await pushToAdmin(supabase, {
        title: `⏰ Mission non acceptée — ${liv.transporteur?.nom || '?'}`,
        body:  `Mission du ${liv.date_prevue} assignée mais toujours pas acceptée — vérifie que le transporteur l'a bien vue.`,
        tag:   `non-acceptee-${liv.id}`,
      });
      nonAccepteeCount++;
    }
    if (nonAccepteeCount) report.missionsNonAcceptees = nonAccepteeCount;
  } catch (e) {
    console.error('[Cron missions non acceptées]', e.message);
  }

  // ── 3. Retards de récupération ───────────────────────────────────────────────
  // Récupérations dont la date prévue est passée et qui ne sont pas encore faites.
  try {
    const { data: retards } = await supabase
      .from('livraisons')
      .select('id, date_prevue, reservation_id, reservation:reservations(ref, nom, adresse, email, stripe_customer_id, stripe_payment_intent_id, city_id, source_channel)')
      .eq('type', 'recuperation')
      .in('statut', ['a_faire', 'acceptee'])
      .lt('date_prevue', todayStr);

    let retardCount = 0;
    for (const liv of retards || []) {
      const joursRetard = Math.round((new Date(todayStr) - new Date(liv.date_prevue)) / 86400000);
      const resa = liv.reservation || {};
      // Click & Collect : pas de récupération par un transporteur (le client
      // rapporte l'appareil au point). Une vieille mission qui traînerait ne
      // déclenche ni alerte ici ni, surtout, prélèvement automatique : le
      // retard Click & Collect a son propre bloc ci-dessous (alerte admin
      // seulement, jamais de prélèvement).
      if (resa.source_channel === 'click_collect') continue;

      await pushToAdmin(supabase, {
        title: `🚨 Retard récupération — ${resa.nom || '?'} (${joursRetard}j)`,
        body:  `Récup. prévue le ${liv.date_prevue}, non effectuée. Dossier ${resa.ref || '?'}.`,
        tag:   `retard-${liv.id}`,
      });
      retardCount++;

      // Prélèvement automatique si explicitement activé et client Stripe connu
      if (process.env.AUTO_LATE_CHARGE !== 'true') continue;
      if (!resa.stripe_customer_id || !process.env.STRIPE_SECRET_KEY) continue;

      try {
        const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
        const methods = await stripe.paymentMethods.list({ customer: resa.stripe_customer_id, type: 'card' });
        if (!methods.data.length) {
          // Jusqu'ici silencieux : le système pouvait laisser croire à Aly
          // qu'il gérait le retard tout seul, alors qu'aucune carte n'est
          // enregistrée pour ce client — aucun prélèvement ne partira jamais.
          await pushToAdmin(supabase, {
            title: `❌ Retard non facturable — ${resa.nom || '?'}`,
            body:  `Aucune carte enregistrée pour ce client — le prélèvement automatique de retard est impossible. Contacte-le manuellement.`,
            // Audit 2026-08-06 M2 : todayStr dans le tag créait une nouvelle
            // notification chaque jour pour le même problème non résolu.
            tag:   `retard-non-facturable-${liv.id}`,
          });
          continue;
        }

        const amountCents = dailyRate(joursRetard, pricing) * 100;
        const desc = `${joursRetard}j de retard — prélèvement auto ${(amountCents / 100).toFixed(2)} €`;

        // Vérifier l'existence d'un incident AVANT de créer le PaymentIntent.
        // Sans ce garde-fou, l'idempotencyKey change chaque jour (joursRetard
        // s'incrémente) → Stripe crée un nouveau PI chaque matin → double
        // facturation dès le 2ème jour de retard.
        const { data: existInc } = await supabase.from('incidents').select('id').eq('reservation_id', liv.reservation_id).eq('type', 'retard').neq('statut', 'rembourse').maybeSingle();
        if (existInc) {
          await supabase.from('incidents').update({ description: desc, montant_facture_cents: amountCents }).eq('id', existInc.id);
          continue;
        }

        const idempotencyKey = `retard-${liv.id}-${todayStr}`;
        const intent = await stripe.paymentIntents.create({
          amount:         amountCents,
          currency:       'eur',
          customer:       resa.stripe_customer_id,
          payment_method: methods.data[0].id,
          off_session:    true,
          confirm:        true,
          description:    `Loc'Air — Retard restitution ${joursRetard}j · ${(resa.nom || '').slice(0, 100)}`,
          metadata:       { type: 'retard', jours: String(joursRetard), reservation_id: String(liv.reservation_id) },
        }, { idempotencyKey });
        // CRITIQUE : vérifier l'insert avant de continuer — si la DB échoue
        // après que Stripe a débité, le prochain passage du cron recrée un PI
        // (idempotencyKey change chaque jour) et double-prélève le client.
        const { error: incInsertErr } = await supabase.from('incidents').insert({ city_id: resa.city_id || null, reservation_id: liv.reservation_id, type: 'retard', description: desc, montant_facture_cents: amountCents, statut: 'retard_a_facturer' });
        if (incInsertErr) {
          console.error('[Cron retard] CRITIQUE — PI prélevé mais incident non enregistré', intent.id, incInsertErr.message);
          const cancelled = await stripe.paymentIntents.cancel(intent.id).then(() => true).catch(e3 => { console.error('[Cron retard cancel]', e3.message); return false; });
          if (!cancelled) {
            // Cancel échoué : forcer un incident minimal pour que le garde-fou
            // du lendemain (existInc) détecte ce prélèvement et n'en recrée pas un.
            await supabase.from('incidents').insert({ city_id: resa.city_id || null, reservation_id: liv.reservation_id, type: 'retard', description: `[UNCANCELLED PI: ${intent.id}] ${desc}`, montant_facture_cents: amountCents, statut: 'retard_a_facturer' }).catch(e4 => console.error('[Cron retard incident fallback]', e4.message));
          }
          await pushToAdmin(supabase, {
            title: '🚨 Erreur critique — prélèvement retard non tracé',
            body: `PI ${intent.id} (résa ${liv.reservation_id}) ${cancelled ? 'annulé' : 'NON annulé — risque double prélèvement'}. Vérifie immédiatement.`,
            tag: `retard-critique-${liv.id}`,
          }).catch(() => {});
          continue;
        }
        console.log('[Cron retard] Prélèvement', intent.id, 'pour reservation', liv.reservation_id);
      } catch (stripeErr) {
        console.error('[Cron retard Stripe]', stripeErr.message, 'reservation', liv.reservation_id);
        // Jusqu'ici, un prélèvement refusé (carte expirée, plafond atteint...)
        // ne se voyait que dans les logs Vercel — Aly pouvait croire que le
        // système avait bien récupéré l'argent alors que rien n'a été
        // prélevé. Alerte explicite + trace en incident pour un suivi manuel.
        await pushToAdmin(supabase, {
          title: `❌ Prélèvement retard échoué — ${resa.nom || '?'}`,
          body:  `Le prélèvement automatique de ${joursRetard}j de retard a échoué (${(stripeErr.message || 'carte refusée').slice(0, 200)}). Contacte le client pour régulariser manuellement.`,
          // Audit 2026-08-06 M2 : même correction que retard-non-facturable —
          // sans todayStr, la même notification est mise à jour (badge stable).
          tag:   `retard-stripe-echec-${liv.id}`,
        });
        const failDesc = `Prélèvement automatique de retard échoué (${joursRetard}j) : ${(stripeErr.message || '').slice(0, 300)}`;
        const failAmt  = dailyRate(joursRetard, pricing) * 100;
        const { data: existIncFail } = await supabase.from('incidents').select('id').eq('reservation_id', liv.reservation_id).eq('type', 'retard').in('statut', ['retard_a_facturer', 'nouveau']).maybeSingle();
        if (existIncFail) {
          await supabase.from('incidents').update({ description: failDesc, montant_facture_cents: failAmt }).eq('id', existIncFail.id).catch(e2 => console.error('[Cron retard Stripe incident]', e2.message));
        } else {
          await supabase.from('incidents').insert({ city_id: resa.city_id || null, reservation_id: liv.reservation_id, type: 'retard', description: failDesc, montant_facture_cents: failAmt, statut: 'nouveau' }).catch(e2 => console.error('[Cron retard Stripe incident]', e2.message));
        }
      }
    }
    if (retardCount) report.retards = retardCount;
  } catch (e) {
    console.error('[Cron retards]', e.message);
  }

  // ── Retards de livraison (parallèle au bloc 3 ci-dessus) ─────────────
  // Seule la récupération en retard était détectée — une livraison jamais
  // effectuée (client sans climatiseur, technicien qui n'y est jamais allé)
  // n'était jusqu'ici découverte que si le client appelait lui-même. Pas de
  // prélèvement automatique ici : ça ne concerne que le retard de
  // restitution à la récupération (voir bloc 3).
  try {
    const { data: retardsLivraison } = await supabase
      .from('livraisons')
      .select('id, date_prevue, reservation:reservations(ref, nom, source_channel)')
      .eq('type', 'livraison')
      .in('statut', ['a_faire', 'acceptee'])
      .lt('date_prevue', todayStr);

    let retardLivraisonCount = 0;
    for (const liv of retardsLivraison || []) {
      const joursRetard = Math.round((new Date(todayStr) - new Date(liv.date_prevue)) / 86400000);
      const resa = liv.reservation || {};
      // Click & Collect : personne ne livre, le client vient au point.
      if (resa.source_channel === 'click_collect') continue;
      await pushToAdmin(supabase, {
        title: `🚨 Retard livraison — ${resa.nom || '?'} (${joursRetard}j)`,
        body:  `Livraison prévue le ${liv.date_prevue}, non effectuée. Dossier ${resa.ref || '?'}.`,
        tag:   `retard-livraison-${liv.id}`,
      });
      retardLivraisonCount++;
    }
    if (retardLivraisonCount) report.retardsLivraison = retardLivraisonCount;
  } catch (e) {
    console.error('[Cron retards livraison]', e.message);
  }

  // ── 3ter. Click & Collect : appareil pas rendu à temps ─────────────────
  // Règles des CGV (article « Click & Collect », décidées par le propriétaire
  // le 20/11/2026) :
  //   - retour possible jusqu'à la fermeture du point le jour de fin
  //     (date_fin, repoussée par chaque prolongation payée) ;
  //   - ensuite, jours 1 à 7 : chaque jour de retard = un jour de location
  //     en plus, au tarif Click & Collect, prélevé sur la carte enregistrée
  //     au paiement (si AUTO_LATE_CHARGE=true sur Vercel, sinon alerte admin
  //     seulement) + un SMS chaque jour au client ;
  //   - au-delà de 7 jours : appareil « non rendu ». Plus de prélèvement
  //     automatique : l'admin est alerté pour facturer la valeur de
  //     remplacement (sur justificatif) et porter plainte.
  // Sans retrait confirmé (remis_at vide), jamais de prélèvement : alerte seulement.
  try {
    const { data: ccNonRendus, error: ccErr } = await supabase
      .from('reservations')
      .select('id, ref, prenom, nom, tel, lang, city_id, quantite, stripe_customer_id, date_fin, point_retrait_id, adresse, remis_at, rendu_at, source')
      .eq('source_channel', 'click_collect')
      .eq('statut', 'confirmee')
      .is('rendu_at', null)
      .lt('date_fin', todayStr)
      .limit(200);
    if (ccErr) {
      if (ccErr.code === '42703' || /does not exist/i.test(ccErr.message || '')) report.ccRetoursNonSuivis = 'migration rendu_at à passer';
      else throw ccErr;
    } else {
      const { montantProlongationCC } = require('./_lib/prolongCC');
      const { calcTieredPrice } = require('./_lib/pricing');
      const pricingCC = await getPricingConfig(supabase);
      const jourCents = montantProlongationCC(calcTieredPrice(1, pricingCC) * 100, pricingCC); // 1 jour au tarif Click & Collect
      // Minuit à Nice (pas à Londres) : sinon, entre 0 h et 2 h, le retard du jour était facturé une 2e fois.
      const debutJour = require('./_lib/dates').debutJourParisISO(todayStr);
      let ccRetard = 0, ccFactures = 0;
      for (const r of ccNonRendus || []) {
        if (r.source === 'site_prolongation') continue; // la fiche d'origine porte le suivi
        const joursRetard = Math.round((new Date(todayStr) - new Date(r.date_fin)) / 86400000);
        const point = String(r.adresse || '').replace(/^CLICK & COLLECT — /, '').split(' — ')[0];
        ccRetard++;
        if (!r.remis_at) {
          await pushToAdmin(supabase, { title: `⚠️ Click & Collect — retrait jamais confirmé — ${r.nom || '?'}`,
            body: `Location finie le ${r.date_fin} (point ${point}) sans retrait ni retour confirmés. Dossier ${r.ref || '?'} — vérifier avec le point.`, tag: `cc-retour-retard-${r.id}` });
          continue;
        }
        if (joursRetard > 7) {
          await pushToAdmin(supabase, { title: `🚨 Click & Collect — appareil NON RENDU — ${r.nom || '?'} (${joursRetard}j)`,
            body: `Plus de 7 jours de retard (retour prévu le ${r.date_fin}, point ${point}). Dossier ${r.ref || '?'}${r.tel ? ' · ' + r.tel : ''}. Selon les CGV : facturer la valeur de remplacement sur justificatif et porter plainte.`, tag: `cc-non-rendu-${r.id}` });
          continue;
        }
        // une seule fois par jour : déjà traité aujourd'hui ?
        const { data: dejaJour } = await supabase.from('email_log').select('id').eq('reservation_id', r.id).eq('scenario', 'cc_retard').gte('created_at', debutJour).limit(1);
        if (dejaJour && dejaJour.length) continue;
        const qte = Math.max(1, r.quantite || 1), montant = jourCents * qte;
        const l = r.lang === 'en' || r.lang === 'es' ? r.lang : 'fr';
        const Tx = (fr, en, es) => (l === 'en' ? en : l === 'es' ? es : fr);
        const eur = (c) => (c / 100).toFixed(2).replace('.', l === 'en' ? '.' : ',') + ' €';
        let facture = false;
        if (process.env.AUTO_LATE_CHARGE === 'true' && r.stripe_customer_id && process.env.STRIPE_SECRET_KEY) {
          try {
            const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
            const methods = await stripe.paymentMethods.list({ customer: r.stripe_customer_id, type: 'card' });
            if (methods.data.length) {
              const intent = await stripe.paymentIntents.create({
                amount: montant, currency: 'eur', customer: r.stripe_customer_id, payment_method: methods.data[0].id,
                off_session: true, confirm: true,
                description: `Loc'Air — Click & Collect, jour ${joursRetard} de retard · ${r.ref || ''}`,
                metadata: { type: 'retard_cc', jour: String(joursRetard), reservation_id: String(r.id) },
              }, { idempotencyKey: `cc-retard-${r.id}-${todayStr}` });
              await supabase.from('incidents').insert({ city_id: r.city_id || null, reservation_id: r.id, type: 'retard', description: `Click & Collect — jour ${joursRetard} de retard facturé (${eur(montant)}) · ${intent.id}`, montant_facture_cents: montant, statut: 'resolu' });
              facture = true; ccFactures++;
            }
          } catch (eStripe) {
            console.error('[Cron retard CC]', r.ref, eStripe.message);
            await pushToAdmin(supabase, { title: `❌ Retard Click & Collect non prélevé — ${r.nom || '?'}`, body: `Dossier ${r.ref || '?'} : ${eStripe.message}. À facturer à la main.`, tag: `cc-retard-echec-${r.id}` }).catch(() => {});
          }
        }
        if (!facture) {
          await pushToAdmin(supabase, { title: `🚨 Click & Collect — appareil pas rendu — ${r.nom || '?'} (${joursRetard}j)`,
            body: `Retour prévu le ${r.date_fin} au point ${point}. Dossier ${r.ref || '?'}${r.tel ? ' · ' + r.tel : ''}. Jour ${joursRetard}/7 : ${eur(montant)} à facturer (prélèvement automatique ${process.env.AUTO_LATE_CHARGE === 'true' ? 'impossible' : 'désactivé'}).`, tag: `cc-retour-retard-${r.id}` });
        }
        // SMS du jour au client
        // Pas de lien « prolonger » : une location dont la date de fin est
        // passée ne peut plus être prolongée (prolong-lookup.js la refuse).
        const dfin = r.date_fin.split('-').reverse().join('/');
        const sms = qte > 1
          ? Tx(`Loc'Air : vos ${qte} climatiseurs devaient être rendus le ${dfin}. Votre location continue : jour ${joursRetard} de retard, ${eur(montant)} par jour pour les ${qte}. Rapportez-les au point ${point}. Une question ? 06 63 79 87 56`,
            `Loc'Air: your ${qte} air conditioners were due back on ${dfin}. Your rental continues: day ${joursRetard} late, ${eur(montant)} a day for all ${qte}. Bring them back to ${point}. Questions? +33 6 63 79 87 56`,
            `Loc'Air: tus ${qte} aparatos debían devolverse el ${dfin}. Tu alquiler continúa: día ${joursRetard} de retraso, ${eur(montant)} al día por los ${qte}. Devuélvelos en ${point}. ¿Dudas? +33 6 63 79 87 56`)
          : Tx(`Loc'Air : votre climatiseur devait être rendu le ${dfin}. Votre location continue : jour ${joursRetard} de retard, ${eur(montant)} par jour. Rapportez-le au point ${point}. Une question ? 06 63 79 87 56`,
            `Loc'Air: your air conditioner was due back on ${dfin}. Your rental continues: day ${joursRetard} late, ${eur(montant)} a day. Bring it back to ${point}. Questions? +33 6 63 79 87 56`,
            `Loc'Air: tu aire acondicionado debía devolverse el ${dfin}. Tu alquiler continúa: día ${joursRetard} de retraso, ${eur(montant)} al día. Devuélvelo en ${point}. ¿Dudas? +33 6 63 79 87 56`);
        if (r.tel) await sendBrevoSms({ to: r.tel, content: sms }).catch(() => {});
        await supabase.from('email_log').insert({ reservation_id: r.id, scenario: 'cc_retard', canal: 'sms', destinataire: r.tel || null, modele: 'cc_retard', statut: 'envoye', contenu: sms }).then(() => {}, () => {});
      }
      if (ccRetard) report.ccRetoursEnRetard = ccRetard;
      if (ccFactures) report.ccRetardsFactures = ccFactures;
    }
  } catch (e) {
    console.error('[Cron retours Click & Collect]', e.message);
  }

  // ── 3bis. Relance des réservations en_attente jamais payées (Module 8) ──────
  // Un panier abandonné sur le site, ou un lien de paiement envoyé par
  // l'admin jamais finalisé, laissait jusqu'ici la réservation en_attente
  // indéfiniment sans jamais relancer le client. email_log
  // (scenario='relance_paiement') sert de mémoire du nombre de relances déjà
  // envoyées à une réservation donnée, sans colonne dédiée — même principe
  // que le marqueur d'alerte de maintenance préventive plus bas.
  try {
    const { data: enAttente } = await supabase
      .from('reservations')
      .select('id, ref, city_id, prenom, nom, email, tel, adresse, date_debut, date_fin, quantite, installation, prix_total_cents, statut, creneau, stripe_customer_id, stripe_payment_intent_id, created_at, source, source_channel, lang, reservation_origine_id')
      .eq('statut', 'en_attente')
      .or('email.not.is.null,tel.not.is.null')
      .limit(500);

    let relanceCount = 0, annuleCount = 0;
    if ((enAttente || []).length && process.env.STRIPE_SECRET_KEY) {
      const stripeRelance = new Stripe(process.env.STRIPE_SECRET_KEY);
      for (const resa of enAttente) {
        // Click & Collect : jamais de relance de paiement (le lien envoyé
        // parle de livraison et d'un détail de prix « à domicile »). Un
        // panier abandonné depuis plus de 2 h est simplement annulé, pour
        // libérer l'appareil du point (le stock d'un point est petit).
        if (resa.source_channel === 'click_collect') {
          if (today - new Date(resa.created_at) < 2 * 3600000) continue;
          if (await annulerPanierClickCollect(supabase, stripeRelance, resa)) annuleCount++;
          continue;
        }
        if (!resa.email && !resa.tel) continue;
        const ageJours = Math.floor((today - new Date(resa.created_at)) / 86400000);
        if (ageJours < 1) continue;

        // Passé 7 jours sans paiement malgré les relances, on arrête les
        // frais : la réservation est annulée, plus aucune relance ne suit.
        if (ageJours >= 7) {
          // .select('id') + vérification du nombre de lignes : si un paiement
          // vient de réussir pile au moment où ce cron tourne (webhook Stripe
          // concurrent), la réservation n'est déjà plus 'en_attente' et cette
          // mise à jour ne touche aucune ligne — sans ce contrôle, le code
          // annulait quand même le PaymentIntent et poussait à Aly une fausse
          // alerte "jamais payée" pour une réservation qui vient d'être payée.
          const { data: annulee } = await supabase
            .from('reservations').update({ statut: 'annulee' }).eq('id', resa.id).eq('statut', 'en_attente').select('id');
          if (!annulee || !annulee.length) continue;
          if (resa.stripe_payment_intent_id) {
            await stripeRelance.paymentIntents.cancel(resa.stripe_payment_intent_id).catch(e =>
              console.error('[Cron annulation PI cancel]', resa.stripe_payment_intent_id, e.message)
            );
          }
          await pushToAdmin(supabase, {
            title: `⏳ Réservation annulée (jamais payée) — ${resa.ref || '?'}`,
            body:  `${resa.prenom || ''} ${resa.nom || ''} — en attente depuis ${ageJours}j sans paiement, annulée automatiquement.`,
            tag:   `en-attente-annulee-${resa.id}`,
          });
          annuleCount++;
          continue;
        }

        // sendReservationPaymentLink écrit une ligne email_log PAR CANAL
        // (sms + email) dès que la réservation a les deux (cas normal —
        // email obligatoire à la réservation, tel presque toujours renseigné
        // aussi) : compter les lignes brutes comptait donc 2 pour une seule
        // relance envoyée, et nbRelances passait direct à 2 sans jamais valoir
        // 1 — la 2e relance (condition nbRelances===1) ne se déclenchait
        // alors plus jamais. On compte le nombre de JOURS distincts où une
        // relance a réussi (le cron n'en envoie qu'une par jour) plutôt que
        // le nombre de lignes.
        const { data: relanceLogs } = await supabase
          .from('email_log').select('created_at')
          .eq('reservation_id', resa.id).eq('scenario', 'relance_paiement').eq('statut', 'envoye');
        const nbRelances = new Set((relanceLogs || []).map(l => String(l.created_at).slice(0, 10))).size;

        // 1re relance à J+1, 2e à J+3 — jamais plus d'une relance par jour
        // (le compteur ne progresse qu'après un envoi réussi : un échec Brevo
        // ponctuel — quota, 5xx — ne doit pas bloquer la relance suivante, ni
        // faire annuler la réservation à J+7 alors qu'aucun lien n'est
        // jamais arrivé au client).
        const doitRelancer = (nbRelances === 0 && ageJours >= 1) || (nbRelances === 1 && ageJours >= 3);
        if (!doitRelancer) continue;

        const result = await sendReservationPaymentLink(supabase, stripeRelance, resa, { scenario: 'relance_paiement', rappel: true, preferSms: true });
        if (result.ok) relanceCount++;
        else console.error('[Cron relance paiement]', result.error, 'reservation', resa.id);
      }
    }
    if (relanceCount) report.relancesPaiement = relanceCount;
    if (annuleCount) report.enAttenteAnnulees = annuleCount;
  } catch (e) {
    console.error('[Cron relances paiement]', e.message);
  }

  // ── 4. Maintenance préventive ─────────────────────────────────────────────────
  // Appareil ayant dépassé le seuil de locations → on demande à l'admin,
  // jamais de passage automatique en maintenance (retirer un climatiseur du
  // stock disponible a un vrai impact, ce n'est pas au cron de décider seul).
  // Le comptage total de locations d'un appareil ne redescend jamais — sans
  // garde-fou, la même question reviendrait chaque jour indéfiniment tant que
  // rien n'a changé : on ne redemande donc que si aucune alerte n'a encore
  // été envoyée depuis la dernière fois que l'appareil est revenu disponible.
  const ALERTE_MAINTENANCE_MARQUEUR = 'Seuil de maintenance standard atteint';
  try {
    const SEUIL = parseInt(process.env.MAINTENANCE_SEUIL) || 15;
    const { data: appareils } = await supabase
      .from('appareils').select('id, numero, city_id, localisation').eq('statut', 'disponible');

    let maintenanceCount = 0;
    for (const app of appareils || []) {
      // Try/catch PAR appareil : recordMouvement relance une exception sur
      // erreur DB (ex. panne transitoire Supabase) — sans ce filet, un seul
      // appareil en échec coupait la vérification de TOUS les appareils
      // suivants de la liste ce jour-là, silencieusement (seul le compteur
      // 'catch' englobant plus bas aurait loggé, sans jamais reprendre).
      try {
        const { count } = await supabase
          .from('reservation_appareils').select('id', { count: 'exact', head: true })
          .eq('appareil_id', app.id);
        if ((count || 0) < SEUIL) continue;

        const [{ data: derniereAlerte }, { data: dernierRetourDispo }] = await Promise.all([
          supabase.from('appareil_mouvements').select('created_at')
            .eq('appareil_id', app.id).eq('type_evenement', 'autre')
            .like('commentaire', `${ALERTE_MAINTENANCE_MARQUEUR}%`)
            .order('created_at', { ascending: false }).limit(1).maybeSingle(),
          supabase.from('appareil_mouvements').select('created_at')
            .eq('appareil_id', app.id).eq('nouveau_statut', 'disponible')
            .order('created_at', { ascending: false }).limit(1).maybeSingle(),
        ]);
        const dejaAlerte = derniereAlerte && (!dernierRetourDispo || derniereAlerte.created_at > dernierRetourDispo.created_at);
        if (dejaAlerte) continue;

        // Ne change ni le statut ni la localisation (nouveauStatut/nouvelleLocalisation
        // repassent la valeur déjà en place) : juste une trace pour ne pas
        // reposer la même question chaque jour.
        await recordMouvement(supabase, {
          appareilId: app.id, typeEvenement: 'autre', nouvelleLocalisation: app.localisation,
          utilisateur: 'systeme',
          commentaire: `${ALERTE_MAINTENANCE_MARQUEUR} (${count} locations, seuil ${SEUIL}).`,
        });
        await pushToAdmin(supabase, {
          title: `🔧 Climatiseur #${app.numero} — maintenance standard ?`,
          body:  `${count} locations effectuées. Fais la maintenance standard et garde-le disponible, ou passe-le en maintenance depuis le Stock.`,
          tag:   `maintenance-${app.id}`,
        });
        maintenanceCount++;
      } catch (e) {
        console.error(`[Cron maintenance] appareil #${app.id}`, e.message);
      }
    }
    if (maintenanceCount) report.maintenance = maintenanceCount;
  } catch (e) {
    console.error('[Cron maintenance]', e.message);
  }

  // ── 4bis (contrôle calendaire). Contrôle préventif non fait depuis plus de
  // 6 mois — jusqu'ici visible SEULEMENT depuis l'écran "Stock > Entretien",
  // que l'admin doit ouvrir elle-même. Si personne ne pense à le consulter,
  // un climatiseur jamais vérifié depuis plus de 6 mois pouvait rester
  // invisible indéfiniment, contrairement au contrôle par usage ci-dessus,
  // qui a déjà son rappel automatique quotidien (audit automatisations,
  // 2026-08-02). Même garde-fou anti-spam (une seule alerte tant que rien
  // n'a changé depuis).
  const CONTROLE_CALENDAIRE_MARQUEUR = 'Contrôle calendaire dépassé (6 mois)';
  const CONTROLE_MARQUEUR = 'Contrôle préventif effectué';
  const CONTROLE_SEUIL_MOIS = 6;
  try {
    const seuilControleDate = new Date(Date.now() - CONTROLE_SEUIL_MOIS * 30 * 86400000).toISOString();
    const { data: appareilsControle } = await supabase
      .from('appareils').select('id, numero, localisation').eq('statut', 'disponible');

    let controleCalendaireCount = 0;
    for (const app of appareilsControle || []) {
      try {
        const { data: mouvements } = await supabase
          .from('appareil_mouvements').select('type_evenement, commentaire, created_at')
          .eq('appareil_id', app.id).in('type_evenement', ['passage_maintenance', 'autre'])
          .order('created_at', { ascending: false });
        const dernierControle = (mouvements || []).find(m => m.type_evenement === 'passage_maintenance' || (m.commentaire || '').startsWith(CONTROLE_MARQUEUR));
        const controleAncien = !dernierControle || dernierControle.created_at < seuilControleDate;
        if (!controleAncien) continue;

        const dejaAlerte = (mouvements || []).find(m => (m.commentaire || '').startsWith(CONTROLE_CALENDAIRE_MARQUEUR));
        // Alerte déjà envoyée depuis le dernier contrôle réel (ou depuis
        // toujours, si aucun contrôle n'a jamais eu lieu) : ne pas reposer la
        // même question chaque jour.
        if (dejaAlerte && (!dernierControle || dejaAlerte.created_at > dernierControle.created_at)) continue;

        await recordMouvement(supabase, {
          appareilId: app.id, typeEvenement: 'autre', nouvelleLocalisation: app.localisation,
          utilisateur: 'systeme',
          commentaire: `${CONTROLE_CALENDAIRE_MARQUEUR}${dernierControle ? ` (dernier contrôle le ${dernierControle.created_at.slice(0, 10)})` : ' (jamais contrôlé)'}.`,
        });
        await pushToAdmin(supabase, {
          title: `🔧 Climatiseur #${app.numero} — contrôle préventif dû`,
          body:  dernierControle
            ? `Dernier contrôle le ${dernierControle.created_at.slice(0, 10)}, plus de ${CONTROLE_SEUIL_MOIS} mois. Vérifie-le depuis l'onglet Stock > Entretien.`
            : `Jamais contrôlé depuis son ajout au parc. Vérifie-le depuis l'onglet Stock > Entretien.`,
          tag:   `controle-calendaire-${app.id}`,
        });
        controleCalendaireCount++;
      } catch (e) {
        console.error(`[Cron contrôle calendaire] appareil #${app.id}`, e.message);
      }
    }
    if (controleCalendaireCount) report.controleCalendaire = controleCalendaireCount;
  } catch (e) {
    console.error('[Cron contrôle calendaire]', e.message);
  }

  // ── 4bis. Maintenance dépassée / appareil bloqué trop longtemps (Module 6,
  // Partie 12) ─────────────────────────────────────────────────────────────────
  // Un appareil en panne/maintenance/nettoyage depuis plus de X jours sans
  // avoir été résolu bloque du stock sans que personne ne s'en aperçoive.
  try {
    const SEUIL_JOURS = parseInt(process.env.MAINTENANCE_BLOQUEE_SEUIL_JOURS) || 7;
    const seuilDate = new Date(Date.now() - SEUIL_JOURS * 86400000).toISOString();
    const { data: bloques } = await supabase
      .from('appareils').select('id, numero, statut, city_id')
      .in('statut', ['panne', 'maintenance', 'nettoyage']);

    let bloqueCount = 0;
    for (const app of bloques || []) {
      // Dernier mouvement de CET appareil : depuis quand est-il dans cet état ?
      const { data: dernier } = await supabase
        .from('appareil_mouvements').select('created_at')
        .eq('appareil_id', app.id).order('created_at', { ascending: false }).limit(1).maybeSingle();
      if (!dernier || dernier.created_at > seuilDate) continue;

      const joursBloque = Math.round((Date.now() - new Date(dernier.created_at).getTime()) / 86400000);
      await pushToAdmin(supabase, {
        title: `⏳ Appareil #${app.numero} bloqué depuis ${joursBloque}j`,
        body:  `Statut "${app.statut}" sans changement depuis ${joursBloque} jours — vérifie si une action est nécessaire.`,
        tag:   `bloque-${app.id}`,
      });
      bloqueCount++;
    }
    if (bloqueCount) report.appareils_bloques = bloqueCount;
  } catch (e) {
    console.error('[Cron appareils bloqués]', e.message);
  }

  // ── 4quater. Incidents ouverts sans suite depuis trop longtemps ────────────
  // Un incident 'nouveau'/'en_analyse' (y compris celui créé automatiquement
  // quand un transporteur signale un problème sur une mission — client
  // absent, accès impossible... voir transporteur-action.js) ne remontait
  // jusqu'ici que dans un chiffre global du rapport hebdomadaire du lundi :
  // jamais signalé individuellement. Un incident oublié depuis 3 semaines
  // pouvait donc rester invisible entre deux lundis.
  try {
    const SEUIL_INCIDENT_JOURS = parseInt(process.env.INCIDENT_ANCIEN_SEUIL_JOURS) || 3;
    const seuilIncidentDate = new Date(Date.now() - SEUIL_INCIDENT_JOURS * 86400000).toISOString();
    const { data: incidentsAnciens } = await supabase
      .from('incidents')
      .select('id, type, created_at, reservation:reservations(ref, nom)')
      .in('statut', INCIDENT_OPEN_STATUSES)
      .lt('created_at', seuilIncidentDate);

    let incidentAncienCount = 0;
    for (const inc of incidentsAnciens || []) {
      const joursOuvert = Math.round((Date.now() - new Date(inc.created_at).getTime()) / 86400000);
      const resa = inc.reservation || {};
      await pushToAdmin(supabase, {
        title: `🧯 Incident ouvert depuis ${joursOuvert}j — ${resa.nom || '?'}`,
        body:  `Type "${inc.type}", dossier ${resa.ref || '?'} — toujours sans suite depuis ${joursOuvert} jours.`,
        tag:   `incident-ancien-${inc.id}`,
      });
      incidentAncienCount++;
    }
    if (incidentAncienCount) report.incidentsAnciens = incidentAncienCount;
  } catch (e) {
    console.error('[Cron incidents anciens]', e.message);
  }

  // ── 4quinquies. Virements transporteur en attente depuis trop longtemps ────
  // Visible jusqu'ici seulement en agrégat dans le rapport hebdomadaire du
  // lundi — un transporteur qui demandait un virement le mardi pouvait
  // attendre presque une semaine avant qu'Aly ne le remarque.
  try {
    const SEUIL_VIREMENT_JOURS = parseInt(process.env.VIREMENT_ANCIEN_SEUIL_JOURS) || 3;
    const seuilVirementDate = new Date(Date.now() - SEUIL_VIREMENT_JOURS * 86400000).toISOString();
    const { data: virementsAnciens } = await supabase
      .from('virements')
      .select('id, montant_cents, created_at, transporteur:transporteurs(nom)')
      .eq('statut', 'demande')
      .lt('created_at', seuilVirementDate);

    let virementAncienCount = 0;
    for (const v of virementsAnciens || []) {
      const joursAttente = Math.round((Date.now() - new Date(v.created_at).getTime()) / 86400000);
      await pushToAdmin(supabase, {
        title: `💶 Virement en attente depuis ${joursAttente}j — ${v.transporteur?.nom || '?'}`,
        body:  `Demande de ${(v.montant_cents / 100).toFixed(2)} € toujours pas versée.`,
        tag:   `virement-ancien-${v.id}`,
      });
      virementAncienCount++;
    }
    if (virementAncienCount) report.virementsAnciens = virementAncienCount;
  } catch (e) {
    console.error('[Cron virements anciens]', e.message);
  }

  // ── 4sexies. Virements PARTENAIRE en attente depuis trop longtemps ─────────
  // Même filet que pour les transporteurs ci-dessus — jusqu'ici totalement
  // absent côté partenaires, une demande pouvait attendre indéfiniment sans
  // qu'Aly ne le sache jamais (audit automatisations, 2026-08-02).
  try {
    const SEUIL_VIREMENT_JOURS = parseInt(process.env.VIREMENT_ANCIEN_SEUIL_JOURS) || 3;
    const seuilVirementDate = new Date(Date.now() - SEUIL_VIREMENT_JOURS * 86400000).toISOString();
    const { data: virementsPartenaireAnciens } = await supabase
      .from('partenaire_virements')
      .select('id, montant_cents, created_at, partenaire:partenaires(nom)')
      .eq('statut', 'demande')
      .lt('created_at', seuilVirementDate);

    let virementPartenaireAncienCount = 0;
    for (const v of virementsPartenaireAnciens || []) {
      const joursAttente = Math.round((Date.now() - new Date(v.created_at).getTime()) / 86400000);
      await pushToAdmin(supabase, {
        title: `💶 Virement partenaire en attente depuis ${joursAttente}j — ${v.partenaire?.nom || '?'}`,
        body:  `Demande de ${(v.montant_cents / 100).toFixed(2)} € toujours pas versée.`,
        tag:   `virement-partenaire-ancien-${v.id}`,
      });
      virementPartenaireAncienCount++;
    }
    if (virementPartenaireAncienCount) report.virementsPartenaireAnciens = virementPartenaireAncienCount;
  } catch (e) {
    console.error('[Cron virements partenaire anciens]', e.message);
  }

  // ── 4septies. Devis entreprise envoyé sans réponse depuis trop longtemps ──
  // Jusqu'ici un devis pouvait rester "envoyé" indéfiniment sans jamais
  // rappeler à Aly de relancer le client — perte potentielle de revenus B2B
  // (audit automatisations, 2026-08-02). Filtre sur envoye_at (pas
  // created_at, corrigé le 2026-09-16) : un devis resté en brouillon avant
  // d'être envoyé n'affiche plus un délai déjà écoulé dès l'envoi.
  try {
    const SEUIL_DEVIS_JOURS = parseInt(process.env.DEVIS_ANCIEN_SEUIL_JOURS) || 5;
    const seuilDevisDate = new Date(Date.now() - SEUIL_DEVIS_JOURS * 86400000).toISOString();
    const { data: devisAnciens } = await supabase
      .from('devis')
      .select('id, raison_sociale, prix_propose_cents, envoye_at')
      .eq('statut', 'envoye')
      .lt('envoye_at', seuilDevisDate);

    let devisAncienCount = 0;
    for (const d of devisAnciens || []) {
      const joursEnvoi = Math.round((Date.now() - new Date(d.envoye_at).getTime()) / 86400000);
      await pushToAdmin(supabase, {
        title: `📋 Devis sans réponse depuis ${joursEnvoi}j — ${d.raison_sociale || '?'}`,
        body:  `Devis de ${(d.prix_propose_cents / 100).toFixed(2)} € envoyé, toujours sans réponse — pense à relancer.`,
        tag:   `devis-ancien-${d.id}`,
      });
      devisAncienCount++;
    }
    if (devisAncienCount) report.devisAnciens = devisAncienCount;
  } catch (e) {
    console.error('[Cron devis anciens]', e.message);
  }

  // ── 4octies. Devis envoyé jamais répondu → expire automatiquement ────────
  // Le statut "expiré" existait dans le schéma mais rien ne l'attribuait
  // jamais (ni bouton, ni automatisation) — un devis sans réponse restait
  // rappelé chaque jour indéfiniment (bloc précédent), sans jamais se
  // refermer tout seul (audit du 2026-09-16). Seuil volontairement bien plus
  // long que le rappel (45j vs 5j) : le but est de cesser de relancer une
  // opportunité manifestement morte, jamais de fermer trop tôt une vraie
  // négociation en cours.
  try {
    const SEUIL_EXPIRE_JOURS = parseInt(process.env.DEVIS_EXPIRE_SEUIL_JOURS) || 45;
    const seuilExpireDate = new Date(Date.now() - SEUIL_EXPIRE_JOURS * 86400000).toISOString();
    const { data: devisExpires, error: expireErr } = await supabase
      .from('devis')
      .update({ statut: 'expire' })
      .eq('statut', 'envoye')
      .lt('envoye_at', seuilExpireDate)
      .select('id, raison_sociale');
    if (expireErr) throw expireErr;
    if (devisExpires && devisExpires.length) {
      report.devisExpires = devisExpires.length;
      await pushToAdmin(supabase, {
        title: `📋 ${devisExpires.length} devis marqué${devisExpires.length > 1 ? 's' : ''} expiré${devisExpires.length > 1 ? 's' : ''}`,
        body:  `Sans réponse depuis plus de ${SEUIL_EXPIRE_JOURS} jours : ${devisExpires.map(d => d.raison_sociale || '?').join(', ')}. Rouvre-le si le client revient.`,
        tag:   'devis-expires-auto',
      });
    }
  } catch (e) {
    console.error('[Cron devis expiration auto]', e.message);
  }

  // ── 4octies. Dossier assurance déclaré sans suite depuis trop longtemps ───
  // Rien ne surveillait jusqu'ici si l'assureur répond/rembourse un sinistre
  // déclaré — de l'argent dû à Loc'Air pouvait rester bloqué sans qu'Aly n'y
  // repense (audit automatisations, 2026-08-02).
  try {
    const SEUIL_ASSURANCE_JOURS = parseInt(process.env.ASSURANCE_ANCIEN_SEUIL_JOURS) || 10;
    const seuilAssuranceDate = new Date(Date.now() - SEUIL_ASSURANCE_JOURS * 86400000).toISOString().slice(0, 10);
    const { data: assuranceAnciens } = await supabase
      .from('incidents')
      .select('id, assurance_statut, assurance_date_declaration, assurance_montant_reclame_cents, reservation:reservations(ref, nom)')
      .in('assurance_statut', ['declare', 'en_attente_reponse'])
      .lt('assurance_date_declaration', seuilAssuranceDate);

    let assuranceAncienCount = 0;
    for (const inc of assuranceAnciens || []) {
      const joursDeclare = Math.round((Date.now() - new Date(inc.assurance_date_declaration).getTime()) / 86400000);
      const resa = inc.reservation || {};
      await pushToAdmin(supabase, {
        title: `🛡️ Dossier assurance sans réponse depuis ${joursDeclare}j — ${resa.nom || '?'}`,
        body:  `Sinistre déclaré (dossier ${resa.ref || '?'}), toujours sans réponse de l'assureur — pense à relancer.`,
        tag:   `assurance-ancien-${inc.id}`,
      });
      assuranceAncienCount++;
    }
    if (assuranceAncienCount) report.assuranceAnciens = assuranceAncienCount;
  } catch (e) {
    console.error('[Cron assurance anciens]', e.message);
  }

  // ── 4ter. Offre Privilège — Step 1 : détection d'éligibilité ─────────────────
  // Un climatiseur très loué, actuellement chez un client (réservation
  // confirmée dont la période couvre aujourd'hui), peut lui être proposé à
  // l'achat plutôt que récupéré. Ici : uniquement repérer et prévenir
  // l'admin — aucun prix fixé, aucune offre visible côté client, aucun
  // appareil marqué "vendu" (viendra dans une 2e étape).
  //
  // Si un client refuse, l'appareil reste éligible : le client suivant (et
  // tous les suivants) reçoit la même proposition à son tour, en milieu de
  // son propre séjour — jusqu'à ce que l'un d'eux accepte. Une fois accepté
  // une fois pour CET appareil, plus jamais reproposé.
  try {
    const SEUIL_OFFRE = parseInt(process.env.OFFRE_PRIVILEGE_SEUIL) || 30;
    const { data: liens } = await supabase
      .from('reservation_appareils')
      .select('appareil_id, reservation_id, reservation:reservations(statut, date_debut, date_fin)');
    const enLocation = new Map();
    for (const l of (liens || [])) {
      if (l.reservation && l.reservation.statut === 'confirmee'
        && l.reservation.date_debut <= todayStr && l.reservation.date_fin > todayStr) {
        enLocation.set(l.appareil_id, {
          reservationId: l.reservation_id,
          dateDebut: l.reservation.date_debut,
          dateFin: l.reservation.date_fin,
        });
      }
    }

    let offreCount = 0;
    for (const [appareilId, { reservationId, dateDebut, dateFin }] of enLocation) {
      // Milieu de séjour seulement : ni au tout début (le temps d'en
      // profiter un peu), ni tout à la fin (le temps de décider avant la
      // récupération prévue).
      const milieuStr = new Date((new Date(dateDebut).getTime() + new Date(dateFin).getTime()) / 2)
        .toISOString().slice(0, 10);
      if (todayStr < milieuStr) continue;

      const [{ count }, { data: appareilHist }] = await Promise.all([
        supabase.from('reservation_appareils').select('id', { count: 'exact', head: true }).eq('appareil_id', appareilId),
        supabase.from('appareils').select('nb_locations_historique').eq('id', appareilId).maybeSingle(),
      ]);
      // + nb_locations_historique : locations perdues du décompte "actuel"
      // par un échange/réaffectation passé (voir bumpNbLocationsHistorique
      // dans admin-stock.js) — sans ça un appareil souvent échangé
      // n'atteignait jamais le seuil malgré un usage réel suffisant.
      const totalLocations = (count || 0) + (appareilHist?.nb_locations_historique || 0);
      if (totalLocations < SEUIL_OFFRE) continue;

      const { data: offresAppareil } = await supabase
        .from('offres_privilege').select('reservation_id, statut').eq('appareil_id', appareilId);
      // Une fois acceptée par un client, plus jamais reproposée pour cet appareil.
      if ((offresAppareil || []).some(o => o.statut === 'acceptee')) continue;
      // Jamais deux fois pour la même location (mais reproposée au client
      // suivant si celui-ci a refusé — voir commentaire plus haut).
      if ((offresAppareil || []).some(o => o.reservation_id === reservationId)) continue;

      const { data: appareil } = await supabase.from('appareils').select('numero').eq('id', appareilId).maybeSingle();

      // Si OFFRE_PRIVILEGE_PRIX_CENTS est configuré : auto-tarification et email
      // client immédiat (offre visible dans son espace dès maintenant). Sinon :
      // comportement historique (statut "eligible", admin fixe le prix à la main).
      const autoPrixCents = parseInt(process.env.OFFRE_PRIVILEGE_PRIX_CENTS) || 0;
      const statut = autoPrixCents > 0 ? 'proposee' : 'eligible';

      const { error: offInsertErr } = await supabase.from('offres_privilege').insert({
        appareil_id: appareilId, reservation_id: reservationId, nb_locations: totalLocations, statut,
        ...(autoPrixCents > 0 ? { prix_vente_cents: autoPrixCents } : {}),
      });
      // Si l'insert échoue, on n'envoie pas l'email : le prochain passage du
      // cron ne verrait pas d'offre en base et enverrait un double email.
      if (offInsertErr) {
        console.error('[Cron offre privilège insert]', offInsertErr.message, 'appareil', appareilId);
        continue;
      }

      if (autoPrixCents > 0) {
        // Email au client pour lui annoncer l'offre
        const { data: resa } = await supabase.from('reservations')
          .select('email, prenom, ref, lang').eq('id', reservationId).maybeSingle();
        if (resa?.email) {
          try {
            const sig = await getSignature(supabase);
            const prixFormate = (autoPrixCents / 100).toFixed(2).replace('.', ',') + ' €';
            const lang = resa.lang || 'fr';
            const html = withSignature(tplOffrePrivilege({ prenom: resa.prenom, ref: resa.ref, prixFormate, appareilNumero: appareil?.numero, lang }), sig);
            const subject = lang === 'en' ? `⭐ An exclusive offer for you — Order ${resa.ref}`
              : lang === 'zh' ? `⭐ 专属优惠，为您而设 — 订单 ${resa.ref}`
              : lang === 'ru' ? `⭐ Эксклюзивное предложение для вас — Заказ ${resa.ref}`
              : `⭐ Une offre exclusive pour vous — Dossier ${resa.ref}`;
            await sendBrevoEmail({ to: resa.email, subject, html, senderName: sig.nom_expediteur });
            await supabase.from('email_log').insert({
              reservation_id: reservationId, scenario: 'offre_privilege',
              destinataire: resa.email, modele: 'offre_privilege', statut: 'envoye', contenu: html,
            }).then(() => {}, () => {});
          } catch (e) {
            console.error('[Cron offre privilège email]', e.message);
            await supabase.from('email_log').insert({
              reservation_id: reservationId, scenario: 'offre_privilege',
              modele: 'offre_privilege', statut: 'erreur', erreur: String(e.message).slice(0, 500),
            }).then(() => {}, () => {});
          }
        }
        await pushToAdmin(supabase, {
          title: `⭐ Offre Privilège envoyée — climatiseur #${appareil?.numero}`,
          body:  `${totalLocations} locations. Prix fixé à ${(autoPrixCents / 100).toFixed(0)} € — offre visible dans l'espace client et email envoyé.`,
          tag:   `offre-privilege-${appareilId}-${reservationId}`,
        });
      } else {
        await pushToAdmin(supabase, {
          title: `⭐ Climatiseur #${appareil?.numero} — Offre Privilège`,
          body:  `${totalLocations} locations effectuées, actuellement chez un client (milieu de séjour). Fixe un prix pour lui proposer de le garder.`,
          tag:   `offre-privilege-${appareilId}-${reservationId}`,
        });
      }
      offreCount++;
    }
    if (offreCount) report.offres_privilege = offreCount;
  } catch (e) {
    console.error('[Cron offre privilège]', e.message);
  }

  // ── 4quater (bis). Offre Privilège proposée sans réponse depuis trop
  // longtemps — le client peut ignorer complètement l'offre jusqu'à ce que
  // son appareil soit récupéré normalement, sans que rien ne prévienne
  // jamais l'admin qu'il n'a jamais répondu (audit automatisations,
  // 2026-08-02). created_at n'est pas la date de proposition exacte (posé à
  // la détection d'éligibilité, potentiellement avant que l'admin ne fixe
  // un prix), mais reste la meilleure approximation disponible sans nouvelle
  // colonne dédiée.
  try {
    const SEUIL_OFFRE_PROPOSEE_JOURS = parseInt(process.env.OFFRE_PRIVILEGE_PROPOSEE_SEUIL_JOURS) || 5;
    const seuilOffreDate = new Date(Date.now() - SEUIL_OFFRE_PROPOSEE_JOURS * 86400000).toISOString();
    const { data: offresSansReponse } = await supabase
      .from('offres_privilege')
      .select('id, prix_vente_cents, created_at, appareil:appareils(numero)')
      .eq('statut', 'proposee')
      .lt('created_at', seuilOffreDate);

    let offreSansReponseCount = 0;
    for (const o of offresSansReponse || []) {
      const joursProposition = Math.round((Date.now() - new Date(o.created_at).getTime()) / 86400000);
      await pushToAdmin(supabase, {
        title: `⭐ Offre Privilège sans réponse depuis ${joursProposition}j — climatiseur #${o.appareil?.numero ?? '?'}`,
        body:  `Proposée à ${(o.prix_vente_cents / 100).toFixed(2)} €, toujours aucune réponse du client.`,
        tag:   `offre-privilege-sans-reponse-${o.id}`,
      });
      offreSansReponseCount++;
    }
    if (offreSansReponseCount) report.offresPrivilegeSansReponse = offreSansReponseCount;
  } catch (e) {
    console.error('[Cron offre privilège sans réponse]', e.message);
  }

  // ── 5. Alerte stock saturé J+7 ───────────────────────────────────────────────
  // Aucun appareil disponible dans 7 jours → push admin.
  try {
    const { data: cities } = await supabase.from('cities').select('id, name').eq('actif', true);
    for (const city of cities || []) {
      // Try/catch PAR ville : getAvailability relance une exception sur
      // erreur DB — sans ce filet, une erreur transitoire sur UNE ville
      // coupait l'alerte pour toutes les villes suivantes de la liste ce
      // jour-là (silencieux, l'admin ne voit jamais qu'il en manque).
      try {
        const dispo = await getAvailability(supabase, city.id, in7dStr, in8dStr);
        if (dispo === 0) {
          await pushToAdmin(supabase, {
            title: `📦 Stock saturé dans 7 jours — ${city.name}`,
            body:  `Aucun appareil libre le ${in7dStr}. Pensez à activer le mode complet si nécessaire.`,
            tag:   `stock-sature-${city.id}-${in7dStr}`,
          });
          report.stockAlerte = (report.stockAlerte || 0) + 1;
        }
      } catch (e) {
        console.error(`[Cron stock alerte] ville #${city.id}`, e.message);
      }
    }
  } catch (e) {
    console.error('[Cron stock alerte]', e.message);
  }

  // ── 5bis. Filet de sécurité : recalcul quotidien de sold_out ────────────────
  // _auto_sold_out (migration_auto_sold_out.sql) ne se relance que sur des
  // écritures (nouvelle réservation, appareil qui change de statut) — jamais
  // au simple passage de minuit. Une location qui se termine dans la nuit
  // sans qu'aucune autre écriture ne survienne ensuite peut laisser le site
  // bloqué sur "complet" plus longtemps que nécessaire. Ce passage quotidien
  // rattrape ce cas, ville par ville.
  try {
    const { data: citiesForSoldOut } = await supabase.from('cities').select('id').eq('actif', true);
    for (const city of citiesForSoldOut || []) {
      try {
        await supabase.rpc('_auto_sold_out', { p_city_id: city.id });
        await notifyIfSoldOut(supabase, city.id);
      } catch (e) {
        console.error(`[Cron sold_out refresh city=${city.id}]`, e.message);
      }
    }
  } catch (e) {
    console.error('[Cron sold_out refresh]', e.message);
  }

  // ── 6. Emails client automatisés (J-14, J-3, J-1, avant fin de location,
  // rappel récupération) — fenêtres dans _lib/emailSchedule.js, garantie
  // "jamais deux fois" + historique dans _lib/emailEngine.js. Les données de
  // la réservation sont relues ici, au moment de l'envoi, jamais figées à
  // l'avance. Les scénarios événementiels (confirmation, post-installation,
  // fin de location) se déclenchent ailleurs (webhook Stripe, actions
  // transporteur), pas dans cette boucle.
  try {
    const in14d = new Date(today); in14d.setDate(in14d.getDate() + 14);
    const in14dStr = in14d.toISOString().slice(0, 10);

    const { data: candidats } = await supabase
      .from('reservations')
      .select('id, statut, date_debut, date_fin, prenom, tel, ref, lang, email, city_id, source, source_channel, reservation_origine_id')
      .eq('statut', 'confirmee')
      .lte('date_debut', in14dStr)
      .gte('date_fin', todayStr)
      .limit(500);

    // Regroupe par client (même ville + même email) pour détecter les fiches
    // supplantées par une prolongation plus récente — voir isSupersededReservation
    // (_lib/emailSchedule.js). Sans ça, une réservation "d'origine" restée
    // 'confirmee' pour toujours après une prolongation recevrait les mêmes
    // rappels une seconde fois, en double de ceux déjà envoyés pour la
    // prolongation qui la remplace réellement.
    const peersByKey = {};
    for (const r of candidats || []) {
      if (!r.email) continue;
      const key = `${r.city_id}:${r.email.toLowerCase()}`;
      (peersByKey[key] = peersByKey[key] || []).push(r);
    }

    let emailsEnvoyes = 0;
    let smsRappelRecuperation = 0;
    for (const resa of candidats || []) {
      const peers = resa.email
        ? peersByKey[`${resa.city_id}:${resa.email.toLowerCase()}`]
        : [resa];
      if (isSupersededReservation(resa, peers)) continue;
      // avant_fin_location et rappel_recuperation se déclenchent sur
      // date_fin — une colonne mise à jour en fire-and-forget à chaque
      // prolongation (webhook.js, admin-reservations.js), donc jamais
      // garantie à 100% (capture d'écran à l'appui : un rappel de
      // récupération reçu plusieurs jours trop tôt par rapport à la vraie
      // date, après une prolongation, 2026-08-05). Même filet de sécurité
      // que l'espace client et l'appli transporteur (getEffectiveDateFin) :
      // ne calcule les fenêtres que sur la date de fin réelle, jamais sur
      // une colonne qui peut être en retard.
      const rootId = resa.reservation_origine_id || resa.id;
      const dateFinEffective = await getEffectiveDateFin(supabase, rootId, resa.date_fin).catch(() => resa.date_fin);
      // Le rappel de récupération, lui, doit suivre la VRAIE mission
      // planifiée (livraisons.date_prevue), pas seulement une date_fin
      // rallongée par une prolongation : un client qui AVANCE sa
      // récupération (client-recup.js) ou une récupération reprogrammée par
      // l'admin (date_prevue plus tôt QUE date_fin+1, non couvert par le MAX
      // de getEffectiveDateFin ci-dessus) doit recevoir son rappel au bon
      // moment, pas celui calculé sur l'ancien calendrier (2026-08-05).
      const recupMission = await getActiveRecuperationMission(supabase, rootId).catch(() => null);
      const scenariosDus = scenariosDueToday(
        { ...resa, date_fin: dateFinEffective }, todayStr,
        { recupDatePrevue: recupMission?.date_prevue || null },
      );
      for (const scenario of scenariosDus) {
        const result = await sendScenarioEmail(supabase, { reservationId: resa.id, scenario });
        if (result.sent) emailsEnvoyes++;
      }
      // SMS rappel récupération : même jour que l'email rappel_recuperation
      // (le jour de date_fin, annonçant un passage le lendemain). Idempotent
      // sur son propre scénario (sms_rappel_recuperation), voir _lib/reservations.js.
      // Le SMS "relance prolongation" (4 jours avant date_fin) est parti d'ici
      // — voir cron-sms-avis.js, déplacé le soir (18h30) à la demande d'Aly.
      if (scenariosDus.includes('rappel_recuperation')) {
        try {
          await sendRappelRecuperationSms(supabase, resa);
          smsRappelRecuperation++;
        } catch (e) {
          console.error('[Cron SMS rappel récupération]', e.message);
        }
      }
    }
    if (emailsEnvoyes) report.emailsScenarios = emailsEnvoyes;
    if (smsRappelRecuperation) report.smsRappelRecuperation = smsRappelRecuperation;
  } catch (e) {
    console.error('[Cron emails scénarios]', e.message);
  }

  // ── 6bis. Panneau Communications : alerte push si des anomalies restent à
  // traiter (email jamais parti alors que dû, ou dernier envoi en erreur —
  // même détection que le panneau admin, voir _lib/communicationsCockpit.js).
  // Tag fixe par ville : cette notification se met à jour à sa place au lieu
  // de s'empiler chaque jour tant que l'admin n'a pas traité les anomalies.
  try {
    const { data: citiesForComms } = await supabase.from('cities').select('id, name').eq('actif', true);
    for (const city of citiesForComms || []) {
      try {
        const { anomalies } = await buildCommunicationsCockpit(supabase, city.id);
        if (anomalies > 0) {
          await pushToAdmin(supabase, {
            title: `🎛️ ${anomalies} anomalie${anomalies > 1 ? 's' : ''} de communication — ${city.name}`,
            body:  "Email jamais parti ou en erreur pour au moins un client. Onglet Communications pour les traiter.",
            tag:   `communications-anomalies-${city.id}`,
          });
          report.communicationsAnomalies = (report.communicationsAnomalies || 0) + anomalies;
        }
      } catch (e) {
        console.error(`[Cron communications city=${city.id}]`, e.message);
      }
    }
  } catch (e) {
    console.error('[Cron communications]', e.message);
  }

  // ── 6ter. Récap quotidien des communications envoyées aux clients (email +
  // SMS, tous scénarios confondus) — pour que l'admin soit alerté chaque jour
  // de ce qui est réellement parti, sans avoir à aller vérifier lui-même.
  // Fenêtre glissante de 24h (le cron ne tourne qu'une fois par jour, voir
  // vercel.json) ; tag daté (pas comme le tag "anomalies" ci-dessus) car
  // c'est un événement distinct chaque jour, pas un état à mettre à jour.
  try {
    const depuis24h = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const { data: logsRecap } = await supabase
      .from('email_log')
      .select('canal, statut, reservation:reservations!inner(city_id)')
      .gte('created_at', depuis24h);
    const parVille = {};
    for (const log of logsRecap || []) {
      const cid = log.reservation?.city_id;
      if (!cid) continue;
      const s = (parVille[cid] = parVille[cid] || { total: 0, email: 0, sms: 0, erreurs: 0 });
      s.total++;
      if (log.canal === 'sms') s.sms++; else s.email++;
      if (log.statut === 'erreur') s.erreurs++;
    }
    const { data: citiesForRecap } = await supabase.from('cities').select('id, name').eq('actif', true);
    for (const city of citiesForRecap || []) {
      try {
      const s = parVille[city.id];
      if (!s || !s.total) continue;
      await pushToAdmin(supabase, {
        title: `📨 Communications d'hier — ${city.name}`,
        body:  `${s.total} envoi${s.total > 1 ? 's' : ''} (${s.email} email${s.email > 1 ? 's' : ''}, ${s.sms} SMS)${s.erreurs ? ` · ${s.erreurs} échec${s.erreurs > 1 ? 's' : ''} à vérifier` : ''}.`,
        tag:   `recap-communications-${city.id}-${todayStr}`,
      });
      report.recapCommunications = (report.recapCommunications || 0) + s.total;
      } catch (e) {
        console.error(`[Cron récap communications city=${city.id}]`, e.message);
      }
    }
  } catch (e) {
    console.error('[Cron récap communications]', e.message);
  }

  // ── 6quater. SMS « on espère que tout se passe bien » — le lendemain de
  // l'installation (demande d'Aly, 2026-08-07). Simple attention, sans rien
  // demander au client (pas d'avis Google ici, ça a déjà sa place ailleurs
  // dans le parcours) : juste un mot chaleureux + le rappel qu'on est
  // joignables. Se base sur livraisons.fait_at (l'instant réel où le livreur
  // a validé l'installation), pas sur date_debut — un livreur en retard d'un
  // jour ne doit pas décaler ce message d'autant.
  // Bornes [hier 00h, aujourd'hui 00h) en UTC — même convention que
  // yesterdayRangeISO (admin-dashboard.js) : les installations ont lieu en
  // journée, jamais près de minuit, donc la marge UTC/Paris ne fait jamais
  // basculer ce SMS sur le mauvais jour.
  try {
    const hierStart = new Date(today); hierStart.setUTCHours(0, 0, 0, 0); hierStart.setUTCDate(hierStart.getUTCDate() - 1);
    const hierEnd = new Date(hierStart); hierEnd.setUTCDate(hierEnd.getUTCDate() + 1);
    const { data: installsHier } = await supabase
      .from('livraisons')
      .select('reservation:reservations!inner(id, statut, prenom, tel, lang, ref, source_channel)')
      .eq('type', 'livraison').eq('statut', 'fait')
      .eq('reservation.statut', 'confirmee')
      .gte('fait_at', hierStart.toISOString()).lt('fait_at', hierEnd.toISOString());

    let smsSuiviInstallation = 0;
    for (const row of installsHier || []) {
      const resa = row.reservation;
      if (!resa) continue;
      // Click & Collect : la « livraison » est le dépôt au point de retrait,
      // pas une installation chez le client — pas de SMS de suivi ici.
      if (resa.source_channel === 'click_collect') continue;
      try {
        const result = await sendSuiviInstallationSms(supabase, resa);
        if (result.sent) smsSuiviInstallation++;
      } catch (e) {
        console.error('[Cron SMS suivi installation]', e.message);
      }
    }
    if (smsSuiviInstallation) report.smsSuiviInstallation = smsSuiviInstallation;
  } catch (e) {
    console.error('[Cron SMS suivi installation]', e.message);
  }

  // ── 7. Rapport hebdomadaire (lundi) et récap virements mensuel (le 1er) ─────
  // Un seul cron programmé sur ce plan Vercel (voir vercel.json) — ces deux
  // automatisations, jusque-là écrites mais jamais planifiées, se déclenchent
  // ici plutôt que sur leur propre entrée de cron.
  try {
    if (today.getDay() === 1) { // lundi
      report.weekly = await runWeeklyReport(supabase);
    }
  } catch (e) {
    console.error('[Cron weekly via daily]', e.message);
  }
  try {
    if (today.getDay() === 1) { // lundi — rappel + génération auto si oublié, voir _lib/transporteurFacture.js
      report.facturesHebdo = await runFactureTransporteurHebdo(supabase);
    }
  } catch (e) {
    console.error('[Cron factures hebdo via daily]', e.message);
  }
  try {
    if (today.getDate() === 1) { // 1er du mois
      report.monthly = await runMonthlyRecap(supabase);
    }
  } catch (e) {
    console.error('[Cron monthly via daily]', e.message);
  }
  try {
    if (today.getDate() === 1) { // 1er du mois — virement mensuel des commissions partenaires
      report.partenaires = await runRecapPartenaires(supabase);
    }
  } catch (e) {
    console.error('[Cron partenaires via daily]', e.message);
  }
  // Demandes du site sans nouvelle depuis 3 ans : effacées.
  try { await require('./_lib/demandes').purgerDemandes(supabase); } catch (e) { console.error('[Cron demandes]', e.message); }
  // ── Prospection terrain : relance du lendemain matin (une seule fois) ──
  // Fiche « À repasser » ou « À signer » d'hier (ou des 7 derniers jours),
  // avec un e-mail ou un téléphone, à qui rien n'a encore été envoyé :
  // la présentation + la convention par e-mail, et/ou un SMS avec le lien.
  try {
    report.relancesProspection = await relancerProspection(supabase);
  } catch (e) {
    console.error('[Cron relance prospection]', e.message);
  }
  try {
    if (today.getDate() <= 3) { // du 1er au 3 du mois — relevé récapitulatif à chaque commerçant (convention, art. 2) ; jamais deux fois (email_log), un envoi raté est retenté
      report.releves = await runReleveCommercants(supabase);
    }
  } catch (e) {
    console.error('[Cron relevés commerçants]', e.message);
  }
  try {
    if (today.getDate() === 1) { // 1er du mois — même cadence que le récap virements
      report.dormants = await runDormantClientsWinback(supabase);
    }
  } catch (e) {
    console.error('[Cron dormants via daily]', e.message);
  }

  // ── Pièces d'identité Click & Collect : effacées 30 jours après la fin de
  // la location (RGPD — on ne garde pas une copie d'identité plus longtemps
  // que nécessaire ; promesse affichée au client sur la page). Deux cas :
  // la colonne piece_identite_paths (après migration), et les chemins mis
  // dans instructions_acces tant que la migration n'est pas passée.
  try {
    const limite = new Date(Date.UTC(...todayStr.split('-').map((n, i) => i === 1 ? Number(n) - 1 : Number(n))) - 30 * 864e5).toISOString().slice(0, 10);
    let effacees = 0;
    // Click & Collect pas encore rendu au point (remis au client, rendu_at
    // vide) : on GARDE la pièce d'identité tant que l'appareil n'est pas
    // revenu. Seulement si la colonne rendu_at existe (migration du
    // 19/11) ; sinon, comportement d'avant (effacement à 30 jours).
    let { data: avecColonne, error: colErr } = await supabase.from('reservations')
      .select('id, piece_identite_paths, source_channel, remis_at, rendu_at').not('piece_identite_paths', 'is', null).lt('date_fin', limite).limit(200);
    if (colErr && (colErr.code === '42703' || /does not exist/i.test(colErr.message || ''))) {
      ({ data: avecColonne, error: colErr } = await supabase.from('reservations')
        .select('id, piece_identite_paths').not('piece_identite_paths', 'is', null).lt('date_fin', limite).limit(200));
    }
    if (!colErr) {
      for (const r of avecColonne || []) {
        if ('rendu_at' in r && r.source_channel === 'click_collect' && r.remis_at && !r.rendu_at) continue;
        // Fichier pas effacé (stockage en panne) → on garde le lien pour
        // réessayer demain, sinon la pièce resterait stockée sans trace.
        if (r.piece_identite_paths && r.piece_identite_paths.length) {
          const { error: rmErr } = await supabase.storage.from('missions').remove(r.piece_identite_paths);
          if (rmErr) { console.error('[Cron pièces d’identité] effacement', r.id, rmErr.message); continue; }
        }
        await supabase.from('reservations').update({ piece_identite_paths: null }).eq('id', r.id);
        effacees++;
      }
    }
    const { data: enConsigne } = await supabase.from('reservations')
      .select('id, instructions_acces').eq('source_channel', 'click_collect').ilike('instructions_acces', '%identites/%').lt('date_fin', limite).limit(200);
    for (const r of enConsigne || []) {
      const chemins = String(r.instructions_acces || '').match(/identites\/[\w-]+\/(?:recto|verso|passeport)\.\w+/g) || [];
      if (chemins.length) {
        const { error: rmErr } = await supabase.storage.from('missions').remove(chemins);
        if (rmErr) { console.error('[Cron pièces d’identité] effacement', r.id, rmErr.message); continue; }
      }
      await supabase.from('reservations').update({ instructions_acces: String(r.instructions_acces).replace(/ \| PIÈCE D'IDENTITÉ[\s\S]*$/, ' | Pièce d’identité supprimée (30 j après la location)') }).eq('id', r.id);
      effacees++;
    }
    report.piecesIdentiteEffacees = effacees;
  } catch (e) {
    console.error('[Cron pièces d’identité]', e.message);
  }

  // ── Pièces d'identité orphelines : envoyées depuis la page Click & Collect
  // mais jamais rattachées à une réservation (paiement abandonné). Effacées
  // 48 h après l'envoi. Prudence : au moindre doute (liste illisible,
  // requête en erreur), on n'efface RIEN.
  try {
    report.piecesIdentiteOrphelines = await effacerIdentitesOrphelines(supabase);
  } catch (e) {
    console.error('[Cron pièces d’identité orphelines]', e.message);
  }

  // ── Click & Collect : rappels la veille du retrait et la veille du retour
  // (fr / en / es), une seule fois par réservation (verrou email_sent).
  try {
    report.ccRappels = await envoyerRappelsClickCollect(supabase, todayStr);
    // « Nettoyez le filtre » chaque semaine : retiré le 21/11/2026 (message
    // en trop, décision du propriétaire). La fonction reste plus bas si besoin.
  } catch (e) {
    console.error('[Cron rappels Click & Collect]', e.message);
  }

  return res.status(200).json({ ok: true, date: todayStr, ...report });
};

// ── Click & Collect : panier abandonné depuis plus de 2 h ─────────────────
// Annule le paiement Stripe s'il n'a pas abouti, puis la réservation, pour
// libérer l'appareil du point. Jamais d'annulation d'un paiement réussi
// (le webhook peut simplement être en retard) : dans ce cas on ne touche à rien.
async function annulerPanierClickCollect(supabase, stripe, resa) {
  try {
    if (resa.stripe_payment_intent_id) {
      const pi = await stripe.paymentIntents.retrieve(resa.stripe_payment_intent_id);
      if (['succeeded', 'processing', 'requires_capture'].includes(pi.status)) return false;
      if (pi.status !== 'canceled') await stripe.paymentIntents.cancel(pi.id).catch(() => {});
    }
    const { data } = await supabase.from('reservations').update({ statut: 'annulee' })
      .eq('id', resa.id).eq('statut', 'en_attente').select('id');
    return !!(data && data.length);
  } catch (e) {
    console.error('[CC panier abandonné]', resa.ref, e.message);
    return false;
  }
}

// ── Pièces d'identité orphelines ──────────────────────────────────────────
// Envoyées depuis la page Click & Collect, puis paiement abandonné : aucune
// réservation n'y renvoie. La date d'envoi est dans le nom du dossier
// (identites/<millisecondes>-<hasard>, voir upload-identite.js). Effacées
// 48 h après l'envoi. Prudence : au moindre doute (liste illisible, requête
// en erreur, nom inattendu), on n'efface RIEN.
async function effacerIdentitesOrphelines(supabase) {
  const bucket = supabase.storage.from('missions');
  const { data: dossiers, error } = await bucket.list('identites', { limit: 1000 });
  if (error || !Array.isArray(dossiers)) return 'liste illisible';
  const limite = Date.now() - 48 * 3600000;
  const vieux = dossiers.map((d) => d && d.name).filter((n) => {
    const m = /^(\d{13})-[a-f0-9]{18}$/.exec(n || '');
    return m && Number(m[1]) < limite;
  });
  if (!vieux.length) return 0;
  // Dossiers encore rattachés à une réservation (colonne ou note de consigne) : on garde.
  const gardes = new Set();
  const a = await supabase.from('reservations').select('piece_identite_paths').not('piece_identite_paths', 'is', null);
  if (a.error && !(a.error.code === '42703' || /does not exist/i.test(a.error.message || ''))) return 'réservations illisibles';
  for (const r of a.data || []) for (const c of r.piece_identite_paths || []) gardes.add(String(c).split('/')[1]);
  const b = await supabase.from('reservations').select('instructions_acces').ilike('instructions_acces', '%identites/%');
  if (b.error) return 'réservations illisibles';
  for (const r of b.data || []) for (const m of String(r.instructions_acces || '').matchAll(/identites\/([\w-]+)\//g)) gardes.add(m[1]);
  let effaces = 0;
  for (const nom of vieux.slice(0, 100)) {
    if (gardes.has(nom)) continue;
    const { data: fichiers, error: e2 } = await bucket.list(`identites/${nom}`, { limit: 10 });
    if (e2 || !Array.isArray(fichiers)) continue;
    const chemins = fichiers.map((f) => f && f.name).filter((n) => /^(recto|verso|passeport)\.\w+$/.test(n || '')).map((n) => `identites/${nom}/${n}`);
    if (!chemins.length) continue;
    const { error: e3 } = await bucket.remove(chemins);
    if (!e3) effaces++;
  }
  return effaces;
}

// ── Click & Collect : rappels la veille du retrait et la veille du retour ─
async function envoyerRappelsClickCollect(supabase, todayStr) {
  const { rappelsClickCollectDus } = require('./_lib/emailSchedule');
  const { getPointRetrait } = require('./_lib/pointsRetrait');
  const demain = new Date(new Date(todayStr + 'T12:00:00Z').getTime() + 864e5).toISOString().slice(0, 10);
  let { data: rows, error } = await supabase.from('reservations')
    .select('id, ref, prenom, email, tel, lang, statut, source, source_channel, date_debut, date_fin, point_retrait_id, adresse, quantite, remis_at, rendu_at')
    .eq('source_channel', 'click_collect').eq('statut', 'confirmee')
    .or(`date_debut.eq.${demain},date_fin.eq.${demain}`).limit(300);
  if (error && (error.code === '42703' || /does not exist/i.test(error.message || ''))) {
    ({ data: rows, error } = await supabase.from('reservations')
      .select('id, ref, prenom, email, tel, lang, statut, source, source_channel, date_debut, date_fin, point_retrait_id, adresse')
      .eq('source_channel', 'click_collect').eq('statut', 'confirmee')
      .or(`date_debut.eq.${demain},date_fin.eq.${demain}`).limit(300));
  }
  if (error) throw error;
  const esc = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  let envoyes = 0;
  for (const r of rows || []) {
    if (!r.email && !r.tel) continue;
    for (const scenario of rappelsClickCollectDus(r, todayStr)) {
      // Veille du RETOUR : un SMS seulement (l'email disait la même chose).
      // Veille du RETRAIT : l'email (itinéraire, horaires, numéro).
      const parSms = scenario === 'cc_rappel_retour' && !!r.tel;
      if (!parSms && !r.email) continue;
      // verrou : jamais deux fois le même rappel pour la même réservation
      const { error: lockErr } = await supabase.from('email_sent')
        .insert({ reservation_id: r.id, scenario, sent_at: new Date().toISOString() });
      if (lockErr) continue;
      const l = r.lang === 'en' || r.lang === 'es' ? r.lang : 'fr';
      const T = (fr, en, es) => (l === 'en' ? en : l === 'es' ? es : fr);
      const pt = getPointRetrait(r.point_retrait_id || '') || null;
      if (parSms) {
        const lien = `https://www.locair.fr/prolongation?ref=${encodeURIComponent(r.ref || '')}${l !== 'fr' ? '&lang=' + l : ''}`;
        const nomPoint = pt ? pt.nom : T('votre point de retrait', 'your pick-up point', 'tu punto de recogida');
        const n = Math.max(1, r.quantite || 1);
        // heure de fermeture du point : après, le jour de retard est compté
        const h = pt && pt.ouverture ? pt.ouverture[1] : 19;
        const avant = T(` avant ${h}h`, ` before ${h > 12 ? h - 12 + 'pm' : h + 'am'}`, ` antes de las ${h}:00`);
        // fin de saison : plus de prolongation possible, on ne la propose pas
        const lendemain = require('./_lib/dates').addDays(r.date_fin, 1);
        const prolongeable = !(pt && require('./_lib/pointsRetrait').horsSaison(pt, r.date_debut, lendemain));
        const garder = !prolongeable ? '' : n > 1
          ? T(` Envie de les garder ? Prolongez : ${lien}`, ` Want to keep them? Extend: ${lien}`, ` ¿Quieres quedártelos? Amplía: ${lien}`)
          : T(` Envie de le garder ? Prolongez : ${lien}`, ` Want to keep it? Extend: ${lien}`, ` ¿Quieres quedártelo? Amplía: ${lien}`);
        const sms = (n > 1
          ? T(`Loc'Air : votre location se termine demain. Rapportez les ${n} climatiseurs au point ${nomPoint}${avant}, en scannant le QR code du comptoir.`,
            `Loc'Air: your rental ends tomorrow. Bring the ${n} air conditioners back to ${nomPoint}${avant} and scan the QR code at the counter.`,
            `Loc'Air: tu alquiler termina mañana. Devuelve los ${n} aparatos en ${nomPoint}${avant} y escanea el código QR del mostrador.`)
          : T(`Loc'Air : votre location se termine demain. Rapportez le climatiseur au point ${nomPoint}${avant}, en scannant le QR code du comptoir.`,
            `Loc'Air: your rental ends tomorrow. Bring the air conditioner back to ${nomPoint}${avant} and scan the QR code at the counter.`,
            `Loc'Air: tu alquiler termina mañana. Devuelve el aire acondicionado en ${nomPoint}${avant} y escanea el código QR del mostrador.`)) + garder;
        const rs = await sendBrevoSms({ to: r.tel, content: sms }).catch((e) => ({ ok: false, error: e.message }));
        if (!rs || !rs.ok) {
          await supabase.from('email_sent').delete().eq('reservation_id', r.id).eq('scenario', scenario).then(() => {}, () => {});
          continue;
        }
        await supabase.from('email_log').insert({ reservation_id: r.id, scenario, canal: 'sms', destinataire: r.tel, modele: scenario, statut: 'envoye', contenu: sms }).then(() => {}, () => {});
        envoyes++;
        continue;
      }
      const lieu = pt ? `${pt.nom} — ${pt.adresse}` : String(r.adresse || '').replace(/^CLICK & COLLECT — /, '');
      const o = (pt && pt.ouverture) || [9, 19];
      const heures = T(`de ${o[0]}h à ${o[1]}h`, `${o[0]}:00–${o[1]}:00`, `de ${o[0]}:00 a ${o[1]}:00`);
      const itin = pt ? `https://www.google.com/maps/dir/?api=1&destination=${pt.lat},${pt.lng}` : '';
      const retrait = scenario === 'cc_rappel_retrait';
      const nb = Math.max(1, r.quantite || 1);
      const combien = nb > 1 ? T(`<b>${nb} climatiseurs</b>, un seul numéro pour tous. `, `<b>${nb} air conditioners</b>, one number for all. `, `<b>${nb} aparatos</b>, un solo número para todos. `) : '';
      const subject = retrait
        ? T('Demain : retrait de votre climatiseur', 'Tomorrow: pick up your air conditioner', 'Mañana: recogida de tu aire acondicionado')
        : T('Demain : retour de votre climatiseur', 'Tomorrow: return your air conditioner', 'Mañana: devolución de tu aire acondicionado');
      const texte = retrait
        ? T(`Votre climatiseur vous attend demain au point <b>${esc(lieu)}</b>, ouvert ${heures}. En arrivant, scannez le QR code du comptoir.`,
            `Your air conditioner is waiting for you tomorrow at <b>${esc(lieu)}</b>, open ${heures}. When you arrive, scan the QR code at the counter.`,
            `Tu aire acondicionado te espera mañana en <b>${esc(lieu)}</b>, abierto ${heures}. Al llegar, escanea el código QR del mostrador.`)
        : T(`Votre location se termine demain. Rapportez le climatiseur au point <b>${esc(lieu)}</b>, ouvert ${heures}. En arrivant, scannez le QR code du comptoir. Envie de le garder ? Prolongez sur <a href="https://www.locair.fr/client">locair.fr/client</a>.`,
            `Your rental ends tomorrow. Bring the air conditioner back to <b>${esc(lieu)}</b>, open ${heures}. When you arrive, scan the QR code at the counter. Want to keep it? Extend at <a href="https://www.locair.fr/client?lang=en">locair.fr/client</a>.`,
            `Tu alquiler termina mañana. Devuelve el aire acondicionado en <b>${esc(lieu)}</b>, abierto ${heures}. Al llegar, escanea el código QR del mostrador. ¿Quieres quedártelo más tiempo? Amplía en <a href="https://www.locair.fr/client?lang=es">locair.fr/client</a>.`);
      const html = `<div style="font-family:Arial,sans-serif;color:#0E1726;max-width:560px">
<h2 style="color:#1A5EDB;margin:0 0 12px">${T('Bonjour', 'Hello', 'Hola')} ${esc(r.prenom || '')}</h2>
<p>${combien}${texte}</p>
${retrait && pt ? `<p style="font-size:15px">${T('Pas de réseau dans la boutique ?', 'No signal in the shop?', '¿Sin cobertura en la tienda?')} <a href="https://www.locair.fr/retrait?p=${encodeURIComponent(pt.id)}" style="color:#1A5EDB;font-weight:bold">${T('Ouvrez votre écran de retrait', 'Open your pick-up screen', 'Abre tu pantalla de recogida')}</a> ${T('juste avant d’entrer.', 'just before going in.', 'justo antes de entrar.')}</p>` : ''}
${itin ? `<p><a href="${esc(itin)}" style="display:inline-block;background:#1A5EDB;color:#fff;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:10px">${T('Voir l’itinéraire', 'Get directions', 'Ver el itinerario')}</a></p>` : ''}
<p style="font-size:15px">${T('Votre numéro de commande', 'Your order number', 'Tu número de pedido')} : <b style="font-size:20px;letter-spacing:.12em">${numComptoir(r.ref)}</b></p>
<p style="color:#4B5873;font-size:13px">Loc’Air · locair.fr</p></div>`;
      const res = await sendBrevoEmail({ to: r.email, subject, html, senderName: "Loc'Air" });
      if (!res.ok) {
        await supabase.from('email_sent').delete().eq('reservation_id', r.id).eq('scenario', scenario).then(() => {}, () => {});
        continue;
      }
      await supabase.from('email_log').insert({ reservation_id: r.id, scenario, canal: 'email', destinataire: r.email, modele: scenario, statut: 'envoye' }).then(() => {}, () => {});
      envoyes++;
    }
  }
  return envoyes;
}

// ── Click & Collect : « nettoyez le filtre » une fois par semaine ─────────
// Pour qu'un appareil rendu reparte tout de suite chez le client suivant
// (décision du propriétaire, 20/11/2026) : housse + filtre rincé chaque
// semaine par le client. Envoyé tous les 7 jours après le retrait, jamais la
// veille ni le jour du retour (le rappel du retour en parle déjà).
// Doublons évités par email_log (pas de nouvelle table ni de scénario).
async function rappelerFiltreClickCollect(supabase, todayStr) {
  const jours = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5);
  let { data: rows, error } = await supabase.from('reservations')
    .select('id, ref, prenom, email, tel, lang, date_debut, date_fin, source, remis_at, rendu_at')
    .eq('source_channel', 'click_collect').eq('statut', 'confirmee')
    .lte('date_debut', todayStr).gt('date_fin', todayStr).limit(500);
  if (error) return 'colonnes manquantes';
  let n = 0;
  for (const r of rows || []) {
    // Le client n'a pas l'appareil (jamais retiré) : pas de conseil filtre.
    if (r.source === 'site_prolongation' || r.rendu_at || !r.remis_at) continue;
    const ecoule = jours(r.date_debut, todayStr), reste = jours(todayStr, r.date_fin);
    if (ecoule < 7 || ecoule % 7 !== 0 || reste <= 1) continue;
    const depuis = new Date(Date.now() - 5 * 864e5).toISOString();
    const { data: deja } = await supabase.from('email_log').select('id').eq('reservation_id', r.id)
      .eq('scenario', 'cc_filtre').gte('created_at', depuis).limit(1);
    if (deja && deja.length) continue;
    const l = r.lang === 'en' || r.lang === 'es' ? r.lang : 'fr';
    const T = (fr, en, es) => (l === 'en' ? en : l === 'es' ? es : fr);
    const sms = T("Loc'Air : petit geste de la semaine, rincez le filtre de votre climatiseur (2 min) : éteignez et débranchez, retirez le filtre, rincez-le à l'eau tiède, laissez sécher, remettez-le. Il refroidira mieux. Merci !",
      "Loc'Air: weekly tip, rinse your air conditioner's filter (2 min): switch off and unplug, take out the filter, rinse it in lukewarm water, let it dry, put it back. It will cool better. Thanks!",
      "Loc'Air: gesto de la semana, enjuaga el filtro de tu aire acondicionado (2 min): apágalo y desenchúfalo, saca el filtro, enjuágalo con agua tibia, déjalo secar y vuelve a ponerlo. Enfriará mejor. ¡Gracias!");
    let ok = false;
    if (r.tel) { const x = await sendBrevoSms({ to: r.tel, content: sms }).catch(() => ({ ok: false })); ok = !!(x && x.ok); }
    if (!ok && r.email) {
      const x = await sendBrevoEmail({ to: r.email, subject: T('Le petit geste de la semaine : rincer le filtre', 'This week’s quick tip: rinse the filter', 'El gesto de la semana: enjuagar el filtro'),
        html: `<div style="font-family:Arial,sans-serif;color:#0E1726;max-width:560px"><p>${sms.replace(/^Loc'Air ?: ?/, '')}</p><p style="color:#4B5873;font-size:13px">Loc’Air · ${r.ref || ''}</p></div>`, senderName: "Loc'Air" }).catch(() => ({ ok: false }));
      ok = !!(x && x.ok);
    }
    if (ok) {
      await supabase.from('email_log').insert({ reservation_id: r.id, scenario: 'cc_filtre', canal: r.tel ? 'sms' : 'email', destinataire: r.tel || r.email, modele: 'cc_filtre', statut: 'envoye', contenu: sms }).then(() => {}, () => {});
      n++;
    }
  }
  return n;
}
module.exports.effacerIdentitesOrphelines = effacerIdentitesOrphelines; // pour les tests
module.exports.rappelerFiltreClickCollect = rappelerFiltreClickCollect;

async function relancerProspection(supabase) {
  const { debutJourParisISO, todayParis, addDays } = require('./_lib/dates');
  const { envoyerDocuments, envoyerSmsRelance } = require('./_lib/prospection');
  const auj = todayParis();
  const { data, error } = await supabase.from('prospection_points')
    .select('*').in('statut', ['a_repasser', 'en_attente_signature'])
    .is('relance_at', null).is('docs_envoyes_at', null)
    .lt('created_at', debutJourParisISO(auj)).gte('created_at', debutJourParisISO(addDays(auj, -7)))
    .limit(50);
  if (error) {
    if (error.code === '42P01' || /does not exist/.test(error.message || '')) return 'table absente';
    throw error;
  }
  let n = 0;
  for (const f of data || []) {
    if (!f.email && !f.tel) continue;
    // Verrou d'abord : jamais deux relances, même si l'envoi échoue.
    const { data: pris } = await supabase.from('prospection_points').update({ relance_at: new Date().toISOString() }).eq('id', f.id).is('relance_at', null).select('id');
    if (!pris || !pris.length) continue;
    let ok = false;
    if (f.email) { const r = await envoyerDocuments(f, { relance: true }).catch(() => ({ ok: false })); if (r.ok) { ok = true; await supabase.from('prospection_points').update({ docs_envoyes_at: new Date().toISOString() }).eq('id', f.id); } }
    if (f.tel) { const r = await envoyerSmsRelance(f).catch(() => ({ ok: false })); ok = ok || !!r.ok; }
    if (ok) n++;
  }
  return n;
}
module.exports.relancerProspection = relancerProspection;

