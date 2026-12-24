import { colors as k, EMERGENCY_NUMBER, type Contact, type SosEvent } from '@medalert/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, Platform, Text, Vibration, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { answer, api, ApiError, cache, dropPending, newId } from '../lib/api';
import { startLive } from '../lib/live';
import { followLocation, type Fix } from '../lib/location';
import { Photo, PhotoButtons, savePhoto } from '../lib/photos';
import { useSession } from '../lib/session';
import { Button, Card, confirm, Divider, H1, H2, Loading, P, Problem, Row, Screen, timeOf, useAction } from '../lib/ui';

/** Long enough to stop a mistaken tap, short enough not to delay help. */
const COUNTDOWN = 3;
type Phase = 'checking' | 'countdown' | 'sending' | 'unsent' | 'sent';

export default function Sos() {
  const params = useLocalSearchParams<{ from?: string; checkinId?: string; scheduleId?: string }>();
  const { changed } = useSession();
  const [phase, setPhase] = useState<Phase>('checking');
  const [left, setLeft] = useState(COUNTDOWN);
  const [sos, setSos] = useState<SosEvent | null>(null);
  const eventId = useRef(newId());
  const sosId = useRef<string | null>(null);
  const fix = useRef<Fix | null>(null);

  const adopt = useCallback((s: SosEvent) => { sosId.current = s.id; setSos(s); setPhase('sent'); if (!s.endedAt) startLive().catch(() => {}); }, []);

  const send = useCallback(async () => {
    setPhase('sending');
    Vibration.vibrate(400);
    const body = { eventId: eventId.current, ...(fix.current ? { location: fix.current } : {}) };
    try {
      if (params.from === 'checkin' && (params.checkinId || params.scheduleId)) {
        const r = await answer<{ sosId: string }>('/checkins/respond', { ...body, action: 'help', checkinId: params.checkinId, scheduleId: params.scheduleId });
        if (r.sent) adopt(await api<SosEvent>('GET', `/sos/${r.data.sosId}`)); else setPhase('unsent');
      } else {
        const r = await answer<SosEvent>('/sos', body);
        if (r.sent) adopt(r.data); else setPhase('unsent');
      }
      changed();
    } catch {
      setPhase('unsent');
    }
  }, [adopt, changed, params.checkinId, params.from, params.scheduleId]);

  // If an SOS is already open, show it. Otherwise start the countdown, online or not.
  useEffect(() => {
    let live = true;
    const start = () => live && setPhase((p) => (p === 'checking' ? 'countdown' : p));
    const slow = setTimeout(start, 1500);
    api<SosEvent[]>('GET', '/sos').then((all) => {
      if (!live) return;
      const open = all.find((s) => !s.endedAt);
      if (open) { setPhase((p) => { if (p === 'checking' || p === 'countdown') { sosId.current = open.id; setSos(open); return 'sent'; } return p; }); } else start();
    }, start).finally(() => clearTimeout(slow));
    return () => { live = false; clearTimeout(slow); };
  }, []);

  useEffect(() => {
    if (phase !== 'countdown') return;
    if (left === 0) { send(); return; }
    const t = setTimeout(() => setLeft((n) => n - 1), 1000);
    // Leaving the app during the countdown must not lose the call for help.
    const app = AppState.addEventListener('change', (s) => { if (s === 'background') send(); });
    return () => { clearTimeout(t); app.remove(); };
  }, [phase, left, send]);

  // The message never waits for a position; it is added as soon as the phone has one.
  useEffect(() => {
    let stop = () => {};
    let gone = false;
    followLocation((f) => {
      fix.current = f;
      if (sosId.current) api('POST', `/sos/${sosId.current}/location`, f).catch(() => {});
    }).then((s) => { if (gone) s(); else stop = s; }, () => {});
    return () => { gone = true; stop(); };
  }, []);
  useEffect(() => { if (phase === 'sent' && fix.current && sosId.current && !sos?.endedAt) api('POST', `/sos/${sosId.current}/location`, fix.current).catch(() => {}); }, [phase]); // eslint-disable-line

  useEffect(() => {
    if (phase !== 'sent' || sos?.endedAt) return;
    const t = setInterval(() => { api<SosEvent>('GET', `/sos/${sosId.current}`).then(setSos, () => {}); }, 5000);
    return () => clearInterval(t);
  }, [phase, sos?.endedAt]);

  // Keep trying while the message is stuck on the phone. The same id is used, so it is sent once.
  useEffect(() => {
    if (phase !== 'unsent') return;
    const t = setInterval(() => {
      api<SosEvent[]>('GET', '/sos').then(async (all) => {
        const open = all.find((s) => !s.endedAt);
        if (open) adopt(open); else adopt(await api<SosEvent>('POST', '/sos', { eventId: eventId.current, occurredAt: Date.now() }));
      }, () => {});
    }, 5000);
    return () => clearInterval(t);
  }, [phase, adopt]);

  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));

  if (phase === 'checking') return <SafeAreaView style={{ flex: 1, backgroundColor: k.red }} />;
  if (phase === 'countdown' || phase === 'sending') {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: k.red }}>
        <View style={{ flex: 1, padding: 24, gap: 18, justifyContent: 'center', width: '100%', maxWidth: 560, alignSelf: 'center' }}>
          <Text accessibilityRole="header" style={{ color: k.white, fontSize: 32, fontWeight: '800', textAlign: 'center' }}>{phase === 'sending' ? 'Sending now' : 'Alerting your contacts in'}</Text>
          <Text accessibilityLiveRegion="assertive" style={{ color: k.white, fontSize: 130, lineHeight: 150, fontWeight: '800', textAlign: 'center' }}>{phase === 'sending' ? '…' : left}</Text>
          {phase === 'countdown' && <>
            <Button big kind="secondary" icon="send" label="Send now" onPress={send} />
            <Button kind="secondary" label="Cancel" onPress={close} />
          </>}
          <Button kind="secondary" icon="call" label={`Call ${EMERGENCY_NUMBER}`} onPress={() => { if (phase === 'countdown') send(); Linking.openURL(`tel:${EMERGENCY_NUMBER}`); }} />
        </View>
      </SafeAreaView>
    );
  }
  return phase === 'unsent' ? <Unsent onClose={close} onSafe={() => { dropPending(eventId.current).finally(close); }} /> : <Active sos={sos} setSos={setSos} onClose={close} />;
}

/** Works with no internet at all: a phone call, or a text from the person's own number. */
function Unsent({ onClose, onSafe }: { onClose: () => void; onSafe: () => void }) {
  const [contacts, setContacts] = useState<Contact[]>([]);
  useEffect(() => { cache.get<Contact[]>('/me/contacts').then((c) => setContacts(c ?? [])); }, []);
  const phones = contacts.filter((c) => c.phone && c.notifySos);
  const text = encodeURIComponent('SOS: I need help. Please call me now.');
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: k.sky }}>
      <Screen>
        <Card tone="red"><H1>Your SOS has not been sent</H1><P>There is no connection to MED ALERT. We keep trying. Please use your phone to get help now.</P></Card>
        <Button big kind="danger" icon="call" label={`Call ${EMERGENCY_NUMBER}`} onPress={() => Linking.openURL(`tel:${EMERGENCY_NUMBER}`)} />
        {phones.length > 0 && <Button icon="chatbubble" label="Text my contacts" onPress={() => Linking.openURL(`sms:${phones.map((c) => c.phone).join(',')}${Platform.OS === 'ios' ? '&' : '?'}body=${text}`)} />}
        {phones.map((c) => <Button key={c.id} kind="secondary" icon="call" label={`Call ${c.name}`} onPress={() => Linking.openURL(`tel:${c.phone}`)} />)}
        <Button kind="secondary" label="Close and keep trying" onPress={onClose} />
        <Button kind="secondary" label="I'm safe, stop sending" onPress={onSafe} />
      </Screen>
    </SafeAreaView>
  );
}

const STATUS: Record<SosEvent['recipients'][number]['status'], string> = {
  created: 'Sending', sent: 'Message sent', delivered: 'Message delivered', viewed: 'Opened the message', acknowledged: 'Has seen it', responding: 'Is responding', failed: 'Not reached',
};

function Active({ sos, setSos, onClose }: { sos: SosEvent | null; setSos: (s: SosEvent) => void; onClose: () => void }) {
  const { changed } = useSession();
  const { busy, error, run } = useAction();
  if (!sos) return <Loading />;
  const end = (how: 'cancel' | 'resolve') => run(async () => {
    setSos(await api<SosEvent>('POST', `/sos/${sos.id}/${how}`).catch((e) => { throw e instanceof ApiError && e.offline ? new Error('You are offline. Your contacts still think you need help. Please call or text them.') : e; }));
    changed();
  });
  const helpers = sos.recipients.filter((r) => r.status === 'responding');
  const reached = sos.recipients.some((r) => r.status !== 'failed' && r.status !== 'created');
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: k.sky }}>
      <Screen>
        {sos.endedAt ? (
          <Card tone="green"><H1>{sos.status === 'cancelled' ? 'SOS cancelled' : 'SOS resolved'}</H1><P>{sos.recipients.length ? 'We are letting your contacts know.' : 'You can close this screen.'}</P></Card>
        ) : helpers.length ? (
          <Card tone="green"><H1>{helpers.map((r) => r.contactName).join(' and ')} {helpers.length > 1 ? 'are' : 'is'} responding</H1><P>Stay where you are if it is safe.</P></Card>
        ) : (
          <Card tone="red"><H1>{reached ? 'Your contacts have been alerted' : 'We could not reach your contacts'}</H1>
            <P>{reached ? 'Waiting for someone to answer. ' : ''}MED ALERT does not call {EMERGENCY_NUMBER} for you. If you are in danger, call now.</P></Card>
        )}
        {!sos.endedAt && <Button big kind="danger" icon="call" label={`Call ${EMERGENCY_NUMBER}`} onPress={() => Linking.openURL(`tel:${EMERGENCY_NUMBER}`)} />}
        <Problem text={error} />
        <Card>
          <H2>Your contacts</H2>
          {!sos.recipients.length && <P>You have no emergency contacts yet.</P>}
          {sos.recipients.map((r, i) => (
            <View key={i}>{i > 0 && <Divider />}
              <Row icon={r.status === 'responding' ? 'walk' : r.status === 'failed' ? 'alert-circle' : 'person'} tint={r.status === 'failed' ? k.red : r.status === 'responding' ? k.green : undefined}
                title={r.contactName} detail={r.status === 'created' && r.problem ? r.problem : `${STATUS[r.status]}${r.problem ? `. ${r.problem}` : ''}`} />
            </View>
          ))}
        </Card>
        {!sos.endedAt && (
          <Card><Row icon="location" title={sos.location ? (sos.location.current ? 'Sharing your current location' : 'Sharing your last known location') : 'Location not shared'}
            detail={sos.location ? `Recorded at ${timeOf(sos.location.at)}` : 'Tell your contacts where you are.'} /></Card>
        )}
        {sos.endedAt ? <Button label="Close" onPress={onClose} /> : <>
          <Button kind="success" icon="checkmark-circle" label="I'm safe now" busy={busy} onPress={() => end('resolve')} />
          <Card>
            <H2>Show them what is happening</H2>
            {sos.photos.length > 0 && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>{sos.photos.map((id) => <Photo key={id} id={id} label="Photo in this SOS" size={96} />)}</View>}
            {sos.photos.length < 6 ? <PhotoButtons onPhoto={async (jpeg) => { await savePhoto('sos', jpeg, sos.id); setSos(await api<SosEvent>('GET', `/sos/${sos.id}`)); }} /> : <P>You have added the most photos an SOS can hold.</P>}
            <P muted>Contacts see photos on the alert page until the SOS is closed.</P>
          </Card>
          <Button kind="secondary" label="Sent by accident" disabled={busy} onPress={() => confirm('Cancel the SOS?', 'We will tell your contacts it was an accident.', 'Cancel SOS', () => end('cancel'))} />
          <Button kind="secondary" label="Back to Home" onPress={onClose} />
        </>}
      </Screen>
    </SafeAreaView>
  );
}
