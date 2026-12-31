const paths = {
  script: 'M12 6C9 4 6 3.7 2 4.4v14c4-.8 7-.4 10 1.6 3-2 6-2.4 10-1.6v-14C18 3.7 15 4 12 6Zm0 0v14M5.5 8.2l3.2.6m-3.2 3.4 3.2.6',
  cast: 'M13.5 7.5a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM2 20v-1c0-3 3.5-5 7.5-5s7.5 2 7.5 5v1m0-16a3.7 3.7 0 0 1 0 7m1 3.5c2 .6 4 2.2 4 4.5v1',
  nib: 'M3 21l3.1-10.8 9-4.1 2.8 2.8-4.1 9L3 21Zm0 0 6.3-6.3m2.8-1a1.65 1.65 0 1 1-3.3 0 1.65 1.65 0 1 1 3.3 0ZM14 5l3-3 5 5-3 3Z',
  chart: 'M3 4v16h18M6 15l5-6 4 3 6-8',
  save: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  copy: 'M8 8h12v13H8zM15 5V3H4v13h1',
  star: 'm10 3 2.4 7.5L20 13l-7.6 2.4L10 23l-2.5-7.6L0 13l7.5-2.5L10 3Zm9-2v6m-3-3h6',
  share: 'M12 15V2m-5 5 5-5 5 5M6 10H3v11h18V10h-3',
  arrow: 'M3 12h17m-7-7 7 7-7 7',
  back: 'M21 12H4m7-7-7 7 7 7',
  prev: 'm15 5-7 7 7 7',
  next: 'm9 5 7 7-7 7',
  down: 'm5 9 7 7 7-7',
  plus: 'M5 12h14M12 5v14',
  minus: 'M5 12h14',
  close: 'm6 6 12 12M6 18 18 6',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6',
  image: 'M3 4h18v16H3zM3 17l6-6 5 5 3-3 4 4M17 9a1.35 1.35 0 1 1-2.7 0 1.35 1.35 0 1 1 2.7 0Z',
  pen: 'm4 16 13-13 4 4-13 13-5 1zm10-10 4 4M13 21h8',
  check: 'm4 12 5 5L20 6',
};

export default function Icon({ type, size = 17 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor"
    fill="none" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d={paths[type]}/></svg>;
}
