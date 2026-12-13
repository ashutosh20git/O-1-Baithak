export function requirementInputs(plan) {
  return JSON.stringify({ rules: plan.rules, venue:plan.venue, amenities:plan.amenities, guests: plan.guests.map(g => [g.id,g.name,g.family,g.rsvp,g.warmRequired,g.wheelchair,g.pin]), tables: plan.tables.map(t => [t.id,t.xMetres,t.yMetres,t.chairs.map(c => [c.id,c.warm,c.wheelchair])]) });
}

export function canAcceptProposal(plan, proposal) {
  return Boolean(proposal && Number.isInteger(proposal.baseRevision) && plan.revision === proposal.baseRevision);
}
