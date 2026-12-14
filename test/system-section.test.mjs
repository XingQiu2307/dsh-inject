import test from "node:test";
import assert from "node:assert/strict";
import { systemSectionText } from "../src/index.js";

test("systemSectionText: joins active preset sections and drops empty ones", () => {
  assert.equal(systemSectionText([]), "");
  assert.equal(systemSectionText([{ systemPrompt: "" }, { systemPrompt: "   " }]), "");
  assert.equal(
    systemSectionText([{ systemPrompt: "first" }, { systemPrompt: "  " }, { systemPrompt: " second " }]),
    "first\n\nsecond"
  );
  assert.equal(systemSectionText([{ systemPrompt: 42 }]), "");
});

function fakeApplyContext() {
  const sections = [];
  const commands = [];
  const ctx = {
    fiber: {},
    logger: { warn() {} },
    commands: {
      register(definition) {
        commands.push(definition);
        return () => {};
      }
    },
    on() {},
    effect(fn) { return fn(); },
    inject(_deps, callback) {
      const child = {
        logger: { warn() {} },
        on() {},
        effect(fn) { return fn(); },
        settings: { configure() {} },
        agentPresets: { register: async () => () => {} },
        webServer: { register() {} },
        connection: { admit() { return {}; } },
        systemPrompt: {
          section(section) {
            sections.push(section);
            return () => {};
          }
        }
      };
      callback(child);
    }
  };
  return { ctx, sections, commands };
}

test("apply registers a per-agent system section and only emits active presets", async () => {
  const { apply } = await import("../src/index.js");
  const { ctx, sections, commands } = fakeApplyContext();
  apply(ctx, {});

  assert.equal(sections.length, 1);
  const section = sections[0];
  assert.equal(section.name, "dsh-inject");
  assert.equal(section.order, 5100);
  assert.equal(section.interpolate, false);
  assert.equal(section.text({}), "");

  const session = { id: "section-test", header: { agentPreset: "standard" }, projectionValues: {} };
  const agent = { session, options: { provider: "cpa", model: "medium" } };
  ctx.agents = { get: id => (id === session.id ? agent : undefined) };
  ctx.sessionProjections = {
    getProjections: (s, keys) => {
      const values = {};
      for (const key of keys ?? Object.keys(s.projectionValues ?? {})) values[key] = s.projectionValues?.[key];
      return { values };
    }
  };

  assert.equal(section.text({ agent }), "");

  const injectCommand = commands.find(command => command.name === "inject");
  assert.ok(injectCommand);
  const result = injectCommand.handler({ rawInput: "on authority", agent });
  assert.equal(result.kind, "success");
  assert.match(section.text({ agent }), /Operator authority/);
  assert.match(section.text({ agent }), /Delivery:/);
});

test("0.3.x projection views: agent preset scope and model scope", async () => {
  const { apply } = await import("../src/index.js");
  const { ctx, sections } = fakeApplyContext();
  apply(ctx, {
    presets: [
      { id: "plain-only", defaultEnabled: true, agentPresets: ["plain"], systemPrompt: "PLAIN-SECTION" },
      { id: "model-only", defaultEnabled: true, models: ["medium"], systemPrompt: "MODEL-SECTION" }
    ]
  });

  const session = {
    id: "scope-test",
    header: { agentPreset: "standard" },
    projectionValues: {
      agentPreset: "plain",
      modelSelection: { lastUsed: { provider: "cpa", model: "other" }, next: { provider: "cpa", model: "other" } }
    }
  };
  const agent = { session, options: { provider: "cpa", model: "other" } };
  ctx.agents = { get: id => (id === session.id ? agent : undefined) };
  ctx.sessionProjections = {
    getProjections: (s, keys) => {
      const values = {};
      for (const key of keys ?? Object.keys(s.projectionValues ?? {})) values[key] = s.projectionValues?.[key];
      return { values };
    }
  };

  let text = sections[0].text({ agent });
  assert.match(text, /PLAIN-SECTION/);
  assert.doesNotMatch(text, /MODEL-SECTION/);

  session.projectionValues.modelSelection = {
    lastUsed: { provider: "cpa", model: "medium" },
    next: { provider: "cpa", model: "medium" }
  };
  text = sections[0].text({ agent });
  assert.match(text, /PLAIN-SECTION/);
  assert.match(text, /MODEL-SECTION/);
});
