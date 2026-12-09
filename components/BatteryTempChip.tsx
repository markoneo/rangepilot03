import { Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Thermometer } from 'lucide-react-native';
import { C, F } from '@/constants/theme';
import { COLD_BLUE } from './ColdChip';

export function batteryTempColor(tone: 'ok' | 'warn' | 'bad', shown: number): string {
  if (shown < 20) return COLD_BLUE;
  return tone === 'bad' ? C.red : C.amber;
}

/** "Battery 9 °C · Cold" beside the range ring, when the car gives its battery temperature and it is not OK. */
export function BatteryTempChip({ label, shown, tone, onPress }: { label: string; shown: number; tone: 'ok' | 'warn' | 'bad'; onPress: () => void }) {
  const color = batteryTempColor(tone, shown);
  return (
    <TouchableOpacity style={[s.chip, { backgroundColor: color + '1F' }]} onPress={onPress} activeOpacity={0.75} hitSlop={8}>
      <Thermometer size={14} color={color} strokeWidth={2.4} />
      <Text style={[s.text, { color }]}>
        Battery {Math.round(shown)} °C · {label}
      </Text>
    </TouchableOpacity>
  );
}

const s = StyleSheet.create({
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999, marginLeft: 8 },
  text: { fontFamily: F.semibold, fontSize: 12.5 },
});
