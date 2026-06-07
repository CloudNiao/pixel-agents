import assert from 'node:assert/strict';
import { test } from 'node:test';

import { OfficeState } from '../src/office/engine/officeState.ts';

test('team palette: team lead is promoted to the black robot palette', () => {
  const os = new OfficeState();

  os.addAgent(1);
  os.setTeamInfo(1, 'alpha', undefined, true, undefined);

  const lead = os.characters.get(1);
  assert.ok(lead);
  assert.equal(lead!.isTeamLead, true);
  assert.equal(lead!.palette, 0);
  assert.equal(lead!.hueShift, 0);
});

test('team palette: teammate never keeps the black leader palette', () => {
  const os = new OfficeState();

  os.addAgent(1);
  os.setTeamInfo(1, 'alpha', undefined, true, undefined);
  os.addAgent(2, 0, 0);
  os.setTeamInfo(2, 'alpha', 'researcher', false, 1);

  const teammate = os.characters.get(2);
  assert.ok(teammate);
  assert.equal(teammate!.leadAgentId, 1);
  assert.notEqual(teammate!.palette, 0);
});
