import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// fileWatcher.ts does `import * as vscode from 'vscode'` at module load; stub it the
// same way fileWatcherDismissal.test.ts does so the module loads under vitest.
vi.mock('vscode', () => ({
  window: {
    activeTerminal: undefined,
    terminals: [],
  },
}));

import { AgentStateStore } from '../src/agentStateStore.js';
import { EXTERNAL_STALE_CHECK_INTERVAL_MS, EXTERNAL_STANDBY_TTL_MS } from '../src/constants.js';
import { setAgentRemovalCallback, startStaleExternalAgentCheck } from '../src/fileWatcher.js';
import type { AgentState } from '../src/types.js';

/**
 * Regression coverage for the standby-external-agent leak: SessionEnd (agentRuntime.ts)
 * keeps an external agent visible as isWaiting=true standby instead of removing it, so
 * startStaleExternalAgentCheck is the ONLY thing that ever prunes it under hooks mode.
 * Before this fix, the check returned early whenever hooks were active — a standby
 * external agent lived for the life of the server.
 */
describe('startStaleExternalAgentCheck — standby TTL under hooks mode', () => {
  let agents: AgentStateStore;
  let knownJsonlFiles: Set<string>;
  let hooksEnabledRef: { current: boolean };
  let removed: number[];

  function makeExternalAgent(id: number, overrides: Partial<AgentState> = {}): AgentState {
    return {
      id,
      sessionId: `sess-${id}`,
      terminalRef: undefined,
      isExternal: true,
      projectDir: '/tmp/project',
      jsonlFile: '/tmp/project/nonexistent.jsonl',
      fileOffset: 0,
      lineBuffer: '',
      activeToolIds: new Set(),
      activeToolStatuses: new Map(),
      activeToolNames: new Map(),
      activeSubagentToolIds: new Map(),
      activeSubagentToolNames: new Map(),
      backgroundAgentToolIds: new Set(),
      isWaiting: false,
      permissionSent: false,
      hadToolsInTurn: false,
      hookDelivered: true,
      lastDataAt: Date.now(),
      linesProcessed: 0,
      seenUnknownRecordTypes: new Set(),
      inputTokens: 0,
      outputTokens: 0,
      ...overrides,
    };
  }

  beforeEach(() => {
    vi.useFakeTimers();
    agents = new AgentStateStore();
    knownJsonlFiles = new Set();
    hooksEnabledRef = { current: true };
    removed = [];
    setAgentRemovalCallback((id) => {
      removed.push(id);
      agents.delete(id);
    });
  });

  afterEach(() => {
    setAgentRemovalCallback(null);
    vi.useRealTimers();
  });

  it('prunes a standby external agent once it has been idle past the TTL', () => {
    const agent = makeExternalAgent(1, {
      isWaiting: true,
      lastDataAt: Date.now(),
    });
    agents.set(1, agent);

    const timer = startStaleExternalAgentCheck(agents, knownJsonlFiles, hooksEnabledRef);

    // Just past the TTL, still well inside one check interval — advance past both.
    vi.advanceTimersByTime(EXTERNAL_STANDBY_TTL_MS + EXTERNAL_STALE_CHECK_INTERVAL_MS);

    expect(removed).toEqual([1]);
    expect(agents.has(1)).toBe(false);

    clearInterval(timer);
  });

  it('does NOT remove a standby external agent before the TTL elapses', () => {
    const agent = makeExternalAgent(2, {
      isWaiting: true,
      lastDataAt: Date.now(),
    });
    agents.set(2, agent);

    const timer = startStaleExternalAgentCheck(agents, knownJsonlFiles, hooksEnabledRef);

    // One check interval, but well short of the TTL.
    vi.advanceTimersByTime(EXTERNAL_STALE_CHECK_INTERVAL_MS);

    expect(removed).toEqual([]);
    expect(agents.has(2)).toBe(true);

    clearInterval(timer);
  });

  it('does NOT remove an external agent that is active (not standby) under hooks mode, no matter how old lastDataAt is', () => {
    const agent = makeExternalAgent(3, {
      isWaiting: false,
      lastDataAt: Date.now() - (EXTERNAL_STANDBY_TTL_MS + 60_000),
    });
    agents.set(3, agent);

    const timer = startStaleExternalAgentCheck(agents, knownJsonlFiles, hooksEnabledRef);
    vi.advanceTimersByTime(EXTERNAL_STALE_CHECK_INTERVAL_MS);

    expect(removed).toEqual([]);
    expect(agents.has(3)).toBe(true);

    clearInterval(timer);
  });
});
