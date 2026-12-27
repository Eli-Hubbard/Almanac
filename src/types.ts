export type ViewId = 'desk' | 'calendar' | 'inbox' | 'tasks' | 'notes' | 'files' | 'mindmap';

export type AgentId = 'inbox' | 'calendar' | 'course';

export type EventCategory =
  | 'class'
  | 'extracurricular'
  | 'study'
  | 'free'
  | 'exam'
  | 'personal';

export interface Course {
  id: string;
  code: string; // e.g. "CALC 240"
  name: string;
  instructor: string;
  room: string;
  days: number[]; // 0=Sun .. 6=Sat
  startMin: number; // minutes from midnight
  endMin: number;
}

export interface CalendarEvent {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD
  startMin: number;
  endMin: number;
  category: EventCategory;
  courseId?: string;
  location?: string;
  notes?: string;
  source?: 'manual' | 'agent' | 'ics' | 'feed' | 'recurring' | 'google';
  recurringDays?: number[]; // optional weekly pattern 0-6
  feedId?: string;
  sourceUid?: string;
  googleEventId?: string;
}

export type CalendarFeedKind = 'canvas' | 'google' | 'apple' | 'outlook' | 'other';

export interface CalendarFeed {
  id: string;
  label: string;
  url: string;
  kind: CalendarFeedKind;
  enabled: boolean;
  importAssignmentsAsTasks: boolean;
  lastSyncedAt?: string;
  lastEventCount?: number;
  lastError?: string | null;
}

export type EmailBucket = 'reply' | 'classes' | 'campus' | 'fyi' | 'done';

export interface EmailMessage {
  id: string;
  from: string;
  fromEmail: string;
  role?: 'professor' | 'ta' | 'advisor' | 'club' | 'classmate' | 'admin' | 'newsletter';
  subject: string;
  body: string;
  receivedAt: string; // ISO string
  courseId?: string;
  unread: boolean;
  snoozedUntil?: string | null;
  done?: boolean;
  replied?: boolean;
  sentReplies?: Array<{ body: string; sentAt: string }>;
  source?: 'sample' | 'manual' | 'gmail';
  gmailMessageId?: string;
  gmailThreadId?: string;
  gmailRfcMessageId?: string;
  isBulk?: boolean;
  // Computed by Postmaster agent
  bucket?: EmailBucket;
  needsReply?: boolean;
  urgencyScore?: number; // 0..100
  summary?: string;
  bullets?: string[];
  reason?: string;
  detectedDue?: string | null; // YYYY-MM-DD
  detectedEvent?: {
    title: string;
    date: string;
    startMin: number;
    endMin: number;
    location?: string;
  } | null;
  suggestedTaskTitle?: string | null;
}

export type TaskStatus = 'todo' | 'in_progress' | 'waiting' | 'done';
export type TaskPriority = 'high' | 'normal' | 'low';

export interface Subtask {
  id: string;
  title: string;
  done: boolean;
}

export interface TaskItem {
  id: string;
  title: string;
  courseId?: string;
  dueDate: string | null; // YYYY-MM-DD
  dueTime?: string | null; // HH:MM
  estMinutes: number;
  priority: TaskPriority;
  status: TaskStatus;
  notes?: string;
  subtasks: Subtask[];
  sourceEmailId?: string;
  sourceFeedUid?: string;
  scheduledEventId?: string;
  createdAt: string;
  completedAt?: string;
}

export interface NoteItem {
  id: string;
  title: string;
  courseId?: string;
  folderPath?: string; // nested Obsidian-style folder, e.g. "School/MATH 4065" ("" = root)
  vaultPath?: string; // full relative path inside local vault, e.g. "School/MATH 4065/Notes.md"
  content: string;
  updatedAt: string;
  pinned?: boolean;
  tags: string[];
  summary?: string[];
}

export type FileKind = 'syllabus' | 'slides' | 'reading' | 'problem_set' | 'lab' | 'handout';

export interface ClassFile {
  id: string;
  name: string;
  courseId?: string;
  folderPath?: string; // nested Obsidian-style folder ("" = root)
  vaultPath?: string; // full relative path inside local vault
  kind: FileKind;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
  note?: string;
  pinned?: boolean;
  hasBlob: boolean; // stored in IndexedDB under file id (or read on demand from local vault handle)
  generatedContent?: string; // fallback text for pre-seeded sample downloads
}

export type VaultMode = 'browser' | 'disk' | 'imported';

export interface LocalVaultInfo {
  supported: boolean;
  connected: boolean;
  mode: VaultMode;
  name: string;
  needsPermission: boolean;
  lastSyncedAt?: string;
  noteCount: number;
  fileCount: number;
  folderCount: number;
}

export interface SchedulePreferences {
  dayStartMin: number; // e.g. 420 (7:00 AM)
  dayEndMin: number; // e.g. 1320 (10:00 PM)
  bufferMin: number; // e.g. 15
  maxBlockMin: number; // e.g. 90
  dailyFreeTargetMin: number; // e.g. 120
  lunchStartMin: number; // 750 (12:30 PM)
  lunchEndMin: number; // 795 (1:15 PM)
  dinnerStartMin: number; // 1095 (6:15 PM)
  dinnerEndMin: number; // 1140 (7:00 PM)
}

export type ThemeMode = 'light' | 'dark' | 'system';

export type ThemePackId = 'almanac' | 'oxford' | 'botanical' | 'plum' | 'amber' | 'mono';

export interface AgentSettings {
  notificationsEnabled: boolean;
  aiApiKey: string; // Optional Gemini API key stored only in localStorage
  aiModel: string;
  studentName: string;
  termLabel: string;
  sprintLabel: string;
  theme?: ThemeMode;
  themePack?: ThemePackId;
  showAssistants?: boolean;
  completedTaskPolicy?: 'midnight' | 'immediate' | 'keep';
}

export interface ProposedBlock {
  id: string;
  title: string;
  date: string;
  startMin: number;
  endMin: number;
  category: EventCategory;
  courseId?: string;
  location?: string;
  reason: string;
  taskId?: string;
}

export interface AgentMessage {
  id: string;
  agent: AgentId;
  role: 'user' | 'agent';
  text: string;
  timestamp: string;
  proposedBlocks?: ProposedBlock[];
  suggestedTasks?: Array<{
    title: string;
    courseId?: string;
    dueDate: string | null;
    estMinutes: number;
    priority: TaskPriority;
  }>;
  emailAction?: {
    emailId: string;
    label: string;
  };
  applied?: boolean;
}

export interface AlmanacState {
  version: number;
  courses: Course[];
  events: CalendarEvent[];
  calendarFeeds?: CalendarFeed[];
  emails: EmailMessage[];
  tasks: TaskItem[];
  notes: NoteItem[];
  files: ClassFile[];
  vaultFolders?: string[];
  schedulePrefs: SchedulePreferences;
  agentSettings: AgentSettings;
  agentMessages: AgentMessage[];
  dismissedAlerts: string[];
  mutedSenders?: string[];
  lastPlanDate?: string;
}
