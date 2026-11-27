import { Injectable, inject } from '@angular/core';
import { ApiService } from './api.service';
import { SessionService } from './session.service';

/**
 * Sliding session: while the app is open (or whenever it is opened again), a login older than RENEW_AFTER is swapped
 * for a fresh token via POST /v1/auth/refresh, so people who use the site are not logged out after the fixed token
 * lifetime (staff 7 days, customers 30 days). A login left unused for the full lifetime still expires.
 * Failures are ignored: a 401 already ends the session (api.interceptor); support sessions answer 403 and are not
 * extendable by design.
 */
@Injectable({ providedIn: 'root' })
export class SessionKeeperService {
  private readonly api = inject(ApiService);
  private readonly session = inject(SessionService);

  static readonly RENEW_AFTER_MS = 12 * 3600 * 1000;
  private static readonly CHECK_EVERY_MS = 30 * 60 * 1000;

  private started = false;
  private inFlight = false;
  /** Tokens the server refused to extend (support sessions): don't ask again. */
  private readonly notExtendable = new Set<string>();

  start(): void {
    if (this.started || typeof window === 'undefined') return;
    this.started = true;
    this.check();
    setInterval(() => this.check(), SessionKeeperService.CHECK_EVERY_MS);
    window.addEventListener('focus', () => this.check());
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') this.check(); });
  }

  private check(): void {
    const s = this.session.session();
    if (!s?.token || this.inFlight || this.notExtendable.has(s.token)) return;
    if (s.expiresAt * 1000 <= Date.now()) {
      this.session.clear();
      return;
    }
    const issuedAt = SessionKeeperService.issuedAtMs(s.token);
    if (issuedAt === null || Date.now() - issuedAt < SessionKeeperService.RENEW_AFTER_MS) return;
    this.inFlight = true;
    const token = s.token;
    this.api.refresh().subscribe({
      next: () => { this.inFlight = false; },
      error: err => {
        this.inFlight = false;
        if (err?.status === 403) this.notExtendable.add(token);
      }
    });
  }

  /** "iat" of a JWT, in ms (null if the token cannot be read). */
  static issuedAtMs(token: string): number | null {
    try {
      const part = token.split('.')[1];
      const json = atob(part.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - part.length % 4) % 4));
      const iat = Number(JSON.parse(json).iat);
      return Number.isFinite(iat) && iat > 0 ? iat * 1000 : null;
    } catch {
      return null;
    }
  }
}
