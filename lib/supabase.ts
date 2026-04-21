import { createClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

export type DayEntry = {
  id?: number;
  log_date: string;      // ISO yyyy-mm-dd
  count: number;
  quota: number;
  note?: string;
  created_at?: string;
  updated_at?: string;
};

export type Settings = {
  daily_quota: number;
};
