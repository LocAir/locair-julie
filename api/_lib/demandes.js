// Demandes reçues par le site → table demandes_site + notification admin.
// Un toucher sur la notification ouvre l'onglet Notifications de l'admin.
const { pushToAdmin } = require('./push');

// Renvoie true si la demande est bien gardée. Ne lève jamais d'erreur : un
// souci de base ne doit jamais faire perdre la demande (l'e-mail part quand même).
async function enregistrerDemande(supabase, { source, titre, nom, tel, email, details }) {
  try {
    const { error } = await supabase.from('demandes_site').insert({
      source, titre, nom, tel: tel || null, email: email || null,
      details: (details || []).filter(([, v]) => v && v !== '—'),
    });
    if (error) throw error;
    return true;
  } catch (e) {
    console.error('[demandes_site]', e.message);
    return false;
  }
}

function notifierDemande(supabase, { title, body, tag }) {
  return pushToAdmin(supabase, { title, body, tag, url: '/admin/?onglet=notifications' });
}

// Demandes sans nouvelle depuis 3 ans : effacées (page Confidentialité).
async function purgerDemandes(supabase) {
  const limite = new Date();
  limite.setFullYear(limite.getFullYear() - 3);
  const { error } = await supabase.from('demandes_site').delete().lt('updated_at', limite.toISOString());
  if (error) throw error;
}

module.exports = { enregistrerDemande, notifierDemande, purgerDemandes };
