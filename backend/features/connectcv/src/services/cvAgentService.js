'use strict';

const Joi = require('joi');
const { callGeminiJSON } = require('./geminiService');

// ─────────────────────────────────────────────────────────
// SECURITY BOUNDARY & SANITIZATION
// Ensures AI Agent ONLY modifies whitelisted CV data fields.
// Absolutely NO arbitrary DOM access, code execution, or system tampering.
// ─────────────────────────────────────────────────────────

function sanitizeText(val, maxLen = 2000) {
  if (val === null || val === undefined) return '';
  const str = String(val);
  // Strip all HTML/XML tags and dangerous schemes
  return str
    .replace(/<[^>]*>?/gm, '')
    .replace(/javascript:/gi, '')
    .replace(/vbscript:/gi, '')
    .replace(/data:\s*text\/html/gi, '')
    .trim()
    .slice(0, maxLen);
}

function sanitizeArray(arr, maxItems = 50, itemMaxLen = 300) {
  if (!Array.isArray(arr)) return [];
  return arr
    .filter(item => typeof item === 'string' || typeof item === 'number')
    .map(item => sanitizeText(item, itemMaxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

// Joi schema for validating user input to the CV AI Agent
const agentInputSchema = Joi.object({
  message: Joi.string().trim().min(1).max(2000).required(),
  history: Joi.array().max(10).items(
    Joi.object({
      role: Joi.string().valid('user', 'assistant').required(),
      message: Joi.string().max(3000).required()
    })
  ).default([]),
  currentProfile: Joi.object({
    fullName: Joi.string().allow('').max(150).default(''),
    targetRole: Joi.string().allow('').max(200).default(''),
    phone: Joi.string().allow('').max(60).default(''),
    email: Joi.string().allow('').max(150).default(''),
    address: Joi.string().allow('').max(250).default(''),
    birth: Joi.string().allow('').max(50).default(''),
    summary: Joi.string().allow('').max(3000).default(''),
    skills: Joi.array().items(Joi.string().max(100)).max(100).default([]),
    experience: Joi.array().items(
      Joi.object({
        company: Joi.string().allow('').max(200),
        role: Joi.string().allow('').max(200),
        time: Joi.string().allow('').max(100),
        bullets: Joi.array().items(Joi.string().max(1000)).max(30).default([])
      })
    ).max(25).default([]),
    education: Joi.array().items(
      Joi.object({
        school: Joi.string().allow('').max(200),
        degree: Joi.string().allow('').max(200),
        time: Joi.string().allow('').max(100),
        highlight: Joi.string().allow('').max(1000)
      })
    ).max(15).default([]),
    projects: Joi.array().items(Joi.any()).max(20).optional(),
    certifications: Joi.array().items(Joi.any()).max(20).optional()
  }).default({}),
  targetJob: Joi.string().allow('').max(3000).default('')
});

function validateAgentInput(body) {
  return agentInputSchema.validate(body, { abortEarly: false, stripUnknown: true, convert: true });
}

// ─────────────────────────────────────────────────────────
// SAFE ACTION VALIDATOR & APPLIER
// Parses raw actions from AI and guarantees strict bounds.
// ─────────────────────────────────────────────────────────

const ALLOWED_ACTION_TYPES = new Set([
  'SET_SUMMARY',
  'ADD_SKILLS',
  'REMOVE_SKILL',
  'SET_SKILLS',
  'UPDATE_PERSONAL_INFO',
  'ADD_EXPERIENCE',
  'UPDATE_EXPERIENCE',
  'REMOVE_EXPERIENCE',
  'ADD_EDUCATION',
  'UPDATE_EDUCATION',
  'REMOVE_EDUCATION',
  'REPLACE_PROFILE'
]);

function sanitizeAndValidateAction(action) {
  if (!action || typeof action !== 'object') return null;
  const type = String(action.type || '').trim().toUpperCase();
  if (!ALLOWED_ACTION_TYPES.has(type)) return null;

  const desc = sanitizeText(action.description || '', 200) || type;
  const payload = action.payload || {};

  switch (type) {
    case 'SET_SUMMARY': {
      const summary = sanitizeText(payload.summary || payload.text || '', 3000);
      if (!summary) return null;
      return { type, description: desc, payload: { summary } };
    }

    case 'ADD_SKILLS': {
      let rawSkills = payload.skills || payload.skill;
      if (typeof rawSkills === 'string') rawSkills = rawSkills.split(/[,;\n]+/).map(s => s.trim()).filter(Boolean);
      const skills = sanitizeArray(rawSkills, 50, 80);
      if (!skills.length) return null;
      return { type, description: desc, payload: { skills } };
    }

    case 'REMOVE_SKILL': {
      const skill = sanitizeText(payload.skill || '', 80);
      if (!skill) return null;
      return { type, description: desc, payload: { skill } };
    }

    case 'SET_SKILLS': {
      let rawSkills = payload.skills;
      if (typeof rawSkills === 'string') rawSkills = rawSkills.split(/[,;\n]+/).map(s => s.trim()).filter(Boolean);
      const skills = sanitizeArray(rawSkills, 80, 80);
      return { type, description: desc, payload: { skills } };
    }

    case 'UPDATE_PERSONAL_INFO': {
      const sanitized = {};
      const allowedKeys = ['fullName', 'targetRole', 'phone', 'email', 'address', 'birth'];
      for (const k of allowedKeys) {
        if (payload[k] !== undefined) {
          sanitized[k] = sanitizeText(payload[k], k === 'address' ? 250 : 150);
        }
      }
      if (Object.keys(sanitized).length === 0) return null;
      return { type, description: desc, payload: sanitized };
    }

    case 'ADD_EXPERIENCE': {
      const exp = {
        company: sanitizeText(payload.company || '', 150),
        role: sanitizeText(payload.role || '', 150),
        time: sanitizeText(payload.time || '', 100),
        bullets: sanitizeArray(payload.bullets || (payload.description ? [payload.description] : []), 20, 1000)
      };
      if (!exp.company && !exp.role && !exp.bullets.length) return null;
      return { type, description: desc, payload: exp };
    }

    case 'UPDATE_EXPERIENCE': {
      const index = parseInt(payload.index, 10);
      if (isNaN(index) || index < 0) return null;
      const sanitized = { index };
      if (payload.company !== undefined) sanitized.company = sanitizeText(payload.company, 150);
      if (payload.role !== undefined) sanitized.role = sanitizeText(payload.role, 150);
      if (payload.time !== undefined) sanitized.time = sanitizeText(payload.time, 100);
      if (payload.bullets !== undefined) sanitized.bullets = sanitizeArray(payload.bullets, 20, 1000);
      return { type, description: desc, payload: sanitized };
    }

    case 'REMOVE_EXPERIENCE': {
      const index = parseInt(payload.index, 10);
      if (isNaN(index) || index < 0) return null;
      return { type, description: desc, payload: { index } };
    }

    case 'ADD_EDUCATION': {
      const edu = {
        school: sanitizeText(payload.school || '', 150),
        degree: sanitizeText(payload.degree || '', 150),
        time: sanitizeText(payload.time || '', 100),
        highlight: sanitizeText(payload.highlight || '', 500)
      };
      if (!edu.school && !edu.degree) return null;
      return { type, description: desc, payload: edu };
    }

    case 'UPDATE_EDUCATION': {
      const index = parseInt(payload.index, 10);
      if (isNaN(index) || index < 0) return null;
      const sanitized = { index };
      if (payload.school !== undefined) sanitized.school = sanitizeText(payload.school, 150);
      if (payload.degree !== undefined) sanitized.degree = sanitizeText(payload.degree, 150);
      if (payload.time !== undefined) sanitized.time = sanitizeText(payload.time, 100);
      if (payload.highlight !== undefined) sanitized.highlight = sanitizeText(payload.highlight, 500);
      return { type, description: desc, payload: sanitized };
    }

    case 'REMOVE_EDUCATION': {
      const index = parseInt(payload.index, 10);
      if (isNaN(index) || index < 0) return null;
      return { type, description: desc, payload: { index } };
    }

    case 'REPLACE_PROFILE': {
      const sanitized = {};
      const scalarKeys = ['fullName', 'targetRole', 'phone', 'email', 'address', 'birth', 'summary'];
      for (const k of scalarKeys) {
        if (payload[k] !== undefined) sanitized[k] = sanitizeText(payload[k], k === 'summary' ? 3000 : 200);
      }
      if (Array.isArray(payload.skills)) sanitized.skills = sanitizeArray(payload.skills, 80, 80);
      if (Array.isArray(payload.experience)) {
        sanitized.experience = payload.experience.slice(0, 15).map(e => ({
          company: sanitizeText(e.company || '', 150),
          role: sanitizeText(e.role || '', 150),
          time: sanitizeText(e.time || '', 100),
          bullets: sanitizeArray(e.bullets || [], 15, 1000)
        }));
      }
      if (Array.isArray(payload.education)) {
        sanitized.education = payload.education.slice(0, 10).map(e => ({
          school: sanitizeText(e.school || '', 150),
          degree: sanitizeText(e.degree || '', 150),
          time: sanitizeText(e.time || '', 100),
          highlight: sanitizeText(e.highlight || '', 500)
        }));
      }
      if (Object.keys(sanitized).length === 0) return null;
      return { type, description: desc, payload: sanitized };
    }

    default:
      return null;
  }
}

// ─────────────────────────────────────────────────────────
// DETERMINISTIC FAST-PATH AGENT (Works offline / instant)
// Handles direct user intents without waiting for LLM
// ─────────────────────────────────────────────────────────

function tryDeterministicAgent(message, currentProfile) {
  const text = message.trim().toLowerCase();
  
  // 1. Thêm kỹ năng: "thêm skill react, nodejs", "bổ sung kỹ năng docker, kubernetes"
  const addSkillMatch = message.match(/(?:thêm|bổ sung|add)\s+(?:kỹ năng|skill|skills)[:\s]+([^\r\n]+)/i);
  if (addSkillMatch) {
    let rawStr = addSkillMatch[1].replace(/[?!.]+$/, '').trim();
    const raw = rawStr.split(/[,;\n]+|\s+và\s+/i).map(s => s.trim()).filter(s => s.length > 0);
    if (raw.length > 0) {
      const skills = sanitizeArray(raw, 20, 50);
      return {
        thought: 'Người dùng yêu cầu thêm kỹ năng mới vào CV.',
        reply: `Tôi đã đề xuất thêm ${skills.length} kỹ năng mới vào CV của bạn: **${skills.join(', ')}**. Bạn có thể kiểm tra và áp dụng vào CV.`,
        actions: [
          {
            type: 'ADD_SKILLS',
            description: `Thêm kỹ năng: ${skills.join(', ')}`,
            payload: { skills }
          }
        ],
        suggestedFollowUps: [
          'Viết lại phần tóm tắt để làm nổi bật các kỹ năng này',
          'Bổ sung dự án thực tế ứng dụng các kỹ năng trên',
          'Đánh giá độ khớp CV với JD mục tiêu'
        ]
      };
    }
  }

  // 2. Cập nhật thông tin liên hệ: "đổi tên thành Nguyễn Văn A", "sửa số điện thoại thành 0901234567"
  const changeNameMatch = message.match(/(?:đổi|sửa|cập nhật|thay)\s+(?:tên|họ tên|họ và tên|name)(?:\s+thành|\s+sang|[:\s]+)\s*([^,.\n]+)/i);
  if (changeNameMatch) {
    let name = changeNameMatch[1].trim().replace(/^(?:thành|sang)\s+/i, '');
    name = sanitizeText(name, 100);
    if (name) {
      return {
        thought: 'Người dùng yêu cầu cập nhật họ và tên.',
        reply: `Tôi đã cập nhật họ tên của bạn thành: **${name}**.`,
        actions: [
          {
            type: 'UPDATE_PERSONAL_INFO',
            description: `Cập nhật họ tên thành "${name}"`,
            payload: { fullName: name }
          }
        ],
        suggestedFollowUps: ['Cập nhật vị trí ứng tuyển mục tiêu', 'Kiểm tra lại email và số điện thoại']
      };
    }
  }

  const changePhoneMatch = message.match(/(?:đổi|sửa|cập nhật|thay)\s+(?:số điện thoại|sđt|phone)(?:\s+thành|\s+sang|[:\s]+)\s*([0-9+\s.-]{8,20})/i);
  if (changePhoneMatch) {
    let phone = changePhoneMatch[1].trim().replace(/^(?:thành|sang)\s+/i, '');
    phone = sanitizeText(phone, 30);
    return {
      thought: 'Người dùng yêu cầu cập nhật số điện thoại.',
      reply: `Tôi đã cập nhật số điện thoại liên hệ thành: **${phone}**.`,
      actions: [
        {
          type: 'UPDATE_PERSONAL_INFO',
          description: `Cập nhật số điện thoại thành "${phone}"`,
          payload: { phone }
        }
      ],
      suggestedFollowUps: ['Cập nhật địa chỉ liên hệ', 'Kiểm tra lại toàn bộ thông tin cá nhân']
    };
  }

  const changeEmailMatch = message.match(/(?:đổi|sửa|cập nhật|thay)\s+(?:email|thư điện tử)(?:\s+thành|\s+sang|[:\s]+)\s*([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/i);
  if (changeEmailMatch) {
    let email = changeEmailMatch[1].trim().replace(/^(?:thành|sang)\s+/i, '');
    email = sanitizeText(email, 100);
    return {
      thought: 'Người dùng yêu cầu cập nhật email.',
      reply: `Tôi đã cập nhật địa chỉ email thành: **${email}**.`,
      actions: [
        {
          type: 'UPDATE_PERSONAL_INFO',
          description: `Cập nhật email thành "${email}"`,
          payload: { email }
        }
      ],
      suggestedFollowUps: ['Kiểm tra lại thông tin liên hệ trên CV']
    };
  }

  // 3. Xóa kỹ năng: "xóa skill php", "bỏ kỹ năng jquery"
  const removeSkillMatch = message.match(/(?:xóa|bỏ|remove)\s+(?:kỹ năng|skill)[:\s]+([^.?!,]+)/i);
  if (removeSkillMatch) {
    const skill = sanitizeText(removeSkillMatch[1], 80);
    if (skill) {
      return {
        thought: `Người dùng yêu cầu xóa kỹ năng ${skill}.`,
        reply: `Tôi đã loại bỏ kỹ năng **${skill}** khỏi danh sách kỹ năng trên CV của bạn.`,
        actions: [
          {
            type: 'REMOVE_SKILL',
            description: `Xóa kỹ năng "${skill}"`,
            payload: { skill }
          }
        ],
        suggestedFollowUps: ['Thêm các kỹ năng mới thay thế', 'Cập nhật lại phần tóm tắt bản thân']
      };
    }
  }

  return null;
}

// ─────────────────────────────────────────────────────────
// PROMPT BUILDER FOR GEMINI AI AGENT
// ─────────────────────────────────────────────────────────

function buildAgentPrompt(input) {
  const { message, history, currentProfile, targetJob } = input;

  return `Bạn là "ConnectCV AI Agent" — trợ lý AI thông minh chuyên nghiệp điều khiển và chỉnh sửa trực tiếp CV của ứng viên theo thời gian thực (tương tự trải nghiệm AI Agent của OpenCode / Antigravity / Cursor).

NHIỆM VỤ CỦA BẠN:
1. Đọc hiểu sâu yêu cầu người dùng, phân tích dữ liệu CV hiện tại và mục tiêu nghề nghiệp.
2. Trả lời tư vấn chuyên sâu, thân thiện, súc tích bằng tiếng Việt (hoặc ngôn ngữ của người dùng).
3. TỰ ĐỘNG SINH CÁC HÀNH ĐỘNG CỤ THỂ (actions) để điều chỉnh trực tiếp các trường trong CV.

NGUYÊN TẮC AN TOÀN & GIỚI HẠN BẮT BUỘC (SECURITY SANDBOX):
- BẠN CHỈ ĐƯỢC PHÉP CHỈNH SỬA DỮ LIỆU CV CỦA NGƯỜI DÙNG: fullName, targetRole, phone, email, address, birth, summary, skills, experience, education.
- TUYỆT ĐỐI KHÔNG can thiệp, không sinh mã HTML độc hại, không chèn thẻ <script>, không gọi API hệ thống, không sửa đổi cấu hình web, không truy cập tài khoản khác.
- Dữ liệu trả về PHẢI là văn bản thuần túy (plain text), không chèn mã thực thi.
- Không bịa đặt bằng cấp hoặc thông tin giả tạo vô căn cứ; khi tối ưu hóa hãy nâng cao cách diễn đạt dựa trên thế mạnh thực tế của ứng viên (áp dụng công thức STAR, Action Verbs, số liệu hóa kết quả).

DANH SÁCH ACTION TYPES ĐƯỢC HỖ TRỢ:
- "SET_SUMMARY": payload: { "summary": "Nội dung tóm tắt mới" }
- "ADD_SKILLS": payload: { "skills": ["Skill1", "Skill2"] }
- "REMOVE_SKILL": payload: { "skill": "Tên skill cần xóa" }
- "SET_SKILLS": payload: { "skills": ["Toàn bộ danh sách kỹ năng mới"] }
- "UPDATE_PERSONAL_INFO": payload: { "fullName"?: "...", "targetRole"?: "...", "phone"?: "...", "email"?: "...", "address"?: "...", "birth"?: "..." }
- "ADD_EXPERIENCE": payload: { "company": "...", "role": "...", "time": "...", "bullets": ["Thành tích 1", "Thành tích 2"] }
- "UPDATE_EXPERIENCE": payload: { "index": 0, "company"?: "...", "role"?: "...", "time"?: "...", "bullets"?: [...] }
- "REMOVE_EXPERIENCE": payload: { "index": 0 }
- "ADD_EDUCATION": payload: { "school": "...", "degree": "...", "time": "...", "highlight"?: "..." }
- "UPDATE_EDUCATION": payload: { "index": 0, "school"?: "...", "degree"?: "...", "time"?: "...", "highlight"?: "..." }
- "REMOVE_EDUCATION": payload: { "index": 0 }
- "REPLACE_PROFILE": payload: { "fullName"?: "...", "summary"?: "...", "skills"?: [...], ... }

DỮ LIỆU CV HIỆN TẠI CỦA ỨNG VIÊN:
${JSON.stringify(currentProfile, null, 2)}

${targetJob ? `JD / VỊ TRÍ ỨNG TUYỂN MỤC TIÊU:\n${targetJob}\n` : ''}
LỊCH SỬ HỘI THOẠI TRƯỚC ĐÓ:
${JSON.stringify(history)}

YÊU CẦU MỚI TỪ NGƯỜI DÙNG:
"${message}"

QUY ĐỊNH ĐỊNH DẠNG TRẢ VỀ:
Trả về DUY NHẤT một đối tượng JSON hợp lệ (không kèm markdown ngoài JSON):
{
  "thought": "Ngắn gọn suy nghĩ/phân tích bước xử lý của AI Agent",
  "reply": "Lời giải thích lịch sự, chi tiết cho người dùng về những phần đã được điều chỉnh hoặc tư vấn chuyên môn",
  "actions": [
    {
      "type": "TÊN_ACTION",
      "description": "Mô tả ngắn gọn về hành động này (VD: Cập nhật tóm tắt chuyên môn theo chuẩn ATS)",
      "payload": { ... }
    }
  ],
  "suggestedFollowUps": [
    "Gợi ý câu hỏi hoặc bước điều chỉnh tiếp theo 1",
    "Gợi ý câu hỏi hoặc bước điều chỉnh tiếp theo 2"
  ]
}`;
}

// ─────────────────────────────────────────────────────────
// MAIN AGENT EXECUTION FUNCTION
// ─────────────────────────────────────────────────────────

async function processCvAgentRequest(body) {
  const validation = validateAgentInput(body);
  if (validation.error) {
    const detail = validation.error.details[0]?.message || 'Dữ liệu yêu cầu AI Agent không hợp lệ.';
    return {
      success: false,
      code: 'AGENT_INPUT_INVALID',
      message: detail
    };
  }

  const input = validation.value;

  // 1. Check deterministic fast-path first (for instant responses & offline resilience)
  const localResult = tryDeterministicAgent(input.message, input.currentProfile);
  if (localResult && (!input.history || input.history.length === 0)) {
    return {
      success: true,
      data: {
        thought: localResult.thought,
        reply: localResult.reply,
        actions: localResult.actions.map(sanitizeAndValidateAction).filter(Boolean),
        suggestedFollowUps: localResult.suggestedFollowUps || []
      }
    };
  }

  // 2. Call Gemini for intelligent reasoning and multi-field editing
  try {
    const prompt = buildAgentPrompt(input);
    const aiOutput = await callGeminiJSON(prompt);

    if (!aiOutput || typeof aiOutput !== 'object') {
      throw new Error('AI output is not a valid object');
    }

    const reply = sanitizeText(aiOutput.reply || 'Đã xử lý yêu cầu chỉnh sửa CV của bạn.', 4000);
    const thought = sanitizeText(aiOutput.thought || '', 1000);
    const rawActions = Array.isArray(aiOutput.actions) ? aiOutput.actions : [];
    const validActions = rawActions
      .map(sanitizeAndValidateAction)
      .filter(Boolean);

    const followUps = sanitizeArray(
      Array.isArray(aiOutput.suggestedFollowUps) ? aiOutput.suggestedFollowUps : [],
      4,
      150
    );

    return {
      success: true,
      data: {
        thought,
        reply,
        actions: validActions,
        suggestedFollowUps: followUps
      }
    };
  } catch (error) {
    // If LLM call fails, check if local deterministic handler can rescue the turn
    if (localResult) {
      return {
        success: true,
        data: {
          thought: localResult.thought,
          reply: localResult.reply,
          actions: localResult.actions.map(sanitizeAndValidateAction).filter(Boolean),
          suggestedFollowUps: localResult.suggestedFollowUps || []
        }
      };
    }

    console.error('[CV AI Agent] Execution fallback:', error.message || error);
    return {
      success: false,
      code: 'AGENT_PROVIDER_BUSY',
      message: 'AI Agent hiện đang bận hoặc quá tải kết nối. Bạn có thể thử lại các câu lệnh trực tiếp như: "Thêm skill React, Node.js", "Đổi tên thành...", "Sửa sđt thành..."'
    };
  }
}

module.exports = {
  sanitizeText,
  sanitizeArray,
  validateAgentInput,
  sanitizeAndValidateAction,
  tryDeterministicAgent,
  buildAgentPrompt,
  processCvAgentRequest
};
