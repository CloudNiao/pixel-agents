import {
  AMBIENT_STAFF_ID_BASE,
  AUTO_ON_FACING_DEPTH,
  AUTO_ON_SIDE_DEPTH,
  CHARACTER_HIT_HALF_WIDTH,
  CHARACTER_HIT_HEIGHT,
  CHARACTER_SITTING_OFFSET_PX,
  DISMISS_BUBBLE_FAST_FADE_SEC,
  ESCORT_DROPOFF_SEARCH_RADIUS,
  ESCORT_QUEUE_MAX,
  FURNITURE_ANIM_INTERVAL_SEC,
  HUE_SHIFT_MIN_DEG,
  HUE_SHIFT_RANGE_DEG,
  INACTIVE_SEAT_TIMER_MIN_SEC,
  INACTIVE_SEAT_TIMER_RANGE_SEC,
  OWNER_AMBIENT_ID,
  OWNER_BRIEFING_DEFAULT_LABEL,
  WAITING_BUBBLE_DURATION_SEC,
} from '../../constants.js';
import { getAnimationFrames, getCatalogEntry, getOnStateType } from '../layout/furnitureCatalog.js';
import {
  createDefaultLayout,
  getBlockedTiles,
  layoutToFurnitureInstances,
  layoutToSeats,
  layoutToTileMap,
} from '../layout/layoutSerializer.js';
import { findPath, getWalkableTiles, isWalkable } from '../layout/tileMap.js';
import { getLoadedCharacterCount } from '../sprites/spriteData.js';
import type { TeamSeatZone } from '../teamIdentity.js';
import { getTeamSeatZone } from '../teamIdentity.js';
import type {
  Character,
  FurnitureInstance,
  OfficeLayout,
  PlacedFurniture,
  Seat,
  TileType as TileTypeVal,
} from '../types.js';
import { CharacterState, Direction, MATRIX_EFFECT_DURATION, TILE_SIZE } from '../types.js';
import { createCharacter, updateCharacter } from './characters.js';
import { matrixEffectSeeds } from './matrixEffect.js';

/**
 * EDC payment HQ seat regions. Internal keys keep their legacy names to avoid layout migrations,
 * while visible room labels map them to payment operations teams.
 */
interface SeatBounds {
  minCol: number;
  maxCol: number;
  minRow: number;
  maxRow: number;
}
const DEPARTMENT_BOUNDS: Record<string, SeatBounds> = {
  // Top band rows 1-9, middle band rows 11-22, bottom band rows 24-32.
  // Strategy and support lounge are common areas, so they're intentionally absent here.
  ENGINEERING: { minCol: 2, maxCol: 14, minRow: 2, maxRow: 8 },
  MARKET: { minCol: 34, maxCol: 45, minRow: 2, maxRow: 8 },
  QUANT: { minCol: 2, maxCol: 14, minRow: 10, maxRow: 16 },
  DATACENTER: { minCol: 2, maxCol: 14, minRow: 18, maxRow: 23 },
  SECURITY: { minCol: 34, maxCol: 45, minRow: 18, maxRow: 23 },
  QA: { minCol: 10, maxCol: 16, minRow: 25, maxRow: 30 },
  OPS: { minCol: 18, maxCol: 29, minRow: 11, maxRow: 17 },
  TRAINING: { minCol: 18, maxCol: 29, minRow: 19, maxRow: 23 },
};
/** Fixed department order — an ambient staffer's reserved id is derived from this index. */
const DEPARTMENTS = Object.keys(DEPARTMENT_BOUNDS);

/**
 * Orchestration hub. The owner/BALL is seated at the command desk here rather than a random worker
 * desk, and returns here after escorting each dispatch. Falls back to a normal seat if the hub has
 * no seat.
 */
const HUB_BOUNDS: SeatBounds = { minCol: 18, maxCol: 29, minRow: 2, maxRow: 9 };

/** Map a dispatched agent type/name to its office department (null = no mapping). */
export function departmentForType(type: string | undefined | null): string | null {
  const teamZone = getTeamSeatZone(type);
  if (teamZone && teamZone !== 'HUB') return teamZone;
  if (!type) return null;
  const t = type.toLowerCase();
  if (
    t.includes('security') ||
    t.includes('fraud') ||
    t.includes('risk') ||
    t.includes('pci') ||
    t.includes('key') ||
    t.includes('hsm')
  )
    return 'SECURITY';
  if (
    t.includes('test') ||
    t.includes('e2e') ||
    t.includes('verifier') ||
    t.includes('cert') ||
    t.includes('uat')
  )
    return 'TRAINING';
  if (
    t.includes('noc') ||
    t.includes('monitor') ||
    t.includes('observ') ||
    t.includes('incident') ||
    t.includes('debug') ||
    t.includes('performance')
  )
    return 'QA';
  if (
    t.includes('settlement') ||
    t.includes('settle') ||
    t.includes('recon') ||
    t.includes('batch') ||
    t.includes('clearing') ||
    t.includes('dispute') ||
    t.includes('chargeback')
  )
    return 'OPS';
  if (
    t.includes('terminal') ||
    t.includes('edc') ||
    t.includes('device') ||
    t.includes('pax') ||
    t.includes('emv') ||
    t.includes('parameter') ||
    t.includes('hardware')
  )
    return 'ENGINEERING';
  if (
    t.includes('merchant') ||
    t.includes('mid') ||
    t.includes('tid') ||
    t.includes('onboard') ||
    t.includes('config') ||
    t.includes('support')
  )
    return 'MARKET';
  if (
    t.includes('transaction') ||
    t.includes('switch') ||
    t.includes('iso8583') ||
    t.includes('routing') ||
    t.includes('authoriz') ||
    t.includes('auth') ||
    t.includes('reversal') ||
    t.includes('timeout')
  )
    return 'QUANT';
  if (
    t.includes('doc') ||
    t.includes('report') ||
    t.includes('log') ||
    t.includes('knowledge') ||
    t.includes('database') ||
    t.includes('data') ||
    t.includes('mortem')
  )
    return 'DATACENTER';
  if (t.includes('training') || t.includes('playbook')) return 'TRAINING';
  if (
    t.endsWith('-impl') ||
    t.includes('scaffold') ||
    t.includes('network') ||
    t.includes('architecture-impl') ||
    t.includes('wiring') ||
    t.includes('ui-impl')
  )
    return 'ENGINEERING';
  if (
    t.includes('review') ||
    t.includes('audit') ||
    t.includes('scrutin') ||
    t.includes('coroutines') ||
    t.includes('patterns') ||
    t.includes('room') ||
    t.includes('adr') ||
    t.includes('click') ||
    t.includes('context') ||
    t.includes('production') ||
    t.includes('clean')
  )
    return 'SECURITY';
  return null;
}

function boundsForSeatZone(zone: TeamSeatZone): SeatBounds {
  return zone === 'HUB' ? HUB_BOUNDS : DEPARTMENT_BOUNDS[zone];
}

export class OfficeState {
  layout: OfficeLayout;
  tileMap: TileTypeVal[][];
  seats: Map<string, Seat>;
  blockedTiles: Set<string>;
  furniture: FurnitureInstance[];
  walkableTiles: Array<{ col: number; row: number }>;
  characters: Map<number, Character> = new Map();
  /** Accumulated time for furniture animation frame cycling */
  furnitureAnimTimer = 0;
  selectedAgentId: number | null = null;
  cameraFollowId: number | null = null;
  hoveredAgentId: number | null = null;
  hoveredTile: { col: number; row: number } | null = null;
  /** Maps "parentId:toolId" → sub-agent character ID (negative) */
  subagentIdMap: Map<string, number> = new Map();
  /** Reverse lookup: sub-agent character ID → parent info */
  subagentMeta: Map<number, { parentAgentId: number; parentToolId: string }> = new Map();
  private nextSubagentId = -1;

  constructor(layout?: OfficeLayout) {
    this.layout = layout || createDefaultLayout();
    this.tileMap = layoutToTileMap(this.layout);
    this.seats = layoutToSeats(this.layout.furniture);
    this.blockedTiles = getBlockedTiles(this.layout.furniture);
    this.furniture = layoutToFurnitureInstances(this.layout.furniture);
    this.walkableTiles = getWalkableTiles(this.tileMap, this.blockedTiles);
  }

  /** Rebuild all derived state from a new layout. Reassigns existing characters.
   *  @param shift Optional pixel shift to apply when grid expands left/up */
  rebuildFromLayout(layout: OfficeLayout, shift?: { col: number; row: number }): void {
    this.layout = layout;
    this.tileMap = layoutToTileMap(layout);
    this.seats = layoutToSeats(layout.furniture);
    this.blockedTiles = getBlockedTiles(layout.furniture);
    this.rebuildFurnitureInstances();
    this.walkableTiles = getWalkableTiles(this.tileMap, this.blockedTiles);

    // Shift character positions when grid expands left/up
    if (shift && (shift.col !== 0 || shift.row !== 0)) {
      for (const ch of this.characters.values()) {
        ch.tileCol += shift.col;
        ch.tileRow += shift.row;
        ch.x += shift.col * TILE_SIZE;
        ch.y += shift.row * TILE_SIZE;
        // Clear path since tile coords changed
        ch.path = [];
        ch.moveProgress = 0;
      }
    }

    // Reassign characters to new seats, preserving existing assignments when possible
    for (const seat of this.seats.values()) {
      seat.assigned = false;
    }

    // First pass: try to keep characters at their existing seats
    for (const ch of this.characters.values()) {
      if (ch.seatId && this.seats.has(ch.seatId)) {
        const seat = this.seats.get(ch.seatId)!;
        if (!seat.assigned) {
          seat.assigned = true;
          // Snap character to seat position
          ch.tileCol = seat.seatCol;
          ch.tileRow = seat.seatRow;
          const cx = seat.seatCol * TILE_SIZE + TILE_SIZE / 2;
          const cy = seat.seatRow * TILE_SIZE + TILE_SIZE / 2;
          ch.x = cx;
          ch.y = cy;
          ch.dir = seat.facingDir;
          continue;
        }
      }
      ch.seatId = null; // will be reassigned below
    }

    // Second pass: assign remaining characters to free seats
    for (const ch of this.characters.values()) {
      if (ch.seatId) continue;
      const seatId = this.findFreeSeat();
      if (seatId) {
        this.seats.get(seatId)!.assigned = true;
        ch.seatId = seatId;
        const seat = this.seats.get(seatId)!;
        ch.tileCol = seat.seatCol;
        ch.tileRow = seat.seatRow;
        ch.x = seat.seatCol * TILE_SIZE + TILE_SIZE / 2;
        ch.y = seat.seatRow * TILE_SIZE + TILE_SIZE / 2;
        ch.dir = seat.facingDir;
      }
    }

    // Relocate any characters that ended up outside bounds or on non-walkable tiles
    for (const ch of this.characters.values()) {
      if (ch.seatId) continue; // seated characters are fine
      if (
        ch.tileCol < 0 ||
        ch.tileCol >= layout.cols ||
        ch.tileRow < 0 ||
        ch.tileRow >= layout.rows
      ) {
        this.relocateCharacterToWalkable(ch);
      }
    }
  }

  /** Move a character to a random walkable tile */
  private relocateCharacterToWalkable(ch: Character): void {
    if (this.walkableTiles.length === 0) return;
    const spawn = this.walkableTiles[Math.floor(Math.random() * this.walkableTiles.length)];
    ch.tileCol = spawn.col;
    ch.tileRow = spawn.row;
    ch.x = spawn.col * TILE_SIZE + TILE_SIZE / 2;
    ch.y = spawn.row * TILE_SIZE + TILE_SIZE / 2;
    ch.path = [];
    ch.moveProgress = 0;
  }

  getLayout(): OfficeLayout {
    return this.layout;
  }

  /** Get the blocked-tile key for a character's own seat, or null */
  private ownSeatKey(ch: Character): string | null {
    if (!ch.seatId) return null;
    const seat = this.seats.get(ch.seatId);
    if (!seat) return null;
    return `${seat.seatCol},${seat.seatRow}`;
  }

  /** Temporarily unblock a character's own seat, run fn, then re-block */
  private withOwnSeatUnblocked<T>(ch: Character, fn: () => T): T {
    const key = this.ownSeatKey(ch);
    if (key) this.blockedTiles.delete(key);
    const result = fn();
    if (key) this.blockedTiles.add(key);
    return result;
  }

  private findFreeSeat(bounds?: SeatBounds): string | null {
    // Build set of tiles occupied by electronics (PCs, monitors, etc.)
    const electronicsTiles = new Set<string>();
    for (const item of this.layout.furniture) {
      const entry = getCatalogEntry(item.type);
      if (!entry || entry.category !== 'electronics') continue;
      for (let dr = 0; dr < entry.footprintH; dr++) {
        for (let dc = 0; dc < entry.footprintW; dc++) {
          electronicsTiles.add(`${item.col + dc},${item.row + dr}`);
        }
      }
    }

    // Collect free seats, split into those facing electronics and the rest
    const pcSeats: string[] = [];
    const otherSeats: string[] = [];
    for (const [uid, seat] of this.seats) {
      if (seat.assigned) continue;
      // EDC HQ: when seating by department, only consider seats inside its room.
      if (
        bounds &&
        (seat.seatCol < bounds.minCol ||
          seat.seatCol > bounds.maxCol ||
          seat.seatRow < bounds.minRow ||
          seat.seatRow > bounds.maxRow)
      )
        continue;

      // Check if this seat faces electronics (same logic as auto-state detection)
      let facesPC = false;
      const dCol =
        seat.facingDir === Direction.RIGHT ? 1 : seat.facingDir === Direction.LEFT ? -1 : 0;
      const dRow = seat.facingDir === Direction.DOWN ? 1 : seat.facingDir === Direction.UP ? -1 : 0;
      for (let d = 1; d <= AUTO_ON_FACING_DEPTH && !facesPC; d++) {
        const tileCol = seat.seatCol + dCol * d;
        const tileRow = seat.seatRow + dRow * d;
        if (electronicsTiles.has(`${tileCol},${tileRow}`)) {
          facesPC = true;
          break;
        }
        if (dCol !== 0) {
          if (
            electronicsTiles.has(`${tileCol},${tileRow - 1}`) ||
            electronicsTiles.has(`${tileCol},${tileRow + 1}`)
          ) {
            facesPC = true;
            break;
          }
        } else {
          if (
            electronicsTiles.has(`${tileCol - 1},${tileRow}`) ||
            electronicsTiles.has(`${tileCol + 1},${tileRow}`)
          ) {
            facesPC = true;
            break;
          }
        }
      }
      (facesPC ? pcSeats : otherSeats).push(uid);
    }

    // Pick randomly: prefer PC seats, then any seat
    if (pcSeats.length > 0) return pcSeats[Math.floor(Math.random() * pcSeats.length)];
    if (otherSeats.length > 0) return otherSeats[Math.floor(Math.random() * otherSeats.length)];
    return null;
  }

  private isCharacterSeatedWithin(ch: Character, bounds: SeatBounds): boolean {
    if (!ch.seatId) return false;
    const seat = this.seats.get(ch.seatId);
    if (!seat) return false;
    return (
      seat.seatCol >= bounds.minCol &&
      seat.seatCol <= bounds.maxCol &&
      seat.seatRow >= bounds.minRow &&
      seat.seatRow <= bounds.maxRow
    );
  }

  private findSeatForTeamAgent(agentName?: string, isTeamLead?: boolean): string | null {
    const zone = getTeamSeatZone(agentName, isTeamLead);
    if (!zone) return null;
    const bounds = boundsForSeatZone(zone);
    let seatId = this.findFreeSeat(bounds);
    if (!seatId && zone !== 'HUB') {
      seatId = this.evictAmbientStaffIn(zone);
    }
    return seatId;
  }

  private moveCharacterToSeat(ch: Character, seatId: string): void {
    const seat = this.seats.get(seatId);
    if (!seat || seat.assigned) return;
    if (ch.seatId) {
      const oldSeat = this.seats.get(ch.seatId);
      if (oldSeat) oldSeat.assigned = false;
    }
    seat.assigned = true;
    ch.seatId = seatId;
    ch.tileCol = seat.seatCol;
    ch.tileRow = seat.seatRow;
    ch.x = seat.seatCol * TILE_SIZE + TILE_SIZE / 2;
    ch.y = seat.seatRow * TILE_SIZE + TILE_SIZE / 2;
    ch.dir = seat.facingDir;
    ch.path = [];
    ch.moveProgress = 0;
  }

  /**
   * Pick a diverse palette for a new agent based on currently active agents.
   * First 6 agents each get a unique skin (random order). Beyond 6, skins
   * repeat in balanced rounds with a random hue shift (≥45°).
   */
  private pickDiversePalette(): { palette: number; hueShift: number } {
    // Count how many non-sub-agents use each base palette (0-5)
    const paletteCount = getLoadedCharacterCount();
    const counts = new Array(paletteCount).fill(0) as number[];
    for (const ch of this.characters.values()) {
      if (ch.isSubagent) continue;
      if (ch.palette < paletteCount) counts[ch.palette]++;
    }
    // EDC HQ: reserve palette 0 (black-white robot) for the owner/BALL only;
    // every other agent draws from the white robots (palettes 1..N).
    let minCount = Infinity;
    for (let i = 1; i < paletteCount; i++) if (counts[i] < minCount) minCount = counts[i];
    const available: number[] = [];
    for (let i = 1; i < paletteCount; i++) if (counts[i] === minCount) available.push(i);
    if (available.length === 0) available.push(1);
    const palette = available[Math.floor(Math.random() * available.length)];
    // First round (minCount === 0): no hue shift. Subsequent rounds: random ≥45°.
    let hueShift = 0;
    if (minCount > 0) {
      hueShift = HUE_SHIFT_MIN_DEG + Math.floor(Math.random() * HUE_SHIFT_RANGE_DEG);
    }
    return { palette, hueShift };
  }

  addAgent(
    id: number,
    preferredPalette?: number,
    preferredHueShift?: number,
    preferredSeatId?: string,
    skipSpawnEffect?: boolean,
    folderName?: string,
  ): void {
    if (this.characters.has(id)) return;

    // EDC HQ: when the real orchestrator session starts, take over the ambient BALL that was
    // already standing at the HUB (keeping its seat/position) instead of spawning a duplicate.
    if (folderName === 'agents' && this.promoteAmbientOwner(id)) return;

    // EDC HQ: owner/BALL = the black robot (palette 0) at the HUB command desk. This identity
    // is INTRINSIC, so it overrides any restored palette/seat — a session first seen by older code
    // (which gave the owner a random white palette/seat) would otherwise keep it after restore and
    // BALL would never stand out. folderName is the LAST '-'-split segment of the project-hash dir,
    // so `.../Agent/pixel-agents` resolves to "agents", not "Agent".
    const isOwner = folderName === 'agents';

    let palette: number;
    let hueShift: number;
    if (isOwner) {
      palette = 0;
      hueShift = 0;
    } else if (preferredPalette !== undefined) {
      palette = preferredPalette;
      hueShift = preferredHueShift ?? 0;
    } else {
      const pick = this.pickDiversePalette();
      palette = pick.palette;
      hueShift = pick.hueShift;
    }

    // Seat: the owner prefers the HUB command desk; everyone else prefers their restored seat,
    // then any free seat.
    let seatId: string | null = null;
    if (isOwner) {
      seatId = this.findFreeSeat(HUB_BOUNDS);
    }
    if (!seatId && preferredSeatId && this.seats.has(preferredSeatId)) {
      const seat = this.seats.get(preferredSeatId)!;
      if (!seat.assigned) {
        seatId = preferredSeatId;
      }
    }
    if (!seatId) {
      seatId = this.findFreeSeat();
    }

    let ch: Character;
    if (seatId) {
      const seat = this.seats.get(seatId)!;
      seat.assigned = true;
      ch = createCharacter(id, palette, seatId, seat, hueShift);
    } else {
      // No seats — spawn at random walkable tile
      const spawn =
        this.walkableTiles.length > 0
          ? this.walkableTiles[Math.floor(Math.random() * this.walkableTiles.length)]
          : { col: 1, row: 1 };
      ch = createCharacter(id, palette, null, null, hueShift);
      ch.x = spawn.col * TILE_SIZE + TILE_SIZE / 2;
      ch.y = spawn.row * TILE_SIZE + TILE_SIZE / 2;
      ch.tileCol = spawn.col;
      ch.tileRow = spawn.row;
    }

    if (folderName) {
      ch.folderName = folderName;
    }
    if (isOwner) ch.isOwner = true;
    if (!skipSpawnEffect) {
      ch.matrixEffect = 'spawn';
      ch.matrixEffectTimer = 0;
      ch.matrixEffectSeeds = matrixEffectSeeds();
    }
    this.characters.set(id, ch);
  }

  /**
   * EDC HQ: place the AMBIENT owner/BALL at the HUB command desk so the office is never empty
   * on open — BALL stands by before any terminal exists. No-op if an owner (real or ambient) is
   * already present. The ambient BALL is later promoted in place when the real session starts.
   */
  spawnAmbientOwner(): void {
    for (const ch of this.characters.values()) {
      if (ch.isOwner) return;
    }
    // folderName 'agents' drives the owner identity (palette 0 + HUB seat) inside addAgent.
    this.addAgent(OWNER_AMBIENT_ID, undefined, undefined, undefined, false, 'agents');
    const ch = this.characters.get(OWNER_AMBIENT_ID);
    if (ch) ch.isAmbient = true;
  }

  /** EDC HQ: the ambient owner/BALL's reserved id if it's currently standing by, else null. */
  getAmbientOwnerId(): number | null {
    const ch = this.characters.get(OWNER_AMBIENT_ID);
    return ch && ch.isAmbient ? OWNER_AMBIENT_ID : null;
  }

  /**
   * EDC HQ: re-key the ambient owner/BALL to the real agent id, preserving its seat, position,
   * and any in-flight escort/animation. Returns false when there's no ambient BALL to promote.
   */
  private promoteAmbientOwner(realId: number): boolean {
    const ambient = this.characters.get(OWNER_AMBIENT_ID);
    if (!ambient || !ambient.isAmbient) return false;
    this.characters.delete(OWNER_AMBIENT_ID);
    ambient.id = realId;
    ambient.isAmbient = false;
    this.characters.set(realId, ambient);
    if (this.selectedAgentId === OWNER_AMBIENT_ID) this.selectedAgentId = realId;
    if (this.cameraFollowId === OWNER_AMBIENT_ID) this.cameraFollowId = realId;
    if (this.hoveredAgentId === OWNER_AMBIENT_ID) this.hoveredAgentId = realId;
    return true;
  }

  /** EDC HQ: ids of all standing-by ambient characters (owner/BALL + department staff). */
  getAmbientIds(): number[] {
    const ids: number[] = [];
    for (const [id, ch] of this.characters) if (ch.isAmbient) ids.push(id);
    return ids;
  }

  /**
   * EDC HQ: keep every department looking staffed. For each room with a free desk and nobody
   * seated in it, stand one ambient staffer there. No-op for rooms already occupied (by staff,
   * a dispatched sub-agent, or any seated agent) or with no free seat. Safe to call repeatedly —
   * run it on boot and whenever a dispatched worker leaves so the room re-staffs itself.
   */
  restaffDepartments(): void {
    for (const dept of DEPARTMENTS) {
      if (this.isDepartmentStaffed(dept)) continue;
      const seatId = this.findFreeSeat(DEPARTMENT_BOUNDS[dept]);
      if (seatId) this.spawnAmbientStaff(dept, seatId);
    }
  }

  /** EDC HQ: stand one ambient staffer at a free desk in a department. */
  private spawnAmbientStaff(dept: string, seatId: string): void {
    const id = AMBIENT_STAFF_ID_BASE - DEPARTMENTS.indexOf(dept);
    if (this.characters.has(id)) return;
    const seat = this.seats.get(seatId);
    if (!seat || seat.assigned) return;
    seat.assigned = true;
    const { palette, hueShift } = this.pickDiversePalette();
    const ch = createCharacter(id, palette, seatId, seat, hueShift);
    ch.isAmbient = true;
    ch.department = dept;
    ch.matrixEffect = 'spawn';
    ch.matrixEffectTimer = 0;
    ch.matrixEffectSeeds = matrixEffectSeeds();
    this.characters.set(id, ch);
  }

  /** True if any non-despawning character is seated within the department's room. */
  private isDepartmentStaffed(dept: string): boolean {
    const b = DEPARTMENT_BOUNDS[dept];
    for (const ch of this.characters.values()) {
      if (ch.matrixEffect === 'despawn' || !ch.seatId) continue;
      const seat = this.seats.get(ch.seatId);
      if (!seat) continue;
      if (
        seat.seatCol >= b.minCol &&
        seat.seatCol <= b.maxCol &&
        seat.seatRow >= b.minRow &&
        seat.seatRow <= b.maxRow
      )
        return true;
    }
    return false;
  }

  /**
   * EDC HQ: reclaim a standing-by staffer's desk in a department for a real dispatched worker.
   * Removes the ambient staffer immediately (no lingering despawn body on the seat the sub-agent
   * is about to take) and returns the now-free seat id, or null if the room has no ambient staffer.
   */
  private evictAmbientStaffIn(dept: string): string | null {
    for (const [id, ch] of this.characters) {
      if (!ch.isAmbient || ch.department !== dept) continue;
      const seatId = ch.seatId;
      this.removeAmbientStaffInstant(id);
      return seatId;
    }
    return null;
  }

  /** Hard-remove an ambient staffer (no despawn animation) and free its seat + any selection. */
  private removeAmbientStaffInstant(id: number): void {
    const ch = this.characters.get(id);
    if (!ch) return;
    if (ch.seatId) {
      const seat = this.seats.get(ch.seatId);
      if (seat) seat.assigned = false;
    }
    if (this.selectedAgentId === id) this.selectedAgentId = null;
    if (this.cameraFollowId === id) this.cameraFollowId = null;
    if (this.hoveredAgentId === id) this.hoveredAgentId = null;
    this.characters.delete(id);
  }

  removeAgent(id: number): void {
    const ch = this.characters.get(id);
    if (!ch) return;
    if (ch.matrixEffect === 'despawn') return; // already despawning
    // Free seat and clear selection immediately
    if (ch.seatId) {
      const seat = this.seats.get(ch.seatId);
      if (seat) seat.assigned = false;
    }
    if (this.selectedAgentId === id) this.selectedAgentId = null;
    if (this.cameraFollowId === id) this.cameraFollowId = null;
    // Start despawn animation instead of immediate delete
    ch.matrixEffect = 'despawn';
    ch.matrixEffectTimer = 0;
    ch.matrixEffectSeeds = matrixEffectSeeds();
    ch.bubbleType = null;
  }

  /** Find seat uid at a given tile position, or null */
  getSeatAtTile(col: number, row: number): string | null {
    for (const [uid, seat] of this.seats) {
      if (seat.seatCol === col && seat.seatRow === row) return uid;
    }
    return null;
  }

  /** Reassign an agent from their current seat to a new seat */
  reassignSeat(agentId: number, seatId: string): void {
    const ch = this.characters.get(agentId);
    if (!ch) return;
    // Unassign old seat
    if (ch.seatId) {
      const old = this.seats.get(ch.seatId);
      if (old) old.assigned = false;
    }
    // Assign new seat
    const seat = this.seats.get(seatId);
    if (!seat || seat.assigned) return;
    seat.assigned = true;
    ch.seatId = seatId;
    // Pathfind to new seat (unblock own seat tile for this query)
    const path = this.withOwnSeatUnblocked(ch, () =>
      findPath(ch.tileCol, ch.tileRow, seat.seatCol, seat.seatRow, this.tileMap, this.blockedTiles),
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
      if (!ch.isActive) {
        ch.seatTimer = INACTIVE_SEAT_TIMER_MIN_SEC + Math.random() * INACTIVE_SEAT_TIMER_RANGE_SEC;
      }
    }
  }

  /** Send an agent back to their currently assigned seat */
  sendToSeat(agentId: number): void {
    const ch = this.characters.get(agentId);
    if (!ch || !ch.seatId) return;
    const seat = this.seats.get(ch.seatId);
    if (!seat) return;
    const path = this.withOwnSeatUnblocked(ch, () =>
      findPath(ch.tileCol, ch.tileRow, seat.seatCol, seat.seatRow, this.tileMap, this.blockedTiles),
    );
    if (path.length > 0) {
      ch.path = path;
      ch.moveProgress = 0;
      ch.state = CharacterState.WALK;
      ch.frame = 0;
      ch.frameTimer = 0;
    } else {
      // Already at seat — sit down
      ch.state = CharacterState.TYPE;
      ch.dir = seat.facingDir;
      ch.frame = 0;
      ch.frameTimer = 0;
      if (!ch.isActive) {
        ch.seatTimer = INACTIVE_SEAT_TIMER_MIN_SEC + Math.random() * INACTIVE_SEAT_TIMER_RANGE_SEC;
      }
    }
  }

  /** Walk an agent to an arbitrary walkable tile (right-click command) */
  walkToTile(agentId: number, col: number, row: number): boolean {
    const ch = this.characters.get(agentId);
    if (!ch || ch.isSubagent) return false;
    if (!isWalkable(col, row, this.tileMap, this.blockedTiles)) {
      // Also allow walking to own seat tile (blocked for others but not self)
      const key = this.ownSeatKey(ch);
      if (!key || key !== `${col},${row}`) return false;
    }
    const path = this.withOwnSeatUnblocked(ch, () =>
      findPath(ch.tileCol, ch.tileRow, col, row, this.tileMap, this.blockedTiles),
    );
    if (path.length === 0) return false;
    ch.path = path;
    ch.moveProgress = 0;
    ch.state = CharacterState.WALK;
    ch.frame = 0;
    ch.frameTimer = 0;
    return true;
  }

  /** Create a sub-agent character with the parent's palette. Returns the sub-agent ID.
   *  EDC HQ: if `subagentType` maps to a department, the sub-agent is given a free
   *  seat in that room — it spawns next to its parent (the dispatcher) and then walks
   *  to its own department to work. */
  addSubagent(
    parentAgentId: number,
    parentToolId: string,
    subagentType?: string,
    taskSummary?: string,
  ): number {
    const key = `${parentAgentId}:${parentToolId}`;
    if (this.subagentIdMap.has(key)) return this.subagentIdMap.get(key)!;

    const id = this.nextSubagentId--;
    const parentCh = this.characters.get(parentAgentId);
    // EDC HQ: sub-agents are always WHITE robots (don't inherit BALL's black palette 0).
    const palette =
      parentCh && parentCh.palette !== 0 ? parentCh.palette : this.pickDiversePalette().palette;
    const hueShift = parentCh && parentCh.palette !== 0 ? parentCh.hueShift : 0;

    // Find the closest walkable tile to the parent, avoiding tiles occupied by other characters
    const parentCol = parentCh ? parentCh.tileCol : 0;
    const parentRow = parentCh ? parentCh.tileRow : 0;
    const dist = (c: number, r: number) => Math.abs(c - parentCol) + Math.abs(r - parentRow);

    // Build set of tiles occupied by existing characters
    const occupiedTiles = new Set<string>();
    for (const [, other] of this.characters) {
      occupiedTiles.add(`${other.tileCol},${other.tileRow}`);
    }

    let spawn = { col: parentCol, row: parentRow };
    if (this.walkableTiles.length > 0) {
      let closest = this.walkableTiles[0];
      let closestDist = Infinity;
      for (const tile of this.walkableTiles) {
        if (occupiedTiles.has(`${tile.col},${tile.row}`)) continue;
        const d = dist(tile.col, tile.row);
        if (d < closestDist) {
          closest = tile;
          closestDist = d;
        }
      }
      spawn = closest;
    }

    const ch = createCharacter(id, palette, null, null, hueShift);
    ch.x = spawn.col * TILE_SIZE + TILE_SIZE / 2;
    ch.y = spawn.row * TILE_SIZE + TILE_SIZE / 2;
    ch.tileCol = spawn.col;
    ch.tileRow = spawn.row;
    // Face the same direction as the parent agent
    if (parentCh) ch.dir = parentCh.dir;
    ch.isSubagent = true;
    ch.parentAgentId = parentAgentId;
    ch.matrixEffect = 'spawn';
    ch.matrixEffectTimer = 0;
    ch.matrixEffectSeeds = matrixEffectSeeds();

    // EDC HQ: seat the sub-agent in the department that matches its type, so it
    // walks from the dispatcher to its own room. IDLE state lets the FSM pathfind there
    // (once the spawn effect finishes). Falls back to standing near the parent if the
    // department is unknown or full.
    const dept = departmentForType(subagentType);
    if (dept) {
      let seatId = this.findFreeSeat(DEPARTMENT_BOUNDS[dept]);
      // Room full of real workers? Reclaim a standing-by staffer's desk for the dispatched task.
      if (!seatId) seatId = this.evictAmbientStaffIn(dept);
      if (seatId) {
        const seat = this.seats.get(seatId);
        if (seat) {
          seat.assigned = true;
          ch.seatId = seatId;
          ch.state = CharacterState.IDLE;
        }
      }
    }

    // EDC HQ: have BALL escort this new agent — walk from the HUB command desk to
    // the agent's department desk, hand off, then return. BALL may be the real owner
    // session or the ambient owner; either way, task dispatch should visibly come from HQ.
    const ownerId = this.findOwnerId();
    if (ownerId !== null && ch.seatId) {
      const seat = this.seats.get(ch.seatId);
      if (seat) {
        const dropOff = this.nearestWalkableTo(seat.seatCol, seat.seatRow);
        if (dropOff)
          this.enqueueEscort(
            ownerId,
            dropOff.col,
            dropOff.row,
            seat.seatCol,
            seat.seatRow,
            taskSummary || (subagentType ? `Dispatch ${subagentType}` : undefined),
          );
      }
    }

    this.characters.set(id, ch);

    this.subagentIdMap.set(key, id);
    this.subagentMeta.set(id, { parentAgentId, parentToolId });
    return id;
  }

  /**
   * EDC HQ: a new top-level prompt starts with BALL reviewing the request, then walking to the
   * target agent's desk to assign/confirm the work. This makes terminal activity visible even
   * before the first tool call appears in JSONL.
   */
  enqueueOwnerBriefing(targetAgentId: number, summary?: string): void {
    const ownerId = this.findOwnerId();
    if (ownerId === null) return;
    const owner = this.characters.get(ownerId);
    const target = this.characters.get(targetAgentId);
    if (!owner || !target || target.isAmbient) return;

    const label = summary || OWNER_BRIEFING_DEFAULT_LABEL;
    if (ownerId === targetAgentId) {
      owner.briefingLabel = label;
      return;
    }

    const targetSeat = target.seatId ? this.seats.get(target.seatId) : null;
    const faceCol = targetSeat?.seatCol ?? target.tileCol;
    const faceRow = targetSeat?.seatRow ?? target.tileRow;
    const dropOff =
      this.nearestWalkableTo(faceCol, faceRow) ??
      this.nearestWalkableTo(target.tileCol, target.tileRow);
    if (!dropOff) return;

    this.enqueueEscort(ownerId, dropOff.col, dropOff.row, faceCol, faceRow, label);
  }

  /**
   * EDC HQ: queue an escort destination for the owner/BALL. The FSM (`updateEscort`) walks
   * BALL there, pauses, then returns to the HUB. De-duplicates against the in-progress and
   * queued targets, and caps the queue so a large Workflow fan-out can't enqueue minutes of walking.
   */
  private enqueueEscort(
    parentId: number,
    col: number,
    row: number,
    faceCol: number,
    faceRow: number,
    summary?: string,
  ): void {
    const parent = this.characters.get(parentId);
    if (!parent || !parent.isOwner) return;
    if (parent.escort && parent.escort.targetCol === col && parent.escort.targetRow === row) return;
    parent.escortQueue = parent.escortQueue ?? [];
    if (parent.escortQueue.some((d) => d.col === col && d.row === row)) return;
    if (parent.escortQueue.length >= ESCORT_QUEUE_MAX) return;
    parent.escortQueue.push({ col, row, faceCol, faceRow, summary });
  }

  /** Find the current BALL owner, real session first and ambient fallback second. */
  private findOwnerId(): number | null {
    let ambientId: number | null = null;
    for (const [id, ch] of this.characters) {
      if (!ch.isOwner) continue;
      if (!ch.isAmbient) return id;
      ambientId = id;
    }
    return ambientId;
  }

  /**
   * EDC HQ: ring-search outward for the nearest walkable tile to a (typically blocked) seat
   * tile — the escort drop-off spot beside the dispatched agent. Returns null if none within range.
   */
  private nearestWalkableTo(col: number, row: number): { col: number; row: number } | null {
    for (let radius = 1; radius <= ESCORT_DROPOFF_SEARCH_RADIUS; radius++) {
      for (let dr = -radius; dr <= radius; dr++) {
        for (let dc = -radius; dc <= radius; dc++) {
          if (Math.abs(dc) !== radius && Math.abs(dr) !== radius) continue; // ring perimeter only
          const c = col + dc;
          const r = row + dr;
          if (isWalkable(c, r, this.tileMap, this.blockedTiles)) return { col: c, row: r };
        }
      }
    }
    return null;
  }

  /** Remove a specific sub-agent character and free its seat */
  removeSubagent(parentAgentId: number, parentToolId: string): void {
    const key = `${parentAgentId}:${parentToolId}`;
    const id = this.subagentIdMap.get(key);
    if (id === undefined) return;

    const ch = this.characters.get(id);
    if (ch) {
      if (ch.matrixEffect === 'despawn') {
        // Already despawning — just clean up maps
        this.subagentIdMap.delete(key);
        this.subagentMeta.delete(id);
        return;
      }
      if (ch.seatId) {
        const seat = this.seats.get(ch.seatId);
        if (seat) seat.assigned = false;
      }
      // Start despawn animation — keep character in map for rendering
      ch.matrixEffect = 'despawn';
      ch.matrixEffectTimer = 0;
      ch.matrixEffectSeeds = matrixEffectSeeds();
      ch.bubbleType = null;
    }
    // Clean up tracking maps immediately so keys don't collide
    this.subagentIdMap.delete(key);
    this.subagentMeta.delete(id);
    if (this.selectedAgentId === id) this.selectedAgentId = null;
    if (this.cameraFollowId === id) this.cameraFollowId = null;
    // A freed department desk re-staffs itself with a standing-by worker.
    this.restaffDepartments();
  }

  /** Remove all sub-agents belonging to a parent agent */
  removeAllSubagents(parentAgentId: number): void {
    const toRemove: string[] = [];
    for (const [key, id] of this.subagentIdMap) {
      const meta = this.subagentMeta.get(id);
      if (meta && meta.parentAgentId === parentAgentId) {
        const ch = this.characters.get(id);
        if (ch) {
          if (ch.matrixEffect === 'despawn') {
            // Already despawning — just clean up maps
            this.subagentMeta.delete(id);
            toRemove.push(key);
            continue;
          }
          if (ch.seatId) {
            const seat = this.seats.get(ch.seatId);
            if (seat) seat.assigned = false;
          }
          // Start despawn animation
          ch.matrixEffect = 'despawn';
          ch.matrixEffectTimer = 0;
          ch.matrixEffectSeeds = matrixEffectSeeds();
          ch.bubbleType = null;
        }
        this.subagentMeta.delete(id);
        if (this.selectedAgentId === id) this.selectedAgentId = null;
        if (this.cameraFollowId === id) this.cameraFollowId = null;
        toRemove.push(key);
      }
    }
    for (const key of toRemove) {
      this.subagentIdMap.delete(key);
    }
    // Freed department desks re-staff themselves with standing-by workers.
    this.restaffDepartments();
  }

  /** Look up the sub-agent character ID for a given parent+toolId, or null */
  getSubagentId(parentAgentId: number, parentToolId: string): number | null {
    return this.subagentIdMap.get(`${parentAgentId}:${parentToolId}`) ?? null;
  }

  setAgentActive(id: number, active: boolean): void {
    const ch = this.characters.get(id);
    if (ch) {
      ch.isActive = active;
      if (!active) {
        // Sentinel -1: signals turn just ended, skip next seat rest timer.
        // Prevents the WALK handler from setting a 2-4 min rest on arrival.
        ch.seatTimer = -1;
        // EDC HQ: don't interrupt an in-progress escort errand — it runs to completion.
        if (!ch.escort) {
          ch.path = [];
          ch.moveProgress = 0;
        }
      }
      this.rebuildFurnitureInstances();
    }
  }

  /** Rebuild furniture instances with auto-state applied (active agents turn electronics ON) */
  private rebuildFurnitureInstances(): void {
    // Collect tiles where active agents face desks
    const autoOnTiles = new Set<string>();
    for (const ch of this.characters.values()) {
      if (!ch.isActive || !ch.seatId) continue;
      const seat = this.seats.get(ch.seatId);
      if (!seat) continue;
      // Find the desk tile(s) the agent faces from their seat
      const dCol =
        seat.facingDir === Direction.RIGHT ? 1 : seat.facingDir === Direction.LEFT ? -1 : 0;
      const dRow = seat.facingDir === Direction.DOWN ? 1 : seat.facingDir === Direction.UP ? -1 : 0;
      // Check tiles in the facing direction (desk could be 1-3 tiles deep)
      for (let d = 1; d <= AUTO_ON_FACING_DEPTH; d++) {
        const tileCol = seat.seatCol + dCol * d;
        const tileRow = seat.seatRow + dRow * d;
        autoOnTiles.add(`${tileCol},${tileRow}`);
      }
      // Also check tiles to the sides of the facing direction (desks can be wide)
      for (let d = 1; d <= AUTO_ON_SIDE_DEPTH; d++) {
        const baseCol = seat.seatCol + dCol * d;
        const baseRow = seat.seatRow + dRow * d;
        if (dCol !== 0) {
          // Facing left/right: check tiles above and below
          autoOnTiles.add(`${baseCol},${baseRow - 1}`);
          autoOnTiles.add(`${baseCol},${baseRow + 1}`);
        } else {
          // Facing up/down: check tiles left and right
          autoOnTiles.add(`${baseCol - 1},${baseRow}`);
          autoOnTiles.add(`${baseCol + 1},${baseRow}`);
        }
      }
    }

    if (autoOnTiles.size === 0) {
      this.furniture = layoutToFurnitureInstances(this.layout.furniture);
      return;
    }

    // Build modified furniture list with auto-state and animation applied
    const animFrame = Math.floor(this.furnitureAnimTimer / FURNITURE_ANIM_INTERVAL_SEC);
    const modifiedFurniture: PlacedFurniture[] = this.layout.furniture.map((item) => {
      const entry = getCatalogEntry(item.type);
      if (!entry) return item;
      // Check if any tile of this furniture overlaps an auto-on tile
      for (let dr = 0; dr < entry.footprintH; dr++) {
        for (let dc = 0; dc < entry.footprintW; dc++) {
          if (autoOnTiles.has(`${item.col + dc},${item.row + dr}`)) {
            let onType = getOnStateType(item.type);
            if (onType !== item.type) {
              // Check if the on-state type has animation frames
              const frames = getAnimationFrames(onType);
              if (frames && frames.length > 1) {
                const frameIdx = animFrame % frames.length;
                onType = frames[frameIdx];
              }
              return { ...item, type: onType };
            }
            return item;
          }
        }
      }
      return item;
    });

    this.furniture = layoutToFurnitureInstances(modifiedFurniture);
  }

  setAgentTool(id: number, tool: string | null): void {
    const ch = this.characters.get(id);
    if (ch) {
      ch.currentTool = tool;
    }
  }

  showPermissionBubble(id: number): void {
    const ch = this.characters.get(id);
    if (ch) {
      ch.bubbleType = 'permission';
      ch.bubbleTimer = 0;
    }
  }

  clearPermissionBubble(id: number): void {
    const ch = this.characters.get(id);
    if (ch && ch.bubbleType === 'permission') {
      ch.bubbleType = null;
      ch.bubbleTimer = 0;
    }
  }

  showWaitingBubble(id: number): void {
    const ch = this.characters.get(id);
    if (ch) {
      ch.bubbleType = 'waiting';
      ch.bubbleTimer = WAITING_BUBBLE_DURATION_SEC;
    }
  }

  /** Dismiss bubble on click — permission: instant, waiting: quick fade */
  dismissBubble(id: number): void {
    const ch = this.characters.get(id);
    if (!ch || !ch.bubbleType) return;
    if (ch.bubbleType === 'permission') {
      ch.bubbleType = null;
      ch.bubbleTimer = 0;
    } else if (ch.bubbleType === 'waiting') {
      // Trigger immediate fade (0.3s remaining)
      ch.bubbleTimer = Math.min(ch.bubbleTimer, DISMISS_BUBBLE_FAST_FADE_SEC);
    }
  }

  setTeamInfo(
    id: number,
    teamName?: string,
    agentName?: string,
    isTeamLead?: boolean,
    leadAgentId?: number,
    teamUsesTmux?: boolean,
  ): void {
    const ch = this.characters.get(id);
    if (!ch) return;
    ch.teamName = teamName;
    ch.agentName = agentName;
    ch.isTeamLead = isTeamLead;
    ch.leadAgentId = leadAgentId;
    const teamZone = getTeamSeatZone(agentName, isTeamLead);
    if (teamZone) {
      const bounds = boundsForSeatZone(teamZone);
      if (!this.isCharacterSeatedWithin(ch, bounds)) {
        const seatId = this.findSeatForTeamAgent(agentName, isTeamLead);
        if (seatId) {
          this.moveCharacterToSeat(ch, seatId);
          this.restaffDepartments();
        }
      }
    }
    if (isTeamLead) {
      ch.palette = 0;
      ch.hueShift = 0;
    } else if (leadAgentId !== undefined && !ch.isOwner && ch.palette === 0) {
      const pick = this.pickDiversePalette();
      ch.palette = pick.palette;
      ch.hueShift = pick.hueShift;
    }
    if (teamUsesTmux !== undefined) {
      ch.teamUsesTmux = teamUsesTmux;
    }
  }

  setAgentTokens(id: number, inputTokens: number, outputTokens: number): void {
    const ch = this.characters.get(id);
    if (!ch) return;
    ch.inputTokens = inputTokens;
    ch.outputTokens = outputTokens;
  }

  update(dt: number): void {
    // Furniture animation cycling
    const prevFrame = Math.floor(this.furnitureAnimTimer / FURNITURE_ANIM_INTERVAL_SEC);
    this.furnitureAnimTimer += dt;
    const newFrame = Math.floor(this.furnitureAnimTimer / FURNITURE_ANIM_INTERVAL_SEC);
    if (newFrame !== prevFrame) {
      this.rebuildFurnitureInstances();
    }

    const toDelete: number[] = [];
    for (const ch of this.characters.values()) {
      // Handle matrix effect animation
      if (ch.matrixEffect) {
        ch.matrixEffectTimer += dt;
        if (ch.matrixEffectTimer >= MATRIX_EFFECT_DURATION) {
          if (ch.matrixEffect === 'spawn') {
            // Spawn complete — clear effect, resume normal FSM
            ch.matrixEffect = null;
            ch.matrixEffectTimer = 0;
            ch.matrixEffectSeeds = [];
          } else {
            // Despawn complete — mark for deletion
            toDelete.push(ch.id);
          }
        }
        continue; // skip normal FSM while effect is active
      }

      // Temporarily unblock own seat so character can pathfind to it
      this.withOwnSeatUnblocked(ch, () =>
        updateCharacter(ch, dt, this.walkableTiles, this.seats, this.tileMap, this.blockedTiles),
      );

      // Tick bubble timer for waiting bubbles
      if (ch.bubbleType === 'waiting') {
        ch.bubbleTimer -= dt;
        if (ch.bubbleTimer <= 0) {
          ch.bubbleType = null;
          ch.bubbleTimer = 0;
        }
      }
    }
    // Remove characters that finished despawn
    for (const id of toDelete) {
      this.characters.delete(id);
    }
  }

  getCharacters(): Character[] {
    return Array.from(this.characters.values());
  }

  /** Get character at pixel position (for hit testing). Returns id or null. */
  getCharacterAt(worldX: number, worldY: number): number | null {
    const chars = this.getCharacters().sort((a, b) => b.y - a.y);
    for (const ch of chars) {
      // Skip characters that are despawning
      if (ch.matrixEffect === 'despawn') continue;
      // Character sprite is 16x24, anchored bottom-center
      // Apply sitting offset to match visual position
      const sittingOffset = ch.state === CharacterState.TYPE ? CHARACTER_SITTING_OFFSET_PX : 0;
      const anchorY = ch.y + sittingOffset;
      const left = ch.x - CHARACTER_HIT_HALF_WIDTH;
      const right = ch.x + CHARACTER_HIT_HALF_WIDTH;
      const top = anchorY - CHARACTER_HIT_HEIGHT;
      const bottom = anchorY;
      if (worldX >= left && worldX <= right && worldY >= top && worldY <= bottom) {
        return ch.id;
      }
    }
    return null;
  }
}
