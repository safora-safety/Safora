import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppLanguage, t as translate } from './translations';

export const LANGUAGE_PREF_KEY = '@safora_pref_language';

interface LanguageContextValue {
  language: AppLanguage;
  setLanguage: (lang: AppLanguage) => Promise<void>;
  t: (key: string) => string;
}

const DEFAULT_VALUE: LanguageContextValue = {
  language: 'en',
  setLanguage: async () => {},
  t: (key: string) => translate(key, 'en'),
};

const LanguageContext = createContext<LanguageContextValue>(DEFAULT_VALUE);

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [language, setLanguageState] = useState<AppLanguage>('en');

  useEffect(() => {
    let cancelled = false;
    AsyncStorage.getItem(LANGUAGE_PREF_KEY)
      .then(val => {
        if (!cancelled && (val === 'en' || val === 'hi')) {
          setLanguageState(val);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const setLanguage = useCallback(async (lang: AppLanguage) => {
    const next: AppLanguage = lang === 'hi' ? 'hi' : 'en';
    setLanguageState(next);
    try {
      await AsyncStorage.setItem(LANGUAGE_PREF_KEY, next);
    } catch {
      // Non-fatal persistence failure
    }
  }, []);

  const t = useCallback(
    (key: string) => translate(key, language),
    [language],
  );

  const value = useMemo(
    () => ({ language, setLanguage, t }),
    [language, setLanguage, t],
  );

  return (
    <LanguageContext.Provider value={value}>
      {children}
    </LanguageContext.Provider>
  );
};

export function useLanguage(): LanguageContextValue {
  return useContext(LanguageContext);
}
