#!/usr/bin/env node
import { Command } from 'commander';
import { ensureAuthenticated, getDeliveryDate, getSubscriptions, getDefaultSubscriptionId, getMenu, getCustomerInfo, getNextActionableWeek } from './api.js';

const program = new Command();

program
  .name('hellofresh')
  .description('Interface CLI pour gérer ses commandes HelloFresh')
  .version('1.0.0');

// Commande 0 : Tester le login seul
program
  .command('login')
  .description('Générer, rafraîchir ou forcer le login API')
  .action(async () => {
    try {
      await ensureAuthenticated();
      console.log('✅ Authentification réussie et token sauvegardé/valide.');
    } catch (err) {
      console.error('❌ Erreur lors du login:', err.message);
    }
  });

// Commande 1 : Récupération des livraisons d'une semaine
program
  .command('delivery')
  .description('Savoir l\'état d\'une livraison pour une semaine donnée')
  .option('-s, --subscription <id>', 'ID de la souscription (optionnel, mis en cache automatique)')
  .option('-w, --week <week>', 'Semaine (ex: 2026-W17) - Optionnel: calcule la prochaine échéance par défaut')
  .action(async (options) => {
    try {
      let subId = options.subscription || await getDefaultSubscriptionId();
      let week = options.week || getNextActionableWeek();

      if (!options.week) console.log(`ℹ️ Semaine non spécifiée. Calcul de la prochaine échéance : ${week}`);

      const data = await getDeliveryDate(subId, week);
      console.log(JSON.stringify(data, null, 2));
    } catch (err) {
      console.error('❌ Erreur HTTP lors de la récupération:', err.message);
      if (err.response) {
         console.error('Détails API:', err.response.body);
      }
    }
  });

// Commande 2 : Récupérer ses souscriptions (et donc connaître son ID)
program
  .command('subscriptions')
  .description('Lister mes souscriptions (pour récupérer un subscriptionId)')
  .action(async () => {
    try {
      const data = await getSubscriptions();
      console.log(JSON.stringify(data, null, 2));
    } catch (err) {
      console.error('❌ Erreur HTTP:', err.message);
    }
  });

// Commande 3 : Récupérer le menu de la semaine (Plats + Cadeaux)
program
  .command('menu')
  .description('Afficher le menu choisi pour une semaine (plats et cadeaux)')
  .option('-s, --subscription <id>', 'ID de la souscription (optionnel)')
  .option('-w, --week <week>', 'Semaine (ex: 2026-W17) - Optionnel: calcule la prochaine échéance par défaut')
  .action(async (options) => {
    try {
      let subId = options.subscription || await getDefaultSubscriptionId();
      let week = options.week || getNextActionableWeek();

      if (!options.week) console.log(`ℹ️ Semaine non spécifiée. Calcul de la prochaine échéance : ${week}`);

      console.log(`🔍 Récupération des détails pour la semaine ${week}...`);
      
      // 1. On récupère les infos de livraison pour avoir le SKU et l'option de livraison
      const delivery = await getDeliveryDate(subId, week);
      const deliveryOption = delivery.deliveryOption?.handle;
      const productSku = delivery.product?.handle;
      const servings = delivery.product?.specs?.size || 2;

      // 2. On récupère les infos client pour le code postal (souvent requis par l'API menu)
      const customerInfo = await getCustomerInfo();
      const postcode = customerInfo.address?.postcode;
      const planId = customerInfo.plan?.id;

      // 3. On appelle l'API menu "my-deliveries"
      const menuData = await getMenu(week, subId, deliveryOption, planId, productSku, postcode);

      console.log(`\n🍱 MENU DE LA SEMAINE ${week} 🍱`);
      console.log(`-----------------------------------`);

      const tableData = [];

      // Extraire les plats sélectionnés
      if (menuData.meals) {
        menuData.meals.forEach(m => {
          if (m.selection && m.selection.quantity > 0) {
            tableData.push({
              Type: '🍽️ PLAT',
              Nom: m.recipe?.name || 'Inconnu',
              Quantité: m.selection.quantity,
              Note: m.recipe?.headline || ''
            });
          }
        });
      }

      // Extraire les add-ons (cadeaux, etc.)
      if (menuData.addOns && menuData.addOns.groups) {
        menuData.addOns.groups.forEach(g => {
          if (g.addOns) {
            g.addOns.forEach(a => {
              // On cherche soit une quantité sélectionnée, soit un flag freebie
              const qty = (a.selection?.oneOffQuantity || 0) + (a.selection?.preselectedQuantity || 0);
              if (qty > 0) {
                tableData.push({
                  Type: '🎁 CADEAU/ADDON',
                  Nom: a.recipe?.name || a.product?.name || a.name,
                  Quantité: qty,
                  Note: a.recipe?.headline || 'Article ajouté'
                });
              }
            });
          }
        });
      }

      if (tableData.length > 0) {
        console.table(tableData);
      } else {
        console.log("⚠️ Aucun plat ou cadeau trouvé pour cette semaine.");
      }

    } catch (err) {
      console.error('❌ Erreur lors de la récupération du menu:', err.message);
      if (err.response) {
        console.error('Détails API:', err.response.body);
      }
    }
  });

// Point d'entrée parsing direct des arguments
program.parse(process.argv);

// Si aucune commande n'est passée, afficher l'aide
if (!process.argv.slice(2).length) {
  program.outputHelp();
}