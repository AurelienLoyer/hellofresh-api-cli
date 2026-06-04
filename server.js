import express from 'express';
import {
  ensureAuthenticated,
  getDeliveryDate,
  getSubscriptions,
  getDefaultSubscriptionId,
  getMenu,
  getCustomerInfo,
  getNextActionableWeek,
  getWeekDateRange
} from './api.js';

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());

// Helper for sending error responses
const handleError = (res, err, prefix = 'Error') => {
  console.error(`❌ ${prefix}:`, err.message);
  if (err.response) {
    console.error('API details:', err.response.body);
    return res.status(err.response.statusCode || 500).json({
      error: err.message,
      details: err.response.body
    });
  }
  res.status(500).json({ error: err.message });
};

// Health check endpoint for deployment (e.g. Coolify)
app.get('/health', (req, res) => {
  res.json({ status: 'ok', uptime: process.uptime() });
});

// Middleware to ensure authentication on API calls
app.use(async (req, res, next) => {
  try {
    await ensureAuthenticated();
    next();
  } catch (err) {
    handleError(res, err, 'Auth Middleware Error');
  }
});

/**
 * @api {get} /api/subscriptions Get Subscriptions
 * @apiDescription Retrieve all active subscriptions for the authenticated customer.
 * @apiSuccess {Object} data Raw HelloFresh subscriptions response.
 */
app.get('/api/subscriptions', async (req, res) => {
  try {
    const data = await getSubscriptions();
    res.json(data);
  } catch (err) {
    handleError(res, err, 'Fetching subscriptions');
  }
});

/**
 * @api {get} /api/delivery Get Delivery Status
 * @apiDescription Retrieve the delivery information (status, SKU, option) for a specific week and subscription.
 * @apiQuery {String} [subscriptionId] The specific HelloFresh subscription ID. Defaults to the first active subscription.
 * @apiQuery {String} [week] ISO week format (e.g. "2026-W24"). Defaults to the next actionable week.
 * @apiSuccess {Object} data Raw HelloFresh delivery date response.
 */
app.get('/api/delivery', async (req, res) => {
  try {
    const subId = req.query.subscriptionId || await getDefaultSubscriptionId();
    const week = req.query.week || getNextActionableWeek();

    const data = await getDeliveryDate(subId, week);
    res.json(data);
  } catch (err) {
    handleError(res, err, 'Fetching delivery status');
  }
});

/**
 * @api {get} /api/menu Get Formatted Menu
 * @apiDescription Get a structured list of selected meals and extras/add-ons for a given week.
 * @apiQuery {String} [subscriptionId] The HelloFresh subscription ID. Defaults to the first active subscription.
 * @apiQuery {String} [week] ISO week format (e.g. "2026-W24"). Defaults to the next actionable week.
 * @apiSuccess {Object} response Structured JSON showing the week, date range, subscriptionId, and items with image links and quantity details.
 */
app.get('/api/menu', async (req, res) => {
  try {
    const subId = req.query.subscriptionId || await getDefaultSubscriptionId();
    const week = req.query.week || getNextActionableWeek();

    // 1. Fetch delivery info to get SKU and delivery option
    const delivery = await getDeliveryDate(subId, week);
    const deliveryOption = delivery.deliveryOption?.handle;
    const productSku = delivery.product?.handle;

    // 2. Fetch customer info for postcode
    const customerInfo = await getCustomerInfo();
    const postcode = customerInfo.address?.postcode;
    const planId = customerInfo.plan?.id;

    // 3. Call the "my-deliveries" menu API
    const menuData = await getMenu(week, subId, deliveryOption, planId, productSku, postcode);

    const dateRange = getWeekDateRange(week);
    const items = [];

    const parseDuration = (d) => {
      if (!d) return null;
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

          items.push({
            id: m.recipe?.id,
            type: 'meal',
            name: m.recipe?.name || 'Unknown',
            headline: m.recipe?.headline || '',
            quantity: m.selection.quantity,
            prepTime: parseDuration(m.recipe?.prepTime),
            calories: m.recipe?.nutrition?.calories || null,
            image: m.recipe?.image || null,
            websiteUrl: m.recipe?.websiteURL || null
          });
        }
      });
    }

    // Extract add-ons (extras, freebies, etc.)
    if (menuData.addOns && menuData.addOns.groups) {
      menuData.addOns.groups.forEach(g => {
        if (g.addOns) {
          g.addOns.forEach(a => {
            const qty = (a.selection?.oneOffQuantity || 0) + (a.selection?.preselectedQuantity || 0);
            if (qty > 0) {
              items.push({
                id: a.recipe?.id || a.product?.id,
                type: 'addon',
                name: a.recipe?.name || a.product?.name || a.name,
                headline: a.recipe?.headline || 'Item added',
                quantity: qty,
                image: a.recipe?.image || a.product?.image || null,
                websiteUrl: a.recipe?.websiteURL || null
              });
            }
          });
        }
      });
    }

    res.json({
      week,
      dateRange,
      subscriptionId: subId,
      items
    });

  } catch (err) {
    handleError(res, err, 'Fetching menu');
  }
});

app.listen(PORT, () => {
  console.log(`🚀 Server listening on http://localhost:${PORT}`);
});
