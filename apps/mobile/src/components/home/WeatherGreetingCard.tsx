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

type WeatherThemeKey = 'rain' | 'storm' | 'snow' | 'night' | 'sunny' | 'cloudy';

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
      bg: '#0C172B',
      border: 'rgba(96, 165, 250, 0.4)',
      accent: '#60A5FA',
      badgeBg: 'rgba(59, 130, 246, 0.22)',
      orbColor: 'rgba(59, 130, 246, 0.18)',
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
      bg: '#0D2036',
      border: 'rgba(56, 189, 248, 0.36)',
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
      bg: '#0F2440',
      border: 'rgba(186, 230, 253, 0.38)',
      accent: '#BAE6FD',
      badgeBg: 'rgba(186, 230, 253, 0.2)',
      orbColor: 'rgba(186, 230, 253, 0.16)',
      icon: 'cloud-snow',
      greetingSub: 'Cold winter air — stay warm & visible',
    };
  }

  if (isNight) {
    return {
      key: 'night',
      bg: '#0A1226',
      border: 'rgba(129, 140, 248, 0.34)',
      accent: '#A5B4FC',
      badgeBg: 'rgba(99, 102, 241, 0.22)',
      orbColor: 'rgba(129, 140, 248, 0.16)',
      icon: 'moon',
      greetingSub: 'Night hours — prefer well-lit routes',
    };
  }

  if (label.includes('clear') || label.includes('sun')) {
    return {
      key: 'sunny',
      bg: '#1D2033',
      border: 'rgba(251, 191, 36, 0.36)',
      accent: '#FBBF24',
      badgeBg: 'rgba(245, 158, 11, 0.2)',
      orbColor: 'rgba(251, 191, 36, 0.18)',
      icon: 'sun',
      greetingSub: 'Clear skies ahead — have a safe trip',
    };
  }

  return {
    key: 'cloudy',
    bg: '#101E30',
    border: 'rgba(125, 211, 252, 0.3)',
    accent: '#7DD3FC',
    badgeBg: 'rgba(56, 189, 248, 0.16)',
    orbColor: 'rgba(125, 211, 252, 0.13)',
    icon: 'cloud',
    greetingSub: 'Live safety radar active around you',
  };
}

interface WeatherGreetingCardProps {
  userName?: string | null;
  weather: WeatherConditions | null;
  isLoading?: boolean;
}

const RAIN_DROPS = [
  { left: '8%', height: 18, duration: 950, delay: 0 },
  { left: '19%', height: 14, duration: 1150, delay: 320 },
  { left: '31%', height: 20, duration: 880, delay: 180 },
  { left: '43%', height: 15, duration: 1100, delay: 540 },
  { left: '55%', height: 19, duration: 920, delay: 120 },
  { left: '66%', height: 14, duration: 1200, delay: 420 },
  { left: '77%', height: 18, duration: 960, delay: 240 },
  { left: '88%', height: 16, duration: 1050, delay: 620 },
  { left: '94%', height: 14, duration: 900, delay: 380 },
];

const SNOW_FLAKES = [
  { left: '8%', size: 5, duration: 3600, delay: 0, sway: 10 },
  { left: '20%', size: 4, duration: 4200, delay: 600, sway: -12 },
  { left: '34%', size: 6, duration: 3900, delay: 1200, sway: 14 },
  { left: '47%', size: 4, duration: 4500, delay: 300, sway: -10 },
  { left: '60%', size: 5, duration: 3800, delay: 1600, sway: 11 },
  { left: '73%', size: 4, duration: 4300, delay: 900, sway: -14 },
  { left: '84%', size: 6, duration: 3700, delay: 2000, sway: 9 },
  { left: '92%', size: 4, duration: 4100, delay: 450, sway: -9 },
];

const NIGHT_STARS = [
  { left: '14%', top: 14, size: 3, duration: 2200, delay: 0 },
  { left: '30%', top: 34, size: 2.5, duration: 2800, delay: 400 },
  { left: '48%', top: 12, size: 3, duration: 2400, delay: 800 },
  { left: '64%', top: 26, size: 2, duration: 3000, delay: 200 },
  { left: '78%', top: 16, size: 2.5, duration: 2600, delay: 1000 },
  { left: '89%', top: 44, size: 2, duration: 2300, delay: 600 },
  { left: '22%', top: 68, size: 2, duration: 2900, delay: 1200 },
];

const CLOUD_WISPS = [
  { top: 12, width: 96, height: 22, duration: 11000, delay: 0 },
  { top: 46, width: 120, height: 26, duration: 14000, delay: 2500 },
  { top: 74, width: 84, height: 18, duration: 12500, delay: 1200 },
];

export const WeatherGreetingCard: React.FC<WeatherGreetingCardProps> = ({
  userName,
  weather,
  isLoading = false,
}) => {
  const hour = new Date().getHours();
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
    const sub = AppState.addEventListener('change', nextState => {
      setIsAppActive(nextState === 'active');
    });
    return () => sub.remove();
  }, []);

  // GPU-accelerated animated values per weather layer
  const rainAnims = useRef(RAIN_DROPS.map(() => new Animated.Value(0))).current;
  const snowAnims = useRef(SNOW_FLAKES.map(() => new Animated.Value(0))).current;
  const starAnims = useRef(NIGHT_STARS.map(() => new Animated.Value(0.25))).current;
  const cloudAnims = useRef(CLOUD_WISPS.map(() => new Animated.Value(0))).current;
  const sunPulseAnim = useRef(new Animated.Value(0)).current;
  const flashAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!isAppActive) {
      return;
    }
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
            toValue: 0.22,
            duration: 90,
            useNativeDriver: true,
          }),
          Animated.timing(flashAnim, {
            toValue: 0,
            duration: 180,
            useNativeDriver: true,
          }),
          Animated.timing(flashAnim, {
            toValue: 0.14,
            duration: 70,
            useNativeDriver: true,
          }),
          Animated.timing(flashAnim, {
            toValue: 0,
            duration: 280,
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
    }

    if (theme.key === 'sunny') {
      sunPulseAnim.setValue(0);
      const pulse = Animated.loop(
        Animated.sequence([
          Animated.timing(sunPulseAnim, {
            toValue: 1,
            duration: 2800,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(sunPulseAnim, {
            toValue: 0,
            duration: 2800,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
        ]),
      );
      pulse.start();
      running.push(pulse);
    }

    if (theme.key === 'cloudy') {
      CLOUD_WISPS.forEach((cloud, i) => {
        cloudAnims[i].setValue(0);
        const loop = Animated.loop(
          Animated.sequence([
            Animated.delay(cloud.delay),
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
  }, [isAppActive, theme.key, rainAnims, snowAnims, starAnims, cloudAnims, sunPulseAnim, flashAnim]);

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
      <View
        pointerEvents="none"
        style={[
          styles.glowOrb,
          { backgroundColor: theme.orbColor },
        ]}
      />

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

      {/* Animated Falling Rain Drops */}
      {(theme.key === 'rain' || theme.key === 'storm') && (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          {RAIN_DROPS.map((drop, i) => {
            const translateY = rainAnims[i].interpolate({
              inputRange: [0, 1],
              outputRange: [-24, 130],
            });
            const translateX = rainAnims[i].interpolate({
              inputRange: [0, 1],
              outputRange: [0, -18],
            });
            const opacity = rainAnims[i].interpolate({
              inputRange: [0, 0.12, 0.85, 1],
              outputRange: [0, 0.42, 0.35, 0],
            });
            return (
              <Animated.View
                key={`rain-${i}`}
                style={[
                  styles.rainDrop,
                  {
                    left: drop.left as any,
                    height: drop.height,
                    backgroundColor: theme.accent,
                    opacity,
                    transform: [
                      { translateY },
                      { translateX },
                      { rotate: '14deg' },
                    ],
                  },
                ]}
              />
            );
          })}
        </View>
      )}

      {/* Animated Falling & Swaying Snowflakes */}
      {theme.key === 'snow' && (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          {SNOW_FLAKES.map((flake, i) => {
            const translateY = snowAnims[i].interpolate({
              inputRange: [0, 1],
              outputRange: [-14, 128],
            });
            const translateX = snowAnims[i].interpolate({
              inputRange: [0, 0.35, 0.7, 1],
              outputRange: [0, flake.sway, -flake.sway * 0.6, flake.sway * 0.5],
            });
            const opacity = snowAnims[i].interpolate({
              inputRange: [0, 0.15, 0.82, 1],
              outputRange: [0, 0.75, 0.6, 0],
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
                    transform: [{ translateY }, { translateX }],
                  },
                ]}
              />
            );
          })}
        </View>
      )}

      {/* Twinkling Night Stars */}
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
        </View>
      )}

      {/* Gently Pulsing Sun Halo */}
      {theme.key === 'sunny' && (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.sunHalo,
            {
              transform: [
                {
                  scale: sunPulseAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0.92, 1.12],
                  }),
                },
              ],
              opacity: sunPulseAnim.interpolate({
                inputRange: [0, 1],
                outputRange: [0.55, 1],
              }),
            },
          ]}
        />
      )}

      {/* Gently Drifting Cloud Wisps */}
      {theme.key === 'cloudy' && (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          {CLOUD_WISPS.map((cloud, i) => {
            const translateX = cloudAnims[i].interpolate({
              inputRange: [0, 1],
              outputRange: [-130, 380],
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
                    transform: [{ translateX }],
                  },
                ]}
              />
            );
          })}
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
          <Feather name={theme.icon} size={18} color={theme.accent} />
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
          <View style={[styles.conditionDot, { backgroundColor: theme.accent }]} />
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
          <Text
            style={{
              fontSize: 9,
              color: 'rgba(226, 232, 240, 0.55)',
              fontWeight: '500',
              marginLeft: 'auto',
            }}
          >
            Open-Meteo
          </Text>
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
    width: 136,
    height: 136,
    borderRadius: 68,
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
  rainDrop: {
    position: 'absolute',
    top: 0,
    width: 2,
    borderRadius: 1,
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
  cloudWisp: {
    position: 'absolute',
    left: 0,
    backgroundColor: 'rgba(148, 163, 184, 0.11)',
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
