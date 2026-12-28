// Compte partagé entre appareils (Supabase) : connexion par e-mail et mot de passe,
// et un fichier de synchronisation par compte, rangé dans le dossier de l'utilisateur.

import { CLOUD_URL, CLOUD_KEY, CLOUD_BUCKET } from './cloud-config.js';
import { tr } from './i18n.js';

const SESSION_KEY = 'notes-filantes-cloud';

const MESSAGES = [
  [/invalid login credentials/i, tr('E-mail ou mot de passe incorrect.')],
  [/email not confirmed/i, tr('Adresse pas encore confirmée : ouvrez le lien reçu par e-mail, puis reconnectez-vous.')],
  [/already registered|already been registered|user already exists/i, tr('Un compte existe déjà avec cette adresse : utilisez « Se connecter ».')],
  [/password should be at least|weak password/i, tr('Mot de passe trop court (6 caractères au moins).')],
  [/signups not allowed|signup is disabled/i, tr('La création de comptes est fermée sur ce projet.')],
  [/should be different from the old/i, tr('Choisissez un mot de passe différent de l’ancien.')],
  [/token is expired|invalid jwt|session.*(not found|missing|not exist)/i, tr('Lien expiré : redemandez un e-mail avec « Mot de passe oublié ? ».')],
  [/rate limit|for security purposes/i, tr('Trop de tentatives : réessayez dans quelques minutes.')],
  [/unable to validate email|invalid email/i, tr('Adresse e-mail invalide.')],
];

function niceError(status, body) {
  const raw = body?.error_description || body?.msg || body?.message || body?.error || '';
  for (const [re, text] of MESSAGES) if (re.test(raw)) return new Error(text);
  if (status === 0) return new Error(tr('Pas de connexion à Internet.'));
  return new Error(tr`Erreur du serveur (${status}) ${raw}`.trim());
}

// Retour du lien « mot de passe oublié » : Supabase met le résultat après le # de l'adresse.
// Renvoie { token, email }, { error } si le lien n'est plus valable, ou null si l'adresse ne contient rien de tel.
export function parseRecovery(hash) {
  const p = new URLSearchParams(String(hash || '').replace(/^#/, ''));
  if (p.get('error_code') || p.get('error_description')) {
    return { error: tr('Ce lien n’est plus valable (expiré ou déjà utilisé) : redemandez un e-mail si besoin.') };
  }
  const token = p.get('access_token');
  if (p.get('type') !== 'recovery' || !token) return null;
  let email = '';
  try {
    email = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).email || '';
  } catch {
    /* adresse illisible : simplement pas affichée */
  }
  return { token, email };
}

export class Cloud {
  constructor(storage = localStorage, { url = CLOUD_URL, key = CLOUD_KEY, bucket = CLOUD_BUCKET, fetchFn = (...a) => fetch(...a) } = {}) {
    this.storage = storage;
    this.url = url.replace(/\/+$/, '');
    this.key = key;
    this.bucket = bucket;
    this.fetch = fetchFn;
    try {
      this.session = JSON.parse(storage.getItem(SESSION_KEY) || 'null');
    } catch {
      this.session = null;
    }
  }

  get configured() {
    return !!(this.url && this.key);
  }

  get signedIn() {
    return !!this.session?.refresh_token;
  }

  get email() {
    return this.session?.user?.email || '';
  }

  saveSession(s) {
    this.session = s;
    if (s) this.storage.setItem(SESSION_KEY, JSON.stringify(s));
    else this.storage.removeItem(SESSION_KEY);
  }

  async request(path, { method = 'GET', body, auth = false, headers = {}, raw = false } = {}) {
    const h = { apikey: this.key, ...headers };
    if (auth) h.Authorization = `Bearer ${await this.token()}`; // sinon la clé publique seule (en-tête apikey) suffit
    if (body !== undefined && typeof body !== 'string') h['Content-Type'] = 'application/json';
    let res;
    try {
      res = await this.fetch(`${this.url}${path}`, { method, headers: h, cache: 'no-store', body: body === undefined || typeof body === 'string' ? body : JSON.stringify(body) });
    } catch {
      throw niceError(0);
    }
    if (raw) return res;
    let data = null;
    try {
      data = await res.json();
    } catch {
      /* réponse vide */
    }
    if (!res.ok) throw niceError(res.status, data);
    return data;
  }

  sessionFrom(data) {
    return {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expires_at: Date.now() + (data.expires_in || 3600) * 1000,
      user: { id: data.user?.id, email: data.user?.email },
    };
  }

  // Crée le compte ; renvoie true si la connexion est immédiate, false s'il faut confirmer l'adresse
  async signUp(email, password) {
    const data = await this.request('/auth/v1/signup', { method: 'POST', body: { email, password } });
    if (data?.access_token) {
      this.saveSession(this.sessionFrom(data));
      return true;
    }
    return false;
  }

  async signIn(email, password) {
    const data = await this.request('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } });
    this.saveSession(this.sessionFrom(data));
  }

  // Envoie l'e-mail « mot de passe oublié » (même réponse si l'adresse n'a pas de compte)
  async requestReset(email, redirectTo) {
    await this.request(`/auth/v1/recover?redirect_to=${encodeURIComponent(redirectTo)}`, { method: 'POST', body: { email } });
  }

  // Enregistre le nouveau mot de passe avec le jeton du lien reçu, puis connecte l'appareil
  async resetPassword(token, password) {
    const user = await this.request('/auth/v1/user', { method: 'PUT', headers: { Authorization: `Bearer ${token}` }, body: { password } });
    await this.signIn(user.email, password);
  }

  async signOut() {
    const s = this.session;
    this.saveSession(null);
    if (s?.access_token) {
      try {
        await this.fetch(`${this.url}/auth/v1/logout`, { method: 'POST', headers: { apikey: this.key, Authorization: `Bearer ${s.access_token}` } });
      } catch {
        /* hors ligne : la session locale est effacée quand même */
      }
    }
  }

  // Jeton d'accès valide (renouvelé une minute avant son expiration)
  async token() {
    const s = this.session;
    if (!s) throw new Error(tr('Connectez-vous d’abord à votre compte.'));
    if (s.expires_at - Date.now() > 60000) return s.access_token;
    try {
      const data = await this.request('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: s.refresh_token } });
      this.saveSession({ ...this.sessionFrom(data), user: data.user ? { id: data.user.id, email: data.user.email } : s.user });
      return this.session.access_token;
    } catch (err) {
      if (/\(4\d\d\)/.test(err.message)) {
        this.saveSession(null);
        throw new Error(tr('Session expirée : reconnectez-vous à votre compte.'));
      }
      throw err;
    }
  }

  get path() {
    return `${this.bucket}/${this.session.user.id}/notes-filantes.json`;
  }

  // Données enregistrées par vos appareils (null s'il n'y en a pas encore)
  async download() {
    await this.token();
    const res = await this.request(`/storage/v1/object/authenticated/${this.path}`, { auth: true, raw: true });
    if (res.status === 404 || res.status === 400) {
      let body = null;
      try {
        body = await res.json();
      } catch {
        /* vide */
      }
      if (res.status === 404 || /not.?found/i.test(JSON.stringify(body || ''))) return null;
      throw niceError(res.status, body);
    }
    if (!res.ok) {
      let body = null;
      try {
        body = await res.json();
      } catch {
        /* vide */
      }
      throw niceError(res.status, body);
    }
    return res.text();
  }

  async upload(text) {
    await this.token();
    await this.request(`/storage/v1/object/${this.path}`, {
      method: 'POST',
      auth: true,
      headers: { 'x-upsert': 'true', 'Content-Type': 'application/json' },
      body: text,
    });
  }
}
