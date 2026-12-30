export type AppLanguage = 'en' | 'hi';

const DICTIONARY: Record<AppLanguage, Record<string, string>> = {
  en: {
    // Existing keys
    sos_title: 'Emergency SOS',
    sos_call_112: 'Call 112',
    safe_walk_start: 'Start Safe Walk',
    safe_walk_complete: 'Arrived Safely',
    safe_walk_active: 'Safe Walk Active',
    medical_card_title: 'Emergency Medical Card',
    settings_title: 'App Settings',
    language_label: 'Language',
    weather_caution_rain: 'Heavy rain expected — waterlogging risk is elevated.',
    advisory_banner: 'Safety Advisory',
    nearest_safe_place: 'Nearest Safe Place',
    chat_not_e2ee: 'Stored on Safora servers (not end-to-end encrypted)',
    beta_disclaimer:
      'Beta. Do not rely on Safora as your only safety measure. Call 112.',

    // Tabs
    tab_home: 'Home',
    tab_map: 'Map',
    tab_map_radar: 'Map Radar',
    tab_safe_walk: 'Safe Walk',
    tab_safe_walk_line1: 'Safe Walk',
    tab_safe_walk_line2: 'Ride',
    tab_chat: 'Chat',
    tab_profile: 'Profile',
    tab_settings: 'Settings',

    // Chat
    chat_title: 'Safety Chat',
    chat_subtitle: '1:1 messaging with accepted guardians',
    chat_search_placeholder: 'Search contacts by name or email...',

    // Home
    home_search_placeholder: 'Where are you walking to?',
    home_safety_index: 'Community Safety Index',
    home_safety_tools: 'Safety Tools & Services',
    home_instant_sos: 'INSTANT EMERGENCY SOS',
    home_checkin_timer: 'Check-in Timer',
    home_scheduled_walks: 'Scheduled',
    home_mutual_contacts: 'Mutual Contacts',
    home_report_hazard: 'Report Hazard',
    home_live_heatmap: 'Live Heatmap',
    home_guardian_network: 'Guardian Network',
    home_panic_siren: 'Personal Panic Siren',

    // Map
    map_search_placeholder: 'Where are you walking to?',
    map_safe_stops: 'Safe Stops',
    map_rate_area: 'Rate Area',
    map_recent_searches: 'Recent Searches',
    map_clear: 'Clear',
    map_voice_on: 'Voice ON',

    // Safe Walk
    safe_walk_title: 'Safe Walk Escort',
    safe_walk_subtitle: 'Search or tap map to set road destination',
    safe_walk_set_destination: 'Set Road Destination',
    safe_walk_search_placeholder:
      'Search destination (e.g. Clock Tower, Metro...)',
    safe_walk_walk_with_me: 'Walk With Me (No Destination Needed)',
    safe_walk_start_share: 'Start Share',
    safe_walk_hold_complete: 'Hold to Complete',
    safe_walk_reached_safely: 'Reached Safely!',
    safe_walk_chat: 'Chat',
    safe_walk_earphone_tip:
      'Tip: Connect earphones to hear spoken directions safely.',
    safe_walk_voice_toggle: 'Voice directions',

    // Profile
    profile_title: 'Profile & Safety',
    profile_subtitle: 'Citizen credentials & emergency dispatch',
    profile_guardians_title: 'Safety Guardians & Escort Network',
    profile_add_contact: '+ Add Contact',
    profile_my_guardians: 'My Guardians',
    profile_edit: 'Edit',
    profile_sign_out: 'Sign Out',

    // Settings
    settings_back: '← Back',
    settings_section_sos: 'EMERGENCY SOS CONTROLS',
    settings_section_native: 'LOCK-SCREEN & NATIVE TRIGGERS',
    settings_section_battery: 'LOCK-SCREEN & BATTERY PROTECTION',
    settings_section_location: 'LOCATION & RADAR ACCURACY',
    settings_section_notifications: 'SAFETY NOTIFICATIONS',
    settings_section_appearance: 'APPEARANCE &',
    settings_section_security: 'SECURITY & CREDENTIALS',
    settings_section_privacy: 'ANTI-COERCION & PRIVACY',
    settings_section_legal: 'LEGAL & SAFETY POLICIES',
    settings_section_storage: 'STORAGE & DATA',
    settings_sign_out_all: 'Sign Out From All Devices',

    // Report Hazard
    report_show_name_label: 'Show my first name publicly',
    report_show_name_hint:
      'Off by default — your report stays anonymous unless enabled.',
    report_sensitive_anon_hint: 'Always anonymous for sensitive reports.',

    // Common
    common_cancel: 'Cancel',
    common_save: 'Save',
    common_delete: 'Delete',
    common_close: 'Close',
    common_loading: 'Loading...',
    common_retry: 'Retry',
    common_back: '← Back',
    common_all: 'All',
    common_none: 'None',

    // Weather Greeting Card
    weather_morning: 'Good Morning',
    weather_afternoon: 'Good Afternoon',
    weather_evening: 'Good Evening',
    weather_night: 'Good Night',
    weather_sub_storm: 'Stormy conditions nearby — travel safely',
    weather_sub_rain: 'Rainy weather — watch for waterlogging',
    weather_sub_snow: 'Cold winter air — stay warm & visible',
    weather_sub_fog: 'Low visibility nearby — take care on roads',
    weather_sub_night: 'Night hours — prefer well-lit routes',
    weather_sub_sunny: 'Clear skies ahead — have a safe trip',
    weather_sub_cloudy: 'Live safety radar active around you',
    weather_loading: 'Loading weather...',
    weather_unavailable: 'Weather unavailable',

    // Alert Center (NotificationScreen)
    notif_title: 'Safety Alerts',
    notif_read_all: 'Read All',
    notif_clear: 'Clear',
    notif_selected: 'Selected',
    notif_loading: 'Checking safety notifications...',
    notif_empty_title: 'All Safe & Clear',
    notif_empty_subtitle:
      'No emergency SOS alerts or test drills received. When someone in your trusted circle triggers SOS, live alerts will appear right here.',
    notif_im_on_it: "I'm on it",
    notif_on_it_done: 'On It ✓',
    notif_claimed: 'Already Claimed',
    notif_live_map: 'Live Map',
    notif_medical: 'Medical',

    // Report a Problem Modal
    support_title: 'Report a Problem',
    support_tab_new: 'New Report',
    support_tab_mine: 'My Reports',
    support_emergency_hint: 'For immediate emergencies, always call 112 first.',
    support_guest_new:
      'Sign in to your Safora account to send problem reports to our team.',
    support_guest_mine:
      'Sign in to view your submitted reports and team replies.',
    support_category: 'Category',
    support_summary: 'Summary',
    support_summary_placeholder: "Short title (e.g. Map marker didn't load)",
    support_details: 'Details',
    support_details_placeholder: 'What happened? What were you trying to do?',
    support_submit: 'Submit Report',
    support_empty_mine: "You haven't submitted any reports yet.",
    support_cat_bug: 'Bug',
    support_cat_safety: 'Safety',
    support_cat_map: 'Map',
    support_cat_account: 'Account',
    support_cat_suggestion: 'Idea',
    support_cat_other: 'Other',

    // Check-in & Scheduled Walks Modal
    checkin_title: 'Check-ins & Scheduled Walks',
    checkin_subtitle: 'Set safety timers or recurring commute reminders',
    checkin_tab_timer: 'Check-in Timer',
    checkin_tab_scheduled: 'Scheduled',
    checkin_start_new: 'Start New Safety Timer',
    checkin_note_placeholder: 'Optional note (e.g. Cab ride home)',
    checkin_guardians_label: 'Notify Guardians (optional — defaults to all accepted)',
    checkin_none_active: 'No active check-in timers right now.',
    checkin_im_ok: "I'm OK",
    checkin_extend: 'Extend',

    // Chat Screen extras
    chat_sign_in_title: 'Sign In to Chat',
    chat_sign_in_desc:
      'Create an account or sign in to chat safely with accepted guardians and share photos or voice notes.',
    chat_sign_in_btn: 'Sign In',

    // Settings native triggers extras
    settings_guard_title: 'Guard Mode (Persistent Lock-Screen SOS)',
    settings_guard_sub:
      'Keeps a 1-tap SOS notification ready even when the app is closed',
    settings_shake_title: 'Shake-to-SOS Trigger',
    settings_shake_sub:
      '3 strong shakes in 2s while Guard Mode is ON (may trigger during running or bumps)',
  },
  hi: {
    // Existing keys
    sos_title: 'आपातकालीन SOS',
    sos_call_112: '112 पर कॉल करें',
    safe_walk_start: 'सेफ वॉक / राइड शुरू करें',
    safe_walk_complete: 'सुरक्षित पहुँच गए',
    safe_walk_active: 'सेफ वॉक / राइड सक्रिय है',
    medical_card_title: 'आपातकालीन मेडिकल कार्ड',
    settings_title: 'ऐप सेटिंग्स',
    language_label: 'भाषा',
    weather_caution_rain: 'भारी बारिश की संभावना — जलभराव का खतरा बढ़ा है।',
    advisory_banner: 'सुरक्षा सलाह',
    nearest_safe_place: 'निकटतम सुरक्षित स्थान',
    chat_not_e2ee: 'साफोरा सर्वर पर संग्रहीत (एंड-टू-एंड एन्क्रिप्टेड नहीं)',
    beta_disclaimer:
      'बीटा संस्करण। केवल साफोरा पर निर्भर न रहें। आपात स्थिति में 112 पर कॉल करें।',

    // Tabs
    tab_home: 'होम',
    tab_map: 'मैप',
    tab_map_radar: 'मैप रडार',
    tab_safe_walk: 'सेफ वॉक',
    tab_safe_walk_line1: 'सेफ वॉक',
    tab_safe_walk_line2: 'राइड',
    tab_chat: 'चैट',
    tab_profile: 'प्रोफ़ाइल',
    tab_settings: 'सेटिंग्स',

    // Chat
    chat_title: 'सुरक्षा चैट',
    chat_subtitle: 'स्वीकृत गार्जियन के साथ 1:1 संदेश',
    chat_search_placeholder: 'नाम या ईमेल से संपर्क खोजें...',

    // Home
    home_search_placeholder: 'आप कहाँ जाना चाहते हैं?',
    home_safety_index: 'सामुदायिक सुरक्षा सूचकांक',
    home_safety_tools: 'सुरक्षा टूल और सेवाएँ',
    home_instant_sos: 'तत्काल आपातकालीन SOS',
    home_checkin_timer: 'चेक-इन टाइमर',
    home_scheduled_walks: 'निर्धारित',
    home_mutual_contacts: 'म्यूचुअल संपर्क',
    home_report_hazard: 'खतरा रिपोर्ट करें',
    home_live_heatmap: 'लाइव हीटमैप',
    home_guardian_network: 'गार्जियन नेटवर्क',
    home_panic_siren: 'पर्सनल पैनिक सायरन',

    // Map
    map_search_placeholder: 'आप कहाँ जाना चाहते हैं?',
    map_safe_stops: 'सुरक्षित स्थान',
    map_rate_area: 'क्षेत्र रेट करें',
    map_recent_searches: 'हाल की खोजें',
    map_clear: 'साफ़ करें',
    map_voice_on: 'आवाज़ चालू',

    // Safe Walk
    safe_walk_title: 'सेफ वॉक / राइड एस्कॉर्ट',
    safe_walk_subtitle: 'गंतव्य सेट करने के लिए खोजें या मैप पर टैप करें',
    safe_walk_set_destination: 'गंतव्य निर्धारित करें',
    safe_walk_search_placeholder:
      'गंतव्य खोजें (जैसे क्लॉक टावर, मेट्रो...)',
    safe_walk_walk_with_me: 'मेरे साथ चलें (गंतव्य आवश्यक नहीं)',
    safe_walk_start_share: 'शेयर शुरू करें',
    safe_walk_hold_complete: 'पूरा करने के लिए दबाएँ रखें',
    safe_walk_reached_safely: 'सुरक्षित पहुँच गए!',
    safe_walk_chat: 'चैट',
    safe_walk_earphone_tip:
      'सुझाव: सुरक्षित वॉइस निर्देशों के लिए ईयरफ़ोन कनेक्ट करें।',
    safe_walk_voice_toggle: 'वॉइस निर्देश',

    // Profile
    profile_title: 'प्रोफ़ाइल और सुरक्षा',
    profile_subtitle: 'नागरिक विवरण और आपातकालीन संपर्क',
    profile_guardians_title: 'सुरक्षा गार्जियन और एस्कॉर्ट नेटवर्क',
    profile_add_contact: '+ संपर्क जोड़ें',
    profile_my_guardians: 'मेरे गार्जियन',
    profile_edit: 'संपादित करें',
    profile_sign_out: 'साइन आउट',

    // Settings
    settings_back: '← वापस',
    settings_section_sos: 'आपातकालीन SOS नियंत्रण',
    settings_section_native: 'लॉक-स्क्रीन और शॉर्टकट ट्रिगर',
    settings_section_battery: 'लॉक-स्क्रीन और बैटरी सुरक्षा',
    settings_section_location: 'लोकेशन और मैप सटीकता',
    settings_section_notifications: 'सुरक्षा सूचनाएँ',
    settings_section_appearance: 'दिखावट और',
    settings_section_security: 'सुरक्षा और पासवर्ड',
    settings_section_privacy: 'गोपनीयता और सुरक्षित मोड',
    settings_section_legal: 'कानूनी और सुरक्षा नीतियाँ',
    settings_section_storage: 'स्टोरेज और डेटा',
    settings_sign_out_all: 'सभी डिवाइस से साइन आउट करें',

    // Report Hazard
    report_show_name_label: 'सार्वजनिक रूप से मेरा पहला नाम दिखाएँ',
    report_show_name_hint:
      'डिफ़ॉल्ट रूप से बंद — चालू करने तक आपकी रिपोर्ट गुमनाम रहती है।',
    report_sensitive_anon_hint: 'संवेदनशील रिपोर्ट के लिए हमेशा गुमनाम।',

    // Common
    common_cancel: 'रद्द करें',
    common_save: 'सहेजें',
    common_delete: 'हटाएँ',
    common_close: 'बंद करें',
    common_loading: 'लोड हो रहा है...',
    common_retry: 'पुनः प्रयास करें',
    common_back: '← वापस',
    common_all: 'सभी',
    common_none: 'कोई नहीं',

    // Weather Greeting Card
    weather_morning: 'सुप्रभात',
    weather_afternoon: 'नमस्कार',
    weather_evening: 'शुभ संध्या',
    weather_night: 'शुभ रात्रि',
    weather_sub_storm: 'आसपास तूफ़ानी मौसम — सावधानी से यात्रा करें',
    weather_sub_rain: 'बारिश का मौसम — जलभराव से बचें',
    weather_sub_snow: 'ठंडी हवा — गर्म कपड़े पहनें और सतर्क रहें',
    weather_sub_fog: 'कम दृश्यता — सड़क पर सावधानी रखें',
    weather_sub_night: 'रात का समय — रोशनी वाले रास्ते चुनें',
    weather_sub_sunny: 'साफ़ आसमान — सुरक्षित यात्रा करें',
    weather_sub_cloudy: 'आपके आसपास लाइव सुरक्षा रडार सक्रिय है',
    weather_loading: 'मौसम लोड हो रहा है...',
    weather_unavailable: 'मौसम उपलब्ध नहीं है',

    // Alert Center (NotificationScreen)
    notif_title: 'सुरक्षा अलर्ट',
    notif_read_all: 'सब पढ़ें',
    notif_clear: 'साफ़ करें',
    notif_selected: 'चयनित',
    notif_loading: 'सुरक्षा सूचनाएँ जाँची जा रही हैं...',
    notif_empty_title: 'सब सुरक्षित है',
    notif_empty_subtitle:
      'अभी कोई आपातकालीन SOS अलर्ट नहीं मिला है। जब आपके विश्वसनीय संपर्क SOS भेजेंगे, तो लाइव अलर्ट यहाँ दिखेंगे।',
    notif_im_on_it: 'मैं आ रहा/रही हूँ',
    notif_on_it_done: 'स्वीकारा ✓',
    notif_claimed: 'पहले ही स्वीकारा गया',
    notif_live_map: 'लाइव मैप',
    notif_medical: 'मेडिकल',

    // Report a Problem Modal
    support_title: 'समस्या रिपोर्ट करें',
    support_tab_new: 'नई रिपोर्ट',
    support_tab_mine: 'मेरी रिपोर्ट',
    support_emergency_hint: 'तत्काल आपात स्थिति में हमेशा पहले 112 पर कॉल करें।',
    support_guest_new:
      'समस्या रिपोर्ट भेजने के लिए अपने साफोरा खाते में साइन इन करें।',
    support_guest_mine:
      'अपनी भेजी गई रिपोर्ट और टीम के जवाब देखने के लिए साइन इन करें।',
    support_category: 'श्रेणी',
    support_summary: 'शीर्षक',
    support_summary_placeholder: 'संक्षिप्त शीर्षक (जैसे मैप मार्कर लोड नहीं हुआ)',
    support_details: 'विवरण',
    support_details_placeholder: 'क्या हुआ? आप क्या करने की कोशिश कर रहे थे?',
    support_submit: 'रिपोर्ट भेजें',
    support_empty_mine: 'आपने अभी तक कोई रिपोर्ट नहीं भेजी है।',
    support_cat_bug: 'बग',
    support_cat_safety: 'सुरक्षा',
    support_cat_map: 'मैप',
    support_cat_account: 'खाता',
    support_cat_suggestion: 'सुझाव',
    support_cat_other: 'अन्य',

    // Check-in & Scheduled Walks Modal
    checkin_title: 'चेक-इन और निर्धारित वॉक',
    checkin_subtitle: 'सुरक्षा टाइमर या रोज़ाना यात्रा रिमाइंडर सेट करें',
    checkin_tab_timer: 'चेक-इन टाइमर',
    checkin_tab_scheduled: 'निर्धारित',
    checkin_start_new: 'नया सुरक्षा टाइमर शुरू करें',
    checkin_note_placeholder: 'वैकल्पिक नोट (जैसे कैब से घर वापसी)',
    checkin_guardians_label: 'गार्जियन को सूचित करें (वैकल्पिक — डिफ़ॉल्ट रूप से सभी)',
    checkin_none_active: 'अभी कोई सक्रिय चेक-इन टाइमर नहीं है।',
    checkin_im_ok: 'मैं ठीक हूँ',
    checkin_extend: 'समय बढ़ाएँ',

    // Chat Screen extras
    chat_sign_in_title: 'चैट करने के लिए साइन इन करें',
    chat_sign_in_desc:
      'स्वीकृत गार्जियन से सुरक्षित चैट करने तथा फ़ोटो या वॉइस नोट साझा करने के लिए साइन इन करें।',
    chat_sign_in_btn: 'साइन इन करें',

    // Settings native triggers extras
    settings_guard_title: 'गार्ड मोड (लॉक-स्क्रीन SOS)',
    settings_guard_sub:
      'ऐप बंद होने पर भी 1-टैप SOS सूचना तैयार रखता है',
    settings_shake_title: 'शेक-टू-SOS ट्रिगर',
    settings_shake_sub:
      'गार्ड मोड चालू होने पर 2 सेकंड में 3 तेज़ झटके (दौड़ते या धक्के से ट्रिगर हो सकता है)',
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
