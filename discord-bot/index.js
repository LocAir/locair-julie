const { Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder } = require('discord.js');
const Anthropic = require('@anthropic-ai/sdk');

const TOKEN = process.env.DISCORD_BOT_TOKEN;
const CLIENT_ID = process.env.DISCORD_CLIENT_ID;
const ANTHROPIC_KEY = process.env.ANTHROPIC_API_KEY;

if (!TOKEN || !ANTHROPIC_KEY) {
  console.error('Variables manquantes : DISCORD_BOT_TOKEN et ANTHROPIC_API_KEY requis');
  process.exit(1);
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.DirectMessages,
  ]
});

const anthropic = new Anthropic({ apiKey: ANTHROPIC_KEY });

const SYSTEM_PROMPT = `Tu es l'assistant Loc'Air pour les transporteurs. Tu réponds en français, de manière courte et directe (3 phrases max sauf si une procédure détaillée est nécessaire).

Loc'Air est une entreprise de location de climatiseurs mobiles sur la Côte d'Azur (Nice–Cannes).

---
PROCÉDURE LIVRAISON (3 étapes) :
1. Bouton "Je pars" dans l'appli → SMS automatique au client "votre livreur est en route" (1 seul envoi, jamais en Click & Collect)
2. Scanner le QR code de l'appareil chez le client
3. Le client signe sur ton téléphone → mission terminée automatiquement

PROCÉDURE RÉCUPÉRATION (4 étapes) :
1. Bouton "Je pars" dans l'appli
2. Scanner le QR code
3. Rappel : vider l'eau du réservoir, remettre la gaine, le kit d'accessoires
4. Choisir l'état : ✓ Parfait / 🧽 À nettoyer / ⚠️ Problème (photo obligatoire si problème)

QR CODE ILLISIBLE : prendre une PHOTO de l'étiquette d'abord, puis saisir le numéro. Ne jamais saisir le numéro sans la photo.

REMPLACEMENT D'APPAREIL : ancien parcours pas à pas (différent de la livraison normale).

---
APPLIS ET LIENS :
- Application missions : locair.fr/transporteur (utiliser ton code personnel)
- Application Shurgard : pour ouvrir le box où sont rangés les climatiseurs (à télécharger sur iOS/Android)
- Guide complet : locair.fr/guide-transporteur

---
DOCUMENTS (première connexion) : déposer Kbis + attestation de vigilance (photo ou PDF). Obligatoire avant d'accéder aux missions.

---
PROBLÈMES FRÉQUENTS :
- Panne ou appareil abîmé → signaler dans l'appli (état ⚠️ Problème + photo) ET appeler Aly : 06 63 79 87 56
- Client absent → appeler le 06 63 79 87 56
- Oubli d'accessoire (gaine, kit) → appeler le client avant d'arriver
- Pas de réseau : impossible de valider la livraison sans réseau (sécurité voulue)

---
CONTACTS :
- Aly (gérant Loc'Air) : 06 63 79 87 56 — 7j/7 de 8h à 20h
- WhatsApp : même numéro

---
RÈGLE IMPORTANTE : si la question ne concerne pas les procédures ci-dessus, réponds : "Je ne sais pas, appelle Aly au 06 63 79 87 56."
Ne jamais inventer une procédure ou un prix.`;

// Slash commands
const commands = [
  new SlashCommandBuilder()
    .setName('guide')
    .setDescription('Lien vers le guide complet du transporteur'),
  new SlashCommandBuilder()
    .setName('checklist')
    .setDescription('Checklist avant de partir en mission'),
  new SlashCommandBuilder()
    .setName('app')
    .setDescription('Liens vers les applications Loc\'Air'),
].map(cmd => cmd.toJSON());

// Register slash commands on ready
client.once('ready', async () => {
  console.log(`✅ Bot Loc'Air connecté : ${client.user.tag}`);

  if (CLIENT_ID) {
    try {
      const rest = new REST({ version: '10' }).setToken(TOKEN);
      await rest.put(Routes.applicationCommands(CLIENT_ID), { body: commands });
      console.log('✅ Commandes slash enregistrées');
    } catch (err) {
      console.error('Erreur enregistrement commandes:', err.message);
    }
  }
});

// Handle slash commands
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  if (interaction.commandName === 'guide') {
    await interaction.reply(
      '📖 **Guide du transporteur Loc\'Air**\n' +
      'Tout ce qu\'il faut savoir est là : https://locair.fr/guide-transporteur'
    );
  }

  if (interaction.commandName === 'checklist') {
    await interaction.reply(
      '✅ **Checklist avant de partir**\n\n' +
      '**Livraison**\n' +
      '• Climatiseur dans le véhicule\n' +
      '• Téléphone chargé + réseau\n' +
      '• Appli Loc\'Air ouverte (locair.fr/transporteur)\n' +
      '• Appli Shurgard si tu passes au box\n\n' +
      '**Récupération**\n' +
      '• Vérifier que tu as de la place dans le véhicule\n' +
      '• Penser à : housse bleue, gaine, kit\n' +
      '• Prendre une photo si l\'appareil est abîmé'
    );
  }

  if (interaction.commandName === 'app') {
    await interaction.reply(
      '📱 **Applications Loc\'Air**\n\n' +
      '• **Missions** : https://locair.fr/transporteur\n' +
      '• **Shurgard** (box climatiseurs) : disponible sur App Store et Google Play\n' +
      '• **Guide** : https://locair.fr/guide-transporteur'
    );
  }
});

// Handle messages (mention or DM)
client.on('messageCreate', async (message) => {
  if (message.author.bot) return;

  const isDM = message.channel.type === 1;
  const isMentioned = message.mentions.has(client.user);

  if (!isDM && !isMentioned) return;

  // Extract question (remove mention)
  const question = message.content.replace(/<@!?\d+>/g, '').trim();
  if (!question) {
    await message.reply('Bonjour ! Pose-moi ta question ou tape `/guide` pour le guide complet.');
    return;
  }

  try {
    await message.channel.sendTyping();

    const response = await anthropic.messages.create({
      model: 'claude-haiku-4-5',
      max_tokens: 400,
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: question }]
    });

    const reply = response.content[0].text;

    // Discord messages are limited to 2000 chars
    if (reply.length > 1900) {
      await message.reply(reply.substring(0, 1900) + '…');
    } else {
      await message.reply(reply);
    }

  } catch (err) {
    console.error('Erreur Claude API:', err.message);
    await message.reply('Désolé, une erreur est survenue. Appelle Aly au 06 63 79 87 56.');
  }
});

client.login(TOKEN);
