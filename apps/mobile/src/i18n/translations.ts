export type AppLanguage = 'en' | 'hi';

const DICTIONARY: Record<AppLanguage, Record<string, string>> = {
  en: {
    sos_title: 'Emergency SOS',
    sos_call_112: 'Call 112',
    safe_walk_start: 'Start Safe Walk',
    safe_walk_complete: 'Arrived Safely',
    safe_walk_active: 'Safe Walk Active',
    medical_card_title: 'Encrypted Medical Card',
    settings_title: 'App Settings',
    language_label: 'Language',
    weather_caution_rain: 'Heavy rain expected — waterlogging risk is elevated.',
    advisory_banner: 'Safety Advisory',
    nearest_safe_place: 'Nearest Safe Place',
    chat_not_e2ee: 'Stored on Safora servers (not end-to-end encrypted)',
    beta_disclaimer:
      'Beta. Do not rely on Safora as your only safety measure. Call 112.',
  },
  hi: {
    sos_title: 'आपातकालीन SOS',
    sos_call_112: '112 पर कॉल करें',
    safe_walk_start: 'सेफ वॉक शुरू करें',
    safe_walk_complete: 'सुरक्षित पहुँच गए',
    safe_walk_active: 'सेफ वॉक सक्रिय है',
    medical_card_title: 'एन्क्रिप्टेड मेडिकल कार्ड',
    settings_title: 'ऐप सेटिंग्स',
    language_label: 'भाषा',
    weather_caution_rain: 'भारी बारिश की संभावना — जलभराव का खतरा बढ़ा है।',
    advisory_banner: 'सुरक्षा सलाह',
    nearest_safe_place: 'निकटतम सुरक्षित स्थान',
    chat_not_e2ee: 'साफोरा सर्वर पर संग्रहीत (एंड-टू-एंड एन्क्रिप्टेड नहीं)',
    beta_disclaimer:
      'बीटा संस्करण। केवल साफोरा पर निर्भर न रहें। आपात स्थिति में 112 पर कॉल करें।',
  },
};

function ownValue(dict: Record<string, string>, key: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : undefined;
}

export function t(key: string, lang: AppLanguage = 'en'): string {
  const dict = Object.prototype.hasOwnProperty.call(DICTIONARY, lang)
    ? DICTIONARY[lang]
    : DICTIONARY.en;
  return ownValue(dict, key) ?? ownValue(DICTIONARY.en, key) ?? key;
}

export function getSupportedLanguages(): Array<{
  code: AppLanguage;
  label: string;
}> {
  return [
    { code: 'en', label: 'English' },
    { code: 'hi', label: 'हिन्दी (Hindi)' },
  ];
}
