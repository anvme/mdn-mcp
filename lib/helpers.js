/**
 * Helper functions for mdn-mcp server.
 */

// ─── Constants ─────────────────────────────────────────────────────────────

const ENTITY_MAP = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&nbsp;": " ",
};
const ENTITY_RE = /&(?:amp|lt|gt|quot|nbsp|#39);/g;

export const BROWSERS = [
  ["Chrome", "chrome"],
  ["Edge", "edge"],
  ["Firefox", "firefox"],
  ["Safari", "safari"],
  ["Opera", "opera"],
  ["Safari iOS", "safari_ios"],
  ["Chrome Android", "chrome_android"],
  ["Firefox Android", "firefox_for_android"],
  ["Node.js", "nodejs"],
  ["Deno", "deno"],
  ["Bun", "bun"],
];

// ─── Functions ─────────────────────────────────────────────────────────────

/**
 * Strip HTML tags and decode common entities.
 * @param {string} html
 * @returns {string}
 */
export function stripHtml(html) {
  if (!html) return "";
  let text = html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<\/li>/gi, "\n")
    .replace(/<\/h[1-6]>/gi, "\n\n")
    .replace(/<[^>]*>/g, "");

  text = text.replace(ENTITY_RE, (m) => ENTITY_MAP[m] || m);

  text = text.replace(/\n{3,}/g, "\n\n").replace(/[ \t]+/g, " ");
  return text.trim();
}

/**
 * Extract and format sections from doc.body.
 * @param {Array} body - The doc.body array from MDN JSON API
 * @param {string[]} [sectionIds] - Optional section IDs to filter
 * @returns {string}
 */
export function extractSections(body, sectionIds) {
  if (!Array.isArray(body)) return "";

  const parts = [];

  for (const section of body) {
    const type = section.type;
    const value = section.value || section;

    if (type === "prose") {
      const id = value.id || null;
      const title = value.title || "";
      const content = value.content || "";

      if (sectionIds && sectionIds.length > 0) {
        if (id && !sectionIds.includes(id)) continue;
        if (!id && !sectionIds.includes("intro")) continue;
      }

      if (title) {
        parts.push(`## ${title}\n\n${stripHtml(content)}`);
      } else {
        parts.push(stripHtml(content));
      }
    } else if (type === "specifications") {
      if (sectionIds && sectionIds.length > 0 && !sectionIds.includes("specifications")) continue;
      const specs = value.specifications || [];
      if (specs.length > 0) {
        parts.push(
          `## Specifications\n\n${specs.map((s) => `- ${s.title}: ${s.bcdSpecificationURL || s.url || ""}`).join("\n")}`
        );
      }
    } else if (type === "browser_compatibility") {
      if (sectionIds && sectionIds.length > 0 && !sectionIds.includes("browser_compatibility")) continue;
      parts.push(
        `## Browser Compatibility\n\nUse the **mdn_compat** tool with the feature path for detailed browser support data.`
      );
    }
  }

  return parts.join("\n\n");
}

/**
 * Format BCD compat data for a feature path.
 * @param {string} featurePath - Dot-separated BCD path
 * @param {object} bcdData - The BCD data object
 * @returns {{ text: string, isError: boolean }}
 */
export function formatCompat(featurePath, bcdData) {
  const keys = featurePath.split(".");
  let current = bcdData;

  for (let i = 0; i < keys.length; i++) {
    if (current == null || typeof current !== "object") {
      return {
        text: `Path not found: "${featurePath}" — failed at "${keys[i]}". No data at "${keys.slice(0, i).join(".")}".`,
        isError: true,
      };
    }
    if (!(keys[i] in current)) {
      const available = Object.keys(current)
        .filter((k) => !k.startsWith("__"))
        .slice(0, 30);
      const prefix = keys.slice(0, i).join(".") || "(root)";
      return {
        text: `Key "${keys[i]}" not found at "${prefix}".\n\nAvailable keys (up to 30): ${available.join(", ")}`,
        isError: true,
      };
    }
    current = current[keys[i]];
  }

  const compat = current.__compat;
  if (!compat) {
    const subKeys = Object.keys(current)
      .filter((k) => !k.startsWith("__"))
      .slice(0, 40);
    return {
      text: `"${featurePath}" is a category, not a leaf feature. No __compat data here.\n\nSub-features: ${subKeys.join(", ")}`,
      isError: true,
    };
  }

  const support = compat.support || {};
  const status = compat.status || {};

  const lines = [`# Browser Compatibility: ${featurePath}\n`];

  // Status flags
  const flags = [];
  if (status.deprecated) flags.push("⚠️  DEPRECATED");
  if (status.experimental) flags.push("🧪 Experimental");
  if (status.standard_track) flags.push("📋 Standards Track");
  if (flags.length > 0) lines.push(flags.join(" | ") + "\n");

  // Baseline info from compat
  if (compat.description) {
    lines.push(`${compat.description}\n`);
  }

  lines.push("| Browser | Version Added |");
  lines.push("|---------|---------------|");

  for (const [name, key] of BROWSERS) {
    const entry = support[key];
    if (!entry) continue;

    const first = Array.isArray(entry) ? entry[0] : entry;
    let version = "?";
    if (first.version_added === true) version = "Yes";
    else if (first.version_added === false) version = "No";
    else if (first.version_added === null) version = "?";
    else if (first.version_added) version = String(first.version_added);

    if (first.flags && first.flags.length > 0) {
      version += " (behind flag)";
    }
    if (first.prefix) {
      version += ` (${first.prefix} prefix)`;
    }

    lines.push(`| ${name} | ${version} |`);
  }

  if (compat.mdn_url) {
    lines.push(`\nMDN: ${compat.mdn_url}`);
  }
  if (compat.spec_url) {
    const specUrls = Array.isArray(compat.spec_url) ? compat.spec_url : [compat.spec_url];
    lines.push(`Spec: ${specUrls.join(", ")}`);
  }

  return { text: lines.join("\n"), isError: false };
}

/**
 * Normalize an MDN doc path — strip full URLs, locale prefixes, leading/trailing slashes.
 * @param {string} rawPath
 * @returns {string}
 */
export function normalizePath(rawPath) {
  return rawPath
    .replace(/^https?:\/\/developer\.mozilla\.org\/([\w-]+\/)?docs\//, "")
    .replace(/^\/?(en-US\/)?docs\//, "")
    .replace(/^\/+/, "")
    .replace(/\/+$/, "");
}

// ─── Cache ───────────────────────────────────────────────────────────────────

const DEFAULT_TTL = 5 * 60 * 1000; // 5 minutes
const MAX_ENTRIES = 100;

/**
 * Simple in-memory TTL cache.
 * @param {{ ttl?: number, max?: number }} [opts]
 */
export function createCache(opts = {}) {
  const ttl = opts.ttl ?? DEFAULT_TTL;
  const max = opts.max ?? MAX_ENTRIES;
  const store = new Map();

  return {
    get(key) {
      const entry = store.get(key);
      if (!entry) return undefined;
      if (Date.now() - entry.ts > ttl) {
        store.delete(key);
        return undefined;
      }
      return entry.data;
    },
    set(key, data) {
      // Evict oldest if at capacity
      if (store.size >= max) {
        const oldest = store.keys().next().value;
        store.delete(oldest);
      }
      store.set(key, { data, ts: Date.now() });
    },
    get size() {
      return store.size;
    },
    clear() {
      store.clear();
    },
  };
}

// ─── Truncation ──────────────────────────────────────────────────────────────

const DEFAULT_MAX_LENGTH = 5000;

/**
 * Truncate text with a continuation hint for the LLM.
 * @param {string} text - Full content
 * @param {number} [maxLen] - Max chars to return
 * @param {number} [startIdx] - Character offset to start from
 * @returns {{ text: string, truncated: boolean }}
 */
export function truncateText(text, maxLen = DEFAULT_MAX_LENGTH, startIdx = 0) {
  if (startIdx >= text.length) {
    return { text: "(No more content.)", truncated: false };
  }
  const slice = text.slice(startIdx, startIdx + maxLen);
  const remaining = text.length - startIdx - slice.length;
  if (remaining <= 0) {
    return { text: slice, truncated: false };
  }
  return {
    text: slice + `\n\n---\n_Content truncated. ${remaining} chars remaining. Call again with start_index=${startIdx + maxLen} to continue._`,
    truncated: true,
  };
}

// ─── BCD List / Browse ───────────────────────────────────────────────────────

const BCD_NAMESPACES = [
  "api", "css", "html", "http", "javascript",
  "mathml", "svg", "webassembly", "webdriver", "webextensions",
];

/**
 * List or search BCD features under a given path prefix.
 * @param {string} path - Dot-separated BCD path prefix (e.g. "css.properties" or "api")
 * @param {object} bcdData - The BCD data object
 * @param {{ query?: string, deprecated?: boolean, experimental?: boolean, limit?: number }} [opts]
 * @returns {{ text: string, isError: boolean }}
 */
export function listBcdFeatures(path, bcdData, opts = {}) {
  const { query, deprecated, experimental, limit = 50 } = opts;

  if (!path) {
    const list = BCD_NAMESPACES.map((n) => "- **" + n + "**").join("\n");
    return {
      text: "# BCD Namespaces\n\nAvailable top-level namespaces:\n" + list + "\n\nUse a namespace as the path to explore, e.g. `css.properties` or `api`.",
      isError: false,
    };
  }

  const keys = path.split(".");
  let current = bcdData;

  for (let i = 0; i < keys.length; i++) {
    if (current == null || typeof current !== "object" || !(keys[i] in current)) {
      const available = current && typeof current === "object"
        ? Object.keys(current).filter((k) => !k.startsWith("__")).slice(0, 30)
        : [];
      const prefix = keys.slice(0, i).join(".") || "(root)";
      return {
        text: 'Key "' + keys[i] + '" not found at "' + prefix + '".\n\nAvailable: ' + available.join(", "),
        isError: true,
      };
    }
    current = current[keys[i]];
  }

  if (typeof current !== "object" || current === null) {
    return { text: `"${path}" is a leaf value, not a browsable node.`, isError: true };
  }

  let entries = Object.keys(current).filter((k) => !k.startsWith("__"));

  // Collect info about each child
  let features = entries.map((key) => {
    const child = current[key];
    const compat = child?.__compat;
    const status = compat?.status || {};
    return {
      key,
      hasCompat: !!compat,
      deprecated: !!status.deprecated,
      experimental: !!status.experimental,
      subCount: child && typeof child === "object"
        ? Object.keys(child).filter((k) => !k.startsWith("__")).length
        : 0,
    };
  });

  // Filters
  if (query) {
    const q = query.toLowerCase();
    features = features.filter((f) => f.key.toLowerCase().includes(q));
  }
  if (deprecated === true) {
    features = features.filter((f) => f.deprecated);
  } else if (deprecated === false) {
    features = features.filter((f) => !f.deprecated);
  }
  if (experimental === true) {
    features = features.filter((f) => f.experimental);
  } else if (experimental === false) {
    features = features.filter((f) => !f.experimental);
  }

  const total = features.length;
  const shown = features.slice(0, limit);

  const lines = [`# ${path} (${total} features)\n`];
  lines.push("| Feature | Compat | Status | Sub-features |");
  lines.push("|---------|--------|--------|-------------|");

  for (const f of shown) {
    const flags = [];
    if (f.deprecated) flags.push("⚠️ deprecated");
    if (f.experimental) flags.push("🧪 experimental");
    const statusStr = flags.length > 0 ? flags.join(", ") : "✅";
    const compatStr = f.hasCompat ? "✓" : "—";
    const subStr = f.subCount > 0 ? String(f.subCount) : "—";
    lines.push(`| ${f.key} | ${compatStr} | ${statusStr} | ${subStr} |`);
  }

  if (total > limit) {
    lines.push(`\n_Showing ${limit} of ${total}. Use \`query\` to filter or increase \`limit\`._`);
  }

  return { text: lines.join("\n"), isError: false };
}

// ─── CSS Data ────────────────────────────────────────────────────────────────

/**
 * Format CSS property/function/selector data from mdn-data.
 * @param {string} name - CSS property, function, at-rule, selector, or unit name
 * @param {object} cssData - The mdn-data css object
 * @returns {{ text: string, isError: boolean }}
 */
export function formatCssData(name, cssData) {
  const normalized = name.toLowerCase().trim();

  // Search across categories
  const categories = [
    ["properties", cssData.properties],
    ["functions", cssData.functions],
    ["atRules", cssData.atRules],
    ["selectors", cssData.selectors],
    ["types", cssData.types],
    ["units", cssData.units],
  ];

  let found = null;
  let category = null;

  for (const [cat, data] of categories) {
    if (data && data[normalized]) {
      found = data[normalized];
      category = cat;
      break;
    }
  }

  // Try with/without prefix for properties/functions
  if (!found) {
    for (const [cat, data] of categories) {
      if (!data) continue;
      const match = Object.keys(data).find((k) => k.toLowerCase() === normalized);
      if (match) {
        found = data[match];
        category = cat;
        break;
      }
    }
  }

  if (!found) {
    // Suggest similar
    const allKeys = categories.flatMap(([, data]) => data ? Object.keys(data) : []);
    const similar = allKeys
      .filter((k) => k.toLowerCase().includes(normalized) || normalized.includes(k.toLowerCase()))
      .slice(0, 15);
    const hint = similar.length > 0 ? `\n\nDid you mean: ${similar.join(", ")}` : "";
    return {
      text: `CSS feature "${name}" not found.${hint}\n\nCategories: properties (${Object.keys(cssData.properties).length}), functions (${Object.keys(cssData.functions).length}), atRules (${Object.keys(cssData.atRules).length}), selectors (${Object.keys(cssData.selectors).length}), types (${Object.keys(cssData.types).length}), units (${Object.keys(cssData.units).length})`,
      isError: true,
    };
  }

  const lines = [`# CSS ${category.replace(/s$/, "")}: ${name}\n`];

  if (found.syntax) lines.push(`**Syntax:** \`${found.syntax}\``);
  if (found.status) lines.push(`**Status:** ${found.status}`);
  if (found.inherited !== undefined) lines.push(`**Inherited:** ${found.inherited ? "yes" : "no"}`);
  if (found.media) lines.push(`**Media:** ${found.media}`);
  if (found.appliesto) lines.push(`**Applies to:** ${found.appliesto}`);
  if (found.order) lines.push(`**Order:** ${found.order}`);

  if (found.initial) {
    const init = Array.isArray(found.initial) ? found.initial.join(", ") : found.initial;
    lines.push(`**Initial:** ${init}`);
  }

  if (found.computed) {
    const comp = Array.isArray(found.computed) ? found.computed.join(", ") : found.computed;
    lines.push(`**Computed:** ${comp}`);
  }

  if (found.animationType) {
    const anim = Array.isArray(found.animationType) ? found.animationType.join(", ") : found.animationType;
    lines.push(`**Animation type:** ${anim}`);
  }

  if (found.percentages) {
    const pct = Array.isArray(found.percentages) ? found.percentages.join(", ") : found.percentages;
    lines.push(`**Percentages:** ${pct}`);
  }

  if (found.groups) {
    lines.push(`**Groups:** ${found.groups.join(", ")}`);
  }

  if (found.mdn_url) {
    lines.push(`\nMDN: ${found.mdn_url}`);
  }

  return { text: lines.join("\n"), isError: false };
}

// ─── HTTP Reference ──────────────────────────────────────────────────────────

/**
 * Format HTTP reference data from BCD.
 * @param {string} topic - HTTP topic query (e.g. "headers.Content-Type", "status.200", "methods.GET")
 * @param {object} bcdData - BCD data
 * @returns {{ text: string, isError: boolean }}
 */
export function formatHttpReference(topic, bcdData) {
  const httpData = bcdData.http;
  if (!httpData) {
    return { text: "HTTP data not available in BCD.", isError: true };
  }

  const normalized = topic.trim();

  // Top-level browse: list available categories
  if (!normalized) {
    const cats = Object.keys(httpData).filter((k) => !k.startsWith("__"));
    const catList = cats.map((c) => {
      const count = Object.keys(httpData[c]).filter((k) => !k.startsWith("__")).length;
      return "- **" + c + "** (" + count + " entries)";
    }).join("\n");
    return {
      text: "# HTTP Reference\n\nAvailable categories:\n" + catList + "\n\nUse a category like `headers`, `status`, or `methods` to browse.",
      isError: false,
    };
  }

  // Navigate the path, building the resolved (correct-case) path
  const keys = normalized.split(".");
  const resolvedKeys = [];
  let current = httpData;

  for (let i = 0; i < keys.length; i++) {
    if (current == null || typeof current !== "object") {
      return { text: `Path "http.${normalized}" not found.`, isError: true };
    }

    // Case-insensitive key lookup for convenience
    const exactKey = Object.keys(current).find(
      (k) => k.toLowerCase() === keys[i].toLowerCase()
    );

    if (!exactKey) {
      const available = Object.keys(current)
        .filter((k) => !k.startsWith("__"))
        .slice(0, 40);
      return {
        text: '"' + keys[i] + '" not found in http.' + keys.slice(0, i).join(".") + ".\n\nAvailable: " + available.join(", "),
        isError: true,
      };
    }
    resolvedKeys.push(exactKey);
    current = current[exactKey];
  }

  const resolvedPath = resolvedKeys.join(".");

  // If leaf with __compat, show compat
  if (current.__compat) {
    const result = formatCompat("http." + resolvedPath, bcdData);
    return result;
  }

  // Otherwise list sub-entries
  const entries = Object.keys(current).filter((k) => !k.startsWith("__"));
  const lines = ["# HTTP " + resolvedPath + " (" + entries.length + " entries)\n"];

  lines.push("| Name | Has compat | Deprecated |");
  lines.push("|------|-----------|-----------|");

  for (const key of entries.slice(0, 60)) {
    const child = current[key];
    const compat = child?.__compat;
    const dep = compat?.status?.deprecated ? "⚠️ yes" : "no";
    lines.push(`| ${key} | ${compat ? "✓" : "—"} | ${dep} |`);
  }

  if (entries.length > 60) {
    lines.push(`\n_Showing 60 of ${entries.length}._`);
  }

  return { text: lines.join("\n"), isError: false };
}
