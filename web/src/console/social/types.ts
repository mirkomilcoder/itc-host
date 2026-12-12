/** Shapes returned by the gateway's /api/social routes (gateway/social.py). */
export type Presence = 'online' | 'idle' | 'dnd' | 'invisible' | 'offline';
export interface Level { n: number; key: string; name: string; xp: number; floor: number; next: number | null; perks: number }
export interface Card {
  gh_id: number; login: string; name: string; avatar: string; role: string; level: Level; streak: number;
  status_text: string; status_emoji: string; banner: string; decoration: string; name_fx: string; effect: string; frame: string;
  accent: string; accent2: string; badges: string[]; presence?: Presence; xp?: number;
  stack: string[]; banner_img: string;
}
export interface Profile {
  bio: string; status_text: string; status_emoji: string; presence: Exclude<Presence, 'offline'>;
  banner: string; decoration: string; name_fx: string; effect: string; frame: string; accent: string; accent2: string;
  stack: string[]; banner_img: string;
}
export type Kind = 'commit' | 'deploy' | 'project' | 'service' | 'database';
export interface Stats {
  totals: Record<Kind, number>; active_days: number; streak: number; longest: number; xp: number; messages: number; today: number;
  level: Level;
  challenges: number; champion_weeks: number; night: number; uptime_days: number;
}
export type Days = Record<string, Partial<Record<Kind, number>>>;
export interface Catalog {
  levels: { n: number; xp: number; key: string; name: string }[];
  banners: Record<string, number>; decorations: Record<string, number>; name_fx: Record<string, number>; effects: Record<string, number>; frames: Record<string, number>;
  accent: number; theme: number; xp: Record<string, number>; channels: string[]; star: string;
  custom_banner: number; banner_max: number; stack: string[]; stack_max: number;
}
export interface Me { card: Card; profile: Profile; stats: Stats; days: Days; catalog: Catalog; github: { linked: boolean; synced_at: number | null; ok: boolean | null } }
export interface PubService { name: string; env: string; type: string | null; url: string | null; state: string | null; deployed: number | null;
  health: 'up' | 'down' | 'stopped' | null; uptime: number | null }
export interface PubProject {
  id: number; name: string; description: string; created_at: number; owner: { gh_id: number; login: string; name: string; avatar: string };
  services: PubService[]; stars: number; starred: boolean; stars_week: number;
}
export interface UserPage {
  card: Card; bio: string; stats: Stats; days: Days; presence: Presence; joined: number; last_seen: number | null; projects: PubProject[]; me: boolean;
}
export interface Reaction { e: string; ids: number[] }
export interface Msg { id: number; ch: string; author: number; body: string; reply_to: number | null; ts: number; edited: number | null; deleted: boolean; stars: number[] }
/** A private two-person conversation: the other person and the newest message. */
export interface Dm { ch: string; peer: number; last: { id: number; author: number; body: string; ts: number; deleted: boolean } }
export interface FeedItem {
  id: number; gh_id: number; kind: 'deploy' | 'project' | 'service' | 'database'; target: string; project: string | null; public: boolean;
  ts: number; state?: string | null; url?: string | null; reactions: Reaction[];
}
export interface Challenge { key: string; title: string; goal: number; n: number; done: boolean }
export interface Challenges { week: string; ends: number; items: Challenge[]; champion: boolean; xp: number; champions: Card[] }
