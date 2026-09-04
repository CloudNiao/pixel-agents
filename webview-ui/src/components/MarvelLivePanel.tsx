import type { SubagentCharacter } from '../hooks/useExtensionMessages.js';
import type { OfficeState } from '../office/engine/officeState.js';
import { getMarvelAgentRoster } from '../office/teamIdentity.js';
import type { Character, ToolActivity } from '../office/types.js';

type LiveState = 'offline' | 'standby' | 'working' | 'permission';

interface LiveEntry {
  agentName: string;
  roleLabel: string;
  state: LiveState;
  detail: string;
  liveId?: number;
}

interface MarvelLivePanelProps {
  officeState: OfficeState;
  agents: number[];
  agentTools: Record<number, ToolActivity[]>;
  agentStatuses: Record<number, string>;
  agentAnswers: Record<number, string>;
  subagentTools: Record<number, Record<string, ToolActivity[]>>;
  subagentCharacters: SubagentCharacter[];
  onSelectAgent?: (id: number) => void;
}

function activeToolText(tools: ToolActivity[] | undefined): string | null {
  if (!tools || tools.length === 0) return null;
  const activeTool = [...tools].reverse().find((tool) => !tool.done);
  if (activeTool) return activeTool.permissionWait ? 'Needs approval' : activeTool.status;
  return tools[tools.length - 1]?.status ?? null;
}

function stateColor(state: LiveState): string {
  switch (state) {
    case 'permission':
      return 'var(--color-status-permission)';
    case 'working':
      return 'var(--color-status-success)';
    case 'standby':
      return 'var(--pixel-hq-accent)';
    case 'offline':
    default:
      return 'var(--pixel-hq-border)';
  }
}

function stateLabel(state: LiveState): string {
  switch (state) {
    case 'permission':
      return 'APPROVAL';
    case 'working':
      return 'WORKING';
    case 'standby':
      return 'STANDBY';
    case 'offline':
    default:
      return 'OFFLINE';
  }
}

function buildLiveEntries({
  officeState,
  agents,
  agentTools,
  agentStatuses,
  agentAnswers,
  subagentTools,
  subagentCharacters,
}: MarvelLivePanelProps): LiveEntry[] {
  return getMarvelAgentRoster().map((identity) => {
    const topLevel = agents
      .map((id) => officeState.characters.get(id))
      .find((ch): ch is Character => ch?.agentName === identity.agentName);
    const subagent = subagentCharacters.find((sub) => sub.agentType === identity.agentName);
    const subCharacter = subagent ? officeState.characters.get(subagent.id) : undefined;
    const liveId = topLevel?.id ?? subCharacter?.id;

    let state: LiveState = 'offline';
    let detail = 'not running';

    if (topLevel) {
      const toolText = activeToolText(agentTools[topLevel.id]);
      const hasPermission =
        topLevel.bubbleType === 'permission' ||
        agentTools[topLevel.id]?.some((tool) => tool.permissionWait && !tool.done);
      if (hasPermission) {
        state = 'permission';
        detail = 'waiting for approval';
      } else if (toolText && topLevel.isActive) {
        state = 'working';
        detail = toolText;
      } else if (agentAnswers[topLevel.id] && !topLevel.isActive) {
        state = 'standby';
        detail = agentAnswers[topLevel.id];
      } else if (agentStatuses[topLevel.id] === 'waiting' || topLevel.bubbleType === 'waiting') {
        state = 'standby';
        detail = 'ready for next task';
      } else if (topLevel.isActive) {
        state = 'working';
        detail = toolText ?? 'working';
      } else {
        state = 'standby';
        detail = 'ready';
      }
    } else if (subagent && subCharacter) {
      const toolText = activeToolText(
        subagentTools[subagent.parentAgentId]?.[subagent.parentToolId],
      );
      if (subCharacter.bubbleType === 'permission') {
        state = 'permission';
        detail = 'waiting for approval';
      } else if (toolText || subCharacter.isActive) {
        state = 'working';
        detail = toolText ?? subagent.label ?? 'working';
      } else {
        state = 'standby';
        detail = subagent.resultLabel ?? subagent.label ?? 'ready';
      }
    }

    return {
      agentName: identity.agentName,
      roleLabel: identity.roleLabel,
      state,
      detail,
      liveId,
    };
  });
}

export function MarvelLivePanel(props: MarvelLivePanelProps) {
  const entries = buildLiveEntries(props);
  const onlineCount = entries.filter((entry) => entry.state !== 'offline').length;

  return (
    <div className="absolute right-10 top-86 z-31 w-[min(360px,calc(100vw-20px))] pointer-events-auto">
      <div className="bg-pixel-hq-panel border-2 border-pixel-hq-border shadow-pixel p-8">
        <div className="flex items-center justify-between gap-8 border-b border-white/15 pb-6">
          <div>
            <div className="text-white text-sm leading-none">MARVEL-TEAM LIVE</div>
            <div className="text-white/60 text-2xs mt-4">/Users/BALL/Work/.../Marvel-Team</div>
          </div>
          <div className="text-pixel-hq-accent text-sm leading-none">
            {onlineCount}/{entries.length}
          </div>
        </div>
        <div className="mt-6 max-h-[42vh] overflow-auto pr-2">
          {entries.map((entry) => {
            const color = stateColor(entry.state);
            const clickable = entry.liveId !== undefined && props.onSelectAgent !== undefined;
            return (
              <button
                key={entry.agentName}
                type="button"
                disabled={!clickable}
                onClick={() => {
                  if (entry.liveId !== undefined) props.onSelectAgent?.(entry.liveId);
                }}
                className="w-full min-h-34 px-4 py-4 border-b border-white/10 bg-transparent text-left disabled:cursor-default enabled:hover:bg-white/10"
              >
                <div className="flex items-center gap-6">
                  <span
                    className={entry.state === 'working' ? 'pixel-pulse w-6 h-6' : 'w-6 h-6'}
                    style={{ background: color }}
                  />
                  <span className="text-white text-2xs leading-none w-116 shrink-0">
                    {entry.roleLabel}
                  </span>
                  <span className="text-2xs leading-none shrink-0" style={{ color }}>
                    {stateLabel(entry.state)}
                  </span>
                </div>
                <div className="mt-3 ml-12 text-white/70 text-2xs leading-tight truncate">
                  {entry.detail}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
