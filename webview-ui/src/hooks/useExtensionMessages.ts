import { useEffect, useRef, useState } from 'react';

import { SUBAGENT_RESULT_DISPLAY_MS } from '../constants.js';
import { playDoneSound, playPermissionSound, setSoundEnabled } from '../notificationSound.js';
import type { OfficeState } from '../office/engine/officeState.js';
import { setFloorSprites } from '../office/floorTiles.js';
import { buildDynamicCatalog } from '../office/layout/furnitureCatalog.js';
import { migrateLayoutColors } from '../office/layout/layoutSerializer.js';
import { setCharacterTemplates } from '../office/sprites/spriteData.js';
import { isMarvelAgentName, isMarvelTeamProject } from '../office/teamIdentity.js';
import {
  extractToolName,
  isSubagentToolName,
  setProviderCapabilities,
} from '../office/toolUtils.js';
import type { OfficeLayout, ToolActivity } from '../office/types.js';
import { setWallSprites } from '../office/wallTiles.js';
import { transport } from '../transport/index.js';

export interface SubagentCharacter {
  id: number;
  parentAgentId: number;
  parentToolId: string;
  label: string;
  /** Last answer/result text returned by the sub-agent. */
  resultLabel?: string;
  /** EDC HQ: the dispatched agent type (e.g. security-reviewer) shown as an identity label */
  agentType?: string;
}

interface FurnitureAsset {
  id: string;
  name: string;
  label: string;
  category: string;
  file: string;
  width: number;
  height: number;
  footprintW: number;
  footprintH: number;
  isDesk: boolean;
  canPlaceOnWalls: boolean;
  groupId?: string;
  canPlaceOnSurfaces?: boolean;
  backgroundTiles?: number;
  orientation?: string;
  state?: string;
  mirrorSide?: boolean;
  rotationScheme?: string;
  animationGroup?: string;
  frame?: number;
}

export interface WorkspaceFolder {
  name: string;
  path: string;
}

interface ExtensionMessageState {
  agents: number[];
  selectedAgent: number | null;
  agentTools: Record<number, ToolActivity[]>;
  agentStatuses: Record<number, string>;
  agentAnswers: Record<number, string>;
  subagentTools: Record<number, Record<string, ToolActivity[]>>;
  subagentCharacters: SubagentCharacter[];
  layoutReady: boolean;
  layoutWasReset: boolean;
  loadedAssets?: { catalog: FurnitureAsset[]; sprites: Record<string, string[][]> };
  workspaceFolders: WorkspaceFolder[];
  externalAssetDirectories: string[];
  lastSeenVersion: string;
  extensionVersion: string;
  watchAllSessions: boolean;
  setWatchAllSessions: (v: boolean) => void;
  alwaysShowLabels: boolean;
  hooksEnabled: boolean;
  setHooksEnabled: (v: boolean) => void;
  hooksInfoShown: boolean;
}

function saveAgentSeats(os: OfficeState): void {
  const seats: Record<number, { palette: number; hueShift: number; seatId: string | null }> = {};
  for (const ch of os.characters.values()) {
    if (ch.isSubagent) continue;
    // EDC HQ: the ambient owner/BALL isn't a real terminal session — never persist it.
    if (ch.isAmbient) continue;
    seats[ch.id] = { palette: ch.palette, hueShift: ch.hueShift, seatId: ch.seatId };
  }
  transport.send({ type: 'saveAgentSeats', seats });
}

export function useExtensionMessages(
  getOfficeState: () => OfficeState,
  onLayoutLoaded?: (layout: OfficeLayout) => void,
  isEditDirty?: () => boolean,
): ExtensionMessageState {
  const [agents, setAgents] = useState<number[]>([]);
  const [selectedAgent, setSelectedAgent] = useState<number | null>(null);
  const [agentTools, setAgentTools] = useState<Record<number, ToolActivity[]>>({});
  const [agentStatuses, setAgentStatuses] = useState<Record<number, string>>({});
  const [agentAnswers, setAgentAnswers] = useState<Record<number, string>>({});
  const [subagentTools, setSubagentTools] = useState<
    Record<number, Record<string, ToolActivity[]>>
  >({});
  const [subagentCharacters, setSubagentCharacters] = useState<SubagentCharacter[]>([]);
  const [layoutReady, setLayoutReady] = useState(false);
  const [layoutWasReset, setLayoutWasReset] = useState(false);
  const [loadedAssets, setLoadedAssets] = useState<
    { catalog: FurnitureAsset[]; sprites: Record<string, string[][]> } | undefined
  >();
  const [workspaceFolders, setWorkspaceFolders] = useState<WorkspaceFolder[]>([]);
  const [externalAssetDirectories, setExternalAssetDirectories] = useState<string[]>([]);
  const [lastSeenVersion, setLastSeenVersion] = useState('');
  const [extensionVersion, setExtensionVersion] = useState('');
  const [watchAllSessions, setWatchAllSessions] = useState(false);
  const [alwaysShowLabels, setAlwaysShowLabels] = useState(false);
  const [hooksEnabled, setHooksEnabled] = useState(true);
  const [hooksInfoShown, setHooksInfoShown] = useState(true);

  // Track whether initial layout has been loaded (ref to avoid re-render)
  const layoutReadyRef = useRef(false);
  const subagentResultHoldTimersRef = useRef<Map<string, number>>(new Map());
  const visibleAgentIdsRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    const subagentResultHoldTimers = subagentResultHoldTimersRef.current;
    // Buffer agents from existingAgents until layout is loaded
    let pendingAgents: Array<{
      id: number;
      palette?: number;
      hueShift?: number;
      seatId?: string;
      folderName?: string;
      projectDir?: string;
      teamName?: string;
      agentName?: string;
      isTeamLead?: boolean;
      leadAgentId?: number;
      teamUsesTmux?: boolean;
    }> = [];

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const handler = (msg: any) => {
      const os = getOfficeState();
      const visibleAgentIds = visibleAgentIdsRef.current;
      const messageAgentId = typeof msg.id === 'number' ? (msg.id as number) : null;
      if (
        messageAgentId !== null &&
        msg.type !== 'agentCreated' &&
        msg.type !== 'agentClosed' &&
        !visibleAgentIds.has(messageAgentId)
      ) {
        return;
      }

      if (msg.type === 'providerCapabilities') {
        setProviderCapabilities({
          readingTools: msg.readingTools,
          subagentToolNames: msg.subagentToolNames,
        });
        return;
      }

      if (msg.type === 'layoutLoaded') {
        // Skip external layout updates while editor has unsaved changes
        if (layoutReadyRef.current && isEditDirty?.()) {
          console.log('[Webview] Skipping external layout update — editor has unsaved changes');
          return;
        }
        const rawLayout = msg.layout as OfficeLayout | null;
        const layout = rawLayout && rawLayout.version === 1 ? migrateLayoutColors(rawLayout) : null;
        if (layout) {
          os.rebuildFromLayout(layout);
          onLayoutLoaded?.(layout);
        } else {
          // Default layout — snapshot whatever OfficeState built
          onLayoutLoaded?.(os.getLayout());
        }
        // Add buffered agents now that layout (and seats) are correct
        for (const p of pendingAgents) {
          os.addAgent(p.id, p.palette, p.hueShift, p.seatId, true, p.folderName);
          if (p.teamName || p.agentName || p.isTeamLead !== undefined) {
            os.setTeamInfo(
              p.id,
              p.teamName,
              p.agentName,
              p.isTeamLead,
              p.leadAgentId,
              p.teamUsesTmux,
            );
          }
        }
        pendingAgents = [];
        // EDC HQ: keep the office from ever looking empty — stand BALL at the HUB command desk
        // even before any terminal exists. No-op if a real owner session is already present.
        os.spawnAmbientOwner();
        // Stand a standing-by worker in each department so the rooms look staffed from the start.
        os.restaffDepartments();
        layoutReadyRef.current = true;
        setLayoutReady(true);
        if (msg.wasReset) {
          setLayoutWasReset(true);
        }
        if (os.characters.size > 0) {
          saveAgentSeats(os);
        }
      } else if (msg.type === 'agentCreated') {
        const id = msg.id as number;
        const folderName = msg.folderName as string | undefined;
        const isTeammate = msg.isTeammate as boolean | undefined;
        const teammateName = msg.teammateName as string | undefined;
        const teammateParentId = msg.parentAgentId as number | undefined;
        const teamName = msg.teamName as string | undefined;
        const isTeamLead = msg.isTeamLead as boolean | undefined;
        const teamUsesTmux = msg.teamUsesTmux as boolean | undefined;
        const projectDir = msg.projectDir as string | undefined;
        const parentIsVisible =
          teammateParentId !== undefined && visibleAgentIds.has(teammateParentId);
        if (!parentIsVisible && !isMarvelTeamProject(projectDir, folderName)) {
          return;
        }
        visibleAgentIds.add(id);
        setAgents((prev) => (prev.includes(id) ? prev : [...prev, id]));
        // Don't auto-select teammates (keep focus on lead)
        if (!isTeammate) {
          setSelectedAgent(id);
        }
        if (isTeammate && teammateParentId !== undefined) {
          // Teammate: keep the parent's workspace folderName (same workspace as the lead),
          // but pick its own non-black palette. Palette 0 is reserved for leaders.
          const parentCh = os.characters.get(teammateParentId);
          os.addAgent(id, undefined, undefined, undefined, undefined, parentCh?.folderName);
          os.setTeamInfo(
            id,
            teamName ?? parentCh?.teamName,
            teammateName,
            false,
            teammateParentId,
            teamUsesTmux,
          );
        } else {
          os.addAgent(id, undefined, undefined, undefined, undefined, folderName);
          if (teamName || teammateName || isTeamLead !== undefined) {
            os.setTeamInfo(id, teamName, teammateName, isTeamLead, undefined, teamUsesTmux);
          }
        }
        saveAgentSeats(os);
      } else if (msg.type === 'agentClosed') {
        const id = msg.id as number;
        visibleAgentIds.delete(id);
        setAgents((prev) => prev.filter((a) => a !== id));
        setSelectedAgent((prev) => (prev === id ? null : prev));
        setAgentTools((prev) => {
          if (!(id in prev)) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
        setAgentStatuses((prev) => {
          if (!(id in prev)) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
        setSubagentTools((prev) => {
          if (!(id in prev)) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
        // Remove all sub-agent characters belonging to this agent
        os.removeAllSubagents(id);
        setSubagentCharacters((prev) => prev.filter((s) => s.parentAgentId !== id));
        os.removeAgent(id);
      } else if (msg.type === 'existingAgents') {
        const incoming = msg.agents as number[];
        const meta = (msg.agentMeta || {}) as Record<
          number,
          { palette?: number; hueShift?: number; seatId?: string }
        >;
        const folderNames = (msg.folderNames || {}) as Record<number, string>;
        const projectDirs = (msg.projectDirs || {}) as Record<number, string>;
        const teamMeta = (msg.teamMeta || {}) as Record<
          number,
          {
            teamName?: string;
            agentName?: string;
            isTeamLead?: boolean;
            leadAgentId?: number;
            teamUsesTmux?: boolean;
          }
        >;
        const visibleIncoming = incoming.filter((id) => {
          const t = teamMeta[id];
          if (t?.leadAgentId !== undefined && visibleAgentIds.has(t.leadAgentId)) return true;
          if (!isMarvelTeamProject(projectDirs[id], folderNames[id])) return false;
          // Existing agents are replayed from persisted state after reload. Only restore
          // real Marvel identities; old generic sessions in the Marvel-Team folder used to
          // persist as folderName "Team" and looked like a live terminal.
          return isMarvelAgentName(t?.agentName) || t?.isTeamLead === true;
        });
        // Buffer agents until the first layout is loaded. On reconnect/reload the standalone
        // server sends layoutLoaded before existingAgents, so add immediately when ready.
        for (const id of visibleIncoming) {
          visibleAgentIds.add(id);
          const m = meta[id];
          const t = teamMeta[id];
          const pending = {
            id,
            palette: m?.palette,
            hueShift: m?.hueShift,
            seatId: m?.seatId,
            folderName: folderNames[id],
            projectDir: projectDirs[id],
            teamName: t?.teamName,
            agentName: t?.agentName,
            isTeamLead: t?.isTeamLead,
            leadAgentId: t?.leadAgentId,
            teamUsesTmux: t?.teamUsesTmux,
          };
          if (layoutReadyRef.current) {
            os.addAgent(
              pending.id,
              pending.palette,
              pending.hueShift,
              pending.seatId,
              true,
              pending.folderName,
            );
            if (pending.teamName || pending.agentName || pending.isTeamLead !== undefined) {
              os.setTeamInfo(
                pending.id,
                pending.teamName,
                pending.agentName,
                pending.isTeamLead,
                pending.leadAgentId,
                pending.teamUsesTmux,
              );
            }
          } else {
            pendingAgents.push(pending);
          }
        }
        setAgents((prev) => {
          const ids = new Set(prev);
          const merged = [...prev];
          for (const id of visibleIncoming) {
            if (!ids.has(id)) {
              merged.push(id);
            }
          }
          return merged.sort((a, b) => a - b);
        });
      } else if (msg.type === 'agentToolStart') {
        const id = msg.id as number;
        const toolId = msg.toolId as string;
        const status = msg.status as string;
        const permissionActive = msg.permissionActive as boolean | undefined;
        setAgentTools((prev) => {
          const list = prev[id] || [];
          if (list.some((t) => t.toolId === toolId)) return prev;
          return {
            ...prev,
            [id]: [
              ...list,
              { toolId, status, done: false, permissionWait: permissionActive || false },
            ],
          };
        });
        const toolName = (msg.toolName as string | undefined) ?? extractToolName(status);
        os.setAgentTool(id, toolName);
        os.setAgentActive(id, true);
        // Don't clear the permission bubble if the hook already confirmed permission is needed
        if (!permissionActive) {
          os.clearPermissionBubble(id);
        }
        // Create sub-agent character for Task/Agent tool subtasks.
        // agentToolStart for Task/Agent is always emitted via JSONL (with the stable
        // toolu_* id), never from the hook path — handlePreToolUse skips these tools.
        // In tmux / inline teams mode, Agent tool has run_in_background=true -- those
        // are handled via the independent teammate path (onTeammateDetected), not here.
        // runInBackground gates them out so we don't create ghost sub-agents for them.
        const runInBackground = msg.runInBackground as boolean | undefined;
        if (isSubagentToolName(toolName) && !runInBackground) {
          const label = status.startsWith('Subtask:') ? status.slice('Subtask:'.length).trim() : '';
          // EDC HQ: pass the dispatched subagent_type so the office can seat it in its department.
          const subagentType = msg.subagentType as string | undefined;
          const subId = os.addSubagent(id, toolId, subagentType, label);
          setSubagentCharacters((prev) => {
            if (prev.some((s) => s.id === subId)) return prev;
            return [
              ...prev,
              {
                id: subId,
                parentAgentId: id,
                parentToolId: toolId,
                label,
                agentType: subagentType,
              },
            ];
          });
        }
      } else if (msg.type === 'agentBriefingStart') {
        const id = msg.id as number;
        const summary = msg.summary as string | undefined;
        os.enqueueOwnerBriefing(id, summary);
      } else if (msg.type === 'agentToolDone') {
        const id = msg.id as number;
        const toolId = msg.toolId as string;
        setAgentTools((prev) => {
          const list = prev[id];
          if (!list) return prev;
          return {
            ...prev,
            [id]: list.map((t) => (t.toolId === toolId ? { ...t, done: true } : t)),
          };
        });
      } else if (msg.type === 'agentToolsClear') {
        const id = msg.id as number;
        setAgentTools((prev) => {
          if (!(id in prev)) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
        setSubagentTools((prev) => {
          if (!(id in prev)) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
        // Remove all sub-agent characters belonging to this agent.
        // Exception: team leads with inline teammates -- their sub-agents represent
        // real teammates and should only be removed by SubagentStop/subagentClear.
        const clearCh = os.characters.get(id);
        const hasInlineTeammates =
          clearCh?.teamName && clearCh?.isTeamLead && !clearCh?.teamUsesTmux;
        if (!hasInlineTeammates) {
          setSubagentCharacters((prev) => {
            const keep: SubagentCharacter[] = [];
            for (const sub of prev) {
              if (sub.parentAgentId !== id) {
                keep.push(sub);
                continue;
              }
              const holdKey = `${id}:${sub.parentToolId}`;
              if (sub.resultLabel || subagentResultHoldTimers.has(holdKey)) {
                keep.push(sub);
              } else {
                os.removeSubagent(id, sub.parentToolId);
              }
            }
            return keep;
          });
        }
        os.setAgentTool(id, null);
        os.clearPermissionBubble(id);
      } else if (msg.type === 'agentSelected') {
        const id = msg.id as number;
        setSelectedAgent(id);
      } else if (msg.type === 'agentStatus') {
        const id = msg.id as number;
        const status = msg.status as string;
        setAgentStatuses((prev) => {
          if (status === 'active') {
            if (!(id in prev)) return prev;
            const next = { ...prev };
            delete next[id];
            return next;
          }
          return { ...prev, [id]: status };
        });
        os.setAgentActive(id, status === 'active');
        if (status === 'waiting') {
          os.showWaitingBubble(id);
          playDoneSound();
        }
      } else if (msg.type === 'agentAnswer') {
        const id = msg.id as number;
        const summary = msg.summary as string;
        setAgentAnswers((prev) => ({ ...prev, [id]: summary }));
      } else if (msg.type === 'agentToolPermission') {
        const id = msg.id as number;
        setAgentTools((prev) => {
          const list = prev[id];
          if (!list) return prev;
          return {
            ...prev,
            [id]: list.map((t) => (t.done ? t : { ...t, permissionWait: true })),
          };
        });
        os.showPermissionBubble(id);
        playPermissionSound();
      } else if (msg.type === 'subagentToolPermission') {
        const id = msg.id as number;
        const parentToolId = msg.parentToolId as string;
        // Show permission bubble on the sub-agent character
        const subId = os.getSubagentId(id, parentToolId);
        if (subId !== null) {
          os.showPermissionBubble(subId);
        }
      } else if (msg.type === 'agentToolPermissionClear') {
        const id = msg.id as number;
        setAgentTools((prev) => {
          const list = prev[id];
          if (!list) return prev;
          const hasPermission = list.some((t) => t.permissionWait);
          if (!hasPermission) return prev;
          return {
            ...prev,
            [id]: list.map((t) => (t.permissionWait ? { ...t, permissionWait: false } : t)),
          };
        });
        os.clearPermissionBubble(id);
        // Also clear permission bubbles on all sub-agent characters of this parent
        for (const [subId, meta] of os.subagentMeta) {
          if (meta.parentAgentId === id) {
            os.clearPermissionBubble(subId);
          }
        }
      } else if (msg.type === 'subagentToolStart') {
        const id = msg.id as number;
        const parentToolId = msg.parentToolId as string;
        const toolId = msg.toolId as string;
        const status = msg.status as string;
        setSubagentTools((prev) => {
          const agentSubs = prev[id] || {};
          const list = agentSubs[parentToolId] || [];
          if (list.some((t) => t.toolId === toolId)) return prev;
          return {
            ...prev,
            [id]: { ...agentSubs, [parentToolId]: [...list, { toolId, status, done: false }] },
          };
        });
        // Update sub-agent character's tool and active state. The sub-agent was
        // created by an earlier agentToolStart from JSONL using the same (real)
        // parentToolId, so this lookup resolves.
        const subId = os.getSubagentId(id, parentToolId);
        if (subId !== null) {
          const subToolName = extractToolName(status);
          os.setAgentTool(subId, subToolName);
          os.setAgentActive(subId, true);
        }
      } else if (msg.type === 'subagentToolDone') {
        const id = msg.id as number;
        const parentToolId = msg.parentToolId as string;
        const toolId = msg.toolId as string;
        const resultSummary = msg.resultSummary as string | undefined;
        setSubagentTools((prev) => {
          const agentSubs = prev[id];
          if (!agentSubs) return prev;
          const list = agentSubs[parentToolId];
          if (!list) return prev;
          return {
            ...prev,
            [id]: {
              ...agentSubs,
              [parentToolId]: list.map((t) => (t.toolId === toolId ? { ...t, done: true } : t)),
            },
          };
        });
        if (resultSummary) {
          setSubagentCharacters((prev) =>
            prev.map((s) =>
              s.parentAgentId === id && s.parentToolId === parentToolId
                ? { ...s, resultLabel: resultSummary }
                : s,
            ),
          );
        }
      } else if (msg.type === 'subagentClear') {
        const id = msg.id as number;
        const parentToolId = msg.parentToolId as string;
        const resultSummary = msg.resultSummary as string | undefined;
        setSubagentTools((prev) => {
          const agentSubs = prev[id];
          if (!agentSubs || !(parentToolId in agentSubs)) return prev;
          const next = { ...agentSubs };
          delete next[parentToolId];
          if (Object.keys(next).length === 0) {
            const outer = { ...prev };
            delete outer[id];
            return outer;
          }
          return { ...prev, [id]: next };
        });
        const holdKey = `${id}:${parentToolId}`;
        if (resultSummary) {
          setSubagentCharacters((prev) =>
            prev.map((s) =>
              s.parentAgentId === id && s.parentToolId === parentToolId
                ? { ...s, resultLabel: resultSummary }
                : s,
            ),
          );
          const existingTimer = subagentResultHoldTimers.get(holdKey);
          if (existingTimer !== undefined) {
            window.clearTimeout(existingTimer);
          }
          const timer = window.setTimeout(() => {
            subagentResultHoldTimers.delete(holdKey);
            os.removeSubagent(id, parentToolId);
            setSubagentCharacters((prev) =>
              prev.filter((s) => !(s.parentAgentId === id && s.parentToolId === parentToolId)),
            );
          }, SUBAGENT_RESULT_DISPLAY_MS);
          subagentResultHoldTimers.set(holdKey, timer);
          return;
        }
        if (subagentResultHoldTimers.has(holdKey)) {
          return;
        }
        // Remove sub-agent character
        os.removeSubagent(id, parentToolId);
        setSubagentCharacters((prev) =>
          prev.filter((s) => !(s.parentAgentId === id && s.parentToolId === parentToolId)),
        );
      } else if (msg.type === 'characterSpritesLoaded') {
        const characters = msg.characters as Array<{
          down: string[][][];
          up: string[][][];
          right: string[][][];
        }>;
        console.log(`[Webview] Received ${characters.length} pre-colored character sprites`);
        setCharacterTemplates(characters);
      } else if (msg.type === 'floorTilesLoaded') {
        const sprites = msg.sprites as string[][][];
        console.log(`[Webview] Received ${sprites.length} floor tile patterns`);
        setFloorSprites(sprites);
      } else if (msg.type === 'wallTilesLoaded') {
        const sets = msg.sets as string[][][][];
        console.log(`[Webview] Received ${sets.length} wall tile set(s)`);
        setWallSprites(sets);
      } else if (msg.type === 'workspaceFolders') {
        const folders = msg.folders as WorkspaceFolder[];
        setWorkspaceFolders(folders);
      } else if (msg.type === 'settingsLoaded') {
        const soundOn = msg.soundEnabled as boolean;
        setSoundEnabled(soundOn);
        if (typeof msg.watchAllSessions === 'boolean') {
          setWatchAllSessions(msg.watchAllSessions as boolean);
        }
        if (typeof msg.alwaysShowLabels === 'boolean') {
          setAlwaysShowLabels(msg.alwaysShowLabels as boolean);
        }
        if (typeof msg.hooksEnabled === 'boolean') {
          setHooksEnabled(msg.hooksEnabled as boolean);
        }
        if (typeof msg.hooksInfoShown === 'boolean') {
          setHooksInfoShown(msg.hooksInfoShown as boolean);
        }
        if (Array.isArray(msg.externalAssetDirectories)) {
          setExternalAssetDirectories(msg.externalAssetDirectories as string[]);
        }
        if (typeof msg.lastSeenVersion === 'string') {
          setLastSeenVersion(msg.lastSeenVersion as string);
        }
        if (typeof msg.extensionVersion === 'string') {
          setExtensionVersion(msg.extensionVersion as string);
        }
      } else if (msg.type === 'externalAssetDirectoriesUpdated') {
        if (Array.isArray(msg.dirs)) {
          setExternalAssetDirectories(msg.dirs as string[]);
        }
      } else if (msg.type === 'furnitureAssetsLoaded') {
        try {
          const catalog = msg.catalog as FurnitureAsset[];
          const sprites = msg.sprites as Record<string, string[][]>;
          console.log(`📦 Webview: Loaded ${catalog.length} furniture assets`);
          // Build dynamic catalog immediately so getCatalogEntry() works when layoutLoaded arrives next
          buildDynamicCatalog({ catalog, sprites });
          setLoadedAssets({ catalog, sprites });
        } catch (err) {
          console.error(`❌ Webview: Error processing furnitureAssetsLoaded:`, err);
        }
      } else if (msg.type === 'agentTeamInfo') {
        const id = msg.id as number;
        os.setTeamInfo(
          id,
          msg.teamName as string | undefined,
          msg.agentName as string | undefined,
          msg.isTeamLead as boolean | undefined,
          msg.leadAgentId as number | undefined,
          msg.teamUsesTmux as boolean | undefined,
        );
        saveAgentSeats(os);
      } else if (msg.type === 'agentTokenUsage') {
        const id = msg.id as number;
        os.setAgentTokens(id, msg.inputTokens as number, msg.outputTokens as number);
      }
    };
    const unsubscribe = transport.onMessage(handler);
    transport.send({ type: 'webviewReady' });
    return () => {
      unsubscribe();
      for (const timer of subagentResultHoldTimers.values()) {
        window.clearTimeout(timer);
      }
      subagentResultHoldTimers.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getOfficeState]);

  return {
    agents,
    selectedAgent,
    agentTools,
    agentStatuses,
    agentAnswers,
    subagentTools,
    subagentCharacters,
    layoutReady,
    layoutWasReset,
    loadedAssets,
    workspaceFolders,
    externalAssetDirectories,
    lastSeenVersion,
    extensionVersion,
    watchAllSessions,
    setWatchAllSessions,
    alwaysShowLabels,
    hooksEnabled,
    setHooksEnabled,
    hooksInfoShown,
  };
}
