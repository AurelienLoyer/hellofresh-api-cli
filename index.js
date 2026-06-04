#!/usr/bin/env node
import { Command } from 'commander';
import { ensureAuthenticated, getDeliveryDate, getSubscriptions, getDefaultSubscriptionId, getMenu, getCustomerInfo, getNextActionableWeek, getWeekDateRange } from './api.js';

const program = new Command();

program
  .name('hellofresh')
  .description('CLI interface to manage your HelloFresh orders')
  .version('1.0.0');

// Command 0: Test login only
program
  .command('login')
  .description('Generate, refresh or force the API login')
  .action(async () => {
    try {
      await ensureAuthenticated();
      console.log('✅ Authentication successful, token saved/valid.');
    } catch (err) {
      console.error('❌ Login error:', err.message);
    }
  });

// Command 1: Get delivery status for a given week
program
  .command('delivery')
  .description('Check the status of a delivery for a given week')
  .option('-s, --subscription <id>', 'Subscription ID (optional, auto-cached)')
  .option('-w, --week <week>', 'Week (e.g. 2026-W17) - Optional: computes next actionable week by default')
  .action(async (options) => {
    try {
      let subId = options.subscription || await getDefaultSubscriptionId();
      let week = options.week || getNextActionableWeek();

      if (!options.week) console.log(`ℹ️ No week specified. Using next actionable week: ${week}`);

      const data = await getDeliveryDate(subId, week);
      console.log(JSON.stringify(data, null, 2));
    } catch (err) {
      console.error('❌ HTTP error fetching delivery:', err.message);
      if (err.response) {
         console.error('API details:', err.response.body);
      }
    }
  });

// Command 2: Get subscriptions (to retrieve subscription ID)
program
  .command('subscriptions')
  .description('List subscriptions (to retrieve a subscriptionId)')
  .action(async () => {
    try {
      const data = await getSubscriptions();
      console.log(JSON.stringify(data, null, 2));
    } catch (err) {
      console.error('❌ HTTP error:', err.message);
    }
  });

// Command 3: Get the weekly menu (meals + extras)
program
  .command('menu')
  .description('Display the selected menu for a given week (meals and extras)')
  .option('-s, --subscription <id>', 'Subscription ID (optional)')
  .option('-w, --week <week>', 'Week (e.g. 2026-W17) - Optional: computes next actionable week by default')
  .action(async (options) => {
    try {
      let subId = options.subscription || await getDefaultSubscriptionId();
      let week = options.week || getNextActionableWeek();

      if (!options.week) console.log(`ℹ️ No week specified. Using next actionable week: ${week}`);

      console.log(`🔍 Fetching details for week ${week}...`);

      // 1. Fetch delivery info to get SKU and delivery option
      const delivery = await getDeliveryDate(subId, week);
      const deliveryOption = delivery.deliveryOption?.handle;
      const productSku = delivery.product?.handle;
      const servings = delivery.product?.specs?.size || 2;

      // 2. Fetch customer info for postcode (often required by the menu API)
      const customerInfo = await getCustomerInfo();
      const postcode = customerInfo.address?.postcode;
      const planId = customerInfo.plan?.id;

      // 3. Call the "my-deliveries" menu API
      const menuData = await getMenu(week, subId, deliveryOption, planId, productSku, postcode);

      const dateRange = getWeekDateRange(week);
      console.log(`\n🍱 WEEKLY MENU FOR ${week} (${dateRange}) 🍱`);
      console.log(`-----------------------------------`);

      const tableData = [];

      const parseDuration = (d) => {
        if (!d) return '';
        const match = d.match(/PT(?:(\d+)H)?(?:(\d+)M)?/);
        if (!match) return d;
        const h = match[1] ? parseInt(match[1]) : 0;
        const m = match[2] ? parseInt(match[2]) : 0;
        return h > 0 ? `${h}h${m > 0 ? ` ${m}` : ''}` : `${m} min`;
      };

      // Extract selected meals
      if (menuData.meals) {
        menuData.meals.forEach(m => {
          if (m.selection && m.selection.quantity > 0) {
            tableData.push({
              Type: '🍽️ MEAL',
              Name: m.recipe?.name || 'Unknown',
              Quantity: m.selection.quantity,
              Time: parseDuration(m.recipe?.prepTime),
              Calories: m.recipe?.nutrition?.calories ? `${m.recipe.nutrition.calories} kcal` : '',
              Note: m.recipe?.headline || ''
            });
          }
        });
      }

      // Extract add-ons (extras, freebies, etc.)
      if (menuData.addOns && menuData.addOns.groups) {
        menuData.addOns.groups.forEach(g => {
          if (g.addOns) {
            g.addOns.forEach(a => {
              // Look for either a selected quantity or a freebie flag
              const qty = (a.selection?.oneOffQuantity || 0) + (a.selection?.preselectedQuantity || 0);
              if (qty > 0) {
                tableData.push({
                  Type: '🎁 EXTRA/ADDON',
                  Name: a.recipe?.name || a.product?.name || a.name,
                  Quantity: qty,
                  Note: a.recipe?.headline || 'Item added'
                });
              }
            });
          }
        });
      }

      if (tableData.length > 0) {
        console.table(tableData);
      } else {
        console.log("⚠️ No meals or extras found for this week.");
      }

    } catch (err) {
      console.error('❌ Error fetching menu:', err.message);
      if (err.response) {
        console.error('API details:', err.response.body);
      }
    }
  });

// Entry point: parse CLI arguments
program.parse(process.argv);

// If no command is provided, show help
if (!process.argv.slice(2).length) {
  program.outputHelp();
}