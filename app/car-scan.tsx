import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Platform, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft } from 'lucide-react-native';
import { C, F } from '@/constants/theme';
import { Card, Label } from '@/components/ui';
import { useObd } from '@/hooks/useObd';
import { ObdPicker } from '@/components/ObdPicker';
import { connectObd, disconnectObd, obdOwnPicker } from '@/utils/obd';
import {
  BLOCKS,
  allCodes,
  clearCodes,
  codeArea,
  findUnits,
  getScanUnit,
  listenOnly,
  readCodes,
  readVoltage,
  resetScanProgress,
  scanBlock,
  scanBlocked,
  scanProgress,
  scanReport,
  setScanUnit,
  standardValues,
  type FaultCodes,
  type Heard,
  type Hit,
  type StdValue,
  type UnitInfo,
} from '@/utils/carScan';

/**
 * Car data scan (test tool, opened by holding the "Settings" title).
 * Finds out what else the car tells over the OBD adapter. All the caution
 * lives in utils/carScan.ts; this screen only runs one step at a time.
 */

function confirm(title: string, text: string, yes: string): Promise<boolean> {
  if (Platform.OS === 'web') {
    return Promise.resolve(typeof window !== 'undefined' && window.confirm(`${title}\n\n${text}`));
  }
  return new Promise((resolve) => {
    Alert.alert(title, text, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
      { text: yes, onPress: () => resolve(true) },
    ]);
  });
}

async function share(text: string) {
  const name = `range-pilot-car-scan-${new Date().toISOString().slice(0, 10)}.txt`;
  if (Platform.OS === 'web') {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return;
  }
  const FileSystem = await import('expo-file-system/legacy');
  const Sharing = await import('expo-sharing');
  const uri = `${FileSystem.cacheDirectory}${name}`;
  await FileSystem.writeAsStringAsync(uri, text);
  await Sharing.shareAsync(uri, { mimeType: 'text/plain', dialogTitle: 'Send the car data scan' });
}

/** What a 12 V reading at the OBD socket says. */
function voltageVerdict(v: number): { text: string; color: string } {
  if (v >= 13.2) return { text: 'Being charged by the car. Fine.', color: C.green };
  if (v >= 12.3) return { text: 'Fine.', color: C.green };
  if (v >= 11.9) return { text: 'A little low. Worth watching.', color: C.amber };
  return { text: 'Low. Have the 12 V battery checked.', color: C.red };
}

export default function CarScanScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { obd, enabled, supported } = useObd();
  const [picker, setPicker] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [volts, setVolts] = useState<number | null | undefined>(undefined);
  const [heard, setHeard] = useState<Heard | null>(null);
  const [values, setValues] = useState<StdValue[] | null>(null);
  const [faults, setFaults] = useState<FaultCodes | null>(null);
  const [done, setDone] = useState<string[]>([]);
  const [hits, setHits] = useState<Hit[]>([]);
  const [progress, setProgress] = useState<{ done: number; hits: number } | null>(null);
  const stop = useRef(false);
  const [current, setCurrent] = useState<string | null>(null);
  const [units, setUnits] = useState<UnitInfo[] | null>(null);
  const [unit, setUnit] = useState<string | null>(null);

  const reload = useCallback(() => {
    getScanUnit().then(setUnit);
    scanProgress().then((p) => {
      setDone(p.done);
      setHits(p.hits);
    });
  }, []);
  useEffect(reload, [reload]);

  const blocked = scanBlocked();
  const next = BLOCKS.find((b) => !done.includes(b)) ?? null;

  /** One step at a time; whatever goes wrong is shown, never thrown. */
  const run = async (name: string, fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(name);
    setError(null);
    try {
      await fn();
    } catch (e: any) {
      setError(e?.message ?? 'Something went wrong.');
    } finally {
      setBusy(null);
      setProgress(null);
      reload();
    }
  };

  /** Up to `count` blocks in a row. Each one compares the fault codes before and after; anything unusual ends the run. */
  const doBlocks = async (count: number) => {
    const todo = BLOCKS.filter((b) => !done.includes(b)).slice(0, count);
    if (!todo.length) return;
    const ok = await confirm(
      count === 1 ? `Scan block ${todo[0]}xx?` : `Scan ${todo.length} blocks (${todo[0]}xx to ${todo[todo.length - 1]}xx)?`,
      `Car parked, not plugged in, switched on. ${todo.length * 256} read-only questions to this one unit, about ${todo.length} minute(s). Fault codes are compared before and after every block; a new one ends the run.`,
      'Scan'
    );
    if (!ok) return;
    stop.current = false;
    await run('block', async () => {
      for (const b of todo) {
        setCurrent(b);
        setProgress({ done: 0, hits: 0 });
        const r = await scanBlock(b, (d, h) => setProgress({ done: d, hits: h }), () => stop.current);
        reload();
        if (r.stopped) break;
        if (!r.checked && todo.length > 1) {
          throw new Error('This unit does not let its fault codes be read, so the run ended after one block. Go on one block at a time.');
        }
      }
    });
  };

  const doFind = async () => {
    const ok = await confirm(
      'Find the units?',
      'One standard question goes to all units that follow the OBD standard, the same one every OBD app sends when it connects. Each unit that answers is then asked for its name and the battery %. Nothing else is tried.',
      'Ask'
    );
    if (!ok) return;
    await run('find', async () => setUnits(await findUnits()));
  };

  /** Steps 3 to 5 then ask this unit; the results shown belong to the unit asked before. */
  const choose = async (address: string | null) => {
    await setScanUnit(address);
    setValues(null);
    setFaults(null);
    reload();
  };

  const doClear = async () => {
    const ok = await confirm(
      'Clear fault codes?',
      'This erases the fault codes stored in the battery unit. Do it only with the car parked and not charging.',
      'Clear'
    );
    if (!ok) return;
    await run('clear', async () => setFaults(await clearCodes()));
  };

  const doReset = async () => {
    const ok = await confirm('Start over?', 'Forgets which blocks were scanned and the values found.', 'Start over');
    if (!ok) return;
    await resetScanProgress();
    reload();
  };

  /** Same as the OBD button of the drive screen: the adapter used before, or a choice of adapters. */
  const connect = () => {
    if (enabled || !obdOwnPicker) connectObd();
    else setPicker(true);
  };
  const linked = obd.status === 'connected' || obd.status === 'connecting' || obd.status === 'lost';

  const codes = faults ? allCodes(faults) : [];
  const off = !!busy || !!blocked;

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
          <Text style={styles.title}>Car data scan</Text>
          <View style={styles.back} />
        </View>

        <Card>
          <Label>Before you start</Label>
          <Text style={styles.help}>
            Car parked and switched on, charging cable unplugged. Everything here only reads, from the one control unit
            that already gives the battery %. Go in order, and after the last step check that the car still starts
            charging.
          </Text>
          <Text style={[styles.status, { color: blocked ? C.amber : C.green }]}>
            {blocked ?? `Ready. Adapter: ${obd.name ?? 'connected'}`}
          </Text>
          {!supported ? (
            <Text style={styles.error}>This browser cannot use Bluetooth. Use Chrome on an Android phone, or the app.</Text>
          ) : linked ? (
            <Btn text={obd.status === 'connected' ? 'Disconnect adapter' : 'Connecting… (tap to cancel)'} off={!!busy} onPress={disconnectObd} />
          ) : (
            <Btn text="Connect adapter" off={!!busy} onPress={connect} />
          )}
          {obd.error && !linked && <Text style={styles.error}>{obd.error}</Text>}
          {error && <Text style={styles.error}>{error}</Text>}
        </Card>

        <Card>
          <Label>1 · 12 V battery</Label>
          <Text style={styles.help}>Measured by the adapter itself. Nothing is asked of the car.</Text>
          <Btn text={busy === 'volts' ? 'Reading…' : 'Read'} off={off} onPress={() => run('volts', async () => setVolts(await readVoltage()))} />
          {volts === null && <Text style={styles.result}>The adapter gave no reading.</Text>}
          {typeof volts === 'number' && (
            <Text style={styles.result}>
              {volts.toFixed(1)} V · <Text style={{ color: voltageVerdict(volts).color }}>{voltageVerdict(volts).text}</Text>
            </Text>
          )}
        </Card>

        <Card>
          <Label>2 · Listen only</Label>
          <Text style={styles.help}>Records for 8 seconds what the car sends by itself. Nothing is sent to the car.</Text>
          <Btn text={busy === 'listen' ? 'Listening…' : 'Listen'} off={off} onPress={() => run('listen', async () => setHeard(await listenOnly(8)))} />
          {heard && (
            <Text style={styles.result}>
              {heard.kinds === 0
                ? 'Nothing heard. This car keeps its messages behind the OBD socket.'
                : `${heard.kinds} different messages, ${heard.total} in all${heard.overflow ? ' (the adapter could not keep up)' : ''}.`}
            </Text>
          )}
        </Card>

        <Card>
          <Label>3 · Standard values</Label>
          <Text style={styles.help}>The values every OBD app may ask for, from the battery unit only.</Text>
          <Btn
            text={busy === 'values' ? (progress ? `Reading ${progress.done} of ${progress.hits}…` : 'Reading…') : 'Read'}
            off={off}
            onPress={() => run('values', async () => setValues(await standardValues((d, of) => setProgress({ done: d, hits: of }))))}
          />
          {values && values.length === 0 && <Text style={styles.result}>The unit offers no further standard values.</Text>}
          {values?.map((v) => (
            <View key={v.pid} style={styles.row}>
              <Text style={styles.rowName}>{v.name}</Text>
              <Text style={styles.rowValue}>{v.value}</Text>
            </View>
          ))}
        </Card>

        <Card>
          <Label>4 · Fault codes</Label>
          <Text style={styles.help}>Stored in the battery unit. Other units of the car are not asked.</Text>
          <Btn text={busy === 'codes' ? 'Reading…' : 'Read'} off={off} onPress={() => run('codes', async () => setFaults(await readCodes()))} />
          {faults && !faults.checked && (
            <Text style={[styles.result, { color: C.amber }]}>This unit does not let its fault codes be read.</Text>
          )}
          {faults?.checked && codes.length === 0 && <Text style={[styles.result, { color: C.green }]}>No fault codes.</Text>}
          {codes.map((c) => (
            <View key={c} style={styles.row}>
              <Text style={[styles.rowName, { color: C.amber, fontFamily: F.semibold }]}>{c}</Text>
              <Text style={styles.rowValue}>
                {codeArea(c)}
                {faults?.pending.includes(c) && !faults.stored.includes(c) ? ' · not confirmed yet' : ''}
              </Text>
            </View>
          ))}
          {codes.length > 0 && <Btn text={busy === 'clear' ? 'Clearing…' : 'Clear fault codes'} off={off} tone="amber" onPress={doClear} />}
        </Card>

        <Card>
          <Label>5 · More values{unit ? ` from unit ${unit}` : ' from the battery unit'}</Label>
          <Text style={styles.help}>
            Blocks of 256 read-only questions, about a minute each, one block or 24 in a row (about 15 minutes). A new fault code stops
            the scan. After each run, plug the car in once and check that it charges.
          </Text>
          <Text style={styles.result}>
            {done.length} of {BLOCKS.length} blocks done · {hits.length} values found
          </Text>
          {busy === 'block' ? (
            <>
              <Text style={styles.result}>
                Block {current ?? next}xx: {progress?.done ?? 0} of 256 · {progress?.hits ?? 0} found
              </Text>
              <Btn text="Stop" tone="amber" onPress={() => (stop.current = true)} />
            </>
          ) : (
            next && (
              <>
                <Btn text={`Scan block ${next}xx`} off={off} onPress={() => doBlocks(1)} />
                <Btn text="Scan the next 24 blocks" off={off} onPress={() => doBlocks(24)} />
              </>
            )
          )}
          {hits.slice(-12).map((h) => (
            <View key={h.id} style={styles.row}>
              <Text style={[styles.rowName, { fontFamily: F.semibold }]}>{h.id}</Text>
              <Text style={styles.rowValue} numberOfLines={1}>
                {h.data}
              </Text>
            </View>
          ))}
          {done.length + hits.length > 0 && !busy && (
            <Text style={styles.link} onPress={doReset}>
              Start over
            </Text>
          )}
        </Card>

        <Card>
          <Label>6 · Find the battery unit</Label>
          <Text style={styles.help}>
            The unit that gives the battery % may only pass it on. This asks which units of the car follow the OBD
            standard, so the battery unit itself can be asked in steps 3 to 5.
          </Text>
          <Text style={styles.result}>Asking now: {unit ? `unit ${unit}` : 'the unit that reports the battery %'}</Text>
          <Btn text={busy === 'find' ? 'Asking…' : 'Ask which units answer'} off={off} onPress={doFind} />
          {units && units.length === 0 && <Text style={styles.result}>No unit answered.</Text>}
          {units?.map((u) => {
            const chosen = unit ? unit === u.address : u.current;
            return (
              <View key={u.address} style={styles.row}>
                <Text style={[styles.rowName, { fontFamily: F.semibold, color: C.text }]}>
                  {u.address} · {u.name ?? 'no name'}
                  {u.battery != null ? ` · ${u.battery}%` : ''}
                </Text>
                <Text
                  style={[styles.rowValue, { color: chosen ? C.green : C.textDim, textDecorationLine: chosen ? 'none' : 'underline' }]}
                  onPress={chosen || busy ? undefined : () => choose(u.current ? null : u.address)}
                >
                  {chosen ? 'being asked' : 'ask this one'}
                </Text>
              </View>
            );
          })}
        </Card>

        <Card>
          <Label>Send the results</Label>
          <Text style={styles.help}>One text file with the values found and the full log. The car’s serial number is left out.</Text>
          <Btn text="Share the report" off={!!busy} onPress={() => run('share', async () => share(await scanReport()))} />
        </Card>
      </ScrollView>
      <ObdPicker visible={picker} onClose={() => setPicker(false)} />
    </View>
  );
}

function Btn({ text, onPress, off, tone }: { text: string; onPress: () => void; off?: boolean; tone?: 'amber' }) {
  return (
    <TouchableOpacity
      style={[styles.btn, tone === 'amber' && { backgroundColor: C.amberDim, borderColor: C.amber }, off && { opacity: 0.45 }]}
      onPress={onPress}
      disabled={off}
      activeOpacity={0.8}
    >
      <Text style={[styles.btnText, tone === 'amber' && { color: C.amber }]}>{text}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  container: { paddingHorizontal: 16, gap: 12 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 20, fontFamily: F.displayBold, color: C.text },
  help: { fontSize: 13.5, fontFamily: F.regular, color: C.textDim, lineHeight: 19, marginBottom: 10 },
  status: { fontSize: 14, fontFamily: F.semibold, lineHeight: 20 },
  error: { fontSize: 14, fontFamily: F.medium, color: C.red, lineHeight: 20, marginTop: 8 },
  result: { fontSize: 14.5, fontFamily: F.medium, color: C.text, lineHeight: 21, marginTop: 10 },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.borderHi,
    marginTop: 2,
  },
  rowName: { fontSize: 13.5, fontFamily: F.medium, color: C.textDim, flexShrink: 0 },
  rowValue: { flex: 1, fontSize: 13.5, fontFamily: F.medium, color: C.text, textAlign: 'right' },
  btn: {
    minHeight: 46,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.borderHi,
    backgroundColor: C.cardHi,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
    marginTop: 4,
  },
  btnText: { fontSize: 15, fontFamily: F.semibold, color: C.text },
  link: { fontSize: 13.5, fontFamily: F.medium, color: C.textDim, textDecorationLine: 'underline', marginTop: 12, textAlign: 'center' },
});
