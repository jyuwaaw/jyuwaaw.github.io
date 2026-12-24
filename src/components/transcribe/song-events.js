// How the page and a song on show tell each other about sound. A song has its own player (song-editor.js),
// which the page does not hold: the page says stop before it records, auditions or starts a run, and the
// song says when it starts to play, so that a stretch being auditioned gives way.
export const SONG_STOP = 'note-for-note-stop', SONG_PLAYS = 'note-for-note-song-plays';
