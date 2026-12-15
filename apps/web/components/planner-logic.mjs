export function requirementInputs(plan) {
  return JSON.stringify({ rules: plan.rules, venue:plan.venue, amenities:plan.amenities, guests: plan.guests.map(g => [g.id,g.name,g.family,g.rsvp,g.warmRequired,g.wheelchair,g.pin]), tables: plan.tables.map(t => [t.id,t.xMetres,t.yMetres,t.chairs.map(c => [c.id,c.warm,c.wheelchair])]) });
}

export function canAcceptProposal(plan, proposal) {
  return Boolean(proposal && Number.isInteger(proposal.baseRevision) && plan.revision === proposal.baseRevision);
}

// Count messages separately so editing a rule never replays an old chat message.
export function applyMessages(plan, messages) {
  const incoming = messages.slice(plan.messageCount || 0);
  if (!incoming.length) return plan;
  return {
    ...plan,
    messageCount: messages.length,
    requirements: [plan.requirements, ...incoming].filter(Boolean).join('\n'),
    requirementsResolved: false,
    revision: plan.revision + 1
  };
}
