import fs from 'fs/promises';
import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
import 'dotenv/config';

const AUTH_FILE = 'auth.json';
const BASE_URL = process.env.BASE_URL || "https://www.hellofresh.fr";
const COUNTRY = process.env.COUNTRY || "FR";
const LOCALE = process.env.LOCALE || "fr-FR";

const cookieJar = new CookieJar();
const client = gotScraping.extend({
    cookieJar,
    headerGeneratorOptions: { browsers: [{ name: 'chrome' }, { name: 'safari' }], operatingSystems: ['macos'] }
});

let memoryAuthData = null;

export async function loadAuth() {
    try {
        const data = await fs.readFile(AUTH_FILE, 'utf-8');
        return JSON.parse(data);
    } catch {
        return null;
    }
}

export async function saveAuth(data) {
    if (!data.issued_at) {
        data.issued_at = Math.floor(Date.now() / 1000);
    }
    if (memoryAuthData && memoryAuthData.subscription_id && !data.subscription_id) {
        data.subscription_id = memoryAuthData.subscription_id;
    }
    await fs.writeFile(AUTH_FILE, JSON.stringify(data, null, 2), 'utf-8');
    memoryAuthData = data;
}

export async function ensureAuthenticated() {
    let authData = memoryAuthData || await loadAuth();

    let isExpired = false;
    if (authData) {
        const now = Math.floor(Date.now() / 1000);
        isExpired = (authData.issued_at + authData.expires_in) < (now + 60);
    }

    if (authData && authData.refresh_token && isExpired) {
        console.log("🔄 Access token expired, attempting to refresh...");
        try {
            const url = new URL("/gw/refresh", BASE_URL);
            url.searchParams.set("country", COUNTRY);
            url.searchParams.set("locale", LOCALE);

            const response = await client.post(url.toString(), {
                body: JSON.stringify({ refreshToken: authData.refresh_token }),
                headers: {
                    "Content-Type": "text/plain;charset=UTF-8",
                    "Accept": "*/*"
                }
            });

            if (response.statusCode >= 400) throw new Error(`HTTP ${response.statusCode}`);

            const newData = JSON.parse(response.body);
            if (!newData.refresh_token) newData.refresh_token = authData.refresh_token; 
            await saveAuth(newData);
            authData = newData;
        } catch (err) {
            console.error("❌ Token refresh failed:", err.message);
            authData = null; 
        }
    }

    if (!authData || (isExpired && !authData)) {
        console.log("🔑 Initializing session (base cookies)...");
        // Key step: initialize cookies on the homepage before login to avoid crypto/rsa error
        await client.get(BASE_URL);

        console.log("🔑 Authentication required, attempting full login...");
        const url = new URL("/gw/login", BASE_URL);
        url.searchParams.set("country", COUNTRY);
        url.searchParams.set("locale", LOCALE);

        const response = await client.post(url.toString(), {
            json: { username: process.env.USERNAME, password: process.env.PASSWORD }
        });
        
        if (response.statusCode >= 400) {
            throw new Error(`Login error: HTTP ${response.statusCode} - ${response.body}`);
        }
        
        authData = JSON.parse(response.body);
        await saveAuth(authData);
    }
    
    memoryAuthData = authData;
    return authData;
}

export async function makeAuthenticatedRequest(method, endpoint, options = {}) {
    await ensureAuthenticated();
    
    const url = new URL(endpoint, BASE_URL);
    url.searchParams.set("country", COUNTRY);
    url.searchParams.set("locale", LOCALE);
    
    const response = await client({
        method: method,
        url: url.toString(),
        headers: {
            "Authorization": `Bearer ${memoryAuthData.access_token.trim()}`,
            "Accept": "application/json",
            ...(options.headers || {})
        },
        ...options
    });
    
    let text = response.body;
    try {
        return JSON.parse(text);
    } catch (e) {
        throw new Error(`Data is not JSON (HTTP ${response.statusCode}). Body text: ${text}`);
    }
}

// ==========================
// CLI ACTIONS
// ==========================

export async function getSubscriptions() {
    const endpoint = `/gw/api/customers/me/subscriptions`;
    return await makeAuthenticatedRequest('GET', endpoint);
}

export async function getCustomerInfo() {
    const endpoint = `/gw/api/customers/me/info`;
    return await makeAuthenticatedRequest('GET', endpoint);
}

export async function getMenu(week, subscriptionId, deliveryOption, planId, sku, code) {
    const endpoint = `/gw/my-deliveries/menu`;
    const url = new URL(endpoint, BASE_URL);
    if(planId) url.searchParams.set("customerPlanId", planId);
    if(deliveryOption) url.searchParams.set("delivery-option", deliveryOption);
    url.searchParams.set("exclude", "");
    url.searchParams.set("exclude-feedback", "true");
    url.searchParams.set("include-filters", "true");
    url.searchParams.set("include-future-feedback", "false");
    if(code) url.searchParams.set("postcode", code);
    url.searchParams.set("preference", "original");
    if(sku) url.searchParams.set("product-sku", sku);
    url.searchParams.set("servings", "2");
    url.searchParams.set("subscription", subscriptionId);
    url.searchParams.set("week", week);
    
    return await makeAuthenticatedRequest('GET', `${endpoint}?${url.searchParams.toString()}`);
}

export async function getDefaultSubscriptionId() {
    await ensureAuthenticated();
    if (memoryAuthData.subscription_id) return memoryAuthData.subscription_id;
    
    console.log("🔍 First use: automatically fetching subscription ID...");
    const subs = await getSubscriptions();
    let subId = null;
    
    if (Array.isArray(subs) && subs.length > 0) subId = subs[0].id;
    else if (subs.items && subs.items.length > 0) subId = subs.items[0].id;
    else if (subs.data && subs.data.length > 0) subId = subs.data[0].id;

    if (!subId) throw new Error("Could not find a subscription: " + JSON.stringify(subs));

    memoryAuthData.subscription_id = subId;
    await saveAuth(memoryAuthData);
    console.log(`✅ Subscription [${subId}] found and cached.`);
    return subId;
}

export async function getDeliveryDate(subscriptionId, week) {
    const endpoint = `/gw/api/subscriptions/${subscriptionId}/delivery_dates/${week}`;
    return await makeAuthenticatedRequest('GET', endpoint);
}

/**
 * Computes the next actionable week (based on Thursday night cutoff)
 * Rule: if we are before Thursday midnight, target is CURRENT_WEEK + 1
 *       if we are after Thursday midnight, target is CURRENT_WEEK + 2 (W+1 is already locked)
 */
export function getNextActionableWeek() {
    const now = new Date();
    
    // ISO week calculation helper
    const getISOWeek = (date) => {
        const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
        const dayNum = d.getUTCDay() || 7;
        d.setUTCDate(d.getUTCDate() + 4 - dayNum);
        const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
        const week = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
        return { year: d.getUTCFullYear(), week };
    };

    const current = getISOWeek(now);
    const dayOfWeek = now.getDay(); // 0=Sunday, 1=Monday, ..., 4=Thursday, 5=Friday, 6=Saturday

    let targetWeekNum;
    let targetYear = current.year;

    // Monday (1) -> Thursday (4): target next week (W+1)
    // Friday (5) -> Sunday (0): target W+2
    if (dayOfWeek >= 1 && dayOfWeek <= 4) {
        targetWeekNum = current.week + 1;
    } else {
        targetWeekNum = current.week + 2;
    }

    // Handle year overflow (e.g. W53 -> W1 of next year)
    // Simplified by shifting the date by N weeks
    const offsetDate = new Date();
    offsetDate.setDate(now.getDate() + (dayOfWeek >= 1 && dayOfWeek <= 4 ? 7 : 14));
    const target = getISOWeek(offsetDate);

    return `${target.year}-W${String(target.week).padStart(2, '0')}`;
}

/**
 * Returns the Monday-to-Sunday date range for a given ISO week string (e.g. "2026-W21")
 * as a human-readable string like "May 18 – May 24, 2026".
 */
export function getWeekDateRange(isoWeek) {
    const [yearStr, weekStr] = isoWeek.split('-W');
    const year = parseInt(yearStr, 10);
    const week = parseInt(weekStr, 10);

    // ISO week 1 is the week containing the first Thursday of the year.
    // Monday of week 1: find Jan 4 (always in W1), then go back to Monday.
    const jan4 = new Date(Date.UTC(year, 0, 4));
    const dayOfJan4 = jan4.getUTCDay() || 7; // 1=Mon ... 7=Sun
    const monday = new Date(jan4);
    monday.setUTCDate(jan4.getUTCDate() - (dayOfJan4 - 1) + (week - 1) * 7);

    const sunday = new Date(monday);
    sunday.setUTCDate(monday.getUTCDate() + 6);

    const fmt = (d) => d.toLocaleDateString('en-GB', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    return `${fmt(monday)} – ${fmt(sunday)}, ${year}`;
}
