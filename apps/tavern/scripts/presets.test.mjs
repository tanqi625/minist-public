import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const server = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true }, ssr: { noExternal: ['@minist/core', '@minist/shared'] } });
after(() => server.close());
const load = path => server.ssrLoadModule('/src/' + path + '.ts');
const { mapStPreset, computeEnabled, initialSelection, layout, expandGroupOptions } = await load('store/presets');
const { arrangeMessages, fitMessages, expandVariables, variableNames, chatVariables } = await load('utils/presetRequest');
const { buildChatPayload } = await load('adapters/payload');
const { parseChatFile } = await load('utils/st-chat');
const { buildMessages } = await server.ssrLoadModule('@minist/core');
const msg = (content, role = 'system') => ({ content, role });
const prompt = (identifier, extra) => ({ identifier, name: identifier, content: identifier, ...extra });

test('nested order wins, disabled entries stay off, flat and absent orders also work', () => {
  const prompts = [prompt('a'), prompt('b', { enabled: false })];
  const order = [{ identifier: 'a', enabled: false }, { identifier: 'chatHistory' }, { identifier: 'b', enabled: true }];
  for (const prompt_order of [order, [{ order: [order[0]] }, { character_id: '100001', order }]]) {
    const rec = mapStPreset({ prompts, prompt_order }, 'test');
    assert.deepEqual(rec.pre, []);
    assert.deepEqual(rec.post, [msg('b')]);
  }
  assert.deepEqual(mapStPreset({ prompts }, 'test').pre, [msg('a')]);
});

test('multiple helper scripts, dynamic defaults, manual precedence and reset', () => {
  const group = { id: 'g', mode: 'multiple', options: [{ type: 'between', match: { below: '^start$', above: '^end$' } }] };
  const script = { data: { groups: [group] } };
  const st = { prompts: ['start','a','b','end'].map(id => prompt(id, { enabled: id !== 'b' })),
    extensions: { tavern_helper: { scripts: [script, { scripts: [script] }, { ...script, enabled: false }] } } };
  const rec = mapStPreset(st, 'test');
  assert.equal(rec.adapter.groups.length, 2);
  assert.equal(new Set(rec.adapter.groups.map(g => g.id)).size, 2);
  const { prompts, order } = layout(st);
  assert.deepEqual(initialSelection(group, expandGroupOptions(group, prompts, order), rec), ['a']);
  const changed = { ...rec, selections: { g: ['b'] } };
  assert.equal(computeEnabled(changed).get('a'), false);
  assert.equal(computeEnabled(changed).get('b'), true);
  assert.equal(computeEnabled({ ...changed, overrides: { b: false } }).get('b'), false);
  assert.equal(computeEnabled(rec).get('a'), true);
});

test('marker positions, depth order, trimming, and continuation prefill', () => {
  const rec = mapStPreset({ prompts: [prompt('main', { role: 'user' }), prompt('charDescription'),
    prompt('worldInfoAfter'), prompt('scenario', { enabled: false }), prompt('chatHistory'),
    prompt('after'), prompt('d1', { injection_position: 1, injection_depth: 1 }),
    prompt('d2', { injection_position: 1, injection_depth: 1, injection_order: 200 })] }, 'test');
  const sections = new Map();
  const base = buildMessages({ card: { data: { description: 'desc', scenario: 'skip', post_history_instructions: 'end' } },
    worldInfo: { entries: [{ constant: true, content: 'world', position: 'after_char' }] },
    history: [msg('old','assistant'), msg('now','user'), msg('prefill','assistant')],
    takeSection(id, text) { sections.set(id, text); return rec.sections.includes(id); } });
  const lines = arrangeMessages(base, rec, true, sections);
  assert.deepEqual(lines.map(l => l.message.content), ['main','desc','world','old','d2','d1','now','after','end','prefill']);
  assert.deepEqual(fitMessages(lines, 9, () => 1).map(m => m.content), ['main','desc','world','d2','d1','now','after','end','prefill']);
});

test('chat variable replay uses current replies only and request writes stay local', () => {
  const history = [msg('<状态更新>时间=12</状态更新>', 'assistant'), msg('<状态更新>skip</状态更新>', 'user')];
  const vars = chatVariables(history, { n: '1' });
  assert.match(expandVariables('{{get_chat_variable::状态文本}}', vars), /时间=12$/);
  assert.equal(expandVariables('{{addvar::n::3}}{{getvar::n}}', vars, true), '4');
  assert.equal(expandVariables('{{getvar::n}}', chatVariables([])), '');
  assert.equal(expandVariables('{{setvar::n::9}}', vars), '{{setvar::n::9}}');
  assert.equal(vars.get('n'), '4');
  assert.deepEqual(parseChatFile(JSON.stringify({ variables: { n: '1' }, messages: history })).variables, { n: '1' });
});

test('sampling reaches the JSON payload including zero values', () => {
  const params = { top_p: 0.6, frequency_penalty: 0, presence_penalty: -0.5 };
  const rec = mapStPreset({ prompts: [], ...params }, 'test');
  const body = JSON.parse(JSON.stringify(buildChatPayload({ model: 'test' }, [], rec.sampling)));
  for (const [key, value] of Object.entries(params)) assert.equal(body[key], value);
});

test('variable discovery and ST metadata import', () => {
  assert.deepEqual(variableNames(['{{getvar::地点}} {{get_chat_variable::地点}}', '{{get_chat_variable::状态文本}}']), ['地点','状态文本']);
  const chat = parseChatFile('{"chat_metadata":{"variables":{"count":0,"state":{}}}}\n{"mes":"hi","is_user":true}');
  assert.deepEqual(chat.variables, { count: '0' });
});

const { compileOracle, defaults, toggleOption, afterReply, splitReply, replyTool, nativeScripts } = await load('utils/meow');
const { historyMacros, substituteMacros } = await load('utils/macros');
const { fetchStream } = await load('adapters/stream');
const { renderDisplay } = await load('utils/display');

test('oracle menu ignores commented examples, enforces radio exclusivity and resets one-shot controls', () => {
  const rec = mapStPreset({ prompts: [
    prompt('init', { content: '<<<|catgodml|enableMenu>>>{{// {{user}} <<<|catgodml|menu:example:ignore>>>}}' }),
    prompt('a', { content: '<<<|catgodml|radio:style:A>>>A' }),
    prompt('b', { enabled: false, content: '<<<|catgodml|radio:style:B>>>B' }),
  ] }, 'demo');
  assert.equal(rec.oracle.length, 1);
  assert.deepEqual(toggleOption(rec.oracle, computeEnabled(rec), 'b'), { a: false, b: true });
  assert.deepEqual(afterReply({ ...defaults, mode: 'chat', note: 'focus' }), defaults);
  assert.equal(afterReply({ ...defaults, note: 'keep', autoClear: false }).note, 'keep');
});

test('history and control macros, step ordering, literal user input and continuation', () => {
  const history = [msg('a >>> b', 'user'), msg('ending', 'assistant')];
  assert.equal(historyMacros('{{trim}}{{lastUserMessage}} / {{lastCharMessage}}', history), 'a >>> b / ending');
  const lines = [{ message: msg('<<<|catgodml|registerThinkingStep:20:B>>><<<|catgodml|registerThinkingStep:-1:A>>><<<|catgodml|setLastMessage:{{lastUserMessage}}>>>') },
    { message: history[0], history: 1 }, { message: history[1], history: 0 }];
  compileOracle(lines, { ...defaults, deepThink: true, note: 'note' }, true);
  assert.equal(lines[0].message.content, '');
  assert.equal(lines[1].message.content, 'a >>> b');
  assert.match(lines[2].message.content, /1\. A\n2\. B[\s\S]*note/);
  assert.equal(lines.at(-1).message.content, 'ending');
});

test('tool schema only declares enabled fields and is opt-in', () => {
  const tool = replyTool([msg('<options>{{// <summary>}}')]);
  const json = buildChatPayload({}, [], { replyTool: tool });
  assert.equal(json.tool_choice.function.name, 'soliumbra_reply');
  assert.deepEqual(json.tools[0].function.parameters.required, ['game_content','options']);
  assert.equal(buildChatPayload({}, []).tools, undefined);
});

test('native reply tool consumes fragmented SSE and non-streaming arguments without external requests', async () => {
  const args = JSON.stringify({ game_content: 'story', options: ['A','B'], summary: 'summary', comment: 'note' });
  const call = { function: { name: 'soliumbra_reply', arguments: args } };
  const frames = [{ function: { name: 'soliumbra_reply', arguments: args.slice(0, 11) } }, { function: { arguments: args.slice(11) } }]
    .map((part,i) => 'data: ' + JSON.stringify({ choices: [{ delta: { tool_calls: [part] }, finish_reason: i ? 'tool_calls' : null }] }) + '\n\n');
  const original = globalThis.fetch;
  try {
    for (const stream of [true,false]) {
      globalThis.fetch = async () => stream ? new Response(frames.join('') + 'data: [DONE]\n\n')
        : Response.json({ choices: [{ message: { tool_calls: [call] }, finish_reason: 'tool_calls' }] });
      const handle = fetchStream({ url: 'mock', stream, oracleTool: true });
      let body = '';
      for await (const chunk of handle.stream) body += chunk;
      assert.equal(handle.meta().finishReason, 'tool_calls');
      const reply = splitReply(body);
      assert.equal(reply.text, 'story');
      assert.deepEqual(reply.options, ['A','B']);
      assert.deepEqual(reply.panels.map(p => p.body), ['summary', 'note']);
    }
  } finally { globalThis.fetch = original; }
});

test('Meowssiah 2.1.9-3 local fixture', { skip: !process.env.MEOW_PRESET }, async () => {
  const { readFileSync } = await import('node:fs');
  const st = JSON.parse(readFileSync(process.env.MEOW_PRESET, 'utf8'));
  const rec = mapStPreset(st, 'target');
  assert.equal(rec.oracle.length, 9);
  assert.equal(rec.oracle.flatMap(g => g.options).length, 27);
  assert.equal(rec.regexScripts.length, 8);
  const history = [msg('unique player input', 'user')];
  const macros = { char: 'Alice', user: 'Bob' };
  const lines = arrangeMessages(history, rec);
  compileOracle(lines, { ...rec.settings, deepThink: true });
  const request = lines.map(l => historyMacros(substituteMacros(l.message.content, macros), history)).join('\n');
  assert.doesNotMatch(request, /catgodml|<run_tool_replacement>|\{\{|<\|sep|<\|merge/);
  assert.equal(request.split('unique player input').length, 2);
  assert.match(request, /\n6\. /);
  const rendered = renderDisplay('<game>Body</game><options><option>Go</option></options><summary>Recap</summary><comment>Note</comment>',
    'assistant', nativeScripts(rec.regexScripts), macros, 0, { oracle: true });
  assert.deepEqual(rendered.options, ['Go']);
  assert.match(rendered.html, /Body.*Recap.*Note/s);
  assert.doesNotMatch(rendered.html, /<script|<!DOCTYPE/i);
});

test('Meowssiah actual send pipeline with a mock provider', { skip: !process.env.MEOW_PRESET }, async () => {
  const { createPinia, setActivePinia } = await import('pinia');
  const { readFileSync } = await import('node:fs');
  setActivePinia(createPinia());
  const config = (await load('store/config')).useConfigStore();
  const characters = (await load('store/characters')).useCharactersStore();
  const chat = (await load('store/chat')).useChatStore();
  const presets = (await load('store/presets')).usePresetsStore();
  const rec = mapStPreset(JSON.parse(readFileSync(process.env.MEOW_PRESET, 'utf8')), 'test');
  Object.assign(rec.settings, { tool: true, localLimits: true });
  presets.list = [rec];
  Object.assign(config.config, { activePresetId: rec.name, backend: 'direct', apiBaseUrl: 'https://mock.invalid', apiKey: 'mock', maxTokens: 1234, stream: false });
  characters.list = [{ id: 'demo', card: { data: { name: 'Alice', description: 'unique character text' } } }];
  characters.currentId = 'demo';
  const original = globalThis.fetch;
  let body;
  const stream = (await load('composables/useStreaming')).useStreaming();
  try {
    globalThis.fetch = async (_, init) => {
      body = JSON.parse(init.body);
      return Response.json({ choices: [{ message: { tool_calls: [{ function: { name: 'soliumbra_reply',
        arguments: JSON.stringify({ game_content: 'answer', options: ['choice'] }) } }] }, finish_reason: 'tool_calls' }] });
    };
    await stream.send('unique test input');
    assert.equal(stream.error.value, '');
    assert.equal(body.max_tokens, 1234);
    assert.equal(body.tools[0].function.name, 'soliumbra_reply');
    const text = body.messages.map(m => m.content).join('\n');
    assert.doesNotMatch(text, /catgodml|run_tool_replacement|\{\{|<\|merge/);
    assert.equal(text.split('unique test input').length, 2);
    assert.equal(text.split('unique character text').length, 2);
    assert.match(chat.messages.at(-1).content, /<game>answer<\/game>/);
    presets.activePreset.settings.mode = 'chat';
    presets.activePreset.settings.autoReturn = false;
    await stream.send('chat question');
    assert.equal(body.tools, undefined);
    assert.match(body.messages.at(-1).content, /场外聊天/);
    assert.ok(body.messages.some(m => m.content === 'unique character text'));
  } finally { globalThis.fetch = original; }
});

test('helper discovery respects disabled folders, script buttons and remote loader fallback', async () => {
  const { scriptsFor, registerSync, prepareHelpers } = await load('helper/bridge');
  const child = { id: 'abc', content: 'demo', button: { enabled: true, buttons: [{ name: 'open' }, { name: 'hidden', visible: false }] } };
  const ext = { tavern_helper: { scripts: [{ enabled: false, children: [child] }, { scripts: [child] },
    { id: 'remote', content: 'regex_bind/inject.js' }] } };
  const scripts = scriptsFor(ext, 'test', true);
  assert.equal(scripts.length, 2);
  assert.deepEqual(scripts[0].buttons, ['open']);
  assert.equal(scripts[1].blocked, true);
  const stop = registerSync(async () => ({ number: 12, nested: { a: 3 }, text: 'hello' }));
  assert.deepEqual([...await prepareHelpers()], [['number','12'], ['text','hello']]);
  stop();
  assert.equal((await prepareHelpers()).size, 0);
});

test('module-based preset panel uses native groups and nested variable reads', async () => {
  const { scriptsFor } = await load('helper/bridge');
  const content = "import{compare as e}from'https://example.invalid/lib'";
  const scripts = scriptsFor({ tavern_helper: { scripts: [
    { content, name: 'addon' }, { content, name: 'settings', data: { groups: [{ id: 'style', options: [] }] } },
  ] } }, 'test', true);
  assert.equal(scripts[0].name, 'settings');
  assert.ok(scripts[0].nativePanel && scripts[1].module && !scripts[1].nativePanel);
  const vars = new Map([['person','旅人']]);
  const text = '{{setvar::rule::扮演{{getvar::person}}，字数{{getglobalvar::length}}。}}';
  assert.equal(expandVariables(text, vars, true, { length: '1234' }), '');
  assert.equal(vars.get('rule'), '扮演旅人，字数1234。');
});


test('cloud storage and direct LLM use separate URLs, credentials, and methods', async () => {
  const { getAdapter, getCloudAdapter } = await load('adapters/index');
  const cfg = {
    backend: 'local', apiBaseUrl: '', apiKey: 'mock-only', model: 'direct-model', crypto: true, userId: 'uid',
    cloudBackend: 'cloudflare', cloudUrls: { cloudflare: 'https://worker.example' },
    relayUrls: { cloudflare: 'https://relay.example' },
    providers: [{ id: 'local', name: 'Local', baseUrl: 'https://llm.example/v4', apiKey: 'mock-only', defaultModel: 'direct-model' }],
    activeProviderId: 'local',
  };
  const requests = [];
  const fetchBefore = globalThis.fetch;
  try {
    globalThis.fetch = async (url, init) => {
      requests.push([String(url), init]);
      return Response.json({ success: true, choices: [{ message: { content: 'mock response' } }] });
    };
    const handle = await getAdapter(cfg).chat([{ role: 'user', content: 'test' }], { stream: false });
    for await (const _ of handle.stream) { /* Consume mocked completion. */ }
    await getCloudAdapter(cfg).sync({ version: 1, exportedAt: 0, userId: 'uid', characters: [] });
    await getCloudAdapter({ ...cfg, backend: 'cloudflare' }).me();
    assert.equal(requests[0][0], 'https://llm.example/v4/chat/completions');
    assert.equal(new Headers(requests[0][1].headers).get('authorization'), 'Bearer mock-only');
    assert.equal(requests[1][0], 'https://worker.example/api/sync');
    assert.equal(new Headers(requests[1][1].headers).has('authorization'), false);
    assert.deepEqual(JSON.parse(requests[1][1].body).characters, []);
    assert.equal(requests[2][0], 'https://worker.example/api/me');
    assert.equal(new Headers(requests[2][1].headers).has('authorization'), false);
    assert.equal(getCloudAdapter({ ...cfg, cloudBackend: 'off' }), null);
    assert.equal(getCloudAdapter({ ...cfg, cloudBackend: 'tencent' }), null);
  } finally {
    globalThis.fetch = fetchBefore;
  }
});

test('cloud settings migration preserves the old Worker URL; synced preferences exclude local connection fields', async () => {
  const { cloudConnection, syncPreferences } = await load('adapters/connections');
  const old = { backend: 'cloudflare', apiBaseUrl: 'https://worker.example', apiKey: 'secret', model: 'remote',
    providers: [{ apiKey: 'secret' }], userId: 'old-id', activeProviderId: 'old', stream: true,
    cloudBackend: 'tencent', cloudUrls: { tencent: 'https://scf.example' },
    relayUrls: { cloudflare: 'https://relay.example' }, crypto: true };
  assert.deepEqual(cloudConnection({ backend: 'cloudflare', apiBaseUrl: old.apiBaseUrl }),
    { backend: 'cloudflare', url: 'https://worker.example' });
  assert.deepEqual(syncPreferences(old), { stream: true });
  assert.deepEqual(cloudConnection({ ...old, backend: 'local' }),
    { backend: 'tencent', url: 'https://scf.example' });
});

test('model discovery normalizes API versions, passes only the provider key and handles malformed responses', async () => {
  const { modelListUrl, getProviderModels } = await load('adapters/models');
  assert.equal(modelListUrl(' https://example.com/ '), 'https://example.com/v1/models');
  assert.equal(modelListUrl('https://example.com/api/paas/v4/'), 'https://example.com/api/paas/v4/models');
  assert.equal(modelListUrl('https://example.com/openai/v1/chat/completions?a=b'), 'https://example.com/openai/v1/models?a=b');
  assert.equal(modelListUrl('https://example.com/v1/models/'), 'https://example.com/v1/models');
  assert.throws(() => modelListUrl('file:///test'));
  const fetchBefore = globalThis.fetch;
  const provider = { baseUrl: 'http://localhost:11434/v1', apiKey: ' mock ' };
  try {
    globalThis.fetch = async (url, init) => {
      assert.equal(url, 'http://localhost:11434/v1/models');
      assert.equal(init.headers.Authorization, 'Bearer mock');
      assert.equal(init.credentials, 'omit');
      assert.equal(init.redirect, 'error');
      return Response.json({ data: [{ id: 'b' }, { id: ' a ' }, { id: 'b' }, null, { id: 123 }] });
    };
    assert.deepEqual(await getProviderModels(provider), ['a', 'b']);
    globalThis.fetch = async () => Response.json({ error: 'token invalid' }, { status: 401 });
    await assert.rejects(getProviderModels(provider), /API Key/);
    globalThis.fetch = async () => new Response('not json');
    await assert.rejects(getProviderModels(provider), /OpenAI/);
  } finally {
    globalThis.fetch = fetchBefore;
  }
});

test('cloud sync and relay respect explicitly configured origins', async () => {
  const { cloudflareRequestBase, cloudConnection } = await load('adapters/connections');
  const { getAdapter, getCloudAdapter } = await load('adapters/index');
  const site = 'https://site.example';
  const worker = 'https://worker.example';
  const config = {
    backend: 'local', apiBaseUrl: 'http://localhost:11434/v1', apiKey: 'test-key',
    cloudBackend: 'cloudflare', cloudUrls: { cloudflare: worker + '/' },
    relayUrls: { cloudflare: worker + '/' }, userId: 'test-user', crypto: false,
  };
  assert.equal(cloudflareRequestBase(worker + '/', site), worker);
  assert.equal(cloudflareRequestBase(site, worker), site);
  assert.equal(cloudflareRequestBase('', site), site);
  assert.equal(cloudflareRequestBase(worker, 'http://localhost:5173'), worker);
  assert.equal(cloudflareRequestBase('https://other.workers.dev/', site), 'https://other.workers.dev');
  assert.equal(cloudflareRequestBase(worker + '/other', site), worker + '/other');
  assert.equal(cloudConnection(config).url, worker + '/'); // Do not rewrite stored preferences.
  const oldLocation = Object.getOwnPropertyDescriptor(globalThis, 'location');
  const oldFetch = globalThis.fetch;
  const requests = [];
  try {
    Object.defineProperty(globalThis, 'location', { configurable: true, value: { origin: site } });
    globalThis.fetch = async (url, init) => {
      requests.push([url, new Headers(init?.headers)]);
      return Response.json({ success: true, data: { source: 'access', uid: 'test' } });
    };
    assert.equal((await getCloudAdapter(config).me()).source, 'access');
    await getCloudAdapter(config).sync({ version: 1, exportedAt: 0, userId: config.userId, characters: [] });
    await getCloudAdapter(config).pull();
    assert.deepEqual(requests.map(r => r[0]), [worker + '/api/me', worker + '/api/sync', worker + '/api/sync/test-user']);
    assert.ok(requests.every(r => !r[1].has('authorization')));
    assert.equal(getAdapter({ ...config, backend: 'cloudflare' }).base, worker);
    const scf = { ...config, cloudBackend: 'tencent', cloudUrls: { tencent: 'https://scf.example/api-prod/' } };
    assert.equal(getCloudAdapter(scf).base, 'https://scf.example/api-prod');
  } finally {
    globalThis.fetch = oldFetch;
    if (oldLocation) Object.defineProperty(globalThis, 'location', oldLocation);
    else delete globalThis.location;
  }
});
