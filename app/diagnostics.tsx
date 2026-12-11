import { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft } from 'lucide-react-native';
import { C, F } from '@/constants/theme';
import { Card, Label } from '@/components/ui';
import { useObd } from '@/hooks/useObd';
import { ObdPicker } from '@/components/ObdPicker';
import { ObdCarReport } from '@/components/ObdCarReport';
import { connectObd, disconnectObd, obdCheckLine, obdOwnPicker } from '@/utils/obd';
import { refreshCarScreen } from '@/utils/carScreen';
import { bgLine } from '@/utils/bgStats';
import {
  allCodes,
  codeArea,
  diagnose,
  lastDiagnosis,
  notMeasured,
  scanBlocked,
  summarize,
  voltageVerdict,
  packSummary,
  type DiagUnit,
  type Diagnosis,
} from '@/utils/carScan';

/**
 * Diagnostics: one read-only check of the car over the OBD adapter, and what
 * it found the last time. All the caution lives in utils/carScan.ts.
 */

const TONE = { ok: C.green, warn: C.amber, bad: C.red };
const TONE_BG = { ok: C.greenDim, warn: C.amberDim, bad: C.redDim };

/**
 * Standard values left out: shown elsewhere (fault codes), of no use on the
 * screen, or counters "since the fault codes were cleared" that cars like the
 * Forthing S7 answer with a fixed number (74 km on two different days).
 */
const HIDDEN = ['01', '1C', '41', '51', '21', '30', '31', '4D', '4E'];

const UNIT_NAMES: Record<string, string> = {
  BMS: 'Battery (BMS)',
  MCU: 'Motor (MCU)',
  PDCU: 'Power distribution (PDCU)',
  VCU: 'Vehicle control (VCU)',
  OBC: 'Charger (OBC)',
  DCDC: '12 V converter (DC/DC)',
};

function unitLabel(u: DiagUnit): string {
  if (u.name) return UNIT_NAMES[u.name.toUpperCase()] ?? u.name;
  return `Unit ${u.address}`;
}

function when(at: number): string {
  const d = new Date(at);
  const p = (n: number) => String(n).padStart(2, '0');
  const sameDay = new Date().toDateString() === d.toDateString();
  return `${sameDay ? 'today' : d.toLocaleDateString()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function unitDetail(u: DiagUnit): string {
  const parts: string[] = [];
  if (u.software) parts.push(`software ${u.software}`);
  if (u.hardware) parts.push(`hardware ${u.hardware}`);
  if (u.built) parts.push(u.built);
  if (!parts.length) return u.codes ? 'answers' : 'answers, gives no name';
  return parts.join(' · ');
}

export default function DiagnosticsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { obd, enabled, supported } = useObd();
  const [picker, setPicker] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [diag, setDiag] = useState<Diagnosis | null>(null);

  const reload = useCallback(() => {
    lastDiagnosis().then(setDiag);
  }, []);
  useEffect(reload, [reload]);

  const blocked = scanBlocked();
  const linked = obd.status === 'connected' || obd.status === 'connecting' || obd.status === 'lost';
  const connect = () => {
    if (enabled || !obdOwnPicker) connectObd();
    else setPicker(true);
  };

  const check = async () => {
    if (busy) return;
    setBusy('Starting…');
    setError(null);
    try {
      setDiag(await diagnose((step) => setBusy(`${step}…`)));
      refreshCarScreen();
    } catch (e: any) {
      setError(e?.message ?? 'The check did not finish.');
    } finally {
      setBusy(null);
    }
  };

  const sum = diag ? summarize(diag) : null;
  const pack = diag?.pack ? packSummary(diag.pack) : null;
  const live = diag ? diag.values.filter((v) => !HIDDEN.includes(v.pid) && !notMeasured(v)) : [];
  const unitVolts = diag?.values.find((v) => v.pid === '42');
  const withCodes = diag ? diag.units.filter((u) => u.codes) : [];

  return (
    <View style={styles.root}>
      <ScrollView
        contentContainerStyle={[styles.container, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 40 }]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()} style={styles.back} activeOpacity={0.7}>
            <ArrowLeft size={22} color={C.textDim} />
          </TouchableOpacity>
          <Text style={styles.title}>Diagnostics</Text>
          <View style={styles.back} />
        </View>

        {sum && diag ? (
          <View style={[styles.verdict, { backgroundColor: TONE_BG[sum.tone], borderColor: TONE[sum.tone] }]}>
            <Text style={[styles.verdictTitle, { color: TONE[sum.tone] }]}>{sum.headline}</Text>
            <Text style={styles.verdictText}>
              {sum.detail} Checked {when(diag.at)}.
            </Text>
          </View>
        ) : (
          <Card>
            <Text style={styles.help}>
              Reads the 12 V battery, the fault codes and the live values from your car over the OBD adapter. It only
              reads; nothing in the car is changed. Car parked and switched on, charging cable unplugged.
            </Text>
          </Card>
        )}

        {!supported ? (
          <Text style={styles.error}>This browser cannot use Bluetooth. Use Chrome on an Android phone, or the app.</Text>
        ) : obd.status === 'connected' ? (
          <TouchableOpacity
            style={[styles.main, (!!busy || !!blocked) && { opacity: 0.5 }]}
            onPress={check}
            disabled={!!busy || !!blocked}
            activeOpacity={0.85}
          >
            <Text style={styles.mainText}>{busy ?? 'Check the car'}</Text>
          </TouchableOpacity>
        ) : linked ? (
          <TouchableOpacity style={styles.second} onPress={disconnectObd} activeOpacity={0.85}>
            <Text style={styles.secondText}>Connecting… (tap to cancel)</Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity style={styles.main} onPress={connect} activeOpacity={0.85}>
            <Text style={styles.mainText}>Connect OBD adapter</Text>
          </TouchableOpacity>
        )}
        {obd.status === 'connected' && blocked && <Text style={styles.note}>{blocked}</Text>}
        {obd.error && !linked && <Text style={styles.error}>{obd.error}</Text>}
        <ObdCarReport />
        {error && <Text style={styles.error}>{error}</Text>}

        {diag && (
          <>
            <Card>
              <Label>12 V battery</Label>
              <Row name="At the OBD socket" value={diag.volts != null ? `${diag.volts.toFixed(1)} V` : 'no reading'} />
              {unitVolts && <Row name="At the control unit" value={unitVolts.value} />}
              {diag.volts != null && (
                <Row name="Verdict" value={voltageVerdict(diag.volts).text} color={TONE[voltageVerdict(diag.volts).tone]} />
              )}
            </Card>

            {pack && (
              <Card>
                <Label>Drive battery</Label>
                <Row name="Cells read" value={`${pack.count}`} />
                <Row name="Highest cell" value={`${pack.high.toFixed(3)} V`} />
                <Row name="Lowest cell" value={`${pack.low.toFixed(3)} V`} />
                <Row name="Difference" value={`${pack.spread} mV`} color={TONE[pack.verdict.tone]} />
                <Row name="Cell balance" value={pack.verdict.text} color={TONE[pack.verdict.tone]} />
                {pack.temp && pack.tempVerdict && (
                  <>
                    <Row
                      name="Battery temperature"
                      value={`${pack.tempVerdict.label} · ${
                        pack.temp.low === pack.temp.high ? `${pack.temp.low} °C` : `${pack.temp.low} to ${pack.temp.high} °C`
                      }`}
                      color={TONE[pack.tempVerdict.tone]}
                    />
                    <Text style={styles.small}>{pack.tempVerdict.text}</Text>
                  </>
                )}
                <Text style={styles.small}>As read at the last check, with the car parked.</Text>
              </Card>
            )}

            <Card>
              <Label>Fault codes</Label>
              {withCodes.length === 0 && <Text style={styles.help}>No control unit gave its fault codes.</Text>}
              {withCodes.map((u) => {
                const c = u.codes!;
                const all = allCodes(c);
                return (
                  <View key={u.address}>
                    <Row
                      name={unitLabel(u)}
                      value={!c.checked ? 'would not say' : all.length ? all.join(', ') : 'None'}
                      color={!c.checked ? C.textDim : c.active.length ? C.red : all.length ? C.amber : C.green}
                    />
                    {all.length > 0 && (
                      <Text style={styles.small}>
                        {c.active.length ? `Active now: ${c.active.join(', ')}. ` : 'Stored, not active now. '}
                        {all.map((code) => `${code}: ${codeArea(code)}`).join('; ')}.
                        {all.some((code) => /^[PCBU][13]/.test(code))
                          ? ' Manufacturer codes: their meaning is not public. Ask a workshop if a warning lamp comes on.'
                          : ''}
                      </Text>
                    )}
                  </View>
                );
              })}
            </Card>

            {live.length > 0 && (
              <Card>
                <Label>Live values</Label>
                <View style={styles.grid}>
                  {live.map((v) => (
                    <View key={v.pid} style={styles.tile}>
                      <Text style={styles.tileName} numberOfLines={1}>
                        {v.name}
                      </Text>
                      <Text style={styles.tileValue} numberOfLines={1}>
                        {v.value}
                      </Text>
                    </View>
                  ))}
                </View>
                <Text style={styles.small}>As read at the last check, with the car parked.</Text>
              </Card>
            )}

            <Card>
              <Label>Control units</Label>
              {diag.units.map((u) => (
                <View key={u.address}>
                  <Row name={unitLabel(u)} value={unitDetail(u)} color={u.codes ? C.text : C.textDim} />
                  {u.part && <Text style={styles.small}>Part {u.part}</Text>}
                </View>
              ))}
            </Card>

            <Text style={styles.foot}>
              {pack
                ? 'Not read on this car yet: battery health (SOH), battery current and heater power.'
                : 'Not read on this car yet: cell voltages, cell temperatures, battery health (SOH) and heater power.'}
            </Text>
          </>
        )}
        {bgLine() && <Text style={{ fontSize: 11.5, lineHeight: 16, fontFamily: F.regular, color: C.textMute, marginTop: 14 }}>{bgLine()}</Text>}
        {diag?.pack && diag.pack.temps.length > 0 && (
          <Text style={{ fontSize: 11.5, lineHeight: 16, fontFamily: F.regular, color: C.textMute, marginTop: 6 }}>
            Battery sensors as sent: {Math.min(...diag.pack.temps)} to {Math.max(...diag.pack.temps)}
          </Text>
        )}
        {obdCheckLine() && <Text style={{ fontSize: 11.5, lineHeight: 16, fontFamily: F.regular, color: C.textMute, marginTop: 6 }}>{obdCheckLine()}</Text>}
      </ScrollView>
      <ObdPicker visible={picker} onClose={() => setPicker(false)} />
    </View>
  );
}

function Row({ name, value, color }: { name: string; value: string; color?: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowName}>{name}</Text>
      <Text style={[styles.rowValue, color ? { color } : null]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  container: { paddingHorizontal: 16, gap: 12 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 20, fontFamily: F.displayBold, color: C.text },
  verdict: { borderWidth: 1, borderRadius: 18, paddingVertical: 16, paddingHorizontal: 18 },
  verdictTitle: { fontSize: 20, fontFamily: F.bold },
  verdictText: { fontSize: 14, fontFamily: F.regular, color: C.text, lineHeight: 20, marginTop: 4 },
  help: { fontSize: 13.5, fontFamily: F.regular, color: C.textDim, lineHeight: 19 },
  note: { fontSize: 13.5, fontFamily: F.medium, color: C.amber, lineHeight: 19 },
  error: { fontSize: 14, fontFamily: F.medium, color: C.red, lineHeight: 20 },
  main: { minHeight: 52, borderRadius: 14, backgroundColor: C.blue, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  mainText: { fontSize: 16, fontFamily: F.bold, color: C.onAccent },
  second: {
    minHeight: 52,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.borderHi,
    backgroundColor: C.cardHi,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  secondText: { fontSize: 15, fontFamily: F.semibold, color: C.text },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 9,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.borderHi,
  },
  rowName: { fontSize: 14.5, fontFamily: F.medium, color: C.textDim, flexShrink: 0 },
  rowValue: { flex: 1, fontSize: 14.5, fontFamily: F.semibold, color: C.text, textAlign: 'right' },
  small: { fontSize: 12.5, fontFamily: F.regular, color: C.textDim, lineHeight: 18, paddingBottom: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
  tile: { width: '48.5%', backgroundColor: C.cardHi, borderRadius: 12, paddingVertical: 10, paddingHorizontal: 12 },
  tileName: { fontSize: 12, fontFamily: F.medium, color: C.textDim },
  tileValue: { fontSize: 19, fontFamily: F.bold, color: C.text, marginTop: 2 },
  foot: { fontSize: 12.5, fontFamily: F.regular, color: C.textMute, lineHeight: 18, paddingHorizontal: 6 },
});
