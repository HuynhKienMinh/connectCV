'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const agentJs = fs.readFileSync(path.join(__dirname, '../public/js/cv-agent.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
const studioCss = fs.readFileSync(path.join(__dirname, '../public/css/studio.css'), 'utf8');

function createAgentFixture() {
  const elements = {};
  const makeEl = (id, init = {}) => {
    const classes = new Set(init.classes || []);
    return {
      id,
      value: init.value || '',
      innerHTML: '',
      textContent: '',
      disabled: false,
      checked: init.checked ?? true,
      children: [],
      offsetWidth: 100,
      scrollTop: 0,
      get scrollHeight() { return this.children.length * 40; },
      classList: {
        add(...cs) { cs.forEach(c => classes.add(c)); },
        remove(...cs) { cs.forEach(c => classes.delete(c)); },
        contains(c) { return classes.has(c); },
        toggle(c, force) {
          if (force === undefined) { classes.has(c) ? classes.delete(c) : classes.add(c); }
          else if (force) classes.add(c); else classes.delete(c);
        }
      },
      appendChild(child) { child.parent = this; this.children.push(child); },
      remove() { if (this.parent) this.parent.children = this.parent.children.filter(n => n !== this); },
      querySelectorAll() { return []; },
      addEventListener() {},
      focus() {}
    };
  };

  for (const id of [
    'prof-fullname', 'prof-role', 'prof-phone', 'prof-email', 'prof-address', 'prof-birth',
    'prof-summary', 'prof-skills', 'prof-experience-list', 'prof-education-list',
    'cv-profile', 'cv-jd', 'cv-agent-editor-drawer', 'cv-agent-messages', 'cv-agent-input',
    'btn-cv-agent-send', 'btn-cv-agent-stop', 'btn-cv-agent-undo', 'btn-cv-agent-redo'
  ]) {
    elements[id] = makeEl(id);
  }
  elements['prof-fullname'].value = 'Nguyễn Văn A';
  elements['prof-summary'].value = 'Lập trình viên Backend.';
  elements['prof-skills'].value = 'Node.js, Express';
  elements['cv-profile'].value = JSON.stringify({
    fullName: 'Nguyễn Văn A',
    summary: 'Lập trình viên Backend.',
    skills: ['Node.js', 'Express'],
    github: 'https://github.com/old',
    experience: [{ company: 'VNG', role: 'Backend Dev', time: '2023', bullets: ['Built API'] }],
    education: []
  });

  let expList = [{ company: 'VNG', role: 'Backend Dev', time: '2023', bullets: ['Built API'] }];
  let eduList = [];
  let previewRefreshCount = 0;
  let syncCount = 0;
  const events = {};
  const fetchCalls = [];

  const sandbox = {
    AbortController,
    window: null,
    document: {
      getElementById: id => elements[id] || elements['cv-agent-messages'].children.find(n => n.id === id) || null,
      createElement: () => makeEl('dyn-' + Math.random()),
      addEventListener: () => {}
    },
    addEventListener: (name, fn) => { events[name] = fn; },
    getCvExperienceList: () => expList,
    setCvExperienceList: l => { expList = l; },
    getCvEducationList: () => eduList,
    setCvEducationList: l => { eduList = l; },
    syncProfileFormToJSON: () => {
      syncCount++;
      const prev = JSON.parse(elements['cv-profile'].value || '{}');
      elements['cv-profile'].value = JSON.stringify({
        ...prev,
        fullName: elements['prof-fullname'].value,
        targetRole: elements['prof-role'].value,
        phone: elements['prof-phone'].value,
        email: elements['prof-email'].value,
        address: elements['prof-address'].value,
        birth: elements['prof-birth'].value,
        summary: elements['prof-summary'].value,
        skills: elements['prof-skills'].value.split(',').map(s => s.trim()).filter(Boolean),
        experience: expList,
        education: eduList
      });
    },
    refreshCvVisualPreviewFromProfile: () => { previewRefreshCount++; },
    showToastSuccess() {},
    showToastInfo() {},
    showToastError() {},
    fetch: (url, opts) => new Promise((resolve, reject) => fetchCalls.push({ url, opts, resolve, reject })),
    setTimeout: () => 1,
    clearTimeout: () => {},
    console,
    JSON,
    Array,
    Object,
    String,
    Set,
    Map,
    Date,
    parseInt,
    isNaN
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(agentJs, sandbox);

  return {
    sandbox,
    elements,
    events,
    fetchCalls,
    getExp: () => expList,
    getPreviewRefreshes: () => previewRefreshCount,
    getSyncCount: () => syncCount
  };
}

test('renderCvAgentActionCard escapes hostile quotes/HTML and never embeds raw JSON in onclick', () => {
  const f = createAgentFixture();
  const snap = f.sandbox.getCvCurrentSnapshot();
  const cardHtml = f.sandbox.renderCvAgentActionCard([
    {
      type: 'SET_SUMMARY',
      description: `O'Reilly "quoted" <script>alert(1)</script>`,
      payload: { summary: `I'm a dev with latency < 50ms & uptime > 99.9%` }
    }
  ], 'pending', snap);

  // Must not contain raw script tag or broken inline JSON
  assert.equal(cardHtml.includes('<script>'), false);
  assert.equal(cardHtml.includes('decodeURIComponent'), false);
  assert.ok(cardHtml.includes('cv-diff-old'));
  assert.ok(cardHtml.includes('cv-diff-new'));
  assert.ok(cardHtml.includes('&lt; 50ms'));
  assert.ok(cardHtml.includes('&gt; 99.9%'));

  // All onclick attributes must be strictly valid JS calling only opaque IDs
  for (const m of cardHtml.matchAll(/onclick="([^"]+)"/g)) {
    new vm.Script(m[1]);
    assert.ok(/^window\.(?:applyCvAgentCard|dismissCvAgentCard|cvAgentUndo)\(/.test(m[1]));
  }
});

test('applyCvAgentCard is idempotent (blocks double-click duplication), supports Undo/Redo and refreshes live preview', () => {
  const f = createAgentFixture();
  const cardHtml = f.sandbox.renderCvAgentActionCard([
    { type: 'ADD_EXPERIENCE', description: 'Thêm kinh nghiệm mới', payload: { company: 'Shopee', role: 'Senior Dev', time: '2025', bullets: ['Scaled < 30ms'] } },
    { type: 'UPDATE_LINKS', description: 'Cập nhật GitHub', payload: { github: 'https://github.com/minh' } }
  ], 'pending', f.sandbox.getCvCurrentSnapshot());

  const cardId = cardHtml.match(/id="(agent-card-\d+)"/)[1];
  assert.equal(f.getExp().length, 1);

  // First click applies cleanly
  f.sandbox.applyCvAgentCard(cardId);
  assert.equal(f.getExp().length, 2);
  assert.equal(f.getExp()[1].company, 'Shopee');
  assert.equal(f.getExp()[1].bullets[0], 'Scaled < 30ms');
  assert.equal(JSON.parse(f.elements['cv-profile'].value).github, 'https://github.com/minh');
  assert.equal(f.getPreviewRefreshes(), 1);

  // Second click MUST NOT duplicate experience
  f.sandbox.applyCvAgentCard(cardId);
  assert.equal(f.getExp().length, 2);
  assert.equal(f.getPreviewRefreshes(), 1);

  // Undo restores both experience and optional github link
  assert.equal(f.sandbox.cvAgentUndo(), true);
  assert.equal(f.getExp().length, 1);
  assert.equal(JSON.parse(f.elements['cv-profile'].value).github, 'https://github.com/old');
  assert.equal(f.getPreviewRefreshes(), 2);

  // Redo re-applies both experience and github link
  assert.equal(f.sandbox.cvAgentRedo(), true);
  assert.equal(f.getExp().length, 2);
  assert.equal(JSON.parse(f.elements['cv-profile'].value).github, 'https://github.com/minh');
  assert.equal(f.getPreviewRefreshes(), 3);
});

test('sendCvAgentPrompt preserves user draft, handles hostile follow-ups safely, and reports honest noop on bad index', async () => {
  const f = createAgentFixture();
  f.elements['cv-agent-input'].value = 'Bản nháp người dùng đang gõ dở';

  const pending = f.sandbox.sendCvAgentPrompt('Cập nhật mục không tồn tại');
  // Clicking chip MUST NOT wipe existing draft
  assert.equal(f.elements['cv-agent-input'].value, 'Bản nháp người dùng đang gõ dở');
  assert.equal(f.fetchCalls.length, 1);

  f.fetchCalls[0].resolve({
    headers: { get: () => 'application/json' },
    json: async () => ({
      success: true,
      data: {
        thought: 'Kiểm tra index',
        reply: 'Đã xử lý',
        mode: 'ai-agent',
        actions: [{ type: 'UPDATE_EXPERIENCE', description: 'Sửa mục #9', payload: { index: 9, role: 'CTO' } }],
        suggestedFollowUps: ['Test" onmouseover="alert(1)']
      }
    })
  });
  await pending;

  const rendered = f.elements['cv-agent-messages'].children.map(c => c.innerHTML).join('');
  // Must show honest warning (noop), NOT green applied tick
  assert.ok(rendered.includes('cv-agent-status-warn'));
  assert.equal(rendered.includes('cv-agent-status-ok'), false);
  // Hostile follow-up double quote MUST be escaped and use opaque follow-up ID
  assert.equal(rendered.includes('onmouseover="alert(1)"'), false);
  assert.ok(rendered.includes('runCvAgentFollowUp(\'fu-'));
});

test('logout event clears private agent state and aborts pending request', () => {
  const f = createAgentFixture();
  f.sandbox.applyCvAgentActionsBatch([{ type: 'SET_SUMMARY', payload: { summary: 'Mới' } }], { silent: true });
  f.sandbox.sendCvAgentPrompt('Đang chờ');
  assert.equal(f.fetchCalls[0].opts.signal.aborted, false);

  f.events['connectcv:logout']();
  assert.equal(f.fetchCalls[0].opts.signal.aborted, true);
  assert.equal(f.sandbox.cvAgentUndo(), false);
  assert.equal(f.elements['cv-agent-input'].value, '');
});

test('all CSS classes used by AI Agent drawer and cv-agent.js exist in studio.css or inline style', () => {
  const inlineStyle = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
  const allCss = studioCss + '\n' + inlineStyle;
  const drawer = html.slice(html.indexOf('id="btn-toggle-cv-agent"') - 220, html.indexOf('<!-- 1. Thông tin cá nhân'));
  const switcher = html.slice(html.indexOf('MODE SWITCHER:'), html.indexOf('<!-- Collapsible Profile Drawer'));
  const sug = html.slice(html.indexOf('id="chatbot-suggestions-agent"') - 150, html.indexOf('<!-- Chat Messages Scroll Container'));
  const combined = agentJs + '\n' + drawer + '\n' + switcher + '\n' + sug;

  const missing = [];
  const classes = new Set();
  for (const m of combined.matchAll(/class(?:Name)?\s*=\s*['"`]([^'"`]+)['"`]/g)) {
    m[1].replace(/\$\{[^}]+\}/g, '').split(/\s+/).filter(Boolean).forEach(c => classes.add(c));
  }
  for (const c of classes) {
    if (c.startsWith('fa-') || c === 'active') continue;
    const escaped = '.' + c.replace(/([:\/.\[\]])/g, '\\$1');
    if (!allCss.includes(escaped)) missing.push(c);
  }
  assert.deepEqual(missing, []);
});
