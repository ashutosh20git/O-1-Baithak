import dynamic from 'next/dynamic';
import { memo, useEffect, useRef } from 'react';

const Venue = dynamic(() => import('./Venue'), { ssr: false, loading: () =>
  <div className="drawing" role="status">Drawing your tables…</div> });

const Preview = memo(function Preview({ scene }) {
  const { columns, tables } = scene;
  const aisle = Math.floor(columns / 2);
  const rows = Math.ceil(tables.length / columns);
  return <svg aria-hidden="true" viewBox={`0 0 ${columns * 40 + (aisle ? 10 : 0)} ${rows * 40}`}>
    {aisle > 0 && <rect fill="#862738" x={aisle * 40} width="10" height="100%" rx="2" />}
    {tables.map(({ id, chairs }, i) => {
      const col = i % columns;
      return <g key={id} transform={`translate(${col * 40 + 20 + (aisle && col >= aisle ? 10 : 0)} ${Math.floor(i / columns) * 40 + 20})`}>
        <circle r="11" fill="#fff9e9" stroke="#b68b4f" />
        {tables.length <= 32 && <>
          <text y="3.5" textAnchor="middle" fontSize="10" fill="#681a24">{i + 1}</text>
          {chairs.map((c, j) => <circle key={c.id} cx="15" r={Math.min(2.5, 40 / chairs.length)}
            transform={`rotate(${90 - j * 360 / chairs.length})`} fill={c.name || c.unnamed ? '#862738' : '#c6ab85'} />)}
        </>}
      </g>;
    })}
  </svg>;
});

export default function MapMessage({ scene, disabled, onOpen }) {
  return <button className="map-card" disabled={disabled} aria-haspopup="dialog" onClick={onOpen}>
      <Preview scene={scene} />
      <span>Seating map
        <small>{scene.count} {scene.count === 1 ? 'place' : 'places'} · {scene.tables.length} {scene.tables.length === 1 ? 'table' : 'tables'}</small>
        <strong>Open map ↗</strong>
      </span>
    </button>;
}

export function MapWindow({ scene, onClose }) {
  const dialog = useRef(null);
  useEffect(() => { dialog.current.showModal(); }, []);
  return <dialog ref={dialog} className="map-dialog" aria-label="Seating map" onClose={onClose}>
    <button className="text-button" onClick={() => dialog.current.close()}>← Back to chat</button>
    <Venue scene={scene} />
  </dialog>;
}
