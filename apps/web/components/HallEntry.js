'use client';

import dynamic from 'next/dynamic';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import FloorPlan from './FloorPlan';
import './hall.css';

// three.js is large, so the hall loads only when someone opens it.
export const Hall = dynamic(() => import('./Hall3D'), {
  ssr: false,
  loading: () => <div className="hall-stage hall-loading" role="status"><p className="hall-stats">Setting up the hall…</p></div>
});

const seatedCount = plan => Object.values(plan.assignments || {}).filter(Boolean).length;

// Venue tab: the editable 2D plan and the 3D hall side by side as two views.
export function VenueViews(props) {
  const [view, setView] = useState('2d');
  return <>
    <div className="hall-switch" role="group" aria-label="Venue view">
      <button aria-pressed={view === '2d'} onClick={() => setView('2d')}>2D floor plan</button>
      <button aria-pressed={view === '3d'} onClick={() => setView('3d')}>3D hall</button>
    </div>
    {view === '2d' ? <FloorPlan {...props} />
      : <Hall plan={props.plan} title={props.plan.name} onCommand={props.command} issues={props.issues} checkpoints={props.checkpoints} />}
  </>;
}

// A banner that opens the hall full screen, for the Events and Live tabs.
export function HallLauncher({ plan, mode = 'family', checkIn, live = false, checkpoints, heading = 'See your hall in 3D', text }) {
  const [open, setOpen] = useState(false);
  const seated = seatedCount(plan);
  if (!plan.tables.length) return null;
  return <>
    <div className="hall-launch">
      <div><h2>{heading}</h2>
        <p>{text || (seated ? seated + ' guests in their chairs. Walk around, find anyone, and save a picture or video for the family.' : 'Seat your guests to see them in the room.')}</p></div>
      <button onClick={() => setOpen(true)}>Open 3D hall</button>
    </div>
    {/* Full screen lives at the page root so the tab's own styles never reach it. */}
    {open && createPortal(<Hall plan={plan} title={plan.name} mode={mode} checkIn={checkIn} live={live} checkpoints={checkpoints} full onClose={() => setOpen(false)} />, document.body)}
  </>;
}
