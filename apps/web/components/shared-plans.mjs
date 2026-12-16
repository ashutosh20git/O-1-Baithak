export const roles = {
  owner: 'Owner', planner: 'Planner', family_editor: 'Family editor',
  coordinator: 'Check-in coordinator', venue_viewer: 'Venue staff'
};

export function editable(role) {
  return role === 'owner' || role === 'planner';
}

export async function requestEvent(apiFetch, data) {
  const response = await apiFetch(process.env.NEXT_PUBLIC_SOLVER_URL + '/api/events', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error || 'Could not reach shared storage.'), { status: response.status });
  return result;
}

// The one-use ticket comes from the signed-in HTTP API. No access tokens or
// guest data travel through the socket. Periodic checks cover missed messages.
export function subscribe(issueTicket, refresh, onLive) {
  let closed = false, retry, socket;
  const reconnect = () => {
    if (closed) return;
    onLive(false);
    retry = setTimeout(connect, 12000);
  };
  async function connect() {
    try {
      const { url } = await issueTicket();
      if (closed) return;
      if (new URL(url).protocol !== 'wss:') throw new Error('Secure socket required.');
      socket = new WebSocket(url);
      socket.onopen = () => { if (!closed) { onLive(true); refresh(); } };
      socket.onmessage = () => { if (!closed) refresh(); };
      socket.onclose = reconnect;
    } catch { reconnect(); }
  }
  connect();
  const poll = setInterval(refresh, 30000);
  return () => {
    closed = true;
    clearTimeout(retry);
    clearInterval(poll);
    socket?.close();
  };
}
