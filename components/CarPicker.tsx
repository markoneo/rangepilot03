import { useEffect, useState } from 'react';
import { Modal, View, Text, TouchableOpacity, Image, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronLeft } from 'lucide-react-native';
import { C, F } from '@/constants/theme';
import { CAR_COLORS, CAR_MODELS, CarLook, carImage, saveCarLook } from '@/utils/carLook';

/** "My car": pick the model and, for the S7, the colour of the picture. */
export function CarPicker({
  visible,
  look,
  onClose,
  onSave,
}: {
  visible: boolean;
  look: CarLook;
  onClose: () => void;
  onSave: (l: CarLook) => void;
}) {
  const insets = useSafeAreaInsets();
  const [draft, setDraft] = useState<CarLook>(look);
  useEffect(() => {
    if (visible) setDraft(look);
  }, [visible, look]);
  const isS7 = draft.model === 's7';
  const colorName = CAR_COLORS.find((c) => c.key === draft.color)?.name ?? '';

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={[s.root, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 16 }]}>
        <View style={s.head}>
          <TouchableOpacity onPress={onClose} style={s.back} accessibilityLabel="Back" activeOpacity={0.7}>
            <ChevronLeft size={24} color={C.text} />
          </TouchableOpacity>
          <Text style={s.title}>My car</Text>
        </View>

        <Text style={s.label}>MODEL</Text>
        <View style={s.seg}>
          {CAR_MODELS.map((m) => {
            const on = m.key === draft.model;
            return (
              <TouchableOpacity
                key={m.key}
                style={[s.segItem, on && s.segOn]}
                onPress={() => setDraft((d) => ({ ...d, model: m.key }))}
                activeOpacity={0.85}
                accessibilityState={{ selected: on }}
              >
                <Text style={[s.segText, on && { color: C.onAccent }]}>{m.name}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={s.card}>
          <Text style={s.wordmark}>FORTHING</Text>
          <Text style={s.model}>{isS7 ? 'Forthing S7' : 'Forthing T5 EV'}</Text>
          <Text style={s.sub}>{isS7 ? colorName : 'Electric SUV'}</Text>
          <Image
            source={carImage(draft)}
            style={isS7 ? s.car : s.carPhoto}
            resizeMode={isS7 ? 'contain' : 'cover'}
            accessibilityLabel={isS7 ? `Forthing S7, ${colorName}` : 'Forthing T5 EV'}
          />
        </View>

        {isS7 && (
          <>
            <Text style={s.label}>COLOUR</Text>
            <View style={s.colors}>
              {CAR_COLORS.map((c) => {
                const on = c.key === draft.color;
                return (
                  <TouchableOpacity
                    key={c.key}
                    style={[s.ring, on && { borderColor: C.btn }]}
                    onPress={() => setDraft((d) => ({ ...d, color: c.key }))}
                    activeOpacity={0.8}
                    accessibilityLabel={c.name}
                    accessibilityState={{ selected: on }}
                  >
                    <View style={[s.paint, { backgroundColor: c.paint }]} />
                  </TouchableOpacity>
                );
              })}
            </View>
          </>
        )}
        <Text style={s.note}>
          {isS7
            ? 'The colour is only for the picture in the app.'
            : 'The T5 EV has one picture, with no colour choice.'}
        </Text>

        <View style={{ flex: 1 }} />
        <TouchableOpacity
          style={s.save}
          activeOpacity={0.85}
          onPress={() => {
            saveCarLook(draft).catch(() => {});
            onSave(draft);
          }}
        >
          <Text style={s.saveText}>Save</Text>
        </TouchableOpacity>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg, paddingHorizontal: 20 },
  head: { flexDirection: 'row', alignItems: 'center', minHeight: 44 },
  back: { width: 44, height: 44, marginLeft: -12, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 24, fontFamily: F.medium, color: C.text },
  label: { fontSize: 13, fontFamily: F.semibold, color: C.textDim, letterSpacing: 0.5, marginTop: 18, marginBottom: 8 },
  seg: {
    flexDirection: 'row',
    borderWidth: 1,
    borderColor: C.borderHi,
    borderRadius: 12,
    backgroundColor: C.card,
    overflow: 'hidden',
  },
  segItem: { flex: 1, height: 46, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  segOn: { backgroundColor: C.btn },
  segText: { fontSize: 15, fontFamily: F.medium, color: C.text },
  card: { backgroundColor: C.card, borderRadius: 24, marginTop: 16, paddingVertical: 20, paddingHorizontal: 14, alignItems: 'center' },
  wordmark: { fontSize: 13, fontFamily: F.semibold, color: C.text, letterSpacing: 7 },
  model: { fontSize: 26, fontFamily: F.displayBold, color: C.text, marginTop: 10 },
  sub: { fontSize: 14, fontFamily: F.regular, color: C.textDim, marginTop: 2 },
  car: { width: '100%', height: 150, marginTop: 12 },
  carPhoto: { width: '100%', height: 170, marginTop: 12, borderRadius: 14 },
  colors: { flexDirection: 'row', justifyContent: 'space-between' },
  ring: {
    width: 58,
    height: 58,
    borderRadius: 29,
    borderWidth: 2,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  paint: { width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: C.borderHi },
  note: { fontSize: 13, fontFamily: F.regular, color: C.textDim, marginTop: 14, lineHeight: 19 },
  save: { height: 54, borderRadius: 16, backgroundColor: C.btn, alignItems: 'center', justifyContent: 'center' },
  saveText: { fontSize: 18, fontFamily: F.medium, color: C.onAccent },
});
