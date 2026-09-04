export type TeamSeatZone =
  | 'HUB'
  | 'ENGINEERING'
  | 'MARKET'
  | 'QUANT'
  | 'DATACENTER'
  | 'SECURITY'
  | 'QA'
  | 'OPS'
  | 'TRAINING';

export interface TeamAgentIdentity {
  agentName: string;
  displayName: string;
  role: string;
  roleLabel: string;
  seatZone: TeamSeatZone;
  summary: string;
  sortOrder: number;
}

const MARVEL_AGENT_IDENTITIES: Record<string, TeamAgentIdentity> = {
  'fury-orch': {
    agentName: 'fury-orch',
    displayName: 'FURY',
    role: 'Orchestrator',
    roleLabel: 'FURY / ORCH',
    seatZone: 'HUB',
    summary: 'Routes the mission, splits work, and merges teammate results.',
    sortOrder: 0,
  },
  'strange-pm': {
    agentName: 'strange-pm',
    displayName: 'STRANGE',
    role: 'Product Manager',
    roleLabel: 'STRANGE / PM',
    seatZone: 'OPS',
    summary: 'Turns goals into scope, tradeoffs, plans, and acceptance criteria.',
    sortOrder: 1,
  },
  'shuri-design': {
    agentName: 'shuri-design',
    displayName: 'SHURI',
    role: 'Design',
    roleLabel: 'SHURI / DESIGN',
    seatZone: 'MARKET',
    summary: 'Shapes UI flows, component behavior, copy, and design polish.',
    sortOrder: 2,
  },
  'peter-fe': {
    agentName: 'peter-fe',
    displayName: 'PETER',
    role: 'Frontend',
    roleLabel: 'PETER / FRONTEND',
    seatZone: 'ENGINEERING',
    summary: 'Builds React/webview screens, interactions, and client state.',
    sortOrder: 3,
  },
  'thor-be': {
    agentName: 'thor-be',
    displayName: 'THOR',
    role: 'Backend',
    roleLabel: 'THOR / BACKEND',
    seatZone: 'ENGINEERING',
    summary: 'Owns APIs, server flow, runtime state, and integration seams.',
    sortOrder: 4,
  },
  'hawkeye-qa': {
    agentName: 'hawkeye-qa',
    displayName: 'HAWKEYE',
    role: 'QA',
    roleLabel: 'HAWKEYE / QA',
    seatZone: 'TRAINING',
    summary: 'Verifies behavior, catches regressions, and calls out test gaps.',
    sortOrder: 5,
  },
  'tony-tl': {
    agentName: 'tony-tl',
    displayName: 'TONY',
    role: 'Tech Lead',
    roleLabel: 'TONY / TL',
    seatZone: 'HUB',
    summary: 'Reviews architecture, risk, implementation quality, and decisions.',
    sortOrder: 6,
  },
  'natasha-ux': {
    agentName: 'natasha-ux',
    displayName: 'NATASHA',
    role: 'UX Research',
    roleLabel: 'NATASHA / UX',
    seatZone: 'MARKET',
    summary: 'Checks user intent, task paths, accessibility, and usability risks.',
    sortOrder: 7,
  },
  'pepper-ba': {
    agentName: 'pepper-ba',
    displayName: 'PEPPER',
    role: 'Business Analyst',
    roleLabel: 'PEPPER / BA',
    seatZone: 'MARKET',
    summary: 'Clarifies business rules, stakeholders, constraints, and outcomes.',
    sortOrder: 8,
  },
  'vision-data': {
    agentName: 'vision-data',
    displayName: 'VISION',
    role: 'Data',
    roleLabel: 'VISION / DATA',
    seatZone: 'DATACENTER',
    summary: 'Defines metrics, experiments, analysis, and evidence checks.',
    sortOrder: 9,
  },
  'rhodey-ops': {
    agentName: 'rhodey-ops',
    displayName: 'RHODEY',
    role: 'Ops',
    roleLabel: 'RHODEY / OPS',
    seatZone: 'QA',
    summary: 'Handles release, CI, deployability, reliability, and runbooks.',
    sortOrder: 10,
  },
};

const MARVEL_PROJECT_PATH = '/Users/BALL/Work/01_Projects/AI/Marvel-Team';
const MARVEL_PROJECT_HASH = '-Users-BALL-Work-01-Projects-AI-Marvel-Team';

function normalizeAgentName(agentName: string | undefined | null): string {
  return (agentName ?? '').trim().toLowerCase();
}

export function getTeamAgentIdentity(
  agentName: string | undefined | null,
): TeamAgentIdentity | null {
  return MARVEL_AGENT_IDENTITIES[normalizeAgentName(agentName)] ?? null;
}

export function getMarvelAgentRoster(): TeamAgentIdentity[] {
  return Object.values(MARVEL_AGENT_IDENTITIES).sort((a, b) => a.sortOrder - b.sortOrder);
}

export function isMarvelAgentName(agentName: string | undefined | null): boolean {
  return getTeamAgentIdentity(agentName) !== null;
}

export function isMarvelTeamProject(
  projectDir: string | undefined | null,
  folderName?: string | undefined,
): boolean {
  if (folderName === 'Marvel-Team') return true;
  if (!projectDir) return false;
  return (
    projectDir === MARVEL_PROJECT_PATH ||
    projectDir.endsWith('/Marvel-Team') ||
    projectDir.includes(MARVEL_PROJECT_HASH)
  );
}

export function getTeamRoleLabel(
  agentName: string | undefined | null,
  isTeamLead?: boolean,
): string | null {
  const identity = getTeamAgentIdentity(agentName);
  if (identity) return identity.roleLabel;
  return isTeamLead ? 'LEAD' : agentName || null;
}

export function getTeamSeatZone(
  agentName: string | undefined | null,
  isTeamLead?: boolean,
): TeamSeatZone | null {
  const identity = getTeamAgentIdentity(agentName);
  if (identity) return identity.seatZone;
  return isTeamLead ? 'HUB' : null;
}
