import { onNativeTick } from '@/modules/range-pilot-car';
import { bg, inBackground } from './bgStats';
import { AppState } from 'react-native';
import { kv } from './kv';
import * as Trip from './tripTracker';
import { connectKnown, connectNew, ownPicker, scanAdapters, transportSupported, type ObdLink } from './obdTransport';

/**
 * Live battery % from the car through a Bluetooth LE OBD adapter (ELM327).
 * Works in the native apps and, on the web, in browsers with Web Bluetooth.
 *
 * Deliberately minimal, to stay out of the car's way:
 * - the ONLY request ever sent to the car is the standard OBD-II "battery
 *   remaining" value (service 01, PID 5B) — the same thing any OBD app polls;
 * - no diagnostic sessions, no tester-present, no manufacturer (UDS) requests,
 *   no scanning, nothing that writes or clears;
 * - once the control unit that answers is known, only that unit is asked;
 * - slow polling: every 10 s while driving, every 30 s otherwise.
 *
 * While a drive is running the car's value is the battery, and the
 * consumption is measured from it.
 */

export { ownPicker as obdOwnPicker, scanAdapters as scanObdAdapters };

export type ObdStatus = 'off' | 'connecting' | 'connected' | 'lost' | 'unsupported-car';

export interface ObdState {
  status: ObdStatus;
  /** battery % as the car reports it */
  soc: number | null;
  /** when soc was last read */
  at: number | null;
  name: string | null;
  error: string | null;
  /** the battery % is rising while the car stands still */
  charging: boolean;
}

const ENABLED_KEY = 'ev_obd_enabled';
const POLL_DRIVING_MS = 10000;
const POLL_IDLE_MS = 30000;
let state: ObdState = { status: 'off', soc: null, at: null, name: null, error: null, charging: false };
const listeners = new Set<() => void>();
let link: ObdLink | null = null;
let buffer = '';
let pollTimer: ReturnType<typeof setTimeout> | null = null;
let wanted = false; // the user asked to be connected
let busy = false;
/**
 * Whoever waits for the adapter to be free. Told when it is released, never by
 * a timer: with the app in the background timers do not fire.
 */
const idleWaiters: (() => void)[] = [];
function release() {
  busy = false;
  idleWaiters.shift()?.();
}
let fails = 0;
let idleTicks = 0;
let writeFails = 0;
let retrying = false;
/** request address of the control unit that reports the battery, once known */
let unitHeader: string | null = null;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function set(patch: Partial<ObdState>) {
  const wasLive = state.status === 'connected';
  state = { ...state, ...patch };
  // no live value, no charging sign
  if (state.status !== 'connected' && state.charging) {
    state.charging = false;
    chargeBase = null;
  }
  // lost the adapter mid-drive: the app goes back to predicting the battery
  if (wasLive && state.status !== 'connected' && Trip.getTrip()) Trip.setObdLive(false).catch(() => {});
  listeners.forEach((l) => l());
}

export function obdSupported(): boolean {
  return transportSupported();
}
export function getObd(): ObdState {
  return state;
}
export function subscribeObd(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
/** The user has connected an adapter before, so the app shows the OBD layout */
export async function obdEnabled(): Promise<boolean> {
  return obdSupported() && (await kv.getItem(ENABLED_KEY)) === '1';
}

/**
 * The answer being waited for. An answer ends with the adapter's ">" prompt,
 * so the wait ends the moment that arrives, with no timer involved: Android
 * stops the app's timers in the background, and a wait built on them (as this
 * was) never ended there. That froze the battery % on the car screen until
 * the app was opened again. The time limit still uses a timer, and with the
 * app in the background it is checked from the GPS fixes instead (obdKick).
 */
let waiter: { finish: () => void; deadline: number } | null = null;

/** Everything the adapter sends arrives here. */
function feed(text: string) {
  buffer += text;
  if (waiter && buffer.includes('>')) waiter.finish();
}

function cmd(c: string, timeoutMs = 5000): Promise<string> {
  const l = link;
  if (!l) return Promise.reject(new Error('not connected'));
  // an earlier wait that is still open has lost its answer to this one
  waiter?.finish();
  buffer = '';
  return new Promise<string>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const w = {
      deadline: Date.now() + timeoutMs,
      finish: () => {
        if (waiter !== w) return;
        waiter = null;
        if (timer) clearTimeout(timer);
        resolve(buffer.replace(/[>\s]/g, ' ').trim());
      },
    };
    waiter = w;
    timer = setTimeout(w.finish, timeoutMs);
    l.write(c + '\r').catch((e) => {
      if (waiter !== w) return;
      waiter = null;
      if (timer) clearTimeout(timer);
      reject(e);
    });
  });
}

/**
 * With headers on, each answering unit sends a line like "7ED03415BAA".
 * Returns the request address of the unit whose value is not zero, so later
 * requests go to that unit alone instead of being broadcast.
 */
function socUnit(answer: string): string | null {
  for (const line of answer.split(/\s+/)) {
    const m11 = line.match(/^(7E[89A-F])[0-9A-F]{2}415B([0-9A-F]{2})/);
    if (m11 && m11[2] !== '00') return (parseInt(m11[1], 16) - 8).toString(16).toUpperCase();
    const m29 = line.match(/^18DAF1([0-9A-F]{2})[0-9A-F]{2}415B([0-9A-F]{2})/);
    if (m29 && m29[2] !== '00') return `18DA${m29[1]}F1`;
  }
  return null;
}

/** "…415BAA…" → 66.7. With several control units answering, the one that is not zero wins. */
function parseSoc(answer: string): number | null {
  let best: number | null = null;
  const re = /415B([0-9A-F]{2})/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(answer.replace(/\s/g, '')))) {
    const v = (parseInt(m[1], 16) * 100) / 255;
    if (best == null || v > best) best = v;
  }
  return best == null ? null : Math.round(best * 10) / 10;
}

/**
 * Cars that do not offer the battery % as a standard value (5B) but do give
 * it as a value of their own. Each entry is one such car family: the control
 * unit to ask, how to recognise it, and the one value to read. Reading a value
 * by its number (service 22) is all that is sent: no session, nothing written.
 *
 */
interface MakerWay {
  id: string;
  unit: string;
  /** the unit's answer address, as it shows in an answer with headers on */
  answers: string;
  /** part-number request and the text its answer must contain (as hex) */
  identify: { req: string; has: string };
  req: string;
  parse(answer: string): number | null;
  /** values read once per connection and shown raw in Diagnostics */
  check?: string[];
  /**
   * For a battery unit that does not answer the standard question itself: a unit of the same car that does,
   * and the text its part number (22F187) must contain (as hex). Only then is the battery unit asked.
   */
  via?: { unit: string; answers: string; has: string };
}
/** A multi-frame answer ("013 0:62F187… 1:…") as one run of hex digits. */
function hexOf(answer: string): string {
  return answer
    .split(/\s+/)
    .map((t) => t.replace(/^[0-9A-F]:/, ''))
    .filter((t) => /^[0-9A-F]+$/.test(t) && t.length > 3)
    .join('');
}
const MAKER_WAYS: MakerWay[] = [
  // Forthing T5 EV. Its battery unit (7E2, name "BMS", part "SX5GEV-2101100") does not answer the standard
  // question; the drive controller (7E3, part "T5EV-2108220") does. The battery unit's value 1EA1 is the battery %
  // as the dashboard shows it: read 90 at 90 % and 46 at 46 % (1E05 is the same in tenths: 900 and 475).
  // Wrong and tried before, all in the drive controller: 0184 (accelerator pedal), 0102, 0242, 0185, 0201.
  {
    id: 'forthing-t5',
    unit: '7E2',
    answers: '7EA',
    via: { unit: '7E3', answers: '7EB', has: '54354556' }, // "T5EV"
    identify: { req: '22F197', has: '424D53' }, // "BMS"
    req: '221EA1',
    parse: (answer) => {
      const m = answer.replace(/\s/g, '').match(/621EA1([0-9A-F]{2})/);
      const v = m ? parseInt(m[1], 16) : null;
      return v != null && v <= 100 ? v : null;
    },
    check: ['1E05', '1E00'],
  },
];
/** how this car is asked for its battery %: null = the standard value */
let way: MakerWay | null = null;
let checkLine: string | null = null;

/** The battery unit's address on a car that is read its own way (Forthing T5: 7E2), else null. */
export function obdMakerUnit(): string | null {
  return way ? way.unit : null;
}

/** The car's own values as read at connection, for Diagnostics. Null on cars read the standard way. */
export function obdCheckLine(): string | null {
  return way ? checkLine : null;
}
async function readCheck(w: MakerWay): Promise<void> {
  const parts: string[] = [];
  for (const id of w.check ?? []) {
    const a = (await cmd(`22${id}`, 3000).catch(() => '')).replace(/\s/g, '');
    const m = a.match(new RegExp(`62${id}([0-9A-F]{2,8})`));
    parts.push(`${id}=${m ? parseInt(m[1], 16) : '–'}`);
  }
  checkLine = parts.length ? `Car values (${w.id}): ${parts.join('  ')}` : null;
}

/** One battery reading, the way this car gives it. */
async function askSoc(timeoutMs = 4000): Promise<number | null> {
  if (way) return way.parse(await cmd(way.req, timeoutMs));
  return parseSoc(await cmd('015B', timeoutMs));
}

/**
 * The standard value gave nothing: is this one of the cars above? The unit
 * (or, where the battery unit keeps silent to it, another unit of the car)
 * must have answered the standard question to all units, and name itself with
 * the expected text, before the value is read from it.
 */
async function findMakerWay(): Promise<{ way: MakerWay; soc: number } | null> {
  const all = await cmd('0100', 8000);
  for (const w of MAKER_WAYS) {
    const seen = (address: string) => all.split(/\s+/).some((t) => t.startsWith(address));
    if (!seen(w.via ? w.via.answers : w.answers)) continue;
    await cmd('ATH0');
    if (w.via) {
      // the car is recognised by a unit that answered the standard question, before its battery unit is asked
      await cmd(`ATSH${w.via.unit}`);
      if (!hexOf(await cmd('22F187', 5000)).includes(w.via.has)) {
        await cmd('ATH1');
        await cmd('ATSH7DF');
        continue;
      }
    }
    await cmd(`ATSH${w.unit}`);
    const part = hexOf(await cmd(w.identify.req, 5000));
    const soc = part.includes(w.identify.has) ? w.parse(await cmd(w.req, 5000)) : null;
    if (soc != null) {
      await readCheck(w);
      return { way: w, soc };
    }
    await cmd('ATH1');
    await cmd('ATSH7DF');
  }
  return null;
}

const CAR_REPORT_KEY = 'ev_obd_car_report';

/** What a car answered that gave no battery %: for the driver to send in. Null when there is none. */
export async function obdCarReport(): Promise<string | null> {
  return (await kv.getItem(CAR_REPORT_KEY)) || null;
}

/**
 * The car gave no battery %. Before letting go, ask it the standard questions
 * every OBD reader may ask of any car (service 01, to all units at once): which
 * values it offers, its fuel type, the control unit voltage. Nothing else is
 * sent, and no single control unit is addressed. Kept as a text report.
 */
async function reportSilentCar(name: string | null, tried: string[]) {
  const lines: string[] = [];
  const ask = async (c: string, timeoutMs = 6000) => {
    try {
      lines.push(`> ${c}  < ${await cmd(c, timeoutMs)}`);
    } catch (e: any) {
      lines.push(`> ${c}  ! ${e?.message ?? 'no answer'}`);
    }
  };
  try {
    await cmd('ATH1');
    await ask('ATDPN');
    await ask('ATRV');
    for (const pid of ['0100', '0120', '0140', '0160', '0151', '0142', '015B']) await ask(pid, 8000);
    await cmd('ATH0');
  } catch {}
  const text = [
    'Range Pilot car report',
    new Date().toISOString(),
    `Adapter: ${name ?? 'unknown'}`,
    'The car gave no battery % (standard value 5B).',
    '',
    ...tried.map((a, i) => `> 015B (try ${i + 1})  < ${a}`),
    ...lines,
  ].join('\n');
  await kv.setItem(CAR_REPORT_KEY, text).catch(() => {});
}

/** A second look at a car that gave no battery %: is one running, and how far is it. */
let probing = false;

const PROBE_TROUBLE = /CAN ERROR|BUS ERROR|BUS BUSY|BUS INIT|FB ERROR|LV RESET|UNABLE TO CONNECT|ACT ALERT/;
/** Identification (name, part, software, supplier), then the two ranges cars of this family keep live values in. */
const PROBE_IDS = ['F197', 'F187', 'F189', 'F18A'];
const PROBE_BLOCKS = ['01', '02'];
/** Not swept: the two blocks read in full, and F1 (identification, with the car's serial number). */
const SWEEP_SKIP = ['01', '02', 'F1'];
const SWEEP_STEP = 0x20;
/** A car's serial number in an answer is not kept. */
function hideSerial(answer: string): string {
  const hex = hexOf(answer) || answer.replace(/\s/g, '');
  let text = '';
  for (let i = 0; i + 1 < hex.length; i += 2) text += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
  return /[A-HJ-NPR-Z0-9]{17}/.test(text) ? '[17-character text, not kept]' : answer;
}

/**
 * For a car that gave no battery %: asks the units that answered the standard
 * question for their manufacturer values, so the battery % can be found there.
 *
 * Read only. Every request is "read data by identifier" (22 xxxx) or a
 * standard OBD read (01, 03, 07). No session is opened, nothing is written,
 * cleared, reset or switched. Only units that answer the standard broadcast
 * question are asked, one at a time; a unit that refuses this kind of request
 * is left alone at once. The car's serial number (F190) is not asked.
 * Started by the driver, with the car parked. The result is added to the car
 * report.
 */
export async function probeSilentCar(onProgress: (pct: number) => void, shouldStop: () => boolean): Promise<void> {
  if (probing) return;
  if (state.status !== 'unsupported-car') throw new Error('Connect the adapter first.');
  if (Trip.getTrip()) throw new Error('Finish the drive first. The scan only runs with the car parked.');
  probing = true;
  wanted = false;
  const lines: string[] = ['', '--- Scan of the car (read only) ---', new Date().toISOString()];
  let gone = false;
  let mine: ObdLink | null = null;
  const send = async (c: string, timeoutMs = 4000) => {
    if (gone) throw new Error('The adapter disconnected.');
    const a = await cmd(c, timeoutMs);
    if (PROBE_TROUBLE.test(a)) throw new Error(`The adapter reported "${a}". The scan was stopped.`);
    return a;
  };
  const units = (answer: string) => {
    const out = new Set<string>();
    for (const t of answer.split(/\s+/)) {
      const m = t.match(/^(7E[89A-F])[0-9A-F]{2}41/);
      if (m) out.add((parseInt(m[1], 16) - 8).toString(16).toUpperCase());
    }
    return [...out].sort();
  };
  try {
    mine = await connectKnown();
    if (!mine) throw new Error('The adapter was not found. Plug it in and try again.');
    link = mine;
    mine.onData(feed);
    mine.onDisconnect(() => {
      gone = true;
    });
    await send('ATZ', 8000);
    for (const c of ['ATE0', 'ATL0', 'ATS0', 'ATH1', 'ATAT1', 'ATSP0']) await send(c);
    const first = await send('0100', 15000);
    lines.push(`> 0100  < ${first}`);
    const found = units(first);
    lines.push(`units that answered: ${found.join(', ') || 'none'}`);
    const before = [await send('03', 6000), await send('07', 6000)];
    lines.push(`> 03  < ${before[0]}`, `> 07  < ${before[1]}`);

    const SWEEP_ASKS = (256 - SWEEP_SKIP.length) * (256 / SWEEP_STEP);
    const perUnit = PROBE_IDS.length + PROBE_BLOCKS.length * 256 + SWEEP_ASKS;
    const total = found.length * perUnit || 1;
    let asked = 0;
    for (const unit of found) {
      if (shouldStop()) break;
      await send('ATH0');
      await send(`ATSH${unit}`);
      lines.push('', `unit ${unit}`);
      let refused = 0;
      let left = false;
      const one = async (id: string, always: boolean) => {
        const a = await send(`22${id}`);
        asked++;
        const flat = a.replace(/\s/g, '');
        if (flat.includes('7F2211')) refused++;
        else if (!flat.includes('7F22')) refused = 0;
        // answers are kept; "no data" and "not in this unit" (7F2231) are only counted
        const hit = /62[0-9A-F]{4}/.test(flat);
        if (hit || always) lines.push(`> 22${id}  < ${hideSerial(a)}`);
        return hit ? 'hit' : flat.includes('7F22') ? 'no' : 'quiet';
      };
      for (const id of PROBE_IDS) {
        await one(id, true);
        await sleep(70);
        if (refused >= 3) break;
      }
      for (const block of PROBE_BLOCKS) {
        if (refused >= 3 || shouldStop()) break;
        let hits = 0;
        let no = 0;
        let quiet = 0;
        for (let i = 0; i < 256; i++) {
          if (shouldStop() || Trip.getTrip()) break;
          const r = await one(block + i.toString(16).toUpperCase().padStart(2, '0'), false);
          if (r === 'hit') hits++;
          else if (r === 'no') no++;
          else quiet++;
          if (refused >= 3) break;
          if (i % 8 === 0) onProgress(Math.min(99, Math.round((asked / total) * 100)));
          await sleep(70);
        }
        lines.push(`block ${block}xx: ${hits} answered, ${no} refused, ${quiet} silent`);
        // still there? the same standard question as at the start
        await send('ATH1');
        await send('ATSH7DF');
        const alive = units(await send('0100', 8000));
        if (!alive.length) {
          lines.push('The car stopped answering. The scan was stopped.');
          left = true;
          break;
        }
        await send('ATH0');
        await send(`ATSH${unit}`);
      }
      // The rest of the unit's values: the first number of every group of 32 is
      // asked, and a group is read through only where that one answers.
      if (!left && refused < 3) {
        const groups: string[] = [];
        let swept = 0;
        for (let b = 0; b < 256 && !left; b++) {
          const block = b.toString(16).toUpperCase().padStart(2, '0');
          if (SWEEP_SKIP.includes(block)) continue;
          if (shouldStop() || Trip.getTrip() || refused >= 3) break;
          for (let g = 0; g < 256; g += SWEEP_STEP) {
            const start = block + g.toString(16).toUpperCase().padStart(2, '0');
            const r = await one(start, false);
            await sleep(70);
            if (refused >= 3) break;
            if (r !== 'hit') continue;
            groups.push(start);
            for (let i = 1; i < SWEEP_STEP; i++) {
              if (shouldStop() || Trip.getTrip() || refused >= 3) break;
              await one(block + (g + i).toString(16).toUpperCase().padStart(2, '0'), false);
              asked--; // not part of the progress count
              await sleep(70);
            }
          }
          onProgress(Math.min(99, Math.round((asked / total) * 100)));
          if (++swept % 32 === 0) {
            await send('ATH1');
            await send('ATSH7DF');
            const alive = units(await send('0100', 8000));
            if (!alive.length) {
              lines.push('The car stopped answering. The scan was stopped.');
              left = true;
              break;
            }
            await send('ATH0');
            await send(`ATSH${unit}`);
          }
        }
        lines.push(`other blocks: values found from ${groups.join(', ') || 'none'}`);
      }
      if (refused >= 3) lines.push('This unit does not answer this kind of request. It was left alone.');
      asked = (found.indexOf(unit) + 1) * perUnit;
      if (left) break;
    }
    await send('ATH1');
    await send('ATSH7DF');
    const after = [await send('03', 6000), await send('07', 6000)];
    lines.push('', `> 03  < ${after[0]}`, `> 07  < ${after[1]}`);
    lines.push(after[0] === before[0] && after[1] === before[1] ? 'fault codes: unchanged' : 'fault codes: DIFFERENT from before the scan');
    if (shouldStop()) lines.push('Stopped by the driver.');
    await send('ATH0').catch(() => {});
    onProgress(100);
  } catch (e: any) {
    lines.push(`!! ${e?.message ?? e}`);
    throw e;
  } finally {
    try {
      mine?.close();
    } catch {}
    link = null;
    probing = false;
    const old = (await kv.getItem(CAR_REPORT_KEY).catch(() => null)) || 'Range Pilot car report';
    // one scan section at a time: a new scan replaces the old one
    const head = old.split('\n--- Scan of the car')[0].trimEnd();
    await kv.setItem(CAR_REPORT_KEY, [head, ...lines].join('\n')).catch(() => {});
  }
}

async function open(next: ObdLink, again = false) {
  link = next;
  set({ status: 'connecting', name: next.name, error: null });
  next.onData(feed);
  next.onDisconnect(onDisconnected);

  await cmd('ATZ', 8000);
  await cmd('ATE0');
  await cmd('ATL0');
  await cmd('ATS0');
  await cmd('ATH1');
  await cmd('ATAT1');
  await cmd('ATSP0');
  // first request also lets the adapter find the car's protocol
  let first = await cmd('015B', 15000);
  const tried = [first];
  let soc = parseSoc(first);
  if (soc == null) {
    first = await cmd('015B', 8000);
    tried.push(first);
    soc = parseSoc(first);
  }
  way = null;
  if (soc == null) {
    // not a standard value on this car: one of the cars that give it their own way?
    const found = await findMakerWay().catch(() => null);
    if (found) {
      way = found.way;
      soc = found.soc;
      unitHeader = found.way.unit;
    }
  }
  if (!way) {
    // from here on, talk only to the unit that reports the battery
    const unit = socUnit(first);
    unitHeader = unit;
    if (unit) await cmd(`ATSH${unit}`);
    await cmd('ATH0');
  }
  // reconnecting to a car that answered before: one silent try is not a verdict
  if (soc == null && again) throw new Error('no answer');
  if (soc == null) {
    await reportSilentCar(next.name, tried);
    set({ status: 'unsupported-car', error: 'This car does not report its battery % over OBD.' });
    wanted = false;
    next.close();
    link = null;
    return;
  }
  fails = 0;
  await kv.removeItem(CAR_REPORT_KEY).catch(() => {});
  await kv.setItem(ENABLED_KEY, '1');
  gotSoc(soc);
  set({ status: 'connected' });
  schedule();
}

/**
 * Charging = the car's battery % goes up while it is not being driven.
 * The car reports the % in steps of about 0.4, so the sign appears with the
 * first step up (a minute or so on a fast charger, a few minutes at home) and
 * goes away when the % drops, the car drives off, or it has stopped rising.
 */
const CHARGE_STEP = 0.3;
const CHARGE_QUIET_MS = 12 * 60 * 1000;
const STANDING_MS = 60 * 1000;
let chargeBase: number | null = null;
let lastRiseAt = 0;
let lastMovingAt = 0;
function detectCharging(soc: number, now: number): boolean {
  const snap = Trip.getSnapshot(now);
  if (snap && snap.speedKmh > 5) lastMovingAt = now;
  if (now - lastMovingAt < STANDING_MS) {
    // driving (or just stopped): a rise here is regeneration, not charging
    chargeBase = soc;
    return false;
  }
  if (chargeBase == null) {
    chargeBase = soc;
    return false;
  }
  if (soc >= chargeBase + CHARGE_STEP) {
    chargeBase = soc;
    lastRiseAt = now;
    return true;
  }
  if (soc <= chargeBase - CHARGE_STEP) {
    chargeBase = soc;
    return false;
  }
  return state.charging && now - lastRiseAt < CHARGE_QUIET_MS;
}

function gotSoc(soc: number) {
  const now = Date.now();
  set({ soc, at: now, charging: detectCharging(soc, now) });
  // During a drive the car's value IS the battery, and every reading is kept so
  // the consumption can be measured from the car itself.
  if (Trip.getTrip()) Trip.setObdBattery(soc).catch(() => {});
}

function schedule() {
  if (pollTimer) clearTimeout(pollTimer);
  pollTimer = setTimeout(poll, POLL_DRIVING_MS);
}

async function poll() {
  if (!wanted || state.status !== 'connected' || busy) return;
  // Outside a drive, ask only every third tick (30 s); a drive that starts is picked up within 10 s
  idleTicks = Trip.getTrip() ? 0 : idleTicks + 1;
  if (idleTicks % (POLL_IDLE_MS / POLL_DRIVING_MS) !== 0) {
    schedule();
    return;
  }
  busy = true;
  let dead = false;
  const hidden = inBackground();
  if (hidden) bg.asked++;
  try {
    const soc = await askSoc(4000);
    if (soc != null) {
      fails = 0;
      writeFails = 0;
      if (hidden) {
        bg.answered++;
        bg.lastAnswerAt = Date.now();
      }
      gotSoc(soc);
    } else if (++fails >= 6) {
      // car asleep / ignition off: keep the link, show the last value as stale
      set({ error: 'The car stopped answering (switched off?).' });
    }
  } catch {
    // the adapter can't be written to: the link is gone even if the phone did not say so
    fails++;
    dead = ++writeFails >= 2;
  } finally {
    release();
    if (dead) dropLink();
    else if (wanted && state.status === 'connected') schedule();
  }
}

/**
 * The adapter, handed to the car data scan (utils/carScan.ts) for a moment.
 * The battery polling waits meanwhile, and the adapter is put back the way
 * the polling expects it afterwards. What may be sent is decided in carScan.
 */
export interface ObdRaw {
  /** one command or request; the answer with all white space as single spaces */
  send(c: string, timeoutMs?: number): Promise<string>;
  /** listen to what the car sends by itself, without sending anything to it */
  listen(ms: number): Promise<string>;
  /** the control unit all requests go to, or null when the car did not name one */
  unit: string | null;
}

export async function obdExclusive<T>(fn: (raw: ObdRaw) => Promise<T>): Promise<T> {
  if (state.status !== 'connected' || !link) throw new Error('Connect the OBD adapter first.');
  if (busy) await new Promise<void>((resolve) => idleWaiters.push(resolve));
  if (state.status !== 'connected' || !link) throw new Error('Connect the OBD adapter first.');
  if (busy) throw new Error('The adapter is busy. Try again.');
  busy = true;
  if (pollTimer) clearTimeout(pollTimer);
  try {
    return await fn({
      send: cmd,
      unit: unitHeader,
      async listen(ms) {
        if (!link) throw new Error('not connected');
        buffer = '';
        await link.write('ATMA\r');
        await sleep(ms);
        // A single character ends the listening. A space, because the adapter
        // ignores spaces: should it have stopped by itself already, the space
        // cannot spoil the next command. (A bare return would repeat ATMA.)
        if (!buffer.includes('>')) {
          await link.write(' ');
          const start = Date.now();
          while (!buffer.includes('>') && Date.now() - start < 3000) await sleep(15);
        }
        // one harmless command so nothing is left half-typed in the adapter
        const heard = buffer;
        await cmd('ATE0');
        buffer = heard;
        return buffer;
      },
    });
  } finally {
    try {
      if (link) {
        await cmd('ATCAF1');
        await cmd('ATH0');
        if (unitHeader) await cmd(`ATSH${unitHeader}`);
      }
    } catch {}
    release();
    if (wanted && state.status === 'connected') schedule();
  }
}

/** The link is dead without a disconnect event: close it and connect again. */
function dropLink() {
  writeFails = 0;
  // nobody keeps waiting for an adapter that is gone
  while (idleWaiters.length) idleWaiters.shift()?.();
  if (pollTimer) clearTimeout(pollTimer);
  set({ status: 'lost' });
  retry();
}

function onDisconnected() {
  if (pollTimer) clearTimeout(pollTimer);
  while (idleWaiters.length) idleWaiters.shift()?.();
  if (!wanted) {
    link = null;
    set({ status: 'off' });
    return;
  }
  set({ status: 'lost' });
  retry();
}

/**
 * Reconnect to the same adapter without asking again. Keeps trying for as long
 * as the user wants the connection: every 5 s for the first 5 minutes, then
 * every 15 s.
 */
async function retry(now = false) {
  if (retrying) return;
  retrying = true;
  try {
    for (let i = 0; wanted && state.status === 'lost' && link; i++) {
      if (!(now && i === 0)) await sleep(i < 60 ? 5000 : 15000);
      if (!wanted || state.status !== 'lost' || !link) return;
      try {
        await open(await link.reopen(), true);
        if ((state.status as ObdStatus) === 'connected') return;
      } catch {
        set({ status: 'lost' });
      }
    }
  } finally {
    retrying = false;
  }
}

/**
 * With the app in the background Android stops the app's timers, so the
 * reading every 10 s above no longer comes round: the battery % (and with it
 * the car screen and the range bubble) stood still until the app was opened
 * again. A drive keeps delivering GPS fixes in the background, though. So each
 * fix asks here whether a reading is due and starts it; the answer comes in
 * as an event from the adapter (see cmd).
 */
let lastKickAt = 0;
export async function obdKick(): Promise<void> {
  const now = Date.now();
  // the time limit of an answer, for when the app's timers stand still
  if (waiter && now > waiter.deadline) waiter.finish();
  if (!wanted) return;
  if (now - lastKickAt < POLL_DRIVING_MS - 1000) return;
  if (state.status === 'lost') {
    lastKickAt = now;
    if (!retrying) retry(true);
    return;
  }
  if (state.status !== 'connected' || busy) return;
  if (state.at != null && now - state.at < POLL_DRIVING_MS - 1000) return;
  lastKickAt = now;
  idleTicks = -1;
  if (pollTimer) clearTimeout(pollTimer);
  // not awaited: the answer arrives as its own event
  poll();
}
Trip.onFix(obdKick);
// and a clock from the native side, for when no positions come in either
onNativeTick(() => {
  obdKick().catch(() => {});
});

// Back on screen: the phone may have paused the app and dropped the adapter.
// Read the battery right away, or reconnect without waiting for the next try.
AppState.addEventListener('change', (st) => {
  if (st !== 'active' || !wanted) return;
  if (state.status === 'connected') {
    idleTicks = -1;
    if (pollTimer) clearTimeout(pollTimer);
    poll();
  } else if (state.status === 'lost' && !retrying) {
    retry(true);
  }
});

/**
 * Connect an adapter. On the web the browser shows its picker (must be called
 * from a tap); in the native apps pass the id chosen from the app's own list.
 */
export async function connectObd(id?: string): Promise<void> {
  if (!obdSupported() || probing || state.status === 'connecting' || state.status === 'connected') return;
  wanted = true;
  set({ status: 'connecting', error: null });
  try {
    // native: no id means "the adapter used last time"
    const next = ownPicker && !id ? await connectKnown() : await connectNew(id);
    if (!next) {
      wanted = false;
      set({ status: 'off' });
      return;
    }
    await open(next);
  } catch (e: any) {
    wanted = false;
    link = null;
    set({ status: 'off', error: e?.message ?? 'Could not connect.' });
  }
}

/** Try to reconnect silently to the adapter used before (no picker). */
export async function resumeObd(): Promise<void> {
  if (probing || !(await obdEnabled()) || state.status !== 'off' || wanted) return;
  wanted = true;
  try {
    const next = await connectKnown();
    if (!next) {
      wanted = false;
      return;
    }
    await open(next);
  } catch {
    wanted = false;
    link = null;
    set({ status: 'off' });
  }
}

export function disconnectObd() {
  wanted = false;
  if (pollTimer) clearTimeout(pollTimer);
  link?.close();
  link = null;
  set({ status: 'off', error: null });
}

/** Stop using OBD altogether: back to the manual layout. */
export async function forgetObd() {
  disconnectObd();
  await kv.setItem(ENABLED_KEY, '');
  set({ soc: null, at: null, name: null });
}
