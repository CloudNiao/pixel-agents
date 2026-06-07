import { useEffect, useState } from 'react';

import type { OfficeState } from '../engine/officeState.js';
import { TILE_SIZE } from '../types.js';

/**
 * Tesla fork: persistent room/department name signs. The layout carries `SIGN_*` furniture at each
 * room's top wall, but those have no sprite asset (they never render in the furniture pass). This
 * overlay draws their department name as a fixed amber plaque pinned to the room — independent of
 * any agent, so each room is always labelled even when no staffer is standing by. Distinct amber
 * styling keeps them clearly separate from the blue per-agent activity labels (ToolOverlay).
 */
const SIGN_NAMES: Record<string, string> = {
  SIGN_AIHUB: 'AI COMMAND HUB',
  SIGN_ENG: 'ENGINEERING LAB',
  SIGN_MARKET: 'MARKET ANALYSIS CENTER',
  SIGN_QUANT: 'QUANT LAB',
  SIGN_RESEARCH: 'RESEARCH LAB',
  SIGN_OPS: 'OPS CENTER',
  SIGN_SEC: 'SECURITY CENTER',
  SIGN_DATA: 'DATA CENTER',
  SIGN_TRAIN: 'TRAINING LAB',
  SIGN_EXECUTION: 'EXECUTION FLOOR',
  SIGN_BACKUP: 'BACKUP ROOM',
  SIGN_MONITOR: 'MONITORING ROOM',
  SIGN_BOARD: 'BOARDROOM',
  SIGN_LOUNGE: 'LOUNGE & RELAX ZONE',
  // older HQ drafts
  SIGN_EXEC: 'EXECUTIVE',
  SIGN_QA: 'QA LAB',
  // legacy names (older layouts)
  SIGN_REVIEW: 'REVIEW',
  SIGN_DOCS: 'DOCS',
  SIGN_MEET: 'MEETING',
};

/** Signs are placed 3 tiles wide on the wall — centre the label over the middle tile. */
const SIGN_WIDTH_TILES = 3;

interface RoomSignsProps {
  officeState: OfficeState;
  containerRef: React.RefObject<HTMLDivElement | null>;
  zoom: number;
  panRef: React.RefObject<{ x: number; y: number }>;
}

export function RoomSigns({ officeState, containerRef, zoom, panRef }: RoomSignsProps) {
  // Re-render every frame so the signs track imperative pan/zoom (same approach as ToolOverlay).
  const [, setTick] = useState(0);
  useEffect(() => {
    let rafId = 0;
    const tick = () => {
      setTick((n) => n + 1);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const el = containerRef.current;
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const canvasW = Math.round(rect.width * dpr);
  const canvasH = Math.round(rect.height * dpr);
  const layout = officeState.getLayout();
  const mapW = layout.cols * TILE_SIZE * zoom;
  const mapH = layout.rows * TILE_SIZE * zoom;
  const deviceOffsetX = Math.floor((canvasW - mapW) / 2) + Math.round(panRef.current.x);
  const deviceOffsetY = Math.floor((canvasH - mapH) / 2) + Math.round(panRef.current.y);

  // Scale the sign with zoom so it stays proportional to the rooms. Clamped so it stays readable.
  const tileCss = (TILE_SIZE * zoom) / dpr;
  const fontPx = Math.max(7, Math.min(14, Math.round(tileCss * 0.48)));
  const padV = Math.max(1, Math.round(fontPx * 0.22));
  const padH = Math.max(3, Math.round(fontPx * 0.55));
  const borderPx = fontPx >= 11 ? 2 : 1;

  const signs = layout.furniture.filter((f) => SIGN_NAMES[f.type]);

  return (
    <>
      {signs.map((f) => {
        const name = SIGN_NAMES[f.type];
        // World position: centre of the sign, mounted on the top wall row.
        const worldX = (f.col + SIGN_WIDTH_TILES / 2) * TILE_SIZE;
        const worldY = (f.row + 0.35) * TILE_SIZE;
        const screenX = (deviceOffsetX + worldX * zoom) / dpr;
        const screenY = (deviceOffsetY + worldY * zoom) / dpr;
        return (
          <div
            key={f.uid}
            className="pixel-panel absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap leading-none"
            style={{
              left: screenX,
              top: screenY,
              pointerEvents: 'none',
              zIndex: 40,
              background: 'var(--pixel-hq-panel)',
              borderColor: 'var(--pixel-hq-border)',
              borderWidth: `${borderPx}px`,
              color: 'var(--pixel-hq-text)',
              padding: `${padV}px ${padH}px ${padV + 1}px`,
              fontSize: `${fontPx}px`,
              fontWeight: 'bold',
              letterSpacing: 0,
              boxShadow: 'var(--pixel-shadow)',
            }}
          >
            {name}
          </div>
        );
      })}
    </>
  );
}
