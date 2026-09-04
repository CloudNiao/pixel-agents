import assert from 'node:assert/strict';
import { test } from 'node:test';

import { OfficeState } from '../src/office/engine/officeState.ts';
import {
  getMarvelAgentRoster,
  getTeamRoleLabel,
  isMarvelTeamProject,
} from '../src/office/teamIdentity.ts';
import type { Seat } from '../src/office/types.ts';
import { Direction } from '../src/office/types.ts';

function seatAt(os: OfficeState, uid: string, col: number, row: number): void {
  const seat: Seat = {
    uid,
    seatCol: col,
    seatRow: row,
    facingDir: Direction.DOWN,
    assigned: false,
  };
  os.seats.set(uid, seat);
}

test('marvel team: known teammate names render as Marvel role labels', () => {
  assert.equal(getTeamRoleLabel('peter-fe'), 'PETER / FRONTEND');
  assert.equal(getTeamRoleLabel('hawkeye-qa'), 'HAWKEYE / QA');
  assert.equal(getTeamRoleLabel(undefined, true), 'LEAD');
});

test('marvel team: roster exposes the live team agents in stable order', () => {
  const roster = getMarvelAgentRoster();
  assert.equal(roster.length, 11);
  assert.deepEqual(
    roster.slice(0, 4).map((agent) => agent.agentName),
    ['fury-orch', 'strange-pm', 'shuri-design', 'peter-fe'],
  );
});

test('marvel team: project filter accepts only Marvel-Team session paths', () => {
  assert.equal(isMarvelTeamProject('/Users/BALL/Work/01_Projects/AI/Marvel-Team'), true);
  assert.equal(
    isMarvelTeamProject('/Users/BALL/.claude/projects/-Users-BALL-Work-01-Projects-AI-Marvel-Team'),
    true,
  );
  assert.equal(isMarvelTeamProject('/Users/BALL/Work/01_Projects/AI/Agent/pixel-agents'), false);
});

test('marvel team: peter-fe is seated in the engineering room when team metadata arrives', () => {
  const os = new OfficeState();
  os.seats.clear();

  os.addAgent(1, undefined, undefined, undefined, true, 'Marvel-Team');
  seatAt(os, 'engineering-seat', 5, 5);

  os.setTeamInfo(1, 'marvel', 'peter-fe', false, 99);

  const peter = os.characters.get(1);
  assert.ok(peter, 'Peter exists');
  assert.equal(peter!.teamName, 'marvel');
  assert.equal(peter!.agentName, 'peter-fe');
  assert.equal(peter!.leadAgentId, 99);
  assert.equal(peter!.seatId, 'engineering-seat');
  assert.equal(os.seats.get('engineering-seat')!.assigned, true);
});
