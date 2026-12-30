import { useEffect, useMemo, useState } from 'react';
import PhotoLikeButton from './PhotoLikeButton.jsx';
import usePhotoLikes from './usePhotoLikes.js';
import { likesRequest } from '@/lib/photo-likes-client.mjs';

const endpoint = (import.meta.env.PUBLIC_PHOTO_LIKES_API || '').trim();
const number = new Intl.NumberFormat('en-US');

// What a screen reader calls the like button on a Chinese page.
export const likeLabelZh = title => (liked, count) =>
  `${liked ? '取消喜欢' : '喜欢'}「${title}」${typeof count === 'number' ? `，现在 ${count} 个喜欢` : ''}`;

// A toy's like button and view count. With `countVisit`, opening the page
// counts as one view, once per browser tab session; elsewhere the total is
// only read. The row keeps its height while loading so nothing below it moves.
// `likeLabel(liked, count)` names the button where the page is not in English.
export default function ToyStats({ statsId, title, countVisit = false, viewsLabel = '{n} views', likeLabel, className = '', trend: Trend, viewsEndpoint = endpoint }) {
  const items = useMemo(() => [{ likeId: statsId }], [statsId]);
  const likes = usePhotoLikes(items, true);
  const state = likes.likes[statsId];
  const [views, setViews] = useState(null);

  useEffect(() => {
    if (!viewsEndpoint) return;
    const controller = new AbortController();
    const key = `benji.play.viewed.${statsId}`;
    // If session storage is blocked, never count: reloads would inflate the total.
    let seen = true;
    try { seen = Boolean(window.sessionStorage.getItem(key)); } catch {}
    const record = countVisit && !seen;
    // Astro's local preview routes require a trailing slash, the Worker doesn't.
    const path = '/views/' + (record ? statsId : 'query') + (viewsEndpoint.startsWith('/') ? '/' : '');
    const body = record ? {} : { ids: [statsId] };
    if (Trend) body.daily = true;
    likesRequest(viewsEndpoint, path, 'POST', body, { signal: controller.signal }).then(data => {
      const total = record ? data.views : data.views?.[statsId];
      if (!Number.isSafeInteger(total) || total < 0) return;
      if (record) try { window.sessionStorage.setItem(key, '1'); } catch {}
      if (!controller.signal.aborted) setViews({ total, daily: data.daily });
    }).catch(() => {});
    return () => controller.abort();
  }, [statsId, countVisit, viewsEndpoint, Trend]);

  if (!viewsEndpoint && !endpoint) return null;
  const label = views && viewsLabel.replace('{n}', number.format(views.total));
  return <div className={`toy-stats ${className}`}>
    {state && <PhotoLikeButton {...state} disabled={Boolean(likes.pending[statsId])} noun="toy" description={title}
      ariaLabel={likeLabel?.(state.liked, state.count)} className="toy-like" onToggle={() => likes.toggle(statsId)} />}
    {views && (Trend && views.daily?.length === 7
      ? <Trend label={label} daily={views.daily}/>
      : <span className="toy-views">{label}</span>)}
    {likes.error && <span className="toy-stats-status" role="status">{likes.error} <button type="button" onClick={likes.retry}>Retry</button></span>}
  </div>;
}
