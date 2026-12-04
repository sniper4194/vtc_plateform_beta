// Écran d'ouverture « La course », identique à celui du site hopcab.fr (apps/site/splash.js) :
// une pastille parcourt une route, devient le logo, les lettres apparaissent, puis un cercle s'ouvre sur l'application.
// Rien n'est enregistré ; un toucher le passe ; « Réduire les animations » du téléphone le supprime.
import { useEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Image, Platform, Pressable, StyleSheet, View } from "react-native";
import type { LayoutChangeEvent } from "react-native";
import { exitStart, letters, revealRadius, roadPoints, SPLASH_COLORS as C, SPLASH_TIMING as T, STAGE, SYMBOL, SYMBOL_CENTER, WORD } from "./openingSplash";

const symbolImg = require("../assets/splash-symbole.png");
const wordImg = require("../assets/splash-mot.png");
const native = Platform.OS !== "web";
const easeIn = Easing.bezier(0.22, 1, 0.36, 1);
const easeMorph = Easing.bezier(0.65, 0, 0.35, 1);
const easeExit = Easing.bezier(0.86, 0, 0.07, 1);
const HOLE = 10; // rayon du trou au début de l'ouverture

type Props = { readyAt: number | null; onDone: () => void };

export function OpeningSplash({ readyAt, onDone }: Props) {
  const clock = useRef(new Animated.Value(0)).current; // 0 → 1800 ms, linéaire
  const out = useRef(new Animated.Value(0)).current;   // sortie 0 → 1
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [exiting, setExiting] = useState(false);
  const started = useRef(Date.now());
  const finished = useRef(false);

  const pts = useMemo(() => roadPoints(24), []);
  const n = pts.length - 1;

  function finish() {
    if (finished.current) return;
    finished.current = true;
    setExiting(true);
    Animated.timing(out, { toValue: 1, duration: T.out, easing: easeExit, useNativeDriver: false }).start(() => onDone());
  }

  useEffect(() => {
    let cancelled = false;
    AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (cancelled) return;
      if (reduce) { finished.current = true; onDone(); return; }
      Animated.timing(clock, { toValue: T.nominal, duration: T.nominal, easing: Easing.linear, useNativeDriver: native }).start();
    }).catch(() => Animated.timing(clock, { toValue: T.nominal, duration: T.nominal, easing: Easing.linear, useNativeDriver: native }).start());
    // Sortie forcée au plus tard à 3,5 s, sortie comprise.
    const force = setTimeout(finish, T.max - T.out);
    return () => { cancelled = true; clearTimeout(force); };
  }, []);

  // Application prête : on sort dès que l'animation nominale est jouée.
  useEffect(() => {
    if (readyAt === null) return;
    const at = exitStart(readyAt - started.current);
    const t = setTimeout(finish, Math.max(0, at - (Date.now() - started.current)));
    return () => clearTimeout(t);
  }, [readyAt]);

  const range = (a: number, b: number, from: number | string, to: number | string, easing = easeIn) =>
    clock.interpolate({ inputRange: [a, b], outputRange: [from, to] as any, extrapolate: "clamp", easing });

  // Pastille : progression le long de la route, puis transformation en logo.
  const p = clock.interpolate({ inputRange: [T.driveStart, T.driveEnd], outputRange: [0, 1], extrapolate: "clamp", easing: easeIn });
  const steps = pts.map((_, i) => i / n);
  const pillX = p.interpolate({ inputRange: steps, outputRange: pts.map((q) => q.x - 20) });
  const pillY = p.interpolate({ inputRange: steps, outputRange: pts.map((q) => q.y - 8) });
  const pillRot = p.interpolate({ inputRange: steps, outputRange: pts.map((q) => `${q.angle}deg`) });
  const pillOpacity = clock.interpolate({ inputRange: [T.driveStart - 1, T.driveStart, T.morphStart, T.morphEnd], outputRange: [0, 1, 1, 0], extrapolate: "clamp" });
  const pillScaleX = range(T.morphStart, T.morphEnd, 1, 1.8, easeMorph);
  const pillScaleY = range(T.morphStart, T.morphEnd, 1, 5, easeMorph);
  const symbolOpacity = range(T.morphStart, T.morphEnd, 0, 1, easeMorph);
  const symbolScale = range(T.morphStart, T.morphEnd, 0.5, 1, easeMorph);
  const roadOpacity = range(T.morphStart, T.morphEnd, 1, 0, easeMorph);
  const tagOpacity = range(T.breathStart, T.breathEnd, 0, 1, Easing.out(Easing.quad));
  const breath = clock.interpolate({ inputRange: [T.breathStart, (T.breathStart + T.breathEnd) / 2, T.breathEnd], outputRange: [1, 1.02, 1], extrapolate: "clamp" });

  // Route dessinée petit à petit : un segment après l'autre.
  const segments = pts.slice(0, -1).map((a, i) => {
    const b = pts[i + 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const at = T.roadStart + ((T.roadEnd - T.roadStart) * i) / n;
    return { key: i, left: (a.x + b.x) / 2 - len / 2, top: (a.y + b.y) / 2 - 1, width: len + 0.8, rot: `${(Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI}deg`,
      opacity: clock.interpolate({ inputRange: [at, at + (T.roadEnd - T.roadStart) / n], outputRange: [0, 1], extrapolate: "clamp" }) };
  });

  // Ouverture circulaire : un anneau de la couleur du fond dont le trou grandit depuis le centre du logo.
  const geo = size && (() => {
    const left = (size.w - STAGE.width) / 2, top = (size.h - STAGE.height) / 2;
    const cx = left + SYMBOL_CENTER.x, cy = top + SYMBOL_CENTER.y;
    const R = revealRadius(size.w, size.h, cx, cy) + 2;
    return { left, top, cx, cy, R };
  })();
  const contentOpacity = out.interpolate({ inputRange: [0, 0.25], outputRange: [1, 0], extrapolate: "clamp" });
  const ringWidth = geo ? out.interpolate({ inputRange: [0, 1], outputRange: [geo.R - HOLE, 0] }) : 0;
  const ringOpacity = out.interpolate({ inputRange: [0, 0.85, 1], outputRange: [1, 1, 0] });

  return (
    <Pressable onPress={finish} style={StyleSheet.absoluteFill} accessibilityLabel="HopCab, ouverture. Touchez pour passer." onLayout={(e: LayoutChangeEvent) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
      {!exiting && <View style={[StyleSheet.absoluteFill, { backgroundColor: C.bg }]} />}
      {exiting && geo && (
        <Animated.View style={{ pointerEvents: "none", position: "absolute", left: geo.cx - geo.R, top: geo.cy - geo.R, width: geo.R * 2, height: geo.R * 2, borderRadius: geo.R, borderWidth: ringWidth, borderColor: C.bg, opacity: ringOpacity }} />
      )}
      {geo && (
        // Deux couches : la sortie (animée par JavaScript) et la respiration (animée par le téléphone) ne peuvent pas partager une vue.
        <Animated.View style={{ pointerEvents: "none", position: "absolute", left: geo.left, top: geo.top, width: STAGE.width, height: STAGE.height, opacity: exiting ? contentOpacity : 1 }}>
        <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ scale: breath }] }]}>
          <Animated.View style={[StyleSheet.absoluteFill, { opacity: roadOpacity }]}>
            {segments.map((s) => (
              <Animated.View key={s.key} style={{ position: "absolute", left: s.left, top: s.top, width: s.width, height: 2, borderRadius: 1, backgroundColor: C.road, opacity: s.opacity, transform: [{ rotate: s.rot }] }} />
            ))}
          </Animated.View>
          <Animated.View style={{ position: "absolute", left: 0, top: 0, width: 40, height: 16, borderRadius: 8, backgroundColor: C.primary, opacity: pillOpacity,
            shadowColor: C.primary, shadowOpacity: 0.6, shadowRadius: 12, shadowOffset: { width: 0, height: 0 }, elevation: 6,
            transform: [{ translateX: pillX }, { translateY: pillY }, { rotate: pillRot }, { scaleX: pillScaleX }, { scaleY: pillScaleY }] }} />
          <Animated.Image source={symbolImg} resizeMode="contain" style={{ position: "absolute", left: SYMBOL.left, top: SYMBOL.top, width: SYMBOL.width, height: SYMBOL.height, opacity: symbolOpacity, transform: [{ scale: symbolScale }] }} />
          <View style={{ position: "absolute", left: WORD.left, top: WORD.top, height: WORD.height, flexDirection: "row" }}>
            {letters().map((l, i) => {
              const a = T.lettersStart + i * T.stagger;
              const op = range(a, a + T.letterDuration, 0, 1);
              const dy = range(a, a + T.letterDuration, 12, 0);
              return (
                <Animated.View key={i} style={{ width: l.width, height: WORD.height, overflow: "hidden", opacity: op, transform: [{ translateY: dy }] }}>
                  <Image source={wordImg} style={{ position: "absolute", left: -l.x, top: 0, width: WORD.width, height: WORD.height }} />
                </Animated.View>
              );
            })}
          </View>
          <Animated.Text style={{ position: "absolute", left: 0, right: 0, top: 176, textAlign: "center", color: C.muted, fontSize: 15, opacity: tagOpacity }}>
            Hop, votre chauffeur arrive.
          </Animated.Text>
        </Animated.View>
        </Animated.View>
      )}
    </Pressable>
  );
}
