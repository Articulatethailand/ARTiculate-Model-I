alter table public.recordings
  add column if not exists external_video_url text;

comment on column public.recordings.external_video_url is
  'Private playback link for a video stored outside Supabase Storage.';

create index if not exists recordings_external_video_url_idx
  on public.recordings(external_video_url)
  where external_video_url is not null;
