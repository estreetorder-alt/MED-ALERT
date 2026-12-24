'use client';
import { CATEGORY_LABELS, COMPAT_LABELS, DEVICE_CATEGORIES, type DeviceModel } from '@medalert/shared';
import { Fragment, useEffect, useState } from 'react';
import { API_URL } from '../app/config';

/** Read live from the same registry staff manage, so the site can never claim more than the app. */
export function Compatibility() {
  const [models, setModels] = useState<DeviceModel[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { fetch(`${API_URL}/v1/devices/models`).then((r) => (r.ok ? r.json() : Promise.reject())).then(setModels, () => setFailed(true)); }, []);
  if (failed) return <p>The list could not be loaded. Please try again in a moment.</p>;
  if (!models) return <p>Loading the list</p>;
  return (
    <div className="scroll"><table>
      <thead><tr><th>Device</th><th>Support</th><th>Testing</th><th>Good to know</th></tr></thead>
      <tbody>{DEVICE_CATEGORIES.map((c) => (
        <Fragment key={c}><tr><td colSpan={4} style={{ paddingTop: 34 }}><h3>{CATEGORY_LABELS[c]}</h3></td></tr>
          {models.filter((m) => m.category === c).map((m) => <tr key={m.id}><td><strong>{m.manufacturer === 'Various' ? m.model : `${m.manufacturer} ${m.model.replace(m.manufacturer, '').trim()}`}</strong></td><td>{COMPAT_LABELS[m.compatibility]}</td><td>{m.testing}</td><td>{m.limitations}</td></tr>)}
        </Fragment>))}</tbody>
    </table></div>
  );
}
