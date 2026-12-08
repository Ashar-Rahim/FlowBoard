/**
 * Domain types for the UI. Most come straight from the generated OpenAPI schema
 * (`npm run gen:api`). A few endpoints are hand-written DRF actions that the schema
 * describes loosely; those shapes are declared here by hand and marked so.
 */
import type { components } from './schema';

type S = components['schemas'];

/** A response object: every field is present (DRF always serialises them all). */
type Read<T> = { -readonly [K in keyof T]-?: T[K] };

/** Appearance choices saved to the account (Settings → Appearance). */
export interface UserPreferences {
  theme?: 'light' | 'dark' | 'system';
  density?: 'comfortable' | 'compact';
  reduce_motion?: boolean;
  /** Label swatches get a pattern too, so colour is never the only cue. */
  label_patterns?: boolean;
}
export type User = Omit<Read<S['Me']>, 'preferences'> & { preferences: UserPreferences };
export type UserSummary = Read<S['UserSummary']>;
export type Workspace = Read<S['Workspace']>;
export type Board = Read<S['Board']>;
export type BoardVisibility = S['VisibilityEnum'];
export type BoardGradientKey = S['BackgroundGradientEnum'];
export type Card = Read<S['Card']>;
export type List = Read<S['List']>;
export type Label = Read<S['Label']>;
export type Notification = Read<S['Notification']>;
export type DatedCard = Read<S['DatedCard']>;
export type TaskItem = Read<S['TaskItem']>;
export type Tasks = { cards: DatedCard[]; checklist_items: TaskItem[] };
export type Priority = S['PriorityEnum'];
export type ChecklistItem = Read<S['ChecklistItem']>;
export type Checklist = Omit<Read<S['Checklist']>, 'items'> & { items: ChecklistItem[] };
export type Attachment = Read<S['Attachment']>;
export type Comment = Read<S['Comment']>;
export type Dependency = Read<S['Dependency']>;
/** Nested objects are fully populated by the API, so they get the same `Read` treatment. */
export type CardDetail = Omit<Read<S['CardDetail']>, 'checklists' | 'attachments' | 'blocked_by' | 'blocks'> & {
  checklists: Checklist[];
  attachments: Attachment[];
  blocked_by: Dependency[];
  blocks: Dependency[];
};
export type Activity = Read<S['Activity']>;
export type TimeEntry = Read<S['TimeEntry']>;
export type CustomFieldType = S['CustomFieldDefTypeEnum'];
export type LabelColor = S['ColorEnum'];
export type Mirror = Read<S['Mirror']> & { card: Card };
export type ShareLink = Read<S['ShareLink']>;
export type Rule = Read<S['Rule']>;
export type Dashboard = Read<S['Dashboard']>;
export type CumulativeFlow = Read<S['CumulativeFlow']>;
export type CycleTime = Read<S['CycleTime']>;
export type Workload = Read<S['Workload']>;
export type Timeline = Read<S['Timeline']>;
export type CalendarData = Read<S['Calendar']>;
export type DatedItem = Read<S['DatedItem']>;
export type TableCard = Read<S['TableCard']>;

/** Dropdown options: `{choices: [{id, label, color}]}`; rating: `{max}`; currency: `{code}`. */
export interface CustomFieldDef extends Omit<Read<S['CustomFieldDef']>, 'options'> {
  options: { choices?: { id: string; label: string; color?: string }[]; max?: number; code?: string; expression?: string; decimals?: number } | null;
}

export type BoardRole = 'admin' | 'member' | 'observer';
export interface BoardMember {
  user: UserSummary;
  role: BoardRole;
  created_at: string;
}

export type WorkspaceRole = 'admin' | 'member' | 'guest';

export interface Page<T> {
  count: number;
  next: string | null;
  previous: string | null;
  results: T[];
}

export interface CursorPage<T> {
  next: string | null;
  previous: string | null;
  results: T[];
}

export type LoginResponse =
  | { access: string; user: User; '2fa_required'?: undefined }
  | { '2fa_required': true; challenge_token: string };

export interface OAuthStart {
  authorization_url: string;
  state: string;
}

// ---- hand-written: the schema types these actions as `Workspace` ----

/** GET /workspaces/{id}/members/ */
export interface Membership {
  user: UserSummary;
  role: WorkspaceRole;
  created_at: string;
}

/** GET/POST /workspaces/{id}/collections/ */
export interface Collection {
  id: string;
  workspace_id: string;
  name: string;
  created_at: string;
}

/** POST /workspaces/{id}/invitations/ (the link is only in the create response). */
export interface Invitation {
  id: string;
  workspace_id: string;
  email: string;
  role: WorkspaceRole;
  invited_by_id: string;
  expires_at: string;
  accepted_at: string | null;
  created_at: string;
  link?: string;
}

/** GET /search/ is page-number paginated (the schema says a bare array). */
export type SearchResult = Read<S['SearchResult']>;

/** GET /boards/{id}/full/ (the schema says `Board`). */
export interface BoardFull {
  board: Board;
  labels: Label[];
  members: BoardMember[];
  custom_fields: CustomFieldDef[];
  lists: List[];
  cards: Card[];
  mirrors: Mirror[];
  seq: number;
}
export type SavedSearch = Read<S['SavedSearch']>;

// ---- workspace admin console ----

export type AdminMember = Read<S['AdminMember']>;
export type AuditEntry = Read<S['AuditLog']>;
export type DataExport = Read<S['DataExport']>;
export type PublicBoardRow = Read<S['PublicBoard']>;
export type Insights = Read<S['Insights']>;
export type PublicBoardPolicy = 'admins' | 'members' | 'nobody';
export type WorkspaceIntegration = 'outgoing_webhooks' | 'incoming_webhooks' | 'ai';
/** GET/PATCH /workspaces/{id}/settings/ (the schema types the lists as `unknown`). */
export interface WorkspacePolicies {
  workspace_id: string;
  allowed_email_domains: string[];
  public_boards: PublicBoardPolicy;
  attachments_enabled: boolean;
  attachment_max_bytes: number | null;
  attachment_allowed_types: string[];
  integrations: WorkspaceIntegration[];
  server_max_attachment_bytes: number;
  updated_at: string;
  updated_by_id: string | null;
}
