// ---------------------------------------------------------------
//  Site settings. Fill in the two Supabase values after setup.
//  (The anon / publishable key is meant to be public — it can only
//   call the locked-down functions in supabase/schema.sql.)
// ---------------------------------------------------------------
export const CONFIG = {
  SUPABASE_URL: 'https://dlnetsyzbjxzqlgoxdyd.supabase.co',          // e.g. 'https://abcdefgh.supabase.co'
  SUPABASE_KEY: 'sb_publishable_kcG2bLOb3DkPnzUHo31UzA_ZEBi-XYJ',          // Project Settings → API → anon / publishable key

  // Background music: official Wham! "Last Christmas" video on YouTube.
  YOUTUBE_VIDEO_ID: 'E8gmARGvPlI',
  // Used instead if the YouTube video can't be embedded (optional, add the file yourself).
  MUSIC_FILE: 'music/last-christmas.mp3',

  SIGNATURE: 'Kinson',
};

// One snowman per letter (plus extra tarot names for newly added recipients).
export const TAROT = [
  'The Fool', 'The Magician', 'The High Priestess', 'The Empress', 'The Emperor',
  'The Hierophant', 'The Chariot', 'Strength', 'The Hermit', 'Wheel of Fortune',
  'Justice', 'The Hanged Man', 'Temperance', 'The Star', 'The Moon', 'The Sun',
  'Judgement', 'The World', 'Ace of Cups', 'Ace of Wands', 'Ace of Swords',
  'Ace of Pentacles', 'Knight of Swords', 'Queen of Cups', 'Queen of Wands',
  'King of Wands', 'Page of Pentacles', 'Knight of Cups',
  'Knight of Wands', 'Knight of Pentacles', 'Queen of Swords', 'Queen of Pentacles',
  'King of Cups', 'King of Swords', 'King of Pentacles', 'Page of Cups',
  'Page of Wands', 'Page of Swords', 'The Lovers', 'The Tower',
];
