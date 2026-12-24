import Ionicons from '@expo/vector-icons/Ionicons';
import { colors as k } from '@medalert/shared';
import { router } from 'expo-router';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View, type TextInputProps } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

export type IconName = ComponentProps<typeof Ionicons>['name'];
export const Icon = ({ name, size = 26, color = k.blue }: { name: IconName; size?: number; color?: string }) => <Ionicons name={name} size={size} color={color} />;

/** Page frame. Content is capped in width so it stays readable on tablets and in a browser. */
export function Screen({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  return (
    <SafeAreaView edges={['left', 'right', 'bottom']} style={{ flex: 1, backgroundColor: k.sky }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.page}>{children}</ScrollView>
        {footer && <View style={s.footer}>{footer}</View>}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export const H1 = ({ children }: { children: ReactNode }) => <Text accessibilityRole="header" style={s.h1}>{children}</Text>;
export const H2 = ({ children }: { children: ReactNode }) => <Text accessibilityRole="header" style={s.h2}>{children}</Text>;
export const P = ({ children, muted, bold }: { children: ReactNode; muted?: boolean; bold?: boolean }) =>
  <Text style={[s.p, muted && { color: k.textMuted }, bold && { fontWeight: '700' }]}>{children}</Text>;
export const Card = ({ children, tone }: { children: ReactNode; tone?: 'green' | 'amber' | 'red' | 'blue' }) =>
  <View style={[s.card, tone && { backgroundColor: k[`${tone}Soft`], borderColor: k[tone] }]}>{children}</View>;

type Kind = 'primary' | 'secondary' | 'danger' | 'success';
export function Button({ label, onPress, kind = 'primary', icon, busy, disabled, big }: {
  label: string; onPress: () => unknown; kind?: Kind; icon?: IconName; busy?: boolean; disabled?: boolean; big?: boolean;
}) {
  const fill = { primary: k.blue, secondary: k.white, danger: k.red, success: k.green }[kind];
  const ink = kind === 'secondary' ? k.blueDark : k.white;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!disabled, busy: !!busy }} disabled={disabled || busy} onPress={onPress}
      style={({ pressed }) => [s.button, { backgroundColor: fill, borderColor: kind === 'secondary' ? k.blue : fill, opacity: disabled ? 0.5 : pressed ? 0.8 : 1 }, big && { minHeight: 84 }]}>
      {busy ? <ActivityIndicator color={ink} /> : icon && <Icon name={icon} color={ink} size={big ? 32 : 24} />}
      <Text style={[s.buttonText, { color: ink }, big && { fontSize: 25 }]}>{label}</Text>
    </Pressable>
  );
}

export function Field({ label, hint, ...input }: { label: string; hint?: string } & TextInputProps) {
  const [focus, setFocus] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      <Text style={s.label}>{label}</Text>
      <TextInput accessibilityLabel={label} placeholderTextColor={k.textMuted} {...input} onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
        style={[s.input, input.multiline && { minHeight: 110, textAlignVertical: 'top' }, focus && { borderColor: k.blue }]} />
      {hint && <P muted>{hint}</P>}
    </View>
  );
}

/** Month, day and year in three boxes. Gives YYYY-MM-DD, or empty when nothing is filled in. */
export function DateField({ label, value, onChange, hint }: { label: string; value: string; onChange: (v: string) => void; hint?: string }) {
  const [y = '', m = '', d = ''] = value.split('-');
  const [part, setPart] = useState({ m: m.replace(/^0/, ''), d: d.replace(/^0/, ''), y });
  const change = (p: Partial<typeof part>) => {
    const n = { ...part, ...p };
    setPart(n);
    onChange(n.m || n.d || n.y ? `${n.y}-${n.m.padStart(2, '0')}-${n.d.padStart(2, '0')}` : '');
  };
  const box = (key: 'm' | 'd' | 'y', name: string, max: number, flex: number) => (
    <View style={{ flex, gap: 4 }}>
      <P muted>{name}</P>
      <TextInput accessibilityLabel={`${label}, ${name.toLowerCase()}`} value={part[key]} onChangeText={(t) => change({ [key]: t.replace(/\D/g, '') })} inputMode="numeric" maxLength={max} style={s.input} />
    </View>
  );
  return (
    <View style={{ gap: 6 }}>
      <Text style={s.label}>{label}</Text>
      <View style={{ flexDirection: 'row', gap: 8 }}>{box('m', 'Month', 2, 1)}{box('d', 'Day', 2, 1)}{box('y', 'Year', 4, 1.4)}</View>
      {value !== '' && !isDate(value) ? <P>Enter the month, day and year, for example 5, 21, 1948.</P> : hint && <P muted>{hint}</P>}
    </View>
  );
}
export const isDate = (v: string) => /^[12]\d{3}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);

export function PasswordField(props: Omit<ComponentProps<typeof Field>, 'secureTextEntry'>) {
  const [show, setShow] = useState(false);
  return (
    <View style={{ gap: 8 }}>
      <Field {...props} secureTextEntry={!show} autoCapitalize="none" autoCorrect={false} />
      <Pressable accessibilityRole="button" accessibilityLabel={show ? 'Hide password' : 'Show password'} onPress={() => setShow(!show)} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, alignSelf: 'flex-start' }}>
        <Icon name={show ? 'eye-off-outline' : 'eye-outline'} color={k.blueDark} size={22} /><Text style={{ fontSize: 17, fontWeight: '600', color: k.blueDark }}>{show ? 'Hide password' : 'Show password'}</Text>
      </Pressable>
    </View>
  );
}

export function Toggle({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={s.row}>
      <View style={{ flex: 1 }}><Text style={s.label}>{label}</Text>{hint && <P muted>{hint}</P>}</View>
      <Switch accessibilityLabel={label} value={value} onValueChange={onChange} trackColor={{ true: k.blue, false: k.border }} thumbColor={k.white} ios_backgroundColor={k.border}
        {...(Platform.OS === 'web' ? { activeThumbColor: k.white } : {})} />
    </View>
  );
}

export function Choice<T extends string | number>({ label, options, value, onChange }: { label: string; options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <View style={{ gap: 8 }}>
      <Text style={s.label}>{label}</Text>
      <View style={s.chips}>
        {options.map((o) => {
          const on = o.value === value;
          return (
            <Pressable key={String(o.value)} accessibilityRole="radio" accessibilityLabel={`${label}: ${o.label}`} accessibilityState={{ checked: on }} onPress={() => onChange(o.value)}
              style={[s.chip, on && { backgroundColor: k.blueDark, borderColor: k.blueDark }]}>
              <Text style={[s.chipText, on && { color: k.white }]}>{o.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function Row({ icon, title, detail, onPress, right, tint }: { icon?: IconName; title: string; detail?: string; onPress?: () => void; right?: ReactNode; tint?: string }) {
  return (
    <Pressable accessibilityRole={onPress ? 'button' : undefined} disabled={!onPress} onPress={onPress} style={({ pressed }) => [s.row, pressed && { opacity: 0.7 }]}>
      {icon && <Icon name={icon} color={tint} />}
      <View style={{ flex: 1 }}>
        <Text style={s.rowTitle}>{title}</Text>
        {detail ? <Text style={[s.p, { color: k.textMuted }]}>{detail}</Text> : null}
      </View>
      {right ?? (onPress && <Icon name="chevron-forward" color={k.textMuted} size={22} />)}
    </Pressable>
  );
}
/** Two or four large shortcuts next to each other. */
export const Tiles = ({ items }: { items: { icon: IconName; label: string; onPress: () => void }[] }) => (
  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
    {items.map((t) => (
      <Pressable key={t.label} accessibilityRole="button" accessibilityLabel={t.label} onPress={t.onPress} style={({ pressed }) => [s.card, { flexGrow: 1, flexBasis: '45%', alignItems: 'center', minHeight: 104, justifyContent: 'center', gap: 8 }, pressed && { backgroundColor: k.blueSoft }]}>
        <Icon name={t.icon} size={32} /><Text style={[s.chipText, { fontSize: 18 }]}>{t.label}</Text>
      </Pressable>
    ))}
  </View>
);

/** SOS sits in the same corner on every screen. */
export const SosButton = () => (
  <Pressable accessibilityRole="button" accessibilityLabel="S O S. Get help now" onPress={() => router.push('/sos')}
    style={({ pressed }) => ({ backgroundColor: pressed ? k.redDark : k.red, borderRadius: 12, paddingHorizontal: 18, minHeight: 44, justifyContent: 'center', marginRight: 14 })}>
    <Text style={{ color: k.white, fontWeight: '800', fontSize: 18 }}>SOS</Text>
  </Pressable>
);
export const Divider = () => <View style={{ height: 1, backgroundColor: k.border }} />;

const DAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const DAY_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export function Days({ value, onChange }: { value: number; onChange: (mask: number) => void }) {
  return (
    <View style={{ gap: 8 }}>
      <Text style={s.label}>Days</Text>
      <View style={{ flexDirection: 'row', gap: 6 }}>
        {DAY_LETTERS.map((d, i) => {
          const on = (value & (1 << i)) !== 0;
          return (
            <Pressable key={i} accessibilityRole="checkbox" accessibilityLabel={DAY_FULL[i]} accessibilityState={{ checked: on }} onPress={() => onChange(value ^ (1 << i))}
              style={[s.day, on && { backgroundColor: k.blueDark, borderColor: k.blueDark }]}>
              <Text style={[s.chipText, on && { color: k.white }]}>{d}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** Large plus and minus buttons instead of a scrolling wheel, which is hard with unsteady hands. */
export function TimePicker({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const [h, m] = value.split(':').map(Number) as [number, number];
  const shift = (minutes: number) => {
    const t = (h * 60 + m + minutes + 1440) % 1440;
    onChange(`${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`);
  };
  const Step = ({ by, name, sign }: { by: number; name: string; sign: string }) => (
    <Pressable accessibilityRole="button" accessibilityLabel={name} onPress={() => shift(by)} style={s.step}><Text style={s.chipText}>{sign}</Text></Pressable>
  );
  return (
    <View style={{ gap: 8 }}>
      <Text style={s.label}>{label}</Text>
      <Text accessibilityLiveRegion="polite" style={s.time}>{clock(value)}</Text>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Step by={-60} name="One hour earlier" sign="− 1 hr" /><Step by={60} name="One hour later" sign="+ 1 hr" />
        <Step by={-5} name="Five minutes earlier" sign="− 5 min" /><Step by={5} name="Five minutes later" sign="+ 5 min" />
      </View>
    </View>
  );
}

export const Problem = ({ text }: { text: string | null }) => (text ? <Card tone="red"><Text accessibilityRole="alert" style={s.p}>{text}</Text></Card> : null);
export const Loading = ({ error }: { error?: string | null }) => (error ? <Problem text={error} /> : <ActivityIndicator size="large" color={k.blue} style={{ marginTop: 40 }} />);

/** Tracks one action at a time and turns failures into a readable message. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (work: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try { await work(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return { busy, error, run, clear: () => setError(null) };
}

export function confirm(title: string, message: string, action: string, onYes: () => void) {
  if (Platform.OS === 'web') { if (window.confirm(`${title}\n\n${message}`)) onYes(); return; }
  Alert.alert(title, message, [{ text: 'Keep', style: 'cancel' }, { text: action, style: 'destructive', onPress: onYes }]);
}

export const clock = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};
export const timeOf = (ms: number) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
export function when(ms: number): string {
  const days = Math.round((new Date(ms).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86_400_000);
  const day = days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : days === -1 ? 'Yesterday' : new Date(ms).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  return `${day}, ${timeOf(ms)}`;
}

export const s = StyleSheet.create({
  page: { padding: 18, gap: 16, width: '100%', maxWidth: 640, alignSelf: 'center', paddingBottom: 40 },
  footer: { padding: 18, gap: 10, width: '100%', maxWidth: 640, alignSelf: 'center', borderTopWidth: 1, borderColor: k.border, backgroundColor: k.white },
  h1: { fontSize: 30, lineHeight: 37, fontWeight: '700', color: k.text },
  h2: { fontSize: 22, lineHeight: 28, fontWeight: '700', color: k.text },
  p: { fontSize: 18, lineHeight: 26, color: k.text },
  label: { fontSize: 18, lineHeight: 24, fontWeight: '600', color: k.text },
  rowTitle: { fontSize: 20, lineHeight: 27, fontWeight: '600', color: k.text },
  card: { backgroundColor: k.white, borderRadius: 16, borderWidth: 1, borderColor: k.border, padding: 18, gap: 12 },
  button: { minHeight: 60, borderRadius: 14, borderWidth: 2, paddingHorizontal: 18, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
  buttonText: { fontSize: 20, fontWeight: '700', textAlign: 'center', flexShrink: 1 },
  input: { minHeight: 58, minWidth: 0, borderWidth: 2, borderColor: k.border, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 20, color: k.text, backgroundColor: k.white, outlineColor: k.blue },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 56, paddingVertical: 4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 50, paddingHorizontal: 16, justifyContent: 'center', borderRadius: 12, borderWidth: 2, borderColor: k.border, backgroundColor: k.white },
  chipText: { fontSize: 17, fontWeight: '600', color: k.text, textAlign: 'center' },
  day: { flex: 1, height: 50, justifyContent: 'center', borderRadius: 12, borderWidth: 2, borderColor: k.border, backgroundColor: k.white },
  time: { fontSize: 42, fontWeight: '700', color: k.blueDark, textAlign: 'center' },
  step: { flex: 1, minHeight: 54, justifyContent: 'center', borderRadius: 12, borderWidth: 2, borderColor: k.border, backgroundColor: k.white },
});
