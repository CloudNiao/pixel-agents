/**
 * EDC HQ: unit tests for the AMBIENT owner/BALL — the standing-by BALL placed at the HUB
 * command desk so the office is never empty on open, and its in-place promotion to the real
 * orchestrator session once a terminal starts.
 *
 * Run with: npm test  (node --import tsx/esm --test)
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { OWNER_AMBIENT_ID } from '../src/constants.ts';
import { OfficeState } from '../src/office/engine/officeState.ts';

test('ambient owner: spawnAmbientOwner stands BALL at the HUB before any terminal exists', () => {
  const os = new OfficeState();
  assert.equal(os.getAmbientOwnerId(), null, 'no ambient BALL before spawn');

  os.spawnAmbientOwner();

  const id = os.getAmbientOwnerId();
  assert.equal(id, OWNER_AMBIENT_ID, 'ambient BALL uses the reserved id');
  const ch = os.characters.get(id!);
  assert.ok(ch, 'ambient BALL character exists');
  assert.equal(ch!.isOwner, true, 'ambient BALL carries the owner identity');
  assert.equal(ch!.isAmbient, true, 'flagged ambient (no terminal, not persisted)');
  assert.equal(ch!.palette, 0, 'ambient BALL is the black robot (palette 0)');
});

test('ambient owner: spawnAmbientOwner is a no-op when an owner already stands by', () => {
  const os = new OfficeState();
  os.spawnAmbientOwner();
  os.spawnAmbientOwner();
  const owners = [...os.characters.values()].filter((c) => c.isOwner);
  assert.equal(owners.length, 1, 'never more than one BALL');
});

test('ambient owner: the real orchestrator session takes over the ambient BALL in place', () => {
  const os = new OfficeState();
  os.spawnAmbientOwner();
  const ambient = os.characters.get(OWNER_AMBIENT_ID)!;
  const { x, y, seatId } = ambient;

  // Real session starts (folderName "agents" → owner identity).
  os.addAgent(1, undefined, undefined, undefined, true, 'agents');

  assert.equal(os.getAmbientOwnerId(), null, 'ambient slot is freed after promotion');
  assert.ok(!os.characters.has(OWNER_AMBIENT_ID), 'reserved id no longer maps to a character');

  const real = os.characters.get(1);
  assert.ok(real, 'real agent now occupies the office');
  assert.ok(!real!.isAmbient, 'promoted character is no longer ambient');
  assert.equal(real!.isOwner, true, 'still the owner/BALL (escorts, palette 0)');
  assert.equal(real!.palette, 0, 'keeps the black robot palette');
  // Promotion is in place — same body, no duplicate spawn.
  assert.equal(real!.x, x, 'keeps its position (x)');
  assert.equal(real!.y, y, 'keeps its position (y)');
  assert.equal(real!.seatId, seatId, 'keeps its HUB seat');

  const owners = [...os.characters.values()].filter((c) => c.isOwner);
  assert.equal(owners.length, 1, 'no duplicate BALL after the session starts');
});

test('ambient owner: a real session that started first leaves no ambient BALL to spawn', () => {
  const os = new OfficeState();
  // Restore path: the real owner is added before spawnAmbientOwner runs.
  os.addAgent(1, undefined, undefined, undefined, true, 'agents');
  os.spawnAmbientOwner();

  assert.equal(os.getAmbientOwnerId(), null, 'no ambient BALL spawned alongside the real one');
  const owners = [...os.characters.values()].filter((c) => c.isOwner);
  assert.equal(owners.length, 1, 'exactly one BALL');
  assert.equal(owners[0].id, 1, 'it is the real session');
});

test('ambient owner: BALL reviews a new task and walks to the target agent', () => {
  const os = new OfficeState();
  os.spawnAmbientOwner();
  os.addAgent(1, undefined, undefined, undefined, true, 'lark');

  const ball = os.characters.get(OWNER_AMBIENT_ID);
  const target = os.characters.get(1);
  assert.ok(ball, 'ambient BALL exists');
  assert.ok(target, 'target agent exists');
  ball!.matrixEffect = null;
  target!.matrixEffect = null;

  os.enqueueOwnerBriefing(1, 'Summarize Lark task and assign owner');

  assert.equal(ball!.escortQueue?.length, 1, 'BALL should queue a briefing walk');
  assert.equal(
    ball!.escortQueue?.[0]?.summary,
    'Summarize Lark task and assign owner',
    'queued briefing carries the task summary',
  );

  os.update(0.1);

  assert.equal(ball!.briefingLabel, 'Summarize Lark task and assign owner');
  assert.equal(ball!.escort?.phase, 'toTarget', 'BALL should start walking toward the agent');
});
