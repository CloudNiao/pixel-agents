import {
  ESCORT_HANDOFF_PAUSE_SEC,
  OWNER_BRIEFING_DEFAULT_LABEL,
  SEAT_REST_MAX_SEC,
  SEAT_REST_MIN_SEC,
  TYPE_FRAME_DURATION_SEC,
  WALK_FRAME_DURATION_SEC,
  WALK_SPEED_PX_PER_SEC,
  WANDER_MOVES_BEFORE_REST_MAX,
  WANDER_MOVES_BEFORE_REST_MIN,
  WANDER_PAUSE_MAX_SEC,
  WANDER_PAUSE_MIN_SEC,
} from '../../constants.js';
import { findPath } from '../layout/tileMap.js';
import type { CharacterSprites } from '../sprites/spriteData.js';
import { isReadingToolName } from '../toolUtils.js';
import type { Character, Seat, SpriteData, TileType as TileTypeVal } from '../types.js';
import { CharacterState, Direction, TILE_SIZE } from '../types.js';

/** Whether a tool should show the reading animation (vs typing). Taxonomy comes
 *  from the active HookProvider via the `providerCapabilities` message. */
export function isReadingTool(tool: string | null): boolean {
  if (!tool) return false;
  return isReadingToolName(tool);
}

/** Pixel center of a tile */
function tileCenter(col: number, row: number): { x: number; y: number } {
  return {
    x: col * TILE_SIZE + TILE_SIZE / 2,
    y: row * TILE_SIZE + TILE_SIZE / 2,
  };
}

/** Direction from one tile to an adjacent tile */
function directionBetween(
  fromCol: number,
  fromRow: number,
  toCol: number,
  toRow: number,
): Direction {
  const dc = toCol - fromCol;
  const dr = toRow - fromRow;
  if (dc > 0) return Direction.RIGHT;
  if (dc < 0) return Direction.LEFT;
  if (dr > 0) return Direction.DOWN;
  return Direction.UP;
}

/**
 * Advance the character one frame along `ch.path` (the shared walk-stepping used by both the
 * normal WALK state and the escort errand). Returns true once the path is exhausted (arrived).
 */
function stepAlongPath(ch: Character, dt: number): boolean {
  if (ch.path.length === 0) {
    const center = tileCenter(ch.tileCol, ch.tileRow);
    ch.x = center.x;
    ch.y = center.y;
    return true;
  }
  const nextTile = ch.path[0];
  ch.dir = directionBetween(ch.tileCol, ch.tileRow, nextTile.col, nextTile.row);
  ch.moveProgress += (WALK_SPEED_PX_PER_SEC / TILE_SIZE) * dt;
  const fromCenter = tileCenter(ch.tileCol, ch.tileRow);
  const toCenter = tileCenter(nextTile.col, nextTile.row);
  const t = Math.min(ch.moveProgress, 1);
  ch.x = fromCenter.x + (toCenter.x - fromCenter.x) * t;
  ch.y = fromCenter.y + (toCenter.y - fromCenter.y) * t;
  if (ch.moveProgress >= 1) {
    ch.tileCol = nextTile.col;
    ch.tileRow = nextTile.row;
    ch.x = toCenter.x;
    ch.y = toCenter.y;
    ch.path.shift();
    ch.moveProgress = 0;
  }
  return ch.path.length === 0;
}

/**
 * EDC HQ: service the owner/BALL escort errand — walk from the HUB command desk to a
 * just-dispatched sub-agent's department, pause to "hand off" the task, then walk back to the
 * HUB seat. Runs BEFORE the normal FSM and returns true while an errand is in progress, so the
 * normal `isActive → return to seat` logic can't yank BALL back mid-walk. Intentionally
 * decoupled from `isActive`: the errand always runs to completion (BALL finishes the drop-off
 * and walks home) and only then does the normal FSM resume — sit if still active, wander if idle.
 *
 * `escortQueue` holds the destinations enqueued by `OfficeState.addSubagent`; each is a walkable
 * tile NEXT TO the agent's seat (the seat tile itself is blocked for non-owners).
 */
function updateEscort(
  ch: Character,
  dt: number,
  seats: Map<string, Seat>,
  tileMap: TileTypeVal[][],
  blockedTiles: Set<string>,
): boolean {
  // Begin the next queued errand when none is in progress.
  if (!ch.escort) {
    if (!ch.escortQueue || ch.escortQueue.length === 0) return false;
    const dest = ch.escortQueue.shift()!;
    ch.escort = {
      phase: 'toTarget',
      targetCol: dest.col,
      targetRow: dest.row,
      faceCol: dest.faceCol,
      faceRow: dest.faceRow,
      pauseTimer: 0,
      summary: dest.summary,
    };
    ch.briefingLabel = dest.summary || OWNER_BRIEFING_DEFAULT_LABEL;
    ch.path = findPath(ch.tileCol, ch.tileRow, dest.col, dest.row, tileMap, blockedTiles);
    ch.moveProgress = 0;
    ch.state = CharacterState.WALK;
    ch.frame = 0;
    ch.frameTimer = 0;
  }

  // Walk-cycle animation for the two moving phases.
  if (ch.escort.phase !== 'atTarget' && ch.frameTimer >= WALK_FRAME_DURATION_SEC) {
    ch.frameTimer -= WALK_FRAME_DURATION_SEC;
    ch.frame = (ch.frame + 1) % 4;
  }

  switch (ch.escort.phase) {
    case 'toTarget': {
      // Re-path if the path was cleared externally (e.g. setAgentActive on turn-end) but we
      // have not yet arrived — keeps the errand robust against path resets.
      if (
        ch.path.length === 0 &&
        (ch.tileCol !== ch.escort.targetCol || ch.tileRow !== ch.escort.targetRow)
      ) {
        ch.path = findPath(
          ch.tileCol,
          ch.tileRow,
          ch.escort.targetCol,
          ch.escort.targetRow,
          tileMap,
          blockedTiles,
        );
      }
      if (stepAlongPath(ch, dt)) {
        // Arrived (or unreachable) — turn to face the agent's seat and hold to hand off the task.
        ch.escort.phase = 'atTarget';
        ch.escort.pauseTimer = ESCORT_HANDOFF_PAUSE_SEC;
        ch.dir = directionBetween(ch.tileCol, ch.tileRow, ch.escort.faceCol, ch.escort.faceRow);
        ch.frame = 0;
        ch.frameTimer = 0;
      }
      break;
    }
    case 'atTarget': {
      ch.frame = 0; // standing pose while handing off
      ch.escort.pauseTimer -= dt;
      if (ch.escort.pauseTimer <= 0) {
        // Head back to the HUB command desk.
        ch.escort.phase = 'returning';
        const home = ch.seatId ? seats.get(ch.seatId) : null;
        ch.path = home
          ? findPath(ch.tileCol, ch.tileRow, home.seatCol, home.seatRow, tileMap, blockedTiles)
          : [];
        ch.moveProgress = 0;
        ch.state = CharacterState.WALK;
        ch.frame = 0;
        ch.frameTimer = 0;
      }
      break;
    }
    case 'returning': {
      const home = ch.seatId ? seats.get(ch.seatId) : null;
      if (
        ch.path.length === 0 &&
        home &&
        (ch.tileCol !== home.seatCol || ch.tileRow !== home.seatRow)
      ) {
        ch.path = findPath(
          ch.tileCol,
          ch.tileRow,
          home.seatCol,
          home.seatRow,
          tileMap,
          blockedTiles,
        );
      }
      if (stepAlongPath(ch, dt)) {
        // Home (or stuck) — end the errand; the normal FSM takes over next frame.
        ch.escort = null;
        if (!ch.escortQueue || ch.escortQueue.length === 0) ch.briefingLabel = undefined;
        if (home && ch.tileCol === home.seatCol && ch.tileRow === home.seatRow) {
          ch.state = CharacterState.TYPE;
          ch.dir = home.facingDir;
        } else {
          ch.state = CharacterState.IDLE;
        }
        ch.frame = 0;
        ch.frameTimer = 0;
      }
      break;
    }
  }
  return true;
}

export function createCharacter(
  id: number,
  palette: number,
  seatId: string | null,
  seat: Seat | null,
  hueShift = 0,
): Character {
  const col = seat ? seat.seatCol : 1;
  const row = seat ? seat.seatRow : 1;
  const center = tileCenter(col, row);
  return {
    id,
    state: CharacterState.TYPE,
    dir: seat ? seat.facingDir : Direction.DOWN,
    x: center.x,
    y: center.y,
    tileCol: col,
    tileRow: row,
    path: [],
    moveProgress: 0,
    currentTool: null,
    palette,
    hueShift,
    frame: 0,
    frameTimer: 0,
    wanderTimer: 0,
    wanderCount: 0,
    wanderLimit: randomInt(WANDER_MOVES_BEFORE_REST_MIN, WANDER_MOVES_BEFORE_REST_MAX),
    isActive: true,
    seatId,
    bubbleType: null,
    bubbleTimer: 0,
    seatTimer: 0,
    isSubagent: false,
    parentAgentId: null,
    matrixEffect: null,
    matrixEffectTimer: 0,
    matrixEffectSeeds: [],
    inputTokens: 0,
    outputTokens: 0,
  };
}

export function updateCharacter(
  ch: Character,
  dt: number,
  walkableTiles: Array<{ col: number; row: number }>,
  seats: Map<string, Seat>,
  tileMap: TileTypeVal[][],
  blockedTiles: Set<string>,
): void {
  ch.frameTimer += dt;

  // EDC HQ: an in-progress owner/BALL escort errand takes priority over the normal FSM.
  if (updateEscort(ch, dt, seats, tileMap, blockedTiles)) return;

  // Ambient "Ready" staff are visual staffing, not active terminals. Keep them stationed at their
  // assigned desk so they do not wander into odd open-floor positions or stand away from computers.
  if (ch.isAmbient && ch.seatId) {
    const seat = seats.get(ch.seatId);
    if (seat) {
      const center = tileCenter(seat.seatCol, seat.seatRow);
      ch.tileCol = seat.seatCol;
      ch.tileRow = seat.seatRow;
      ch.x = center.x;
      ch.y = center.y;
      ch.path = [];
      ch.moveProgress = 0;
      ch.state = CharacterState.TYPE;
      ch.dir = seat.facingDir;
      if (ch.frameTimer >= TYPE_FRAME_DURATION_SEC) {
        ch.frameTimer -= TYPE_FRAME_DURATION_SEC;
        ch.frame = (ch.frame + 1) % 2;
      }
      return;
    }
  }

  switch (ch.state) {
    case CharacterState.TYPE: {
      if (ch.frameTimer >= TYPE_FRAME_DURATION_SEC) {
        ch.frameTimer -= TYPE_FRAME_DURATION_SEC;
        ch.frame = (ch.frame + 1) % 2;
      }
      // If no longer active, stand up and start wandering (after seatTimer expires)
      if (!ch.isActive) {
        if (ch.seatTimer > 0) {
          ch.seatTimer -= dt;
          break;
        }
        ch.seatTimer = 0; // clear sentinel
        ch.state = CharacterState.IDLE;
        ch.frame = 0;
        ch.frameTimer = 0;
        ch.wanderTimer = randomRange(WANDER_PAUSE_MIN_SEC, WANDER_PAUSE_MAX_SEC);
        ch.wanderCount = 0;
        ch.wanderLimit = randomInt(WANDER_MOVES_BEFORE_REST_MIN, WANDER_MOVES_BEFORE_REST_MAX);
      }
      break;
    }

    case CharacterState.IDLE: {
      // No idle animation — static pose
      ch.frame = 0;
      if (ch.seatTimer < 0) ch.seatTimer = 0; // clear turn-end sentinel
      // If became active, pathfind to seat
      if (ch.isActive) {
        if (!ch.seatId) {
          // No seat assigned — type in place
          ch.state = CharacterState.TYPE;
          ch.frame = 0;
          ch.frameTimer = 0;
          break;
        }
        const seat = seats.get(ch.seatId);
        if (seat) {
          const path = findPath(
            ch.tileCol,
            ch.tileRow,
            seat.seatCol,
            seat.seatRow,
            tileMap,
            blockedTiles,
          );
          if (path.length > 0) {
            ch.path = path;
            ch.moveProgress = 0;
            ch.state = CharacterState.WALK;
            ch.frame = 0;
            ch.frameTimer = 0;
          } else {
            // Already at seat or no path — sit down
            ch.state = CharacterState.TYPE;
            ch.dir = seat.facingDir;
            ch.frame = 0;
            ch.frameTimer = 0;
          }
        }
        break;
      }
      // Countdown wander timer
      ch.wanderTimer -= dt;
      if (ch.wanderTimer <= 0) {
        // Check if we've wandered enough — return to seat for a rest
        if (ch.wanderCount >= ch.wanderLimit && ch.seatId) {
          const seat = seats.get(ch.seatId);
          if (seat) {
            const path = findPath(
              ch.tileCol,
              ch.tileRow,
              seat.seatCol,
              seat.seatRow,
              tileMap,
              blockedTiles,
            );
            if (path.length > 0) {
              ch.path = path;
              ch.moveProgress = 0;
              ch.state = CharacterState.WALK;
              ch.frame = 0;
              ch.frameTimer = 0;
              break;
            }
          }
        }
        if (walkableTiles.length > 0) {
          const target = walkableTiles[Math.floor(Math.random() * walkableTiles.length)];
          const path = findPath(
            ch.tileCol,
            ch.tileRow,
            target.col,
            target.row,
            tileMap,
            blockedTiles,
          );
          if (path.length > 0) {
            ch.path = path;
            ch.moveProgress = 0;
            ch.state = CharacterState.WALK;
            ch.frame = 0;
            ch.frameTimer = 0;
            ch.wanderCount++;
          }
        }
        ch.wanderTimer = randomRange(WANDER_PAUSE_MIN_SEC, WANDER_PAUSE_MAX_SEC);
      }
      break;
    }

    case CharacterState.WALK: {
      // Walk animation
      if (ch.frameTimer >= WALK_FRAME_DURATION_SEC) {
        ch.frameTimer -= WALK_FRAME_DURATION_SEC;
        ch.frame = (ch.frame + 1) % 4;
      }

      if (ch.path.length === 0) {
        // Path complete — snap to tile center and transition
        const center = tileCenter(ch.tileCol, ch.tileRow);
        ch.x = center.x;
        ch.y = center.y;

        if (ch.isActive) {
          if (!ch.seatId) {
            // No seat — type in place
            ch.state = CharacterState.TYPE;
          } else {
            const seat = seats.get(ch.seatId);
            if (seat && ch.tileCol === seat.seatCol && ch.tileRow === seat.seatRow) {
              ch.state = CharacterState.TYPE;
              ch.dir = seat.facingDir;
            } else {
              ch.state = CharacterState.IDLE;
            }
          }
        } else {
          // Check if arrived at assigned seat — sit down for a rest before wandering again
          if (ch.seatId) {
            const seat = seats.get(ch.seatId);
            if (seat && ch.tileCol === seat.seatCol && ch.tileRow === seat.seatRow) {
              ch.state = CharacterState.TYPE;
              ch.dir = seat.facingDir;
              // seatTimer < 0 is a sentinel from setAgentActive(false) meaning
              // "turn just ended" — skip the long rest so idle transition is immediate
              if (ch.seatTimer < 0) {
                ch.seatTimer = 0;
              } else {
                ch.seatTimer = randomRange(SEAT_REST_MIN_SEC, SEAT_REST_MAX_SEC);
              }
              ch.wanderCount = 0;
              ch.wanderLimit = randomInt(
                WANDER_MOVES_BEFORE_REST_MIN,
                WANDER_MOVES_BEFORE_REST_MAX,
              );
              ch.frame = 0;
              ch.frameTimer = 0;
              break;
            }
          }
          ch.state = CharacterState.IDLE;
          ch.wanderTimer = randomRange(WANDER_PAUSE_MIN_SEC, WANDER_PAUSE_MAX_SEC);
        }
        ch.frame = 0;
        ch.frameTimer = 0;
        break;
      }

      // Move toward next tile in path
      const nextTile = ch.path[0];
      ch.dir = directionBetween(ch.tileCol, ch.tileRow, nextTile.col, nextTile.row);

      ch.moveProgress += (WALK_SPEED_PX_PER_SEC / TILE_SIZE) * dt;

      const fromCenter = tileCenter(ch.tileCol, ch.tileRow);
      const toCenter = tileCenter(nextTile.col, nextTile.row);
      const t = Math.min(ch.moveProgress, 1);
      ch.x = fromCenter.x + (toCenter.x - fromCenter.x) * t;
      ch.y = fromCenter.y + (toCenter.y - fromCenter.y) * t;

      if (ch.moveProgress >= 1) {
        // Arrived at next tile
        ch.tileCol = nextTile.col;
        ch.tileRow = nextTile.row;
        ch.x = toCenter.x;
        ch.y = toCenter.y;
        ch.path.shift();
        ch.moveProgress = 0;
      }

      // If became active while wandering, repath to seat
      if (ch.isActive && ch.seatId) {
        const seat = seats.get(ch.seatId);
        if (seat) {
          const lastStep = ch.path[ch.path.length - 1];
          if (!lastStep || lastStep.col !== seat.seatCol || lastStep.row !== seat.seatRow) {
            const newPath = findPath(
              ch.tileCol,
              ch.tileRow,
              seat.seatCol,
              seat.seatRow,
              tileMap,
              blockedTiles,
            );
            if (newPath.length > 0) {
              ch.path = newPath;
              ch.moveProgress = 0;
            }
          }
        }
      }
      break;
    }
  }
}

/** Get the correct sprite frame for a character's current state and direction */
export function getCharacterSprite(ch: Character, sprites: CharacterSprites): SpriteData {
  switch (ch.state) {
    case CharacterState.TYPE:
      if (isReadingTool(ch.currentTool)) {
        return sprites.reading[ch.dir][ch.frame % 2];
      }
      return sprites.typing[ch.dir][ch.frame % 2];
    case CharacterState.WALK:
      return sprites.walk[ch.dir][ch.frame % 4];
    case CharacterState.IDLE:
      return sprites.walk[ch.dir][1];
    default:
      return sprites.walk[ch.dir][1];
  }
}

function randomRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function randomInt(min: number, max: number): number {
  return min + Math.floor(Math.random() * (max - min + 1));
}
