import type { LanguageCode, LanguageOption } from '../types/axiom';

export const LANGUAGES: LanguageOption[] = [
  {
    code: 'auto',
    englishName: 'Auto-Detect',
    nativeName: 'Auto',
    bcp47: 'en-IN',
    scriptFamily: 'Multilingual',
    browserVoiceHint: 'en',
  },
  {
    code: 'en',
    englishName: 'English',
    nativeName: 'English',
    bcp47: 'en-IN',
    scriptFamily: 'Latin',
    browserVoiceHint: 'en',
  },
  {
    code: 'te',
    englishName: 'Telugu',
    nativeName: 'తెలుగు',
    bcp47: 'te-IN',
    scriptFamily: 'Telugu',
    browserVoiceHint: 'te',
  },
  {
    code: 'hi',
    englishName: 'Hindi',
    nativeName: 'हिन्दी',
    bcp47: 'hi-IN',
    scriptFamily: 'Devanagari',
    browserVoiceHint: 'hi',
  },
  {
    code: 'ta',
    englishName: 'Tamil',
    nativeName: 'தமிழ்',
    bcp47: 'ta-IN',
    scriptFamily: 'Tamil',
    browserVoiceHint: 'ta',
  },
  {
    code: 'kn',
    englishName: 'Kannada',
    nativeName: 'ಕನ್ನಡ',
    bcp47: 'kn-IN',
    scriptFamily: 'Kannada',
    browserVoiceHint: 'kn',
  },
  {
    code: 'ml',
    englishName: 'Malayalam',
    nativeName: 'മലയാളം',
    bcp47: 'ml-IN',
    scriptFamily: 'Malayalam',
    browserVoiceHint: 'ml',
  },
  {
    code: 'mr',
    englishName: 'Marathi',
    nativeName: 'मराठी',
    bcp47: 'mr-IN',
    scriptFamily: 'Devanagari',
    browserVoiceHint: 'mr',
  },
  {
    code: 'bn',
    englishName: 'Bengali',
    nativeName: 'বাংলা',
    bcp47: 'bn-IN',
    scriptFamily: 'Bengali',
    browserVoiceHint: 'bn',
  },
  {
    code: 'gu',
    englishName: 'Gujarati',
    nativeName: 'ગુજરાતી',
    bcp47: 'gu-IN',
    scriptFamily: 'Gujarati',
    browserVoiceHint: 'gu',
  },
  {
    code: 'pa',
    englishName: 'Punjabi',
    nativeName: 'ਪੰਜਾਬੀ',
    bcp47: 'pa-IN',
    scriptFamily: 'Gurmukhi',
    browserVoiceHint: 'pa',
  },
  {
    code: 'or',
    englishName: 'Odia',
    nativeName: 'ଓଡ଼ିଆ',
    bcp47: 'or-IN',
    scriptFamily: 'Odia',
    browserVoiceHint: 'or',
  },
  {
    code: 'ur',
    englishName: 'Urdu',
    nativeName: 'اردو',
    bcp47: 'ur-IN',
    scriptFamily: 'Nastaliq',
    rtl: true,
    browserVoiceHint: 'ur',
  },
];

export function getLanguageOption(code: LanguageCode): LanguageOption {
  return LANGUAGES.find((l) => l.code === code) || LANGUAGES[1];
}

export interface LocalizedStrings {
  tagline: string;
  navLive: string;
  navExplore: string;
  navInventory: string;
  navWorkspace: string;
  navProfile: string;
  startLive: string;
  endSession: string;
  zoomIn: string;
  scanQr: string;
  askPlaceholder: string;
  explodedView: string;
  reassemble: string;
  transparency: string;
  connections: string;
}

const DEFAULT_STRINGS: LocalizedStrings = {
  tagline: 'The physical world, understood.',
  navLive: 'Live',
  navExplore: 'Explore',
  navInventory: 'Inventory',
  navWorkspace: 'Workspace',
  navProfile: 'Profile',
  startLive: 'Start Live',
  endSession: 'End',
  zoomIn: 'Zoom In',
  scanQr: 'Scan QR',
  askPlaceholder: 'Ask about what the camera sees…',
  explodedView: 'Explode',
  reassemble: 'Assemble',
  transparency: 'X-Ray',
  connections: 'Links',
};

export const UI_STRINGS: Partial<Record<LanguageCode, Partial<LocalizedStrings>>> = {
  te: {
    tagline: 'భౌతిక ప్రపంచాన్ని సులభంగా అర్థం చేసుకోండి.',
    navLive: 'లైవ్',
    navExplore: 'ఎక్స్‌ప్లోర్',
    navInventory: 'ఇన్వెంటరీ',
    navWorkspace: 'వర్క్‌స్పేస్',
    navProfile: 'ప్రొఫైల్',
    startLive: 'లైవ్ ప్రారంభించు',
    endSession: 'ఆపండి',
    zoomIn: 'జూమ్ ఇన్',
    scanQr: 'QR స్కాన్',
    askPlaceholder: 'కెమెరా ముందున్న వస్తువు గురించి అడగండి…',
    explodedView: 'విడి భాగాలు',
    reassemble: 'కలపండి',
    transparency: 'X-రే',
    connections: 'కనెక్షన్లు',
  },
  hi: {
    tagline: 'भौतिक दुनिया, स्पष्ट रूप से समझी गई।',
    navLive: 'लाइव',
    navExplore: 'एक्सप्लोर',
    navInventory: 'इन्वेंट्री',
    navWorkspace: 'वर्कस्पेस',
    navProfile: 'प्रोफ़ाइल',
    startLive: 'लाइव शुरू करें',
    endSession: 'समाप्त',
    zoomIn: 'ज़ूम इन',
    scanQr: 'QR स्कैन',
    askPlaceholder: 'कैमरे में दिख रही वस्तु के बारे में पूछें…',
    explodedView: 'अलग करें',
    reassemble: 'जोड़ें',
    transparency: 'एक्स-रे',
    connections: 'कनेक्शन',
  },
  ta: {
    navLive: 'நேரலை',
    navExplore: 'ஆராய்வு',
    navInventory: 'இருப்பு',
    navWorkspace: 'பணியிடம்',
    navProfile: 'சுயவிவரம்',
    startLive: 'நேரலை தொடங்கு',
    zoomIn: 'பெரிதாக்கு',
    scanQr: 'QR ஸ்கேன்',
  },
  kn: {
    navLive: 'ಲೈವ್',
    navExplore: 'ಅನ್ವೇಷಣೆ',
    navInventory: 'ಇನ್ವೆಂಟರಿ',
    navWorkspace: 'ವರ್ಕ್‌ಸ್ಪೇಸ್',
    navProfile: 'ಪ್ರೊಫೈಲ್',
    startLive: 'ಲೈವ್ ಪ್ರಾರಂಭಿಸಿ',
    zoomIn: 'ಜೂಮ್ ಇನ್',
    scanQr: 'QR ಸ್ಕ್ಯಾನ್',
  },
  ml: {
    navLive: 'ലൈവ്',
    navExplore: 'പര്യവേക്ഷണം',
    navInventory: 'ഇൻവെന്ററി',
    navWorkspace: 'വർക്ക്‌സ്പേസ്',
    navProfile: 'പ്രൊഫൈൽ',
    startLive: 'ലൈവ് ആരംഭിക്കുക',
    zoomIn: 'സൂം ഇൻ',
    scanQr: 'QR സ്കാൻ',
  },
  mr: {
    navLive: 'लाइव्ह',
    navExplore: 'एक्सप्लोर',
    navInventory: 'इन्व्हेंटरी',
    navWorkspace: 'वर्कस्पेस',
    navProfile: 'प्रोफाइल',
    startLive: 'लाइव्ह सुरू करा',
    zoomIn: 'झूम इन',
    scanQr: 'QR स्कॅन',
  },
  bn: {
    navLive: 'লাইভ',
    navExplore: 'এক্সপ্লোর',
    navInventory: 'ইনভেন্টরি',
    navWorkspace: 'ওয়ার্কস্পেস',
    navProfile: 'প্রোফাইল',
    startLive: 'লাইভ শুরু করুন',
    zoomIn: 'জুম ইন',
    scanQr: 'QR স্ক্যান',
  },
  gu: {
    navLive: 'લાઇવ',
    navExplore: 'એક્સપ્લોર',
    navInventory: 'ઇન્વેન્ટરી',
    navWorkspace: 'વર્કસ્પેસ',
    navProfile: 'પ્રોફાઇલ',
    startLive: 'લાઇવ શરૂ કરો',
    zoomIn: 'ઝૂમ ઇન',
    scanQr: 'QR સ્કેન',
  },
  pa: {
    navLive: 'ਲਾਈਵ',
    navExplore: 'ਐਕਸਪਲੋਰ',
    navInventory: 'ਇਨਵੈਂਟਰੀ',
    navWorkspace: 'ਵਰਕਸਪੇਸ',
    navProfile: 'ਪ੍ਰੋਫਾਈਲ',
    startLive: 'ਲਾਈਵ ਸ਼ੁਰੂ ਕਰੋ',
    zoomIn: 'ਜ਼ੂਮ ਇਨ',
    scanQr: 'QR ਸਕੈਨ',
  },
  or: {
    navLive: 'ଲାଇଭ୍',
    navExplore: 'ଏକ୍ସପ୍ଲୋର୍',
    navInventory: 'ଇନଭେଣ୍ଟୋରୀ',
    navWorkspace: 'ୱାର୍କସ୍ପେସ୍',
    navProfile: 'ପ୍ରୋଫାଇଲ୍',
    startLive: 'ଲାଇଭ୍ ଆରମ୍ଭ',
    zoomIn: 'ଜୁମ୍ ଇନ୍',
    scanQr: 'QR ସ୍କାନ୍',
  },
  ur: {
    navLive: 'لائیو',
    navExplore: 'ایکسپلور',
    navInventory: 'انوینٹری',
    navWorkspace: 'ورک اسپیس',
    navProfile: 'پروفائل',
    startLive: 'لائیو شروع کریں',
    zoomIn: 'زوم ان',
    scanQr: 'QR اسکین',
  },
};

export function getStrings(code: LanguageCode): LocalizedStrings {
  return { ...DEFAULT_STRINGS, ...(UI_STRINGS[code] || {}) };
}
