import { createHash } from 'node:crypto';

export function sha256Receipt(payload) {
  const canonical = typeof payload === 'string'
    ? payload
    : JSON.stringify(payload, Object.keys(payload || {}).sort());
  return createHash('sha256').update(canonical).digest('hex');
}

export function buildReviewReceipt({ approvalId, optionIndex, store, landedCost, currency = 'INR', timestamp }) {
  const ts = timestamp || new Date().toISOString();
  const payload = {
    approvalId: String(approvalId || ''),
    currency: String(currency),
    landedCost: Number.isFinite(Number(landedCost)) ? Math.round(Number(landedCost)) : null,
    optionIndex: Number(optionIndex),
    store: String(store || ''),
    timestamp: ts,
  };
  return {
    ...payload,
    sha256: sha256Receipt(payload),
  };
}

export function toggleComposerMode(currentMode) {
  return String(currentMode || 'ask').toLowerCase() === 'modify' ? 'ask' : 'modify';
}

export function getComposerPlaceholder(mode, scope = 'Memory Hub') {
  return String(mode || 'ask').toLowerCase() === 'modify'
    ? `Describe what to change in ${scope}...`
    : `Ask your ${scope} anything (or click Ask on a task)...`;
}

// baseDomain is your own site, for example 'example.com'. Links to it or to one level of
// its subdomains open in the inline viewer; everything else opens normally.
export function isWebsiteViewerUrl(rawHref, excludedSubdomains = new Set(), baseDomain = 'example.com') {
  if (!rawHref || !baseDomain) return null;
  const base = String(baseDomain).toLowerCase().replace(/^\.+|\.+$/g, '');
  let parsed;
  try {
    parsed = new URL(rawHref, 'https://' + base + '/');
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  const host = parsed.hostname.toLowerCase();
  if (host === base || host === 'www.' + base) return parsed.href;
  if (!host.endsWith('.' + base)) return null;
  const sub = host.slice(0, -(base.length + 1));
  if (!sub || sub.includes('.') || excludedSubdomains.has(sub)) return null;
  return parsed.href;
}

export function visibleFilterPills(items = []) {
  return items.filter((item) => item && Number(item.count) > 0);
}

export function resolveWorkspaceTab(group) {
  const normalized = String(group || '').trim().toLowerCase();
  if (normalized === 'personal') return { tab: 'operations', subgroup: 'personal' };
  if (['memory', 'research', 'build', 'operations', 'network'].includes(normalized)) {
    return { tab: normalized, subgroup: null };
  }
  return { tab: 'memory', subgroup: null };
}
