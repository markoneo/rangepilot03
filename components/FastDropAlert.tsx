import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Modal, Platform, StyleSheet, Text, TouchableOpacity, Vibration, View } from 'react-native';
import { useRouter } from 'expo-router';
import { TriangleAlert } from 'lucide-react-native';
import { C, F } from '@/constants/theme';
import * as Trip from '@/utils/tripTracker';
import type { Snapshot } from '@/utils/tripTracker';
import { carAlarm } from '@/modules/range-pilot-car';

/**
 * "Battery dropping fast": the car's battery % is falling much faster than the
 * range allows for (see FAST_DROP_* in utils/trackCore.ts). Meant to be
 * impossible to miss: the whole screen in red, pulsing, with an alarm tone and
 * vibration, on whichever screen of the app is open. It stays until the driver
 * taps one of the two buttons.
 */
export function FastDropAlert() {
  const router = useRouter();
  const [snap, setSnap] = useState<Snapshot | null>(() => Trip.getSnapshot());
  const pulse = useRef(new Animated.Value(0)).current;
  const alarmed = useRef(false);

  useEffect(() => {
    const update = () => setSnap(Trip.getSnapshot());
    const unsub = Trip.subscribe(update);
    const id = setInterval(update, 1000);
    return () => {
      unsub();
      clearInterval(id);
    };
  }, []);

  const drop = snap?.fastDrop ?? null;
  const on = !!drop;

  useEffect(() => {
    if (!on) {
      alarmed.current = false;
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 450, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 450, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ])
    );
    loop.start();
    if (!alarmed.current) {
      alarmed.current = true;
      // the tone goes out on the media channel, so it is heard in the car's speakers when the phone is connected
      carAlarm();
      if (Platform.OS !== 'web') Vibration.vibrate([0, 600, 250, 600, 250, 600, 250, 900]);
    }
    return () => {
      loop.stop();
      if (Platform.OS !== 'web') Vibration.cancel();
    };
  }, [on, pulse]);

  if (!drop || !snap) return null;
  const close = () => Trip.ackFastDrop();

  return (
    <Modal visible transparent={false} animationType="fade" onRequestClose={close} statusBarTranslucent>
      <View style={s.root}>
        <Animated.View style={[s.flash, { opacity: pulse }]} pointerEvents="none" />
        <View style={s.body}>
          <TriangleAlert size={96} color="#fff" strokeWidth={2.4} />
          <Text style={s.title}>BATTERY DROPPING FAST</Text>
          <Text style={s.big}>{Math.round(snap.battery)}%</Text>
          <Text style={s.line}>
            {drop.pct.toFixed(1)}% lost in the last {drop.overKm.toFixed(1)} km
          </Text>
          <Text style={s.advice}>The range can shrink faster than shown. Slow down, turn the heating down and head for a charger.</Text>
        </View>
        <TouchableOpacity
          style={s.primary}
          activeOpacity={0.85}
          onPress={() => {
            close();
            router.push('/chargers' as any);
          }}
        >
          <Text style={s.primaryText}>Find chargers</Text>
        </TouchableOpacity>
        <TouchableOpacity style={s.secondary} activeOpacity={0.8} onPress={close}>
          <Text style={s.secondaryText}>OK, I have seen it</Text>
        </TouchableOpacity>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#B00020', paddingHorizontal: 22, paddingTop: 70, paddingBottom: 40 },
  flash: { ...StyleSheet.absoluteFillObject, backgroundColor: '#FF1F3D' },
  body: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  title: { fontSize: 30, lineHeight: 36, fontFamily: F.display, color: '#fff', textAlign: 'center', marginTop: 14 },
  big: { fontSize: 104, lineHeight: 112, fontFamily: F.display, color: '#fff', letterSpacing: -3 },
  line: { fontSize: 20, fontFamily: F.bold, color: '#fff', textAlign: 'center' },
  advice: { fontSize: 16, lineHeight: 23, fontFamily: F.medium, color: '#fff', opacity: 0.92, textAlign: 'center', marginTop: 10 },
  primary: { height: 64, borderRadius: 18, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  primaryText: { fontSize: 20, fontFamily: F.bold, color: '#B00020' },
  secondary: {
    height: 60,
    borderRadius: 18,
    borderWidth: 2,
    borderColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 12,
  },
  secondaryText: { fontSize: 18, fontFamily: F.bold, color: C.text },
});
