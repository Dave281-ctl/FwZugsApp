import { api, ApiError } from './api';
import type { AppConfig, Me, Theme } from './types';

export const app = $state<{ config: AppConfig | null; me: Me | null; ready: boolean }>({
  config: null,
  me: null,
  ready: false,
});

export async function loadConfig() {
  app.config = await api.get<AppConfig>('/api/config');
  applyBranding();
}

export async function loadMe() {
  try {
    app.me = await api.get<Me>('/api/me');
    applyTheme(app.me.settings.theme);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) app.me = null;
    else throw err;
  }
}

export function can(permission: string): boolean {
  return Boolean(app.me && (app.me.isAdmin || app.me.permissions.includes(permission)));
}

export function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
}

export function applyBranding() {
  const b = app.config?.branding;
  if (!b) return;
  const root = document.documentElement.style;
  root.setProperty('--color-primary', b.primaryColor);
  root.setProperty('--color-secondary', b.secondaryColor);
  document.title = b.appName;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', b.secondaryColor);
}

export function displayName(p: {
  firstName: string | null;
  lastName: string | null;
  email?: string;
}) {
  const name = [p.firstName, p.lastName].filter(Boolean).join(' ');
  return name || p.email || 'Unbekannt';
}

export function isStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export { formatDate, formatDateTime } from './format';
