const INDIVIDUAL_PREMIUM_MODULES = ['hostel', 'mess', 'library', 'complaints', 'security'];
const ALL_VALID_MODULE_KEYS = new Set([...INDIVIDUAL_PREMIUM_MODULES, 'all']);

const parseModuleList = (rawModules) => {
  if (Array.isArray(rawModules)) {
    return rawModules.map((m) => String(m || '').trim().toLowerCase()).filter(Boolean);
  }
  if (typeof rawModules === 'string') {
    const trimmed = rawModules.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.map((m) => String(m || '').trim().toLowerCase()).filter(Boolean);
      }
    } catch {
      return trimmed
        .split(',')
        .map((m) => m.trim().toLowerCase())
        .filter(Boolean);
    }
  }
  return [];
};

const parseBooleanFlag = (val) => {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') return val.trim().toLowerCase() === 'true';
  return Boolean(val);
};

/**
 * Normalize premium licensing flags and module keys consistently for College create/update.
 */
const normalizePremiumConfig = ({ unlockedModules, isPremiumUnlocked } = {}) => {
  const parsed = parseModuleList(unlockedModules).filter((k) => ALL_VALID_MODULE_KEYS.has(k));
  const uniqueIndividuals = INDIVIDUAL_PREMIUM_MODULES.filter((k) => parsed.includes(k));
  const flagEnabled = parseBooleanFlag(isPremiumUnlocked);
  const allSelected =
    flagEnabled ||
    parsed.includes('all') ||
    uniqueIndividuals.length === INDIVIDUAL_PREMIUM_MODULES.length;

  if (allSelected) {
    return {
      isPremiumUnlocked: true,
      unlockedModules: [...INDIVIDUAL_PREMIUM_MODULES, 'all']
    };
  }

  return {
    isPremiumUnlocked: false,
    unlockedModules: uniqueIndividuals
  };
};

/**
 * Toggle a single module (or 'all') on an existing College document while keeping
 * `isPremiumUnlocked` and `unlockedModules` strictly consistent.
 */
const applyModuleToggle = (college, moduleKey, enable) => {
  const normalizedKey = String(moduleKey || '').trim().toLowerCase();
  if (!ALL_VALID_MODULE_KEYS.has(normalizedKey)) {
    return {
      isPremiumUnlocked: Boolean(college.isPremiumUnlocked),
      unlockedModules: Array.isArray(college.unlockedModules) ? college.unlockedModules : []
    };
  }

  if (normalizedKey === 'all') {
    const result = enable
      ? normalizePremiumConfig({ isPremiumUnlocked: true, unlockedModules: ['all'] })
      : { isPremiumUnlocked: false, unlockedModules: [] };
    college.isPremiumUnlocked = result.isPremiumUnlocked;
    college.unlockedModules = result.unlockedModules;
    return result;
  }

  // Start from expanded list if full suite was previously unlocked
  const currentExpanded =
    college.isPremiumUnlocked || (college.unlockedModules || []).includes('all')
      ? [...INDIVIDUAL_PREMIUM_MODULES]
      : (college.unlockedModules || []).filter((k) => INDIVIDUAL_PREMIUM_MODULES.includes(k));

  const updated = enable
    ? Array.from(new Set([...currentExpanded, normalizedKey]))
    : currentExpanded.filter((k) => k !== normalizedKey);

  const result = normalizePremiumConfig({
    isPremiumUnlocked: false,
    unlockedModules: updated
  });

  college.isPremiumUnlocked = result.isPremiumUnlocked;
  college.unlockedModules = result.unlockedModules;
  return result;
};

/**
 * Keep embedded upgradeRequests in sync when modules are disabled/enabled from Edit College or Toggle.
 */
const syncUpgradeRequestStatuses = (college) => {
  if (!Array.isArray(college.upgradeRequests) || college.upgradeRequests.length === 0) return;

  const activeSet = new Set(college.unlockedModules || []);
  const isAllActive = Boolean(college.isPremiumUnlocked) || activeSet.has('all');

  college.upgradeRequests.forEach((reqItem) => {
    const keys =
      Array.isArray(reqItem.moduleKeys) && reqItem.moduleKeys.length > 0
        ? reqItem.moduleKeys
        : reqItem.moduleKey
          ? reqItem.moduleKey.split(',').map((k) => k.trim()).filter(Boolean)
          : [];

    if (keys.length === 0) return;

    const nowAllCovered = isAllActive || (!keys.includes('all') && keys.every((k) => activeSet.has(k)));
    if (reqItem.status === 'Approved' && !nowAllCovered) {
      reqItem.status = 'Locked';
      reqItem.lockedAt = new Date();
      reqItem.actionBy = 'SuperAdmin';
    } else if (reqItem.status === 'Locked' && nowAllCovered) {
      reqItem.status = 'Approved';
      reqItem.approvedAt = new Date();
      reqItem.actionBy = 'SuperAdmin';
    }
  });
};

module.exports = {
  INDIVIDUAL_PREMIUM_MODULES,
  normalizePremiumConfig,
  applyModuleToggle,
  syncUpgradeRequestStatuses
};
