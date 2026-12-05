import { PermissionsAndroid, Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import { BleManager, type Characteristic, type Device } from 'react-native-ble-plx';
import { kv } from './kv';
import type { FoundAdapter, ObdLink } from './obdTransport';

/**
 * Native (iOS / Android) version of the OBD adapter connection, over
 * Bluetooth LE. Same contract as the web version in obdTransport.ts.
 *
 * Android also reaches adapters with classic Bluetooth ("Bluetooth 3.0"),
 * which never show up in a Bluetooth LE search: the driver pairs the adapter
 * in the phone's Bluetooth settings, and it is then listed here and opened as
 * a serial connection (modules/range-pilot-car, RangePilotBtModule). iPhones
 * cannot talk to these adapters at all.
 */

export type { FoundAdapter, ObdLink };

const DEVICE_KEY = 'ev_obd_device';
const full = (short: string) => `0000${short}-0000-1000-8000-00805f9b34fb`;
// Serial-over-BLE services used by common ELM327 adapters (Vgate first)
export const SERVICES: string[] = [
  full('18f0'),
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  full('fff0'),
  full('ffe0'),
  full('ffe5'),
  full('ae30'),
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
];

let manager: BleManager | null = null;
const mgr = () => (manager ??= new BleManager());

export function transportSupported(): boolean {
  return true;
}

/** The app lists nearby adapters itself (there is no system picker). */
export const ownPicker = true;

// The adapter speaks plain ASCII; Bluetooth values travel as base64
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function toBase64(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i += 3) {
    const a = text.charCodeAt(i) & 0xff;
    const b = i + 1 < text.length ? text.charCodeAt(i + 1) & 0xff : NaN;
    const c = i + 2 < text.length ? text.charCodeAt(i + 2) & 0xff : NaN;
    out += B64[a >> 2];
    out += B64[((a & 3) << 4) | (isNaN(b) ? 0 : b >> 4)];
    out += isNaN(b) ? '=' : B64[((b & 15) << 2) | (isNaN(c) ? 0 : c >> 6)];
    out += isNaN(c) ? '=' : B64[c & 63];
  }
  return out;
}
function fromBase64(b64: string): string {
  let out = '';
  let bits = 0;
  let value = 0;
  for (const ch of b64) {
    const i = B64.indexOf(ch);
    if (i < 0) continue;
    value = (value << 6) | i;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((value >> bits) & 0xff);
    }
  }
  return out;
}

async function androidPermissions(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  const wanted =
    Number(Platform.Version) >= 31
      ? [PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN, PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT]
      : [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION];
  const result = await PermissionsAndroid.requestMultiple(wanted as any);
  return wanted.every((p) => (result as any)[p] === PermissionsAndroid.RESULTS.GRANTED);
}

/** Wait until Bluetooth is switched on (or report why it can't be used). */
function ready(): Promise<void> {
  return new Promise((resolve, reject) => {
    let done = false;
    const sub = mgr().onStateChange((s) => {
      if (done) return;
      if (s === 'PoweredOn') {
        done = true;
        sub.remove();
        resolve();
      } else if (s === 'PoweredOff' || s === 'Unauthorized' || s === 'Unsupported') {
        done = true;
        sub.remove();
        reject(
          new Error(
            s === 'PoweredOff'
              ? 'Bluetooth is switched off.'
              : s === 'Unauthorized'
                ? 'Range Pilot is not allowed to use Bluetooth. Allow it in the phone settings.'
                : 'This phone has no Bluetooth LE.'
          )
        );
      }
    }, true);
    setTimeout(() => {
      if (!done) {
        done = true;
        sub.remove();
        reject(new Error('Bluetooth is not ready.'));
      }
    }, 8000);
  });
}

// ---- classic Bluetooth ("3.0") adapters, Android only ----

type BtEvent = { session: number; name?: string; text?: string; error?: string };
const Bt: {
  paired(): string;
  connect(address: string): number;
  write(text: string): boolean;
  close(): void;
  addListener(name: string, cb: (e: BtEvent) => void): { remove(): void };
} | null = Platform.OS === 'android' ? requireOptionalNativeModule<any>('RangePilotBt') : null;

const CLASSIC = 'spp:';
/** Names OBD adapters go by. "V-LINK" is the Vgate iCar with Bluetooth 3.0. */
export const likelyAdapter = (name: string) =>
  /v-?link|vgate|obd|elm|icar|veepeak|carista|konnwei|viecar|vlinker|scan/i.test(name);

/** Paired classic adapters: by name, or by the kind of device they report (no phone, audio, watch…). */
function classicPaired(): FoundAdapter[] {
  if (!Bt) return [];
  try {
    const list: { id: string; name: string; serial: boolean }[] = JSON.parse(Bt.paired() || '[]');
    return list
      .filter((d) => d.name && (likelyAdapter(d.name) || d.serial))
      .map((d) => ({ id: CLASSIC + d.id, name: d.name, classic: true }));
  } catch {
    return [];
  }
}

function openClassic(address: string): Promise<ObdLink> {
  return new Promise((resolve, reject) => {
    if (!Bt) {
      reject(new Error('This adapter is not supported on this phone.'));
      return;
    }
    const bt = Bt;
    let dataCb: (t: string) => void = () => {};
    let goneCb: () => void = () => {};
    let opened = false;
    let closedByUs = false;
    let subs: { remove(): void }[] = [];
    const drop = () => {
      subs.forEach((s) => s.remove());
      subs = [];
    };
    let session = -1;
    const timer = setTimeout(() => {
      if (opened) return;
      closedByUs = true;
      drop();
      try {
        bt.close();
      } catch {}
      reject(new Error('The adapter did not answer. Is it plugged in, and the car switched on?'));
    }, 20000);
    subs = [
      bt.addListener('onOpen', (e) => {
        if (e.session !== session || opened) return;
        opened = true;
        clearTimeout(timer);
        kv.setItem(DEVICE_KEY, CLASSIC + address).catch(() => {});
        resolve({
          name: e.name || 'OBD adapter',
          async write(text) {
            if (!bt.write(text)) throw new Error('not connected');
          },
          onData(cb) {
            dataCb = cb;
          },
          onDisconnect(cb) {
            goneCb = cb;
          },
          reopen() {
            closedByUs = true;
            drop();
            return openClassic(address);
          },
          close() {
            closedByUs = true;
            drop();
            try {
              bt.close();
            } catch {}
          },
        });
      }),
      bt.addListener('onData', (e) => {
        if (e.session === session && e.text) dataCb(e.text);
      }),
      bt.addListener('onClosed', (e) => {
        if (e.session !== session) return;
        clearTimeout(timer);
        drop();
        if (!opened) {
          reject(
            new Error(
              'Could not connect to the adapter. Check that it is plugged in, the car is on, and no other app (Car Scanner…) is using it.'
            )
          );
        } else if (!closedByUs) goneCb();
      }),
    ];
    try {
      session = bt.connect(address);
    } catch (e: any) {
      clearTimeout(timer);
      drop();
      reject(new Error(e?.message ?? 'Could not connect to the adapter.'));
    }
  });
}

/** List nearby adapters. Returns a function that stops the search. */
export function scanAdapters(onFound: (a: FoundAdapter) => void, onError: (message: string) => void): () => void {
  let stopped = false;
  (async () => {
    try {
      if (!(await androidPermissions())) throw new Error('Bluetooth permission was not given.');
      await ready();
      if (stopped) return;
      // adapters with classic Bluetooth are not found by the search: they come from the phone's paired devices
      for (const a of classicPaired()) onFound(a);
      mgr().startDeviceScan(null, null, (error, device) => {
        if (error) {
          onError(error.message);
          return;
        }
        const name = device?.name ?? device?.localName;
        if (device && name) onFound({ id: device.id, name });
      });
    } catch (e: any) {
      onError(e?.message ?? 'Could not search for adapters.');
    }
  })();
  return () => {
    stopped = true;
    try {
      mgr().stopDeviceScan();
    } catch {}
  };
}

async function openDevice(id: string): Promise<ObdLink> {
  await ready();
  if (id.startsWith(CLASSIC)) {
    try {
      mgr().stopDeviceScan();
    } catch {}
    return openClassic(id.slice(CLASSIC.length));
  }
  try {
    mgr().stopDeviceScan();
  } catch {}
  let device: Device = await mgr().connectToDevice(id, { timeout: 12000 });
  device = await device.discoverAllServicesAndCharacteristics();

  let notify: Characteristic | undefined;
  let write: Characteristic | undefined;
  const services = await device.services();
  // known serial services first, then anything else that offers both directions
  const ordered = [
    ...SERVICES.map((u) => services.find((s) => s.uuid.toLowerCase() === u)).filter(Boolean),
    ...services.filter((s) => !SERVICES.includes(s.uuid.toLowerCase()) && !/^0000180[01]-/.test(s.uuid)),
  ] as typeof services;
  for (const service of ordered) {
    const chars = await service.characteristics();
    const n = chars.find((c) => c.isNotifiable || c.isIndicatable);
    const w = chars.find((c) => c.isWritableWithoutResponse || c.isWritableWithResponse);
    if (n && w) {
      notify = n;
      write = w;
      break;
    }
  }
  if (!notify || !write) {
    await device.cancelConnection().catch(() => {});
    throw new Error('This adapter is not supported yet.');
  }

  let dataCb: (t: string) => void = () => {};
  let goneCb: () => void = () => {};
  const monitor = notify.monitor((error, c) => {
    if (!error && c?.value) dataCb(fromBase64(c.value));
  });
  const gone = device.onDisconnected(() => goneCb());
  await kv.setItem(DEVICE_KEY, id);
  const out = write;

  return {
    name: device.name ?? device.localName ?? 'OBD adapter',
    async write(text) {
      const data = toBase64(text);
      if (out.isWritableWithoutResponse) await out.writeWithoutResponse(data);
      else await out.writeWithResponse(data);
    },
    onData(cb) {
      dataCb = cb;
    },
    onDisconnect(cb) {
      goneCb = cb;
    },
    reopen() {
      monitor.remove();
      gone.remove();
      return openDevice(id);
    },
    close() {
      monitor.remove();
      gone.remove();
      device.cancelConnection().catch(() => {});
    },
  };
}

/** Connect to the adapter the user picked from the app's own list. */
export async function connectNew(id?: string): Promise<ObdLink | null> {
  if (!id) return null;
  return openDevice(id);
}

/** Reconnect to the adapter used last time. */
export async function connectKnown(): Promise<ObdLink | null> {
  const id = await kv.getItem(DEVICE_KEY);
  if (!id) return null;
  if (!(await androidPermissions())) return null;
  return openDevice(id);
}
