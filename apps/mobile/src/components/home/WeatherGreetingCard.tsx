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
  bg: string;
  border: string;
  accent: string;
  badgeBg: string;
  orbColor: string;
  icon: 'cloud-rain' | 'zap' | 'cloud-snow' | 'moon' | 'sun' | 'cloud';
  greetingSub: string;
}

function getGreeting(hour: number): string {
  if (hour >= 5 && hour < 12) return 'Good Morning';
  if (hour >= 12 && hour < 17) return 'Good Afternoon';
  if (hour >= 17 && hour < 21) return 'Good Evening';
  return 'Good Night';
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

  if (label.includes('thunder') || label.includes('storm')) {
    return {
      key: 'storm',
      bg: '#091326',
      border: 'rgba(96, 165, 250, 0.44)',
      accent: '#60A5FA',
      badgeBg: 'rgba(59, 130, 246, 0.22)',
      orbColor: 'rgba(59, 130, 246, 0.2)',
      icon: 'zap',
      greetingSub: 'Stormy conditions nearby — travel safely',
    };
  }

  if (
    label.includes('rain') ||
    label.includes('drizzle') ||
    label.includes('shower')
  ) {
    return {
      key: 'rain',
      bg: '#0C1E35',
      border: 'rgba(56, 189, 248, 0.38)',
      accent: '#38BDF8',
      badgeBg: 'rgba(56, 189, 248, 0.2)',
      orbColor: 'rgba(56, 189, 248, 0.16)',
      icon: 'cloud-rain',
      greetingSub: 'Rainy weather — watch for waterlogging',
    };
  }

  if (
    isSnowWmoCode(weather?.weatherCode) ||
    label.includes('snow') ||
    label.includes('sleet')
  ) {
    return {
      key: 'snow',
      bg: '#0F2542',
      border: 'rgba(186, 230, 253, 0.42)',
      accent: '#BAE6FD',
      badgeBg: 'rgba(186, 230, 253, 0.2)',
      orbColor: 'rgba(186, 230, 253, 0.18)',
      icon: 'cloud-snow',
      greetingSub: 'Cold winter air — stay warm & visible',
    };
  }

  if (
    label.includes('fog') ||
    label.includes('mist') ||
    label.includes('haze')
  ) {
    return {
      key: 'fog',
      bg: '#16202E',
      border: 'rgba(148, 163, 184, 0.38)',
      accent: '#CBD5E1',
      badgeBg: 'rgba(148, 163, 184, 0.2)',
      orbColor: 'rgba(203, 213, 225, 0.12)',
      icon: 'cloud',
      greetingSub: 'Low visibility nearby — take care on roads',
    };
  }

  if (isNight) {
    return {
      key: 'night',
      bg: '#091124',
      border: 'rgba(129, 140, 248, 0.36)',
      accent: '#A5B4FC',
      badgeBg: 'rgba(99, 102, 241, 0.22)',
      orbColor: 'rgba(129, 140, 248, 0.18)',
      icon: 'moon',
      greetingSub: 'Night hours — prefer well-lit routes',
    };
  }

  if (label.includes('clear') || label.includes('sun')) {
    return {
      key: 'sunny',
      bg: '#1D2033',
      border: 'rgba(251, 191, 36, 0.4)',
      accent: '#FBBF24',
      badgeBg: 'rgba(245, 158, 11, 0.2)',
      orbColor: 'rgba(251, 191, 36, 0.2)',
      icon: 'sun',
      greetingSub: 'Clear skies ahead — have a safe trip',
    };
  }

  return {
    key: 'cloudy',
    bg: '#101E30',
    border: 'rgba(125, 211, 252, 0.32)',
    accent: '#7DD3FC',
    badgeBg: 'rgba(56, 189, 248, 0.16)',
    orbColor: 'rgba(125, 211, 252, 0.14)',
    icon: 'cloud',
    greetingSub: 'Live safety radar active around you',
  };
}

interface WeatherGreetingCardProps {
  userName?: string | null;
  weather: WeatherConditions | null;
  isLoading?: boolean;
}

// Two-depth raindrop layers (foreground bright + background soft)
const RAIN_DROPS = [
  { left: '5%', height: 22, width: 2.2, duration: 760, delay: 0, alpha: 0.55 },
  { left: '13%', height: 15, width: 1.5, duration: 1050, delay: 210, alpha: 0.28 },
  { left: '22%', height: 24, width: 2, duration: 720, delay: 420, alpha: 0.5 },
  { left: '30%', height: 14, width: 1.5, duration: 1120, delay: 140, alpha: 0.26 },
  { left: '38%', height: 20, width: 2.2, duration: 800, delay: 560, alpha: 0.52 },
  { left: '47%', height: 16, width: 1.5, duration: 1020, delay: 300, alpha: 0.3 },
  { left: '55%', height: 23, width: 2, duration: 740, delay: 80, alpha: 0.52 },
  { left: '63%', height: 15, width: 1.5, duration: 1100, delay: 470, alpha: 0.26 },
  { left: '71%', height: 21, width: 2.2, duration: 780, delay: 190, alpha: 0.5 },
  { left: '79%', height: 14, width: 1.5, duration: 1060, delay: 620, alpha: 0.28 },
  { left: '86%', height: 22, width: 2, duration: 750, delay: 350, alpha: 0.5 },
  { left: '94%', height: 16, width: 1.5, duration: 990, delay: 510, alpha: 0.3 },
];

const RAIN_SPLASHES = [
  { left: '16%', delay: 200, duration: 900 },
  { left: '42%', delay: 550, duration: 860 },
  { left: '68%', delay: 100, duration: 940 },
  { left: '88%', delay: 720, duration: 880 },
];

// Two-depth drifting snowflakes
const SNOW_FLAKES = [
  { left: '6%', size: 6, duration: 3400, delay: 0, sway: 12, alpha: 0.85 },
  { left: '15%', size: 3.5, duration: 4800, delay: 420, sway: -9, alpha: 0.48 },
  { left: '24%', size: 5.5, duration: 3700, delay: 980, sway: 14, alpha: 0.8 },
  { left: '33%', size: 4, duration: 4500, delay: 210, sway: -11, alpha: 0.52 },
  { left: '42%', size: 6.5, duration: 3200, delay: 1400, sway: 10, alpha: 0.85 },
  { left: '51%', size: 3.5, duration: 5000, delay: 680, sway: -13, alpha: 0.45 },
  { left: '60%', size: 5, duration: 3800, delay: 1750, sway: 11, alpha: 0.78 },
  { left: '69%', size: 4, duration: 4400, delay: 350, sway: -12, alpha: 0.5 },
  { left: '78%', size: 6, duration: 3500, delay: 1120, sway: 13, alpha: 0.82 },
  { left: '86%', size: 3.5, duration: 4700, delay: 800, sway: -10, alpha: 0.48 },
  { left: '93%', size: 5, duration: 3900, delay: 1950, sway: 9, alpha: 0.72 },
];

const NIGHT_STARS = [
  { left: '10%', top: 14, size: 3, duration: 2100, delay: 0 },
  { left: '24%', top: 38, size: 2.2, duration: 2900, delay: 360 },
  { left: '38%', top: 10, size: 3.2, duration: 2300, delay: 780 },
  { left: '52%', top: 26, size: 2, duration: 3100, delay: 180 },
  { left: '65%', top: 12, size: 2.6, duration: 2500, delay: 940 },
  { left: '76%', top: 30, size: 2.2, duration: 2700, delay: 480 },
  { left: '88%', top: 18, size: 2.8, duration: 2200, delay: 1150 },
  { left: '18%', top: 72, size: 2, duration: 2800, delay: 1320 },
  { left: '71%', top: 68, size: 2.2, duration: 2600, delay: 620 },
];

const SUN_MOTES = [
  { left: '18%', top: 22, size: 4, duration: 3800, delay: 0 },
  { left: '44%', top: 58, size: 3, duration: 4200, delay: 600 },
  { left: '68%', top: 28, size: 4.5, duration: 3600, delay: 1100 },
  { left: '82%', top: 64, size: 3.5, duration: 4000, delay: 300 },
];

const CLOUD_WISPS = [
  { top: 10, width: 130, height: 26, duration: 12000, startX: -40, endX: 340, bob: 4 },
  { top: 44, width: 160, height: 32, duration: 16000, startX: 80, endX: -180, bob: -3 },
  { top: 76, width: 115, height: 22, duration: 14000, startX: -100, endX: 360, bob: 3 },
];

export const WeatherGreetingCard: React.FC<WeatherGreetingCardProps> = ({
  userName,
  weather,
  isLoading = false,
}) => {
  const [hour, setHour] = useState(() => new Date().getHours());
  const greeting = getGreeting(hour);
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

  // GPU-accelerated animated values per weather layer
  const rainAnims = useRef(RAIN_DROPS.map(() => new Animated.Value(0))).current;
  const splashAnims = useRef(
    RAIN_SPLASHES.map(() => new Animated.Value(0)),
  ).current;
  const snowAnims = useRef(SNOW_FLAKES.map(() => new Animated.Value(0))).current;
  const starAnims = useRef(
    NIGHT_STARS.map(() => new Animated.Value(0.25)),
  ).current;
  const shootingStarAnim = useRef(new Animated.Value(0)).current;
  const cloudAnims = useRef(CLOUD_WISPS.map(() => new Animated.Value(0))).current;
  const sunPulseAnim = useRef(new Animated.Value(0)).current;
  const sunRotateAnim = useRef(new Animated.Value(0)).current;
  const moteAnims = useRef(SUN_MOTES.map(() => new Animated.Value(0))).current;
  const flashAnim = useRef(new Animated.Value(0)).current;
  const iconBobAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!isAppActive) {
      return;
    }
    const running: Animated.CompositeAnimation[] = [];

    // Gentle living micro-bob on the weather badge icon
    iconBobAnim.setValue(0);
    const bobLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(iconBobAnim, {
          toValue: 1,
          duration: theme.key === 'storm' ? 1400 : 2400,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(iconBobAnim, {
          toValue: 0,
          duration: theme.key === 'storm' ? 1400 : 2400,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    bobLoop.start();
    running.push(bobLoop);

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

      RAIN_SPLASHES.forEach((splash, i) => {
        splashAnims[i].setValue(0);
        const loop = Animated.loop(
          Animated.sequence([
            Animated.delay(splash.delay),
            Animated.timing(splashAnims[i], {
              toValue: 1,
              duration: splash.duration,
              easing: Easing.out(Easing.quad),
              useNativeDriver: true,
            }),
            Animated.delay(450),
            Animated.timing(splashAnims[i], {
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
          Animated.delay(3400),
          Animated.timing(flashAnim, {
            toValue: 0.28,
            duration: 80,
            useNativeDriver: true,
          }),
          Animated.timing(flashAnim, {
            toValue: 0,
            duration: 140,
            useNativeDriver: true,
          }),
          Animated.timing(flashAnim, {
            toValue: 0.18,
            duration: 60,
            useNativeDriver: true,
          }),
          Animated.timing(flashAnim, {
            toValue: 0,
            duration: 320,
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
              toValue: 0.95,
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
          Animated.delay(4500),
          Animated.timing(shootingStarAnim, {
            toValue: 1,
            duration: 900,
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
      sunPulseAnim.setValue(0);
      const pulse = Animated.loop(
        Animated.sequence([
          Animated.timing(sunPulseAnim, {
            toValue: 1,
            duration: 2600,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(sunPulseAnim, {
            toValue: 0,
            duration: 2600,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
        ]),
      );
      pulse.start();
      running.push(pulse);

      sunRotateAnim.setValue(0);
      const spin = Animated.loop(
        Animated.timing(sunRotateAnim, {
          toValue: 1,
          duration: 18000,
          easing: Easing.linear,
          useNativeDriver: true,
        }),
      );
      spin.start();
      running.push(spin);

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

    if (theme.key === 'cloudy' || theme.key === 'fog' || theme.key === 'storm') {
      CLOUD_WISPS.forEach((cloud, i) => {
        cloudAnims[i].setValue(0);
        const loop = Animated.loop(
          Animated.sequence([
            Animated.timing(cloudAnims[i], {
              toValue: 1,
              duration: cloud.duration,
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

    return () => {
      running.forEach(anim => anim.stop());
    };
  }, [
    isAppActive,
    theme.key,
    rainAnims,
    splashAnims,
    snowAnims,
    starAnims,
    shootingStarAnim,
    cloudAnims,
    sunPulseAnim,
    sunRotateAnim,
    moteAnims,
    flashAnim,
    iconBobAnim,
  ]);

  const iconTranslateY = iconBobAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, -2.5],
  });
  const sunRotation = sunRotateAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });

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
      {/* Decorative Ambient Glow Orb */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.glowOrb,
          {
            backgroundColor: theme.orbColor,
            transform: [
              {
                scale: sunPulseAnim.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0.95, 1.08],
                }),
              },
            ],
          },
        ]}
      />

      {/* Drifting Clouds / Fog Mist Banks */}
      {(theme.key === 'cloudy' ||
        theme.key === 'fog' ||
        theme.key === 'storm') && (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          {CLOUD_WISPS.map((cloud, i) => {
            const translateX = cloudAnims[i].interpolate({
              inputRange: [0, 1],
              outputRange: [cloud.startX, cloud.endX],
            });
            const translateY = cloudAnims[i].interpolate({
              inputRange: [0, 0.5, 1],
              outputRange: [0, cloud.bob, 0],
            });
            return (
              <Animated.View
                key={`cloud-${i}`}
                style={[
                  styles.cloudWisp,
                  {
                    top: cloud.top,
                    width: cloud.width,
                    height: cloud.height,
                    borderRadius: cloud.height / 2,
                    backgroundColor:
                      theme.key === 'fog'
                        ? 'rgba(203, 213, 225, 0.14)'
                        : theme.key === 'storm'
                          ? 'rgba(59, 130, 246, 0.11)'
                          : 'rgba(148, 163, 184, 0.12)',
                    transform: [{ translateX }, { translateY }],
                  },
                ]}
              />
            );
          })}
        </View>
      )}

      {/* Storm Lightning Flash Overlay */}
      {theme.key === 'storm' && (
        <Animated.View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: '#DBEAFE', opacity: flashAnim },
          ]}
        />
      )}

      {/* Two-Depth Falling Rain Drops + Ground Splash Ripples */}
      {(theme.key === 'rain' || theme.key === 'storm') && (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          {RAIN_DROPS.map((drop, i) => {
            const translateY = rainAnims[i].interpolate({
              inputRange: [0, 1],
              outputRange: [-28, 136],
            });
            const translateX = rainAnims[i].interpolate({
              inputRange: [0, 1],
              outputRange: [0, -24],
            });
            const opacity = rainAnims[i].interpolate({
              inputRange: [0, 0.1, 0.85, 1],
              outputRange: [0, drop.alpha, drop.alpha * 0.85, 0],
            });
            return (
              <Animated.View
                key={`rain-${i}`}
                style={[
                  styles.rainDrop,
                  {
                    left: drop.left as any,
                    width: drop.width,
                    height: drop.height,
                    backgroundColor: theme.accent,
                    opacity,
                    transform: [
                      { translateY },
                      { translateX },
                      { rotate: '15deg' },
                    ],
                  },
                ]}
              />
            );
          })}

          {RAIN_SPLASHES.map((splash, i) => {
            const scaleX = splashAnims[i].interpolate({
              inputRange: [0, 1],
              outputRange: [0.3, 2.2],
            });
            const opacity = splashAnims[i].interpolate({
              inputRange: [0, 0.25, 1],
              outputRange: [0, 0.5, 0],
            });
            return (
              <Animated.View
                key={`splash-${i}`}
                style={[
                  styles.rainSplash,
                  {
                    left: splash.left as any,
                    borderColor: theme.accent,
                    opacity,
                    transform: [{ scaleX }],
                  },
                ]}
              />
            );
          })}
        </View>
      )}

      {/* Two-Depth Falling & Swaying Snowflakes */}
      {theme.key === 'snow' && (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          {SNOW_FLAKES.map((flake, i) => {
            const translateY = snowAnims[i].interpolate({
              inputRange: [0, 1],
              outputRange: [-16, 134],
            });
            const translateX = snowAnims[i].interpolate({
              inputRange: [0, 0.3, 0.65, 1],
              outputRange: [0, flake.sway, -flake.sway * 0.65, flake.sway * 0.5],
            });
            const scale = snowAnims[i].interpolate({
              inputRange: [0, 0.5, 1],
              outputRange: [0.85, 1.15, 0.9],
            });
            const opacity = snowAnims[i].interpolate({
              inputRange: [0, 0.12, 0.84, 1],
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
                    opacity,
                    transform: [{ translateY }, { translateX }, { scale }],
                  },
                ]}
              />
            );
          })}
        </View>
      )}

      {/* Twinkling Night Stars + Occasional Shooting Star */}
      {theme.key === 'night' && (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          {NIGHT_STARS.map((star, i) => (
            <Animated.View
              key={`star-${i}`}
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
                  outputRange: [0, 0.85, 0.5, 0],
                }),
                transform: [
                  {
                    translateX: shootingStarAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [-30, 260],
                    }),
                  },
                  {
                    translateY: shootingStarAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [0, 48],
                    }),
                  },
                  { rotate: '12deg' },
                ],
              },
            ]}
          />
        </View>
      )}

      {/* Rotating Sunbeams + Breathing Halo + Floating Warm Motes */}
      {theme.key === 'sunny' && (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Animated.View
            style={[
              styles.sunRayRing,
              { transform: [{ rotate: sunRotation }] },
            ]}
          />
          <Animated.View
            style={[
              styles.sunHalo,
              {
                transform: [
                  {
                    scale: sunPulseAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [0.9, 1.15],
                    }),
                  },
                ],
                opacity: sunPulseAnim.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0.5, 1],
                }),
              },
            ]}
          />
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
                    outputRange: [0.15, 0.55, 0.15],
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

      {/* Main Content Row */}
      <View style={styles.topRow}>
        <View style={styles.textCol}>
          <Text style={styles.greetingText} numberOfLines={1}>
            {greeting}
            {firstName ? `, ${firstName}` : ''}
          </Text>
          <Text style={styles.subText} numberOfLines={1}>
            {weather?.cautionBanner ? weather.cautionBanner : theme.greetingSub}
          </Text>
        </View>

        <View
          style={[
            styles.weatherBadge,
            {
              backgroundColor: theme.badgeBg,
              borderColor: theme.border,
            },
          ]}
        >
          <Animated.View style={{ transform: [{ translateY: iconTranslateY }] }}>
            <Feather name={theme.icon} size={18} color={theme.accent} />
          </Animated.View>
          <Text style={[styles.tempText, { color: '#F8FAFC' }]}>
            {typeof weather?.temperatureC === 'number' &&
            Number.isFinite(weather.temperatureC)
              ? `${Math.round(weather.temperatureC) || 0}°C`
              : '--'}
          </Text>
        </View>
      </View>

      {/* Bottom Row: Weather Condition Label */}
      <View style={styles.bottomRow}>
        <View
          style={[
            styles.conditionChip,
            {
              backgroundColor: 'rgba(15, 23, 42, 0.52)',
              borderColor: theme.border,
            },
          ]}
        >
          <View
            style={[styles.conditionDot, { backgroundColor: theme.accent }]}
          />
          <Text
            style={[styles.conditionPillText, { color: theme.accent }]}
            numberOfLines={1}
          >
            {weather?.conditionLabel
              ? weather.conditionLabel
              : isLoading
                ? 'Loading weather...'
                : 'Weather unavailable'}
          </Text>
        </View>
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
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 15,
    overflow: 'hidden',
    position: 'relative',
  },
  glowOrb: {
    position: 'absolute',
    right: -28,
    top: -32,
    width: 138,
    height: 138,
    borderRadius: 69,
  },
  sunRayRing: {
    position: 'absolute',
    right: -34,
    top: -42,
    width: 142,
    height: 142,
    borderRadius: 71,
    borderWidth: 2,
    borderStyle: 'dashed',
    borderColor: 'rgba(251, 191, 36, 0.24)',
  },
  sunHalo: {
    position: 'absolute',
    right: -22,
    top: -30,
    width: 118,
    height: 118,
    borderRadius: 59,
    borderWidth: 14,
    borderColor: 'rgba(251, 191, 36, 0.16)',
  },
  sunMote: {
    position: 'absolute',
    backgroundColor: '#FDE68A',
  },
  rainDrop: {
    position: 'absolute',
    top: 0,
    borderRadius: 1,
  },
  rainSplash: {
    position: 'absolute',
    bottom: 6,
    width: 10,
    height: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  snowDot: {
    position: 'absolute',
    top: 0,
    backgroundColor: '#E0F2FE',
  },
  starDot: {
    position: 'absolute',
    backgroundColor: '#E0E7FF',
  },
  shootingStar: {
    position: 'absolute',
    top: 14,
    left: 0,
    width: 46,
    height: 1.5,
    borderRadius: 1,
    backgroundColor: '#C7D2FE',
  },
  cloudWisp: {
    position: 'absolute',
    left: 0,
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
  greetingText: {
    color: '#F8FAFC',
    fontSize: 18,
    fontWeight: '900',
    letterSpacing: -0.2,
  },
  subText: {
    color: '#CBD5E1',
    fontSize: 12,
    fontWeight: '500',
    marginTop: 2,
  },
  weatherBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 14,
    borderWidth: 1,
    flexShrink: 0,
  },
  tempText: {
    fontSize: 15,
    fontWeight: '900',
  },
  bottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 12,
  },
  conditionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  conditionDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  conditionPillText: {
    fontSize: 11.5,
    fontWeight: '800',
  },
  attributionText: {
    fontSize: 9,
    color: 'rgba(226, 232, 240, 0.55)',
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
