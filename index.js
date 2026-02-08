#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import axios from "axios";
import { z } from "zod";
import { createRequire } from "module";
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { stripHtml, extractSections, formatCompat, normalizePath, createCache, truncateText, listBcdFeatures, formatCssData, formatHttpReference } from "./lib/helpers.js";

// ─── Setup ───────────────────────────────────────────────────────────────────

// Global error handlers
process.on("uncaughtException", (err) => {
  process.stderr.write(`Uncaught exception: ${err.message}\n`);
  process.exit(1);
});
process.on("unhandledRejection", (reason) => {
  process.stderr.write(`Unhandled rejection: ${reason}\n`);
  process.exit(1);
});

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(__dirname, "package.json"), "utf-8"));

const require = createRequire(import.meta.url);
const bcd = require("@mdn/browser-compat-data");
const mdnData = require("mdn-data");

// ─── Constants ───────────────────────────────────────────────────────────────

const MDN_BASE_URL = "https://developer.mozilla.org";
const SEARCH_API = "/api/v1/search";
const DEFAULT_LOCALE = "en-US";

const http = axios.create({
  timeout: 10_000,
  maxContentLength: 2 * 1024 * 1024, // 2 MB safety cap
  headers: { "User-Agent": `${pkg.name}/${pkg.version}` },
});

const cache = createCache({ ttl: 5 * 60 * 1000, max: 100 });

// ─── Server ──────────────────────────────────────────────────────────────────

const server = new McpServer({
  name: pkg.name,
  description: pkg.description,
  version: pkg.version,
});

// ─── Tool 1: mdn_search ─────────────────────────────────────────────────────

server.tool(
  "mdn_search",
  "Search MDN Web Docs by keyword. Returns matching documentation pages with titles, summaries, and URLs.",
  {
    query: z.string().min(1).describe("Search query for MDN documentation"),
    limit: z
      .number()
      .min(1)
      .max(20)
      .default(5)
      .describe("Max results to return (default 5)"),
  },
  async ({ query, limit }) => {
    try {
      const cacheKey = `search:${query}:${limit}`;
      const cached = cache.get(cacheKey);
      if (cached) return cached;

      const res = await http.get(`${MDN_BASE_URL}${SEARCH_API}`, {
        params: { q: query, locale: DEFAULT_LOCALE, size: limit },
      });

      const docs = res.data?.documents;
      if (!docs || docs.length === 0) {
        return { content: [{ type: "text", text: `No results found for "${query}".` }] };
      }

      const lines = docs.map(
        (d, i) =>
          `${i + 1}. **${d.title}**\n   ${d.summary || ""}\n   URL: ${MDN_BASE_URL}${d.mdn_url}`
      );

      const total = res.data?.metadata?.total?.value ?? docs.length;
      lines.push(`\n_Total results: ${total}_`);

      const result = { content: [{ type: "text", text: lines.join("\n\n") }] };
      cache.set(cacheKey, result);
      return result;
    } catch (err) {
      const msg = err.response ? `MDN API error: ${err.response.status}` : `Network error: ${err.message}`;
      return { content: [{ type: "text", text: msg }], isError: true };
    }
  }
);

// ─── Tool 2: mdn_doc ────────────────────────────────────────────────────────

server.tool(
  "mdn_doc",
  "Fetch full documentation for a specific MDN page. Use mdn_search first to find the correct path. Supports pagination for large pages via max_length and start_index.",
  {
    path: z
      .string()
      .min(1)
      .describe(
        "MDN doc path, e.g. 'Web/JavaScript/Reference/Global_Objects/Array/map' or a full MDN URL"
      ),
    sections: z
      .array(z.string())
      .optional()
      .describe(
        "Specific section IDs to return: syntax, description, parameters, return_value, examples, see_also. Omit for all sections."
      ),
    max_length: z
      .number()
      .min(500)
      .max(50000)
      .default(5000)
      .describe("Max characters to return (default 5000). Use with start_index for pagination."),
    start_index: z
      .number()
      .min(0)
      .default(0)
      .describe("Character offset to start from (default 0). Use for pagination on large docs."),
  },
  async ({ path: rawPath, sections, max_length, start_index }) => {
    const docPath = normalizePath(rawPath);
    const sectionsKey = sections ? sections.sort().join(",") : "_all_";
    const cacheKey = `doc:${docPath}:${sectionsKey}`;

    let fullText = cache.get(cacheKey);

    if (!fullText) {
      try {
        const res = await http.get(
          `${MDN_BASE_URL}/en-US/docs/${docPath}/index.json`
        );

        const doc = res.data?.doc;
        if (!doc) {
          return {
            content: [{ type: "text", text: "Unexpected response format from MDN." }],
            isError: true,
          };
        }

        const lines = [];
        lines.push(`# ${doc.title}`);
        if (doc.summary) lines.push(doc.summary);

        // Baseline info
        if (doc.baseline) {
          const b = doc.baseline;
          let blText = `**Baseline:** ${b.baseline === "high" ? "✅ Widely available" : b.baseline === "low" ? "🟡 Newly available" : "❌ Not baseline"}`;
          if (b.baseline_low_date) blText += ` (since ${b.baseline_low_date})`;
          lines.push(blText);
        }

        // Sections
        const sectionsText = extractSections(doc.body, sections);
        if (sectionsText) lines.push(sectionsText);

        lines.push(`\n---\nSource: ${MDN_BASE_URL}${doc.mdn_url}`);

        if (doc.browserCompat && doc.browserCompat.length > 0) {
          lines.push(
            `\n_Browser compat key: \`${doc.browserCompat[0]}\` — use **mdn_compat** tool for details._`
          );
        }

        fullText = lines.join("\n\n");
        cache.set(cacheKey, fullText);
      } catch (err) {
        if (err.response?.status === 404) {
          return {
            content: [
              {
                type: "text",
                text: `Page not found: "${docPath}". Use mdn_search to find the correct path.`,
              },
            ],
            isError: true,
          };
        }
        const msg = err.response ? `MDN API error: ${err.response.status}` : `Network error: ${err.message}`;
        return { content: [{ type: "text", text: msg }], isError: true };
      }
    }

    const { text } = truncateText(fullText, max_length, start_index);
    return { content: [{ type: "text", text }] };
  }
);

// ─── Tool 3: mdn_compat ─────────────────────────────────────────────────────

server.tool(
  "mdn_compat",
  "Check browser compatibility for a web feature using MDN's browser-compat-data. Returns version support across browsers. Works offline.",
  {
    feature: z
      .string()
      .min(1)
      .describe(
        "BCD feature path, e.g. 'css.properties.grid', 'api.fetch', 'javascript.builtins.Array.map'"
      ),
  },
  async ({ feature }) => {
    const result = formatCompat(feature, bcd);
    return {
      content: [{ type: "text", text: result.text }],
      ...(result.isError ? { isError: true } : {}),
    };
  }
);

// ─── Tool 4: mdn_list ───────────────────────────────────────────────────────

server.tool(
  "mdn_list",
  "Browse and discover BCD features by namespace. List sub-features, filter by status (deprecated/experimental), or search by keyword. Works offline.",
  {
    path: z
      .string()
      .default("")
      .describe(
        "BCD path to browse, e.g. 'css.properties', 'api', 'javascript.builtins'. Empty for top-level namespaces."
      ),
    query: z
      .string()
      .optional()
      .describe("Filter features by keyword, e.g. 'grid' to find grid-related features."),
    deprecated: z
      .boolean()
      .optional()
      .describe("Filter: true = only deprecated, false = exclude deprecated."),
    experimental: z
      .boolean()
      .optional()
      .describe("Filter: true = only experimental, false = exclude experimental."),
    limit: z
      .number()
      .min(1)
      .max(200)
      .default(50)
      .describe("Max features to return (default 50)."),
  },
  async ({ path, query, deprecated, experimental, limit }) => {
    const result = listBcdFeatures(path, bcd, { query, deprecated, experimental, limit });
    return {
      content: [{ type: "text", text: result.text }],
      ...(result.isError ? { isError: true } : {}),
    };
  }
);

// ─── Tool 5: mdn_css ────────────────────────────────────────────────────────

server.tool(
  "mdn_css",
  "Get CSS property formal definitions — syntax, initial value, inheritance, computed value, animation type, and more. Uses mdn-data offline.",
  {
    name: z
      .string()
      .min(1)
      .describe(
        "CSS property, function, at-rule, selector, type, or unit name, e.g. 'grid', 'display', 'calc', ':hover', '@media'"
      ),
  },
  async ({ name }) => {
    const result = formatCssData(name, mdnData.css);
    return {
      content: [{ type: "text", text: result.text }],
      ...(result.isError ? { isError: true } : {}),
    };
  }
);

// ─── Tool 6: mdn_http ───────────────────────────────────────────────────────

server.tool(
  "mdn_http",
  "Browse HTTP reference data — headers, status codes, methods. Uses BCD data offline. Returns browser compatibility for specific items.",
  {
    topic: z
      .string()
      .default("")
      .describe(
        "HTTP topic path, e.g. 'headers', 'headers.Content-Type', 'status', 'status.200', 'methods.GET'. Empty to list categories."
      ),
  },
  async ({ topic }) => {
    const result = formatHttpReference(topic, bcd);
    return {
      content: [{ type: "text", text: result.text }],
      ...(result.isError ? { isError: true } : {}),
    };
  }
);

// ─── Start ───────────────────────────────────────────────────────────────────

try {
  const transport = new StdioServerTransport();
  await server.connect(transport);
} catch (err) {
  process.stderr.write(`Fatal: failed to start server: ${err.message}\n`);
  process.exit(1);
}
