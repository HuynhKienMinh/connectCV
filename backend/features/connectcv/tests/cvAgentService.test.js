'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  sanitizeText,
  sanitizeArray,
  validateAgentInput,
  sanitizeAndValidateAction,
  tryDeterministicAgent,
  processCvAgentRequest
} = require('../src/services/cvAgentService');

test('sanitizeText strips HTML tags, script injection, and bounds length', () => {
  const hostile = '<script>alert("xss")</script>Hello <b>World</b><iframe src="evil.com"></iframe>';
  const clean = sanitizeText(hostile, 100);
  assert.equal(clean, 'alert("xss")Hello World');
  assert.equal(clean.includes('<script>'), false);
  assert.equal(clean.includes('<b>'), false);

  const long = 'a'.repeat(500);
  assert.equal(sanitizeText(long, 50).length, 50);
});

test('sanitizeAndValidateAction accepts valid CV actions and rejects unauthorized types', () => {
  // SET_SUMMARY
  const summaryAction = sanitizeAndValidateAction({
    type: 'SET_SUMMARY',
    payload: { summary: 'Kỹ sư cầu nối với 5 năm kinh nghiệm <script>hack()</script>' }
  });
  assert.ok(summaryAction);
  assert.equal(summaryAction.type, 'SET_SUMMARY');
  assert.equal(summaryAction.payload.summary, 'Kỹ sư cầu nối với 5 năm kinh nghiệm hack()');

  // ADD_SKILLS
  const skillAction = sanitizeAndValidateAction({
    type: 'ADD_SKILLS',
    payload: { skills: ['React', 'Node.js', '<img src=x onerror=1>Docker'] }
  });
  assert.ok(skillAction);
  assert.deepEqual(skillAction.payload.skills, ['React', 'Node.js', 'Docker']);

  // UPDATE_PERSONAL_INFO whitelist
  const infoAction = sanitizeAndValidateAction({
    type: 'UPDATE_PERSONAL_INFO',
    payload: {
      fullName: 'Trần Văn A',
      phone: '0901234567',
      unauthorizedField: 'should_be_ignored',
      isAdmin: true
    }
  });
  assert.ok(infoAction);
  assert.equal(infoAction.payload.fullName, 'Trần Văn A');
  assert.equal(infoAction.payload.phone, '0901234567');
  assert.equal(infoAction.payload.unauthorizedField, undefined);
  assert.equal(infoAction.payload.isAdmin, undefined);

  // Unauthorized action type is dropped
  const evilAction = sanitizeAndValidateAction({
    type: 'EXECUTE_SYSTEM_COMMAND',
    payload: { command: 'rm -rf /' }
  });
  assert.equal(evilAction, null);
});

test('tryDeterministicAgent parses user intent for skills, name, phone, and removes', () => {
  const r1 = tryDeterministicAgent('Thêm skill Docker, Kubernetes, GraphQL', {});
  assert.ok(r1);
  assert.equal(r1.actions[0].type, 'ADD_SKILLS');
  assert.deepEqual(r1.actions[0].payload.skills, ['Docker', 'Kubernetes', 'GraphQL']);

  const r2 = tryDeterministicAgent('Đổi tên thành Lê Hoàng Long', {});
  assert.ok(r2);
  assert.equal(r2.actions[0].type, 'UPDATE_PERSONAL_INFO');
  assert.equal(r2.actions[0].payload.fullName, 'Lê Hoàng Long');

  const r3 = tryDeterministicAgent('Sửa số điện thoại thành 0988776655', {});
  assert.ok(r3);
  assert.equal(r3.actions[0].type, 'UPDATE_PERSONAL_INFO');
  assert.equal(r3.actions[0].payload.phone, '0988776655');

  const r4 = tryDeterministicAgent('Xóa skill PHP', {});
  assert.ok(r4);
  assert.equal(r4.actions[0].type, 'REMOVE_SKILL');
  assert.equal(r4.actions[0].payload.skill, 'PHP');
});

test('processCvAgentRequest handles deterministic requests directly and safely', async () => {
  const result = await processCvAgentRequest({
    message: 'Thêm kỹ năng TypeScript, TailwindCSS',
    currentProfile: { fullName: 'Test Candidate', skills: ['HTML', 'CSS'] }
  });
  assert.equal(result.success, true);
  assert.ok(result.data.actions.length > 0);
  assert.equal(result.data.actions[0].type, 'ADD_SKILLS');
  assert.deepEqual(result.data.actions[0].payload.skills, ['TypeScript', 'TailwindCSS']);
});
