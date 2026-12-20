import { readJSON, writeJSON } from '@/utils/kv';

/** Which car picture the app shows. Only a look: it changes no reading or calculation. */
export type CarModel = 's7' | 't5';
export type CarColor = 'white' | 'black' | 'green' | 'blue' | 'red';
export interface CarLook {
  model: CarModel;
  color: CarColor;
}

export const DEFAULT_LOOK: CarLook = { model: 's7', color: 'green' };

export const CAR_MODELS: { key: CarModel; name: string }[] = [
  { key: 's7', name: 'Forthing S7' },
  { key: 't5', name: 'Forthing T5 EV' },
];

export const CAR_COLORS: { key: CarColor; name: string; paint: string }[] = [
  { key: 'white', name: 'White metallic', paint: '#ECEEF0' },
  { key: 'black', name: 'Black metallic', paint: '#1B1D20' },
  { key: 'green', name: 'Green metallic', paint: '#1F5A38' },
  { key: 'blue', name: 'Light blue metallic', paint: '#9CBDDD' },
  { key: 'red', name: 'Dark red metallic', paint: '#6E1A22' },
];

const S7: Record<CarColor, any> = {
  white: require('../assets/images/cars/s7-white.webp'),
  black: require('../assets/images/cars/s7-black.webp'),
  green: require('../assets/images/cars/s7-green.webp'),
  blue: require('../assets/images/cars/s7-blue.webp'),
  red: require('../assets/images/cars/s7-red.webp'),
};
const T5 = require('../assets/images/cars/t5.webp');

/** The T5 EV has one picture; the S7 has one per colour. */
export function carImage(look: CarLook): any {
  return look.model === 't5' ? T5 : S7[look.color] ?? S7.green;
}

export function carLookName(look: CarLook): string {
  const model = CAR_MODELS.find((m) => m.key === look.model)?.name ?? 'Forthing S7';
  if (look.model === 't5') return model;
  return `${model} · ${CAR_COLORS.find((c) => c.key === look.color)?.name ?? ''}`;
}

const KEY = 'ev_car_look';

export async function loadCarLook(): Promise<CarLook> {
  const v = await readJSON<Partial<CarLook>>(KEY);
  return { ...DEFAULT_LOOK, ...(v ?? {}) };
}

export async function saveCarLook(look: CarLook): Promise<void> {
  await writeJSON(KEY, look);
}
