import { useEffect, useRef, useState } from 'react';
import { Alert, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { C, F } from '@/constants/theme';
import { useObd } from '@/hooks/useObd';
import { obdCarReport, probeSilentCar } from '@/utils/obd';
import { shareText } from '@/utils/shareText';

function confirm(title: string, text: string, yes: string): Promise<boolean> {
  if (Platform.OS === 'web') {
    return Promise.resolve(typeof window !== 'undefined' && window.confirm(`${title}\n\n${text}`));
  }
  return new Promise((resolve) =>
    Alert.alert(title, text, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
      { text: yes, onPress: () => resolve(true) },
    ])
  );
}

/**
 * Shown when the car gave no battery % over OBD: lets the driver send what the
 * car did answer, and run a longer read-only scan, so that car can be looked
 * at and supported.
 */
export function ObdCarReport() {
  const { obd } = useObd();
  const [report, setReport] = useState<string | null>(null);
  const [pct, setPct] = useState<number | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const stop = useRef(false);

  useEffect(() => {
    if (obd.status === 'unsupported-car') obdCarReport().then(setReport);
    else setReport(null);
  }, [obd.status]);

  if (obd.status !== 'unsupported-car' || !report) return null;

  const send = () =>
    shareText(`range-pilot-car-report-${new Date().toISOString().slice(0, 10)}.txt`, report, 'Send the car report').catch(() => {});

  const scan = async () => {
    if (pct != null) {
      stop.current = true;
      return;
    }
    const ok = await confirm(
      'Scan this car?',
      'Takes about 20 minutes. The car must be parked, switched on and not charging; keep the adapter plugged in and the app open.\n\nThe scan only reads values from the car. Nothing is changed, cleared or switched.',
      'Start'
    );
    if (!ok) return;
    stop.current = false;
    setNote(null);
    setPct(0);
    try {
      await probeSilentCar(setPct, () => stop.current);
      setNote('Scan finished. Now send the report.');
    } catch (e: any) {
      setNote(e?.message ?? 'The scan did not finish.');
    } finally {
      setPct(null);
      obdCarReport().then(setReport);
    }
  };

  return (
    <View>
      <TouchableOpacity activeOpacity={0.75} hitSlop={6} onPress={send} disabled={pct != null}>
        <Text style={s.link}>Send a report of what your car answered, so it can be supported</Text>
      </TouchableOpacity>
      <TouchableOpacity activeOpacity={0.75} hitSlop={6} onPress={scan}>
        <Text style={s.link}>
          {pct != null ? `Scanning the car… ${pct} % (tap to stop)` : 'Scan this car for battery data (about 20 minutes)'}
        </Text>
      </TouchableOpacity>
      {note && <Text style={s.note}>{note}</Text>}
    </View>
  );
}

const s = StyleSheet.create({
  link: { fontSize: 13.5, lineHeight: 19, fontFamily: F.semibold, color: C.blue, textDecorationLine: 'underline', paddingVertical: 6 },
  note: { fontSize: 13, lineHeight: 18, fontFamily: F.semibold, color: C.textDim, paddingVertical: 4 },
});
