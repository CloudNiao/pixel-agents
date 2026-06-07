/**
 * Tesla fork: unit tests for AMBIENT department staff — standing-by workers stationed one per
 * department so the rooms look staffed before any task arrives, and the reclaim/re-staff cycle
 * that keeps a real dispatched sub-agent from being crowded out by the decoration.
 *
 * Seats are injected straight into OfficeState (the furniture catalog isn't loaded in the JVM test
 * env), which is all restaffDepartments()/addSubagent() need to place a worker in a room.
 *
 * Run with: npm test  (node --import tsx/esm --test)
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { OfficeState } from '../src/office/engine/officeState.ts';
import type { Seat } from '../src/office/types.ts';
import { Direction } from '../src/office/types.ts';

/** Inject a free seat at a tile (bypasses the unloaded furniture catalog). */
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

/** The ambient staffer stationed in a department, if any. */
function staffOf(os: OfficeState, dept: string) {
  return os
    .getAmbientIds()
    .map((id) => os.characters.get(id)!)
    .find((c) => c.department === dept);
}

test('ambient staff: restaffDepartments stations a standing-by worker in each room with a free desk', () => {
  const os = new OfficeState();
  seatAt(os, 'eng', 5, 5); // ENGINEERING (cols 1-15, rows 1-9)
  seatAt(os, 'qa', 13, 26); // QA (cols 11-19, rows 24-32)

  os.restaffDepartments();

  const eng = staffOf(os, 'ENGINEERING');
  const qa = staffOf(os, 'QA');
  assert.ok(eng, 'ENGINEERING is staffed');
  assert.ok(qa, 'QA is staffed');
  assert.equal(eng!.isAmbient, true, 'staffer is ambient (no terminal, not persisted)');
  assert.ok(eng!.palette >= 1, 'staffer is a white robot, never BALL’s palette 0');
  assert.equal(eng!.seatId, 'eng', 'staffer takes the department desk');
  assert.equal(os.seats.get('eng')!.assigned, true, 'desk is marked occupied');
  // A department with no desk stays empty — no phantom worker.
  assert.equal(staffOf(os, 'DATACENTER'), undefined, 'DATA CENTER has no desk here, so no staffer');
});

test('ambient staff: restaffDepartments never double-staffs a room', () => {
  const os = new OfficeState();
  seatAt(os, 'eng', 5, 8);

  os.restaffDepartments();
  os.restaffDepartments();
  os.restaffDepartments();

  const engStaff = os
    .getAmbientIds()
    .map((id) => os.characters.get(id)!)
    .filter((c) => c.department === 'ENGINEERING');
  assert.equal(engStaff.length, 1, 'exactly one ENGINEERING staffer');
});

test('ambient staff: a real dispatched sub-agent reclaims a full room’s desk from the staffer', () => {
  const os = new OfficeState();
  seatAt(os, 'eng', 5, 8); // the room's only desk
  os.restaffDepartments();
  assert.ok(staffOf(os, 'ENGINEERING'), 'room starts staffed');

  // BALL dispatches a real engineer; the room is full, so the staffer yields its desk.
  const subId = os.addSubagent(1, 'tool-1', 'architecture-impl');

  assert.equal(staffOf(os, 'ENGINEERING'), undefined, 'standing-by staffer stepped aside');
  const sub = os.characters.get(subId)!;
  assert.equal(sub.isSubagent, true, 'the real dispatched worker is a sub-agent');
  assert.equal(sub.seatId, 'eng', 'the real worker took the reclaimed desk');
});

test('ambient staff: a room re-staffs itself after the dispatched worker leaves', () => {
  const os = new OfficeState();
  seatAt(os, 'eng', 5, 8);
  os.restaffDepartments();

  os.addSubagent(1, 'tool-1', 'architecture-impl'); // reclaims the desk
  assert.equal(staffOf(os, 'ENGINEERING'), undefined, 'no idle staffer while the worker is busy');

  os.removeSubagent(1, 'tool-1'); // worker finishes → desk frees → room re-staffs

  const eng = staffOf(os, 'ENGINEERING');
  assert.ok(eng, 'a standing-by worker returns to the room');
  assert.equal(eng!.seatId, 'eng', 'back at the department desk');
});
