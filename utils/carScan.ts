import { Platform } from 'react-native';
import { kv } from './kv';
import * as Trip from './tripTracker';
import { getObd, obdExclusive, type ObdRaw } from './obd';

/**
 * Car data scan: finding out what else the car is willing to tell over the OBD
 * adapter, without disturbing it.
 *
 * Why so careful: a scan that asked every control unit of the car in turn left
 * the car unable to start charging until its fault codes were cleared. So:
 *
 * - READ ONLY. Every request to the car goes through `ask`, which lets through
 *   only: standard OBD values (service 01), fault code reads (03, 07, 0A, and
 *   19 02 for units that keep their codes the workshop way) and "read data by
 *   identifier" (22). Nothing that writes, resets, opens
 *   a diagnostic session, unlocks, runs a test or controls an output can be
 *   sent from here. Clearing fault codes (04) has its own function and is only
 *   called after the user confirmed it.
 * - ONE UNIT. Requests go to the control unit that already reports the battery
 *   and to no other. Without such a unit there is no scan: nothing is ever
 *   broadcast to the whole car.
 * - PARKED. Not during a drive, not while the car is charging.
 * - SLOW, IN SMALL BLOCKS, with the fault codes compared before and after.
 *   A new fault code stops the scan.
 */

export class ScanStop extends Error {}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const hex2 = (n: number) => n.toString(16).toUpperCase().padStart(2, '0');

// ---- log ----

let log: string[] = [];
function note(line: string) {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  log.push(`${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())} ${line}`);
  if (log.length > 20000) log = log.slice(-15000);
}
export function scanLog(): string {
  return log.join('\n');
}
export function clearScanLog() {
  log = [];
}

// ---- what may be sent ----

// 1902xx = "report fault codes by status": a read, answered without opening a diagnostic session
const READ_ONLY = [/^01[0-9A-F]{2}$/, /^03$/, /^07$/, /^0A$/, /^1902[0-9A-F]{2}$/, /^22[0-9A-F]{4}$/];
// ATSH picks who is asked: all units that follow the OBD standard (7DF), or one of them (7E0–7E7)
const ADAPTER_ONLY = [/^ATRV$/, /^ATDPN$/, /^ATH[01]$/, /^ATCAF[01]$/, /^ATSH(7DF|7E[0-7])$/];
/** The adapter reports a problem on the car's network: stop at once. */
const TROUBLE = /CAN ERROR|BUS ERROR|BUS BUSY|BUS INIT|FB ERROR|LV RESET|UNABLE TO CONNECT|ACT ALERT/;

async function adapter(raw: ObdRaw, c: string): Promise<string> {
  if (!ADAPTER_ONLY.some((r) => r.test(c))) throw new ScanStop(`Not allowed: ${c}`);
  const a = await raw.send(c, 3000);
  note(`> ${c}  < ${a}`);
  return a;
}

async function ask(raw: ObdRaw, request: string, timeoutMs = 4000): Promise<string> {
  if (!READ_ONLY.some((r) => r.test(request))) throw new ScanStop(`Not allowed: ${request}`);
  return transmit(raw, request, timeoutMs);
}

async function transmit(raw: ObdRaw, request: string, timeoutMs: number): Promise<string> {
  const a = await raw.send(request, timeoutMs);
  note(`> ${request}  < ${a}`);
  if (TROUBLE.test(a)) throw new ScanStop(`The adapter reported "${a}". The scan was stopped.`);
  return a;
}

/**
 * The data bytes of an answer, as one hex string, or null when the unit did
 * not answer. Long answers arrive in numbered pieces ("0:62F1…", "1:…").
 */
export function payload(answer: string): string | null {
  const tokens = answer.split(/\s+/).filter(Boolean);
  const pieces = tokens.filter((t) => /^[0-9A-F]:[0-9A-F]*$/.test(t));
  if (pieces.length) {
    let data = pieces.map((t) => t.slice(2)).join('');
    const len = tokens.find((t) => /^[0-9A-F]{3}$/.test(t));
    if (len) data = data.slice(0, parseInt(len, 16) * 2);
    return data || null;
  }
  const single = tokens.find((t) => /^[0-9A-F]+$/.test(t) && t.length >= 2 && t.length % 2 === 0);
  return single ?? null;
}

// ---- before anything is sent ----

/** Why a scan must not run right now, or null when it may. */
export function scanBlocked(): string | null {
  const obd = getObd();
  if (obd.status !== 'connected') return 'Connect the OBD adapter first.';
  if (Trip.getTrip()) return 'Finish the drive first. The scan only runs with the car parked.';
  if (obd.charging) return 'The car is charging. Unplug it and wait a minute before scanning.';
  return null;
}

function needUnit(raw: ObdRaw): void {
  if (!raw.unit) {
    throw new ScanStop('The car did not name the unit that reports the battery, so nothing is asked.');
  }
}

// ---- which unit is asked ----

const UNIT_KEY = 'ev_scan_unit';
/** A unit found with findUnits and chosen by the user, or null: the unit that reports the battery %. */
let target: string | null = null;
let targetLoaded = false;

export async function getScanUnit(): Promise<string | null> {
  if (!targetLoaded) {
    const v = await kv.getItem(UNIT_KEY);
    target = v && /^7E[0-7]$/.test(v) ? v : null;
    targetLoaded = true;
  }
  return target;
}

export async function setScanUnit(address: string | null) {
  if (address && !/^7E[0-7]$/.test(address)) throw new ScanStop('Unknown unit.');
  target = address;
  targetLoaded = true;
  await kv.setItem(UNIT_KEY, address ?? '');
}

/** Point the adapter at the chosen unit. The adapter is pointed back when the step ends (see obdExclusive). */
async function aim(raw: ObdRaw): Promise<void> {
  needUnit(raw);
  const unit = await getScanUnit();
  if (unit && unit !== raw.unit) await adapter(raw, `ATSH${unit}`);
}

async function session<T>(title: string, fn: (raw: ObdRaw) => Promise<T>): Promise<T> {
  const blocked = scanBlocked();
  if (blocked) throw new ScanStop(blocked);
  note(`=== ${title} (${Platform.OS}) ===`);
  try {
    return await obdExclusive(fn);
  } catch (e: any) {
    note(`!! ${e?.message ?? e}`);
    throw e;
  }
}

// ---- 1. the 12 V battery, measured by the adapter itself ----

export async function readVoltage(): Promise<number | null> {
  return session('12 V battery', async (raw) => {
    const m = (await adapter(raw, 'ATRV')).match(/(\d+\.\d+)\s*V/i);
    return m ? parseFloat(m[1]) : null;
  });
}

// ---- 2. listening only ----

export interface Heard {
  /** how many different messages the car sent by itself */
  kinds: number;
  /** how many messages in all */
  total: number;
  /** the adapter could not keep up (very busy network) */
  overflow: boolean;
  /** message id → how often, and the last content seen */
  messages: { id: string; count: number; last: string }[];
}

/** Records what the car sends by itself. Nothing is sent to the car. */
export async function listenOnly(seconds = 8): Promise<Heard> {
  return session('Listen only', async (raw) => {
    const proto = (await adapter(raw, 'ATDPN')).replace(/[^0-9A-F]/g, '').slice(-1);
    // 29-bit message ids on protocols 7 and 9, 11-bit otherwise
    const idLen = proto === '7' || proto === '9' ? 8 : 3;
    await adapter(raw, 'ATH1');
    await adapter(raw, 'ATCAF0');
    const text = await raw.listen(seconds * 1000);
    const seen = new Map<string, { count: number; last: string }>();
    let total = 0;
    for (const line of text.split(/[\r\n]+/)) {
      const l = line.replace(/\s/g, '');
      if (!/^[0-9A-F]+$/.test(l) || l.length <= idLen) continue;
      const id = l.slice(0, idLen);
      const cur = seen.get(id) ?? { count: 0, last: '' };
      cur.count++;
      cur.last = l.slice(idLen);
      seen.set(id, cur);
      total++;
    }
    const messages = [...seen.entries()]
      .map(([id, v]) => ({ id, ...v }))
      .sort((a, b) => a.id.localeCompare(b.id));
    for (const m of messages) note(`heard ${m.id} x${m.count} ${m.last}`);
    const overflow = /BUFFER FULL/.test(text);
    note(`heard ${messages.length} kinds, ${total} messages${overflow ? ', adapter overflowed' : ''}`);
    return { kinds: messages.length, total, overflow, messages };
  });
}

// ---- 3. standard values of the battery unit ----

export interface StdValue {
  pid: string;
  name: string;
  /** readable value, or the raw bytes when the meaning is not known */
  value: string;
  raw: string;
}

type Decoder = (b: number[]) => string;
const u16 = (b: number[], i = 0) => b[i] * 256 + b[i + 1];
const STANDARD: Record<number, [string, Decoder | null]> = {
  0x01: ['Warning lamp and stored codes', (b) => `${b[0] & 0x80 ? 'lamp ON' : 'lamp off'}, ${b[0] & 0x7f} code(s)`],
  0x04: ['Load', (b) => `${Math.round((b[0] * 100) / 255)} %`],
  0x05: ['Coolant temperature', (b) => `${b[0] - 40} °C`],
  0x0c: ['Motor speed', (b) => `${Math.round(u16(b) / 4)} rpm`],
  0x0d: ['Speed', (b) => `${b[0]} km/h`],
  0x11: ['Throttle', (b) => `${Math.round((b[0] * 100) / 255)} %`],
  0x1c: ['OBD standard', (b) => `type ${b[0]}`],
  0x1f: ['Time since start', (b) => `${u16(b)} s`],
  0x21: ['Distance with warning lamp on', (b) => `${u16(b)} km`],
  0x30: ['Warm-ups since codes cleared', (b) => `${b[0]}`],
  0x31: ['Distance since codes cleared', (b) => `${u16(b)} km`],
  0x33: ['Air pressure', (b) => `${b[0]} kPa`],
  0x42: ['Control unit voltage', (b) => `${(u16(b) / 1000).toFixed(2)} V`],
  0x46: ['Outside temperature', (b) => `${b[0] - 40} °C`],
  0x49: ['Accelerator pedal', (b) => `${Math.round((b[0] * 100) / 255)} %`],
  0x4a: ['Accelerator pedal 2', (b) => `${Math.round((b[0] * 100) / 255)} %`],
  0x4d: ['Time with warning lamp on', (b) => `${u16(b)} min`],
  0x4e: ['Time since codes cleared', (b) => `${u16(b)} min`],
  0x51: ['Fuel type', (b) => (b[0] === 8 ? 'electric' : `type ${b[0]}`)],
  0x5a: ['Accelerator pedal (relative)', (b) => `${Math.round((b[0] * 100) / 255)} %`],
  0x5b: ['Battery', (b) => `${((b[0] * 100) / 255).toFixed(1)} %`],
  0x9a: ['Electric drive system data', null],
  0xa6: ['Odometer', (b) => `${(((b[0] * 256 + b[1]) * 65536 + u16(b, 2)) / 10).toFixed(1)} km`],
};

const bytes = (hex: string) => (hex.match(/../g) ?? []).map((h) => parseInt(h, 16));

/** Which standard values the unit offers, and each of them read once. */
export async function standardValues(onProgress?: (done: number, of: number) => void): Promise<StdValue[]> {
  return session('Standard values', async (raw) => {
    await aim(raw);
    return stdValues(raw, onProgress);
  });
}

async function stdValues(raw: ObdRaw, onProgress?: (done: number, of: number) => void): Promise<StdValue[]> {
  {
    const offered: number[] = [];
    // each "what do you support" answer covers the next 32 values; the last bit says whether there is more
    for (let base = 0; base <= 0xc0; base += 0x20) {
      const data = payload(await ask(raw, `01${hex2(base)}`));
      if (!data || !data.startsWith(`41${hex2(base)}`) || data.length < 12) break;
      const bits = parseInt(data.slice(4, 12), 16);
      for (let i = 0; i < 32; i++) if ((bits >>> (31 - i)) & 1) offered.push(base + i + 1);
      if (!(bits & 1)) break;
      await sleep(80);
    }
    const wanted = offered.filter((p) => p % 0x20 !== 0);
    const out: StdValue[] = [];
    let quiet = 0;
    for (let i = 0; i < wanted.length; i++) {
      const pid = wanted[i];
      onProgress?.(i, wanted.length);
      const data = payload(await ask(raw, `01${hex2(pid)}`));
      await sleep(80);
      if (!data || !data.startsWith(`41${hex2(pid)}`)) {
        if (++quiet >= 8) throw new ScanStop('The car stopped answering. The scan was stopped.');
        continue;
      }
      quiet = 0;
      const rawHex = data.slice(4);
      const known = STANDARD[pid];
      let value = rawHex;
      try {
        if (known?.[1]) value = known[1](bytes(rawHex));
      } catch {}
      out.push({ pid: hex2(pid), name: known?.[0] ?? `Value ${hex2(pid)}`, value, raw: rawHex });
    }
    return out;
  }
}

// ---- 4. fault codes of the battery unit ----

export interface FaultCodes {
  stored: string[];
  pending: string[];
  permanent: string[];
  /** failing right now, where the unit says so (the others are only remembered) */
  active: string[];
  /** false when the unit would not say: "no codes" then means nothing */
  checked: boolean;
}

/** Two bytes → "P0A1F". */
function codeName(hi: number, lo: number): string {
  return 'PCBU'[hi >> 6] + ((hi >> 4) & 3).toString() + (hi & 15).toString(16).toUpperCase() + hex2(lo);
}

function parseCodes(data: string | null, reply: string): string[] {
  if (!data || !data.startsWith(reply)) return [];
  let rest = data.slice(2);
  // on CAN the first byte is the number of codes
  if (rest.length % 4 === 2) rest = rest.slice(2);
  const out: string[] = [];
  const b = bytes(rest);
  for (let i = 0; i + 1 < b.length; i += 2) {
    if (b[i] === 0 && b[i + 1] === 0) continue;
    out.push(codeName(b[i], b[i + 1]));
  }
  return out;
}

/** Units that refuse the standard fault code questions and are asked the workshop way instead. */
const workshopWay = new Set<string>();

async function codes(raw: ObdRaw, of?: string): Promise<FaultCodes> {
  needUnit(raw);
  const unit = of ?? (await getScanUnit()) ?? raw.unit ?? '';
  if (!workshopWay.has(unit)) {
    const first = payload(await ask(raw, '03'));
    if (first && first.startsWith('7F03')) {
      workshopWay.add(unit);
    } else if (first) {
      const stored = parseCodes(first, '43');
      await sleep(80);
      const pending = parseCodes(payload(await ask(raw, '07')), '47');
      await sleep(80);
      const permanent = parseCodes(payload(await ask(raw, '0A')), '4A');
      return { stored, pending, permanent, active: [], checked: true };
    }
    await sleep(80);
  }
  // codes that failed now (01), are not confirmed yet (04) or are confirmed (08)
  const data = payload(await ask(raw, '19020D', 6000));
  if (!data || !data.startsWith('5902')) {
    note('this unit does not let its fault codes be read');
    return { stored: [], pending: [], permanent: [], active: [], checked: false };
  }
  const stored: string[] = [];
  const pending: string[] = [];
  const active: string[] = [];
  // after "59 02 <mask>": three bytes of code and one of status, repeated
  const b = bytes(data.slice(6));
  for (let i = 0; i + 3 < b.length; i += 4) {
    if (!(b[i + 3] & 0x0d)) continue;
    const name = `${codeName(b[i], b[i + 1])}-${hex2(b[i + 2])}`;
    (b[i + 3] & 0x08 ? stored : pending).push(name);
    if (b[i + 3] & 0x01) active.push(name);
  }
  return { stored, pending, permanent: [], active, checked: true };
}

export async function readCodes(): Promise<FaultCodes> {
  return session('Fault codes', async (raw) => {
    await aim(raw);
    return codes(raw);
  });
}

export function allCodes(c: FaultCodes): string[] {
  return [...new Set([...c.stored, ...c.pending, ...c.permanent])].sort();
}

const AREAS: Record<string, string> = {
  P: 'drive system',
  C: 'chassis',
  B: 'body',
  U: 'communication between the car’s control units',
};
/** What the letter of a fault code stands for. */
export function codeArea(code: string): string {
  return AREAS[code[0]] ?? 'unknown';
}

/**
 * Clears the fault codes of the battery unit. Only call after the user has
 * confirmed: this is the one request here that changes something in the car.
 */
export async function clearCodes(): Promise<FaultCodes> {
  return session('Clear fault codes (confirmed by the user)', async (raw) => {
    await aim(raw);
    await transmit(raw, '04', 6000);
    await sleep(1500);
    return codes(raw);
  });
}

// ---- which units of the car answer ----

export interface UnitInfo {
  /** request address, e.g. 7E4 */
  address: string;
  /** what the unit calls itself, when it says */
  name: string | null;
  /** battery % as this unit reports it, when it does */
  battery: number | null;
  /** the unit the app already reads the battery % from */
  current: boolean;
}

/**
 * Finds the units that follow the OBD standard. One standard question
 * ("which values do you support") goes to all of them at once: the same thing
 * every OBD app, this one included, sends when it connects. Each unit that
 * answers is then asked, alone, for its name and for the battery %.
 * No other address is tried: a unit that does not answer the standard
 * question is left alone.
 */
export async function findUnits(): Promise<UnitInfo[]> {
  return session('Which units answer', async (raw) => {
    needUnit(raw);
    await adapter(raw, 'ATH1');
    await adapter(raw, 'ATSH7DF');
    const answer = await ask(raw, '0100', 8000);
    // with the sender shown, every answer starts with its address: 7E8 … 7EF
    const senders = new Set<string>();
    for (const t of answer.split(/\s+/)) {
      const m = t.match(/^(7E[89A-F])[0-9A-F]{4,}$/);
      if (m) senders.add(m[1]);
    }
    await adapter(raw, 'ATH0');
    const out: UnitInfo[] = [];
    for (const sender of [...senders].sort()) {
      const address = (parseInt(sender, 16) - 8).toString(16).toUpperCase();
      await adapter(raw, `ATSH${address}`);
      await sleep(80);
      const id = payload(await ask(raw, '22F197'));
      let name: string | null = null;
      if (id && id.startsWith('62F197')) {
        name = bytes(id.slice(6))
          .filter((b) => b >= 32 && b < 127)
          .map((b) => String.fromCharCode(b))
          .join('')
          .trim();
      }
      await sleep(80);
      const soc = payload(await ask(raw, '015B'));
      const battery = soc && soc.startsWith('415B') ? Math.round((parseInt(soc.slice(4, 6), 16) * 1000) / 255) / 10 : null;
      out.push({ address, name: name || null, battery, current: address === raw.unit });
      note(`unit ${address}: ${name || 'no name'}${battery != null ? `, battery ${battery} %` : ''}`);
    }
    if (!out.length) note('no unit answered the standard question');
    return out;
  });
}

// ---- 5. everything else the battery unit offers ----

const HITS_KEY = 'ev_scan_hits';
const DONE_KEY = 'ev_scan_blocks';

export interface Hit {
  /** identifier, four hex digits */
  id: string;
  /** the value as hex bytes */
  data: string;
}

/**
 * Blocks of 256 identifiers, named by their first two hex digits, in the
 * order most likely to hold something: identification first, then the low
 * ranges manufacturers usually use for live values.
 */
const FIRST = ['F1', '01', '02', '00', '10', '11', '20', '21', '03', '04', '05', 'D0', 'E0', 'F0', 'A0', 'B0', 'C0', '30', '40'];
export const BLOCKS: string[] = [
  ...FIRST,
  ...Array.from({ length: 256 }, (_, i) => hex2(i)).filter((b) => !FIRST.includes(b)),
];

/** Each unit keeps its own list of finished blocks and found values. */
async function keys(): Promise<{ done: string; hits: string }> {
  const unit = await getScanUnit();
  return unit ? { done: `${DONE_KEY}_${unit}`, hits: `${HITS_KEY}_${unit}` } : { done: DONE_KEY, hits: HITS_KEY };
}

export async function scanProgress(): Promise<{ done: string[]; hits: Hit[] }> {
  let done: string[] = [];
  let hits: Hit[] = [];
  try {
    const k = await keys();
    done = JSON.parse((await kv.getItem(k.done)) ?? '[]');
    hits = JSON.parse((await kv.getItem(k.hits)) ?? '[]');
  } catch {}
  return { done, hits };
}

export async function resetScanProgress() {
  const k = await keys();
  await kv.setItem(k.done, '[]');
  await kv.setItem(k.hits, '[]');
}

export interface BlockResult {
  block: string;
  hits: Hit[];
  /** the user stopped it before the end */
  stopped: boolean;
  /** the fault codes could be compared before and after */
  checked: boolean;
}

/** The car's serial number is nobody's business: kept out of the log and the results. */
const PRIVATE = new Set(['F190']);

/**
 * Asks the battery unit for the 256 identifiers of one block, one at a time.
 * Fault codes are read before and after; a new one stops the scan with an
 * error that names it.
 */
export async function scanBlock(
  block: string,
  onProgress: (done: number, hits: number) => void,
  shouldStop: () => boolean
): Promise<BlockResult> {
  if (!/^[0-9A-F]{2}$/.test(block)) throw new ScanStop('Unknown block.');
  return session(`Block ${block}xx`, async (raw) => {
    await aim(raw);
    const first = await codes(raw);
    const before = allCodes(first);
    const found: Hit[] = [];
    let quiet = 0;
    let refused = 0;
    let stopped = false;
    for (let i = 0; i < 256; i++) {
      if (shouldStop()) {
        stopped = true;
        break;
      }
      if (scanBlocked()) throw new ScanStop(scanBlocked()!);
      const id = block + hex2(i);
      let answer: string;
      if (PRIVATE.has(id)) {
        // asked like the others, but the answer is not written down
        answer = await raw.send(`22${id}`, 4000);
        note(`> 22${id}  < (not recorded)`);
        if (TROUBLE.test(answer)) throw new ScanStop('The adapter reported a network problem. The scan was stopped.');
      } else {
        answer = await ask(raw, `22${id}`);
      }
      const data = payload(answer);
      if (data && data.startsWith(`62${id}`)) {
        quiet = 0;
        refused = 0;
        found.push({ id, data: PRIVATE.has(id) ? '(not recorded)' : data.slice(6) });
      } else if (data && data.startsWith('7F22')) {
        quiet = 0;
        // 11 = the unit does not know this kind of request at all
        if (data.slice(4, 6) === '11' && ++refused >= 3) {
          throw new ScanStop('This unit does not answer this kind of request. Nothing more was asked.');
        }
      } else if (++quiet >= 12) {
        throw new ScanStop('The car stopped answering (switched off?). The scan was stopped.');
      }
      onProgress(i + 1, found.length);
      await sleep(70);
    }
    await sleep(300);
    const last = await codes(raw);
    const after = allCodes(last);
    const checked = first.checked && last.checked;
    const fresh = after.filter((c) => !before.includes(c));

    const saved = await scanProgress();
    const hits = [...saved.hits.filter((h) => !h.id.startsWith(block)), ...found];
    const k = await keys();
    await kv.setItem(k.hits, JSON.stringify(hits));
    if (!stopped && !fresh.length) {
      await kv.setItem(k.done, JSON.stringify([...new Set([...saved.done, block])]));
    }
    note(`block ${block}: ${found.length} value(s)${stopped ? ', stopped by the user' : ''}${checked ? '' : ', fault codes NOT checked'}`);
    if (fresh.length) {
      throw new ScanStop(
        `New fault code after this block: ${fresh.join(', ')}. The scan was stopped. Clear the codes and check that the car charges before going on.`
      );
    }
    return { block, hits: found, stopped, checked };
  });
}

/** Everything found so far, as text to send on. */
export async function scanReport(): Promise<string> {
  const { done, hits } = await scanProgress();
  const unit = await getScanUnit();
  const lines = [
    'Range Pilot car data scan',
    new Date().toISOString(),
    `Unit: ${unit ?? 'the one that reports the battery %'}`,
    `Blocks finished: ${done.join(' ') || 'none'}`,
    '',
    'Values found (identifier: bytes):',
    ...hits.map((h) => `${h.id}: ${h.data}`),
    '',
    'Log:',
    scanLog(),
  ];
  return lines.join('\n');
}


// ---- diagnostics: one read-only check of the car, kept for the Diagnostics screens ----

/** What a 12 V reading says. */
export function voltageVerdict(v: number): { text: string; tone: 'ok' | 'warn' | 'bad' } {
  if (v >= 13.2) return { text: 'Being charged by the car. Fine.', tone: 'ok' };
  if (v >= 12.3) return { text: 'Fine.', tone: 'ok' };
  if (v >= 11.9) return { text: 'A little low. Worth watching.', tone: 'warn' };
  return { text: 'Low. Have the 12 V battery checked.', tone: 'bad' };
}

export interface DiagUnit {
  /** request address, e.g. 7E2 */
  address: string;
  /** what the unit calls itself (BMS, MCU…), when it says */
  name: string | null;
  /** the unit the app reads the battery % from */
  current: boolean;
  part: string | null;
  software: string | null;
  hardware: string | null;
  /** build date, 2024-08-15 */
  built: string | null;
  /** null: the unit was not asked (it did not give its name) */
  codes: FaultCodes | null;
}

/** The drive battery as its own control unit reports it. */
export interface Pack {
  /** every cell, in millivolts */
  cells: number[];
  /** temperature sensors, as the unit sends them (°C + 40) */
  temps: number[];
}

/**
 * Battery units known to give their cells, by part number.
 * Forthing S7 ("S50EVK-…"): cell n is value 1E00 + n in millivolts (104 cells),
 * the temperature sensors are 1E70–1E83 in one byte each.
 * Forthing T5 EV ("SX5GEV-2101100"): 99 cells at 1E21–1E83 in millivolts (they
 * add up to the pack voltage in 1E00), fifteen temperature sensors at
 * 1E10–1E1E in one byte each (°C + 40; read 16 and 17 °C in a December scan).
 */
const PACKS = [
  { part: /^S50EVK/, cells: { from: 0x1e00, max: 0x68 }, temps: { from: 0x1e70, max: 0x14 } },
  { part: /^SX5GEV/, cells: { from: 0x1e21, max: 0x63 }, temps: { from: 0x1e10, max: 0x0f } },
];

async function readPack(raw: ObdRaw, layout: (typeof PACKS)[number]): Promise<Pack | null> {
  const list = async (from: number, max: number, width: number, ok: (v: number) => boolean) => {
    const out: number[] = [];
    let missed = 0;
    for (let i = 0; i < max && missed < 3; i++) {
      if (scanBlocked()) throw new ScanStop(scanBlocked()!);
      const id = (from + i).toString(16).toUpperCase().padStart(4, '0');
      const data = payload(await ask(raw, `22${id}`));
      await sleep(40);
      const v = data && data.startsWith(`62${id}`) && data.length === 6 + width ? parseInt(data.slice(6), 16) : NaN;
      if (ok(v)) {
        out.push(v);
        missed = 0;
      } else missed++;
    }
    return out;
  };
  const cells = await list(layout.cells.from, layout.cells.max, 4, (v) => v > 1500 && v < 5000);
  if (cells.length < 8) return null;
  // 41 (25 °C) on every unused input, so only what differs from the standard's "no sensor" zero is kept
  const temps = await list(layout.temps.from, layout.temps.max, 2, (v) => v > 0 && v < 140);
  return { cells, temps };
}

// ---- battery temperature outside the parked check (utils/packTemp.ts) ----

/**
 * Finds the battery unit of a car whose layout is known: the standard question
 * to all units, then each that answers is asked for its part number. Returns
 * its address, or null. Only asked with the car standing.
 *
 * No pauses in this and the two readers below: they also run with the app in
 * the background, where a timer does not fire and a pause would never end
 * (holding the adapter, so the battery % would stop too). The adapter answers
 * one request before it takes the next, which is all the pacing they need.
 */
export async function findPackUnit(raw: ObdRaw): Promise<string | null> {
  await raw.send('ATH1');
  await raw.send('ATSH7DF');
  const answer = await raw.send('0100', 8000);
  const senders = new Set<string>();
  for (const t of answer.split(/\s+/)) {
    const hit = t.match(/^(7E[89A-F])[0-9A-F]{4,}$/);
    if (hit) senders.add(hit[1]);
  }
  await raw.send('ATH0');
  for (const sender of [...senders].sort()) {
    const address = (parseInt(sender, 16) - 8).toString(16).toUpperCase();
    await raw.send(`ATSH${address}`);
    const data = payload(await raw.send('22F187', 3000));
    const part = data && data.startsWith('62F187') ? data.slice(6) : null;
    if (part && PACKS.some((k) => k.part.test(printable(part)))) return address;
  }
  return null;
}

/**
 * The battery's temperature sensors, read from the unit at `address`: twenty
 * short read requests, nothing else. Null when the unit does not give them
 * (another car), so the caller stops asking.
 */
/** which battery unit layout the unit at an address has, asked once per connection */
let layoutAt: { address: string; layout: (typeof PACKS)[number] } | null = null;
export function forgetPackLayout() {
  layoutAt = null;
}

export async function readPackTemps(raw: ObdRaw, address: string): Promise<{ low: number; high: number } | null> {
  if (!/^7E[0-7]$/.test(address)) return null;
  await raw.send(`ATSH${address}`);
  if (!layoutAt || layoutAt.address !== address) {
    // the unit says which battery it is by its part number: one read request
    const a = await raw.send('22F187', 3000);
    if (TROUBLE.test(a)) return null;
    const data = payload(a);
    const part = data && data.startsWith('62F187') ? printable(data.slice(6)) : null;
    const layout = part ? PACKS.find((k) => k.part.test(part)) : undefined;
    if (!layout) return null;
    layoutAt = { address, layout };
  }
  const { from, max } = layoutAt.layout.temps;
  const out: number[] = [];
  let missed = 0;
  for (let i = 0; i < max && missed < 3; i++) {
    const id = (from + i).toString(16).toUpperCase().padStart(4, '0');
    const a = await raw.send(`22${id}`, 2000);
    if (TROUBLE.test(a)) return null;
    const data = payload(a);
    const v = data && data.startsWith(`62${id}`) && data.length === 8 ? parseInt(data.slice(6), 16) : NaN;
    if (v > 0 && v < 140) {
      out.push(v - 40);
      missed = 0;
    } else missed++;
  }
  return out.length >= 4 ? { low: Math.min(...out), high: Math.max(...out) } : null;
}

/**
 * The battery unit's own energy counters, for consumption during a drive
 * (Forthing S7): charge taken out since the car was switched on (1EC3) and
 * charge regenerated over the car's life (1EDC), both in steps of 0.1 Ah, and
 * the pack voltage (1EA2, 0.1 V). Three read requests. Null when the unit does
 * not give them.
 */
export async function readPackEnergy(
  raw: ObdRaw,
  address: string
): Promise<{ outAh: number; regenAh: number; volts: number } | null> {
  if (!/^7E[0-7]$/.test(address)) return null;
  await raw.send(`ATSH${address}`);
  const value = async (id: string): Promise<number | null> => {
    const a = await raw.send(`22${id}`, 2000);
    if (TROUBLE.test(a)) return null;
    const data = payload(a);
    return data && data.startsWith(`62${id}`) && data.length > 6 && data.length <= 14 ? parseInt(data.slice(6), 16) : null;
  };
  const out = await value('1EC3');
  if (out == null) return null;
  const regen = await value('1EDC');
  const v = await value('1EA2');
  if (regen == null || v == null || v < 1500 || v > 9000) return null;
  return { outAh: out / 10, regenAh: regen / 10, volts: v / 10 };
}

export interface PackSummary {
  count: number;
  /** volts */
  high: number;
  low: number;
  /** millivolts between the highest and the lowest cell */
  spread: number;
  verdict: { text: string; tone: 'ok' | 'warn' | 'bad' };
  /** °C, lowest and highest sensor; null when the unit gave none */
  temp: { low: number; high: number } | null;
  /** Cold / OK / Hot, with what it means for the driver */
  tempVerdict: { label: string; text: string; tone: 'ok' | 'warn' | 'bad' } | null;
}

/**
 * How the battery's temperature reads for a driver. The coldest sensor decides
 * "cold" and the warmest "hot": a lithium iron phosphate pack gives less range
 * and charges slowly below about 10 °C, and should not be fast-charged hot.
 */
export function batteryTempVerdict(low: number, high: number): NonNullable<PackSummary['tempVerdict']> {
  if (high >= 50) return { label: 'Hot', text: 'Hot. Let it cool before fast charging or hard driving.', tone: 'bad' };
  if (high >= 42) return { label: 'Warm', text: 'Warm. Fine to drive; fast charging may be slowed by the car.', tone: 'warn' };
  if (low < 0) return { label: 'Very cold', text: 'Very cold. Clearly less range, and charging starts slowly.', tone: 'bad' };
  if (low < 10) return { label: 'Cold', text: 'Cold. Expect less range and slower charging until it warms up.', tone: 'warn' };
  return { label: 'OK', text: 'OK. A good temperature for driving and charging.', tone: 'ok' };
}

export function packSummary(p: Pack): PackSummary {
  const high = Math.max(...p.cells);
  const low = Math.min(...p.cells);
  const spread = high - low;
  const verdict: PackSummary['verdict'] =
    spread <= 30
      ? { text: 'Cells are even. Fine.', tone: 'ok' }
      : spread <= 80
        ? { text: 'Cells are a little uneven. Normal when nearly full or nearly empty.', tone: 'warn' }
        : { text: 'Cells are uneven. The battery % can drop quickly when low.', tone: 'bad' };
  const t = p.temps.map((v) => v - 40);
  return {
    count: p.cells.length,
    high: high / 1000,
    low: low / 1000,
    spread,
    verdict,
    temp: t.length ? { low: Math.min(...t), high: Math.max(...t) } : null,
    tempVerdict: t.length ? batteryTempVerdict(Math.min(...t), Math.max(...t)) : null,
  };
}

export interface Diagnosis {
  /** when the check ran (ms) */
  at: number;
  /** the drive battery's cells, on cars whose battery unit gives them */
  pack?: Pack | null;
  /** 12 V battery as the adapter measures it */
  volts: number | null;
  /** standard values of the unit that reports the battery % */
  values: StdValue[];
  units: DiagUnit[];
}

const DIAG_KEY = 'ev_diag_last';

export async function lastDiagnosis(): Promise<Diagnosis | null> {
  try {
    const d = JSON.parse((await kv.getItem(DIAG_KEY)) ?? 'null');
    return d && typeof d.at === 'number' && Array.isArray(d.units) && Array.isArray(d.values) ? d : null;
  } catch {
    return null;
  }
}

const printable = (hex: string) =>
  bytes(hex)
    .filter((b) => b >= 32 && b < 127)
    .map((b) => String.fromCharCode(b))
    .join('')
    .trim();

/** One identification value of the unit the adapter points at, or null. */
async function ident(raw: ObdRaw, id: string): Promise<string | null> {
  const data = payload(await ask(raw, `22${id}`));
  await sleep(80);
  return data && data.startsWith(`62${id}`) && /[1-9A-F]/.test(data.slice(6)) ? data.slice(6) : null;
}

/**
 * The whole check, read-only and with the car parked (see the top of this file):
 * the 12 V battery, the standard values of the unit that reports the battery %,
 * then each unit that answers the standard question is asked for its name, its
 * versions and its fault codes. A unit that does not give its name is left alone.
 */
export async function diagnose(onStep?: (step: string) => void): Promise<Diagnosis> {
  const result = await session('Diagnostics', async (raw) => {
    needUnit(raw);
    const own = raw.unit!;
    if (!/^7E[0-7]$/.test(own)) throw new ScanStop('This car answers in a way the check does not know. Nothing was asked.');
    onStep?.('12 V battery');
    const m = (await adapter(raw, 'ATRV')).match(/(\d+\.\d+)\s*V/i);
    const volts = m ? parseFloat(m[1]) : null;

    onStep?.('Live values');
    await adapter(raw, `ATSH${own}`);
    const values = await stdValues(raw);

    onStep?.('Control units');
    await adapter(raw, 'ATH1');
    await adapter(raw, 'ATSH7DF');
    const answer = await ask(raw, '0100', 8000);
    const senders = new Set<string>();
    for (const t of answer.split(/\s+/)) {
      const hit = t.match(/^(7E[89A-F])[0-9A-F]{4,}$/);
      if (hit) senders.add(hit[1]);
    }
    await adapter(raw, 'ATH0');
    const units: DiagUnit[] = [];
    for (const sender of [...senders].sort()) {
      const address = (parseInt(sender, 16) - 8).toString(16).toUpperCase();
      if (scanBlocked()) throw new ScanStop(scanBlocked()!);
      await adapter(raw, `ATSH${address}`);
      await sleep(80);
      const nameHex = await ident(raw, 'F197');
      const unit: DiagUnit = {
        address,
        name: nameHex ? printable(nameHex) || null : null,
        current: address === own,
        part: null,
        software: null,
        hardware: null,
        built: null,
        codes: null,
      };
      // a unit that does not even give its name is not asked anything else
      if (nameHex || address === own) {
        onStep?.(unit.name ? `Control unit ${unit.name}` : 'Control units');
        const part = await ident(raw, 'F187');
        const software = await ident(raw, 'F189');
        const hardware = await ident(raw, 'F193');
        const built = await ident(raw, 'F199');
        unit.part = part ? printable(part) || null : null;
        unit.software = software && /^[0-9A-F]{2,8}$/.test(software) ? software : software ? printable(software) || null : null;
        unit.hardware = hardware && /^[0-9A-F]{2,8}$/.test(hardware) ? hardware : hardware ? printable(hardware) || null : null;
        unit.built = built && /^(19|20)\d{6}$/.test(built) ? `${built.slice(0, 4)}-${built.slice(4, 6)}-${built.slice(6, 8)}` : null;
        unit.codes = await codes(raw, address);
      }
      units.push(unit);
      note(`unit ${address}: ${unit.name ?? 'no name'}`);
    }
    let pack: Pack | null = null;
    for (const u of units) {
      const layout = u.part ? PACKS.find((k) => k.part.test(u.part!)) : undefined;
      if (!layout) continue;
      onStep?.('Battery cells');
      await adapter(raw, `ATSH${u.address}`);
      await sleep(80);
      pack = await readPack(raw, layout);
      if (pack) note(`battery cells: ${pack.cells.length}, sensors: ${pack.temps.length}`);
      // the drive screen reads the temperature from the same unit (utils/packTemp.ts)
      if (pack) await kv.setItem('ev_pack_unit', u.address);
      break;
    }
    return { at: Date.now(), volts, values, units, pack } as Diagnosis;
  });
  await kv.setItem(DIAG_KEY, JSON.stringify(result));
  return result;
}

/**
 * A temperature of exactly -40 °C is the lowest the standard can say: the unit
 * has no sensor for it and sends zero. Such a value is not shown.
 */
export function notMeasured(v: StdValue): boolean {
  return (v.pid === '05' || v.pid === '46') && /^0+$/.test(v.raw);
}

export interface DiagSummary {
  /** codes failing right now */
  active: string[];
  /** codes only remembered */
  stored: string[];
  /** units that would not say whether they hold codes */
  unchecked: number;
  tone: 'ok' | 'warn' | 'bad';
  /** "No active faults" */
  headline: string;
  detail: string;
}

/** The verdict shown on top of the Diagnostics screens. */
export function summarize(d: Diagnosis): DiagSummary {
  const active = new Set<string>();
  const stored = new Set<string>();
  let unchecked = 0;
  for (const u of d.units) {
    if (!u.codes) continue;
    if (!u.codes.checked) unchecked++;
    for (const c of u.codes.active) active.add(c);
    for (const c of allCodes(u.codes)) if (!u.codes.active.includes(c)) stored.add(c);
  }
  const low = d.volts != null && voltageVerdict(d.volts).tone !== 'ok';
  const a = [...active].sort();
  const st = [...stored].sort();
  if (a.length) {
    return { active: a, stored: st, unchecked, tone: 'bad', headline: `${a.length} active fault${a.length === 1 ? '' : 's'}`, detail: a.join(', ') };
  }
  const parts: string[] = [];
  if (st.length) parts.push(`${st.length} older fault${st.length === 1 ? ' is' : 's are'} stored: ${st.join(', ')}.`);
  if (low) parts.push('The 12 V battery is low.');
  if (unchecked) parts.push(`${unchecked} unit${unchecked === 1 ? '' : 's'} would not say.`);
  return {
    active: a,
    stored: st,
    unchecked,
    tone: st.length || low ? 'warn' : 'ok',
    headline: 'No active faults',
    detail: parts.join(' ') || 'Nothing stored either.',
  };
}
