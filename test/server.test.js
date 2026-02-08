import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const INDEX_PATH = join(__dirname, "..", "index.js");
const pkg = JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf-8"));

describe("MCP server integration", () => {
  let client;
  let transport;

  after(async () => {
    if (client) {
      try { await client.close(); } catch {}
    }
  });

  it("starts, initializes, and lists 6 tools", async () => {
    transport = new StdioClientTransport({ command: "node", args: [INDEX_PATH] });
    client = new Client({ name: "test-client", version: "1.0.0" });
    await client.connect(transport);

    // Verify server info matches package.json
    const info = client.getServerVersion();
    assert.equal(info.name, pkg.name, "Server name should match package.json");
    assert.equal(info.version, pkg.version, "Server version should match package.json");

    const { tools } = await client.listTools();
    assert.ok(Array.isArray(tools), "tools should be an array");
    assert.equal(tools.length, 6, `Expected 6 tools, got ${tools.length}`);

    const names = tools.map((t) => t.name).sort();
    assert.deepEqual(names, ["mdn_compat", "mdn_css", "mdn_doc", "mdn_http", "mdn_list", "mdn_search"]);

    // Verify each tool has description and inputSchema
    for (const tool of tools) {
      assert.ok(tool.description, `Tool ${tool.name} should have description`);
      assert.ok(tool.inputSchema, `Tool ${tool.name} should have inputSchema`);
    }
  });

  it("mdn_compat tool returns compat data (offline)", async () => {
    const result = await client.callTool({
      name: "mdn_compat",
      arguments: { feature: "javascript.builtins.Array.map" },
    });

    assert.ok(Array.isArray(result.content));
    assert.equal(result.content[0].type, "text");
    assert.ok(result.content[0].text.includes("Chrome"));
    assert.ok(result.content[0].text.includes("Firefox"));
    assert.ok(result.content[0].text.includes("Browser Compatibility"));
    assert.ok(!result.isError);
  });

  it("mdn_compat returns error for invalid path", async () => {
    const result = await client.callTool({
      name: "mdn_compat",
      arguments: { feature: "totally.bogus.nonexistent" },
    });

    assert.equal(result.isError, true);
    assert.ok(result.content[0].text.includes("not found"));
  });

  it("mdn_compat returns sub-features for category path", async () => {
    const result = await client.callTool({
      name: "mdn_compat",
      arguments: { feature: "javascript.builtins" },
    });

    assert.equal(result.isError, true);
    assert.ok(result.content[0].text.includes("category"));
    assert.ok(result.content[0].text.includes("Sub-features"));
  });

  it("mdn_search returns results for common query", async () => {
    const result = await client.callTool({
      name: "mdn_search",
      arguments: { query: "Array.map", limit: 3 },
    });

    assert.ok(!result.isError);
    assert.equal(result.content[0].type, "text");
    assert.ok(result.content[0].text.includes("developer.mozilla.org"));
  });

  it("mdn_search returns valid output for any query", async () => {
    const result = await client.callTool({
      name: "mdn_search",
      arguments: { query: "xyzzy_nonexistent_term_12345" },
    });

    assert.ok(!result.isError);
    // MDN may or may not find results; either way response should be text
    assert.equal(result.content[0].type, "text");
    assert.ok(result.content[0].text.length > 0);
  });

  it("mdn_doc fetches a real page", async () => {
    const result = await client.callTool({
      name: "mdn_doc",
      arguments: { path: "Web/JavaScript/Reference/Global_Objects/Array/map", max_length: 50000 },
    });

    assert.ok(!result.isError);
    const text = result.content[0].text;
    assert.ok(text.includes("Array"));
    assert.ok(text.includes("map"));
    assert.ok(text.includes("developer.mozilla.org"));
  });

  it("mdn_doc truncates large responses by default", async () => {
    const result = await client.callTool({
      name: "mdn_doc",
      arguments: { path: "Web/JavaScript/Reference/Global_Objects/Array/map" },
    });

    assert.ok(!result.isError);
    const text = result.content[0].text;
    assert.ok(text.includes("Array"));
    // Default max_length=5000, large page should be truncated
    assert.ok(text.includes("truncated") || text.length <= 5100);
  });

  it("mdn_doc supports start_index pagination", async () => {
    const result = await client.callTool({
      name: "mdn_doc",
      arguments: { path: "Web/JavaScript/Reference/Global_Objects/Array/map", max_length: 1000, start_index: 0 },
    });

    assert.ok(!result.isError);
    const text = result.content[0].text;
    assert.ok(text.includes("truncated"));
    assert.ok(text.includes("start_index=1000"));
  });

  it("mdn_doc normalizes full URL input", async () => {
    const result = await client.callTool({
      name: "mdn_doc",
      arguments: { path: "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/map" },
    });

    assert.ok(!result.isError);
    assert.ok(result.content[0].text.includes("Array"));
  });

  it("mdn_doc returns error for nonexistent page", async () => {
    const result = await client.callTool({
      name: "mdn_doc",
      arguments: { path: "Web/Nonexistent/Page/That/Does/Not/Exist" },
    });

    assert.equal(result.isError, true);
    assert.ok(result.content[0].text.toLowerCase().includes("not found"));
  });

  it("mdn_doc supports sections filter", async () => {
    const result = await client.callTool({
      name: "mdn_doc",
      arguments: {
        path: "Web/JavaScript/Reference/Global_Objects/Array/map",
        sections: ["syntax"],
      },
    });

    assert.ok(!result.isError);
    const text = result.content[0].text;
    assert.ok(text.includes("Syntax") || text.includes("syntax"));
  });

  // ─── mdn_list ─────────────────────────────────────────────────────────────

  it("mdn_list returns namespaces when path is empty", async () => {
    const result = await client.callTool({
      name: "mdn_list",
      arguments: { path: "" },
    });

    assert.ok(!result.isError);
    const text = result.content[0].text;
    assert.ok(text.includes("BCD Namespaces"));
    assert.ok(text.includes("css"));
    assert.ok(text.includes("api"));
    assert.ok(text.includes("javascript"));
  });

  it("mdn_list browses css.properties", async () => {
    const result = await client.callTool({
      name: "mdn_list",
      arguments: { path: "css.properties", limit: 10 },
    });

    assert.ok(!result.isError);
    const text = result.content[0].text;
    assert.ok(text.includes("css.properties"));
    assert.ok(text.includes("Feature"));
  });

  it("mdn_list filters by query", async () => {
    const result = await client.callTool({
      name: "mdn_list",
      arguments: { path: "css.properties", query: "grid" },
    });

    assert.ok(!result.isError);
    const text = result.content[0].text;
    assert.ok(text.includes("grid"));
  });

  it("mdn_list returns error for invalid path", async () => {
    const result = await client.callTool({
      name: "mdn_list",
      arguments: { path: "totally.bogus" },
    });

    assert.equal(result.isError, true);
  });

  // ─── mdn_css ──────────────────────────────────────────────────────────────

  it("mdn_css returns data for a known property", async () => {
    const result = await client.callTool({
      name: "mdn_css",
      arguments: { name: "display" },
    });

    assert.ok(!result.isError);
    const text = result.content[0].text;
    assert.ok(text.includes("display"));
    assert.ok(text.includes("Syntax"));
  });

  it("mdn_css returns data for grid", async () => {
    const result = await client.callTool({
      name: "mdn_css",
      arguments: { name: "grid" },
    });

    assert.ok(!result.isError);
    const text = result.content[0].text;
    assert.ok(text.includes("grid"));
    assert.ok(text.includes("Inherited"));
  });

  it("mdn_css returns error for unknown property", async () => {
    const result = await client.callTool({
      name: "mdn_css",
      arguments: { name: "nonexistent-property-xyz" },
    });

    assert.equal(result.isError, true);
    assert.ok(result.content[0].text.includes("not found"));
  });

  // ─── mdn_http ─────────────────────────────────────────────────────────────

  it("mdn_http lists categories when topic is empty", async () => {
    const result = await client.callTool({
      name: "mdn_http",
      arguments: { topic: "" },
    });

    assert.ok(!result.isError);
    const text = result.content[0].text;
    assert.ok(text.includes("HTTP Reference"));
    assert.ok(text.includes("headers"));
  });

  it("mdn_http lists headers", async () => {
    const result = await client.callTool({
      name: "mdn_http",
      arguments: { topic: "headers" },
    });

    assert.ok(!result.isError);
    const text = result.content[0].text;
    assert.ok(text.includes("headers"));
    assert.ok(text.includes("Content-Type") || text.includes("content-type"));
  });

  it("mdn_http shows compat for specific header", async () => {
    const result = await client.callTool({
      name: "mdn_http",
      arguments: { topic: "headers.Content-Type" },
    });

    assert.ok(!result.isError);
    const text = result.content[0].text;
    assert.ok(text.includes("Browser Compatibility") || text.includes("Content-Type"));
  });
});
