import { GUIDES, HELP_NUMBERS, type User } from '@medalert/shared';
import { Fragment, useState } from 'react';
import { Linking } from 'react-native';
import { api } from '../lib/api';
import { useLoad } from '../lib/session';
import { Button, Card, Divider, Field, H2, Icon, P, Problem, Row, Screen, useAction } from '../lib/ui';

export default function Help() {
  const { data: user } = useLoad<User>('/me');
  const { busy, error, run } = useAction();
  const [open, setOpen] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [sent, setSent] = useState(false);
  return (
    <Screen>
      <Card>
        <H2>How to</H2>
        {GUIDES.map((g, i) => (
          <Fragment key={g.id}>
            {i > 0 && <Divider />}
            <Row title={g.title} right={<Icon name={open === g.id ? 'chevron-up' : 'chevron-down'} size={22} />} onPress={() => setOpen(open === g.id ? null : g.id)} />
            {open === g.id && <>
              <P>{g.intro}</P>
              {g.steps.map((s, n) => <P key={s}>{n + 1}. {s}</P>)}
              {g.note && <P muted>{g.note}</P>}
            </>}
          </Fragment>
        ))}
      </Card>
      <Card>
        <H2>Numbers that can help</H2>
        {HELP_NUMBERS.map((h, i) => <Fragment key={h.number}>{i > 0 && <Divider />}<Row icon="call" title={`${h.name}: ${h.number}`} detail={h.about} onPress={() => Linking.openURL(`tel:${h.number.replaceAll('-', '')}`)} /></Fragment>)}
        <P muted>These work in the United States.</P>
      </Card>
      <Card>
        <H2>Write to us</H2>
        <P muted>Not for emergencies. We answer by email.</P>
        <Field label="Your message" value={message} onChangeText={(t) => { setMessage(t); setSent(false); }} multiline maxLength={4000} />
        <Problem text={error} />
        {sent && <P bold>Sent. We will reply to {user?.email}.</P>}
        <Button label="Send" busy={busy} disabled={!message.trim() || !user?.email} onPress={() => run(async () => { await api('POST', '/support', { name: user!.name, email: user!.email, message }); setMessage(''); setSent(true); })} />
      </Card>
    </Screen>
  );
}
