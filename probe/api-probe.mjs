/**
 * API 兼容性探针 —— 零依赖，只用 Node 内置能力。
 *
 * 用法（PowerShell）：
 *   $env:PROBE_STYLE="anthropic"
 *   $env:PROBE_URL="https://your-gateway/anthropic/v1/messages"
 *   $env:PROBE_KEY="sk-xxx"
 *   $env:MODEL="claude-sonnet-4-5"          # 或你的网关上的模型名
 *   node probe/api-probe.mjs
 *
 *   # 测另一种格式
 *   $env:PROBE_STYLE="responses"
 *   $env:PROBE_URL="https://your-gateway/v1/responses"
 *   node probe/api-probe.mjs
 *
 * 它验证四件事，这四件里任何一件不成立，这个格式就不能用来做 harness：
 *   1. 基本连通（非流式）
 *   2. 流式可用，且能读出事件类型
 *   3. 工具调用（tool use）能被模型触发
 *   4. 工具结果能被回填，模型能继续对话
 */

const STYLE = (process.env.PROBE_STYLE || 'anthropic').toLowerCase();
const URL_ = process.env.PROBE_URL;
const KEY = process.env.PROBE_KEY;
const MODEL = process.env.MODEL || 'unknown-model';
const TIMEOUT_MS = Number(process.env.PROBE_TIMEOUT_MS || 60000);

if (!URL_ || !KEY) {
  console.error('缺少环境变量：需要 PROBE_URL 与 PROBE_KEY');
  process.exit(2);
}

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? '✅' : '❌'} ${name}${detail ? '  —— ' + detail : ''}`);
}

function headers() {
  const h = { 'content-type': 'application/json' };
  if (STYLE === 'anthropic') {
    // 两个都发，兼容不同的网关实现
    h['x-api-key'] = KEY;
    h['authorization'] = `Bearer ${KEY}`;
    h['anthropic-version'] = '2023-06-01';
  } else {
    h['authorization'] = `Bearer ${KEY}`;
  }
  return h;
}

async function post(body) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(URL_, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify(body),
      signal: ctl.signal,
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`HTTP ${res.status} ${res.statusText}\n--- body ---\n${text.slice(0, 1500)}`);
    }
    return res;
  } finally {
    clearTimeout(t);
  }
}

/** 解析 SSE，逐条回调 {event, data}。也兼容没有 event: 行的实现。 */
async function readSse(res, onEvent) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let evName = null;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).replace(/\r$/, '');
      buf = buf.slice(idx + 1);
      if (line === '') { evName = null; continue; }
      if (line.startsWith(':')) continue;
      if (line.startsWith('event:')) { evName = line.slice(6).trim(); continue; }
      if (line.startsWith('data:')) {
        const data = line.slice(5).trim();
        if (data === '[DONE]') { onEvent({ event: 'done', data: null }); continue; }
        try { onEvent({ event: evName, data: JSON.parse(data) }); }
        catch { onEvent({ event: evName, data: { __raw: data } }); }
      }
    }
  }
}

// ─────────────────────────── 1. 基本连通 ───────────────────────────

async function testPing() {
  const body =
    STYLE === 'anthropic'
      ? { model: MODEL, max_tokens: 32, messages: [{ role: 'user', content: '只回复两个字：可用' }] }
      : { model: MODEL, input: '只回复两个字：可用', max_output_tokens: 32 };

  const t0 = Date.now();
  const res = await post(body);
  const json = await res.json();
  const ms = Date.now() - t0;

  let text = '';
  if (STYLE === 'anthropic') {
    text = (json.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
  } else {
    text = json.output_text
      || (json.output || []).flatMap((o) => o.content || []).filter((c) => c.type === 'output_text').map((c) => c.text).join('');
  }
  record('基本连通（非流式）', !!text, `${Math.round(ms)}ms · 回复="${String(text).slice(0, 40)}"`);
  return json;
}

// ─────────────────────────── 2. 流式 ───────────────────────────

async function testStream() {
  const body =
    STYLE === 'anthropic'
      ? { model: MODEL, max_tokens: 64, stream: true, messages: [{ role: 'user', content: '数到五' }] }
      : { model: MODEL, input: '数到五', max_output_tokens: 64, stream: true };

  const t0 = Date.now();
  const res = await post(body);
  const kinds = new Map();
  let firstTokenMs = null;
  let text = '';

  await readSse(res, ({ event, data }) => {
    const k = event || (data && (data.type || 'unnamed')) || 'unnamed';
    kinds.set(k, (kinds.get(k) || 0) + 1);

    if (STYLE === 'anthropic' && data && data.type === 'content_block_delta' && data.delta && data.delta.type === 'text_delta') {
      if (firstTokenMs === null) firstTokenMs = Date.now() - t0;
      text += data.delta.text;
    }
    if (STYLE === 'responses' && data && data.type === 'response.output_text.delta') {
      if (firstTokenMs === null) firstTokenMs = Date.now() - t0;
      text += data.delta || '';
    }
  });

  record('流式可用', text.length > 0, `首字 ${firstTokenMs ?? '?'}ms · 共 ${[...kinds.values()].reduce((a, b) => a + b, 0)} 个事件`);
  console.log('   事件类型：' + [...kinds.entries()].map(([k, v]) => `${k}×${v}`).join(', '));
  return [...kinds.keys()];
}

// ─────────────────────────── 3+4. 工具调用与回填 ───────────────────────────

const ECHO_TOOL_ANTHROPIC = {
  name: 'echo',
  description: '把 text 原样返回。',
  input_schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
};
const ECHO_TOOL_RESPONSES = {
  type: 'function',
  name: 'echo',
  description: '把 text 原样返回。',
  parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
};

async function testTool() {
  if (STYLE === 'anthropic') {
    const res = await post({
      model: MODEL,
      max_tokens: 256,
      tools: [ECHO_TOOL_ANTHROPIC],
      messages: [{ role: 'user', content: '请调用 echo 工具，text 传 "hi"。不要用文字回答。' }],
    });
    const json = await res.json();
    const block = (json.content || []).find((c) => c.type === 'tool_use');
    record('工具调用（tool_use）', !!block, block ? `name=${block.name} input=${JSON.stringify(block.input)}` : '模型没有调用工具');
    if (!block) {
      console.log('   原始 content：' + JSON.stringify(json.content).slice(0, 600));
      return;
    }

    // 回填
    const res2 = await post({
      model: MODEL,
      max_tokens: 256,
      tools: [ECHO_TOOL_ANTHROPIC],
      messages: [
        { role: 'user', content: '请调用 echo 工具，text 传 "hi"。不要用文字回答。' },
        { role: 'assistant', content: json.content },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: block.id, content: 'ECHO_OK' }] },
      ],
    });
    const json2 = await res2.json();
    const text2 = (json2.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
    record('工具结果回填', text2.length > 0, `stop_reason=${json2.stop_reason} · 回复="${text2.slice(0, 40)}"`);
  } else {
    const res = await post({
      model: MODEL,
      tools: [ECHO_TOOL_RESPONSES],
      input: '请调用 echo 工具，text 传 "hi"。不要用文字回答。',
    });
    const json = await res.json();
    const item = (json.output || []).find((o) => o.type === 'function_call');
    record('工具调用（function_call）', !!item, item ? `name=${item.name} args=${item.arguments}` : '模型没有调用工具');
    if (!item) {
      console.log('   原始 output：' + JSON.stringify(json.output).slice(0, 600));
      return;
    }

    const res2 = await post({
      model: MODEL,
      tools: [ECHO_TOOL_RESPONSES],
      input: [
        { role: 'user', content: '请调用 echo 工具，text 传 "hi"。不要用文字回答。' },
        { type: 'function_call', call_id: item.call_id, name: item.name, arguments: item.arguments },
        { type: 'function_call_output', call_id: item.call_id, output: 'ECHO_OK' },
      ],
    });
    const json2 = await res2.json();
    const text2 = json2.output_text
      || (json2.output || []).flatMap((o) => o.content || []).filter((c) => c.type === 'output_text').map((c) => c.text).join('');
    record('工具结果回填', text2.length > 0, `回复="${text2.slice(0, 40)}"`);
  }
}

// ─────────────────────────── main ───────────────────────────

(async () => {
  console.log(`\n探针：style=${STYLE}\nurl=${URL_}\nmodel=${MODEL}\n`);
  try {
    await testPing();
    await testStream();
    await testTool();
  } catch (e) {
    console.log(`\n💥 中断：${e.message}\n`);
  }

  const ok = results.filter((r) => r.ok).length;
  console.log(`\n─────────────────────────────`);
  console.log(`通过 ${ok}/${results.length}`);
  if (ok === results.length && results.length === 4) {
    console.log('结论：这个格式可以做 harness，四项能力齐全。');
  } else {
    console.log('结论：缺项。缺哪一项，就把该项对应的设计降级（见 docs/07-api-and-stack.md）。');
  }
  process.exit(ok === results.length ? 0 : 1);
})();
