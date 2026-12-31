export const CUSTOMER_TEST_USER_ID = 'production-experience-customer-test-user';

export const ALLOWED_EVENT_TYPES = new Set([
  'PAGE_VIEW',
  'PAGE_LEAVE',
  'FUNNEL_STEP',
  'FRICTION',
  'SYSTEM_ERROR',
  'UPLOAD_ERROR',
  'AUTH_EXPIRED',
  'WECHAT_NATIVE',
  'NOTIFICATION_AUTH',
  'CS_ACTION',
  'SHARE_ACTION',
  'SEARCH_ACTION',
  'AI_SCAN',
]);

export const ALLOWED_FUNNEL_KEYS = new Set([
  'auth_address',
  'dog_profile',
  'fresh_food',
  'tasting_pack',
  'custom_recipe',
  'supplement_diy',
  'health_share',
  'me_fulfillment',
  'wecom_cs',
  'notification',
]);

export const ALLOWED_ENV_VERSIONS = new Set(['release', 'trial', 'develop']);

export const MAX_BATCH_SIZE = 50;
export const MAX_PROPERTIES_KEYS = 16;
export const MAX_PROPERTIES_JSON_BYTES = 2048;
export const MAX_STRING_PROP_LEN = 120;

const EVENT_NAME_RE = /^[a-zA-Z0-9_.:-]{1,80}$/;

/** 严禁落库的敏感/隐私字段名（忽略大小写子串匹配） */
const FORBIDDEN_PROP_SUBSTRINGS = [
  'phone',
  'mobile',
  'password',
  'token',
  'secret',
  'addressdetail',
  'detailaddress',
  'clipboard',
  'rawtext',
  'chattext',
  'messagecontent',
  'contenttext',
  'feedbacktext',
  'reasontext',
  'idcard',
  'openid',
  'unionid',
];

export function normalizePagePath(raw?: string | null): string | null {
  const value = String(raw || '').trim();
  if (!value) return null;
  const noQuery = value.split('?')[0].replace(/^\/+/, '');
  if (!noQuery) return null;
  return noQuery.slice(0, 180);
}

export function isStaffPagePath(pagePath?: string | null): boolean {
  const normalized = normalizePagePath(pagePath);
  if (!normalized) return false;
  return normalized.startsWith('pages/staff-');
}

export function sanitizeEventType(raw?: string | null): string | null {
  const value = String(raw || '').trim().toUpperCase();
  return ALLOWED_EVENT_TYPES.has(value) ? value : null;
}

export function sanitizeEventName(raw?: string | null): string | null {
  const value = String(raw || '').trim();
  if (!EVENT_NAME_RE.test(value)) return null;
  return value;
}

export function sanitizeFunnelKey(raw?: string | null): string | null {
  const value = String(raw || '').trim().toLowerCase();
  if (!value) return null;
  return ALLOWED_FUNNEL_KEYS.has(value) ? value : null;
}

export function sanitizeEnvVersion(raw?: string | null): string {
  const value = String(raw || '').trim().toLowerCase();
  return ALLOWED_ENV_VERSIONS.has(value) ? value : 'release';
}

export function sanitizeShortString(
  raw: unknown,
  maxLen: number,
): string | null {
  if (raw === undefined || raw === null) return null;
  const str = String(raw).trim();
  if (!str) return null;
  return str.slice(0, maxLen);
}

function isForbiddenPropKey(key: string): boolean {
  const lower = key.toLowerCase().replace(/[_-]/g, '');
  if (lower === 'detail' || lower === 'remark' || lower === 'note') return true;
  return FORBIDDEN_PROP_SUBSTRINGS.some((sub) => lower.includes(sub));
}

export function sanitizeProperties(
  raw: unknown,
): Record<string, string | number | boolean | null> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }

  const out: Record<string, string | number | boolean | null> = {};
  let count = 0;

  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= MAX_PROPERTIES_KEYS) break;
    const cleanKey = String(key || '').trim().slice(0, 48);
    if (!cleanKey || isForbiddenPropKey(cleanKey)) continue;

    if (val === null || val === undefined) {
      out[cleanKey] = null;
      count += 1;
    } else if (typeof val === 'boolean') {
      out[cleanKey] = val;
      count += 1;
    } else if (typeof val === 'number' && Number.isFinite(val)) {
      out[cleanKey] = val;
      count += 1;
    } else if (typeof val === 'string') {
      // Mask any accidental 11-digit China mobile numbers in short diagnostic labels
      const masked = val
        .replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g, '1**********')
        .trim()
        .slice(0, MAX_STRING_PROP_LEN);
      out[cleanKey] = masked;
      count += 1;
    } else if (Array.isArray(val)) {
      const joined = val
        .slice(0, 6)
        .map((v) => String(v ?? '').trim().slice(0, 24))
        .filter(Boolean)
        .join(',');
      if (joined) {
        out[cleanKey] = joined.slice(0, MAX_STRING_PROP_LEN);
        count += 1;
      }
    }
  }

  if (count === 0) return null;

  try {
    const serialized = JSON.stringify(out);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_PROPERTIES_JSON_BYTES) {
      return { truncated: true };
    }
  } catch {
    return null;
  }

  return out;
}

export function inferNotificationScene(
  targetPage?: string | null,
  templateId?: string | null,
): string {
  const page = String(targetPage || '').toLowerCase();
  const tpl = String(templateId || '').toLowerCase();
  if (page.includes('custom-recipe') || page.includes('recipe-detail'))
    return 'CUSTOM_RECIPE';
  if (page.includes('supplement')) return 'SUPPLEMENT';
  if (page.includes('shipping') || page.includes('order-detail'))
    return 'SHIPPING';
  if (page.includes('vaccine') || tpl.includes('vaccine')) return 'VACCINE';
  if (
    page.includes('weight-goal') ||
    page.includes('tab=weight') ||
    tpl.includes('weight')
  )
    return 'WEIGHT';
  if (page.includes('dog-health') || page.includes('dog-profile-health'))
    return 'FOLLOWUP';
  return 'OTHER';
}

export function parseWechatErrorCode(error?: string | null): string | null {
  const raw = String(error || '').trim();
  if (!raw) return null;
  const match = raw.match(/^(\d{4,6})\b/);
  return match ? match[1] : null;
}
