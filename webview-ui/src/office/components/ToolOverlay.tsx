import { useEffect, useState } from 'react';

import { Button } from '../../components/ui/Button.js';
import {
  CHARACTER_SITTING_OFFSET_PX,
  FUEL_COLOR_CRITICAL,
  FUEL_COLOR_DANGER,
  FUEL_COLOR_OK,
  FUEL_COLOR_WARN,
  FUEL_GAUGE_BG,
  FUEL_GAUGE_HEIGHT_PX,
  FUEL_GAUGE_WIDTH_PX,
  MAX_CONTEXT_TOKENS,
  TEAM_LEAD_COLOR,
  TEAM_ROLE_COLOR,
  TOKEN_CRITICAL_THRESHOLD,
  TOKEN_DANGER_THRESHOLD,
  TOKEN_WARN_THRESHOLD,
  TOOL_OVERLAY_VERTICAL_OFFSET,
} from '../../constants.js';
import type { SubagentCharacter } from '../../hooks/useExtensionMessages.js';
import type { OfficeState } from '../engine/officeState.js';
import { getTeamRoleLabel } from '../teamIdentity.js';
import type { ToolActivity } from '../types.js';
import { CharacterState, TILE_SIZE } from '../types.js';

interface ToolOverlayProps {
  officeState: OfficeState;
  agents: number[];
  agentTools: Record<number, ToolActivity[]>;
  agentAnswers: Record<number, string>;
  subagentTools: Record<number, Record<string, ToolActivity[]>>;
  subagentCharacters: SubagentCharacter[];
  containerRef: React.RefObject<HTMLDivElement | null>;
  zoom: number;
  panRef: React.RefObject<{ x: number; y: number }>;
  onCloseAgent: (id: number) => void;
  alwaysShowOverlay: boolean;
}

/** EDC HQ: name shown above the user's OWN character (the orchestrator session). */
const OWNER_NAME = 'BALL';
/** Only the top-level session whose project folder matches this is "you" (gets OWNER_NAME).
 *  Other top-level sessions show their own project (folderName) instead.
 *  NOTE: folderName is derived by folderNameFromProjectDir() = the LAST '-'-split
 *  segment of the Claude project-hash dir, so `.../Agent/pixel-agents` resolves to
 *  "agents" (pixel-agents → pixel + agents), NOT "Agent". */
const OWNER_PROJECT = 'agents';

const DEPARTMENT_LABELS: Record<string, string> = {
  ENGINEERING: 'TERMINAL OPS',
  MARKET: 'MERCHANT SERVICES',
  QUANT: 'TRANSACTION SWITCH',
  DATACENTER: 'KNOWLEDGE VAULT',
  SECURITY: 'RISK & FRAUD',
  QA: 'MONITORING NOC',
  OPS: 'SETTLEMENT OPS',
  TRAINING: 'CERTIFICATION QA',
};

/** Derive a short human-readable activity string from tools/status */
function getActivityText(
  agentId: number,
  agentTools: Record<number, ToolActivity[]>,
  isActive: boolean,
): string {
  const tools = agentTools[agentId];
  if (tools && tools.length > 0) {
    // Find the latest non-done tool
    const activeTool = [...tools].reverse().find((t) => !t.done);
    if (activeTool) {
      if (activeTool.permissionWait) return 'Needs approval';
      return activeTool.status;
    }
    // All tools done but agent still active (mid-turn) — keep showing last tool status
    if (isActive) {
      const lastTool = tools[tools.length - 1];
      if (lastTool) return lastTool.status;
    }
  }

  return isActive ? 'Working' : 'Idle';
}

function getFuelColor(ratio: number): string {
  if (ratio >= TOKEN_CRITICAL_THRESHOLD) return FUEL_COLOR_CRITICAL;
  if (ratio >= TOKEN_DANGER_THRESHOLD) return FUEL_COLOR_DANGER;
  if (ratio >= TOKEN_WARN_THRESHOLD) return FUEL_COLOR_WARN;
  return FUEL_COLOR_OK;
}

export function ToolOverlay({
  officeState,
  agents,
  agentTools,
  agentAnswers,
  subagentTools,
  subagentCharacters,
  containerRef,
  zoom,
  panRef,
  onCloseAgent,
  alwaysShowOverlay,
}: ToolOverlayProps) {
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

  const selectedId = officeState.selectedAgentId;
  const hoveredId = officeState.hoveredAgentId;

  // All character IDs. Ambient standing-by characters (owner/BALL + department staff) aren't in the
  // React `agents` list (they're not terminals), so add them only when hovered/selected. Permanent
  // ambient labels obscure the desk/agent staging that they are meant to visualize.
  const allIds = [...agents, ...subagentCharacters.map((s) => s.id)];
  for (const ambientId of officeState.getAmbientIds()) {
    const ambientCh = officeState.characters.get(ambientId);
    if (ambientId !== selectedId && ambientId !== hoveredId && !ambientCh?.briefingLabel) continue;
    if (!allIds.includes(ambientId)) allIds.push(ambientId);
  }

  return (
    <>
      {allIds.map((id) => {
        const ch = officeState.characters.get(id);
        if (!ch) return null;

        const isSelected = selectedId === id;
        const isHovered = hoveredId === id;
        const isSub = ch.isSubagent;
        const isBriefing = !!ch.briefingLabel;

        if (!alwaysShowOverlay && !isSelected && !isHovered && !isBriefing) return null;

        // Position above character
        const sittingOffset = ch.state === CharacterState.TYPE ? CHARACTER_SITTING_OFFSET_PX : 0;
        const screenX = (deviceOffsetX + ch.x * zoom) / dpr;
        const screenY =
          (deviceOffsetY + (ch.y + sittingOffset - TOOL_OVERLAY_VERTICAL_OFFSET) * zoom) / dpr;

        // Get activity text
        const sub = isSub ? subagentCharacters.find((s) => s.id === id) : undefined;
        const subHasPermission = isSub && ch.bubbleType === 'permission';
        let activityText: string;
        if (isSub) {
          if (subHasPermission) {
            activityText = 'Needs approval';
          } else if (sub) {
            const tools = subagentTools[sub.parentAgentId]?.[sub.parentToolId];
            const activeTool = tools ? [...tools].reverse().find((t) => !t.done) : undefined;
            if (activeTool) {
              activityText = activeTool.status;
            } else if (sub.resultLabel) {
              activityText = sub.resultLabel;
            } else if (ch.isActive) {
              activityText = 'Working';
            } else {
              activityText = sub.label && sub.label !== sub.agentType ? sub.label : 'Ready';
            }
          } else {
            activityText = 'Subtask';
          }
        } else if (ch.isOwner && ch.briefingLabel) {
          activityText = ch.briefingLabel;
        } else if (ch.isAmbient) {
          activityText = 'Ready';
        } else if (agentAnswers[id] && !ch.isActive) {
          activityText = agentAnswers[id];
        } else {
          activityText = getActivityText(id, agentTools, ch.isActive);
        }

        // Determine dot color
        const tools = agentTools[id];
        const hasPermission = subHasPermission || tools?.some((t) => t.permissionWait && !t.done);
        const isActive = ch.isActive;

        let dotColor: string | null = null;
        if (hasPermission) {
          dotColor = 'var(--color-status-permission)';
        } else if (isActive) {
          dotColor = 'var(--color-status-active)';
        }

        // Team info / identity (EDC HQ)
        const isTeamAgent = !!ch.teamName;
        const teamRoleLabel = getTeamRoleLabel(ch.agentName, ch.isTeamLead);
        const subagentRoleLabel = getTeamRoleLabel(sub?.agentType);
        // Identity line: team role > sub-agent type > "BALL" for YOUR session > department for a
        // standing-by staffer > project name for other sessions
        const isOwnerSession = !isSub && !ch.teamName && ch.folderName === OWNER_PROJECT;
        const roleLabel =
          teamRoleLabel ||
          subagentRoleLabel ||
          (isOwnerSession
            ? OWNER_NAME
            : ch.isAmbient
              ? ch.department
                ? DEPARTMENT_LABELS[ch.department] || ch.department
                : null
              : !isSub
                ? ch.folderName || null
                : null);
        const totalTokens = ch.inputTokens + ch.outputTokens;
        const tokenRatio = totalTokens / MAX_CONTEXT_TOKENS;
        const hasExtraLines = !!(ch.folderName || roleLabel);

        return (
          <div
            key={id}
            className="absolute flex flex-col items-center -translate-x-1/2"
            style={{
              left: screenX,
              top: screenY - (hasExtraLines ? 34 : 28),
              pointerEvents: isSelected ? 'auto' : 'none',
              opacity: alwaysShowOverlay && !isSelected && !isHovered ? (isSub ? 0.5 : 0.75) : 1,
              zIndex: isSelected ? 42 : 41,
            }}
          >
            <div className="flex items-center border-border px-8 pt-2 pb-4 gap-5 pixel-panel whitespace-nowrap max-w-2xs">
              {dotColor && (
                <span
                  className={`w-6 h-6 rounded-full shrink-0 ${isActive && !hasPermission ? 'pixel-pulse' : ''}`}
                  style={{ background: dotColor }}
                />
              )}
              <div className="flex flex-col gap-0 overflow-hidden">
                {roleLabel && (
                  <span
                    className="overflow-hidden text-ellipsis block leading-none"
                    style={{
                      fontSize: '18px',
                      color: ch.isTeamLead ? TEAM_LEAD_COLOR : TEAM_ROLE_COLOR,
                      fontWeight: ch.isTeamLead ? 'bold' : undefined,
                    }}
                  >
                    {roleLabel}
                  </span>
                )}
                <span
                  className="overflow-hidden text-ellipsis block leading-none"
                  style={{
                    fontSize: isSub ? '20px' : '22px',
                    fontStyle: isSub ? 'italic' : undefined,
                  }}
                >
                  {activityText}
                </span>
                {ch.folderName && ch.folderName !== roleLabel && (
                  <span className="text-2xs leading-none overflow-hidden text-ellipsis block">
                    {ch.folderName}
                  </span>
                )}
              </div>
              {isSelected && !isSub && !ch.isAmbient && (
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseAgent(id);
                  }}
                  title="Close agent"
                  className="ml-2 shrink-0 leading-none"
                >
                  ×
                </Button>
              )}
            </div>
            {isTeamAgent && totalTokens > 0 && (
              <div
                style={{
                  width: FUEL_GAUGE_WIDTH_PX,
                  height: FUEL_GAUGE_HEIGHT_PX,
                  background: FUEL_GAUGE_BG,
                  marginTop: 2,
                }}
                title={`${Math.round(tokenRatio * 100)}% context used (${(totalTokens / 1000).toFixed(0)}k tokens)`}
              >
                <div
                  style={{
                    width: `${Math.min(tokenRatio * 100, 100)}%`,
                    height: '100%',
                    background: getFuelColor(tokenRatio),
                  }}
                />
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}
