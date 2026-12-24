import { colors as k } from '@medalert/shared';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useState } from 'react';
import { Image, Platform, View } from 'react-native';
import { api, API_URL, getToken } from './api';
import { Button, confirm, Icon, Problem, useAction, type IconName } from './ui';

/** The server accepts 400,000 characters. */
const LIMIT = 390_000;
type Source = 'camera' | 'library';

/** Take or choose a photo. It is made smaller first, which also removes the place it was taken. Null if the person changed their mind. */
export async function takePhoto(source: Source): Promise<string | null> {
  if (source === 'camera' && Platform.OS !== 'web' && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
    throw new Error('Allow the camera for MED ALERT in your phone settings, then try again.');
  }
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 1 };
  const picked = await (source === 'camera' ? ImagePicker.launchCameraAsync(options) : ImagePicker.launchImageLibraryAsync(options));
  const photo = picked.assets?.[0];
  if (picked.canceled || !photo) return null;
  for (const [side, compress] of [[1200, 0.7], [900, 0.6], [640, 0.5]] as const) {
    const work = ImageManipulator.manipulate(photo.uri);
    if (Math.max(photo.width, photo.height) > side) work.resize(photo.width >= photo.height ? { width: side } : { height: side });
    const { base64 } = await (await work.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress, base64: true });
    const data = base64?.replace(/^data:[^,]+,/, '');
    if (data && data.length <= LIMIT) return data;
  }
  throw new Error('That photo is too large. Please try another one.');
}

export const savePhoto = (kind: 'profile' | 'medication' | 'sos', jpeg: string, refId?: string) => api<{ id: string }>('POST', '/photos', { kind, jpeg, refId });

const loaded = new Map<string, string>();
export const forgetPhotos = () => loaded.clear();
/** Photos need the person's sign-in, so they are fetched here and not by the image itself. */
async function load(id: string): Promise<string> {
  const saved = loaded.get(id);
  if (saved) return saved;
  const res = await fetch(`${API_URL}/v1/photos/${id}`, { headers: { authorization: `Bearer ${await getToken()}` } });
  if (!res.ok) throw new Error('Photo not available');
  const blob = await res.blob();
  const uri = await new Promise<string>((done, failed) => {
    const reader = new FileReader();
    reader.onload = () => done(reader.result as string);
    reader.onerror = () => failed(reader.error);
    reader.readAsDataURL(blob);
  });
  loaded.set(id, uri);
  return uri;
}

export function Photo({ id, label, size, round, icon = 'image-outline' }: { id: string | null; label: string; size: number; round?: boolean; icon?: IconName }) {
  const [uri, setUri] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setUri(id ? loaded.get(id) ?? null : null);
    if (id) load(id).then((u) => { if (live) setUri(u); }, () => {});
    return () => { live = false; };
  }, [id]);
  const shape = { width: size, height: size, borderRadius: round ? size / 2 : 12 };
  return uri
    ? <Image source={{ uri }} accessibilityLabel={label} style={shape} resizeMode="cover" />
    : <View style={{ ...shape, backgroundColor: k.blueSoft, alignItems: 'center', justifyContent: 'center' }}><Icon name={icon} size={size * 0.5} /></View>;
}
export const Avatar = ({ id, name, size = 56 }: { id: string | null; name: string; size?: number }) => <Photo id={id} label={`Photo of ${name}`} size={size} round icon="person" />;

/** Buttons to add, change or remove one photo. */
export function PhotoButtons({ has, onPhoto, onRemove, add = 'Take a photo' }: { has?: boolean; onPhoto: (jpeg: string) => Promise<unknown>; onRemove?: () => Promise<unknown>; add?: string }) {
  const { busy, error, run } = useAction();
  const from = (source: Source) => run(async () => { const jpeg = await takePhoto(source); if (jpeg) await onPhoto(jpeg); });
  return (
    <View style={{ gap: 10 }}>
      <Problem text={error} />
      <Button kind="secondary" icon="camera" label={has ? 'Take a new photo' : add} busy={busy} onPress={() => from('camera')} />
      <Button kind="secondary" icon="images" label="Choose a photo" disabled={busy} onPress={() => from('library')} />
      {has && onRemove && <Button kind="secondary" icon="trash-outline" label="Remove the photo" disabled={busy} onPress={() => confirm('Remove this photo?', 'It is deleted from MED ALERT.', 'Remove', () => run(onRemove))} />}
    </View>
  );
}
