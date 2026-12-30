import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  AppState,
  Easing,
  Image,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { WeatherConditions } from '@safora/shared-types';
import { Feather, Ionicons, MaterialCommunityIcons } from '../common/Icon';
import { useLanguage } from '../../i18n/LanguageContext';

const SUNRISE_BG = require('../../assets/weather/sunrise_bg.jpg');
const SUNSET_BG = require('../../assets/weather/sunset_bg.jpg');
const CLOUDY_BG = require('../../assets/weather/cloudy_bg.jpg');
const CLOUDY_NIGHT_BG = require('../../assets/weather/cloudy_night_bg.jpg');
const NIGHT_BG = require('../../assets/weather/night_bg.jpg');
const STORM_BG = require('../../assets/weather/storm_bg.jpg');
const STORM_BOLT = require('../../assets/weather/storm_bolt.png');
const RAIN_BG = require('../../assets/weather/rain_bg.jpg');
const RAIN_NIGHT_BG = require('../../assets/weather/rain_night_bg.jpg');
const SNOW_BG = require('../../assets/weather/snow_bg.jpg');
const FOG_SMOKE = require('../../assets/weather/fog_smoke.png');

type SolarPhase = 'sunrise' | 'day' | 'sunset' | 'night';

type WeatherThemeKey =
  | 'rain'
  | 'storm'
  | 'snow'
  | 'night'
  | 'sunny'
  | 'fog'
  | 'cloudy';

interface WeatherTheme {
  key: WeatherThemeKey;
  solarPhase: SolarPhase;
  bg: string;
  tintOverlay: string | null;
  border: string;
  accent: string;
  greetingSub: string;
  isNight: boolean;
  isSunrise: boolean;
  isSunset: boolean;
}

// Seasonal sunrise/sunset fallback (minutes from midnight) for North India / Uttarakhand
// Used only when Open-Meteo daily sunrise/sunset strings are absent.
const SEASONAL_SOLAR_MIN: Array<[number, number]> = [
  [434, 1054], // Jan ~07:14 / 17:34
  [416, 1086], // Feb ~06:56 / 18:06
  [386, 1108], // Mar ~06:26 / 18:28
  [352, 1126], // Apr ~05:52 / 18:46
  [327, 1146], // May ~05:27 / 19:06
  [318, 1162], // Jun ~05:18 / 19:22
  [328, 1158], // Jul ~05:28 / 19:18
  [346, 1136], // Aug ~05:46 / 18:56
  [364, 1100], // Sep ~06:04 / 18:20
  [382, 1064], // Oct ~06:22 / 17:44
  [404, 1038], // Nov ~06:44 / 17:18
  [428, 1040], // Dec ~07:08 / 17:20
];

function parseLocalMinutes(iso?: string | null): number | null {
  if (typeof iso !== 'string') return null;
  const m = iso.match(/T(\d{2}):(\d{2})/);
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return null;
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return hh * 60 + mm;
}

function formatMinutesHHMM(totalMin: number): string {
  const clamped = ((Math.round(totalMin) % 1440) + 1440) % 1440;
  const hh = String(Math.floor(clamped / 60)).padStart(2, '0');
  const mm = String(clamped % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function resolveSolarTiming(
  now: Date,
  weather: WeatherConditions | null,
): { phase: SolarPhase; sunriseMin: number; sunsetMin: number; eventLabel: string } {
  const [fallbackRise, fallbackSet] =
    SEASONAL_SOLAR_MIN[now.getMonth()] || [390, 1080];
  const sunriseMin = parseLocalMinutes(weather?.sunriseIso) ?? fallbackRise;
  const sunsetMin = parseLocalMinutes(weather?.sunsetIso) ?? fallbackSet;
  const curMin = now.getHours() * 60 + now.getMinutes();

  let phase: SolarPhase;
  if (curMin >= sunriseMin - 25 && curMin <= sunriseMin + 55) {
    phase = 'sunrise';
  } else if (curMin >= sunsetMin - 55 && curMin <= sunsetMin + 25) {
    phase = 'sunset';
  } else if (curMin > sunriseMin + 55 && curMin < sunsetMin - 55) {
    phase = weather?.isDay === false ? 'night' : 'day';
  } else {
    phase = 'night';
  }

  const eventLabel =
    curMin < sunriseMin
      ? `↑ ${formatMinutesHHMM(sunriseMin)}`
      : curMin < sunsetMin + 25
        ? `↓ ${formatMinutesHHMM(sunsetMin)}`
        : `↑ ${formatMinutesHHMM(sunriseMin)}`;

  return { phase, sunriseMin, sunsetMin, eventLabel };
}

function getGreetingKey(hour: number): string {
  if (hour >= 5 && hour < 12) return 'weather_morning';
  if (hour >= 12 && hour < 17) return 'weather_afternoon';
  if (hour >= 17 && hour < 21) return 'weather_evening';
  return 'weather_night';
}

function formatEyebrowDate(date: Date, lang: string): string {
  try {
    return date
      .toLocaleDateString(lang === 'hi' ? 'hi-IN' : 'en-IN', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
      })
      .toUpperCase();
  } catch {
    return date.toDateString().slice(0, 10).toUpperCase();
  }
}

function isSnowWmoCode(code: unknown): boolean {
  if (typeof code !== 'number' || !Number.isFinite(code)) return false;
  return (code >= 71 && code <= 77) || code === 85 || code === 86;
}

function resolveWeatherTheme(
  weather: WeatherConditions | null,
  solarPhase: SolarPhase,
): WeatherTheme {
  const label = (weather?.conditionLabel || '').toLowerCase();
  const isNight = solarPhase === 'night';
  const isSunrise = solarPhase === 'sunrise';
  const isSunset = solarPhase === 'sunset';
  const isGolden = isSunrise || isSunset;

  if (label.includes('thunder') || label.includes('storm')) {
    return {
      key: 'storm',
      solarPhase,
      bg: '#101A2C',
      tintOverlay: isNight ? 'rgba(6, 10, 22, 0.24)' : null,
      border: 'rgba(148, 163, 184, 0.24)',
      accent: '#93C5FD',
      greetingSub: 'weather_sub_storm',
      isNight,
      isSunrise,
      isSunset,
    };
  }

  if (
    label.includes('rain') ||
    label.includes('drizzle') ||
    label.includes('shower')
  ) {
    return {
      key: 'rain',
      solarPhase,
      bg: isNight ? '#0A1324' : '#102235',
      tintOverlay: isGolden ? 'rgba(180, 83, 9, 0.16)' : null,
      border: isNight ? 'rgba(148, 163, 184, 0.22)' : 'rgba(125, 211, 252, 0.22)',
      accent: isNight ? '#93C5FD' : '#7DD3FC',
      greetingSub: 'weather_sub_rain',
      isNight,
      isSunrise,
      isSunset,
    };
  }

  if (
    isSnowWmoCode(weather?.weatherCode) ||
    label.includes('snow') ||
    label.includes('sleet')
  ) {
    return {
      key: 'snow',
      solarPhase,
      bg: isNight ? '#0E1A2E' : '#162942',
      tintOverlay: isNight
        ? 'rgba(7, 13, 28, 0.36)'
        : isGolden
          ? 'rgba(251, 146, 60, 0.14)'
          : null,
      border: 'rgba(186, 230, 253, 0.26)',
      accent: '#E0F2FE',
      greetingSub: 'weather_sub_snow',
      isNight,
      isSunrise,
      isSunset,
    };
  }

  if (
    label.includes('fog') ||
    label.includes('mist') ||
    label.includes('haze')
  ) {
    return {
      key: 'fog',
      solarPhase,
      bg: isNight ? '#121A26' : isGolden ? '#33262B' : '#1F2A37',
      tintOverlay: null,
      border: 'rgba(203, 213, 225, 0.22)',
      accent: isGolden ? '#FDE68A' : '#CBD5E1',
      greetingSub: 'weather_sub_fog',
      isNight,
      isSunrise,
      isSunset,
    };
  }

  if (label.includes('clear') || label.includes('sun')) {
    if (isNight) {
      return {
        key: 'night',
        solarPhase,
        bg: '#0E162B',
        tintOverlay: null,
        border: 'rgba(165, 180, 252, 0.22)',
        accent: '#C7D2FE',
        greetingSub: 'weather_sub_night',
        isNight: true,
        isSunrise: false,
        isSunset: false,
      };
    }
    return {
      key: 'sunny',
      solarPhase,
      bg: isSunset ? '#4C2111' : isSunrise ? '#3E2942' : '#163F6E',
      tintOverlay: null,
      border: isGolden
        ? 'rgba(253, 186, 116, 0.34)'
        : 'rgba(255, 255, 255, 0.22)',
      accent: isGolden ? '#FED7AA' : '#FDE68A',
      greetingSub: 'weather_sub_sunny',
      isNight: false,
      isSunrise,
      isSunset,
    };
  }

  // Cloudy / Partly Cloudy / Fair across ALL 4 solar phases
  return {
    key: 'cloudy',
    solarPhase,
    bg: isNight ? '#0B1222' : isGolden ? '#2A2334' : '#16293E',
    tintOverlay: isSunset
      ? 'rgba(234, 88, 12, 0.20)'
      : isSunrise
        ? 'rgba(244, 114, 182, 0.14)'
        : null,
    border: isNight
      ? 'rgba(148, 163, 184, 0.22)'
      : isGolden
        ? 'rgba(253, 186, 116, 0.28)'
        : 'rgba(255, 255, 255, 0.18)',
    accent: isNight ? '#CBD5E1' : isGolden ? '#FDBA74' : '#BAE6FD',
    greetingSub: isNight ? 'weather_sub_night' : 'weather_sub_cloudy',
    isNight,
    isSunrise,
    isSunset,
  };
}

// Straight, slow-motion realistic teardrop rain particles
const RAIN_DROPS = [
  { left: '16%', scale: 0.9, duration: 1850, delay: 0, alpha: 0.42 },
  { left: '34%', scale: 1.05, duration: 1650, delay: 420, alpha: 0.5 },
  { left: '52%', scale: 0.8, duration: 2050, delay: 200, alpha: 0.36 },
  { left: '66%', scale: 1.1, duration: 1550, delay: 780, alpha: 0.52 },
  { left: '78%', scale: 0.95, duration: 1750, delay: 320, alpha: 0.46 },
  { left: '88%', scale: 1.0, duration: 1680, delay: 980, alpha: 0.48 },
  { left: '95%', scale: 0.85, duration: 1950, delay: 610, alpha: 0.38 },
];

const SNOW_FLAKES = [
  { left: '12%', size: 3.5, duration: 4200, delay: 0, sway: 6, alpha: 0.38 },
  { left: '29%', size: 4.5, duration: 3800, delay: 750, sway: -7, alpha: 0.48 },
  { left: '49%', size: 3, duration: 4600, delay: 1400, sway: 5, alpha: 0.32 },
  { left: '64%', size: 5, duration: 3600, delay: 320, sway: -8, alpha: 0.55 },
  { left: '76%', size: 3.5, duration: 4400, delay: 1050, sway: 6, alpha: 0.42 },
  { left: '87%', size: 4.5, duration: 3900, delay: 1750, sway: -6, alpha: 0.5 },
  { left: '94%', size: 3, duration: 4700, delay: 520, sway: 5, alpha: 0.34 },
];

const NIGHT_STARS = [
  { left: '14%', top: 14, size: 2.0, duration: 2800, delay: 0 },
  { left: '36%', top: 22, size: 1.6, duration: 3400, delay: 520 },
  { left: '54%', top: 12, size: 2.2, duration: 2600, delay: 980 },
  { left: '66%', top: 34, size: 1.5, duration: 3200, delay: 240 },
  { left: '76%', top: 16, size: 1.8, duration: 2900, delay: 1250 },
  { left: '24%', top: 68, size: 1.5, duration: 3600, delay: 760 },
  { left: '60%', top: 66, size: 1.7, duration: 3000, delay: 420 },
];

// Starburst lens-flare light lines inspired by real sunlight rays (midday sunny)
const SUN_RAYS = [
  { deg: '0deg', length: 190, thickness: 2.0, alpha: 0.42 },
  { deg: '90deg', length: 180, thickness: 2.0, alpha: 0.38 },
  { deg: '42deg', length: 165, thickness: 1.6, alpha: 0.32 },
  { deg: '132deg', length: 175, thickness: 1.6, alpha: 0.34 },
  { deg: '22deg', length: 125, thickness: 1.2, alpha: 0.22 },
  { deg: '66deg', length: 120, thickness: 1.2, alpha: 0.2 },
  { deg: '112deg', length: 130, thickness: 1.2, alpha: 0.22 },
  { deg: '158deg', length: 128, thickness: 1.2, alpha: 0.22 },
];

/** Solid multi-tone weather emblem using filled Ionicons/MaterialCommunityIcons. */
const WeatherEmblem: React.FC<{ theme: WeatherTheme }> = ({ theme }) => {
  switch (theme.key) {
    case 'sunny':
      return (
        <View style={styles.emblemBox}>
          {theme.isSunrise || theme.isSunset ? (
            <MaterialCommunityIcons
              name={theme.isSunset ? 'weather-sunset-down' : 'weather-sunset-up'}
              size={34}
              color={theme.isSunset ? '#FDBA74' : '#FDE68A'}
            />
          ) : (
            <Ionicons name="sunny" size={34} color="#FBBF24" />
          )}
        </View>
      );
    case 'night':
      return (
        <View style={styles.emblemBox}>
          <Ionicons name="moon" size={30} color="#E0E7FF" />
        </View>
      );
    case 'rain':
      return (
        <View style={styles.emblemBox}>
          <Ionicons name="rainy" size={34} color="#E2E8F0" />
          <View style={styles.emblemRainAccent}>
            <Ionicons name="water" size={11} color="#38BDF8" />
          </View>
        </View>
      );
    case 'storm':
      return (
        <View style={styles.emblemBox}>
          <Ionicons name="thunderstorm" size={34} color="#CBD5E1" />
          <View style={styles.emblemBoltAccent}>
            <Ionicons name="flash" size={13} color="#FBBF24" />
          </View>
        </View>
      );
    case 'snow':
      return (
        <View style={styles.emblemBox}>
          <MaterialCommunityIcons
            name="weather-snowy-heavy"
            size={34}
            color="#E0F2FE"
          />
        </View>
      );
    case 'fog':
      return (
        <View style={styles.emblemBox}>
          <MaterialCommunityIcons
            name="weather-fog"
            size={34}
            color="#CBD5E1"
          />
        </View>
      );
    case 'cloudy':
    default:
      return (
        <View style={styles.emblemBox}>
          {theme.isNight ? (
            <Ionicons name="cloudy-night" size={34} color="#CBD5E1" />
          ) : (
            <View style={styles.partlyCloudyStack}>
              <Ionicons
                name="sunny"
                size={21}
                color="#FBBF24"
                style={styles.partlySun}
              />
              <Ionicons
                name="cloud"
                size={27}
                color="#F1F5F9"
                style={styles.partlyCloud}
              />
            </View>
          )}
        </View>
      );
  }
};

interface WeatherGreetingCardProps {
  userName?: string | null;
  weather: WeatherConditions | null;
  isLoading?: boolean;
}

/**
 * Clean single-shade weather greeting card with solid multi-tone icons
 * and realistic, calm weather-specific effects.
 */
export const WeatherGreetingCard: React.FC<WeatherGreetingCardProps> = ({
  userName,
  weather,
  isLoading = false,
}) => {
  const { t, language } = useLanguage();
  const [now, setNow] = useState(() => new Date());
  const hour = now.getHours();
  const greeting = t(getGreetingKey(hour));
  const eyebrowDate = useMemo(
    () => formatEyebrowDate(now, language),
    [now, language],
  );
  const firstName = useMemo(() => {
    const clean = (userName || '').trim();
    return clean ? clean.split(/\s+/)[0] : '';
  }, [userName]);

  const solar = useMemo(
    () => resolveSolarTiming(now, weather),
    [now, weather],
  );
  const theme = useMemo(
    () => resolveWeatherTheme(weather, solar.phase),
    [weather, solar.phase],
  );

  const [isAppActive, setIsAppActive] = useState(
    () => AppState.currentState === 'active',
  );

  useEffect(() => {
    const interval = setInterval(() => {
      const next = new Date();
      setNow(prev =>
        prev.getMinutes() === next.getMinutes() &&
        prev.getHours() === next.getHours() &&
        prev.getDate() === next.getDate()
          ? prev
          : next,
      );
    }, 60000);
    const sub = AppState.addEventListener('change', nextState => {
      setIsAppActive(nextState === 'active');
      if (nextState === 'active') {
        setNow(new Date());
      }
    });
    return () => {
      clearInterval(interval);
      sub.remove();
    };
  }, []);

  const rainAnims = useRef(RAIN_DROPS.map(() => new Animated.Value(0))).current;
  const snowAnims = useRef(SNOW_FLAKES.map(() => new Animated.Value(0))).current;
  const starAnims = useRef(NIGHT_STARS.map(() => new Animated.Value(0.25))).current;
  const shootingStarAnim = useRef(new Animated.Value(0)).current;
  const sunFlareAnim = useRef(new Animated.Value(0)).current;
  const cloudDriftAnim = useRef(new Animated.Value(0)).current;
  const fogDriftA = useRef(new Animated.Value(0)).current;
  const fogDriftB = useRef(new Animated.Value(0)).current;
  const flashAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!isAppActive) return;
    const running: Animated.CompositeAnimation[] = [];

    if (theme.key === 'rain' || theme.key === 'storm') {
      RAIN_DROPS.forEach((drop, i) => {
        rainAnims[i].setValue(0);
        const loop = Animated.loop(
          Animated.sequence([
            Animated.delay(drop.delay),
            Animated.timing(rainAnims[i], {
              toValue: 1,
              duration: drop.duration,
              easing: Easing.linear,
              useNativeDriver: true,
            }),
            Animated.timing(rainAnims[i], {
              toValue: 0,
              duration: 0,
              useNativeDriver: true,
            }),
          ]),
        );
        loop.start();
        running.push(loop);
      });
    }

    if (theme.key === 'storm') {
      flashAnim.setValue(0);
      const lightning = Animated.loop(
        Animated.sequence([
          Animated.delay(3800),
          Animated.timing(flashAnim, {
            toValue: 0.92,
            duration: 65,
            useNativeDriver: true,
          }),
          Animated.timing(flashAnim, {
            toValue: 0.12,
            duration: 95,
            useNativeDriver: true,
          }),
          Animated.timing(flashAnim, {
            toValue: 0.72,
            duration: 55,
            useNativeDriver: true,
          }),
          Animated.timing(flashAnim, {
            toValue: 0,
            duration: 420,
            useNativeDriver: true,
          }),
        ]),
      );
      lightning.start();
      running.push(lightning);
    }

    if (theme.key === 'snow') {
      SNOW_FLAKES.forEach((flake, i) => {
        snowAnims[i].setValue(0);
        const loop = Animated.loop(
          Animated.sequence([
            Animated.delay(flake.delay),
            Animated.timing(snowAnims[i], {
              toValue: 1,
              duration: flake.duration,
              easing: Easing.linear,
              useNativeDriver: true,
            }),
            Animated.timing(snowAnims[i], {
              toValue: 0,
              duration: 0,
              useNativeDriver: true,
            }),
          ]),
        );
        loop.start();
        running.push(loop);
      });
    }

    if (theme.key === 'night') {
      NIGHT_STARS.forEach((star, i) => {
        starAnims[i].setValue(0.2);
        const loop = Animated.loop(
          Animated.sequence([
            Animated.delay(star.delay),
            Animated.timing(starAnims[i], {
              toValue: 0.9,
              duration: star.duration / 2,
              easing: Easing.inOut(Easing.ease),
              useNativeDriver: true,
            }),
            Animated.timing(starAnims[i], {
              toValue: 0.2,
              duration: star.duration / 2,
              easing: Easing.inOut(Easing.ease),
              useNativeDriver: true,
            }),
          ]),
        );
        loop.start();
        running.push(loop);
      });

      shootingStarAnim.setValue(0);
      const meteor = Animated.loop(
        Animated.sequence([
          Animated.delay(3600),
          Animated.timing(shootingStarAnim, {
            toValue: 1,
            duration: 1100,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.timing(shootingStarAnim, {
            toValue: 0,
            duration: 0,
            useNativeDriver: true,
          }),
        ]),
      );
      meteor.start();
      running.push(meteor);
    }

    if (theme.key === 'sunny') {
      sunFlareAnim.setValue(0);
      const breathe = Animated.loop(
        Animated.sequence([
          Animated.timing(sunFlareAnim, {
            toValue: 1,
            duration: 3400,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(sunFlareAnim, {
            toValue: 0,
            duration: 3400,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
        ]),
      );
      breathe.start();
      running.push(breathe);
    }

    if (theme.key === 'cloudy') {
      cloudDriftAnim.setValue(0);
      const drift = Animated.loop(
        Animated.sequence([
          Animated.timing(cloudDriftAnim, {
            toValue: 1,
            duration: 6000,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(cloudDriftAnim, {
            toValue: 0,
            duration: 6000,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
        ]),
      );
      drift.start();
      running.push(drift);
    }

    if (theme.key === 'fog') {
      fogDriftA.setValue(0);
      fogDriftB.setValue(0);
      const driftA = Animated.loop(
        Animated.sequence([
          Animated.timing(fogDriftA, {
            toValue: 1,
            duration: 9500,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(fogDriftA, {
            toValue: 0,
            duration: 9500,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
        ]),
      );
      const driftB = Animated.loop(
        Animated.sequence([
          Animated.timing(fogDriftB, {
            toValue: 1,
            duration: 12000,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(fogDriftB, {
            toValue: 0,
            duration: 12000,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
        ]),
      );
      driftA.start();
      driftB.start();
      running.push(driftA, driftB);
    }

    return () => {
      running.forEach(a => a.stop());
    };
  }, [
    isAppActive,
    theme.key,
    rainAnims,
    snowAnims,
    starAnims,
    shootingStarAnim,
    sunFlareAnim,
    cloudDriftAnim,
    fogDriftA,
    fogDriftB,
    flashAnim,
  ]);

  const tempNumber =
    typeof weather?.temperatureC === 'number' &&
    Number.isFinite(weather.temperatureC)
      ? Math.round(weather.temperatureC) || 0
      : null;

  const windDisplay =
    typeof weather?.windSpeedKmh === 'number' &&
    Number.isFinite(weather.windSpeedKmh) &&
    weather.windSpeedKmh > 0
      ? `${Math.round(weather.windSpeedKmh)} km/h`
      : null;

  const precipDisplay =
    typeof weather?.precipitationMm === 'number' &&
    Number.isFinite(weather.precipitationMm) &&
    weather.precipitationMm > 0
      ? `${weather.precipitationMm.toFixed(1)} mm`
      : null;

  return (
    <View
      accessible
      accessibilityLabel={`${greeting}${firstName ? `, ${firstName}` : ''}. ${weather?.conditionLabel || 'Weather'}`}
      style={[
        styles.card,
        {
          backgroundColor: theme.bg,
          borderColor: theme.border,
        },
      ]}
    >
      {/* Rain: day vs night moody overcast raincloud backdrops */}
      {theme.key === 'rain' && (
        <Image
          pointerEvents="none"
          source={theme.isNight ? RAIN_NIGHT_BG : RAIN_BG}
          resizeMode="cover"
          style={styles.bgPhoto}
        />
      )}

      {/* Snow: serene frosty winter sky & snow-dusted mountain ridge backdrop */}
      {theme.key === 'snow' && (
        <Image
          pointerEvents="none"
          source={SNOW_BG}
          resizeMode="cover"
          style={styles.bgPhoto}
        />
      )}

      {/* Sunrise: soft peach-rose dawn breaking over misty hills */}
      {theme.key === 'sunny' && theme.isSunrise && (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Animated.Image
            source={SUNRISE_BG}
            resizeMode="cover"
            style={[
              styles.bgPhoto,
              {
                transform: [
                  {
                    scale: sunFlareAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [1.0, 1.045],
                    }),
                  },
                ],
              },
            ]}
          />
        </View>
      )}

      {/* Sunset: real warm orange ocean-sunset photograph */}
      {theme.key === 'sunny' && theme.isSunset && (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Animated.Image
            source={SUNSET_BG}
            resizeMode="cover"
            style={[
              styles.bgPhoto,
              {
                transform: [
                  {
                    scale: sunFlareAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [1.0, 1.045],
                    }),
                  },
                ],
              },
            ]}
          />
        </View>
      )}

      {/* Cloudy / Partly Cloudy: moonlit night clouds vs sunlit silver-lining clouds */}
      {theme.key === 'cloudy' && (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Animated.Image
            source={theme.isNight ? CLOUDY_NIGHT_BG : CLOUDY_BG}
            resizeMode="cover"
            style={[
              styles.bgPhoto,
              {
                transform: [
                  { scale: 1.06 },
                  {
                    translateX: cloudDriftAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [-7, 7],
                    }),
                  },
                ],
              },
            ]}
          />
        </View>
      )}

      {/* Clear Night: real panoramic Milky Way sky + mountain ridge silhouette */}
      {theme.key === 'night' && (
        <Image
          pointerEvents="none"
          source={NIGHT_BG}
          resizeMode="cover"
          style={styles.bgPhoto}
        />
      )}

      {/* Thunderstorm: moody dark storm clouds backdrop */}
      {theme.key === 'storm' && (
        <Image
          pointerEvents="none"
          source={STORM_BG}
          resizeMode="cover"
          style={styles.bgPhoto}
        />
      )}

      {/* Subtle time-of-day atmospheric tint (cloudy sunrise/sunset, snowy night, rainy dawn) */}
      {theme.tintOverlay && (
        <View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { backgroundColor: theme.tintOverlay }]}
        />
      )}

      {/* Sunny (Midday): starburst lens-flare light rays radiating from sun */}
      {theme.key === 'sunny' && !theme.isSunrise && !theme.isSunset && (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.sunburstOrigin,
            {
              opacity: sunFlareAnim.interpolate({
                inputRange: [0, 1],
                outputRange: [0.68, 1],
              }),
              transform: [
                {
                  scale: sunFlareAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0.95, 1.06],
                  }),
                },
              ],
            },
          ]}
        >
          <View
            style={[
              styles.sunFlareCore,
              { backgroundColor: 'rgba(255, 255, 255, 0.55)' },
            ]}
          />
          {SUN_RAYS.map((ray, i) => (
            <View
              key={`ray-${i}`}
              style={[
                styles.sunRayLine,
                {
                  width: ray.length,
                  height: ray.thickness,
                  backgroundColor: '#FEF9C3',
                  opacity: ray.alpha,
                  transform: [{ rotate: ray.deg }],
                },
              ]}
            />
          ))}
        </Animated.View>
      )}

      {/* Thunderstorm real branching lightning bolt + soft sky illumination flash */}
      {theme.key === 'storm' && (
        <>
          <Animated.View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              {
                backgroundColor: '#93C5FD',
                opacity: flashAnim.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0, 0.24],
                }),
              },
            ]}
          />
          <Animated.Image
            pointerEvents="none"
            source={STORM_BOLT}
            resizeMode="cover"
            style={[styles.bgPhoto, { opacity: flashAnim }]}
          />
        </>
      )}

      {/* Rain / Storm: straight slow-motion realistic teardrop rain */}
      {(theme.key === 'rain' || theme.key === 'storm') && (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          {RAIN_DROPS.map((drop, i) => (
            <Animated.View
              key={`r-${i}`}
              style={[
                styles.rainDropWrap,
                {
                  left: drop.left as any,
                  opacity: rainAnims[i].interpolate({
                    inputRange: [0, 0.1, 0.85, 1],
                    outputRange: [0, drop.alpha, drop.alpha * 0.9, 0],
                  }),
                  transform: [
                    {
                      translateY: rainAnims[i].interpolate({
                        inputRange: [0, 1],
                        outputRange: [-18, 128],
                      }),
                    },
                    { scale: drop.scale },
                  ],
                },
              ]}
            >
              <Ionicons
                name="water"
                size={9}
                color={theme.key === 'storm' ? '#BFDBFE' : '#7DD3FC'}
              />
            </Animated.View>
          ))}
        </View>
      )}

      {/* Snow: sparse soft drifting snowflakes */}
      {theme.key === 'snow' && (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          {SNOW_FLAKES.map((flake, i) => (
            <Animated.View
              key={`sn-${i}`}
              style={[
                styles.snowFlake,
                {
                  left: flake.left as any,
                  width: flake.size,
                  height: flake.size,
                  borderRadius: flake.size / 2,
                  opacity: snowAnims[i].interpolate({
                    inputRange: [0, 0.15, 0.85, 1],
                    outputRange: [0, flake.alpha, flake.alpha * 0.75, 0],
                  }),
                  transform: [
                    {
                      translateY: snowAnims[i].interpolate({
                        inputRange: [0, 1],
                        outputRange: [-10, 124],
                      }),
                    },
                    {
                      translateX: snowAnims[i].interpolate({
                        inputRange: [0, 0.5, 1],
                        outputRange: [0, flake.sway, -flake.sway * 0.5],
                      }),
                    },
                  ],
                },
              ]}
            />
          ))}
        </View>
      )}

      {/* Clear Night: calm twinkling stars + smooth shooting star */}
      {theme.key === 'night' && (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          {NIGHT_STARS.map((star, i) => (
            <Animated.View
              key={`st-${i}`}
              style={[
                styles.starDot,
                {
                  left: star.left as any,
                  top: star.top,
                  width: star.size,
                  height: star.size,
                  borderRadius: star.size / 2,
                  opacity: starAnims[i],
                },
              ]}
            />
          ))}
          <Animated.View
            style={[
              styles.shootingStar,
              {
                opacity: shootingStarAnim.interpolate({
                  inputRange: [0, 0.15, 0.7, 1],
                  outputRange: [0, 0.85, 0.45, 0],
                }),
                transform: [
                  {
                    translateX: shootingStarAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [-40, 260],
                    }),
                  },
                  {
                    translateY: shootingStarAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [0, 52],
                    }),
                  },
                  { rotate: '14deg' },
                ],
              },
            ]}
          >
            <View style={styles.shootingStarHead} />
          </Animated.View>
        </View>
      )}

      {/* Top Row: Date + Greeting (left) | Solid Weather Emblem + Temp (right) */}
      <View style={styles.topRow}>
        <View style={styles.textCol}>
          <Text style={[styles.eyebrowText, { color: theme.accent }]} numberOfLines={1}>
            {eyebrowDate} · {solar.eventLabel}
          </Text>
          <Text style={styles.greetingText} numberOfLines={1}>
            {greeting}
            {firstName ? `, ${firstName}` : ''}
          </Text>
          <Text style={styles.subText} numberOfLines={1}>
            {t(theme.greetingSub)}
          </Text>
        </View>

        <View style={styles.weatherRight}>
          <WeatherEmblem theme={theme} />
          <View style={styles.tempWrap}>
            <Text style={styles.tempText}>
              {tempNumber !== null ? `${tempNumber}°` : '--'}
            </Text>
            {tempNumber !== null && <Text style={styles.tempUnit}>C</Text>}
          </View>
        </View>
      </View>

      {/* Hairline Divider + Condition & Micro-Metrics */}
      <View style={styles.metaRow}>
        <Text
          style={[styles.conditionText, { color: '#F1F5F9' }]}
          numberOfLines={1}
        >
          {weather?.conditionLabel
            ? weather.conditionLabel
            : isLoading
              ? t('weather_loading')
              : t('weather_unavailable')}
        </Text>

        <View style={styles.metaStats}>
          {windDisplay && (
            <View style={styles.statItem}>
              <Feather name="wind" size={11} color="rgba(241,245,249,0.68)" />
              <Text style={styles.statText}>{windDisplay}</Text>
            </View>
          )}
          {precipDisplay && (
            <View style={styles.statItem}>
              <Feather
                name="droplet"
                size={11}
                color="rgba(125,211,252,0.88)"
              />
              <Text style={styles.statText}>{precipDisplay}</Text>
            </View>
          )}
          {weather ? (
            <Text style={styles.attributionText}>Open-Meteo</Text>
          ) : null}
        </View>
      </View>

      {/* Severe Caution Banner */}
      {weather?.cautionBanner ? (
        <View style={styles.cautionStrip}>
          <Feather name="alert-triangle" size={12} color="#FDE68A" />
          <Text style={styles.cautionText} numberOfLines={2}>
            {weather.cautionBanner}
          </Text>
        </View>
      ) : null}

      {/* Fog / Mist: real shapeless drifting atmospheric smoke veil OVER texts */}
      {theme.key === 'fog' && (
        <View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, styles.fogOverlay]}
        >
          <Animated.Image
            source={FOG_SMOKE}
            resizeMode="cover"
            style={[
              styles.fogSmokeImg,
              {
                opacity: fogDriftA.interpolate({
                  inputRange: [0, 0.5, 1],
                  outputRange: [0.36, 0.54, 0.36],
                }),
                transform: [
                  { scale: 1.24 },
                  {
                    translateX: fogDriftA.interpolate({
                      inputRange: [0, 1],
                      outputRange: [-28, 28],
                    }),
                  },
                  {
                    translateY: fogDriftA.interpolate({
                      inputRange: [0, 1],
                      outputRange: [18, -14],
                    }),
                  },
                ],
              },
            ]}
          />
          <Animated.Image
            source={FOG_SMOKE}
            resizeMode="cover"
            style={[
              styles.fogSmokeImg,
              {
                opacity: fogDriftB.interpolate({
                  inputRange: [0, 0.5, 1],
                  outputRange: [0.22, 0.38, 0.22],
                }),
                transform: [
                  { scaleX: -1.32 },
                  { scaleY: 1.28 },
                  {
                    translateX: fogDriftB.interpolate({
                      inputRange: [0, 1],
                      outputRange: [24, -24],
                    }),
                  },
                  {
                    translateY: fogDriftB.interpolate({
                      inputRange: [0, 1],
                      outputRange: [22, -16],
                    }),
                  },
                ],
              },
            ]}
          />
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    borderRadius: 22,
    borderWidth: 1,
    paddingHorizontal: 18,
    paddingTop: 15,
    paddingBottom: 13,
    overflow: 'hidden',
    position: 'relative',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.24,
    shadowRadius: 12,
    elevation: 4,
  },
  bgPhoto: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    width: '100%',
    height: '100%',
  },
  fogOverlay: {
    zIndex: 20,
    elevation: 20,
    overflow: 'hidden',
  },
  fogSmokeImg: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    width: '100%',
    height: '100%',
  },
  sunburstOrigin: {
    position: 'absolute',
    right: 48,
    top: 26,
    width: 0,
    height: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sunFlareCore: {
    position: 'absolute',
    width: 34,
    height: 34,
    borderRadius: 17,
  },
  sunRayLine: {
    position: 'absolute',
    borderRadius: 2,
  },
  rainDropWrap: {
    position: 'absolute',
    top: 0,
  },
  snowFlake: {
    position: 'absolute',
    top: 0,
    backgroundColor: '#F0F9FF',
  },
  starDot: {
    position: 'absolute',
    backgroundColor: '#E0E7FF',
  },
  shootingStar: {
    position: 'absolute',
    top: 12,
    left: 0,
    width: 52,
    height: 1.5,
    borderRadius: 1,
    backgroundColor: 'rgba(224, 231, 255, 0.72)',
    justifyContent: 'center',
    alignItems: 'flex-end',
  },
  shootingStarHead: {
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#FFFFFF',
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  textCol: {
    flex: 1,
    minWidth: 0,
  },
  eyebrowText: {
    fontSize: 9.5,
    fontWeight: '700',
    letterSpacing: 1.0,
    opacity: 0.9,
    marginBottom: 2,
  },
  greetingText: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  subText: {
    color: 'rgba(241, 245, 249, 0.72)',
    fontSize: 11.5,
    fontWeight: '400',
    marginTop: 2.5,
  },
  weatherRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  emblemBox: {
    width: 38,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  emblemRainAccent: {
    position: 'absolute',
    bottom: 0,
    right: 3,
  },
  emblemBoltAccent: {
    position: 'absolute',
    bottom: 0,
    right: 11,
  },
  partlyCloudyStack: {
    width: 38,
    height: 34,
    position: 'relative',
  },
  partlySun: {
    position: 'absolute',
    top: 0,
    right: 1,
  },
  partlyCloud: {
    position: 'absolute',
    bottom: -1,
    left: 2,
  },
  tempWrap: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  tempText: {
    color: '#FFFFFF',
    fontSize: 36,
    lineHeight: 40,
    fontWeight: '300',
    letterSpacing: -0.5,
    includeFontPadding: false,
  },
  tempUnit: {
    color: 'rgba(241, 245, 249, 0.72)',
    fontSize: 13,
    lineHeight: 16,
    fontWeight: '600',
    marginTop: 5,
    marginLeft: 2,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255, 255, 255, 0.14)',
  },
  conditionText: {
    fontSize: 12,
    fontWeight: '600',
    flexShrink: 1,
  },
  metaStats: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    flexShrink: 0,
  },
  statItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3.5,
  },
  statText: {
    color: 'rgba(241, 245, 249, 0.78)',
    fontSize: 11,
    fontWeight: '500',
  },
  attributionText: {
    fontSize: 9,
    color: 'rgba(241, 245, 249, 0.45)',
    fontWeight: '500',
  },
  cautionStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: 'rgba(120, 53, 15, 0.85)',
    borderWidth: 1,
    borderColor: '#F59E0B',
  },
  cautionText: {
    flex: 1,
    color: '#FEF3C7',
    fontSize: 11,
    fontWeight: '700',
  },
});

export default WeatherGreetingCard;
