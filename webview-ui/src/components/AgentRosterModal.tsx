import { useEffect, useRef } from 'react';

import type { SubagentCharacter } from '../hooks/useExtensionMessages.js';
import type { OfficeState } from '../office/engine/officeState.js';
import { getCharacterSprites } from '../office/sprites/spriteData.js';
import { getMarvelAgentRoster } from '../office/teamIdentity.js';
import type { Character, SpriteData, ToolActivity } from '../office/types.js';
import { Direction } from '../office/types.js';
import { Modal } from './ui/Modal.js';

type RosterState = 'offline' | 'standby' | 'working' | 'permission';

interface RosterEntry {
  agentName: string;
  displayName: string;
  role: string;
  roleLabel: string;
  summary: string;
  state: RosterState;
  detail: string;
  character?: Character;
  liveId?: number;
}

function drawSprite(ctx: CanvasRenderingContext2D, sprite: SpriteData, scale: number): void {
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.imageSmoothingEnabled = false;
  const visible: Array<{ x: number; y: number; color: string }> = [];
  for (let y = 0; y < sprite.length; y++) {
    for (let x = 0; x < sprite[y].length; x++) {
      const color = sprite[y][x];
      if (color) visible.push({ x, y, color });
    }
  }
  if (visible.length === 0) return;
  const minX = Math.min(...visible.map((p) => p.x));
  const maxX = Math.max(...visible.map((p) => p.x));
  const minY = Math.min(...visible.map((p) => p.y));
  const maxY = Math.max(...visible.map((p) => p.y));
  const w = maxX - minX + 1;
  const h = maxY - minY + 1;
  const ox = Math.floor((ctx.canvas.width - w * scale) / 2) - minX * scale;
  const oy = Math.floor((ctx.canvas.height - h * scale) / 2) - minY * scale;
  for (const p of visible) {
    ctx.fillStyle = p.color;
    ctx.fillRect(ox + p.x * scale, oy + p.y * scale, scale, scale);
  }
}

function activeToolText(tools: ToolActivity[] | undefined): string | null {
  if (!tools || tools.length === 0) return null;
  const activeTool = [...tools].reverse().find((t) => !t.done);
  if (activeTool) return activeTool.permissionWait ? 'Needs approval' : activeTool.status;
  return tools[tools.length - 1]?.status ?? null;
}

function stateStyles(state: RosterState): { label: string; dot: string; text: string } {
  switch (state) {
    case 'permission':
      return {
        label: 'Needs approval',
        dot: 'var(--color-status-permission)',
        text: 'var(--color-status-permission)',
      };
    case 'working':
      return {
        label: 'Working',
        dot: 'var(--color-status-active)',
        text: 'var(--color-status-success)',
      };
    case 'standby':
      return {
        label: 'Standby',
        dot: 'var(--color-status-active)',
        text: 'var(--pixel-hq-text)',
      };
    case 'offline':
    default:
      return { label: 'Offline', dot: 'var(--pixel-hq-border)', text: 'var(--pixel-hq-border)' };
  }
}

function AgentCard({
  index,
  entry,
  onSelectAgent,
}: {
  index: number;
  entry: RosterEntry;
  onSelectAgent?: (id: number) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const palette = entry.character?.palette ?? (index === 0 ? 0 : ((index - 1) % 5) + 1);
    const hueShift = entry.character?.hueShift ?? (index >= 6 ? 45 + ((index * 37) % 270) : 0);
    const sprites = getCharacterSprites(palette, hueShift);
    drawSprite(ctx, sprites.reading[Direction.DOWN][index % 2], 4);
  }, [entry.character?.hueShift, entry.character?.palette, index]);

  const styles = stateStyles(entry.state);
  const clickable = entry.liveId !== undefined && onSelectAgent !== undefined;

  return (
    <button
      type="button"
      disabled={!clickable}
      onClick={() => {
        if (entry.liveId !== undefined) onSelectAgent?.(entry.liveId);
      }}
      className="border border-pixel-hq-card-border bg-pixel-hq-card shadow-pixel min-h-196 p-8 flex flex-col items-stretch justify-between text-left disabled:cursor-default enabled:hover:border-pixel-hq-accent"
    >
      <div className="flex items-start gap-8">
        <canvas ref={canvasRef} width={96} height={96} className="w-72 h-72 shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="text-white leading-tight text-sm">
            <div>
              {String(index + 1).padStart(2, '0')} / {entry.displayName}
            </div>
            <div className="text-pixel-hq-accent">{entry.role}</div>
            <div className="text-2xs text-white/70">{entry.roleLabel}</div>
          </div>
          <div className="mt-5 flex items-center gap-5 text-2xs" style={{ color: styles.text }}>
            <span
              className={
                entry.state === 'working' ? 'pixel-pulse w-6 h-6 shrink-0' : 'w-6 h-6 shrink-0'
              }
              style={{ background: styles.dot }}
            />
            <span>{styles.label}</span>
          </div>
        </div>
      </div>
      <div className="mt-8 text-2xs leading-tight text-white/80">{entry.summary}</div>
      <div className="mt-8 border-t border-white/15 pt-6 text-2xs leading-tight text-white min-h-32">
        <div className="text-white/50">NOW</div>
        <div className="truncate">{entry.detail}</div>
      </div>
    </button>
  );
}

interface AgentRosterModalProps {
  isOpen: boolean;
  onClose: () => void;
  officeState: OfficeState;
  agents: number[];
  agentTools: Record<number, ToolActivity[]>;
  agentStatuses: Record<number, string>;
  agentAnswers: Record<number, string>;
  subagentTools: Record<number, Record<string, ToolActivity[]>>;
  subagentCharacters: SubagentCharacter[];
  onSelectAgent?: (id: number) => void;
}

export function AgentRosterModal({
  isOpen,
  onClose,
  officeState,
  agents,
  agentTools,
  agentStatuses,
  agentAnswers,
  subagentTools,
  subagentCharacters,
  onSelectAgent,
}: AgentRosterModalProps) {
  const entries: RosterEntry[] = getMarvelAgentRoster().map((identity) => {
    const topLevel = agents
      .map((id) => officeState.characters.get(id))
      .find((ch): ch is Character => ch?.agentName === identity.agentName);
    const subagent = subagentCharacters.find((sub) => sub.agentType === identity.agentName);
    const subCharacter = subagent ? officeState.characters.get(subagent.id) : undefined;
    const character = topLevel ?? subCharacter;
    const liveId = topLevel?.id ?? subCharacter?.id;

    let state: RosterState = 'offline';
    let detail = 'Not running in Marvel-Team right now';

    if (topLevel) {
      const toolText = activeToolText(agentTools[topLevel.id]);
      const hasPermission =
        topLevel.bubbleType === 'permission' ||
        agentTools[topLevel.id]?.some((tool) => tool.permissionWait && !tool.done);
      if (hasPermission) {
        state = 'permission';
        detail = 'Waiting for approval';
      } else if (toolText && topLevel.isActive) {
        state = 'working';
        detail = toolText;
      } else if (agentAnswers[topLevel.id] && !topLevel.isActive) {
        state = 'standby';
        detail = agentAnswers[topLevel.id];
      } else if (agentStatuses[topLevel.id] === 'waiting' || topLevel.bubbleType === 'waiting') {
        state = 'standby';
        detail = 'Waiting for the next assignment';
      } else if (topLevel.isActive) {
        state = 'working';
        detail = toolText ?? 'Working';
      } else {
        state = 'standby';
        detail = 'Ready';
      }
    } else if (subagent && subCharacter) {
      const toolText = activeToolText(
        subagentTools[subagent.parentAgentId]?.[subagent.parentToolId],
      );
      if (subCharacter.bubbleType === 'permission') {
        state = 'permission';
        detail = 'Waiting for approval';
      } else if (toolText || subCharacter.isActive) {
        state = 'working';
        detail = toolText ?? subagent.label ?? 'Working';
      } else {
        state = 'standby';
        detail = subagent.resultLabel ?? subagent.label ?? 'Ready';
      }
    }

    return {
      agentName: identity.agentName,
      displayName: identity.displayName,
      role: identity.role,
      roleLabel: identity.roleLabel,
      summary: identity.summary,
      state,
      detail,
      character,
      liveId,
    };
  });

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="MARVEL TEAM LIVE AGENTS"
      zIndex={54}
      className="w-[min(96vw,1500px)] max-h-[92vh] overflow-hidden bg-pixel-hq-panel"
    >
      <div className="px-8 pb-8">
        <div className="text-center text-sm text-white/80 mb-12">
          ONLY /Users/BALL/Work/01_Projects/AI/Marvel-Team
        </div>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-10 overflow-auto max-h-[70vh] pr-4">
          {entries.map((entry, index) => (
            <AgentCard
              key={entry.agentName}
              index={index}
              entry={entry}
              onSelectAgent={onSelectAgent}
            />
          ))}
        </div>
      </div>
    </Modal>
  );
}
