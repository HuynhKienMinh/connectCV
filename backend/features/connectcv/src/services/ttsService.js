const { MsEdgeTTS, OUTPUT_FORMAT } = require('msedge-tts');
const https = require('https');

// Cache trong bộ nhớ để tái sử dụng audio nếu văn bản trùng nhau
const audioCache = new Map();
const MAX_CACHE_ENTRIES = 200;
const EDGE_TTS_TIMEOUT_MS = 3500;
const GOOGLE_TTS_TIMEOUT_MS = 3500;
const EDGE_COOLDOWN_MS = 300000;
let edgeCooldownUntil = 0;

/**
 * Làm sạch văn bản trước khi đọc (bỏ ký tự markdown, emoji, dấu ngoặc kỹ thuật)
 */
function cleanTextForSpeech(text) {
  if (!text) return '';
  return text
    .replace(/[*_~`#>]/g, '') // Xóa ký tự markdown
    .replace(/\[(?:S|T|A|R)\]/g, ' ') // Remove only standalone STAR labels
    .replace(/[\[\]()]/g, '') // Keep spoken conditions and negations inside brackets
    .replace(/https?:\/\/\S+/g, '') // Xóa URL
    .replace(/[\u{1F600}-\u{1F64F}\u{1F300}-\u{1F5FF}\u{1F680}-\u{1F6FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/gu, '') // Xóa emoji
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Helper lấy một đoạn audio MP3 tiếng Việt từ Google Translate TTS
 */
function getGoogleTTSChunk(text) {
  return new Promise((resolve, reject) => {
    const url = 'https://translate.google.com/translate_tts?ie=UTF-8&q=' + encodeURIComponent(text) + '&tl=vi&client=tw-ob';
    const req = https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' } }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error('Google TTS status: ' + res.statusCode));
      }
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(GOOGLE_TTS_TIMEOUT_MS, () => {
      req.destroy();
      reject(new Error('Google TTS timeout'));
    });
  });
}

/**
 * Fallback tạo Audio Buffer MP3 tiếng Việt qua Google TTS (chia câu nếu văn bản dài)
 */
async function generateGoogleTTSFallback(text) {
  const sentences = text.match(/[^.!?]+[.!?]+|\S+/g) || [text];
  const parts = [];
  let current = '';
  for (const s of sentences) {
    if ((current + ' ' + s).length > 160) {
      if (current) parts.push(current.trim());
      current = s;
    } else {
      current = current ? current + ' ' + s : s;
    }
  }
  if (current) parts.push(current.trim());

  const audioBuffers = await Promise.all(parts.map(p => getGoogleTTSChunk(p)));
  return Buffer.concat(audioBuffers);
}

/**
 * Gọi Microsoft Edge TTS stream với timeout chặt để không bao giờ treo phản hồi
 */
function fetchEdgeTTS(cleaned, voiceName, timeoutMs = EDGE_TTS_TIMEOUT_MS) {
  return new Promise(async (resolve, reject) => {
    let settled = false;
    let streamRef = null;
    const chunks = [];

    const finish = (err, buffer) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (streamRef) {
        try { streamRef.destroy(); } catch (e) {}
      }
      if (err) return reject(err);
      resolve(buffer);
    };

    const timer = setTimeout(() => {
      const partial = chunks.length > 0 ? Buffer.concat(chunks) : null;
      if (partial && partial.length > 1000) {
        return finish(null, partial);
      }
      finish(new Error('Edge TTS timeout'));
    }, timeoutMs);

    try {
      const tts = new MsEdgeTTS();
      await tts.setMetadata(voiceName, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);
      if (settled) return;
      const { audioStream } = tts.toStream(cleaned);
      streamRef = audioStream;

      audioStream.on('data', (chunk) => {
        if (!settled) chunks.push(chunk);
      });

      audioStream.on('end', () => {
        finish(null, Buffer.concat(chunks));
      });

      audioStream.on('error', (err) => {
        const partial = chunks.length > 0 ? Buffer.concat(chunks) : null;
        if (partial && partial.length > 1000) {
          return finish(null, partial);
        }
        finish(err);
      });
    } catch (err) {
      finish(err);
    }
  });
}

/**
 * Chuyển văn bản thành Audio Buffer MP3 chất lượng cao bằng Microsoft Edge Neural Voice
 * Có timeout chống treo, circuit breaker khi Edge lỗi và fallback Google Vietnamese TTS nhanh
 * @param {string} text - Văn bản cần đọc
 * @param {string} voiceName - Tên giọng đọc ('vi-VN-NamMinhNeural' hoặc 'vi-VN-HoaiMyNeural')
 * @returns {Promise<Buffer>} Audio MP3 buffer
 */
async function generateSpeechMP3(text, voiceName = 'vi-VN-NamMinhNeural') {
  const cleaned = cleanTextForSpeech(text);
  if (!cleaned) {
    throw new Error('Văn bản rỗng sau khi làm sạch');
  }

  const cacheKey = `${voiceName}:${cleaned}`;
  if (audioCache.has(cacheKey)) {
    return audioCache.get(cacheKey);
  }

  let buffer = null;

  // Thử Microsoft Edge Neural Voice 1 lần có timeout chặt; nếu đang cooldown thì chuyển thẳng Google TTS
  if (Date.now() >= edgeCooldownUntil) {
    try {
      buffer = await fetchEdgeTTS(cleaned, voiceName);
      if (!buffer || buffer.length < 1000) {
        edgeCooldownUntil = Date.now() + EDGE_COOLDOWN_MS;
        buffer = null;
      }
    } catch (err) {
      edgeCooldownUntil = Date.now() + EDGE_COOLDOWN_MS;
      console.warn('[TTS] Edge TTS unavailable/timeout, switching to Google TTS fallback');
    }
  }

  if (!buffer || buffer.length < 1000) {
    try {
      buffer = await generateGoogleTTSFallback(cleaned);
    } catch (gErr) {
      console.error('[TTS] fallback_unavailable');
      throw new Error('Không thể tạo âm thanh giọng đọc từ tất cả nguồn TTS.');
    }
  }

  if (buffer && buffer.length > 0) {
    if (audioCache.size >= MAX_CACHE_ENTRIES) {
      const firstKey = audioCache.keys().next().value;
      audioCache.delete(firstKey);
    }
    audioCache.set(cacheKey, buffer);
    return buffer;
  }

  throw new Error('Không thể tạo file âm thanh');
}

module.exports = {
  generateSpeechMP3,
  cleanTextForSpeech,
  fetchEdgeTTS
};
