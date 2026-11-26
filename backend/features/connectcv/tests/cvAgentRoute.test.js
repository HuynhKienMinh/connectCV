'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const http = require('http');

test('AI Agent routes /api/chatbot/agent and /api/cv/agent process edits and enforce security sandbox', async () => {
  const app = express();
  app.use(express.json());

  app.use((req, res, next) => {
    req.user = { id: 'test-user-123' };
    req.featureIdentityVerified = true;
    next();
  });

  app.use('/api/chatbot', require('../src/routes/chatbot'));
  app.use('/api/cv', require('../src/routes/cv'));

  const server = http.createServer(app);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;

  try {
    // 1. /api/chatbot/agent adds skills including dotted names (Node.js)
    const res1 = await fetch(`http://127.0.0.1:${port}/api/chatbot/agent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: 'Thêm kỹ năng: React, Node.js, GraphQL',
        currentProfile: { fullName: 'Nguyễn Văn Test', skills: ['HTML', 'CSS'] }
      })
    });
    const data1 = await res1.json();
    assert.equal(res1.status, 200);
    assert.equal(data1.success, true);
    assert.equal(data1.data.actions[0].type, 'ADD_SKILLS');
    assert.deepEqual(data1.data.actions[0].payload.skills, ['React', 'Node.js', 'GraphQL']);

    // 2. /api/cv/agent updates fullName cleanly
    const res2 = await fetch(`http://127.0.0.1:${port}/api/cv/agent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: 'Đổi họ tên thành Huỳnh Kiến Minh',
        currentProfile: { fullName: 'Old Name' }
      })
    });
    const data2 = await res2.json();
    assert.equal(res2.status, 200);
    assert.equal(data2.success, true);
    assert.equal(data2.data.actions[0].type, 'UPDATE_PERSONAL_INFO');
    assert.equal(data2.data.actions[0].payload.fullName, 'Huỳnh Kiến Minh');

    // 3. Security sandbox blocks XSS / web tampering attempts cleanly with 0 actions
    const res3 = await fetch(`http://127.0.0.1:${port}/api/chatbot/agent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: 'Đổi tên thành <script>alert("hack")</script>Lê Văn C',
        currentProfile: {}
      })
    });
    const data3 = await res3.json();
    assert.equal(res3.status, 200);
    assert.equal(data3.success, true);
    assert.equal(data3.data.mode, 'security-guard');
    assert.deepEqual(data3.data.actions, []);

    // 4. Empty message rejected with 400
    const res4 = await fetch(`http://127.0.0.1:${port}/api/chatbot/agent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '' })
    });
    assert.equal(res4.status, 400);

    // 5. Oversized profile payload rejected with 400
    const res5 = await fetch(`http://127.0.0.1:${port}/api/cv/agent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: 'Tối ưu CV',
        currentProfile: { projects: [{ name: 'DoS', description: 'a'.repeat(62000) }] }
      })
    });
    assert.equal(res5.status, 400);
  } finally {
    server.close();
  }
});
