export interface Pagination {
  page: number;
  per_page: number;
  items_count?: number;
  total_items?: number;
  total_pages?: number;
  has_next_page?: boolean;
  has_prev_page?: boolean;
  next_page?: number | null;
  prev_page?: number | null;
}

export interface ComicCard {
  id: string;
  title: string;
  kind: "manga" | "manhwa" | "manhua" | string;
  status?: string | null;
  content_rating?: string | null;
  rating: number;
  poster?: string | null;
  synopsis?: string | null;
  languages: string[];
  latest_chapter?: number | null;
  updated_at?: string | null;
}

export interface NameSlug {
  name: string;
  slug: string;
}

export interface ComicDetail extends ComicCard {
  alt_titles: string[];
  year?: number | null;
  rating_count?: number | null;
  follows_total?: number | null;
  authors: string[];
  artists: string[];
  genres: NameSlug[];
  tags: NameSlug[];
}

export interface Chapter {
  id: string;
  number: number | null;
  volume: number | null;
  title: string;
  lang: string;
  group?: string | null;
  date?: string | null;
  votes?: number | null;
}

export interface ChapterGroup {
  lang: string;
  chapters: Chapter[];
}

export interface ReadPage {
  page: number;
  url: string;
  width?: number | null;
  height?: number | null;
}

export interface ReadChapter {
  chapter_id: string;
  number: number | null;
  title: string;
  lang: string;
  total_pages: number;
  pages: ReadPage[];
}

export interface CatalogFilters {
  options: {
    release_types?: string[];
    statuses?: string[];
    formats?: string[];
    sorts?: string[];
    sort_orders?: string[];
    popular_periods?: string[];
  };
  genres: NameSlug[];
}

export interface SessionInfo {
  uid: string | null;
  role: "guest" | "user" | "admin";
}

export interface ApiListResponse<T> {
  data: T[];
  pagination?: Pagination | null;
}

export interface ProfileVisibility {
  show_history: boolean;
  show_library: boolean;
  show_activity: boolean;
}

export interface ProfileStats {
  saved: number;
  reading: number;
  completed: number;
}

export interface Profile {
  display_name: string;
  username: string;
  bio: string;
  avatar_url: string;
  created_at: number | null;
  updated_at: number | null;
  visibility: ProfileVisibility;
  stats: ProfileStats;
}

export interface ProfileInput {
  display_name?: string;
  username?: string;
  bio?: string;
  avatar_url?: string;
  visibility?: Partial<ProfileVisibility>;
}

export type LibraryStatus = "planning" | "reading" | "paused" | "completed" | "dropped";

export interface LibraryEntry {
  comic_id: string;
  title: string;
  poster: string;
  type: string;
  status: LibraryStatus;
  saved_at: number;
  updated_at: number;
}

export interface HistoryEntry {
  comic_id: string;
  title: string;
  poster: string;
  chapter_id: string;
  chapter_label: string;
  lang: string;
  page: number;
  page_count: number;
  updated_at: number;
}

export interface HistoryInput {
  comic_id: string;
  chapter_id: string;
  page?: number;
  page_count?: number;
  client_updated_at?: number;
}

export interface ReaderPreferences {
  page_gap: "none" | "small" | "medium" | "large";
  auto_scroll: boolean;
  auto_scroll_speed: number;
  fit_width: boolean;
}

export interface NotificationItem {
  id: string;
  kind: string;
  body: string;
  link: string | null;
  created_at: number;
  read: boolean;
}

export interface Announcement {
  id: string;
  title: string;
  body: string;
  link: string | null;
  status?: string;
  created_at?: number;
  createdAt?: number;
  updatedAt?: number;
}

export interface PublicProfile {
  username: string;
  display_name: string;
  bio: string;
  avatar_url: string;
  member_since: number | null;
  stats: ProfileStats;
  show_history: boolean;
}

export interface ActivityItem {
  comic_id: string;
  title: string;
  poster: string;
  chapter_label: string;
  lang: string;
  updated_at: number;
}

export interface AdminAccount {
  uid: string;
  email: string | null;
  email_verified: boolean;
  disabled: boolean;
  created_at: number | null;
  last_login_at: number | null;
  providers: string[];
  sessions_valid_since: number | null;
  username: string | null;
  display_name: string | null;
}

export interface AdminAuditEntry {
  key: string;
  at: number;
  admin: string;
  action: string;
  target: string | null;
  detail: Record<string, unknown>;
}

export interface AdminOverview {
  upstream: { count: number | null; limit: number; database: string };
  accounts_total: number;
  announcements: { active: number; total: number };
  curated_items: number;
  recent_actions: AdminAuditEntry[];
}

export interface CurationItem {
  comic_id: string;
  position: number;
  added_at: number;
}

export interface AdminAnnouncement {
  id: string;
  title: string;
  body: string;
  link: string | null;
  status: "active" | "archived";
  created_at: number | null;
  updated_at: number | null;
}

export interface AdminUsersPage {
  data: AdminAccount[];
  next_page_token: string | null;
}

export interface AnnouncementPayload {
  title?: string;
  body?: string;
  link?: string;
  status?: "active" | "archived";
}

export type DiscussionType = "post" | "review" | "recommendation";
export type DiscussionContext = "community" | "comic" | "chapter";
export type ContentStatus = "published" | "removed" | "deleted";
export type ReportReason = "spoiler" | "spam" | "harassment" | "other";
export type ReportStatus = "open" | "actioned" | "dismissed";
export type ReportTarget = "discussion" | "reply";

export interface ContentAuthor {
  username: string;
  display_name: string;
  avatar_url: string;
}

export interface ComicSnapshot {
  id: string;
  title: string;
  poster: string;
  kind: string | null;
  status: string | null;
  latest_chapter: number | null;
}

export interface Discussion {
  id: string;
  type: DiscussionType;
  context: DiscussionContext;
  comic_id: string | null;
  chapter_id: string | null;
  comic: ComicSnapshot | null;
  title: string;
  body: string;
  spoiler: boolean;
  status: ContentStatus;
  author: ContentAuthor;
  created_at: number | null;
  updated_at: number | null;
  edited: boolean;
  edited_at: number | null;
  reply_count: number;
  mine: boolean;
}

export interface ReplyTarget {
  id: string;
  display_name: string;
}

export interface Reply {
  id: string;
  body: string;
  spoiler: boolean;
  status: ContentStatus;
  author: ContentAuthor;
  reply_to: ReplyTarget | null;
  created_at: number | null;
  updated_at: number | null;
  edited: boolean;
  edited_at: number | null;
  mine: boolean;
  reply_count?: number;
}

export interface DiscussionPage {
  data: Discussion[];
  count: number;
  next_cursor: string | null;
  context: DiscussionContext;
  type: DiscussionType | null;
  comic_id: string | null;
  chapter_id: string | null;
}

export interface ReplyPage {
  data: Reply[];
  count: number;
  next_cursor: string | null;
  reply_count: number;
}

export interface ProfilePostsPage {
  data: Discussion[];
  count: number;
  next_cursor: string | null;
}

export interface DiscussionInput {
  type: DiscussionType;
  context?: DiscussionContext;
  comic_id?: string;
  chapter_id?: string;
  title?: string;
  body: string;
  spoiler?: boolean;
}

export interface ReplyInput {
  body: string;
  spoiler?: boolean;
  reply_to?: string;
}

export interface ReportInput {
  target_type: ReportTarget;
  target_id: string;
  parent_id?: string;
  reason: ReportReason;
  detail?: string;
}

export interface ReportResult {
  id: string;
  status: ReportStatus;
  applied: boolean;
}

export interface DeleteResult {
  id: string;
  deleted: boolean;
  reply_count?: number;
}

export interface ReportResolution {
  action: string;
  admin: string;
  note: string;
  at: number;
}

export interface AdminReport {
  id: string;
  target_type: ReportTarget;
  target_id: string;
  discussion_id: string;
  content_type: string;
  content_title: string;
  excerpt: string;
  content_spoiler: boolean;
  context_key: string;
  author_uid: string | null;
  author_name: string;
  author_username: string;
  reporter_uid: string | null;
  reporter_name: string;
  reporter_username: string;
  reason: ReportReason;
  detail: string;
  status: ReportStatus;
  previous_status: ReportStatus | null;
  created_at: number | null;
  updated_at: number | null;
  resolved_at: number | null;
  resolution: ReportResolution | null;
  link: string;
}

export interface AdminReportPage {
  data: AdminReport[];
  count: number;
  status: ReportStatus | "all";
  type: ReportTarget | null;
  next_cursor: string | null;
}

export interface AdminDiscussion extends Discussion {
  author_uid: string | null;
  context_key: string;
}

export interface AdminReply extends Reply {
  author_uid: string | null;
}

export interface AdminDiscussionDetail {
  data: AdminDiscussion;
  replies: AdminReply[];
  reply_count: number;
}

export interface AdminContentPage {
  data: AdminDiscussion[];
  count: number;
  has_more: boolean;
  next_cursor: string | null;
  context_key?: string | null;
}

export interface ModerationResult {
  data: Discussion | Reply;
  applied: boolean;
  reply_count?: number;
}
export type ReactionKind = "happy" | "sad" | "neutral" | "surprised" | "angry";

export const REACTION_KINDS: ReactionKind[] = ["happy", "sad", "neutral", "surprised", "angry"];

export interface ReaderNeighbor {
  id: string;
  label: string;
  lang: string;
  number: number | null;
}

export interface ReaderPayload {
  comic: { id: string; title: string | null; poster: string | null };
  chapter: ReadChapter;
  previous: ReaderNeighbor | null;
  next: ReaderNeighbor | null;
  position: { index: number; total: number };
  languages: string[];
  reactions: Record<ReactionKind, number>;
}
