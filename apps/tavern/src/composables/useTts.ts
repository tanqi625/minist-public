/**
 * useTts — 浏览器原生语音朗读(speechSynthesis),无后端、无密钥。
 *
 * 状态为模块级单例:朗读按钮在 ChatView 的气泡上,切会话时要能从别处停,
 * 与 useStreaming / useChatScroll 同一套路。
 *
 * 安卓侧的坑(逐条都踩过/规避):
 *  - getVoices() 异步加载,首次同步调用常为空数组 → 必须等 voiceschanged。
 *  - 空闲时调 cancel() 会触发异步清队,紧跟着的 speak() 被吞掉(表现为按钮一闪、无声)
 *    → 只在真的在念时才 cancel,且 cancel 后让出一拍再排队。
 *  - 一次性塞入多条 utterance 在安卓上容易丢 → 改成念完一句再排下一句。
 *  - Chrome 念到十几秒会自己 pause → 定时 resume 兜住。
 *  - 换了系统 TTS 引擎后,voice 对象可能来自旧引擎 → 指定音色失败时不指定音色重试一次。
 */
import { ref, computed } from 'vue';

const synth: SpeechSynthesis | null =
  typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;

/** 本机是否有 TTS 能力(部分 WebView 内核没有)。 */
const supported = synth !== null;
const voices = ref<SpeechSynthesisVoice[]>([]);
/** 当前正在朗读的消息标识,空串表示没在念。 */
const speakingKey = ref('');
/** 失败的消息标识 + 原因(含错误码与当时用的音色),用于在气泡下显示。 */
const errorKey = ref('');
const errorText = ref('');

function refreshVoices(): void {
  if (!synth) return;
  const list = synth.getVoices();
  if (list.length) voices.value = list;
}
if (synth) {
  refreshVoices();
  synth.addEventListener('voiceschanged', refreshVoices);
}

function isChinese(v: SpeechSynthesisVoice): boolean {
  return /^zh\b|^zh[-_]/i.test(v.lang) || /chinese|中文|普通话/i.test(v.name);
}

/** 默认音色:晓晓(桌面 Edge 的在线神经音);取不到再退回其它中文音/系统默认。 */
const voice = computed<SpeechSynthesisVoice | null>(() => {
  const zh = voices.value.filter(isChinese);
  const named = (re: RegExp): SpeechSynthesisVoice | undefined => zh.find((v) => re.test(v.name));
  return (
    named(/xiaoxiao online/i) ??
    named(/xiaoxiao|晓晓/i) ??
    named(/natural|neural|online/i) ??
    named(/yunxi|yunyang|yunjian|huihui|yaoyao|kangkang/i) ??
    zh.find((v) => !v.localService) ??
    zh[0] ??
    null
  );
});

const voiceLabel = computed(() => {
  if (!supported) return '本机不支持语音合成';
  const list = `${voices.value.length} 个音色`;
  return voice.value ? `${voice.value.name} · ${voice.value.lang}(${list})` : `未找到中文音(${list})`;
});

/** 朗读前的文本清洗:去掉代码块/HTML/Markdown 记号,只留可念的散文。 */
function plainText(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/<[^>]*>/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/&nbsp;/g, ' ')
    .replace(/[*_~#>|[\]()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 按中英文句末标点切句,再合并成 ≤180 字的块(块太碎会一顿一顿)。 */
function chunks(text: string): string[] {
  const sentences = text.split(/(?<=[。!?;!?;\n])/u).filter((s) => s.trim());
  const out: string[] = [];
  let buf = '';
  for (const s of sentences) {
    if (buf && (buf + s).length > 180) {
      out.push(buf);
      buf = s;
    } else {
      buf += s;
    }
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}

// 每次 speak/stop 自增,排队中的回调靠它判断自己是否已过期
let token = 0;
let watchdog: number | undefined;

function clearWatchdog(): void {
  if (watchdog !== undefined) {
    clearInterval(watchdog);
    watchdog = undefined;
  }
}

/** 停在念的那条:返回是否真的打断了播放(决定要不要让出一拍再重播)。 */
function stop(): boolean {
  token += 1;
  speakingKey.value = '';
  clearWatchdog();
  const busy = !!synth && (synth.speaking || synth.pending);
  if (busy) synth!.cancel();
  return busy;
}

/** Chrome 长句念到一半会静默 pause,定时 resume 把它救回来。 */
function startWatchdog(my: number): void {
  clearWatchdog();
  watchdog = window.setInterval(() => {
    if (!synth || my !== token) {
      clearWatchdog();
      return;
    }
    if (synth.speaking && !synth.pending) synth.resume();
    else if (!synth.speaking && !synth.pending) clearWatchdog();
  }, 8000);
}

function fail(key: string, code: string, v: SpeechSynthesisVoice | null): void {
  errorKey.value = key;
  errorText.value = `${code} · 音色 ${v ? `${v.name}/${v.lang}` : '系统默认'} · 共 ${voices.value.length} 音`;
  speakingKey.value = '';
  clearWatchdog();
}

/** 逐块播放;withoutVoice=true 表示不指定音色(指定音色失败后的兜底重试)。 */
function play(key: string, my: number, parts: string[], i: number, withoutVoice: boolean): void {
  if (!synth || my !== token) return;
  if (i >= parts.length) {
    speakingKey.value = '';
    clearWatchdog();
    return;
  }
  const v = withoutVoice ? null : voice.value;
  const u = new SpeechSynthesisUtterance(parts[i]);
  if (v) u.voice = v;
  u.lang = v?.lang ?? 'zh-CN';
  u.rate = 1;
  u.pitch = 1;
  u.onend = () => {
    if (my === token) play(key, my, parts, i + 1, withoutVoice);
  };
  u.onerror = (e) => {
    if (my !== token) return;
    const code = e.error;
    // 主动停止/被打断不算错误
    if (code === 'interrupted' || code === 'canceled') {
      speakingKey.value = '';
      clearWatchdog();
      return;
    }
    // 音色对象可能属于已切换掉的旧引擎,不指定音色再试一次
    if (!withoutVoice && v) {
      play(key, my, parts, i, true);
      return;
    }
    fail(key, code, v);
  };
  startWatchdog(my);
  synth.speak(u);
}

/** 朗读一条消息;再点同一条则停止。 */
function speak(key: string, raw: string): void {
  if (!synth) return;
  refreshVoices(); // 音库可能还没加载完,点朗读时再兜一次
  if (speakingKey.value === key) {
    stop();
    return;
  }
  const parts = chunks(plainText(raw));
  const wasBusy = stop();
  if (!parts.length) return;
  errorKey.value = '';
  errorText.value = '';
  speakingKey.value = key;
  const my = token;
  // cancel() 后立刻 speak 在安卓 Chrome 上会被吞,让出一拍
  window.setTimeout(() => play(key, my, parts, 0, false), wasBusy ? 200 : 0);
}

export function useTts() {
  return { supported, speakingKey, errorKey, errorText, voiceLabel, speak, stop };
}
