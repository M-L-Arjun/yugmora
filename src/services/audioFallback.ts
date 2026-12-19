import type { LanguageCode } from '../types/axiom';
import { getLanguageOption } from '../data/languages';

let currentAudio: HTMLAudioElement | null = null;

export function stopFallbackSpeech(): void {
  if (currentAudio) {
    try {
      currentAudio.pause();
      currentAudio.src = '';
    } catch {
      // ignore
    }
    currentAudio = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}

export async function speakFallback(
  text: string,
  languageCode: LanguageCode
): Promise<{ used: 'gemini_tts' | 'browser_tts' | 'none'; note?: string }> {
  stopFallbackSpeech();
  const langOpt = getLanguageOption(languageCode);

  // Try server-side Gemini TTS first for authentic Indian regional voice synthesis
  try {
    const res = await fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: text.slice(0, 600),
        languageCode: langOpt.bcp47,
        voice: 'Kore',
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as { audioBase64?: string; mimeType?: string };
      if (data.audioBase64) {
        const audio = new Audio(`data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`);
        currentAudio = audio;
        await audio.play();
        return { used: 'gemini_tts' };
      }
    }
  } catch {
    // Fall through to browser speech synthesis
  }

  // Browser speechSynthesis fallback
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    const voices = window.speechSynthesis.getVoices();
    const match = voices.find((v) =>
      v.lang.toLowerCase().startsWith(langOpt.browserVoiceHint.toLowerCase())
    );

    if (!match && languageCode !== 'en' && languageCode !== 'auto') {
      return {
        used: 'none',
        note: `No ${langOpt.englishName} voice is installed on this device; text response is shown.`,
      };
    }

    try {
      const utter = new SpeechSynthesisUtterance(text.slice(0, 450));
      utter.lang = langOpt.bcp47;
      if (match) utter.voice = match;
      window.speechSynthesis.speak(utter);
      return { used: 'browser_tts' };
    } catch {
      return { used: 'none', note: 'Audio playback blocked by browser.' };
    }
  }

  return { used: 'none', note: 'Speech synthesis unavailable on this browser.' };
}

export interface SpeechRecHandle {
  stop: () => void;
}

export function startBrowserSpeechRecognition(opts: {
  languageCode: LanguageCode;
  onInterim: (text: string) => void;
  onFinal: (text: string) => void;
  onError: (msg: string) => void;
  onEnd: () => void;
}): SpeechRecHandle | null {
  const win = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionInstance;
    webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
  };
  const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
  if (!Ctor) {
    opts.onError('Browser speech recognition unavailable. Use Live Mode or type your question.');
    return null;
  }

  const langOpt = getLanguageOption(opts.languageCode);
  const rec = new Ctor();
  rec.lang = langOpt.bcp47;
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  rec.continuous = false;

  rec.onresult = (event: SpeechRecognitionEventLike) => {
    let interim = '';
    let finalText = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const transcript = event.results[i][0]?.transcript || '';
      if (event.results[i].isFinal) {
        finalText += transcript;
      } else {
        interim += transcript;
      }
    }
    if (interim) opts.onInterim(interim.trim());
    if (finalText) opts.onFinal(finalText.trim());
  };

  rec.onerror = (event: { error?: string }) => {
    opts.onError(event.error ? `Speech error: ${event.error}` : 'Microphone speech error');
  };

  rec.onend = () => opts.onEnd();

  try {
    rec.start();
    return {
      stop: () => {
        try {
          rec.stop();
        } catch {
          // ignore
        }
      },
    };
  } catch {
    opts.onError('Could not start speech recognition.');
    return null;
  }
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  continuous: boolean;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<{
    isFinal: boolean;
    [index: number]: { transcript: string };
  }>;
}
