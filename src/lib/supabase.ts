import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { AlmanacState } from '../types';

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? '';
const SUPABASE_PUBLISHABLE_KEY =
  (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined)?.trim() ?? '';

export const isSupabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;

export const STORAGE_BUCKET = 'almanac-files';

export interface CloudWorkspaceRow {
  user_id: string;
  data: AlmanacState;
  revision: number;
  updated_at: string;
}

function sanitizeForCloud(state: AlmanacState): AlmanacState {
  // Never store local-only Gemini API keys in the cloud database; trim oversized email bodies
  const emails = state.emails.map((e) =>
    e.source === 'gmail' && e.body.length > 8000
      ? { ...e, body: `${e.body.slice(0, 8000)}\n…[trimmed]` }
      : e
  );
  return {
    ...state,
    emails,
    agentSettings: {
      ...state.agentSettings,
      aiApiKey: '',
    },
    agentMessages: state.agentMessages.slice(-40),
    dismissedAlerts: state.dismissedAlerts.slice(-30),
  };
}

export async function fetchCloudWorkspace(userId: string): Promise<CloudWorkspaceRow | null> {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('almanac_workspaces')
    .select('user_id, data, revision, updated_at')
    .eq('user_id', userId)
    .abortSignal(AbortSignal.timeout(10_000))
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as CloudWorkspaceRow | null) ?? null;
}

export async function upsertCloudWorkspace(
  userId: string,
  state: AlmanacState,
  revision: number
): Promise<CloudWorkspaceRow> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const payload = {
    user_id: userId,
    data: sanitizeForCloud(state),
    revision: Math.max(1, revision),
  };
  const { data, error } = await supabase
    .from('almanac_workspaces')
    .upsert(payload, { onConflict: 'user_id' })
    .select('user_id, data, revision, updated_at')
    .abortSignal(AbortSignal.timeout(12_000))
    .single();
  if (error) throw new Error(error.message);
  return data as CloudWorkspaceRow;
}

export async function uploadCloudFile(
  userId: string,
  fileId: string,
  blob: Blob,
  contentType?: string
): Promise<void> {
  if (!supabase) return;
  const path = `${userId}/${fileId}`;
  const { error } = await supabase.storage.from(STORAGE_BUCKET).upload(path, blob, {
    upsert: true,
    contentType: contentType || blob.type || 'application/octet-stream',
  });
  if (error) throw new Error(error.message);
}

export async function downloadCloudFile(userId: string, fileId: string): Promise<Blob | null> {
  if (!supabase) return null;
  const path = `${userId}/${fileId}`;
  const { data, error } = await supabase.storage.from(STORAGE_BUCKET).download(path);
  if (error) return null;
  return data ?? null;
}

export async function deleteCloudFile(userId: string, fileId: string): Promise<void> {
  if (!supabase) return;
  const path = `${userId}/${fileId}`;
  await supabase.storage.from(STORAGE_BUCKET).remove([path]).catch(() => undefined);
}
