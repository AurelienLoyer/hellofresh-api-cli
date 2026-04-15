import fs from 'fs/promises';
import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
import 'dotenv/config';

const AUTH_FILE = 'auth.json';
const BASE_URL = process.env.BASE_URL || "https://www.hellofresh.fr";
const COUNTRY = "FR";
const LOCALE = "fr-FR";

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
        console.log("🔄 L'access token est expiré, tentative de rafraîchissement...");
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
            console.error("❌ Échec du rafraîchissement du token:", err.message);
            authData = null; 
        }
    }

    if (!authData || (isExpired && !authData)) {
        console.log("🔑 Initialisation de la session (cookies de base)...");
        // Etape clé : Initier les cookies sur la homepage avant le login pour éviter l'erreur crypto/rsa
        await client.get(BASE_URL);

        console.log("🔑 Authentification requise, tentative de login complet...");
        const url = new URL("/gw/login", BASE_URL);
        url.searchParams.set("country", COUNTRY);
        url.searchParams.set("locale", LOCALE);

        const response = await client.post(url.toString(), {
            json: { username: process.env.USERNAME, password: process.env.PASSWORD }
        });
        
        if (response.statusCode >= 400) {
            throw new Error(`Erreur Login: HTTP ${response.statusCode} - ${response.body}`);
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
// ACTIONS DU CLI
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
    
    console.log("🔍 Première utilisation : récupération automatique de l'ID de souscription...");
    const subs = await getSubscriptions();
    let subId = null;
    
    if (Array.isArray(subs) && subs.length > 0) subId = subs[0].id;
    else if (subs.items && subs.items.length > 0) subId = subs.items[0].id;
    else if (subs.data && subs.data.length > 0) subId = subs.data[0].id;

    if (!subId) throw new Error("Impossible de trouver une subscription: " + JSON.stringify(subs));

    memoryAuthData.subscription_id = subId;
    await saveAuth(memoryAuthData);
    console.log(`✅ Souscription [${subId}] trouvée et mémorisée.`);
    return subId;
}

export async function getDeliveryDate(subscriptionId, week) {
    const endpoint = `/gw/api/subscriptions/${subscriptionId}/delivery_dates/${week}`;
    return await makeAuthenticatedRequest('GET', endpoint);
}

/**
 * Calcule la prochaine semaine à valider (basé sur le cutoff du jeudi soir)
 * Règle : Si on est avant jeudi minuit, la cible est SEMAINE_ACTUELLE + 1
 *         Si on est après jeudi minuit, la cible est SEMAINE_ACTUELLE + 2 (car S+1 est déjà verrouillée)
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
    const dayOfWeek = now.getDay(); // 0=Dimanche, 1=Lundi, ..., 4=Jeudi, 5=Vendredi, 6=Samedi

    let targetWeekNum;
    let targetYear = current.year;

    // Si on est Lundi (1) -> Jeudi (4), on vise la semaine prochaine (W+1)
    // Si on est Vendredi (5) -> Dimanche (0), on vise W+2
    if (dayOfWeek >= 1 && dayOfWeek <= 4) {
        targetWeekNum = current.week + 1;
    } else {
        targetWeekNum = current.week + 2;
    }

    // Gestion du débordement (ex: W53 -> W1 de l'année suivante)
    // On peut simplifier en recréant une date décalée de N semaines
    const offsetDate = new Date();
    offsetDate.setDate(now.getDate() + (dayOfWeek >= 1 && dayOfWeek <= 4 ? 7 : 14));
    const target = getISOWeek(offsetDate);

    return `${target.year}-W${String(target.week).padStart(2, '0')}`;
}
