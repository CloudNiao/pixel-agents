/**
 * Tesla fork: unit tests for the owner/BALL escort FSM (`updateEscort` inside `updateCharacter`).
 *
 * Drives the escort errand deterministically on a tiny all-floor grid — no OfficeState, catalog,
 * or canvas needed — and asserts the full walk → hand-off → return → sit cycle, that the errand
 * overrides the normal `isActive → return to seat` logic, and that non-owner characters are
 * untouched.
 *
 * Run with: npm test  (node --import tsx/esm --test)
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ESCORT_HANDOFF_PAUSE_SEC } from '../src/constants.ts';
import { createCharacter, updateCharacter } from '../src/office/engine/characters.ts';
import type { Character, Seat, TileType as TileTypeVal } from '../src/office/types.ts';
import { CharacterState, Direction, TileType } from '../src/office/types.ts';

const DT = 0.1;
const MAX_TICKS = 1000; // ~100s sim — far beyond any escort round-trip on this grid

/** 3-row × 6-col grid, every tile walkable floor. tileMap is indexed [row][col]. */
function floorGrid(): TileTypeVal[][] {
  return Array.from({ length: 3 }, () => Array.from({ length: 6 }, () => TileType.FLOOR_1));
}

function homeSeat(): Seat {
  // BALL's HUB command desk: tile (col 1, row 1), faces UP.
  return { uid: 'home', seatCol: 1, seatRow: 1, facingDir: Direction.UP, assigned: true };
}

function makeBall(seat: Seat): Character {
  const ball = createCharacter(0, 0, seat.uid, seat, 0);
  ball.isOwner = true;
  ball.isActive = true; // BALL is "working" (dispatching) — escort must override the sit logic
  return ball;
}

function tick(ball: Character, seats: Map<string, Seat>, tileMap: TileTypeVal[][]): void {
  updateCharacter(ball, DT, [], seats, tileMap, new Set<string>());
}

test('escort: BALL walks from HUB to the drop-off, hands off facing the agent, returns and sits', () => {
  const seat = homeSeat();
  const seats = new Map<string, Seat>([[seat.uid, seat]]);
  const tileMap = floorGrid();
  const ball = makeBall(seat);

  // Dispatch: drop-off tile (4,1), agent seat to face at (4,0) — directly above the drop-off.
  ball.escortQueue = [{ col: 4, row: 1, faceCol: 4, faceRow: 0 }];

  // 1) First tick starts the errand and leaves the HUB seat (despite isActive).
  tick(ball, seats, tileMap);
  assert.ok(ball.escort, 'errand should start');
  assert.equal(ball.escort?.phase, 'toTarget');
  assert.equal(ball.state, CharacterState.WALK, 'BALL should be walking, not sitting at its seat');

  // 2) Walk east to the drop-off; capture an intermediate tile to prove it MOVED (no teleport).
  let sawIntermediate = false;
  let reachedTarget = false;
  for (let i = 0; i < MAX_TICKS && ball.escort?.phase === 'toTarget'; i++) {
    tick(ball, seats, tileMap);
    if (ball.tileCol > 1 && ball.tileCol < 4 && ball.tileRow === 1) sawIntermediate = true;
  }
  assert.ok(sawIntermediate, 'BALL should walk through intermediate tiles, not jump');
  reachedTarget = ball.tileCol === 4 && ball.tileRow === 1;
  assert.ok(
    reachedTarget,
    `BALL should reach the drop-off (4,1), got (${ball.tileCol},${ball.tileRow})`,
  );

  // 3) At the drop-off: pausing to hand off, FACING the agent's seat (UP, since faceRow 0 < row 1).
  assert.equal(ball.escort?.phase, 'atTarget');
  assert.equal(ball.dir, Direction.UP, 'BALL should face the agent (upward) while handing off');
  assert.equal(
    ball.escort?.pauseTimer,
    ESCORT_HANDOFF_PAUSE_SEC,
    'hand-off pause should be armed to the full duration on arrival',
  );

  // 4) After the hand-off pause, BALL heads back.
  for (let i = 0; i < MAX_TICKS && ball.escort?.phase === 'atTarget'; i++) {
    tick(ball, seats, tileMap);
  }
  assert.equal(ball.escort?.phase, 'returning', 'BALL should return after the hand-off pause');

  // 5) Walk home; errand clears and BALL sits at the HUB facing its seat direction.
  for (let i = 0; i < MAX_TICKS && ball.escort; i++) {
    tick(ball, seats, tileMap);
  }
  assert.equal(ball.escort, null, 'errand should clear once home');
  assert.equal(ball.tileCol, 1, 'BALL should be back at the HUB seat col');
  assert.equal(ball.tileRow, 1, 'BALL should be back at the HUB seat row');
  assert.equal(ball.state, CharacterState.TYPE, 'BALL should sit (TYPE) at the HUB');
  assert.equal(ball.dir, Direction.UP, 'BALL should face its seat direction when seated');
});

test('escort: two queued dispatches are serviced one at a time, each returning to the HUB', () => {
  const seat = homeSeat();
  const seats = new Map<string, Seat>([[seat.uid, seat]]);
  const tileMap = floorGrid();
  const ball = makeBall(seat);

  ball.escortQueue = [
    { col: 3, row: 1, faceCol: 3, faceRow: 0 },
    { col: 5, row: 1, faceCol: 5, faceRow: 0 },
  ];

  // Run the first errand to completion; the second must still be queued, not merged.
  let returnedHomeBetween = false;
  for (let i = 0; i < MAX_TICKS; i++) {
    tick(ball, seats, tileMap);
    // Between the two errands BALL is briefly home with the 2nd still pending.
    if (ball.tileCol === 1 && ball.tileRow === 1 && (ball.escortQueue?.length ?? 0) >= 1) {
      returnedHomeBetween = true;
    }
    if (!ball.escort && (ball.escortQueue?.length ?? 0) === 0) break;
  }
  assert.ok(
    returnedHomeBetween,
    'BALL should pass back through the HUB between the two dispatches',
  );
  // Second errand also reached its own drop-off (5,1) at some point: ends home, queue drained.
  assert.equal(ball.escortQueue?.length ?? 0, 0, 'both dispatches should be drained');
  assert.equal(ball.escort, null);
  assert.equal(ball.tileCol, 1, 'BALL ends back at the HUB after the last dispatch');
});

test('escort: a non-owner character with no queue runs the normal FSM untouched', () => {
  const seat: Seat = {
    uid: 's',
    seatCol: 2,
    seatRow: 1,
    facingDir: Direction.DOWN,
    assigned: true,
  };
  const seats = new Map<string, Seat>([[seat.uid, seat]]);
  const tileMap = floorGrid();

  const worker = createCharacter(1, 1, seat.uid, seat, 0); // not owner, no escortQueue
  worker.isActive = true;

  const beforeState = worker.state;
  tick(worker, seats, tileMap);

  assert.equal(worker.escort ?? null, null, 'no escort should be created for a normal character');
  assert.equal(
    worker.state,
    beforeState,
    'normal active character keeps sitting (TYPE) at its seat',
  );
  assert.equal(worker.tileCol, 2, 'normal character does not move off its seat');
});
