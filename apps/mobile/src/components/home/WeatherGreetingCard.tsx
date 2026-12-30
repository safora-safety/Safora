import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  AppState,
  Easing,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { WeatherConditions } from '@safora/shared-types';
import { Feather } from '../common/Icon';
import { useLanguage } from '../../i18n/LanguageContext';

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
  skyTop: string;
  skyMid: string;
  skyBottom: string;
  horizonTint: string;
  border: string;
  accent: string;
  chipBg: string;
  chipBorder: string;
  moonMaskColor?: string;
  icon: 'cloud-rain' | 'zap' | 'cloud-snow' | 'moon' | 'sun' | 'cloud';
  greetingSub: string;
}

function getGreetingKey(hour: number): string {
  if (hour >= 5 && hour < 12) return 'weather_morning';
  if (hour >= 12 && hour < 17) return 'weather_afternoon';
  if (hour >= 17 && hour < 21) return 'weather_evening';
  return 'weather_night';
}

function isSnowWmoCode(code: unknown): boolean {
  if (typeof code !== 'number' || !Number.isFinite(code)) return false;
  return (code >= 71 && code <= 77) || code === 85 || code === 86;
}

function resolveWeatherTheme(
  weather: WeatherConditions | null,
  hour: number,
): WeatherTheme {
  const label = (weather?.conditionLabel || '').toLowerCase();
  const isNight = hour >= 19 || hour < 5;
  const isGoldenHour = (hour >= 5 && hour < 8) || (hour >= 17 && hour < 19);

  if (label.includes('thunder') || label.includes('storm')) {
    return {
      key: 'storm',
      skyTop: '#050A17',
      skyMid: '#0B1730',
      skyBottom: '#162744',
      horizonTint: 'rgba(96, 165, 250, 0.14)',
      border: 'rgba(147, 197, 253, 0.28)',
      accent: '#93C5FD',
      chipBg: 'rgba(15, 23, 42, 0.56)',
      chipBorder: 'rgba(147, 197, 253, 0.3)',
      icon: 'zap',
      greetingSub: 'weather_sub_storm',
    };
  }

  if (
    label.includes('rain') ||
    label.includes('drizzle') ||
    label.includes('shower')
  ) {
    return {
      key: 'rain',
      skyTop: '#081523',
      skyMid: '#0F2A42',
      skyBottom: '#193E5C',
      horizonTint: 'rgba(56, 189, 248, 0.13)',
      border: 'rgba(125, 211, 252, 0.28)',
      accent: '#7DD3FC',
      chipBg: 'rgba(8, 22, 38, 0.52)',
      chipBorder: 'rgba(125, 211, 252, 0.28)',
      icon: 'cloud-rain',
      greetingSub: 'weather_sub_rain',
    };
  }

  if (
    isSnowWmoCode(weather?.weatherCode) ||
    label.includes('snow') ||
    label.includes('sleet')
  ) {
    return {
      key: 'snow',
      skyTop: '#0B1B31',
      skyMid: '#153254',
      skyBottom: '#294D73',
      horizonTint: 'rgba(224, 242, 254, 0.18)',
      border: 'rgba(186, 230, 253, 0.34)',
      accent: '#E0F2FE',
      chipBg: 'rgba(15, 31, 52, 0.48)',
      chipBorder: 'rgba(224, 242, 254, 0.32)',
      icon: 'cloud-snow',
      greetingSub: 'weather_sub_snow',
    };
  }

  if (
    label.includes('fog') ||
    label.includes('mist') ||
    label.includes('haze')
  ) {
    return {
      key: 'fog',
      skyTop: '#16202C',
      skyMid: '#243242',
      skyBottom: '#364658',
      horizonTint: 'rgba(226, 232, 240, 0.18)',
      border: 'rgba(203, 213, 225, 0.26)',
      accent: '#E2E8F0',
      chipBg: 'rgba(15, 23, 42, 0.44)',
      chipBorder: 'rgba(226, 232, 240, 0.24)',
      icon: 'cloud',
      greetingSub: 'weather_sub_fog',
    };
  }

  if (isNight) {
    return {
      key: 'night',
      skyTop: '#040814',
      skyMid: '#0A1530',
      skyBottom: '#14224A',
      horizonTint: 'rgba(129, 140, 248, 0.14)',
      border: 'rgba(165, 180, 252, 0.25)',
      accent: '#C7D2FE',
      chipBg: 'rgba(10, 18, 42, 0.52)',
      chipBorder: 'rgba(165, 180, 252, 0.26)',
      moonMaskColor: '#0A1530',
      icon: 'moon',
      greetingSub: 'weather_sub_night',
    };
  }

  if (label.includes('clear') || label.includes('sun')) {
    return {
      key: 'sunny',
      skyTop: isGoldenHour ? '#1E3258' : '#0B3568',
      skyMid: isGoldenHour ? '#4C3D5E' : '#185D9C',
      skyBottom: isGoldenHour ? '#9A5B3A' : '#2C82BC',
      horizonTint: isGoldenHour
        ? 'rgba(251, 191, 36, 0.28)'
        : 'rgba(254, 240, 138, 0.16)',
      border: isGoldenHour
        ? 'rgba(253, 186, 116, 0.38)'
        : 'rgba(253, 224, 71, 0.3)',
      accent: '#FDE68A',
      chipBg: 'rgba(15, 23, 42, 0.34)',
      chipBorder: 'rgba(254, 243, 199, 0.28)',
      icon: 'sun',
      greetingSub: 'weather_sub_sunny',
    };
  }

  return {
    key: 'cloudy',
    skyTop: '#0F2238',
    skyMid: '#1C3958',
    skyBottom: '#2B5074',
    horizonTint: 'rgba(186, 230, 253, 0.14)',
    border: 'rgba(186, 230, 253, 0.24)',
    accent: '#BAE6FD',
    chipBg: 'rgba(12, 26, 44, 0.44)',
    chipBorder: 'rgba(186, 230, 253, 0.24)',
    icon: 'cloud',
    greetingSub: 'weather_sub_cloudy',
  };
}

interface WeatherGreetingCardProps {
  userName?: string | null;
  weather: WeatherConditions | null;
  isLoading?: boolean;
}

// 3-depth parallax rain streaks (distant mist drizzle, mid-layer crisp, foreground fast)
const RAIN_STREAKS = [
  { left: '4%', height: 28, width: 1.8, duration: 640, delay: 0, alpha: 0.58, slant: -28 },
  { left: '10%', height: 14, width: 1.0, duration: 1120, delay: 180, alpha: 0.22, slant: -16 },
  { left: '17%', height: 22, width: 1.4, duration: 820, delay: 340, alpha: 0.4, slant: -22 },
  { left: '23%', height: 30, width: 1.8, duration: 600, delay: 90, alpha: 0.56, slant: -30 },
  { left: '29%', height: 12, width: 0.9, duration: 1180, delay: 510, alpha: 0.2, slant: -14 },
  { left: '36%', height: 24, width: 1.5, duration: 780, delay: 250, alpha: 0.44, slant: -24 },
  { left: '43%', height: 15, width: 1.0, duration: 1080, delay: 620, alpha: 0.24, slant: -16 },
  { left: '49%', height: 29, width: 1.8, duration: 620, delay: 140, alpha: 0.55, slant: -29 },
  { left: '56%', height: 19, width: 1.3, duration: 870, delay: 430, alpha: 0.36, slant: -20 },
  { left: '62%', height: 13, width: 0.9, duration: 1150, delay: 70, alpha: 0.22, slant: -15 },
  { left: '68%', height: 26, width: 1.6, duration: 700, delay: 310, alpha: 0.5, slant: -26 },
  { left: '74%', height: 16, width: 1.1, duration: 1010, delay: 540, alpha: 0.26, slant: -18 },
  { left: '80%', height: 28, width: 1.8, duration: 650, delay: 210, alpha: 0.56, slant: -28 },
  { left: '86%', height: 18, width: 1.2, duration: 920, delay: 460, alpha: 0.34, slant: -20 },
  { left: '92%', height: 24, width: 1.5, duration: 760, delay: 120, alpha: 0.44, slant: -24 },
  { left: '97%', height: 14, width: 1.0, duration: 1100, delay: 390, alpha: 0.22, slant: -15 },
];

const RAIN_RIPPLES = [
  { left: '12%', bottom: 5, delay: 160, duration: 1050, size: 16 },
  { left: '34%', bottom: 8, delay: 520, duration: 980, size: 12 },
  { left: '58%', bottom: 4, delay: 80, duration: 1120, size: 18 },
  { left: '79%', bottom: 7, delay: 700, duration: 960, size: 14 },
  { left: '91%', bottom: 5, delay: 350, duration: 1040, size: 11 },
];

// 3-depth snowflakes (soft bokeh background + mid + crisp sparkling foreground)
const SNOW_FLAKES = [
  { left: '5%', size: 7, duration: 3600, delay: 0, sway: 14, alpha: 0.85, blur: false },
  { left: '12%', size: 3, duration: 5400, delay: 420, sway: -8, alpha: 0.36, blur: true },
  { left: '19%', size: 10, duration: 4200, delay: 900, sway: 16, alpha: 0.22, blur: true },
  { left: '26%', size: 5.5, duration: 3900, delay: 220, sway: -12, alpha: 0.78, blur: false },
  { left: '34%', size: 3.5, duration: 5100, delay: 1280, sway: 10, alpha: 0.42, blur: true },
  { left: '41%', size: 6.5, duration: 3400, delay: 680, sway: -14, alpha: 0.88, blur: false },
  { left: '48%', size: 11, duration: 4600, delay: 1650, sway: 12, alpha: 0.18, blur: true },
  { left: '56%', size: 4, duration: 4800, delay: 320, sway: -10, alpha: 0.5, blur: false },
  { left: '63%', size: 6, duration: 3700, delay: 1060, sway: 13, alpha: 0.82, blur: false },
  { left: '70%', size: 3, duration: 5500, delay: 810, sway: -9, alpha: 0.35, blur: true },
  { left: '77%', size: 8, duration: 4100, delay: 1480, sway: 15, alpha: 0.26, blur: true },
  { left: '84%', size: 5, duration: 3800, delay: 560, sway: -11, alpha: 0.76, blur: false },
  { left: '91%', size: 4, duration: 4700, delay: 1920, sway: 9, alpha: 0.54, blur: false },
  { left: '96%', size: 6, duration: 4000, delay: 140, sway: -10, alpha: 0.72, blur: false },
];

// Multi-depth starfield (includes crisp cross-glint hero stars)
const NIGHT_STARS = [
  { left: '8%', top: 14, size: 2.8, duration: 2200, delay: 0, hero: true },
  { left: '16%', top: 44, size: 1.8, duration: 3200, delay: 440, hero: false },
  { left: '24%', top: 20, size: 2, duration: 2800, delay: 780, hero: false },
  { left: '33%', top: 10, size: 3.2, duration: 2400, delay: 200, hero: true },
  { left: '41%', top: 34, size: 1.6, duration: 3600, delay: 1120, hero: false },
  { left: '49%', top: 18, size: 2.2, duration: 2700, delay: 540, hero: false },
  { left: '57%', top: 28, size: 1.5, duration: 3400, delay: 980, hero: false },
  { left: '63%', top: 12, size: 2.6, duration: 2500, delay: 310, hero: true },
  { left: '72%', top: 42, size: 1.8, duration: 3000, delay: 1400, hero: false },
  { left: '12%', top: 76, size: 1.6, duration: 2900, delay: 860, hero: false },
  { left: '39%', top: 72, size: 2, duration: 3100, delay: 620, hero: false },
  { left: '61%', top: 68, size: 1.6, duration: 2600, delay: 1240, hero: false },
];

const SUN_MOTES = [
  { left: '16%', top: 26, size: 6, duration: 4200, delay: 0, alpha: 0.22 },
  { left: '36%', top: 64, size: 4, duration: 3600, delay: 620, alpha: 0.28 },
  { left: '55%', top: 20, size: 8, duration: 4600, delay: 1050, alpha: 0.16 },
  { left: '70%', top: 56, size: 5, duration: 3900, delay: 310, alpha: 0.24 },
  { left: '84%', top: 30, size: 7, duration: 4400, delay: 820, alpha: 0.18 },
];

const FOG_BANKS = [
  { top: -6, width: 300, height: 54, duration: 15000, startX: -70, endX: 160, alpha: 0.2 },
  { top: 26, width: 340, height: 48, duration: 19000, startX: 140, endX: -140, alpha: 0.16 },
  { top: 58, width: 310, height: 46, duration: 17000, startX: -120, endX: 180, alpha: 0.22 },
  { top: 84, width: 360, height: 44, duration: 21000, startX: 100, endX: -160, alpha: 0.18 },
];

const CLOUD_CLUSTERS = [
  { top: -10, scale: 1.05, duration: 18000, startX: -60, endX: 280, alpha: 0.92 },
  { top: 20, scale: 0.82, duration: 24000, startX: 240, endX: -140, alpha: 0.6 },
];

/** Multi-puff volumetric cloud silhouette built from overlapping rounded domes + rim lighting. */
const VolumetricCloud: React.FC<{
  tint: string;
  baseShade: string;
  rimTint: string;
  scale?: number;
}> = ({ tint, baseShade, rimTint, scale = 1 }) => (
  <View
    style={{
      width: 156,
      height: 56,
      transform: [{ scale }],
    }}
  >
    {/* Subtle sunlit top rim glow */}
    <View style={[styles.cloudPuff, { left: 42, top: 2, width: 54, height: 44, backgroundColor: rimTint }]} />
    <View style={[styles.cloudPuff, { left: 82, top: 10, width: 42, height: 36, backgroundColor: rimTint }]} />
    {/* Main volumetric puffs */}
    <View style={[styles.cloudPuff, { left: 10, top: 18, width: 44, height: 32, backgroundColor: tint }]} />
    <View style={[styles.cloudPuff, { left: 40, top: 5, width: 54, height: 44, backgroundColor: tint }]} />
    <View style={[styles.cloudPuff, { left: 78, top: 12, width: 44, height: 36, backgroundColor: tint }]} />
    <View style={[styles.cloudPuff, { left: 106, top: 22, width: 40, height: 28, backgroundColor: tint }]} />
    {/* Shaded cloud underbelly */}
    <View
      style={{
        position: 'absolute',
        left: 12,
        top: 32,
        width: 132,
        height: 20,
        borderRadius: 10,
        backgroundColor: baseShade,
      }}
    />
  </View>
);

export const WeatherGreetingCard: React.FC<WeatherGreetingCardProps> = ({
  userName,
  weather,
  isLoading = false,
}) => {
  const { t } = useLanguage();
  const [hour, setHour] = useState(() => new Date().getHours());
  const greeting = t(getGreetingKey(hour));
  const firstName = useMemo(() => {
    const clean = (userName || '').trim();
    return clean ? clean.split(/\s+/)[0] : '';
  }, [userName]);

  const theme = useMemo(
    () => resolveWeatherTheme(weather, hour),
    [weather, hour],
  );

  const [isAppActive, setIsAppActive] = useState(
    () => AppState.currentState === 'active',
  );

  useEffect(() => {
    const interval = setInterval(() => {
      const currentHour = new Date().getHours();
      setHour(prev => (prev === currentHour ? prev : currentHour));
    }, 60000);
    const sub = AppState.addEventListener('change', nextState => {
      setIsAppActive(nextState === 'active');
      if (nextState === 'active') {
        const currentHour = new Date().getHours();
        setHour(prev => (prev === currentHour ? prev : currentHour));
      }
    });
    return () => {
      clearInterval(interval);
      sub.remove();
    };
  }, []);

  // GPU-accelerated animation drivers
  const rainAnims = useRef(RAIN_STREAKS.map(() => new Animated.Value(0))).current;
  const rippleAnims = useRef(RAIN_RIPPLES.map(() => new Animated.Value(0))).current;
  const snowAnims = useRef(SNOW_FLAKES.map(() => new Animated.Value(0))).current;
  const starAnims = useRef(NIGHT_STARS.map(() => new Animated.Value(0.25))).current;
  const shootingStarAnim = useRef(new Animated.Value(0)).current;
  const fogAnims = useRef(FOG_BANKS.map(() => new Animated.Value(0))).current;
  const cloudAnims = useRef(CLOUD_CLUSTERS.map(() => new Animated.Value(0))).current;
  const sunPulseAnim = useRef(new Animated.Value(0)).current;
  const sunRayShiftAnim = useRef(new Animated.Value(0)).current;
  const moteAnims = useRef(SUN_MOTES.map(() => new Animated.Value(0))).current;
  const flashAnim = useRef(new Animated.Value(0)).current;
  const boltAnim = useRef(new Animated.Value(0)).current;
  const liveDotAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!isAppActive) return;
    const running: Animated.CompositeAnimation[] = [];

    // Subtle breathing glow on the live condition dot
    liveDotAnim.setValue(0);
    const dotLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(liveDotAnim, {
          toValue: 1,
          duration: 1600,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(liveDotAnim, {
          toValue: 0,
          duration: 1600,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    dotLoop.start();
    running.push(dotLoop);

    if (theme.key === 'rain' || theme.key === 'storm') {
      RAIN_STREAKS.forEach((drop, i) => {
        rainAnims[i].setValue(0);
        const loop = Animated.loop(
          Animated.sequence([
            Animated.delay(drop.delay),
            Animated.timing(rainAnims[i], {
              toValue: 1,
              duration: theme.key === 'storm' ? drop.duration * 0.85 : drop.duration,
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

      RAIN_RIPPLES.forEach((ripple, i) => {
        rippleAnims[i].setValue(0);
        const loop = Animated.loop(
          Animated.sequence([
            Animated.delay(ripple.delay),
            Animated.timing(rippleAnims[i], {
              toValue: 1,
              duration: ripple.duration,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: true,
            }),
            Animated.delay(380),
            Animated.timing(rippleAnims[i], {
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

    if (theme.key === 'rain' || theme.key === 'storm' || theme.key === 'cloudy') {
      CLOUD_CLUSTERS.forEach((cloud, i) => {
        cloudAnims[i].setValue(0);
        const loop = Animated.loop(
          Animated.sequence([
            Animated.timing(cloudAnims[i], {
              toValue: 1,
              duration: theme.key === 'storm' ? cloud.duration * 0.72 : cloud.duration,
              easing: Easing.linear,
              useNativeDriver: true,
            }),
            Animated.timing(cloudAnims[i], {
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
      boltAnim.setValue(0);
      const lightning = Animated.loop(
        Animated.sequence([
          Animated.delay(3200),
          Animated.parallel([
            Animated.timing(flashAnim, { toValue: 0.34, duration: 60, useNativeDriver: true }),
            Animated.timing(boltAnim, { toValue: 1, duration: 60, useNativeDriver: true }),
          ]),
          Animated.parallel([
            Animated.timing(flashAnim, { toValue: 0.04, duration: 100, useNativeDriver: true }),
            Animated.timing(boltAnim, { toValue: 0.15, duration: 100, useNativeDriver: true }),
          ]),
          Animated.parallel([
            Animated.timing(flashAnim, { toValue: 0.24, duration: 50, useNativeDriver: true }),
            Animated.timing(boltAnim, { toValue: 0.95, duration: 50, useNativeDriver: true }),
          ]),
          Animated.parallel([
            Animated.timing(flashAnim, { toValue: 0, duration: 360, useNativeDriver: true }),
            Animated.timing(boltAnim, { toValue: 0, duration: 220, useNativeDriver: true }),
          ]),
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
              toValue: 1,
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
          Animated.delay(4600),
          Animated.timing(shootingStarAnim, {
            toValue: 1,
            duration: 850,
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

    if (theme.key === 'sunny' || theme.key === 'night') {
      sunPulseAnim.setValue(0);
      const pulse = Animated.loop(
        Animated.sequence([
          Animated.timing(sunPulseAnim, {
            toValue: 1,
            duration: 3000,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(sunPulseAnim, {
            toValue: 0,
            duration: 3000,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
        ]),
      );
      pulse.start();
      running.push(pulse);
    }

    if (theme.key === 'sunny') {
      sunRayShiftAnim.setValue(0);
      const rays = Animated.loop(
        Animated.sequence([
          Animated.timing(sunRayShiftAnim, {
            toValue: 1,
            duration: 4200,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(sunRayShiftAnim, {
            toValue: 0,
            duration: 4200,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
        ]),
      );
      rays.start();
      running.push(rays);

      SUN_MOTES.forEach((mote, i) => {
        moteAnims[i].setValue(0);
        const loop = Animated.loop(
          Animated.sequence([
            Animated.delay(mote.delay),
            Animated.timing(moteAnims[i], {
              toValue: 1,
              duration: mote.duration,
              easing: Easing.inOut(Easing.ease),
              useNativeDriver: true,
            }),
            Animated.timing(moteAnims[i], {
              toValue: 0,
              duration: mote.duration,
              easing: Easing.inOut(Easing.ease),
              useNativeDriver: true,
            }),
          ]),
        );
        loop.start();
        running.push(loop);
      });
    }

    if (theme.key === 'fog') {
      FOG_BANKS.forEach((bank, i) => {
        fogAnims[i].setValue(0);
        const loop = Animated.loop(
          Animated.sequence([
            Animated.timing(fogAnims[i], {
              toValue: 1,
              duration: bank.duration,
              easing: Easing.inOut(Easing.ease),
              useNativeDriver: true,
            }),
            Animated.timing(fogAnims[i], {
              toValue: 0,
              duration: bank.duration,
              easing: Easing.inOut(Easing.ease),
              useNativeDriver: true,
            }),
          ]),
        );
        loop.start();
        running.push(loop);
      });
    }

    return () => {
      running.forEach(anim => anim.stop());
    };
  }, [
    isAppActive,
    theme.key,
    rainAnims,
    rippleAnims,
    snowAnims,
    starAnims,
    shootingStarAnim,
    fogAnims,
    cloudAnims,
    sunPulseAnim,
    sunRayShiftAnim,
    moteAnims,
    flashAnim,
    boltAnim,
    liveDotAnim,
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
          backgroundColor: theme.skyTop,
          borderColor: theme.border,
        },
      ]}
    >
      {/* Multi-stop Atmospheric Sky Bands */}
      <View
        pointerEvents="none"
        style={[
          styles.skyBandMid,
          { backgroundColor: theme.skyMid },
        ]}
      />
      <View
        pointerEvents="none"
        style={[
          styles.skyBandBottom,
          { backgroundColor: theme.skyBottom },
        ]}
      />
      <View
        pointerEvents="none"
        style={[
          styles.horizonWash,
          { backgroundColor: theme.horizonTint },
        ]}
      />

      {/* Subtle Diagonal Glass Reflection Sheen */}
      <View pointerEvents="none" style={styles.glassSheen} />

      {/* 1. SUNNY DAY: Realistic Multi-Halo Solar Disc + Crepuscular God-Rays */}
      {theme.key === 'sunny' && (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          {/* Outer atmospheric corona */}
          <Animated.View
            style={[
              styles.sunCoronaOuter,
              {
                transform: [
                  {
                    scale: sunPulseAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [0.96, 1.08],
                    }),
                  },
                ],
              },
            ]}
          />
          <Animated.View
            style={[
              styles.sunCoronaMid,
              {
                opacity: sunPulseAnim.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0.65, 1],
                }),
              },
            ]}
          />
          <View style={styles.sunCore} />

          {/* Diagonal volumetric sunbeams */}
          {[
            { right: 20, width: 22, opacity: 0.14, rot: '28deg' },
            { right: 64, width: 34, opacity: 0.1, rot: '34deg' },
            { right: 112, width: 18, opacity: 0.08, rot: '38deg' },
          ].map((ray, i) => (
            <Animated.View
              key={`ray-${i}`}
              style={[
                styles.sunRayShaft,
                {
                  right: ray.right,
                  width: ray.width,
                  opacity: sunRayShiftAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [ray.opacity * 0.65, ray.opacity * 1.35],
                  }),
                  transform: [
                    { rotate: ray.rot },
                    {
                      translateX: sunRayShiftAnim.interpolate({
                        inputRange: [0, 1],
                        outputRange: [0, i % 2 === 0 ? -8 : 6],
                      }),
                    },
                  ],
                },
              ]}
            />
          ))}

          {/* Floating warm bokeh motes */}
          {SUN_MOTES.map((mote, i) => (
            <Animated.View
              key={`mote-${i}`}
              style={[
                styles.sunMote,
                {
                  left: mote.left as any,
                  top: mote.top,
                  width: mote.size,
                  height: mote.size,
                  borderRadius: mote.size / 2,
                  opacity: moteAnims[i].interpolate({
                    inputRange: [0, 0.5, 1],
                    outputRange: [0.06, mote.alpha, 0.06],
                  }),
                  transform: [
                    {
                      translateY: moteAnims[i].interpolate({
                        inputRange: [0, 1],
                        outputRange: [0, -10],
                      }),
                    },
                  ],
                },
              ]}
            />
          ))}
        </View>
      )}

      {/* 2. NIGHT: Realistic Glowing Crescent Moon + Multi-Depth Starfield + Meteor */}
      {theme.key === 'night' && (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          {/* Lunar atmospheric halo */}
          <Animated.View
            style={[
              styles.moonHalo,
              {
                transform: [
                  {
                    scale: sunPulseAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [0.95, 1.07],
                    }),
                  },
                ],
              },
            ]}
          />
          {/* Crescent Moon (bright disc + exact sky-colored shadow cut) */}
          <View style={styles.moonContainer}>
            <View style={styles.moonDisc} />
            <View
              style={[
                styles.moonShadowCut,
                { backgroundColor: theme.moonMaskColor || theme.skyMid },
              ]}
            />
          </View>

          {/* Multi-depth stars */}
          {NIGHT_STARS.map((star, i) => (
            <Animated.View
              key={`star-${i}`}
              style={[
                styles.starWrap,
                {
                  left: star.left as any,
                  top: star.top,
                  opacity: starAnims[i],
                },
              ]}
            >
              <View
                style={{
                  width: star.size,
                  height: star.size,
                  borderRadius: star.size / 2,
                  backgroundColor: star.hero ? '#F8FAFC' : '#CBD5E1',
                }}
              />
              {star.hero && (
                <>
                  <View style={[styles.starFlareH, { width: star.size * 3.8 }]} />
                  <View style={[styles.starFlareV, { height: star.size * 3.8 }]} />
                </>
              )}
            </Animated.View>
          ))}

          {/* Angled shooting star */}
          <Animated.View
            style={[
              styles.shootingStar,
              {
                opacity: shootingStarAnim.interpolate({
                  inputRange: [0, 0.14, 0.72, 1],
                  outputRange: [0, 0.9, 0.45, 0],
                }),
                transform: [
                  {
                    translateX: shootingStarAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [-50, 260],
                    }),
                  },
                  {
                    translateY: shootingStarAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [-4, 58],
                    }),
                  },
                  { rotate: '15deg' },
                ],
              },
            ]}
          >
            <View style={styles.shootingStarHead} />
          </Animated.View>
        </View>
      )}

      {/* 3. VOLUMETRIC CLOUDS (for Cloudy, Rain, Storm) */}
      {(theme.key === 'cloudy' ||
        theme.key === 'rain' ||
        theme.key === 'storm') && (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          {/* Faint peeking sun behind clouds on cloudy days */}
          {theme.key === 'cloudy' && <View style={styles.peekingSunGlow} />}

          {CLOUD_CLUSTERS.map((cloud, i) => {
            const translateX = cloudAnims[i].interpolate({
              inputRange: [0, 1],
              outputRange: [cloud.startX, cloud.endX],
            });
            const tint =
              theme.key === 'storm'
                ? i === 0
                  ? 'rgba(30, 41, 59, 0.78)'
                  : 'rgba(15, 23, 42, 0.65)'
                : theme.key === 'rain'
                  ? i === 0
                    ? 'rgba(51, 78, 104, 0.56)'
                    : 'rgba(30, 58, 86, 0.46)'
                  : i === 0
                    ? 'rgba(203, 213, 225, 0.24)'
                    : 'rgba(186, 230, 253, 0.16)';
            const baseShade =
              theme.key === 'storm'
                ? 'rgba(2, 6, 23, 0.55)'
                : theme.key === 'rain'
                  ? 'rgba(8, 22, 38, 0.36)'
                  : 'rgba(15, 23, 42, 0.14)';
            const rimTint =
              theme.key === 'storm'
                ? 'rgba(147, 197, 253, 0.22)'
                : theme.key === 'rain'
                  ? 'rgba(186, 230, 253, 0.22)'
                  : 'rgba(255, 255, 255, 0.22)';
            return (
              <Animated.View
                key={`vcloud-${i}`}
                style={{
                  position: 'absolute',
                  left: 0,
                  top: cloud.top,
                  opacity: cloud.alpha,
                  transform: [{ translateX }],
                }}
              >
                <VolumetricCloud
                  tint={tint}
                  baseShade={baseShade}
                  rimTint={rimTint}
                  scale={cloud.scale}
                />
              </Animated.View>
            );
          })}
        </View>
      )}

      {/* 4. THUNDERSTORM: Sky Flash + Realistic Jagged Branching Bolt */}
      {theme.key === 'storm' && (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Animated.View
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: '#DBEAFE', opacity: flashAnim },
            ]}
          />
          <Animated.View style={[styles.boltWrap, { opacity: boltAnim }]}>
            <View style={[styles.boltSeg, { top: 4, left: 26, height: 22, transform: [{ rotate: '18deg' }] }]} />
            <View style={[styles.boltSeg, { top: 21, left: 18, height: 26, transform: [{ rotate: '-28deg' }] }]} />
            <View style={[styles.boltSeg, { top: 40, left: 24, height: 32, transform: [{ rotate: '16deg' }] }]} />
            {/* Small secondary branch */}
            <View style={[styles.boltSegThin, { top: 34, left: 32, height: 18, transform: [{ rotate: '-32deg' }] }]} />
          </Animated.View>
        </View>
      )}

      {/* 5. RAIN / STORM: 3-Depth Diagonal Streaks + Surface Ripple Rings */}
      {(theme.key === 'rain' || theme.key === 'storm') && (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          {RAIN_STREAKS.map((drop, i) => {
            const translateY = rainAnims[i].interpolate({
              inputRange: [0, 1],
              outputRange: [-34, 148],
            });
            const translateX = rainAnims[i].interpolate({
              inputRange: [0, 1],
              outputRange: [0, drop.slant],
            });
            const opacity = rainAnims[i].interpolate({
              inputRange: [0, 0.08, 0.88, 1],
              outputRange: [0, drop.alpha, drop.alpha * 0.8, 0],
            });
            return (
              <Animated.View
                key={`rain-${i}`}
                style={[
                  styles.rainStreak,
                  {
                    left: drop.left as any,
                    width: drop.width,
                    height: drop.height,
                    backgroundColor:
                      theme.key === 'storm' ? '#BFDBFE' : '#BAE6FD',
                    opacity,
                    transform: [
                      { translateY },
                      { translateX },
                      { rotate: theme.key === 'storm' ? '18deg' : '13deg' },
                    ],
                  },
                ]}
              />
            );
          })}

          {RAIN_RIPPLES.map((ripple, i) => {
            const scaleX = rippleAnims[i].interpolate({
              inputRange: [0, 1],
              outputRange: [0.35, 2.3],
            });
            const scaleY = rippleAnims[i].interpolate({
              inputRange: [0, 1],
              outputRange: [0.5, 1.35],
            });
            const opacity = rippleAnims[i].interpolate({
              inputRange: [0, 0.2, 1],
              outputRange: [0, 0.5, 0],
            });
            return (
              <Animated.View
                key={`ripple-${i}`}
                style={[
                  styles.rainRipple,
                  {
                    left: ripple.left as any,
                    bottom: ripple.bottom,
                    width: ripple.size,
                    borderColor: theme.accent,
                    opacity,
                    transform: [{ scaleX }, { scaleY }],
                  },
                ]}
              />
            );
          })}
        </View>
      )}

      {/* 6. SNOW: 3-Depth Bokeh & Crisp Flakes + Frosted Bottom Drift */}
      {theme.key === 'snow' && (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <View style={styles.snowFrostBand} />
          {SNOW_FLAKES.map((flake, i) => {
            const translateY = snowAnims[i].interpolate({
              inputRange: [0, 1],
              outputRange: [-18, 146],
            });
            const translateX = snowAnims[i].interpolate({
              inputRange: [0, 0.3, 0.65, 1],
              outputRange: [0, flake.sway, -flake.sway * 0.7, flake.sway * 0.45],
            });
            const opacity = snowAnims[i].interpolate({
              inputRange: [0, 0.14, 0.86, 1],
              outputRange: [0, flake.alpha, flake.alpha * 0.75, 0],
            });
            return (
              <Animated.View
                key={`snow-${i}`}
                style={[
                  styles.snowDot,
                  {
                    left: flake.left as any,
                    width: flake.size,
                    height: flake.size,
                    borderRadius: flake.size / 2,
                    backgroundColor: flake.blur ? '#E0F2FE' : '#FFFFFF',
                    opacity,
                    transform: [{ translateY }, { translateX }],
                  },
                ]}
              />
            );
          })}
        </View>
      )}

      {/* 7. FOG / MIST: Layered Billowing Horizontal Fog Banks */}
      {theme.key === 'fog' && (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          {FOG_BANKS.map((bank, i) => {
            const translateX = fogAnims[i].interpolate({
              inputRange: [0, 1],
              outputRange: [bank.startX, bank.endX],
            });
            return (
              <Animated.View
                key={`fog-${i}`}
                style={[
                  styles.fogBank,
                  {
                    top: bank.top,
                    width: bank.width,
                    height: bank.height,
                    borderRadius: bank.height / 2,
                    opacity: bank.alpha,
                    transform: [{ translateX }],
                  },
                ]}
              />
            );
          })}
        </View>
      )}

      {/* Top Glass Specular Edge Highlight */}
      <View pointerEvents="none" style={styles.topEdgeHighlight} />

      {/* Main Content: Greeting (left) + Hero Temperature Display (right) */}
      <View style={styles.topRow}>
        <View style={styles.textCol}>
          <Text style={styles.greetingText} numberOfLines={1}>
            {greeting}
            {firstName ? `, ${firstName}` : ''}
          </Text>
          <Text style={styles.subText} numberOfLines={1}>
            {weather?.cautionBanner ? weather.cautionBanner : t(theme.greetingSub)}
          </Text>
        </View>

        <View style={styles.tempHeroWrap}>
          <Text style={styles.tempHeroText}>
            {tempNumber !== null ? `${tempNumber}°` : '--'}
          </Text>
          {tempNumber !== null && <Text style={styles.tempUnitText}>C</Text>}
        </View>
      </View>

      {/* Bottom Row: Frosted Condition Chip + Real Wind/Rain Micro-Metrics */}
      <View style={styles.bottomRow}>
        <View
          style={[
            styles.conditionChip,
            {
              backgroundColor: theme.chipBg,
              borderColor: theme.chipBorder,
            },
          ]}
        >
          <Animated.View
            style={[
              styles.conditionDot,
              {
                backgroundColor: theme.accent,
                opacity: liveDotAnim.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0.55, 1],
                }),
                transform: [
                  {
                    scale: liveDotAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [0.85, 1.2],
                    }),
                  },
                ],
              },
            ]}
          />
          <Feather name={theme.icon} size={12} color={theme.accent} />
          <Text
            style={[styles.conditionPillText, { color: '#F8FAFC' }]}
            numberOfLines={1}
          >
            {weather?.conditionLabel
              ? weather.conditionLabel
              : isLoading
                ? t('weather_loading')
                : t('weather_unavailable')}
          </Text>
        </View>

        {windDisplay && (
          <View style={styles.microStat}>
            <Feather name="wind" size={11} color="rgba(241, 245, 249, 0.78)" />
            <Text style={styles.microStatText}>{windDisplay}</Text>
          </View>
        )}

        {precipDisplay && (
          <View style={styles.microStat}>
            <Feather name="droplet" size={11} color="rgba(186, 230, 253, 0.88)" />
            <Text style={styles.microStatText}>{precipDisplay}</Text>
          </View>
        )}

        {weather ? (
          <Text style={styles.attributionText}>Open-Meteo</Text>
        ) : null}
      </View>

      {/* Heavy Rain / Severe Caution Strip */}
      {weather?.cautionBanner ? (
        <View style={styles.cautionStrip}>
          <Feather name="alert-triangle" size={12} color="#FDE68A" />
          <Text style={styles.cautionText} numberOfLines={2}>
            {weather.cautionBanner}
          </Text>
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    borderRadius: 22,
    borderWidth: 1,
    paddingHorizontal: 18,
    paddingVertical: 16,
    overflow: 'hidden',
    position: 'relative',
  },
  skyBandMid: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: '30%',
    height: '45%',
    opacity: 0.72,
  },
  skyBandBottom: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: '48%',
    opacity: 0.86,
  },
  horizonWash: {
    position: 'absolute',
    left: -20,
    right: -20,
    bottom: -24,
    height: 68,
    borderRadius: 100,
  },
  glassSheen: {
    position: 'absolute',
    top: -40,
    left: -40,
    width: 210,
    height: 150,
    borderRadius: 75,
    backgroundColor: 'rgba(255, 255, 255, 0.045)',
    transform: [{ rotate: '-14deg' }],
  },
  topEdgeHighlight: {
    position: 'absolute',
    top: 0,
    left: 20,
    right: 20,
    height: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
  },
  // Sun elements
  sunCoronaOuter: {
    position: 'absolute',
    right: -46,
    top: -54,
    width: 170,
    height: 170,
    borderRadius: 85,
    backgroundColor: 'rgba(253, 224, 71, 0.14)',
  },
  sunCoronaMid: {
    position: 'absolute',
    right: -24,
    top: -32,
    width: 118,
    height: 118,
    borderRadius: 59,
    backgroundColor: 'rgba(251, 191, 36, 0.24)',
  },
  sunCore: {
    position: 'absolute',
    right: 4,
    top: -4,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: 'rgba(254, 249, 195, 0.78)',
    shadowColor: '#FDE68A',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.9,
    shadowRadius: 18,
  },
  sunRayShaft: {
    position: 'absolute',
    top: -30,
    height: 200,
    backgroundColor: 'rgba(254, 249, 195, 0.9)',
  },
  sunMote: {
    position: 'absolute',
    backgroundColor: '#FEF3C7',
  },
  // Moon & stars
  moonHalo: {
    position: 'absolute',
    right: -12,
    top: -18,
    width: 112,
    height: 112,
    borderRadius: 56,
    backgroundColor: 'rgba(199, 210, 254, 0.14)',
  },
  moonContainer: {
    position: 'absolute',
    right: 22,
    top: 10,
    width: 44,
    height: 44,
  },
  moonDisc: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#E0E7FF',
  },
  moonShadowCut: {
    position: 'absolute',
    right: -6,
    top: -7,
    width: 40,
    height: 40,
    borderRadius: 20,
  },
  starWrap: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
  starFlareH: {
    position: 'absolute',
    height: 1,
    backgroundColor: 'rgba(248, 250, 252, 0.7)',
  },
  starFlareV: {
    position: 'absolute',
    width: 1,
    backgroundColor: 'rgba(248, 250, 252, 0.7)',
  },
  shootingStar: {
    position: 'absolute',
    top: 16,
    left: 0,
    width: 58,
    height: 1.5,
    borderRadius: 1,
    backgroundColor: 'rgba(224, 231, 255, 0.7)',
    justifyContent: 'center',
    alignItems: 'flex-end',
  },
  shootingStarHead: {
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#FFFFFF',
  },
  // Volumetric clouds & storm bolt
  cloudPuff: {
    position: 'absolute',
    borderRadius: 999,
  },
  peekingSunGlow: {
    position: 'absolute',
    right: -20,
    top: -24,
    width: 112,
    height: 112,
    borderRadius: 56,
    backgroundColor: 'rgba(253, 230, 138, 0.14)',
  },
  boltWrap: {
    position: 'absolute',
    right: 68,
    top: 4,
    width: 54,
    height: 76,
  },
  boltSeg: {
    position: 'absolute',
    width: 3,
    borderRadius: 1.5,
    backgroundColor: '#F8FAFC',
    shadowColor: '#93C5FD',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 1,
    shadowRadius: 8,
  },
  boltSegThin: {
    position: 'absolute',
    width: 1.5,
    borderRadius: 1,
    backgroundColor: '#DBEAFE',
  },
  // Rain, snow, fog
  rainStreak: {
    position: 'absolute',
    top: 0,
    borderRadius: 1,
  },
  rainRipple: {
    position: 'absolute',
    height: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  snowDot: {
    position: 'absolute',
    top: 0,
  },
  snowFrostBand: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 12,
    backgroundColor: 'rgba(240, 249, 255, 0.14)',
  },
  fogBank: {
    position: 'absolute',
    left: 0,
    backgroundColor: '#CBD5E1',
  },
  // Content typography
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
  greetingText: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
    letterSpacing: -0.25,
    textShadowColor: 'rgba(2, 6, 23, 0.4)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  subText: {
    color: 'rgba(241, 245, 249, 0.86)',
    fontSize: 12,
    fontWeight: '500',
    marginTop: 3,
    textShadowColor: 'rgba(2, 6, 23, 0.3)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2,
  },
  tempHeroWrap: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    flexShrink: 0,
  },
  tempHeroText: {
    color: '#FFFFFF',
    fontSize: 34,
    lineHeight: 38,
    fontWeight: '300',
    letterSpacing: -1.2,
    textShadowColor: 'rgba(2, 6, 23, 0.35)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 6,
  },
  tempUnitText: {
    color: 'rgba(241, 245, 249, 0.72)',
    fontSize: 13,
    fontWeight: '600',
    marginTop: 5,
    marginLeft: -2,
  },
  bottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 13,
  },
  conditionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4.5,
    borderRadius: 999,
    borderWidth: 1,
  },
  conditionDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  conditionPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  microStat: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3.5,
  },
  microStatText: {
    color: 'rgba(241, 245, 249, 0.85)',
    fontSize: 11,
    fontWeight: '600',
  },
  attributionText: {
    fontSize: 9,
    color: 'rgba(241, 245, 249, 0.5)',
    fontWeight: '500',
    marginLeft: 'auto',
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
