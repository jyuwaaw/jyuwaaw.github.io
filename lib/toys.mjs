import { jubenTitle } from './juben-flow.mjs';
import { photoLikeId } from './photo-like-id.mjs';

// Small things that run in the browser. Adding an entry here gives a toy its
// card on /play/ and the home page, plus a like button and a view count.
// `id` is permanent: it identifies the toy in the likes service.
export const toys = [
  {
    id: 'juben', title: jubenTitle, language: '中文', preview: 'juben', href: '/juben/',
    blurb: 'Choose a murder mystery game and the roles or seats you need to fill. Make a poster and an invitation to share.',
  },
  {
    id: 'roastmyhomescreen',
    title: 'Roast My Homescreen',
    blurb: 'Give it a home screen. Get a personality guess and a roast you can share, with private apps hidden.',
    href: '/roastmyhomescreen/',
    language: '中文',
    preview: 'roast',
  },
  {
    id: 'transcribe',
    title: 'Note for Note',
    blurb: 'Give it thirty seconds of solo guitar or piano. Get the notes back as a piano roll, a score with tab, and a MIDI file.',
    href: '/transcribe/',
    language: '中文',
    preview: 'transcribe',
  },
];

// Same scheme as photographs, under its own collection name.
export const toyStatsId = (id) => photoLikeId('play', id);
