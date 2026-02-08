import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "module";
import { stripHtml, extractSections, formatCompat, normalizePath, createCache, truncateText, listBcdFeatures, formatCssData, formatHttpReference } from "../lib/helpers.js";

const require = createRequire(import.meta.url);
const realBcd = require("@mdn/browser-compat-data");

// ─── stripHtml ───────────────────────────────────────────────────────────────

describe("stripHtml", () => {
  it("returns empty string for falsy input", () => {
    assert.equal(stripHtml(""), "");
    assert.equal(stripHtml(null), "");
    assert.equal(stripHtml(undefined), "");
  });

  it("strips basic HTML tags", () => {
    assert.equal(stripHtml("<p>Hello <strong>world</strong></p>"), "Hello world");
  });

  it("converts <br> to newlines", () => {
    assert.equal(stripHtml("line1<br>line2<br/>line3"), "line1\nline2\nline3");
  });

  it("converts closing </p> to double newlines", () => {
    const result = stripHtml("<p>First</p><p>Second</p>");
    assert.ok(result.includes("First"));
    assert.ok(result.includes("Second"));
  });

  it("decodes HTML entities", () => {
    assert.equal(stripHtml("&amp; &lt; &gt; &quot; &#39;"), '& < > " \'');
    // &nbsp; becomes a space, which gets collapsed/trimmed
    assert.equal(stripHtml("hello&nbsp;world"), "hello world");
  });

  it("collapses excessive whitespace", () => {
    const result = stripHtml("<p>a</p>\n\n\n\n<p>b</p>");
    assert.ok(!result.includes("\n\n\n"));
  });

  it("preserves code content inside tags", () => {
    assert.equal(
      stripHtml('<code>const x = 1;</code>'),
      "const x = 1;"
    );
  });
});

// ─── normalizePath ───────────────────────────────────────────────────────────

describe("normalizePath", () => {
  it("passes through a clean path", () => {
    assert.equal(
      normalizePath("Web/JavaScript/Reference/Global_Objects/Array/map"),
      "Web/JavaScript/Reference/Global_Objects/Array/map"
    );
  });

  it("strips full MDN URL with locale", () => {
    assert.equal(
      normalizePath("https://developer.mozilla.org/en-US/docs/Web/CSS/grid"),
      "Web/CSS/grid"
    );
  });

  it("strips full MDN URL without locale", () => {
    assert.equal(
      normalizePath("https://developer.mozilla.org/docs/Web/API/Fetch_API"),
      "Web/API/Fetch_API"
    );
  });

  it("strips /en-US/docs/ prefix", () => {
    assert.equal(normalizePath("/en-US/docs/Web/HTML"), "Web/HTML");
  });

  it("strips /docs/ prefix", () => {
    assert.equal(normalizePath("/docs/Web/HTML"), "Web/HTML");
  });

  it("strips leading and trailing slashes", () => {
    assert.equal(normalizePath("/Web/CSS/grid/"), "Web/CSS/grid");
  });

  it("handles non-en-US locale URL", () => {
    assert.equal(
      normalizePath("https://developer.mozilla.org/ja/docs/Web/CSS/grid"),
      "Web/CSS/grid"
    );
  });
});

// ─── extractSections ─────────────────────────────────────────────────────────

describe("extractSections", () => {
  const mockBody = [
    { type: "prose", value: { id: null, title: "", content: "<p>Intro paragraph</p>" } },
    { type: "prose", value: { id: "syntax", title: "Syntax", content: "<p>Some syntax</p>" } },
    { type: "prose", value: { id: "description", title: "Description", content: "<p>A description</p>" } },
    { type: "prose", value: { id: "examples", title: "Examples", content: "<pre>code here</pre>" } },
    {
      type: "specifications",
      value: {
        id: "specifications",
        title: "Specifications",
        specifications: [{ title: "ECMAScript", bcdSpecificationURL: "https://tc39.es/ecma262/" }],
      },
    },
    { type: "browser_compatibility", value: { id: "browser_compatibility", title: "Browser Compatibility", query: "javascript.builtins.Array.map" } },
  ];

  it("returns empty string for non-array input", () => {
    assert.equal(extractSections(null), "");
    assert.equal(extractSections(undefined), "");
    assert.equal(extractSections("not array"), "");
  });

  it("returns all sections when no filter provided", () => {
    const result = extractSections(mockBody);
    assert.ok(result.includes("Intro paragraph"));
    assert.ok(result.includes("## Syntax"));
    assert.ok(result.includes("## Description"));
    assert.ok(result.includes("## Examples"));
    assert.ok(result.includes("## Specifications"));
    assert.ok(result.includes("## Browser Compatibility"));
  });

  it("filters to specific section IDs", () => {
    const result = extractSections(mockBody, ["syntax"]);
    assert.ok(result.includes("## Syntax"));
    assert.ok(!result.includes("## Description"));
    assert.ok(!result.includes("## Examples"));
    assert.ok(!result.includes("Intro paragraph"));
  });

  it("filters to multiple section IDs", () => {
    const result = extractSections(mockBody, ["syntax", "examples"]);
    assert.ok(result.includes("## Syntax"));
    assert.ok(result.includes("## Examples"));
    assert.ok(!result.includes("## Description"));
    assert.ok(!result.includes("Intro paragraph"));
  });

  it("includes intro when 'intro' is in sectionIds", () => {
    const result = extractSections(mockBody, ["intro"]);
    assert.ok(result.includes("Intro paragraph"));
    assert.ok(!result.includes("## Syntax"));
  });

  it("handles specifications section", () => {
    const result = extractSections(mockBody, ["specifications"]);
    assert.ok(result.includes("ECMAScript"));
    assert.ok(result.includes("https://tc39.es/ecma262/"));
  });

  it("handles browser_compatibility section", () => {
    const result = extractSections(mockBody, ["browser_compatibility"]);
    assert.ok(result.includes("mdn_compat"));
  });

  it("returns empty string for empty body array", () => {
    assert.equal(extractSections([]), "");
  });
});

// ─── formatCompat ────────────────────────────────────────────────────────────

describe("formatCompat", () => {
  // Mock BCD data for deterministic tests
  const mockBcd = {
    javascript: {
      builtins: {
        Array: {
          map: {
            __compat: {
              support: {
                chrome: { version_added: "1" },
                firefox: { version_added: "1.5" },
                safari: { version_added: "3" },
                edge: { version_added: "12" },
                nodejs: { version_added: "0.10.0" },
              },
              status: {
                deprecated: false,
                experimental: false,
                standard_track: true,
              },
              mdn_url: "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/map",
              spec_url: "https://tc39.es/ecma262/#sec-array.prototype.map",
            },
          },
        },
      },
    },
    css: {
      properties: {
        grid: {
          __compat: {
            support: {
              chrome: { version_added: "57" },
              firefox: { version_added: "52" },
              safari: { version_added: "10.1" },
            },
            status: {
              deprecated: false,
              experimental: false,
              standard_track: true,
            },
          },
        },
      },
    },
    api: {
      deprecated_thing: {
        __compat: {
          support: {
            chrome: { version_added: "1" },
          },
          status: {
            deprecated: true,
            experimental: false,
            standard_track: true,
          },
        },
      },
      flagged_feature: {
        __compat: {
          support: {
            chrome: {
              version_added: "90",
              flags: [{ type: "preference", name: "enable-feature" }],
            },
          },
          status: { deprecated: false, experimental: true, standard_track: false },
        },
      },
      prefixed_thing: {
        __compat: {
          support: {
            chrome: { version_added: "10", prefix: "-webkit-" },
          },
          status: { deprecated: false, experimental: false, standard_track: true },
        },
      },
      multi_support: {
        __compat: {
          support: {
            chrome: [
              { version_added: "60" },
              { version_added: "50", flags: [{ type: "preference", name: "flag" }] },
            ],
          },
          status: { deprecated: false, experimental: false, standard_track: true },
        },
      },
      no_support: {
        __compat: {
          support: {
            chrome: { version_added: false },
          },
          status: { deprecated: false, experimental: false, standard_track: true },
        },
      },
      unknown_support: {
        __compat: {
          support: {
            chrome: { version_added: null },
          },
          status: { deprecated: false, experimental: false, standard_track: true },
        },
      },
    },
  };

  it("returns compat table for valid feature path", () => {
    const result = formatCompat("javascript.builtins.Array.map", mockBcd);
    assert.equal(result.isError, false);
    assert.ok(result.text.includes("Array.map"));
    assert.ok(result.text.includes("| Chrome | 1 |"));
    assert.ok(result.text.includes("| Firefox | 1.5 |"));
    assert.ok(result.text.includes("| Safari | 3 |"));
    assert.ok(result.text.includes("📋 Standards Track"));
  });

  it("includes MDN URL when present", () => {
    const result = formatCompat("javascript.builtins.Array.map", mockBcd);
    assert.ok(result.text.includes("MDN:"));
  });

  it("includes spec URL when present", () => {
    const result = formatCompat("javascript.builtins.Array.map", mockBcd);
    assert.ok(result.text.includes("Spec:"));
    assert.ok(result.text.includes("tc39.es"));
  });

  it("returns error for nonexistent top-level key", () => {
    const result = formatCompat("nonexistent.thing", mockBcd);
    assert.equal(result.isError, true);
    assert.ok(result.text.includes('not found'));
    assert.ok(result.text.includes("Available keys"));
  });

  it("returns error for nonexistent nested key", () => {
    const result = formatCompat("javascript.builtins.Array.nonexistent", mockBcd);
    assert.equal(result.isError, true);
    assert.ok(result.text.includes('not found'));
  });

  it("returns error for category path without __compat", () => {
    const result = formatCompat("javascript.builtins", mockBcd);
    assert.equal(result.isError, true);
    assert.ok(result.text.includes("category"));
    assert.ok(result.text.includes("Sub-features"));
    assert.ok(result.text.includes("Array"));
  });

  it("shows deprecated flag", () => {
    const result = formatCompat("api.deprecated_thing", mockBcd);
    assert.equal(result.isError, false);
    assert.ok(result.text.includes("DEPRECATED"));
  });

  it("shows experimental flag", () => {
    const result = formatCompat("api.flagged_feature", mockBcd);
    assert.equal(result.isError, false);
    assert.ok(result.text.includes("Experimental"));
  });

  it("shows behind-flag annotation", () => {
    const result = formatCompat("api.flagged_feature", mockBcd);
    assert.ok(result.text.includes("(behind flag)"));
  });

  it("shows prefix annotation", () => {
    const result = formatCompat("api.prefixed_thing", mockBcd);
    assert.ok(result.text.includes("-webkit-"));
    assert.ok(result.text.includes("prefix"));
  });

  it("handles array of support statements (picks first)", () => {
    const result = formatCompat("api.multi_support", mockBcd);
    assert.equal(result.isError, false);
    assert.ok(result.text.includes("| Chrome | 60 |"));
  });

  it('shows "No" for version_added: false', () => {
    const result = formatCompat("api.no_support", mockBcd);
    assert.ok(result.text.includes("| Chrome | No |"));
  });

  it('shows "?" for version_added: null', () => {
    const result = formatCompat("api.unknown_support", mockBcd);
    assert.ok(result.text.includes("| Chrome | ? |"));
  });

  it('shows "Yes" for version_added: true', () => {
    const trueBcd = {
      api: { thing: { __compat: {
        support: { chrome: { version_added: true } },
        status: { deprecated: false, experimental: false, standard_track: true },
      } } },
    };
    const result = formatCompat("api.thing", trueBcd);
    assert.ok(result.text.includes("| Chrome | Yes |"));
  });

  it("handles empty support object gracefully", () => {
    const emptyBcd = {
      api: { thing: { __compat: {
        support: {},
        status: { deprecated: false, experimental: false, standard_track: true },
      } } },
    };
    const result = formatCompat("api.thing", emptyBcd);
    assert.equal(result.isError, false);
    assert.ok(result.text.includes("Browser Compatibility"));
  });
});

// ─── formatCompat with real BCD data ─────────────────────────────────────────

describe("formatCompat with real BCD", () => {
  it("resolves javascript.builtins.Array.map from real BCD", () => {
    const result = formatCompat("javascript.builtins.Array.map", realBcd);
    assert.equal(result.isError, false);
    assert.ok(result.text.includes("Chrome"));
    assert.ok(result.text.includes("Firefox"));
  });

  it("resolves css.properties.grid from real BCD", () => {
    const result = formatCompat("css.properties.grid", realBcd);
    assert.equal(result.isError, false);
    assert.ok(result.text.includes("Browser Compatibility"));
  });

  it("resolves api.fetch from real BCD", () => {
    const result = formatCompat("api.fetch", realBcd);
    assert.equal(result.isError, false);
  });

  it("returns error for totally invalid path in real BCD", () => {
    const result = formatCompat("totally.bogus.path", realBcd);
    assert.equal(result.isError, true);
  });
});

// ─── createCache ──────────────────────────────────────────────────────────────

describe("createCache", () => {
  it("returns undefined for missing key", () => {
    const c = createCache();
    assert.equal(c.get("nope"), undefined);
  });

  it("stores and retrieves a value", () => {
    const c = createCache();
    c.set("k1", { x: 1 });
    assert.deepEqual(c.get("k1"), { x: 1 });
  });

  it("expires entries after TTL", () => {
    const c = createCache({ ttl: 1 }); // 1ms TTL
    c.set("k1", "val");
    // Synchronously it may or may not expire; use a small delay
    const before = c.get("k1");
    // Wait ~5ms
    const start = Date.now();
    while (Date.now() - start < 5) { /* busy wait */ }
    assert.equal(c.get("k1"), undefined);
  });

  it("evicts oldest when at capacity", () => {
    const c = createCache({ max: 2 });
    c.set("a", 1);
    c.set("b", 2);
    c.set("c", 3); // should evict "a"
    assert.equal(c.get("a"), undefined);
    assert.equal(c.get("b"), 2);
    assert.equal(c.get("c"), 3);
  });

  it("tracks size correctly", () => {
    const c = createCache();
    assert.equal(c.size, 0);
    c.set("a", 1);
    assert.equal(c.size, 1);
  });

  it("clear removes all entries", () => {
    const c = createCache();
    c.set("a", 1);
    c.set("b", 2);
    c.clear();
    assert.equal(c.size, 0);
    assert.equal(c.get("a"), undefined);
  });
});

// ─── truncateText ────────────────────────────────────────────────────────────

describe("truncateText", () => {
  it("returns full text when under limit", () => {
    const { text, truncated } = truncateText("hello", 100);
    assert.equal(text, "hello");
    assert.equal(truncated, false);
  });

  it("truncates text exceeding max_length", () => {
    const input = "a".repeat(200);
    const { text, truncated } = truncateText(input, 50);
    assert.equal(truncated, true);
    assert.ok(text.includes("truncated"));
    assert.ok(text.includes("150 chars remaining"));
    assert.ok(text.includes("start_index=50"));
  });

  it("respects start_index offset", () => {
    const input = "abcdefghij"; // 10 chars
    const { text, truncated } = truncateText(input, 3, 5);
    assert.equal(truncated, true);
    assert.ok(text.startsWith("fgh"));
    assert.ok(text.includes("start_index=8"));
  });

  it("handles start_index beyond content", () => {
    const { text, truncated } = truncateText("short", 100, 999);
    assert.equal(text, "(No more content.)");
    assert.equal(truncated, false);
  });

  it("returns full remaining content when exactly at boundary", () => {
    const input = "a".repeat(100);
    const { text, truncated } = truncateText(input, 100);
    assert.equal(text, input);
    assert.equal(truncated, false);
  });
});

// ─── listBcdFeatures ─────────────────────────────────────────────────────────

describe("listBcdFeatures", () => {
  it("returns namespace list when path is empty", () => {
    const result = listBcdFeatures("", realBcd);
    assert.equal(result.isError, false);
    assert.ok(result.text.includes("BCD Namespaces"));
    assert.ok(result.text.includes("css"));
    assert.ok(result.text.includes("api"));
  });

  it("lists features under css.properties", () => {
    const result = listBcdFeatures("css.properties", realBcd);
    assert.equal(result.isError, false);
    assert.ok(result.text.includes("css.properties"));
    assert.ok(result.text.includes("Feature"));
  });

  it("filters by query", () => {
    const result = listBcdFeatures("css.properties", realBcd, { query: "grid" });
    assert.equal(result.isError, false);
    assert.ok(result.text.includes("grid"));
  });

  it("filters deprecated features", () => {
    const result = listBcdFeatures("api", realBcd, { deprecated: true, limit: 10 });
    assert.equal(result.isError, false);
    // All shown should be deprecated
    assert.ok(result.text.includes("deprecated"));
  });

  it("returns error for invalid path", () => {
    const result = listBcdFeatures("totally.invalid.path", realBcd);
    assert.equal(result.isError, true);
  });

  it("respects limit parameter", () => {
    const result = listBcdFeatures("css.properties", realBcd, { limit: 5 });
    assert.equal(result.isError, false);
    // Count table rows (lines starting with |, minus header rows)
    const rows = result.text.split("\n").filter((l) => l.startsWith("| ") && !l.startsWith("| Feature") && !l.startsWith("|---"));
    assert.ok(rows.length <= 5);
  });
});

// ─── formatCssData ───────────────────────────────────────────────────────────

describe("formatCssData", () => {
  const cssData = require("mdn-data").css;

  it("returns data for display property", () => {
    const result = formatCssData("display", cssData);
    assert.equal(result.isError, false);
    assert.ok(result.text.includes("display"));
    assert.ok(result.text.includes("Syntax"));
  });

  it("returns data for grid property", () => {
    const result = formatCssData("grid", cssData);
    assert.equal(result.isError, false);
    assert.ok(result.text.includes("Inherited"));
  });

  it("is case-insensitive", () => {
    const result = formatCssData("Display", cssData);
    assert.equal(result.isError, false);
  });

  it("returns error for unknown property", () => {
    const result = formatCssData("nonexistent-xyz", cssData);
    assert.equal(result.isError, true);
    assert.ok(result.text.includes("not found"));
  });

  it("suggests similar names on miss", () => {
    const result = formatCssData("gri", cssData);
    assert.equal(result.isError, true);
    assert.ok(result.text.includes("grid"));
  });

  it("finds selectors like :hover", () => {
    const result = formatCssData(":hover", cssData);
    assert.equal(result.isError, false);
  });

  it("finds at-rules like @media", () => {
    const result = formatCssData("@media", cssData);
    assert.equal(result.isError, false);
  });
});

// ─── formatHttpReference ─────────────────────────────────────────────────────

describe("formatHttpReference", () => {
  it("returns category list when topic is empty", () => {
    const result = formatHttpReference("", realBcd);
    assert.equal(result.isError, false);
    assert.ok(result.text.includes("HTTP Reference"));
    assert.ok(result.text.includes("headers"));
  });

  it("lists headers", () => {
    const result = formatHttpReference("headers", realBcd);
    assert.equal(result.isError, false);
    assert.ok(result.text.includes("headers"));
  });

  it("shows compat for Content-Type", () => {
    const result = formatHttpReference("headers.Content-Type", realBcd);
    assert.equal(result.isError, false);
    assert.ok(result.text.includes("Browser Compatibility") || result.text.includes("Content-Type"));
  });

  it("returns error for invalid topic", () => {
    const result = formatHttpReference("nonexistent", realBcd);
    assert.equal(result.isError, true);
  });

  it("is case-insensitive for headers", () => {
    const result = formatHttpReference("headers.content-type", realBcd);
    assert.equal(result.isError, false);
  });
});
