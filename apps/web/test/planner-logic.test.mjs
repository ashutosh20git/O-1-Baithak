import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canAcceptProposal, requirementInputs } from '../components/planner-logic.mjs';

test('a proposal cannot overwrite a newer pin or another draft edit', () => {
  const proposal = { baseRevision: 4 };
  assert.equal(canAcceptProposal({ revision: 4 }, proposal), true);
  assert.equal(canAcceptProposal({ revision: 5 }, proposal), false);
  assert.equal(canAcceptProposal({ revision: 4 }, null), false);
});

test('rule acknowledgement depends on seating inputs but not check-in', () => {
  const plan = { rules: [], guests:[{id:'a', name:'A', rsvp:'confirmed', present:false}], tables:[{id:'t', chairs:[{id:'c', warm:true}]}] };
  const input = requirementInputs(plan);
  const checkIn = structuredClone(plan); checkIn.guests[0].present = true;
  assert.equal(requirementInputs(checkIn), input);
  const pin = structuredClone(plan); pin.guests[0].pin = 'c';
  assert.notEqual(requirementInputs(pin), input);
});
