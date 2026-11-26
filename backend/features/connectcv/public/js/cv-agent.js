/**
 * ConnectCV AI Agent Editor v1.0
 * Interactive AI Agent that inspects and directly edits candidate CVs in real time.
 * Sandboxed Security: ONLY allowed to mutate whitelisted CV fields.
 * ZERO access to host DOM, web app configuration, tokens, or scripts.
 */

(function () {
  'use strict';

  // ─────────────────────────────────────────────────────────
  // 1. STATE & HISTORY
  // ─────────────────────────────────────────────────────────
  let agentHistory = [];
  let undoStack = [];
  let isAgentBusy = false;
  let autoApply = true;

  // ─────────────────────────────────────────────────────────
  // 2. SECURITY SANITIZER & SNAPSHOT
  // ─────────────────────────────────────────────────────────
  function sanitize(str, maxLen = 2000) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/<[^>]*>?/gm, '')
      .replace(/javascript:/gi, '')
      .replace(/vbscript:/gi, '')
      .trim()
      .slice(0, maxLen);
  }

  function getExperienceList() {
    if (typeof window.getCvExperienceList === 'function') return window.getCvExperienceList();
    if (Array.isArray(window.currentExperienceList)) return window.currentExperienceList;
    try {
      const p = JSON.parse(document.getElementById('cv-profile')?.value || '{}');
      return Array.isArray(p.experience) ? p.experience : [];
    } catch { return []; }
  }

  function setExperienceList(list) {
    if (typeof window.setCvExperienceList === 'function') {
      window.setCvExperienceList(list);
    } else {
      window.currentExperienceList = list;
    }
    if (typeof window.renderExperienceList === 'function') window.renderExperienceList();
  }

  function getEducationList() {
    if (typeof window.getCvEducationList === 'function') return window.getCvEducationList();
    if (Array.isArray(window.currentEducationList)) return window.currentEducationList;
    try {
      const p = JSON.parse(document.getElementById('cv-profile')?.value || '{}');
      return Array.isArray(p.education) ? p.education : [];
    } catch { return []; }
  }

  function setEducationList(list) {
    if (typeof window.setCvEducationList === 'function') {
      window.setCvEducationList(list);
    } else {
      window.currentEducationList = list;
    }
    if (typeof window.renderEducationList === 'function') window.renderEducationList();
  }

  function captureSnapshot() {
    const skillsVal = document.getElementById('prof-skills')?.value || '';
    const skills = skillsVal.split(',').map(s => s.trim()).filter(Boolean);
    return {
      fullName: document.getElementById('prof-fullname')?.value || '',
      targetRole: document.getElementById('prof-role')?.value || '',
      phone: document.getElementById('prof-phone')?.value || '',
      email: document.getElementById('prof-email')?.value || '',
      address: document.getElementById('prof-address')?.value || '',
      birth: document.getElementById('prof-birth')?.value || '',
      summary: document.getElementById('prof-summary')?.value || '',
      skills,
      experience: JSON.parse(JSON.stringify(getExperienceList())),
      education: JSON.parse(JSON.stringify(getEducationList()))
    };
  }

  function highlightElement(el) {
    if (!el) return;
    el.classList.add('ring-2', 'ring-emerald-400', 'bg-emerald-50/70', 'transition-all', 'duration-500');
    setTimeout(() => {
      el.classList.remove('ring-2', 'ring-emerald-400', 'bg-emerald-50/70');
    }, 2000);
  }

  // ─────────────────────────────────────────────────────────
  // 3. ACTION APPLICATOR (STRICT SANDBOX)
  // ─────────────────────────────────────────────────────────
  function applyAction(action) {
    if (!action || typeof action !== 'object') return false;
    const type = String(action.type || '').toUpperCase();
    const payload = action.payload || {};

    switch (type) {
      case 'SET_SUMMARY': {
        const text = sanitize(payload.summary || payload.text || '', 3000);
        const el = document.getElementById('prof-summary');
        if (el) {
          el.value = text;
          highlightElement(el);
          return true;
        }
        return false;
      }

      case 'ADD_SKILLS': {
        const newSkills = Array.isArray(payload.skills)
          ? payload.skills.map(s => sanitize(s, 80)).filter(Boolean)
          : [];
        const el = document.getElementById('prof-skills');
        if (!el || !newSkills.length) return false;
        const current = el.value.split(',').map(s => s.trim()).filter(Boolean);
        const currentLower = new Set(current.map(s => s.toLowerCase()));
        for (const s of newSkills) {
          if (!currentLower.has(s.toLowerCase())) {
            current.push(s);
            currentLower.add(s.toLowerCase());
          }
        }
        el.value = current.join(', ');
        highlightElement(el);
        return true;
      }

      case 'REMOVE_SKILL': {
        const target = sanitize(payload.skill || '', 80).toLowerCase();
        const el = document.getElementById('prof-skills');
        if (!el || !target) return false;
        const current = el.value.split(',').map(s => s.trim()).filter(Boolean);
        const filtered = current.filter(s => s.toLowerCase() !== target);
        el.value = filtered.join(', ');
        highlightElement(el);
        return true;
      }

      case 'SET_SKILLS': {
        const skills = Array.isArray(payload.skills)
          ? payload.skills.map(s => sanitize(s, 80)).filter(Boolean)
          : [];
        const el = document.getElementById('prof-skills');
        if (!el) return false;
        el.value = skills.join(', ');
        highlightElement(el);
        return true;
      }

      case 'UPDATE_PERSONAL_INFO': {
        let changed = false;
        const map = {
          fullName: 'prof-fullname',
          targetRole: 'prof-role',
          phone: 'prof-phone',
          email: 'prof-email',
          address: 'prof-address',
          birth: 'prof-birth'
        };
        for (const [key, id] of Object.entries(map)) {
          if (payload[key] !== undefined) {
            const el = document.getElementById(id);
            if (el) {
              el.value = sanitize(payload[key], key === 'address' ? 250 : 150);
              highlightElement(el);
              changed = true;
            }
          }
        }
        return changed;
      }

      case 'ADD_EXPERIENCE': {
        const list = getExperienceList();
        const item = {
          company: sanitize(payload.company || '', 150),
          role: sanitize(payload.role || '', 150),
          time: sanitize(payload.time || '', 100),
          bullets: Array.isArray(payload.bullets)
            ? payload.bullets.map(b => sanitize(b, 1000)).filter(Boolean)
            : []
        };
        list.push(item);
        setExperienceList(list);
        return true;
      }

      case 'UPDATE_EXPERIENCE': {
        const idx = parseInt(payload.index, 10);
        const list = getExperienceList();
        if (isNaN(idx) || idx < 0 || idx >= list.length) return false;
        if (payload.company !== undefined) list[idx].company = sanitize(payload.company, 150);
        if (payload.role !== undefined) list[idx].role = sanitize(payload.role, 150);
        if (payload.time !== undefined) list[idx].time = sanitize(payload.time, 100);
        if (payload.bullets !== undefined) {
          list[idx].bullets = Array.isArray(payload.bullets)
            ? payload.bullets.map(b => sanitize(b, 1000)).filter(Boolean)
            : [];
        }
        setExperienceList(list);
        return true;
      }

      case 'REMOVE_EXPERIENCE': {
        const idx = parseInt(payload.index, 10);
        const list = getExperienceList();
        if (isNaN(idx) || idx < 0 || idx >= list.length) return false;
        list.splice(idx, 1);
        setExperienceList(list);
        return true;
      }

      case 'ADD_EDUCATION': {
        const list = getEducationList();
        const item = {
          school: sanitize(payload.school || '', 150),
          degree: sanitize(payload.degree || '', 150),
          time: sanitize(payload.time || '', 100),
          highlight: sanitize(payload.highlight || '', 500)
        };
        list.push(item);
        setEducationList(list);
        return true;
      }

      case 'UPDATE_EDUCATION': {
        const idx = parseInt(payload.index, 10);
        const list = getEducationList();
        if (isNaN(idx) || idx < 0 || idx >= list.length) return false;
        if (payload.school !== undefined) list[idx].school = sanitize(payload.school, 150);
        if (payload.degree !== undefined) list[idx].degree = sanitize(payload.degree, 150);
        if (payload.time !== undefined) list[idx].time = sanitize(payload.time, 100);
        if (payload.highlight !== undefined) list[idx].highlight = sanitize(payload.highlight, 500);
        setEducationList(list);
        return true;
      }

      case 'REMOVE_EDUCATION': {
        const idx = parseInt(payload.index, 10);
        const list = getEducationList();
        if (isNaN(idx) || idx < 0 || idx >= list.length) return false;
        list.splice(idx, 1);
        setEducationList(list);
        return true;
      }

      case 'REPLACE_PROFILE': {
        if (payload.fullName !== undefined) applyAction({ type: 'UPDATE_PERSONAL_INFO', payload: { fullName: payload.fullName } });
        if (payload.targetRole !== undefined) applyAction({ type: 'UPDATE_PERSONAL_INFO', payload: { targetRole: payload.targetRole } });
        if (payload.phone !== undefined) applyAction({ type: 'UPDATE_PERSONAL_INFO', payload: { phone: payload.phone } });
        if (payload.email !== undefined) applyAction({ type: 'UPDATE_PERSONAL_INFO', payload: { email: payload.email } });
        if (payload.address !== undefined) applyAction({ type: 'UPDATE_PERSONAL_INFO', payload: { address: payload.address } });
        if (payload.summary !== undefined) applyAction({ type: 'SET_SUMMARY', payload: { summary: payload.summary } });
        if (Array.isArray(payload.skills)) applyAction({ type: 'SET_SKILLS', payload: { skills: payload.skills } });
        if (Array.isArray(payload.experience)) {
          setExperienceList(payload.experience.map(e => ({
            company: sanitize(e.company || '', 150),
            role: sanitize(e.role || '', 150),
            time: sanitize(e.time || '', 100),
            bullets: Array.isArray(e.bullets) ? e.bullets.map(b => sanitize(b, 1000)).filter(Boolean) : []
          })));
        }
        if (Array.isArray(payload.education)) {
          setEducationList(payload.education.map(e => ({
            school: sanitize(e.school || '', 150),
            degree: sanitize(e.degree || '', 150),
            time: sanitize(e.time || '', 100),
            highlight: sanitize(e.highlight || '', 500)
          })));
        }
        return true;
      }

      default:
        return false;
    }
  }

  function applyActionsBatch(actions, options = {}) {
    if (!Array.isArray(actions) || actions.length === 0) return 0;
    // Push snapshot before making changes
    undoStack.push(captureSnapshot());
    if (undoStack.length > 20) undoStack.shift();

    let appliedCount = 0;
    for (const action of actions) {
      if (applyAction(action)) appliedCount++;
    }

    if (appliedCount > 0) {
      if (typeof window.syncProfileFormToJSON === 'function') {
        window.syncProfileFormToJSON();
      }
      if (!options.silent) {
        if (typeof window.showToastSuccess === 'function') {
          window.showToastSuccess(`AI Agent đã áp dụng ${appliedCount} thay đổi vào CV!`, 'Cập nhật CV');
        }
      }
      updateUndoButtonState();
    }
    return appliedCount;
  }

  function undoLastAction() {
    if (undoStack.length === 0) {
      if (typeof window.showToastInfo === 'function') {
        window.showToastInfo('Không còn thay đổi nào để hoàn tác.', 'Hoàn tác');
      }
      return;
    }
    const previous = undoStack.pop();
    document.getElementById('prof-fullname').value = previous.fullName || '';
    document.getElementById('prof-role').value = previous.targetRole || '';
    document.getElementById('prof-phone').value = previous.phone || '';
    document.getElementById('prof-email').value = previous.email || '';
    document.getElementById('prof-address').value = previous.address || '';
    document.getElementById('prof-birth').value = previous.birth || '';
    document.getElementById('prof-summary').value = previous.summary || '';
    document.getElementById('prof-skills').value = Array.isArray(previous.skills) ? previous.skills.join(', ') : (previous.skills || '');
    setExperienceList(previous.experience || []);
    setEducationList(previous.education || []);

    if (typeof window.syncProfileFormToJSON === 'function') {
      window.syncProfileFormToJSON();
    }
    if (typeof window.showToastSuccess === 'function') {
      window.showToastSuccess('Đã hoàn tác thay đổi gần nhất của AI Agent!', 'Hoàn tác thành công');
    }
    updateUndoButtonState();
  }

  function updateUndoButtonState() {
    const btnDrawer = document.getElementById('btn-cv-agent-undo');
    if (btnDrawer) btnDrawer.disabled = undoStack.length === 0;
  }

  // ─────────────────────────────────────────────────────────
  // 4. UI DRAWER CONTROLLER
  // ─────────────────────────────────────────────────────────
  function toggleCvAgentDrawer(forceOpen) {
    const drawer = document.getElementById('cv-agent-editor-drawer');
    if (!drawer) return;
    const isCurrentlyOpen = !drawer.classList.contains('hidden');
    const shouldOpen = forceOpen !== undefined ? forceOpen : !isCurrentlyOpen;

    if (shouldOpen) {
      drawer.classList.remove('hidden');
      setTimeout(() => {
        const inp = document.getElementById('cv-agent-input');
        if (inp) inp.focus();
      }, 100);
    } else {
      drawer.classList.add('hidden');
    }
  }

  // Render visual Markdown-safe text
  function formatAgentText(text) {
    if (typeof window.renderMarkdownSafe === 'function') {
      return window.renderMarkdownSafe(text);
    }
    return String(text || '').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br/>');
  }

  // Render an interactive card showing proposed actions
  function renderActionCard(actions, appliedAlready) {
    if (!Array.isArray(actions) || actions.length === 0) return '';
    const actionListHtml = actions.map(act => {
      const typeLabel = act.type.replace(/_/g, ' ');
      return `
        <li class="flex items-start gap-2 text-[11px] text-slate-700">
          <span class="px-1.5 py-0.5 rounded bg-purple-100 text-purple-700 font-mono text-[9px] font-bold shrink-0 uppercase">${typeLabel}</span>
          <span class="leading-snug">${sanitize(act.description || 'Chỉnh sửa trường CV', 200)}</span>
        </li>
      `;
    }).join('');

    const actionsJsonStr = encodeURIComponent(JSON.stringify(actions));

    return `
      <div class="mt-2.5 p-3 bg-white/95 border border-purple-200/90 rounded-xl shadow-xs space-y-2">
        <div class="flex items-center justify-between border-b border-purple-100 pb-1.5">
          <span class="text-[11px] font-bold text-purple-900 flex items-center gap-1.5">
            <i class="fa-solid fa-list-check text-purple-600"></i> ${appliedAlready ? 'Đã áp dụng vào CV:' : 'Đề xuất cập nhật CV:'}
          </span>
          <span class="text-[10px] text-slate-400 font-medium">${actions.length} mục</span>
        </div>
        <ul class="space-y-1.5">${actionListHtml}</ul>
        <div class="pt-1.5 flex items-center gap-2">
          ${appliedAlready ? `
            <span class="text-[10px] font-semibold text-emerald-600 flex items-center gap-1">
              <i class="fa-solid fa-circle-check"></i> Đã đồng bộ trực tiếp vào CV
            </span>
            <button type="button" onclick="window.cvAgentUndo()" class="ml-auto text-[10px] px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium rounded-lg transition flex items-center gap-1">
              <i class="fa-solid fa-rotate-left"></i> Hoàn tác
            </button>
          ` : `
            <button type="button" onclick="window.applyCvAgentActionsFromCard(decodeURIComponent('${actionsJsonStr}'))" class="text-[11px] px-3 py-1.5 bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 text-white font-bold rounded-lg shadow-xs transition flex items-center gap-1.5">
              <i class="fa-solid fa-check"></i> Áp Dụng Thay Đổi Này
            </button>
          `}
        </div>
      </div>
    `;
  }

  // ─────────────────────────────────────────────────────────
  // 5. SEND MESSAGE TO AI AGENT
  // ─────────────────────────────────────────────────────────
  async function sendCvAgentMessage(customText) {
    const inputEl = document.getElementById('cv-agent-input');
    const text = customText || (inputEl ? inputEl.value.trim() : '');
    const sendBtn = document.getElementById('btn-cv-agent-send');
    const container = document.getElementById('cv-agent-messages');

    if (!text || isAgentBusy) return;
    if (inputEl) inputEl.value = '';

    isAgentBusy = true;
    if (sendBtn) sendBtn.disabled = true;

    // 1. Append user bubble
    const userBubble = document.createElement('div');
    userBubble.className = 'flex items-start justify-end gap-2 text-xs';
    userBubble.innerHTML = `
      <div class="bg-gradient-to-r from-purple-600 to-indigo-600 text-white p-3 rounded-2xl rounded-tr-none shadow-xs max-w-[85%] leading-relaxed">
        <div class="text-[10px] text-purple-200 font-bold mb-0.5">Bạn (Yêu cầu AI Agent)</div>
        <div class="whitespace-pre-line">${sanitize(text, 1000)}</div>
      </div>
      <div class="w-7 h-7 rounded-full bg-purple-700 text-white flex items-center justify-center shrink-0 shadow-xs text-xs font-bold">
        <i class="fa-solid fa-user"></i>
      </div>
    `;
    container.appendChild(userBubble);
    container.scrollTop = container.scrollHeight;

    // 2. Typing indicator
    const typingId = 'agent-typing-' + Date.now();
    const typingBubble = document.createElement('div');
    typingBubble.id = typingId;
    typingBubble.className = 'flex items-start gap-2 text-xs';
    typingBubble.innerHTML = `
      <div class="w-7 h-7 rounded-full bg-gradient-to-tr from-purple-600 to-indigo-600 text-white flex items-center justify-center shrink-0 shadow-xs text-xs">
        <i class="fa-solid fa-robot"></i>
      </div>
      <div class="bg-white p-3 rounded-2xl rounded-tl-none border border-purple-200 text-slate-500 italic flex items-center gap-2 shadow-xs">
        <i class="fa-solid fa-circle-notch fa-spin text-purple-600"></i> ConnectCV Agent đang phân tích CV & tạo bản vá...
      </div>
    `;
    container.appendChild(typingBubble);
    container.scrollTop = container.scrollHeight;

    const currentSnapshot = captureSnapshot();
    const targetJob = document.getElementById('cv-jd')?.value || '';

    try {
      const response = await fetch('/api/chatbot/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          history: agentHistory.slice(-6),
          currentProfile: currentSnapshot,
          targetJob: targetJob.slice(0, 3000)
        })
      });

      const resData = await response.json();
      const el = document.getElementById(typingId);
      if (el) el.remove();

      if (resData.success && resData.data) {
        const agentData = resData.data;
        agentHistory.push({ role: 'user', message: text });
        agentHistory.push({ role: 'assistant', message: agentData.reply });

        // Auto apply or let user review
        let applied = false;
        if (autoApply && Array.isArray(agentData.actions) && agentData.actions.length > 0) {
          applyActionsBatch(agentData.actions, { silent: false });
          applied = true;
        }

        const botBubble = document.createElement('div');
        botBubble.className = 'flex items-start gap-2 text-xs';
        botBubble.innerHTML = `
          <div class="w-7 h-7 rounded-full bg-gradient-to-tr from-purple-600 to-indigo-600 text-white flex items-center justify-center shrink-0 shadow-xs text-xs">
            <i class="fa-solid fa-robot"></i>
          </div>
          <div class="bg-white p-3.5 rounded-2xl rounded-tl-none border border-purple-200/90 shadow-sm max-w-[88%] text-slate-800 leading-relaxed space-y-2">
            <div class="font-bold text-purple-700 text-[11px] flex items-center justify-between border-b border-purple-100 pb-1">
              <span class="flex items-center gap-1.5"><i class="fa-solid fa-sparkles text-purple-500"></i> ConnectCV AI Agent</span>
              <span class="text-[9px] font-normal text-purple-500 bg-purple-50 px-1.5 py-0.5 rounded border border-purple-200">Live Editor</span>
            </div>
            ${agentData.thought ? `
              <div class="text-[10px] text-slate-500 bg-slate-50 p-2 rounded-lg border border-slate-200/70 italic flex items-start gap-1.5">
                <i class="fa-solid fa-brain text-purple-500 mt-0.5"></i>
                <span class="leading-relaxed"><b>Phân tích:</b> ${sanitize(agentData.thought, 500)}</span>
              </div>
            ` : ''}
            <div class="text-xs text-slate-800 leading-relaxed">${formatAgentText(agentData.reply)}</div>
            ${renderActionCard(agentData.actions, applied)}
            ${Array.isArray(agentData.suggestedFollowUps) && agentData.suggestedFollowUps.length > 0 ? `
              <div class="pt-2 border-t border-slate-100 space-y-1.5">
                <div class="text-[10px] font-bold text-slate-400 uppercase flex items-center gap-1">
                  <i class="fa-solid fa-compass text-purple-500"></i> Gợi ý tiếp theo:
                </div>
                <div class="flex flex-wrap gap-1.5">
                  ${agentData.suggestedFollowUps.map(fu => `
                    <button type="button" onclick="window.sendCvAgentPrompt('${sanitize(fu, 150).replace(/'/g, "\\'")}')" class="px-2.5 py-1 bg-purple-50 hover:bg-purple-100 text-purple-800 rounded-lg text-[10px] font-medium transition text-left border border-purple-200 flex items-center gap-1">
                      <span>${sanitize(fu, 150)}</span> &rarr;
                    </button>
                  `).join('')}
                </div>
              </div>
            ` : ''}
          </div>
        `;
        container.appendChild(botBubble);
      } else {
        const errBubble = document.createElement('div');
        errBubble.className = 'p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-xs text-center';
        errBubble.innerText = 'Lỗi: ' + (resData.message || 'Không thể nhận phản hồi từ AI Agent.');
        container.appendChild(errBubble);
      }
    } catch (err) {
      const el = document.getElementById(typingId);
      if (el) el.remove();
      const errBubble = document.createElement('div');
      errBubble.className = 'p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-xs text-center';
      errBubble.innerText = 'Mất kết nối hoặc dịch vụ AI Agent đang bận. Vui lòng thử lại sau giây lát.';
      container.appendChild(errBubble);
    } finally {
      isAgentBusy = false;
      if (sendBtn) sendBtn.disabled = false;
      container.scrollTop = container.scrollHeight;
    }
  }

  // ─────────────────────────────────────────────────────────
  // 6. GLOBAL API EXPORT
  // ─────────────────────────────────────────────────────────
  window.getCvCurrentSnapshot = captureSnapshot;
  window.applyCvAgentActionsBatch = applyActionsBatch;
  window.renderCvAgentActionCard = renderActionCard;
  window.toggleCvAgentDrawer = toggleCvAgentDrawer;
  window.sendCvAgentMessage = () => sendCvAgentMessage();
  window.sendCvAgentPrompt = (text) => sendCvAgentMessage(text);
  window.cvAgentUndo = undoLastAction;
  window.applyCvAgentActionsFromCard = function (jsonStr) {
    try {
      const actions = JSON.parse(jsonStr);
      applyActionsBatch(actions, { silent: false });
    } catch (e) {
      console.error('Invalid action card payload', e);
    }
  };
  window.toggleCvAgentAutoApply = function (checkbox) {
    autoApply = !!checkbox.checked;
    if (typeof window.showToastInfo === 'function') {
      window.showToastInfo(autoApply ? 'Đã bật chế độ tự động áp dụng bản vá vào CV' : 'Đã tắt tự động áp dụng. Bạn sẽ duyệt từng bản vá.', 'Cài đặt AI Agent');
    }
  };

  // Keyboard shortcut: Enter to send (without Shift)
  document.addEventListener('DOMContentLoaded', () => {
    const input = document.getElementById('cv-agent-input');
    if (input) {
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          sendCvAgentMessage();
        }
      });
    }
  });
})();
