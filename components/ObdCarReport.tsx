import { useEffect, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity } from 'react-native';
import { C, F } from '@/constants/theme';
import { useObd } from '@/hooks/useObd';
import { obdCarReport } from '@/utils/obd';
import { shareText } from '@/utils/shareText';

/**
 * Shown when the car gave no battery % over OBD: lets the driver send what the
 * car did answer, so that car can be looked at and supported.
 */
export function ObdCarReport() {
  const { obd } = useObd();
  const [report, setReport] = useState<string | null>(null);

  useEffect(() => {
    if (obd.status === 'unsupported-car') obdCarReport().then(setReport);
    else setReport(null);
  }, [obd.status]);

  if (obd.status !== 'unsupported-car' || !report) return null;
  return (
    <TouchableOpacity
      activeOpacity={0.75}
      hitSlop={6}
      onPress={() =>
        shareText(`range-pilot-car-report-${new Date().toISOString().slice(0, 10)}.txt`, report, 'Send the car report').catch(() => {})
      }
    >
      <Text style={s.link}>Send a report of what your car answered, so it can be supported</Text>
    </TouchableOpacity>
  );
}

const s = StyleSheet.create({
  link: { fontSize: 13.5, lineHeight: 19, fontFamily: F.semibold, color: C.blue, textDecorationLine: 'underline', paddingVertical: 6 },
});
